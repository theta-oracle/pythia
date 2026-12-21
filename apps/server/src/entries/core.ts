import { ApolloServer } from '@apollo/server'
import { buildSubgraphSchema } from '@apollo/subgraph'
import { expressMiddleware } from '@as-integrations/express5'
import cors from 'cors'
import express from 'express'
import { startCollectorCron } from '../collector/cron.js'
import { createContext } from '../context.js'
import { getDb, getDataUntil, getSourceOverviews, logOracleQuestion } from '../db.js'
import { commonResolvers } from '../domains/common/resolvers.js'
import { commonTypeDefs } from '../domains/common/schema.js'
import { answerFrame, setOraclePlaceMatcher, setOracleStorage } from '../domains/oracle/engine.js'
import { matchesQuakeSearch, placeLabel } from '../domains/geo/place.js'
import { askResolvers } from '../domains/oracle/ask-resolvers.js'
import { askTypeDefs } from '../domains/oracle/ask-schema.js'
import { resolveAsk, type Asking } from '../domains/oracle/ask.js'
import {
  askingFromFrameAnswer,
  decodeShareFrame,
  encodeShareFrame,
  renderAnswerSvg,
  renderShareHtml,
  shareQuestion,
} from '../domains/oracle/share.js'
import { oracleHealthResolvers } from '../domains/oracle/health-resolvers.js'
import { oracleHealthTypeDefs } from '../domains/oracle/health-schema.js'
import { frameFromInput, oracleResolvers } from '../domains/oracle/resolvers.js'
import { oracleTypeDefs } from '../domains/oracle/schema.js'
import { listenAsync } from '../listen.js'
import { installShutdown } from '../shutdown.js'

/**
 * Подграфа «core» — оракул, источники, мутация collectNow, коллектор с тикером.
 * Остальные домены разъехались по своим подграфам (weather/hn/wiki).
 */
const PORT = Number(process.env.PORT ?? 4001)

// ---------- Швы движка Femida (ADR-013, этап 2) ----------
// Composition root: движок не импортирует домены, Pythia подключает их сюда.
setOracleStorage({ getDb, getDataUntil })
setOraclePlaceMatcher((variant, place) => matchesQuakeSearch(variant, place, placeLabel(place)))

/** Минимальная форма ответа oracleAsk, нужная журналу вопросов. */
interface AskingLog {
  outcome: string
  reason: string | null
  frame: { metric: string } | null
  decision: string
}

/**
 * Руда журнала (ADR-014): уверенность, неразобранные слова и неизвестная
 * сущность — всё уже лежит в decision JSON решателя. Битый JSON — пустая
 * руда: журнал не должен ронять ответ.
 */
function oreOf(decision: string): {
  confidence: number | null
  unexplained: string[] | null
  unknownWord: string | null
  unknownKind: string | null
} {
  try {
    const parsed = JSON.parse(decision) as {
      metric?: { confidence?: unknown }
      unexplained?: unknown
      unknownEntity?: { p?: unknown; words?: unknown; kind?: unknown }
    }
    const confidence = parsed.metric?.confidence
    const unexplained = Array.isArray(parsed.unexplained)
      ? parsed.unexplained.filter((word): word is string => typeof word === 'string')
      : null
    const words = parsed.unknownEntity?.words
    const word = Array.isArray(words) ? (words[0] as unknown) : null
    const kind = parsed.unknownEntity?.kind
    return {
      confidence: typeof confidence === 'number' && Number.isFinite(confidence) ? confidence : null,
      unexplained: unexplained == null || unexplained.length === 0 ? null : unexplained,
      unknownWord: typeof word === 'string' && word.length > 0 ? word : null,
      unknownKind: typeof kind === 'string' ? kind : null,
    }
  } catch {
    return { confidence: null, unexplained: null, unknownWord: null, unknownKind: null }
  }
}

/**
 * Журнал вопросов: резолвер oracleAsk оборачивается в точке регистрации —
 * сначала исходный расчёт, затем строка в oracle_questions. Сбой записи
 * журнала не влияет на ответ.
 */
function withQuestionJournal(): typeof askResolvers {
  const original = askResolvers.Query.oracleAsk
  return {
    ...askResolvers,
    Query: {
      ...askResolvers.Query,
      oracleAsk: async (_parent: unknown, args: { question: string }): Promise<unknown> => {
        const asking = (await original(_parent, args)) as AskingLog
        try {
          const ore = oreOf(asking.decision)
          logOracleQuestion({
            asked_at: new Date().toISOString(),
            question: args.question.slice(0, 1000),
            outcome: asking.outcome,
            metric: asking.frame?.metric ?? null,
            confidence: ore.confidence,
            reason: asking.reason,
            unexplained: ore.unexplained,
            unknown_word: ore.unknownWord,
            unknown_kind: ore.unknownKind,
          })
        } catch (cause) {
          const message = cause instanceof Error ? cause.message : String(cause)
          console.log(`[oracle] журнал вопросов: строка не записана (${message})`)
        }
        return asking
      },
    },
  }
}

/**
 * Публичный вопрос для /share и /og/answer.svg: валидная рамка выбранного
 * чипа уточнения считается напрямую через answerFrame, иначе — resolveAsk.
 */
async function resolvePublicAsk(
  question: string,
  rawFrame: unknown,
): Promise<{ asking: Asking; frameParam: string | null }> {
  const frameInput = decodeShareFrame(rawFrame)
  if (frameInput != null) {
    try {
      const answer = await answerFrame(frameFromInput(frameInput))
      return { asking: askingFromFrameAnswer(answer), frameParam: encodeShareFrame(frameInput) }
    } catch {
      // битую рамку не показываем ошибкой — отвечаем по вопросу
    }
  }
  return { asking: await resolveAsk(question), frameParam: null }
}

async function main() {
  getDb()

  const app = express()
  app.use(cors())
  app.use(express.json())

  const server = new ApolloServer({
    schema: buildSubgraphSchema([
      { typeDefs: commonTypeDefs, resolvers: commonResolvers },
      { typeDefs: oracleTypeDefs, resolvers: oracleResolvers },
      { typeDefs: askTypeDefs, resolvers: withQuestionJournal() },
      { typeDefs: oracleHealthTypeDefs, resolvers: oracleHealthResolvers },
    ]),
    includeStacktraceInErrorResponses: false,
  })
  await server.start()

  // Корректная остановка: SIGTERM/SIGINT → server.stop() → дождаться сбора → закрыть базу.
  installShutdown({
    name: 'core',
    stopServer: () => server.stop(),
    waitForCollector: true,
    closeDb: true,
  })

  app.use('/graphql', expressMiddleware(server, { context: async () => createContext() }))

  app.get('/share', async (req, res) => {
    const question = shareQuestion(req.query.q)
    if (question == null) {
      res.redirect('/#ask')
      return
    }
    try {
      const shared = await resolvePublicAsk(question, req.query.frame)
      const forwarded = req.get('x-forwarded-proto')?.split(',')[0]?.trim()
      const origin = `${forwarded ?? req.protocol}://${req.get('host') ?? 'localhost'}`
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res
        .status(200)
        .type('html')
        .send(renderShareHtml(question, shared.asking, origin, shared.frameParam))
    } catch {
      res.redirect(`/#ask?q=${encodeURIComponent(question)}`)
    }
  })

  app.get('/og/answer.svg', async (req, res) => {
    const question = shareQuestion(req.query.q)
    if (question == null) {
      res.status(400).type('text/plain').send('нужен вопрос: ?q=…')
      return
    }
    try {
      const shared = await resolvePublicAsk(question, req.query.frame)
      res.setHeader('Cache-Control', 'public, max-age=60')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8')
      res.status(200).send(renderAnswerSvg(question, shared.asking))
    } catch {
      res.status(500).type('text/plain').send('карточка не собралась')
    }
  })

  app.get('/health', (_req, res) => {
    let dbOk = true
    try {
      getDb().prepare('SELECT 1').get()
    } catch {
      dbOk = false
    }
    const sources = dbOk ? getSourceOverviews() : []
    const failing = sources.filter((source) => source.status === 'FAILED').length
    const status = !dbOk ? 'unhealthy' : failing > 0 ? 'degraded' : 'ok'
    res.status(dbOk ? 200 : 503).json({
      status,
      service: 'core',
      db: dbOk ? 'ok' : 'error',
      sources: sources.map((source) => ({
        id: source.id,
        status: source.status,
        records: source.records,
      })),
      uptimeSec: Math.round(process.uptime()),
      memoryRssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    })
  })

  startCollectorCron()

  try {
    await listenAsync(app, PORT, `[core] subgraph ready at http://localhost:${PORT}/graphql`)
  } catch (error) {
    console.error(
      `[core] запуск не удался: ${error instanceof Error ? error.message : String(error)}`,
    )
    process.exit(1)
  }
}

void main()
