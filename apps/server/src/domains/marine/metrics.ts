/**
 * Описатели морских наблюдений Open-Meteo Marine (`src-marine`): высота волн,
 * период волн и температура поверхности моря у пяти прибрежных городов.
 * Время — местное наивное (как у погоды и воздуха).
 */

import type { MetricDescriptor } from '../oracle/catalog.js'

const WEEK: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 7 }

const marineMetricList: MetricDescriptor[] = [
  {
    id: 'marine.wave_height',
    sourceId: 'src-marine',
    label: 'Высота волн',
    unit: 'м',
    about:
      'высота волн у берега: волны, море, волнение, прибой, шторм, качка, сильное волнение, спокойное море, волна, гребни волн, высота прибоя, метры волн',
    entityKind: 'location',
    supports: ['last', 'avg', 'max', 'min', 'change'],
    defaultAggregate: 'last',
    // Больше — сильнее волнение; «спокойнее море» — минимум.
    worse: 'higher',
    change: 'percent',
    kind: 'series',
    granularity: 'hour',
    series: {
      table: 'marine_observations',
      time: 'observed_at',
      value: 'wave_height',
      entityColumn: 'location',
      where: 'wave_height IS NOT NULL',
    },
    defaultPeriod: WEEK,
  },
  {
    id: 'marine.wave_period',
    sourceId: 'src-marine',
    label: 'Период волн',
    unit: 'с',
    about:
      'период волн: частота волн, длина волн, интервал между гребнями, мертвая зыбь, период прибоя, частота колебаний',
    entityKind: 'location',
    supports: ['last', 'avg', 'max', 'min', 'change'],
    defaultAggregate: 'last',
    worse: null,
    change: 'percent',
    kind: 'series',
    granularity: 'hour',
    series: {
      table: 'marine_observations',
      time: 'observed_at',
      value: 'wave_period',
      entityColumn: 'location',
      where: 'wave_period IS NOT NULL',
    },
    defaultPeriod: WEEK,
  },
  {
    id: 'marine.sea_temperature',
    sourceId: 'src-marine',
    label: 'Температура воды у берега',
    unit: '°C',
    about:
      'температура морской воды: температура моря, вода в море, поверхность моря, море у берега, купаться, тёплая вода, холодная вода, градусы моря, поверхностная температура',
    entityKind: 'location',
    supports: ['last', 'avg', 'max', 'min', 'change'],
    defaultAggregate: 'last',
    worse: null,
    change: 'absolute',
    kind: 'series',
    granularity: 'hour',
    series: {
      table: 'marine_observations',
      time: 'observed_at',
      value: 'sea_temperature',
      entityColumn: 'location',
      where: 'sea_temperature IS NOT NULL',
    },
    defaultPeriod: WEEK,
  },
]

/** Море хранит местное время города — окна периода по поясу локации. */
export const marineMetrics: MetricDescriptor[] = marineMetricList.map((metric) => ({
  ...metric,
  localTime: true,
}))
