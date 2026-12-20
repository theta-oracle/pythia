/**
 * Описатели показателей землетрясений для реестра оракула: число событий,
 * магнитуда (ряд + запись «крупнейшее») и ближайшее событие к городу.
 * Название места в ответах — по-русски, через словарь placeLabel.
 */

import { getDb, getDataUntil } from '../../db.js'
import { haversineKm } from './insights.js'
import { placeLabel } from './place.js'
import { WEATHER } from '../../collector/config.js'
import { formatRu } from '../insight.js'
import { periodRange, periodText } from '../oracle/period.js'
import { fmtMoment, fmtFetchTime } from '../oracle/format.js'
import type { Frame, MetricDescriptor, OracleAnswer } from '../oracle/catalog.js'

const WEEK: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 7 }

/**
 * Ближайшее землетрясение к городу: события периода с координатами очага,
 * расстояние по большой окружности до локации. Ответ — «top» по расстоянию.
 */
function nearestQuakeAnswer(frame: Frame): OracleAnswer {
  const href = '#source/geo'
  const meta = `USGS · землетрясения${dataUntilPart('src-earthquakes')} · получено ${fmtFetchTime(Date.now())}`
  const raw = frame.entities.location?.[0]
  if (raw == null || raw.length === 0) {
    return {
      status: 'unknown',
      value: '',
      label: 'Ближайшее землетрясение',
      detail: '',
      meta,
      href,
      reason: 'назовите город — к нему оракул меряет расстояние до событий',
    }
  }
  const anchor = WEATHER.locations.find((entry) => entry.name === raw)
  if (anchor == null) {
    return {
      status: 'unknown',
      value: '',
      label: 'Ближайшее землетрясение',
      detail: '',
      meta,
      href,
      reason: 'этого города нет среди локаций оракула — есть Минск и Варшава',
    }
  }
  // Родительный падеж: «1528 км до Минска», «… до Варшавы».
  const cityLabel = anchor.name === 'minsk' ? 'Минска' : 'Варшавы'
  const range = periodRange(frame.period, Date.now())
  const rows = getDb()
    .prepare(
      `SELECT id, mag, place, time, latitude, longitude FROM quake_events
       WHERE time >= ? AND time <= ? AND latitude IS NOT NULL AND longitude IS NOT NULL`,
    )
    .all(range.from, range.to) as Array<{
    id: string
    mag: number | null
    place: string | null
    time: string | null
    latitude: number | null
    longitude: number | null
  }>
  let best: { row: (typeof rows)[number]; km: number } | null = null
  for (const row of rows) {
    if (row.latitude == null || row.longitude == null) {
      continue
    }
    const km = haversineKm(anchor.latitude, anchor.longitude, row.latitude, row.longitude)
    if (best == null || km < best.km) {
      best = { row, km }
    }
  }
  if (best == null) {
    return {
      status: 'unknown',
      value: '',
      label: 'Ближайшее землетрясение',
      detail: '',
      meta,
      href,
      reason: `${periodText(frame.period, Date.now())} событий с координатами нет`,
    }
  }
  const km = Math.round(best.km)
  const place = best.row.place == null ? null : placeLabel(best.row.place)
  const magnitude = best.row.mag == null ? '' : `, магнитуда ${formatRu(best.row.mag, 1)}`
  const when = best.row.time == null ? '' : `, ${fmtMoment(best.row.time)}`
  return {
    status: 'answer',
    value: formatRu(km),
    unit: 'км',
    label: 'Ближайшее землетрясение',
    detail: `${place ?? 'место не указано'}${magnitude}${when} — ${formatRu(km)} км до ${cityLabel}`,
    meta,
    href,
  }
}

/** «данные до 8 дек, 11:59 UTC» для строки происхождения. */
function dataUntilPart(sourceId: string): string {
  const until = getDataUntil(sourceId)
  return until == null ? '' : ` · данные до ${fmtMoment(until)}`
}

export const geoMetrics: MetricDescriptor[] = [
  {
    id: 'geo.quakes',
    sourceId: 'src-earthquakes',
    label: 'Землетрясения',
    about:
      'сколько землетрясений случилось в стране или в мире: толчки, подземные толчки, тряска, события, трясло, тряслось, тряслась, трясет, чаще, сейсмоактивность, сейсмособытия, частота землетрясений',
    entityKind: 'country',
    // «Землетрясений за неделю» без страны — счёт по всему миру, это осмысленно.
    entityOptional: true,
    supports: ['count', 'change'],
    defaultAggregate: 'count',
    worse: null,
    change: 'percent',
    kind: 'series',
    // Лента событий: окно копит толчки (ADR-015).
    accumulate: true,
    // Единицы счёта: «сколько толчков» — счёт, «сила толчков» — магнитуда.
    nouns: ['землетрясение', 'толчок', 'тряска'],
    granularity: 'event',
    series: {
      table: 'quake_events',
      time: 'time',
      value: '1',
      entityColumn: 'place',
      entityMatch: 'search',
    },
    defaultPeriod: WEEK,
  },
  {
    id: 'geo.magnitude',
    sourceId: 'src-earthquakes',
    label: 'Магнитуда',
    about:
      'магнитуда землетрясений: сила, скольких баллов достигло, баллы магнитуды, сильнейшая тряска, самый сильный толчок, тряхнуло, средняя магнитуда',
    entityKind: 'country',
    entityOptional: true,
    supports: ['last', 'avg', 'max', 'top'],
    defaultAggregate: 'max',
    worse: 'higher',
    change: 'percent',
    topText: 'magnitude',
    kind: 'series',
    canonical: true,
    // Единица силы: «сильнейший толчок» остаётся здесь по словам силы, а
    // «число толчков» уходит в счёт по существительному (ADR-015).
    nouns: ['магнитуда'],
    granularity: 'event',
    series: {
      table: 'quake_events',
      time: 'time',
      value: 'mag',
      entityColumn: 'place',
      entityMatch: 'search',
      where: 'mag IS NOT NULL',
    },
    records: {
      table: 'quake_events',
      order: 'mag DESC, time DESC',
      titleColumn: 'place',
      timeColumn: 'time',
      entityColumn: 'place',
      entityMatch: 'search',
    },
    // Место записи по-русски: «Филиппины, 84 км к востоку от Барселона».
    formatTitle: (title) => placeLabel(title) ?? title,
    defaultPeriod: WEEK,
  },
  {
    id: 'geo.nearest',
    sourceId: 'src-earthquakes',
    label: 'Ближайшее землетрясение',
    unit: 'км',
    about:
      'ближайшее к городу землетрясение: рядом ли трясло, близость, расстояние до очага, эпицентр, толчок, толчки',
    entityKind: 'location',
    supports: ['top'],
    defaultAggregate: 'top',
    worse: null,
    change: 'percent',
    kind: 'custom',
    granularity: 'event',
    custom: nearestQuakeAnswer,
    defaultPeriod: WEEK,
  },
]
