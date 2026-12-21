import { gql, type TypedDocumentNode } from '@apollo/client'
import { formatDataUntil, formatTimeAgo } from '../format'
import {
  frameToInput,
  type OracleAnswerData,
  type OracleAnswerVariables,
  type OracleEntities,
  type OracleFrame,
  type OracleFrameInput,
  type OraclePeriod,
} from './oracle'

/**
 * Документы общего экрана источника. Экран строится по каталогу оракула:
 * показатели источника выбираются из `oracleCatalog` по идентификатору из
 * реестра источников, а карточка каждого показателя — это `oracleAnswer`
 * с рамкой по умолчанию, которую описывает сам каталог (действие и период).
 */

// ---------- Каталог ----------

/** Описатель показателя в каталоге оракула (выборка ORACLE_SOURCE_QUERY). */
export interface OracleCatalogMetric {
  id: string
  label: string
  unit: string | null
  supports: string[]
  defaultAggregate: string
  entityKind: string | null
  sourceId: string
  sourceLabel: string
  defaultPeriod: OraclePeriod
}

/** Значение сущности: каноническое значение и подпись по-русски. */
export interface OracleCatalogEntityValue {
  value: string
  label: string
}

/** Значения сущностей одного вида. */
export interface OracleCatalogEntityValues {
  kind: string
  values: OracleCatalogEntityValue[]
}

export interface OracleSourceData {
  oracleCatalog: {
    metrics: OracleCatalogMetric[]
    entities: OracleCatalogEntityValues[]
  }
}

/** Каталог показателей оракула: что меряем, откуда и рамка по умолчанию. */
export const ORACLE_SOURCE_QUERY: TypedDocumentNode<OracleSourceData> = gql`
  query OracleSource {
    oracleCatalog {
      metrics {
        id
        label
        unit
        supports
        defaultAggregate
        entityKind
        sourceId
        sourceLabel
        defaultPeriod {
          kind
          days
          year
          month
          weekday
        }
      }
      entities {
        kind
        values {
          value
          label
        }
      }
    }
  }
`

/** Строка реестра источников: название и честная свежесть для заголовка экрана. */
export interface OracleSourceRow {
  id: string
  name: string
  status: string
  lastRunAt: string | null
  dataUntil: string | null
}

export interface OracleSourceInfoData {
  sources: OracleSourceRow[]
}

/** Свежесть и название источника — тот же запрос источников, что на «Обзоре». */
export const ORACLE_SOURCE_INFO_QUERY: TypedDocumentNode<OracleSourceInfoData> = gql`
  query OracleSourceInfo {
    sources {
      id
      name
      status
      lastRunAt
      dataUntil
    }
  }
`

export const ORACLE_METRIC_ANSWER_QUERY: TypedDocumentNode<
  OracleAnswerData,
  OracleAnswerVariables
> = gql`
  query OracleMetricAnswer($frame: OracleFrameInput!) {
    oracleAnswer(frame: $frame) {
      status
      value
      unit
      label
      detail
      meta
      href
      items {
        label
        value
        unit
        detail
      }
      reason
    }
  }
`

// ---------- Помощники экрана ----------

/** Адрес страницы → идентификатор источника: '#source/forecast' → 'forecast'. */
export function navIdFromHash(hash: string): string {
  const path = hash.replace(/^#/, '').split('?')[0] ?? ''
  return path.startsWith('source/') ? path.slice('source/'.length) : ''
}

/** Идентификатор источника в реестре сервера: 'forecast' → 'src-forecast'. */
export function serverSourceId(navId: string): string {
  return navId.length > 0 ? `src-${navId}` : ''
}

/** Показатели источника из каталога: одна запись реестра — один экран. */
export function sourceMetrics(
  metrics: readonly OracleCatalogMetric[],
  sourceId: string,
): OracleCatalogMetric[] {
  return metrics.filter((metric) => metric.sourceId === sourceId)
}

/** Значения сущностей вида из каталога: 'LOCATION' → Минск, Варшава… */
export function entityValues(
  entities: readonly OracleCatalogEntityValues[],
  kind: string,
): OracleCatalogEntityValue[] {
  return entities.find((entry) => entry.kind === kind)?.values ?? []
}

const EMPTY_ENTITIES: OracleEntities = {
  location: [],
  currency: [],
  country: [],
  economy: [],
  fuel: [],
  project: [],
  package: [],
  topic: [],
  team: [],
}

/** Вид сущности в каталоге → поле сущностей рамки. */
const KIND_TO_FIELD: Record<string, keyof OracleEntities> = {
  LOCATION: 'location',
  CURRENCY: 'currency',
  COUNTRY: 'country',
  ECONOMY: 'economy',
  FUEL: 'fuel',
  PROJECT: 'project',
  PACKAGE: 'package',
  TOPIC: 'topic',
  TEAM: 'team',
}

/**
 * Сущности рамки по виду показателя: локации — обе карточных города (Минск
 * и Варшава, как на остальных погодных экранах), валюты — доллар к евро,
 * экономики — Беларусь и Польша (для Евростата, где Беларуси нет, — Польша
 * и Германия), остальные виды — первое значение вида. Без вида — сущностей нет.
 */
export function frameEntities(
  metric: Pick<OracleCatalogMetric, 'entityKind'> & Partial<Pick<OracleCatalogMetric, 'sourceId'>>,
  entities: readonly OracleCatalogEntityValues[],
): OracleEntities {
  const kind = metric.entityKind
  const field = kind != null ? KIND_TO_FIELD[kind] : null
  if (kind == null || field == null) {
    return { ...EMPTY_ENTITIES }
  }
  if (kind === 'CURRENCY') {
    return { ...EMPTY_ENTITIES, currency: ['USD', 'EUR'] }
  }
  const values = entityValues(entities, kind)
  const known = new Set(values.map((value) => value.value))
  // У локаций — пара городов, как во всём продукте; у экономик — то, что интересно
  // здесь и сейчас; у остальных — первое значение. Незнакомых значений не подставляем.
  const preferred =
    kind === 'LOCATION'
      ? metric.sourceId === 'src-marine'
        ? ['oslo', 'helsinki']
        : values.slice(0, 2).map((value) => value.value)
      : kind === 'ECONOMY'
        ? metric.sourceId === 'src-eurostat'
          ? ['POL', 'DEU']
          : ['BLR', 'POL']
        : values.slice(0, 1).map((value) => value.value)
  const chosen = preferred.filter((value) => known.has(value))
  const fallback = chosen.length > 0 ? chosen : values.slice(0, 1).map((value) => value.value)
  if (fallback.length === 0) {
    return { ...EMPTY_ENTITIES }
  }
  return { ...EMPTY_ENTITIES, [field]: fallback }
}

/** Рамка по умолчанию: действие и период называет каталог, сущности — вид показателя. */
export function metricFrame(
  metric: OracleCatalogMetric,
  entities: readonly OracleCatalogEntityValues[],
): OracleFrameInput {
  return frameToInput({
    metric: metric.id,
    aggregate: metric.defaultAggregate,
    period: { ...metric.defaultPeriod },
    entities: frameEntities(metric, entities),
    mode: 'VALUE',
    direction: null,
  } satisfies OracleFrame)
}

// ---------- Вопрос на «Спросить» ----------

const ASK_QUESTION_KEY = 'pythia.ask-question'

/**
 * Вопрос с экрана источника — в хранилище сессии на время перехода. Адрес
 * «#ask?q=…» канонизируется в «#ask» раньше, чем монтируется ленивый экран
 * «Спросить», поэтому вопрос дублируется на клик.
 */
export function stashAskQuestion(question: string): void {
  try {
    sessionStorage.setItem(ASK_QUESTION_KEY, question)
  } catch {
    // Приватный режим без хранилища: вопрос останется только в адресе.
  }
}

/**
 * Вопрос, переданный с экрана источника: читается один раз и стирается,
 * чтобы при обычном открытии «Спросить» поле оставалось пустым.
 */
export function takeAskQuestion(): string {
  try {
    const question = sessionStorage.getItem(ASK_QUESTION_KEY) ?? ''
    if (question.length > 0) {
      sessionStorage.removeItem(ASK_QUESTION_KEY)
    }
    return question
  } catch {
    return ''
  }
}

// ---------- Примеры вопросов ----------

/** Фраза города в вопросе: предлог и падеж — только для карточной пары. */
const CITY_PHRASES: Record<string, string> = {
  minsk: 'в Минске',
  warsaw: 'в Варшаве',
}

/** Экономика примеров: конкретное значение с предлогом, как в вопросах живой речи. */
const ECONOMY_PHRASES: Record<string, string> = {
  POL: 'в Польше',
}

/**
 * Подписи, которые в вопросе звучат иначе: на однословную подпись решатель
 * отвечает уточнением («это про „население“ или про другой показатель?»),
 * поэтому чип строится из слов описателя каталога (about). Формулировки
 * проверены живьём 08.12: «сколько людей живёт в Польше», «валовой
 * внутренний продукт в Польше», «геомагнитный индекс сейчас».
 */
const LABEL_QUESTIONS: Record<string, string> = {
  Население: 'сколько людей живёт',
  ВВП: 'валовой внутренний продукт',
  'Индекс Kp': 'геомагнитный индекс',
}

/** Фраза сущности в вопросе: «в Минске», «в Польше», «доллара к евро» или пусто. */
function entityPhrase(
  kind: string | null,
  entities: readonly OracleCatalogEntityValues[],
  index: number,
): string {
  if (kind === 'LOCATION') {
    const pair = entityValues(entities, kind).slice(0, 2)
    const chosen = pair[index % Math.max(pair.length, 1)]
    if (chosen == null) {
      return ''
    }
    return CITY_PHRASES[chosen.value] ?? chosen.label
  }
  if (kind === 'CURRENCY') {
    return 'доллара к евро'
  }
  if (kind === 'ECONOMY') {
    const values = entityValues(entities, kind)
    const chosen = values.find((value) => value.value === 'POL') ?? values[0]
    if (chosen == null) {
      return ''
    }
    return ECONOMY_PHRASES[chosen.value] ?? chosen.label
  }
  return ''
}

/** Слово периода в вопросе: «завтра» у прогноза, у годовых рядов — окно каталога. */
function periodPhrase(metric: OracleCatalogMetric, index: number): string {
  const kind = metric.defaultPeriod.kind
  if (kind === 'TOMORROW') {
    return 'завтра'
  }
  if (kind === 'NOW') {
    // Непрерывный ряд: три образца вопроса — «сейчас», «за 7 дней», «за месяц».
    return ['сейчас', 'за 7 дней', 'за месяц'][index % 3] ?? 'сейчас'
  }
  // Годовые ряды: любой короткий период пуст — вопрос без периода, окно называет каталог.
  return ''
}

/**
 * Примеры вопросов из подписей показателей источника: до пяти, каждый — свой
 * показатель; сущность называет конкретное значение («в Минске», «в Польше»),
 * период — словом из рамки каталога. Однословная подпись в чип не попадает:
 * вопрос из одного слова решатель уточняет, если только для подписи нет
 * вопроса из слов описателя (LABEL_QUESTIONS).
 */
export function exampleQuestions(
  metrics: readonly OracleCatalogMetric[],
  entities: readonly OracleCatalogEntityValues[],
  limit = 5,
): string[] {
  const questions: string[] = []
  for (const metric of metrics) {
    if (questions.length >= limit) {
      break
    }
    const phrase = LABEL_QUESTIONS[metric.label] ?? metric.label
    if (phrase.split(' ').length < 2) {
      continue
    }
    const parts = [
      phrase,
      entityPhrase(metric.entityKind, entities, questions.length),
      periodPhrase(metric, questions.length),
    ].filter((part) => part.length > 0)
    if (parts.length > 0) {
      questions.push(parts.join(' '))
    }
  }
  return questions
}

// ---------- Заголовок и подпись ----------

/**
 * Честная свежесть источника, как на «Обзоре»: «обновлён 5 минут назад ·
 * данные до 8 дек, 21:00». Запусков не было — null.
 */
export function sourceFreshness(
  source: OracleSourceRow | null,
  now: Date = new Date(),
): string | null {
  if (source == null) {
    return null
  }
  const ago = formatTimeAgo(source.lastRunAt, now)
  const until = formatDataUntil(source.dataUntil)
  const lead = source.status === 'OK' ? 'обновлён' : 'последний запуск'
  return (
    [ago && `${lead} ${ago}`, until && `данные до ${until}`]
      .filter((part): part is string => part != null)
      .join(' · ') || null
  )
}

/**
 * Подпись этикетки в две строки: разрыв по границе слов ближе к середине,
 * одно слово — одна строка. «ВВП на душу населения» → ['ВВП на душу', 'населения'].
 */
export function cardLabel(label: string): readonly [string, string] | string {
  const words = label.split(' ')
  if (words.length < 2) {
    return label
  }
  let best = 1
  let bestDiff = Number.POSITIVE_INFINITY
  for (let index = 1; index < words.length; index += 1) {
    const left = words.slice(0, index).join(' ').length
    const right = words.slice(index).join(' ').length
    const diff = Math.abs(left - right)
    if (diff < bestDiff) {
      bestDiff = diff
      best = index
    }
  }
  return [words.slice(0, best).join(' '), words.slice(best).join(' ')]
}
