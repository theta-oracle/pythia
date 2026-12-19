/**
 * Описатели показателей праздников Nager.Date для реестра оракула: число
 * праздников страны за период (счётный ряд, одна запись = один праздник)
 * и ближайший праздник страны — готовый ответ по таблице (custom).
 * Названия в ответе — как у поставщика: локальное и английское; русских
 * названий праздников API не отдаёт. Сущность — страна (код ISO 3 из
 * словаря экономик), «данные до» у источника уходят в запланированное
 * будущее (календарь следующего года) — это норма праздников.
 */

import { getDb, getDataUntil } from '../../db.js'
import { MACRO_COUNTRIES } from '../macro/countries.js'
import { fmtDayShort, fmtFetchTime, fmtMoment } from '../oracle/format.js'
import type { Frame, MetricDescriptor, OracleAnswer } from '../oracle/catalog.js'

/** Текущий год — период по умолчанию счётчика праздников. */
const LAST_YEAR: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 365 }

const NOW: MetricDescriptor['defaultPeriod'] = { kind: 'now' }

/**
 * Ближайший праздник страны: первая запись с датой не раньше сегодня.
 * Сущность берётся из рамки (словарь экономик, код ISO 3); без страны —
 * честный отказ с подсказкой.
 */
function nextHolidayAnswer(frame: Frame): OracleAnswer {
  const href = '#sources'
  const until = getDataUntil('src-holidays')
  const meta = `Nager.Date · праздники${until == null ? '' : ` · данные до ${fmtMoment(until)}`} · получено ${fmtFetchTime(Date.now())}`
  const code = frame.entities.economy?.[0]
  if (code == null || code.trim().length === 0) {
    return {
      status: 'unknown',
      value: '',
      label: 'Ближайший праздник',
      detail: '',
      meta,
      href,
      reason: 'назовите страну — у каждой свой календарь праздников',
    }
  }
  const country = MACRO_COUNTRIES[code]
  if (country == null) {
    return {
      status: 'unknown',
      value: '',
      label: 'Ближайший праздник',
      detail: '',
      meta,
      href,
      reason: 'такой страны нет в словаре оракула',
    }
  }
  const today = new Date().toISOString().slice(0, 10)
  const row = getDb()
    .prepare(
      `SELECT date, name, local_name FROM holiday_days
       WHERE country_code = ? AND date >= ? ORDER BY date ASC LIMIT 1`,
    )
    .get(code, today) as { date: string; name: string; local_name: string | null } | undefined
  if (row == null) {
    return {
      status: 'unknown',
      value: '',
      label: 'Ближайший праздник',
      detail: '',
      meta,
      href,
      reason: 'праздников впереди нет — календарь страны пуст',
    }
  }
  // Одно название: местное, если оно есть и чем-то отличается от английского;
  // некириллическое местное — с английским в скобках; иначе — английское.
  const english = row.name.trim()
  const local = row.local_name?.trim() ?? ''
  const useLocal = local.length > 0 && local.toLowerCase() !== english.toLowerCase()
  const title = !useLocal ? english : /[а-яё]/i.test(local) ? local : `${local} (${english})`
  return {
    status: 'answer',
    value: fmtDayShort(row.date),
    label: 'Ближайший праздник',
    detail: `${country.label}: ${title}, ${fmtDayShort(row.date)}`,
    meta,
    href,
  }
}

export const holidaysMetrics: MetricDescriptor[] = [
  {
    id: 'holidays.count',
    sourceId: 'src-holidays',
    label: 'Праздники',
    about:
      'число государственных праздников в стране за период: выходные и нерабочие дни, праздничные дни, праздничных дней, красные дни календаря, сколько праздников',
    entityKind: 'economy',
    supports: ['count', 'change'],
    defaultAggregate: 'count',
    worse: null,
    change: 'percent',
    kind: 'series',
    granularity: 'day',
    series: {
      table: 'holiday_days',
      time: 'date',
      value: '1',
      entityColumn: 'country_code',
    },
    defaultPeriod: LAST_YEAR,
  },
  {
    id: 'holidays.next',
    sourceId: 'src-holidays',
    label: 'Ближайший праздник',
    about:
      'ближайший государственный праздник страны: когда следующий праздник, когда выходной, нерабочий день, красный день календаря',
    entityKind: 'economy',
    supports: ['last'],
    defaultAggregate: 'last',
    worse: null,
    change: 'percent',
    kind: 'custom',
    granularity: 'day',
    custom: nextHolidayAnswer,
    defaultPeriod: NOW,
  },
]
