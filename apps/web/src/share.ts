import type { OracleFrameInput } from './graphql/oracle'

/**
 * Публичная ссылка на ответ: `/share?q=…` отдаёт OG-разметку и редиректит
 * человека в приложение. Функция чистая — origin передаётся явно (в UI —
 * window.location.origin), поэтому проверяется тестом без DOM.
 */
export function shareUrl(
  question: string,
  origin: string,
  frame?: OracleFrameInput | null,
): string {
  const base = origin.replace(/\/+$/, '')
  const plain = `${base}/share?q=${encodeURIComponent(question.trim())}`
  return frame == null ? plain : `${plain}&frame=${encodeAskFrame(frame)}`
}

/** Адрес приложения для того же вопроса (редирект со страницы /share). */
export function askHash(question: string, frame?: OracleFrameInput | null): string {
  const trimmed = question.trim()
  if (trimmed.length === 0) {
    return '#ask'
  }
  const params = new URLSearchParams({ q: trimmed })
  if (frame != null) {
    params.set('frame', encodeAskFrame(frame))
  }
  return `#ask?${params.toString()}`
}

const MAX_FRAME_LENGTH = 2048

const PERIOD_KINDS = new Set([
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
const AGGREGATES = new Set([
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
const MODES = new Set(['VALUE', 'RANK', 'COMPARE'])
const ENTITY_KINDS = [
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * Рамка выбранного варианта уточнения в адресе приложения: компактный
 * base64url от JSON без `__typename`. Нужна, чтобы ссылка `#ask?q=…&frame=…`
 * открывала уже выбранный ответ, а не повторяла уточнение.
 */
export function encodeAskFrame(frame: OracleFrameInput): string {
  const source = {
    metric: frame.metric,
    aggregate: frame.aggregate,
    period: {
      kind: frame.period.kind,
      days: numberOrNull(frame.period.days),
      year: numberOrNull(frame.period.year),
      month: numberOrNull(frame.period.month),
      weekday: numberOrNull(frame.period.weekday),
    },
    entities: Object.fromEntries(
      ENTITY_KINDS.map((kind) => [
        kind,
        Array.isArray(frame.entities[kind]) ? [...frame.entities[kind]] : [],
      ]),
    ),
    mode: frame.mode,
    direction: frame.direction === 'UP' || frame.direction === 'DOWN' ? frame.direction : null,
  }
  const bytes = new TextEncoder().encode(JSON.stringify(source))
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

/** Разбор `frame` из адреса; битое или чужое значение — null (обычный вопрос). */
export function decodeAskFrame(raw: string | null | undefined): OracleFrameInput | null {
  if (raw == null || raw.length === 0 || raw.length > MAX_FRAME_LENGTH) {
    return null
  }
  try {
    const base64 = raw.replaceAll('-', '+').replaceAll('_', '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const binary = atob(padded)
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
    return normalizeFrame(parsed)
  } catch {
    return null
  }
}

function normalizeFrame(value: unknown): OracleFrameInput | null {
  if (!isRecord(value)) {
    return null
  }
  const { metric, aggregate, period, entities, mode, direction } = value
  if (typeof metric !== 'string' || metric.length === 0 || metric.length > 80) {
    return null
  }
  if (typeof aggregate !== 'string' || !AGGREGATES.has(aggregate)) {
    return null
  }
  if (typeof mode !== 'string' || !MODES.has(mode)) {
    return null
  }
  if (direction !== null && direction !== 'UP' && direction !== 'DOWN') {
    return null
  }
  if (!isRecord(period) || typeof period.kind !== 'string' || !PERIOD_KINDS.has(period.kind)) {
    return null
  }
  const list = (kind: (typeof ENTITY_KINDS)[number]): string[] => {
    const source = isRecord(entities) ? entities[kind] : null
    if (!Array.isArray(source)) {
      return []
    }
    return source.filter(
      (entry): entry is string =>
        typeof entry === 'string' && entry.length > 0 && entry.length <= 120,
    )
  }
  const normalizedEntities: OracleFrameInput['entities'] = {
    location: list('location'),
    currency: list('currency'),
    country: list('country'),
    economy: list('economy'),
    fuel: list('fuel'),
    project: list('project'),
    package: list('package'),
    topic: list('topic'),
    team: list('team'),
  }
  return {
    metric,
    aggregate,
    period: {
      kind: period.kind,
      days: numberOrNull(period.days),
      year: numberOrNull(period.year),
      month: numberOrNull(period.month),
      weekday: numberOrNull(period.weekday),
    },
    entities: normalizedEntities,
    mode,
    direction,
  }
}
