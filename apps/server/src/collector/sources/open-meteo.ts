import { getDb } from '../../db.js'
import { weatherEndDate, weatherFreshStartDate, WEATHER } from '../config.js'
import { fetchJson } from '../http.js'
import type { CollectOptions } from '../cadence.js'
import { loadHistoryChunks, pause } from './history.js'

interface OpenMeteoResponse {
  hourly: {
    time: string[]
    temperature_2m: Array<number | null>
    relative_humidity_2m: Array<number | null>
    precipitation: Array<number | null>
    wind_speed_10m: Array<number | null>
    weather_code: Array<number | null>
  }
}

interface WeatherRow {
  location: string
  observedAt: string
  temperature: number | null
  humidity: number | null
  precipitation: number | null
  windSpeed: number | null
  weatherCode: number | null
}

interface WeatherLocation {
  name: string
  label: string
  latitude: number
  longitude: number
  timezone: string
}

const DAY_MS = 86_400_000

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/** Диапазон дат режется на куски — так ответы API остаются небольшими. */
export function chunkRanges(
  start: string,
  end: string,
  chunkDays: number,
): Array<[string, string]> {
  const chunks: Array<[string, string]> = []
  const finish = new Date(`${end}T00:00:00Z`).getTime()
  let cursor = new Date(`${start}T00:00:00Z`).getTime()
  while (cursor <= finish) {
    const chunkEnd = Math.min(cursor + (chunkDays - 1) * DAY_MS, finish)
    chunks.push([toIsoDate(new Date(cursor)), toIsoDate(new Date(chunkEnd))])
    cursor = chunkEnd + DAY_MS
  }
  return chunks
}

function buildRows(location: string, payload: OpenMeteoResponse): WeatherRow[] {
  const hourly = payload.hourly
  return hourly.time.map((observedAt, index) => ({
    location,
    observedAt,
    temperature: hourly.temperature_2m[index] ?? null,
    humidity: hourly.relative_humidity_2m[index] ?? null,
    precipitation: hourly.precipitation[index] ?? null,
    windSpeed: hourly.wind_speed_10m[index] ?? null,
    weatherCode: hourly.weather_code[index] ?? null,
  }))
}

/** Местный текущий час в формате observed_at (YYYY-MM-DDTHH:00) — срез по поясу локации. */
export function localHourNow(timeZone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(now)
  const part = (type: string): string => parts.find((item) => item.type === type)?.value ?? '00'
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:00`
}

/**
 * Свежие часы из forecast API: только позже конца архива и не позже «сейчас».
 * Пересечение с архивом исключено — архивные (реанализ) значения не
 * перезаписываются модельными; будущие часы сегодняшнего дня не пишутся.
 */
export function recentForecastRows(
  location: string,
  payload: OpenMeteoResponse,
  afterDate: string,
  nowLocal: string,
): WeatherRow[] {
  return buildRows(location, payload).filter(
    (row) => row.observedAt.slice(0, 10) > afterDate && row.observedAt <= nowLocal,
  )
}

/**
 * Архив погоды Open-Meteo: 15 городов с 2010-01-01.
 *
 * Прогон лёгкий: свежее окно (последние 30 суток архива) — по одному запросу
 * на город, дальше — дозагрузка истории годовыми кусками назад от минимальной
 * даты каждого города до 2022-01-01, не больше historyChunksPerRun кусков за
 * прогон. Минимум перечитывается из базы после каждого куска: перезапущенный
 * процесс продолжает с фактического минимума, а не с нуля. Конец куска —
 * день минимума включительно: день перекрывается безвредно, часы заменяются
 * через upsert по (location, observed_at). Между запросами пауза: политика
 * Open-Meteo — не быстрее 10 запросов в минуту.
 *
 * Архив отдаёт данные только по «сегодня − 6» (лаг поставщика). Последние
 * сутки добираются из forecast API (past_days) в ту же таблицу: иначе
 * «сейчас», «сегодня» и «за неделю» по погоде молчат при живом сборе.
 */
export async function collectWeather(
  options: CollectOptions = {},
): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const countBefore = (
    db.prepare('SELECT count(*) AS c FROM weather_observations').get() as { c: number }
  ).c
  const upsert = db.prepare(`
    INSERT INTO weather_observations
      (location, observed_at, temperature, humidity, precipitation, wind_speed, weather_code)
    VALUES
      (@location, @observedAt, @temperature, @humidity, @precipitation, @windSpeed, @weatherCode)
    ON CONFLICT (location, observed_at) DO UPDATE SET
      temperature = excluded.temperature,
      humidity = excluded.humidity,
      precipitation = excluded.precipitation,
      wind_speed = excluded.wind_speed,
      weather_code = excluded.weather_code
  `)
  const writeChunk = db.transaction((rows: WeatherRow[]) => {
    for (const row of rows) {
      upsert.run(row)
    }
  })

  const loadRange = async (location: WeatherLocation, startDate: string, endDate: string) => {
    const url = new URL('https://archive-api.open-meteo.com/v1/archive')
    url.searchParams.set('latitude', String(location.latitude))
    url.searchParams.set('longitude', String(location.longitude))
    url.searchParams.set('start_date', startDate)
    url.searchParams.set('end_date', endDate)
    url.searchParams.set('hourly', WEATHER.hourly.join(','))
    // Без единицы Open-Meteo отдаёт ветер в км/ч; продукт показывает метры в секунду.
    url.searchParams.set('wind_speed_unit', 'ms')
    url.searchParams.set('timezone', location.timezone)
    const payload = await fetchJson<OpenMeteoResponse>(url.toString())
    const rows = buildRows(location.name, payload)
    writeChunk(rows)
    return rows.length
  }

  /**
   * Свежие часы после конца архива — из forecast API (past_days). Те же
   * часовые величины и та же единица ветра, время местное: строки ложатся
   * в weather_observations без пересчёта.
   */
  const loadRecent = async (location: WeatherLocation, afterDate: string): Promise<number> => {
    const url = new URL('https://api.open-meteo.com/v1/forecast')
    url.searchParams.set('latitude', String(location.latitude))
    url.searchParams.set('longitude', String(location.longitude))
    url.searchParams.set('hourly', WEATHER.hourly.join(','))
    url.searchParams.set('past_days', String(WEATHER.pastDays))
    url.searchParams.set('forecast_days', '1')
    url.searchParams.set('wind_speed_unit', 'ms')
    url.searchParams.set('timezone', location.timezone)
    const payload = await fetchJson<OpenMeteoResponse>(url.toString())
    const rows = recentForecastRows(
      location.name,
      payload,
      afterDate,
      localHourNow(location.timezone),
    )
    writeChunk(rows)
    return rows.length
  }

  const minObservedAt = (location: string): string | null =>
    (
      db
        .prepare('SELECT min(observed_at) AS v FROM weather_observations WHERE location = ?')
        .get(location) as { v: string | null }
    ).v

  let processed = 0
  let requests = 0
  const startDate = options.startDate ?? weatherFreshStartDate()
  for (const location of WEATHER.locations) {
    for (const [chunkStart, endDate] of chunkRanges(
      startDate,
      weatherEndDate(),
      WEATHER.chunkDays,
    )) {
      if (requests > 0) {
        await pause(WEATHER.historyPauseMs)
      }
      processed += await loadRange(location, chunkStart, endDate)
      requests += 1
    }
  }

  // Лаг архива (~6 суток) закрывается свежими часами forecast API: без них
  // «сейчас», «сегодня» и «за неделю» по погоде молчат при живом сборе.
  const archiveEnd = weatherEndDate()
  for (const location of WEATHER.locations) {
    if (requests > 0) {
      await pause(WEATHER.recentPauseMs)
    }
    processed += await loadRecent(location, archiveEnd)
    requests += 1
  }

  // Строки кусков уже учтены в processed внутри loadChunk; возвращённое число
  // кусков к счётчику строк не прибавляется. Бюджет кусков общий на прогон.
  let budget = WEATHER.historyChunksPerRun
  for (const location of WEATHER.locations) {
    if (budget <= 0) {
      break
    }
    const loaded = await loadHistoryChunks({
      chunksPerRun: budget,
      pauseMs: WEATHER.historyPauseMs,
      targetDate: WEATHER.startDate,
      chunkDays: WEATHER.historyChunkDays,
      minDate: () => minObservedAt(location.name),
      loadChunk: async (chunk) => {
        processed += await loadRange(location, chunk.start, chunk.end)
      },
    })
    budget -= loaded
  }

  const countAfter = (
    db.prepare('SELECT count(*) AS c FROM weather_observations').get() as { c: number }
  ).c
  const inserted = countAfter - countBefore
  return { inserted, updated: processed - inserted }
}
