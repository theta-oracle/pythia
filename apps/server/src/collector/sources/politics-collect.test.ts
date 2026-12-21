import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import type { PetitionPage } from './politics.js'

process.env.PYTHIA_DB_PATH = join(mkdtempSync(join(tmpdir(), 'pythia-politics-')), 'test.db')

const { pages } = vi.hoisted(() => ({
  pages: new Map<number, PetitionPage>(),
}))

vi.mock('../http.js', () => ({
  fetchJson: vi.fn(async (url: string) => {
    const match = /[?&]page=(\d+)/.exec(url)
    const page = Number(match?.[1] ?? '1')
    const data = pages.get(page)
    if (data == null) {
      throw new Error(`нет тестовой страницы ${page}`)
    }
    return data
  }),
}))
vi.mock('./history.js', () => ({ pause: async () => {} }))

const { getDb } = await import('../../db.js')
const { collectPolitics } = await import('./politics.js')

function petition(id: number, action: string): PetitionPage {
  return {
    data: [
      {
        id,
        attributes: {
          action,
          state: 'open',
          signature_count: 10,
          created_at: '2025-01-01T00:00:00.000Z',
          updated_at: '2025-01-02T00:00:00.000Z',
        },
      },
    ],
  }
}

describe('коллектор политики: запись страниц', () => {
  it('пишет первую страницу и не считает её в updated, когда окно начинается с первой', async () => {
    pages.set(1, { ...petition(101, 'Первая'), links: { last: '?page=2&pageSize=50' } })
    pages.set(2, { ...petition(102, 'Вторая'), links: { last: '?page=2&pageSize=50' } })
    const result = await collectPolitics()
    expect(result.inserted).toBe(2)
    expect(result.updated).toBe(0)
    const ids = (
      getDb().prepare('SELECT id FROM politics_petitions ORDER BY id').all() as Array<{
        id: string
      }>
    ).map((row) => row.id)
    expect(ids).toEqual(['101', '102'])
  })
})
