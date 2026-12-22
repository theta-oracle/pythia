/**
 * Период — разбор кодом, без банка формулировок: сейчас · сегодня · вчера ·
 * завтра · послезавтра · последние N дней · месяц · год; прогнозные —
 * ближайшие N дней, день недели («в воскресенье»), выходные. Числа — цифрами
 * и словами. «На следующей неделе/месяце», «через месяц/год» — период
 * заведомо вне данных: честный отказ по воротам.
 */

import type { Period } from '../catalog.js'
import { nowDate } from '../../../clock.js'
import type { Question, Token } from './text.js'

export interface ParsedPeriod {
  /** Период рамки; null — в вопросе период не назван (рамка берёт defaultPeriod). */
  period: Period | null
  /** Названный период короткой фразой — для строки «Понято: …». */
  phrase: string | null
  /** Период, названный в вопросе, но заведомо вне данных («на следующей неделе»). */
  outOfRange: string | null
  /** Номера слов, съеденных разбором периода. */
  consumed: number[]
}

const NUMBERS: Readonly<Record<string, number>> = {
  один: 1,
  одну: 1,
  одна: 1,
  два: 2,
  две: 2,
  три: 3,
  четыре: 4,
  пять: 5,
  шесть: 6,
  семь: 7,
  восемь: 8,
  девять: 9,
  десять: 10,
  одиннадцать: 11,
  двенадцать: 12,
  тринадцать: 13,
  четырнадцать: 14,
  пятнадцать: 15,
  шестнадцать: 16,
  семнадцать: 17,
  восемнадцать: 18,
  девятнадцать: 19,
  двадцать: 20,
  тридцать: 30,
  сорок: 40,
  пятьдесят: 50,
  шестьдесят: 60,
}

/** Единицы длительности: день/дня/дней (две корневые), недели, месяцы, годы. */
const UNIT_DAYS = ['ден', 'дн']
const UNIT_SUITS = 'сут'
const UNIT_WEEKS = 'недел'
const UNIT_MONTHS = 'месяц'
const UNIT_YEARS = ['год', 'лет']

/** Порядковые маркеры окна «последние/прошедшие N дней». */
const LAST_MARKERS = new Set([
  'за',
  'последние',
  'последних',
  'последний',
  'прошлые',
  'прошлых',
  'прошлый',
  'прошедшие',
  'прошедший',
])

const MONTHS: ReadonlyArray<{ name: string; forms?: string[]; stem?: string; month: number }> = [
  { name: 'январь', stem: 'январ', month: 1 },
  { name: 'февраль', stem: 'феврал', month: 2 },
  { name: 'март', forms: ['март', 'марта', 'марте'], month: 3 },
  { name: 'апрель', stem: 'апрел', month: 4 },
  { name: 'май', forms: ['май', 'мая', 'мае'], month: 5 },
  { name: 'июнь', stem: 'июн', month: 6 },
  { name: 'июль', stem: 'июл', month: 7 },
  { name: 'август', stem: 'август', month: 8 },
  { name: 'сентябрь', stem: 'сентябр', month: 9 },
  { name: 'октябрь', stem: 'октябр', month: 10 },
  { name: 'ноябрь', stem: 'ноябр', month: 11 },
  { name: 'декабрь', stem: 'декабр', month: 12 },
]

const WEEKDAYS: ReadonlyArray<{ forms: string[]; weekday: number; name: string }> = [
  {
    forms: ['воскресенье', 'воскресения', 'воскресению', 'воскресеньям'],
    weekday: 0,
    name: 'в воскресенье',
  },
  {
    forms: ['понедельник', 'понедельника', 'понедельнику', 'понедельникам'],
    weekday: 1,
    name: 'в понедельник',
  },
  { forms: ['вторник', 'вторника', 'вторникам'], weekday: 2, name: 'во вторник' },
  { forms: ['среда', 'среду', 'среды', 'средам'], weekday: 3, name: 'в среду' },
  { forms: ['четверг', 'четверга', 'четвергам'], weekday: 4, name: 'в четверг' },
  { forms: ['пятница', 'пятницу', 'пятницы', 'пятницам'], weekday: 5, name: 'в пятницу' },
  { forms: ['суббота', 'субботу', 'субботы', 'субботам'], weekday: 6, name: 'в субботу' },
]

/** Число в позиции: цифрами («14») или словами («двадцать один» — два слова). */
function numberAt(tokens: Token[], i: number): { value: number; len: number } | null {
  const token = tokens[i]
  if (token == null) {
    return null
  }
  if (/^\d{1,4}$/.test(token.word)) {
    return { value: Number(token.word), len: 1 }
  }
  const first = NUMBERS[token.word]
  if (first == null) {
    return null
  }
  const second = tokens[i + 1] == null ? undefined : NUMBERS[tokens[i + 1]!.word]
  if (second != null && first > second && first % 10 === 0) {
    return { value: first + second, len: 2 }
  }
  return { value: first, len: 1 }
}

const isWord = (token: Token | undefined, stem: string): boolean =>
  token != null && (token.word === stem || token.word.startsWith(stem))

const wordOf = (tokens: Token[], i: number): string => tokens[i]?.word ?? ''

/** Единица и множитель дней за числом; null — не единица длительности. */
function durationUnit(tokens: Token[], i: number): { days: number; len: number } | null {
  if (UNIT_DAYS.some((stem) => isWord(tokens[i], stem)) || isWord(tokens[i], UNIT_SUITS)) {
    return { days: 1, len: 1 }
  }
  if (isWord(tokens[i], UNIT_WEEKS)) {
    return { days: 7, len: 1 }
  }
  if (isWord(tokens[i], UNIT_MONTHS)) {
    return { days: 30, len: 1 }
  }
  if (UNIT_YEARS.some((stem) => isWord(tokens[i], stem))) {
    return { days: 365, len: 1 }
  }
  return null
}

/** Год из токена: четырёхзначное число в разумных пределах. */
function yearToken(tokens: Token[], i: number): number | null {
  const word = wordOf(tokens, i)
  if (!/^\d{4}$/.test(word)) {
    return null
  }
  const year = Number(word)
  // Годы вне 1900–2100 — тоже период (1800, 2100…), чтобы движок честно
  // отказал «данных за этот период нет», а не принял 1800 за 1800 дней.
  return year >= 1000 && year <= 2999 ? year : null
}

/** Разбор периода по нормализованному вопросу; первый сработавший приоритет выигрывает. */
export function parsePeriod(question: Question): ParsedPeriod {
  const { tokens } = question
  const empty: ParsedPeriod = { period: null, phrase: null, outOfRange: null, consumed: [] }
  const take = (
    period: Period | null,
    phrase: string | null,
    consumed: number[],
    outOfRange: string | null = null,
  ): ParsedPeriod => ({ period, phrase, consumed, outOfRange })

  // 1. Период заведомо вне данных: «на следующей неделе/месяце», «через неделю/месяц/год».
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token == null) {
      continue
    }
    if (isWord(token, 'следующ')) {
      if (isWord(tokens[i + 1], UNIT_WEEKS)) {
        return take(null, null, [i, i + 1], 'следующая неделя')
      }
      if (isWord(tokens[i + 1], UNIT_MONTHS)) {
        return take(null, null, [i, i + 1], 'следующий месяц')
      }
      if (UNIT_YEARS.some((stem) => isWord(tokens[i + 1], stem))) {
        return take(null, null, [i, i + 1], 'следующий год')
      }
    }
    if (token.word === 'через') {
      if (isWord(tokens[i + 1], UNIT_WEEKS)) {
        return take(null, null, [i, i + 1], 'через неделю')
      }
      if (isWord(tokens[i + 1], UNIT_MONTHS)) {
        return take(null, null, [i, i + 1], 'через месяц')
      }
      if (UNIT_YEARS.some((stem) => isWord(tokens[i + 1], stem))) {
        return take(null, null, [i, i + 1], 'через год')
      }
    }
  }

  // 2. Календарный месяц: «в декабре», «в декабре 2025», «в прошлом месяце», «в этом месяце».
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token == null) {
      continue
    }
    const prev = token.prev
    const month =
      MONTHS.find(
        (entry) =>
          (entry.forms != null && entry.forms.includes(token.word)) ||
          (entry.stem != null && token.word.startsWith(entry.stem)),
      ) ?? null
    if (month != null) {
      const start = prev === 'в' || prev === 'во' || prev === 'за' ? i - 1 : i
      const year = yearToken(tokens, i + 1)
      // «за март 2025 года»: слово «года» после года — часть того же периода.
      const yearWord = year != null && isWord(tokens[i + 2], 'год')
      const consumed =
        year != null ? (yearWord ? [start, i, i + 1, i + 2] : [start, i, i + 1]) : [start, i]
      const period: Period =
        year != null
          ? { kind: 'month', year, month: month.month }
          : { kind: 'month', year: nowDate().getUTCFullYear(), month: month.month }
      return take(period, `${month.name} ${String(period.year)}`, consumed)
    }
    if (isWord(token, UNIT_MONTHS) && (prev === 'прошлом' || prev === 'прошедшем')) {
      const now = nowDate()
      const base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
      const period: Period = {
        kind: 'month',
        year: base.getUTCFullYear(),
        month: base.getUTCMonth() + 1,
      }
      return take(period, `${monthName(period.month)} ${String(period.year)}`, [i - 1, i])
    }
    if (isWord(token, UNIT_MONTHS) && (prev === 'этом' || prev === 'текущем')) {
      const now = nowDate()
      const period: Period = {
        kind: 'month',
        year: now.getUTCFullYear(),
        month: now.getUTCMonth() + 1,
      }
      return take(period, `${monthName(period.month)} ${String(period.year)}`, [i - 1, i])
    }
  }

  // 3. Календарный год: «в 2025 году», «за 2025», «в прошлом году», «в этом году».
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token == null) {
      continue
    }
    const year = yearToken(tokens, i)
    if (year != null) {
      const prev = token.prev ?? ''
      const next = wordOf(tokens, i + 1)
      if (prev === 'в' || prev === 'во' || prev === 'за' || next.startsWith('год')) {
        const start = prev === 'в' || prev === 'во' || prev === 'за' ? i - 1 : i
        const consumed = next.startsWith('год') ? [start, i, i + 1] : [start, i]
        return take({ kind: 'year', year }, `${year} год`, consumed)
      }
    }
    if (isWord(token, 'год')) {
      const prev = token.prev ?? ''
      const nowYear = nowDate().getUTCFullYear()
      if (prev === 'прошлом' || prev === 'прошедшем') {
        return take({ kind: 'year', year: nowYear - 1 }, `${nowYear - 1} год`, [i - 1, i])
      }
      if (prev === 'этом' || prev === 'текущем') {
        return take({ kind: 'year', year: nowYear }, `${nowYear} год`, [i - 1, i])
      }
    }
  }

  // 4. День недели по имени: «в воскресенье», «в воскресенье», «воскресная погода».
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token == null) {
      continue
    }
    const day =
      WEEKDAYS.find((entry) => entry.forms.includes(token.word)) ??
      (token.word.startsWith('воскресн') ? WEEKDAYS[0] : null)
    if (day != null) {
      const start = token.prev === 'в' || token.prev === 'во' || token.prev === 'на' ? i - 1 : i
      return take({ kind: 'weekday', weekday: day.weekday }, day.name, [start, i])
    }
  }

  // 5. Выходные: «на выходных», «в выходные». Прошлая неделя — последние 7 дней.
  for (let i = 0; i < tokens.length; i += 1) {
    if (isWord(tokens[i], 'выходн')) {
      return take({ kind: 'weekend' }, 'выходные', [i])
    }
    if (
      isWord(tokens[i], UNIT_WEEKS) &&
      (tokens[i]?.prev === 'прошлой' || tokens[i]?.prev === 'прошедшей')
    ) {
      return take({ kind: 'lastDays', days: 7 }, 'за 7 дней', [i - 1, i])
    }
    // «На неделе» — окно недели (изменение за неделю, а не «не умею»).
    if (isWord(tokens[i], UNIT_WEEKS) && tokens[i]?.prev === 'на') {
      return take({ kind: 'lastDays', days: 7 }, 'за 7 дней', [i - 1, i])
    }
  }

  // 6–9. Послезавтра · завтра · вчера · сегодня.
  for (let i = 0; i < tokens.length; i += 1) {
    const word = wordOf(tokens, i)
    if (word === 'послезавтра' || word.startsWith('послезавтр')) {
      return take({ kind: 'dayAfterTomorrow' }, 'послезавтра', [i])
    }
  }
  for (let i = 0; i < tokens.length; i += 1) {
    const word = wordOf(tokens, i)
    if (word === 'завтра' || word.startsWith('завтрашн')) {
      return take({ kind: 'tomorrow' }, 'завтра', [i])
    }
  }
  for (let i = 0; i < tokens.length; i += 1) {
    const word = wordOf(tokens, i)
    if (word === 'вчера' || word.startsWith('вчерашн')) {
      return take({ kind: 'yesterday' }, 'вчера', [i])
    }
  }
  for (let i = 0; i < tokens.length; i += 1) {
    const word = wordOf(tokens, i)
    if (word === 'сегодня' || word.startsWith('сегодняшн')) {
      return take({ kind: 'today' }, 'сегодня', [i])
    }
  }

  // 10. Прогнозное окно: «ближайшие N дней/недель», «на N дней» (16-й круг —
  //     предлог «на» с числом дней смотрит в будущее).
  for (let i = 0; i < tokens.length; i += 1) {
    if (isWord(tokens[i], 'ближайш')) {
      for (let j = i + 1; j <= i + 2; j += 1) {
        const number = numberAt(tokens, j)
        if (number == null) {
          continue
        }
        const unit = durationUnit(tokens, j + number.len)
        const days = unit == null ? number.value : number.value * unit.days
        const consumed =
          unit == null
            ? tokens.slice(i, j + number.len).map((_, k) => i + k)
            : tokens.slice(i, j + number.len + unit.len).map((_, k) => i + k)
        return take({ kind: 'nextDays', days }, `ближайшие ${days} дней`, [...new Set(consumed)])
      }
    }
  }
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isWord(tokens[i], 'на')) {
      continue
    }
    const number = numberAt(tokens, i + 1)
    if (number == null) {
      continue
    }
    const unit = durationUnit(tokens, i + 1 + number.len)
    if (unit == null || unit.days !== 1) {
      continue
    }
    const consumed = tokens.slice(i, i + 1 + number.len + unit.len)
    return take({ kind: 'nextDays', days: number.value }, `на ${number.value} дней`, [
      ...new Set(consumed.map((_, k) => i + k)),
    ])
  }

  // 11. Последние N дней: «за 7 дней», «за последние 30 дней», «за две недели»,
  //     «14 дней назад», а также «за неделю», «за месяц», «за год», «за полгода».
  //     «За день» при более длинном окне в том же вопросе — единица счёта
  //     («сколько максимум осадков за день выпадало за неделю»): окно — длинное
  //     (калибровка 16.12, blind-6 Q006).
  let singleDay: ParsedPeriod | null = null
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token == null) {
      continue
    }
    if (!LAST_MARKERS.has(token.word)) {
      continue
    }
    let j = i + 1
    if (tokens[j] != null && LAST_MARKERS.has(tokens[j]!.word)) {
      j += 1
    }
    const number = numberAt(tokens, j)
    if (number != null) {
      const unit = durationUnit(tokens, j + number.len)
      if (unit != null) {
        const days = number.value * unit.days
        const consumed = tokens.slice(i, j + number.len + unit.len).map((_, k) => i + k)
        if (days === 1 && singleDay == null) {
          singleDay = take({ kind: 'lastDays', days }, `за ${days} дней`, [...new Set(consumed)])
          continue
        }
        return take({ kind: 'lastDays', days }, `за ${days} дней`, [...new Set(consumed)])
      }
    }
    if (number == null) {
      const bare = isWord(tokens[j], UNIT_WEEKS)
        ? 7
        : isWord(tokens[j], UNIT_MONTHS)
          ? 30
          : UNIT_YEARS.some((stem) => isWord(tokens[j], stem))
            ? isWord(tokens[j], 'год') && (tokens[j]?.word === 'годы' || tokens[j]?.word === 'года')
              ? 730
              : 365
            : isWord(tokens[j], 'полгода')
              ? 180
              : isWord(tokens[j], 'квартал')
                ? 90
                : UNIT_DAYS.some((stem) => isWord(tokens[j], stem)) || isWord(tokens[j], UNIT_SUITS)
                  ? 1
                  : null
      if (bare != null) {
        if (bare === 1 && singleDay == null) {
          singleDay = take({ kind: 'lastDays', days: bare }, `за ${bare} дней`, [i, j])
          continue
        }
        return take({ kind: 'lastDays', days: bare }, `за ${bare} дней`, [i, j])
      }
    }
  }
  if (singleDay != null) {
    return singleDay
  }
  // 10б. «Месяц назад / неделю назад / год назад» — прошлые окна без числа.
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token == null || token.word !== 'назад') {
      continue
    }
    const prev = tokens[i - 1]
    if (prev == null) {
      continue
    }
    const bare = isWord(prev, UNIT_MONTHS)
      ? 30
      : isWord(prev, UNIT_WEEKS)
        ? 7
        : UNIT_YEARS.some((stem) => isWord(prev, stem))
          ? 365
          : isWord(prev, 'полгода')
            ? 180
            : null
    if (bare != null) {
      return take({ kind: 'lastDays', days: bare }, `за ${bare} дней`, [i - 1, i])
    }
  }
  for (let i = 0; i < tokens.length; i += 1) {
    const number = numberAt(tokens, i)
    if (number != null) {
      const unit = durationUnit(tokens, i + number.len)
      if (unit != null && wordOf(tokens, i + number.len + unit.len) === 'назад') {
        const days = number.value * unit.days
        const consumed = tokens.slice(i, i + number.len + unit.len + 1).map((_, k) => i + k)
        return take({ kind: 'lastDays', days }, `за ${days} дней назад`, consumed)
      }
    }
  }

  // 12. Мгновение: «сейчас», «щас», «прямо сейчас», «на данный момент»,
  //     «в этот час», «сию минуту».
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token == null) {
      continue
    }
    if (token.word === 'сейчас' || token.word === 'щас') {
      const start = token.prev === 'прямо' ? i - 1 : i
      const consumed = start === i ? [i] : [start, i]
      return take({ kind: 'now' }, 'сейчас', consumed)
    }
    if (
      (token.word === 'час' && token.prev === 'этот') ||
      (token.word === 'минуту' && (token.prev === 'сию' || token.prev === 'эту'))
    ) {
      const start = token.prev === 'этот' && (tokens[i - 2]?.word ?? '') === 'в' ? i - 2 : i - 1
      return take({ kind: 'now' }, 'сейчас', [Math.max(start, 0), i])
    }
    if (
      token.word === 'момент' &&
      (token.prev === 'данный' ||
        token.prev === 'сей' ||
        token.prev === 'текущий' ||
        token.prev === 'текущем')
    ) {
      const start =
        (token.prev === 'данный' || token.prev === 'текущий') &&
        (tokens[i - 2]?.word ?? '') === 'на'
          ? i - 2
          : i - 1
      return take({ kind: 'now' }, 'сейчас', [Math.max(start, 0), i])
    }
    if (
      token.word === 'время' &&
      (token.prev === 'настоящее' || token.prev === 'настоящую' || token.prev === 'настоящем')
    ) {
      const start =
        (token.prev === 'настоящее' || token.prev === 'настоящую') &&
        (tokens[i - 2]?.word ?? '') === 'в'
          ? i - 2
          : i - 1
      return take({ kind: 'now' }, 'сейчас', [Math.max(start, 0), i])
    }
  }

  return empty
}

/** Русское окно словами: «за сутки», «за 7 дней», «за 3 дня» — без «дн.». */
export function daysPhrase(days: number): string {
  const n = Math.max(1, Math.trunc(days))
  if (n === 1) {
    return 'за сутки'
  }
  if (n === 2) {
    return 'за двое суток'
  }
  const mod10 = n % 10
  const mod100 = n % 100
  const word =
    mod10 === 1 && mod100 !== 11
      ? 'день'
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
        ? 'дня'
        : 'дней'
  return `за ${n} ${word}`
}

/** Название месяца по номеру — для фразы «декабрь 2025». */
export function monthName(month: number): string {
  return MONTHS[Math.min(Math.max(Math.trunc(month), 1), 12) - 1]?.name ?? ''
}
