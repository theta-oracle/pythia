/**
 * Описатели показателей погодного домена для реестра оракула: температура
 * (ряд + норма «обычной температуры»), ветер и осадки, качество воздуха.
 * Норма — по логике наблюдений погоды: средняя за те же даты (±3 дня)
 * прошлых лет, все часы суток.
 */

import { getDb } from '../../db.js'
import { nowMs as clockNow } from '../../clock.js'
import { locationTimeZone, localNowMs } from '../location-timezone.js'
import { seasonDates } from '../insight.js'
import { periodRange, type Range } from '../oracle/period.js'
import { europeanAqiLabel } from './insights.js'
import type { Frame, MetricDescriptor } from '../oracle/catalog.js'

const DAY_MS = 86_400_000

const WEEK: Frame['period'] = { kind: 'lastDays', days: 7 }

/**
 * Ряд нормы температуры: средняя за те же даты (±3 дня) прошлых лет, все часы.
 * Возвращает одну точку со средней нормой периода; null — истории мало.
 */
async function temperatureNormal(frame: Frame): Promise<Array<{ t: string; v: number }> | null> {
  const location = frame.entities.location?.[0] ?? 'minsk'
  // Норма считается по местному календарю города: observed_at — местное время.
  const timeZone = locationTimeZone(location)
  const now = clockNow()
  const localNow = timeZone == null ? now : localNowMs(timeZone, now)
  const range = periodRange(frame.period, localNow)
  const dates = [...new Set(rangeDays(range).flatMap((day) => seasonDates(day, 3)))]
  const year = range.to.slice(0, 4)
  const placeholders = dates.map(() => '?').join(', ')
  const row = getDb()
    .prepare(
      `SELECT avg(temperature) AS v FROM weather_observations
       WHERE location = ? AND temperature IS NOT NULL
         AND substr(observed_at, 1, 4) < ?
         AND substr(observed_at, 6, 5) IN (${placeholders})`,
    )
    .get(location, year, ...dates) as { v: number | null }
  if (row.v == null) {
    return null
  }
  return [{ t: range.from, v: row.v }]
}

/** Список дней 'YYYY-MM-DD' в границах периода (для окна сезона). */
function rangeDays(range: Range): string[] {
  const days: string[] = []
  let day = range.from.slice(0, 10)
  const last = range.to.slice(0, 10)
  let guard = 0
  while (day <= last && guard < 400) {
    days.push(day)
    day = new Date(Date.parse(`${day}T00:00:00.000Z`) + DAY_MS).toISOString().slice(0, 10)
    guard += 1
  }
  return days
}

const weatherMetricList: MetricDescriptor[] = [
  {
    id: 'weather.temperature',
    sourceId: 'src-weather',
    label: 'Температура воздуха',
    unit: '°C',
    about:
      'температура воздуха, архив погоды: погода, тепло, холодно, мороз, жара, градусы, обычная температура, прогрелось, прогрелась, прогрелись, мерзнет, мерзнем, средние значения, средними значениями',
    entityKind: 'location',
    supports: ['last', 'avg', 'max', 'min', 'change', 'vs_normal'],
    defaultAggregate: 'avg',
    worse: null,
    change: 'absolute',
    kind: 'series',
    canonical: true,
    granularity: 'hour',
    series: {
      table: 'weather_observations',
      time: 'observed_at',
      value: 'temperature',
      entityColumn: 'location',
      where: 'temperature IS NOT NULL',
    },
    normal: temperatureNormal,
    defaultPeriod: WEEK,
  },
  {
    id: 'weather.wind',
    sourceId: 'src-weather',
    label: 'Ветер',
    unit: 'м/с',
    about:
      'скорость ветра, архив погоды: ветер, ветрено, штиль, сильный ветер, буря, шторм, шквал, ураган, метры в секунду, как дует ветер, дул, дует, дуют, стихло, стих, затих, сдует',
    entityKind: 'location',
    supports: ['last', 'avg', 'max', 'change'],
    defaultAggregate: 'last',
    worse: null,
    change: 'percent',
    kind: 'series',
    granularity: 'hour',
    series: {
      table: 'weather_observations',
      time: 'observed_at',
      value: 'wind_speed',
      entityColumn: 'location',
      where: 'wind_speed IS NOT NULL',
    },
    defaultPeriod: WEEK,
  },
  {
    id: 'weather.precipitation',
    sourceId: 'src-weather',
    label: 'Осадки',
    unit: 'мм',
    about:
      'осадки, архив погоды: дождь, снег, непогода, ливень, морось, мокрый снег, сильный ливень, пик дождя, пик снега, дождливо, миллиметры осадков, спад, осадки растут или идут на спад, вода с неба, воды с неба, упало, упали, выпало, выпали, капает',
    entityKind: 'location',
    supports: ['last', 'max', 'change', 'sum'],
    defaultAggregate: 'last',
    worse: null,
    change: 'percent',
    kind: 'series',
    // Канон архива: «осадки» без климатических/прогнозных слов — архив.
    canonical: true,
    // Значение часа — накопление миллиметров: окно суммируется (ADR-015).
    accumulate: true,
    granularity: 'hour',
    series: {
      table: 'weather_observations',
      time: 'observed_at',
      value: 'precipitation',
      entityColumn: 'location',
      where: 'precipitation IS NOT NULL',
    },
    defaultPeriod: WEEK,
  },
  {
    id: 'air.aqi',
    sourceId: 'src-air',
    label: 'Индекс качества воздуха',
    about:
      'индекс качества воздуха по европейской шкале: чистый воздух, чистота воздуха, загрязнено, смог, выхлопы, AQI, чем дышим, дышится, легко дышится, нормально дышать, смрад',
    entityKind: 'location',
    // min — «самый чистый воздух / чище»: чистый воздух = низкий AQI
    // (ров 3: прежде сравнение пары «чище» не могло ответить минимумом).
    supports: ['last', 'avg', 'max', 'min', 'change'],
    defaultAggregate: 'last',
    worse: 'higher',
    change: 'percent',
    kind: 'series',
    canonical: true,
    granularity: 'hour',
    // Слово уровня для пояснения: «оценка: умеренно». Домен знает шкалу.
    scaleLabel: europeanAqiLabel,
    series: {
      table: 'air_observations',
      time: 'observed_at',
      value: 'european_aqi',
      entityColumn: 'location',
      where: 'european_aqi IS NOT NULL',
    },
    defaultPeriod: WEEK,
  },
  {
    id: 'air.pm25',
    sourceId: 'src-air',
    label: 'Взвешенные частицы PM2,5',
    unit: 'мкг/м³',
    about:
      'концентрация частиц PM2,5 в воздухе: тонкая пыль, пыль, мелкая пыль, выхлопные газы, дым, дымка, мелкая взвесь, микрограммы',
    entityKind: 'location',
    // min — «чище»: чистый воздух = меньше частиц (ров 3).
    supports: ['last', 'avg', 'max', 'min', 'change'],
    defaultAggregate: 'last',
    worse: 'higher',
    change: 'percent',
    kind: 'series',
    granularity: 'hour',
    series: {
      table: 'air_observations',
      time: 'observed_at',
      value: 'pm2_5',
      entityColumn: 'location',
      where: 'pm2_5 IS NOT NULL',
    },
    defaultPeriod: WEEK,
  },
  {
    id: 'air.pm10',
    sourceId: 'src-air',
    label: 'Взвешенные частицы PM10',
    unit: 'мкг/м³',
    about:
      'концентрация частиц PM10 в воздухе: крупная пыль, грязь в воздухе, пыльная взвесь, пыльца, песчаная взвесь, пыльные бури, микрограммы',
    entityKind: 'location',
    // min — «чище»: чистый воздух = меньше частиц (ров 3).
    supports: ['last', 'avg', 'max', 'min', 'change'],
    defaultAggregate: 'last',
    worse: 'higher',
    change: 'percent',
    kind: 'series',
    granularity: 'hour',
    series: {
      table: 'air_observations',
      time: 'observed_at',
      value: 'pm10',
      entityColumn: 'location',
      where: 'pm10 IS NOT NULL',
    },
    defaultPeriod: WEEK,
  },
]

/** Все ряды погоды и воздуха хранят местное время сущности — окна по поясу города. */
export const weatherMetrics: MetricDescriptor[] = weatherMetricList.map((metric) => ({
  ...metric,
  localTime: true,
}))
