/**
 * PyPI Stats (`src-pypi`, открытый API pypistats.org без ключа): дневные
 * скачивания пакетов Python. Один запрос на пакет отдаёт ~180 суток истории
 * (`overall` без зеркал), строки обновляются upsert-ом по (package, date).
 */

import { getDb } from '../../db.js'
import { PYPI } from '../config.js'
import { fetchJson } from '../http.js'
import { pause } from './history.js'

interface PypiOverallResponse {
  data?: Array<{
    category?: string
    date?: string
    downloads?: number
  }>
}

export interface PypiRow {
  package: string
  date: string
  downloads: number
}

/** Ответ pypistats.org → строки таблицы; без даты и отрицательного числа строки нет. */
export function buildPypiRows(packageName: string, payload: PypiOverallResponse): PypiRow[] {
  const rows: PypiRow[] = []
  for (const entry of payload.data ?? []) {
    const date = entry.date
    const downloads = entry.downloads
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      continue
    }
    if (typeof downloads !== 'number' || !Number.isFinite(downloads) || downloads < 0) {
      continue
    }
    rows.push({ package: packageName, date, downloads: Math.round(downloads) })
  }
  return rows
}

export function pypiOverallUrl(apiBase: string, packageName: string): string {
  return `${apiBase.replace(/\/+$/, '')}/packages/${encodeURIComponent(packageName)}/overall?mirrors=false`
}

export interface PypiCollectResult {
  inserted: number
  updated: number
}

/** Прогон сбора: по запросу на пакет, пауза между пакетами, запись одной транзакцией на пакет. */
export async function collectPypi(): Promise<PypiCollectResult> {
  const db = getDb()
  const countOf = (): number =>
    (db.prepare('SELECT count(*) AS c FROM pypi_downloads').get() as { c: number }).c
  const before = countOf()
  const upsert = db.prepare(`
    INSERT INTO pypi_downloads (package, date, downloads)
    VALUES (@package, @date, @downloads)
    ON CONFLICT (package, date) DO UPDATE SET
      downloads = excluded.downloads
  `)
  const writeAll = db.transaction((rows: PypiRow[]) => {
    for (const row of rows) {
      upsert.run(row)
    }
  })
  let processed = 0
  for (const [index, packageName] of PYPI.packages.entries()) {
    if (index > 0) {
      await pause(PYPI.pauseMs)
    }
    const payload = await fetchJson<PypiOverallResponse>(pypiOverallUrl(PYPI.apiBase, packageName))
    const rows = buildPypiRows(packageName, payload)
    writeAll(rows)
    processed += rows.length
  }
  const inserted = countOf() - before
  return { inserted, updated: processed - inserted }
}
