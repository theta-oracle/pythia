/**
 * Описатели показателей Евростата для реестра оракула: инфляция (HICP,
 * годовой темп), безработица (сезонно сглаженная), рост ВВП к тому же
 * кварталу прошлого года и цена электричества для домохозяйств (полугодовой
 * ряд, полоса DC). Сущность — страна кода ISO 3 (geo Евростата мапится
 * при сборе; союзы EU27_2020 и EA21 мапятся в экономики-агрегаты EUU и EMU).
 * Время в таблице — конец периода (месяц, квартал, полугодие), поэтому
 * период по умолчанию широкий: свежее значение может отставать на месяц-три,
 * а у инфляции набор публикуется с лагом (данные до 2025-12 на 08.12.2026).
 */

import type { MetricDescriptor } from '../oracle/catalog.js'

/**
 * Около 400 суток: окно накрывает свежие месяц-два отставания всех четырёх
 * рядов и даёт change предыдущее окно той же длины.
 */
const DEFAULT_PERIOD: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 400 }

/** Общий ряд Евростата: сущность — страна, время — конец периода. */
function eurostatSeries(series: string): NonNullable<MetricDescriptor['series']> {
  return {
    table: 'eurostat_values',
    time: 'time',
    value: 'value',
    entityColumn: 'geo',
    where: `series = '${series}' AND value IS NOT NULL`,
  }
}

const EUROSTAT_AGGREGATES: MetricDescriptor['supports'] = [
  'last',
  'change',
  'max',
  'min',
  'avg',
  'compare',
]

export const eurostatMetrics: MetricDescriptor[] = [
  {
    id: 'eurostat.inflation',
    sourceId: 'src-eurostat',
    label: 'Инфляция по Евростату',
    unit: '%',
    about:
      'инфляция по Евростату (по европейской статистике): рост цен, подорожание жизни, индекс потребительских цен, HICP, годовые цены',
    entityKind: 'economy',
    supports: EUROSTAT_AGGREGATES,
    defaultAggregate: 'last',
    worse: 'higher',
    change: 'points',
    kind: 'series',
    granularity: 'month',
    series: eurostatSeries('inflation'),
    bareWindow: true,
    defaultPeriod: DEFAULT_PERIOD,
  },
  {
    id: 'eurostat.unemployment',
    sourceId: 'src-eurostat',
    label: 'Безработица по Евростату',
    unit: '%',
    about:
      'безработица: уровень безработицы, сколько безработных, доля безработных в рабочей силе, рынок труда',
    entityKind: 'economy',
    supports: EUROSTAT_AGGREGATES,
    defaultAggregate: 'last',
    worse: 'higher',
    change: 'points',
    kind: 'series',
    granularity: 'month',
    series: eurostatSeries('unemployment'),
    bareWindow: true,
    defaultPeriod: DEFAULT_PERIOD,
  },
  {
    id: 'eurostat.gdp_growth',
    sourceId: 'src-eurostat',
    label: 'Рост ВВП по Евростату',
    unit: '%',
    about:
      'рост ввп по евростату: как растёт ввп, квартальный прирост, рецессия, падение, темпы роста, темп, темпами',
    entityKind: 'economy',
    supports: EUROSTAT_AGGREGATES,
    defaultAggregate: 'last',
    worse: 'lower',
    change: 'points',
    kind: 'series',
    granularity: 'quarter',
    series: eurostatSeries('gdp_growth'),
    bareWindow: true,
    defaultPeriod: DEFAULT_PERIOD,
  },
  {
    id: 'eurostat.electricity_price',
    sourceId: 'src-eurostat',
    label: 'Цена электричества для дома',
    // В таблице — евро за кВт·ч (как отдаёт Евростат); движок форматирует
    // целыми числами, поэтому показываем в евроцентах: 0,2999 € → «30 ¢».
    unit: '¢/кВт·ч',
    about:
      'цена на электричество для домохозяйств: цены на свет, цена света, тариф, сколько стоит киловатт-час, плата за свет, счёт за свет, стоимость киловатта, сколько стоит электричество',
    entityKind: 'economy',
    supports: EUROSTAT_AGGREGATES,
    defaultAggregate: 'last',
    worse: 'higher',
    change: 'percent',
    kind: 'series',
    granularity: 'month',
    series: { ...eurostatSeries('electricity_price'), value: 'value * 100' },
    bareWindow: true,
    defaultPeriod: DEFAULT_PERIOD,
  },
]
