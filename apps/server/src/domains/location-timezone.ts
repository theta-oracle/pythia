/**
 * Пояса локаций и перевод «местного стенового» времени в UTC-метку.
 *
 * Часть рядов (погода, воздух, прогноз, море) хранит время как наивную стену
 * города (`2026-12-17T01:00` в Минске). Движку для окна периода нужна та же
 * шкала: сдвигаем «сейчас» на смещение пояса и считаем границы периода в
 * местном времени сущности. Здесь же — смещение пояса с учётом летнего времени.
 */

import { MARINE, WEATHER } from '../collector/config.js'

const LOCATION_TIMEZONES = new Map([
  ...WEATHER.locations.map((place) => [place.name, place.timezone] as const),
  ...MARINE.locations.map((place) => [place.name, place.timezone] as const),
])

const formatters = new Map<string, Intl.DateTimeFormat>()

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone)
  if (cached != null) {
    return cached
  }
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  formatters.set(timeZone, formatter)
  return formatter
}

/** Пояс локации из реестра погоды; null — локация неизвестна. */
export function locationTimeZone(name: string): string | null {
  return LOCATION_TIMEZONES.get(name) ?? null
}

/**
 * Смещение пояса относительно UTC на момент atMs (мс): Минск зимой +10 800 000.
 * Считается через стену пояса, поэтому верно и при переходе на летнее время.
 */
export function timeZoneOffsetMs(timeZone: string, atMs: number): number {
  const parts = partsFormatter(timeZone).formatToParts(new Date(atMs))
  const part = (type: Intl.DateTimeFormatPartTypes): number => {
    const raw = parts.find((item) => item.type === type)?.value ?? '0'
    return Number(raw)
  }
  const hour = part('hour') === 24 ? 0 : part('hour')
  const wallUtcMs = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    hour,
    part('minute'),
    part('second'),
  )
  return wallUtcMs - Math.floor(atMs / 1000) * 1000
}

/** «Сейчас» на шкале местного времени сущности: UTC-метка, сдвинутая на пояс. */
export function localNowMs(timeZone: string, atMs: number): number {
  return atMs + timeZoneOffsetMs(timeZone, atMs)
}
