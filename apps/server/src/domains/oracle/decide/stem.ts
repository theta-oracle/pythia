/**
 * Ключ слова — основа для сопоставления вопроса со словарями и описаниями:
 * снять типичные приставку и суффиксы, оставить корень от четырёх знаков.
 * Одна функция применяется и к вопросу, и к описаниям-вариантам, поэтому
 * «загрязнение» и «грязный» дают один ключ. Основу не обрезаем сверху:
 * обрезка склеивала «магнитуду» с «магнитными».
 */

const MIN_ROOT = 4

/** Типичные русские приставки; снимаются, только если корень остаётся не короче четырёх знаков. */
const PREFIXES = [
  'пере',
  'под',
  'при',
  'про',
  'раз',
  'рас',
  'без',
  'воз',
  'вос',
  'изо',
  'из',
  'ис',
  'на',
  'за',
  'от',
  'об',
  'вы',
  'с',
  'в',
]

/**
 * Типичные суффиксы и окончания (включая формы прилагательных и глаголов);
 * снимаются по одному за проход, не больше трёх проходов, с тем же guard.
 */
const SUFFIXES = [
  'ость',
  'ств',
  'ени',
  'ний',
  'ния',
  'ние',
  'ани',
  'сть',
  'енный',
  'ный',
  'ная',
  'ное',
  'ные',
  'ного',
  'ной',
  'ных',
  'ными',
  'ному',
  'ой',
  'ий',
  'ый',
  'ая',
  'яя',
  'ое',
  'ее',
  'ые',
  'ие',
  'ых',
  'их',
  'ому',
  'ему',
  'ым',
  'им',
  'ом',
  'ем',
  'ам',
  'ям',
  'ах',
  'ях',
  'ую',
  'юю',
  'ейш',
  'айш',
  'ого',
  'его',
  'ыми',
  'ими',
  'ась',
  'ись',
  'ей',
  'ов',
  'ев',
  'ер',
  'ть',
  'ся',
  'ни',
  'нн',
  'к',
  'н',
  'ы',
  'и',
  'а',
  'я',
  'е',
  'у',
  'ю',
  'о',
  'ь',
  'й',
].sort((left, right) => right.length - left.length)

const NON_LETTERS = /[^\p{L}\p{N}]/gu

/** Кэш ключей: словарь слов конечен, за вопрос слова повторяются. */
const keyCache = new Map<string, string>()

/** Ключ слова: основа оставшегося корня, не длиннее шести знаков. */
export function wordKey(raw: string): string {
  const cached = keyCache.get(raw)
  if (cached != null) {
    return cached
  }
  const key = buildKey(raw)
  keyCache.set(raw, key)
  return key
}

function buildKey(raw: string): string {
  const letters = raw.toLowerCase().replaceAll('ё', 'е').replaceAll(NON_LETTERS, '')
  if (letters.length < 3) {
    return letters
  }
  // «Процент» — корень, а не приставка «про» + «цент»: иначе «на сколько
  // процентов выросло население» ложно сходится с «цены» инфляции.
  if (letters.startsWith('процент')) {
    return 'процент'
  }
  let stem = letters
  for (const prefix of PREFIXES) {
    if (stem.startsWith(prefix) && stem.length - prefix.length >= MIN_ROOT) {
      stem = stem.slice(prefix.length)
      break
    }
  }
  for (let pass = 0; pass < 3; pass += 1) {
    const suffix = SUFFIXES.find(
      (candidate) => stem.endsWith(candidate) && stem.length - candidate.length >= 3,
    )
    if (suffix == null) {
      break
    }
    stem = stem.slice(0, stem.length - suffix.length)
  }
  return stem
}

/**
 * Ключи совпали: равны или один — начало другого при разнице не больше одной
 * буквы (концовка); короткая основа — от трёх знаков, длинная — от четырёх.
 * «Грязн» и «гряз» совпадают, «магнитуд» и «магнит» — нет.
 */
export function keysMatch(a: string, b: string): boolean {
  if (a === b) {
    return true
  }
  const short = a.length <= b.length ? a : b
  const long = a.length <= b.length ? b : a
  if (long.length < MIN_ROOT || short.length < 3 || Math.abs(a.length - b.length) > 1) {
    return false
  }
  return long.startsWith(short)
}

/**
 * Слово вопроса совпадает со словом словаря или описания: точно, по началу
 * длинного словарного слова или по ключам основ. Ключи — только при равной
 * первой букве: срез приставки сводит «торф» к «тор» («история») и «испании»
 * к «пан» («Панама») — это не совпадение слова (восьмой круг).
 */
export function wordMatches(token: string, entry: string): boolean {
  if (token === entry) {
    return true
  }
  if (entry.length >= 4 && token.startsWith(entry)) {
    return true
  }
  if (!keysMatch(wordKey(token), wordKey(entry))) {
    return false
  }
  return token[0] === entry[0]
}

/** Доля общих трёхбуквенных сочетаний двух слов (0…1). */
export function trigramRatio(a: string, b: string): number {
  if (a.length < 3 || b.length < 3) {
    return 0
  }
  const trigrams = (word: string): Set<string> => {
    const set = new Set<string>()
    for (let i = 0; i + 3 <= word.length; i += 1) {
      set.add(word.slice(i, i + 3))
    }
    return set
  }
  const left = trigrams(a)
  const right = trigrams(b)
  let shared = 0
  for (const trigram of left) {
    if (right.has(trigram)) {
      shared += 1
    }
  }
  const union = left.size + right.size - shared
  return union === 0 ? 0 : shared / union
}

/** Одна опечатка (расстояние Левенштейна ≤ 1) для слов от шести букв. */
export function isOneTypo(a: string, b: string): boolean {
  if (a.length < 6 || b.length < 6 || Math.abs(a.length - b.length) > 1) {
    return false
  }
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    const ca = a[i]
    const cb = b[j]
    if (ca === cb) {
      i += 1
      j += 1
      continue
    }
    edits += 1
    if (edits > 1) {
      return false
    }
    if (a.length === b.length) {
      i += 1
      j += 1
    } else if (a.length > b.length) {
      i += 1
    } else {
      j += 1
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1
}
