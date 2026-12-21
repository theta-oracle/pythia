/**
 * Обратная связь «Ответ неверный» → минимальные регрессионные кейсы.
 *
 * Каждое обращение из `oracle_feedback` превращается в детерминированный
 * кейс: нормализованный вопрос и рамка ответа, на который пожаловались
 * (`forbidden`). Кейс ломает тест, пока оракул всё ещё отвечает этой же
 * рамкой; как только ответ изменился или стал честным отказом — тест
 * зелёный и остаётся храповиком. Идентификатор кейса — хеш вопроса и рамки,
 * поэтому повторные жалобы не плодят дубли, а ручные пометки (`dismissed`,
 * `expected`) сохраняются при следующих прогонах.
 */
import { createHash } from 'node:crypto'
import { findMetric, type Frame, type Period } from './catalog.js'
import { frameFromInput, type FrameInput } from './resolvers.js'
import { decide } from './decide/decide.js'
import { passGates, type GateResult } from './decide/gates.js'

export interface FeedbackSourceRow {
  id: number
  created_at: string
  question: string
  metric?: string | null
  frame: string | null
  comment?: string | null
}

/** Ручное уточнение ожиданий после разбора жалобы. */
export interface FeedbackCaseExpectation {
  /** Ожидаемые исходы ворот: answer | clarify | refuse | none. */
  outcome?: string[]
  /** Ожидаемый показатель; null допустим как осознанное уточнение. */
  metric?: string | null
  aggregate?: string | null
}

export interface FeedbackCase {
  id: string
  /** Нормализованный вопрос из обращения. */
  q: string
  comment: string | null
  reportedAt: string
  /** Рамка, с которой был дан ответ, названный неверным. */
  forbidden: Frame
  /** Уточнённое ожидание (если человек разобрал жалобу вручную). */
  expected?: FeedbackCaseExpectation
  /** Ложная тревога или случай без воспроизводимого теста. */
  dismissed?: boolean
}

export interface FeedbackCasesFile {
  version: 1
  cases: FeedbackCase[]
}

export interface SkippedFeedback {
  id: number
  question: string
  reason: string
}

export interface FeedbackMergeStats {
  rows: number
  added: number
  existing: number
  duplicates: number
  skipped: SkippedFeedback[]
}

export interface FeedbackMergeResult {
  file: FeedbackCasesFile
  stats: FeedbackMergeStats
  /** Какие кейсы добавлены именно этим прогоном. */
  addedIds: string[]
}

export interface FeedbackCaseVerdict {
  status: 'fixed' | 'reproduced' | 'dismissed'
  outcome: string | null
  frame: Frame | null
  reason: string
}

export type GateOf = (question: string) => GateResult

/** Ворота по вопросу без БД и сети — та же детерминированная основа, что в калибровке. */
export function gateOf(question: string): GateResult {
  return passGates(decide(question))
}

/** Вопрос из формы и журнала: без управляющих символов, лишних пробелов, до 500 знаков. */
export function normalizeFeedbackQuestion(raw: string): string {
  let cleaned = ''
  for (const char of raw) {
    const code = char.charCodeAt(0)
    cleaned += code < 32 || code === 127 ? ' ' : char
  }
  return cleaned
    .replace(/[\s\u00a0\u202f]+/g, ' ')
    .trim()
    .slice(0, 500)
}

function questionKey(question: string): string {
  // Регистр, «ё», пробелы и пунктуация не меняют кейс: «…сегодня?» и «…сегодня» — один вопрос.
  return normalizeFeedbackQuestion(question)
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function canonicalPeriod(period: Period): Period {
  switch (period.kind) {
    case 'lastDays':
    case 'nextDays':
      return { kind: period.kind, days: period.days }
    case 'weekday':
      return { kind: 'weekday', weekday: period.weekday }
    case 'month':
      return { kind: 'month', year: period.year, month: period.month }
    case 'year':
      return { kind: 'year', year: period.year }
    default:
      return { kind: period.kind }
  }
}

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

/** Рамка в каноническом виде: сущности без дублей и по алфавиту — сравнение не зависит от порядка. */
export function canonicalFrame(frame: Frame): Frame {
  const entities: Frame['entities'] = {}
  for (const kind of ENTITY_KINDS) {
    const values = frame.entities[kind]
    if (values != null && values.length > 0) {
      entities[kind] = [...new Set(values)].sort()
    }
  }
  return {
    metric: frame.metric,
    aggregate: frame.aggregate,
    period: canonicalPeriod(frame.period),
    entities,
    mode: frame.mode,
    direction: frame.direction,
    ...(frame.derive == null ? {} : { derive: frame.derive }),
  }
}

/** Стабильная подпись рамки для сравнения и дедупликации. */
export function frameKey(frame: Frame): string {
  return JSON.stringify(canonicalFrame(frame))
}

function parseReportedFrame(raw: string | null): Frame | null {
  if (raw == null || raw.trim().length === 0) {
    return null
  }
  try {
    const parsed = JSON.parse(raw) as FrameInput
    if (typeof parsed !== 'object' || parsed == null || parsed.period == null) {
      return null
    }
    if (typeof parsed.metric !== 'string' || findMetric(parsed.metric) == null) {
      return null
    }
    return canonicalFrame(frameFromInput(parsed))
  } catch {
    return null
  }
}

function caseKey(question: string, forbidden: Frame): string {
  return `${questionKey(question)}|${frameKey(forbidden)}`
}

export function feedbackCaseId(question: string, forbidden: Frame): string {
  const digest = createHash('sha256').update(caseKey(question, forbidden)).digest('hex')
  return `FB-${digest.slice(0, 8).toUpperCase()}`
}

/** Строка журнала → кейс; причина пропуска, если жалоба не даёт воспроизводимой рамки. */
export function buildFeedbackCase(
  row: FeedbackSourceRow,
  currentGate: GateOf = gateOf,
): { case: FeedbackCase } | { skipped: string } {
  const q = normalizeFeedbackQuestion(row.question)
  if (q.length < 2) {
    return { skipped: 'вопрос короче двух символов' }
  }
  let forbidden = parseReportedFrame(row.frame)
  if (forbidden == null) {
    // Жалоба без рамки: берём текущий ответ как ту рамку, которую увидел человек.
    const gate = currentGate(q)
    if (gate.outcome !== 'answer' || gate.frame == null) {
      return { skipped: 'в жалобе нет рамки, а сейчас ответа нет' }
    }
    forbidden = canonicalFrame(gate.frame)
  }
  const comment = row.comment?.trim()
  return {
    case: {
      id: feedbackCaseId(q, forbidden),
      q,
      comment: comment == null || comment.length === 0 ? null : comment,
      reportedAt: row.created_at,
      forbidden,
    },
  }
}

export function emptyFeedbackCases(): FeedbackCasesFile {
  return { version: 1, cases: [] }
}

/**
 * Добавляет новые жалобы в существующий файл кейсов. Ручные пометки
 * (`dismissed`, `expected`) не перезаписываются; дубли по вопросу и рамке
 * не создаются. Новые кейсы идут в порядке id обращения.
 */
export function mergeFeedbackCases(
  rows: readonly FeedbackSourceRow[],
  existing: FeedbackCasesFile,
  currentGate: GateOf = gateOf,
): FeedbackMergeResult {
  const cases = existing.cases.map((item) => ({ ...item }))
  const seen = new Set(cases.map((item) => caseKey(item.q, item.forbidden)))
  const stats: FeedbackMergeStats = {
    rows: rows.length,
    added: 0,
    existing: 0,
    duplicates: 0,
    skipped: [],
  }
  const addedIds: string[] = []
  const ordered = [...rows].sort((left, right) => left.id - right.id)
  for (const row of ordered) {
    const built = buildFeedbackCase(row, currentGate)
    if ('skipped' in built) {
      stats.skipped.push({
        id: row.id,
        question: normalizeFeedbackQuestion(row.question),
        reason: built.skipped,
      })
      continue
    }
    const item = built.case
    const key = caseKey(item.q, item.forbidden)
    if (seen.has(key)) {
      stats.duplicates += 1
      continue
    }
    seen.add(key)
    cases.push(item)
    stats.added += 1
    addedIds.push(item.id)
  }
  stats.existing = cases.length - stats.added
  return { file: { version: 1, cases }, stats, addedIds }
}

/** Вердикт кейса: воспроизводится ли ещё ответ, на который пожаловались. */
export function feedbackCaseVerdict(
  item: FeedbackCase,
  currentGate: GateOf = gateOf,
): FeedbackCaseVerdict {
  if (item.dismissed === true) {
    return { status: 'dismissed', outcome: null, frame: null, reason: 'отклонено при разборе' }
  }
  const gate = currentGate(item.q)
  const expected = item.expected
  const hasExpected =
    expected != null &&
    (expected.outcome != null || expected.metric !== undefined || expected.aggregate !== undefined)
  if (hasExpected) {
    const problems: string[] = []
    if (expected.outcome != null && !expected.outcome.includes(gate.outcome)) {
      problems.push(`ожидался исход ${expected.outcome.join('/')}, сейчас ${gate.outcome}`)
    }
    if (expected.metric !== undefined && (gate.frame?.metric ?? null) !== expected.metric) {
      problems.push(
        `ожидался показатель ${expected.metric ?? '—'}, сейчас ${gate.frame?.metric ?? '—'}`,
      )
    }
    if (
      expected.aggregate !== undefined &&
      (gate.frame?.aggregate ?? null) !== expected.aggregate
    ) {
      problems.push(
        `ожидалось действие ${expected.aggregate ?? '—'}, сейчас ${gate.frame?.aggregate ?? '—'}`,
      )
    }
    if (problems.length > 0) {
      return {
        status: 'reproduced',
        outcome: gate.outcome,
        frame: gate.frame,
        reason: problems.join('; '),
      }
    }
    return {
      status: 'fixed',
      outcome: gate.outcome,
      frame: gate.frame,
      reason: 'ожидание после разбора выполнено',
    }
  }
  if (gate.outcome !== 'answer' || gate.frame == null) {
    return {
      status: 'fixed',
      outcome: gate.outcome,
      frame: null,
      reason: `сейчас исход ${gate.outcome}`,
    }
  }
  if (frameKey(gate.frame) === frameKey(item.forbidden)) {
    return {
      status: 'reproduced',
      outcome: gate.outcome,
      frame: gate.frame,
      reason: `всё ещё отвечает той же рамкой: ${describeFrame(item.forbidden)}`,
    }
  }
  return {
    status: 'fixed',
    outcome: gate.outcome,
    frame: gate.frame,
    reason: `рамка изменилась: ${describeFrame(gate.frame)}`,
  }
}

function describePeriod(period: Period): string {
  switch (period.kind) {
    case 'lastDays':
      return `последние ${period.days} дн.`
    case 'nextDays':
      return `следующие ${period.days} дн.`
    case 'weekday':
      return `день недели ${period.weekday}`
    case 'month':
      return `${String(period.month).padStart(2, '0')}.${period.year}`
    case 'year':
      return `${period.year}`
    default:
      return period.kind
  }
}

/** Короткое человекочитаемое описание рамки для отчёта и сообщения теста. */
export function describeFrame(frame: Frame): string {
  const parts = [frame.metric, frame.aggregate, describePeriod(frame.period)]
  const entities = Object.entries(frame.entities)
    .filter((entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].length > 0)
    .map(([kind, values]) => `${kind}=${values.join(',')}`)
  if (entities.length > 0) {
    parts.push(entities.join(' '))
  }
  if (frame.mode !== 'value') {
    parts.push(frame.mode)
  }
  if (frame.direction != null) {
    parts.push(frame.direction)
  }
  return parts.join(' · ')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value != null && !Array.isArray(value)
}

function parseStoredFrame(value: unknown): Frame | null {
  if (
    !isRecord(value) ||
    typeof value.metric !== 'string' ||
    typeof value.aggregate !== 'string' ||
    !isRecord(value.period) ||
    typeof value.period.kind !== 'string' ||
    !isRecord(value.entities) ||
    typeof value.mode !== 'string'
  ) {
    return null
  }
  const entities: Frame['entities'] = {}
  for (const kind of ENTITY_KINDS) {
    const raw = value.entities[kind]
    if (raw == null) {
      continue
    }
    if (!Array.isArray(raw) || raw.some((entry) => typeof entry !== 'string')) {
      return null
    }
    if (raw.length > 0) {
      entities[kind] = [...raw]
    }
  }
  const periodRaw = value.period
  let period: Period
  switch (periodRaw.kind) {
    case 'lastDays':
    case 'nextDays':
      if (typeof periodRaw.days !== 'number') return null
      period = { kind: periodRaw.kind, days: periodRaw.days }
      break
    case 'weekday':
      if (typeof periodRaw.weekday !== 'number') return null
      period = { kind: 'weekday', weekday: periodRaw.weekday }
      break
    case 'month':
      if (typeof periodRaw.year !== 'number' || typeof periodRaw.month !== 'number') return null
      period = { kind: 'month', year: periodRaw.year, month: periodRaw.month }
      break
    case 'year':
      if (typeof periodRaw.year !== 'number') return null
      period = { kind: 'year', year: periodRaw.year }
      break
    case 'now':
    case 'today':
    case 'yesterday':
    case 'tomorrow':
    case 'dayAfterTomorrow':
    case 'weekend':
      period = { kind: periodRaw.kind }
      break
    default:
      return null
  }
  if (value.direction != null && value.direction !== 'up' && value.direction !== 'down') {
    return null
  }
  const derive = value.derive
  if (
    derive != null &&
    derive !== 'diff' &&
    derive !== 'ratio' &&
    derive !== 'sum' &&
    derive !== 'avg'
  ) {
    return null
  }
  const direction = value.direction ?? null
  return canonicalFrame({
    metric: value.metric,
    aggregate: value.aggregate as Frame['aggregate'],
    period,
    entities,
    mode: value.mode as Frame['mode'],
    direction,
    ...(derive == null ? {} : { derive }),
  })
}

/** Читает фикстуру кейсов и проверяет её форму; ошибка формата — исключение. */
export function parseFeedbackCasesFile(text: string): FeedbackCasesFile {
  const parsed: unknown = JSON.parse(text)
  if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.cases)) {
    throw new Error('файл кейсов обратной связи: ожидался объект версии 1 с массивом cases')
  }
  const cases: FeedbackCase[] = []
  const ids = new Set<string>()
  for (const [index, raw] of parsed.cases.entries()) {
    if (
      !isRecord(raw) ||
      typeof raw.id !== 'string' ||
      typeof raw.q !== 'string' ||
      raw.q.trim().length === 0 ||
      typeof raw.reportedAt !== 'string' ||
      (raw.comment !== null && raw.comment !== undefined && typeof raw.comment !== 'string')
    ) {
      throw new Error(`файл кейсов обратной связи: кейс №${index + 1} повреждён`)
    }
    const forbidden = parseStoredFrame(raw.forbidden)
    if (forbidden == null) {
      throw new Error(`файл кейсов обратной связи: кейс ${raw.id} без корректной рамки forbidden`)
    }
    if (ids.has(raw.id)) {
      throw new Error(`файл кейсов обратной связи: повторяется идентификатор ${raw.id}`)
    }
    ids.add(raw.id)
    const item: FeedbackCase = {
      id: raw.id,
      q: normalizeFeedbackQuestion(raw.q),
      comment:
        typeof raw.comment === 'string' && raw.comment.trim().length > 0 ? raw.comment : null,
      reportedAt: raw.reportedAt,
      forbidden,
    }
    if (raw.dismissed === true) {
      item.dismissed = true
    }
    if (isRecord(raw.expected)) {
      const expected: FeedbackCaseExpectation = {}
      if (Array.isArray(raw.expected.outcome)) {
        if (raw.expected.outcome.some((entry) => typeof entry !== 'string')) {
          throw new Error(`файл кейсов обратной связи: кейс ${raw.id}: expected.outcome не строки`)
        }
        expected.outcome = raw.expected.outcome as string[]
      }
      if (raw.expected.metric === null || typeof raw.expected.metric === 'string') {
        expected.metric = raw.expected.metric
      }
      if (raw.expected.aggregate === null || typeof raw.expected.aggregate === 'string') {
        expected.aggregate = raw.expected.aggregate
      }
      item.expected = expected
    }
    cases.push(item)
  }
  return { version: 1, cases }
}
