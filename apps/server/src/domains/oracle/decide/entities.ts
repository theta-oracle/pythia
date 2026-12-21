/**
 * Сущности ищутся в вопросе напрямую по подписи, значению и псевдонимам —
 * найденные обязаны буквально стоять в вопросе (равенство или начало слова
 * с запасом на окончание). Валюты собираются в порядке упоминания: одна —
 * «к евро», две — [база, котировка]. Тема — свободный текст после «про / о /
 * об / на тему / тег». Всё, что стоит в вопросе с заглавной буквы или после
 * предлога места, но не узналось, — кандидат в неизвестные сущности.
 *
 * Слова подписей, встречающиеся у нескольких значений вида («доллар» у шести
 * валют), одиночными словами не узнаются — только в составе полной фразы
 * подписи или через собственный псевдоним значения.
 */

import { ENTITY_VALUES, type EntityKind, type EntityValue } from '../catalog.js'
import { learnedEntityForms } from '../learn/learned.js'
import {
  GREETING_WORDS,
  LABEL_LINKER_WORDS,
  PLACE_PREPOSITIONS,
  TOPIC_MARKERS,
  isContextVerb,
  isDomainWord,
  isFillerWord,
  isPeriodWord,
  isStopWord,
  isTopicBoundary,
  isTopicDictionaryPhrase,
  isVerbLike,
} from './dicts.js'
import { lemmaOf, morphParseOf, nounCaseOf, posOf, type MorphInfo } from './morph.js'
import { keysMatch, wordKey, wordMatches } from './stem.js'
import { normalizeQuestion, type Question, type Token } from './text.js'

export interface FoundEntity {
  kind: EntityKind
  value: string
  label: string
  /** Номер первого слова вопроса, узнавшего сущность. */
  index: number
}

export interface UnknownEntity {
  /** Слова вопроса, похожие на незнакомую сущность. */
  words: string[]
  /** Вероятность «это сущность, которой нет в словарях»: заглавное слово — 0.9, предлог — 0.6. */
  p: number
  /** Предположительный вид — для честного отказа («такого места нет»). */
  kind: EntityKind
}

/** Служебная фильтрация слов словаря: короткие, стоп-слова и слова-области не сущности. */
const isRealWord = (word: string): boolean => {
  if (word.length < 3 || isStopWord(word) || isDomainWord(word) || GREETING_WORDS.has(word)) {
    return false
  }
  // Наполнители («будьте добр», «примерно») тоже не сущности (11 круг).
  if (isFillerWord(word)) {
    return false
  }
  // Полярные слова сравнения («выше», «ниже», «больше») — не сущности, даже
  // если стоят в подписи значения вида («дохода выше среднего»).
  return !POLAR_NON_ENTITY.has(wordKey(word))
}

/** Основы полярных слов — сущностями не узнаются никогда. */
const POLAR_NON_ENTITY: ReadonlySet<string> = new Set(
  [
    'высокий',
    'выше',
    'высоченный',
    'низкий',
    'ниже',
    'большой',
    'больше',
    'более',
    'малый',
    'меньше',
    'меньший',
    'сильный',
    'сильнее',
    'слабый',
    'слабее',
    'дорогой',
    'дороже',
    'дешёвый',
    'дешевле',
    // служебные слова сравнительных оборотов («больше всего», «хуже всех»)
    'всего',
    'всех',
  ].map((word) => wordKey(word)),
)

/** Слова значения: явные (значение и псевдонимы) и слова подписи отдельно. */
interface EntryWords {
  explicit: string[]
  label: string[]
  /** Фразы: многословные псевдонимы и многословная подпись целиком. */
  phrases: string[][]
}

/** Слова всех сущностей словарей — тема и незнакомые сущности их не ловят. */
export const ENTITY_WORD_KEYS: ReadonlySet<string> = new Set(
  (Object.keys(ENTITY_VALUES) as EntityKind[]).flatMap((kind) =>
    ENTITY_VALUES[kind].flatMap((entry) => valueWordsPublic(entry)),
  ),
)

function valueWordsPublic(entry: EntityValue): string[] {
  return [
    ...entry.label.split(/\s+/),
    ...entry.value.split(/[.\s]+/),
    ...(entry.aliases ?? []).flatMap((alias) => alias.split(/\s+/)),
  ].filter((word) => word.length > 0)
}

/** Индекс вида: слова значений и слова, встречающиеся у нескольких значений. */
interface KindIndex {
  entries: EntityValue[]
  words: EntryWords[]
  shared: Set<string>
}

const KIND_INDEXES = new Map<EntityKind, KindIndex>()

function kindIndex(kind: EntityKind): KindIndex {
  const cached = KIND_INDEXES.get(kind)
  if (cached != null) {
    return cached
  }
  const entries = ENTITY_VALUES[kind]
  const words = entries.map(entryWords)
  // Слова, встречающиеся больше чем у одного значения вида, одиночными
  // словами подписи не узнаются: «доллар» — это не гонконгский доллар.
  const seen = new Map<string, number>()
  for (const entry of words) {
    for (const word of [...entry.explicit, ...entry.label]) {
      seen.set(word, (seen.get(word) ?? 0) + 1)
    }
  }
  const shared = new Set([...seen.entries()].filter(([, count]) => count > 1).map(([word]) => word))
  const index: KindIndex = { entries, words, shared }
  KIND_INDEXES.set(kind, index)
  return index
}

function entryWords(entry: EntityValue): EntryWords {
  const explicit: string[] = []
  const phrases: string[][] = []
  for (const alias of entry.aliases ?? []) {
    const words = alias
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 0 && !LABEL_LINKER_WORDS.has(word))
    if (words.length >= 2) {
      phrases.push(words)
      continue
    }
    const word = words[0]
    if (word != null && isRealWord(word)) {
      explicit.push(word)
    }
  }
  const valueWords = entry.value
    .toLowerCase()
    .split(/[.\s]+/)
    .filter((word) => word.length > 0)
  if (valueWords.length >= 2) {
    phrases.push(valueWords)
  } else if (valueWords[0] != null && isRealWord(valueWords[0])) {
    explicit.push(valueWords[0])
  }
  // Подпись: содержательные слова в порядке; связки («включая», «всего»,
  // «смешанные») не участвуют в узнавании.
  const labelWords = entry.label
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0 && !LABEL_LINKER_WORDS.has(word))
  if (labelWords.length >= 2) {
    phrases.push(labelWords)
  }
  return {
    explicit: [...new Set(explicit)],
    // Слова подписи — от четырёх букв и без пунктуации: акронимы из скобок
    // («МАР») короткими словами сущности не порождают.
    label: labelWords.filter((word) => isRealWord(word) && word.length >= 4),
    phrases,
  }
}

/**
 * Строгое узнавание: целым словом. Длинная основа (от пяти знаков) узнаёт
 * стандартные словоформы и беглые гласные («угля» ← «уголь»); короткая —
 * только близкую форму; внутри других слов псевдоним не ищется («английской» —
 * не Англия, «газета» — не газ, «тугрику» — не Турция).
 */
const wordHit = (token: string, word: string): boolean => {
  if (token.startsWith(word)) {
    const diff = token.length - word.length
    return word.length >= 5 ? diff <= 3 : diff <= 2
  }
  // Равные основы («иены» ← «иена») — да; близкие — только когда обе
  // основы от четырёх знаков («марс» и «мар» — не одно слово).
  const left = wordKey(token)
  const right = wordKey(word)
  if (!(
    word.length >= 5 &&
    keysMatch(left, right) &&
    (left === right || (left.length >= 4 && right.length >= 4))
  )) {
    return false
  }
  // Срез приставки не узнавание: «испании» сводится к «пан» и тянет к
  // «Панаме» — слово и значение должны начинаться одинаково (восьмой круг).
  return token[0] === word[0]
}

/**
 * Узнавание по лемме (звено 1 ADR-012): словарная лемма слова вопроса равна
 * слову словаря («иенами» ← «иена», «кронами» ← «крона») — там, где нарезка
 * основ спотыкается о приставки и беглые гласные.
 */
const morphWordHit = (token: string, word: string, morph: MorphInfo | null): boolean => {
  if (morph == null || word.length < 3) {
    return false
  }
  const lemma = lemmaOf(morph, token)
  return lemma != null && lemma === word.toLowerCase().replaceAll('ё', 'е')
}

const phraseHit = (
  tokens: Token[],
  start: number,
  words: string[],
  morph: MorphInfo | null = null,
): boolean => {
  if (start + words.length > tokens.length) {
    return false
  }
  // Фразы сравниваются по основам: «в английской википедии» узнаёт «английская википедия».
  return words.every(
    (word, k) =>
      wordMatches(tokens[start + k]?.word ?? '', word) ||
      morphWordHit(tokens[start + k]?.word ?? '', word, morph),
  )
}

/**
 * Дополнительные формы сущностей, которых нет в каталоге (беглые гласные,
 * разговорные падежи): «доля угля». Словарь решателя; значения — из каталога.
 */
const EXTRA_ENTITY_FORMS: ReadonlyArray<{
  forms: string[]
  kind: EntityKind
  value: string
  /** Соседняя подпись («Нигерия» ↔ «Нигер»): неверного соседа замещаем. */
  neighbor?: boolean
}> = [
  { forms: ['угля', 'углей', 'угли'], kind: 'fuel', value: 'coal' },
  // «Дрова / дров» — НЕ уголь: незнакомое топливо отказывает (12 микро-3).
  // Короткие явные псевдонимы топлива: слово начинается с основы (класс 6).
  // От пяти букв — основа со словоформами («ядерной» ← «ядерн»), короче —
  // точная форма или близкое окончание («атомные» ← «атом» не матчится).
  {
    forms: [
      'аэс',
      'атом',
      'атома',
      'атомов',
      'атомах',
      'атомам',
      'атомн',
      'атомные',
      'атомных',
      'атомная',
      'атомную',
    ],
    kind: 'fuel',
    value: 'nuclear',
  },
  { forms: ['ядерн', 'ядерные', 'ядерных', 'ядерная'], kind: 'fuel', value: 'nuclear' },
  // Падежи видов топлива (одиннадцатый круг): «чего в сети больше — угля
  // или прочего», «доля биомассы».
  { forms: ['прочего', 'прочим', 'прочих'], kind: 'fuel', value: 'other' },
  { forms: ['биомассы', 'биомассу', 'биомассе'], kind: 'fuel', value: 'biomass' },
  // Соседние страны — родительные формы точным значением; неверного соседа
  // («Нигер» при «Нигерии», «Мавритания» при «Маврикия») замещаем (12 круг).
  {
    forms: ['нигерии', 'нигерию', 'нигерией', 'нигери'],
    kind: 'economy',
    value: 'NGA',
    neighbor: true,
  },
  {
    forms: ['маврикия', 'маврикию', 'маврикием', 'маврики'],
    kind: 'economy',
    value: 'MUS',
    neighbor: true,
  },
  {
    forms: ['мавритании', 'мавританию', 'мавританией'],
    kind: 'economy',
    value: 'MRT',
    neighbor: true,
  },
  { forms: ['индии', 'индию', 'индией'], kind: 'economy', value: 'IND', neighbor: true },
  {
    forms: ['индонезии', 'индонезию', 'индонезией'],
    kind: 'economy',
    value: 'IDN',
    neighbor: true,
  },
  { forms: ['австрии', 'австрию', 'австрией'], kind: 'economy', value: 'AUT', neighbor: true },
  {
    forms: ['австралии', 'австралию', 'австралией'],
    kind: 'economy',
    value: 'AUS',
    neighbor: true,
  },
  { forms: ['ирана', 'ирану', 'ираном'], kind: 'economy', value: 'IRN', neighbor: true },
  { forms: ['ирака', 'ираку', 'ираком'], kind: 'economy', value: 'IRQ', neighbor: true },
  { forms: ['швеции', 'швецию', 'швецией'], kind: 'economy', value: 'SWE', neighbor: true },
  {
    forms: ['швейцарии', 'швейцарию', 'швейцарией'],
    kind: 'economy',
    value: 'CHE',
    neighbor: true,
  },
  { forms: ['словакии', 'словакию', 'словакией'], kind: 'economy', value: 'SVK', neighbor: true },
  { forms: ['словении', 'словению', 'словенией'], kind: 'economy', value: 'SVN', neighbor: true },
  // Демонимы вместо названий стран в живых вопросах: «у чехов», «у немцев».
  // Словарь решателя, не каталог: соседние названия стран не перехватываются.
  {
    forms: ['чех', 'чеха', 'чеху', 'чехом', 'чехе', 'чехи', 'чехов', 'чехам', 'чехами', 'чехах'],
    kind: 'economy',
    value: 'CZE',
  },
  {
    forms: [
      'немец',
      'немца',
      'немцу',
      'немцем',
      'немце',
      'немцы',
      'немцев',
      'немцам',
      'немцами',
      'немцах',
      'немц',
      'немк',
      'немка',
      'немки',
      'немок',
      'немкам',
      'немками',
      'немках',
    ],
    kind: 'economy',
    value: 'DEU',
  },
  { forms: ['самоа', 'самоа'], kind: 'economy', value: 'WSM', neighbor: true },
  { forms: ['науру', 'науру'], kind: 'economy', value: 'NRU', neighbor: true },
]

/**
 * Прилагательные-страны: «население Германии отличается от французского» —
 * французское население = Франция (FRA). Словарь решателя; конфликтные
 * основы (английская / русская / белорусская википедия — псевдонимы и
 * ловушки проектов) не входят.
 */
const COUNTRY_ADJECTIVES: ReadonlyArray<{ forms: string[]; kind: EntityKind; value: string }> = [
  { forms: ['французск'], kind: 'economy', value: 'FRA' },
  { forms: ['немецк'], kind: 'economy', value: 'DEU' },
  { forms: ['польск'], kind: 'economy', value: 'POL' },
  { forms: ['итальянск', 'итальянц'], kind: 'economy', value: 'ITA' },
  { forms: ['испанск'], kind: 'economy', value: 'ESP' },
  { forms: ['британск'], kind: 'economy', value: 'GBR' },
  { forms: ['американск'], kind: 'economy', value: 'USA' },
  { forms: ['японск', 'японц'], kind: 'economy', value: 'JPN' },
  { forms: ['китайск'], kind: 'economy', value: 'CHN' },
  { forms: ['индийск'], kind: 'economy', value: 'IND' },
  { forms: ['украинск'], kind: 'economy', value: 'UKR' },
  { forms: ['литовск'], kind: 'economy', value: 'LTU' },
  { forms: ['латвийск'], kind: 'economy', value: 'LVA' },
  { forms: ['эстонск'], kind: 'economy', value: 'EST' },
  { forms: ['чешск'], kind: 'economy', value: 'CZE' },
  { forms: ['словацк'], kind: 'economy', value: 'SVK' },
  { forms: ['венгерск'], kind: 'economy', value: 'HUN' },
  { forms: ['румынск'], kind: 'economy', value: 'ROU' },
  { forms: ['болгарск'], kind: 'economy', value: 'BGR' },
  { forms: ['греческ'], kind: 'economy', value: 'GRC' },
  { forms: ['турецк'], kind: 'economy', value: 'TUR' },
  { forms: ['шведск'], kind: 'economy', value: 'SWE' },
  { forms: ['норвежск'], kind: 'economy', value: 'NOR' },
  { forms: ['финск'], kind: 'economy', value: 'FIN' },
  { forms: ['датск'], kind: 'economy', value: 'DNK' },
  { forms: ['австрийск'], kind: 'economy', value: 'AUT' },
  { forms: ['швейцарск'], kind: 'economy', value: 'CHE' },
  { forms: ['нидерландск'], kind: 'economy', value: 'NLD' },
  { forms: ['бельгийск'], kind: 'economy', value: 'BEL' },
  { forms: ['португальск'], kind: 'economy', value: 'PRT' },
  { forms: ['канадск'], kind: 'economy', value: 'CAN' },
  { forms: ['австралийск'], kind: 'economy', value: 'AUS' },
  { forms: ['мексиканск'], kind: 'economy', value: 'MEX' },
  { forms: ['бразильск'], kind: 'economy', value: 'BRA' },
  { forms: ['аргентинск'], kind: 'economy', value: 'ARG' },
  { forms: ['египетск'], kind: 'economy', value: 'EGY' },
  { forms: ['нигерийск'], kind: 'economy', value: 'NGA' },
  { forms: ['иранск'], kind: 'economy', value: 'IRN' },
  { forms: ['израильск'], kind: 'economy', value: 'ISR' },
  { forms: ['казахстанск'], kind: 'economy', value: 'KAZ' },
  { forms: ['южнокорейск'], kind: 'economy', value: 'KOR' },
]

/**
 * Выученный слой (ADR-014): формы, принятые контуром «отказ → кандидат →
 * ловушки → храповик», стоят в одном ряду с ручными — решатель не различает
 * происхождение формы, только её значение.
 */
const ALL_EXTRA_ENTITY_FORMS: ReadonlyArray<{
  forms: string[]
  kind: EntityKind
  value: string
  neighbor?: boolean
}> = [...EXTRA_ENTITY_FORMS, ...COUNTRY_ADJECTIVES, ...learnedEntityForms()]

const extraFormEntity = new Map<string, { kind: EntityKind; value: string }>()
for (const extra of ALL_EXTRA_ENTITY_FORMS) {
  const entry = ENTITY_VALUES[extra.kind].find((item) => item.value === extra.value)
  if (entry == null) continue
  for (const form of extra.forms) {
    extraFormEntity.set(form, { kind: extra.kind, value: extra.value })
  }
}

/**
 * Псевдонимы проектов, которых нет в каталоге: «русскоязычная википедия»,
 * «английская википедия», «enwiki». Каталог не расширяется — словарь решателя.
 */
const EXTRA_PROJECT_ALIASES: ReadonlyArray<{ forms: string[]; value: string }> = [
  {
    forms: [
      'русскоязычная',
      'русскоязычной',
      'русская',
      'русской',
      'русскую',
      'ру',
      'ruwiki',
      'руй',
      'рувики',
      'рувики',
    ],
    value: 'ru.wikipedia',
  },
  {
    forms: [
      'англоязычная',
      'англоязычной',
      'английская',
      'английской',
      'английскую',
      'англ',
      'enwiki',
    ],
    value: 'en.wikipedia',
  },
]

const extraAliasEntity = new Map<string, { kind: EntityKind; value: string; label: string }>()
for (const alias of EXTRA_PROJECT_ALIASES) {
  const entry = ENTITY_VALUES.project.find((item) => item.value === alias.value)
  if (entry == null) continue
  for (const form of alias.forms) {
    extraAliasEntity.set(form, { kind: 'project', value: alias.value, label: entry.label })
  }
}

/**
 * Подпись большого словаря: содержательные слова подписи в вопросе в порядке,
 * с окончаниями и пропусками связок («сколько у МБРР, включая смешанных
 * заёмщиков» — слова «мбрр» и «заёмщиков» по порядку).
 */
function labelSubsequence(tokens: Token[], start: number, phrase: string[]): boolean {
  let pos = start
  for (const word of phrase) {
    let found = false
    while (pos < tokens.length) {
      const token = tokens[pos]
      pos += 1
      if (token != null && wordMatches(token.word, word)) {
        found = true
        break
      }
      if (isStopWord(token?.word ?? '') || isDomainWord(token?.word ?? '')) {
        continue
      }
      // Чужое содержательное слово между словами подписи — подпись не в вопросе.
      if (token != null && token.word.length >= 4 && !isVerbLike(token.word)) {
        return false
      }
    }
    if (!found) {
      return false
    }
  }
  return true
}

/** Слова вопроса, собранные подписью в порядке (для блокировки). */
function matchedSubsequence(tokens: Token[], start: number, phrase: string[]): Token[] {
  const span: Token[] = []
  let pos = start
  for (const word of phrase) {
    while (pos < tokens.length) {
      const token = tokens[pos]
      pos += 1
      if (token != null && wordMatches(token.word, word)) {
        span.push(token)
        break
      }
    }
  }
  return span.length === phrase.length ? span : []
}

/**
 * Агрегат Всемирного банка в вопросе («Европейский союз», «Весь мир»):
 * значение помечено `aggregate` и сущностью не узнаётся — вопрос получает
 * честный отказ «это не страна, а агрегат».
 */
export interface AggregateEntity {
  words: string[]
  label: string
}

export function detectAggregateEntity(
  question: Question,
  consumed: boolean[],
): AggregateEntity | null {
  const kinds: EntityKind[] = ['economy', 'country']
  for (const kind of kinds) {
    const { entries, words } = kindIndex(kind)
    for (let v = 0; v < entries.length; v += 1) {
      const entry = entries[v]
      const entryWords = words[v]
      if (entry?.aggregate !== true || entryWords == null) {
        continue
      }
      const isFree = (token: Token | undefined): boolean =>
        token != null &&
        consumed[token.index] !== true &&
        !isStopWord(token.word) &&
        !isDomainWord(token.word) &&
        !GREETING_WORDS.has(token.word)
      // Отказ только при совпадении ПОЛНОЙ подписи — все содержательные слова
      // по порядку. Связки между ними пропускаются: подпись «Восточная и
      // Южная Африка» обязана ловиться в «…в Восточной и Южной Африке» —
      // подряд стоящие слова её никогда не найдут. Одно слово
      // («ближайшего» ≈ «ближний») не отказывает и не узнаётся.
      for (const phrase of entryWords.phrases) {
        for (let i = 0; i + phrase.length <= question.tokens.length; i += 1) {
          if (!labelSubsequence(question.tokens, i, phrase)) {
            continue
          }
          const span = matchedSubsequence(question.tokens, i, phrase)
          if (span.length !== phrase.length || !span.every(isFree)) {
            continue
          }
          // Диапазон целиком, со связками: «восточной и южной африке».
          const from = span[0]!.index
          const to = span[span.length - 1]!.index
          return {
            words: question.tokens.slice(from, to + 1).map((token) => token?.raw ?? ''),
            label: entry.label,
          }
        }
      }
    }
  }
  return null
}

/** Сущности словарей, буквально стоящие в вопросе; темы (topic) здесь нет. */
export function findEntities(
  question: Question,
  consumed: boolean[],
  morph: MorphInfo | null = null,
): { found: FoundEntity[]; consumed: number[] } {
  const found: FoundEntity[] = []
  // Одно слово может узнавать сущности разных видов («Япония» — страна и
  // экономика): виды не блокируют друг друга, финальный вид выбирает
  // победивший показатель. Внутри вида слово блокируется за первым значением.
  // Фразы (многословные подписи) блокируют слова за всеми видами:
  // «доллар США» — валюта, а не «доллар» + страна США.
  const anyKindConsumed = new Set<number>()
  const phraseClaimed = new Set<number>()
  const free = (token: Token | undefined): boolean =>
    token != null &&
    consumed[token.index] !== true &&
    !phraseClaimed.has(token.index) &&
    !isStopWord(token.word) &&
    !isDomainWord(token.word) &&
    !GREETING_WORDS.has(token.word)

  const kinds = Object.keys(ENTITY_VALUES).filter((kind) => kind !== 'topic') as EntityKind[]
  // Двусмысленные значения топлива: «ветер» и «солнце» — слова погоды и
  // неба; сущностью топлива они становятся только с контекстом доли или
  // генерации. Без него вопрос о ветре в Риге или восходе солнца терял
  // слово, и показатель гас в уточнении «про топливо» (blind-7).
  const FUEL_CONTEXT =
    /^(дол|генераци|выработк|процент|энерг|сет|смес|топлив|электри|атом|угл|газ|нефт|биомасс|дров|торф|керосин|мазут|бензин|возобновляем|зелен|эколог|вие|станци|реактор|панел|ветряк|турбин)/
  const fuelAmbiguous = new Set(['wind', 'solar'])
  const hasFuelContext = question.tokens.some((token) => FUEL_CONTEXT.test(token.word))
  for (const kind of kinds) {
    // Агрегаты («Весь мир», «Европейский союз») сущностями не узнаются вовсе.
    // Большие словари (экономики, страны): значение — только по полной подписи,
    // явному псевдониму или однословной подписи; слова подписи сами по себе
    // сущность не порождают («включая» — не экономика).
    const wholeLabelKind = kind === 'economy' || kind === 'country'
    const full = kindIndex(kind)
    const kept: EntityValue[] = []
    const keptWords: EntryWords[] = []
    for (let v = 0; v < full.entries.length; v += 1) {
      const entry = full.entries[v]
      if (entry?.aggregate === true) {
        continue
      }
      // «Ветер» и «солнце» без контекста топлива — не топливо (см. выше).
      if (kind === 'fuel' && entry != null && fuelAmbiguous.has(entry.value) && !hasFuelContext) {
        continue
      }
      const entryWords = full.words[v]
      if (entry == null || entryWords == null) {
        continue
      }
      if (wholeLabelKind) {
        kept.push(entry)
        keptWords.push({
          explicit: entryWords.explicit,
          // Однословная подпись остаётся словом вида; многословная — только
          // фразой целиком.
          label: entryWords.label.length === 1 ? entryWords.label : [],
          phrases: entryWords.phrases,
        })
      } else {
        kept.push(entry)
        keptWords.push(entryWords)
      }
    }
    const registry = kept
    const words = keptWords
    const { shared } = full
    const kindConsumed = new Set<number>()

    // 1. Фразы — многословные псевдонимы и подписи целиком. Подпись большого
    //    словаря — содержательные слова в порядке, с пропусками связок.
    for (let v = 0; v < registry.length; v += 1) {
      const entry = registry[v]
      const entryPhrases = words[v]?.phrases ?? []
      if (entry == null || entryPhrases.length === 0) {
        continue
      }
      const labelMode = wholeLabelKind && words[v]?.explicit.length === 0
      for (const phrase of entryPhrases) {
        if (labelMode && phrase.every((word) => word.length < 4)) {
          continue
        }
        for (let i = 0; i < question.tokens.length; i += 1) {
          const hit =
            labelMode && phrase.length >= 2
              ? labelSubsequence(question.tokens, i, phrase)
              : phraseHit(question.tokens, i, phrase, morph)
          if (!hit) {
            continue
          }
          const span = labelMode
            ? matchedSubsequence(question.tokens, i, phrase)
            : question.tokens.slice(i, i + phrase.length)
          if (span == null || span.length === 0) {
            continue
          }
          if (!span.every((token) => free(token) && !kindConsumed.has(token.index))) {
            continue
          }
          found.push({ kind, value: entry.value, label: entry.label, index: i })
          for (const token of span) {
            kindConsumed.add(token.index)
            anyKindConsumed.add(token.index)
            // Многословная фраза забирает слова за всеми видами.
            if (span.length >= 2) {
              phraseClaimed.add(token.index)
            }
          }
          break
        }
      }
    }

    // 2. Отдельные слова: явные (значение и псевдонимы) сильнее слов подписи.
    //    Среди кандидатов побеждает более длинное совпадение слова с токеном:
    //    «Нигерии» — Нигерия, а не Нигер; «Маврикия» — Маврикий, а не
    //    Мавритания (12 круг). Слово, встречающееся у нескольких значений
    //    («самоа»), узнаётся, если чужих слов той подписи в вопросе нет.
    for (let i = 0; i < question.tokens.length; i += 1) {
      const token = question.tokens[i]
      if (!free(token) || kindConsumed.has(i)) {
        continue
      }
      const word = token?.word ?? ''
      const lowerWord = word.toLowerCase()
      const nextWord = question.tokens[i + 1]?.word ?? ''
      // Язык/страна вплотную к «Википедии» — проект, а не экономика;
      // «Европе» — регион, а не валюта EUR (слово «евро» — начало «Европы»).
      if (
        (kind === 'economy' || kind === 'country') &&
        (nextWord.startsWith('википед') || nextWord === 'вики' || nextWord.startsWith('wikipedia'))
      ) {
        continue
      }
      const skipCurrency = kind === 'currency' && word.startsWith('европ')
      const commonPrefix = (candidate: string): number => {
        const lower = candidate.toLowerCase()
        let length = 0
        while (
          length < lower.length &&
          length < lowerWord.length &&
          lower[length] === lowerWord[length]
        ) {
          length += 1
        }
        return length
      }
      const hitWord = (list: string[]): string | null => {
        if (skipCurrency) {
          return null
        }
        let best: string | null = null
        for (const candidate of list) {
          if (
            (wordHit(word, candidate) || morphWordHit(word, candidate, morph)) &&
            (best == null || candidate.length > best.length)
          ) {
            best = candidate
          }
        }
        return best
      }
      let bestMatch = ''
      let bestLabelLength = Number.POSITIVE_INFINITY
      let bestIndex = -1
      // Явная сущность вида («русскоязычная» → ru) блокирует слова-омонимы
      // своей подписи («википедия») у чужих значений (12 круг).
      const hasExplicitOfKind = registry.some((_, v) => {
        const explicit = words[v]?.explicit ?? []
        return (
          explicit.some((candidate) =>
            question.tokens.some((item) => wordHit(item.word, candidate)),
          ) && !explicit.some((candidate) => shared.has(candidate))
        )
      })
      for (let v = 0; v < registry.length; v += 1) {
        const explicitMatch = hitWord(words[v]?.explicit ?? [])
        const labelMatch =
          explicitMatch ?? hitWord(hasExplicitOfKind ? [] : (words[v]?.label ?? []))
        if (labelMatch == null) {
          continue
        }
        // Слово чужой подписи при общем слове («американское» при «самоа») —
        // омоним разрешён в пользу другой подписи; без чужого слова —
        // владелец с короткой подписью («Самоа»).
        if (shared.has(labelMatch)) {
          const rivalExtra = registry.some((other, otherV) => {
            if (otherV === v) {
              return false
            }
            const otherLabel = words[otherV]?.label ?? []
            if (!otherLabel.some((candidate) => wordHit(word, candidate))) {
              return false
            }
            return otherLabel.some(
              (candidate) =>
                candidate !== labelMatch &&
                question.tokens.some((item) => wordMatches(item.word, candidate)),
            )
          })
          if (rivalExtra) {
            continue
          }
        }
        const matchLength = explicitMatch != null ? word.length + 1 : commonPrefix(labelMatch)
        if (
          bestIndex === -1 ||
          matchLength > bestMatch.length ||
          (matchLength === bestMatch.length && (words[v]?.label ?? []).length < bestLabelLength)
        ) {
          bestIndex = v
          bestMatch = labelMatch
          bestLabelLength = (words[v]?.label ?? []).length
        }
      }
      if (bestIndex === -1) {
        continue
      }
      const entry = registry[bestIndex]
      if (entry != null) {
        // Второе слово той же сущности («румынского» + «лея» → один RON)
        // забирается как объяснённое, но значение не дублируется в списке.
        if (!found.some((entity) => entity.kind === kind && entity.value === entry.value)) {
          found.push({ kind, value: entry.value, label: entry.label, index: i })
        }
        kindConsumed.add(i)
        anyKindConsumed.add(i)
      }
    }
  }

  // Порядок упоминания в вопросе: валюты и пары городов собираются как сказано.
  found.sort((left, right) => left.index - right.index)

  // 3. Дополнительные формы («доля угля») и псевдонимы проектов
  //     («русскоязычная википедия») — после основных словарей.
  for (let i = 0; i < question.tokens.length; i += 1) {
    const token = question.tokens[i]
    if (token == null || !free(token) || anyKindConsumed.has(i)) {
      continue
    }
    // Основа от пяти букв узнаёт словоформы («ядерной» ← «ядерн»), короткая —
    // точную форму или близкое окончание.
    const mapped = [...extraFormEntity.entries()].find(([form]) =>
      form.length >= 5
        ? wordMatches(token.word, form)
        : token.word.startsWith(form) && token.word.length - form.length <= 2,
    )?.[1]
    const aliasMapped = extraAliasEntity.get(token.word)
    const resolved = mapped ?? aliasMapped
    // Дубль той же величины не нужен («доля угля» + «углей»), но разные
    // виды топлива одного вида сущностей сравниваются: «угля или прочего».
    const already = found.some(
      (entity) => entity.kind === resolved?.kind && entity.value === resolved.value,
    )
    // Соседняя страна («Нигерия» ↔ «Нигер», «Маврикий» ↔ «Мавритания»):
    // точная слово-форма замещает неверного соседа, найденного частичной
    // основой (12 круг).
    if (resolved != null && !already && mapped != null) {
      const neighbor = ALL_EXTRA_ENTITY_FORMS.find(
        (entry) => entry.neighbor === true && entry.value === resolved.value,
      )
      if (neighbor != null) {
        const wrong = found.findIndex(
          (entity) => entity.kind === resolved.kind && entity.value !== resolved.value,
        )
        if (wrong !== -1) {
          found.splice(wrong, 1)
        }
      }
    }
    if (resolved != null && !already) {
      const entry = ENTITY_VALUES[resolved.kind].find((item) => item.value === resolved.value)
      if (entry != null) {
        found.push({ kind: resolved.kind, value: entry.value, label: entry.label, index: i })
        anyKindConsumed.add(i)
      }
    }
  }
  found.sort((left, right) => left.index - right.index)
  return { found, consumed: [...anyKindConsumed] }
}

/** Основы известного словаря, по ссылке на набор слов (считается один раз). */
const knownKeysCache = new WeakMap<ReadonlySet<string>, Set<string>>()

/** Токен — известное слово каталога (по основам)? */
export function matchesKnownWord(token: Token, known: ReadonlySet<string>): boolean {
  let keys = knownKeysCache.get(known)
  if (keys == null) {
    keys = new Set<string>()
    for (const word of known) {
      keys.add(wordKey(word))
    }
    knownKeysCache.set(known, keys)
  }
  return keys.has(wordKey(token.word))
}

/** Основы слов подписи показателя — защита названия показателя от сущностей. */
export function labelKeysOf(label: string): Set<string> {
  return new Set(
    label
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 1)
      .map((word) => wordKey(word)),
  )
}

const matchesKnown = matchesKnownWord

/**
 * Слово сущности, у которого несколько владельцев одного вида («крона» —
 * пять крон, «доллар» — шесть долларов): модель-второе-мнение такую рамку
 * не угадывает — остаётся уточнение правил (одиннадцатый круг). Полная
 * многословная подпись («норвежская крона», «доллар США») однозначна.
 */
export function isAmbiguousEntityWord(word: string, morph: MorphInfo | null = null): boolean {
  for (const kind of Object.keys(ENTITY_VALUES) as EntityKind[]) {
    if (kind === 'topic') {
      continue
    }
    const full = kindIndex(kind)
    const owners = new Set<string>()
    for (let v = 0; v < full.entries.length; v += 1) {
      const words = full.words[v]
      if (words == null) {
        continue
      }
      const hit = [...words.explicit, ...words.label].some(
        (candidate) => wordHit(word, candidate) || morphWordHit(word, candidate, morph),
      )
      if (hit) {
        owners.add(full.entries[v]?.value ?? '')
      }
    }
    if (owners.size > 1) {
      return true
    }
  }
  return false
}

/** Фраза сущности из рамки модели: неоднозначна, если слово без полной подписи. */
export function isAmbiguousEntityPhrase(text: string, morph: MorphInfo | null = null): boolean {
  const tokens = normalizeQuestion(text).tokens
  if (tokens.length === 0) {
    return false
  }
  for (const kind of Object.keys(ENTITY_VALUES) as EntityKind[]) {
    if (kind === 'topic') {
      continue
    }
    const full = kindIndex(kind)
    for (let v = 0; v < full.entries.length; v += 1) {
      for (const phrase of full.words[v]?.phrases ?? []) {
        if (
          phrase.length >= 2 &&
          phrase.length === tokens.length &&
          phraseHit(tokens, 0, phrase, morph)
        ) {
          return false
        }
      }
    }
  }
  return tokens.some((token) => isAmbiguousEntityWord(token.word, morph))
}

/**
 * Незнакомая сущность: заглавное слово вне словарей (не в начале вопроса)
 * или «предлог места + незнакомое слово». Слова-области («в комнате», «в
 * розетке», «в энергосети») сущностями не считаются.
 *
 * Слова победившего источника (ров 2, ADR-014): слово-псевдоним чужого
 * источника после предлога места — не «известное слово», а незнакомое
 * место («воздух в Осло»: Осло — псевдоним источника велосипедов, а вопрос
 * о воздухе; молча выбросить его — ответ на соседний вопрос). Слово
 * источника победителя остаётся легальным («велосипеды в Осло»).
 */
export function detectUnknownEntity(
  question: Question,
  consumed: boolean[],
  knownWords: ReadonlySet<string>,
  morph: MorphInfo | null = null,
  allowedSourceWords: ReadonlySet<string> | null = null,
): UnknownEntity | null {
  const candidates: string[] = []
  let p = 0
  // Основы слов победившего источника: «просмотрам» — слово википедии даже
  // в косвенном падеже. Считается один раз на вопрос.
  const allowedKeys =
    allowedSourceWords == null ? null : [...allowedSourceWords].map((word) => wordKey(word))
  for (const token of question.tokens) {
    // Морфология (звено 1 ADR-012): глагол («упал», «вылилось») и другие
    // неглагольно-существительные части речи — контекст, не незнакомая
    // сущность; именительное прилагательное после предлога («за последний
    // …») — тоже не сущность.
    const morphPos = posOf(morph, token.word)
    if (morphPos != null && morphPos !== 'NOUN' && morphPos !== 'LATN' && morphPos !== 'NUM') {
      continue
    }
    // Слово источника победителя — легальное свидетельство, не незнакомец.
    const known = matchesKnown(token, knownWords)
    const winnerOwns =
      allowedKeys != null && allowedKeys.some((key) => keysMatch(wordKey(token.word), key))
    // Словарное слово сущностей (в том числе агрегатов Всемирного банка) —
    // территория распознавания сущностей, не незнакомец.
    const entityWord = matchesKnownWord(token, ENTITY_WORD_KEYS)
    if (
      consumed[token.index] === true ||
      isStopWord(token.word) ||
      isDomainWord(token.word) ||
      isPeriodWord(token.word) ||
      GREETING_WORDS.has(token.word) ||
      // Слово с глагольным окончанием, глагол-связка и наполнитель —
      // не сущность, даже после предлога места (седьмой круг). Голая
      // финаль «-те» не в счёт: «в шахте» — дательный падеж, не повелительное.
      // Словарное слово («Осло» на «-ло») глагольной формой не списывается:
      // в словаре оно существительное.
      (isVerbLike(token.word) && !token.word.endsWith('те') && !known) ||
      isContextVerb(token.word) ||
      isFillerWord(token.word) ||
      token.word.length < 3 ||
      /^\d+$/.test(token.word) ||
      // Слово чужого источника (ров 2): только после предлога места —
      // «воздух в Осло» (Осло — псевдоним источника велосипедов, а вопрос
      // о воздухе). По одной заглавной без предлога известное слово
      // остаётся словом («CO2» у углеродоёмкости — не место); нарицательные
      // слова («в мире», «по просмотрам») — слова контекста, не места.
      (known && (allowedSourceWords == null || winnerOwns || entityWord || !token.capital)) ||
      (known && token.capital && (token.prev == null || !PLACE_PREPOSITIONS.has(token.prev)))
    ) {
      continue
    }
    // Морфология (звено 1 ADR-012): словарное именительное после предлога
    // («цены на продукты») — предмет вопроса, не незнакомая сущность.
    // Предсказанные незнакомцы (низкий счёт разбора, «в Луторанске»)
    // остаются кандидатами — честный отказ важнее.
    const nounCase = nounCaseOf(morph, token.word)
    if (nounCase === 'nomn' && token.prev != null && PLACE_PREPOSITIONS.has(token.prev)) {
      const parse = morphParseOf(morph, token.word)
      if (parse != null && parse.score >= 0.9) {
        continue
      }
    }
    const byCapital = token.capital && token.index > 0
    const byPreposition = token.prev != null && PLACE_PREPOSITIONS.has(token.prev)
    if (byCapital || byPreposition) {
      candidates.push(token.raw)
      p = Math.max(p, byCapital ? 0.9 : 0.6)
    }
  }
  if (candidates.length === 0) {
    return null
  }
  return { words: candidates, p, kind: 'location' }
}

/** Тема: свободный текст после маркера до первого слова-рамки или периода. */
export function extractTopic(
  question: Question,
  consumed: boolean[],
  knownWords: ReadonlySet<string>,
): { text: string | null; consumed: number[] } {
  const { tokens } = question
  for (const marker of TOPIC_MARKERS) {
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i]
      if (token == null || !wordMatches(token.word, marker.words[0] ?? '')) {
        continue
      }
      if (marker.words.length === 2 && token.next !== (marker.words[1] ?? '')) {
        continue
      }
      const start = i + marker.words.length
      const consumedIdx: number[] = []
      const words: string[] = []
      for (let j = start; j < Math.min(start + 4, tokens.length); j += 1) {
        const next = tokens[j]
        if (next == null) {
          break
        }
        // Словарная тема (одно слово или фраза «квантовые вычисления»,
        // «электромобили») важнее эвристик границы: иначе окончание «-или»
        // или знакомое слово рвали тему до перевода.
        const dictionaryTopic = isTopicDictionaryPhrase([...words, next.word])
        // Граница темы: слово-рамка, слово периода или действия, знакомое
        // слово. «Про X вышло за неделю» — тема ровно X. Глагол первым
        // словом темы не бывает («про набрали» — темы нет).
        if (
          !dictionaryTopic &&
          (isTopicBoundary(next.word) ||
            isVerbLike(next.word) ||
            // Знакомое слово рвёт тему; у явного маркера («по тема история»)
            // первое слово темы знакомым быть может (16-й круг).
            (matchesKnown(next, knownWords) && !(marker.words.length > 1 && j === start)))
        ) {
          break
        }
        words.push(next.word)
        consumedIdx.push(next.index)
      }
      if (words.length > 0) {
        return { text: words.join(' '), consumed: [i, ...consumedIdx] }
      }
    }
  }
  return { text: null, consumed: [] }
}
