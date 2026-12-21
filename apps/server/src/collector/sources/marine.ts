/**
 * Open-Meteo Marine (`src-marine`): часовые волны и температура поверхности
 * моря у пяти прибрежных городов. Один запрос на город отдаёт весь ряд с 2020
 * года, поэтому свежий прогон — последние сутки, а полный — вся история.
 */

import { getDb } from '../../db.js'
import { MARINE, marineEndDate } from '../config.js'
import { fetchJson } from '../http.js'
import type { CollectOptions } from '../cadence.js'
import { pause } from './history.js'

interface MarineResponse {
  hourly?: {
    time?: string[]
    wave_height?: Array<number | null>
    wave_period?: Array<number | null>
    wave_direction?: Array<number | null>
    sea_surface_temperature?: Array<number | null>
  }
}

export interface MarineRow {
  location: string
  observedAt: string
  waveHeight: number | null
  wavePeriod: number | null
  waveDirection: number | null
  seaTemperature: number | null
}

/** Часовой ответ Open-Meteo Marine → строки; часы без единого значения не пишутся. */
export function buildMarineRows(location: string, payload: MarineResponse): MarineRow[] {
  const hourly = payload.hourly
  const times = hourly?.time ?? []
  const rows: MarineRow[] = []
  for (let index = 0; index < times.length; index += 1) {
    const waveHeight = hourly?.wave_height?.[index] ?? null
    const wavePeriod = hourly?.wave_period?.[index] ?? null
    const waveDirection = hourly?.wave_direction?.[index] ?? null
    const seaTemperature = hourly?.sea_surface_temperature?.[index] ?? null
    if (
      waveHeight == null &&
      wavePeriod == null &&
      waveDirection == null &&
      seaTemperature == null
    ) {
      continue
    }
    rows.push({
      location,
      observedAt: times[index] ?? '',
      waveHeight,
      wavePeriod,
      waveDirection,
      seaTemperature,
    })
  }
  return rows
}

function marineUrl(
  location: (typeof MARINE.locations)[number],
  startDate: string,
  endDate: string,
): string {
  const url = new URL(MARINE.apiBase)
  url.searchParams.set('latitude', String(location.latitude))
  url.searchParams.set('longitude', String(location.longitude))
  url.searchParams.set('start_date', startDate)
  url.searchParams.set('end_date', endDate)
  url.searchParams.set('hourly', MARINE.hourly.join(','))
  url.searchParams.set('timezone', location.timezone)
  return url.toString()
}

export interface MarineCollectResult {
  inserted: number
  updated: number
}

export async function collectMarine(options: CollectOptions = {}): Promise<MarineCollectResult> {
  const db = getDb()
  const countBefore = (
    db.prepare('SELECT count(*) AS c FROM marine_observations').get() as { c: number }
  ).c
  const upsert = db.prepare(`
    INSERT INTO marine_observations
      (location, observed_at, wave_height, wave_period, wave_direction, sea_temperature)
    VALUES
      (@location, @observedAt, @waveHeight, @wavePeriod, @waveDirection, @seaTemperature)
    ON CONFLICT (location, observed_at) DO UPDATE SET
      wave_height = excluded.wave_height,
      wave_period = excluded.wave_period,
      wave_direction = excluded.wave_direction,
      sea_temperature = excluded.sea_temperature
  `)
  const writeAll = db.transaction((rows: MarineRow[]) => {
    for (const row of rows) {
      upsert.run(row)
    }
  })
  let processed = 0
  const startDate = options.startDate ?? MARINE.startDate
  const endDate = marineEndDate()
  for (const [index, location] of MARINE.locations.entries()) {
    if (index > 0) {
      await pause(MARINE.requestPauseMs)
    }
    const payload = await fetchJson<MarineResponse>(marineUrl(location, startDate, endDate))
    const rows = buildMarineRows(location.name, payload)
    writeAll(rows)
    processed += rows.length
  }
  const countAfter = (
    db.prepare('SELECT count(*) AS c FROM marine_observations').get() as { c: number }
  ).c
  const inserted = countAfter - countBefore
  return { inserted, updated: processed - inserted }
}
