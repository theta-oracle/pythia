/**
 * Самопроверка оракула: после каждого сбора движок отвечает на весь каталог
 * «показатель × агрегат» и пишет журнал oracle_checks. Рамки собираются так
 * же, как в smoke-прогоне (scripts/smoke-api.mjs): период описателя, первое
 * значение вида сущности — многорядные виды (экономики, валюты) целиком не
 * перебираются. Прогоны не накладываются: второй вызов, пока идёт первый,
 * возвращает null. Ни одно исключение не покидает функцию — ошибка рамки
 * становится строкой журнала со статусом 'error'.
 */

import { logOracleChecks, pruneOracleLogs } from '../../db.js'
import {
  ENTITY_VALUES,
  metricCatalog,
  type Aggregate,
  type Frame,
  type MetricDescriptor,
} from './catalog.js'
import { answerFrame } from './engine.js'

/** Итог самопроверки — вход oracleHealth и лог консоли. */
export interface SelfCheckSummary {
  ranAt: string
  total: number
  answered: number
  unknown: number
  errors: number
  maxMs: number
  avgMs: number
  slow: Array<{ metric: string; aggregate: string; ms: number }>
}

/** Идёт ли самопроверка прямо сейчас (защита от наложения прогонов). */
let running = false

export function isSelfCheckRunning(): boolean {
  return running
}

/**
 * Представитель вида сущности по источнику: первый глобальный город/экономика
 * (Минск, Афганистан) может отсутствовать в источнике (море, Евростат,
 * праздники), и проверка получала ложный UNKNOWN вместо ответа.
 */
const SELF_CHECK_ENTITY: Partial<Record<string, string>> = {
  'src-marine': 'oslo',
  'src-eurostat': 'DEU',
  'src-holidays': 'POL',
}

/**
 * Рамка по умолчанию для показателя и агрегата: период описателя, значение
 * вида сущности, доступное источнику, форма «значение» — кроме compare.
 */
export function defaultFrameFor(descriptor: MetricDescriptor, aggregate: Aggregate): Frame {
  const entities: Frame['entities'] = {}
  if (descriptor.entityKind != null) {
    const preferred = SELF_CHECK_ENTITY[descriptor.sourceId]
    const first = preferred ?? ENTITY_VALUES[descriptor.entityKind][0]?.value
    if (first != null) {
      entities[descriptor.entityKind] = [first]
    }
  }
  let period: Frame['period'] = descriptor.defaultPeriod
  // У климата ряд начинается с 2025 года: изменение на окне по умолчанию
  // упирается в пустое прошлое, а на 2030 году проверяет механизм целиком.
  if (descriptor.sourceId === 'src-climate' && aggregate === 'change') {
    period = { kind: 'year', year: 2030 }
  }
  // Петиции — архив с окном 7 дней по умолчанию, но данные источника
  // заканчиваются раньше; 400 дней захватывает и текущее, и прошлое окно.
  if (descriptor.sourceId === 'src-politics') {
    period = { kind: 'lastDays', days: 400 }
  }
  return {
    metric: descriptor.id,
    aggregate,
    period,
    entities,
    mode: aggregate === 'compare' ? 'compare' : 'value',
    direction: null,
  }
}

/**
 * Один прогон самопроверки: все показатели каталога × агрегаты из supports.
 * Строки прогона пишутся одной транзакцией, затем журналы чистятся
 * (20 прогонов проверок, 5 000 вопросов). Ошибка записи в журнал не роняет
 * прогон — сводка всё равно возвращается.
 */
export async function runSelfCheck(nowMs: number): Promise<SelfCheckSummary | null> {
  if (running) {
    return null
  }
  running = true
  try {
    const ranAt = new Date(nowMs).toISOString()
    const rows: Array<{
      ran_at: string
      metric: string
      aggregate: string
      status: 'answer' | 'unknown' | 'error'
      ms: number
      error: string | null
    }> = []
    for (const descriptor of metricCatalog) {
      for (const aggregate of descriptor.supports) {
        const frame = defaultFrameFor(descriptor, aggregate)
        const started = Date.now()
        let status: 'answer' | 'unknown' | 'error'
        let error: string | null = null
        try {
          const answer = await answerFrame(frame)
          status = answer.status
        } catch (cause) {
          status = 'error'
          error = (cause instanceof Error ? cause.message : String(cause)).slice(0, 400)
        }
        rows.push({
          ran_at: ranAt,
          metric: descriptor.id,
          aggregate,
          status,
          ms: Date.now() - started,
          error,
        })
        // Запросы better-sqlite3 синхронные: уступаем цикл событий, чтобы
        // подграфа отвечала на запросы, пока идёт длинный прогон.
        await new Promise((resolve) => setImmediate(resolve))
      }
    }
    try {
      logOracleChecks(rows)
      pruneOracleLogs()
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      console.log(`[oracle] самопроверка: журнал не записан (${message})`)
    }
    const total = rows.length
    const answered = rows.filter((row) => row.status === 'answer').length
    const unknown = rows.filter((row) => row.status === 'unknown').length
    const errors = rows.filter((row) => row.status === 'error').length
    const maxMs = rows.reduce((best, row) => Math.max(best, row.ms), 0)
    const avgMs = total > 0 ? rows.reduce((sum, row) => sum + row.ms, 0) / total : 0
    const slow = [...rows]
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 5)
      .map((row) => ({ metric: row.metric, aggregate: row.aggregate, ms: row.ms }))
    console.log(
      `[oracle] самопроверка: ${total} рамок за ${((Date.now() - nowMs) / 1000).toFixed(1)}s — ответ ${answered}, не знает ${unknown}, ошибок ${errors}`,
    )
    return { ranAt, total, answered, unknown, errors, maxMs, avgMs, slow }
  } finally {
    running = false
  }
}
