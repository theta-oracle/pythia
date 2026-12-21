/**
 * Описатели показателей энергии для реестра оракула: углеродоёмкость
 * электроэнергии Британии (факт и прогноз) и доля видов топлива в генерации.
 * Интервалы — получасовые, время в UTC.
 */

import type { MetricDescriptor } from '../oracle/catalog.js'
import { carbonIndexLabel } from './insights.js'

const WEEK: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 7 }
const FORECAST_WINDOW: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 2 }

export const energyMetrics: MetricDescriptor[] = [
  {
    id: 'energy.intensity',
    sourceId: 'src-carbon',
    label: 'Углеродоёмкость (факт)',
    unit: 'гCO₂/кВт·ч',
    about:
      'углеродоёмкость электричества в Британии по факту: углеродная интенсивность, интенсивность, граммы CO2 на кВт·ч, CO2 на киловатт-час, грязнее или чище электричество, грязная энергия, углеродный след, электросеть',
    entityKind: null,
    supports: ['last', 'avg', 'max', 'min', 'change', 'best_time'],
    defaultAggregate: 'last',
    // Выше — грязнее: «самое чистое электричество» — минимум, «самое
    // грязное» — максимум. Прежнее 'lower' переворачивало полярность
    // («самое чистое» отвечало максимумом — ров 3, калибровка).
    worse: 'higher',
    change: 'percent',
    kind: 'series',
    canonical: true,
    granularity: 'hour',
    series: {
      table: 'carbon_intervals',
      time: 'interval_from',
      value: 'actual',
      where: 'actual IS NOT NULL',
    },
    // Слово уровня для пояснения: «очень высокая». Домен знает шкалу.
    scaleLabel: (value) => carbonIndexLabel(value, null),
    forecastMetricId: 'energy.intensity_forecast',
    defaultPeriod: WEEK,
  },
  {
    id: 'energy.intensity_forecast',
    sourceId: 'src-carbon',
    label: 'Углеродоёмкость (прогноз)',
    unit: 'гCO₂/кВт·ч',
    about:
      'прогноз углеродоёмкости электричества в Британии: углеродная интенсивность, интенсивность, прогноз углеродоёмкости, когда будет чисто, граммы CO2 на кВт·ч, CO2 на киловатт-час, чистое окно, чистое время, ожидается, обещают, грязный час, самый грязный час, час генерации',
    entityKind: null,
    supports: ['avg', 'min', 'max', 'best_time'],
    defaultAggregate: 'best_time',
    // Выше — грязнее: то же направление, что у факта.
    worse: 'higher',
    change: 'percent',
    kind: 'series',
    granularity: 'hour',
    series: {
      table: 'carbon_intervals',
      time: 'interval_from',
      value: 'forecast',
      where: 'forecast IS NOT NULL',
    },
    scaleLabel: (value) => carbonIndexLabel(value, null),
    defaultPeriod: FORECAST_WINDOW,
  },
  {
    id: 'energy.fuel_share',
    sourceId: 'src-carbon',
    label: 'Доля топлива в генерации',
    unit: '%',
    about:
      'доля вида топлива в генерации электричества: газ, уголь, атом, солнце, гидро, биомасса, сколько процентов, зелёная энергия, топливная смесь, распределение топлива, какое топливо главнее, часть электричества, вырабатывает электричество, выработка электричества, даёт, дают, давал',
    entityKind: 'fuel',
    supports: ['last', 'avg', 'max', 'compare'],
    defaultAggregate: 'last',
    worse: null,
    change: 'points',
    kind: 'series',
    // Получасовые интервалы состава генерации: «за сутки» — последние сутки.
    granularity: 'hour',
    series: {
      table: 'carbon_generation',
      time: 'interval_from',
      value: 'perc',
      entityColumn: 'fuel',
      where: 'perc IS NOT NULL',
    },
    defaultPeriod: WEEK,
  },
]
