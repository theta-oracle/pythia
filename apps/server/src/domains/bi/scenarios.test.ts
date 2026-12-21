import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'

import { validateDashboardInput } from './dashboard.js'
import { demoBiRegistry } from './demo.js'
import { parseBiRegistryJson, validateBiDefinition } from './registry.js'
import {
  scenarioWidgetQuery,
  scenariosForDefinition,
  type BiScenarioDefinition,
} from './scenarios.js'
import { BiService, LOCAL_OWNER } from './service.js'
import type { BiActor } from './types.js'

const NOW = Date.parse('2026-12-21T12:00:00.000Z')
const PILOT_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../data/bi-pilot')
const PILOT_REGISTRY = join(PILOT_DIR, 'registry.json')
const dirs: string[] = []

afterAll(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pythia-bi-scenarios-'))
  dirs.push(dir)
  return dir
}

function assertScenarioShape(
  def: ReturnType<typeof demoBiRegistry>,
  scenario: BiScenarioDefinition,
) {
  expect(scenario.title.length).toBeGreaterThan(0)
  expect(scenario.description.length).toBeGreaterThan(0)
  expect(scenario.widgets.length).toBeGreaterThanOrEqual(2)
  expect(scenario.widgets.length).toBeLessThanOrEqual(12)
  const ids = scenario.widgets.map((widget) => widget.id)
  expect(new Set(ids).size).toBe(ids.length)
  const validated = validateDashboardInput(def, {
    title: scenario.title,
    description: scenario.description,
    filters: scenario.filters,
    widgets: scenario.widgets,
  })
  expect(validated.widgets).toHaveLength(scenario.widgets.length)
  expect(validated.filters ?? []).toHaveLength(scenario.filters.length)
}

function answerAllWidgets(
  service: BiService,
  scenarios: readonly BiScenarioDefinition[],
  actor: BiActor = LOCAL_OWNER,
): string[] {
  const problems: string[] = []
  for (const scenario of scenarios) {
    for (const widget of scenario.widgets) {
      const query = scenarioWidgetQuery(service.definition, scenario, widget)
      const answer = service.query(query, actor)
      if (answer.status !== 'answer') {
        problems.push(
          `${scenario.id}/${widget.id} (${widget.title}): ${answer.reason ?? answer.status}`,
        )
      }
    }
  }
  return problems
}

describe('пакет готовых сценариев BI: демо-продажи', () => {
  it('6 отраслевых и региональных дашбордов собираются из реестра', () => {
    const dir = tempDir()
    const def = validateBiDefinition(demoBiRegistry('sales.sqlite'), dir).definition
    const scenarios = scenariosForDefinition(def)
    expect(scenarios).toHaveLength(6)
    expect(scenarios.map((item) => item.id)).toEqual([
      'sales-overview',
      'sales-regions',
      'sales-profit',
      'sales-products',
      'sales-customers',
      'sales-capitals',
    ])
    expect(new Set(scenarios.map((item) => item.id)).size).toBe(6)
    expect(new Set(scenarios.map((item) => item.scope))).toEqual(new Set(['industry', 'region']))
    for (const scenario of scenarios) {
      assertScenarioShape(def, scenario)
    }
    const capitals = scenarios.find((item) => item.id === 'sales-capitals')
    expect(capitals?.filters).toEqual([{ dimension: 'region', values: ['moscow', 'spb'] }])
  })

  it('каждый сценарий отвечает всеми виджетами и создаётся как дашборд', () => {
    const dir = tempDir()
    const service = new BiService({
      baseDir: dir,
      metaDbPath: join(dir, 'meta.sqlite'),
      nowMs: () => NOW,
      cacheTtlMs: 0,
    })
    try {
      const scenarios = service.listScenarios()
      expect(scenarios).toHaveLength(6)
      expect(answerAllWidgets(service, scenarios)).toEqual([])

      for (const scenario of scenarios) {
        const created = service.createDashboardFromScenario(LOCAL_OWNER, scenario.id)
        expect(created.title).toBe(scenario.title)
        expect(created.filters).toEqual(scenario.filters)
        expect(created.widgets).toHaveLength(scenario.widgets.length)
        expect(service.getDashboard(created.id)?.id).toBe(created.id)
      }
      expect(service.listDashboards()).toHaveLength(6)
      expect(() => service.createDashboardFromScenario(LOCAL_OWNER, 'nope')).toThrow(
        'сценарий не найден',
      )
    } finally {
      service.close()
    }
  })

  it('скрытая колонка политики убирает недоступные сценарии для роли', () => {
    const dir = tempDir()
    const service = new BiService({
      baseDir: dir,
      metaDbPath: join(dir, 'meta.sqlite'),
      nowMs: () => NOW,
      cacheTtlMs: 0,
    })
    try {
      const viewer: BiActor = {
        ...LOCAL_OWNER,
        id: 'viewer',
        login: 'viewer',
        role: 'viewer',
      }
      ;(service.definition as { policies?: unknown }).policies = {
        hiddenColumns: [{ id: 'hide-profit', column: 'profit', roles: ['viewer'] }],
      }
      const ownerIds = service.listScenarios(LOCAL_OWNER).map((item) => item.id)
      const viewerIds = service.listScenarios(viewer).map((item) => item.id)
      expect(ownerIds).toHaveLength(6)
      expect(viewerIds).not.toContain('sales-overview')
      expect(viewerIds).not.toContain('sales-profit')
      expect(viewerIds).not.toContain('sales-capitals')
      expect(viewerIds).toContain('sales-regions')
      expect(() => service.createDashboardFromScenario(viewer, 'sales-regions')).toThrow(
        'действие доступно роли',
      )
      ;(service.definition as { policies?: unknown }).policies = {
        hiddenColumns: [{ id: 'hide-profit-owner', column: 'profit', roles: ['owner'] }],
      }
      expect(() => service.createDashboardFromScenario(LOCAL_OWNER, 'sales-profit')).toThrow(
        'недоступен для вашей роли',
      )
    } finally {
      service.close()
    }
  })
})

describe('пакет готовых сценариев BI: пилот OWID', () => {
  const pilotDef = existsSync(PILOT_REGISTRY)
    ? parseBiRegistryJson(readFileSync(PILOT_REGISTRY, 'utf8'), PILOT_DIR).definition
    : null
  const pilotSuite = pilotDef == null ? describe.skip : describe

  pilotSuite('страновые и отраслевые дашборды OWID', () => {
    it('8 сценариев по странам, регионам и доходным группам', () => {
      const scenarios = scenariosForDefinition(pilotDef!)
      expect(scenarios).toHaveLength(8)
      expect(scenarios.map((item) => item.id)).toEqual([
        'owid-world-energy',
        'owid-transition',
        'owid-carbon',
        'owid-wealth',
        'owid-income',
        'owid-europe',
        'owid-nordics',
        'owid-central-europe',
      ])
      expect(new Set(scenarios.map((item) => item.id)).size).toBe(8)
      for (const scenario of scenarios) {
        assertScenarioShape(pilotDef!, scenario)
      }
      expect(scenarios.find((item) => item.id === 'owid-nordics')?.filters).toEqual([
        { dimension: 'country', values: ['swe', 'nor', 'dnk', 'fin'] },
      ])
    })

    it('каждый виджет сценария отвечает на локальной базе пилота', () => {
      if (!existsSync(join(PILOT_DIR, 'owid-energy.sqlite'))) {
        return
      }
      const dir = tempDir()
      const service = new BiService({
        registryPath: PILOT_REGISTRY,
        metaDbPath: join(dir, 'meta.sqlite'),
        nowMs: () => NOW,
        cacheTtlMs: 0,
      })
      try {
        const scenarios = service.listScenarios()
        expect(scenarios).toHaveLength(8)
        expect(answerAllWidgets(service, scenarios)).toEqual([])
      } finally {
        service.close()
      }
    })
  })
})
