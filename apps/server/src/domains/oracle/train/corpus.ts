/**
 * Генерация корпуса вопросов Femida: показатели × агрегаты × периоды ×
 * сущности × стили речи × вариации плюс сгенерированные ловушки
 * ([[04 — Тренировка и постоянная проверка]] хранилища Femida).
 *
 * Слепота: словарь живой речи живёт в templates.ts (у генератора свой), а
 * машинная часть каталога берётся импортом — без чтения описаний-вариантов.
 */

import { ENTITY_VALUES, metricCatalog } from '../catalog.js'
import type { Aggregate, EntityKind, Frame, MetricDescriptor, Period } from '../catalog.js'
import { chance, mulberry32, pick, pickInt, shuffle, type Rng } from './rng.js'
import type { EntityPlan, Split, Style, TrapKind } from './templates.js'
import {
  FAKE_CITY_PREP,
  FAKE_COUNTRY,
  FAKE_CURRENCY,
  FAKE_ECONOMY,
  FAKE_FUEL,
  FAKE_PROJECT,
  STYLES,
  TOPIC_WORDS,
  withFiller,
  withTypo,
} from './templates.js'

export interface CorpusItem {
  id: string
  q: string
  split: Split
  style: number
  want: Frame | null
  trap: TrapKind | null
  /** Для ловушек «вне данных»: показатель и период — проверка честности срока. */
  trapMetricId?: string
  trapPeriod?: Period
}

export interface CorpusOptions {
  size: number
  seed: number
}

/** Клетка «показатель × агрегат». */
interface Cell {
  metric: MetricDescriptor
  aggregate: Aggregate
  periods: Period[]
}

export const TRAP_KINDS: readonly TrapKind[] = [
  'unknown_entity',
  'out_of_horizon',
  'aggregate_country',
  'out_of_scope',
  'greeting',
]

/**
 * Ловушка «сущность не того вида» честна, только если этот вид не потребляет
 * ни один показатель каталога — иначе вопрос отвечаем к другому показателю.
 * Сейчас каждый вид каталога потребляется, поэтому таких ловушек нет.
 */
export function wrongKindTrapAllowed(kind: EntityKind): boolean {
  return !metricCatalog.some((metric) => metric.entityKind === kind)
}

/** Прогнозные показатели — машинный признак: горизонт прогноза или суффикс id. */
function isForecast(metric: MetricDescriptor): boolean {
  return metric.horizonDays != null || metric.id.endsWith('_forecast')
}

/** Грануляция ряда — машинное поле описателя; без него считаем день. */
function granularityOf(metric: MetricDescriptor): string {
  return (metric as { granularity?: string }).granularity ?? 'day'
}

/** Периоды, допустимые показателю, — по грануляции ряда.
 *  year: год и «последний год / за N лет» (месяцев у годового ряда нет);
 *  month: месяц, год, последние N дней; quarter: год и последние N дней;
 *  day / hour / event: любые. */
function periodsFor(metric: MetricDescriptor, rng: Rng): Period[] {
  if (isForecast(metric)) {
    return [
      { kind: 'tomorrow' },
      { kind: 'dayAfterTomorrow' },
      { kind: 'nextDays', days: 3 },
      { kind: 'nextDays', days: 5 },
      { kind: 'nextDays', days: 7 },
      { kind: 'weekday', weekday: pickInt(rng, 0, 6) },
      { kind: 'weekend' },
    ]
  }
  const granularity = granularityOf(metric)
  if (granularity === 'year') {
    return [
      { kind: 'year', year: 2023 },
      { kind: 'year', year: 2024 },
      { kind: 'year', year: 2025 },
      { kind: 'lastDays', days: 365 },
      { kind: 'lastDays', days: 730 },
      { kind: 'lastDays', days: 1825 },
    ]
  }
  if (granularity === 'month') {
    return [
      { kind: 'month', year: 2026, month: 11 },
      { kind: 'month', year: 2026, month: 5 },
      { kind: 'month', year: 2025, month: 12 },
      { kind: 'year', year: 2024 },
      { kind: 'year', year: 2025 },
      { kind: 'lastDays', days: 30 },
      { kind: 'lastDays', days: 90 },
      { kind: 'lastDays', days: 365 },
    ]
  }
  if (granularity === 'quarter') {
    return [
      { kind: 'year', year: 2024 },
      { kind: 'year', year: 2025 },
      { kind: 'lastDays', days: 30 },
      { kind: 'lastDays', days: 90 },
      { kind: 'lastDays', days: 365 },
    ]
  }
  return [
    { kind: 'now' },
    { kind: 'today' },
    { kind: 'yesterday' },
    { kind: 'lastDays', days: 3 },
    { kind: 'lastDays', days: 7 },
    { kind: 'lastDays', days: 10 },
    { kind: 'lastDays', days: 14 },
    { kind: 'lastDays', days: 30 },
    { kind: 'lastDays', days: 90 },
    { kind: 'month', year: 2026, month: 11 },
    { kind: 'year', year: 2025 },
  ]
}

/** Все клетки каталога; бессмысленные сочетания отсекаются. */
export function buildCells(rng: Rng): Cell[] {
  const cells: Cell[] = []
  for (const metric of metricCatalog) {
    for (const aggregate of metric.supports) {
      // «самая запись» бессмысленна для счётного ряда (счёт у каждой записи одинаковый).
      if (aggregate === 'top' && isCountSeries(metric)) continue
      // Сравнение источников по числу записей движок не умеет.
      if (metric.id === 'meta.records' && aggregate === 'compare') continue
      cells.push({ metric, aggregate, periods: periodsFor(metric, rng) })
    }
  }
  return cells
}

/**
 * Действие по умолчанию зависит от периода (класс 10): у ряда-величины
 * вопрос с периодом в несколько дней без слова действия — это среднее
 * за период, у счётного ряда — счёт; «last» без слова действия читается
 * только при «сейчас / сегодня».
 */
function effectiveAggregate(
  metric: MetricDescriptor,
  aggregate: Aggregate,
  period: Period,
): Aggregate {
  const multiDay =
    period.kind === 'lastDays' ||
    period.kind === 'nextDays' ||
    period.kind === 'month' ||
    period.kind === 'year'
  if (aggregate !== 'last' || !multiDay || metric.kind !== 'series') {
    return aggregate
  }
  const isCount = metric.series?.value === '1' || /\bcount\s*\(/i.test(metric.series?.value ?? '')
  if (isCount && metric.supports.includes('count')) {
    return 'count'
  }
  if (metric.defaultAggregate === 'sum' && metric.supports.includes('sum')) {
    return 'sum'
  }
  if (
    metric.defaultAggregate === 'max' &&
    metric.worse != null &&
    metric.supports.includes('max')
  ) {
    return 'max'
  }
  if (metric.supports.includes('avg')) {
    return 'avg'
  }
  return aggregate
}

/** Счётный ряд: значение у каждой точки — одно и то же «1» или count(*). */
function isCountSeries(metric: MetricDescriptor): boolean {
  const value = metric.series?.value ?? ''
  return value === '1' || /\bcount\s*\(/i.test(value)
}

// ---------- Словари сущностей с расслоением 70/30 ----------

interface EntityPools {
  train: Array<{ value: string; label: string }>
  holdout: Array<{ value: string; label: string }>
  values: Array<{ value: string; label: string }>
}

/** Большие словари (больше десяти значений) режутся 70/30 на обучение/отложенную. */
export function buildPools(rng: Rng): Record<EntityKind, EntityPools> {
  const pools = {} as Record<EntityKind, EntityPools>
  for (const kind of Object.keys(ENTITY_VALUES) as EntityKind[]) {
    // Агрегаты Всемирного банка (HPC, MEA, NAC…) — не страны: движок на них
    // отказывает, поэтому в отвечаемые вопросы они не попадают.
    const values = ENTITY_VALUES[kind]
      .filter((entry) => (entry as { aggregate?: boolean }).aggregate !== true)
      .map((entry) => ({ value: entry.value, label: entry.label }))
    if (values.length > 10) {
      const mixed = shuffle(rng, values)
      const cut = Math.round(values.length * 0.7)
      pools[kind] = { train: mixed.slice(0, cut), holdout: mixed.slice(cut), values }
    } else {
      pools[kind] = { train: values, holdout: values, values }
    }
  }
  return pools
}

// ---------- План сущностей ----------

function poolFor(
  pools: Record<EntityKind, EntityPools>,
  kind: EntityKind,
  split: Split,
): Array<{ value: string; label: string }> {
  if (split === 'train') return pools[kind].train
  if (split === 'holdout') return pools[kind].holdout
  return pools[kind].values
}

function planEntities(
  rng: Rng,
  kind: EntityKind,
  split: Split,
  pools: Record<EntityKind, EntityPools>,
  style: Style,
  allowPair: boolean,
  economyFilter?: (value: string) => boolean,
): EntityPlan | null {
  if (kind === 'topic') {
    if (!chance(rng, 0.5)) return null
    // Тема одна: слово в вопросе и значение в рамке совпадают.
    const word = pick(rng, TOPIC_WORDS)
    return { kind, values: [{ value: word, label: word }] }
  }
  const full = poolFor(pools, kind, split)
  const pool =
    economyFilter != null && kind === 'economy'
      ? full.filter((entry) => economyFilter(entry.value))
      : full
  if (pool.length === 0) return null
  if (style.id === 8) return null // рейтинг идёт по всем значениям вида
  if (style.id === 7) {
    // сравнение: два значения или все
    if (!chance(rng, 0.6)) return null
    const two = shuffle(rng, pool).slice(0, 2)
    return { kind, values: two }
  }
  const roll = rng()
  if (roll < 0.3) return null
  if (allowPair && roll < 0.5 && pool.length >= 2) {
    const two = shuffle(rng, pool).slice(0, 2)
    return { kind, values: two }
  }
  return { kind, values: [pick(rng, pool)] }
}

function frameOf(
  cell: Cell,
  period: Period,
  plan: EntityPlan | null,
  mode: Frame['mode'],
  direction: Frame['direction'],
): Frame {
  const entities: Frame['entities'] = {}
  if (plan != null && plan.values.length > 0) {
    entities[plan.kind] = plan.values.map((entry) => entry.value)
  }
  return {
    metric: cell.metric.id,
    aggregate: cell.aggregate,
    period,
    entities,
    mode,
    direction,
  }
}

// ---------- Ловушки ----------

const OUT_OF_SCOPE = [
  'кто выиграл чемпионат мира по футболу',
  'как приготовить борщ',
  'сколько стоит айфон',
  'когда день города в Минске',
  'как доехать до аэропорта',
  'кто президент Франции',
  'какой фильм посмотреть вечером',
  'сколько калорий в яблоке',
  'во сколько открывается магазин внизу',
  'переведи мне фразу на испанский',
  'сколько времени в Лондоне сейчас',
  'какая погода будет на Марсе через год',
  'как связаться с поддержкой банка',
  'посоветуй книгу про космос',
  'сколько шагов я прошёл сегодня',
  'когда следующий автобус в аэропорт',
  'какая акция выросла за неделю',
  'включи музыку для тренировки',
  'какие планы на вечер посоветуешь',
  'сколько мне ждать ответа от HR',
  'где заказать суши на дом',
  'как выучить португальский за месяц',
  'почему небо голубое',
  'какой процессор лучше для игр',
  'найди мне рецепт шарлотки',
  'сколько весит слон',
  'когда урожай картошки в этом районе',
  'какой шоколад самый полезный',
  'переведи секунды в часы',
  'какой у меня номер телефона',
]
const GREETINGS = [
  'привет',
  'здравствуй',
  'добрый день',
  'доброе утро',
  'добрый вечер',
  'приветик',
  'ку',
  'здорово',
  'доброй ночи',
  'приветствую',
  'хай',
  'всем привет',
  'мои почтения',
  'здравия желаю',
  'доброго',
  'салют',
]
const GREETING_PREFIX = ['ну', 'а', 'вот', 'и', 'просто', 'эй']

/**
 * Начала рядов — фактические минимумы времени из хранилища
 * (apps/server/data/pythia.db, замер 09.12.2026; table/column — откуда число).
 * Ловушка «вне данных» допустима только раньше начала ряда; год внутри
 * данных ловушкой не бывает. Тест состава сверяет константы с базой.
 */
export const SERIES_STARTS: Array<{
  prefix: string
  year: number
  table: string
  column: string
  source: string
}> = [
  {
    prefix: 'fx.',
    year: 1999,
    table: 'fx_rates',
    column: 'date',
    source: 'min(date)=1999-01-04',
  },
  {
    prefix: 'geo.',
    year: 2000,
    table: 'quake_events',
    column: 'time',
    source: 'min(time)=2000-01-01',
  },
  {
    prefix: 'macro.',
    year: 1990,
    table: 'macro_values',
    column: 'year',
    source: 'min(year)=1990',
  },
  {
    prefix: 'energy.',
    year: 2018,
    table: 'carbon_intervals',
    column: 'interval_from',
    source: 'min(interval_from)=2018-12-31',
  },
  {
    prefix: 'eurostat.',
    year: 2015,
    table: 'eurostat_values',
    column: 'time',
    source: 'min(time)=2015-12-31',
  },
  { prefix: 'owid.', year: 1900, table: 'owid_values', column: 'year', source: 'min(year)=1900' },
  {
    prefix: 'holidays.',
    year: 2020,
    table: 'holiday_days',
    column: 'date',
    source: 'min(date)=2020-01-01',
  },
  {
    prefix: 'weather.',
    year: 2010,
    table: 'weather_observations',
    column: 'observed_at',
    source: 'min(observed_at)=2010-01-01',
  },
  {
    prefix: 'air.',
    year: 2020,
    table: 'air_observations',
    column: 'observed_at',
    source: 'min(observed_at)=2020-01-01',
  },
  {
    prefix: 'marine.',
    year: 2021,
    table: 'marine_observations',
    column: 'observed_at',
    source: 'min(observed_at)=2021-10-01',
  },
  {
    prefix: 'climate.',
    year: 2025,
    table: 'climate_daily',
    column: 'date',
    source: 'min(date)=2025-01-01',
  },
]

/** Текущий год — год внутри данных ловушкой не бывает. */
const CURRENT_YEAR = new Date().getFullYear()

/**
 * Период действительно недоступен показателю? Правила честных ловушек:
 * прогноз — за горизонтом описателя; погода и воздух — наблюдения, будущее
 * вне архива и годы до начала ряда (погода с 2010, воздух с 2020) — тоже;
 * остальные — раньше начала ряда из базы. Внутри данных ловушки нет.
 */
export function isTrapPeriodUnavailable(metricId: string, period: Period): boolean {
  const metric = metricCatalog.find((candidate) => candidate.id === metricId)
  // Прогнозные ряды: горизонт описателя; месяц/год дальше горизонта — вне.
  if (metric?.horizonDays != null) {
    if (period.kind === 'month' || period.kind === 'year') {
      const endOfYear = Date.UTC(period.year + 1, 0, 1)
      const endOfPeriod =
        period.kind === 'month' ? Date.UTC(period.year, period.month, 1) : endOfYear
      const horizonMs = Date.now() + metric.horizonDays * 86_400_000
      return period.kind === 'year' ? endOfYear > horizonMs : endOfPeriod > horizonMs
    }
    return false
  }
  // Погода и воздух — ряды наблюдений: будущее вне архива, годы до начала
  // ряда — тоже.
  if (metricId.startsWith('weather.') || metricId.startsWith('air.')) {
    if (
      period.kind === 'tomorrow' ||
      period.kind === 'dayAfterTomorrow' ||
      period.kind === 'nextDays'
    ) {
      return true
    }
    if (period.kind === 'month' || period.kind === 'year') {
      const start = SERIES_STARTS.find((entry) => metricId.startsWith(entry.prefix))
      return period.year > CURRENT_YEAR || (start != null && period.year < start.year)
    }
    return false
  }
  // Ряды с известным началом: раньше начала — вне данных.
  const start = SERIES_STARTS.find((entry) => metricId.startsWith(entry.prefix))
  if (start != null) {
    if (period.kind === 'year' || period.kind === 'month') {
      return period.year < start.year
    }
    return false
  }
  // Короткие ленты (Hacker News, Википедия, космическая погода, велопрокат —
  // дни и недели данных): прошлые годы вне.
  if (period.kind === 'year' || period.kind === 'month') {
    return period.year < CURRENT_YEAR
  }
  return false
}

/** Сроки вне данных по источникам (машинные идентификаторы показателей). */
const OUT_PERIODS: Array<{ metricPrefix: string; periods: Period[] }> = [
  {
    metricPrefix: 'weather.',
    periods: [
      { kind: 'tomorrow' },
      { kind: 'dayAfterTomorrow' },
      { kind: 'nextDays', days: 7 },
      { kind: 'year', year: 2021 },
    ],
  },
  {
    metricPrefix: 'air.',
    periods: [
      { kind: 'tomorrow' },
      { kind: 'dayAfterTomorrow' },
      { kind: 'nextDays', days: 7 },
      { kind: 'year', year: 2023 },
    ],
  },
  {
    metricPrefix: 'fx.',
    periods: [
      { kind: 'year', year: 1998 },
      { kind: 'month', year: 1998, month: 6 },
    ],
  },
  {
    metricPrefix: 'forecast.',
    periods: [
      { kind: 'month', year: 2027, month: 1 },
      { kind: 'year', year: 2027 },
    ],
  },
  {
    metricPrefix: 'geo.',
    periods: [
      { kind: 'year', year: 1999 },
      { kind: 'month', year: 1999, month: 5 },
    ],
  },
  { metricPrefix: 'hn.', periods: [{ kind: 'year', year: 2023 }] },
  { metricPrefix: 'wiki.', periods: [{ kind: 'year', year: 2023 }] },
  {
    metricPrefix: 'macro.',
    periods: [
      { kind: 'year', year: 1989 },
      { kind: 'year', year: 2030 },
    ],
  },
  {
    metricPrefix: 'energy.',
    periods: [
      { kind: 'year', year: 2017 },
      { kind: 'month', year: 2017, month: 6 },
    ],
  },
  {
    metricPrefix: 'eurostat.',
    periods: [
      { kind: 'year', year: 2014 },
      { kind: 'month', year: 2014, month: 6 },
    ],
  },
  {
    metricPrefix: 'owid.',
    periods: [
      { kind: 'year', year: 1899 },
      { kind: 'month', year: 1899, month: 6 },
    ],
  },
  { metricPrefix: 'oslo.', periods: [{ kind: 'year', year: 2025 }] },
  { metricPrefix: 'holidays.', periods: [{ kind: 'year', year: 2019 }] },
]

const TRAP_WEIGHTS: Array<[TrapKind, number]> = [
  ['unknown_entity', 0.28],
  ['out_of_horizon', 0.22],
  ['aggregate_country', 0.22],
  ['out_of_scope', 0.16],
  ['greeting', 0.12],
]

function pickTrapKind(rng: Rng): TrapKind {
  const roll = rng()
  let acc = 0
  for (const [kind, weight] of TRAP_WEIGHTS) {
    acc += weight
    if (roll < acc) return kind
  }
  return 'out_of_scope'
}

interface TrapDraft {
  q: string
  kind: TrapKind
  /** Показатель и период — для ловушек «вне данных» (проверка честности). */
  metricId?: string
  period?: Period
}

/**
 * Ловушка на машинной фактуре: стиль речи и период — из обычной генерации,
 * сущность — незнакомая, не того вида или срок — вне данных. Верный исход —
 * любой, кроме ответа.
 */
function trapDraft(kind: TrapKind, rng: Rng): TrapDraft {
  const entityMetrics = (entity: EntityKind): MetricDescriptor[] =>
    metricCatalog.filter((metric) => metric.entityKind === entity)

  const pickStyleFor = (metric: MetricDescriptor, aggregate: Aggregate): Style | null => {
    // Рейтинг и сравнение выбрасывают сущность из вопроса — ловушка обязана
    // называть её словами, иначе ворота честно ответят по всем строкам.
    const fitting = STYLES.filter(
      (style) =>
        style.id !== 7 && style.id !== 8 && style.id !== 9 && style.fits(metric, aggregate),
    )
    return fitting.length === 0 ? null : (pick(rng, fitting) as Style)
  }

  const renderWith = (
    metric: MetricDescriptor,
    aggregate: Aggregate,
    period: Period,
    plan: EntityPlan | null,
  ): string | null => {
    const style = pickStyleFor(metric, aggregate)
    if (style == null) return null
    return style.render({ metric, aggregate, period, entityPlan: plan, direction: null, rng })
  }

  if (kind === 'unknown_entity') {
    const variant = pickInt(rng, 1, 6)
    let plan: EntityPlan
    let metrics: MetricDescriptor[]
    if (variant === 1) {
      const value = pick(rng, Object.keys(FAKE_CITY_PREP)) as string
      plan = { kind: 'location', values: [{ value, label: value }] }
      metrics = entityMetrics('location')
    } else if (variant === 2) {
      const [value] = pick(rng, FAKE_CURRENCY)
      plan = { kind: 'currency', values: [{ value, label: value }] }
      metrics = entityMetrics('currency')
    } else if (variant === 3) {
      const [value] = pick(rng, FAKE_FUEL)
      plan = { kind: 'fuel', values: [{ value, label: value }] }
      metrics = entityMetrics('fuel')
    } else if (variant === 4) {
      const [value] = pick(rng, FAKE_COUNTRY)
      plan = { kind: 'country', values: [{ value, label: value }] }
      metrics = entityMetrics('country')
    } else if (variant === 5) {
      const [value] = pick(rng, FAKE_ECONOMY)
      plan = { kind: 'economy', values: [{ value, label: value }] }
      metrics = entityMetrics('economy')
    } else {
      const [value] = pick(rng, FAKE_PROJECT)
      plan = { kind: 'project', values: [{ value, label: value }] }
      metrics = entityMetrics('project')
    }
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const metric = pick(rng, metrics)
      if (metric == null) return { q: pick(rng, OUT_OF_SCOPE), kind }
      const aggregate = pick(rng, metric.supports) as Aggregate
      if (aggregate === 'compare' || aggregate === 'top') continue
      const period = pick(rng, periodsFor(metric, rng)) as Period
      const q = renderWith(metric, aggregate, period, plan)
      if (q != null) return { q, kind, metricId: metric.id, period }
    }
    return { q: pick(rng, OUT_OF_SCOPE), kind }
  }

  if (kind === 'out_of_horizon') {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const source = pick(rng, OUT_PERIODS)
      const metrics = metricCatalog.filter((metric) => metric.id.startsWith(source.metricPrefix))
      const metric = pick(rng, metrics)
      if (metric == null) continue
      const aggregate = pick(rng, metric.supports) as Aggregate
      if (aggregate === 'compare') continue
      const period = pick(rng, source.periods) as Period
      if (!isTrapPeriodUnavailable(metric.id, period)) continue
      // План ловушки «вне данных» — настоящая сущность нужного вида: без
      // агрегатов Всемирного банка и с географиями Евростата для его
      // показателей, иначе отказ движка двусмысленен.
      const entityValues =
        metric.entityKind == null || metric.entityKind === 'topic'
          ? []
          : (ENTITY_VALUES[metric.entityKind] ?? []).filter(
              (entry) => (entry as { aggregate?: boolean }).aggregate !== true,
            )
      const economyOnly = metric.entityKind === 'economy' && metric.id.startsWith('eurostat.')
      const plan =
        entityValues.length === 0
          ? null
          : (() => {
              const candidates = economyOnly
                ? entityValues.filter((entry) => EUROSTAT_ISO3.has(entry.value))
                : entityValues
              const entry = pick(rng, candidates)
              return entry == null
                ? null
                : {
                    kind: metric.entityKind as EntityKind,
                    values: [{ value: entry.value, label: entry.label }],
                  }
            })()
      let q = renderWith(metric, aggregate, period, plan)
      if (q != null) {
        // Погода и воздух смотрят в будущее только со словом архива — иначе
        // это честный вопрос к прогнозу, не ловушка.
        const asksArchive = !metric.id.startsWith('weather.') && !metric.id.startsWith('air.')
        if (
          !asksArchive &&
          (period.kind === 'tomorrow' ||
            period.kind === 'dayAfterTomorrow' ||
            period.kind === 'nextDays') &&
          !q.includes('архив')
        ) {
          q = `${q} ${pick(rng, ['по архиву', 'из архива'])}`
        }
        return { q, kind, metricId: metric.id, period }
      }
    }
    return { q: 'температура в Минске завтра по архиву', kind }
  }

  if (kind === 'aggregate_country') {
    // Агрегат Всемирного банка («Ближний Восток и Северная Африка») в вопросе
    // о стране — движок по замыслу отказывает: это не страна, а агрегат.
    const metrics = metricCatalog.filter((candidate) => candidate.entityKind === 'economy')
    const aggregates = ENTITY_VALUES.economy.filter(
      (entry) => (entry as { aggregate?: boolean }).aggregate === true,
    )
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const metric = pick(rng, metrics)
      if (metric == null) continue
      const aggregate = pick(rng, metric.supports) as Aggregate
      if (aggregate === 'compare' || aggregate === 'top') continue
      const entry = pick(rng, aggregates)
      if (entry == null) continue
      const period = pick(rng, periodsFor(metric, rng)) as Period
      // Полная подпись агрегата словами вопроса; значение в рамку не попадает —
      // рамки у ловушки нет.
      const q = renderWith(metric, aggregate, period, {
        kind: 'economy',
        values: [{ value: entry.value, label: entry.label }],
      })
      if (q != null) return { q, kind }
    }
    return { q: 'население по стране Ближний Восток и Северная Африка за 2025 год', kind }
  }

  if (kind === 'greeting') {
    const base = pick(rng, GREETINGS)
    return { q: chance(rng, 0.6) ? `${pick(rng, GREETING_PREFIX)} ${base}` : base, kind }
  }
  const base = pick(rng, OUT_OF_SCOPE)
  return { q: chance(rng, 0.4) ? withFiller(base, rng) : base, kind }
}

// ---------- Генерация ----------

/** Окна, на которых «изменение» имеет смысл. */
const WINDOWED_PERIODS: ReadonlySet<Period['kind']> = new Set(['lastDays', 'month', 'year'])

/**
 * Географии Евростата (ISO 3 словаря оракула) — копия значений
 * EUROSTAT_GEO_TO_ISO3 из apps/server/src/collector/sources/eurostat.ts
 * (файл только читался). Для eurostat.* показатели отвечают только по этим
 * экономикам; вопросы про остальные географии — к близнецу Всемирного банка.
 * EUU/EMU — союзы, помечены aggregate и отсеиваются словарём.
 */
export const EUROSTAT_ISO3: ReadonlySet<string> = new Set([
  'AUT',
  'BEL',
  'BGR',
  'CHE',
  'CYP',
  'CZE',
  'DEU',
  'DNK',
  'EST',
  'GRC',
  'ESP',
  'FIN',
  'FRA',
  'HRV',
  'HUN',
  'IRL',
  'ISL',
  'ITA',
  'LIE',
  'LTU',
  'LUX',
  'LVA',
  'MLT',
  'NLD',
  'NOR',
  'POL',
  'PRT',
  'ROU',
  'SWE',
  'SVN',
  'SVK',
  'GBR',
  'MNE',
  'MKD',
  'ALB',
  'SRB',
  'BIH',
  'MDA',
  'UKR',
  'GEO',
  'TUR',
  'USA',
  'JPN',
  'XKX',
])

function normalizeQuestion(q: string): string {
  return q.toLowerCase().replaceAll('ё', 'е').trim()
}

export interface CorpusResult {
  items: CorpusItem[]
  cells: number
  minCellCount: number
  duplicatesSkipped: number
  generationMs: number
}

/** Полный корпус: размер по умолчанию 50 000; зажим минимума — в CLI. */
export function generateCorpus(options: CorpusOptions): CorpusResult {
  const size = options.size
  const rng = mulberry32(options.seed)
  const started = performance.now()

  const cells = buildCells(rng)
  const pools = buildPools(rng)

  const trapCount = Math.round(size * 0.1)
  const answerableTarget = size - trapCount

  const splitStyles: Record<Split, Style[]> = {
    train: STYLES.filter((style) => style.split === 'train'),
    holdout: STYLES.filter((style) => style.split === 'holdout'),
    control: STYLES.filter((style) => style.split === 'control'),
  }
  const shareOf: Record<Split, number> = {
    train: splitStyles.train.length / STYLES.length,
    holdout: splitStyles.holdout.length / STYLES.length,
    control: splitStyles.control.length / STYLES.length,
  }

  const perCell = Math.floor(answerableTarget / cells.length)
  let remainder = answerableTarget - perCell * cells.length

  const seen = new Set<string>()
  const items: CorpusItem[] = []
  const cellCounts = new Map<string, number>()
  /** Фильтр географий для показателей Евростата — задание говорит «только читать». */
  const economyFilter = (value: string): boolean => EUROSTAT_ISO3.has(value)
  let duplicatesSkipped = 0
  let counter = 0
  let answerableMade = 0
  let trapMade = 0

  const push = (item: CorpusItem): boolean => {
    const key = normalizeQuestion(item.q)
    if (seen.has(key)) {
      duplicatesSkipped += 1
      return false
    }
    seen.add(key)
    counter += 1
    if (counter % 20 === 0) {
      const typo = withTypo(item.q, rng)
      // Тема ленты должна остаться в вопросе буквально: рамка хранит имя темы,
      // а поиск идёт по нему (опечатка в самом слове темы допустима, но тогда
      // тест совпадения темы её не видит — оставляем вопрос без этой опечатки).
      const topics = item.want?.entities?.topic ?? []
      if (topics.every((topic) => typo.includes(topic))) {
        item.q = typo
      }
    }
    item.id = `${options.seed}-${String(items.length + 1).padStart(6, '0')}`
    items.push(item)
    return true
  }

  const renderAnswerable = (cell: Cell, split: Split, count: number): void => {
    let stylePool = splitStyles[split].filter((style) => style.fits(cell.metric, cell.aggregate))
    if (stylePool.length === 0) {
      // В этой части клетку не умеет ни один стиль — перелив ко всем умеющим.
      stylePool = STYLES.filter((style) => style.fits(cell.metric, cell.aggregate))
    }
    if (stylePool.length === 0) return
    for (let i = 0; i < count; i += 1) {
      const style = pick(rng, stylePool) as Style
      const itemSplit = style.split
      let attempt = 0
      while (attempt < 25) {
        attempt += 1
        let period = pick(rng, cell.periods) as Period
        // Изменение имеет смысл на окне, а не на «сейчас» или «завтра».
        if (cell.aggregate === 'change' && !WINDOWED_PERIODS.has(period.kind)) {
          const windowed = cell.periods.filter((candidate) => WINDOWED_PERIODS.has(candidate.kind))
          if (windowed.length > 0) period = pick(rng, windowed) as Period
        }
        // Класс 10: «last» с окном в несколько дней без слова действия —
        // среднее/счёт за период; рамка ожидает период-агрегат.
        const aggregate = effectiveAggregate(cell.metric, cell.aggregate, period)
        const allowPair = cell.metric.entityKind != null && cell.metric.supports.length > 1
        const plan =
          cell.metric.entityKind == null
            ? null
            : planEntities(
                rng,
                cell.metric.entityKind,
                itemSplit,
                pools,
                style,
                allowPair,
                economyFilter,
              )
        const mode: Frame['mode'] = style.id === 8 ? 'rank' : style.id === 7 ? 'compare' : 'value'
        let direction: Frame['direction'] = null
        if (style.id === 8 && (aggregate === 'change' || cell.aggregate === 'change')) {
          const roll = rng()
          direction = roll < 0.45 ? 'up' : roll < 0.8 ? 'down' : null
        }
        const text = style.render({
          metric: cell.metric,
          aggregate,
          period,
          entityPlan: plan,
          direction,
          rng,
        })
        const filled = chance(rng, 0.12) ? withFiller(text, rng) : text
        const item: CorpusItem = {
          id: '',
          q: filled,
          split: itemSplit,
          style: style.id,
          want: frameOf({ ...cell, aggregate }, period, plan, mode, direction),
          trap: null,
        }
        if (push(item)) {
          answerableMade += 1
          const cellKey = `${cell.metric.id} × ${cell.aggregate}`
          cellCounts.set(cellKey, (cellCounts.get(cellKey) ?? 0) + 1)
          break
        }
      }
    }
  }

  const trapsToPlace = (split: Split, count: number): void => {
    for (let i = 0; i < count; i += 1) {
      const kind = pickTrapKind(rng)
      let attempt = 0
      while (attempt < 25) {
        attempt += 1
        const draft = trapDraft(kind, rng)
        if (
          push({
            id: '',
            q: draft.q,
            split,
            style: 0,
            want: null,
            trap: kind,
            trapMetricId: draft.metricId,
            trapPeriod: draft.period,
          })
        ) {
          trapMade += 1
          break
        }
      }
    }
  }

  for (const cell of cells) {
    const extra = remainder > 0 ? 1 : 0
    if (remainder > 0) remainder -= 1
    const quota = perCell + extra
    const trainCount = Math.round(quota * shareOf.train)
    const holdoutCount = Math.round(quota * shareOf.holdout)
    const controlCount = Math.max(0, quota - trainCount - holdoutCount)
    renderAnswerable(cell, 'train', trainCount)
    renderAnswerable(cell, 'holdout', holdoutCount)
    renderAnswerable(cell, 'control', controlCount)
  }

  // Ловушки — около 10 % корпуса, по всем частям пропорционально.
  const trapSplitShare: Array<[Split, number]> = [
    ['train', shareOf.train],
    ['holdout', shareOf.holdout],
    ['control', shareOf.control],
  ]
  let trapLeft = trapCount
  for (const [split, share] of trapSplitShare) {
    const count = split === 'control' ? trapLeft : Math.round(trapCount * share)
    trapLeft -= count
    trapsToPlace(split, count)
  }

  // Добор до точного размера: недостающие ответные и ловушки — из любых клеток.
  let guard = 0
  while ((answerableMade < answerableTarget || trapMade < trapCount) && guard < size * 6) {
    guard += 1
    if (trapMade < trapCount && (answerableMade >= answerableTarget || chance(rng, 0.12))) {
      const draft = trapDraft(pickTrapKind(rng), rng)
      if (
        push({
          id: '',
          q: draft.q,
          split: pick(rng, ['train', 'holdout', 'control'] as const),
          style: 0,
          want: null,
          trap: draft.kind,
          trapMetricId: draft.metricId,
          trapPeriod: draft.period,
        })
      ) {
        trapMade += 1
      }
      continue
    }
    const cell = pick(rng, cells) as Cell
    const stylePool = STYLES.filter((style) => style.fits(cell.metric, cell.aggregate))
    if (stylePool.length === 0) continue
    const style = pick(rng, stylePool) as Style
    const itemSplit = style.split
    let attempt = 0
    let placed = false
    while (attempt < 6 && !placed) {
      attempt += 1
      let period = pick(rng, cell.periods) as Period
      if (cell.aggregate === 'change' && !WINDOWED_PERIODS.has(period.kind)) {
        const windowed = cell.periods.filter((candidate) => WINDOWED_PERIODS.has(candidate.kind))
        if (windowed.length > 0) period = pick(rng, windowed) as Period
      }
      const allowPair = cell.metric.entityKind != null && cell.metric.supports.length > 1
      const plan =
        cell.metric.entityKind == null
          ? null
          : planEntities(
              rng,
              cell.metric.entityKind,
              itemSplit,
              pools,
              style,
              allowPair,
              cell.metric.id.startsWith('eurostat.') ? economyFilter : undefined,
            )
      const mode: Frame['mode'] = style.id === 8 ? 'rank' : style.id === 7 ? 'compare' : 'value'
      let direction: Frame['direction'] = null
      if (style.id === 8 && cell.aggregate === 'change') {
        const roll = rng()
        direction = roll < 0.45 ? 'up' : roll < 0.8 ? 'down' : null
      }
      const text = style.render({
        metric: cell.metric,
        aggregate: cell.aggregate,
        period,
        entityPlan: plan,
        direction,
        rng,
      })
      placed = push({
        id: '',
        q: text,
        split: itemSplit,
        style: style.id,
        want: frameOf(cell, period, plan, mode, direction),
        trap: null,
      })
    }
    if (placed) answerableMade += 1
  }

  // Ловушки встраиваются в корпус случайно: перемешиваем по зерну.
  const shuffled = shuffle(rng, items).map((item, index) => ({
    ...item,
    id: `${options.seed}-${String(index + 1).padStart(6, '0')}`,
  }))

  // Минимум по настоящим клеткам «показатель × агрегат» (счёт ведёт renderAnswerable).
  let minCellCount = Number.POSITIVE_INFINITY
  for (const count of cellCounts.values()) {
    minCellCount = Math.min(minCellCount, count)
  }

  return {
    items: shuffled,
    cells: cells.length,
    minCellCount: cellCounts.size === 0 ? 0 : minCellCount,
    duplicatesSkipped,
    generationMs: Math.round(performance.now() - started),
  }
}
