import { ApolloGateway, IntrospectAndCompose } from '@apollo/gateway'
import { ApolloServer, type ApolloServerPlugin } from '@apollo/server'
import { expressMiddleware } from '@as-integrations/express5'
import cors from 'cors'
import express from 'express'
import { SUBGRAPHS } from '../gateway/config.js'
import { admissionControl } from '../gateway/admission.js'
import { gatewayHealthEndpoint, monitoringEndpoint } from '../gateway/monitor.js'
import { metricsEndpoint, requestMetrics } from '../gateway/metrics.js'
import { rateLimiter } from '../gateway/rate-limit.js'
import {
  gatewaySecurityPlugin,
  isIntrospectionEnabled,
  jsonBodyTooLarge,
  jsonParseError,
  MAX_BODY_BYTES,
  securityHeaders,
} from '../gateway/security.js'
import { listenAsync } from '../listen.js'
import { installShutdown } from '../shutdown.js'
import {
  createGatewayContext,
  finishTrace,
  TracingDataSource,
  type GatewayContext,
} from '../gateway/tracing.js'
import { graphqlResponseCache } from '../response-cache.js'

/**
 * Шлюз Federation: собирает схему из четырёх подграф (core, weather, hn, wiki),
 * меряет запросы, режет нагрузку, кэширует ответы и трассирует сквозь граф.
 */
const PORT = Number(process.env.GATEWAY_PORT ?? 4000)

// Интроспекция схем подграф: в production реже (фон ровнее), в dev — чаще для итераций.
const SCHEMA_POLL_INTERVAL_MS = process.env.NODE_ENV === 'production' ? 60_000 : 10_000

/**
 * Изоляция клиентов ограничителя за прокси (решение S2.2), по умолчанию ВЫКЛЮЧЕНА.
 * Выключено: req.ip — адрес сокета, X-Forwarded-For игнорируется, клиент не может
 * подделать своё ведро. Включено — TRUST_PROXY задаёт, сколько прокси-хопов стоит
 * перед шлюзом (1|true|yes — один, как nginx в compose): адресом клиента считается
 * последний адрес, добавленный прокси, а не первый. Первый в X-Forwarded-For задаёт
 * сам клиент: при доверии всем адресам (trust proxy = true) подменой заголовка он
 * получал новое ведро на каждый запрос и уходил от ограничителя. Включать только
 * там, где шлюз недостижим напрямую из недоверенной сети: при прямом запросе
 * «доверенный» сокет — сам клиент, и заголовок снова в его руках (поэтому в compose
 * порт шлюза по умолчанию публикуется только на loopback).
 */
function trustProxyHops(): number | false {
  const raw = (process.env.TRUST_PROXY ?? '').trim().toLowerCase()
  if (raw === '' || ['0', 'false', 'no', 'off'].includes(raw)) {
    return false
  }
  const hops = Number(raw)
  return Number.isInteger(hops) && hops > 0 ? hops : 1
}

// Работающий ApolloServer — для корректной остановки по сигналу (заполняется в startGateway).
let runningApolloServer: ApolloServer | null = null

async function startGateway(): Promise<void> {
  const app = express()
  const hops = trustProxyHops()
  if (hops !== false) {
    app.set('trust proxy', hops)
  }
  app.use(cors())
  // Заголовки безопасности API: жёсткие — всем ответам, no-store — ответам GraphQL (E2.1).
  app.use(securityHeaders)
  // Предел тела запроса (1 МБ): сверх — понятный отказ 413 вместо HTML-ошибки body-parser.
  app.use(express.json({ limit: MAX_BODY_BYTES }))
  app.use(jsonBodyTooLarge)
  app.use(jsonParseError)

  const gateway = new ApolloGateway({
    supergraphSdl: new IntrospectAndCompose({
      subgraphs: SUBGRAPHS.map(({ name, url }) => ({ name, url })),
      pollIntervalInMs: SCHEMA_POLL_INTERVAL_MS,
    }),
    buildService: ({ name, url }) => {
      if (!url) {
        throw new Error(`subgraph ${name ?? 'unknown'} has no url`)
      }
      return new TracingDataSource(url, name ?? 'subgraph')
    },
  })

  const tracePlugin: ApolloServerPlugin = {
    async requestDidStart(requestContext) {
      const gatewayContext = requestContext.contextValue as GatewayContext
      return {
        async willSendResponse() {
          finishTrace(gatewayContext, requestContext.errors ?? [])
        },
      }
    },
  }

  const server = new ApolloServer({
    gateway,
    // Стек ошибок не отдаём наружу даже в dev-режиме.
    includeStacktraceInErrorResponses: false,
    // Интроспекция схемы: выключена в production, включается обратно GATEWAY_INTROSPECTION=1.
    introspection: isIntrospectionEnabled(),
    // Пределы глубины/сложности и право на запуск сбора — до подграф (E2.1, E2.2).
    plugins: [tracePlugin, gatewaySecurityPlugin()],
  })
  await server.start()
  runningApolloServer = server

  app.use('/graphql', requestMetrics)
  // Кэш ответов ДО ограничителя (решение S2.1): попадание (HIT/STALE) не расходует
  // токены клиента — с кэшем потолок на клиента остаётся тысячами rps, а не 200
  // (A2, проблема 2). MISS, мутации и не-JSON проходят ограничитель как раньше.
  // Побочные эффекты порядка: заголовок X-Cache выставляется до лимитера, а 429-ответы
  // помечаются X-Cache: NONE — на поведение ограничения это не влияет.
  app.use('/graphql', graphqlResponseCache)
  app.use('/graphql', rateLimiter)
  // Допуск (backpressure, решение S2.3): сверх GATEWAY_MAX_INFLIGHT одновременных —
  // немедленный 503 OVERLOADED с Retry-After вместо бесконечной очереди хвостов.
  app.use('/graphql', admissionControl)
  app.use(
    '/graphql',
    expressMiddleware(server, {
      context: async ({ req, res }) => {
        const rawAuth = req.headers.authorization
        const auth = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth
        const rawToken = req.headers['x-bi-token']
        const token = Array.isArray(rawToken) ? rawToken[0] : rawToken
        const biAuthorization =
          typeof auth === 'string' && auth.trim().length > 0
            ? auth.trim()
            : typeof token === 'string' && token.trim().length > 0
              ? `Bearer ${token.trim()}`
              : undefined
        return createGatewayContext(
          (req.body as { operationName?: string })?.operationName ?? 'anonymous',
          res.locals.cacheHit === true,
          biAuthorization,
        )
      },
    }),
  )

  const apiManifest = {
    name: 'Pythia',
    description: 'Оракул над открытыми данными: GraphQL API и MCP-серверы для агентов.',
    graphql: {
      endpoint: '/graphql',
      method: 'POST',
      contentType: 'application/json',
      queries: [
        'oracleAsk',
        'oracleAnswer',
        'oracleCatalog',
        'oracleHealth',
        'oracleChecks',
        'biCatalog',
        'biAsk',
        'biQuery',
        'biPulse',
        'biDashboards',
        'biDashboard',
        'biScenarios',
      ],
      mutations: ['oracleFeedback'],
    },
    rest: [
      { method: 'GET', path: '/health', purpose: 'здоровье шлюза и подграф' },
      { method: 'GET', path: '/monitoring', purpose: 'сводка мониторинга, трейсы и кэш' },
      { method: 'GET', path: '/metrics', purpose: 'метрики Prometheus' },
      { method: 'GET', path: '/api', purpose: 'этот манифест' },
      { method: 'GET', path: '/share?q=…&frame=…', purpose: 'публичная ссылка и OG-страница' },
      { method: 'GET', path: '/og/answer.svg?q=…&frame=…', purpose: 'OG-карточка ответа' },
    ],
    mcp: [
      {
        name: 'pythia-oracle',
        command: 'pnpm --silent oracle:mcp',
        transport: 'stdio',
        tools: ['oracle_catalog', 'oracle_ask', 'oracle_answer', 'oracle_health'],
      },
      {
        name: 'pythia-bi',
        command: 'pnpm --silent bi:mcp',
        transport: 'stdio',
        tools: ['bi_catalog', 'bi_ask', 'bi_query', 'bi_pulse'],
      },
    ],
    docs: {
      api: 'docs/API.md',
      oracle: 'docs/ORACLE.md',
      bi: 'docs/BI.md',
    },
  }

  app.get('/metrics', metricsEndpoint)
  app.get('/monitoring', monitoringEndpoint)
  app.get('/health', gatewayHealthEndpoint)
  app.get('/api', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60')
    res.json(apiManifest)
  })

  await listenAsync(app, PORT, `[gateway] Pythia gateway ready at http://localhost:${PORT}/graphql`)
}

async function main(): Promise<void> {
  // Сигнал во время retry-цикла тоже должен вести к чистому выходу; базу шлюз не открывает.
  installShutdown({
    name: 'gateway',
    stopServer: () => runningApolloServer?.stop() ?? Promise.resolve(),
  })
  for (let attempt = 1; attempt <= 30; attempt++) {
    try {
      await startGateway()
      return
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.log(`[gateway] start attempt ${attempt} failed: ${message}`)
      await new Promise((resolve) => setTimeout(resolve, 2000))
    }
  }
  console.error('[gateway] подграфы недоступны, выходим')
  process.exit(1)
}

void main()
