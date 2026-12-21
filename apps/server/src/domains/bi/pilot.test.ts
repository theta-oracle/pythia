/**
 * Golden SQL и вопросы BI-пилота OWID (реестр и SQLite собираются скриптом
 * `pnpm bi:pilot` в gitignored apps/server/data/bi-pilot; без них тест
 * пропускается на чистой выкладке).
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { parseBiQuestion } from './ask.js'
import { compileBiFrame, resolveBiFrame } from './compiler.js'
import { parseBiRegistryJson } from './registry.js'

const PILOT_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../data/bi-pilot')
const REGISTRY = join(PILOT_DIR, 'registry.json')
const NOW = Date.parse('2026-12-17T12:00:00.000Z')
const pilot = existsSync(REGISTRY)
  ? parseBiRegistryJson(readFileSync(REGISTRY, 'utf8'), PILOT_DIR).definition
  : null
const suite = pilot == null ? describe.skip : describe

suite('BI-пилот OWID: golden SQL и вопросы', () => {
  it('13 показателей с владельцами: SQL компилируется с bind-параметрами', () => {
    const definition = pilot!
    expect(definition.metrics.length).toBe(13)
    for (const metric of definition.metrics) {
      expect(metric.owner.length, metric.id).toBeGreaterThan(0)
      const resolved = resolveBiFrame(
        definition,
        {
          metric: metric.id,
          period: { kind: 'year', year: 2022 },
          filters: [],
          groupBy: null,
          limit: 5,
          action: 'value',
          order: 'desc',
        },
        NOW,
      )
      expect('error' in resolved, metric.id).toBe(false)
      if ('error' in resolved) continue
      const plan = compileBiFrame(definition, resolved.frame)
      const sql = plan.queries.map((query) => query.sql).join(' ')
      expect(sql, metric.id).toContain('?')
      expect(sql.toLowerCase(), metric.id).toContain('select')
    }
  })

  it('«Какой ВВП на душу населения за 2022 год?» — душевой ВВП', () => {
    const parsed = parseBiQuestion(pilot!, 'Какой ВВП на душу населения за 2022 год?', NOW)
    expect('error' in parsed).toBe(false)
    if (!('error' in parsed)) {
      expect(parsed.input.metric).toBe('energy.gdp_per_capita')
      expect(parsed.input.period).toEqual({ kind: 'year', year: 2022 })
    }
  })
})
