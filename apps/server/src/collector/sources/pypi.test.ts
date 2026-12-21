import { describe, expect, it } from 'vitest'

import { buildPypiRows, pypiOverallUrl, type PypiRow } from './pypi.js'

describe('коллектор PyPI: дневные скачивания пакетов', () => {
  it('ответ pypistats.org разворачивается в строки package/date/downloads', () => {
    const rows = buildPypiRows('requests', {
      data: [
        { category: 'without_mirrors', date: '2026-12-19', downloads: 35282922 },
        { category: 'without_mirrors', date: '2026-12-20', downloads: 35282923 },
      ],
    })
    expect(rows).toEqual<PypiRow[]>([
      { package: 'requests', date: '2026-12-19', downloads: 35282922 },
      { package: 'requests', date: '2026-12-20', downloads: 35282923 },
    ])
  })

  it('строки без даты, с битым числом или отрицательным значением пропускаются', () => {
    const rows = buildPypiRows('numpy', {
      data: [
        { date: '2026-12-20', downloads: -1 },
        { date: '20.12.2026', downloads: 10 },
        { date: '2026-12-19' },
        { date: '2026-12-18', downloads: 123.4 },
      ],
    })
    expect(rows).toEqual([{ package: 'numpy', date: '2026-12-18', downloads: 123 }])
  })

  it('пустой ответ — пустой ряд, адрес без зеркал и с экранированием имени', () => {
    expect(buildPypiRows('flask', {})).toEqual([])
    expect(pypiOverallUrl('https://pypistats.org/api/', 'requests')).toBe(
      'https://pypistats.org/api/packages/requests/overall?mirrors=false',
    )
  })
})
