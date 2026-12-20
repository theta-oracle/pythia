/**
 * Периоды рамки оракула → границы выборки.
 *
 * Границы — строки для лексикографического сравнения в SQLite: от
 * 'YYYY-MM-DD' (дата-время '2026-12-08T06:30Z' и дата '2026-12-08' обе
 * проходят нижнюю границу дня) до 'YYYY-MM-DD~' ('~' лексикографически
 * больше 'T', цифр и 'Z', поэтому верхняя граница накрывает весь день
 * при любом формате времени колонки — и наивном, и с поясом, и датах).
 * Чистые функции — их покрывает engine.test.ts.
 */

import { fmtDayShort, pluralRu } from './format.js'
import type { Period } from './contract.js'

export const DAY_MS = 86_400_000

/** Инклюзивные границы периода: строки-границы для сравнения с колонкой времени. */
export interface Range {
  from: string
  to: string
}

/** День 'YYYY-MM-DD', сдвинутый на N суток (может быть отрицательным). */
export function shiftDay(day: string, days: number): string {
  const base = Date.parse(`${day}T00:00:00.000Z`)
  return new Date(base + days * DAY_MS).toISOString().slice(0, 10)
}

/** Сегодняшний день по UTC: 'YYYY-MM-DD'. */
export function utcDay(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10)
}

/** Ближайший день недели (0 — воскресенье … 6 — суббота), включая сегодняшний. */
export function nextWeekday(nowMs: number, weekday: number): string {
  const today = utcDay(nowMs)
  const current = new Date(`${today}T00:00:00.000Z`).getUTCDay()
  const wanted = ((Math.trunc(weekday) % 7) + 7) % 7
  return shiftDay(today, (wanted - current + 7) % 7)
}

/** Ближайший день недели в прошлом или сегодня (0 — воскресенье … 6 — суббота). */
export function lastWeekday(nowMs: number, weekday: number): string {
  const today = utcDay(nowMs)
  const current = new Date(`${today}T00:00:00.000Z`).getUTCDay()
  const wanted = ((Math.trunc(weekday) % 7) + 7) % 7
  return shiftDay(today, -((current - wanted + 7) % 7))
}

/** День недели даты 'YYYY-MM-DD' по UTC: 0 — воскресенье … 6 — суббота. */
export function weekdayOf(day: string): number {
  return new Date(`${day.slice(0, 10)}T00:00:00.000Z`).getUTCDay()
}

/** Дни недели в винительном падеже: «в среду», «во вторник». */
const WEEKDAY_ACCUSATIVE = [
  'воскресенье',
  'понедельник',
  'вторник',
  'среду',
  'четверг',
  'пятницу',
  'субботу',
]

/** Сколько календарных дней входит в границы: от 1 до любого числа. */
export function daysInRange(range: Range): number {
  const from = Date.parse(`${range.from.slice(0, 10)}T00:00:00.000Z`)
  const to = Date.parse(`${range.to.slice(0, 10)}T00:00:00.000Z`)
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    return 0
  }
  return Math.round((to - from) / DAY_MS) + 1
}

/**
 * Границы периода на момент nowMs. 'now' — вся история ('0000-01-01'
 * лексикографически меньше любой метки); для change этот период не подходит —
 * у него нет предыдущего периода той же длины.
 */
export function periodRange(period: Period, nowMs: number): Range {
  switch (period.kind) {
    case 'now':
      return { from: '0000-01-01', to: '9999-12-31~' }
    case 'today':
    case 'yesterday':
    case 'tomorrow':
    case 'dayAfterTomorrow': {
      const offset =
        period.kind === 'today'
          ? 0
          : period.kind === 'yesterday'
            ? -1
            : period.kind === 'tomorrow'
              ? 1
              : 2
      const day = shiftDay(utcDay(nowMs), offset)
      return { from: day, to: `${day}~` }
    }
    case 'nextDays': {
      const days = Math.min(Math.max(Math.trunc(period.days), 1), 62)
      const today = utcDay(nowMs)
      return { from: today, to: `${shiftDay(today, days - 1)}~` }
    }
    case 'weekday': {
      const day = lastWeekday(nowMs, period.weekday)
      return { from: day, to: `${day}~` }
    }
    case 'weekend': {
      const today = utcDay(nowMs)
      const sunday = nextWeekday(nowMs, 0)
      // В сами выходные период — от сегодняшнего дня до воскресенья.
      return { from: weekdayOf(today) === 0 ? today : shiftDay(sunday, -1), to: `${sunday}~` }
    }
    case 'lastDays': {
      const days = Math.min(Math.max(Math.trunc(period.days), 1), 3650)
      const today = utcDay(nowMs)
      return { from: shiftDay(today, -(days - 1)), to: `${today}~` }
    }
    case 'month': {
      const mm = Math.min(Math.max(Math.trunc(period.month), 1), 12)
      const year = Math.trunc(period.year)
      const padded = String(mm).padStart(2, '0')
      // Последний день месяца по календарю: 28/30/31 — несуществующие даты
      // ('2026-02-31') разные парсеры читают по-разному, границы должны быть честными.
      const lastDay = new Date(Date.UTC(year, mm, 0)).getUTCDate()
      const prefix = `${year}-${padded}-`
      return { from: `${prefix}01`, to: `${prefix}${lastDay}~` }
    }
    case 'year':
      return { from: `${Math.trunc(period.year)}-01-01`, to: `${Math.trunc(period.year)}-12-31~` }
  }
}

/** Предыдущий период той же длины — база для агрегата change. */
export function previousRange(range: Range): Range {
  const length = daysInRange(range)
  const from = shiftDay(range.from.slice(0, 10), -length)
  const to = shiftDay(range.to.slice(0, 10), -length)
  return { from, to: `${to}~` }
}

/** Период целиком в будущем? — для честных причин «почему ответа нет». */
export function isFutureRange(range: Range, nowMs: number): boolean {
  return range.from.slice(0, 10) > utcDay(nowMs)
}

/** Границы словами: «2–8 дек» в одном месяце, «30 ноя–8 дек», «30 дек 2025–7 фев 2026». */
function rangeText(range: Range): string {
  const fromDay = range.from.slice(0, 10)
  const toDay = range.to.slice(0, 10)
  const fromYear = fromDay.slice(0, 4)
  const toYear = toDay.slice(0, 4)
  const from = fmtDayShort(fromDay)
  const to = fmtDayShort(toDay)
  if (fromDay === toDay) {
    return fromYear === toYear ? from : `${from} ${fromYear}`
  }
  if (fromYear !== toYear) {
    return `${from} ${fromYear}–${to} ${toYear}`
  }
  return fromDay.slice(0, 7) === toDay.slice(0, 7)
    ? `${Number(fromDay.slice(8, 10))}–${to}`
    : `${from}–${to}`
}

/** Период словами для пояснения: «за 7 дней (2–8 дек)», «за декабрь 2026». */
export function periodText(period: Period, nowMs: number): string {
  switch (period.kind) {
    case 'now':
      return 'сейчас'
    case 'today':
      return 'за сегодня'
    case 'yesterday':
      return 'за вчера'
    case 'tomorrow':
      return 'на завтра'
    case 'dayAfterTomorrow':
      return 'на послезавтра'
    case 'nextDays': {
      const days = Math.min(Math.max(Math.trunc(period.days), 1), 62)
      const range = periodRange(period, nowMs)
      const span = rangeText(range)
      return `на ближайшие ${days} ${pluralRu(days, ['день', 'дня', 'дней'])} (${span})`
    }
    case 'weekday': {
      const wanted = ((Math.trunc(period.weekday) % 7) + 7) % 7
      const name = WEEKDAY_ACCUSATIVE[wanted]
      const preposition = wanted === 2 ? 'во' : 'в'
      return `${preposition} ${name}, ${fmtDayShort(lastWeekday(nowMs, wanted))}`
    }
    case 'weekend': {
      const range = periodRange(period, nowMs)
      if (daysInRange(range) === 1) {
        return `в ${WEEKDAY_ACCUSATIVE[weekdayOf(range.from)]}, ${fmtDayShort(range.from)}`
      }
      return `на выходных, ${rangeText(range)}`
    }
    case 'lastDays': {
      const days = Math.min(Math.max(Math.trunc(period.days), 1), 3650)
      const range = periodRange(period, nowMs)
      return `за ${days} ${pluralRu(days, ['день', 'дня', 'дней'])} (${rangeText(range)})`
    }
    case 'month': {
      const months = [
        'январь',
        'февраль',
        'март',
        'апрель',
        'май',
        'июнь',
        'июль',
        'август',
        'сентябрь',
        'октябрь',
        'ноябрь',
        'декабрь',
      ]
      const mm = Math.min(Math.max(Math.trunc(period.month), 1), 12)
      return `за ${months[mm - 1]} ${Math.trunc(period.year)}`
    }
    case 'year':
      return `за ${Math.trunc(period.year)} год`
  }
}
