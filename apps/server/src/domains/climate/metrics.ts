/**
 * Описатели климатических проекций Open-Meteo Climate (`src-climate`):
 * ежедневные средняя/максимальная температура и осадки по 15 городам
 * до 2050 года. Намеренно не используют слова «погода» и «температура
 * воздуха» — это климатический сценарий, а не архив наблюдений.
 */

import type { MetricDescriptor } from '../oracle/catalog.js'

const TWO_YEARS: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 730 }

const climateMetricList: MetricDescriptor[] = [
  {
    id: 'climate.temperature',
    sourceId: 'src-climate',
    label: 'Климатическая температура',
    unit: '°C',
    about:
      'климатическая температура, климат, климатический прогноз, климатическая проекция, сценарий потепления, глобальное потепление, температура по климату, климатическая модель',
    entityKind: 'location',
    supports: ['last', 'avg', 'max', 'min', 'change'],
    defaultAggregate: 'avg',
    worse: null,
    change: 'absolute',
    kind: 'series',
    granularity: 'day',
    series: {
      table: 'climate_daily',
      time: 'date',
      value: 'temperature_mean',
      entityColumn: 'location',
      where: 'temperature_mean IS NOT NULL',
    },
    bareWindow: true,
    defaultPeriod: TWO_YEARS,
  },
  {
    id: 'climate.temperature_max',
    sourceId: 'src-climate',
    label: 'Климатический пик температуры',
    unit: '°C',
    about:
      'климатический пик температуры, пик температуры по климатической проекции, пик температуры по климатическому сценарию, самый жаркий день по климатическому сценарию, верхняя граница климатической температуры',
    entityKind: 'location',
    supports: ['last', 'avg', 'max', 'min', 'change'],
    defaultAggregate: 'max',
    worse: null,
    change: 'absolute',
    kind: 'series',
    granularity: 'day',
    series: {
      table: 'climate_daily',
      time: 'date',
      value: 'temperature_max',
      entityColumn: 'location',
      where: 'temperature_max IS NOT NULL',
    },
    bareWindow: true,
    defaultPeriod: TWO_YEARS,
  },
  {
    id: 'climate.precipitation',
    sourceId: 'src-climate',
    label: 'Климатические осадки',
    unit: 'мм',
    about:
      'климатические осадки, осадки по климатическому прогнозу, осадки по климату, климатический дождь, осадки по сценарию, климатические ливни, климатический баланс осадков',
    entityKind: 'location',
    supports: ['last', 'avg', 'max', 'min', 'change', 'sum'],
    defaultAggregate: 'sum',
    worse: null,
    change: 'percent',
    kind: 'series',
    accumulate: true,
    granularity: 'day',
    series: {
      table: 'climate_daily',
      time: 'date',
      value: 'precipitation',
      entityColumn: 'location',
      where: 'precipitation IS NOT NULL',
    },
    bareWindow: true,
    defaultPeriod: TWO_YEARS,
  },
]

export const climateMetrics: MetricDescriptor[] = climateMetricList
