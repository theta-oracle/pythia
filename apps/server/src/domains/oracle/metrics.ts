/**
 * Мета-показатели оракула: само хранилище и архив наблюдений. Источника в
 * реестре у них нет (sourceId 'meta' — псевдоисточник core), ответ считается
 * обычными count-запросами и отдаётся в готовом виде.
 */

import { getDb, SOURCE_ORDER, getDataUntil } from '../../db.js'
import { nowMs as clockNow } from '../../clock.js'
import { metricCatalog } from './catalog.js'
import { formatRu } from '../insight.js'
import { fmtFetchTime, fmtDayShort } from './format.js'
import { periodRange } from './period.js'
import type { Frame, MetricDescriptor, OracleAnswer } from './catalog.js'

/**
 * Сколько записей в таблице каждого источника — те же запросы, что в db.ts.
 * Реестр источников живёт в таблице sources (растёт вместе с Pythia), поэтому
 * перебор идёт по нему, а не по этому словарю; новый источник получает счётчик
 * одной записью сюда и строку в db.ts.
 */
const RECORD_COUNTS: Record<string, string> = {
  'src-hn': 'SELECT count(*) AS c FROM hn_stories',
  'src-weather': 'SELECT count(*) AS c FROM weather_observations',
  'src-air': 'SELECT count(*) AS c FROM air_observations',
  'src-wiki': 'SELECT count(*) AS c FROM wiki_pageviews',
  'src-earthquakes': 'SELECT count(*) AS c FROM quake_events',
  'src-carbon':
    'SELECT (SELECT count(*) FROM carbon_intervals) + (SELECT count(*) FROM carbon_generation) AS c',
  'src-fx': 'SELECT count(*) AS c FROM fx_rates',
  'src-forecast':
    'SELECT (SELECT count(*) FROM forecast_days) + (SELECT count(*) FROM forecast_hours) AS c',
  'src-worldbank': 'SELECT count(*) AS c FROM macro_values',
  'src-spaceweather':
    'SELECT (SELECT count(*) FROM kp_index) + (SELECT count(*) FROM solar_wind) AS c',
  'src-pypi': 'SELECT count(*) AS c FROM pypi_downloads',
}

const NOW: MetricDescriptor['defaultPeriod'] = { kind: 'now' }

/** Источники реестра в порядке интерфейса: id, название, число записей. */
function registrySources(): Array<{ id: string; name: string; count: number }> {
  const rows = getDb().prepare('SELECT id, name FROM sources').all() as Array<{
    id: string
    name: string
  }>
  const rank = new Map(SOURCE_ORDER.map((id, index) => [id, index]))
  const ordered = [...rows].sort((a, b) => {
    const left = rank.get(a.id) ?? SOURCE_ORDER.length
    const right = rank.get(b.id) ?? SOURCE_ORDER.length
    return left === right ? a.id.localeCompare(b.id) : left - right
  })
  return ordered.map((row) => {
    const sql = RECORD_COUNTS[row.id]
    const count = sql == null ? 0 : Number((getDb().prepare(sql).get() as { c: number }).c)
    return { id: row.id, name: row.name, count }
  })
}

/**
 * «Сколько записей в хранилище и из скольких источников»: сумма по всем
 * источникам реестра, режим compare — по строке на каждый источник.
 */
function recordsAnswer(frame: Frame): OracleAnswer {
  const perSource = registrySources()
  const total = perSource.reduce((sum, source) => sum + source.count, 0)
  const biggest = [...perSource].sort((a, b) => b.count - a.count)[0]
  const meta = `Pythia · хранилище · получено ${fmtFetchTime(clockNow())}`
  const wantsItems = frame.mode === 'compare' || frame.aggregate === 'compare'
  if (!wantsItems) {
    return {
      status: 'answer',
      value: formatRu(total),
      label: 'Записи в хранилище',
      detail: `из ${formatRu(perSource.length)} источников: больше всего в «${biggest?.name ?? '—'}» — ${formatRu(biggest?.count ?? 0)}`,
      meta,
      href: '#sources',
    }
  }
  return {
    status: 'answer',
    value: formatRu(perSource.length),
    label: 'Записи в хранилище',
    detail: `${formatRu(total)} записей из ${formatRu(perSource.length)} источников, по строке на каждый источник`,
    meta,
    href: '#sources',
    items: perSource.map((source) => ({
      label: source.name,
      value: formatRu(source.count),
    })),
  }
}

/**
 * «Что заметил оракул»: сколько наблюдений в архиве за период и какое
 * самое важное. Период 'now' — весь архив.
 */
function insightsAnswer(frame: Frame): OracleAnswer {
  const range = periodRange(frame.period, clockNow())
  const rows = getDb()
    .prepare(
      `SELECT title, detail, day FROM insight_log
       WHERE day >= ? AND day <= ?
       ORDER BY significance DESC, day DESC`,
    )
    .all(range.from, range.to) as Array<{ title: string; detail: string; day: string }>
  const meta = `Pythia · архив наблюдений · получено ${fmtFetchTime(clockNow())}`
  if (rows.length === 0) {
    return {
      status: 'unknown',
      value: '',
      label: 'Наблюдения оракула',
      detail: '',
      meta,
      href: '#home',
      reason: 'за этот период наблюдений в архиве нет',
    }
  }
  const top = rows[0]
  if (top == null) {
    return {
      status: 'unknown',
      value: '',
      label: 'Наблюдения оракула',
      detail: '',
      meta,
      href: '#home',
      reason: 'за этот период наблюдений в архиве нет',
    }
  }
  return {
    status: 'answer',
    value: formatRu(rows.length),
    label: 'Наблюдения оракула',
    detail: `важнейшее: ${top.title} (${fmtDayShort(top.day)})`,
    meta,
    href: '#home',
  }
}

/**
 * «Когда в последний раз собирали данные»: последний успешный запуск
 * коллектора по журналу source_runs и горизонт данных — до какого времени
 * они по каждому источнику (тот же механизм свежести, что в db.ts).
 */
function lastRunAnswer(frame: Frame): OracleAnswer {
  void frame
  const meta = `Pythia · свежесть данных · получено ${fmtFetchTime(clockNow())}`
  const last = getDb()
    .prepare(
      `SELECT source_id, started_at, finished_at FROM source_runs
       WHERE status = 'ok' ORDER BY id DESC LIMIT 1`,
    )
    .get() as { source_id: string; started_at: string; finished_at: string | null } | undefined
  if (last == null) {
    return {
      status: 'unknown',
      value: '',
      label: 'Свежесть данных',
      detail: '',
      meta,
      href: '#sources',
      reason: 'сбор данных ещё не запускался',
    }
  }
  const until = new Map<string, string | null>()
  let oldest: { sourceId: string; until: string } | null = null
  for (const descriptor of metricCatalog) {
    if (descriptor.sourceId === 'meta' || until.has(descriptor.sourceId)) {
      continue
    }
    const value = getDataUntil(descriptor.sourceId)
    until.set(descriptor.sourceId, value)
    if (value != null && (oldest == null || value < oldest.until)) {
      oldest = { sourceId: descriptor.sourceId, until: value }
    }
  }
  // Сравнение источников у свежести не спрашивается (supports — только last).
  return {
    status: 'answer',
    value: fmtFetchTime(Date.parse(last.finished_at ?? last.started_at)),
    label: 'Свежесть данных',
    detail:
      oldest == null
        ? `источник «${sourceNameOf(last.source_id)}», данных пока нет`
        : `данные по всем источникам до ${fmtDayShort(oldest.until)} — отстаёт «${sourceNameOf(last.source_id)}»`,
    meta,
    href: '#sources',
    items: [...until.entries()].map(([sourceId, value]) => ({
      label: sourceNameOf(sourceId),
      value: value == null ? 'нет данных' : fmtDayShort(value),
    })),
  }
}

/** Название источника из реестра: «Open-Meteo · архив погоды», а не `src-weather`. */
function sourceNameOf(sourceId: string): string {
  const row = getDb().prepare('SELECT name FROM sources WHERE id = ?').get(sourceId) as
    { name: string } | undefined
  return row?.name ?? 'источник'
}

export const metaMetrics: MetricDescriptor[] = [
  {
    id: 'meta.records',
    sourceId: 'meta',
    label: 'Записи в хранилище',
    about:
      'сколько записей, строк, данных в хранилище оракула и из скольких источников: объём базы, размер базы, сколько всего собрано',
    entityKind: null,
    supports: ['count', 'compare'],
    defaultAggregate: 'count',
    worse: null,
    change: 'percent',
    kind: 'custom',
    custom: recordsAnswer,
    defaultPeriod: NOW,
  },
  {
    id: 'meta.insights',
    sourceId: 'meta',
    label: 'Наблюдения оракула',
    about:
      'что оракул заметил, нашёл, вывел, увидел: наблюдения, выводы, находки, инсайты, инсайтов, инсайт, важное, что интересного случилось',
    entityKind: null,
    supports: ['count'],
    defaultAggregate: 'count',
    worse: null,
    change: 'percent',
    kind: 'custom',
    custom: insightsAnswer,
    defaultPeriod: NOW,
  },
  {
    id: 'meta.last_run',
    sourceId: 'meta',
    label: 'Свежесть данных',
    about:
      'когда собирали данные в крайний раз: запуск коллектора, свежесть данных, до какой даты данные, обновление хранилища, когда обновлялись данные, последний сбор, насколько свежи данные, когда оракул последний раз ходил за данными, последний раз обращался к данным',
    entityKind: null,
    supports: ['last'],
    defaultAggregate: 'last',
    worse: null,
    change: 'percent',
    kind: 'custom',
    custom: lastRunAnswer,
    defaultPeriod: NOW,
  },
]
