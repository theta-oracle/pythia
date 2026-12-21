/**
 * Платформенные проверки подграфы `bi` (спринт B0): шлюз, Docker Compose,
 * CI, скрипты и безопасный контракт схемы. Резолверы не вызываются — демо-база
 * и BI-сервис не создаются.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSubgraphSchema } from '@apollo/subgraph'
import { describe, expect, it } from 'vitest'

import { SUBGRAPHS } from '../../gateway/config.js'
import { biResolvers } from './resolvers.js'
import { biTypeDefs } from './schema.js'

const REPO_ROOT = fileURLToPath(new URL('../../../../../', import.meta.url))

function repoFile(relative: string): string {
  return readFileSync(join(REPO_ROOT, relative), 'utf8')
}

/** Тело сервиса верхнего уровня из docker-compose.yml (без YAML-парсера). */
function composeService(compose: string, name: string): string {
  const servicesStart = compose.indexOf('\nservices:\n')
  expect(servicesStart).toBeGreaterThanOrEqual(0)
  const volumesStart = compose.indexOf('\nvolumes:\n', servicesStart)
  const section = compose.slice(
    servicesStart + '\nservices:\n'.length,
    volumesStart === -1 ? compose.length : volumesStart,
  )
  const marker = `\n  ${name}:\n`
  const start = section.indexOf(marker)
  expect(start, `сервис ${name} не найден в docker-compose.yml`).toBeGreaterThanOrEqual(0)
  const rest = section.slice(start + marker.length)
  const next = rest.search(/^ {2}[a-z][a-z0-9-]*:\s*$/m)
  return next === -1 ? rest : rest.slice(0, next)
}

function composeServiceNames(compose: string): string[] {
  const servicesStart = compose.indexOf('\nservices:\n')
  const volumesStart = compose.indexOf('\nvolumes:\n', servicesStart)
  const section = compose.slice(
    servicesStart + '\nservices:\n'.length,
    volumesStart === -1 ? compose.length : volumesStart,
  )
  return [...section.matchAll(/^ {2}([a-z][a-z0-9-]*):\s*$/gm)].map((match) => match[1] ?? '')
}

describe('платформа BI: шлюз', () => {
  it('перечисляет восемь подграф, включая bi на порту 4008', () => {
    const names = SUBGRAPHS.map((subgraph) => subgraph.name)
    expect(names).toEqual(['core', 'weather', 'hn', 'wiki', 'geo', 'energy', 'finance', 'bi'])
    expect(new Set(names).size).toBe(names.length)

    for (const subgraph of SUBGRAPHS) {
      expect(subgraph.url).toMatch(/^https?:\/\/.+\/graphql$/)
      expect(subgraph.healthUrl).toMatch(/^https?:\/\/.+\/health$/)
      expect(subgraph.healthUrl.endsWith('/health')).toBe(true)
    }

    const bi = SUBGRAPHS.find((subgraph) => subgraph.name === 'bi')
    expect(bi).toBeDefined()
    expect(bi?.url).toBe(process.env.BI_GRAPHQL_URL ?? 'http://localhost:4008/graphql')
    expect(bi?.healthUrl).toBe(process.env.BI_HEALTH_URL ?? 'http://localhost:4008/health')
  })
})

describe('платформа BI: docker-compose.yml', () => {
  const compose = repoFile('docker-compose.yml')

  it('содержит сервис bi с портом 4008, реестром, томом, healthcheck и hardening', () => {
    expect(composeServiceNames(compose)).toEqual(
      expect.arrayContaining([
        'core',
        'weather',
        'hn',
        'wiki',
        'geo',
        'energy',
        'finance',
        'bi',
        'gateway',
        'web',
      ]),
    )
    const bi = composeService(compose, 'bi')
    expect(bi).toContain('build: *node-build')
    expect(bi).toContain('command: node dist/entries/bi.js')
    expect(bi).toMatch(/^\s+PORT:\s*4008\s*$/m)
    expect(bi).toMatch(/^\s+BI_REGISTRY_PATH:/m)
    expect(bi).toContain('pythia-data:/data')
    expect(bi).toContain('http://127.0.0.1:4008/health')
    expect(bi).toContain('healthcheck:')
    expect(bi).toContain('restart: unless-stopped')
    expect(bi).toContain('logging: *default-logging')
    expect(bi).toContain('<<: *hardening')
    // Публичный контур: порт bi не публикуется наружу — только через шлюз.
    expect(bi).not.toMatch(/^\s+ports:\s*$/m)
  })

  it('подключает bi к шлюзу адресами и ожидает его готовности', () => {
    const gateway = composeService(compose, 'gateway')
    expect(gateway).toContain('BI_GRAPHQL_URL: http://bi:4008/graphql')
    expect(gateway).toContain('BI_HEALTH_URL: http://bi:4008/health')
    expect(gateway).toMatch(
      /depends_on:[\s\S]*?^\s{6}bi:\s*\n\s{8}condition:\s*service_healthy\s*$/m,
    )
  })
})

describe('платформа BI: CI и скрипты', () => {
  it('CI поднимает подграфу bi до шлюза и ждёт здоровье шлюза', () => {
    const ci = repoFile('.github/workflows/ci.yml')
    const biIndex = ci.indexOf('node apps/server/dist/entries/bi.js &')
    const gatewayIndex = ci.indexOf('node apps/server/dist/entries/gateway.js &')
    expect(biIndex).toBeGreaterThanOrEqual(0)
    expect(gatewayIndex).toBeGreaterThan(biIndex)
    expect(ci).toContain('curl -fsS http://localhost:4000/health')
  })

  it('pnpm dev поднимает bi, а bi:demo доступен из корня', () => {
    const root = JSON.parse(repoFile('package.json')) as {
      scripts?: Record<string, string>
    }
    expect(root.scripts?.['bi:demo']).toBe(
      'pnpm --filter @pythia/server exec tsx src/domains/bi/cli.ts',
    )

    const server = JSON.parse(repoFile('apps/server/package.json')) as {
      scripts?: Record<string, string>
    }
    const dev = server.scripts?.dev ?? ''
    expect(dev).toContain('"tsx watch src/entries/bi.ts"')
    expect(dev).toContain('-n core,weather,hn,wiki,geo,energy,finance,bi,gateway')
    expect(dev.indexOf('src/entries/bi.ts')).toBeLessThan(dev.indexOf('src/entries/gateway.ts'))
  })

  it('.env.example документирует реестр BI', () => {
    const env = repoFile('.env.example')
    expect(env).toMatch(/^# BI_REGISTRY_PATH=\s*$/m)
  })
})

describe('платформа BI: схема и безопасность B0–B2', () => {
  const schema = buildSubgraphSchema([{ typeDefs: biTypeDefs, resolvers: biResolvers }])

  it('собирается как подграфа и объявляет поля каталога, запросов, дашбордов и входа', () => {
    const query = schema.getQueryType()
    expect(query?.name).toBe('Query')
    const fields = Object.keys(query?.getFields() ?? {})
    // `_service` — служебное поле Federation, не публичный контракт.
    expect(fields.filter((field) => field !== '_service').sort()).toEqual([
      'biAlertDeliveries',
      'biAlertDigest',
      'biAlertRules',
      'biAlertStatuses',
      'biAsk',
      'biAudit',
      'biAuthState',
      'biCatalog',
      'biDashboard',
      'biDashboards',
      'biDrill',
      'biPulse',
      'biQuery',
      'biScenarios',
      'biSql',
      'biUsers',
      'biWorkspaces',
    ])
    expect(fields).not.toContain('collectNow')
  })

  it('мутации BI ограничены дашбордами, входом и владельцем; подписок нет', () => {
    const mutation = schema.getMutationType()
    expect(Object.keys(mutation?.getFields() ?? {}).sort()).toEqual([
      'biCreateAlertRule',
      'biCreateDashboard',
      'biCreateDashboardFromScenario',
      'biCreateUser',
      'biCreateWorkspace',
      'biDeleteAlertRule',
      'biDeleteDashboard',
      'biLogin',
      'biLogout',
      'biSetUserRole',
      'biSetupOwner',
      'biUpdateAlertRule',
      'biUpdateDashboard',
    ])
    expect(schema.getSubscriptionType() ?? null).toBeNull()
  })

  it('во входах нет SQL, а SQL-текст допустим только в выходных типах происхождения/консоли', () => {
    interface TypeShape {
      name: string
      getFields?: () => Record<string, unknown>
      getInterfaces?: () => unknown[]
    }
    const typeMap = schema.getTypeMap() as unknown as Record<string, TypeShape>
    for (const type of Object.values(typeMap)) {
      if (type.name.startsWith('__') || typeof type.getFields !== 'function') continue
      const fieldNames = Object.keys(type.getFields())
      if (typeof type.getInterfaces === 'function') {
        for (const fieldName of fieldNames) {
          if (fieldName === 'sql') {
            expect(['BiProvenance', 'BiSqlResult', 'BiAuditEntry']).toContain(type.name)
          }
        }
      } else {
        const inputFields = fieldNames.map((field) => field.toLowerCase())
        expect(inputFields, `вход ${type.name}`).not.toContain('sql')
        expect(inputFields, `вход ${type.name}`).not.toContain('rawsql')
        // Входы BI не принимают готовый SQL/формулы и не содержат путей/URL источников.
        expect(inputFields, `вход ${type.name}`).not.toContain('url')
        expect(inputFields, `вход ${type.name}`).not.toContain('path')
      }
    }
  })

  it('каталог не раскрывает пути и URL источников', () => {
    const sourceInfo = schema.getType('BiSourceInfo') as unknown as
      { getFields?: () => Record<string, unknown> } | undefined
    expect(typeof sourceInfo?.getFields).toBe('function')
    expect(Object.keys(sourceInfo?.getFields?.() ?? {}).sort()).toEqual([
      'freshness',
      'id',
      'kind',
      'label',
      'table',
      'timeColumn',
    ])
  })

  it('entry bi читает PORT/BI_PORT и поднимает подграфу на 4008 по умолчанию', () => {
    const entry = repoFile('apps/server/src/entries/bi.ts')
    expect(entry).toContain('startSubgraph')
    expect(entry).toContain('BI_PORT')
    expect(entry).toContain('4008')
    expect(entry).toContain('getBiService')
  })
})
