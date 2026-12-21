import { describe, expect, it } from 'vitest'

import { parsePeriod } from './periods.js'
import { normalizeQuestion } from './text.js'
import type { Period } from '../catalog.js'

/** Разобрать период фразы; null — период не назван. */
function period(phrase: string): Period | null {
  return parsePeriod(normalizeQuestion(phrase)).period
}

const NOW_YEAR = new Date().getUTCFullYear()
const NOW_MONTH = new Date().getUTCMonth() + 1

describe('разбор периода', () => {
  it('мгновение и дни вокруг сегодняшнего', () => {
    expect(period('какая температура сейчас')).toEqual({ kind: 'now' })
    expect(period('погода в Минске щас')).toEqual({ kind: 'now' })
    expect(period('прямо сейчас сколько историй')).toEqual({ kind: 'now' })
    expect(period('температура на данный момент')).toEqual({ kind: 'now' })
    expect(period('какая погода сегодня')).toEqual({ kind: 'today' })
    expect(period('сколько было вчера')).toEqual({ kind: 'yesterday' })
    expect(period('прогноз на завтра')).toEqual({ kind: 'tomorrow' })
    expect(period('ветер послезавтра')).toEqual({ kind: 'dayAfterTomorrow' })
    expect(period('завтрашний день в Варшаве')).toEqual({ kind: 'tomorrow' })
  })

  it('последние N дней: цифрами и словами', () => {
    expect(period('за 7 дней')).toEqual({ kind: 'lastDays', days: 7 })
    expect(period('за последние 30 дней')).toEqual({ kind: 'lastDays', days: 30 })
    expect(period('последние 14 дней')).toEqual({ kind: 'lastDays', days: 14 })
    expect(period('за три дня')).toEqual({ kind: 'lastDays', days: 3 })
    expect(period('за двадцать один день')).toEqual({ kind: 'lastDays', days: 21 })
    expect(period('за две недели')).toEqual({ kind: 'lastDays', days: 14 })
    expect(period('за неделю')).toEqual({ kind: 'lastDays', days: 7 })
    expect(period('за сутки')).toEqual({ kind: 'lastDays', days: 1 })
    expect(period('за месяц')).toEqual({ kind: 'lastDays', days: 30 })
    expect(period('за полгода')).toEqual({ kind: 'lastDays', days: 180 })
    expect(period('за год')).toEqual({ kind: 'lastDays', days: 365 })
    expect(period('10 дней назад')).toEqual({ kind: 'lastDays', days: 10 })
    expect(period('тридцать дней назад')).toEqual({ kind: 'lastDays', days: 30 })
  })

  it('прогнозное окно: ближайшие N дней', () => {
    expect(period('на ближайшие 3 дня')).toEqual({ kind: 'nextDays', days: 3 })
    expect(period('ближайшие семь дней')).toEqual({ kind: 'nextDays', days: 7 })
    expect(period('в ближайшие 2 недели')).toEqual({ kind: 'nextDays', days: 14 })
  })

  it('день недели и выходные', () => {
    expect(period('в воскресенье')).toEqual({ kind: 'weekday', weekday: 0 })
    expect(period('в субботу')).toEqual({ kind: 'weekday', weekday: 6 })
    expect(period('во вторник')).toEqual({ kind: 'weekday', weekday: 2 })
    expect(period('в среду')).toEqual({ kind: 'weekday', weekday: 3 })
    expect(period('воскресная погода')).toEqual({ kind: 'weekday', weekday: 0 })
    expect(period('на выходных')).toEqual({ kind: 'weekend' })
    expect(period('в выходные')).toEqual({ kind: 'weekend' })
  })

  it('календарные месяц и год, прошлые и текущие', () => {
    expect(period('в декабре 2025')).toEqual({ kind: 'month', year: 2025, month: 12 })
    expect(period('за январь')).toEqual({ kind: 'month', year: NOW_YEAR, month: 1 })
    expect(period('в мае 2020')).toEqual({ kind: 'month', year: 2020, month: 5 })
    expect(period('в прошлом месяце')).toEqual({
      kind: 'month',
      year: NOW_MONTH === 1 ? NOW_YEAR - 1 : NOW_YEAR,
      month: NOW_MONTH === 1 ? 12 : NOW_MONTH - 1,
    })
    expect(period('в этом месяце')).toEqual({ kind: 'month', year: NOW_YEAR, month: NOW_MONTH })
    expect(period('в 2024 году')).toEqual({ kind: 'year', year: 2024 })
    expect(period('за 2020')).toEqual({ kind: 'year', year: 2020 })
    expect(period('в прошлом году')).toEqual({ kind: 'year', year: NOW_YEAR - 1 })
    expect(period('в этом году')).toEqual({ kind: 'year', year: NOW_YEAR })
  })

  it('период вне данных: следующая неделя и «через месяц»', () => {
    const week = parsePeriod(normalizeQuestion('погода на следующей неделе'))
    expect(week.period).toBeNull()
    expect(week.outOfRange).toBe('следующая неделя')
    const month = parsePeriod(normalizeQuestion('курс через месяц'))
    expect(month.period).toBeNull()
    expect(month.outOfRange).toBe('через месяц')
    const year = parsePeriod(normalizeQuestion('в следующем году'))
    expect(year.outOfRange).toBe('следующий год')
  })

  it('за квартал — окно 90 дней', () => {
    expect(period('скачивания torch за квартал')).toEqual({ kind: 'lastDays', days: 90 })
  })

  it('период не назван — null', () => {
    const none = parsePeriod(normalizeQuestion('какая температура в Минске'))
    expect(none.period).toBeNull()
    expect(none.outOfRange).toBeNull()
    expect(none.consumed).toEqual([])
  })

  it('мнение периода не спорит с датами: месяц с годом съедает «года»', () => {
    const parsed = parsePeriod(normalizeQuestion('в декабре 2025 года'))
    expect(parsed.period).toEqual({ kind: 'month', year: 2025, month: 12 })
    expect(parsed.consumed).toEqual([0, 1, 2, 3])
  })
})
