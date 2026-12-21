/**
 * Описатели показателей прогноза погоды для реестра оракула: суточные
 * величины (максимум и минимум температуры, сумма осадков, порывы ветра,
 * УФ-индекс, восход и закат) и почасовой ряд температуры и вероятности
 * осадков. Время в таблицах — местное по timezone локации, без смещения.
 * Горизонт прогноза Open-Meteo — 16 суток: период за горизонтом движок
 * отклоняет по horizonDays, а не отвечает «пустым» усечённым окном.
 */

import type { MetricDescriptor } from '../oracle/catalog.js'

/** Завтра — период по умолчанию прогнозного показателя. */
const TOMORROW: MetricDescriptor['defaultPeriod'] = { kind: 'tomorrow' }

/** Горизонт прогноза Open-Meteo — 16 суток, включая сегодняшний. */
const HORIZON_DAYS = 16

/** Время суток из местной метки «2026-12-08T09:14» — минуты от полуночи. */
function minutesOfDay(column: string): string {
  return `CAST(strftime('%H', ${column}) AS INTEGER) * 60 + CAST(strftime('%M', ${column}) AS INTEGER)`
}

/** Уровни УФ-индекса по шкале риска: пороги снизу вверх. */
const UV_LEVELS: NonNullable<MetricDescriptor['levels']> = [
  { from: 0, label: 'низкий' },
  { from: 3, label: 'умеренный' },
  { from: 6, label: 'высокий' },
  { from: 8, label: 'очень высокий' },
  { from: 11, label: 'экстремальный' },
]

/** Суточный ряд прогноза: строка — день локации, время местное. */
function daySeries(valueColumn: string, where: string): NonNullable<MetricDescriptor['series']> {
  return {
    table: 'forecast_days',
    time: 'valid_date',
    value: valueColumn,
    entityColumn: 'location',
    where,
  }
}

const forecastMetricList: MetricDescriptor[] = [
  {
    id: 'forecast.temperature_max',
    sourceId: 'src-forecast',
    label: 'Максимальная температура',
    unit: '°C',
    about: 'дневной максимум по прогнозу: насколько жарко днём, пик тепла, потеплеет',
    entityKind: 'location',
    supports: ['last', 'avg', 'max', 'min'],
    defaultAggregate: 'max',
    worse: null,
    change: 'percent',
    kind: 'series',
    granularity: 'day',
    series: daySeries('temperature_max', 'temperature_max IS NOT NULL'),
    horizonDays: HORIZON_DAYS,
    defaultPeriod: TOMORROW,
  },
  {
    id: 'forecast.temperature_min',
    sourceId: 'src-forecast',
    label: 'Минимальная температура',
    unit: '°C',
    about: 'ночной минимум по прогнозу: заморозки, ночью холоднее, нижняя отметка, похолодание',
    entityKind: 'location',
    supports: ['last', 'avg', 'max', 'min'],
    defaultAggregate: 'min',
    worse: null,
    change: 'percent',
    kind: 'series',
    granularity: 'day',
    series: daySeries('temperature_min', 'temperature_min IS NOT NULL'),
    horizonDays: HORIZON_DAYS,
    defaultPeriod: TOMORROW,
  },
  {
    id: 'forecast.temperature',
    sourceId: 'src-forecast',
    label: 'Почасовая температура',
    unit: '°C',
    about:
      'температура воздуха по прогнозу — погода на ближайшие дни: сколько будет градусов, потеплеет или похолодает, теплеет, холодает, ожидается',
    entityKind: 'location',
    supports: ['last', 'avg', 'max', 'min'],
    defaultAggregate: 'avg',
    worse: null,
    change: 'percent',
    kind: 'series',
    // Канон семейства прогноза температуры — почасовая: без различающих
    // слов («днём», «максимум», «ночью») отвечает она (12 круг).
    canonical: true,
    granularity: 'hour',
    series: {
      table: 'forecast_hours',
      time: 'valid_at',
      value: 'temperature',
      entityColumn: 'location',
      where: 'temperature IS NOT NULL',
    },
    horizonDays: HORIZON_DAYS,
    defaultPeriod: TOMORROW,
  },
  {
    id: 'forecast.precipitation_probability',
    sourceId: 'src-forecast',
    label: 'Вероятность осадков',
    unit: '%',
    about:
      'вероятность осадков по прогнозу: будет ли дождь или снег, шанс, процент, брать ли зонт с собой',
    entityKind: 'location',
    supports: ['last', 'max', 'avg', 'min'],
    defaultAggregate: 'max',
    worse: 'higher',
    change: 'points',
    kind: 'series',
    granularity: 'hour',
    series: {
      table: 'forecast_hours',
      time: 'valid_at',
      value: 'precipitation_probability',
      entityColumn: 'location',
      where: 'precipitation_probability IS NOT NULL',
    },
    horizonDays: HORIZON_DAYS,
    defaultPeriod: TOMORROW,
  },
  {
    id: 'forecast.precipitation_sum',
    sourceId: 'src-forecast',
    label: 'Сумма осадков',
    unit: 'мм',
    about:
      'сколько осадков выпадет по прогнозу: сумма дождя и снега в миллиметрах, сколько прольётся, количество осадков, объём дождя, самый мокрый день, ожидается',
    entityKind: 'location',
    supports: ['last', 'sum', 'max'],
    defaultAggregate: 'sum',
    worse: 'higher',
    change: 'percent',
    kind: 'series',
    canonical: true,
    // Суточная сумма — накопление миллиметров за день (ADR-015).
    accumulate: true,
    granularity: 'day',
    series: daySeries('precipitation_sum', 'precipitation_sum IS NOT NULL'),
    horizonDays: HORIZON_DAYS,
    defaultPeriod: TOMORROW,
  },
  {
    id: 'forecast.wind_gusts',
    sourceId: 'src-forecast',
    label: 'Порывы ветра',
    // Коллектор запрашивает у Open-Meteo метры в секунду (wind_speed_unit=ms).
    unit: 'м/с',
    about:
      'порывы ветра и ветер по прогнозу: шквалы, насколько сильно сдувает, резкие усиления ветра',
    entityKind: 'location',
    // «Будут ли сильные порывы ветра в ближайшие три дня» без города —
    // максимум по всем городам прогноза (а не «назовите город»).
    entityOptional: true,
    supports: ['last', 'avg', 'max'],
    defaultAggregate: 'max',
    worse: 'higher',
    change: 'percent',
    kind: 'series',
    granularity: 'day',
    series: daySeries('wind_gusts_max', 'wind_gusts_max IS NOT NULL'),
    horizonDays: HORIZON_DAYS,
    defaultPeriod: TOMORROW,
  },
  {
    id: 'forecast.uv_index',
    sourceId: 'src-forecast',
    label: 'УФ-индекс',
    about:
      'УФ-индекс по прогнозу: ультрафиолет, защита кожи, индекс загара, обгорание, нужен ли крем от солнца, солнце, сильное солнце, сильным, насколько сильным',
    entityKind: 'location',
    // «Нужен ли крем от солнца завтра» без города — максимум по всем городам.
    entityOptional: true,
    supports: ['last', 'avg', 'max'],
    defaultAggregate: 'max',
    worse: 'higher',
    change: 'percent',
    kind: 'series',
    granularity: 'day',
    series: daySeries('uv_index_max', 'uv_index_max IS NOT NULL'),
    levels: UV_LEVELS,
    horizonDays: HORIZON_DAYS,
    defaultPeriod: TOMORROW,
  },
  {
    id: 'forecast.sunrise',
    sourceId: 'src-forecast',
    label: 'Восход',
    about:
      'восход солнца по прогнозу: рассвет, рассветёт, начало светового дня, когда светает, взойдёт, взойти, всход, когда солнце встаёт, утро, когда встаёт',
    entityKind: 'location',
    supports: ['last'],
    defaultAggregate: 'last',
    worse: null,
    change: 'percent',
    kind: 'series',
    valueKind: 'localTime',
    granularity: 'day',
    series: {
      ...daySeries('sunrise', 'sunrise IS NOT NULL'),
      value: minutesOfDay('sunrise'),
    },
    horizonDays: HORIZON_DAYS,
    defaultPeriod: TOMORROW,
  },
  {
    id: 'forecast.sunset',
    sourceId: 'src-forecast',
    label: 'Закат',
    about:
      'закат по прогнозу: стемнеет, сумерки, тьма, вечер, когда темнеет, сядет, сесть, закат солнца, заход, когда сядет',
    entityKind: 'location',
    supports: ['last'],
    defaultAggregate: 'last',
    worse: null,
    change: 'percent',
    kind: 'series',
    valueKind: 'localTime',
    granularity: 'day',
    series: {
      ...daySeries('sunset', 'sunset IS NOT NULL'),
      value: minutesOfDay('sunset'),
    },
    horizonDays: HORIZON_DAYS,
    defaultPeriod: TOMORROW,
  },
]

/** Прогноз хранит местное время локации — окна периода по поясу города. */
export const forecastMetrics: MetricDescriptor[] = forecastMetricList.map((metric) => ({
  ...metric,
  localTime: true,
}))
