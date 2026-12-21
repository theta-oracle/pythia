/**
 * B1–B3 сервисного слоя BI: локальный владелец → вход/роли, RLS/CLS-политики,
 * дашборды, пульс, drill-down, ad-hoc SQL за флагом, журнал аудита и REST-кэш.
 */

import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { createDemoSalesDatabase, demoBiRegistry } from './demo.js'
import { BiDashboardError } from './dashboard.js'
import { materializeRestSource } from './rest.js'
import { BiAuthError, BiForbiddenError, BiService, LOCAL_OWNER } from './service.js'
import { BiStoreError } from './store.js'
import type {
  BiDefinition,
  BiPulseCard,
  BiQueryInput,
  BiRole,
  BiWidgetDefinition,
} from './types.js'

const NOW = Date.parse('2026-12-17T12:00:00.000Z')
const dirs: string[] = []
const closers: Array<() => void> = []

afterEach(() => {
  for (const close of closers.splice(0)) {
    close()
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
  }
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pythia-bi-b1-'))
  dirs.push(dir)
  return dir
}

function dashboardWidget(overrides: Partial<BiWidgetDefinition> = {}): BiWidgetDefinition {
  return {
    id: 'w-revenue',
    title: 'Выручка',
    kind: 'kpi',
    query: {
      metric: 'sales.revenue',
      period: { kind: 'lastDays', days: 30 },
      filters: [],
      groupBy: null,
      limit: 5,
      action: 'value',
      order: 'desc',
    },
    size: 'half',
    ...overrides,
  }
}

function withPolicies(definition: BiDefinition): BiDefinition {
  return {
    ...definition,
    policies: {
      rowPolicies: [
        {
          id: 'viewer-moscow',
          dimension: 'region',
          values: ['moscow'],
          roles: ['viewer'],
        },
      ],
      hiddenColumns: [
        { id: 'viewer-profit', column: 'profit', roles: ['viewer'] },
        { id: 'analyst-amount', column: 'amount', roles: ['analyst'] },
      ],
    },
    metrics: definition.metrics.map((metric) =>
      metric.id === 'sales.revenue'
        ? { ...metric, goal: { target: 2_000_000, direction: 'up' } }
        : metric,
    ),
  }
}

interface Fixture {
  dir: string
  registryPath: string
  metaPath: string
  definition: BiDefinition
}

function fixture(
  options: {
    policies?: boolean
    adhocSql?: boolean
    analystRls?: boolean
    hiddenRegion?: boolean
  } = {},
): {
  service: BiService
  fixture: Fixture
} {
  const dir = tempDir()
  const dbPath = join(dir, 'sales.sqlite')
  createDemoSalesDatabase(dbPath, NOW)
  const base = demoBiRegistry(dbPath)
  let definition = options.policies === true ? withPolicies(base) : base
  if (options.analystRls === true) {
    definition = {
      ...definition,
      policies: {
        ...definition.policies,
        rowPolicies: [
          ...(definition.policies?.rowPolicies ?? []),
          {
            id: 'analyst-moscow',
            dimension: 'region',
            values: ['moscow'],
            roles: ['analyst'],
          },
        ],
      },
    }
  }
  if (options.hiddenRegion === true) {
    definition = {
      ...definition,
      policies: {
        ...definition.policies,
        hiddenColumns: [
          ...(definition.policies?.hiddenColumns ?? []),
          { id: 'viewer-region', column: 'region', roles: ['viewer'] },
        ],
      },
    }
  }
  const registryPath = join(dir, 'registry.json')
  writeFileSync(registryPath, `${JSON.stringify(definition, null, 2)}\n`, 'utf8')
  const metaPath = join(dir, 'bi-meta.sqlite')
  const service = new BiService({
    registryPath,
    metaDbPath: metaPath,
    adhocSql: options.adhocSql ?? false,
    cacheTtlMs: 0,
    nowMs: () => NOW,
  })
  closers.push(() => service.close())
  return { service, fixture: { dir, registryPath, metaPath, definition } }
}

function loginAs(
  service: BiService,
  owner: { id: string; workspaceId: string },
  login: string,
  role: BiRole,
): {
  token: string
  actor: { id: string; login: string; name: string; role: BiRole; workspaceId: string }
} {
  const ownerActor = {
    id: owner.id,
    login: 'owner',
    name: 'Владелец',
    role: 'owner' as const,
    workspaceId: owner.workspaceId,
  }
  service.createUser(ownerActor, {
    login,
    password: `${login}-pass-123`,
    name: login === 'analyst' ? 'Аналитик' : 'Наблюдатель',
    role,
  })
  const logged = service.login(login, `${login}-pass-123`)
  return { token: logged.token, actor: service.resolveActor(logged.token) }
}

describe('BiService B2: локальный владелец, вход и роли', () => {
  it('до создания пользователей работает локальный владелец без токена', () => {
    const { service } = fixture()
    expect(service.authRequired()).toBe(false)
    expect(service.authState(null)).toMatchObject({
      authRequired: false,
      currentUser: null,
      canSetupOwner: true,
      adhocSqlEnabled: false,
    })
    expect(service.resolveActor(null)).toEqual(LOCAL_OWNER)
    const dashboards = service.listDashboards(LOCAL_OWNER)
    expect(dashboards.length).toBe(1)
    expect(dashboards[0]?.id).toBe('default')
    const widgets = dashboards[0]?.widgets ?? []
    expect(widgets.length).toBeGreaterThan(0)
    // Стартовая сетка сбалансирована по строкам 2×N: две карточки, столбцы и
    // круговая (самое компактное измерение — «Канал»), затем таблица.
    expect(widgets.map((widget) => widget.kind)).toEqual(['kpi', 'kpi', 'bar', 'pie', 'table'])
    expect(widgets[3]?.query.groupBy).toBe('channel')
  })

  it('создаёт первого владельца один раз, затем требует вход', () => {
    const { service } = fixture()
    expect(() =>
      service.createUser(LOCAL_OWNER, {
        login: 'viewer',
        password: 'viewer-pass-123',
        name: 'Наблюдатель',
        role: 'viewer',
      }),
    ).toThrow(BiAuthError)
    const setup = service.setupOwner('owner', 'secret-pass', 'Владелец')
    expect(setup.token.length).toBeGreaterThan(20)
    expect(setup.user.role).toBe('owner')
    expect(service.authRequired()).toBe(true)
    expect(service.authState(setup.token)).toMatchObject({
      authRequired: true,
      canSetupOwner: false,
      currentUser: { login: 'owner', role: 'owner' },
    })
    expect(service.authState(null).currentUser).toBeNull()
    expect(() => service.setupOwner('owner2', 'secret-pass', 'Второй')).toThrow(BiAuthError)
    expect(() => service.resolveActor(null)).toThrow(BiAuthError)
    expect(() => service.resolveActor('не-токен')).toThrow(BiAuthError)
  })

  it('проверяет пароль неотличимо и закрывает сессию выходом', () => {
    const { service } = fixture()
    service.setupOwner('owner', 'secret-pass', 'Владелец')
    let wrongLoginError: unknown
    let wrongPasswordError: unknown
    try {
      service.login('nobody', 'secret-pass')
    } catch (error) {
      wrongLoginError = error
    }
    try {
      service.login('owner', 'wrong-pass')
    } catch (error) {
      wrongPasswordError = error
    }
    expect(wrongLoginError).toBeInstanceOf(BiAuthError)
    expect(wrongPasswordError).toBeInstanceOf(BiAuthError)
    expect((wrongLoginError as Error).message).toBe((wrongPasswordError as Error).message)
    expect((wrongLoginError as Error).message).not.toContain('secret-pass')

    const { token } = service.login('owner', 'secret-pass')
    expect(service.resolveActor(token).login).toBe('owner')
    expect(service.logout(token)).toBe(true)
    expect(() => service.resolveActor(token)).toThrow(BiAuthError)
    expect(service.logout(token)).toBe(false)
  })

  it('ограничивает роли: наблюдатель только смотрит, аналитик сохраняет, владелец ведёт всех', () => {
    const { service } = fixture()
    const owner = service.setupOwner('owner', 'secret-pass', 'Владелец')
    const analyst = loginAs(service, owner.user, 'analyst', 'analyst')
    const viewer = loginAs(service, owner.user, 'viewer', 'viewer')
    const ownerActor = service.resolveActor(owner.token)

    expect(service.resolveActor(viewer.token).role).toBe('viewer')
    expect(service.resolveActor(analyst.token).role).toBe('analyst')

    // Аналитик создаёт дашборд и пользователей — нет.
    const created = service.createDashboard(analyst.actor, {
      title: 'Дашборд аналитика',
      description: 'Проверка прав',
      filters: [],
      widgets: [dashboardWidget()],
    })
    expect(created.title).toBe('Дашборд аналитика')
    expect(() =>
      service.createDashboard(viewer.actor, {
        title: 'Нельзя',
        widgets: [dashboardWidget()],
      }),
    ).toThrow(BiForbiddenError)
    expect(() =>
      service.createUser(analyst.actor, {
        login: 'extra',
        password: 'extra-pass-1',
        name: 'Лишний',
        role: 'viewer',
      }),
    ).toThrow(BiForbiddenError)
    expect(() => service.listUsers(analyst.actor)).toThrow(BiForbiddenError)
    expect(() => service.listAudit(viewer.actor)).toThrow(BiForbiddenError)
    expect(() => service.setUserRole(analyst.actor, viewer.actor.id, 'analyst')).toThrow(
      BiForbiddenError,
    )

    // Наблюдатель видит дашборды рабочего пространства.
    const viewerDashboards = service.listDashboards(viewer.actor)
    expect(viewerDashboards.some((item) => item.id === created.id)).toBe(true)

    // Владелец создаёт пользователей, меняет роли, но не может снять последнего владельца.
    expect(() => service.setUserRole(ownerActor, owner.user.id, 'viewer')).toThrow(BiForbiddenError)
    const updated = service.setUserRole(ownerActor, analyst.actor.id, 'viewer')
    expect(updated.role).toBe('viewer')
    const users = service.listUsers(ownerActor)
    expect(users.map((user) => user.login).sort()).toEqual(['analyst', 'owner', 'viewer'])
    const workspaces = service.listWorkspaces(ownerActor)
    expect(workspaces.map((workspace) => workspace.id)).toContain('default')
    const extra = service.createWorkspace(ownerActor, 'Команда')
    expect(extra.name).toBe('Команда')
    expect(service.listWorkspaces(ownerActor).some((item) => item.id === extra.id)).toBe(true)
  })

  it('создаёт пользователя в другом пространстве и изолирует дашборды и аудит', () => {
    const { service } = fixture()
    const owner = service.setupOwner('owner', 'secret-pass', 'Владелец')
    const ownerActor = service.resolveActor(owner.token)
    const defaultDashboard = service.createDashboard(ownerActor, {
      title: 'Дашборд основного',
      filters: [],
      widgets: [dashboardWidget()],
    })
    const workspace = service.createWorkspace(ownerActor, 'Команда')
    const created = service.createUser(ownerActor, {
      login: 'lead',
      password: 'lead-pass-123',
      name: 'Лидер команды',
      role: 'owner',
      workspaceId: workspace.id,
    })
    expect(created.workspaceId).toBe(workspace.id)
    const logged = service.login('lead', 'lead-pass-123')
    const actor = service.resolveActor(logged.token)
    expect(actor.workspaceId).toBe(workspace.id)

    const own = service.createDashboard(actor, {
      title: 'Дашборд команды',
      filters: [],
      widgets: [dashboardWidget()],
    })
    expect(service.listDashboards(actor).map((item) => item.id)).toEqual([own.id])
    expect(service.listDashboards(ownerActor).map((item) => item.id)).toContain(defaultDashboard.id)
    expect(service.listDashboards(ownerActor).map((item) => item.id)).not.toContain(own.id)

    service.query(
      {
        metric: 'sales.revenue',
        period: { kind: 'lastDays', days: 7 },
        filters: [],
        groupBy: null,
        limit: 5,
        action: 'value',
        order: 'desc',
      },
      actor,
    )
    expect(service.listAudit(ownerActor, 100).some((entry) => entry.login === 'lead')).toBe(false)
    expect(service.listAudit(actor, 100).some((entry) => entry.login === 'lead')).toBe(true)
    expect(service.listUsers(ownerActor, workspace.id).map((item) => item.login)).toEqual(['lead'])
    expect(service.listUsers(ownerActor).map((item) => item.login)).toEqual(['owner'])
    expect(() => service.listUsers(ownerActor, 'no-such-workspace')).toThrow(BiStoreError)
    const counts = service.listWorkspaces(ownerActor)
    expect(counts.find((item) => item.id === workspace.id)?.userCount).toBe(1)
    expect(() =>
      service.createUser(ownerActor, {
        login: 'ghost',
        password: 'ghost-pass-123',
        name: 'Призрак',
        role: 'viewer',
        workspaceId: 'no-such-workspace',
      }),
    ).toThrow(BiStoreError)
  })

  it('ведёт журнал аудита без секретов и паролей', () => {
    const { service } = fixture({ adhocSql: true })
    const owner = service.setupOwner('owner', 'secret-pass', 'Владелец')
    const actor = service.resolveActor(owner.token)
    service.query(
      {
        metric: 'sales.revenue',
        period: { kind: 'lastDays', days: 30 },
        filters: [],
        groupBy: null,
        limit: 5,
        action: 'value',
        order: 'desc',
      },
      actor,
    )
    service.ask('какая выручка за последние 7 дней?', actor)
    service.drill(
      {
        metric: 'sales.revenue',
        period: { kind: 'lastDays', days: 7 },
        filters: [],
        groupBy: null,
        limit: 5,
        action: 'value',
        order: 'desc',
      },
      actor,
      10,
    )
    service.sql('SELECT region, amount FROM sales LIMIT 3', actor)
    const audit = service.listAudit(actor, 100)
    const actions = audit.map((entry) => entry.action)
    expect(actions).toEqual(expect.arrayContaining(['setup', 'query', 'ask', 'drill', 'sql']))
    expect(audit.every((entry) => typeof entry.createdAt === 'string')).toBe(true)
    const serialized = JSON.stringify(audit)
    expect(serialized).not.toContain('secret-pass')
    expect(serialized).not.toContain(owner.token)
    expect(serialized).not.toContain('scrypt')
  })
})

describe('BiService B2: RLS/CLS-политики', () => {
  it('строковая политика сужает данные роли и отказывает при выходе за рамки', () => {
    const { service } = fixture({ policies: true })
    const owner = service.setupOwner('owner', 'secret-pass', 'Владелец')
    const ownerActor = service.resolveActor(owner.token)
    const viewer = loginAs(service, owner.user, 'viewer', 'viewer')
    const input: BiQueryInput = {
      metric: 'sales.revenue',
      period: { kind: 'lastDays', days: 30 },
      filters: [],
      groupBy: null,
      limit: 5,
      action: 'value',
      order: 'desc',
    }
    const ownerAnswer = service.query(input, ownerActor)
    const viewerAnswer = service.query(input, viewer.actor)
    expect(ownerAnswer.status).toBe('answer')
    expect(viewerAnswer.status).toBe('answer')
    expect(viewerAnswer.rawValue).toBeGreaterThan(0)
    expect(viewerAnswer.rawValue).toBeLessThan(ownerAnswer.rawValue ?? Number.POSITIVE_INFINITY)
    expect(viewerAnswer.provenance.params).toContain('moscow')

    const denied = service.query(
      { ...input, filters: [{ dimension: 'region', values: ['spb'] }] },
      viewer.actor,
    )
    expect(denied.status).toBe('unknown')
    expect(denied.reason).toContain('нет доступа')

    const drill = service.drill(input, viewer.actor, 200)
    expect(drill.status).toBe('answer')
    const regionIndex = drill.columns.findIndex((column) => column.id === 'region')
    expect(regionIndex).toBeGreaterThanOrEqual(0)
    expect(drill.rows.length).toBeGreaterThan(0)
    expect(new Set(drill.rows.map((row) => row[regionIndex]))).toEqual(new Set(['moscow']))
  })

  it('скрытые колонки закрывают показатель, детализацию и SQL для роли', () => {
    const { service } = fixture({ policies: true, adhocSql: true })
    const owner = service.setupOwner('owner', 'secret-pass', 'Владелец')
    const analyst = loginAs(service, owner.user, 'analyst', 'analyst')
    const viewer = loginAs(service, owner.user, 'viewer', 'viewer')

    const revenue: BiQueryInput = {
      metric: 'sales.revenue',
      period: { kind: 'lastDays', days: 30 },
      filters: [],
      groupBy: null,
      limit: 5,
      action: 'value',
      order: 'desc',
    }
    const analystDenied = service.query(revenue, analyst.actor)
    expect(analystDenied.status).toBe('unknown')
    expect(analystDenied.reason).toContain('недостаточно прав')
    expect(service.query({ ...revenue, metric: 'sales.orders' }, analyst.actor).status).toBe(
      'answer',
    )

    // У наблюдателя скрыта колонка profit → показатель прибыли недоступен.
    const profit: BiQueryInput = { ...revenue, metric: 'sales.profit' }
    const viewerDenied = service.query(profit, viewer.actor)
    expect(viewerDenied.status).toBe('unknown')
    expect(viewerDenied.reason).toContain('недостаточно прав')
    expect(service.query(revenue, viewer.actor).status).toBe('answer')

    // SQL аналитика не может читать скрытую колонку amount.
    const sqlDenied = service.sql('SELECT amount FROM sales', analyst.actor)
    expect(sqlDenied.status).toBe('unknown')
    expect(sqlDenied.reason ?? '').toContain('скрыта')
    const sqlAllowed = service.sql('SELECT region FROM sales LIMIT 3', analyst.actor)
    expect(sqlAllowed.status).toBe('answer')
    expect(sqlAllowed.rowCount).toBeGreaterThan(0)
    expect(sqlAllowed.columns).toEqual(['region'])
  })

  it('скрытая колонка измерения закрывает разрез, фильтр, вопрос и drill', () => {
    const { service } = fixture({ policies: true, hiddenRegion: true })
    const owner = service.setupOwner('owner', 'secret-pass', 'Владелец')
    const ownerActor = service.resolveActor(owner.token)
    const viewer = loginAs(service, owner.user, 'viewer', 'viewer')
    const base: BiQueryInput = {
      metric: 'sales.revenue',
      period: { kind: 'lastDays', days: 30 },
      filters: [],
      groupBy: null,
      limit: 5,
      action: 'value',
      order: 'desc',
    }

    const byRegion = service.query({ ...base, groupBy: 'region' }, viewer.actor)
    expect(byRegion.status).toBe('unknown')
    expect(byRegion.reason).toContain('недостаточно прав для измерения')

    const filtered = service.query(
      { ...base, filters: [{ dimension: 'region', values: ['moscow'] }] },
      viewer.actor,
    )
    expect(filtered.status).toBe('unknown')
    expect(filtered.reason).toContain('недостаточно прав для измерения')

    const asked = service.ask('выручка по регионам за 30 дней', viewer.actor)
    expect(asked.outcome).toBe('refuse')
    expect(asked.reason).toContain('недостаточно прав')

    const deniedDrill = service.drill(
      { ...base, filters: [{ dimension: 'region', values: ['moscow'] }] },
      viewer.actor,
    )
    expect(deniedDrill.status).toBe('unknown')
    expect(deniedDrill.reason).toContain('недостаточно прав')

    // Общий итог без разреза/фильтра по скрытому измерению доступен,
    // а его колонка не выводится в drill-down.
    expect(service.query(base, viewer.actor).status).toBe('answer')
    const drill = service.drill(base, viewer.actor, 5)
    expect(drill.status).toBe('answer')
    expect(drill.columns.some((column) => column.id === 'region')).toBe(false)
    // Владелец политикой не ограничен.
    expect(service.query({ ...base, groupBy: 'region' }, ownerActor).status).toBe('answer')

    // Каталог без входа и для наблюдателя не показывает скрытое измерение;
    // владелец его видит.
    expect(service.catalog().dimensions.some((dimension) => dimension.id === 'region')).toBe(false)
    expect(
      service.catalog(viewer.actor).dimensions.some((dimension) => dimension.id === 'region'),
    ).toBe(false)
    expect(
      service.catalog(ownerActor).dimensions.some((dimension) => dimension.id === 'region'),
    ).toBe(true)
  })
})

describe('BiService B1: дашборды, пульс и drill-down', () => {
  it('проверяет рамку виджетов реестром, сохраняет, обновляет и удаляет дашборд', () => {
    const { service } = fixture()
    expect(() =>
      service.createDashboard(LOCAL_OWNER, {
        title: 'Плохой показатель',
        widgets: [dashboardWidget({ query: { ...dashboardWidget().query, metric: 'nope' } })],
      }),
    ).toThrow(BiDashboardError)
    expect(() =>
      service.createDashboard(LOCAL_OWNER, {
        title: 'Плохой фильтр',
        filters: [{ dimension: 'region', values: ['atlantis'] }],
        widgets: [dashboardWidget()],
      }),
    ).toThrow(BiDashboardError)
    expect(() =>
      service.createDashboard(LOCAL_OWNER, {
        title: 'Плохой разрез',
        widgets: [
          dashboardWidget({
            query: { ...dashboardWidget().query, groupBy: 'unknown_dimension' },
          }),
        ],
      }),
    ).toThrow(BiDashboardError)

    const created = service.createDashboard(LOCAL_OWNER, {
      title: 'Продажи за месяц',
      description: 'Выручка и заказы',
      filters: [{ dimension: 'region', values: ['moscow'] }],
      widgets: [
        dashboardWidget(),
        dashboardWidget({
          id: 'w-bars',
          title: 'Выручка по товарам',
          kind: 'bar',
          query: {
            ...dashboardWidget().query,
            groupBy: 'product',
            limit: 5,
          },
          size: 'full',
        }),
        dashboardWidget({
          id: 'w-pie',
          title: 'Выручка по регионам',
          kind: 'pie',
          query: {
            ...dashboardWidget().query,
            groupBy: 'region',
            limit: 5,
          },
          size: 'half',
        }),
      ],
    })
    expect(created.title).toBe('Продажи за месяц')
    expect(created.filters).toEqual([{ dimension: 'region', values: ['moscow'] }])
    expect(created.widgets.map((widget) => widget.kind)).toEqual(['kpi', 'bar', 'pie'])
    expect(service.getDashboard(created.id, LOCAL_OWNER)?.title).toBe('Продажи за месяц')

    const updated = service.updateDashboard(LOCAL_OWNER, created.id, {
      title: 'Продажи: обновлено',
      description: null,
      filters: [],
      widgets: [
        dashboardWidget({
          id: 'w-orders',
          title: 'Заказы',
          query: { ...dashboardWidget().query, metric: 'sales.orders' },
        }),
      ],
    })
    expect(updated.title).toBe('Продажи: обновлено')
    expect(updated.widgets[0]?.query.metric).toBe('sales.orders')
    expect(updated.widgets[0]?.query.limit).toBe(5)
    expect(updated.widgets[0]?.query.action).toBe('value')
    expect(updated.widgets[0]?.query.order).toBe('desc')

    expect(service.deleteDashboard(LOCAL_OWNER, created.id)).toBe(true)
    expect(service.getDashboard(created.id, LOCAL_OWNER)).toBeNull()
    expect(service.deleteDashboard(LOCAL_OWNER, created.id)).toBe(false)
  })

  it('правила алертов: CRUD, срабатывание и запрет наблюдателю', () => {
    const { service } = fixture()
    const owner = service.setupOwner('owner', 'secret-pass', 'Владелец')
    const actor = service.resolveActor(owner.token)
    const created = service.createAlertRule(actor, {
      metric: 'sales.revenue',
      thresholdPct: 90,
      enabled: true,
    })
    expect(created.metric).toBe('sales.revenue')
    expect(service.listAlertRules(actor).map((rule) => rule.id)).toContain(created.id)
    expect(service.alertStatuses(actor)[0]?.triggered).toBe(true)
    const digest = service.alertDigest(actor)
    expect(digest.triggeredCount).toBe(1)
    expect(digest.text).toContain('Выручка')
    // В отчёте подписи вместо сырых идентификаторов и дата вместо ISO-времени.
    expect(digest.text).toContain('порог 90 %')
    expect(digest.text).not.toContain('sales.revenue')
    expect(digest.text).not.toMatch(/\d{4}-\d{2}-\d{2}T/)
    const delivery = service.recordAlertDelivery(actor, {
      channel: 'telegram',
      status: 'sent',
      detail: null,
      triggeredCount: 1,
    })
    expect(service.listAlertDeliveries(actor)[0]?.id).toBe(delivery.id)
    expect(service.listAlertDeliveries(actor)[0]?.status).toBe('sent')

    const updated = service.updateAlertRule(actor, created.id, { thresholdPct: 50 })
    expect(updated.thresholdPct).toBe(50)
    expect(service.alertStatuses(actor)[0]?.triggered).toBe(false)

    const viewer = loginAs(service, owner.user, 'viewer', 'viewer')
    expect(() =>
      service.createAlertRule(viewer.actor, {
        metric: 'sales.revenue',
        thresholdPct: 90,
        enabled: true,
      }),
    ).toThrow(BiForbiddenError)

    expect(service.deleteAlertRule(actor, created.id)).toBe(true)
    expect(service.listAlertRules(actor)).toHaveLength(0)
  })

  it('пульс: карточки с изменением, целью и честным отказом без данных', () => {
    const { service } = fixture({ policies: true })
    const cards = service.pulse(null, LOCAL_OWNER)
    expect(cards.length).toBe(service.definition.metrics.length)
    const revenue = cards.find((card) => card.metric === 'sales.revenue') as BiPulseCard
    expect(revenue.status).toBe('answer')
    expect(revenue.label).toBe('Выручка')
    expect(revenue.rawValue).toBeGreaterThan(0)
    expect(revenue.periodLabel.length).toBeGreaterThan(0)
    expect(revenue.summary).toContain(revenue.periodLabel)
    expect(revenue.goal).toEqual({ target: 2_000_000, direction: 'up' })
    expect(revenue.goalProgressPct).not.toBeNull()
    expect(revenue.goalProgressPct as number).toBeGreaterThanOrEqual(0)
    expect(revenue.goalProgressPct as number).toBeLessThanOrEqual(100)

    // Явный период передаётся во все карточки.
    const yearly = service.pulse({ kind: 'year', year: 2026 }, LOCAL_OWNER)
    expect(yearly.every((card) => card.periodLabel.includes('2026'))).toBe(true)

    // Период без данных — unknown с причиной, а не нули.
    const empty = service.pulse({ kind: 'year', year: 2020 }, LOCAL_OWNER)
    expect(empty.length).toBeGreaterThan(0)
    for (const card of empty) {
      expect(card.status).toBe('unknown')
      expect(card.value).toBeNull()
      expect(card.changePct).toBeNull()
      expect(card.reason).toBeTruthy()
    }
  })

  it('drill-down отдаёт строки под рамкой с подписями колонок и лимитом', () => {
    const { service } = fixture()
    const input: BiQueryInput = {
      metric: 'sales.revenue',
      period: { kind: 'lastDays', days: 7 },
      filters: [{ dimension: 'region', values: ['moscow'] }],
      groupBy: null,
      limit: 5,
      action: 'value',
      order: 'desc',
    }
    const limited = service.drill(input, LOCAL_OWNER, 3)
    expect(limited.status).toBe('answer')
    expect(limited.rows.length).toBe(3)
    expect(limited.truncated).toBe(true)
    expect(limited.total).toBeGreaterThan(3)
    expect(limited.columns.map((column) => column.id)).toContain('order_id')
    expect(limited.columns.map((column) => column.id)).toContain('region')
    expect(limited.provenance.sql).toContain('?')
    expect(limited.provenance.sql).not.toContain('moscow')
    expect(limited.provenance.params).toContain('moscow')
    const regionIndex = limited.columns.findIndex((column) => column.id === 'region')
    expect(limited.rows.every((row) => row[regionIndex] === 'moscow')).toBe(true)

    const bad = service.drill({ ...input, metric: 'nope' }, LOCAL_OWNER, 10)
    expect(bad.status).toBe('unknown')
    expect(bad.rows).toEqual([])
    expect(bad.reason).toBeTruthy()
  })
})

describe('BiService B2/B3: ad-hoc SQL и REST-кэш', () => {
  it('SQL-консоль выключена по умолчанию и доступна только с флагом и ролью', () => {
    const disabled = fixture().service
    const owner = disabled.setupOwner('owner', 'secret-pass', 'Владелец')
    expect(() =>
      disabled.sql('SELECT region FROM sales', disabled.resolveActor(owner.token)),
    ).toThrow(BiForbiddenError)

    const { service } = fixture({ adhocSql: true })
    const ownerSetup = service.setupOwner('owner', 'secret-pass', 'Владелец')
    const ownerActor = service.resolveActor(ownerSetup.token)
    const viewer = loginAs(service, ownerSetup.user, 'viewer', 'viewer')
    expect(service.authState(ownerSetup.token).adhocSqlEnabled).toBe(true)

    expect(() => service.sql('SELECT region FROM sales', viewer.actor)).toThrow(BiForbiddenError)
    const ok = service.sql(
      'SELECT region, sum(amount) AS revenue FROM sales GROUP BY region ORDER BY revenue DESC',
      ownerActor,
      null,
      100,
    )
    expect(ok.status).toBe('answer')
    expect(ok.columns).toEqual(['region', 'revenue'])
    expect(ok.rows.length).toBeGreaterThan(0)
    expect(ok.truncated).toBe(false)
    expect(ok.sql).toContain('SELECT region')

    const write = service.sql('DELETE FROM sales', ownerActor)
    expect(write.status).toBe('unknown')
    expect(write.reason).toBeTruthy()
    expect(write.rowCount).toBe(0)

    const star = service.sql('SELECT * FROM sales', ownerActor)
    expect(star.status).toBe('unknown')
    expect(star.reason).toBeTruthy()

    // Если на роль аналитика действует строковая RLS-политика, ad-hoc SQL
    // закрыт (fail closed), чтобы не обойти фильтрацию строк.
    const restricted = fixture({ policies: true, adhocSql: true, analystRls: true }).service
    const restrictedOwner = restricted.setupOwner('owner', 'secret-pass', 'Владелец')
    const analyst = loginAs(restricted, restrictedOwner.user, 'analyst', 'analyst')
    expect(() => restricted.sql('SELECT region FROM sales', analyst.actor)).toThrow(
      BiForbiddenError,
    )
    expect(() =>
      restricted.sql('SELECT region FROM sales', restricted.resolveActor(restrictedOwner.token)),
    ).not.toThrow()
  })

  it('REST-источник читает только материализованный кэш и синхронизируется из сети', async () => {
    const rows: Array<{ date: string; region: string; amount: number }> = [
      { date: '2026-12-15', region: 'moscow', amount: 100 },
      { date: '2026-12-16', region: 'moscow', amount: 50 },
      { date: '2026-12-17', region: 'spb', amount: 25 },
    ]
    const server = createServer((req, res) => {
      if (req.url === '/api/sales') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: { results: rows } }))
        return
      }
      res.writeHead(404).end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    closers.push(() => {
      ;(server as Server).close()
    })
    const address = server.address()
    if (address == null || typeof address === 'string') {
      throw new Error('тестовый HTTP-сервер не поднялся')
    }

    const dir = tempDir()
    const definition: BiDefinition = {
      version: 1,
      name: 'REST-продажи',
      sources: [
        {
          id: 'sales',
          label: 'Витрина REST',
          kind: 'rest',
          path: 'cache/sales.sqlite',
          url: `http://127.0.0.1:${address.port}/api/sales`,
          dataPath: 'data.results',
          fieldMap: {},
          table: 'sales',
          timeColumn: 'date',
          columns: { date: 'date', region: 'text', amount: 'real' },
        },
      ],
      dimensions: [
        {
          id: 'region',
          source: 'sales',
          label: 'Регион',
          column: 'region',
          values: [
            { value: 'moscow', label: 'Москва', synonyms: [] },
            { value: 'spb', label: 'Санкт-Петербург', synonyms: [] },
          ],
        },
      ],
      metrics: [
        {
          id: 'sales.revenue',
          label: 'Выручка',
          description: 'Сумма продаж',
          owner: 'Финансы',
          source: 'sales',
          unit: '₽',
          synonyms: ['выручка'],
          aggregate: { op: 'sum', column: 'amount' },
          defaultPeriod: { kind: 'lastDays', days: 7 },
          dimensions: ['region'],
          version: 1,
        },
      ],
    }
    const registryPath = join(dir, 'registry.json')
    writeFileSync(registryPath, JSON.stringify(definition), 'utf8')
    const service = new BiService({
      registryPath,
      metaDbPath: join(dir, 'meta.sqlite'),
      cacheTtlMs: 0,
      nowMs: () => NOW,
    })
    closers.push(() => service.close())
    const input: BiQueryInput = {
      metric: 'sales.revenue',
      period: { kind: 'lastDays', days: 7 },
      filters: [],
      groupBy: null,
      limit: 5,
      action: 'value',
      order: 'desc',
    }

    // До синхронизации кэша нет — честный отказ без похода в сеть.
    const missing = service.query(input, LOCAL_OWNER)
    expect(missing.status).toBe('unknown')
    expect(missing.reason ?? '').toContain('синхронизацию')

    const materialized = await materializeRestSource(service.definition.sources[0]!, {
      baseDir: service.loaded.baseDir,
    })
    expect(materialized.rows).toBe(3)
    const cached = service.query(input, LOCAL_OWNER)
    expect(cached.status).toBe('answer')
    expect(cached.rawValue).toBe(175)
    const byRegion = service.query({ ...input, groupBy: 'region', limit: 5 }, LOCAL_OWNER)
    expect(byRegion.items.map((item) => [item.label, item.rawValue])).toEqual([
      ['Москва', 150],
      ['Санкт-Петербург', 25],
    ])

    // Повторная синхронизация при работающем сервисе: REST-кэш заменяется,
    // следующий запрос читает уже новые данные (handle не держится открытым).
    rows.push({ date: '2026-12-17', region: 'spb', amount: 100 })
    const refreshed = await materializeRestSource(service.definition.sources[0]!, {
      baseDir: service.loaded.baseDir,
    })
    expect(refreshed.rows).toBe(4)
    const afterSync = service.query(input, LOCAL_OWNER)
    expect(afterSync.status).toBe('answer')
    expect(afterSync.rawValue).toBe(275)
  })
})
