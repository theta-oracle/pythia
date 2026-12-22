/**
 * Реестр показателей оракула — «движок рамки».
 *
 * Описатели живут по файлу в каждом домене (weather/hn/wiki/geo/energy/
 * finance/metrics.ts и oracle/metrics.ts); новый источник получает ответы,
 * строку тренда и наблюдения одной записью в свой metrics.ts — без кода на
 * каждый вопрос. Распознавание вопроса сюда не входит: движок принимает
 * готовую рамку (Frame) и детерминированно считает ответ.
 */

import { getDb } from '../../db.js'
import { weatherMetrics } from '../weather/metrics.js'
import { hnMetrics } from '../hn/metrics.js'
import { wikiMetrics } from '../wiki/metrics.js'
import { geoMetrics } from '../geo/metrics.js'
import { energyMetrics } from '../energy/metrics.js'
import { marineMetrics } from '../marine/metrics.js'
import { climateMetrics } from '../climate/metrics.js'
import { financeMetrics } from '../finance/metrics.js'
import { forecastMetrics } from '../forecast/metrics.js'
import { macroMetrics } from '../macro/metrics.js'
import { spaceweatherMetrics } from '../spaceweather/metrics.js'
import { holidaysMetrics } from '../holidays/metrics.js'
import { owidMetrics } from '../owid/metrics.js'
import { eurostatMetrics } from '../eurostat/metrics.js'
import { osloMetrics } from '../oslo/metrics.js'
import { newsMetrics } from '../news/metrics.js'
import { politicsMetrics } from '../politics/metrics.js'
import { pypiMetrics, PYPI_PACKAGES } from '../pypi/metrics.js'
import { sportMetrics } from '../sport/metrics.js'
import { SPORT_TEAMS } from '../sport/teams.js'
import { MACRO_COUNTRIES } from '../macro/countries.js'
import { WEATHER } from '../../collector/config.js'
import { metaMetrics } from './metrics.js'
import { ORACLE_EXAMPLES } from './examples.js'
import type { EntityKind, EntityValue, Frame, MetricDescriptor, Period } from './contract.js'

export * from './contract.js'

// Агрегаты Всемирного банка: регионы, группы дохода, союзы. У них region.id = 'NA' в API.
const WORLD_BANK_AGGREGATES: ReadonlySet<string> = new Set([
  'AFE',
  'AFW',
  'ARB',
  'CEB',
  'CSS',
  'EAP',
  'EAR',
  'EAS',
  'ECA',
  'ECS',
  'EMU',
  'EUU',
  'FCS',
  'FCV',
  'HIC',
  'HPC',
  'IBD',
  'IBT',
  'IDA',
  'IDB',
  'IDX',
  'INX',
  'LAC',
  'LCN',
  'LDC',
  'LIC',
  'LMC',
  'LMY',
  'LTE',
  'MEA',
  'MIC',
  'MNA',
  'NAC',
  'OED',
  'OSS',
  'PRE',
  'PSS',
  'PST',
  'SAS',
  'SSA',
  'SSF',
  'SST',
  'TEA',
  'TEC',
  'TLA',
  'TMN',
  'TSA',
  'TSS',
  'UMC',
  'WLD',
])

// ---------- Словарь значений сущностей ----------

// Локации — те же пятнадцать городов, что у коллектора (WEATHER.locations):
// значение и подпись приходят из конфига, основы названий — для узнавания
// в вопросе («в Варшаве», «в Риге») — рядом, по идентификатору.
const LOCATION_STEMS: Record<string, string> = {
  minsk: 'минск',
  warsaw: 'варшав',
  vilnius: 'вильнюс',
  riga: 'риг',
  tallinn: 'таллин',
  kyiv: 'киев',
  moscow: 'москв',
  berlin: 'берлин',
  prague: 'праг',
  vienna: 'вен',
  budapest: 'будапешт',
  bucharest: 'бухарест',
  sofia: 'софи',
  stockholm: 'стокгольм',
  helsinki: 'хельсинк',
}

// Предложная форма городов для пояснений движка: «в Минске», «в Варшаве».
const LOCATION_IN: Record<string, string> = {
  minsk: 'Минске',
  warsaw: 'Варшаве',
  vilnius: 'Вильнюсе',
  riga: 'Риге',
  tallinn: 'Таллине',
  kyiv: 'Киеве',
  moscow: 'Москве',
  berlin: 'Берлине',
  prague: 'Праге',
  vienna: 'Вене',
  budapest: 'Будапеште',
  bucharest: 'Бухаресте',
  sofia: 'Софии',
  stockholm: 'Стокгольме',
  helsinki: 'Хельсинки',
}

// Локации — те же пятнадцать городов, что у коллектора (WEATHER.locations):
// значение и подпись приходят из конфига, основы названий — для узнавания
// в вопросе («в Варшаве», «в Риге») — рядом, по идентификатору.
const LOCATION_VALUES: EntityValue[] = WEATHER.locations.map((location) => ({
  value: location.name,
  label: location.label,
  aliases: [LOCATION_STEMS[location.name] ?? location.label.toLowerCase(), location.name],
  inLabel: LOCATION_IN[location.name],
}))

// Осло — прибрежный город моря вне 15 городов погоды: сущность принимается
// только рамкой морского источника и показывается в каталоге для интерфейса.
const MARINE_OSLO_VALUE: EntityValue = {
  value: 'oslo',
  label: 'Осло',
  aliases: ['осло', 'oslo'],
  inLabel: 'Осло',
}

// Валюты — 30 кодов Frankfurter в хранилище плюс база евро; подписи — именительный падеж.
const CURRENCY_VALUES: EntityValue[] = [
  {
    value: 'USD',
    label: 'доллар США',
    aliases: ['доллар', 'бакс', 'бакса', 'баксом', 'баксы', 'баксов', 'usd'],
  },
  { value: 'EUR', label: 'евро', aliases: ['евро', 'eur'] },
  { value: 'GBP', label: 'фунт стерлингов', aliases: ['фунт', 'gbp'] },
  { value: 'CHF', label: 'швейцарский франк', aliases: ['франк', 'chf'] },
  { value: 'JPY', label: 'японская иена', aliases: ['иен', 'йен', 'jpy'] },
  { value: 'CNY', label: 'китайский юань', aliases: ['юан', 'cny'] },
  { value: 'PLN', label: 'польский злотый', aliases: ['злот', 'pln'] },
  { value: 'CZK', label: 'чешская крона', aliases: ['чешск крон', 'czk'] },
  { value: 'SEK', label: 'шведская крона', aliases: ['швед крон', 'sek'] },
  { value: 'NOK', label: 'норвежская крона', aliases: ['норвеж крон', 'nok'] },
  { value: 'DKK', label: 'датская крона', aliases: ['датск крон', 'dkk'] },
  { value: 'ISK', label: 'исландская крона', aliases: ['исланд крон', 'isk'] },
  { value: 'TRY', label: 'турецкая лира', aliases: ['лир', 'try'] },
  {
    value: 'RON',
    label: 'румынский лей',
    aliases: ['лей', 'лея', 'леи', 'леев', 'леем', 'лею', 'лее', 'ron'],
  },
  { value: 'BGN', label: 'болгарский лев', aliases: ['лев', 'bgn'] },
  { value: 'HUF', label: 'венгерский форинт', aliases: ['форинт', 'huf'] },
  { value: 'INR', label: 'индийская рупия', aliases: ['рупи', 'inr'] },
  { value: 'IDR', label: 'индонезийская рупия', aliases: ['рупи', 'idr'] },
  { value: 'PHP', label: 'филиппинское песо', aliases: ['песо', 'php'] },
  { value: 'MXN', label: 'мексиканское песо', aliases: ['песо', 'mxn'] },
  { value: 'BRL', label: 'бразильский реал', aliases: ['реал', 'brl'] },
  { value: 'ZAR', label: 'южноафриканский рэнд', aliases: ['рэнд', 'zar'] },
  { value: 'KRW', label: 'южнокорейская вона', aliases: ['вон', 'krw'] },
  { value: 'HKD', label: 'гонконгский доллар', aliases: ['гонконг', 'hkd'] },
  { value: 'SGD', label: 'сингапурский доллар', aliases: ['сингапур', 'sgd'] },
  { value: 'NZD', label: 'новозеландский доллар', aliases: ['новозел', 'nzd'] },
  { value: 'AUD', label: 'австралийский доллар', aliases: ['австрал', 'aud'] },
  { value: 'CAD', label: 'канадский доллар', aliases: ['канад', 'cad'] },
  { value: 'ILS', label: 'израильский шекель', aliases: ['шекель', 'ils'] },
  { value: 'THB', label: 'таиландский бат', aliases: ['бат', 'thb'] },
  { value: 'MYR', label: 'малайзийский ринггит', aliases: ['ринггит', 'myr'] },
]

// Виды топлива из carbon_generation; подписи — именительный падеж для списка.
const FUEL_VALUES: EntityValue[] = [
  { value: 'wind', label: 'ветер', aliases: ['ветер', 'ветр', 'wind'] },
  { value: 'gas', label: 'газ', aliases: ['газ', 'газов', 'gas'] },
  { value: 'imports', label: 'импорт', aliases: ['импорт', 'import'] },
  { value: 'nuclear', label: 'атом', aliases: ['атом', 'ядер', 'nuclear'] },
  { value: 'coal', label: 'уголь', aliases: ['уголь', 'угол', 'coal'] },
  { value: 'solar', label: 'солнце', aliases: ['солнц', 'солнечн', 'solar'] },
  { value: 'hydro', label: 'гидро', aliases: ['гидро', 'гидроэлектростанц', 'hydro'] },
  { value: 'biomass', label: 'биомасса', aliases: ['биомасс', 'biomass'] },
  { value: 'other', label: 'прочее', aliases: ['проч', 'друг', 'other'] },
]

// Страны для землетрясений: value — английское имя (оно встречается в строках
// USGS), русская подпись и псевдонимы для вопроса. Поиск делает matchesQuakeSearch.
const COUNTRY_VALUES: EntityValue[] = [
  { value: 'japan', label: 'Япония', aliases: ['япон'] },
  { value: 'chile', label: 'Чили', aliases: ['чили'] },
  { value: 'united states', label: 'США', aliases: ['сша', 'usa', 'америк'] },
  { value: 'indonesia', label: 'Индонезия', aliases: ['индонез'] },
  { value: 'philippines', label: 'Филиппины', aliases: ['филиппин'] },
  { value: 'mexico', label: 'Мексика', aliases: ['мексик'] },
  { value: 'new zealand', label: 'Новая Зеландия', aliases: ['зеланд'] },
  { value: 'italy', label: 'Италия', aliases: ['итали'] },
  { value: 'greece', label: 'Греция', aliases: ['греци'] },
  { value: 'turkey', label: 'Турция', aliases: ['турци'] },
  { value: 'iran', label: 'Иран', aliases: ['иран'] },
  { value: 'afghanistan', label: 'Афганистан', aliases: ['афганистан'] },
  { value: 'pakistan', label: 'Пакистан', aliases: ['пакистан'] },
  { value: 'china', label: 'Китай', aliases: ['кита'] },
  { value: 'russia', label: 'Россия', aliases: ['росси', 'russia'] },
  { value: 'peru', label: 'Перу', aliases: ['перу'] },
  { value: 'argentina', label: 'Аргентина', aliases: ['аргентин'] },
  { value: 'papua new guinea', label: 'Папуа — Новая Гвинея', aliases: ['папуа'] },
  { value: 'solomon islands', label: 'Соломоновы Острова', aliases: ['соломон'] },
  { value: 'vanuatu', label: 'Вануату', aliases: ['вануату'] },
  { value: 'tonga', label: 'Тонга', aliases: ['тонга'] },
  { value: 'fiji', label: 'Фиджи', aliases: ['фиджи'] },
  { value: 'taiwan', label: 'Тайвань', aliases: ['тайван'] },
  { value: 'myanmar', label: 'Мьянма', aliases: ['мьянм', 'бирм'] },
  { value: 'india', label: 'Индия', aliases: ['инди'] },
  { value: 'nepal', label: 'Непал', aliases: ['непал'] },
  { value: 'bolivia', label: 'Боливия', aliases: ['боливи'] },
  { value: 'colombia', label: 'Колумбия', aliases: ['колумб'] },
  { value: 'ecuador', label: 'Эквадор', aliases: ['эквадор'] },
  { value: 'guatemala', label: 'Гватемала', aliases: ['гватемал'] },
  { value: 'canada', label: 'Канада', aliases: ['канад'] },
  { value: 'haiti', label: 'Гаити', aliases: ['гаити'] },
  { value: 'iceland', label: 'Исландия', aliases: ['исланд'] },
  { value: 'albania', label: 'Албания', aliases: ['албан'] },
  { value: 'algeria', label: 'Алжир', aliases: ['алжир'] },
  { value: 'tajikistan', label: 'Таджикистан', aliases: ['таджик'] },
  { value: 'south africa', label: 'ЮАР', aliases: ['юар'] },
  { value: 'romania', label: 'Румыния', aliases: ['румын'] },
  { value: 'portugal', label: 'Португалия', aliases: ['португал'] },
]

// Проекты Википедии — те же два, что собирает коллектор.
const PROJECT_VALUES: EntityValue[] = [
  {
    value: 'en.wikipedia',
    label: 'Английская Википедия',
    aliases: ['английская википедия', 'english'],
  },
  { value: 'ru.wikipedia', label: 'Русская Википедия', aliases: ['русская википедия', 'russian'] },
]

/**
 * Родительный падеж валют — для фразы «евро стоил 0,9300 швейцарского франка».
 * Незнакомый код — подпись как есть.
 */
const CURRENCY_GENITIVE: Record<string, string> = {
  USD: 'доллара США',
  EUR: 'евро',
  GBP: 'фунта стерлингов',
  CHF: 'швейцарского франка',
  JPY: 'японской иены',
  CNY: 'китайского юаня',
  PLN: 'польского злотого',
  CZK: 'чешской кроны',
  SEK: 'шведской кроны',
  NOK: 'норвежской кроны',
  DKK: 'датской кроны',
  ISK: 'исландской кроны',
  TRY: 'турецкой лиры',
  RON: 'румынского лея',
  BGN: 'болгарского лева',
  HUF: 'венгерского форинта',
  INR: 'индийской рупии',
  IDR: 'индонезийской рупии',
  PHP: 'филиппинского песо',
  MXN: 'мексиканского песо',
  BRL: 'бразильского реала',
  ZAR: 'южноафриканского рэнда',
  KRW: 'южнокорейской воны',
  HKD: 'гонконгского доллара',
  SGD: 'сингапурского доллара',
  NZD: 'новозеландского доллара',
  AUD: 'австралийского доллара',
  CAD: 'канадского доллара',
  ILS: 'израильского шекеля',
  THB: 'таиландского бата',
  MYR: 'малайзийского ринггита',
}

/** Родительный падеж валюты: «евро стоил 0,9300 швейцарского франка». */
export function currencyGenitive(value: string, label: string): string {
  return CURRENCY_GENITIVE[value] ?? label
}

/**
 * Значения сущностей по видам — словарь для решателя и проверки рамок.
 * Тему (topic) значениями не перечисляют — свободный текст.
 */
export const ENTITY_VALUES: Record<EntityKind, EntityValue[]> = {
  location: LOCATION_VALUES,
  currency: CURRENCY_VALUES,
  country: COUNTRY_VALUES,
  fuel: FUEL_VALUES,
  project: PROJECT_VALUES,
  // Пакеты Python с PyPI: имя пакета и разговорные варианты.
  package: PYPI_PACKAGES,
  // Экономики по классификации Всемирного банка — коды ISO 3 с русскими названиями.
  economy: Object.values(MACRO_COUNTRIES).map((entry) =>
    WORLD_BANK_AGGREGATES.has(entry.value) ? { ...entry, aggregate: true } : entry,
  ),
  topic: [],
  // Клубы АПЛ: подпись по-русски, псевдонимы и английские названия.
  team: SPORT_TEAMS.map((team) => ({
    value: team.value,
    label: team.label,
    aliases: team.aliases ?? [],
  })),
}

// ---------- Сборка каталога ----------

const metricList: MetricDescriptor[] = [
  ...weatherMetrics,
  ...hnMetrics,
  ...wikiMetrics,
  ...geoMetrics,
  ...energyMetrics,
  ...financeMetrics,
  ...forecastMetrics,
  ...macroMetrics,
  ...spaceweatherMetrics,
  ...holidaysMetrics,
  ...owidMetrics,
  ...eurostatMetrics,
  ...osloMetrics,
  ...sportMetrics,
  ...newsMetrics,
  ...politicsMetrics,
  ...pypiMetrics,
  ...marineMetrics,
  ...climateMetrics,
  ...metaMetrics,
]

/** Все описатели реестра; идентификаторы уникальны (проверяет catalog.test.ts). */
export const metricCatalog: readonly MetricDescriptor[] = metricList

/** Описатель по идентификатору показателя; null — рамка про неизвестное. */
export function findMetric(metric: string): MetricDescriptor | null {
  return metricCatalog.find((descriptor) => descriptor.id === metric) ?? null
}

// ---------- Разбор сущностей рамки ----------

/** Сущность рамки не узнали — оракул объясняет, чего именно он не знает. */
export class EntityResolveError extends Error {
  constructor(
    public readonly kind: EntityKind,
    public readonly raw: string,
  ) {
    super(`не знаю такого значения (${kind}): ${raw}`)
    this.name = 'EntityResolveError'
  }
}

const KIND_WORD: Record<EntityKind, string> = {
  location: 'места',
  currency: 'валюты',
  country: 'страны',
  economy: 'страны',
  fuel: 'вида топлива',
  project: 'проекта',
  package: 'пакета',
  topic: 'темы',
  team: 'команды',
}

/** Слово для честной причины: «такого места нет в словаре оракула». */
export function entityKindWord(kind: EntityKind): string {
  return KIND_WORD[kind]
}

/** Точное совпадение по значению, подписи или псевдониму (без учёта регистра). */
function matchEntity(entry: EntityValue, raw: string): boolean {
  const needle = raw.toLowerCase()
  if (entry.value.toLowerCase() === needle || entry.label.toLowerCase() === needle) {
    return true
  }
  return (entry.aliases ?? []).some((alias) => alias.toLowerCase() === needle)
}

/**
 * Сущности, явно заданные в рамке: null — сущностей нет (агрегат по всем
 * строкам показателя). Значения проверяются по словарю (значение, подпись
 * или псевдоним); тема — свободный текст без проверки. Бросает
 * EntityResolveError для незнакомых значений.
 */
export function resolveExplicit(
  descriptor: MetricDescriptor,
  frame: Frame,
): Array<{ value: string; label: string; aliases?: string[] }> | null {
  const kind = descriptor.entityKind
  if (kind == null) {
    return null
  }
  const requested = frame.entities?.[kind] ?? []
  if (requested.length === 0) {
    return null
  }
  if (kind === 'topic') {
    return requested
      .filter((topic) => topic.trim().length > 0)
      .map((topic) => ({ value: topic, label: topic }))
  }
  const registry = ENTITY_VALUES[kind]
  return requested.map((raw) => {
    const found =
      registry.find((entry) => matchEntity(entry, raw)) ??
      (kind === 'location' &&
      descriptor.sourceId === 'src-marine' &&
      matchEntity(MARINE_OSLO_VALUE, raw)
        ? MARINE_OSLO_VALUE
        : undefined)
    if (!found) {
      throw new EntityResolveError(kind, raw)
    }
    return found
  })
}

/**
 * Вид сущности, который рамка задаёт, а показатель не потребляет: «fx.rate»
 * с location или погода с темой. Незнакомые значения вида по словарю не
 * проверяются здесь — их ловит resolveExplicit.
 */
export function unconsumedEntityKind(
  descriptor: MetricDescriptor,
  frame: Frame,
): EntityKind | null {
  for (const kind of Object.keys(ENTITY_VALUES) as EntityKind[]) {
    if (kind === descriptor.entityKind) {
      continue
    }
    const values = frame.entities?.[kind]
    if (values != null && values.some((value) => value.trim().length > 0)) {
      return kind
    }
  }
  return null
}

// ---------- Каталог для GraphQL ----------

const PERIOD_KIND_TO_GQL: Record<Period['kind'], string> = {
  now: 'NOW',
  today: 'TODAY',
  yesterday: 'YESTERDAY',
  tomorrow: 'TOMORROW',
  dayAfterTomorrow: 'DAY_AFTER_TOMORROW',
  lastDays: 'LAST_DAYS',
  nextDays: 'NEXT_DAYS',
  weekday: 'WEEKDAY',
  weekend: 'WEEKEND',
  month: 'MONTH',
  year: 'YEAR',
}

/** Период описателя → форма для GraphQL-типа OraclePeriodInput. */
export function toPeriodInput(period: Period): {
  kind: string
  days: number | null
  year: number | null
  month: number | null
  weekday: number | null
} {
  return {
    kind: PERIOD_KIND_TO_GQL[period.kind],
    days: period.kind === 'lastDays' || period.kind === 'nextDays' ? period.days : null,
    year: period.kind === 'month' || period.kind === 'year' ? period.year : null,
    month: period.kind === 'month' ? period.month : null,
    weekday: period.kind === 'weekday' ? period.weekday : null,
  }
}

const SOURCE_LABEL_FALLBACK = 'Pythia'

/** Подписи источников одним запросом: id → название из реестра источников. */
function sourceNames(): Record<string, string> {
  const rows = getDb().prepare('SELECT id, name FROM sources').all() as Array<{
    id: string
    name: string
  }>
  return Object.fromEntries(rows.map((row) => [row.id, row.name]))
}

/** Каталог для GraphQL: показатели и значения сущностей по видам. */
export function catalogForGraphQL(): {
  metrics: Array<Record<string, unknown>>
  entities: Array<{ kind: string; values: EntityValue[] }>
  examples: typeof ORACLE_EXAMPLES
} {
  const names = sourceNames()
  const metrics = metricCatalog.map((descriptor) => ({
    id: descriptor.id,
    label: descriptor.label,
    unit: descriptor.unit ?? null,
    about: descriptor.about,
    sourceId: descriptor.sourceId,
    sourceLabel:
      names[descriptor.sourceId] ??
      (descriptor.sourceId === 'meta' ? SOURCE_LABEL_FALLBACK : descriptor.sourceId),
    supports: descriptor.supports.map((aggregate) => aggregate.toUpperCase()),
    defaultAggregate: descriptor.defaultAggregate.toUpperCase(),
    entityKind: descriptor.entityKind == null ? null : descriptor.entityKind.toUpperCase(),
    valueKind: descriptor.valueKind === 'localTime' ? 'LOCAL_TIME' : 'NUMBER',
    levels: descriptor.levels ?? null,
    defaultPeriod: toPeriodInput(descriptor.defaultPeriod),
  }))
  const entities = (Object.keys(ENTITY_VALUES) as EntityKind[])
    .filter((kind) => ENTITY_VALUES[kind].length > 0)
    .map((kind) => ({
      kind: kind.toUpperCase(),
      values:
        kind === 'location' ? [...ENTITY_VALUES[kind], MARINE_OSLO_VALUE] : ENTITY_VALUES[kind],
    }))
  return { metrics, entities, examples: ORACLE_EXAMPLES }
}

// ---------- Подключение швов движка (ADR-013, этап 2) ----------
// Каталог — это адаптер Pythia: он один знает, где лежат ряды и как искать
// место в событиях. Движок (engine.ts) не импортирует ни одного домена.
// Регистрация швов — в composition root (entries/core.ts): там нет цикла
// инициализации engine ↔ catalog.
