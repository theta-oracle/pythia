/**
 * MCP-сервер оракула Pythia (stdio, JSON-RPC 2.0): инструменты для агентов
 * поверх того же детерминированного ядра Femida, что oracleAsk/oracleAnswer.
 * Без LLM, без записи и без SQL-консоли; честный отказ, рамка и источник
 * возвращаются как есть.
 */

import { countOracleQuestions, getLastOracleCheckRun } from '../../db.js'
import { loadOracleCertificate } from './certificate.js'
import { answerFrame } from './engine.js'
import { resolveAsk } from './ask.js'
import { catalogForGraphQL, type OracleAnswer } from './catalog.js'
import { frameFromInput, type FrameInput } from './resolvers.js'

export const ORACLE_MCP_PROTOCOL_VERSION = '2025-06-18'
export const ORACLE_MCP_SERVER_INFO = { name: 'pythia-oracle', version: '0.1.1' } as const
/** Предел длины одной строки JSON-RPC (защита stdio-сервера от гигантских сообщений). */
export const ORACLE_MCP_MAX_LINE = 64 * 1024
const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2025-06-18', '2025-03-26', '2024-11-05'])

const FRAME_KEYS = [
  'metric',
  'aggregate',
  'period',
  'entities',
  'mode',
  'direction',
  'derive',
] as const
const FRAME_PERIOD_KEYS = ['kind', 'days', 'year', 'month', 'weekday'] as const
const FRAME_PERIOD_KINDS = new Set([
  'NOW',
  'TODAY',
  'YESTERDAY',
  'TOMORROW',
  'DAY_AFTER_TOMORROW',
  'LAST_DAYS',
  'NEXT_DAYS',
  'WEEKDAY',
  'WEEKEND',
  'MONTH',
  'YEAR',
])
const FRAME_AGGREGATES = new Set([
  'LAST',
  'AVG',
  'MAX',
  'MIN',
  'COUNT',
  'SUM',
  'TOP',
  'CHANGE',
  'VS_NORMAL',
  'BEST_TIME',
  'COMPARE',
])
const FRAME_MODES = new Set(['VALUE', 'RANK', 'COMPARE'])
const FRAME_ENTITY_KINDS = [
  'location',
  'currency',
  'country',
  'economy',
  'fuel',
  'project',
  'package',
  'topic',
  'team',
] as const
const FRAME_NUMBER_KEYS = ['days', 'year', 'month', 'weekday'] as const

export interface OracleMcpToolDefinition {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export interface OracleMcpContentItem {
  type: 'text'
  text: string
}

export interface OracleMcpToolResult {
  content: OracleMcpContentItem[]
  isError: boolean
}

export interface OracleJsonRpcResponse {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

class OracleMcpInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OracleMcpInputError'
  }
}

const FRAME_SCHEMA: Record<string, unknown> = {
  type: 'object',
  description:
    'Рамка из ответа oracle_ask (frame) или её ручная сборка: metric, aggregate, period { kind, days, year, month, weekday }, entities { location, currency, country, economy, fuel, project, package, topic, team }, mode, direction и необязательное производное сравнение derive (DIFF, RATIO, SUM, AVG).',
  properties: {
    metric: { type: 'string', description: 'id показателя из oracle_catalog' },
    aggregate: { type: 'string', description: 'действие из supports, например LAST, AVG, CHANGE' },
    period: {
      type: 'object',
      description: 'Период рамки; kind — NOW, TODAY, YESTERDAY, LAST_DAYS, MONTH, YEAR и др.',
    },
    entities: {
      type: 'object',
      description: 'Сущности по видам: канонические значения из oracle_catalog',
    },
    mode: { type: 'string', description: 'value | rank | compare (по умолчанию value)' },
    direction: { type: ['string', 'null'], description: 'up | down | null' },
    derive: {
      type: ['string', 'null'],
      description: 'Производное сравнение: DIFF | RATIO | SUM | AVG (необязательно)',
    },
  },
  required: ['metric', 'aggregate', 'period'],
}

export const ORACLE_MCP_TOOLS: readonly OracleMcpToolDefinition[] = [
  {
    name: 'oracle_catalog',
    description:
      'Каталог оракула Pythia: показатели (id, подпись, единица, описание, источник, поддерживаемые действия, вид сущности, период по умолчанию), значения сущностей по видам и проверенные примеры вопросов. Пути к файлам и SQL не раскрываются.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'oracle_ask',
    description:
      'Задать вопрос словами детерминированному оракулу (без LLM): исход ANSWER, CLARIFY, REFUSE или NONE, понятая рамка, ответ с числом, единицей, периодом и источником (meta), либо честный отказ/уточнение с причиной и вариантами. Для follow-up передайте frame прошлого ответа в previousFrame.',
    inputSchema: {
      type: 'object',
      properties: {
        question: {
          type: 'string',
          minLength: 1,
          maxLength: 1000,
          description: 'Вопрос по-русски, например «какая сейчас температура в Минске?»',
        },
        previousFrame: FRAME_SCHEMA,
      },
      required: ['question'],
      additionalProperties: false,
    },
  },
  {
    name: 'oracle_answer',
    description:
      'Пересчитать ответ по готовой рамке без решателя (как oracleAnswer): значение или список с пояснением и источником либо честный отказ UNKNOWN с причиной. Полезно для проверки рамки из oracle_ask.',
    inputSchema: {
      type: 'object',
      properties: { frame: FRAME_SCHEMA },
      required: ['frame'],
      additionalProperties: false,
    },
  },
  {
    name: 'oracle_health',
    description:
      'Самопроверка оракула после последнего сбора (как oracleHealth): была ли проверка, когда, сколько рамок отвечено / неизвестно / ошибок, среднее и максимальное время, топ-5 медленных рамок, число вопросов и вопросов без ответа, сертификат точности на слепых наборах. Только чтение.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function rejectUnknownKeys(
  raw: Record<string, unknown>,
  allowed: readonly string[],
  field: string,
): void {
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) {
      throw new OracleMcpInputError(`Поле «${field}.${key}» не поддерживается`)
    }
  }
}

function emptyArguments(raw: unknown): Record<string, unknown> {
  if (raw == null) {
    return {}
  }
  if (!isRecord(raw)) {
    throw new OracleMcpInputError('Аргументы инструмента должны быть объектом')
  }
  return raw
}

function parseQuestion(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new OracleMcpInputError('Поле «question» должно быть непустой строкой')
  }
  const question = raw.trim()
  if (question.length > 1000) {
    throw new OracleMcpInputError('Вопрос длиннее 1000 символов')
  }
  return question
}

function parseFrame(raw: unknown, field: string): FrameInput {
  if (!isRecord(raw)) {
    throw new OracleMcpInputError(`Поле «${field}» должно быть объектом рамки`)
  }
  rejectUnknownKeys(raw, FRAME_KEYS, field)
  if (!isRecord(raw.period)) {
    throw new OracleMcpInputError(`Поле «${field}.period» должно быть объектом периода`)
  }
  rejectUnknownKeys(raw.period, FRAME_PERIOD_KEYS, `${field}.period`)
  if (typeof raw.metric !== 'string' || raw.metric.trim().length === 0 || raw.metric.length > 80) {
    throw new OracleMcpInputError(
      `Поле «${field}.metric» должно быть непустой строкой до 80 символов`,
    )
  }
  if (typeof raw.aggregate !== 'string' || !FRAME_AGGREGATES.has(raw.aggregate)) {
    throw new OracleMcpInputError(
      `Поле «${field}.aggregate» должно быть действием из oracle_catalog (LAST, AVG, …)`,
    )
  }
  if (raw.mode != null && (typeof raw.mode !== 'string' || !FRAME_MODES.has(raw.mode))) {
    throw new OracleMcpInputError(`Поле «${field}.mode» должно быть VALUE, RANK или COMPARE`)
  }
  if (
    raw.direction != null &&
    (typeof raw.direction !== 'string' || !['UP', 'DOWN'].includes(raw.direction))
  ) {
    throw new OracleMcpInputError(`Поле «${field}.direction» должно быть UP, DOWN или null`)
  }
  if (
    raw.derive != null &&
    (typeof raw.derive !== 'string' || !['DIFF', 'RATIO', 'SUM', 'AVG'].includes(raw.derive))
  ) {
    throw new OracleMcpInputError(
      `Поле «${field}.derive» должно быть DIFF, RATIO, SUM, AVG или null`,
    )
  }
  if (typeof raw.period.kind !== 'string' || !FRAME_PERIOD_KINDS.has(raw.period.kind)) {
    throw new OracleMcpInputError(
      `Поле «${field}.period.kind» должно быть видом периода (NOW, TODAY, LAST_DAYS, …)`,
    )
  }
  for (const key of FRAME_NUMBER_KEYS) {
    const value = raw.period[key]
    if (value != null && (typeof value !== 'number' || !Number.isInteger(value))) {
      throw new OracleMcpInputError(
        `Поле «${field}.period.${key}» должно быть целым числом или null`,
      )
    }
  }
  if (raw.entities != null) {
    if (!isRecord(raw.entities)) {
      throw new OracleMcpInputError(`Поле «${field}.entities» должно быть объектом видов сущностей`)
    }
    rejectUnknownKeys(raw.entities, FRAME_ENTITY_KINDS, `${field}.entities`)
    for (const kind of FRAME_ENTITY_KINDS) {
      const values = raw.entities[kind]
      if (values == null) {
        continue
      }
      if (!Array.isArray(values) || values.length > 50) {
        throw new OracleMcpInputError(
          `Поле «${field}.entities.${kind}» должно быть списком до 50 значений`,
        )
      }
      if (
        values.some(
          (entry) => typeof entry !== 'string' || entry.trim().length === 0 || entry.length > 120,
        )
      ) {
        throw new OracleMcpInputError(
          `Поле «${field}.entities.${kind}» должно содержать непустые строки до 120 символов`,
        )
      }
    }
  }
  return raw as unknown as FrameInput
}

function frameOrInputError(raw: unknown, field: string): FrameInput {
  const input = parseFrame(raw, field)
  try {
    frameFromInput(input)
  } catch (error) {
    throw new OracleMcpInputError(
      `Поле «${field}» задано некорректно: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  return input
}

/** Ответ движка в форме GraphQL: статус — ANSWER | UNKNOWN. */
function answerPayload(answer: OracleAnswer): Record<string, unknown> {
  return { ...answer, status: answer.status === 'answer' ? 'ANSWER' : 'UNKNOWN' }
}

/** Компактный результат oracle_ask: без внутреннего decision (вероятности решателя). */
function askPayload(asking: Awaited<ReturnType<typeof resolveAsk>>): Record<string, unknown> {
  return {
    outcome: asking.outcome,
    understood: asking.understood,
    reason: asking.reason,
    known: asking.known,
    frame: asking.frame,
    answer: asking.answer,
    alternatives: asking.alternatives,
  }
}

async function executeTool(name: string, rawArguments: unknown): Promise<unknown> {
  if (name === 'oracle_catalog') {
    const args = emptyArguments(rawArguments)
    rejectUnknownKeys(args, [], 'arguments')
    return catalogForGraphQL()
  }
  if (name === 'oracle_ask') {
    const args = emptyArguments(rawArguments)
    rejectUnknownKeys(args, ['question', 'previousFrame'], 'arguments')
    const question = parseQuestion(args.question)
    const previous =
      args.previousFrame == null
        ? null
        : frameFromInput(frameOrInputError(args.previousFrame, 'previousFrame'))
    return askPayload(await resolveAsk(question, previous))
  }
  if (name === 'oracle_answer') {
    const args = emptyArguments(rawArguments)
    rejectUnknownKeys(args, ['frame'], 'arguments')
    const frame = frameFromInput(frameOrInputError(args.frame, 'frame'))
    return answerPayload(await answerFrame(frame))
  }
  if (name === 'oracle_health') {
    const args = emptyArguments(rawArguments)
    rejectUnknownKeys(args, [], 'arguments')
    const run = getLastOracleCheckRun()
    const questions = countOracleQuestions()
    return {
      checked: run != null,
      ranAt: run?.ranAt ?? null,
      prevCheckAt: run?.prevCheckAt ?? null,
      total: run?.total ?? 0,
      answered: run?.answered ?? 0,
      unknown: run?.unknown ?? 0,
      errors: run?.errors ?? 0,
      avgMs: run?.avgMs ?? null,
      maxMs: run?.maxMs ?? null,
      slow: (run?.slow ?? []).map((entry) => ({
        metric: entry.metric,
        aggregate: entry.aggregate.toUpperCase(),
        status:
          entry.status === 'answer' ? 'ANSWER' : entry.status === 'error' ? 'ERROR' : 'UNKNOWN',
        ms: entry.ms,
      })),
      questions: { total: questions.total, unanswered: questions.unanswered },
      certificate: loadOracleCertificate(),
      note: 'Самопроверка после последнего сбора; числа считает код без LLM, источник — журнал oracle_checks и сертификат слепых наборов.',
    }
  }
  throw new OracleMcpInputError(`Инструмент «${name}» не найден`)
}

function toolResult(payload: unknown, isError = false): OracleMcpToolResult {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2)
  return { content: [{ type: 'text', text }], isError }
}

function rpcError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): OracleJsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message, ...(data === undefined ? {} : { data }) },
  }
}

function rpcResult(id: string | number | null, result: unknown): OracleJsonRpcResponse {
  return { jsonrpc: '2.0', id, result }
}

function negotiateProtocolVersion(params: unknown): string {
  const requested =
    isRecord(params) && typeof params.protocolVersion === 'string'
      ? params.protocolVersion.trim()
      : null
  if (requested != null && SUPPORTED_PROTOCOL_VERSIONS.has(requested)) {
    return requested
  }
  return ORACLE_MCP_PROTOCOL_VERSION
}

/**
 * Обработка одного JSON-RPC сообщения MCP оракула. Возвращает ответ или null
 * для нотификаций (без id), на которые по протоколу отвечать нельзя.
 */
export async function handleOracleMcpMessage(
  message: unknown,
): Promise<OracleJsonRpcResponse | null> {
  if (!isRecord(message)) {
    return rpcError(null, -32600, 'Некорректный JSON-RPC запрос')
  }
  const hasId = Object.prototype.hasOwnProperty.call(message, 'id')
  const rawId = message.id
  const validId =
    rawId == null || typeof rawId === 'string' || typeof rawId === 'number' ? (rawId ?? null) : null
  if (!hasId) {
    if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return rpcError(null, -32600, 'Некорректный JSON-RPC запрос')
    }
    return null
  }
  if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return rpcError(validId, -32600, 'Некорректный JSON-RPC запрос')
  }
  const method = message.method
  const params = message.params
  try {
    if (method === 'initialize') {
      return rpcResult(validId, {
        protocolVersion: negotiateProtocolVersion(params),
        capabilities: { tools: {} },
        serverInfo: { ...ORACLE_MCP_SERVER_INFO },
        instructions:
          'Детерминированный оракул Pythia (Femida): oracle_catalog — показатели, сущности и примеры; oracle_ask — вопрос словами (follow-up через previousFrame = frame прошлого ответа); oracle_answer — пересчёт по готовой рамке; oracle_health — самопроверка после последнего сбора. Числа считает код без LLM; честный отказ и источник возвращаются как есть.',
      })
    }
    if (method === 'ping') {
      return rpcResult(validId, {})
    }
    if (method === 'tools/list') {
      return rpcResult(validId, { tools: ORACLE_MCP_TOOLS })
    }
    if (method === 'tools/call') {
      if (!isRecord(params)) {
        return rpcError(validId, -32602, 'Параметры tools/call должны быть объектом')
      }
      if (typeof params.name !== 'string' || params.name.trim().length === 0) {
        return rpcError(validId, -32602, 'Поле params.name должно быть непустой строкой')
      }
      const name = params.name.trim()
      if (!ORACLE_MCP_TOOLS.some((tool) => tool.name === name)) {
        return rpcError(validId, -32602, `Инструмент «${name}» не найден`)
      }
      try {
        const payload = await executeTool(name, params.arguments)
        return rpcResult(validId, toolResult(payload))
      } catch (error) {
        if (error instanceof OracleMcpInputError) {
          return rpcResult(validId, toolResult(error.message, true))
        }
        const messageText = error instanceof Error ? error.message : String(error)
        return rpcResult(validId, toolResult(`Ошибка оракула: ${messageText}`, true))
      }
    }
    return rpcError(validId, -32601, `Метод не найден: ${method}`)
  } catch (error) {
    const messageText = error instanceof Error ? error.message : String(error)
    return rpcError(validId, -32603, `Внутренняя ошибка MCP: ${messageText}`)
  }
}

/** Удобная обёртка для stdio-строки: ошибка JSON даёт JSON-RPC -32700. */
export async function handleOracleMcpLine(line: string): Promise<OracleJsonRpcResponse | null> {
  if (line.length > ORACLE_MCP_MAX_LINE) {
    return rpcError(null, -32600, `Строка запроса длиннее ${ORACLE_MCP_MAX_LINE} символов`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(line) as unknown
  } catch {
    return rpcError(null, -32700, 'Некорректный JSON')
  }
  return handleOracleMcpMessage(parsed)
}
