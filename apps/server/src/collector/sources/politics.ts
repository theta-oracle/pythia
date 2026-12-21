/**
 * Политика — петиции британского парламента (`src-politics`, открытый
 * JSON без ключа): обращения с числом подписей. Список нарастает в историю
 * по страницам: за прогон собирается ограниченное число страниц, повторные
 * петиции обновляются (подписи растут) — счётчик вставок считается по таблице.
 */

import { getDb } from '../../db.js'
import { POLITICS } from '../config.js'
import { fetchJson } from '../http.js'
import { pause } from './history.js'

/** Петиция в ответе JSON:API: id и атрибуты обращения. */
export interface PetitionItem {
  id: number
  attributes: {
    action?: string
    state?: string
    signature_count?: number | null
    created_at?: string | null
    updated_at?: string | null
  }
}

/** Страница списка: данные и ссылки на соседние страницы. */
export interface PetitionPage {
  data?: PetitionItem[]
  links?: { next?: string | null; last?: string | null }
}

/** Строка хранилища: обращение с числом подписей на момент сбора. */
export interface PetitionRow {
  id: string
  title: string
  signatures: number
  state: string | null
  createdAt: string | null
  updatedAt: string | null
}

/** Петиции страницы в строки; без даты создания петиция не хранится. */
export function pageToRows(page: PetitionPage): PetitionRow[] {
  const rows: PetitionRow[] = []
  for (const item of page.data ?? []) {
    const createdAt = item.attributes.created_at
    if (createdAt == null) {
      continue
    }
    rows.push({
      id: String(item.id),
      title: item.attributes.action ?? '',
      signatures: item.attributes.signature_count ?? 0,
      state: item.attributes.state ?? null,
      createdAt,
      updatedAt: item.attributes.updated_at ?? null,
    })
  }
  return rows
}

const UPSERT = `
  INSERT INTO politics_petitions (id, title, signatures, state, created_at, updated_at, upserted_at)
  VALUES (@id, @title, @signatures, @state, @createdAt, @updatedAt, @upsertedAt)
  ON CONFLICT (id) DO UPDATE SET
    title = excluded.title,
    signatures = excluded.signatures,
    state = excluded.state,
    updated_at = excluded.updated_at,
    upserted_at = excluded.upserted_at
`

/** Адрес страницы списка: подстановка номера и размера страницы. */
export function pageUrl(listUrl: string, page: number, pageSize: number): string {
  return `${listUrl}?page=${page}&pageSize=${pageSize}`
}

/** Номер последней страницы из ссылки links.last («…?page=29&pageSize=50»). */
export function lastPageNumber(links: PetitionPage['links'], fallback: number): number {
  const last = links?.last
  if (last == null) {
    return fallback
  }
  const match = last.match(/[?&]page=(\d+)/u)
  const parsed = match == null ? Number.NaN : Number(match[1])
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : fallback
}

export interface PoliticsCollectResult {
  inserted: number
  updated: number
}

/**
 * Прогон сбора: несколько ПОСЛЕДНИХ страниц списка — свежие петиции и рост
 * подписей у недавних. Список отсортирован от старых к новым, голова списка
 * — петиции двухлетней давности; хвост — живой край.
 */
export async function collectPolitics(): Promise<PoliticsCollectResult> {
  const db = getDb()
  const countOf = (): number =>
    (db.prepare('SELECT count(*) AS c FROM politics_petitions').get() as { c: number }).c
  const before = countOf()
  const upsert = db.prepare(UPSERT)
  const upsertedAt = new Date().toISOString()
  const first = await fetchJson<PetitionPage>(pageUrl(POLITICS.listUrl, 1, POLITICS.pageSize))
  const lastPage = lastPageNumber(first.links, POLITICS.pagesPerRun)
  const startPage = Math.max(1, lastPage - POLITICS.pagesPerRun + 1)
  let processed = 0
  const writeAll = db.transaction((rows: PetitionRow[]) => {
    for (const row of rows) {
      upsert.run({ ...row, upsertedAt })
    }
  })
  // Первая страница уже получена выше — записываем её, только если она входит
  // в окно последних страниц (иначе её строки не должны попадать в processed).
  if (startPage <= 1) {
    const firstRows = pageToRows(first)
    writeAll(firstRows)
    processed += firstRows.length
    await pause(500)
  }
  for (let page = Math.max(2, startPage); page <= lastPage; page += 1) {
    const data = await fetchJson<PetitionPage>(pageUrl(POLITICS.listUrl, page, POLITICS.pageSize))
    const rows = pageToRows(data)
    writeAll(rows)
    processed += rows.length
    await pause(500)
  }
  const inserted = countOf() - before
  return { inserted, updated: processed - inserted }
}
