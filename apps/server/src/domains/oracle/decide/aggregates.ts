/**
 * Общий словарь действий над рядом — один на все источники: сейчас · среднее ·
 * максимум/пик/рекорд · минимум · сколько было · какая запись самая · изменение ·
 * относительно обычного · лучшее время · сравнение. Плюс полярные слова
 * (сильный–слабый, высокий–низкий…), которые вместе с worse показателя дают
 * максимум или минимум, и маркеры ранжирования, сравнения и направления.
 * Словарь не привязан к источнику: новые показатели наследуют его целиком.
 */

import type { Aggregate, Direction } from '../catalog.js'
import { wordMatches } from './stem.js'
import type { Question } from './text.js'

export interface AggregateHit {
  aggregate: Aggregate
  /** Номер слова вопроса, с которого началась фраза. */
  index: number
  /** Сколько слов заняла фраза словаря. */
  length: number
  /** Слова действия без содержания: свидетельством описаний не служат. */
  pure: boolean
  /** Слабое счётное слово: без «было/случилось» счётом не командует. */
  weak: boolean
}

interface Entry {
  words: string[]
  aggregate: Aggregate
  /** Слова действия без содержания: в свидетельства описаний не идут. */
  pure?: boolean
  /** Слабое действие: «сколько» без «было/случилось» — не команда счёта. */
  weak?: boolean
}

/** Фразы словаря действий: длинные — вперёд. */
export const PHRASES: ReadonlyArray<Entry> = [
  { words: ['до', 'скольки'], aggregate: 'min', pure: true },
  { words: ['до', 'скольких'], aggregate: 'min', pure: true },
  { words: ['сколько', 'было'], aggregate: 'count', pure: true },
  { words: ['сколько', 'стоит'], aggregate: 'last', pure: true },
  { words: ['сколько', 'будет'], aggregate: 'last', pure: true },
  { words: ['сколько', 'выпадет'], aggregate: 'sum', pure: true },
  { words: ['сколько', 'дают'], aggregate: 'last', pure: true },
  { words: ['сколько', 'даёт'], aggregate: 'last', pure: true },
  { words: ['сколько', 'нужно'], aggregate: 'last', pure: true },
  { words: ['в', 'среднем'], aggregate: 'avg', pure: true },
  { words: ['относительно', 'обычного'], aggregate: 'vs_normal', pure: true },
  { words: ['относительно', 'нормы'], aggregate: 'vs_normal', pure: true },
  { words: ['чем', 'обычного'], aggregate: 'vs_normal', pure: true },
  { words: ['чем', 'обычно'], aggregate: 'vs_normal', pure: true },
  { words: ['к', 'норме'], aggregate: 'vs_normal', pure: true },
  { words: ['отклонение', 'от', 'нормы'], aggregate: 'vs_normal', pure: true },
  { words: ['отклонение', 'нормы'], aggregate: 'vs_normal', pure: true },
  { words: ['какая', 'запись', 'самая'], aggregate: 'top', pure: true },
  { words: ['самая', 'популярная'], aggregate: 'top', pure: false },
  { words: ['самая', 'обсуждаемая'], aggregate: 'top', pure: false },
  // «Самая горячая история / хайповая» — запись ленты по очкам (11 круг).
  { words: ['самая', 'горячая'], aggregate: 'top', pure: false },
  { words: ['самый', 'горячий'], aggregate: 'top', pure: false },
  // «Стало ли больше / меньше» — вопрос об изменении, а не о значении.
  { words: ['стало', 'больше'], aggregate: 'change', pure: true },
  { words: ['стало', 'меньше'], aggregate: 'change', pure: true },
  { words: ['стала', 'больше'], aggregate: 'change', pure: true },
  { words: ['стала', 'меньше'], aggregate: 'change', pure: true },
  { words: ['стали', 'больше'], aggregate: 'change', pure: true },
  { words: ['стали', 'меньше'], aggregate: 'change', pure: true },
  // «По сравнению с предыдущим периодом» — фраза изменения, не сравнение.
  { words: ['по', 'сравнению'], aggregate: 'change', pure: true },
  { words: ['предыдущим', 'периодом'], aggregate: 'change', pure: true },
  // «Как распределена топливная смесь» — сравнение всех значений вида.
  { words: ['распределена'], aggregate: 'compare', pure: true },
  { words: ['распределение'], aggregate: 'compare', pure: true },
  // «По сравнению с предыдущим периодом» — фраза изменения (слова в WORDS).
  { words: ['самая', 'читаемая'], aggregate: 'top', pure: false },
  // «Какую страницу чаще всего открывали / популярнее всех» — запись по
  // просмотрам (12 микро-круг 4).
  { words: ['чаще', 'всего'], aggregate: 'top', pure: false },
  { words: ['популярнее', 'всех'], aggregate: 'top', pure: false },
  { words: ['какая', 'статья', 'самая'], aggregate: 'top', pure: false },
  { words: ['самое', 'читаемое'], aggregate: 'top', pure: false },
  { words: ['лучшее', 'время'], aggregate: 'best_time', pure: true },
  { words: ['когда', 'лучше'], aggregate: 'best_time', pure: true },
  { words: ['когда', 'чище'], aggregate: 'best_time', pure: true },
  { words: ['когда', 'выгоднее'], aggregate: 'best_time', pure: true },
  { words: ['когда', 'самое', 'чистое'], aggregate: 'best_time', pure: false },
  { words: ['выгоднее', 'всего'], aggregate: 'best_time', pure: true },
  { words: ['больше', 'всех'], aggregate: 'max', pure: true },
  { words: ['сильнее', 'всех'], aggregate: 'max', pure: true },
  { words: ['меньше', 'всех'], aggregate: 'min', pure: true },
  { words: ['быстрее', 'всех'], aggregate: 'max', pure: true },
  { words: ['сильнее', 'прочих'], aggregate: 'max', pure: true },
  { words: ['больше', 'всего'], aggregate: 'top', pure: false },
  { words: ['меньше', 'всего'], aggregate: 'min', pure: true },
  { words: ['как', 'менял'], aggregate: 'change', pure: true },
  { words: ['как', 'менялась'], aggregate: 'change', pure: true },
  { words: ['на', 'первом', 'месте'], aggregate: 'top', pure: false },
  { words: ['первая', 'по'], aggregate: 'top', pure: false },
  { words: ['первый', 'по'], aggregate: 'top', pure: false },
  { words: ['какое', 'время'], aggregate: 'best_time', pure: true },
  { words: ['в', 'котором', 'часу'], aggregate: 'best_time', pure: true },
]

/** Отдельные слова словаря. */
export const WORDS: ReadonlyArray<Entry> = [
  { words: ['сейчас'], aggregate: 'last' },
  { words: ['щас'], aggregate: 'last' },
  // «Как распределена топливная смесь» — сравнение всех значений вида.
  { words: ['распределена'], aggregate: 'compare', pure: true },
  { words: ['распределение'], aggregate: 'compare', pure: true },
  { words: ['средн'], aggregate: 'avg' },
  { words: ['максимум'], aggregate: 'max' },
  { words: ['максимальн'], aggregate: 'max' },
  { words: ['пик'], aggregate: 'max' },
  { words: ['пиков'], aggregate: 'max' },
  { words: ['рекорд'], aggregate: 'max' },
  { words: ['наибольш'], aggregate: 'max' },
  { words: ['минимум'], aggregate: 'min' },
  { words: ['минимальн'], aggregate: 'min' },
  { words: ['наименьш'], aggregate: 'min' },
  { words: ['количество'], aggregate: 'count' },
  { words: ['числ'], aggregate: 'count' },
  { words: ['сколько'], aggregate: 'count', pure: true, weak: true },
  { words: ['случилось'], aggregate: 'count', pure: false },
  { words: ['произошло'], aggregate: 'count', pure: false },
  { words: ['появилось'], aggregate: 'count', pure: false },
  { words: ['изменение'], aggregate: 'change' },
  { words: ['изменил'], aggregate: 'change' },
  { words: ['менял'], aggregate: 'change' },
  { words: ['вырос'], aggregate: 'change' },
  { words: ['подрос'], aggregate: 'change' },
  { words: ['стих'], aggregate: 'change' },
  { words: ['затих'], aggregate: 'change' },
  { words: ['подорожал'], aggregate: 'change' },
  { words: ['подешевел'], aggregate: 'change' },
  { words: ['ускор'], aggregate: 'change' },
  { words: ['замедл'], aggregate: 'change' },
  { words: ['поднял'], aggregate: 'change' },
  { words: ['уронил'], aggregate: 'change' },
  { words: ['охватил'], aggregate: 'change' },
  { words: ['усилил'], aggregate: 'change' },
  { words: ['упал'], aggregate: 'change' },
  { words: ['окреп'], aggregate: 'change' },
  { words: ['ослаб'], aggregate: 'change' },
  { words: ['снизил'], aggregate: 'change' },
  { words: ['динамика'], aggregate: 'change' },
  { words: ['рост'], aggregate: 'change' },
  { words: ['падение'], aggregate: 'change' },
  { words: ['падает'], aggregate: 'change' },
  { words: ['растут'], aggregate: 'change' },
  { words: ['растёт'], aggregate: 'change' },
  { words: ['снижаются'], aggregate: 'change' },
  { words: ['снижается'], aggregate: 'change' },
  { words: ['назад'], aggregate: 'change', pure: true, weak: true },
  { words: ['скакнул'], aggregate: 'change', pure: false },
  { words: ['подскочил'], aggregate: 'change', pure: false },
  { words: ['взлетел'], aggregate: 'change', pure: false },
  { words: ['теплеет'], aggregate: 'change', pure: false },
  { words: ['потеплеет'], aggregate: 'change', pure: false },
  { words: ['холодает'], aggregate: 'change', pure: false },
  { words: ['похолодает'], aggregate: 'change', pure: false },
  { words: ['обычн'], aggregate: 'vs_normal' },
  { words: ['норм'], aggregate: 'vs_normal' },
  { words: ['оптимальн'], aggregate: 'best_time' },
  { words: ['благоприятн'], aggregate: 'best_time' },
  { words: ['сумм'], aggregate: 'sum' },
  { words: ['выпадет'], aggregate: 'sum', pure: false },
  { words: ['прибав'], aggregate: 'change' },
  { words: ['потер'], aggregate: 'change' },
  { words: ['сравн'], aggregate: 'compare' },
  { words: ['против'], aggregate: 'compare' },
  { words: ['топ'], aggregate: 'top' },
]

/** Полярные пары: хорошая сторона и плохая. */
export interface PolarSide {
  side: 'good' | 'bad'
  stems: string[]
}

const POLAR_PAIRS: ReadonlyArray<{ good: string[]; bad: string[] }> = [
  { good: ['чист', 'чище', 'чистейший'], bad: ['грязн', 'грязнее', 'грязнейший', 'загрязн'] },
  { good: ['хорош', 'лучше', 'лучший'], bad: ['плох', 'хуже', 'худш', 'худший'] },
  { good: ['тепл', 'теплее', 'теплейший'], bad: ['холодн', 'холоднее', 'холоднейший'] },
]

/**
 * Слова-магнитуды: «высокий / большой / дорогой» — про размер значения
 * напрямую (восьмой круг): «самая высокая безработица» и «самое дорогое
 * электричество» — максимум, «дешевле всех» — минимум, независимо от того,
 * что «хорошо» для показателя.
 */
const MAGNITUDE_SIDES: ReadonlyArray<{ side: 'high' | 'low'; stems: string[] }> = [
  {
    side: 'high',
    stems: [
      'крепк',
      'крепче',
      'крепчайший',
      'мощн',
      'мощнее',
      'мощнейший',
      // «Сильный ветер / буря / толчок» — размер значения события, не «хорошо».
      'сильн',
      'сильнее',
      'сильнейший',
      // «Богатая страна», «дикая инфляция», «впереди», «шире» — величина вверх.
      'богат',
      'дик',
      'вперед',
      'шир',
      // Величина вверх: «высокая безработица», «большая страна», «дороже».
      'высок',
      'выше',
      'высоченный',
      'больш',
      'больше',
      'более',
      'дорог',
      'дороже',
      'дорогущий',
      // «Самый дождливый день / город» — размер выпавших осадков (ров 3,
      // калибровка: superlative осадков обязан отвечать максимумом, не суммой).
      'дождлив',
    ],
  },
  {
    side: 'low',
    stems: [
      'слаб',
      'слабее',
      'слабейший',
      // Величина вниз: «низкая безработица», «бедная страна», «дешевле всех».
      'низк',
      'ниже',
      'низший',
      'мал',
      'меньш',
      'меньше',
      'бедн',
      'беднее',
      'дешев',
      'дешевле',
      'дешевый',
    ],
  },
]

/** Маркеры ранжирования: «какая … самая», «лидирует», «топ», «у кого». */
const RANK_EXACT = new Set([
  'лидирует',
  'возглавляет',
  'топ',
  'первая',
  'первый',
  'рекордсмен',
  'кто',
  'впереди',
])
const RANK_PREFIX = ['лидер', 'главн', 'рейтинг']
const SUPERLATIVE_PREFIX = 'сам'

/** Глаголы «когда лучше …»: «когда поехать / включить / запустить» — лучшее время. */
const WHEN_VERB_STEMS = ['включ', 'запуст', 'поеха', 'выех', 'гул', 'прогул', 'выйти', 'выхо']

/** Маркеры сравнения сущностей: «сравни», «или», «против», «где чище».
 *  Полярные сравнительные («дороже», «выше») тоже сравнивают пару (девятый круг). */
export const COMPARE_WORDS = new Set([
  'сравни',
  'сравните',
  'сравнить',
  'сравнение',
  'против',
  'или',
  'дороже',
  'дешевле',
  'выше',
  'ниже',
  // «Насколько население Германии отличается от французского» — сравнение
  // пары (blind-3).
  'отличается',
  'отличается?',
  'разница',
  'разницу',
  'различия',
])

/** Направление: вверх — «вырос», вниз — «упал». */
const DIRECTION_UP = [
  'вырос',
  'подорожал',
  'окреп',
  'усилил',
  'охватил',
  'поднимал',
  'подрос',
  'растут',
  'теплеет',
  'потеплеет',
  'скакнул',
  'подскочил',
  'взлетел',
  'быстрее',
]
const DIRECTION_DOWN = [
  'упал',
  'подешевел',
  'ослаб',
  'снизил',
  'падает',
  'холодает',
  'похолодает',
  'опустил',
  'медленнее',
  'меньше',
  'потер',
]

/** Противоположные слова изменения в вопросе («растут или снижаются»)? */
export function hasOppositeDirections(question: Question): { up: boolean; down: boolean } {
  let up = false
  let down = false
  for (const token of question.tokens) {
    if (DIRECTION_UP.some((stem) => wordMatches(token.word, stem))) {
      up = true
    }
    if (DIRECTION_DOWN.some((stem) => wordMatches(token.word, stem))) {
      down = true
    }
  }
  // «Стало больше или меньше, чем было» — та же пара противоположных слов.
  for (let i = 0; i + 2 < question.tokens.length + 1; i += 1) {
    const left = question.tokens[i]?.word ?? ''
    if (left === 'больше' || left === 'выше' || left === 'прибавилось') {
      for (let j = i + 1; j <= i + 3 && j < question.tokens.length; j += 1) {
        const right = question.tokens[j]?.word ?? ''
        if (right === 'меньше' || right === 'ниже' || right === 'убавилось') {
          up = true
          down = true
        }
      }
    }
  }
  return { up, down }
}

/**
 * Приоритет при споре слов: «сколько сейчас» — счёт, «какая температура
 * сейчас самая высокая» — максимум; «сейчас» — самое слабое слово.
 */
export const AGGREGATE_PRIORITY: ReadonlyArray<Aggregate> = [
  'vs_normal',
  'best_time',
  'avg',
  'sum',
  'max',
  'min',
  'count',
  'top',
  'change',
  'compare',
  'last',
]

export interface PolarHit {
  side: 'good' | 'bad' | 'high' | 'low'
  /** Полярные слова, найденные в вопросе. */
  words: string[]
  index: number
}

export interface AggregateScan {
  hits: AggregateHit[]
  polar: PolarHit | null
  /** «какая … самая», «у кого», «лидирует», «больше всех» — ранжирование сущностей. */
  rank: number
  /** «сравни», «или» + две сущности, «где чище» — сравнение сущностей. */
  compare: number
  direction: Direction
  /** В вопросе есть слово «когда» — с полярным «лучше/чище» даёт лучшее время. */
  when: boolean
  /** «когда лучше поехать / включить» — лучшее время без полярных слов. */
  whenVerb: boolean
}

const phraseAt = (question: Question, i: number, words: string[]): boolean => {
  for (let k = 0; k < words.length; k += 1) {
    const token = question.tokens[i + k]
    if (token == null || !wordMatches(token.word, words[k] ?? '')) {
      return false
    }
  }
  return true
}

/**
 * Скан словаря агрегатов и полярных слов: фразы вперёд, затем отдельные слова;
 * несъеденные стоп-слова («насколько») словарь не триггерят.
 */
export function scanAggregates(
  question: Question,
  skip: (token: string) => boolean,
): AggregateScan {
  const { tokens } = question
  const hits: AggregateHit[] = []
  const eaten = new Set<number>()
  const mark = (hit: AggregateHit): void => {
    hits.push(hit)
    for (let k = hit.index; k < hit.index + hit.length; k += 1) {
      eaten.add(k)
    }
  }

  for (const entry of PHRASES) {
    for (let i = 0; i < tokens.length; i += 1) {
      if (eaten.has(i)) {
        continue
      }
      if (phraseAt(question, i, entry.words)) {
        mark({
          aggregate: entry.aggregate,
          index: i,
          length: entry.words.length,
          pure: entry.pure ?? true,
          weak: entry.weak ?? false,
        })
      }
    }
  }
  for (const entry of WORDS) {
    const word = entry.words[0] ?? ''
    for (let i = 0; i < tokens.length; i += 1) {
      if (eaten.has(i)) {
        continue
      }
      const token = tokens[i]
      // «Нормально дышать» — про качество воздуха, не сравнение с нормой:
      // «норм…» перед «дышать/дышится» не действие vs_normal (U010 blind-6).
      const normalBreath =
        entry.aggregate === 'vs_normal' &&
        entry.words[0] === 'норм' &&
        (token?.word.startsWith('нормальн') ?? false) &&
        (tokens[i + 1]?.word.startsWith('дыш') ?? false)
      if (token != null && !normalBreath && wordMatches(token.word, word)) {
        mark({
          aggregate: entry.aggregate,
          index: i,
          length: 1,
          pure: entry.pure ?? true,
          weak: entry.weak ?? false,
        })
      }
    }
  }

  // Полярные слова: сторона вопроса — хорошая или плохая; слова величины
  // («крепкий ветер») — сторона значения напрямую.
  let polar: PolarHit | null = null
  const polarWord = (side: PolarHit['side'], stem: string): void => {
    for (const token of tokens) {
      if (eaten.has(token.index) || skip(token.word)) {
        continue
      }
      if (wordMatches(token.word, stem)) {
        if (polar == null) {
          polar = { side, words: [token.word], index: token.index }
        } else if (!polar.words.includes(token.word)) {
          polar.words.push(token.word)
        }
      }
    }
  }
  for (const pair of POLAR_PAIRS) {
    for (const [side, stems] of [
      ['good', pair.good],
      ['bad', pair.bad],
    ] as const) {
      for (const stem of stems) {
        polarWord(side, stem)
      }
    }
  }
  for (const magnitude of MAGNITUDE_SIDES) {
    for (const stem of magnitude.stems) {
      polarWord(magnitude.side, stem)
    }
  }

  // Ранжирование: «самая/самый» (и «самых», «самую»), «лидирует», «топ»,
  // «у кого», «больше всех», «сильнее всех», «…всего» после сравнительной.
  // Превосходные «худший / лучший / наихудший» — тоже ранжирование: «худший
  // воздух» — максимум или минимум по worse, а не среднее.
  let rank = 0
  for (const token of tokens) {
    const word = token.word
    if (
      (word.startsWith(SUPERLATIVE_PREFIX) && word.length >= 5) ||
      RANK_EXACT.has(word) ||
      RANK_PREFIX.some((stem) => word.startsWith(stem)) ||
      word.startsWith('худш') ||
      word.startsWith('лучш') ||
      word.startsWith('наихудш') ||
      word.startsWith('наилуч') ||
      // «Популярные пакеты» — рейтинг, а не значение «популярность» одного.
      (word.startsWith('популярн') &&
        (word.endsWith('ые') || word.endsWith('ых') || word.endsWith('ым') || word.endsWith('ыми')))
    ) {
      rank = 1
    }
  }
  for (let i = 0; i + 1 < tokens.length; i += 1) {
    const phrase = `${tokens[i]?.word ?? ''} ${tokens[i + 1]?.word ?? ''}`
    if (
      phrase === 'больше всех' ||
      phrase === 'сильнее всех' ||
      phrase === 'меньше всех' ||
      phrase === 'больше всего' ||
      phrase === 'меньше всего' ||
      phrase === 'у кого' ||
      phrase === 'у какой' ||
      phrase === 'у каких' ||
      phrase === 'у какого'
    ) {
      rank = 1
    }
    const comparative = [
      'хуже',
      'лучше',
      'дешевле',
      'дороже',
      'сильнее',
      'слабее',
      'выше',
      'ниже',
      'дольше',
      'главнее',
      'быстрее',
      'медленнее',
      'грязнее',
      'чище',
      'теплее',
      'жарче',
      'холоднее',
      'популярнее',
      'востребованнее',
      'чаще',
      'спокойнее',
    ]
    if (
      comparative.includes(tokens[i]?.word ?? '') &&
      (tokens[i + 1]?.word === 'всего' || tokens[i + 1]?.word === 'всех')
    ) {
      rank = 1
    }
  }

  // Сравнение: слова-маркеры; «или» и «против» подтверждает пара сущностей (в decide).
  let compare = 0
  for (const token of tokens) {
    if (
      COMPARE_WORDS.has(token.word) ||
      token.word.startsWith('разниц') ||
      token.word.startsWith('различ') ||
      (token.word === 'где' && polar != null)
    ) {
      compare = 1
    }
  }
  for (let i = 0; i + 1 < tokens.length; i += 1) {
    if (tokens[i]?.word === 'во' && tokens[i + 1]?.word === 'сколько') {
      compare = 1
    }
  }

  // Направление.
  let direction: Direction = null
  for (const token of tokens) {
    if (DIRECTION_UP.some((stem) => wordMatches(token.word, stem))) {
      direction = 'up'
    }
    if (DIRECTION_DOWN.some((stem) => wordMatches(token.word, stem))) {
      direction = 'down'
    }
  }

  // Слово «когда»: с полярной стороной или глаголом действия («когда поехать»)
  // — лучшее время; с превосходной («когда дул самый крепкий») — экстремум.
  const when = tokens.some((token) => token.word === 'когда')
  const whenVerb =
    when &&
    tokens.some(
      (token) =>
        token.word !== 'когда' && WHEN_VERB_STEMS.some((stem) => token.word.startsWith(stem)),
    )

  return { hits, polar, rank, compare, direction, when, whenVerb }
}

/** Полярная сторона + worse показателя → максимум или минимум. */
export function polarAggregate(
  side: 'good' | 'bad' | 'high' | 'low',
  worse: 'higher' | 'lower' | null,
): Aggregate {
  // Величина («самый крепкий ветер») — направление значения напрямую.
  if (side === 'high') {
    return 'max'
  }
  if (side === 'low') {
    return 'min'
  }
  // хорошая сторона — лучше; хуже ли больше, подсказывает worse показателя
  if (side === 'good') {
    return worse === 'higher' ? 'min' : 'max'
  }
  return worse === 'higher' ? 'max' : 'min'
}
