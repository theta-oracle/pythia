/**
 * Open-Meteo Climate (`src-climate`): ежедневные климатические проекции по
 * 15 городам до 2050 года (одна модель — детерминированный ряд).
 */

import { getDb } from '../../db.js'
import { CLIMATE } from '../config.js'
import { fetchJson } from '../http.js'
import { pause } from './history.js'

interface ClimateResponse {
  daily?: {
    time?: string[]
    temperature_2m_mean?: Array<number | null>
    temperature_2m_max?: Array<number | null>
    precipitation_sum?: Array<number | null>
  }
}

export interface ClimateRow {
  location: string
  date: string
  temperatureMean: number | null
  temperatureMax: number | null
  precipitation: number | null
}

/** Ответ Climate API → строки; сутки без единого значения не пишутся. */
export function buildClimateRows(location: string, payload: ClimateResponse): ClimateRow[] {
  const daily = payload.daily
  const times = daily?.time ?? []
  const rows: ClimateRow[] = []
  for (let index = 0; index < times.length; index += 1) {
    const temperatureMean = daily?.temperature_2m_mean?.[index] ?? null
    const temperatureMax = daily?.temperature_2m_max?.[index] ?? null
    const precipitation = daily?.precipitation_sum?.[index] ?? null
    if (temperatureMean == null && temperatureMax == null && precipitation == null) {
      continue
    }
    rows.push({
      location,
      date: times[index] ?? '',
      temperatureMean,
      temperatureMax,
      precipitation,
    })
  }
  return rows
}

function climateUrl(
  location: (typeof CLIMATE.locations)[number],
  startDate: string,
  endDate: string,
): string {
  const url = new URL(CLIMATE.apiBase)
  url.searchParams.set('latitude', String(location.latitude))
  url.searchParams.set('longitude', String(location.longitude))
  url.searchParams.set('start_date', startDate)
  url.searchParams.set('end_date', endDate)
  url.searchParams.set('models', CLIMATE.model)
  url.searchParams.set('daily', CLIMATE.daily.join(','))
  url.searchParams.set('timezone', location.timezone)
  return url.toString()
}

export interface ClimateCollectResult {
  inserted: number
  updated: number
}

export async function collectClimate(): Promise<ClimateCollectResult> {
  const db = getDb()
  const countBefore = (db.prepare('SELECT count(*) AS c FROM climate_daily').get() as { c: number })
    .c
  const upsert = db.prepare(`
    INSERT INTO climate_daily
      (location, date, temperature_mean, temperature_max, precipitation)
    VALUES
      (@location, @date, @temperatureMean, @temperatureMax, @precipitation)
    ON CONFLICT (location, date) DO UPDATE SET
      temperature_mean = excluded.temperature_mean,
      temperature_max = excluded.temperature_max,
      precipitation = excluded.precipitation
  `)
  const writeAll = db.transaction((rows: ClimateRow[]) => {
    for (const row of rows) {
      upsert.run(row)
    }
  })
  let processed = 0
  let fetched = 0
  const coverage = db.prepare(
    'SELECT min(date) AS first, max(date) AS last FROM climate_daily WHERE location = ?',
  )
  for (const location of CLIMATE.locations) {
    // Проекция — фиксированный ряд 2025–2050: уже загруженный город не
    // перезапрашивается (API строго лимитирует частоту), дозагружаются
    // только пустые/неполные города.
    const have = coverage.get(location.name) as { first: string | null; last: string | null }
    if (
      have.first != null &&
      have.first <= CLIMATE.startDate &&
      have.last != null &&
      have.last >= CLIMATE.coverageEnd
    ) {
      continue
    }
    if (fetched > 0) {
      await pause(CLIMATE.requestPauseMs)
    }
    const payload = await fetchJson<ClimateResponse>(
      climateUrl(location, CLIMATE.startDate, CLIMATE.endDate),
    )
    const rows = buildClimateRows(location.name, payload)
    writeAll(rows)
    processed += rows.length
    fetched += 1
  }
  const countAfter = (db.prepare('SELECT count(*) AS c FROM climate_daily').get() as { c: number })
    .c
  const inserted = countAfter - countBefore
  return { inserted, updated: processed - inserted }
}
