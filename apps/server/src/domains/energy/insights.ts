import { getDb } from '../../db.js'
import {
  clamp01,
  cachedInsights,
  finalizeInsights,
  formatDayTime,
  formatRu,
  type InsightBase,
} from '../insight.js'

const DAY_MS = 86_400_000

export interface CarbonNowRef {
  intervalFrom: string
  actual: number
  indexName: string | null
}

/** Оценка углеродоёмкости: категория оператора, при её отсутствии — пороги по значению. */
export function carbonIndexLabel(actual: number, indexName: string | null): string {
  if (indexName === 'low') {
    return 'низкая'
  }
  if (indexName === 'moderate') {
    return 'умеренная'
  }
  if (indexName === 'high') {
    return 'высокая'
  }
  if (indexName === 'very high') {
    return 'очень высокая'
  }
  if (actual < 100) {
    return 'низкая'
  }
  if (actual < 200) {
    return 'умеренная'
  }
  if (actual < 300) {
    return 'высокая'
  }
  return 'очень высокая'
}

/** Правило: текущая углеродоёмкость с оценкой по шкале. */
export function currentCarbonInsight(row: CarbonNowRef | null): InsightBase | null {
  if (!row) {
    return null
  }
  const label = carbonIndexLabel(row.actual, row.indexName)
  return {
    id: `energy:now:${row.intervalFrom}`,
    kind: 'fact',
    title: `Углеродоёмкость сейчас: ${formatRu(row.actual)} — ${label}`,
    detail: `${formatRu(row.actual)} гCO₂/кВт·ч за интервал, начавшийся ${formatDayTime(row.intervalFrom)} UTC`,
    significance: clamp01(row.actual / 400),
    observedAt: row.intervalFrom,
    refId: row.intervalFrom,
    refLabel: `${formatDayTime(row.intervalFrom)} UTC`,
  }
}

export interface CarbonWindowRef {
  intervalFrom: string
  forecast: number
}

/** Правило: интервал с наименьшей прогнозной углеродоёмкостью в ближайшие сутки. */
export function bestWindowInsight(row: CarbonWindowRef | null): InsightBase | null {
  if (!row) {
    return null
  }
  return {
    id: `energy:best-window:${row.intervalFrom}`,
    kind: 'fact',
    title: `Самый чистый интервал ближайших суток — ${formatDayTime(row.intervalFrom)} UTC`,
    detail: `Прогноз ${formatRu(row.forecast)} гCO₂/кВт·ч — лучшее время для затратных задач`,
    significance: 0.55,
    observedAt: row.intervalFrom,
    refId: row.intervalFrom,
    refLabel: formatDayTime(row.intervalFrom),
  }
}

/** Русское склонение «интервал/интервала/интервалов». */
export function pluralIntervals(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) {
    return 'интервал'
  }
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return 'интервала'
  }
  return 'интервалов'
}

export interface WindShareRef {
  /** Средняя доля ветра, %. */
  avgPerc: number
  /** Сколько интервалов с посчитанным фактом попало в окно. */
  intervals: number
}

/** Правило: доля ветра за сутки. */
export function windShareInsight(row: WindShareRef | null): InsightBase | null {
  if (!row || row.intervals <= 0) {
    return null
  }
  return {
    id: 'energy:wind-share',
    kind: 'fact',
    title: `Ветер дал ${formatRu(row.avgPerc, 1)} % генерации за сутки`,
    detail: `Средняя доля ветра за последние 24 часа (${formatRu(row.intervals)} ${pluralIntervals(row.intervals)})`,
    significance: clamp01(row.avgPerc / 70),
    observedAt: null,
    refId: null,
    refLabel: null,
  }
}

/** Наблюдения энергии: три правила над интервалами углеродоёмкости. */
export function computeEnergyInsights(): InsightBase[] {
  return cachedInsights('energy', () => {
    const db = getDb()
    const now = new Date().toISOString()
    const dayAgo = new Date(Date.now() - DAY_MS).toISOString()
    const dayAhead = new Date(Date.now() + DAY_MS).toISOString()
    const current = db
      .prepare(
        `SELECT interval_from AS intervalFrom, actual, index_name AS indexName
         FROM carbon_intervals
         WHERE actual IS NOT NULL
         ORDER BY interval_from DESC
         LIMIT 1`,
      )
      .get() as CarbonNowRef | undefined
    const bestWindow = db
      .prepare(
        `SELECT interval_from AS intervalFrom, forecast
         FROM carbon_intervals
         WHERE interval_from >= ? AND interval_from < ? AND forecast IS NOT NULL
         ORDER BY forecast ASC, interval_from ASC
         LIMIT 1`,
      )
      .get(now, dayAhead) as CarbonWindowRef | undefined
    const wind = db
      .prepare(
        `SELECT avg(g.perc) AS avgPerc, count(*) AS intervals
         FROM carbon_generation g
         WHERE g.fuel = 'wind' AND g.interval_from >= ?
           AND EXISTS (
             SELECT 1 FROM carbon_intervals i
             WHERE i.interval_from = g.interval_from AND i.actual IS NOT NULL
           )`,
      )
      .get(dayAgo) as { avgPerc: number | null; intervals: number }
    return finalizeInsights([
      currentCarbonInsight(current ?? null),
      bestWindowInsight(bestWindow ?? null),
      windShareInsight({
        avgPerc: wind.avgPerc ?? 0,
        intervals: Number(wind.intervals ?? 0),
      }),
    ])
  })
}
