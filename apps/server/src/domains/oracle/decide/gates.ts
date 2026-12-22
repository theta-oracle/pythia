/**
 * Ворота Femida — детерминированные правила после решателя. Смотрят
 * уверенность, неизвестные сущности, поддержку агрегатов и сущностей
 * показателем и данные; исход: answer · clarify · refuse · none.
 *
 * | Ситуация                                   | Исход    | Что вернуть
 * | названа неизвестная сущность               | refuse   | слово и вид + что оракул знает
 * | показатель не назван; «вне данных» ≥ 0.6   | refuse/none | «Это вне данных оракула» / без карточки
 * | уверенность показателя ниже 0.15           | none     | —
 * | сущность не потребляется показателем       | clarify  | рамки показателей под эту сущность
 * | агрегат не поддерживается показателем      | clarify  | что умеет + кто умеет
 * | периода нет в данных                       | refuse   | причина
 * | уверенность в середине шкалы               | clarify  | рамка догадки + два варианта
 * | всё чисто                                  | answer   | рамка и строка «Понято: …»
 */

import {
  ENTITY_VALUES,
  entityKindWord,
  findMetric,
  metricCatalog,
  type EntityKind,
  type Frame,
  type MetricDescriptor,
} from '../catalog.js'
import { isComparativeWord, UNDERSTOOD_AGGREGATE, type Decided } from './decide.js'
import { GREETING_WORDS, isDomainWord, isStopWord } from './dicts.js'
import { pluralRu } from '../format.js'
import { labelKeysOf } from './entities.js'
import { matchesMetricWord, metricWordLevel, NOT_MENTIONED, periodSideOf } from './evidence.js'
import { GATES } from './params.js'
import { keysMatch, wordMatches } from './stem.js'

export interface GateAlternative {
  /** `entity` — чип «назовите город / страну»: рамка та же, добавляется сущность. */
  axis: 'metric' | 'aggregate' | 'entity'
  label: string
  frame: Frame
}

export interface GateResult {
  outcome: 'answer' | 'clarify' | 'refuse' | 'none'
  frame: Frame | null
  reason: string | null
  known: string[]
  alternatives: GateAlternative[]
  understood: string[]
}

/** Что оракул знает по виду сущности: до 12 значений и «и ещё N». */
function knownEntityValues(kind: EntityKind): string[] {
  const labels = ENTITY_VALUES[kind].map((entry) => entry.label)
  if (labels.length <= 12) {
    return labels
  }
  return [...labels.slice(0, 12), `и ещё ${labels.length - 12}`]
}

/** Что оракул знает вообще — для отказа «вне данных»: домены источников. */
const KNOWN_DOMAINS: Readonly<Record<string, string>> = {
  'src-weather': 'погода в Минске и Варшаве',
  'src-air': 'воздух в Минске и Варшаве',
  'src-hn': 'лента Hacker News',
  'src-wiki': 'Википедия',
  'src-earthquakes': 'землетрясения в мире',
  'src-carbon': 'электрика Британии',
  'src-fx': 'курсы валют к евро',
  'src-worldbank': 'макропоказатели стран',
  'src-spaceweather': 'космическая погода',
  meta: 'хранилище и наблюдения оракула',
}

function knownDomains(): string[] {
  const known = new Set<string>()
  for (const descriptor of metricCatalog) {
    known.add(KNOWN_DOMAINS[descriptor.sourceId] ?? descriptor.label.toLowerCase())
  }
  return [...known]
}

/** Значения сущности словами: «Минск», «Варшава». */
function entityValuesText(decided: Decided): string {
  return decided.entityLabels.map((entity) => entity.label).join(', ')
}

/** Другие показатели, потребляющие тот же вид сущности. */
function metricsForKind(kind: EntityKind, except: string): MetricDescriptor[] {
  return metricCatalog.filter(
    (descriptor) => descriptor.entityKind === kind && descriptor.id !== except,
  )
}

const aggregateNames = (aggregates: ReadonlyArray<MetricDescriptor['supports'][number]>): string =>
  aggregates.map((aggregate) => `«${UNDERSTOOD_AGGREGATE[aggregate]}»`).join(', ')

const decap = (text: string): string =>
  text.length === 0 ? text : text[0]!.toLowerCase() + text.slice(1)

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

/**
 * Канонический родственник (седьмой круг, класс 2): ничья сильных свидетелей
 * родственников одного семейства (общий источник или общее слово подписи)
 * без различающих слов разрешается каноническим показателем семейства —
 * рамка переставляется на него и вопрос отвечает, прежний победитель уходит
 * в чипы. Различающее слово — то, что сильно для соперника и не объясняется
 * каноническим («популярная» у очков, «ночная» у минимума, «прогноз» у
 * прогноза, «по часам» у почасового ряда): тогда ничья честная, уточнение.
 * null — разрешить не удалось, работает прежнее уточнение.
 */
function canonicalTieAnswer(decided: Decided, descriptor: MetricDescriptor): GateResult | null {
  const isForecast = (item: MetricDescriptor): boolean =>
    item.horizonDays != null || item.id.includes('forecast')
  // Сторона периода выбирает половину семейства: будущее — прогноз, прошлое
  // («было») — наблюдения; канонический обязан ей отвечать.
  const pastVerb = decided.question.tokens.some((token) =>
    ['была', 'было', 'был', 'были'].includes(token.word),
  )
  const side = decided.namedPeriod == null && pastVerb ? 'past' : periodSideOf(decided.namedPeriod)
  const sideAllows = (item: MetricDescriptor): boolean =>
    side === 'future' ? isForecast(item) : side === 'past' ? !isForecast(item) : true
  const family = decided.levels
    .filter((row) => {
      if (row.id === descriptor.id || row.level === 0 || row.score <= 0) {
        return false
      }
      const other = findMetric(row.id)
      return (
        other != null &&
        (other.sourceId === descriptor.sourceId || sharesLabelWord(descriptor.label, other.label))
      )
    })
    .sort((left, right) => right.score - left.score)
  const familyCanonicals = [descriptor, ...family.map((row) => findMetric(row.id))].filter(
    (item): item is MetricDescriptor => item?.canonical === true,
  )
  if (family.length === 0 || familyCanonicals.length === 0) {
    return null
  }
  const sideCanonicals = familyCanonicals.filter(sideAllows)
  let canonical: MetricDescriptor | null = null
  if (sideCanonicals.length === 1) {
    canonical = sideCanonicals[0]!
  } else if (sideCanonicals.length > 1) {
    // Несколько канонов в объединённом семействе («температура воздуха» и
    // «качество воздуха» делят слово): побеждает канон источника победителя.
    canonical = sideCanonicals.find((item) => item.sourceId === descriptor.sourceId) ?? null
  }
  if (family.length === 0 || canonical == null) {
    return null
  }
  // Осадки без слов вероятности — сумма прогноза: канон-вероятность не
  // отвечает ни с «осадков», ни с «дождя / снега» (16-й круг).
  if (canonical.id === 'forecast.precipitation_probability') {
    const precipWord = decided.question.tokens.some((token) =>
      ['осадк', 'дожд', 'снег', 'выпад', 'ливен', 'морос'].some((stem) =>
        token.word.startsWith(stem),
      ),
    )
    const probWord = decided.question.tokens.some((token) =>
      ['вероятн', 'шанс', 'зонт', 'процент', 'будет'].some((stem) => token.word.startsWith(stem)),
    )
    if (precipWord && !probWord) {
      const sumDescriptor = findMetric('forecast.precipitation_sum')
      if (sumDescriptor != null) {
        canonical = sumDescriptor
      }
    }
  }
  // «По часам» различает почасовой ряд: слова описания — по уровням.
  const hourWord = decided.question.tokens.some((token) => token.word.startsWith('час'))
  // Слова события («было / случилось») назначают счёт: если в паре есть
  // счётный ряд, канонический ряд без счёта пару не разрешает (восьмой круг:
  // «где за неделю было больше всего землетрясений» — счёт, не магнитуда).
  const countWord = decided.question.tokens.some((token) =>
    ['было', 'случилось', 'произошло', 'появилось'].includes(token.word),
  )
  const countSeries = (item: MetricDescriptor): boolean =>
    item.series?.value === '1' || /\bcount\s*\(/i.test(item.series?.value ?? '')
  const familyRivals = family.filter((row) => {
    if (row.id === canonical.id) {
      return false
    }
    const other = findMetric(row.id)
    return other != null && sideAllows(other)
  })
  const distinguishes = familyRivals.some((row) => {
    const other = findMetric(row.id)
    if (other == null) {
      return false
    }
    if (hourWord && other.granularity === 'hour' && canonical.granularity !== 'hour') {
      return true
    }
    if (countWord && countSeries(other) && !countSeries(canonical)) {
      return true
    }
    return decided.question.tokens.some((token) => {
      if (
        decided.consumed[token.index] ||
        isStopWord(token.word) ||
        metricWordLevel(other.id, token.word) !== 1
      ) {
        return false
      }
      if (metricWordLevel(canonical.id, token.word) === 1) {
        return false
      }
      // Слово, объяснённое самим победителем (третьим членом семейства),
      // пару не различает.
      if (descriptor.id !== other.id && matchesMetricWord(descriptor.id, token.word)) {
        return false
      }
      // Слово, которое объясняет ещё один родственник семейства («пыль» —
      // и PM2,5, и PM10), специфично не для одного соперника — не различает.
      const specific = familyRivals.every((relative) => {
        if (relative.id === row.id) {
          return true
        }
        const third = findMetric(relative.id)
        return third == null || metricWordLevel(third.id, token.word) !== 1
      })
      return specific
    })
  })
  if (distinguishes) {
    return null
  }
  if (
    countWord &&
    !countSeries(canonical) &&
    (countSeries(descriptor) ||
      familyRivals.some((row) => {
        const other = findMetric(row.id)
        return other != null && countSeries(other)
      }))
  ) {
    return null
  }
  // Посторонний сильный кандидат (другое семейство), который сильнее
  // канонического на четверть, — вопрос не нейтрален, ничья остаётся.
  const outsider = decided.levels
    .filter(
      (row) =>
        row.id !== descriptor.id &&
        row.level === 1 &&
        row.score > 0 &&
        !family.some((relative) => relative.id === row.id),
    )
    .sort((left, right) => right.score - left.score)[0]
  const canonicalRow = decided.levels.find((row) => row.id === canonical.id) ?? null
  // Слово, объясняющее победителя и не объяснённое каноническим («порывы» у
  // порывов ветра против канона температур), — вопрос не нейтрален: победитель
  // отвечает сам (16-й круг).
  const winnerSpecificWord = decided.question.tokens.some((token) => {
    if (decided.consumed[token.index] || isStopWord(token.word)) {
      return false
    }
    return (
      metricWordLevel(descriptor.id, token.word) === 1 &&
      metricWordLevel(canonical.id, token.word) !== 1
    )
  })
  if (
    canonicalRow == null ||
    winnerSpecificWord ||
    canonicalRow.score < 0.75 * (outsider?.score ?? 0)
  ) {
    return null
  }
  // Канонический обязан потреблять названные сущности («сила землетрясений
  // в Минске» — не магнитуда по городу): иначе отвечает победитель, если
  // потребляет сам, либо прежнее уточнение.
  const namedKinds = Object.entries(decided.entities)
    .filter(([, values]) => (values?.length ?? 0) > 0)
    .map(([kind]) => kind)
  const consumesEntities = (item: MetricDescriptor): boolean =>
    namedKinds.every((kind) => kind === item.entityKind)
  if (!consumesEntities(canonical)) {
    if (!consumesEntities(descriptor)) {
      return null
    }
    return {
      outcome: 'answer',
      frame: decided.bestFrame() as Frame,
      reason: null,
      known: [],
      alternatives: [
        {
          axis: 'metric',
          label: canonical.label,
          frame: decided.frameForMetric(canonical.id) as Frame,
        },
      ],
      understood: buildUnderstood(decided),
    }
  }
  const canonicalFrame = decided.frameForMetric(canonical.id)
  if (canonicalFrame == null) {
    return null
  }
  const supported =
    canonical.custom != null || canonical.supports.includes(canonicalFrame.aggregate)
  const frame = supported
    ? canonicalFrame
    : { ...canonicalFrame, aggregate: canonical.defaultAggregate }
  return {
    outcome: 'answer',
    frame: frame as Frame,
    reason: null,
    known: [],
    alternatives: [
      { axis: 'metric', label: descriptor.label, frame: decided.bestFrame() as Frame },
    ],
    understood: buildUnderstood(decided, canonical.id),
  }
}

/**
 * Пример-чип для уточнения: показатель того же источника, что признан,
 * чтобы пример относился к тому же вопросу, а не к случайному соседу
 * (седьмой круг); соседей того же источника нет — канонический вопрос
 * признанного показателя.
 */
function alternativesExample(decided: Decided): string | null {
  const chosen = findMetric(decided.metric.choice)
  if (chosen == null) {
    return null
  }
  const fromAlternatives = decided.metric.probabilities
    .filter((variant) => variant.id !== decided.metric.choice && variant.id !== NOT_MENTIONED)
    .map((variant) => findMetric(variant.id))
    .filter((variant) => variant != null && variant.sourceId === chosen.sourceId)
    .slice(0, 1)
    .map((variant) => variant!.label.toLowerCase())[0]
  return fromAlternatives ?? null
}

/**
 * Строка «Понято: …» — по строке на ось: показатель, сущности, период,
 * действие. `metricId` подменяет показатель («Понято» должно показывать,
 * о чём ответ после перестановки на потребляющий показатель).
 */
function buildUnderstood(decided: Decided, metricId?: string): string[] {
  const parts: string[] = []
  const choice = metricId ?? decided.metric.choice
  if (choice !== NOT_MENTIONED) {
    const descriptor = findMetric(choice)
    if (descriptor != null) {
      parts.push(decap(descriptor.label))
    }
  }
  const entityTexts = decided.entityLabels.map((entity) => entity.label)
  if (decided.mode === 'compare' && entityTexts.length >= 2) {
    parts.push(`сравнение: ${entityTexts.join(' и ')}`)
  } else {
    for (const label of entityTexts) {
      parts.push(label)
    }
  }
  if (decided.namedPeriod != null && decided.periodPhrase != null) {
    parts.push(decided.periodPhrase)
  }
  parts.push(UNDERSTOOD_AGGREGATE[decided.aggregate.choice])
  return parts
}

/** Слово вопроса начинается хотя бы с одной из основ. */
const hasStem = (words: readonly string[], stems: readonly string[]): boolean =>
  words.some((word) => stems.some((stem) => word.startsWith(stem)))

/**
 * Неподдерживаемая валюта в вопросе о курсе: ЕЦБ публикует 30 валют к евро,
 * криптовалюты и рубли, тенге, гривны, песо Аргентины в данные не входят.
 */
function unsupportedCurrencyLabel(words: readonly string[]): string | null {
  const has = (stems: readonly string[]): boolean => hasStem(words, stems)
  const exact = (list: readonly string[]): boolean => words.some((word) => list.includes(word))
  if (has(['биткоин', 'биткойн', 'bitcoin']) || exact(['btc'])) {
    return 'биткоин'
  }
  if (has(['эфириум', 'ethereum']) || exact(['eth'])) {
    return 'эфириум'
  }
  if (has(['криптовалют'])) {
    return 'криптовалюта'
  }
  if (has(['рубл'])) {
    return has(['белорусск']) ? 'белорусский рубль' : 'российский рубль'
  }
  if (has(['тенге']) || exact(['kzt'])) {
    return 'тенге'
  }
  if (has(['гривн']) || exact(['uah'])) {
    return 'гривна'
  }
  if (has(['дирхам']) || exact(['aed'])) {
    return 'дирхам'
  }
  if (has(['талер'])) {
    return has(['белорусск']) ? 'белорусский талер' : 'талер'
  }
  if ((has(['аргентин']) && has(['песо'])) || exact(['ars'])) {
    return 'аргентинское песо'
  }
  const shortLabels: ReadonlyArray<[string, string]> = [
    ['лари', 'грузинский лари'],
    ['драм', 'армянский драм'],
    ['манат', 'манат'],
    ['сом', 'сом'],
    ['сома', 'сом'],
    ['сомов', 'сом'],
    ['сомони', 'сомони'],
    ['донг', 'донг'],
    ['донгов', 'донг'],
    ['риал', 'риал'],
    ['риалов', 'риал'],
    ['риял', 'риял'],
    ['риялов', 'риял'],
    ['афгани', 'афгани'],
  ]
  for (const [word, label] of shortLabels) {
    if (exact([word])) {
      return label
    }
  }
  return null
}

/** Разделы Википедии, которых нет в данных: собираются только английский и русский. */
const UNSUPPORTED_WIKI_STEMS: readonly string[] = [
  'белорусск',
  'украинск',
  'польск',
  'немецк',
  'французск',
  'испанск',
  'итальянск',
  'японск',
  'китайск',
  'арабск',
  'турецк',
  'корейск',
  'финск',
  'шведск',
  'норвежск',
  'датск',
  'чешск',
  'словацк',
  'венгерск',
  'греческ',
  'португальск',
  'нидерландск',
  'голландск',
  'литовск',
  'латвийск',
  'эстонск',
  'иврит',
  'идиш',
  'персидск',
  'хинди',
  'латинск',
  'румынск',
  'болгарск',
  'сербск',
  'хорватск',
  'грузинск',
  'армянск',
  'азербайджанск',
  'казахск',
  'узбекск',
  'татарск',
  'башкирск',
  'чувашск',
]

/** Ворота: детерминированный исход по решению решателя. */
export function passGates(decided: Decided): GateResult {
  const understood = buildUnderstood(decided)

  // 0а. Агрегат Всемирного банка — не страна: вопрос о регионе или группе
  //     доходов отклоняется с подсказкой назвать страну.
  if (decided.aggregateEntity != null) {
    return {
      outcome: 'refuse',
      frame: null,
      reason: `«${decided.aggregateEntity.words.join(' ')}» — это не страна, а агрегат (${decided.aggregateEntity.label.toLowerCase()}); назовите страну`,
      known: knownEntityValues('country'),
      alternatives: [],
      understood,
    }
  }

  const words = decided.question.tokens.map((token) => token.word)

  // 0б. «Какой сайт самый популярный» — рейтинга сайтов нет ни в одном
  //     источнике: честный отказ с тем, что умеем, вместо тишины или чужих
  //     очков историй.
  if (hasStem(words, ['сайт']) && hasStem(words, ['популярн', 'посещаем', 'рейтинг'])) {
    return {
      outcome: 'refuse',
      frame: null,
      reason:
        'рейтинга сайтов нет в данных: могу показать самую читаемую статью Википедии или самый обсуждаемый пост Hacker News — спросите «самая читаемая статья Википедии»',
      known: [],
      alternatives: [],
      understood,
    }
  }

  // 0в. Википедия: разделы кроме английского и русского не собираются, а
  //     разбивки просмотров по темам и отдельным статьям в данных нет.
  const wikiQuestion =
    decided.metric.choice === 'wiki.views' ||
    words.some(
      (word) =>
        word.startsWith('википеди') ||
        word === 'вики' ||
        word === 'wikipedia' ||
        word.endsWith('wiki'),
    )
  if (wikiQuestion) {
    const unsupportedProject = words.find((word) =>
      UNSUPPORTED_WIKI_STEMS.some((stem) => word.startsWith(stem)),
    )
    if (unsupportedProject != null) {
      return {
        outcome: 'refuse',
        frame: null,
        reason: `«${unsupportedProject}» Википедии нет в данных: собираются только английская и русская — спросите, например, «просмотры русской Википедии за неделю»`,
        known: ['Английская Википедия', 'Русская Википедия'],
        alternatives: [],
        understood,
      }
    }
  }
  if (decided.metric.choice === 'wiki.views') {
    const topicNamed = (decided.entities.topic?.length ?? 0) > 0
    const markerIndex = decided.question.tokens.findIndex((token) =>
      ['про', 'о', 'об'].includes(token.word),
    )
    const aboutArticle =
      markerIndex >= 0 &&
      decided.question.tokens.slice(markerIndex + 1).some((token) => {
        const word = token.word
        return (
          word.length >= 3 &&
          !isStopWord(word) &&
          !isDomainWord(word) &&
          !GREETING_WORDS.has(word) &&
          !word.startsWith('википеди') &&
          word !== 'вики' &&
          word !== 'wikipedia'
        )
      })
    if (topicNamed || aboutArticle) {
      return {
        outcome: 'refuse',
        frame: null,
        reason:
          'по темам и отдельным статьям Википедии просмотров нет: в данных — общие просмотры по разделам и самая читаемая статья за период. Спросите, например, «самая читаемая статья Википедии за неделю» или «просмотры русской Википедии за неделю»',
        known: [],
        alternatives: [],
        understood,
      }
    }
  }

  // 0г. Неподдерживаемая валюта в вопросе о курсе — честный отказ до того,
  //     как «белорусский рубль» уведёт в страну, а «биткоин» — в голы.
  //     «Сколько историй про криптовалюты» — не вопрос о курсе: «сколько»
  //     само по себе курсовой уликой не является.
  const fxCue =
    decided.metric.choice === 'fx.rate' ||
    (decided.entities.currency?.length ?? 0) > 0 ||
    hasStem(words, [
      'курс',
      'стоит',
      'стоят',
      'стоил',
      'стоимост',
      'валют',
      'конверт',
      'перевед',
      'размен',
      'обмен',
      'дают',
    ])
  if (fxCue) {
    const unsupported = unsupportedCurrencyLabel(words)
    if (unsupported != null) {
      return {
        outcome: 'refuse',
        frame: null,
        reason: `данных о курсе «${unsupported}» нет: ЕЦБ публикует курсы к евро для 30 валют (например, доллара, фунта, франка) — криптовалют и валют вроде рубля, тенге, гривны, песо Аргентины в этом списке нет. Назовите валюту из данных.`,
        known: knownEntityValues('currency'),
        alternatives: [],
        understood,
      }
    }
  }

  // Температура тела — медицинская величина, а не погода: честный отказ,
  // чтобы «температура тела в Минске» не получила температуру воздуха.
  if (
    hasStem(words, ['температур']) &&
    words.some((word) => ['тела', 'тело', 'телу', 'телом', 'теле'].includes(word))
  ) {
    return {
      outcome: 'refuse',
      frame: null,
      reason:
        'температура тела — не погода: в данных только температура воздуха, воды и климатические проекции',
      known: [],
      alternatives: [],
      understood,
    }
  }

  // Футбол: в данных только матчи АПЛ; чемпионаты мира и другие турниры
  // («кто выиграл чемпионат мира по футболу 2022») — не из этого ряда.
  const worldFootball =
    decided.metric.choice === 'sport.matches' &&
    ((words.some((word) => word.startsWith('чемпионат')) &&
      words.some((word) => word.startsWith('мир'))) ||
      words.some((word) => word.startsWith('чемпионов') || word.startsWith('лиги чемпион'))) &&
    !words.some((word) => word === 'апл' || word.startsWith('премьер') || word.startsWith('англ'))
  if (worldFootball) {
    return {
      outcome: 'refuse',
      frame: null,
      reason:
        'результатов чемпионатов мира и других турниров нет в данных: собираются только матчи АПЛ — спросите, например, «какие матчи АПЛ были вчера»',
      known: [],
      alternatives: [],
      understood,
    }
  }

  // Повседневные слова (12 круг): «пыль» → PM2,5, «грязь / пыльная взвесь» →
  // PM10; «самый сильный / мощный толчок / сильнейшая тряска» → магнитуда
  // записью top; «минимум пика тепла» — min по суточному максимуму.
  const airWord = (stem: string): boolean =>
    decided.question.tokens.some((token) => token.word.startsWith(stem))
  if (['air.aqi', 'air.pm10', 'air.pm25'].includes(decided.metric.choice) && !airWord('магнитн')) {
    if (
      airWord('пыльн') ||
      airWord('грязь') ||
      airWord('грязи') ||
      airWord('грязью') ||
      airWord('крупн') ||
      airWord('пыльц') ||
      // «Загрязнение воздуха пылью» — общая запылённость (PM10), не PM2,5 (Q006).
      (airWord('загрязн') && airWord('пыль'))
    ) {
      decided.metric = { ...decided.metric, choice: 'air.pm10' }
      decided.strongTie = false
    } else if (airWord('пыль')) {
      // «Грязнее / самый грязный» — полярность AQI, а не существительное
      // «грязь» (девятый круг); «пыли» и «pm10» остаются победителю.
      decided.metric = { ...decided.metric, choice: 'air.pm25' }
      decided.strongTie = false
    }
  }
  // Перестановка по существительному-единице (ADR-015): показатели темы
  // объявляют nouns — «пост», «место», «толчок». Единицей считает слово
  // количества вплотную к существительному («число постов», «сколько
  // толчков», «свободных мест») — окно в два слова: «сколько комментариев
  // собирают истории» остаётся про комментарии, «истории» дальше окна.
  // Сосед по источнику с этой единицей становится показателем. Обмен — при
  // единственном сильнейшем кандидате и когда своё существительное не названо.
  // Новый домен объявляет nouns в описателе — код общий.
  const TRIGGERS = ['сколько', 'числ', 'количеств', 'свободн']
  const nounHits = (entry: MetricDescriptor): number => {
    const nouns = entry.nouns ?? []
    if (nouns.length === 0) {
      return 0
    }
    let hits = 0
    decided.question.tokens.forEach((token, index) => {
      if (!TRIGGERS.some((stem) => token.word.startsWith(stem))) {
        return
      }
      for (const offset of [1, 2]) {
        const next = decided.question.tokens[index + offset]
        if (next != null && nouns.some((noun) => wordMatches(next.word, noun))) {
          hits += 1
        }
      }
    })
    return hits
  }
  const chosen = findMetric(decided.metric.choice)
  if (chosen != null && nounHits(chosen) === 0) {
    const rivals = metricCatalog
      .filter((entry) => entry.sourceId === chosen.sourceId && entry.id !== chosen.id)
      .map((entry) => ({ entry, hits: nounHits(entry) }))
      .filter((candidate) => candidate.hits > 0)
      .sort((left, right) => right.hits - left.hits)
    if (rivals.length > 0 && rivals[0]!.hits > (rivals[1]?.hits ?? 0)) {
      decided.metric = { ...decided.metric, choice: rivals[0]!.entry.id }
      decided.strongTie = false
    }
  }
  const quakeTopWord =
    airWord('толч') || airWord('тряск')
      ? airWord('сам') ||
        airWord('сильнейш') ||
        airWord('мощнейш') ||
        airWord('сил') ||
        airWord('сильн') ||
        airWord('мощн') ||
        airWord('магнитуд')
      : false
  if (
    quakeTopWord &&
    decided.metric.choice === 'geo.quakes' &&
    decided.question.tokens.some(
      (token) =>
        token.word.startsWith('сил') ||
        token.word.startsWith('сильн') ||
        token.word.startsWith('мощн') ||
        token.word.startsWith('магнитуд'),
    )
  ) {
    decided.metric = { ...decided.metric, choice: 'geo.magnitude' }
  }
  // «Землетрясения в Минске и Варшаве за неделю» (F12; решение владельца
  // 16.12): ближайшее землетрясение — только когда спрошена близость
  // («ближе всего», «насколько близко», «эпицентр», «расстояние»). Без слов
  // близости вопрос с городом — о землетрясениях в городе, а не о ближайшем:
  // города не страны землетрясений — честное уточнение (как «сколько
  // землетрясений было в Минске за неделю»), а не подмена ближайшим событием.
  const proximityWord = decided.question.tokens.some(
    (token) =>
      token.word.startsWith('близ') ||
      token.word.startsWith('ближ') ||
      token.word.startsWith('эпицентр') ||
      token.word.startsWith('расстоян'),
  )
  if (
    decided.metric.choice === 'geo.nearest' &&
    !proximityWord &&
    (decided.entities.location ?? []).length > 0
  ) {
    decided.metric = { ...decided.metric, choice: 'geo.quakes' }
    decided.strongTie = false
  }

  // «Минимум пика тепла» — min по суточному максимуму; «минимум температуры»
  // — min по суточному минимуму (12 круг). О прошлом прогноз не отвечает:
  // «какой минимум температуры был вчера» — архивный ряд с действием min
  // (замер значений 16.12 нашёл перестановку ворот в прогнозный минимум).
  const gateMinWord = airWord('минимум') || airWord('минимальн')
  const gateMaxWord = airWord('максимум') || airWord('максимальн') || airWord('пик')
  if (
    gateMinWord &&
    [
      'forecast.temperature_max',
      'forecast.temperature_min',
      'forecast.temperature',
      'weather.temperature',
    ].includes(decided.metric.choice)
  ) {
    if (decided.side === 'past' && findMetric('weather.temperature') != null) {
      decided.metric = { ...decided.metric, choice: 'weather.temperature' }
    } else {
      decided.metric = {
        ...decided.metric,
        choice: gateMaxWord ? 'forecast.temperature_max' : 'forecast.temperature_min',
      }
    }
    decided.strongTie = false
  }
  // Соседние страны (12 круг): «Маврикия» — Маврикий (MUS), не Мавритания;
  // «Нигерии» — Нигерия (NGA), не Нигер — точная слово-форма сильнее.
  const mCompanion = airWord('маврикий') || airWord('маврикия') || airWord('маврикию')
  if (airWord('маврикий') || airWord('маврикия') || airWord('маврикию')) {
    const economyValues = decided.entities.economy ?? []
    if (economyValues.includes('MRT') && !economyValues.includes('MUS') && mCompanion) {
      decided.entities.economy = ['MUS']
    }
  }
  // «Где живут богаче / доход на душу / зарабатывают больше» — душевой ВВП
  // (микро-круг 2), не продолжительность жизни и не тишина. «Где живут
  // дольше / дольше всего» — продолжительность жизни, не население
  // («жило» у населения крадёт вопрос) — blind-6.
  if (
    airWord('богат') ||
    airWord('богач') ||
    airWord('бедн') ||
    airWord('зарабат') ||
    airWord('доход') ||
    airWord('дольше')
  ) {
    if (
      [
        'macro.life_expectancy',
        'macro.gdp',
        'macro.population',
        NOT_MENTIONED,
        'macro.gdp_per_capita',
      ].includes(decided.metric.choice)
    ) {
      const target = airWord('дольше') ? 'macro.life_expectancy' : 'macro.gdp_per_capita'
      decided.metric = { ...decided.metric, choice: target }
      decided.strongTie = false
    }
  }
  // «Теплеет или холодает в последние дни» по прогнозному ряду — изменение
  // по факт-близнецу (архив отвечает за последние дни) (микро-круг 2).
  if (
    decided.metric.choice === 'forecast.temperature' &&
    decided.aggregate.choice === 'change' &&
    decided.namedPeriod != null &&
    decided.namedPeriod.kind === 'lastDays' &&
    findMetric('weather.temperature') != null
  ) {
    decided.metric = { ...decided.metric, choice: 'weather.temperature' }
  }

  // Русскоязычная вики — только русская (микро-круг 2). Сравнение пары
  // проектов не сужается: «что популярнее — английская Википедия или
  // русская?» — обе сущности названы для сравнения (ров 3, калибровка).
  // Пара с сравнительной степенью теперь ранг-победитель (ADR-018), а не
  // сравнение, — сужение не действует и на неё.
  if (
    (airWord('русскоязычн') || airWord('русскую') || airWord('русская')) &&
    decided.mode !== 'compare' &&
    !decided.question.tokens.some((token) => isComparativeWord(token.word))
  ) {
    const projects = decided.entities.project ?? []
    if (projects.includes('ru.wikipedia') && projects.includes('en.wikipedia')) {
      decided.entities.project = ['ru.wikipedia']
      decided.strongTie = false
    }
  }

  // 1. Названа неизвестная сущность — отказ со словом, видом и списком «что знаю».
  if (decided.unknownEntity != null && decided.unknownEntity.p >= GATES.unknownEntity) {
    const kind = decided.unknownEntity.kind ?? 'location'
    const word = decided.unknownEntity.words[0] ?? ''
    return {
      outcome: 'refuse',
      frame: null,
      reason: `«${word}» — такого ${entityKindWord(kind)} нет в данных оракула`,
      known: knownEntityValues(kind),
      alternatives: [],
      understood,
    }
  }

  // 2. Вопрос вне данных — честный отказ: приветствие или посторонняя тема.
  if (decided.outOfScope.p >= GATES.outOfScope) {
    return {
      outcome: 'refuse',
      frame: null,
      reason: decided.outOfScope.greeting
        ? 'Привет! Я отвечаю на вопросы о данных: погода, воздух, землетрясения, курсы, лента'
        : 'Это вне данных оракула',
      known: knownDomains(),
      alternatives: [],
      understood,
    }
  }

  // 3. Названный период заведомо вне данных («на следующей неделе») — честный отказ,
  //    даже если показатель не разобран до конца: период неправ у любого показателя.
  if (decided.periodOutOfRange != null && decided.metric.choice !== NOT_MENTIONED) {
    const descriptor = findMetric(decided.metric.choice)
    if (descriptor != null) {
      return {
        outcome: 'refuse',
        frame: decided.bestFrame(),
        reason: `«${decided.periodOutOfRange}» в данных не откладывается — у прогноза есть только сегодня, завтра и выходные`,
        known: [],
        alternatives: [],
        understood,
      }
    }
  }

  // 2б. Валюта одним словом-омонимом («крона», «доллар», «песо», «рупия»)
  //     без полной подписи — уточнение со списком владельцев, даже если
  //     рамка сложилась (одиннадцатый круг).
  if (decided.partialCurrency != null) {
    return {
      outcome: 'clarify',
      frame: null,
      reason: `какая именно «${decided.partialCurrency.word}» — ${decided.partialCurrency.owners.join(', ')}?`,
      known: decided.partialCurrency.owners,
      alternatives: [],
      understood,
    }
  }

  // 2в. Архив не отвечает о будущем: «из архива / по архиву / архивная … на
  //     завтра» — уточнение с чипом прогноза (16-й круг).
  const archiveWord = decided.question.tokens.some((token) => token.word.startsWith('архив'))
  const futureNamed = decided.namedPeriod != null && periodSideOf(decided.namedPeriod) === 'future'
  if (archiveWord && futureNamed && decided.metric.choice !== NOT_MENTIONED) {
    const winnerDescriptor = findMetric(decided.metric.choice)
    const forecastTwin =
      metricCatalog.find((item) => item.forecastMetricId === decided.metric.choice) ??
      (winnerDescriptor != null
        ? metricCatalog.find(
            (item) =>
              (item.horizonDays != null || item.id.includes('forecast')) &&
              item.sourceId === winnerDescriptor.sourceId,
          )
        : null)
    const twinDescriptor = forecastTwin != null ? findMetric(forecastTwin.id) : null
    const twinFrame = twinDescriptor != null ? decided.frameForMetric(twinDescriptor.id) : null
    return {
      outcome: 'clarify',
      frame: null,
      reason: 'в архиве нет будущего — вот прогноз',
      known: [],
      alternatives:
        twinDescriptor != null && twinFrame != null
          ? [{ axis: 'metric', label: twinDescriptor.label.toLowerCase(), frame: twinFrame }]
          : [],
      understood,
    }
  }

  // 3. Показатель не назван и свидетельств нет — карточки нет (тишина).
  //    Если же свидетельства живы, а уверенность низкая — ниже это честное
  //    уточнение: догадка с вариантами лучше тишины.
  const nothingNamed =
    decided.metric.choice === NOT_MENTIONED ||
    (decided.metric.confidence < GATES.none &&
      decided.maxRawEvidence < GATES.minEvidence &&
      decided.compare.p === 0 &&
      decided.kindHints.length === 0)
  if (nothingNamed) {
    // Седьмой круг: есть сильное свидетельство хоть какого-то показателя —
    // уточнение с двумя вариантами вместо тишины.
    if (decided.strongEvidence.length > 0) {
      const candidates = decided.strongEvidence.slice(0, 2)
      const first = findMetric(candidates[0] ?? '')
      return {
        outcome: 'clarify',
        frame: null,
        reason:
          first != null
            ? `похоже на «${decap(first.label.toLowerCase())}» — уточните`
            : 'уточните показатель',
        known: [],
        alternatives: candidates
          .map((id): GateAlternative | null => {
            const descriptor = findMetric(id)
            const frame = decided.frameForMetric(id)
            return descriptor == null || frame == null
              ? null
              : { axis: 'metric', label: descriptor.label, frame: frame as Frame }
          })
          .filter((variant): variant is GateAlternative => variant != null),
        understood,
      }
    }
    return { outcome: 'none', frame: null, reason: null, known: [], alternatives: [], understood }
  }
  const descriptor = findMetric(decided.metric.choice)
  if (descriptor == null) {
    return { outcome: 'none', frame: null, reason: null, known: [], alternatives: [], understood }
  }
  const frame = decided.bestFrame()
  // «Топ пакетов» у ряда без записей-рекордов — рейтинг (максимум), а не
  // неподдерживаемая запись-рекорд: движок не должен отвечать «не умею top».
  if (
    frame != null &&
    frame.aggregate === 'top' &&
    descriptor.kind === 'series' &&
    !descriptor.supports.includes('top') &&
    (frame.mode === 'rank' || frame.mode === 'compare')
  ) {
    frame.aggregate =
      descriptor.accumulate === true && descriptor.supports.includes('sum')
        ? 'sum'
        : descriptor.supports.includes('max')
          ? 'max'
          : descriptor.supports.includes('sum')
            ? 'sum'
            : descriptor.defaultAggregate
  }
  // Буря / шторм без различающего слова — уточнение с двумя вариантами
  // (G18; решение владельца 16.12, ADR-018): «самая сильная буря» — это
  // геомагнитная (индекс Kp) или атмосферная (скорость ветра)? Оба
  // показателя зовут бурю своими словами; «магнитная / геомагнитная /
  // солнечная» — Kp, «ветер / порывы» — ветер архива или прогноза.
  if (
    (airWord('бур') || airWord('шторм')) &&
    !airWord('магнитн') &&
    !airWord('геомагнитн') &&
    !airWord('солнечн') &&
    !airWord('ветр') &&
    !airWord('порыв') &&
    ['weather.wind', 'forecast.wind_gusts', 'space.kp_index'].includes(descriptor.id)
  ) {
    const alternatives: GateAlternative[] = []
    for (const id of ['space.kp_index', 'weather.wind']) {
      const variant = findMetric(id)
      const variantFrame = decided.frameForMetric(id)
      if (variant != null && variantFrame != null) {
        alternatives.push({ axis: 'metric', label: variant.label, frame: variantFrame })
      }
    }
    if (alternatives.length === 2) {
      return {
        outcome: 'clarify',
        frame,
        reason: 'буря — магнитная (индекс Kp) или ветер (скорость ветра)?',
        known: [],
        alternatives,
        understood,
      }
    }
  }
  // Ряды-накопления без слова действия за период — сумма, не среднее
  // (12 круг): «просмотры википедии за 10 дней». Списка имён нет: ряд
  // объявляет accumulate в описателе (ADR-015).
  if (
    frame != null &&
    descriptor.accumulate === true &&
    frame.aggregate === 'avg' &&
    !airWord('средн') &&
    decided.namedPeriod != null &&
    ['lastDays', 'month', 'year'].includes(decided.namedPeriod.kind)
  ) {
    frame.aggregate = 'sum'
  }
  // «Минимум пика тепла» — min по суточному максимуму (12 круг).
  if (
    frame != null &&
    gateMinWord &&
    gateMaxWord &&
    ['forecast.temperature_max', 'weather.temperature'].includes(frame.metric)
  ) {
    frame.aggregate = 'min'
  }
  // «Самый грязный момент по энергии» — максимум углеродоёмкости;
  // «самый чистый» — минимум (микро-круг 3).
  if (frame != null && ['energy.intensity', 'energy.intensity_forecast'].includes(frame.metric)) {
    if (airWord('гряз')) {
      frame.aggregate = 'max'
    } else if (airWord('чист') && airWord('момент')) {
      frame.aggregate = 'min'
    }
  }
  // «Смешанные страны …» — агрегат Всемирного банка, не страна (микро-круг 3):
  // код ISO внутри подписи агрегата страной не узнаётся.
  if (airWord('смешанные') && airWord('стран')) {
    return {
      outcome: 'refuse',
      frame: null,
      reason: '«Смешанные страны» — это не страна, а агрегат Всемирного банка; назовите страну',
      known: knownEntityValues('country'),
      alternatives: [],
      understood,
    }
  }

  // 5. Все узнанные виды сущностей и слова-роды сразу: любой вид, который
  //    показатель не потребляет, — уточнение или отказ, даже если другой вид
  //    потреблён («история в википедии про python» — не лента).
  const missKinds: EntityKind[] = []
  for (const [kind, values] of Object.entries(frame?.entities ?? {})) {
    if (kind !== descriptor.entityKind && (values?.length ?? 0) > 0) {
      missKinds.push(kind as EntityKind)
    }
  }
  for (const hint of decided.kindHints) {
    if (descriptor.entityKind != null && hint.kinds.includes(descriptor.entityKind)) {
      continue
    }
    // Слово рода, объяснённое самим победителем («записей» у «Записей в
    // хранилище»), — не посторонний вид, а название показателя.
    if (matchesMetricWord(descriptor.id, hint.word)) {
      continue
    }
    if (!missKinds.some((kind) => hint.kinds.includes(kind))) {
      missKinds.push(hint.kinds[0]!)
    }
  }
  const unconsumed = frame == null ? null : (missKinds[0] ?? null)
  if (unconsumed != null) {
    const others = metricsForKind(unconsumed, descriptor.id)
    const entity =
      decided.entityLabels.find((item) => item.kind === unconsumed)?.label ??
      entityKindWord(unconsumed)
    // Восьмой круг (класс 1): между разными предметами перестановка не
    // отвечает — только уточнение с чипами связанного показателя. Если
    // связанного нет, а величина вопроса названа словами победителя —
    // сущность чужого вида: «Риги — такой экономики нет». Слова действия
    // и периода («сколько», «дней») уликами связи не считаются; узнанная
    // сущность («атом» при owid-перестановке) — считается предметом.
    const related = others.filter((other) =>
      decided.question.tokens.some(
        (token) =>
          !isStopWord(token.word) &&
          !isDomainWord(token.word) &&
          !GREETING_WORDS.has(token.word) &&
          metricWordLevel(other.id, token.word) === 1,
      ),
    )
    if (related.length > 0) {
      // Перестановка fuel_share → owid по рейтингу без страны (девятый круг):
      // вид топлива назван как предмет («атом», «зелёная»), а срез другой —
      // ответ по owid-показателю честен («где атом занимает самую большую долю»).
      if (decided.owidRankSwap && unconsumed === 'fuel') {
        return {
          outcome: 'answer',
          frame: decided.bestFrame() as Frame,
          reason: null,
          known: [],
          alternatives: related.slice(0, 1).map((other) => ({
            axis: 'metric' as const,
            label: other.label,
            frame: decided.frameForMetric(other.id) as Frame,
          })),
          understood: buildUnderstood(decided, decided.metric.choice),
        }
      }
      const alternatives = related.slice(0, 2).map((other) => ({
        axis: 'metric' as const,
        label: other.label,
        frame: decided.frameForMetric(other.id) as Frame,
      }))
      const know =
        related.length === 1
          ? `только «${decap(related[0]!.label)}»`
          : `${related.length} ${pluralRu(related.length, ['показатель', 'показателя', 'показателей'])}`
      return {
        outcome: 'clarify',
        frame,
        reason: `про ${entity} умею ${know}`,
        known: [],
        alternatives,
        understood,
      }
    }
    // Род без величины (восьмой круг): «самая солнечная страна» — показателя
    // о такой величине нет; слова-рода не запускают рейтинг сами по себе.
    const fromHint = !decided.entityLabels.some((item) => item.kind === unconsumed)
    if (fromHint) {
      return {
        outcome: 'refuse',
        frame: null,
        reason: `такого показателя нет: ${decap(descriptor.label.toLowerCase())} — не про ${entityKindWord(unconsumed)}`,
        known: [],
        alternatives: [],
        understood,
      }
    }
    if (decided.evidenceLevel === 1 && descriptor.entityKind != null) {
      // «Курс доллара в Минске / Беларуси»: место — не валюта; курсы ЕЦБ едины.
      // Если валюта уже названа (доллар), город/страну отбрасываем и отвечаем:
      // курс от места не зависит. Без валюты — отказ с подсказкой назвать её.
      if (descriptor.id === 'fx.rate' && unconsumed !== 'currency') {
        const currencies = frame?.entities.currency ?? []
        const placeKind =
          unconsumed === 'location' || unconsumed === 'country' || unconsumed === 'economy'
        if (frame != null && placeKind && currencies.length > 0) {
          return {
            outcome: 'answer',
            frame: { ...frame, entities: { currency: [...currencies] } },
            reason: null,
            known: [],
            alternatives: [],
            understood,
          }
        }
        const area = unconsumed === 'location' ? 'города' : 'страны'
        const place = unconsumed === 'location' ? 'город' : 'страна'
        return {
          outcome: 'refuse',
          frame: null,
          reason: `«${entity}» — ${place}, а курс валюты от ${area} не зависит: ЕЦБ публикует единый курс к евро. Назовите валюту — например, «какой курс доллара к евро?»`,
          known: knownEntityValues('currency'),
          alternatives: [],
          understood,
        }
      }
      // Девятый круг: известные города (Рига, Москва) — не «неизвестная
      // экономика»; причина называет предмет честно.
      const kindPhrase =
        descriptor.entityKind === 'economy' && unconsumed === 'location'
          ? 'страной — знаю экономики по странам'
          : entityKindWord(descriptor.entityKind)
      const reasonText =
        kindPhrase === 'страной — знаю экономики по странам'
          ? `«${entity}» — город, а не ${kindPhrase}`
          : `«${entity}» — такой ${kindPhrase} нет в данных оракула`
      return {
        outcome: 'refuse',
        frame: null,
        reason: reasonText,
        known: knownEntityValues(descriptor.entityKind),
        alternatives: [],
        understood,
      }
    }
    if (others.length === 0) {
      return {
        outcome: 'refuse',
        frame,
        reason: `${descriptor.label} не учитывает ${entityKindWord(unconsumed)} — ${entity} ему не нужен`,
        known: knownEntityValues(unconsumed),
        alternatives: [],
        understood,
      }
    }
    const alternatives = others.slice(0, 2).map((other) => ({
      axis: 'metric' as const,
      label: other.label,
      frame: decided.frameForMetric(other.id) as Frame,
    }))
    const know =
      others.length === 1
        ? `только «${decap(others[0]!.label)}»`
        : `${others.length} ${pluralRu(others.length, ['показатель', 'показателя', 'показателей'])}`
    return {
      outcome: 'clarify',
      frame,
      reason: `про ${entity} умею ${know}`,
      known: [],
      alternatives,
      understood,
    }
  }

  // 12. Праздники без названной страны (девятый круг): календарь у каждой
  //     страны свой — уточнение со странами, а не тишина. С названной
  //     страной ответ считается как обычно (год тоже подходит).
  if (
    (descriptor.id === 'holidays.count' || descriptor.id === 'holidays.next') &&
    (frame?.entities.economy?.length ?? 0) === 0
  ) {
    return {
      outcome: 'clarify',
      frame,
      reason: 'назовите страну — у каждой свой календарь праздников',
      known: knownEntityValues('economy'),
      alternatives: [],
      understood,
    }
  }

  // 6. Спрошен агрегат, которого показатель не поддерживает — что умеет + кто умеет.
  // Исключение — сумма по ряду: движок считает SUM по числовой колонке ряда,
  // каталог не обязан декларировать «sum» (просмотры, осадки).
  // Режимы compare и rank (девятый круг): сравнение и ранжирование идут по
  // виду сущности для любого показателя — агрегат при них уже по смыслу
  // вопроса («безработица выше — в Польше или в Литве»).
  const sumBySeries =
    decided.aggregate.choice === 'sum' &&
    descriptor.kind === 'series' &&
    descriptor.series != null &&
    !/\bcount\s*\(/i.test(descriptor.series.value) &&
    descriptor.series.value !== '1'
  // Изменение движок тоже считает по числовой колонке ряда (микро-круг 2:
  // «теплеет или холодает», «чище или грязнее» — изменение по любому ряду).
  const changeBySeries =
    decided.aggregate.choice === 'change' &&
    descriptor.kind === 'series' &&
    descriptor.series != null &&
    !/\bcount\s*\(/i.test(descriptor.series.value) &&
    descriptor.series.value !== '1'
  const modeTable = frame?.mode === 'compare' || frame?.mode === 'rank'
  if (
    !modeTable &&
    descriptor.custom == null &&
    !sumBySeries &&
    !changeBySeries &&
    !descriptor.supports.includes(decided.aggregate.choice)
  ) {
    const alternatives: GateAlternative[] = descriptor.supports.slice(0, 2).map((aggregate) => ({
      axis: 'aggregate' as const,
      label: UNDERSTOOD_AGGREGATE[aggregate],
      frame: { ...frame, aggregate } as Frame,
    }))
    const others = metricCatalog.filter(
      (other) =>
        other.id !== descriptor.id &&
        other.supports.includes(decided.aggregate.choice) &&
        other.entityKind === descriptor.entityKind &&
        (descriptor.entityKind == null ||
          (decided.entities[descriptor.entityKind] ?? []).length > 0),
    )
    for (const other of others.slice(0, 1)) {
      alternatives.push({
        axis: 'metric',
        label: other.label,
        frame: decided.frameForMetric(other.id) as Frame,
      })
    }
    return {
      outcome: 'clarify',
      frame,
      reason: `${decap(descriptor.label)} не умеет «${UNDERSTOOD_AGGREGATE[decided.aggregate.choice]}» — умею ${aggregateNames(descriptor.supports)}`,
      known: [],
      alternatives,
      understood,
    }
  }

  // 6а. Необъяснённые содержательные слова: неверный ответ хуже молчания.
  //     Два и больше посторонних слова при названном показателе — вопрос не
  //     разобран, тишина честнее догадки. Одно — верх уточнения.
  if (decided.unexplainedContent.length >= 2) {
    return {
      outcome: 'none',
      frame: null,
      reason: null,
      known: [],
      alternatives: [],
      understood,
    }
  }
  if (decided.unexplainedContent.length === 1) {
    const example =
      alternativesExample(decided) ?? `${decap(descriptor.label.toLowerCase())} сейчас`
    return {
      outcome: 'clarify',
      frame,
      reason: `Не понял, как «${decided.unexplainedContent[0] ?? ''}» относится к ${decap(descriptor.label.toLowerCase())}. Спросите, например: «${example}»`,
      known: [],
      alternatives: [],
      understood,
    }
  }

  // 6б. Уровень свидетельств победителя: нечёткое (опечатка) — верх уточнения,
  //     слабое (трёхбуквенная схожесть) — тишина.
  if (decided.evidenceLevel === 3) {
    return { outcome: 'none', frame: null, reason: null, known: [], alternatives: [], understood }
  }
  if (decided.evidenceLevel === 2 && decided.metric.confidence >= GATES.answer) {
    return {
      outcome: 'clarify',
      frame,
      reason: `похоже на «${decap(descriptor.label)}» — уточните`,
      known: [],
      alternatives: [],
      understood,
    }
  }

  // 6в. Равенство сильных свидетелей двух показателей — не «может быть»,
  //     а уточнение с двумя вариантами. Исключение (седьмой круг): ничья
  //     родственников одного семейства без различающих слов разрешается
  //     каноническим показателем семейства — он и отвечает.
  //     Ничья, где подпись соперника — часть подписи победителя («ветер»
  //     внутри «скорость солнечного ветра»), — не ничья: победитель отвечает
  //     (девятый круг). Причина уточнения называет обоих близнецов.
  if (decided.strongTie) {
    const canonicalAnswer = canonicalTieAnswer(decided, descriptor)
    if (canonicalAnswer != null) {
      return canonicalAnswer
    }
    const rivalSubset = decided.levels.some((row) => {
      if (row.id === descriptor.id || row.level !== 1 || row.score <= 0) {
        return false
      }
      const other = findMetric(row.id)
      if (other == null || other.sourceId === descriptor.sourceId) {
        // Соперник того же источника («землетрясения» и «ближайшее») —
        // разные предметы, уточнение остаётся (восьмой круг).
        return false
      }
      const winnerKeys = labelKeysOf(descriptor.label)
      for (const key of labelKeysOf(other.label)) {
        if (!winnerKeys.has(key)) {
          return false
        }
      }
      return true
    })
    if (rivalSubset) {
      return {
        outcome: 'answer',
        frame,
        reason: null,
        known: [],
        alternatives: [],
        understood,
      }
    }
    // Варианты — только родственники: показатели с общим словом подписи
    // («обе инфляции»); посторонний кандидат («Температура воздуха» при
    // инфляции) вариантом не считается.
    const twinKeys = labelKeysOf(descriptor.label)
    const rivalTwins = decided.metric.probabilities
      .filter((variant) => variant.id !== decided.metric.choice && variant.id !== NOT_MENTIONED)
      .filter((variant) => {
        const other = findMetric(variant.id)
        if (other == null) {
          return false
        }
        for (const key of labelKeysOf(other.label)) {
          if (twinKeys.has(key)) {
            return true
          }
          for (const winKey of twinKeys) {
            if (keysMatch(key, winKey)) {
              return true
            }
          }
        }
        return false
      })
      .slice(0, 2)
    const rivalVariants =
      rivalTwins.length > 0
        ? rivalTwins
        : decided.metric.probabilities
            .filter(
              (variant) => variant.id !== decided.metric.choice && variant.id !== NOT_MENTIONED,
            )
            .slice(0, 1)
    const rivalAlternatives = rivalVariants.map((variant) => {
      const other = findMetric(variant.id)
      return {
        axis: 'metric' as const,
        label: other?.label ?? variant.id,
        frame: decided.frameForMetric(variant.id) as Frame,
      }
    })
    // Первым вариантом — сам победитель: иначе на «население или продолжительность
    // жизни?» чипом нельзя было выбрать «население» и приходилось соглашаться
    // с соперником. Причина уточнения при этом по-прежнему называет соперника.
    const winnerFrame = frame ?? (decided.frameForMetric(descriptor.id) as Frame)
    const alternatives = [
      { axis: 'metric' as const, label: descriptor.label, frame: winnerFrame },
      ...rivalAlternatives,
    ]
    // Победитель объясняет вопрос словами, которых нет у соперника
    // («в генерации» — доля топлива, не возобновляемая энергетика) —
    // ничья снимается в его пользу (девятый круг). Доменные слова
    // («генерации») — легальные различающие слова предмета.
    const winnerOwnWord = decided.question.tokens.some((token) => {
      if (decided.consumed[token.index] || isStopWord(token.word)) {
        return false
      }
      return (
        metricWordLevel(descriptor.id, token.word) === 1 &&
        decided.levels.every((row) => {
          if (row.id === descriptor.id) {
            return true
          }
          const other = findMetric(row.id)
          return other == null || metricWordLevel(other.id, token.word) !== 1
        })
      )
    })
    if (winnerOwnWord) {
      return {
        outcome: 'answer',
        frame,
        reason: null,
        known: [],
        alternatives: [],
        understood,
      }
    }
    // Причина уточнения называет обоих близнецов словами человека
    // (девятый круг): «ВВП — уровень или рост?», «инфляция — по Евростату
    // за месяц или годовая по Всемирному банку?»; без специальной фразы —
    // «это про „A“ или про „B“?».
    const rivalMetrics = rivalAlternatives.map((alternative) => alternative.frame.metric)
    const twinPhrases: Record<string, string> = {
      'eurostat.gdp_growth|macro.gdp': 'ВВП — уровень или рост?',
      'eurostat.inflation|macro.inflation':
        'инфляция — по Евростату за месяц или годовая по Всемирному банку?',
    }
    const hasGdpTwin =
      descriptor.id === 'eurostat.gdp_growth' ||
      descriptor.id === 'macro.gdp' ||
      rivalMetrics.includes('eurostat.gdp_growth') ||
      rivalMetrics.includes('macro.gdp')
    const hasInflationTwin =
      descriptor.id === 'eurostat.inflation' ||
      descriptor.id === 'macro.inflation' ||
      rivalMetrics.includes('eurostat.inflation') ||
      rivalMetrics.includes('macro.inflation')
    const twinPhrase = hasGdpTwin
      ? twinPhrases['eurostat.gdp_growth|macro.gdp']
      : hasInflationTwin
        ? twinPhrases['eurostat.inflation|macro.inflation']
        : null
    const rivalLabel = rivalAlternatives[0]?.label ?? ''
    const reasonText =
      twinPhrase ??
      (rivalLabel.length > 0
        ? `это про «${decap(descriptor.label.toLowerCase())}» или про «${decap(rivalLabel.toLowerCase())}»?`
        : `это про «${decap(descriptor.label)}» или про другой показатель?`)
    return {
      outcome: 'clarify',
      frame,
      reason: reasonText,
      known: [],
      alternatives,
      understood,
    }
  }

  // 7. Уверенность ниже верхней — уточнение: рамка догадки + два варианта.
  //    Варианты — только близнецы: показатели с общим содержательным словом
  //    подписи («обе инфляции»); случайный второй кандидат («продолжительность
  //    жизни» при инфляции) вариантом не считается.
  //    Победитель без собственных слов описания (только род-подсказка,
  //    «самая солнечная страна») — показателя нет: отказ (восьмой круг).
  if (decided.evidenceLevel === 0) {
    return {
      outcome: 'refuse',
      frame: null,
      reason: 'такого показателя нет — уточните, о какой величине речь',
      known: [],
      alternatives: [],
      understood,
    }
  }
  // 7а. Общее правило (микро-круг): ответ при уверенности ниже 0,6 — только
  //     когда величина названа явно, сильным свидетельством её слова
  //     (уровень 1); свидетельства слов-родов («мире», «случилось») —
  //     уточнение с вариантами, не число одного показателя.
  if (decided.metric.confidence < 0.6 && decided.evidenceLevel !== 1) {
    const alternatives = decided.metric.probabilities
      .filter((variant) => variant.id !== decided.metric.choice && variant.id !== NOT_MENTIONED)
      .slice(0, 2)
      .map((variant) => {
        const other = findMetric(variant.id)
        return {
          axis: 'metric' as const,
          label: other?.label ?? variant.id,
          frame: decided.frameForMetric(variant.id) as Frame,
        }
      })
    return {
      outcome: 'clarify',
      frame,
      reason: `это про «${decap(descriptor.label.toLowerCase())}» или про другой показатель?`,
      known: [],
      alternatives,
      understood,
    }
  }
  if (decided.metric.confidence < GATES.answer) {
    const twinKeys = labelKeysOf(descriptor.label)
    const alternatives = decided.metric.probabilities
      .filter((variant) => variant.id !== decided.metric.choice && variant.id !== NOT_MENTIONED)
      .filter((variant) => {
        const other = findMetric(variant.id)
        if (other == null) {
          return false
        }
        const otherKeys = labelKeysOf(other.label)
        for (const key of otherKeys) {
          if (twinKeys.has(key)) {
            return true
          }
          for (const twinKey of twinKeys) {
            if (keysMatch(key, twinKey)) {
              return true
            }
          }
        }
        return false
      })
      .slice(0, 2)
      .map((variant) => {
        const other = findMetric(variant.id)
        return {
          axis: 'metric' as const,
          label: other?.label ?? variant.id,
          frame: decided.frameForMetric(variant.id) as Frame,
        }
      })
    return {
      outcome: 'clarify',
      frame,
      reason:
        entityValuesText(decided).length > 0
          ? `уточните показатель — похоже на «${decap(descriptor.label)}»`
          : null,
      known: [],
      alternatives,
      understood,
    }
  }

  return { outcome: 'answer', frame, reason: null, known: [], alternatives: [], understood }
}
