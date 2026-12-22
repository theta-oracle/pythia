/**
 * Свидетельства варианта по уровням:
 *
 *  уровень 1 — сильное: основа слова вопроса совпала с основой слова
 *              описания-варианта, подписи показателя, единицы или
 *              псевдонима источника; фраза из двух слов подписи
 *              («качество воздуха») считается за два свидетельства;
 *  уровень 2 — нечёткое: одна опечатка в слове от шести букв;
 *  уровень 3 — слабое: схожесть по трёхбуквенным сочетаниям, только чтобы
 *              разнести кандидатов одного уровня или когда сильных
 *              свидетельств нет вовсе.
 *
 * Редкость слова по каталогу idf = ln(1 + N / df) остаётся множителем
 * свидетельства. Узнанная сущность того вида, что у показателя, и
 * псевдоним источника — множители счёта (×2 и ×1,5). Уверенность
 * считается по уровням: единственный сильный кандидат — 0,9–1,0;
 * несколько сильных — по отношению счётов; только нечёткие — не выше
 * 0,6; только слабые — не выше 0,3.
 */

import {
  metricCatalog,
  type Aggregate,
  type EntityKind,
  type MetricDescriptor,
  type Period,
} from '../catalog.js'
import { learnedMetricWordMap } from '../learn/learned.js'
import { CONFIDENCE, SEMANTIC, WEIGHTS } from './params.js'
import { isOneTypo, keysMatch, wordKey } from './stem.js'
import { GREETING_WORDS, isDomainWord, isFillerWord, isStopWord, SOURCE_ALIASES } from './dicts.js'
import type { Question } from './text.js'
import type { SemanticEvidence } from './semantic.js'

/** Вариант «показатель не назван» в распределении. */
export const NOT_MENTIONED = 'not_mentioned'

export interface MetricVariant {
  id: string
  score: number
}

export interface VariantProbability {
  id: string
  p: number
}

interface LexiconEntry {
  /** Слово описания как есть (для нечёткого сравнения). */
  word: string
  /** Ключ слова (основа). */
  key: string
  /** Редкость слова по каталогу: ln(1 + N / df). */
  idf: number
  /** Трёхбуквенные сочетания слова — считаются один раз. */
  trigrams: Set<string>
}

interface MetricLexicon {
  id: string
  sourceId: string
  entityKind: EntityKind | null
  /** Прогнозный ряд: живёт только в будущем от сегодняшнего дня. */
  forecast: boolean
  /** Слова подписи (без описания). */
  labelWords: string[]
  /** Фразы подписи из двух слов — совпадение считается за два свидетельства. */
  labelPhrases: Array<{ words: string[]; keys: string[]; idf: number }>
  entries: LexiconEntry[]
}

/** Разбор текста на слова: нижний регистр, ё→е, только буквы и цифры. */
export const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .replaceAll('ё', 'е')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 1)

/**
 * Лексиконы показателей строятся один раз: ключи слов и их редкость по
 * каталогу. В слова описания входят подпись, описание-вариант, единица,
 * псевдонимы источника (по одному слову на псевдоним) и выученный слой
 * (ADR-014): принятые контуром слова получают тот же вес, что ручные.
 */
const LEXICONS: MetricLexicon[] = (() => {
  const learnedWords = learnedMetricWordMap()
  const aliasWordsBySource = new Map<string, string[]>()
  for (const [sourceId, aliases] of Object.entries(SOURCE_ALIASES)) {
    aliasWordsBySource.set(
      sourceId,
      aliases.flatMap((alias) => wordsOf(alias)),
    )
  }
  const perMetric = metricCatalog.map((descriptor) => {
    const unitWords = wordsOf(descriptor.unit ?? ' ')
    const aliasWords = aliasWordsBySource.get(descriptor.sourceId) ?? []
    const label = wordsOf(descriptor.label)
    const about = wordsOf(descriptor.about)
    const learned = learnedWords.get(descriptor.id) ?? []
    const words = [...new Set([...label, ...about, ...unitWords, ...aliasWords, ...learned])]
    return { descriptor, words, label, unitWords, aliasWords }
  })
  const df = new Map<string, number>()
  for (const { words } of perMetric) {
    for (const key of new Set(words.map(wordKey))) {
      df.set(key, (df.get(key) ?? 0) + 1)
    }
  }
  const rareIdf = Math.log(1 + metricCatalog.length)
  return perMetric.map(({ descriptor, words, label, aliasWords }) => {
    const labelWords = label
    // Фразы подписи из двух соседних слов — совпадение считается за два
    // свидетельства и старше одиночных слов.
    const labelPhrases: MetricLexicon['labelPhrases'] = []
    for (let i = 0; i + 1 < labelWords.length; i += 1) {
      const w1 = labelWords[i]!
      const w2 = labelWords[i + 1]!
      const idf1 = Math.log(1 + metricCatalog.length / (df.get(wordKey(w1)) ?? 1))
      const idf2 = Math.log(1 + metricCatalog.length / (df.get(wordKey(w2)) ?? 1))
      labelPhrases.push({
        words: [w1, w2],
        keys: [wordKey(w1), wordKey(w2)],
        idf: (idf1 + idf2) / 2,
      })
    }
    return {
      id: descriptor.id,
      sourceId: descriptor.sourceId,
      entityKind: descriptor.entityKind,
      forecast: descriptor.horizonDays != null,
      labelWords,
      labelPhrases,
      entries: words.map((word) => {
        const key = wordKey(word)
        const isAliasWord = aliasWords.includes(word)
        const seen = df.get(key) ?? 1
        return {
          word,
          key,
          // Псевдонимы источника — редкие слова: полный вес вне таблицы df.
          idf: isAliasWord ? rareIdf : Math.log(1 + metricCatalog.length / seen),
          trigrams: trigramsOf(word),
        }
      }),
    }
  })
})()

/** Трёхбуквенные сочетания слова — без мусора на каждый вызов. */
function trigramsOf(word: string): Set<string> {
  const set = new Set<string>()
  for (let i = 0; i + 3 <= word.length; i += 1) {
    set.add(word.slice(i, i + 3))
  }
  return set
}

const EMPTY_TRIGRAMS: Set<string> = new Set()

/** Слова всех описаний — для отсечения «случайных заглавных» при поиске неизвестной сущности. */
export const METRIC_WORD_KEYS: ReadonlySet<string> = new Set(
  LEXICONS.flatMap((lexicon) => lexicon.entries.map((entry) => entry.word)),
)

const matchLevel = (token: string, entry: LexiconEntry, tokenTrigrams: Set<string>): number => {
  // «Биткоин» — тема вопроса и неподдерживаемая криптовалюта, а не слово
  // показателя: ключ «битк» иначе сходится с «забитые» (бит) и уводит в голы.
  if (token.startsWith('биткоин')) {
    return 0
  }
  // Стем «волны/волна/волнение» — «олн», а «солнца» — «олнц»: keysMatch
  // считает их одной основой. Разные первые буквы слов значат разный корень.
  const tokenKey = wordKey(token)
  if (
    keysMatch(tokenKey, entry.key) &&
    !(tokenKey.startsWith('олн') && entry.key.startsWith('олн') && token[0] !== entry.word[0])
  ) {
    return 1
  }
  if (isOneTypo(token, entry.word)) {
    return WEIGHTS.fuzzy
  }
  if (token.length >= 3 && entry.word.length >= 3) {
    let shared = 0
    for (const trigram of tokenTrigrams) {
      if (entry.trigrams.has(trigram)) {
        shared += 1
      }
    }
    const union = tokenTrigrams.size + entry.trigrams.size - shared
    if (union > 0 && shared / union >= 0.5) {
      return WEIGHTS.trigram
    }
  }
  return 0
}

export interface ScoreOptions {
  consumed: boolean[]
  /** Виды сущностей, узнанные в вопросе, — множитель показателям этого вида. */
  foundKinds: ReadonlySet<EntityKind>
  /** Источники, чьи псевдонимы названы в вопросе, — множитель их показателям. */
  sourceAliases: ReadonlySet<string>
  /** Сторона названного периода: прогнозные ряды живут в будущем, наблюдения — в прошлом. */
  periodSide: 'past' | 'future' | 'any'
  /** Названное в вопросе действие: прибавка показателям, которые его умеют. */
  askedAggregate: Aggregate | null
  /** Есть ли у прогнозных показателей собственные свидетельства в вопросе. */
  forecastEvidence: boolean
  /** Слова, разобранные словарём действий: в свидетельства идут только через подпись. */
  aggregateBlocked: number[]
  /** Слова-роды вопроса: показатель вида из подсказки узнаётся без слов описания. */
  kindHints: ReadonlyArray<ReadonlyArray<EntityKind>>
  /**
   * Смысловое свидетельство (звено 2 ADR-012): добавляется уровнем к
   * существующим — сильное как сильное, среднее (только без словарных
   * свидетельств) как нечёткое; воротами ограничивается как прежде.
   */
  semantic?: SemanticEvidence | null
}

export interface MetricLevels {
  id: string
  /** Счёты по уровням до множителей. */
  strong: number
  fuzzy: number
  weak: number
  score: number
  /** Старший уровень свидетельств: 1 — сильное, 2 — нечёткое, 3 — слабое, 0 — нет. */
  level: 0 | 1 | 2 | 3
}

/** Сторона периода по его виду; «сейчас» — факт (класс 5), today — обе стороны. */
export function periodSideOf(period: Period | null): 'past' | 'future' | 'any' {
  if (period == null) {
    return 'any'
  }
  switch (period.kind) {
    case 'tomorrow':
    case 'dayAfterTomorrow':
    case 'nextDays':
    case 'weekday':
    case 'weekend':
      return 'future'
    case 'today':
      return 'any'
    default:
      return 'past'
  }
}

/**
 * Счёт каждого показателя по уровням свидетельств. Слабые свидетельства
 * (трёхбуквенные) считаются, только если у показателя есть свидетельства
 * уровнем выше (разнести кандидатов) или сильных свидетельств нет ни у кого.
 */
export function scoreMetrics(
  question: Question,
  options: ScoreOptions,
): {
  variants: MetricVariant[]
  levels: MetricLevels[]
  matchedTokens: number[]
  maxRawEvidence: number
} {
  const matchedTokens = new Set<number>()
  const tokenTrigramsByIndex = question.tokens.map((token) => trigramsOf(token.word))
  const aggregateBlockedSet = new Set(options.aggregateBlocked)

  // Шаг 1: сырые свидетельства по уровням.
  const withRaw = LEXICONS.map((lexicon) => {
    let strong = 0
    let fuzzy = 0
    let weak = 0
    for (const token of question.tokens) {
      if (
        options.consumed[token.index] === true ||
        isStopWord(token.word) ||
        isDomainWord(token.word) ||
        isFillerWord(token.word) ||
        GREETING_WORDS.has(token.word) ||
        /^\d+$/.test(token.word)
      ) {
        continue
      }
      const tokenTrigrams = tokenTrigramsByIndex[token.index] ?? EMPTY_TRIGRAMS
      const actionWord = aggregateBlockedSet.has(token.index)
      let bestLevel = 0
      let bestIdf = 0
      for (const entry of lexicon.entries) {
        // Слово действия («сколько») свидетельствует, только если это слово
        // подписи самого показателя: иначе оно голосует за чужие описания.
        if (actionWord && !lexicon.labelWords.includes(entry.word)) {
          continue
        }
        const level = matchLevel(token.word, entry, tokenTrigrams)
        if (level > 0 && level * entry.idf > bestLevel * bestIdf) {
          bestLevel = level
          bestIdf = entry.idf
        }
      }
      if (bestLevel === 1) {
        strong += bestIdf
        matchedTokens.add(token.index)
      } else if (bestLevel === WEIGHTS.fuzzy) {
        fuzzy += bestIdf * WEIGHTS.fuzzy
        matchedTokens.add(token.index)
      } else if (bestLevel === WEIGHTS.trigram) {
        weak += bestIdf * WEIGHTS.trigram
      }
    }
    // Фраза из двух слов подписи — за два свидетельства и старше одиночных.
    // Слова фразы должны стоять рядом: «ВВП Польши» не содержит «ВВП на душу
    // населения», хотя слова «ввп» и «на» в вопросе есть по отдельности.
    // Однобуквенные предлоги («в») в словаре подписи не хранятся, поэтому в
    // вопросе они пропускаются («записи в хранилище» = «записи хранилище»).
    const phraseTokens = question.tokens.filter((token) => token.word.length > 1)
    for (const phrase of lexicon.labelPhrases) {
      const hit = phraseTokens.some((_, start) =>
        phrase.keys.every((key, offset) => {
          const token = phraseTokens[start + offset]
          return (
            token != null &&
            options.consumed[token.index] !== true &&
            !aggregateBlockedSet.has(token.index) &&
            wordKey(token.word) === key
          )
        }),
      )
      if (hit) {
        strong += phrase.idf * WEIGHTS.labelPhrase
      }
    }
    return { lexicon, strong, fuzzy, weak }
  })

  // Слабые свидетельства считаются только у кандидатов с более сильными
  // свидетельствами или когда сильных и нечётких нет ни у кого.
  const anyStronger = withRaw.some((row) => row.strong > 0 || row.fuzzy > 0)

  // Шаг 2: множители и прибавки. Сущность того вида и псевдоним источника —
  // множители счёта; слова-роды подсказывают вид даже без слов описания.
  // Смысловое свидетельство (звено 2 ADR-012) добавляется уровнем: сильное —
  // к сильным, среднее — к нечётким и только когда словарных свидетельств
  // нет вовсе; дальше счёт, уровни и ворота работают как прежде.
  const semantic = options.semantic ?? null
  const levels: MetricLevels[] = withRaw.map((row) => {
    const { lexicon } = row
    const semanticHere = semantic != null && semantic.level > 0 && lexicon.id === semantic.metricId
    const strong = row.strong + (semanticHere && semantic.level === 1 ? SEMANTIC.strongWeight : 0)
    const fuzzy =
      row.fuzzy +
      (semanticHere && semantic.level === 2 && !anyStronger && row.strong === 0 && row.fuzzy === 0
        ? SEMANTIC.mediumWeight
        : 0)
    const weak = row.weak
    const hasOwn = strong > 0 || fuzzy > 0
    const weakCounted = !anyStronger || hasOwn
    let score = strong + fuzzy + (weakCounted ? weak : 0)
    const level: MetricLevels['level'] =
      strong > 0 ? 1 : fuzzy > 0 ? 2 : weak > 0 && weakCounted ? 3 : 0
    let multiplier = 1
    let entityBase = 0
    if (lexicon.entityKind != null && options.foundKinds.has(lexicon.entityKind)) {
      multiplier *= WEIGHTS.entityKindMultiplier
      // База под множителем — только когда есть свои свидетельства: пустые
      // описания не должны выигрывать у названного словами вопроса показателя.
      if (score > 0) {
        entityBase = WEIGHTS.entityBase
      }
    }
    if (options.sourceAliases.has(lexicon.sourceId)) {
      multiplier *= WEIGHTS.sourceAliasMultiplier
    }
    const hinted =
      lexicon.entityKind != null &&
      options.kindHints.some((hints) => hints.includes(lexicon.entityKind as EntityKind))
    if (hinted) {
      // Слово-род («какая валюта», «у кого») называет вид — показатель этого
      // вида узнаётся и без слов описания, но не выше слабой догадки.
      score = Math.max(score, WEIGHTS.entityBase)
    }
    if (multiplier > 1) {
      score = (score + entityBase) * multiplier
    }
    if (score > 0) {
      // Прибавки — только за собственные свидетельства: подсказка вида без
      // слов описания не должна обгонять названный словами вопрос.
      if (!lexicon.forecast && options.periodSide !== 'future' && hasOwn) {
        score += WEIGHTS.factPrior
      }
      if (
        options.askedAggregate != null &&
        hasOwn &&
        supportsAggregate(lexicon.id, options.askedAggregate)
      ) {
        score += aggregateSupportBonus(options.askedAggregate)
      }
    }
    if (options.periodSide === 'future') {
      if (lexicon.forecast) {
        score += score > 0 ? WEIGHTS.futureForecast : 0
      } else if (score > 0 && forecastEvidenceOf(options, withRaw)) {
        score -= WEIGHTS.futureObservationPenalty
      }
    } else if (options.periodSide === 'past' && lexicon.forecast && score > 0) {
      score -= WEIGHTS.pastForecastPenalty
    }
    // Слово «прогноз / ожидается» без будущего периода — всё равно сторона
    // прогноза: факт-показателям штраф («прогноз солнечного ветра» — не факт).
    if (
      options.periodSide !== 'future' &&
      !lexicon.forecast &&
      score > 0 &&
      options.forecastEvidence
    ) {
      score -= WEIGHTS.pastForecastPenalty
    }
    return {
      id: lexicon.id,
      strong,
      fuzzy,
      weak: weakCounted ? weak : 0,
      score,
      level,
    }
  })

  const variants = levels.map((row) => ({ id: row.id, score: row.score }))
  return {
    variants,
    levels,
    matchedTokens: [...matchedTokens],
    maxRawEvidence: withEvidenceMax(withRaw),
  }
}

/** Прогнозный свидетель в вопросе есть — наблюдениям в будущем честно уступаем. */
function forecastEvidenceOf(
  options: ScoreOptions,
  withRaw: Array<{ lexicon: MetricLexicon; strong: number; fuzzy: number; weak: number }>,
): boolean {
  return (
    options.periodSide === 'future' &&
    withRaw.some((row) => row.lexicon.forecast && (row.strong > 0 || row.fuzzy > 0))
  )
}

function withEvidenceMax(withRaw: Array<{ strong: number; fuzzy: number; weak: number }>): number {
  return withRaw.reduce((max, row) => Math.max(max, row.strong + row.fuzzy), 0)
}

/** Показатель умеет названное действие? (custom отвечает любому — прибавка не нужна.) */
const supportsAggregate = (metricId: string, aggregate: Aggregate): boolean =>
  metricCatalog.find((descriptor) => descriptor.id === metricId)?.supports.includes(aggregate) ??
  false

/**
 * Прибавка за названное действие: чем реже действие по каталогу, тем сильнее
 * сигнал — «относительно обычного» умеет один показатель, «сейчас» — почти все.
 */
function aggregateSupportBonus(aggregate: Aggregate): number {
  const supporters = metricCatalog.filter((descriptor) =>
    descriptor.supports.includes(aggregate),
  ).length
  if (supporters === 0) {
    return 0
  }
  return WEIGHTS.aggregateSupport * Math.log(1 + metricCatalog.length / supporters)
}

/** Слово вопроса — слово описания-варианта показателя (основа, опечатка или триграммы)? */
export function matchesMetricWord(descriptorId: string, word: string): boolean {
  return metricWordLevel(descriptorId, word) > 0
}

/**
 * Уровень совпадения слова вопроса с описателем: 1 — сильное (основа),
 * 2 — нечёткое (опечатка), 3 — слабое (трёхбуквенные сочетания), 0 — нет.
 * Нужен там, где слабое сходство не считается («связан с вопросом по словам»).
 */
export function metricWordLevel(descriptorId: string, word: string): 0 | 1 | 2 | 3 {
  const lexicon = LEXICONS.find((entry) => entry.id === descriptorId)
  if (lexicon == null) {
    return 0
  }
  if (word.length < 3) {
    // Короткое слово объясняется только точным совпадением со словом
    // подписи или описания: «kp» у индекса Kp (blind-7 — слово не могло
    // объясниться даже собственным показателем).
    return lexicon.entries.some((entry) => entry.word === word) ? 1 : 0
  }
  const trigrams = trigramsOf(word)
  let best: 0 | 1 | 2 | 3 = 0
  for (const entry of lexicon.entries) {
    const level = matchLevel(word, entry, trigrams)
    if (level === 1) {
      return 1
    }
    if (level === WEIGHTS.fuzzy) {
      best = 2
    } else if (level === WEIGHTS.trigram) {
      best = 3
    }
  }
  return best
}

/** Softmax с температурой: счёт вариантов → вероятности, по убыванию. */
export function softmax(variants: MetricVariant[], temperature: number): VariantProbability[] {
  const max = variants.reduce(
    (acc, variant) => Math.max(acc, variant.score),
    Number.NEGATIVE_INFINITY,
  )
  const weights = variants.map((variant) => ({
    id: variant.id,
    weight: Math.exp((variant.score - max) / temperature),
  }))
  const total = weights.reduce((sum, variant) => sum + variant.weight, 0)
  return weights
    .map((variant) => ({ id: variant.id, p: variant.weight / total }))
    .sort((left, right) => right.p - left.p)
}

export interface Distribution {
  probabilities: VariantProbability[]
  top: VariantProbability
  second: VariantProbability
  /** Уверенность по уровням свидетельств. */
  confidence: number
  /** Уровень свидетельств победителя: 1 сильное, 2 нечёткое, 3 слабое, 0 нет. */
  topLevel: 0 | 1 | 2 | 3
  /** Два сильных кандидата с близкими счётами — выбор не однозначен. */
  strongTie: boolean
  evidence: Map<string, number>
  levels: MetricLevels[]
  matchedTokens: number[]
  maxRawEvidence: number
}

/**
 * Распределение по показателям + «не назван». Уверенность — по уровням:
 * единственный сильный кандидат — 0,9–1,0; несколько сильных — по отношению
 * счётов; только нечёткие — не выше 0,6; только слабые — не выше 0,3.
 */
export function metricDistribution(question: Question, options: ScoreOptions): Distribution {
  const scored = scoreMetrics(question, options)
  // «Не назван» первым в списке вариантов: при равных нулях выбирается тишина,
  // а не первый показатель каталога.
  const variants = [{ id: NOT_MENTIONED, score: 0 }, ...scored.variants]
  const probabilities = softmax(variants, WEIGHTS.temperature)
  const top = probabilities[0] ?? { id: NOT_MENTIONED, p: 1 }
  const second = probabilities[1] ?? { id: NOT_MENTIONED, p: 0 }
  const evidence = new Map<string, number>(variants.map((variant) => [variant.id, variant.score]))

  // Уверенность по уровням свидетельств победителя.
  const topLevels = scored.levels.find((row) => row.id === top.id)
  const otherLevels = scored.levels.find((row) => row.id === second.id)
  const confidence = levelConfidence(top.id, topLevels, otherLevels, scored.levels)

  // Два сильных кандидата с близкими счётами — равенство свидетельств, выбор
  // не однозначен: 0,5 — не «может быть», а уточнение с двумя вариантами.
  const rivalStrong = scored.levels
    .filter((row) => row.id !== top.id && row.level === 1 && row.score > 0)
    .sort((left, right) => right.score - left.score)[0]
  // Нейтральный вопрос без периода и прошедших слов: если в паре прогноз —
  // человек ждёт «что будет», ничья снимается (класс 5 пятого круга).
  // Гасится только та пара, где прогноз против факта, — ничья двух фактов
  // («пыль»: PM2,5 против PM10) остаётся ничьёй.
  const isForecastId = (id: string): boolean => {
    const descriptor = metricCatalog.find((entry) => entry.id === id)
    return descriptor != null && (descriptor.horizonDays != null || id.includes('forecast'))
  }
  const forecastPair =
    options.periodSide === 'any' &&
    rivalStrong != null &&
    isForecastId(top.id) !== isForecastId(rivalStrong.id)
  // Названное действие различает кандидатов, когда его умеет победитель,
  // а соперник — нет (техдолг №34, ADR-017): «сколько праздников» — счёт,
  // и слово действия сильнее равных свидетелей имени. Если действие умеет
  // только соперник, уточнение остаётся: победитель всё равно не ответит
  // названным действием. Порог 0,75 остаётся для пар, где действие умеют
  // оба или никто, — зависимость от размера каталога у порога исчезает.
  const actionDecides =
    rivalStrong != null &&
    options.askedAggregate != null &&
    supportsAggregate(top.id, options.askedAggregate) &&
    !supportsAggregate(rivalStrong.id, options.askedAggregate)
  const strongTie =
    topLevels != null &&
    topLevels.level === 1 &&
    rivalStrong != null &&
    rivalStrong.score >= topLevels.score * 0.75 &&
    !forecastPair &&
    !actionDecides

  return {
    probabilities,
    top,
    second,
    confidence,
    topLevel: topLevels?.level ?? 0,
    strongTie,
    evidence,
    levels: scored.levels,
    matchedTokens: scored.matchedTokens,
    maxRawEvidence: scored.maxRawEvidence,
  }
}

/** Уверенность по уровням свидетельств кандидатов. */
function levelConfidence(
  topId: string,
  top: MetricLevels | undefined,
  other: MetricLevels | undefined,
  levels: MetricLevels[],
): number {
  if (topId === NOT_MENTIONED || top == null || top.level === 0 || top.score <= 0) {
    return 0
  }
  const otherScore = other != null && other.id !== topId ? other.score : 0
  const share = top.score / (top.score + Math.max(otherScore, 0.001))
  if (top.level === 1) {
    // Другие сильные кандидаты того же уровня — по отношению счётов.
    const otherStrong = levels.some((row) => row.id !== topId && row.level === 1 && row.score > 0)
    if (!otherStrong) {
      // единственный сильный кандидат — 0,9–1,0
      return Math.min(1, CONFIDENCE.singleStrongBase + CONFIDENCE.singleStrongBase * 0.1 * share)
    }
    return Math.max(CONFIDENCE.strongFloor, share)
  }
  if (top.level === 2) {
    return Math.min(CONFIDENCE.fuzzyCap, share)
  }
  return Math.min(CONFIDENCE.weakCap, share)
}

/** Показатель-описатель по идентификатору варианта (для рамок альтернатив). */
export function descriptorOf(id: string): MetricDescriptor | null {
  return metricCatalog.find((descriptor) => descriptor.id === id) ?? null
}
