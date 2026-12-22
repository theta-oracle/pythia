/**
 * Движок рамки оракула: принимает рамку (показатель × сущности × период ×
 * агрегат × форма) и детерминированно считает ответ. Ряды достаются тонкой
 * SQL-функцией по описателю (каждый запрос ходит по существующему индексу —
 * границы периода лексикографические, поэтому годятся и датам, и датам-времени),
 * агрегаты — чистые функции над точками { t, v, e }.
 *
 * Правила формы ответа (сверка владельца 08.12):
 *  - value без сущностей — агрегат по всем строкам показателя, одно значение;
 *  - список по сущностям — только когда сущности заданы явно, режим compare
 *    или rank, либо у вида ровно два значения (город, проект);
 *  - главное значение списка — лучшее по worse (при worse null — первое по
 *    убыванию);
 *  - одна валюта в рамке — «валюта к евро» (1/котировка); две — пара;
 *    изменение курса считается по котировке «единиц валюты за евро»;
 *  - тема фильтрует ленту полнотекстовым поиском; сущность, которую
 *    показатель не потребляет, — честный unknown, а не игнор.
 */

/**
 * Единое правило курса (сверка владельца 08.12, вторая правка):
 *  - котировка X к евро: евро за 1 единицу X = 1 / rate(EUR→X), в ответе
 *    «доллар США → евро: 0,9204 € за 1 $»;
 *  - пара [A, B]: единиц B за 1 A = rate(EUR→B) / rate(EUR→A),
 *    [EUR, USD] → 1,0865 $ за 1 €;
 *  - change для X — изменение стоимости X в евро:
 *    value = (r_prev / r_now − 1) × 100, где r — котировка «единиц X за 1 €»,
 *    r_now — последнее значение периода, r_prev — последнее в предыдущем окне;
 *    value > 0 → «X подорожал к евро», value < 0 → «X подешевел»;
 *    для пары [A, B] — то же относительно B: value = (r_now / r_prev − 1) × 100
 *    на ряде «единиц B за 1 A».
 */

// ---------- Швы ADR-013: движок не знает доменов Pythia ----------
// Хранилище и поиск по месту подключает потребитель (Pythia — в entries/core);
// формат чисел и подписи — поля описателей. База по умолчанию — та же, что у
// Pythia: движок работает и без регистрации, подмена — для второго домена.

import type { Database } from 'better-sqlite3'
import { formatRate, formatRu, formatSignedPct } from './format.js'
import { getDataUntil as defaultGetDataUntil, getDb as defaultGetDb } from '../../db.js'
import { locationTimeZone, localNowMs } from '../location-timezone.js'
import { nowMs as clockNow } from '../../clock.js'

/** Доступ к рядам показателей: база и свежесть источников. */
export interface OracleStorage {
  getDb(): Database
  getDataUntil(sourceId: string): string | null
}

let storage: OracleStorage = {
  getDb: defaultGetDb,
  getDataUntil: defaultGetDataUntil,
}

/** Подключение хранилища; подменяет потребитель (второй домен). */
export function setOracleStorage(value: OracleStorage): void {
  storage = value
}

const getDb = (): Database => storage.getDb()

const getDataUntil = (sourceId: string): string | null => storage.getDataUntil(sourceId)

/** Сравнение варианта сущности с местом в данных (entityMatch: 'search'). */
export type OraclePlaceMatcher = (variant: string, place: string) => boolean

let placeMatcher: OraclePlaceMatcher = (variant, place) =>
  place.toLowerCase().includes(variant.toLowerCase())

/** Подключение сопоставления мест; по умолчанию — подстрока. */
export function setOraclePlaceMatcher(matcher: OraclePlaceMatcher): void {
  placeMatcher = matcher
}

import {
  EntityResolveError,
  ENTITY_VALUES,
  currencyGenitive,
  entityKindWord,
  findMetric,
  resolveExplicit,
  unconsumedEntityKind,
  type Aggregate,
  type AnswerMode,
  type Direction,
  type EntityValue,
  type EntityKind,
  type Frame,
  type MetricDescriptor,
  type OracleAnswer,
  type OracleAnswerItem,
} from './catalog.js'
import {
  isFutureRange,
  periodRange,
  periodText,
  previousRange,
  shiftDay,
  utcDay,
  type Range,
} from './period.js'
import {
  formatCompactRu,
  formatLocalTime,
  fmtDayShort,
  fmtFetchTime,
  fmtMoment,
  pluralRu,
} from './format.js'

const DAY_MS = 86_400_000

// ---------- Точки ряда и чистые агрегаты ----------

/** Точка ряда: момент, значение, значение сущности (place/fuel/project). */
export interface Point {
  t: string
  v: number
  e?: string
}

/** Последняя точка ряда; пустой ряд — null. */
export function lastOf(points: Point[]): Point | null {
  return points.length > 0 ? (points[points.length - 1] ?? null) : null
}

/** Среднее; пустой ряд — null. */
export function avgOf(points: Point[]): number | null {
  if (points.length === 0) {
    return null
  }
  return points.reduce((sum, point) => sum + point.v, 0) / points.length
}

/** Экстремум ('max' | 'min'); при равенстве выигрывает более ранний момент. */
export function extremeOf(points: Point[], direction: 'max' | 'min'): Point | null {
  let best: Point | null = null
  for (const point of points) {
    if (best == null) {
      best = point
      continue
    }
    if (direction === 'max' ? point.v > best.v : point.v < best.v) {
      best = point
    }
  }
  return best
}

/** Сумма значений (для счётных рядов — число событий). */
export function sumOf(points: Point[]): number {
  return points.reduce((sum, point) => sum + point.v, 0)
}

/** Результат change: чистая функция для тестов. */
export type ChangeResult =
  | { kind: 'ok'; cur: number; base: number; delta: number; pct: number | null }
  | { kind: 'empty-cur' }
  | { kind: 'empty-prev' }
  | { kind: 'zero-base' }

/**
 * Изменение: период против предыдущего периода той же длины. charSum —
 * характеристика периода «сумма» (счётные ряды) или «среднее». При
 * change: 'percent' и нулевой базе — zero-base; 'points' считает разность
 * так же, как 'absolute' — оформление процентами делает слой значения.
 */
export function changeBetween(
  curPoints: Point[],
  prevPoints: Point[],
  charSum: boolean,
  expression: 'percent' | 'absolute' | 'points',
): ChangeResult {
  if (curPoints.length === 0) {
    return { kind: 'empty-cur' }
  }
  const cur = charSum ? sumOf(curPoints) : avgOf(curPoints)
  if (cur == null) {
    return { kind: 'empty-cur' }
  }
  if (prevPoints.length === 0) {
    return { kind: 'empty-prev' }
  }
  const base = charSum ? sumOf(prevPoints) : avgOf(prevPoints)
  if (base == null) {
    return { kind: 'empty-prev' }
  }
  const delta = cur - base
  if (expression === 'percent') {
    if (base === 0) {
      return { kind: 'zero-base' }
    }
    return { kind: 'ok', cur, base, delta, pct: (delta / base) * 100 }
  }
  return { kind: 'ok', cur, base, delta, pct: null }
}

/** Слово отклонения от нормы: «холоднее», «теплее» или «на уровне обычного». */
export function relativeWord(delta: number, quiet = 1): 'холоднее' | 'теплее' | 'обычное' {
  if (Math.abs(delta) < quiet) {
    return 'обычное'
  }
  return delta < 0 ? 'холоднее' : 'теплее'
}

/**
 * Направление стоимости валюты: value — изменение стоимости X в евро
 * (положительное — X подорожал к евро, отрицательное — подешевел).
 */
export function fxDirectionWord(value: number): 'подорожал' | 'подешевел' | 'без изменений' {
  if (Math.abs(value) < 0.05) {
    return 'без изменений'
  }
  return value > 0 ? 'подорожал' : 'подешевел'
}

/** Род главного слова названия валюты: «доллар США» — он, «крона» — она, «песо» — оно. */
const FX_GENDER: ReadonlyArray<readonly [RegExp, 'm' | 'f' | 'n']> = [
  [
    /(?<![а-яё])(доллар|фунт|франк|лей|форинт|злотый|юань|реал|рэнд|ренд|шекель|динар|бат|ринггит|рубль)(?![а-яё])/i,
    'm',
  ],
  [/(?<![а-яё])(иена|крона|рупия|лира|вона|гривна)(?![а-яё])/i, 'f'],
  [/(?<![а-яё])(евро|песо|дирхам)(?![а-яё])/i, 'n'],
]

/**
 * Слово изменения в роде валюты: «крона подешевела», «доллар подорожал»,
 * «песо подорожало». Без названия опорного слова род берётся по последней
 * букве подписи.
 */
export function fxDirectionWordFor(label: string, value: number): string {
  const word = fxDirectionWord(value)
  if (word === 'без изменений') {
    return word
  }
  const hit = FX_GENDER.find(([pattern]) => pattern.test(label))
  const last = label.trim().slice(-1).toLowerCase()
  const gender = hit?.[1] ?? (/[ая]/.test(last) ? 'f' : /[ое]/.test(last) ? 'n' : 'm')
  if (word === 'подорожал') {
    return gender === 'f' ? 'подорожала' : gender === 'n' ? 'подорожало' : word
  }
  return gender === 'f' ? 'подешевела' : gender === 'n' ? 'подешевело' : word
}

/** Изменение стоимости X в евро, %: r_prev / r_now − 1 (котировки «X за 1 €»). */
export function fxChangeValue(rPrev: number, rNow: number): number {
  return (rPrev / rNow - 1) * 100
}

// ---------- Характеристика периода ----------

/** Счётный ряд: каждая точка — «1» (сырые события) или count(*) по дням. */
function isCountCharacteristic(descriptor: MetricDescriptor): boolean {
  const value = descriptor.series?.value ?? ''
  return value === '1' || /\bcount\s*\(/i.test(value)
}

/** Ряд сгруппирован по дням (значение — агрегатное выражение). */
function isGroupedSeries(descriptor: MetricDescriptor): boolean {
  const value = descriptor.series?.value ?? ''
  return /\b(?:count|sum|avg|max|min)\s*\(/i.test(value)
}

// ---------- Полнота окна ----------

/**
 * Источники с непрерывным рядом (час за часом без законных дыр): для них
 * редкое покрытие окна — признак лага архива. У курсов выходные, у вики
 * окно сбора — редкость там не ошибка.
 */
const CONTINUOUS_SOURCES = new Set(['src-weather', 'src-air', 'src-carbon'])

/** Сколько разных дней покрыто точками ряда. */
export function coveredDays(points: Point[]): number {
  return new Set(points.map((point) => point.t.slice(0, 10))).size
}

/** Окно покрыто меньше половины дней? — только для lastDays от трёх. */
export function isSparse(points: Point[], windowDays: number): boolean {
  return coveredDays(points) * 2 < windowDays
}

/** Свежесть источника словами: «2 дек, 23:00», а голый год — «2025 годом». */
function dataUntilText(until: string): string {
  const year = until.match(/^(\d{4})(?:-(?:12-31|01-01))?$/)
  return year != null ? `${year[1]} годом` : fmtMoment(until)
}

/**
 * Причина «редкого окна»: avg/min/max/change/vs_normal по окну, покрытому
 * меньше чем наполовину, честно отказывают («за неделю данных нет: …»).
 */
export function sparseReason(sourceId: string, windowDays: number): string {
  const until = getDataUntil(sourceId)
  const tail = until == null ? '' : `: данные источника заканчиваются ${dataUntilText(until)}`
  const what =
    windowDays === 7
      ? 'за неделю'
      : `за ${windowDays} ${pluralRu(windowDays, ['день', 'дня', 'дней'])}`
  return `${what} данных нет${tail}`
}

/** Проверка окна на редкость; null — окно достаточное или правило не применимо. */
function sparseCheck(descriptor: MetricDescriptor, frame: Frame, points: Point[]): string | null {
  if (frame.period.kind !== 'lastDays' || frame.period.days < 3) {
    return null
  }
  if (!CONTINUOUS_SOURCES.has(descriptor.sourceId)) {
    return null
  }
  if (!isSparse(points, frame.period.days)) {
    return null
  }
  return sparseReason(descriptor.sourceId, frame.period.days)
}

/** Диапазон дней ряда для пояснения: «2 дек» или «2–4 дек». */
export function coverageSpan(points: Point[]): string | null {
  const days = [...new Set(points.map((point) => point.t.slice(0, 10)))].sort()
  const first = days[0]
  const last = days[days.length - 1]
  if (first == null || last == null) {
    return null
  }
  if (days.length === 1 || first === last) {
    return fmtDayShort(first)
  }
  if (first.slice(0, 7) === last.slice(0, 7)) {
    return `${Number(first.slice(8, 10))}–${fmtDayShort(last)}`
  }
  return `${fmtDayShort(first)}–${fmtDayShort(last)}`
}

// ---------- Загрузка рядов и записей ----------

/** Разобранные варианты места на сущность: поиск читает одну сущность рядом. */
const PLACE_VARIANTS = new WeakMap<EntityValue, string[]>()

function placeMatches(entity: EntityValue, place: string | undefined): boolean {
  if (place == null || place.length === 0) {
    return false
  }
  let variants = PLACE_VARIANTS.get(entity)
  if (variants == null) {
    variants = [entity.value, entity.label, ...(entity.aliases ?? [])].filter(
      (variant) => variant.length >= 2,
    )
    PLACE_VARIANTS.set(entity, variants)
  }
  return variants.some((variant) => placeMatcher(variant, place))
}

/**
 * Полнотекстовый терм ленты: каждое слово — префиксный терм в кавычках,
 * тот же механизм, что в резолверах ленты (hn_stories_fts).
 */
export function ftsCondition(term: string): { sql: string; param: string } | null {
  const words = term
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `"${word.replaceAll('"', '')}"*`)
    .join(' ')
  if (words.length === 0) {
    return null
  }
  return {
    sql: 'id IN (SELECT rowid FROM hn_stories_fts WHERE hn_stories_fts MATCH ?)',
    param: words,
  }
}

/** Тема в рамке фильтрует таблицу ленты? (вики тем не потребляет.) */
function topicFilter(
  descriptor: MetricDescriptor,
  entity: EntityValue | null,
): {
  sql: string
  param: string
} | null {
  if (
    entity == null ||
    descriptor.entityKind !== 'topic' ||
    entity.value.trim().length === 0 ||
    descriptor.series?.table !== 'hn_stories'
  ) {
    return null
  }
  return ftsCondition(entity.value)
}

/**
 * Ряд по описателю и границам: тонкий SQL по индексу времени; фильтр
 * сущности — равенство в SQL либо русский поиск по месту в памяти; тема
 * фильтрует ленту через FTS.
 */
export function loadSeries(
  descriptor: MetricDescriptor,
  range: Range,
  entity: EntityValue | null,
): Point[] {
  const series = descriptor.series
  if (series == null) {
    return []
  }
  const conditions = [`${series.time} >= ?`, `${series.time} <= ?`]
  const params: Array<string | number> = [range.from, range.to]
  const search = series.entityMatch === 'search'
  if (series.entityColumn != null && !search && entity != null && entity.value !== '') {
    conditions.push(`${series.entityColumn} = ?`)
    params.push(entity.value)
  }
  const fts = topicFilter(descriptor, entity)
  if (fts != null) {
    conditions.push(fts.sql)
    params.push(fts.param)
  }
  if (series.where != null) {
    conditions.push(`(${series.where})`)
  }
  const groupBy = isGroupedSeries(descriptor) ? ` GROUP BY ${series.time}` : ''
  const columns = [`${series.time} AS t`, `${series.value} AS v`]
  if (series.entityColumn != null) {
    columns.push(`${series.entityColumn} AS e`)
  }
  const sql = `SELECT ${columns.join(', ')} FROM ${series.table}
   WHERE ${conditions.join(' AND ')}${groupBy}
   ORDER BY ${series.time} ASC`
  const rows = getDb()
    .prepare(sql.replaceAll(/\s+/g, ' '))
    .all(...params) as Array<{ t: string; v: number | null; e?: string | null }>
  const points: Point[] = []
  for (const row of rows) {
    if (row.v == null) {
      continue
    }
    points.push({ t: String(row.t), v: Number(row.v), e: row.e ?? undefined })
  }
  if (series.entityColumn != null && search && entity != null && entity.value !== '') {
    return points.filter((point) => placeMatches(entity, point.e))
  }
  return points
}

// ---------- Покрытие данных ----------

/** Границы фактических данных ряда: первая и последняя метки времени. */
export interface Coverage {
  first: string
  last: string
}

/**
 * Причина «период вне покрытия данных» (дефект: ноль вместо честного «не
 * знаю»): период целиком раньше данных — «данные начинаются …», целиком
 * позже — «данные заканчиваются …», у прогноза — горизонт. null — период
 * пересекается с данными: ноль внутри покрытия честный («событий не было»).
 */
export function coverageReason(
  coverage: Coverage | null,
  range: Range,
  horizonDays?: number,
  liveEvents = false,
  nowMs: number = clockNow(),
): string | null {
  if (coverage == null) {
    return null
  }
  if (range.to < coverage.first) {
    return `за этот период данных нет — данные начинаются ${fmtMoment(coverage.first)}`
  }
  if (range.from > coverage.last) {
    // Живая лента событий (землетрясения, истории): после полуночи «сегодня»
    // может не иметь ни одного события — это честный ноль, а не «нет данных»,
    // пока лента свежая (последнее событие не старше двух суток) и период
    // не уходит в будущее.
    const lastMs = Date.parse(coverage.last)
    const freshFeed =
      liveEvents &&
      Number.isFinite(lastMs) &&
      nowMs - lastMs <= 48 * 60 * 60 * 1000 &&
      Date.parse(range.from) <= nowMs
    if (!freshFeed) {
      return horizonDays == null
        ? `за этот период данных нет — данные заканчиваются ${fmtMoment(coverage.last)}`
        : `прогноз есть только на ${formatRu(horizonDays)} ${pluralRu(horizonDays, [
            'день',
            'дня',
            'дней',
          ])} вперёд`
    }
  }
  return null
}

/**
 * Границы данных для задач рамки — одна выгрузка на показатель: границы по
 * каждой сущности (равенство в SQL) и по ряду целиком. Поиск по месту
 * (землетрясения) и счётные ряды — всегда по окну источника: страна с
 * редкими событиями молчит неделями, и её ноль внутри окна источника
 * честный. Сущности нет в данных вовсе — окно показателя, не выдуманные
 * границы.
 */
function coverageLoader(
  descriptor: MetricDescriptor,
  aggregate: Aggregate,
): (job: EntityJob) => Coverage | null {
  const series = descriptor.series
  if (series == null) {
    return () => null
  }
  const where = series.where == null ? '' : ` WHERE (${series.where})`
  // Границы по сущности считаем лениво (MIN/MAX по индексу сущности), а не
  // GROUP BY по всей таблице на каждый вопрос: на 2,2 млн наблюдений погоды
  // общий проход занимал ~450 мс и блокировал событийный цикл под нагрузкой.
  const entityBounds = new Map<string, Coverage | null>()
  const entityCoverage = (value: string): Coverage | null => {
    const cached = entityBounds.get(value)
    if (cached !== undefined) {
      return cached
    }
    const whereEntity = series.where == null ? '' : `(${series.where}) AND `
    const row = getDb()
      .prepare(
        `SELECT MIN(${series.time}) AS first, MAX(${series.time}) AS last FROM ${series.table} WHERE ${whereEntity}${series.entityColumn} = ?`,
      )
      .get(value) as { first: string | null; last: string | null } | undefined
    const coverage =
      row?.first == null || row.last == null
        ? null
        : { first: String(row.first), last: String(row.last) }
    entityBounds.set(value, coverage)
    return coverage
  }
  let whole: Coverage | null | undefined
  const wholeCoverage = (): Coverage | null => {
    if (whole === undefined) {
      const row = getDb()
        .prepare(
          `SELECT MIN(${series.time}) AS first, MAX(${series.time}) AS last FROM ${series.table}${where}`,
        )
        .get() as { first: string | null; last: string | null } | undefined
      whole =
        row?.first == null || row.last == null
          ? null
          : { first: String(row.first), last: String(row.last) }
    }
    return whole
  }
  return (job) => {
    if (
      job.pair != null ||
      job.ref.value === '' ||
      series.entityColumn == null ||
      series.entityMatch === 'search' ||
      aggregate === 'count'
    ) {
      return wholeCoverage()
    }
    return entityCoverage(job.ref.value) ?? wholeCoverage()
  }
}

/**
 * Выражение значения записи: первый элемент ORDER BY без направления.
 * Выражение может быть составным («home_goals + away_goals DESC»).
 */
export function recordValueColumn(order: string): string | null {
  const first = order.split(',')[0]?.trim() ?? ''
  const expression = first.replace(/\s+(?:ASC|DESC)\s*$/i, '').trim()
  return expression.length === 0 ? null : expression
}

/** Разворот направления ORDER BY: максимум ↔ минимум по тому же описателю. */
export function flipOrder(order: string): string {
  return order
    .replaceAll(/\bDESC\b/g, '\u0001')
    .replaceAll(/\bASC\b/g, 'DESC')
    .replaceAll('\u0001', 'ASC')
}

interface RecordRow {
  title: string | null
  v: number
  t: string | null
}

/**
 * Запись-рекорд по описателю: верхняя строка ORDER BY в границах периода.
 * Для русского поиска по месту кандидатский пул ограничен 500 строками.
 * orderOverride переворачивает направление (max ↔ min по тем же записям).
 */
export function loadRecord(
  descriptor: MetricDescriptor,
  range: Range,
  entity: EntityValue | null,
  orderOverride?: string,
): RecordRow | null {
  const records = descriptor.records
  if (records == null) {
    return null
  }
  const order = orderOverride ?? records.order
  const valueColumn = recordValueColumn(order)
  if (valueColumn == null) {
    return null
  }
  const search = records.entityMatch === 'search'
  const timeValue = records.valueKind === 'time'
  const selectValue = timeValue
    ? `${records.timeColumn ?? valueColumn} AS v`
    : `${valueColumn} AS v`
  const conditions: string[] = []
  const params: Array<string | number> = []
  if (records.timeColumn != null) {
    conditions.push(`${records.timeColumn} >= ?`, `${records.timeColumn} <= ?`)
    params.push(range.from, range.to)
  }
  if (records.entityColumn != null && !search && entity != null && entity.value !== '') {
    conditions.push(`${records.entityColumn} = ?`)
    params.push(entity.value)
  }
  const fts =
    entity != null && descriptor.entityKind === 'topic' && records.table === 'hn_stories'
      ? ftsCondition(entity.value)
      : null
  if (fts != null) {
    conditions.push(fts.sql)
    params.push(fts.param)
  }
  const where = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''
  const searchColumn = records.entityColumn != null && search ? records.entityColumn : null
  const sql = `SELECT ${records.titleColumn} AS title, ${selectValue},
       ${records.timeColumn ?? 'NULL'} AS t${searchColumn == null ? '' : `, ${searchColumn} AS e`}
     FROM ${records.table}${where}
     ORDER BY ${order}
     LIMIT ?`
  const limit = search ? 500 : 1
  const rows = getDb()
    .prepare(sql.replaceAll(/\s+/g, ' '))
    .all(...params, limit) as Array<{
    title: string | null
    v: number | string | null
    t: string | null
    e?: string | null
  }>
  for (const row of rows) {
    if (row.v == null) {
      continue
    }
    if (
      search &&
      entity != null &&
      entity.value !== '' &&
      !placeMatches(entity, row.e ?? undefined)
    ) {
      continue
    }
    if (timeValue) {
      return { title: row.title, v: 0, t: row.t ?? String(row.v) }
    }
    const numeric = Number(row.v)
    if (!Number.isFinite(numeric)) {
      return null
    }
    return { title: row.title, v: numeric, t: row.t }
  }
  return null
}

// ---------- Форматирование ----------

/** Показатели с дробными значениями (измерения и доли). */
const ONE_DIGIT = new Set([
  'weather.temperature',
  'weather.wind',
  'weather.precipitation',
  'air.aqi',
  'air.pm25',
  'air.pm10',
  'geo.magnitude',
  'energy.fuel_share',
  'forecast.temperature',
  'forecast.temperature_max',
  'forecast.temperature_min',
  'forecast.precipitation_sum',
  'forecast.wind_gusts',
  'forecast.uv_index',
  'macro.life_expectancy',
  'macro.co2_emissions',
  'macro.inflation',
  'space.kp_index',
  'marine.wave_height',
  'marine.wave_period',
  'marine.sea_temperature',
  'climate.temperature',
  'climate.temperature_max',
  'climate.precipitation',
  'owid.renewables_share',
  'owid.nuclear_share',
  'owid.internet_users',
])

/**
 * Число по правилам языка: дробные — один знак; целые — без «,0» («95»,
 * а не «95,0»), кроме показателей, где дробная шкала нормативна (доля
 * топлива: «5,0 %», чтобы все соседи по списку были с одним знаком);
 * курсы — как в данных, до четырёх знаков; моменты местного времени —
 * «09:14»; большие числа — компактно («9,1 млн», «918,3 млрд»).
 */
export function formatMetricValue(descriptor: MetricDescriptor, value: number): string {
  if (descriptor.valueKind === 'localTime') {
    return formatLocalTime(value)
  }
  if (descriptor.compactValue === true) {
    return formatCompactRu(value)
  }
  if (descriptor.id === 'fx.rate') {
    return formatRate(value)
  }
  if (descriptor.id === 'energy.fuel_share') {
    return formatRu(value, 1)
  }
  const digits = ONE_DIGIT.has(descriptor.id) ? 1 : 0
  const rounded = Number(value.toFixed(digits))
  return formatRu(rounded, Number.isInteger(rounded) ? 0 : digits)
}

function formatUnitValue(descriptor: MetricDescriptor, value: number): string {
  const text = formatMetricValue(descriptor, value)
  return descriptor.unit == null ? text : `${text} ${descriptor.unit}`
}

function signedWithUnit(descriptor: MetricDescriptor, delta: number): string {
  const magnitude =
    descriptor.compactValue === true
      ? formatCompactRu(Math.abs(delta))
      : formatMetricValue(descriptor, Math.abs(delta))
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : ''
  const unit = descriptor.unit == null ? '' : ` ${descriptor.unit}`
  return `${sign}${magnitude}${unit}`
}

/**
 * Изменение величины, которая сама измеряется в процентах: разность в
 * процентных пунктах — «+0,6 п.п.», а не относительное изменение процента.
 * Один знак всегда — мелкая разница не прячется в «+0 п.п.».
 */
export function signedPointsText(delta: number): string {
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : ''
  return `${sign}${formatRu(Math.abs(delta), 1)} п.п.`
}

/** Значение агрегата для карточки: change — со знаком, best_time — момент (без единицы). */
export function aggregateValueText(
  descriptor: MetricDescriptor,
  aggregate: Aggregate,
  core: { v?: number; t?: string | null },
  nowMs: number,
): { value: string; unit?: string } {
  if (aggregate === 'change') {
    if (descriptor.change === 'points') {
      return { value: signedPointsText(core.v ?? 0) }
    }
    return {
      value:
        descriptor.change === 'percent'
          ? formatSignedPct(core.v ?? 0)
          : signedWithUnit(descriptor, core.v ?? 0),
    }
  }
  if (aggregate === 'best_time') {
    // значение — момент; величина с единицей живёт в пояснении
    return { value: core.t == null ? '' : bestMomentText(core.t, nowMs) }
  }
  if (aggregate === 'top' && descriptor.records?.valueKind === 'time') {
    return { value: core.t == null ? '' : fmtMoment(core.t) }
  }
  return { value: formatMetricValue(descriptor, core.v ?? 0), unit: descriptor.unit }
}

function countPart(points: number, grouped: boolean, sourceId: string): string {
  if (grouped) {
    return `${formatRu(points)} ${pluralRu(points, ['день', 'дня', 'дней'])} с данными`
  }
  if (sourceId === 'src-weather' || sourceId === 'src-air') {
    return `${formatRu(points)} ${pluralRu(points, ['часовое наблюдение', 'часовых наблюдения', 'часовых наблюдений'])}`
  }
  return `${formatRu(points)} ${pluralRu(points, ['запись', 'записи', 'записей'])}`
}

/**
 * Пояснение счёта: ноль внутри покрытия данных — «событий не было» (дефект:
 * «0 событий» читался как «данных нет», хотя окно внутри покрытия), у ряда
 * по дням — «дней с данными нет».
 */
export function countDetailText(core: { v?: number; n?: number; grouped?: boolean }): string {
  const zero = (core.v ?? 0) === 0
  if (core.grouped ?? false) {
    return zero
      ? 'дней с данными нет'
      : `${formatRu(core.n ?? 0)} ${pluralRu(core.n ?? 0, ['день', 'дня', 'дней'])} с данными`
  }
  return zero
    ? 'событий не было'
    : `${formatRu(core.n ?? 0)} ${pluralRu(core.n ?? 0, ['событие', 'события', 'событий'])}`
}

/** Фраза места: «в Минске», «доллар США → евро», «по месту: Япония»; пусто — без места. */
function placePart(descriptor: MetricDescriptor, entity: EntityValue): string {
  if (entity.value === '' && entity.label === '') {
    return descriptor.entityKind === 'location' && descriptor.entityOptional === true
      ? 'по всем городам'
      : ''
  }
  switch (descriptor.entityKind) {
    case 'location': {
      // Предложная форма — из словаря («в Минске»); нет — русская подпись.
      if (entity.inLabel != null) {
        return `в ${entity.inLabel}`
      }
      if (entity.label !== '' && entity.label !== entity.value) {
        return `в ${entity.label}`
      }
      // Незнакомая локация: сырой идентификатор на экране недопустим.
      return ''
    }
    case 'currency':
      return `евро → ${entity.label}`
    case 'country':
      return `по месту: ${entity.label}`
    case 'economy':
      return `по стране: ${entity.label}`
    case 'fuel':
      return entity.label
    case 'project':
      return entity.label
    case 'package':
      return entity.label.length > 0 ? `пакет ${entity.label}` : ''
    case 'team':
      return entity.label.length > 0 ? `команда «${entity.label}»` : ''
    case 'topic':
      return entity.label.length > 0 ? `по теме: ${entity.label}` : ''
    default:
      return ''
  }
}

/** Период в словах для пояснения; у best_time — «на сегодня/на завтра». */
function periodPhrase(period: Frame['period'], aggregate: Aggregate, nowMs: number): string {
  if (aggregate === 'best_time') {
    if (period.kind === 'today') return 'на сегодня'
    if (period.kind === 'tomorrow') return 'на завтра'
    if (period.kind === 'dayAfterTomorrow') return 'на послезавтра'
  }
  return periodText(period, nowMs)
}

// ---------- Происхождение и адрес ----------

const SOURCE_HREF: Record<string, string> = {
  'src-weather': '#source/weather',
  'src-air': '#source/air',
  'src-hn': '#source/hn',
  'src-wiki': '#source/wiki',
  'src-earthquakes': '#source/geo',
  'src-carbon': '#source/energy',
  'src-fx': '#source/finance',
  'src-forecast': '#source/forecast',
  'src-worldbank': '#source/worldbank',
  'src-spaceweather': '#source/spaceweather',
  'src-eurostat': '#source/eurostat',
  'src-owid': '#source/owid',
  'src-holidays': '#source/holidays',
  'src-oslo': '#source/oslo',
  'src-sport': '#source/sport',
  'src-news': '#source/news',
  'src-politics': '#source/politics',
  'src-pypi': '#source/pypi',
  'src-marine': '#source/marine',
  'src-climate': '#source/climate',
  meta: '#sources',
}

function sourceName(sourceId: string): string {
  if (sourceId === 'meta') {
    return 'Pythia'
  }
  const row = getDb().prepare('SELECT name FROM sources WHERE id = ?').get(sourceId) as
    { name: string } | undefined
  return row?.name ?? sourceId
}

/** Строка происхождения: источник · данные до … · получено … */
function metaLine(sourceId: string): string {
  const parts = [sourceName(sourceId)]
  const until = getDataUntil(sourceId)
  if (until != null) {
    const year = until.match(/^(\d{4})(?:-(?:12-31|01-01))?$/)
    const untilText = year != null ? `${year[1]} года` : fmtMoment(until)
    parts.push(`данные до ${untilText}`)
  }
  parts.push(`получено ${fmtFetchTime(clockNow())}`)
  return parts.join(' · ')
}

function hrefOf(sourceId: string): string {
  return SOURCE_HREF[sourceId] ?? '#sources'
}

// ---------- Причины «не знаю» ----------

function emptyReason(sourceId: string, range: Range, nowMs: number): string {
  const until = getDataUntil(sourceId)
  if (until != null && until < range.from) {
    return `за этот период наблюдений нет — данные источника заканчиваются ${dataUntilText(until)}`
  }
  if (isFutureRange(range, nowMs)) {
    return 'за будущее наблюдений нет — этот показатель отвечает по фактическим данным'
  }
  return 'за этот период наблюдений нет'
}

const AGGREGATE_WORD: Record<Aggregate, string> = {
  last: 'последнее значение',
  avg: 'среднее',
  max: 'максимум',
  min: 'минимум',
  count: 'число',
  sum: 'сумма',
  top: 'запись-рекорд',
  change: 'изменение',
  vs_normal: 'сравнение с обычной температурой',
  best_time: 'лучшее время',
  compare: 'сравнение',
}

/**
 * Подпись уровня шкалы: последний порог из levels, которого значение достигло.
 * Пороги заданы снизу вверх; значения ниже первого порога уровня не получают.
 */
export function levelLabel(descriptor: MetricDescriptor, value: number): string | null {
  const levels = descriptor.levels
  if (levels == null || !Number.isFinite(value)) {
    return null
  }
  let label: string | null = null
  for (const level of levels) {
    if (value >= level.from) {
      label = level.label
    }
  }
  return label
}

// ---------- Задачи по сущностям: кого считать ----------

interface EntityJob {
  ref: EntityValue
  /** Пара валют [база, котировка]: курс = котировка / база. */
  pair?: [EntityValue, EntityValue]
  /** Котировка «единиц валюты за евро» — для валюты, переведённой к евро. */
  fxQuote?: EntityValue
}

/** Выбор задач — чистая функция для тестов (правила формы ответа 08.12). */
export interface JobSelection {
  jobs: EntityJob[]
  /** Ответ — список по сущностям (главное значение — лучшее по worse). */
  list: boolean
}

function pairLabel(a: EntityValue, b: EntityValue): EntityValue {
  return { value: `${a.value}/${b.value}`, label: `${a.label} → ${b.label}` }
}

/** Одна валюта ≠ евро — «валюта к евро»: 1/котировка, подпись «X → евро». */
function singleCurrencyJob(ref: EntityValue): EntityJob {
  if (ref.value === 'EUR') {
    return { ref }
  }
  const euro: EntityValue = { value: 'EUR', label: 'евро' }
  return { ref: pairLabel(ref, euro), pair: [ref, euro], fxQuote: ref }
}

/** Слово для просьбы назвать сущность: «назовите город», «назовите вид топлива». */
const KIND_ASK: Record<EntityKind, string> = {
  location: 'город',
  currency: 'валюту',
  country: 'страну',
  economy: 'страну',
  fuel: 'вид топлива',
  project: 'проект',
  package: 'пакет',
  topic: 'тему',
  team: 'команду',
}

/** Какие значения вида показывать первыми — близкие пользователю этого продукта. */
const PREFERRED_VALUES: Partial<Record<EntityKind, string[]>> = {
  location: ['minsk', 'warsaw'],
  economy: ['POL', 'DEU', 'BLR'],
  country: ['japan', 'indonesia', 'chile'],
  currency: ['USD', 'CHF', 'GBP'],
  fuel: ['gas', 'coal', 'wind'],
  package: ['requests', 'numpy', 'pandas'],
}

/**
 * Значения вида для подсказки «назовите …»: сначала близкие пользователю
 * (Минск и Варшава, Польша и Германия), потом словарь; агрегаты («Весь мир»)
 * не предлагаются.
 */
export function suggestEntities(kind: EntityKind, limit: number): EntityValue[] {
  const registry = ENTITY_VALUES[kind].filter((ref) => ref.aggregate !== true)
  const preferred = (PREFERRED_VALUES[kind] ?? [])
    .map((value) => registry.find((ref) => ref.value === value))
    .filter((ref): ref is EntityValue => ref != null)
  return [...new Set([...preferred, ...registry])].slice(0, limit)
}

/** «Минск, Варшава или Вильнюс» — перечисление для просьбы назвать сущность. */
function listLabels(values: EntityValue[]): string {
  const labels = values.map((ref) => ref.label).filter((label) => label.length > 0)
  if (labels.length === 0) {
    return ''
  }
  if (labels.length === 1) {
    return labels[0]!
  }
  return `${labels.slice(0, -1).join(', ')} или ${labels[labels.length - 1]}`
}

/**
 * Кого считать: явно заданные сущности; иначе — все значения вида для
 * compare/rank и для видов из двух значений; иначе — глобальный расчёт по
 * всем строкам показателя.
 */
export function selectJobs(
  descriptor: MetricDescriptor,
  frame: Frame,
  explicit: EntityValue[] | null,
): JobSelection {
  const kind = descriptor.entityKind
  const global: EntityValue = { value: '', label: '' }
  if (kind == null) {
    return { jobs: [{ ref: global }], list: false }
  }
  const registry = ENTITY_VALUES[kind]
  if (explicit != null && explicit.length > 0) {
    if (kind === 'currency') {
      if (explicit.length >= 2) {
        const [a, b] = [explicit[0]!, explicit[1]!]
        return { jobs: [{ ref: pairLabel(a, b), pair: [a, b] }], list: false }
      }
      const only = explicit[0]!
      return { jobs: [singleCurrencyJob(only)], list: false }
    }
    return { jobs: explicit.map((ref) => ({ ref })), list: explicit.length > 1 }
  }
  if (frame.mode === 'rank' || frame.mode === 'compare') {
    if (kind === 'topic') {
      return { jobs: [{ ref: global }], list: false }
    }
    // Агрегаты («Весь мир», «Европейский союз») — не участники рейтинга: на вопрос
    // «у кого больше всех…» отвечают страны и экономики, а не суммы по ним.
    return {
      jobs: registry
        .filter((ref) => ref.aggregate !== true)
        .map((ref) => (kind === 'currency' ? singleCurrencyJob(ref) : { ref })),
      list: true,
    }
  }
  if (registry.length === 2) {
    return { jobs: registry.map((ref) => ({ ref })), list: true }
  }
  return { jobs: [{ ref: global }], list: false }
}

/**
 * Порядок «лучше — раньше»: явно заданное направление сортировки сильнее;
 * без него — по worse, а без worse — по убыванию значения.
 */
export function betterFirst<T extends { core: { v?: number } }>(
  rows: T[],
  worse: MetricDescriptor['worse'],
  ascending?: boolean,
): T[] {
  const up = ascending ?? worse === 'higher'
  return [...rows].sort((a, b) => {
    const av = a.core.v ?? 0
    const bv = b.core.v ?? 0
    return up ? av - bv : bv - av
  })
}

/**
 * Направление сортировки рейтинга (дефект: рейтинг обязан следовать агрегату
 * рамки): rank по max — наибольшее сверху, по min — наименьшее, по change —
 * direction; прочие действия и списки сравнения — по worse, без него — по
 * убыванию значения.
 */
export function rankAscending(
  mode: AnswerMode,
  aggregate: Aggregate,
  worse: MetricDescriptor['worse'],
  direction: Direction,
): boolean {
  if (mode === 'rank') {
    if (aggregate === 'max') {
      return false
    }
    if (aggregate === 'min') {
      return true
    }
  }
  return worse === 'higher' || (mode === 'rank' && aggregate === 'change' && direction === 'down')
}

/**
 * Слово сортировки рейтинга в пояснении — по какому разрезу выстроен список
 * («по максимуму»; период стоит рядом в той же фразе: «за 2025 год … — по
 * максимуму»).
 */
export function rankOrderWord(
  mode: AnswerMode,
  aggregate: Aggregate,
  worse: MetricDescriptor['worse'],
  direction: Direction,
  currency = true,
): string {
  if (mode === 'rank' && aggregate === 'change') {
    if (!currency) {
      return direction === 'down' ? 'по снижению' : 'по росту'
    }
    return direction === 'down' ? 'по падению к евро' : 'по росту к евро'
  }
  if (mode === 'rank' && aggregate === 'max') {
    return 'по максимуму'
  }
  if (mode === 'rank' && aggregate === 'min') {
    return 'по минимуму'
  }
  // Полярные показатели сортируются «лучшим первым» в обе стороны:
  // хуже выше — меньшие первые, хуже ниже — большие первые.
  return worse == null ? 'по убыванию' : 'от лучшего к худшему'
}

// ---------- Момент «лучшего времени» ----------

/** Момент для значения best_time: «сегодня, 15:30 UTC», «завтра, …», «8 дек, 12:30 UTC». */
export function bestMomentText(t: string, nowMs: number): string {
  const today = new Date(nowMs).toISOString().slice(0, 10)
  const tomorrow = new Date(nowMs + DAY_MS).toISOString().slice(0, 10)
  const time = t.slice(11, 16)
  if (t.slice(0, 10) === today) {
    return time.length === 5 ? `сегодня, ${time} UTC` : 'сегодня'
  }
  if (t.slice(0, 10) === tomorrow) {
    return time.length === 5 ? `завтра, ${time} UTC` : 'завтра'
  }
  return fmtMoment(t)
}

/** Периоды, у которых best_time смотрит только вперёд от текущего момента. */
function looksForward(period: Frame['period']): boolean {
  return (
    period.kind === 'today' ||
    period.kind === 'tomorrow' ||
    period.kind === 'dayAfterTomorrow' ||
    period.kind === 'now'
  )
}

/**
 * Момент лучшего времени в пояснении: у «на сегодня/на завтра/на
 * послезавтра» день уже назван периодом, остаётся время («в 23:30 UTC») —
 * иначе время называлось бы дважды; прочие периоды — полный момент.
 */
export function bestTimeDetailText(t: string, period: Frame['period'], nowMs: number): string {
  const full = bestMomentText(t, nowMs)
  if (period.kind !== 'today' && period.kind !== 'tomorrow' && period.kind !== 'dayAfterTomorrow') {
    return full
  }
  const time = t.slice(11, 16)
  if (time.length !== 5) {
    return full
  }
  return /(?:Z|[+-]\d{2}:?\d{2})$/.test(t) ? `в ${time} UTC` : `в ${time}`
}

// ---------- Ядро: расчёт по агрегату ----------

interface Core {
  ok: boolean
  reason?: string
  v?: number
  t?: string | null
  title?: string | null
  n?: number
  grouped?: boolean
  cur?: number
  base?: number
  prev?: Range
  normalV?: number
  quoteCur?: number
  quoteBase?: number
  /** Момент последней котировки периода — для фразы «теперь 0,9259 (7 дек)». */
  quoteDate?: string | null
  /** Лучший интервал взят из прогнозного ряда — пометка «по прогнозу». */
  viaForecast?: boolean
  /** Диапазон дней ряда «2–4 дек» — для последнего значения по редкому окну. */
  coverage?: string
}

/** Курс пары [база, котировка]: общий ряд по датам — курс котировки / курс базы. */
function loadPairSeries(
  descriptor: MetricDescriptor,
  range: Range,
  pair: [EntityValue, EntityValue],
): Point[] {
  const [base, quote] = pair
  const basePoints = base.value === 'EUR' ? null : loadSeries(descriptor, range, base)
  const quotePoints = quote.value === 'EUR' ? null : loadSeries(descriptor, range, quote)
  const baseMap = new Map<string, number>()
  const quoteMap = new Map<string, number>()
  if (base.value === 'EUR') {
    for (const point of quotePoints ?? []) {
      baseMap.set(point.t, 1)
      quoteMap.set(point.t, point.v)
    }
  } else if (quote.value === 'EUR') {
    for (const point of basePoints ?? []) {
      baseMap.set(point.t, point.v)
      quoteMap.set(point.t, 1)
    }
  } else {
    for (const point of basePoints ?? []) {
      baseMap.set(point.t, point.v)
    }
    for (const point of quotePoints ?? []) {
      quoteMap.set(point.t, point.v)
    }
  }
  const points: Point[] = []
  for (const [day, baseRate] of baseMap) {
    const quoteRate = quoteMap.get(day)
    if (quoteRate != null && baseRate > 0) {
      points.push({ t: day, v: quoteRate / baseRate })
    }
  }
  points.sort((a, b) => (a.t < b.t ? -1 : 1))
  return points
}

function pointsFor(descriptor: MetricDescriptor, range: Range, job: EntityJob): Point[] {
  if (job.pair != null) {
    return loadPairSeries(descriptor, range, job.pair)
  }
  return loadSeries(descriptor, range, job.ref)
}

/**
 * Последняя точка негруппированного ряда одним SQL-запросом (ORDER BY DESC
 * LIMIT 1). Для «сейчас» диапазон — вся история: без этого движок читал все
 * 149 тыс. часовых наблюдений города (~150 мс), чтобы взять последнее.
 * undefined — ряд не подходит под быстрый путь, нужен общий pointsFor.
 */
function fastLastPoint(
  descriptor: MetricDescriptor,
  range: Range,
  entity: EntityValue,
): Point | null | undefined {
  const series = descriptor.series
  if (
    series == null ||
    isGroupedSeries(descriptor) ||
    series.entityMatch === 'search' ||
    descriptor.entityKind === 'topic'
  ) {
    return undefined
  }
  const conditions = [`${series.time} >= ?`, `${series.time} <= ?`]
  const params: Array<string | number> = [range.from, range.to]
  if (series.entityColumn != null && entity.value !== '') {
    conditions.push(`${series.entityColumn} = ?`)
    params.push(entity.value)
  }
  if (series.where != null) {
    conditions.push(`(${series.where})`)
  }
  const columns = [`${series.time} AS t`, `${series.value} AS v`]
  if (series.entityColumn != null) {
    columns.push(`${series.entityColumn} AS e`)
  }
  const sql = `SELECT ${columns.join(', ')} FROM ${series.table}
   WHERE ${conditions.join(' AND ')}
   ORDER BY ${series.time} DESC LIMIT 1`
  const row = getDb()
    .prepare(sql.replaceAll(/\s+/g, ' '))
    .get(...params) as { t: string; v: number | null; e?: string | null } | undefined
  if (row == null || row.v == null) {
    return null
  }
  return { t: String(row.t), v: Number(row.v), e: row.e ?? undefined }
}

/** Запись для max/min: по записи описателя с перевёрнутым порядком, либо по ряду. */
function extremeFor(
  descriptor: MetricDescriptor,
  aggregate: 'max' | 'min',
  range: Range,
  job: EntityJob,
): { v?: number; t?: string | null; title?: string | null; n?: number } | null {
  const entity = job.pair == null ? job.ref : null
  if (descriptor.records != null) {
    const order = aggregate === 'min' ? flipOrder(descriptor.records.order) : undefined
    const record = loadRecord(descriptor, range, entity, order)
    if (record == null) {
      return null
    }
    return { v: record.v, t: record.t, title: record.title }
  }
  const points = pointsFor(descriptor, range, job)
  const extreme = extremeOf(points, aggregate)
  if (extreme == null) {
    return null
  }
  return { v: extreme.v, t: extreme.t, n: points.length }
}

async function computeCore(
  descriptor: MetricDescriptor,
  aggregate: Aggregate,
  frame: Frame,
  range: Range,
  nowMs: number,
  job: EntityJob,
  staleFallback = false,
): Promise<Core> {
  const grouped = isGroupedSeries(descriptor)
  const finish = (patch: Partial<Core> & { v?: number | null }, points: Point[]): Core => ({
    ok: true,
    n: points.length,
    grouped,
    v: patch.v == null ? undefined : patch.v,
    ...patch,
  })

  switch (aggregate) {
    case 'last': {
      if (frame.period.kind === 'now' && job.pair == null) {
        const fast = fastLastPoint(descriptor, range, job.ref)
        if (fast !== undefined) {
          if (fast == null) {
            return { ok: false, reason: emptyReason(descriptor.sourceId, range, nowMs) }
          }
          return finish({ v: fast.v, t: fast.t }, [fast])
        }
      }
      const points = pointsFor(descriptor, range, job)
      const last = lastOf(points)
      if (last == null) {
        return { ok: false, reason: emptyReason(descriptor.sourceId, range, nowMs) }
      }
      const coverage =
        frame.period.kind === 'lastDays' &&
        frame.period.days >= 3 &&
        CONTINUOUS_SOURCES.has(descriptor.sourceId) &&
        isSparse(points, frame.period.days)
          ? (coverageSpan(points) ?? undefined)
          : undefined
      return finish({ v: last.v, t: last.t, coverage }, points)
    }
    case 'compare': {
      const points = pointsFor(descriptor, range, job)
      const last = lastOf(points)
      if (last == null) {
        return { ok: false, reason: emptyReason(descriptor.sourceId, range, nowMs) }
      }
      // Накапливаемый ряд за период сравнивается суммой окна (скачивания,
      // просмотры), а не только последним днём: «сравни скачивания за месяц».
      if (descriptor.accumulate === true) {
        return finish({ v: sumOf(points), t: last.t }, points)
      }
      return finish({ v: last.v, t: last.t }, points)
    }
    case 'avg': {
      const points = pointsFor(descriptor, range, job)
      const avg = avgOf(points)
      if (avg == null) {
        return { ok: false, reason: emptyReason(descriptor.sourceId, range, nowMs) }
      }
      const sparse = sparseCheck(descriptor, frame, points)
      if (sparse != null) {
        return { ok: false, reason: sparse }
      }
      return finish({ v: avg }, points)
    }
    case 'max':
    case 'min': {
      // запись-рекорд (место, заголовок) — для источников с записями;
      // ряд — для остальных, с проверкой полноты окна
      if (descriptor.records != null) {
        const extreme = extremeFor(descriptor, aggregate, range, job)
        if (extreme == null || extreme.v == null) {
          return { ok: false, reason: emptyReason(descriptor.sourceId, range, nowMs) }
        }
        return {
          ok: true,
          v: extreme.v,
          t: extreme.t,
          title: extreme.title,
          grouped,
        }
      }
      const points = pointsFor(descriptor, range, job)
      const extreme = extremeOf(points, aggregate)
      if (extreme == null) {
        return { ok: false, reason: emptyReason(descriptor.sourceId, range, nowMs) }
      }
      const sparse = sparseCheck(descriptor, frame, points)
      if (sparse != null) {
        return { ok: false, reason: sparse }
      }
      return finish({ v: extreme.v, t: extreme.t }, points)
    }
    case 'count': {
      const points = pointsFor(descriptor, range, job)
      return finish({ v: sumOf(points) }, points)
    }
    case 'sum': {
      // сумма за период: осадки за выходные, а не «среднесуточные» —
      // пустой ряд честный unknown, ноль выдавать нельзя
      const points = pointsFor(descriptor, range, job)
      if (points.length === 0) {
        return { ok: false, reason: emptyReason(descriptor.sourceId, range, nowMs) }
      }
      return finish({ v: sumOf(points) }, points)
    }
    case 'best_time': {
      const allPoints = pointsFor(descriptor, range, job)
      let points = allPoints
      let viaForecast = false
      if (looksForward(frame.period)) {
        if (staleFallback) {
          // Окно уже сдвинуто к последним доступным данным: «на сегодня/завтра»
          // отвечаем по последнему доступному окну, не отбрасывая его «вперёд».
          if (descriptor.forecastMetricId != null) {
            const forecastDescriptor = findMetric(descriptor.forecastMetricId)
            if (forecastDescriptor != null) {
              const forecastPoints = pointsFor(forecastDescriptor, range, job)
              if (forecastPoints.length > 0) {
                points = forecastPoints
                viaForecast = true
              }
            }
          }
        } else {
          const nowIso = new Date(nowMs).toISOString()
          points = allPoints.filter((point) => point.t >= nowIso)
          if (points.length === 0 && descriptor.forecastMetricId != null) {
            // у фактического показателя будущих интервалов нет — будущие часы
            // живут в прогнозном ряду; в пояснении будет пометка «по прогнозу»
            const forecastDescriptor = findMetric(descriptor.forecastMetricId)
            if (forecastDescriptor != null) {
              points = pointsFor(forecastDescriptor, range, job).filter(
                (point) => point.t >= nowIso,
              )
              viaForecast = points.length > 0
            }
          }
        }
      }
      // Лучший момент — сторона «лучше»: хуже выше — минимум (чистые часы
      // углеродоёмкости), хуже ниже — максимум. Прежнее сравнение было
      // инвертировано и компенсировалось таким же инвертированным полем
      // (ров 3, калибровка).
      const best = extremeOf(points, descriptor.worse === 'lower' ? 'max' : 'min')
      if (best == null) {
        if (looksForward(frame.period) && !staleFallback) {
          return {
            ok: false,
            reason:
              frame.period.kind === 'today'
                ? 'на сегодня чистых часов больше не осталось — спросите про завтра'
                : frame.period.kind === 'tomorrow'
                  ? 'на завтра чистых интервалов в прогнозе нет'
                  : 'на послезавтра интервалов в прогнозе нет',
          }
        }
        return { ok: false, reason: emptyReason(descriptor.sourceId, range, nowMs) }
      }
      return finish({ v: best.v, t: best.t, viaForecast }, points)
    }
    case 'top': {
      const record = loadRecord(descriptor, range, job.pair == null ? job.ref : null)
      if (record == null) {
        return { ok: false, reason: emptyReason(descriptor.sourceId, range, nowMs) }
      }
      return { ok: true, v: record.v, t: record.t, title: record.title, n: 1, grouped: false }
    }
    case 'change': {
      const prev = previousRange(range)
      const prevSpan = `(${fmtDayShort(prev.from)}–${fmtDayShort(prev.to.slice(0, 10))})`
      if (job.fxQuote != null) {
        // Стоимость X в евро по последним котировкам обоих окон:
        // value = (r_prev / r_now − 1) × 100, r — котировка «X за 1 €».
        const curQuotes = loadSeries(descriptor, range, job.fxQuote)
        const prevQuotes = loadSeries(descriptor, prev, job.fxQuote)
        const rNow = lastOf(curQuotes)
        const rPrev = lastOf(prevQuotes)
        if (rNow == null) {
          return { ok: false, reason: emptyReason(descriptor.sourceId, range, nowMs) }
        }
        if (rPrev == null) {
          return {
            ok: false,
            reason: `за предыдущий период ${prevSpan} котировок нет — изменение не считается`,
          }
        }
        return {
          ok: true,
          v: fxChangeValue(rPrev.v, rNow.v),
          quoteCur: rNow.v,
          quoteBase: rPrev.v,
          quoteDate: rNow.t,
          prev,
          grouped,
        }
      }
      if (job.pair != null && descriptor.id === 'fx.rate') {
        // Пара [A, B]: изменение стоимости A в B (единиц B за 1 A).
        const curPair = loadPairSeries(descriptor, range, job.pair)
        const prevPair = loadPairSeries(descriptor, prev, job.pair)
        const rNow = lastOf(curPair)
        const rPrev = lastOf(prevPair)
        if (rNow == null) {
          return { ok: false, reason: emptyReason(descriptor.sourceId, range, nowMs) }
        }
        if (rPrev == null) {
          return {
            ok: false,
            reason: `за предыдущий период ${prevSpan} котировок нет — изменение не считается`,
          }
        }
        return {
          ok: true,
          v: (rNow.v / rPrev.v - 1) * 100,
          quoteCur: rNow.v,
          quoteBase: rPrev.v,
          quoteDate: rNow.t,
          prev,
          grouped,
        }
      }
      const charSum = isCountCharacteristic(descriptor)
      const curPoints = pointsFor(descriptor, range, job)
      const prevPoints = pointsFor(descriptor, prev, job)
      const sparseCur = sparseCheck(descriptor, frame, curPoints)
      if (sparseCur != null) {
        return { ok: false, reason: sparseCur }
      }
      const sparsePrev = sparseCheck(descriptor, frame, prevPoints)
      if (sparsePrev != null) {
        return { ok: false, reason: sparsePrev }
      }
      const result = changeBetween(curPoints, prevPoints, charSum, descriptor.change)
      if (result.kind === 'empty-cur') {
        return { ok: false, reason: emptyReason(descriptor.sourceId, range, nowMs) }
      }
      if (result.kind === 'empty-prev') {
        return {
          ok: false,
          reason: `за предыдущий период ${prevSpan} наблюдений нет — изменение не считается`,
        }
      }
      if (result.kind === 'zero-base') {
        return {
          ok: false,
          reason: `в предыдущем периоде ${prevSpan} ноль — процентное изменение не считается`,
        }
      }
      if (job.fxQuote != null) {
        // значение — изменение котировки «единиц валюты за евро»
        return {
          ok: true,
          v: result.pct ?? 0,
          cur: result.cur,
          base: result.base,
          quoteCur: result.cur,
          quoteBase: result.base,
          prev,
          grouped,
        }
      }
      return {
        ok: true,
        v: descriptor.change === 'percent' ? (result.pct ?? 0) : result.delta,
        cur: result.cur,
        base: result.base,
        prev,
        grouped,
      }
    }
    case 'vs_normal': {
      const points = pointsFor(descriptor, range, job)
      const cur = avgOf(points)
      if (cur == null) {
        return { ok: false, reason: emptyReason(descriptor.sourceId, range, nowMs) }
      }
      const sparse = sparseCheck(descriptor, frame, points)
      if (sparse != null) {
        return { ok: false, reason: sparse }
      }
      const normalPoints = descriptor.normal == null ? null : await descriptor.normal(frame)
      const normalV = normalPoints == null ? null : avgOf(normalPoints)
      if (normalV == null) {
        return {
          ok: false,
          reason: 'нормы для этих дат нет — истории наблюдений ещё мало',
        }
      }
      return finish({ v: cur, normalV }, points)
    }
    default:
      return { ok: false, reason: 'такое действие над показателем не поддерживается' }
  }
}

// ---------- Сборка ответа ----------

function humanTitle(descriptor: MetricDescriptor, title: string | null): string {
  if (title == null) {
    return 'место не указано'
  }
  return descriptor.formatTitle != null ? descriptor.formatTitle(title) : title
}

function scaleWord(descriptor: MetricDescriptor, value: number): string | null {
  return descriptor.scaleLabel?.(value) ?? null
}

/** Слово величины записи-рекорда: «3 842 467 просмотров», «1 243 очков». */
const TOP_VALUE_WORD: Partial<Record<string, [string, string, string]>> = {
  'wiki.views': ['просмотр', 'просмотра', 'просмотров'],
  'hn.stories': ['очко', 'очка', 'очков'],
  'hn.points': ['очко', 'очка', 'очков'],
  'hn.comments': ['комментарий', 'комментария', 'комментариев'],
  'politics.petitions': ['подпись', 'подписи', 'подписей'],
}

/** Слово величины по показателю; у незнакомого — единица описателя. */
export function topValueWord(descriptor: MetricDescriptor, value: number): string {
  const forms = TOP_VALUE_WORD[descriptor.id]
  return forms == null ? (descriptor.unit ?? '') : pluralRu(value, forms)
}

/**
 * Заголовок записи для «top» у показателей с записями-заголовками:
 * ««Главная страница» — 3 842 467 просмотров». null — запись без заголовка
 * (магнитуда) или действие не «top»: карточка остаётся на число.
 */
function topRecordHeader(
  descriptor: MetricDescriptor,
  aggregate: Aggregate,
  core: Core,
): string | null {
  if (aggregate !== 'top' || descriptor.topText === 'magnitude' || core.title == null) {
    return null
  }
  const title = humanTitle(descriptor, core.title)
  if (descriptor.records?.valueKind === 'time') {
    return `«${title}» — ${core.t == null ? '' : fmtMoment(core.t)}`.trimEnd()
  }
  const word = topValueWord(descriptor, core.v ?? 0)
  return `«${title}» — ${formatMetricValue(descriptor, core.v ?? 0)}${word.length > 0 ? ` ${word}` : ''}`
}

function detailOf(
  descriptor: MetricDescriptor,
  aggregate: Aggregate,
  frame: Frame,
  nowMs: number,
  job: EntityJob,
  core: Core,
): string {
  const place =
    job.pair != null
      ? `${job.pair[0].label} → ${job.pair[1].label}`
      : placePart(descriptor, job.ref)
  const parts: string[] = []
  if (place.length > 0) {
    parts.push(place)
  }
  // «за всё время» не пишем нигде: у last время видно в наблюдении,
  // у списков — в самих строках; у best_time период входит в фразу лучшего
  if (frame.period.kind !== 'now' && aggregate !== 'best_time') {
    parts.push(periodPhrase(frame.period, aggregate, nowMs))
  }

  switch (aggregate) {
    case 'last': {
      // У прогнозных рядов значение — не наблюдение, а предсказание на срок.
      const lastWord = descriptor.horizonDays != null ? 'прогноз на' : 'последнее наблюдение —'
      const when = core.t == null ? '' : `${lastWord} ${fmtMoment(core.t)}`
      if (when.length > 0) {
        parts.push(when)
      }
      if (core.coverage != null) {
        parts.push(`данные только за ${core.coverage}`)
      }
      break
    }
    case 'avg':
      parts.push(countPart(core.n ?? 0, core.grouped ?? false, descriptor.sourceId))
      break
    case 'max':
    case 'min': {
      const word = aggregate === 'max' ? 'максимум' : 'минимум'
      const when = core.t == null ? '' : `, ${fmtMoment(core.t)}`
      if (core.title != null) {
        parts.push(
          `${word} — ${formatUnitValue(descriptor, core.v ?? 0)}, «${humanTitle(descriptor, core.title)}»${when}`,
        )
      } else {
        parts.push(
          `${word} — ${formatUnitValue(descriptor, core.v ?? 0)}${when}, ${countPart(core.n ?? 0, core.grouped ?? false, descriptor.sourceId)}`,
        )
      }
      break
    }
    case 'count': {
      parts.push(countDetailText(core))
      break
    }
    case 'sum': {
      parts.push(
        `сумма — ${formatUnitValue(descriptor, core.v ?? 0)}, ${countPart(core.n ?? 0, core.grouped ?? false, descriptor.sourceId)}`,
      )
      break
    }
    case 'best_time': {
      // «на сегодня лучшее — в 23:30 UTC: 89 гСО₂/кВт·ч, по прогнозу» —
      // время называется в пояснении один раз
      const when = core.t == null ? '' : bestTimeDetailText(core.t, frame.period, nowMs)
      const viaForecast = core.viaForecast === true ? ', по прогнозу' : ''
      parts.push(
        `${periodPhrase(frame.period, aggregate, nowMs)} лучшее — ${when}: ${formatUnitValue(descriptor, core.v ?? 0)}${viaForecast}`,
      )
      break
    }
    case 'top': {
      // Запись с заголовком: пояснение начинается с него и его величины —
      // карточка рассчитана на число, заголовок не должен прятаться в конце.
      const header = topRecordHeader(descriptor, aggregate, core)
      if (header != null) {
        const bits = [header]
        if (place.length > 0) {
          bits.push(place)
        }
        if (frame.period.kind !== 'now') {
          // У периодов с названным днём сам день пояснением не назван:
          // момент записи добавляем рядом («за вчера, 7 дек, 18:46 UTC»).
          const namedDay =
            frame.period.kind === 'today' ||
            frame.period.kind === 'yesterday' ||
            frame.period.kind === 'tomorrow' ||
            frame.period.kind === 'dayAfterTomorrow'
          const when =
            namedDay && core.t != null && descriptor.records?.valueKind !== 'time'
              ? `, ${fmtMoment(core.t)}`
              : ''
          bits.push(`${periodPhrase(frame.period, aggregate, nowMs)}${when}`)
        }
        return bits.join(' · ')
      }
      const title = humanTitle(descriptor, core.title ?? null)
      const when = core.t == null ? '' : `, ${fmtMoment(core.t)}`
      if (descriptor.topText === 'magnitude') {
        // «Магнитуда: в тексте «магнитуда 7,4», компактно «М 7,4»»
        parts.push(`М ${formatRu(core.v ?? 0, 1)}, ${title}${when}`)
        break
      }
      const quoted = descriptor.sourceId === 'src-earthquakes' ? title : `«${title}»`
      parts.push(`${quoted}${when}`)
      break
    }
    case 'change': {
      const prev = core.prev
      // Предыдущий период словами: полный календарный год — «(2023 год)», иначе границы.
      const fullYear =
        prev != null &&
        /^(\d{4})-01-01$/.test(prev.from) &&
        new RegExp(`^${prev.from.slice(0, 4)}-12-31`).test(prev.to)
      const span =
        prev == null
          ? ''
          : fullYear
            ? ` (${prev.from.slice(0, 4)} год)`
            : prev.from.slice(0, 10) === prev.to.slice(0, 10)
              ? ` (${fmtDayShort(prev.from)})`
              : ` (${fmtDayShort(prev.from)}${prev.from.slice(0, 4) === new Date(nowMs).getUTCFullYear().toString() ? '' : ' ' + prev.from.slice(0, 4)}–${fmtDayShort(prev.to.slice(0, 10))})`
      if (job.fxQuote != null) {
        // Стоимость X в евро: «евро стоил 0,9300 швейцарского франка (10 окт–8 ноя),
        // теперь 0,9259 (7 дек); франк подорожал к евро на 0,4 %»
        const word = fxDirectionWordFor(job.fxQuote.label, core.v ?? 0)
        const quoteDate = core.quoteDate == null ? '' : ` (${fmtDayShort(core.quoteDate)})`
        const percent = formatRu(Math.abs(core.v ?? 0), 1)
        const known = `курс к евро: евро стоил ${formatRate(core.quoteBase ?? 0)} ${currencyGenitive(job.fxQuote.value, job.fxQuote.label)}${span}, теперь ${formatRate(core.quoteCur ?? 0)}${quoteDate}`
        parts.push(
          word === 'без изменений'
            ? `${known}; курс к евро без заметных изменений`
            : `${known}; ${job.fxQuote.label} ${word} к евро на ${percent} %`,
        )
        break
      }
      if (job.pair != null && descriptor.id === 'fx.rate') {
        const [a, b] = job.pair
        const word = fxDirectionWordFor(a.label, core.v ?? 0)
        const quoteDate = core.quoteDate == null ? '' : ` (${fmtDayShort(core.quoteDate)})`
        const percent = formatRu(Math.abs(core.v ?? 0), 1)
        parts.push(
          word === 'без изменений'
            ? `${a.label} к ${b.label}: было ${formatRate(core.quoteBase ?? 0)}${span}, стало ${formatRate(core.quoteCur ?? 0)}${quoteDate}; без заметных изменений`
            : `${a.label} к ${b.label}: было ${formatRate(core.quoteBase ?? 0)}${span}, стало ${formatRate(core.quoteCur ?? 0)}${quoteDate}; ${a.label} ${word} к ${b.label} на ${percent} %`,
        )
        break
      }
      const full = (v: number | undefined): string => {
        if (descriptor.compactValue !== true) {
          return formatUnitValue(descriptor, v ?? 0)
        }
        return `${formatRu(v ?? 0)}${descriptor.unit == null ? '' : ` ${descriptor.unit}`}`
      }
      parts.push(`${full(core.cur)} против ${full(core.base)} в предыдущий период${span}`)
      break
    }
    case 'vs_normal': {
      const delta = (core.v ?? 0) - (core.normalV ?? 0)
      const word = relativeWord(delta)
      const relative =
        word === 'обычное'
          ? 'на уровне обычного'
          : `на ${formatRu(Math.abs(delta), 1)} °C ${word} обычного`
      parts.push(
        `${formatRu(core.v ?? 0, 1)} °C — ${relative}; обычная для этих дат — ${formatRu(core.normalV ?? 0, 1)} °C, ${countPart(core.n ?? 0, core.grouped ?? false, descriptor.sourceId)}`,
      )
      break
    }
    case 'compare': {
      const when = core.t == null ? '' : `, на ${fmtMoment(core.t)}`
      parts.push(`последнее значение${when}`)
      break
    }
    default:
      break
  }

  // большие числа: в карточке компактно, полное значение — рядом в пояснении
  const fullValueNote =
    descriptor.compactValue === true && core.v != null && Number.isFinite(core.v)
      ? `полное значение — ${formatRu(core.v)}${descriptor.unit == null ? '' : ` ${descriptor.unit}`}`
      : null
  if (
    fullValueNote != null &&
    (aggregate === 'last' || aggregate === 'avg' || aggregate === 'max' || aggregate === 'min')
  ) {
    parts.push(fullValueNote)
  }
  if (aggregate === 'last' || aggregate === 'compare') {
    const scale =
      levelLabel(descriptor, core.v ?? Number.NaN) ?? scaleWord(descriptor, core.v ?? Number.NaN)
    if (scale != null) {
      parts.push(`оценка: ${scale}`)
    }
  }
  return parts.join(', ')
}

function itemOf(
  descriptor: MetricDescriptor,
  aggregate: Aggregate,
  nowMs: number,
  job: EntityJob,
  core: Core,
): OracleAnswerItem {
  // валюта в рейтинге — просто имя («индийская рупия»), без «→ евро»
  const label =
    job.fxQuote != null
      ? job.fxQuote.label
      : job.pair != null
        ? `${job.pair[0].label} → ${job.pair[1].label}`
        : job.ref.label
  const detailBits: string[] = []
  if (core.title != null) {
    detailBits.push(humanTitle(descriptor, core.title))
  }
  if (job.fxQuote != null && aggregate === 'change') {
    detailBits.push(
      `к евро: евро стоил ${formatRate(core.quoteBase ?? 0)}, теперь ${formatRate(core.quoteCur ?? 0)}`,
    )
  } else if (core.t != null) {
    detailBits.push(aggregate === 'best_time' ? bestMomentText(core.t, nowMs) : fmtMoment(core.t))
  }
  const formatted = aggregateValueText(descriptor, aggregate, core, nowMs)
  return {
    label,
    value: formatted.value,
    unit: formatted.unit,
    detail: detailBits.length > 0 ? detailBits.join(', ') : undefined,
  }
}

function scalarAnswer(
  descriptor: MetricDescriptor,
  aggregate: Aggregate,
  frame: Frame,
  nowMs: number,
  job: EntityJob,
  core: Core,
): OracleAnswer {
  const formatted = aggregateValueText(descriptor, aggregate, core, nowMs)
  return {
    status: 'answer',
    value: formatted.value,
    unit: formatted.unit,
    label: descriptor.label,
    detail: detailOf(descriptor, aggregate, frame, nowMs, job, core),
    meta: metaLine(descriptor.sourceId),
    href: hrefOf(descriptor.sourceId),
  }
}

/**
 * Производный ответ: разница, отношение, сумма или среднее значений сущностей,
 * посчитанных той же рамкой. Числа берутся из `core.v` до форматирования, чтобы
 * арифметика не зависела от разрядности и обозначений единиц.
 */
function derivedAnswer(
  descriptor: MetricDescriptor,
  frame: Frame,
  nowMs: number,
  rows: ReadonlyArray<{ job: EntityJob; core: Core }>,
): OracleAnswer {
  const kind = frame.derive!
  const suffix =
    kind === 'diff'
      ? 'разница'
      : kind === 'ratio'
        ? 'отношение'
        : kind === 'sum'
          ? 'сумма'
          : 'среднее'
  const unknown = (reason: string): OracleAnswer => ({
    status: 'unknown',
    value: '',
    label: `${descriptor.label}: ${suffix}`,
    detail: '',
    meta: metaLine(descriptor.sourceId),
    href: hrefOf(descriptor.sourceId),
    reason,
  })
  const needExactlyTwo = kind === 'diff' || kind === 'ratio'
  if (
    rows.length < 2 ||
    (needExactlyTwo && rows.length !== 2) ||
    descriptor.valueKind === 'localTime'
  ) {
    return unknown(
      kind === 'diff' || kind === 'ratio'
        ? 'для производного расчёта нужны ровно две сущности одного вида'
        : 'для производного расчёта нужно не меньше двух сущностей одного вида',
    )
  }
  const values = rows.map((row) => row.core.v)
  if (values.some((value) => value == null || !Number.isFinite(value))) {
    return unknown('производный расчёт возможен только для числовых значений')
  }
  const numbers = values as number[]
  const period = periodPhrase(frame.period, frame.aggregate, nowMs)
  const base = `${period.length > 0 ? `${period}: ` : ''}${rows
    .map((row) => `${row.job.ref.label} — ${formatUnitValue(descriptor, row.core.v!)}`)
    .join(', ')}`
  const maxValue = Math.max(...numbers)
  const minValue = Math.min(...numbers)
  const higher = rows[numbers.indexOf(maxValue)]!
  const lower = rows[numbers.indexOf(minValue)]!
  let value: string
  let unit: string | undefined
  let detail: string
  if (kind === 'diff') {
    const magnitude = Math.abs(numbers[0]! - numbers[1]!)
    if (descriptor.unit === '%') {
      value = formatRu(magnitude, 1)
      unit = 'п.п.'
    } else {
      value = formatMetricValue(descriptor, magnitude)
      unit = descriptor.unit
    }
    const unitText = unit == null ? '' : ` ${unit}`
    detail = `${base}; разница — ${value}${unitText}${
      magnitude < 1e-9 ? ', значения равны' : `, больше у «${higher.job.ref.label}»`
    }`
  } else if (kind === 'ratio') {
    if (minValue <= 0) {
      return unknown('отношение определено только для положительных значений')
    }
    const ratio = maxValue / minValue
    const rounded =
      Math.abs(ratio - Math.round(ratio)) < 0.005
        ? Math.round(ratio)
        : ratio >= 10
          ? Number(ratio.toFixed(1))
          : Number(ratio.toFixed(2))
    value = formatRu(rounded, rounded >= 10 ? 1 : 2)
    unit = Math.abs(rounded - 1) < 1e-9 ? 'раз' : 'раза'
    detail = `${base}; ${higher.job.ref.label} в ${value} ${unit} больше, чем ${lower.job.ref.label}`
  } else if (kind === 'sum') {
    const sum = numbers.reduce((total, value) => total + value, 0)
    value = formatMetricValue(descriptor, sum)
    unit = descriptor.unit
    detail = `${base}; сумма — ${value}${unit == null ? '' : ` ${unit}`}`
  } else {
    const mean = numbers.reduce((total, value) => total + value, 0) / numbers.length
    value = formatMetricValue(descriptor, mean)
    unit = descriptor.unit
    detail = `${base}; среднее — ${value}${unit == null ? '' : ` ${unit}`}`
  }
  return {
    status: 'answer',
    value,
    unit,
    label: `${descriptor.label}: ${suffix}`,
    detail,
    meta: metaLine(descriptor.sourceId),
    href: hrefOf(descriptor.sourceId),
  }
}

/** Существительные видов сущностей для списков: «29 валют», «9 видов топлива». */
const KIND_NOUN: Record<EntityKind, [string, string, string]> = {
  location: ['город', 'города', 'городов'],
  currency: ['валюта', 'валюты', 'валют'],
  country: ['страна', 'страны', 'стран'],
  economy: ['экономика', 'экономики', 'экономик'],
  fuel: ['вид топлива', 'вида топлива', 'видов топлива'],
  project: ['проект', 'проекта', 'проектов'],
  package: ['пакет', 'пакета', 'пакетов'],
  topic: ['значение', 'значения', 'значений'],
  team: ['команда', 'команды', 'команд'],
}

/** «По одному на каждый город / каждую валюту» — вместо служебного «позиция». */
const KIND_EACH: Record<EntityKind, string> = {
  location: 'по одному на каждый город',
  currency: 'по одной на каждую валюту',
  country: 'по одной на каждую страну',
  economy: 'по одной на каждую экономику',
  fuel: 'по одному на каждый вид топлива',
  project: 'по одному на каждый проект',
  package: 'по одному на каждый пакет',
  topic: 'по одному на каждую тему',
  team: 'по одной на каждую команду',
}

/**
 * Список по сущностям. Рейтинг: главное значение — имя сущности («газ»,
 * «индийская рупия»), число — в первом пункте и пояснении; порядок следует
 * агрегату рамки: max — наибольшее сверху, min — наименьшее, change — по
 * direction, прочие — по worse (без него — по убыванию значения). Сравнение:
 * главное значение — число, для двух сущностей обе строки в пояснении.
 */
function listAnswer(
  descriptor: MetricDescriptor,
  aggregate: Aggregate,
  frame: Frame,
  nowMs: number,
  rows: Array<{ job: EntityJob; core: Core }>,
): OracleAnswer {
  const ascending = rankAscending(frame.mode, aggregate, descriptor.worse, frame.direction)
  // Нейтральное перечисление (режим value) хранит порядок словаря — Минск, потом
  // Варшава: «лучшее первым» уместно только в рейтинге и сравнении.
  const ordered = frame.mode === 'value' ? rows : betterFirst(rows, descriptor.worse, ascending)
  const main = ordered[0]
  if (main == null) {
    return {
      status: 'unknown',
      value: '',
      label: descriptor.label,
      detail: '',
      meta: metaLine(descriptor.sourceId),
      href: hrefOf(descriptor.sourceId),
      reason: 'для сравнения не осталось ни одной строки',
    }
  }
  const items = ordered.map((row) => itemOf(descriptor, aggregate, nowMs, row.job, row.core))
  const mainItem = items[0]!
  const formatted = aggregateValueText(descriptor, aggregate, main.core, nowMs)
  const n = ordered.length
  const period = periodPhrase(frame.period, aggregate, nowMs)
  const noun = descriptor.entityKind == null ? null : KIND_NOUN[descriptor.entityKind]
  const nounText =
    noun == null
      ? `${formatRu(n)} ${pluralRu(n, ['значение', 'значения', 'значений'])}`
      : `${formatRu(n)} ${pluralRu(n, noun)}`
  const titleBit = main.core.title != null ? `, «${humanTitle(descriptor, main.core.title)}»` : ''

  if (frame.mode === 'rank') {
    const orderWord = rankOrderWord(
      frame.mode,
      aggregate,
      descriptor.worse,
      frame.direction,
      descriptor.entityKind === 'currency',
    )
    const valueWithUnit = `${formatted.value}${formatted.unit == null ? '' : ` ${formatted.unit}`}`
    return {
      status: 'answer',
      value: mainItem.label,
      unit: undefined,
      label: descriptor.label,
      detail: `${period}, ${nounText} — ${orderWord}; первое — ${mainItem.label}${titleBit} (${valueWithUnit})`,
      meta: metaLine(descriptor.sourceId),
      href: hrefOf(descriptor.sourceId),
      items,
    }
  }

  // сравнение (и value с несколькими сущностями): главное — число лучшего
  const eachPhrase =
    descriptor.entityKind == null ? 'по одной на каждую позицию' : KIND_EACH[descriptor.entityKind]
  if (items.length === 2) {
    const first = items[0]!
    const second = items[1]!
    const tail = descriptor.worse != null ? `; лучшее — ${mainItem.label}` : ''
    // Запись с заголовком («какая статья самая популярная»): заголовок первой
    // строки — впереди, обе строки сравнения остаются после него.
    const header = topRecordHeader(descriptor, aggregate, main.core)
    return {
      status: 'answer',
      value: formatted.value,
      unit: formatted.unit,
      label: descriptor.label,
      detail: `${header == null ? '' : `${header} · `}${period}: ${first.label} — ${first.value}, ${second.label} — ${second.value}${tail}`,
      meta: metaLine(descriptor.sourceId),
      href: hrefOf(descriptor.sourceId),
      items,
    }
  }
  const mainWord = descriptor.worse != null ? 'лучшее' : 'первое'
  return {
    status: 'answer',
    value: formatted.value,
    unit: formatted.unit,
    label: descriptor.label,
    detail: `${period}, ${nounText} (${eachPhrase}); ${mainWord} — ${mainItem.label}${titleBit}`,
    meta: metaLine(descriptor.sourceId),
    href: hrefOf(descriptor.sourceId),
    items,
  }
}

/**
 * Оконные действия при периоде «вся история» бессмысленны: среднее за всё время
 * на вопрос «сейчас сейчас» вводит в заблуждение. Такие рамки получают окно по
 * умолчанию — неделю против предыдущей недели; лучшее время — сегодня.
 */
const WINDOW_AGGREGATES: ReadonlySet<Aggregate> = new Set([
  'avg',
  'min',
  'max',
  'sum',
  'change',
  'vs_normal',
])

/**
 * Для грубых рядов (месяц, квартал, год) период «сейчас» — свежий
 * доступный бакет ряда, а не вся история: «где сейчас самая высокая
 * безработица» ранжирует страны по последнему месяцу, а не по
 * историческому максимуму. null — ряд не грубый или данных нет.
 */
function latestCoarseRange(
  descriptor: MetricDescriptor,
  nowMs: number,
  entity?: string,
): Range | null {
  const gran = descriptor.granularity
  if (gran !== 'month' && gran !== 'quarter' && gran !== 'year') {
    return null
  }
  const series = descriptor.series
  if (series == null || (series.where ?? '').includes('?')) {
    return null
  }
  try {
    const parts: string[] = []
    const params: unknown[] = []
    if (series.where != null) {
      parts.push(`(${series.where})`)
    }
    if (entity != null && entity.length > 0 && series.entityColumn != null) {
      parts.push(`${series.entityColumn} = ?`)
      params.push(entity)
    }
    const where = parts.length > 0 ? ` WHERE ${parts.join(' AND ')}` : ''
    const row = getDb()
      .prepare(`SELECT max(${series.time}) AS t FROM ${series.table}${where}`)
      .get(...params) as { t?: string | number | null } | undefined
    if (row?.t == null) {
      return null
    }
    const iso = String(row.t)
    const year = Number(iso.slice(0, 4))
    const month = Number(iso.slice(5, 7))
    if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
      return null
    }
    if (gran === 'year') {
      return periodRange({ kind: 'year', year }, nowMs)
    }
    if (gran === 'month') {
      return periodRange({ kind: 'month', year, month }, nowMs)
    }
    // Квартал: три месяца, оканчивающиеся месяцем метки (конец периода).
    const start = new Date(Date.UTC(year, month - 3, 1)).toISOString().slice(0, 10)
    const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
    return { from: start, to: `${end}~` }
  } catch {
    return null
  }
}

/**
 * Допустимое отставание источника для относительных периодов («сегодня»,
 * «вчера», «завтра», «за неделю»): источник отстаёт на несколько суток —
 * это норма (лаг публикации), а не «данных нет». В этом окне отвечаем
 * последними доступными сутками/окном и показываем границу в строке
 * происхождения «данные до …», не выдавая отставание за тишину.
 */
const LAG_GRACE_DAYS = 14

/** Последний доступный отрезок для относительного периода, ушедшего за конец
 *  данных не больше чем на LAG_GRACE_DAYS. null — период не относительный,
 *  далеко за данными или прогноз за горизонтом. */
function lagFallbackRange(
  descriptor: MetricDescriptor,
  period: Frame['period'],
  range: Range,
  coverage: Coverage,
): Range | null {
  if (descriptor.horizonDays != null) {
    return null
  }
  // Будущее без прогнозного ряда не отвечаем архивом: «курс доллара завтра»
  // остаётся честным отказом, а не курсом последней пятницы.
  const futurePeriod =
    period.kind === 'tomorrow' || period.kind === 'dayAfterTomorrow' || period.kind === 'nextDays'
  if (futurePeriod && !descriptor.id.includes('forecast')) {
    return null
  }
  if (
    ![
      'today',
      'yesterday',
      'tomorrow',
      'dayAfterTomorrow',
      'lastDays',
      'nextDays',
      'weekday',
      'weekend',
    ].includes(period.kind)
  ) {
    return null
  }
  const lastDay = coverage.last.slice(0, 10)
  const gap = Math.round(
    (Date.parse(`${range.from.slice(0, 10)}T00:00:00.000Z`) -
      Date.parse(`${lastDay}T00:00:00.000Z`)) /
      DAY_MS,
  )
  if (!Number.isFinite(gap) || gap <= 0 || gap > LAG_GRACE_DAYS) {
    return null
  }
  if (period.kind === 'weekday') {
    const wanted = ((Math.trunc(period.weekday) % 7) + 7) % 7
    const firstDay = coverage.first.slice(0, 10)
    for (let back = 0; back < 7; back += 1) {
      const day = shiftDay(lastDay, -back)
      if (day < firstDay) {
        break
      }
      if (new Date(`${day}T00:00:00.000Z`).getUTCDay() === wanted) {
        return { from: day, to: `${day}~` }
      }
    }
    return { from: lastDay, to: `${lastDay}~` }
  }
  if (period.kind === 'lastDays' || period.kind === 'nextDays') {
    const days = Math.min(Math.max(Math.trunc(period.days), 1), 62)
    return { from: shiftDay(lastDay, -(days - 1)), to: `${lastDay}~` }
  }
  return { from: lastDay, to: `${lastDay}~` }
}

function withDefaultWindow(frame: Frame, descriptor: MetricDescriptor): Frame {
  if (frame.period.kind !== 'now') {
    return frame
  }
  // Грубый ряд (месяц, квартал, год) на «сейчас» — свежий бакет ряда:
  // окно недели в нём пусто, поэтому период не переписываем.
  if (
    descriptor.granularity === 'month' ||
    descriptor.granularity === 'quarter' ||
    descriptor.granularity === 'year'
  ) {
    return frame
  }
  if (frame.mode !== 'value') {
    // Рейтинг и сравнение по последним значениям («какая валюта дороже всех»)
    // идут без окна. Оконные действия на частых рядах (час, событие) без окна
    // взяли бы весь ряд: «где сейчас трясёт сильнее всего» → землетрясение
    // 2011 года. Таким рамкам — та же неделя, что и в режиме значения.
    const frequent = descriptor.granularity === 'hour' || descriptor.granularity === 'event'
    if (frequent && WINDOW_AGGREGATES.has(frame.aggregate)) {
      return { ...frame, period: { kind: 'lastDays', days: 7 } }
    }
    return frame
  }
  if (WINDOW_AGGREGATES.has(frame.aggregate)) {
    return { ...frame, period: { kind: 'lastDays', days: 7 } }
  }
  if (frame.aggregate === 'best_time') {
    return { ...frame, period: { kind: 'today' } }
  }
  return frame
}

/**
 * Главный вход движка: рамка → готовый ответ. Никогда не бросает исключение —
 * незнакомое значение или пустой период превращаются в честный unknown.
 */
export async function answerFrame(frame: Frame): Promise<OracleAnswer> {
  const nowMs = clockNow()
  const descriptor = findMetric(frame.metric)
  if (descriptor == null) {
    return {
      status: 'unknown',
      value: '',
      label: 'Показатель',
      detail: '',
      meta: `Pythia · получено ${fmtFetchTime(nowMs)}`,
      href: '#ask',
      reason: 'такого показателя нет в реестре оракула',
    }
  }
  frame = withDefaultWindow(frame, descriptor)
  // custom отвечает на любой агрегат (мета-показатели) — проверку supports не проходит
  if (descriptor.custom != null) {
    return await descriptor.custom(frame)
  }
  if (!descriptor.supports.includes(frame.aggregate)) {
    return {
      status: 'unknown',
      value: '',
      label: descriptor.label,
      detail: '',
      meta: metaLine(descriptor.sourceId),
      href: hrefOf(descriptor.sourceId),
      reason: `показатель не поддерживает действие «${AGGREGATE_WORD[frame.aggregate]}»`,
    }
  }
  const unconsumed = unconsumedEntityKind(descriptor, frame)
  if (unconsumed != null) {
    return {
      status: 'unknown',
      value: '',
      label: descriptor.label,
      detail: '',
      meta: metaLine(descriptor.sourceId),
      href: hrefOf(descriptor.sourceId),
      reason: `показатель не учитывает ${entityKindWord(unconsumed)}`,
    }
  }
  const utcRange =
    (frame.period.kind === 'now' ? latestCoarseRange(descriptor, nowMs) : null) ??
    periodRange(frame.period, nowMs)
  // Ряды с наивным местным временем (погода, воздух, прогноз): окно периода
  // считается по поясу сущности. Для рейтинга/сравнения у каждого города свой
  // пояс — диапазон и «сейчас» считаются на задачу.
  const rangeForJob = (job: EntityJob): { range: Range; nowMs: number } => {
    if (
      descriptor.localTime === true &&
      descriptor.series?.entityColumn === 'location' &&
      job.pair == null
    ) {
      const timeZone = locationTimeZone(job.ref.value)
      if (timeZone != null) {
        const localNow = localNowMs(timeZone, nowMs)
        return {
          range:
            (frame.period.kind === 'now' ? latestCoarseRange(descriptor, localNow) : null) ??
            periodRange(frame.period, localNow),
          nowMs: localNow,
        }
      }
    }
    if (frame.period.kind === 'now') {
      const entityRange = latestCoarseRange(descriptor, nowMs, job.ref.value)
      if (entityRange != null) {
        return { range: entityRange, nowMs }
      }
    }
    return { range: utcRange, nowMs }
  }
  // прогнозный ряд живёт только в пределах горизонта: период, заходящий за
  // горизонт («на следующий месяц»), — честный unknown, а не усечённое окно.
  // Для местных рядов горизонт проверяется ниже по часам задачи.
  if (
    descriptor.localTime !== true &&
    descriptor.horizonDays != null &&
    utcRange.to.slice(0, 10) > shiftDay(utcDay(nowMs), descriptor.horizonDays - 1)
  ) {
    return {
      status: 'unknown',
      value: '',
      label: descriptor.label,
      detail: '',
      meta: metaLine(descriptor.sourceId),
      href: hrefOf(descriptor.sourceId),
      reason: `прогноз есть только на ${formatRu(descriptor.horizonDays)} ${pluralRu(
        descriptor.horizonDays,
        ['день', 'дня', 'дней'],
      )} вперёд`,
    }
  }

  try {
    const resolved = resolveExplicit(descriptor, frame)
    const explicit = resolved != null && resolved.length === 0 ? null : resolved
    const { jobs, list } = selectJobs(descriptor, frame, explicit)
    // Сущность не названа, а показатель измеряет именно по сущностям (город,
    // страна, вид топлива, валюта): общий расчёт по всем строкам таблицы дал бы
    // число без сущности — «7,3 °C» без города, «4 %» без страны. Такой рамке —
    // честная просьба назвать. Осмысленно без сущности считаются тема ленты
    // (фильтр) и показатели с entityOptional (землетрясения всего мира).
    const globalOnly = jobs.length === 1 && jobs[0]?.pair == null && jobs[0]?.ref.value === ''
    const frameKind = descriptor.entityKind
    if (
      globalOnly &&
      frameKind != null &&
      frameKind !== 'topic' &&
      descriptor.entityOptional !== true
    ) {
      const examples = listLabels(suggestEntities(frameKind, 3))
      return {
        status: 'unknown',
        value: '',
        label: descriptor.label,
        detail: '',
        meta: metaLine(descriptor.sourceId),
        href: hrefOf(descriptor.sourceId),
        reason: `назовите ${KIND_ASK[frameKind]}${examples ? ` — например, ${examples}` : ''}`,
      }
    }
    if (descriptor.id === 'fx.rate') {
      // Одиночное «евро» — курс евро к доллару (EUR/USD): «сколько стоил
      // евро в среднем за месяц». Рамка остаётся с одной валютой EUR.
      const eurOnly = jobs.filter((job) => job.pair == null && job.ref.value === 'EUR')
      if (eurOnly.length === 1 && jobs.length === 1) {
        const usd = ENTITY_VALUES.currency.find((ref) => ref.value === 'USD')
        const eurJob = eurOnly[0]!
        if (usd != null) {
          eurJob.pair = [eurJob.ref, usd]
          eurJob.ref = pairLabel(eurJob.ref, usd)
        }
      }
      const effective = jobs.filter((job) => !(job.pair == null && job.ref.value === 'EUR'))
      if (effective.length < jobs.length) {
        jobs.length = 0
        jobs.push(...effective)
      }
      if (
        jobs.some(
          (job) => job.pair != null && job.pair[0].value === 'EUR' && job.pair[1].value === 'EUR',
        )
      ) {
        return {
          status: 'unknown',
          value: '',
          label: descriptor.label,
          detail: '',
          meta: metaLine(descriptor.sourceId),
          href: hrefOf(descriptor.sourceId),
          reason: 'пара евро к евро не имеет смысла — назовите другую валюту',
        }
      }
    }

    const rows: Array<{ job: EntityJob; core: Core; nowMs: number }> = []
    let firstReason: string | undefined
    // покрытие ряда: период целиком вне данных — честный «не знаю»
    // («данные начинаются/заканчиваются»), а не ноль или усечённое окно
    const coverageOf = coverageLoader(descriptor, frame.aggregate)
    for (const job of jobs) {
      const clock = rangeForJob(job)
      if (
        descriptor.localTime === true &&
        descriptor.horizonDays != null &&
        clock.range.to.slice(0, 10) > shiftDay(utcDay(clock.nowMs), descriptor.horizonDays - 1)
      ) {
        if (firstReason == null) {
          firstReason = `прогноз есть только на ${formatRu(descriptor.horizonDays)} ${pluralRu(
            descriptor.horizonDays,
            ['день', 'дня', 'дней'],
          )} вперёд`
        }
        continue
      }
      const coverage = coverageOf(job)
      const outOfCoverage = coverageReason(
        coverage,
        clock.range,
        descriptor.horizonDays,
        descriptor.granularity === 'event',
      )
      let range = clock.range
      let lagFallback = false
      if (outOfCoverage != null) {
        const fallback =
          coverage == null
            ? null
            : lagFallbackRange(descriptor, frame.period, clock.range, coverage)
        if (fallback != null) {
          range = fallback
          lagFallback = true
        } else {
          if (firstReason == null) {
            firstReason = outOfCoverage
          }
          continue
        }
      }
      let core = await computeCore(
        descriptor,
        frame.aggregate,
        frame,
        range,
        clock.nowMs,
        job,
        lagFallback,
      )
      // Недельный день с лагом: совпавший день недели мог не иметь данных
      // (курсы по выходным) — второй заход по последним доступным суткам.
      if (!core.ok && lagFallback && coverage != null) {
        const lastDay = coverage.last.slice(0, 10)
        const tailRange = { from: lastDay, to: `${lastDay}~` }
        if (range.from !== tailRange.from || range.to !== tailRange.to) {
          const retry = await computeCore(
            descriptor,
            frame.aggregate,
            frame,
            tailRange,
            clock.nowMs,
            job,
            true,
          )
          if (retry.ok) {
            range = tailRange
            core = retry
          }
        }
      }
      if (core.ok) {
        rows.push({ job, core, nowMs: clock.nowMs })
      } else if (firstReason == null) {
        firstReason = core.reason
      }
    }
    if (rows.length === 0) {
      // «Самый сильный толчок в Италии за неделю» без единого толчка в этом
      // окне: не молчим «наблюдений нет», а отвечаем «толчков не было» —
      // это факт о периоде, а не отсутствие покрытия ряда.
      if (
        descriptor.id === 'geo.magnitude' &&
        firstReason === 'за этот период наблюдений нет' &&
        Object.values(frame.entities).some((values) => (values?.length ?? 0) > 0)
      ) {
        return {
          status: 'answer',
          value: '—',
          label: descriptor.label,
          detail: `${periodText(frame.period, nowMs)} толчков не было — магнитуду измерить не на чем`,
          meta: metaLine(descriptor.sourceId),
          href: hrefOf(descriptor.sourceId),
        }
      }
      return {
        status: 'unknown',
        value: '',
        label: descriptor.label,
        detail: '',
        meta: metaLine(descriptor.sourceId),
        href: hrefOf(descriptor.sourceId),
        reason: firstReason ?? emptyReason(descriptor.sourceId, utcRange, nowMs),
      }
    }
    if (frame.derive != null) {
      return derivedAnswer(descriptor, frame, rows[0]!.nowMs, rows)
    }
    if (list && rows.length > 1) {
      return listAnswer(descriptor, frame.aggregate, frame, nowMs, rows)
    }
    return scalarAnswer(
      descriptor,
      frame.aggregate,
      frame,
      rows[0]!.nowMs,
      rows[0]!.job,
      rows[0]!.core,
    )
  } catch (error) {
    if (error instanceof EntityResolveError) {
      return {
        status: 'unknown',
        value: '',
        label: descriptor.label,
        detail: '',
        meta: metaLine(descriptor.sourceId),
        href: hrefOf(descriptor.sourceId),
        reason: `«${error.raw}» — такого ${entityKindWord(error.kind)} нет в словаре оракула`,
      }
    }
    throw error
  }
}
