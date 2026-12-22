/**
 * Решатель Femida — локальный «System One»: по вопросу живой речи он
 * отвечает на типизированные вопросы о каждой оси рамки, взвешивая
 * свидетельства вариантов, и выдаёт распределение вероятностей с
 * уверенностью. Текст ответа решатель не пишет и вариант вне каталога
 * выбрать не может — исход решают ворота (gates.ts).
 *
 * Конвейер: нормализация → период → словарь агрегатов и полярные слова →
 * ранжирование/сравнение/направление → имена источников → тема → сущности →
 * свидетельства показателей → неизвестная сущность и «вне данных» →
 * неразобранные слова → агрегат под лучший показатель. Без обращения к базе —
 * доли миллисекунды; только константы каталога.
 */

import {
  ENTITY_VALUES,
  findMetric,
  metricCatalog,
  type Aggregate,
  type AnswerMode,
  type Direction,
  type EntityKind,
  type Frame,
  type MetricDescriptor,
  type Period,
} from '../catalog.js'
import {
  AGGREGATE_PRIORITY,
  hasOppositeDirections,
  polarAggregate,
  scanAggregates,
  type AggregateScan,
} from './aggregates.js'
import {
  APPLIANCE_STEMS,
  APPLIANCE_TIME_STEMS,
  EUROSTAT_EUROPEAN_COUNTRIES,
  EUROSTAT_GEOGRAPHIES,
  GENUS_WORDS,
  GREETING_WORDS,
  KIND_RANK_NOUN,
  SLOT_WORDS,
  SOURCE_ALIASES,
  isAdverbLike,
  isContextVerb,
  isDomainWord,
  isFillerWord,
  isPastVerbForm,
  isPeriodWord,
  isStopWord,
  isVerbLike,
  translateTopic,
} from './dicts.js'
import {
  ENTITY_WORD_KEYS,
  detectAggregateEntity,
  detectUnknownEntity,
  extractTopic,
  findEntities,
  labelKeysOf,
  matchesKnownWord,
  type FoundEntity,
  type UnknownEntity,
} from './entities.js'
import {
  METRIC_WORD_KEYS,
  NOT_MENTIONED,
  matchesMetricWord,
  metricDistribution,
  periodSideOf,
  wordsOf,
  type MetricLevels,
  type VariantProbability,
} from './evidence.js'
import { CONFIDENCE, FEATURES, GATES, WEIGHTS } from './params.js'
import { isVerbMorph, morphOf, nounCaseOf, posOf, type MorphInfo } from './morph.js'
import type { SemanticEvidence } from './semantic.js'
import { parsePeriod } from './periods.js'
import { isOneTypo, wordKey, wordMatches } from './stem.js'
import { normalizeQuestion, type Question } from './text.js'

/** Псевдонимы источников в один плоский список для скана вопроса. */
const SOURCE_ALIAS_WORDS: ReadonlyArray<{ sourceId: string; word: string }> = Object.entries(
  SOURCE_ALIASES,
).flatMap(([sourceId, aliases]) =>
  aliases.map((alias) => ({ sourceId, word: alias.split(' ')[0] ?? '' })),
)

/** Фраза агрегата для строки «Понято: …». */
export const UNDERSTOOD_AGGREGATE: Readonly<Record<Aggregate, string>> = {
  last: 'значение сейчас',
  avg: 'среднее',
  max: 'максимум',
  min: 'минимум',
  count: 'сколько было',
  sum: 'сумма',
  top: 'самая популярная запись',
  change: 'изменение',
  vs_normal: 'относительно обычного',
  best_time: 'лучшее время',
  compare: 'сравнение',
}

export interface MetricDecision {
  choice: string
  confidence: number
  /** Пять первых вариантов распределения: идентификатор → вероятность. */
  probabilities: VariantProbability[]
}

export interface AggregateDecision {
  choice: Aggregate
  confidence: number
  explicit: boolean
}

/** Подсказки вида: слова-роды («какая валюта», «у кого») — вид или набор видов. */
export interface KindHint {
  /** Номер слова вопроса, с которого начался род. */
  index: number
  kinds: EntityKind[]
  /** Слово рода, как в вопросе. */
  word: string
}

export interface UnknownEntityDecision {
  p: number
  words: string[]
  /** Вид, который оракул предположил, — для честного отказа. */
  kind: EntityKind | null
}

/** Форма decision — JSON для слепой сверки рамки и для тренировки. */
export interface DecisionJson {
  metric: MetricDecision
  aggregate: AggregateDecision
  period: {
    kind: Period['kind']
    days: number | null
    weekday: number | null
    year: number | null
    month: number | null
  } | null
  entities: Partial<Record<EntityKind, { values: string[]; confidence: number }>>
  frame: { mode: AnswerMode; direction: Direction }
  unknownEntity: UnknownEntityDecision
  outOfScope: { p: number }
  rank: { p: number }
  compare: { p: number }
  unexplained: string[]
  ms: number
  /** Кто дал рамку: правила решателя или модель-второе-мнение (звено 3 ADR-012). */
  source?: 'rules' | 'llm'
}

/** Внутренний результат решателя — на него смотрят ворота. */
export interface Decided {
  question: Question
  metric: MetricDecision
  aggregate: AggregateDecision
  /** Период, названный в вопросе; null — рамка берёт defaultPeriod показателя. */
  namedPeriod: Period | null
  /** Сторона вопроса: прошедшее, будущее или любая («сегодня») — ворота не переставляют через неё. */
  side: 'past' | 'future' | 'any'
  /** Фраза периода из вопроса — для строки «Понято: …». */
  periodPhrase: string | null
  /** Названный период заведомо вне данных («на следующей неделе») — фраза. */
  periodOutOfRange: string | null
  /** Значения сущностей по видам, в порядке упоминания; тема — свободный текст. */
  entities: Partial<Record<EntityKind, string[]>>
  /** Подписи узнанных сущностей — для причин и строки «Понято: …». */
  entityLabels: Array<{ kind: EntityKind; label: string }>
  /** Слова-роды вопроса («какая валюта», «у кого») — подсказки вида для ворот. */
  kindHints: KindHint[]
  unknownEntity: UnknownEntity | null
  /** Агрегат Всемирного банка в вопросе — не сущность, вопрос о нём отклоняется. */
  aggregateEntity: { words: string[]; label: string } | null
  outOfScope: { p: number; greeting: boolean }
  rank: { p: number }
  compare: { p: number }
  mode: AnswerMode
  direction: Direction
  /** Неразобранные слова — журнал непонятого (свидетельства не в счёт). */
  unexplained: string[]
  /** Необъяснённые содержательные слова: посторонняя тема при названном показателе. */
  unexplainedContent: string[]
  /** Необъяснённые известные наполнители («будет», «примерно») — ответу не мешают. */
  fillerWords: string[]
  /** Два сильных кандидата с близкими счётами — исход не выше уточнения. */
  strongTie: boolean
  /** Показатели с сильным свидетельством (уровень 1) — для уточнения вместо тишины. */
  strongEvidence: string[]
  /** Слова вопроса, съеденные разбором (период, действие, тема) — для ворот. */
  consumed: readonly boolean[]
  /** Перестановка fuel_share → owid по рейтингу без страны (девятый круг). */
  owidRankSwap: boolean
  /** Счёты по уровням всех показателей — для канонического разрешения ничьей в воротах. */
  levels: MetricLevels[]
  /** Уровень свидетельств победителя: 1 сильное, 2 нечёткое, 3 слабое, 0 нет. */
  evidenceLevel: 0 | 1 | 2 | 3
  /**
   * Валюта, узнанная одним словом-омонимом без полной подписи («крона»,
   * «доллар», «песо»): уточнение со списком владельцев (одиннадцатый круг).
   */
  partialCurrency: { word: string; owners: string[] } | null
  ms: number
  /** Сырой максимум свидетельств — «показатель вообще назван?» */
  maxRawEvidence: number
  /** Действующие пороги и веса (после переопределения тренировкой). */
  params: ResolvedParams

  /** Рамка лучшей догадки; null — показатель не назван. */
  bestFrame(): Frame | null
  /** Рамка для другого показателя (альтернатива уточнения). */
  frameForMetric(metricId: string): Frame | null
  /** Форма decision для GraphQL и тренировки. */
  toDecisionJson(): DecisionJson
}

/** Полный набор параметров решателя. */
export type ResolvedParams = Required<DecideParams>

const round3 = (value: number): number => Math.round(value * 1000) / 1000

/** Счётный ряд: каждая точка — событие («1») или count(*) по дням. */
function isCountMetric(descriptor: NonNullable<ReturnType<typeof findMetric>>): boolean {
  const value = descriptor.series?.value ?? ''
  return value === '1' || /\bcount\s*\(/i.test(value)
}

const priorityOf = (aggregate: Aggregate): number => {
  const index = AGGREGATE_PRIORITY.indexOf(aggregate)
  return index === -1 ? AGGREGATE_PRIORITY.length : index
}

/** Глаголы изменения: динамика в слоте рода — не неизвестная сущность. */
const CHANGE_VERB_STEMS: ReadonlyArray<string> = [
  'упал',
  'вырос',
  'подешевел',
  'подорожал',
  'скакнул',
  'подскочил',
  'взлетел',
  'ослаб',
  'окреп',
  'снизил',
  'выраст',
  'падает',
  'растёт',
  'растет',
]

/** Грануляции от дневной и грубее: «за сутки» у них — вчерашний день. */
const DAY_GRANULARITIES: ReadonlySet<string> = new Set(['day', 'month', 'quarter', 'year'])

/** Прогнозный описатель: горизонт или имя. */
const isForecastDescriptor = (descriptor: MetricDescriptor): boolean =>
  descriptor.horizonDays != null || descriptor.id.includes('forecast')

/** Семейство по подписи: показатели делят слово подписи («обе инфляции»). */
const sharesLabelWord = (left: string, right: string): boolean => {
  const rightKeys = labelKeysOf(right)
  for (const key of labelKeysOf(left)) {
    if (rightKeys.has(key)) {
      return true
    }
  }
  return false
}

/** Кэш слов контекста: слово встречается в вопросах многократно. */
const contextOnlyCache = new Map<string, boolean>()

/**
 * Слово — место контекстного показателя? Показатели без сущностей
 * («Британия» в энергетике) называют место прямо в описании. Слово считается
 * местом, только если оно буквально (или с одной опечаткой) стоит в описании
 * лишь таких показателей: у видовых («доля солнца» у топлива) слово места
 * остаётся сущностью. Стем-совпадение здесь слишком щедро: «дании»
 * совпадало с «данные» безвидовых показателей и сбрасывало Данию (ADR-014).
 */
function isContextOnlyWord(word: string): boolean {
  if (word.length < 4) {
    return false
  }
  const cached = contextOnlyCache.get(word)
  if (cached != null) {
    return cached
  }
  let inContext = false
  let inKinded = false
  for (const descriptor of metricCatalog) {
    const words = [...new Set([...wordsOf(descriptor.label), ...wordsOf(descriptor.about)])]
    if (words.some((entry) => entry === word || isOneTypo(word, entry))) {
      if (descriptor.entityKind == null) {
        inContext = true
      } else {
        inKinded = true
      }
    }
  }
  const only = inContext && !inKinded
  contextOnlyCache.set(word, only)
  return only
}

/** Сравнительная или превосходная степень («быстрее», «высочайший») — ранжирование, а не сущность. */
const COMPARATIVE_EXACT: ReadonlySet<string> = new Set([
  'чище',
  'грязнее',
  'теплее',
  'холоднее',
  'сильнее',
  'слабее',
  'выше',
  'ниже',
  'больше',
  'меньше',
  'шире',
  'жарче',
  'дольше',
  'короче',
  'быстрее',
  'медленнее',
  'дороже',
  'дешевле',
  'популярнее',
  'главнее',
  'жирнее',
  'популярнее',
  'востребованнее',
])
export function isComparativeWord(word: string): boolean {
  return (
    COMPARATIVE_EXACT.has(word) ||
    (word.length >= 6 && (word.endsWith('ее') || word.endsWith('ей'))) ||
    word.startsWith('сам') ||
    word.includes('ейш') ||
    word.includes('айш') ||
    word.startsWith('высш') ||
    word.startsWith('наибол') ||
    word.startsWith('наимен')
  )
}

/**
 * Слова победившего источника: подписи, описания и псевдонимы всех
 * показателей его источника. Такому слову после предлога места верить
 * можно («велосипеды в Осло»), слову чужого источника — нет («воздух в
 * Осло»: Осло — псевдоним источника велосипедов). Победитель не назван —
 * прежнее поведение без исключений.
 */
function winnerSourceWords(choice: string): ReadonlySet<string> | null {
  if (choice === NOT_MENTIONED) {
    return null
  }
  const winner = findMetric(choice)
  if (winner == null) {
    return null
  }
  const words = new Set<string>()
  for (const descriptor of metricCatalog) {
    if (descriptor.sourceId !== winner.sourceId) {
      continue
    }
    for (const word of [...wordsOf(descriptor.label), ...wordsOf(descriptor.about)]) {
      words.add(word)
    }
  }
  for (const alias of SOURCE_ALIASES[winner.sourceId] ?? []) {
    for (const word of wordsOf(alias)) {
      words.add(word)
    }
  }
  return words
}

/** Слова каталога и словарей сущностей: «минск» или «частиц» — не тема и не незнакомец. */
const KNOWN_WORDS: ReadonlySet<string> = new Set([...METRIC_WORD_KEYS, ...ENTITY_WORD_KEYS])

/**
 * Переопределение порогов и весов для тренировки Femida ([[04 — Тренировка
 * и постоянная проверка]] хранилища Femida). Пустые поля означают значения
 * по умолчанию; боевой вызов `decide(вопрос)` работает на базовых значениях.
 */
export type DecideParams = {
  gates?: Partial<Record<keyof typeof GATES, number>>
  weights?: Partial<Record<keyof typeof WEIGHTS, number>>
  confidence?: Partial<Record<keyof typeof CONFIDENCE, number>>
}

/** Снимок значений по умолчанию на момент загрузки модуля — база подгонки. */
const BASE: {
  gates: Record<keyof typeof GATES, number>
  weights: Record<keyof typeof WEIGHTS, number>
  confidence: Record<keyof typeof CONFIDENCE, number>
} = {
  gates: { ...GATES },
  weights: { ...WEIGHTS },
  confidence: { ...CONFIDENCE },
}

/** Пустое переопределение — решатель работает на базовых значениях. */
export const PARAMS: DecideParams = {}

/**
 * Небуквенные подсказки решателю от необязательных звеньев ADR-012.
 * Решатель остаётся синхронным: смысловая близость считается вызывателем
 * (resolveAsk, тренировка) и приходит готовым свидетельством.
 */
export interface DecideAux {
  /** Смысловое свидетельство (звено 2) — добавляется уровнем к словарным. */
  semantic?: SemanticEvidence | null
}

const EMPTY_AUX: DecideAux = {}

/** Пересобирает модульные пороги и веса: переопределение поверх базы. */
function applyDecideParams(params: DecideParams): void {
  const gates = GATES as Record<keyof typeof GATES, number>
  for (const key of Object.keys(gates) as Array<keyof typeof GATES>) {
    gates[key] = params.gates?.[key] ?? BASE.gates[key]
  }
  const weights = WEIGHTS as Record<keyof typeof WEIGHTS, number>
  for (const key of Object.keys(weights) as Array<keyof typeof WEIGHTS>) {
    weights[key] = params.weights?.[key] ?? BASE.weights[key]
  }
  const confidence = CONFIDENCE as Record<keyof typeof CONFIDENCE, number>
  for (const key of Object.keys(confidence) as Array<keyof typeof CONFIDENCE>) {
    confidence[key] = params.confidence?.[key] ?? BASE.confidence[key]
  }
}

export function decide(
  questionText: string,
  params: DecideParams = PARAMS,
  aux: DecideAux = EMPTY_AUX,
): Decided {
  applyDecideParams(params)
  const started = performance.now()
  const question = normalizeQuestion(questionText)
  // Морфология (звено 1 ADR-012): разборы примоха в LRU-кэше; без сервиса
  // кэш пуст — morph == null, решатель идёт прежним путём.
  const morph: MorphInfo | null = FEATURES.morph ? morphOf(questionText) : null
  const consumed = new Array<boolean>(question.tokens.length).fill(false)
  const eat = (indices: number[]): void => {
    for (const index of indices) {
      if (index >= 0 && index < consumed.length) {
        consumed[index] = true
      }
    }
  }

  // 1. Период — детерминированный разбор.
  const parsed = parsePeriod(question)
  eat(parsed.consumed)

  // 2. Словарь агрегатов, полярные слова, ранжирование, сравнение, направление.
  const scan: AggregateScan = scanAggregates(question, isStopWord)
  // «На сколько процентов изменился…»: «процентов» — мера изменения, а не
  // свидетельство инфляции/доли и не постороннее слово.
  const changeAsked = scan.hits.some((hit) => hit.aggregate === 'change')
  eat(scan.hits.flatMap((hit) => Array.from({ length: hit.length }, (_, k) => hit.index + k)))
  // Прибор и «пора / самое время» — вопрос о лучшем времени углеродоёмкости
  // (класс 7 четвёртого круга): влияет на выбор показателя, действия и на
  // объяснённость слов прибора.
  const applianceIntent =
    question.tokens.some((token) => APPLIANCE_STEMS.some((stem) => token.word.startsWith(stem))) &&
    question.tokens.some(
      (token) =>
        token.word === 'когда' || APPLIANCE_TIME_STEMS.some((stem) => token.word.startsWith(stem)),
    )
  // 3. Псевдонимы источников — премия показателям источника. Слово остаётся
  //     в вопросе и как свидетельство: «что такое HN», «по данным USGS» —
  //     сильное свидетельство всем показателям источника (седьмой круг).
  const aliasSources = new Set<string>()
  const aliasTokens = new Set<number>()
  for (const token of question.tokens) {
    if (consumed[token.index]) {
      continue
    }
    const hit = SOURCE_ALIAS_WORDS.find((entry) => wordMatches(token.word, entry.word))
    if (hit != null) {
      aliasSources.add(hit.sourceId)
      aliasTokens.add(token.index)
    }
  }

  // 4. Тема — свободный текст после маркера, до первого слова-рамки или периода.
  const topic = extractTopic(question, consumed, KNOWN_WORDS)
  eat(topic.consumed)

  // 4а. Слова-роды — подсказки вида («какая валюта», «у кого», «в википедии»).
  const kindHints: KindHint[] = []
  for (const token of question.tokens) {
    if (consumed[token.index] || isStopWord(token.word)) {
      continue
    }
    const genus = GENUS_WORDS.find((entry) =>
      entry.words.every((word, k) =>
        wordMatches(question.tokens[token.index + k]?.word ?? '', word),
      ),
    )
    if (genus != null) {
      kindHints.push({ index: token.index, kinds: [...genus.kinds], word: token.word })
    }
  }

  // 5. Сущности по словарям — обязаны буквально стоять в вопросе
  //     (морфология добавляет узнавание по лемме — звено 1 ADR-012).
  const entitiesFound = findEntities(question, consumed, morph)
  eat(entitiesFound.consumed)
  // Контекстное место («в Британии» у энергетики) сущностью не остаётся:
  // слово освобождается для свидетельств показателя.
  const contextDropped = entitiesFound.found.filter((entity) =>
    isContextOnlyWord(question.tokens[entity.index]?.word ?? ''),
  )
  if (contextDropped.length > 0) {
    for (const entity of contextDropped) {
      consumed[entity.index] = false
    }
    entitiesFound.found = entitiesFound.found.filter((entity) => !contextDropped.includes(entity))
    entitiesFound.consumed = entitiesFound.consumed.filter((index) => consumed[index])
  }

  // 5а. Слот рода: «курс <чего>», «доля <чего>» — незнакомое слово в слоте
  //     это неизвестная сущность, даже без заглавной буквы и предлога места.
  //     Слоты смотрят и назад («торф какую долю в генерации») — восьмой круг.
  let slotUnknown: UnknownEntity | null = null
  for (const token of question.tokens) {
    const slot = SLOT_WORDS.find((entry) => wordMatches(token.word, entry.words[0] ?? ''))
    if (slot == null) {
      continue
    }
    const skips = (word: string): boolean => {
      if (
        isStopWord(word) ||
        isDomainWord(word) ||
        GREETING_WORDS.has(word) ||
        /^\d+$/.test(word) ||
        // Наполнители и вежливость («будь добр», «слушай») — не незнакомая
        // сущность в слоте рода (одиннадцатый круг).
        isFillerWord(word) ||
        isComparativeWord(word) ||
        isPeriodWord(word) ||
        word === 'самая' ||
        word === 'самый' ||
        word === 'самое'
      ) {
        return true
      }
      // Морфология (звено 1 ADR-012): словарный разбор старше глагольных
      // финалей — глагол («упал», «подешевел») — динамика, не сущность,
      // а существительное («масла», «дров», «нефть») — кандидат в слоте,
      // даже когда финаль похожа на глагольную.
      const morphVerb = isVerbMorph(morph, word)
      if (morphVerb != null) {
        if (morphVerb) {
          return true
        }
      } else if (isPastVerbForm(word)) {
        return true
      }
      return (
        // Глагол изменения без словаря («скакнул») — динамика (микро-круг).
        CHANGE_VERB_STEMS.some((stem) => word.startsWith(stem)) ||
        isContextVerb(word) ||
        (scan.polar?.words.includes(word) ?? false)
      )
    }
    // Ищем следующее содержательное слово после слота (пропуская «к», род,
    // превосходные и прочие служебные).
    for (let j = token.index + 1; j < Math.min(token.index + 4, question.tokens.length); j += 1) {
      const next = question.tokens[j]
      if (next == null || skips(next.word)) {
        continue
      }
      // Морфология: слот ловит родительное существительное — значение
      // сущности («курс франка», «доля дров»); именительное после предлога
      // («цены на свет», «за последний …») — не значение сущности.
      const slotCase = nounCaseOf(morph, next.word)
      if (slotCase != null && slotCase !== 'gent') {
        continue
      }
      const knownEntity = entitiesFound.found.some((entity) => entity.index === next.index)
      const knownGenus = GENUS_WORDS.some((entry) =>
        entry.words.some((word) => wordMatches(next.word, word)),
      )
      if (!knownEntity && !knownGenus && !matchesKnownWord(next, KNOWN_WORDS)) {
        slotUnknown = {
          words: [next.raw],
          p: 1,
          kind: slot.kind,
        }
      }
      break
    }
    // И слово прямо перед слотом («торф какую долю…»).
    if (slotUnknown == null) {
      for (let j = token.index - 1; j >= Math.max(token.index - 3, 0) && j >= 0; j -= 1) {
        const prev = question.tokens[j]
        if (prev == null || skips(prev.word)) {
          continue
        }
        const knownEntity = entitiesFound.found.some((entity) => entity.index === prev.index)
        const knownGenus = GENUS_WORDS.some((entry) =>
          entry.words.some((word) => wordMatches(prev.word, word)),
        )
        if (!knownEntity && !knownGenus && !matchesKnownWord(prev, KNOWN_WORDS)) {
          slotUnknown = {
            words: [prev.raw],
            p: 1,
            kind: slot.kind,
          }
        }
        break
      }
    }
    if (slotUnknown != null) {
      break
    }
  }
  // Слот сравнительной пары валют: «что дороже — тенге или юань» — слово
  // рядом с «или» при узнанной валюте. Незнакомая валюта пары не молчит и
  // не выбрасывается (иное — ответ считался бы по одной валюте, «фальшивая
  // тенге», наблюдение мутаций 16.12): честный отказ, как «курс тенге».
  if (slotUnknown == null) {
    const currencyPair =
      entitiesFound.found.some((entity) => entity.kind === 'currency') &&
      question.tokens.some((token) => token.word === 'или') &&
      question.tokens.some((token) => isComparativeWord(token.word))
    if (currencyPair) {
      for (let index = 0; index < question.tokens.length; index += 1) {
        const token = question.tokens[index]
        if (token == null) {
          continue
        }
        const nearOr =
          question.tokens[index - 1]?.word === 'или' || question.tokens[index + 1]?.word === 'или'
        if (!nearOr) {
          continue
        }
        if (
          consumed[token.index] ||
          isStopWord(token.word) ||
          isDomainWord(token.word) ||
          GREETING_WORDS.has(token.word) ||
          /^\d+$/.test(token.word) ||
          isFillerWord(token.word) ||
          entitiesFound.found.some((entity) => entity.index === token.index) ||
          matchesKnownWord(token, KNOWN_WORDS) ||
          isContextVerb(token.word) ||
          isVerbMorph(morph, token.word) === true ||
          (isVerbMorph(morph, token.word) == null && isVerbLike(token.word))
        ) {
          continue
        }
        slotUnknown = { words: [token.raw], p: 1, kind: 'currency' }
        break
      }
    }
  }
  // Долевой контекст без слота (девятый круг): «сколько процентов
  // электричества даёт нефть» — незнакомое слово при «даёт / занимает /
  // приходится / доля / процентов» — неизвестный вид топлива, отказ.
  const shareContext = question.tokens.some((token) =>
    [
      'даёт',
      'дают',
      'занимает',
      'приходится',
      'доля',
      'долю',
      'доли',
      'процентов',
      'процента',
      'генераци',
      'выработк',
      'энергосистем',
      'сети',
      'сеть',
      'топлив',
      'смес',
      'энергобаланс',
    ].some((word) => wordMatches(token.word, word)),
  )
  if (shareContext && slotUnknown == null) {
    for (const token of question.tokens) {
      if (
        consumed[token.index] ||
        isStopWord(token.word) ||
        isDomainWord(token.word) ||
        isPeriodWord(token.word) ||
        GREETING_WORDS.has(token.word) ||
        isFillerWord(token.word) ||
        isComparativeWord(token.word) ||
        /^\d+$/.test(token.word) ||
        token.word.startsWith('сам')
      ) {
        continue
      }
      // Морфология: словарный глагол — динамика, словарное существительное —
      // кандидат («сколько процентов даёт нефть» — отказ, не ответ).
      const shareVerb = isVerbMorph(morph, token.word)
      if (
        shareVerb === true ||
        (shareVerb == null && isPastVerbForm(token.word)) ||
        isContextVerb(token.word)
      ) {
        continue
      }
      if (scan.polar?.words.includes(token.word) ?? false) {
        continue
      }
      const knownEntity = entitiesFound.found.some((entity) => entity.index === token.index)
      const knownGenus = GENUS_WORDS.some((entry) =>
        entry.words.some((word) => wordMatches(token.word, word)),
      )
      if (!knownEntity && !knownGenus && !matchesKnownWord(token, KNOWN_WORDS)) {
        slotUnknown = { words: [token.raw], p: 1, kind: 'fuel' }
        break
      }
    }
  }

  // 6. Свидетельства показателей и распределение («не назван» — нулевой вариант).
  // Слова сущностей, темы и псевдонимов указывают мимо описаний — их свидетельствам
  // не считать; слова периода и агрегата остаются свидетельствами («сейчас» живёт
  // в описании факта углеродоёмкости, «обычного» — температуры).
  const explicitAggregates = [...new Set(scan.hits.map((hit) => hit.aggregate))].sort(
    (left, right) => priorityOf(left) - priorityOf(right),
  )
  // Период ещё может переставиться правилом грануляции («за сутки» у дневного
  // ряда — вчера), поэтому он изменяемый до сборки рамки.
  let namedPeriod = parsed.period
  // «В последние дни / за последние деньки» — окно 7 дней, а не 1
  // (микро-круг 2); «рекорд за последние дни» — тоже 7. Точные единичные
  // окна не расширяются: «за последние сутки», «за последний день» — 1 день.
  if (
    namedPeriod != null &&
    namedPeriod.kind === 'lastDays' &&
    (namedPeriod.days ?? 0) <= 1 &&
    question.tokens.some((token) => token.word.startsWith('последн')) &&
    question.tokens.some((token) => token.word === 'дни' || token.word.startsWith('деньк'))
  ) {
    namedPeriod = { kind: 'lastDays', days: 7 }
  }
  let periodPhrase = parsed.phrase
  let owidRankSwap = false
  const periodSide = periodSideOf(parsed.period)
  // Прошедшие формы («была / было») без периода — архив, не прогноз (класс 5):
  // «средняя температура — какая была?» о наблюдении, не о прогнозе.
  const pastVerb = question.tokens.some(
    (token) =>
      token.word === 'была' ||
      token.word === 'было' ||
      token.word === 'был' ||
      token.word === 'были',
  )
  const effectiveSide = parsed.period == null && pastVerb ? 'past' : periodSide
  const score = (found: FoundEntity[]): ReturnType<typeof metricDistribution> => {
    // Слова сущностей, темы и псевдонимов указывают мимо описаний — их
    // свидетельствам не считать. Периодные и рамочные слова убраны из
    // описаний-вариантов (about-чистка шестого круга), поэтому отдельных
    // блокировок не требуется: «год» больше не улика роста.
    const blocked = new Array<boolean>(question.tokens.length).fill(false)
    for (const index of [...topic.consumed]) {
      if (index >= 0 && index < blocked.length) {
        blocked[index] = true
      }
    }
    if (changeAsked) {
      for (const token of question.tokens) {
        if (token.word.startsWith('процент')) {
          blocked[token.index] = true
        }
      }
    }

    const distribution = metricDistribution(question, {
      consumed: blocked,
      foundKinds: new Set(found.map((entity) => entity.kind)),
      sourceAliases: aliasSources,
      periodSide: effectiveSide,
      askedAggregate: explicitAggregates[0] ?? null,
      // Слово «прогноз / ожидается / будет» — сторона прогноза: факт-показателям
      // штраф, даже когда периода будущего нет («прогноз солнечного ветра»).
      // Период «сегодня» с превосходными («максимальная / минимальная /
      // самая») — прогнозные максимум/минимум на сегодня.
      forecastEvidence:
        question.tokens.some(
          (token) =>
            token.word.startsWith('прогноз') ||
            token.word.startsWith('ожидается') ||
            token.word === 'будет' ||
            token.word === 'будут',
        ) ||
        (parsed.period?.kind === 'today' &&
          question.tokens.some(
            (token) =>
              token.word.startsWith('максимальн') ||
              token.word.startsWith('минимальн') ||
              token.word.startsWith('сам'),
          )),
      aggregateBlocked: scan.hits
        .filter((hit) => hit.pure)
        .flatMap((hit) => Array.from({ length: hit.length }, (_, k) => hit.index + k)),
      kindHints: kindHints.map((hint) => hint.kinds),
      // Смысловое свидетельство (звено 2 ADR-012) — уровнем к словарным.
      semantic: aux.semantic ?? null,
    })
    return distribution
  }
  // Проход 1: сущности узнаны, но их слова ещё свидетельства («ветер» — и топливо,
  // и погода) — лучшего показателя узнаём по полным свидетельствам.
  // Без сущностей второй проход не нужен.
  const first = entitiesFound.found.length > 0 ? score(entitiesFound.found) : null
  // Проход 2: сущность, чьё слово оказалось просто существительным лучшего
  // показателя («ветер» у погоды, а не у топлива), снимается — вопрос читается
  // как вопрос к показателю, а не к сущности.
  const topDescriptor =
    first == null || first.top.id === NOT_MENTIONED ? null : findMetric(first.top.id)
  // Одно слово, узнавшее два вида («Япония» — страна и экономика): остаётся вид
  // лучшего показателя, если он в паре, — иначе оба.
  const bestByToken = new Map<number, FoundEntity>()
  for (const entity of entitiesFound.found) {
    const duplicate = bestByToken.get(entity.index)
    if (duplicate == null) {
      bestByToken.set(entity.index, entity)
      continue
    }
    if (topDescriptor != null) {
      if (duplicate.kind !== topDescriptor.entityKind && entity.kind === topDescriptor.entityKind) {
        bestByToken.set(entity.index, entity)
      }
    }
  }
  const deduped = [...bestByToken.values()]
  // Защита названия показателя: слово из фразы-названия победившего показателя
  // («солнечный ветер», «доля газа») сущностью не считается.
  const topLabelKeys = topDescriptor == null ? null : labelKeysOf(topDescriptor.label)
  const entities =
    topDescriptor == null
      ? deduped
      : deduped.filter((entity) => {
          if (entity.kind === topDescriptor.entityKind) {
            return true
          }
          const word = question.tokens[entity.index]?.word ?? ''
          if (word.length > 1 && topLabelKeys?.has(wordKey(word))) {
            return false
          }
          // Полная подпись сущности в вопросе сильнее случайного созвучия
          // слова чужой подписи: «датская крона» — не «дата» (11 круг).
          const labelWords = entity.label
            .toLowerCase()
            .split(/[^\p{L}\p{N}]+/u)
            .filter((labelWord) => labelWord.length >= 4)
          const fullLabel =
            labelWords.length > 0 &&
            labelWords.every((labelWord) =>
              question.tokens.some((token) => wordMatches(token.word, labelWord)),
            )
          if (fullLabel) {
            return true
          }
          return !matchesMetricWord(topDescriptor.id, word)
        })
  const distribution = entitiesFound.found.length > 0 ? score(entities) : (first ?? score([]))
  const groupedEntities: Partial<Record<EntityKind, string[]>> = {}
  const entityLabels: Array<{ kind: EntityKind; label: string }> = []
  for (const found of entities) {
    const values = groupedEntities[found.kind] ?? []
    values.push(found.value)
    groupedEntities[found.kind] = values
    entityLabels.push({ kind: found.kind, label: found.label })
  }
  // «Японцы / итальянцы»: демоним «японцы» узнан страной землетрясений
  // (country japan), но для экономических рядов это Япония (JPN). Переносим
  // до расчёта sameKindPair, чтобы пары «кто живёт дольше» были одной оси.
  if (
    (groupedEntities.country ?? []).includes('japan') &&
    question.tokens.some(
      (token) => token.word.startsWith('японц') || token.word.startsWith('японск'),
    )
  ) {
    groupedEntities.country = (groupedEntities.country ?? []).filter((value) => value !== 'japan')
    if (groupedEntities.country.length === 0) {
      delete groupedEntities.country
    }
    groupedEntities.economy = [...new Set([...(groupedEntities.economy ?? []), 'JPN'])]
    for (let index = entityLabels.length - 1; index >= 0; index -= 1) {
      const label = entityLabels[index]
      if (label?.kind === 'country' && label.label === 'Япония') {
        entityLabels.splice(index, 1)
      }
    }
    if (!entityLabels.some((item) => item.kind === 'economy' && item.label === 'Япония')) {
      entityLabels.push({ kind: 'economy', label: 'Япония' })
    }
  }
  if (topic.text != null) {
    groupedEntities.topic = [topic.text]
    entityLabels.push({ kind: 'topic', label: topic.text })
  }
  // «Википедия» без слова языка — источник, не проект (16-й круг): «по данным
  // википедии» не выбирает английский раздел. «Статья википедии» —
  // принадлежность всей вики: ограничение разделом не ставится, запись
  // ищется по обоим разделам (blind-7: «какая статья википедии самая
  // популярная» — топ по всем проектам, не только английский). Язык —
  // «русская / английская».
  if ((groupedEntities.project?.length ?? 0) > 0) {
    const languageWord = question.tokens.some((token) =>
      ['русск', 'русская', 'русскую', 'русской', 'англ', 'рувики', 'ruwiki', 'enwiki', 'руй'].some(
        (stem) => token.word.startsWith(stem),
      ),
    )
    if (!languageWord) {
      delete groupedEntities.project
    } else {
      groupedEntities.project = [...new Set(groupedEntities.project)]
    }
  }
  // «В обеих Википедиях» — оба проекта (английский и русский): без языка
  // слово «Википедиях» само по себе раздел не выбирает, а «обе» перечисляет
  // оба собранных проекта.
  const bothWikipedia =
    question.tokens.some(
      (token) =>
        token.word.startsWith('обе') ||
        token.word === 'оба' ||
        token.word === 'обоих' ||
        token.word === 'обоим',
    ) && question.tokens.some((token) => token.word.startsWith('википед'))
  if (bothWikipedia) {
    groupedEntities.project = ['en.wikipedia', 'ru.wikipedia']
    for (const label of ['Английская Википедия', 'Русская Википедия']) {
      if (!entityLabels.some((item) => item.kind === 'project' && item.label === label)) {
        entityLabels.push({ kind: 'project', label })
      }
    }
  }

  // Валюта одним словом-омонимом («крона», «доллар», «песо», «рупия») без
  // полной подписи — уточнение со списком владельцев (одиннадцатый круг).
  // «Норвежская крона» / «доллар США» — полная подпись, отвечаем.
  const currencyFoundList = entitiesFound.found.filter((entity) => entity.kind === 'currency')
  let partialCurrency: { word: string; owners: string[] } | null = null
  if (currencyFoundList.length === 1) {
    const entity = currencyFoundList[0]!
    const labelWords = entity.label
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((labelWord) => labelWord.length >= 4)
    const fullLabel =
      labelWords.length > 0 &&
      labelWords.every((labelWord) =>
        question.tokens.some((token) => wordMatches(token.word, labelWord)),
      )
    if (!fullLabel) {
      const word = question.tokens[entity.index]?.word ?? ''
      const owners = ENTITY_VALUES.currency
        .filter((entry) =>
          entry.label
            .toLowerCase()
            .split(/[^\p{L}\p{N}]+/u)
            .some((labelWord) => labelWord.length >= 4 && wordMatches(word, labelWord)),
        )
        .map((entry) => entry.label)
      if (word.length > 0 && owners.length > 1) {
        partialCurrency = { word, owners }
      }
    }
  } else if (currencyFoundList.length === 0) {
    // Валютной сущности нет, но слово-омоним («крона», «доллар», «песо»,
    // «рупия») созвучно нескольким подписям — уточнение со списком.
    for (const token of question.tokens) {
      const owners = ENTITY_VALUES.currency
        .filter((entry) =>
          entry.label
            .toLowerCase()
            .split(/[^\p{L}\p{N}]+/u)
            .some((labelWord) => labelWord.length >= 4 && wordMatches(token.word, labelWord)),
        )
        .map((entry) => entry.label)
      if (owners.length > 1) {
        partialCurrency = { word: token.word, owners }
        break
      }
    }
  }

  // Тема ленты по-русски ищется по-английски (класс 9): «ии» → «ai».
  if (topic.text != null) {
    const translated = translateTopic(topic.text)
    if (translated != null && translated !== topic.text) {
      groupedEntities.topic = [translated]
      entityLabels[entityLabels.length - 1] = { kind: 'topic', label: translated }
      topic.text = translated
    }
  }

  // «К евро» — база сравнения (девятый круг): «что дороже к евро — доллар
  // или франк?» — обе котировки к евро, евро из списка валют убирается.
  const currencyList = groupedEntities.currency ?? []
  const euroAsBase =
    currencyList.includes('EUR') &&
    question.tokens.some((token) => token.word === 'евро' && token.prev === 'к')
  const currencyRanking = scan.rank > 0
  if (currencyList.length > 2 && currencyList.includes('EUR') && euroAsBase) {
    // Пара сравнения к евро: евро — база, не участник пары.
    groupedEntities.currency = currencyList.filter((value) => value !== 'EUR')
    for (let index = entityLabels.length - 1; index >= 0; index -= 1) {
      const label = entityLabels[index]
      if (label?.kind === 'currency' && label.label.toLowerCase() === 'евро') {
        entityLabels.splice(index, 1)
      }
    }
  } else if (
    currencyRanking &&
    currencyList.length === 1 &&
    currencyList[0] === 'EUR' &&
    euroAsBase
  ) {
    // «Какая валюта подорожала к евро сильнее всех» — рейтинг всех валют
    // против базы евро: евро не сущность рейтинга, иначе рамка становится
    // значением одной валюты и движок честно отказывает «евро — база курсов».
    delete groupedEntities.currency
    for (let index = entityLabels.length - 1; index >= 0; index -= 1) {
      const label = entityLabels[index]
      if (label?.kind === 'currency' && label.label.toLowerCase() === 'евро') {
        entityLabels.splice(index, 1)
      }
    }
  }

  // Превосходная степень — к записи, которая умеет экстремум (класс 1):
  // Меняем победителя, только если текущий экстремум не поддерживает.
  let winner = distribution.top
  let winnerProbabilities = distribution.probabilities
  let winnerConfidence = distribution.confidence
  let winnerLevel = distribution.topLevel
  let winnerSwapped = false
  let familySwapped = false
  let polarTargetSupported = false
  const polarWanted = scan.polar != null && scan.rank > 0
  const polarSide = scan.polar?.side ?? null
  if (polarWanted && polarSide != null && winner.id !== NOT_MENTIONED) {
    const provisional = findMetric(winner.id)
    const target = provisional == null ? null : polarAggregate(polarSide, provisional.worse)
    const supportsTarget = (id: string): boolean =>
      findMetric(id)?.supports.includes(target ?? 'last') ?? false
    if (target != null) {
      polarTargetSupported = supportsTarget(winner.id)
      if (!polarTargetSupported) {
        const able = distribution.levels
          .filter((row) => row.score > 0 && row.level >= 1 && supportsTarget(row.id))
          .sort((left, right) => right.score - left.score)
        const best = able[0]
        const currentScore = distribution.levels.find((row) => row.id === winner.id)?.score ?? 0
        if (best != null && best.score >= currentScore * 0.3) {
          winnerSwapped = true
          winner = { id: best.id, p: winner.p }
          winnerLevel = best.level
          // Равенство сильных свидетелей снимается: полярность и род выбирают
          // показатель однозначно — умеющий экстремум один.
          const otherScore = distribution.levels
            .filter((row) => row.id !== best.id && row.score > 0)
            .reduce((max, row) => Math.max(max, row.score), 0)
          winnerConfidence =
            best.level === 1
              ? Math.max(
                  CONFIDENCE.strongFloor,
                  best.score / (best.score + Math.max(otherScore, 0.001)),
                )
              : distribution.confidence
          winnerProbabilities = [
            { id: best.id, p: winnerProbabilities[0]?.p ?? 1 },
            ...winnerProbabilities.filter((variant) => variant.id !== best.id).slice(1),
          ]
        }
      }
    }
  }

  const probabilities = winnerProbabilities
  const top = winner
  const evidence = distribution.evidence
  let metric: MetricDecision = {
    choice: top.id,
    // Уверенность — по уровням свидетельств: сильные/нечёткие/слабые.
    confidence: round3(winnerConfidence),
    probabilities: probabilities
      .slice(0, 5)
      .map((variant) => ({ id: variant.id, p: round3(variant.p) })),
  }

  // «Какой сейчас ветер в Португалии» — скорость ветра по городам, а не
  // возобновляемая энергетика страны (десятый круг): слово «ветер» без
  // энергетической и долевой лексики тянет к погодному ветру.
  const windWords = question.tokens.some((token) =>
    ['ветер', 'ветра', 'ветре', 'ветром', 'порывы'].some((word) => wordMatches(token.word, word)),
  )
  const windEnergyWords = question.tokens.some(
    (token) =>
      token.word.startsWith('энерг') ||
      token.word.startsWith('генер') ||
      token.word.startsWith('возобновляем') ||
      token.word.startsWith('зелен') ||
      token.word.startsWith('вие') ||
      token.word.startsWith('выработк') ||
      token.word.startsWith('источн') ||
      token.word.startsWith('электр'),
  )
  if (
    windWords &&
    !windEnergyWords &&
    !shareContext &&
    ['energy.fuel_share', 'owid.renewables_share', 'owid.green_share'].includes(metric.choice)
  ) {
    const wind = findMetric('weather.wind')
    if (wind != null) {
      metric = { ...metric, choice: 'weather.wind' }
      // «Ветер» здесь — предмет погоды, а не вид топлива: топливная сущность
      // рамке скорости ветра не нужна (11 круг).
      delete groupedEntities.fuel
      familySwapped = true
    }
  }
  // «Сильный ли сейчас ветер» без «порывов» и будущего — архивный ветер,
  // а не порывы прогноза: ничья пары снята.
  if (
    ['weather.wind', 'forecast.wind_gusts'].includes(metric.choice) &&
    effectiveSide !== 'future' &&
    windWords &&
    !question.tokens.some(
      (token) => token.word.startsWith('порыв') || token.word.startsWith('шквал'),
    )
  ) {
    if (metric.choice !== 'weather.wind' && findMetric('weather.wind') != null) {
      metric = { ...metric, choice: 'weather.wind' }
    }
    familySwapped = true
  }
  // «В каком городе ожидается больше всего осадков завтра» — сумма осадков,
  // а не вероятность (десятый круг): «осадков / дождя / выпадет» без слов
  // вероятности тянет к сумме.
  const precipitationWords = question.tokens.some((token) =>
    ['осадков', 'осадки', 'выпадет', 'выпадало', 'мм', 'дожд', 'снег'].some(
      (word) => wordMatches(token.word, word) || token.word.startsWith(word),
    ),
  )
  const probabilityWords = question.tokens.some((token) =>
    ['вероятн', 'шанс', 'зонт', 'процент', 'будет'].some((stem) => token.word.startsWith(stem)),
  )
  if (
    precipitationWords &&
    !probabilityWords &&
    metric.choice === 'forecast.precipitation_probability'
  ) {
    const precipitationSum = findMetric('forecast.precipitation_sum')
    if (precipitationSum != null) {
      metric = { ...metric, choice: 'forecast.precipitation_sum' }
    }
  }
  // «Снег / снегопад» без дождя — осадки (16-й круг): будущий период — сумма
  // прогноза, прошедший — архив погоды.
  const snowWord = question.tokens.some(
    (token) => token.word.startsWith('снег') || token.word.startsWith('снежн'),
  )
  const rainWord = question.tokens.some((token) =>
    ['дожд', 'ливен', 'морос'].some((stem) => token.word.startsWith(stem)),
  )
  if (
    snowWord &&
    !rainWord &&
    !probabilityWords &&
    [
      'forecast.temperature',
      'forecast.temperature_max',
      'forecast.temperature_min',
      'forecast.precipitation_probability',
      'weather.temperature',
    ].includes(metric.choice)
  ) {
    const snowTarget =
      effectiveSide === 'future' ? 'forecast.precipitation_sum' : 'weather.precipitation'
    if (snowTarget !== metric.choice && findMetric(snowTarget) != null) {
      metric = { ...metric, choice: snowTarget }
    }
  }
  // Климатические проекции: слова «климат / климатический» выбирают нужный
  // показатель семейства — осадки, пик или среднюю температуру; без них
  // «осадки» остаются архивом, а «температура» — погодой (канон семейства).
  const climateWord =
    question.tokens.some((token) => token.word.startsWith('климат') || token.word === 'climate') ||
    aliasSources.has('src-climate')
  const climatePeakWord =
    question.tokens.some((token) =>
      ['пик', 'максим', 'жарч', 'жарк', 'экстремальн'].some((stem) => token.word.startsWith(stem)),
    ) ||
    (question.tokens.some((token) => token.word === 'самый') &&
      question.tokens.some(
        (token) => token.word.startsWith('тепл') || token.word.startsWith('жарк'),
      ))
  const climatePrecipWord = question.tokens.some((token) =>
    ['осадк', 'дожд', 'ливн', 'снег', 'морос', 'влаг', 'увлажн'].some((stem) =>
      token.word.startsWith(stem),
    ),
  )
  const climateNormWord = question.tokens.some(
    (token) => token.word.startsWith('норм') || token.word.startsWith('обычн'),
  )
  if (
    climateWord &&
    !climateNormWord &&
    ['climate.', 'weather.', 'forecast.', 'marine.'].some((prefix) =>
      metric.choice.startsWith(prefix),
    )
  ) {
    const explicitCue = climatePrecipWord || climatePeakWord
    const climateTarget = climatePrecipWord
      ? 'climate.precipitation'
      : climatePeakWord
        ? 'climate.temperature_max'
        : metric.choice.startsWith('weather.') ||
            metric.choice.startsWith('forecast.') ||
            metric.choice.startsWith('marine.')
          ? 'climate.temperature'
          : null
    if (climateTarget != null && findMetric(climateTarget) != null) {
      if (metric.choice !== climateTarget) {
        metric = { ...metric, choice: climateTarget }
      }
      familySwapped = true
    } else if (explicitCue) {
      // «В каком городе климатический пик…» уже выбрал пик — снимаем ничью.
      familySwapped = true
    }
  }
  // «Зелёность» и «зелёное окно» — углеродоёмкость и её прогноз (16-й круг);
  // «зелёная энергия» остаётся долей возобновляемых (проверка точности).
  const greenCanonWord =
    question.tokens.some((token) => token.word === 'зеленость' || token.word === 'зелёность') ||
    (question.tokens.some((token) => wordMatches(token.word, 'окн')) &&
      question.tokens.some((token) => wordMatches(token.word, 'зелен')))
  let greenCanonApplied = false
  if (greenCanonWord) {
    if (
      question.tokens.some((token) => wordMatches(token.word, 'окн')) &&
      findMetric('energy.intensity_forecast') != null
    ) {
      metric = { ...metric, choice: 'energy.intensity_forecast' }
      greenCanonApplied = true
    }
  }
  // «Чистая энергия» о прошлом — доля возобновляемых; «чистая энергия сейчас»
  // — факт углеродоёмкости (16-й круг; «чистота энергии» — всегда факт).
  const cleanPastEnergyWord =
    question.tokens.some(
      (token) =>
        token.word.startsWith('чиста') ||
        token.word.startsWith('чистой') ||
        token.word.startsWith('чистую'),
    ) && question.tokens.some((token) => token.word.startsWith('энерг'))
  let cleanPastApplied = false
  if (
    cleanPastEnergyWord &&
    parsed.period != null &&
    !['tomorrow', 'dayAfterTomorrow', 'nextDays', 'weekday', 'weekend', 'now', 'today'].includes(
      parsed.period.kind,
    ) &&
    !shareContext &&
    findMetric('owid.renewables_share') != null &&
    metric.choice !== 'owid.renewables_share'
  ) {
    metric = { ...metric, choice: 'owid.renewables_share' }
    cleanPastApplied = true
  }
  // Прогноз углеродоёмкости живёт только в будущем: «лучшее время по
  // углеродоёмкости за 90 дней» и «пик … сейчас» — архивный ряд (16-й круг).
  if (
    metric.choice === 'energy.intensity_forecast' &&
    effectiveSide !== 'future' &&
    findMetric('energy.intensity') != null
  ) {
    metric = { ...metric, choice: 'energy.intensity' }
  }
  // «Люди в сети» — пользователи интернета, не продолжительность жизни (16-й круг).
  const peopleNetWord =
    question.tokens.some((token) => token.word.startsWith('люд')) &&
    question.tokens.some((token) => token.word.startsWith('сет'))
  if (
    peopleNetWord &&
    findMetric('owid.internet_users') != null &&
    ['macro.life_expectancy', 'macro.population', 'macro.gdp', NOT_MENTIONED].includes(
      metric.choice,
    )
  ) {
    metric = { ...metric, choice: 'owid.internet_users' }
  }
  // «Обсуждали по теме история» — комментарии с темой (16-й круг); голая
  // «история» остаётся каноном семейства ленты (запись-история).
  const historyWord = question.tokens.some((token) => token.word.startsWith('истори'))
  const discussWord = question.tokens.some((token) => token.word.startsWith('обсуж'))
  if (historyWord && discussWord && findMetric('hn.comments') != null) {
    metric = { ...metric, choice: 'hn.comments' }
  }
  // «Сколько свободных велосипедов» — велосипеды, а не парковки (десятый круг):
  // слово «велосипед» сильнее слова «свободные» в паре проката Осло.
  const freeBikeWord = question.tokens.some((token) =>
    ['велосипед', 'велосипедов', 'велик', 'великов'].some((word) => wordMatches(token.word, word)),
  )
  const freePlaceWord = question.tokens.some((token) =>
    ['парковк', 'мест', 'слот', 'постав', 'станц'].some((word) => wordMatches(token.word, word)),
  )
  let bikePinned = false
  if (freeBikeWord && !freePlaceWord) {
    const bikes = findMetric('oslo.bikes_available')
    if (
      bikes != null &&
      (metric.choice === 'oslo.docks_free' || metric.choice === 'oslo.bikes_available')
    ) {
      metric = { ...metric, choice: 'oslo.bikes_available' }
      bikePinned = true
    }
  }
  if (freePlaceWord && !freeBikeWord && metric.choice === 'oslo.bikes_available') {
    const docks = findMetric('oslo.docks_free')
    if (docks != null) {
      metric = { ...metric, choice: 'oslo.docks_free' }
      familySwapped = true
    }
  }
  // «У кого экономика больше» — уровень ВВП, «экономика растёт» — рост
  // (десятый круг): само слово «экономика» не тянет ни в уровень, ни в рост.
  // Если вопрос про другой предмет («экономика — лидер по население») —
  // своп не действует: ведёт названная величина.
  const economyWord =
    question.tokens.some((token) => token.word.startsWith('экономик')) &&
    !question.tokens.some((token) =>
      [
        'население',
        'люд',
        'праздник',
        'инфляц',
        'безработиц',
        'выброс',
        'душу',
        'лидер',
        'лидерств',
      ].some((word) => wordMatches(token.word, word)),
    )
  let economySwapped = false
  if (economyWord) {
    const economyGrowth = question.tokens.some((token) =>
      [
        'растёт',
        'растет',
        'роста',
        'рост',
        'прирост',
        'быстрее',
        'медленнее',
        'рецессия',
        'падение',
        'падает',
        'ускор',
        'замедл',
      ].some((word) => wordMatches(token.word, word)),
    )
    const economyTarget = economyGrowth ? 'eurostat.gdp_growth' : 'macro.gdp'
    const economyMetric = findMetric(economyTarget)
    if (economyMetric != null && metric.choice !== economyTarget) {
      metric = {
        ...metric,
        choice: economyTarget,
        confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
      }
      economySwapped = true
    }
    if (economyMetric != null) {
      // Слово «экономика» + «растёт/уровень» различает близнецов ВВП:
      // ничья снята, иначе «рост ВВП» остаётся уточнением «уровень или рост?».
      familySwapped = true
    }
  }
  // «Норвежская крона или датская крона», «подешевела ли исландская крона» —
  // названная валюта ведёт вопрос к курсу: сущности валюты сильнее случайного
  // созвучия подписи чужого показателя («датская» — «дата») (11 круг).
  const currencySwapped =
    (groupedEntities.currency?.length ?? 0) > 0 &&
    metric.choice !== 'fx.rate' &&
    findMetric('fx.rate') != null
  if (currencySwapped) {
    metric = {
      ...metric,
      choice: 'fx.rate',
      confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
    }
  }
  // Расплывчатый вопрос о важном («что в мире сегодня случилось важного») —
  // вопрос к наблюдениям оракула, а не число одного показателя (микро-круг).
  const vagueImportantWord =
    question.tokens.some((token) =>
      ['важн', 'интересн'].some((stem) => token.word.startsWith(stem)),
    ) &&
    question.tokens.some((token) =>
      ['случилось', 'произошло', 'происходит', 'произошел', 'произошел'].some((stem) =>
        token.word.startsWith(stem),
      ),
    ) &&
    (groupedEntities.location?.length ?? 0) === 0 &&
    (groupedEntities.currency?.length ?? 0) === 0 &&
    (groupedEntities.fuel?.length ?? 0) === 0 &&
    (groupedEntities.project?.length ?? 0) === 0 &&
    !question.tokens.some((token) =>
      ['стать', 'истори', 'пост', 'запис', 'землетряс', 'толч'].some((stem) =>
        token.word.startsWith(stem),
      ),
    )
  if (vagueImportantWord) {
    const insights = findMetric('meta.insights')
    if (insights != null && metric.choice !== 'meta.insights') {
      metric = {
        ...metric,
        choice: 'meta.insights',
        confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
      }
    }
  }
  // «ВВП на жителя / на душу / подушевой ВВП» — душевой ВВП; «население»
  // без «ВВП» — население, ничья с душевым снята (12 круг).
  const gdpWord = question.tokens.some((token) => wordMatches(token.word, 'ввп'))
  const populationWord = question.tokens.some((token) => wordMatches(token.word, 'насел'))
  if (gdpWord && !populationWord) {
    const perCapitaWord = question.tokens.some((token) =>
      ['душ', 'жител', 'подушев', 'человек'].some((stem) => token.word.startsWith(stem)),
    )
    const macroTarget = perCapitaWord ? 'macro.gdp_per_capita' : 'macro.gdp'
    const macroMetric = findMetric(macroTarget)
    if (
      macroMetric != null &&
      metric.choice !== macroTarget &&
      ['macro.population', 'macro.gdp', 'macro.gdp_per_capita'].includes(metric.choice)
    ) {
      metric = {
        ...metric,
        choice: macroTarget,
        confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
      }
      familySwapped = true
    }
    if (macroMetric != null && metric.choice === macroTarget) {
      // «ВВП», «ВВП на душу / подушевой ВВП» — уровень без ничьей с ростом.
      familySwapped = true
    }
  } else if (populationWord && !gdpWord && metric.choice === 'macro.population') {
    familySwapped = true
  }
  // «Минимум пика тепла / минимум максимума температуры» — min по суточному
  // максимуму; «минимум температуры» — min по суточному минимуму (12 круг).
  const minWord = question.tokens.some(
    (token) => wordMatches(token.word, 'минимум') || wordMatches(token.word, 'минимальн'),
  )
  const maxWord = question.tokens.some(
    (token) =>
      wordMatches(token.word, 'максимум') ||
      wordMatches(token.word, 'максимальн') ||
      wordMatches(token.word, 'пик'),
  )
  if (minWord && maxWord) {
    const dailyMax = findMetric('forecast.temperature_max')
    if (
      dailyMax != null &&
      (metric.choice === 'forecast.temperature' ||
        metric.choice === 'forecast.temperature_max' ||
        metric.choice === 'weather.temperature' ||
        (metric.choice.startsWith('forecast.') && wordMatches(metric.choice, 'температур')))
    ) {
      metric = { ...metric, choice: 'forecast.temperature_max' }
      familySwapped = true
    }
  } else if (minWord && metric.choice === 'forecast.temperature') {
    const dailyMin = findMetric('forecast.temperature_min')
    if (dailyMin != null) {
      metric = { ...metric, choice: 'forecast.temperature_min' }
      familySwapped = true
    }
  }
  // «Минимум пика тепла / минимум максимума температуры» — минимум по
  // суточному максимуму (12 круг).
  const minMaxQuestion =
    question.tokens.some(
      (token) => wordMatches(token.word, 'минимум') || wordMatches(token.word, 'минимальн'),
    ) &&
    question.tokens.some(
      (token) =>
        wordMatches(token.word, 'максимум') ||
        wordMatches(token.word, 'максимальн') ||
        token.word === 'пик',
    )
  // Прогноз температуры: «днём / дневная / максимум / пик тепла / жар» —
  // суточный максимум; «ночью / заморозки» — суточный минимум; без
  // различающих слов — почасовая температура, канон семейства (12 круг).
  const forecastTempFamily = [
    'forecast.temperature',
    'forecast.temperature_max',
    'forecast.temperature_min',
  ].includes(metric.choice)
  const dayTempWord = question.tokens.some((token) =>
    ['днем', 'дневн', 'максимум', 'максимальн', 'пик', 'жар'].some((stem) =>
      token.word.startsWith(stem),
    ),
  )
  const nightTempWord = question.tokens.some((token) =>
    ['ночью', 'ночной', 'минимум', 'минимальн', 'заморозк'].some((stem) =>
      token.word.startsWith(stem),
    ),
  )
  // «Пик ночного холода / утреннего мороза» — суточный минимум, даже когда
  // рядом стоит «пик» (16-й круг): названный холод важнее превосходной слова.
  const nightColdNoun =
    (question.tokens.some((token) => token.word.startsWith('ночн')) &&
      question.tokens.some((token) => token.word.startsWith('холод'))) ||
    question.tokens.some(
      (token) => token.word.startsWith('мороз') || token.word.startsWith('заморозк'),
    )
  // Слово вплотную к роду («максимум минимума температуры») задаёт ряд:
  // внутреннее слово — ряд, внешнее — действие (16-й круг).
  const tempNounIndex = question.tokens.findIndex((token) => token.word.startsWith('температур'))
  const tempLeftWord = tempNounIndex > 0 ? (question.tokens[tempNounIndex - 1]?.word ?? '') : ''
  const innerNight =
    tempLeftWord.startsWith('минимум') ||
    tempLeftWord.startsWith('минимальн') ||
    tempLeftWord.startsWith('ночн')
  const innerDay =
    tempLeftWord.startsWith('максимум') ||
    tempLeftWord.startsWith('максимальн') ||
    tempLeftWord.startsWith('пик') ||
    tempLeftWord.startsWith('дневн')
  if (
    forecastTempFamily &&
    nightColdNoun &&
    findMetric('forecast.temperature_min') != null &&
    metric.choice !== 'forecast.temperature_min'
  ) {
    const dailyMin = findMetric('forecast.temperature_min')
    if (dailyMin != null) {
      metric = { ...metric, choice: 'forecast.temperature_min' }
      familySwapped = true
    }
  } else if (forecastTempFamily && innerNight && findMetric('forecast.temperature_min') != null) {
    if (metric.choice !== 'forecast.temperature_min') {
      const dailyMin = findMetric('forecast.temperature_min')
      if (dailyMin != null) {
        metric = { ...metric, choice: 'forecast.temperature_min' }
        familySwapped = true
      }
    }
  } else if (forecastTempFamily && innerDay && findMetric('forecast.temperature_max') != null) {
    if (metric.choice !== 'forecast.temperature_max') {
      const dailyMax = findMetric('forecast.temperature_max')
      if (dailyMax != null) {
        metric = { ...metric, choice: 'forecast.temperature_max' }
        familySwapped = true
      }
    }
  } else if (forecastTempFamily && findMetric('forecast.temperature') != null) {
    if (dayTempWord && metric.choice !== 'forecast.temperature_max') {
      const dailyMax = findMetric('forecast.temperature_max')
      if (dailyMax != null) {
        metric = { ...metric, choice: 'forecast.temperature_max' }
        familySwapped = true
      }
    } else if (nightTempWord && metric.choice !== 'forecast.temperature_min') {
      const dailyMin = findMetric('forecast.temperature_min')
      if (dailyMin != null) {
        metric = { ...metric, choice: 'forecast.temperature_min' }
        familySwapped = true
      }
    } else if (!dayTempWord && !nightTempWord && !minMaxQuestion && !snowWord) {
      if (metric.choice !== 'forecast.temperature') {
        metric = { ...metric, choice: 'forecast.temperature' }
        familySwapped = true
      }
    }
  }
  // «Цены на свет / тариф / счёт за свет / стоимость киловатта» — цена
  // электричества; «цен» без «рост / подорожание / инфляция» — не инфляция
  // (12 круг).
  const electricityWord = question.tokens.some((token) => {
    if (
      token.word.startsWith('светает') ||
      token.word.startsWith('светило') ||
      token.word.includes('час')
    ) {
      return false
    }
    if (token.word.startsWith('киловатт')) {
      return !(token.next != null && token.next.startsWith('час'))
    }
    return ['свет', 'электричеств', 'тариф', 'счёт'].some((stem) => token.word.startsWith(stem))
  })
  // Углеродные слова — предмет углеродоёмкости: «углеродоёмкость
  // электричества» — вопрос о факте, не о тарифе; слово «электричества»
  // само по себе не перекидывает (blind-7).
  const carbonWord = question.tokens.some(
    (token) =>
      token.word.startsWith('углерод') ||
      token.word.startsWith('co2') ||
      token.word.startsWith('интенсивн'),
  )
  if (
    metric.choice === 'eurostat.electricity_price' &&
    metric.confidence < CONFIDENCE.strongFloor
  ) {
    // Показатель выбран словом «электричество»: уровень свидетельств не ниже
    // сильного, иначе ворота считают показатель «не названным».
    metric.confidence = CONFIDENCE.strongFloor
  }
  if (metric.choice === 'eurostat.electricity_price') {
    winnerLevel = 1
  }
  if (
    electricityWord &&
    !carbonWord &&
    (groupedEntities.fuel?.length ?? 0) === 0 &&
    metric.choice !== 'energy.fuel_share' &&
    metric.choice !== 'eurostat.electricity_price' &&
    findMetric('eurostat.electricity_price') != null
  ) {
    metric = {
      ...metric,
      choice: 'eurostat.electricity_price',
      confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
    }
    winnerLevel = 1
    familySwapped = true
  }
  // Углеродная тема (CO2, углеродная интенсивность, след электросети):
  // в будущем/по прогнозу — прогнозный ряд углеродоёмкости, в прошлом и
  // сейчас — факт. Без этого «CO2 на киловатт-час прогнозируют» уходило
  // к почасовой температуре по слову «прогнозируют», а «грязный час
  // генерации завтра» — к качеству воздуха.
  const carbonIntent =
    question.tokens.some((token) => token.word.startsWith('углерод') || token.word === 'co2') ||
    (question.tokens.some((token) => token.word.startsWith('генераци')) &&
      question.tokens.some(
        (token) => token.word.startsWith('грязн') || token.word.startsWith('чист'),
      ))
  const carbonForecastCue =
    effectiveSide === 'future' ||
    question.tokens.some(
      (token) =>
        token.word.startsWith('прогноз') ||
        token.word.startsWith('обещают') ||
        token.word.startsWith('ближайш'),
    )
  const perKwhWord = question.tokens.some((token) =>
    ['киловатт', 'квт', 'электр'].some((stem) => token.word.startsWith(stem)),
  )
  if (
    carbonIntent &&
    ([
      'forecast.temperature',
      'forecast.precipitation_probability',
      'air.aqi',
      'air.pm10',
      'air.pm25',
      'energy.intensity',
      'energy.intensity_forecast',
    ].includes(metric.choice) ||
      (metric.choice === 'macro.co2_emissions' && perKwhWord))
  ) {
    const carbonTarget = carbonForecastCue ? 'energy.intensity_forecast' : 'energy.intensity'
    if (metric.choice !== carbonTarget && findMetric(carbonTarget) != null) {
      metric = {
        ...metric,
        choice: carbonTarget,
        confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
      }
      familySwapped = true
    }
  }
  // Евростат — только для его географий: названная страна вне списка
  // Евростата — близнец Всемирного банка (12 круг).
  const namedEconomies = (groupedEntities.economy ?? []).concat(groupedEntities.country ?? [])
  if (
    ['eurostat.inflation', 'eurostat.unemployment', 'eurostat.gdp_growth'].includes(
      metric.choice,
    ) &&
    namedEconomies.length > 0 &&
    namedEconomies.every((code) => !EUROSTAT_GEOGRAPHIES.has(code))
  ) {
    const worldTwin =
      metric.choice === 'eurostat.inflation'
        ? 'macro.inflation'
        : metric.choice === 'eurostat.gdp_growth'
          ? 'macro.gdp'
          : 'macro.unemployment'
    if (findMetric(worldTwin) != null) {
      metric = { ...metric, choice: worldTwin }
      familySwapped = true
    }
  }
  // «Буря / шторм» без слова «магнитный» — ветер архива, не индекс Kp
  // (12 круг); будущий период — порывы прогноза.
  const stormWord =
    question.tokens.some(
      (token) => token.word.startsWith('бур') || token.word.startsWith('шторм'),
    ) &&
    !question.tokens.some(
      (token) => token.word.startsWith('магнитн') || token.word.startsWith('геомагнитн'),
    )
  if (stormWord && metric.choice === 'space.kp_index' && findMetric('weather.wind') != null) {
    metric = { ...metric, choice: 'weather.wind' }
    familySwapped = true
  }
  // «Грязь в воздухе / пыльная взвесь» — PM10, не канонический индекс (12 круг).
  const coarseDustWord = question.tokens.some((token) =>
    ['грязь', 'пыльн', 'крупн'].some((stem) => token.word.startsWith(stem)),
  )
  if (coarseDustWord && metric.choice === 'air.aqi' && findMetric('air.pm10') != null) {
    metric = { ...metric, choice: 'air.pm10' }
    familySwapped = true
  }
  // «Пыль / мелкая пыль / дымка» — PM2,5, не канонический индекс (12 круг).
  const fineDustWord = question.tokens.some((token) => token.word === 'пыль')
  if (fineDustWord && metric.choice === 'air.aqi' && findMetric('air.pm25') != null) {
    metric = { ...metric, choice: 'air.pm25' }
    familySwapped = true
  }
  // «Загрязнение воздуха пылью» — крупная взвесь PM10 (blind-5 Q006):
  // финальная фиксация после перестановок — см. конец decide.
  // Близнецы по источникам (шестой круг): инфляция Всемирного банка (годовая)
  // и Евростата (месячная). Псевдоним источника, месяц/квартал — Евростат,
  // год — Всемирный банк; спор — остаётся уточнением с двумя близнецами.
  const growthWord = question.tokens.some(
    (token) =>
      token.word.startsWith('рост') ||
      token.word.startsWith('вырос') ||
      token.word.startsWith('прирост') ||
      token.word.startsWith('динамик'),
  )
  if (
    growthWord &&
    metric.choice === 'macro.gdp' &&
    findMetric('eurostat.gdp_growth') != null &&
    !(namedEconomies.length > 0 && namedEconomies.every((code) => !EUROSTAT_GEOGRAPHIES.has(code)))
  ) {
    metric = { ...metric, choice: 'eurostat.gdp_growth' }
  }
  const isTwinPair = metric.choice === 'macro.inflation' || metric.choice === 'eurostat.inflation'
  if (isTwinPair) {
    let twinChoice: string | null = null
    if (aliasSources.has('src-eurostat')) {
      twinChoice = 'eurostat.inflation'
    } else if (aliasSources.has('src-worldbank')) {
      twinChoice = 'macro.inflation'
    } else if (namedPeriod?.kind === 'year') {
      twinChoice = 'macro.inflation'
    } else if (namedPeriod?.kind === 'month') {
      // Недельной инфляции не бывает: «за неделю» остаётся годовому ВБ.
      twinChoice = 'eurostat.inflation'
    } else if (namedPeriod?.kind === 'lastDays' && (namedPeriod.days ?? 0) >= 60) {
      // Два месяца и больше — месячный ряд Евростата.
      twinChoice = 'eurostat.inflation'
    } else if (
      aliasSources.size === 0 &&
      question.tokens.some((token) => token.word.startsWith('европ')) &&
      namedEconomies.every((code) => EUROSTAT_EUROPEAN_COUNTRIES.has(code))
    ) {
      // «Где в Европе инфляция выше всего» — европейская статистика Евростата.
      twinChoice = 'eurostat.inflation'
    } else if (aliasSources.size === 0 && namedEconomies.length > 0) {
      // Без периода и источника: ЕС/ЕАСТ — свежий месячный Евростат,
      // остальные страны (включая смешанную пару Турция–Польша) — годовой
      // Всемирный банк, который покрывает обе страны.
      if (namedEconomies.every((code) => EUROSTAT_EUROPEAN_COUNTRIES.has(code))) {
        twinChoice = 'eurostat.inflation'
      } else {
        twinChoice = 'macro.inflation'
      }
    }
    if (twinChoice != null) {
      metric = { ...metric, choice: twinChoice }
      // Период и источник выбирают близнеца однозначно — ничья снята.
      familySwapped = true
    }
  }
  // «Кто меньше всех грязит воздух выбросами» — выбросы CO₂ по странам,
  // а не взвешенные частицы: слово «выбросами» тянет к macro.co2_emissions.
  if (
    question.tokens.some((token) => token.word.startsWith('выброс')) &&
    metric.choice !== 'macro.co2_emissions' &&
    ['air.aqi', 'air.pm10', 'air.pm25'].includes(metric.choice) &&
    findMetric('macro.co2_emissions') != null
  ) {
    metric = { ...metric, choice: 'macro.co2_emissions' }
    familySwapped = true
  }
  // Евростат — только для его географий (12 круг): после близнецов страна
  // вне списка Евростата всё равно отвечает Всемирным банком.
  if (
    ['eurostat.inflation', 'eurostat.unemployment', 'eurostat.gdp_growth'].includes(
      metric.choice,
    ) &&
    namedEconomies.length > 0 &&
    namedEconomies.every((code) => !EUROSTAT_GEOGRAPHIES.has(code))
  ) {
    const worldTwin =
      metric.choice === 'eurostat.inflation'
        ? 'macro.inflation'
        : metric.choice === 'eurostat.gdp_growth'
          ? 'macro.gdp'
          : 'macro.unemployment'
    if (findMetric(worldTwin) != null) {
      metric = { ...metric, choice: worldTwin }
      familySwapped = true
    }
  }

  // «Где цены растут быстрее всех» — инфляция по странам мира, а не доля
  // топлива или цена электричества: «цены растут» без предмета цен.
  const priceRiseWord =
    question.tokens.some(
      (token) =>
        (token.word.startsWith('цен') &&
          !token.word.startsWith('цент') &&
          !token.word.startsWith('ценз')) ||
        token.word.startsWith('подорож') ||
        token.word.startsWith('дорожа'),
    ) &&
    question.tokens.some((token) =>
      ['раст', 'вырос', 'выраст', 'скач', 'подскоч'].some((stem) => token.word.startsWith(stem)),
    )
  const pricesOfSomething = question.tokens.some((token) =>
    [
      'электр',
      'свет',
      'тариф',
      'бензин',
      'топлив',
      'нефт',
      'газ',
      'квартир',
      'билет',
      'продукт',
    ].some((stem) => token.word.startsWith(stem)),
  )
  if (priceRiseWord && !pricesOfSomething && findMetric('macro.inflation') != null) {
    if (metric.choice !== 'macro.inflation') {
      metric = {
        ...metric,
        choice: 'macro.inflation',
        confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
      }
    }
    // Решение структурное: даже если инфляция уже выбрана по порядку
    // кандидатов, ничья «какая инфляция / цена электричества» снята.
    familySwapped = true
  }

  // «Зелёная / экологичная / возобновляемая / ВИЭ», «чистая энергия» — доля
  // возобновляемой энергетики (owid); «атомная энергетика / АЭС / ядерная» —
  // доля атомной энергетики (owid). Со страной — по стране, без страны — тоже
  // owid (словарь стенда). Топливо остаётся при словах генерации: «в сети /
  // в генерации / в смеси» и голое топливо («доля атома», «доля ветра») —
  // доля в генерации Британии.
  const energyWord = question.tokens.some((token) =>
    ['энерг', 'генер', 'энергетик'].some((stem) => token.word.startsWith(stem)),
  )
  const fuelContextWord = question.tokens.some((token) =>
    ['дол', 'топлив', 'генераци', 'сети', 'сеть', 'выработк'].some((stem) =>
      token.word.startsWith(stem),
    ),
  )
  const greenWord = question.tokens.some((token) =>
    ['зелен', 'вие', 'возобновляем', 'экологич'].some((stem) => token.word.startsWith(stem)),
  )
  const atomicShareWord = question.tokens.some((token) =>
    ['атомн', 'ядерн', 'аэс'].some((stem) => token.word.startsWith(stem)),
  )
  // «Атомные станции дают сколько процентов» — доля атома в генерации
  // (energy.fuel_share), а не доля по странам OWID: есть «станции» и «дают».
  const nuclearStationsWord =
    atomicShareWord &&
    question.tokens.some((token) => token.word.startsWith('станци')) &&
    question.tokens.some(
      (token) => token.word.startsWith('дают') || token.word.startsWith('процент'),
    )
  const hasCountryEntity =
    (groupedEntities.country?.length ?? 0) > 0 || (groupedEntities.economy?.length ?? 0) > 0
  const inGridWord = question.tokens.some(
    (token) =>
      ['сети', 'генерации', 'генерацию', 'смеси'].includes(token.word) ||
      token.word.startsWith('генераци') ||
      token.word.startsWith('выработк'),
  )
  // «Чистая энергия / чистота энергии / зелёность» без топливного контекста —
  // углеродоёмкость (факт), не доля возобновляемой энергетики (12 круг).
  const cleanEnergyWord = question.tokens.some((token) => token.word.startsWith('чист'))
  if (nuclearStationsWord && findMetric('energy.fuel_share') != null) {
    metric = {
      ...metric,
      choice: 'energy.fuel_share',
      confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
    }
    groupedEntities.fuel = ['nuclear']
    familySwapped = true
  } else if (cleanEnergyWord && energyWord && !fuelContextWord && !cleanPastApplied) {
    const intensity = findMetric('energy.intensity')
    if (intensity != null && metric.choice !== 'energy.intensity') {
      metric = {
        ...metric,
        choice: 'energy.intensity',
        confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
      }
      familySwapped = true
    }
  }
  // «Уровень углеродоёмкости за сегодня» — факт, не прогноз и не «лучшее
  // время» (12 круг); «зелёное окно» и будущий период — прогноз.
  const levelWord = question.tokens.some((token) => token.word.startsWith('уровень'))
  if (levelWord && metric.choice === 'energy.intensity_forecast') {
    const factIntensity = findMetric('energy.intensity')
    if (factIntensity != null) {
      metric = { ...metric, choice: 'energy.intensity' }
      familySwapped = true
    }
  } else if (
    (greenWord || atomicShareWord) &&
    !nuclearStationsWord &&
    !inGridWord &&
    !greenCanonApplied
  ) {
    const shareTarget = greenWord ? 'owid.renewables_share' : 'owid.nuclear_share'
    if (findMetric(shareTarget) != null) {
      metric = { ...metric, choice: shareTarget }
      // «Атомной энергетики» — слово подписи, а не вид топлива: сущность
      // топлива, собранная с подписи, рамке owid не нужна.
      if (atomicShareWord) {
        delete groupedEntities.fuel
      }
      // Ничья с топливом Британии снята: показатель выбран подписью.
      familySwapped = true
    }
  } else if (greenWord && !greenCanonApplied) {
    // «В генерации / в сети / в смеси» — доля топлива в генерации Британии.
    if (findMetric('energy.fuel_share') != null) {
      metric = { ...metric, choice: 'energy.fuel_share' }
      // «Зелёная энергия в генерации / в сети / сейчас» — правило седьмого
      // круга выбирает долю Британии: сильная ничья с owid снята (девятый).
      familySwapped = true
    }
  }
  // «Активность солнца / пятна на солнце» — солнечные пятна (космос), а не
  // топливо «солнце»: топливо — только со словами генерации («солнечная
  // генерация», «доля солнца», «панели») (11 круг).
  const sunActivityWord =
    question.tokens.some((token) =>
      ['активност', 'пятн'].some((stem) => token.word.startsWith(stem)),
    ) && question.tokens.some((token) => token.word.startsWith('солнц'))
  if (sunActivityWord) {
    // «Активность солнца» с будущим периодом — ультрафиолетовый индекс
    // прогноза; с прошедшим — солнечные пятна (12 круг).
    const sunTarget = effectiveSide === 'future' ? 'forecast.uv_index' : 'space.sunspots'
    const sunMetric = findMetric(sunTarget)
    if (sunMetric != null && metric.choice !== sunTarget) {
      metric = { ...metric, choice: sunTarget }
      delete groupedEntities.fuel
      familySwapped = true
    }
  }
  // «Солнечный ветер» — скорость солнечного ветра, а не доля возобновляемой
  // энергетики (слово «солнечный» в её описании) и не пятна: ничья снята.
  if (
    findMetric('space.solar_wind_speed') != null &&
    question.tokens.some((token) => token.word.startsWith('солнечн')) &&
    question.tokens.some((token) => token.word.startsWith('ветер') || token.word.startsWith('ветр'))
  ) {
    if (metric.choice !== 'space.solar_wind_speed') {
      metric = {
        ...metric,
        choice: 'space.solar_wind_speed',
        confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
      }
    }
    familySwapped = true
  }
  // «Толчки / землетрясения / тряска» без слов силы — счёт событий;
  // магнитуда — только со словами силы («сильнее», «мощнее», «магнитуда»)
  // (12 круг).
  const eventNoun = question.tokens.some((token) =>
    ['землетряс', 'толч', 'тряс'].some((stem) => token.word.startsWith(stem)),
  )
  const quakeStrengthWord = question.tokens.some((token) =>
    // «Сила / силы толчков» — тоже слово силы (16-й круг): «сила толчков» —
    // магнитуда, счёт — только «сколько толчков».
    ['сил', 'сильн', 'мощн', 'магнитуд', 'сильнейш', 'мощнейш'].some((stem) =>
      token.word.startsWith(stem),
    ),
  )
  if (eventNoun && !quakeStrengthWord && metric.choice !== NOT_MENTIONED) {
    if (
      metric.choice === 'geo.quakes' &&
      scan.hits.some((hit) => hit.aggregate === 'avg') &&
      !question.tokens.some((token) => token.word.startsWith('скольк') || token.word === 'раз') &&
      findMetric('geo.magnitude') != null
    ) {
      // «Насколько в среднем трясло Чили» — средняя магнитуда, а не среднее
      // число событий (magnitude умеет avg, счёт — нет).
      metric = { ...metric, choice: 'geo.magnitude' }
      familySwapped = true
    } else if (metric.choice === 'geo.magnitude' && findMetric('geo.quakes') != null) {
      metric = { ...metric, choice: 'geo.quakes' }
      familySwapped = true
    } else {
      const winnerDescriptor = findMetric(metric.choice)
      if (winnerDescriptor != null && isCountMetric(winnerDescriptor)) {
        familySwapped = true
      }
    }
  }
  // Слова силы при событиях («сильнейшая тряска») — магнитуда, запись top.
  if (eventNoun && quakeStrengthWord && metric.choice === 'geo.quakes') {
    const magnitude = findMetric('geo.magnitude')
    if (magnitude != null) {
      metric = { ...metric, choice: 'geo.magnitude' }
      familySwapped = true
    }
  } else if (eventNoun && quakeStrengthWord && metric.choice === 'geo.magnitude') {
    // Магнитуда уже победитель: ничья со счётом снята, запись отвечает.
    familySwapped = true
  }
  // Названное топливо с долевым контекстом — доля топлива в генерации:
  // «чего в сети больше — угля или прочего» — не пользователи интернета
  // и не свежесть (11 круг).
  let shareSwapped = false
  if (
    (groupedEntities.fuel?.length ?? 0) > 0 &&
    shareContext &&
    findMetric('energy.fuel_share') != null
  ) {
    if (metric.choice !== 'energy.fuel_share') {
      metric = { ...metric, choice: 'energy.fuel_share' }
    }
    metric = {
      ...metric,
      confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
    }
    familySwapped = true
    shareSwapped = true
  }
  // «Доля атомной энергетики мира / глобально» — owid по стране, а не доля
  // в генерации Британии: сущность атома тянет к fuel_share (шестой круг).
  const worldWord = question.tokens.some(
    (token) => token.word === 'мира' || token.word.startsWith('глобальн') || token.word === 'мир',
  )
  if (
    worldWord &&
    metric.choice === 'energy.fuel_share' &&
    findMetric('owid.nuclear_share') != null
  ) {
    metric = { ...metric, choice: 'owid.nuclear_share' }
  }
  // Рейтинг без названной страны (девятый круг): «где атом занимает самую
  // большую долю», «в какой стране больше всего возобновляемой» — показатели
  // owid по странам в режиме рейтинга. Доля Британии (fuel_share) остаётся
  // со словами «в Британии / в генерации / в сети / сейчас» и без ранга.
  const rankIntent9 = scan.rank > 0 || question.tokens.some((token) => token.word === 'где')
  const gridWord = question.tokens.some(
    (token) =>
      ['сети', 'генерации', 'сейчас'].includes(token.word) || token.word.startsWith('британ'),
  )
  if (
    metric.choice === 'energy.fuel_share' &&
    rankIntent9 &&
    !gridWord &&
    !hasCountryEntity &&
    !worldWord
  ) {
    const nuclearFuel =
      (groupedEntities.fuel ?? []).some((fuel) => fuel === 'nuclear') ||
      question.tokens.some((token) =>
        ['атом', 'атомн', 'ядерн'].some((stem) => wordMatches(token.word, stem)),
      )
    if (nuclearFuel && findMetric('owid.nuclear_share') != null) {
      metric = { ...metric, choice: 'owid.nuclear_share' }
      delete groupedEntities.fuel
      familySwapped = true
      owidRankSwap = true
    } else if (greenWord && findMetric('owid.renewables_share') != null) {
      metric = { ...metric, choice: 'owid.renewables_share' }
      familySwapped = true
      owidRankSwap = true
    }
  }
  // «Доля атома в британской генерации» (A019; решение владельца 16.12,
  // ADR-018): слова генерации при атоме и названной Британии — топливная
  // доля Британии (energy.fuel_share, топливо «атом»), не owid по странам.
  // Британия здесь — контекст единственного ряда, а не сущность-страна
  // рамки: экономика GBR снимается, топливо добавляется.
  if (
    metric.choice === 'owid.nuclear_share' &&
    inGridWord &&
    (groupedEntities.economy ?? []).includes('GBR') &&
    findMetric('energy.fuel_share') != null
  ) {
    metric = { ...metric, choice: 'energy.fuel_share' }
    groupedEntities.fuel = ['nuclear']
    delete groupedEntities.economy
    for (let index = entityLabels.length - 1; index >= 0; index -= 1) {
      if (entityLabels[index]?.kind === 'economy') {
        entityLabels.splice(index, 1)
      }
    }
    familySwapped = true
  }
  // Доля топлива — единственный ряд Британии (carbon_generation): названная
  // Британия — контекст источника, а не сущность-страна рамки (A019 и
  // «какое топливо главнее в британской генерации»): экономика GBR снимается.
  if (metric.choice === 'energy.fuel_share') {
    const economies = groupedEntities.economy ?? []
    if (economies.length > 0 && economies.every((code) => code === 'GBR')) {
      delete groupedEntities.economy
      for (let index = entityLabels.length - 1; index >= 0; index -= 1) {
        if (entityLabels[index]?.kind === 'economy') {
          entityLabels.splice(index, 1)
        }
      }
    }
  }
  // «Рост ВВП» по Евростату — только со словом роста; иначе уровень ВБ
  // (финальное решение — после family-swap, см. ниже).
  if (
    growthWord &&
    metric.choice === 'macro.gdp' &&
    findMetric('eurostat.gdp_growth') != null &&
    !(namedEconomies.length > 0 && namedEconomies.every((code) => !EUROSTAT_GEOGRAPHIES.has(code)))
  ) {
    metric = { ...metric, choice: 'eurostat.gdp_growth' }
  }

  // Рейтинг по названной величине (восьмой круг): «где за неделю было больше
  // всего землетрясений» — счёт событий, а не магнитуда. Спрошенное «больше
  // всего» со словами события («было / случилось / произошло») переносят
  // победителя на счётный ряд той же темы — перестановка внутри близнецов.
  // «Стало ли больше землетрясений» — тот же счёт событий (микро-круг):
  // магнитуда остаётся только со словами силы («сильнее», «мощнее»,
  // «магнитуда»).
  const eventWord = question.tokens.some((token) =>
    ['было', 'случилось', 'произошло', 'появилось', 'вышло', 'вышли', 'стало'].includes(token.word),
  )
  const askedTop = scan.hits.some((hit) => hit.aggregate === 'top' && !hit.pure)
  const becameMore =
    question.tokens.some((token) => ['стало', 'стала', 'стали'].includes(token.word)) &&
    question.tokens.some((token) => token.word === 'больше' || token.word === 'меньше')
  const rankIntent =
    scan.rank > 0 || question.tokens.some((token) => token.word === 'где') || becameMore
  const quakeStrengthWord2 = question.tokens.some((token) =>
    ['сил', 'сильн', 'мощн', 'магнитуд'].some((stem) => token.word.startsWith(stem)),
  )
  if (
    metric.choice !== NOT_MENTIONED &&
    !quakeStrengthWord2 &&
    ((askedTop && eventWord && rankIntent) || (becameMore && eventWord))
  ) {
    const winnerDescriptor = findMetric(metric.choice)
    if (winnerDescriptor != null && !isCountMetric(winnerDescriptor)) {
      const countRow = distribution.levels
        .filter((row) => row.id !== metric.choice && row.level >= 1 && row.score > 0)
        .map((row) => ({ row, descriptor: findMetric(row.id) }))
        .filter(
          ({ descriptor: other }) =>
            other != null &&
            isCountMetric(other) &&
            (other.sourceId === winnerDescriptor.sourceId ||
              sharesLabelWord(winnerDescriptor.label, other.label)),
        )
        .sort((left, right) => right.row.score - left.row.score)[0]
      if (countRow?.descriptor != null) {
        const countDescriptor = countRow.descriptor
        const winnerScore = distribution.levels.find((row) => row.id === metric.choice)?.score ?? 0
        metric = {
          choice: countDescriptor.id,
          confidence: round3(
            Math.max(
              CONFIDENCE.strongFloor,
              countRow.row.score / (countRow.row.score + Math.max(winnerScore, 0.001)),
            ),
          ),
          probabilities: [
            { id: countDescriptor.id, p: metric.probabilities[0]?.p ?? 1 },
            ...metric.probabilities.filter((variant) => variant.id !== countDescriptor.id).slice(1),
          ],
        }
        familySwapped = true
      }
    }
  }
  // «Стало ли больше землетрясений / толчков» — счёт событий выбран
  // предметом: ничья с магнитудой снята, магнитуда — только со словами
  // силы (микро-круг).
  if (becameMore && eventWord && !quakeStrengthWord && metric.choice !== NOT_MENTIONED) {
    const winnerDescriptor = findMetric(metric.choice)
    if (winnerDescriptor != null && isCountMetric(winnerDescriptor)) {
      familySwapped = true
    }
  }

  // «Трясёт / трясло / тряхнуло» — землетрясения, не ветер и не воздух
  // (микро-круг 2): со словами силы — магнитуда, иначе — счёт событий.
  const shakeWord = question.tokens.some((token) => token.word.startsWith('тряс'))
  const shakeStrength =
    quakeStrengthWord ||
    question.tokens.some(
      (token) => token.word.startsWith('сильнейш') || token.word.startsWith('мощнейш'),
    )
  if (
    shakeWord &&
    ['weather.wind', 'air.aqi', 'air.pm10', 'air.pm25'].includes(metric.choice) &&
    findMetric('geo.quakes') != null
  ) {
    const quakeTarget =
      shakeStrength || question.tokens.some((token) => token.word.startsWith('мощн'))
        ? 'geo.magnitude'
        : 'geo.quakes'
    if (findMetric(quakeTarget) != null) {
      metric = { ...metric, choice: quakeTarget }
      familySwapped = true
    }
  }
  // «Самое большое / крупнейшее / значительное землетрясение» — запись
  // магнитуды, не счёт (микро-круг 2); счёт — «сколько было» и «где больше
  // всего» без превосходной силы.
  const bigQuakeWord =
    question.tokens.some(
      (token) => token.word.startsWith('крупнейш') || token.word.startsWith('значительн'),
    ) ||
    (question.tokens.some((token) => token.word.startsWith('сам')) &&
      question.tokens.some((token) => token.word.startsWith('больш')))
  if (
    bigQuakeWord &&
    eventNoun &&
    metric.choice === 'geo.quakes' &&
    findMetric('geo.magnitude') != null
  ) {
    metric = { ...metric, choice: 'geo.magnitude' }
    familySwapped = true
  }
  // «У какого города максимальная температура за 2025 год» — температура по
  // городам, а не продолжительность жизни (слово «год» совпало с единицей
  // «года» у продолжительности жизни).
  const cityTemperatureWord =
    question.tokens.some((token) => token.word.startsWith('температур')) &&
    question.tokens.some((token) => token.word.startsWith('город'))
  if (cityTemperatureWord && metric.choice !== NOT_MENTIONED) {
    const chosenDescriptor = findMetric(metric.choice)
    if (chosenDescriptor?.entityKind !== 'location') {
      const wantsMax = question.tokens.some(
        (token) => token.word.startsWith('максимальн') || token.word.startsWith('максимум'),
      )
      const target =
        effectiveSide === 'future'
          ? wantsMax
            ? 'forecast.temperature_max'
            : 'forecast.temperature'
          : 'weather.temperature'
      if (findMetric(target) != null && metric.choice !== target) {
        metric = {
          ...metric,
          choice: target,
          confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
        }
        familySwapped = true
      }
    }
  }
  // «Богаче живут / доход на душу / зарабатывают больше» — душевой ВВП,
  // не продолжительность жизни и не тишина (12 круг).
  const richerWord = question.tokens.some((token) =>
    ['богат', 'богач', 'бедн', 'доход', 'зарабат'].some((stem) => token.word.startsWith(stem)),
  )
  if (richerWord && findMetric('macro.gdp_per_capita') != null) {
    if (
      ['macro.life_expectancy', 'macro.gdp', NOT_MENTIONED].includes(metric.choice) ||
      metric.choice === 'macro.gdp_per_capita'
    ) {
      metric = {
        ...metric,
        choice: 'macro.gdp_per_capita',
        confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
      }
      familySwapped = true
    }
  }
  // «Лента новостей» и «новости из ленты» без Hacker News — лента СМИ
  // (news.stories), а не истории HN: слова «новости»/«лента» у них общие.
  if (
    metric.choice === 'hn.stories' &&
    !aliasSources.has('src-hn') &&
    (groupedEntities.topic?.length ?? 0) === 0 &&
    question.tokens.some((token) => token.word.startsWith('новост')) &&
    question.tokens.some((token) => token.word.startsWith('лент')) &&
    findMetric('news.stories') != null
  ) {
    metric = {
      ...metric,
      choice: 'news.stories',
      confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
    }
    familySwapped = true
  }
  // «Русскоязычная / русская вики» — только русская; «английская» — только
  // английская (микро-круг 2).
  const russianWikiWord = question.tokens.some((token) =>
    ['русскоязычн', 'русскую', 'русская вики', 'русская'].some((stem) =>
      token.word.startsWith(stem),
    ),
  )
  const englishWikiWord = question.tokens.some((token) => token.word.startsWith('английск'))
  if (russianWikiWord && !englishWikiWord) {
    const projects = groupedEntities.project ?? []
    if (projects.includes('ru.wikipedia') && projects.includes('en.wikipedia')) {
      groupedEntities.project = ['ru.wikipedia']
    }
  }
  // «Самый грязный момент по энергии» — углеродоёмкость (факт), не воздух
  // (микро-круг 2); «воздух / город / атмосфера» без «энергии» — воздух.
  const dirtyEnergyWord =
    question.tokens.some(
      (token) => token.word.startsWith('энерг') || token.word.startsWith('электрич'),
    ) &&
    question.tokens.some(
      (token) => token.word.startsWith('грязн') || token.word.startsWith('чист'),
    ) &&
    !question.tokens.some(
      (token) =>
        token.word.startsWith('воздух') ||
        token.word.startsWith('атмосфер') ||
        token.word.startsWith('город'),
    )
  if (
    dirtyEnergyWord &&
    !cleanPastApplied &&
    metric.choice !== 'energy.intensity' &&
    findMetric('energy.intensity') != null
  ) {
    metric = {
      ...metric,
      choice: 'energy.intensity',
      confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
    }
    familySwapped = true
  }

  // Прогноз не отвечает о прошлом (восьмой и шестнадцатый круги): прошедший
  // период — архив даже без глагола прошедшего времени («сумма осадков за
  // последние 10 дней»). Прогнозному победителю ищем факт-близнеца (архив ↔
  // прогноз — легальная перестановка внутри семейства): «средняя температура
  // была за последние семь дней» — температура по наблюдениям, не максимум
  // из прогноза. Если факт-близнеца нет — счёт свидетельств не меняется:
  // движок честно откажет за прошедший период.
  const winnerIsForecast =
    metric.choice !== NOT_MENTIONED &&
    effectiveSide === 'past' &&
    !scan.hits.some((hit) => hit.aggregate === 'change') &&
    isForecastDescriptor(findMetric(metric.choice)!)
  if (winnerIsForecast && effectiveSide === 'past') {
    const forecastDescriptor = findMetric(metric.choice)!
    const fact =
      metricCatalog.find((item) => item.forecastMetricId === metric.choice) ??
      metricCatalog.find(
        (item) =>
          item.sourceId === forecastDescriptor.sourceId &&
          !isForecastDescriptor(item) &&
          sharesLabelWord(forecastDescriptor.label, item.label),
      ) ??
      metricCatalog.find(
        (item) =>
          !isForecastDescriptor(item) &&
          sharesLabelWord(forecastDescriptor.label, item.label) &&
          item.entityKind === forecastDescriptor.entityKind,
      )
    if (fact != null) {
      metric = {
        choice: fact.id,
        confidence: metric.confidence,
        probabilities: [
          { id: fact.id, p: metric.probabilities[0]?.p ?? 1 },
          ...metric.probabilities.filter((variant) => variant.id !== fact.id).slice(1),
        ],
      }
      familySwapped = true
    }
  }

  // «За сутки» у дневных и более грубых рядов (седьмой круг, класс 5) —
  // вчерашний завершённый день: сегодняшних строк ещё нет, окно «последний
  // день, включая сегодня» дало бы ложный отказ. У часовых и событийных
  // рядов «за сутки» — последние сутки, как сказано. «Днём / утром / ночью /
  // вечером» без периода у дневного ряда — тоже вчера.
  const winnerForGranularity = metric.choice === NOT_MENTIONED ? null : findMetric(metric.choice)
  const dayPlus =
    winnerForGranularity != null &&
    winnerForGranularity.granularity != null &&
    DAY_GRANULARITIES.has(winnerForGranularity.granularity) &&
    // Прогнозные ряды «вчера» не знают: «ночью» у прогноза — его период.
    winnerForGranularity.horizonDays == null
  if (dayPlus) {
    if (namedPeriod?.kind === 'lastDays' && namedPeriod.days === 1) {
      namedPeriod = { kind: 'yesterday' }
      periodPhrase = 'вчера'
    }
    if (
      namedPeriod == null &&
      question.tokens.some((token) => ['ночью', 'днём', 'утром', 'вечером'].includes(token.word))
    ) {
      namedPeriod = { kind: 'yesterday' }
      periodPhrase = 'вчера'
    }
  }

  // 7. Незнакомая сущность и «вопрос вне данных».
  // Слово в родительном падеже сразу после имени показателя, которого нет
  // в словарях его вида, — неизвестная сущность: «население Марса» (класс 7).
  let metricUnknown: UnknownEntity | null = null
  if (metric.choice !== NOT_MENTIONED) {
    const winnerDescriptor = findMetric(metric.choice)
    if (winnerDescriptor != null && winnerDescriptor.entityKind != null) {
      const labelKeys = labelKeysOf(winnerDescriptor.label)
      const entityIndexes = new Set(entities.map((entity) => entity.index))
      for (let i = 0; i < question.tokens.length - 1; i += 1) {
        const token = question.tokens[i]
        const next = question.tokens[i + 1]
        // Морфология (звено 1 ADR-012): сущность — существительное или
        // латиница; глагол («упал», «подешевел», «вылилось»), прилагательное
        // («за последний …») и наречие — контекст, не незнакомая сущность.
        const morphPos = posOf(morph, next?.word ?? '')
        const notEntityMorph =
          morphPos != null && morphPos !== 'NOUN' && morphPos !== 'LATN' && morphPos !== 'NUM'
        if (
          token == null ||
          next == null ||
          token.word.length < 3 ||
          !labelKeys.has(wordKey(token.word)) ||
          consumed[token.index] ||
          consumed[next.index] ||
          entityIndexes.has(next.index) ||
          isStopWord(next.word) ||
          isDomainWord(next.word) ||
          GREETING_WORDS.has(next.word) ||
          // Глагол («сколько очков набирают истории») и наполнитель —
          // не неизвестная сущность, а слово контекста (седьмой круг).
          // Морфология: словарный разбор старше финалей.
          ((isVerbMorph(morph, next.word) ?? isVerbLike(next.word)) &&
            !next.word.endsWith('те') &&
            !notEntityMorph) ||
          notEntityMorph ||
          isContextVerb(next.word) ||
          isFillerWord(next.word) ||
          /^\d+$/.test(next.word) ||
          matchesKnownWord(next, KNOWN_WORDS) ||
          // Сравнительная и превосходная степень при показателе — ранжирование,
          // а не незнакомая сущность («быстрее всех», «самый высокий»).
          isComparativeWord(next.word)
        ) {
          continue
        }
        metricUnknown = { words: [next.raw], p: 1, kind: winnerDescriptor.entityKind }
        break
      }
    }
  }
  let unknownEntity =
    slotUnknown ??
    metricUnknown ??
    detectUnknownEntity(question, consumed, KNOWN_WORDS, morph, winnerSourceWords(metric.choice))
  // Незнакомое слово у показателя с видом сущности («сколько скачиваний у
  // superlib», «какая температура в Лондоне») называет вид показателя, а не
  // всегда «место»: отказ говорит «такого пакета / города нет» и подсказывает
  // значения нужного вида.
  if (
    unknownEntity != null &&
    unknownEntity.kind === 'location' &&
    metric.choice !== NOT_MENTIONED
  ) {
    const winnerKind = findMetric(metric.choice)?.entityKind ?? null
    if (winnerKind != null && winnerKind !== 'location') {
      unknownEntity = { ...unknownEntity, kind: winnerKind }
    }
  }
  // «Скачивания python-пакетов»: язык Python — контекст пакетов, а не
  // незнакомый пакет (он не входит в словарь пакетов и не должен давать отказ).
  if (
    unknownEntity != null &&
    metric.choice === 'pypi.downloads' &&
    unknownEntity.words.every((raw) =>
      ['python', 'python?', 'питон', 'пайтон', 'pip', 'install'].includes(
        raw.toLowerCase().replaceAll(/[^a-zа-яё0-9?]/g, ''),
      ),
    )
  ) {
    unknownEntity = null
  }
  // «Осло» — псевдоним источника велосипедов, но для морского ряда это
  // прибрежный город: не неизвестное место, сущность ставится после выбора.
  if (
    unknownEntity != null &&
    metric.choice.startsWith('marine.') &&
    unknownEntity.kind === 'location' &&
    unknownEntity.words.every((raw) => ['осло', 'oslo'].includes(raw.toLowerCase()))
  ) {
    unknownEntity = null
  }
  // Агрегат Всемирного банка («Европейский союз», «Весь мир») — не страна:
  // значение помечено `aggregate` и сущностью не узнаётся — честный отказ.
  // Агрегат Всемирного банка ищется по всему вопросу: слово-код внутри
  // подписи агрегата («Смешанные страны МАР») не узнаётся страной раньше
  // (микро-круг 3).
  const aggregateEntity = detectAggregateEntity(
    question,
    question.tokens.map(() => false),
  )
  const isGreeting =
    question.tokens.length > 0 && question.tokens.every((token) => GREETING_WORDS.has(token.word))
  const maxEvidence = Math.max(
    ...[...evidence.entries()].filter(([id]) => id !== NOT_MENTIONED).map(([, score]) => score),
    0,
  )
  const hasStructure =
    entities.length > 0 ||
    parsed.period != null ||
    scan.hits.length > 0 ||
    scan.rank > 0 ||
    scan.compare > 0 ||
    topic.text != null ||
    applianceIntent
  const outOfScope = {
    p: isGreeting ? 1 : maxEvidence === 0 && !hasStructure && unknownEntity == null ? 0.95 : 0,
    greeting: isGreeting,
  }

  // 8. Сравнение сущностей: слова сравнения («или», «против») подтверждают
  //     пару сущностей одного вида; голая пара («X и Y») — одна рамка.
  let sameKindPair = Object.values(groupedEntities).some(
    (values) => values != null && values.length >= 2,
  )
  let compareP =
    scan.compare > 0 &&
    (scan.hits.length > 0 || sameKindPair || question.tokens.some((t) => t.word === 'где'))
      ? 1
      : 0

  // 9. Неразобранные слова — журнал непонятого (свидетельства не в счёт).
  //     Структурные слова (полярные, превосходные, роды) — служебные: они
  //     разобраны сканами, хоть в consumed не попадают.
  const structuralWords = new Set<string>([
    ...(scan.polar?.words ?? []),
    'лидирует',
    'возглавляет',
    'лидер',
    'лидерствует',
    'топ',
    // Время суток — периодная лексика, не содержание («была ли буря вчера
    // ночью»); «ночью / днём» остаются селекторами суточного min/max.
    'ночью',
    'ночью',
    'утром',
    'утра',
    'днём',
    'вечером',
    'вечера',
  ])
  const rankStems = ['сам', 'лидер', 'перв']
  for (const token of question.tokens) {
    const word = token.word
    if ((word.startsWith('сам') && word.length >= 5) || rankStems.some((s) => word.startsWith(s))) {
      structuralWords.add(word)
    }
  }
  const unexplained: string[] = []
  let unexplainedContent: string[] = []
  const fillerWords: string[] = []
  // Слово объяснено, если оно — содержательное слово ПОБЕДИТЕЛЯ (описание,
  // подпись, единица — хотя бы нечётко). Совпадение с чужим описанием («прогноз»
  // при названном факте) слово не объясняет — это посторонняя тема.
  const explainsWinner = new Map<string, boolean>()
  const isExplainedByWinner = (word: string): boolean => {
    if (metric.choice === NOT_MENTIONED) {
      return false
    }
    const cached = explainsWinner.get(word)
    if (cached != null) {
      return cached
    }
    // «Сколько процентов» у показателя с единицей «%» — слово меры
    // объяснено единицей: «интернет в Эстонии сколько процентов» (blind-7).
    const winnerDescriptor = findMetric(metric.choice)
    const unitExplains =
      (winnerDescriptor?.unit === '%' || changeAsked) && word.startsWith('процент') ? true : null
    const explained = unitExplains ?? matchesMetricWord(metric.choice, word)
    explainsWinner.set(word, explained)
    return explained
  }
  const isStructural = (word: string): boolean =>
    structuralWords.has(word) ||
    GENUS_WORDS.some((entry) => entry.words.some((candidate) => wordMatches(word, candidate))) ||
    SLOT_WORDS.some((entry) => entry.words.some((candidate) => wordMatches(word, candidate)))
  for (const token of question.tokens) {
    if (
      consumed[token.index] ||
      isStopWord(token.word) ||
      isDomainWord(token.word) ||
      GREETING_WORDS.has(token.word) ||
      // «2021-м» после дефиса — окончание года, а не содержательное слово.
      token.word.length <= 1 ||
      aliasTokens.has(token.index) ||
      /^\d+$/.test(token.word) ||
      unexplained.length >= 8
    ) {
      continue
    }
    if (isExplainedByWinner(token.word)) {
      continue
    }
    if (changeAsked && token.word.startsWith('процент')) {
      continue
    }
    // «Скок людей читает Википедию» — люди здесь читатели, а не предмет:
    // просмотры статей и есть число читателей.
    if (
      metric.choice === 'wiki.views' &&
      ['людей', 'человек', 'читателей', 'посетителей'].includes(token.word)
    ) {
      continue
    }
    // «Скачивания python-пакетов» — язык и pip здесь контекст пакетов, а не
    // посторонняя тема; «про Python» остаётся темой ленты (python не словарь).
    if (
      metric.choice === 'pypi.downloads' &&
      ['python', 'питон', 'пайтон', 'pip', 'install'].includes(token.word)
    ) {
      continue
    }
    // «Кто меньше всех грязит воздух выбросами» — «воздух» здесь контекст
    // выбросов CO₂, а не отдельная тема качества воздуха.
    if (
      metric.choice === 'macro.co2_emissions' &&
      ['воздух', 'воздуха', 'воздухе'].includes(token.word) &&
      question.tokens.some((item) => item.word.startsWith('выброс'))
    ) {
      continue
    }
    // «Кто вчера выиграл в футболе» — футбол и есть предмет (итог матча),
    // а не постороннее слово; без названного футбола «выиграл» — неясно.
    if (
      metric.choice === 'sport.matches' &&
      question.tokens.some(
        (item) =>
          item.word.startsWith('футбол') || item.word === 'апл' || item.word.startsWith('премьер'),
      ) &&
      [
        'выиграл',
        'выиграла',
        'выиграли',
        'выиграет',
        'победил',
        'победила',
        'победили',
        'проиграл',
        'проиграла',
        'проиграли',
      ].includes(token.word)
    ) {
      continue
    }
    unexplained.push(token.word)
    if (isStructural(token.word)) {
      continue
    }
    // Морфология (четвёртый круг): неизвестный глагол объясняется контекстом,
    // наречие на -о/-е при названном показателе — тоже; глаголы-связки мира
    // («даёт», «читают») — не содержание. Словарь морфологии (звено 1
    // ADR-012): глагол — никогда не необъяснённое существительное («упал»,
    // «подешевел», «вылилось»), а существительное («нефть», «новость»,
    // «дров») — не глагол, даже на глагольную финаль.
    if (isContextVerb(token.word) || isVerbMorph(morph, token.word) === true) {
      continue
    }
    if (isVerbMorph(morph, token.word) == null && isVerbLike(token.word)) {
      continue
    }
    if (isAdverbLike(token.word) && metric.choice !== NOT_MENTIONED) {
      continue
    }
    if (isFillerWord(token.word)) {
      fillerWords.push(token.word)
    } else {
      unexplainedContent.push(token.word)
    }
  }

  // Прибор и «пора / самое время / когда лучше» — лучшее время углеродоёмкости
  // (класс 7 четвёртого круга): победитель — прогноз свежести; прибор и время
  // объяснены правилом, а не посторонняя тема.
  if (applianceIntent && metric.choice !== 'energy.intensity_forecast') {
    const forecastMetric = findMetric('energy.intensity_forecast')
    if (forecastMetric != null) {
      metric = {
        choice: 'energy.intensity_forecast',
        confidence: round3(CONFIDENCE.strongFloor + 0.25),
        probabilities: [
          { id: 'energy.intensity_forecast', p: metric.probabilities[0]?.p ?? 1 },
          ...metric.probabilities.filter((variant) => variant.id !== 'energy.intensity_forecast'),
        ],
      }
      winnerLevel = 1
      familySwapped = true
    }
  }
  if (applianceIntent) {
    unexplainedContent = unexplainedContent.filter(
      (word) =>
        !APPLIANCE_STEMS.some((stem) => word.startsWith(stem)) &&
        !APPLIANCE_TIME_STEMS.some((stem) => word.startsWith(stem)),
    )
  }

  // Смысловое свидетельство (звено 2 ADR-012): слово, объяснённое только
  // вектором, считается объяснённым лишь на сильном уровне — и только когда
  // сильное свидетельство досталось победителю.
  const semantic = aux.semantic
  if (semantic != null && semantic.level === 1 && semantic.metricId === metric.choice) {
    unexplainedContent = unexplainedContent.filter((word) => !semantic.words.includes(word))
  }

  // Одно необъяснённое слово или не объяснённое победителем время суток —
  // и родственник того же источника, который их объясняет, — это его вариант
  // («днём» → суточный максимум, «ночью» → минимум): победитель
  // переставляется внутри источника (класс 5 третьего круга).
  const timeWord =
    question.tokens.find((token) => ['ночью', 'днём', 'утром', 'вечером'].includes(token.word))
      ?.word ?? null
  const timeNeedsSwap =
    timeWord != null && metric.choice !== NOT_MENTIONED && !isExplainedByWinner(timeWord)
  if (
    (unexplainedContent.length === 1 && !bikePinned) ||
    (timeNeedsSwap && unexplainedContent.length === 0)
  ) {
    const word = unexplainedContent.length === 1 ? (unexplainedContent[0] ?? '') : (timeWord ?? '')
    const winnerDescriptor = findMetric(metric.choice)
    if (winnerDescriptor != null && word.length > 0) {
      const relative = distribution.levels
        .map((row) => ({ row, descriptor: findMetric(row.id) }))
        .filter(
          ({ row, descriptor }) =>
            row.score > 0 &&
            row.level >= 1 &&
            descriptor != null &&
            descriptor.id !== metric.choice &&
            descriptor.sourceId === winnerDescriptor.sourceId &&
            matchesMetricWord(descriptor.id, word),
        )
        .sort((left, right) => right.row.score - left.row.score)[0]
      const winnerScore = distribution.levels.find((row) => row.id === metric.choice)?.score ?? 0
      const candidateDescriptor = relative?.descriptor
      if (
        candidateDescriptor != null &&
        relative?.row != null &&
        relative.row.score >= winnerScore * 0.3
      ) {
        familySwapped = true
        const otherScore = winnerScore
        metric = {
          ...metric,
          choice: candidateDescriptor.id,
          confidence: round3(
            relative.row.level === 1
              ? Math.max(
                  CONFIDENCE.strongFloor,
                  relative.row.score / (relative.row.score + Math.max(otherScore, 0.001)),
                )
              : metric.confidence,
          ),
          probabilities: [
            { id: candidateDescriptor.id, p: metric.probabilities[0]?.p ?? 1 },
            ...metric.probabilities
              .filter((variant) => variant.id !== candidateDescriptor.id)
              .slice(1),
          ],
        }
        unexplainedContent = []
      }
    }
  }

  // Близнецы ВВП (шестой круг): «Рост ВВП» требует слова роста; если рост
  // Евростата выиграл без слова роста, «ВВП Германии» — уровень ВБ. Правило
  // применяется только к показателю роста: «ВВП на душу населения» — другой
  // близнец и не перекидывается.
  if (
    !growthWord &&
    (metric.choice === 'eurostat.gdp_growth' || metric.choice === 'macro.gdp') &&
    findMetric('macro.gdp') != null &&
    question.tokens.some((token) => token.word.startsWith('ввп'))
  ) {
    const macroGdp = findMetric('macro.gdp')
    if (macroGdp != null && matchesMetricWord('macro.gdp', 'ввп')) {
      if (metric.choice !== 'macro.gdp') {
        metric = { ...metric, choice: 'macro.gdp' }
      }
      // Слово «ВВП» без роста — уровень Всемирного банка: ничья уровня и
      // роста снята (иначе «какой ВВП у Германии» — уточнение).
      familySwapped = true
    }
  }

  /** Цепочка замен: спрошено одно действие, показатель умеет другое. */
  const AGGREGATE_CHAINS: Partial<Record<Aggregate, Aggregate[]>> = {
    vs_normal: ['change', 'avg'],
    count: ['sum'],
  }
  // Слабое счётное слово («сколько» без «было/случилось») командует счётом
  // только у счётного ряда; ряду-величине это просьба значения.
  const strongCountWord = scan.hits.some((hit) => hit.aggregate === 'count' && !hit.weak)

  // Запись-рекорд (одиннадцатый круг): «какая статья самая популярная»,
  // «самое мощное землетрясение» — вопрос о записи (название, место, время),
  // а не о величине и не о рейтинге стран.
  const recordNouns: ReadonlyArray<string> = [
    'стать',
    'истори',
    'пост',
    'запис',
    'землетряс',
    'толч',
    'страниц',
    'материал',
  ]
  const recordIntent =
    question.tokens.some((token) => recordNouns.some((stem) => token.word.startsWith(stem))) &&
    (question.tokens.some((token) =>
      ['какая', 'какой', 'какое', 'какую', 'какого', 'каков', 'каково'].includes(token.word),
    ) ||
      question.tokens.some((token) =>
        ['толч', 'тряск'].some((stem) => token.word.startsWith(stem)),
      ) ||
      question.tokens.some((token) => token.word.startsWith('сильнейш'))) &&
    (question.tokens.some((token) => token.word.startsWith('сам') && token.word.length >= 5) ||
      question.tokens.some((token) => token.word.startsWith('сильнейш')) ||
      question.tokens.some(
        (token) =>
          token.word.startsWith('лидир') ||
          token.word === 'чаще' ||
          token.word.startsWith('популярнее'),
      ) ||
      scan.hits.some((hit) => hit.aggregate === 'top'))
  const hasExplicitCompareWord = question.tokens.some((token) =>
    ['сравни', 'сравните', 'сравнить', 'сравнение', 'против'].includes(token.word),
  )
  // «Чего больше — погодных записей или курсов валют» — сравнение объёмов
  // хранилища (meta.records compare), а не курс валют.
  const recordsCompareIntent =
    question.tokens.some((token) => token.word.startsWith('запис')) &&
    question.tokens.some((token) => token.word.startsWith('погодн')) &&
    question.tokens.some((token) => token.word.startsWith('валют') || token.word.startsWith('курс'))
  const mode = (descriptor: NonNullable<ReturnType<typeof findMetric>>): AnswerMode => {
    if (descriptor.id === 'meta.records' && recordsCompareIntent) {
      return 'compare'
    }
    // Запись-рекорд («самая популярная статья», «самое мощное землетрясение») —
    // значение-запись: названием статьи, местом и временем отвечает движок.
    // Но вопрос оси вида каноническим род-словом без названной сущности —
    // ранг, не запись: «в какой стране больше всего землетрясений» — рейтинг
    // стран, не запись и не общая сумма (ров 3, калибровка). Существительное
    // самой записи («какое землетрясение», «какая история») родом вида не
    // считается — это вопрос про запись.
    const genusAxis =
      descriptor.entityKind != null &&
      kindHints.some((hint) => {
        const kind: EntityKind | null = descriptor.entityKind
        if (kind == null) {
          return false
        }
        return hint.kinds.includes(kind) && wordMatches(hint.word, KIND_RANK_NOUN[kind].noun)
      }) &&
      (groupedEntities[descriptor.entityKind] ?? []).length === 0
    if (recordIntent && !genusAxis) {
      return 'value'
    }
    // «Самый сильный толчок / сильнейшая тряска» — запись магнитуды (12 круг).
    const quakeRecord = question.tokens.some((token) =>
      ['толч', 'тряск'].some((stem) => token.word.startsWith(stem)),
    )
    if (
      quakeRecord &&
      question.tokens.some(
        (token) =>
          token.word.startsWith('сам') ||
          token.word.startsWith('сильнейш') ||
          token.word.startsWith('мощнейш'),
      )
    ) {
      return 'value'
    }
    // «Когда … пик / сильнее всего / больше всего» — значение и время момента,
    // не рейтинг стран (12 круг). «В каком городе пик температуры выше всего» —
    // рейтинг городов: слово «пик» в названии показателя не делает вопрос моментом.
    if (
      scan.rank > 0 &&
      (scan.when ||
        question.tokens.some(
          (token) => token.word.startsWith('пришёлся') || token.word.startsWith('пришлся'),
        ))
    ) {
      return 'value'
    }
    // Сравнительная степень + пара сущностей одного вида. Показатели, у
    // которых сравнение — собственное действие (валюты, топливо: supports
    // compare), отвечают сравнением. У остальных владелец решил 16.12 (ADR-018):
    // «где теплее» — вопрос о победителе, ответ — ранг по максимуму за окно,
    // а не значения пары.
    // «Где чаще трясёт: в Японии или в Чили» — рейтинг стран по числу
    // событий, не сравнение значений пары (ADR-018).
    if (sameKindPair && descriptor.id === 'geo.quakes') {
      const quakeFrequency = question.tokens.some((token) => token.word === 'чаще')
      const explicitPeriod = question.tokens.some(
        (token) =>
          token.word.startsWith('недел') ||
          token.word === 'дней' ||
          token.word.startsWith('месяц') ||
          token.word.startsWith('год'),
      )
      if (quakeFrequency && !explicitPeriod) {
        return 'rank'
      }
    }
    if (sameKindPair && question.tokens.some((token) => isComparativeWord(token.word))) {
      // Собственное сравнение-действие — только валюты, топливо, рекорды
      // (ADR-018); у остальных пар «где теплее» — победитель рангом.
      const compareAction =
        descriptor.entityKind === 'currency' ||
        descriptor.entityKind === 'fuel' ||
        descriptor.id === 'meta.records' ||
        descriptor.id === 'owid.internet_users' ||
        descriptor.id === 'owid.renewables_share' ||
        (descriptor.id === 'eurostat.electricity_price' &&
          question.tokens.some((token) => token.word.startsWith('домашн') || token.word === 'дом'))
      // «Где праздников больше — в Беларуси или в Польше»: количественная
      // пара счётного ряда — сравнение двух значений, а не рейтинг.
      const quantityPair =
        kindHints.length === 0 &&
        question.tokens.some((token) => token.word === 'больше' || token.word === 'меньше') &&
        descriptor.kind === 'series' &&
        (isCountMetric(descriptor) || descriptor.defaultAggregate === 'count')
      if (quantityPair) {
        return 'compare'
      }
      return compareAction ? 'compare' : 'rank'
    }
    // Слова рода обязательны для ранжирования: «какая валюта…», «у кого…» —
    // либо подсказка вида совпала с показателем, либо сущности уже названы.
    // Ровно одна названная сущность вида — это рамка-значение, не рейтинг
    // (одиннадцатый круг): «самая популярная статья английской Википедии».
    const genusMismatch =
      kindHints.length > 0 &&
      kindHints.every((hint) => !hint.kinds.includes(descriptor.entityKind ?? 'topic'))
    if (scan.rank > 0 && descriptor.entityKind != null && !genusMismatch) {
      const namedOfKind = (groupedEntities[descriptor.entityKind] ?? []).length
      if (namedOfKind !== 1) {
        return 'rank'
      }
    }
    // Изменение пары валют с направлением — значение динамики, не сравнение.
    if (
      scan.hits.some((hit) => hit.aggregate === 'change') &&
      scan.direction != null &&
      sameKindPair
    ) {
      return 'value'
    }
    if (compareP > 0 && sameKindPair) {
      return 'compare'
    }
    // Две сущности одного вида без слов сравнения — одна рамка с обеими
    // сущностями («температура в Риге и в Варшаве» — 16-й круг), не сравнение.
    // Сравнение без сущностей («сравни курсы валют») — там, где умеется.
    // Пара валют без слов сравнения — курс/действие вопроса, не сравнение.
    if (
      compareP > 0 &&
      descriptor.supports.includes('compare') &&
      !(sameKindPair && descriptor.entityKind === 'currency' && compareP === 0)
    ) {
      // «Или» без пары («выросло или упало») — не сравнение сущностей;
      // сравнение без пары допустимо по явному слову («сравни курсы валют»).
      if (sameKindPair || hasExplicitCompareWord) {
        return 'compare'
      }
    }
    if (
      scan.direction != null &&
      descriptor.entityKind != null &&
      (groupedEntities[descriptor.entityKind] ?? []).length === 0
    ) {
      // «какие валюты подешевели» — список сущностей без явного перечня.
      return 'rank'
    }
    return 'value'
  }

  const resolveAggregate = (
    descriptor: NonNullable<ReturnType<typeof findMetric>>,
  ): AggregateDecision => {
    if (descriptor.id === 'meta.records' && recordsCompareIntent) {
      return { choice: 'compare', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    if (descriptor.id === 'meta.insights') {
      return { choice: 'count', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    const supports = (aggregate: Aggregate): boolean =>
      descriptor.custom != null || descriptor.supports.includes(aggregate)
    // «Порывы до скольки завтра» — верхняя граница порывов (максимум), слово
    // «до скольки» здесь не про минимум (минимум поддержан, но смысл обратный).
    if (
      descriptor.id === 'forecast.wind_gusts' &&
      scan.hits.some((hit) => hit.aggregate === 'min') &&
      supports('max')
    ) {
      return { choice: 'max', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    // «Минимум пика тепла / минимум максимума температуры» — минимум по
    // суточному максимуму (12 круг), старше остальных слов действия.
    if (minMaxQuestion && (supports('min') || supports('max'))) {
      // «Минимум пика тепла» — минимум; «максимум минимума температуры» —
      // максимум (16-й круг): порядок слов решает, первое — действие.
      const firstMin = question.tokens.findIndex(
        (token) =>
          wordMatches(token.word, 'минимум') ||
          wordMatches(token.word, 'минимальн') ||
          token.word.startsWith('ночн'),
      )
      const firstMax = question.tokens.findIndex(
        (token) =>
          wordMatches(token.word, 'максимум') ||
          wordMatches(token.word, 'максимальн') ||
          wordMatches(token.word, 'пик'),
      )
      const outerIsMin = firstMin >= 0 && (firstMax < 0 || firstMin < firstMax)
      const target = outerIsMin ? 'min' : 'max'
      if (supports(target)) {
        return { choice: target, confidence: WEIGHTS.aggregateExplicit, explicit: true }
      }
    }
    // Запись-рекорд — раньше полярности и ранжирования: «самое мощное
    // землетрясение» — запись (место, магнитуда, время), не максимум.
    if (recordIntent && supports('top')) {
      return { choice: 'top', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    // «Самый сильный толчок / сильнейшая тряска» — запись магнитуды топ
    // (12 круг), дубль проверки для магнитуды.
    const quakeRecord =
      question.tokens.some((token) =>
        ['толч', 'тряск'].some((stem) => token.word.startsWith(stem)),
      ) &&
      question.tokens.some(
        (token) =>
          token.word.startsWith('сам') ||
          token.word.startsWith('сильнейш') ||
          token.word.startsWith('мощнейш'),
      )
    if (quakeRecord && descriptor.id === 'geo.magnitude' && supports('top')) {
      return { choice: 'top', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    // «В среднем» — разговорное уточнение у показателей, чья величина сама
    // средняя по природе (продолжительность жизни, доли, охваты): «сколько
    // лет в среднем живут» — свежайшее значение, не среднее по окну (ров 3).
    const avgWord = question.tokens.some((token) => wordMatches(token.word, 'средн'))
    const comparedWithAverage =
      question.tokens.some(
        (token) => token.word === 'сравнению' || token.word.startsWith('сравнен'),
      ) && avgWord
    if (comparedWithAverage && supports('change')) {
      // «По сравнению со средним / недельным средним» — изменение
      // относительно базы, не среднее по окну (меняется и период: «сейчас»
      // у изменения — окно недели).
      return { choice: 'change', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    const averageByNature =
      (descriptor as { granularity?: string }).granularity === 'year' &&
      /(продолж|доля|уровень|средняя|индекс|охват|пользовател|на душу)/.test(
        descriptor.label.toLowerCase(),
      )
    // Явное «в среднем» у обычного ряда старше полярности в рейтинге:
    // «где за неделю было в среднем теплее всего» — рейтинг средних, а не
    // экстремумов (калибровка 16.12, blind-4 X015, blind-5 W002).
    const avgExplicit = avgWord && supports('avg') && !averageByNature
    // Теплее/холоднее за многодневное окно в рейтинге — средняя температура
    // окна: «в каком городе за неделю было теплее всего» (blind-5 W002).
    // Multi-day ranking weather: for «теплее/холоднее» over a period take the
    // window average; «жарче всего» ranks by daily maximum (the phrase below).
    const heatCompare = question.tokens.some((token) =>
      ['теплее', 'холоднее', 'прохладнее'].includes(token.word),
    )
    const rankedHeatAvg =
      heatCompare &&
      supports('avg') &&
      mode(descriptor) === 'rank' &&
      namedPeriod != null &&
      namedPeriod.kind === 'lastDays' &&
      (namedPeriod.days ?? 0) > 1
    if (rankedHeatAvg) {
      return { choice: 'avg', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    // Полярность + ранжирование («какая страна самая большая», «когда было
    // хуже всего») — максимум или минимум, старше слов действия. Исключение —
    // будущее время с «когда» («когда будет самым чистым»): это лучшее время.
    if (scan.polar != null && scan.rank > 0 && !avgExplicit) {
      // «Когда лучше запустить стирку, чтобы электричество чище» — лучшее
      // время, если превосходной степени «всего/всех» нет (калибровка 16.12,
      // blind-3 P044: min вместо best_time из-за слова «лучше»).
      const rangeSuperlative = question.tokens.some(
        (token) => token.word === 'всего' || token.word === 'всех',
      )
      if (scan.when && scan.whenVerb && !rangeSuperlative && supports('best_time')) {
        return { choice: 'best_time', confidence: WEIGHTS.aggregateExplicit, explicit: true }
      }
      const futureIntent =
        periodSide === 'future' ||
        question.tokens.some(
          (token) =>
            token.word === 'будет' ||
            token.word === 'будут' ||
            token.word.startsWith('ожидается') ||
            token.word.startsWith('прогноз'),
        )
      if (scan.when && futureIntent && descriptor.supports.includes('best_time')) {
        return { choice: 'best_time', confidence: WEIGHTS.aggregateExplicit, explicit: true }
      }
      const target = polarAggregate(scan.polar.side, descriptor.worse)
      if (supports(target)) {
        return { choice: target, confidence: WEIGHTS.aggregateExplicit, explicit: true }
      }
    }
    if (scan.rank > 0 && scan.direction != null) {
      // Рейтинг по изменению: «какие валюты подешевели сильнее всех».
      const asked = [...new Set(scan.hits.map((hit) => hit.aggregate))].sort(
        (left, right) => priorityOf(left) - priorityOf(right),
      )
      if (asked.includes('change') && supports('change')) {
        return { choice: 'change', confidence: WEIGHTS.aggregateExplicit, explicit: true }
      }
    }
    const peakWhenWord = question.tokens.some(
      (token) =>
        token.word === 'пик' ||
        token.word.startsWith('пришелся') ||
        token.word.startsWith('пришлся') ||
        token.word.startsWith('максимум'),
    )
    if (
      scan.when &&
      scan.rank === 0 &&
      (scan.polar != null || scan.whenVerb) &&
      !peakWhenWord &&
      descriptor.supports.includes('best_time')
    ) {
      // «когда в Британии будет чище», «когда лучше поехать» — лучшее время;
      // «когда пришёлся пик» — максимум (16-й круг), не лучшее время.
      return { choice: 'best_time', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    if (applianceIntent && descriptor.supports.includes('best_time')) {
      // «пора включить посудомойку» — лучшее время для чистого электричества.
      return { choice: 'best_time', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    // Соглашения стенда по действиям (16-й круг): среднее по слову «в среднем»,
    // значение дня на выходных и одиночных днях прогноза, «каково значение /
    // уровень» — среднее, голый дождь архива — последнее значение.
    const explicitAction = scan.hits.length > 0
    if (avgExplicit) {
      // «В среднем» старше канона ряда, пиковых слов и записи: «пик тепла …
      // в среднем», «популярность … в среднем» — среднее.
      return { choice: 'avg', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    if (descriptor.id === 'geo.nearest' && supports('top')) {
      // «Насколько близко трясло» — расстояние до ближайшего, запись-топ.
      return { choice: 'top', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    const forecastWindowMetric = [
      'forecast.temperature',
      'forecast.temperature_max',
      'forecast.temperature_min',
      'forecast.wind_gusts',
      'forecast.uv_index',
      'forecast.precipitation_sum',
      'forecast.precipitation_probability',
    ].includes(descriptor.id)
    if (['forecast.sunrise', 'forecast.sunset'].includes(descriptor.id) && supports('last')) {
      // Восход и закат — время события: у ряда одно значение в день (16-й круг).
      return { choice: 'last', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    if (
      ['geo.quakes', 'hn.stories', 'hn.comments'].includes(descriptor.id) &&
      supports('max') &&
      question.tokens.some(
        (token) =>
          token.word === 'максимум' || token.word === 'пик' || token.word.startsWith('максимальн'),
      ) &&
      scan.rank === 0 &&
      !question.tokens.some((token) => token.word === 'где')
    ) {
      // «Максимум тредов / пик комментов» — суточный максимум счётного ряда;
      // «где больше всего …» остаётся рейтингом счёта (восьмой круг).
      return { choice: 'max', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    if (forecastWindowMetric && namedPeriod != null && !recordIntent) {
      const changeIntent =
        scan.hits.some((hit) => hit.aggregate === 'change') ||
        scan.direction != null ||
        question.tokens.some(
          (token) => token.word.startsWith('потепл') || token.word.startsWith('похолод'),
        )
      const nightWord =
        !changeIntent &&
        question.tokens.some(
          (token) =>
            token.word.startsWith('ноч') ||
            token.word.startsWith('мороз') ||
            token.word.startsWith('заморозк'),
        )
      const heatWord =
        !changeIntent &&
        (question.tokens.some(
          (token) =>
            // «Жара» — дневной пик; «тепло будет?» — среднее за день
            // (калибровка 16.12, blind-2 P078/N014: max вместо avg).
            token.word.startsWith('жар') && !token.word.startsWith('потепл'),
        ) ||
          // «Пик тепла» — прежний максимум: слово «пик» задаёт вершину.
          // Пара городов («где завтра теплее — в Праге или в Вене») — суточный
          // максимум пары (калибровка 16.12, blind-5 W016).
          (question.tokens.some((token) => token.word.startsWith('тепл')) &&
            (sameKindPair ||
              question.tokens.some(
                (token) => token.word === 'пик' || token.word.startsWith('максимальн'),
              ))))
      if (nightWord && supports('min')) {
        // «Ночной холод на ближайшие N дней» — минимум суточного минимума.
        return { choice: 'min', confidence: WEIGHTS.aggregateExplicit, explicit: true }
      }
      if (heatWord && supports('max')) {
        // «Дневная жара на ближайшие N дней» — максимум суточного максимума.
        return { choice: 'max', confidence: WEIGHTS.aggregateExplicit, explicit: true }
      }
    }
    // «Как холодно было вчера ночью» — минимум наблюдений, не среднее:
    // ночной холод — нижняя отметка (калибровка 16.12: avg вместо min).
    // Нужен прошлый период или слово «ночью»: «щас холодно в Варшаве» —
    // текущее значение, не минимум (калибровка 16.12, LEAD A14).
    const hasNightWord = question.tokens.some(
      (token) => token.word.startsWith('ноч') || token.word.startsWith('полноч'),
    )
    if (
      descriptor.id === 'weather.temperature' &&
      supports('min') &&
      (hasNightWord ||
        (namedPeriod != null && namedPeriod.kind !== 'now' && periodSide !== 'future')) &&
      !scan.hits.some((hit) => hit.aggregate === 'change') &&
      question.tokens.some(
        (token) =>
          token.word.startsWith('холод') ||
          token.word.startsWith('мороз') ||
          token.word.startsWith('заморозк'),
      )
    ) {
      return { choice: 'min', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    if (
      descriptor.id === 'energy.intensity' &&
      supports('best_time') &&
      question.tokens.some((token) => token.word.startsWith('углерод')) &&
      question.tokens.some((token) => token.word.startsWith('лучш')) &&
      !question.tokens.some(
        (token) =>
          token.word === 'пик' ||
          token.word.startsWith('максимум') ||
          token.word.startsWith('пришелся') ||
          token.word.startsWith('пришлся'),
      )
    ) {
      // «Когда углеродоёмкость лучше / лучшее время» — лучшее время; голая
      // углеродоёмкость — уровень ряда (16-й круг).
      return { choice: 'best_time', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    const strongActionHits = scan.hits.some(
      (hit) =>
        ['max', 'min', 'sum', 'count', 'change', 'top', 'compare', 'best_time'].includes(
          hit.aggregate,
        ) &&
        // Слово действия из описания самого победителя («порывы» у порывов
        // ветра) — не явное действие: «каков уровень порывов» — среднее.
        !matchesMetricWord(descriptor.id, question.tokens[hit.index]?.word ?? ''),
    )
    const levelWord = question.tokens.some(
      (token) =>
        token.word.startsWith('уровн') ||
        token.word.startsWith('значени') ||
        token.word.startsWith('показател'),
    )
    if (!strongActionHits && levelWord && supports('avg')) {
      // «Каково значение / каков уровень / какой показатель» — среднее за
      // названный период, включая «сейчас» (16-й круг); явные действия
      // (максимум, сумма, изменение) сильнее слова уровня.
      return { choice: 'avg', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    if (
      descriptor.id === 'macro.population' &&
      supports('change') &&
      question.tokens.some((token) => wordMatches(token.word, 'измен'))
    ) {
      // «Изменение численности населения» — динамика (слово из подписи ряда).
      return { choice: 'change', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    if (
      descriptor.id === 'forecast.temperature' &&
      namedPeriod != null &&
      ['dayAfterTomorrow', 'weekday'].includes(namedPeriod.kind) &&
      !explicitAction &&
      supports('last')
    ) {
      // Почасовая температура на отдельный день вне окна — значение дня
      // («на послезавтра», «в среду»); сегодня/завтра/выходные — среднее
      // по новому корпусу (16-й круг).
      return { choice: 'last', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    // Суммируемый ряд с периодом и без слов действия — сумма, не среднее
    // («просмотры википедии за 10 дней») (12 круг).
    const hasActionWord =
      scan.hits.length > 0 ||
      becameMore ||
      question.tokens.some(
        (token) =>
          wordMatches(token.word, 'средн') ||
          wordMatches(token.word, 'сколько') ||
          wordMatches(token.word, 'измен'),
      )
    const earlyMultiDay =
      namedPeriod != null &&
      ['lastDays', 'month', 'year'].includes(namedPeriod.kind) &&
      descriptor.accumulate === true &&
      descriptor.supports.includes('sum')
    if (earlyMultiDay && !hasActionWord) {
      return { choice: 'sum', confidence: WEIGHTS.aggregateDefault, explicit: false }
    }
    // Целый календарный день у почасового суммируемого ряда — сумма часов,
    // не последний час: «сколько осадков выпало вчера» (замер значений 16.12
    // дал 0 вместо 0,7 мм). Явное действие (максимум, среднее, изменение)
    // сильнее суммы; слабое «сколько» действием не считается. Суточные ряды
    // (просмотры Википедии) своей конвенцией счёта не затронуты.
    const wholeDayPeriod =
      namedPeriod != null && (namedPeriod.kind === 'yesterday' || namedPeriod.kind === 'today')
    const onlyWeakCount =
      scan.hits.length > 0 && scan.hits.every((hit) => hit.aggregate === 'count' && hit.weak)
    if (
      wholeDayPeriod &&
      descriptor.granularity === 'hour' &&
      descriptor.accumulate === true &&
      descriptor.supports.includes('sum') &&
      (scan.hits.length === 0 || onlyWeakCount)
    ) {
      return { choice: 'sum', confidence: WEIGHTS.aggregateDefault, explicit: false }
    }
    const distinct = scan.hits
      // Слово действия, входящее в описание-вариант победителя («рост цен» у
      // инфляции), описывает показатель, а не задаёт действие. Исключение —
      // изменение с направлением («валюты подешевели») и противоположные
      // слова изменения («теплеет или холодает», «чище или грязнее»), даже
      // когда слово — из описания победителя (микро-круг 2).
      .filter(
        (hit) =>
          (hit.aggregate === 'change' && scan.direction != null && supports('change')) ||
          !matchesMetricWord(descriptor.id, question.tokens[hit.index]?.word ?? '') ||
          (AGGREGATE_CHAINS[hit.aggregate] ?? []).length > 0 ||
          hit.aggregate === descriptor.defaultAggregate ||
          hit.aggregate === 'compare',
      )
      .map((hit) => hit.aggregate)
      .sort((left, right) => priorityOf(left) - priorityOf(right))
    // Слабое счётное слово («сколько» без «было/случилось») командует счётом
    // только у счётного ряда; ряду-величине это просьба значения.
    const strongCount =
      isCountMetric(descriptor) ||
      strongCountWord ||
      question.tokens.some(
        (token) =>
          wordMatches(token.word, 'количество') ||
          wordMatches(token.word, 'числ') ||
          wordMatches(token.word, 'случилось') ||
          wordMatches(token.word, 'произошло') ||
          wordMatches(token.word, 'появилось'),
      )
    const effective = [...new Set(distinct)].filter(
      (aggregate) =>
        (aggregate !== 'count' || strongCount) &&
        // «В среднем» у показателя-среднего — разговорное слово, не действие
        // (см. averageByNature выше): «сколько лет в среднем живут».
        (aggregate !== 'avg' || !averageByNature),
    )
    // Две валюты и слово изменения («фунт подешевел к евро») — изменение пары
    // с направлением, а не сравнение уровней.
    if (
      sameKindPair &&
      descriptor.entityKind === 'currency' &&
      scan.direction != null &&
      effective.includes('change') &&
      supports('change')
    ) {
      return { choice: 'change', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    // «Больше всего / меньше всего», «на первом месте» по величине
    // с сущностями-рангами (классы 3 и 5): «где больше всего населения» —
    // максимум по странам. «Топ/самая запись» (чистое слово top) и темы/проекты
    // — запись-рекорд (top), максимумом не становится.
    const topHit = scan.hits.find((hit) => hit.aggregate === 'top')
    const valueTop = topHit != null && !topHit.pure
    const rankPhrase = scan.rank > 0 || question.tokens.some((token) => token.word === 'где')
    const entityRanked =
      descriptor.entityKind != null &&
      descriptor.entityKind !== 'topic' &&
      descriptor.entityKind !== 'project'
    // «Где за неделю было больше всего землетрясений» — счёт событий по
    // странам (восьмой круг): рейтинг по названной величине.
    if (rankPhrase && valueTop && entityRanked && isCountMetric(descriptor) && supports('count')) {
      return { choice: 'count', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    if (rankPhrase && valueTop && entityRanked && effective.includes('top') && supports('max')) {
      return { choice: 'max', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    // «Стало больше или меньше, чем было» — противоположные слова изменения
    // сами назначают динамику (восьмой круг), без слова «изменение».
    // «Теплеет или холодает», «чище или грязнее» — то же, даже когда слова
    // входят в описание победителя (микро-круг 2).
    const opposite = hasOppositeDirections(question)
    if (
      opposite.up &&
      opposite.down &&
      descriptor.kind === 'series' &&
      supports('change') &&
      !effective.includes('change')
    ) {
      return { choice: 'change', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    // «Стало ли велосипедов больше за неделю» — «стало» и «больше» не рядом,
    // но вместе это вопрос об изменении (11 круг), а не среднее за период.
    // «Стало ли теплее / холоднее» — то же изменение температуры (микро-круг).
    const becameWord = question.tokens.some((token) =>
      ['стал', 'стало', 'стала', 'стали'].includes(token.word),
    )
    const moreLessWord =
      question.tokens.some((token) => token.word === 'больше' || token.word === 'меньше') ||
      question.tokens.some((token) =>
        ['теплее', 'холоднее', 'жарче', 'прохладнее', 'грязнее', 'чище'].includes(token.word),
      )
    if (
      becameWord &&
      moreLessWord &&
      descriptor.kind === 'series' &&
      !effective.includes('change')
    ) {
      if (supports('change')) {
        return { choice: 'change', confidence: WEIGHTS.aggregateExplicit, explicit: true }
      }
      // «Стало ли больше землетрясений» — счёт событий, а не величина:
      // счётному ряду без изменения — счёт (микро-круг).
      if (isCountMetric(descriptor) && supports('count')) {
        return { choice: 'count', confidence: WEIGHTS.aggregateExplicit, explicit: true }
      }
    }
    // «Теплеет или холодает», «чище или грязнее» — изменение по победителю,
    // даже если supports его не декларирует (микро-круг 2). Нужны оба слова
    // направления: «чище — в Вильнюсе или в Риге» — сравнение двух городов,
    // а не спор о направлении (калибровка 16.12 дала change вместо значения).
    const directionTokens = question.tokens.filter((token) =>
      ['теплеет', 'холодает', 'чище', 'грязнее', 'потеплело', 'похолодало'].some((stem) =>
        token.word.startsWith(stem),
      ),
    )
    const eitherOr =
      question.tokens.some((token) => token.word === 'или') && directionTokens.length >= 2
    if (eitherOr && descriptor.kind === 'series' && !effective.includes('change')) {
      return { choice: 'change', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    // «Возглавляет / лидирует» по величине с сущностями-рангами — максимум
    // по виду (класс 5 четвёртого круга), не счёт и не отказ.
    const leadershipWord = question.tokens.some(
      (token) => token.word === 'возглавляет' || token.word === 'лидирует',
    )
    if (rankPhrase && leadershipWord && entityRanked && supports('max')) {
      return { choice: 'max', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    // Сравнение: слова сравнения или две сущности, если показатель умеет.
    // Стоит раньше слов действия: «где записей больше» — это сравнение.
    // Пара валют без слов сравнения — не сравнение уровней: «средний курс
    // иены к евро» — среднее за период (восьмой круг).
    if (
      compareP > 0 &&
      supports('compare') &&
      mode(descriptor) === 'compare' &&
      !(sameKindPair && descriptor.entityKind === 'currency' && compareP === 0)
    ) {
      // «Или» без пары («выросло или упало») — изменение, не сравнение
      // сущностей; без пары сравнение допустимо по явному слову («сравни …»).
      if (sameKindPair || hasExplicitCompareWord) {
        return { choice: 'compare', confidence: WEIGHTS.aggregateExplicit, explicit: true }
      }
    }
    // Рейтинг ряда-накопления («какой раздел Википедии читают больше всех»)
    // — счёт окна, не пик одного дня: описатель объявляет accumulate, код
    // общий для любого нового домена (ADR-015). Названная сущность вида
    // («статьи английской Википедии») — запись-рекорд, не трогаем.
    if (
      descriptor.accumulate === true &&
      rankPhrase &&
      descriptor.entityKind != null &&
      (groupedEntities[descriptor.entityKind] ?? []).length === 0 &&
      effective[0] === 'max' &&
      supports('count')
    ) {
      return { choice: 'count', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    // «Какая новость вышла последней» — верхняя строка записей: список
    // records отсортирован от свежих к старым, слово «последн» без слов
    // действия и без периода берёт голову (домены ADR-015). Слово периода
    // («за последние 7 дней», «за последний день») правилом не считается:
    // следом — число или единица длительности.
    const DURATION_STEMS = ['ден', 'дн', 'сут', 'недел', 'месяц', 'год', 'полгод', 'час']
    const latestWord = question.tokens.some((token, index) => {
      if (!token.word.startsWith('последн')) {
        return false
      }
      const next = question.tokens[index + 1]?.word ?? ''
      return !/^\d+$/.test(next) && !DURATION_STEMS.some((stem) => next.startsWith(stem))
    })
    if (latestWord && effective.length === 0) {
      // Свежайшее значение — ряд с last (магнитуда, числовые показатели):
      // ADR-018, «в последний раз / последнее» — last, не запись-голова (у
      // магнитуды голова списка — сильнейшее, а не последнее). Записи без
      // last (ленты новостей) и множественное «последние семь дней» (число
      // прописью не цифра) остаются при прежнем `top`.
      const latestSingular = question.tokens.some((token) =>
        /^последн(ий|ее|яя|юю|ей|его|ем)$/.test(token.word),
      )
      if (latestSingular && supports('last')) {
        return { choice: 'last', confidence: WEIGHTS.aggregateExplicit, explicit: true }
      }
      if (descriptor.records != null && supports('top')) {
        return { choice: 'top', confidence: WEIGHTS.aggregateExplicit, explicit: true }
      }
    }
    // «Самый результативный матч» — запись: превосходная степень без слова
    // действия над рядом с записями отвечает головой списка — названием и
    // величиной, как «самая популярная статья» у Википедии (домены ADR-015).
    if (scan.rank > 0 && descriptor.records != null && supports('top') && effective.length === 0) {
      return { choice: 'top', confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    if (effective[0] != null) {
      const asked = effective[0]
      if (supports(asked)) {
        return { choice: asked, confidence: WEIGHTS.aggregateExplicit, explicit: true }
      }
      // «Теплеет или холодает», «растут или снижаются» — выбор двух
      // противоположных слов изменения: рамка — изменение по ряду (движок
      // считает change по числовой колонке), даже если supports не декларирует.
      const oppositeLater = hasOppositeDirections(question)
      if (
        asked === 'change' &&
        !supports('change') &&
        oppositeLater.up &&
        oppositeLater.down &&
        descriptor.kind === 'series'
      ) {
        return { choice: 'change', confidence: WEIGHTS.aggregateDefault, explicit: false }
      }
      // Цепочка замен: «относительно обычного» → «изменение» → «среднее»;
      // «сколько было» на ряде-сумме → сумма; у годового/месячного ряда-величины
      // «сколько инфляция была в 2023 году» — значение за период (last).
      for (const substitute of AGGREGATE_CHAINS[asked] ?? []) {
        if (supports(substitute)) {
          return { choice: substitute, confidence: WEIGHTS.aggregateExplicit, explicit: true }
        }
      }
      if (
        asked === 'count' &&
        (namedPeriod?.kind === 'year' || namedPeriod?.kind === 'month') &&
        descriptor.kind === 'series' &&
        descriptor.supports.includes('last')
      ) {
        return { choice: 'last', confidence: WEIGHTS.aggregateExplicit, explicit: true }
      }
      return { choice: asked, confidence: WEIGHTS.aggregateExplicit, explicit: true }
    }
    if (
      isCountMetric(descriptor) &&
      namedPeriod != null &&
      namedPeriod.kind !== 'now' &&
      descriptor.supports.includes('count')
    ) {
      return { choice: 'count', confidence: WEIGHTS.aggregateDefault, explicit: false }
    }
    // Период «сейчас» — последнее значение показателя: голый вопрос и «на
    // текущий момент» читаются как «сколько сейчас», не среднее за историю.
    if (namedPeriod?.kind === 'now' && descriptor.supports.includes('last')) {
      return { choice: 'last', confidence: WEIGHTS.aggregateDefault, explicit: false }
    }
    // «За последний месяц» (единственное «последн…» в окне) без явного
    // действия вопроса — свежайшее значение, не среднее за окно (ADR-018,
    // решение владельца 16.12). Явное «сколько / в среднем / самый…» старше:
    // effective тогда не пуст; счётное слово «сколько» проверяется отдельно —
    // счётным рядам («сколько просмотров за последний день») остаётся счёт.
    // Множественное «за последние 7 дней» — окно, не эта ветка.
    if (
      effective.length === 0 &&
      !scan.hits.some((hit) => hit.aggregate === 'count') &&
      supports('last') &&
      question.tokens.some((token) => /^последн(ий|ее|яя|юю|ей|его|ем)$/.test(token.word))
    ) {
      return { choice: 'last', confidence: WEIGHTS.aggregateDefault, explicit: false }
    }
    // Действие по умолчанию зависит от периода: назван период в несколько
    // дней, месяц или год — ряду-величине среднее (сумме сумма, счётному
    // счёт, магнитуде сильнейший); «сейчас» и «сегодня» — по умолчанию.
    const multiDay =
      namedPeriod != null &&
      (namedPeriod.kind === 'lastDays' ||
        namedPeriod.kind === 'nextDays' ||
        namedPeriod.kind === 'month' ||
        namedPeriod.kind === 'year')
    if (multiDay && descriptor.kind === 'series') {
      const isCount =
        descriptor.series?.value === '1' || /\bcount\s*\(/i.test(descriptor.series?.value ?? '')
      if (isCount && descriptor.supports.includes('count')) {
        return { choice: 'count', confidence: WEIGHTS.aggregateDefault, explicit: false }
      }
      // Ряды-накопления без слова действия за период — сумма, не среднее
      // («просмотры за 10 дней», «осадки в ноябре») (12 круг; ADR-015).
      if (descriptor.accumulate === true && descriptor.supports.includes('sum')) {
        return { choice: 'sum', confidence: WEIGHTS.aggregateDefault, explicit: false }
      }
      // «Сколько осадков / просмотров было за период» — сумма ряда-накопления
      // (класс «значение, а не счёт»): движок считает SUM по ряду.
      if (
        scan.hits.some((hit) => hit.aggregate === 'count' && hit.weak) &&
        descriptor.accumulate === true
      ) {
        return { choice: 'sum', confidence: WEIGHTS.aggregateDefault, explicit: false }
      }
      if (descriptor.defaultAggregate === 'sum' && descriptor.supports.includes('sum')) {
        return { choice: 'sum', confidence: WEIGHTS.aggregateDefault, explicit: false }
      }
      if (
        descriptor.defaultAggregate === 'max' &&
        descriptor.worse != null &&
        descriptor.supports.includes('max')
      ) {
        return { choice: 'max', confidence: WEIGHTS.aggregateDefault, explicit: false }
      }
      if (descriptor.supports.includes('avg')) {
        return { choice: 'avg', confidence: WEIGHTS.aggregateDefault, explicit: false }
      }
    }
    return {
      choice: descriptor.defaultAggregate,
      confidence: WEIGHTS.aggregateDefault,
      explicit: false,
    }
  }

  const buildFrame = (descriptor: NonNullable<ReturnType<typeof findMetric>>): Frame => {
    const aggregate = resolveAggregate(descriptor)
    const frameMode = mode(descriptor)
    const isForecast = descriptor.horizonDays != null || descriptor.id.includes('forecast')
    const hasTodayWord = question.tokens.some(
      (token) => token.word === 'сегодня' || token.word.startsWith('сегодняшн'),
    )
    // Голый вопрос без периода и оконного действия (среднее, максимум,
    // изменение): «температура в Минске» — «сейчас», последнее значение.
    // Оконное действие без периода — окно описателя (изменение, лучшее время,
    // среднее). Прогнозный без периода — завтра, как человек спрашивает
    // «погода будет?»; с «сегодня» — сегодня.
    const windowingAction =
      aggregate.explicit &&
      ['avg', 'max', 'min', 'sum', 'change', 'vs_normal', 'best_time', 'compare', 'top'].includes(
        aggregate.choice,
      )
    const bare =
      namedPeriod == null &&
      descriptor.bareWindow !== true &&
      !windowingAction &&
      // Рейтинг по счёту/сумме («какой раздел Википедии читают больше всех»)
      // — окно описателя, не «сейчас»: мгновение не накапливает просмотры
      // (калибровка 16.12, blind-3 R019).
      !(
        frameMode === 'rank' &&
        aggregate.explicit &&
        ['count', 'sum'].includes(aggregate.choice)
      ) &&
      (aggregate.choice === descriptor.defaultAggregate ||
        descriptor.supports.includes(aggregate.choice))
    let period = namedPeriod ?? descriptor.defaultPeriod
    let choice = aggregate.choice
    if (bare) {
      if (isForecast) {
        // Прогнозный голый — завтра (или сегодня); действие — по умолчанию
        // описателя (минимум/максимум/среднее — как подпись говорит).
        period = hasTodayWord ? { kind: 'today' } : { kind: 'tomorrow' }
      } else {
        period = { kind: 'now' }
        if (descriptor.supports.includes('last')) {
          choice = 'last'
        }
      }
    } else {
      // Лучшее время при «сейчас» — сегодня; изменение на «сейчас» — окно 7 дней.
      // Период решения синхронен: рамка отвечает «сегодня» — и решение
      // обязано это показывать (ров 3, калибровка).
      if (aggregate.choice === 'best_time' && namedPeriod?.kind === 'now') {
        period = { kind: 'today' }
        namedPeriod = { kind: 'today' }
      }
      if (aggregate.choice === 'change' && namedPeriod?.kind === 'now') {
        period = { kind: 'lastDays', days: 7 }
        namedPeriod = { kind: 'lastDays', days: 7 }
      }
    }
    // Сравнение: суммируемый ряд — окно описателя, не «сейчас» («что
    // популярнее — английская или русская Википедия» — неделя просмотров);
    // мгновенный (часовой) ряд — «сейчас» («где теплее: в Минске или в
    // Варшаве»). Сравнительная степень — экстремум пары: «где теплее» —
    // максимум, «где холоднее / слабее» — минимум (ров 3, калибровка).
    if (frameMode === 'compare') {
      const granularity = (descriptor as { granularity?: string }).granularity ?? 'day'
      if (bare && granularity !== 'hour') {
        period = descriptor.defaultPeriod
      }
      if (question.tokens.some((token) => isComparativeWord(token.word))) {
        // Сравнительная в сравнении пары. Количественная («чего больше — А
        // или Б») и качественная («где теплее», «где чище») не меняют
        // действие: сравниваются значения периода — last для «сейчас»,
        // avg за неделю. Экстремум пары давал «самый тёплый час» вместо
        // «где теплее» (калибровка 16.12: max/min у восьми парных вопросов).
        // Валютная и топливная пара со сравнительной — агрегат сравнения,
        // если показатель умеет.
        if (
          descriptor.supports.includes('compare') &&
          (descriptor.entityKind === 'currency' || descriptor.entityKind === 'fuel')
        ) {
          choice = 'compare'
        }
      }
    }
    // Ранг: голова рейтинга — экстремум по направлению, а не «последнее
    // значение» («где живут дольше всех» — максимум); глагол динамики в
    // ранге — ранжирование по изменению («какая валюта сильнее всего
    // подорожала»). Правило узкое: фраза «сравнительная + всех/всего» или
    // «главное/главный»; явная полярность («самая низкая») и счётные ряды
    // не трогаются; «лидер по …» корпуса — агрегат по умолчанию.
    // Ранг на «сейчас» — окно недели для накапливаемых событий (темы ленты,
    // землетрясения и макро по странам): мгновение не ранжируется. Уровни —
    // города, топливо, текущее состояние — «сейчас»: «в каком городе сейчас
    // самый грязный воздух», «какое топливо сейчас главное» (ров 3).
    if (
      frameMode === 'rank' &&
      period.kind === 'now' &&
      descriptor.entityKind != null &&
      ['topic', 'country', 'economy'].includes(descriptor.entityKind)
    ) {
      const gran = (descriptor as { granularity?: string }).granularity
      const coarse = gran === 'month' || gran === 'quarter' || gran === 'year'
      if (coarse) {
        // Годовой и квартальный ряды: окно недели в них пустое — окно
        // описателя (два года / 400 дней), как у калибровочных наборов.
        // Месячный ряд остаётся «сейчас»: движок берёт свежий месяц.
        if (gran === 'year' || gran === 'quarter') {
          period = descriptor.defaultPeriod ?? period
          if (namedPeriod?.kind === 'now' || namedPeriod == null) {
            namedPeriod = period
          }
        }
      } else {
        period = { kind: 'lastDays', days: 7 }
        if (namedPeriod?.kind === 'now' || namedPeriod == null) {
          namedPeriod = { kind: 'lastDays', days: 7 }
        }
      }
    }
    if (frameMode === 'rank' && descriptor.custom == null) {
      const changeHit = scan.hits.some((hit) => hit.aggregate === 'change')
      const rankPhrase =
        question.tokens.some((token, index) => {
          if (token.word !== 'всех' && token.word !== 'всего') {
            return false
          }
          const prev = question.tokens[index - 1]?.word ?? ''
          return (
            prev.length >= 5 &&
            (prev.endsWith('ее') ||
              prev.endsWith('ей') ||
              [
                'больше',
                'меньше',
                'дольше',
                'выше',
                'ниже',
                'дешевле',
                'дороже',
                'грязнее',
                'чище',
                'теплее',
                'жарче',
                'холоднее',
                'сильнее',
                'слабее',
                'главнее',
                'быстрее',
                'медленнее',
                'популярнее',
                'спокойнее',
              ].includes(prev))
          )
        }) || question.tokens.some((token) => token.word.startsWith('главн'))
      // «Быстрее всех» — рейтинг по самому темпу/величине (инфляция, рост
      // ВВП), а не изменение ряда за окно: «где цены растут быстрее всех» —
      // максимум инфляции, «какая экономика быстрее всех растёт» — максимум
      // роста ВВП (калибровка 19.12).
      const fastestRank = rankPhrase && question.tokens.some((token) => token.word === 'быстрее')
      // «Где больше всего воды с неба упало» — рейтинг суммы осадков, а не
      // изменения: «упало» здесь событие осадков, не динамика ряда.
      const precipAmountRank =
        descriptor.id === 'weather.precipitation' &&
        rankPhrase &&
        question.tokens.some((token) =>
          ['вод', 'неб', 'осадк'].some((stem) => token.word.startsWith(stem)),
        )
      if (
        changeHit &&
        descriptor.supports.includes('change') &&
        !fastestRank &&
        !precipAmountRank
      ) {
        choice = 'change'
      } else if (
        // Пара с сравнительной степенью — победитель рангом (ADR-018):
        // счётное/накапливаемое — счёт окна, «холоднее / слабее / чище /
        // дешевле / меньше» — минимум, прочие — максимум. Сравнение-действие
        // (валюты, топливо) сюда не доходит: там режим compare.
        sameKindPair &&
        question.tokens.some((token) => isComparativeWord(token.word)) &&
        mode(descriptor) !== 'compare'
      ) {
        const pairDown = question.tokens.some((token) =>
          [
            'меньше',
            'короче',
            'ниже',
            'дешевле',
            'холоднее',
            'слабее',
            'медленнее',
            'чище',
            'спокойнее',
          ].includes(token.word),
        )
        // Голый вопрос пары у нечасового ряда — окно описателя (годовые ряды
        // — два года, накопления — неделя), как было у сравнения значениями:
        // «сейчас» у них сводится к диапазону, а семидневный блок ранга ниже
        // ставил неделю даже годовому ряду.
        if (bare && (descriptor as { granularity?: string }).granularity !== 'hour') {
          period = descriptor.defaultPeriod
          namedPeriod = null
        }
        // Явное «в среднем» («где за неделю было в среднем теплее») — ранг
        // по средней за окно, не по экстремуму: явное действие старше.
        const keepExplicitAvg = aggregate.explicit && aggregate.choice === 'avg'
        if (
          !keepExplicitAvg &&
          (descriptor.accumulate === true || descriptor.defaultAggregate === 'count') &&
          descriptor.supports.includes('count')
        ) {
          choice = 'count'
          // Счёт окна: «сейчас» для накапливаемого ряда — окно описателя
          // (неделя просмотров), как у ранга по счёту (ADR-015).
          if (period.kind === 'now') {
            period = descriptor.defaultPeriod
          }
        } else if (!keepExplicitAvg && pairDown && descriptor.supports.includes('min')) {
          choice = 'min'
        } else if (!keepExplicitAvg && !pairDown && descriptor.supports.includes('max')) {
          choice = 'max'
        } else if (!keepExplicitAvg && descriptor.supports.includes('count')) {
          choice = 'count'
        }
      } else if (
        rankPhrase &&
        (!aggregate.explicit || choice === 'last' || fastestRank || precipAmountRank) &&
        choice !== 'count' &&
        choice !== 'sum' &&
        choice !== 'top'
      ) {
        const rankDown = question.tokens.some((token) =>
          [
            'меньше',
            'короче',
            'ниже',
            'дешевле',
            'холоднее',
            'слабее',
            'медленнее',
            'чище',
            'спокойнее',
          ].includes(token.word),
        )
        if (rankDown && descriptor.supports.includes('min')) {
          choice = 'min'
        } else if (!rankDown && descriptor.supports.includes('max')) {
          choice = 'max'
        }
      }
    }
    return {
      metric: descriptor.id,
      aggregate: choice,
      period,
      entities: groupedEntities,
      mode: frameMode,
      direction: scan.direction,
    }
  }

  /** Действие рамки с учётом голого вопроса — согласованно с buildFrame. */
  const frameAggregateDecision = (
    descriptor: NonNullable<ReturnType<typeof findMetric>>,
  ): AggregateDecision => {
    const decision = resolveAggregate(descriptor)
    const frame = buildFrame(descriptor)
    return {
      choice: frame.aggregate,
      confidence: decision.confidence,
      explicit: decision.explicit && frame.aggregate === decision.choice,
    }
  }

  // Финальная фиксация семейства прогноза температуры (12 круг): «днём» —
  // максимум, «ночью / минимум» — минимум, иначе почасовая температура.
  if (
    ['forecast.temperature', 'forecast.temperature_max', 'forecast.temperature_min'].includes(
      metric.choice,
    )
  ) {
    const finalTempTarget = dayTempWord
      ? 'forecast.temperature_max'
      : nightTempWord
        ? 'forecast.temperature_min'
        : 'forecast.temperature'
    if (metric.choice !== finalTempTarget && findMetric(finalTempTarget) != null) {
      metric = { ...metric, choice: finalTempTarget }
    }
    // Различающее слово («максимум / днём / ночью») снимает ничью семейства:
    // иначе ворота канонической ничьей уведут рамку назад к почасовой.
    if (finalTempTarget !== 'forecast.temperature') {
      familySwapped = true
    }
  }
  // Финальная фиксация (микро-круг 3): «самый грязный момент по энергии» —
  // факт углеродоёмкости; «богаче живут / доход на душу» — душевой ВВП.
  if (
    metric.choice === 'energy.intensity' &&
    question.tokens.some((token) => wordMatches(token.word, 'грязн')) &&
    findMetric('energy.intensity') != null &&
    metric.choice !== 'energy.intensity'
  ) {
    metric = { ...metric, choice: 'energy.intensity' }
  }
  if (richerWord && findMetric('macro.gdp_per_capita') != null) {
    if (
      ['macro.life_expectancy', 'macro.gdp', NOT_MENTIONED, 'macro.gdp_per_capita'].includes(
        metric.choice,
      )
    ) {
      metric = { ...metric, choice: 'macro.gdp_per_capita' }
    }
  }

  // Осадки без слов вероятности — сумма прогноза, о прошлом — архив (16-й
  // круг): правило стоит в конце, чтобы поймать любую перестановку победителя.
  {
    const latePrecipWord = question.tokens.some((token) =>
      ['осадк', 'дожд', 'снег', 'выпад', 'ливен', 'морос'].some((stem) =>
        token.word.startsWith(stem),
      ),
    )
    const lateProbWord = question.tokens.some((token) =>
      ['вероятн', 'шанс', 'зонт', 'процент', 'будет'].some((stem) => token.word.startsWith(stem)),
    )
    if (
      latePrecipWord &&
      !lateProbWord &&
      [
        'forecast.precipitation_probability',
        'forecast.temperature',
        'forecast.temperature_max',
        'forecast.temperature_min',
        'weather.temperature',
      ].includes(metric.choice)
    ) {
      const futureKind =
        parsed.period != null &&
        ['tomorrow', 'dayAfterTomorrow', 'nextDays', 'weekday', 'weekend'].includes(
          parsed.period.kind,
        )
      const lateTarget = futureKind ? 'forecast.precipitation_sum' : 'weather.precipitation'
      if (lateTarget !== metric.choice && findMetric(lateTarget) != null) {
        metric = { ...metric, choice: lateTarget }
        familySwapped = true
      }
    }
  }

  // Пара «праздники»: счёт (за год) или ближайший праздник? Слова «когда /
  // скоро / следующий / ближайший» снимают ничью в пользу ближайшего, счётные
  // слова («сколько / больше / меньше») — в пользу счёта.
  if (
    distribution.strongTie &&
    (metric.choice === 'holidays.count' || metric.choice === 'holidays.next')
  ) {
    const holidayTokens = question.tokens.map((token) => token.word)
    const nextCue = holidayTokens.some((word) =>
      ['когда', 'ближайш', 'следующ', 'скоро', 'нибудь'].some((stem) => word.startsWith(stem)),
    )
    const countCue = holidayTokens.some((word) =>
      ['сколько', 'больше', 'меньше', 'количеств', 'числ'].some((stem) => word.startsWith(stem)),
    )
    if (nextCue && !countCue && findMetric('holidays.next') != null) {
      metric = { ...metric, choice: 'holidays.next' }
      winnerSwapped = true
    } else if (countCue && !nextCue && findMetric('holidays.count') != null) {
      metric = { ...metric, choice: 'holidays.count' }
      winnerSwapped = true
    }
  }

  // «Сколько сейчас CO2 приходится на киловатт-час электричества» —
  // углеродоёмкость (г CO₂/кВт·ч), а не выбросы страны по годам.
  if (
    metric.choice === 'macro.co2_emissions' &&
    perKwhWord &&
    findMetric('energy.intensity') != null
  ) {
    metric = { ...metric, choice: 'energy.intensity' }
    familySwapped = true
  }
  // «В котором часу электроэнергия сегодня самая зелёная» — чистое окно
  // факта по часам сегодня, а не годовая доля ВИЭ.
  if (
    greenWord &&
    question.tokens.some(
      (token) =>
        token.word === 'часу' ||
        token.word === 'сегодня' ||
        token.word === 'сейчас' ||
        token.word === 'щас',
    ) &&
    question.tokens.some((token) => token.word.startsWith('зелен')) &&
    findMetric('energy.intensity') != null
  ) {
    metric = { ...metric, choice: 'energy.intensity' }
    familySwapped = true
  }
  // «А завтра когда электричество будет самым чистым» — прогнозный ряд
  // углеродоёмкости, а не факт (у факта на завтра данных нет).
  if (
    metric.choice === 'energy.intensity' &&
    effectiveSide === 'future' &&
    findMetric('energy.intensity_forecast') != null
  ) {
    metric = { ...metric, choice: 'energy.intensity_forecast' }
    familySwapped = true
  }
  // «На завтра максимум для Вены сколько / средний максимум на завтра» —
  // суточный максимум температуры прогноза (слово «максимум» само по себе
  // действие, показатель не назван).
  if (
    metric.choice === NOT_MENTIONED &&
    parsed.period?.kind === 'tomorrow' &&
    (groupedEntities.location?.length ?? 0) > 0 &&
    question.tokens.some((token) => token.word.startsWith('максимум')) &&
    findMetric('forecast.temperature_max') != null
  ) {
    metric = {
      ...metric,
      choice: 'forecast.temperature_max',
      confidence: CONFIDENCE.strongFloor,
    }
    winnerLevel = 1
    familySwapped = true
  }
  // «Самый холодный момент завтра» — ночной минимум прогноза, не архив.
  if (
    effectiveSide === 'future' &&
    ['weather.temperature', 'forecast.temperature', 'forecast.temperature_max'].includes(
      metric.choice,
    ) &&
    question.tokens.some((token) => token.word.startsWith('холодн')) &&
    findMetric('forecast.temperature_min') != null
  ) {
    metric = { ...metric, choice: 'forecast.temperature_min' }
    familySwapped = true
  }
  // «До скольки завтра светло будет» — закат прогноза (время местное),
  // а не цена электричества по слову «свет».
  if (
    effectiveSide === 'future' &&
    question.tokens.some(
      (token) => token.word.startsWith('светл') || token.word.startsWith('темне'),
    ) &&
    findMetric('forecast.sunset') != null
  ) {
    metric = { ...metric, choice: 'forecast.sunset' }
    familySwapped = true
  }
  // «Насколько сильным будет солнце завтра» — УФ-индекс прогноза, а не
  // порывы ветра по слову «сильным».
  if (
    effectiveSide === 'future' &&
    question.tokens.some((token) => token.word.startsWith('солнц')) &&
    !question.tokens.some(
      (token) =>
        token.word.startsWith('активност') ||
        token.word.startsWith('пятн') ||
        token.word.startsWith('ветер') ||
        token.word.startsWith('ветр') ||
        token.word.startsWith('восход') ||
        token.word.startsWith('взойд') ||
        token.word.startsWith('всход') ||
        token.word.startsWith('восходит') ||
        token.word.startsWith('закат') ||
        token.word.startsWith('сядет') ||
        token.word.startsWith('садит') ||
        token.word.startsWith('света') ||
        token.word.startsWith('светл') ||
        token.word.startsWith('темне'),
    ) &&
    findMetric('forecast.uv_index') != null
  ) {
    metric = { ...metric, choice: 'forecast.uv_index' }
    familySwapped = true
  }
  // «Какие записи ты уже собрал» — записи в хранилище, а не подписи
  // петиций: слово «записей» выбирает хранилище, ничья снята.
  if (
    metric.choice === 'meta.records' &&
    question.tokens.some((token) => token.word.startsWith('запис')) &&
    !question.tokens.some(
      (token) => token.word.startsWith('подпис') || token.word.startsWith('валют'),
    )
  ) {
    familySwapped = true
  }
  // «Кто живёт дольше: японцы или итальянцы» — продолжительность жизни
  // (максимум по странам), а не население; выбираем показатель до расчёта
  // агрегата, чтобы «дольше» дало максимум, а не последнее значение.
  if (
    question.tokens.some((token) => token.word === 'дольше') &&
    [
      'macro.population',
      'macro.life_expectancy',
      'macro.gdp',
      'macro.gdp_per_capita',
      NOT_MENTIONED,
    ].includes(metric.choice) &&
    findMetric('macro.life_expectancy') != null
  ) {
    metric = {
      ...metric,
      choice: 'macro.life_expectancy',
      confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
    }
    winnerLevel = 1
    familySwapped = true
  }

  // «Чего больше — погодных записей или курсов валют» — сравнение записей
  // хранилища (meta.records), а не курс валют: посторонние слова «погодных /
  // записей / валют» здесь части сравнения, не тема и не валюта.
  if (recordsCompareIntent && findMetric('meta.records') != null) {
    metric = {
      ...metric,
      choice: 'meta.records',
      confidence: Math.max(metric.confidence, CONFIDENCE.strongFloor),
    }
    for (const key of Object.keys(groupedEntities) as Array<keyof typeof groupedEntities>) {
      delete groupedEntities[key]
    }
    kindHints.length = 0
    unexplainedContent = []
    winnerLevel = 1
    familySwapped = true
  }

  // «Загрязнение воздуха пылью» — крупная взвесь PM10, не PM2,5 (blind-5 Q006).
  // Финальная фиксация: ранее необъяснённое «пылью» уводило в air.pm25.
  if (
    ['air.aqi', 'air.pm10', 'air.pm25'].includes(metric.choice) &&
    question.tokens.some((token) => token.word.startsWith('загрязн')) &&
    question.tokens.some((token) => token.word.startsWith('пыл')) &&
    findMetric('air.pm10') != null
  ) {
    metric = { ...metric, choice: 'air.pm10' }
    familySwapped = true
  }

  const bestDescriptor = metric.choice === NOT_MENTIONED ? null : findMetric(metric.choice)
  // Осло — псевдоним источника велосипедов вне словаря мест погоды; для
  // морского ряда город узнан после выбора показателя (пять прибрежных точек).
  if (
    bestDescriptor?.sourceId === 'src-marine' &&
    question.tokens.some((token) => token.word === 'осло' || token.word === 'oslo')
  ) {
    if (!(groupedEntities.location ?? []).includes('oslo')) {
      // Осло может быть и вторым городом пары («в Осло и Хельсинки»):
      // добавляем, а не заменяем уже найденные локации.
      groupedEntities.location = [...(groupedEntities.location ?? []), 'oslo']
      entityLabels.push({ kind: 'location', label: 'Осло' })
    }
    // Пара локаций с Осло становится парой уже после выбора показателя:
    // пересчитываем признаки пары для режима сравнения/ранга.
    if ((groupedEntities.location?.length ?? 0) >= 2) {
      sameKindPair = true
      if (scan.compare > 0) {
        compareP = 1
      }
    }
  }
  const ms = Math.round((performance.now() - started) * 100) / 100

  const decided: Decided = {
    question,
    metric,
    aggregate:
      bestDescriptor != null
        ? frameAggregateDecision(bestDescriptor)
        : {
            choice: 'last',
            confidence: 0,
            explicit: false,
          },
    namedPeriod,
    side: effectiveSide,
    periodPhrase,
    periodOutOfRange: parsed.outOfRange,
    entities: groupedEntities,
    entityLabels,
    kindHints,
    unknownEntity,
    aggregateEntity,
    outOfScope,
    rank: { p: scan.rank },
    compare: { p: compareP },
    mode: bestDescriptor != null ? mode(bestDescriptor) : 'value',
    direction: scan.direction,
    unexplained,
    unexplainedContent,
    fillerWords,
    // Равенство сильных свидетелей снимается, когда выбор структурно
    // разрешён: полярность с родом выбрала умеющего экстремума, тема ленты
    // выбрала ленту, а перестановка победителя уже случилась.
    strongTie:
      distribution.strongTie &&
      !winnerSwapped &&
      !familySwapped &&
      !(polarWanted && polarTargetSupported) &&
      !(scan.rank > 0 && kindHints.length > 0) &&
      groupedEntities.topic == null,
    strongEvidence: distribution.levels
      .filter((row) => row.level === 1 && row.score > 0)
      .map((row) => row.id),
    levels: distribution.levels,
    consumed,
    owidRankSwap,
    evidenceLevel:
      economySwapped || currencySwapped || shareSwapped
        ? (Math.max(winnerLevel, 1) as 0 | 1 | 2 | 3)
        : winnerLevel,
    partialCurrency,
    ms,
    maxRawEvidence: distribution.maxRawEvidence,
    params: {
      gates: { ...GATES },
      weights: { ...WEIGHTS },
      confidence: { ...CONFIDENCE },
    },

    bestFrame() {
      // Ворота переставляют показатель (пыль, сила толчков, «богаче») —
      // рамка строится по текущему выбору, не по победителю на момент
      // decide (16-й круг).
      const id = this.metric.choice
      return id === NOT_MENTIONED ? null : this.frameForMetric(id)
    },

    frameForMetric(metricId: string): Frame | null {
      const descriptor = findMetric(metricId)
      return descriptor == null ? null : buildFrame(descriptor)
    },

    toDecisionJson(): DecisionJson {
      const period = namedPeriod
      return {
        metric,
        aggregate: decided.aggregate,
        period:
          period == null
            ? null
            : {
                kind: period.kind,
                days: period.kind === 'lastDays' || period.kind === 'nextDays' ? period.days : null,
                weekday: period.kind === 'weekday' ? period.weekday : null,
                year: period.kind === 'month' || period.kind === 'year' ? period.year : null,
                month: period.kind === 'month' ? period.month : null,
              },
        entities: Object.fromEntries(
          Object.entries(groupedEntities).map(([kind, values]) => [
            kind,
            { values: values ?? [], confidence: 1 },
          ]),
        ) as DecisionJson['entities'],
        frame: { mode: decided.mode, direction: decided.direction },
        unknownEntity:
          unknownEntity == null
            ? { p: 0, words: [], kind: null }
            : { p: unknownEntity.p, words: unknownEntity.words, kind: unknownEntity.kind },
        outOfScope: { p: outOfScope.p },
        rank: { p: scan.rank },
        compare: { p: compareP },
        unexplained,
        ms,
        source: 'rules',
      }
    },
  }
  return decided
}

/** Подсказка для ворот: уверенность ниже порога ответа — уточнение, ниже none — тишина. */
export function confidenceBand(decided: Decided): 'answer' | 'clarify' | 'none' {
  if (decided.metric.confidence >= GATES.answer) {
    return 'answer'
  }
  return decided.metric.confidence >= GATES.none ? 'clarify' : 'none'
}
