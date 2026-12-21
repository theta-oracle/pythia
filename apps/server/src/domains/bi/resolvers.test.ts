/**
 * GraphQL-слой подграфы bi (B1–B3): перевод форм, вход по токену из контекста,
 * роли, ошибки с машинными кодами, дашборды, пульс, drill-down, SQL и аудит.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ApolloServer } from '@apollo/server'
import { buildSubgraphSchema } from '@apollo/subgraph'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createDemoSalesDatabase, demoBiRegistry } from './demo.js'
import { biResolvers } from './resolvers.js'
import { biTypeDefs } from './schema.js'
import { resetBiService } from './service.js'

const NOW = Date.parse('2026-12-17T12:00:00.000Z')
const schema = buildSubgraphSchema([{ typeDefs: biTypeDefs, resolvers: biResolvers }])
const apollo = new ApolloServer({ schema })

interface GqlResult {
  data?: Record<string, unknown> | null
  errors?: Array<{ message: string; extensions?: Record<string, unknown> }>
}

const ENV_KEYS = ['BI_REGISTRY_PATH', 'BI_META_DB_PATH', 'BI_ADHOC_SQL', 'BI_CACHE_TTL_MS'] as const

let dir = ''
let savedEnv: Record<string, string | undefined> = {}

function rec(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>
}

function arr(value: unknown): unknown[] {
  return value as unknown[]
}

async function exec(
  source: string,
  variableValues?: Record<string, unknown>,
  contextValue: { biToken?: string | null } = {},
): Promise<GqlResult> {
  const response = await apollo.executeOperation(
    { query: source, variables: variableValues },
    { contextValue },
  )
  if (response.body.kind !== 'single') {
    throw new Error('ожидался одиночный результат GraphQL')
  }
  return response.body.singleResult as GqlResult
}

function dataOf(result: GqlResult): Record<string, unknown> {
  expect(result.errors, result.errors?.map((error) => error.message).join('; ')).toBeUndefined()
  expect(result.data).toBeTruthy()
  return rec(result.data)
}

function errorCode(result: GqlResult): string | undefined {
  return result.errors?.[0]?.extensions?.code as string | undefined
}

async function setupOwner(): Promise<string> {
  const result = await exec(
    `mutation ($login: String!, $password: String!, $name: String!) {
      biSetupOwner(login: $login, password: $password, name: $name) {
        token
        user { id login name role workspaceId }
      }
    }`,
    { login: 'owner', password: 'secret-pass', name: 'Владелец' },
  )
  const data = dataOf(result)
  const setup = rec(data.biSetupOwner)
  expect(rec(setup.user).role).toBe('OWNER')
  return setup.token as string
}

async function login(loginName: string, password: string): Promise<string> {
  const result = await exec(
    `mutation ($login: String!, $password: String!) {
      biLogin(login: $login, password: $password) { token user { login role } }
    }`,
    { login: loginName, password },
  )
  return rec(dataOf(result).biLogin).token as string
}

async function createUser(ownerToken: string, loginName: string, role: string): Promise<string> {
  const result = await exec(
    `mutation ($login: String!, $password: String!, $name: String!, $role: BiRole!) {
      biCreateUser(login: $login, password: $password, name: $name, role: $role) {
        id login role
      }
    }`,
    { login: loginName, password: `${loginName}-pass-123`, name: loginName, role },
    { biToken: ownerToken },
  )
  return rec(dataOf(result).biCreateUser).id as string
}

const DASHBOARD_FIELDS = `
  id title description
  filters { dimension values }
  widgets {
    id title kind size
    query {
      metric
      period { kind days year month }
      filters { dimension values }
      groupBy limit action order
    }
  }
  createdAt updatedAt
`

function dashboardInput() {
  return {
    title: 'Продажи за месяц',
    description: 'Выручка и заказы',
    filters: [{ dimension: 'region', values: ['moscow'] }],
    widgets: [
      {
        id: 'w-revenue',
        title: 'Выручка',
        kind: 'KPI',
        size: 'HALF',
        query: {
          metric: 'sales.revenue',
          period: { kind: 'LAST_DAYS', days: 30 },
          filters: [],
          groupBy: null,
          limit: 5,
          action: 'VALUE',
          order: 'DESC',
        },
      },
    ],
  }
}

beforeAll(async () => {
  await apollo.start()
})

afterAll(async () => {
  await apollo.stop()
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pythia-bi-resolvers-'))
  const dbPath = join(dir, 'sales.sqlite')
  createDemoSalesDatabase(dbPath, NOW)
  const definition = demoBiRegistry(dbPath)
  definition.metrics[0] = {
    ...definition.metrics[0]!,
    goal: { target: 2_000_000, direction: 'up' },
  }
  const registryPath = join(dir, 'registry.json')
  writeFileSync(registryPath, JSON.stringify(definition), 'utf8')
  savedEnv = {}
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key]
  }
  process.env.BI_REGISTRY_PATH = registryPath
  process.env.BI_META_DB_PATH = join(dir, 'bi-meta.sqlite')
  delete process.env.BI_ADHOC_SQL
  process.env.BI_CACHE_TTL_MS = '0'
  resetBiService()
})

afterEach(() => {
  resetBiService()
  for (const key of ENV_KEYS) {
    const value = savedEnv[key]
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
  rmSync(dir, { recursive: true, force: true })
})

describe('BI GraphQL: вход и состояние', () => {
  it('до создания владельца — локальный режим; после — токен из контекста', async () => {
    const before = dataOf(
      await exec(`{
        biAuthState {
          authRequired
          canSetupOwner
          adhocSqlEnabled
          currentUser { login role }
        }
      }`),
    )
    expect(rec(before.biAuthState)).toMatchObject({
      authRequired: false,
      canSetupOwner: true,
      adhocSqlEnabled: false,
      currentUser: null,
    })

    const token = await setupOwner()
    const after = dataOf(
      await exec(
        `{ biAuthState { authRequired canSetupOwner currentUser { login role workspaceId } } }`,
        undefined,
        { biToken: token },
      ),
    )
    expect(rec(after.biAuthState)).toMatchObject({
      authRequired: true,
      canSetupOwner: false,
      currentUser: { login: 'owner', role: 'OWNER', workspaceId: 'default' },
    })

    const noToken = await exec(`{ biPulse { label } }`)
    expect(noToken.errors?.length).toBe(1)
    expect(errorCode(noToken)).toBe('UNAUTHENTICATED')
    expect(noToken.errors?.[0]?.message).toContain('войдите')

    // Неверный пароль неотличим от неизвестного логина.
    const wrong = await exec(
      `mutation { biLogin(login: "owner", password: "wrong-pass") { token } }`,
    )
    expect(errorCode(wrong)).toBe('UNAUTHENTICATED')
    expect(wrong.errors?.[0]?.message).toBe('неверный логин или пароль')
    expect(wrong.errors?.[0]?.message).not.toContain('wrong-pass')
  })
})

describe('BI GraphQL: роли, дашборды и аудит', () => {
  it('владелец создаёт пользователей, аналитик сохраняет, наблюдатель только смотрит', async () => {
    const ownerToken = await setupOwner()
    const analystId = await createUser(ownerToken, 'analyst', 'ANALYST')
    await createUser(ownerToken, 'viewer', 'VIEWER')
    expect(analystId.length).toBeGreaterThan(0)
    const analystToken = await login('analyst', 'analyst-pass-123')
    const viewerToken = await login('viewer', 'viewer-pass-123')

    const createdResult = await exec(
      `mutation ($input: BiDashboardInput!) { biCreateDashboard(input: $input) { ${DASHBOARD_FIELDS} } }`,
      { input: dashboardInput() },
      { biToken: analystToken },
    )
    const created = rec(dataOf(createdResult).biCreateDashboard)
    const dashboardId = created.id as string
    expect(created).toMatchObject({
      title: 'Продажи за месяц',
      description: 'Выручка и заказы',
      filters: [{ dimension: 'region', values: ['moscow'] }],
    })
    expect(arr(created.widgets)[0]).toMatchObject({
      id: 'w-revenue',
      title: 'Выручка',
      kind: 'KPI',
      size: 'HALF',
    })
    expect(rec(arr(created.widgets)[0]).query).toMatchObject({
      metric: 'sales.revenue',
      period: { kind: 'LAST_DAYS', days: 30, year: null, month: null },
      filters: [],
      groupBy: null,
      limit: 5,
      action: 'VALUE',
      order: 'DESC',
    })

    // Наблюдатель видит дашборды, но не может сохранять или читать журнал.
    const viewerList = dataOf(
      await exec(`{ biDashboards { id title } }`, undefined, { biToken: viewerToken }),
    )
    expect(arr(viewerList.biDashboards).map((item) => rec(item).id)).toContain(dashboardId)
    const viewerCreate = await exec(
      `mutation ($input: BiDashboardInput!) { biCreateDashboard(input: $input) { id } }`,
      { input: dashboardInput() },
      { biToken: viewerToken },
    )
    expect(errorCode(viewerCreate)).toBe('FORBIDDEN')
    const viewerAudit = await exec(`{ biAudit(limit: 10) { action } }`, undefined, {
      biToken: viewerToken,
    })
    expect(errorCode(viewerAudit)).toBe('FORBIDDEN')

    // Готовые сценарии: видны в GraphQL, создаются аналитиком, сценарий с фильтром — с ним.
    const scenarios = rec(
      dataOf(
        await exec(
          `{
          biScenarios {
            id title description scope category widgetCount
            filters { dimension values }
            widgets { id title kind size query { metric groupBy limit action order } }
          }
        }`,
          undefined,
          { biToken: viewerToken },
        ),
      ),
    ).biScenarios as unknown[]
    expect(scenarios).toHaveLength(6)
    const capitals = arr(scenarios)
      .map(rec)
      .find((item) => item.id === 'sales-capitals')
    expect(capitals).toMatchObject({
      title: 'Москва и Санкт-Петербург',
      scope: 'REGION',
      category: 'Столицы',
      widgetCount: 7,
      filters: [{ dimension: 'region', values: ['moscow', 'spb'] }],
    })
    expect(arr(capitals?.widgets)).toHaveLength(7)
    const viewerScenario = await exec(
      `mutation { biCreateDashboardFromScenario(scenarioId: "sales-overview") { id } }`,
      undefined,
      { biToken: viewerToken },
    )
    expect(errorCode(viewerScenario)).toBe('FORBIDDEN')
    const scenarioDashboard = rec(
      rec(
        dataOf(
          await exec(
            `mutation {
              biCreateDashboardFromScenario(scenarioId: "sales-capitals") {
                id title description filters { dimension values }
                widgets { id title kind size query { metric groupBy action } }
              }
            }`,
            undefined,
            { biToken: analystToken },
          ),
        ),
      ).biCreateDashboardFromScenario,
    )
    expect(scenarioDashboard).toMatchObject({
      title: 'Москва и Санкт-Петербург',
      filters: [{ dimension: 'region', values: ['moscow', 'spb'] }],
    })
    expect(arr(scenarioDashboard.widgets)).toHaveLength(7)

    // Аналитик обновляет и удаляет свой дашборд; неверный ввод — BAD_USER_INPUT.
    const updatedResult = await exec(
      `mutation ($id: ID!, $input: BiDashboardInput!) {
        biUpdateDashboard(id: $id, input: $input) { ${DASHBOARD_FIELDS} }
      }`,
      {
        id: dashboardId,
        input: {
          title: 'Продажи: обновлено',
          widgets: [
            {
              id: 'w-revenue',
              title: 'Выручка по регионам',
              kind: 'BAR',
              size: 'FULL',
              query: {
                metric: 'sales.revenue',
                period: { kind: 'LAST_DAYS', days: 30 },
                filters: [],
                groupBy: 'region',
                limit: 7,
                action: 'VALUE',
                order: 'DESC',
              },
            },
          ],
        },
      },
      { biToken: analystToken },
    )
    const updated = rec(dataOf(updatedResult).biUpdateDashboard)
    expect(updated.title).toBe('Продажи: обновлено')
    expect(rec(arr(updated.widgets)[0]).kind).toBe('BAR')
    expect(rec(arr(updated.widgets)[0]).size).toBe('FULL')
    expect(rec(arr(updated.widgets)[0]).query).toMatchObject({ groupBy: 'region', limit: 7 })

    const badInput = await exec(
      `mutation ($input: BiDashboardInput!) { biCreateDashboard(input: $input) { id } }`,
      {
        input: {
          title: 'Плохой',
          widgets: [
            {
              title: 'Нет показателя',
              kind: 'KPI',
              query: {
                metric: 'nope',
                period: { kind: 'LAST_DAYS', days: 7 },
              },
            },
          ],
        },
      },
      { biToken: analystToken },
    )
    expect(errorCode(badInput)).toBe('BAD_USER_INPUT')

    const deleted = dataOf(
      await exec(
        `mutation ($id: ID!) { biDeleteDashboard(id: $id) }`,
        { id: dashboardId },
        { biToken: analystToken },
      ),
    )
    expect(deleted.biDeleteDashboard).toBe(true)

    // Журнал владельца содержит действия ролей, без сырых секретов.
    const audit = dataOf(
      await exec(`{ biAudit(limit: 100) { id createdAt login role action status } }`, undefined, {
        biToken: ownerToken,
      }),
    )
    const actions = arr(audit.biAudit).map((entry) => rec(entry).action as string)
    expect(actions).toEqual(
      expect.arrayContaining([
        'setup',
        'login',
        'user.create',
        'dashboard.create',
        'dashboard.update',
        'dashboard.delete',
      ]),
    )
    const serialized = JSON.stringify(audit.biAudit)
    expect(serialized).not.toContain('secret-pass')
    expect(serialized).not.toContain(analystToken)

    // Выход завершает сессию.
    const logout = dataOf(await exec(`mutation { biLogout }`, undefined, { biToken: analystToken }))
    expect(logout.biLogout).toBe(true)
    const afterLogout = await exec(`{ biDashboards { id } }`, undefined, {
      biToken: analystToken,
    })
    expect(errorCode(afterLogout)).toBe('UNAUTHENTICATED')
  })

  it('создаёт пользователя в отдельном рабочем пространстве', async () => {
    const ownerToken = await setupOwner()
    const workspace = rec(
      dataOf(
        await exec(
          `mutation { biCreateWorkspace(name: "Команда") { id name userCount dashboardCount } }`,
          undefined,
          { biToken: ownerToken },
        ),
      ).biCreateWorkspace,
    )
    expect(workspace).toMatchObject({ name: 'Команда', userCount: 0, dashboardCount: 0 })
    const created = rec(
      dataOf(
        await exec(
          `mutation ($login: String!, $password: String!, $name: String!, $role: BiRole!, $workspaceId: ID) {
            biCreateUser(login: $login, password: $password, name: $name, role: $role, workspaceId: $workspaceId) {
              id login role workspaceId
            }
          }`,
          {
            login: 'lead',
            password: 'lead-pass-123',
            name: 'Лидер команды',
            role: 'ANALYST',
            workspaceId: workspace.id,
          },
          { biToken: ownerToken },
        ),
      ).biCreateUser,
    )
    expect(created).toMatchObject({ login: 'lead', role: 'ANALYST', workspaceId: workspace.id })
    const leadToken = await login('lead', 'lead-pass-123')
    const state = dataOf(
      await exec(`{ biAuthState { currentUser { login role workspaceId } } }`, undefined, {
        biToken: leadToken,
      }),
    )
    expect(rec(state.biAuthState).currentUser).toMatchObject({
      login: 'lead',
      role: 'ANALYST',
      workspaceId: workspace.id,
    })
    const users = dataOf(
      await exec(
        `query ($workspaceId: ID) { biUsers(workspaceId: $workspaceId) { login workspaceId } }`,
        { workspaceId: workspace.id },
        { biToken: ownerToken },
      ),
    )
    expect(arr(users.biUsers).map((user) => rec(user).login)).toEqual(['lead'])
    const ownUsers = dataOf(await exec(`{ biUsers { login } }`, undefined, { biToken: ownerToken }))
    expect(arr(ownUsers.biUsers).map((user) => rec(user).login)).toEqual(['owner'])
  })
})

describe('BI GraphQL: каталог, пульс, запросы, drill-down и SQL', () => {
  it('переводит формы запросов, цели, детализацию и SQL-консоль за флагом', async () => {
    const ownerToken = await setupOwner()
    process.env.BI_ADHOC_SQL = '1'

    const catalog = dataOf(
      await exec(
        `{ biCatalog {
          version name
          sources { id label kind table timeColumn freshness }
          metrics { id label unit goal { target direction } defaultPeriod { kind days } }
          dimensions { id label values { value label } }
        } }`,
        undefined,
        { biToken: ownerToken },
      ),
    )
    const catalogData = rec(catalog.biCatalog)
    expect(arr(catalogData.sources)[0]).toMatchObject({ id: 'sales', kind: 'sqlite' })
    expect(JSON.stringify(catalogData.sources)).not.toContain('sales.sqlite')
    const revenue = arr(catalogData.metrics).find((metric) => rec(metric).id === 'sales.revenue')
    expect(rec(revenue).goal).toEqual({ target: 2_000_000, direction: 'up' })

    const state = dataOf(
      await exec(`{ biAuthState { adhocSqlEnabled } }`, undefined, { biToken: ownerToken }),
    )
    expect(rec(state.biAuthState).adhocSqlEnabled).toBe(true)

    const pulse = dataOf(
      await exec(
        `query ($period: BiPeriodInput) {
          biPulse(period: $period) {
            metric label value rawValue unit changePct direction summary periodLabel
            goal { target direction } goalProgressPct status reason
          }
        }`,
        { period: { kind: 'LAST_DAYS', days: 30 } },
        { biToken: ownerToken },
      ),
    )
    const cards = arr(pulse.biPulse).map(rec)
    expect(cards.length).toBeGreaterThanOrEqual(10)
    const revenueCard = cards.find((card) => card.metric === 'sales.revenue')
    expect(revenueCard).toMatchObject({ status: 'ANSWER' })
    expect(['up', 'down', 'flat', null]).toContain(revenueCard?.direction)
    expect(revenueCard?.goal).toEqual({ target: 2_000_000, direction: 'up' })
    expect(typeof revenueCard?.goalProgressPct).toBe('number')

    const queryInput = {
      metric: 'sales.revenue',
      period: { kind: 'LAST_DAYS', days: 7 },
      filters: [{ dimension: 'region', values: ['moscow'] }],
      groupBy: null,
      limit: 5,
      action: 'VALUE',
      order: 'DESC',
    }
    const queried = dataOf(
      await exec(
        `query ($input: BiQueryInput!) {
          biQuery(input: $input) {
            status value rawValue unit label detail
            items { label value rawValue }
            provenance { sql params lineage freshness owner }
          }
        }`,
        { input: queryInput },
        { biToken: ownerToken },
      ),
    )
    const answer = rec(queried.biQuery)
    expect(answer.status).toBe('ANSWER')
    expect(answer.rawValue as number).toBeGreaterThan(0)
    expect(rec(answer.provenance).params).toContain('moscow')
    expect(String(rec(answer.provenance).sql)).toContain('?')

    const asked = dataOf(
      await exec(
        `query ($question: String!) {
          biAsk(question: $question) {
            outcome understood reason
            answer { status value rawValue }
            frame { metric groupBy action period { kind days } filters { dimension values } }
          }
        }`,
        { question: 'какая выручка в Москве за последние 7 дней?' },
        { biToken: ownerToken },
      ),
    )
    expect(rec(asked.biAsk).outcome).toBe('ANSWER')
    expect(rec(rec(asked.biAsk).answer).rawValue as number).toBeGreaterThan(0)

    const drilled = dataOf(
      await exec(
        `query ($input: BiQueryInput!) {
          biDrill(input: $input, limit: 2) {
            status total truncated
            columns { id label }
            rows
            reason
            provenance { sql params }
            meta
          }
        }`,
        { input: { ...queryInput, limit: 5 } },
        { biToken: ownerToken },
      ),
    )
    const drill = rec(drilled.biDrill)
    expect(drill.status).toBe('ANSWER')
    expect(drill.rows as string[][]).toHaveLength(2)
    expect(drill.truncated).toBe(true)
    expect(drill.total as number).toBeGreaterThan(2)
    expect(arr(drill.columns).map((column) => rec(column).id)).toContain('order_id')
    expect(rec(drill.provenance).params).toContain('moscow')

    const sqlResult = dataOf(
      await exec(
        `query ($sql: String!) {
          biSql(sql: $sql, limit: 3) { status columns rows rowCount truncated reason ms sql }
        }`,
        { sql: 'SELECT region, amount FROM sales ORDER BY amount DESC' },
        { biToken: ownerToken },
      ),
    )
    const sqlData = rec(sqlResult.biSql)
    expect(sqlData.status).toBe('ANSWER')
    expect(sqlData.columns).toEqual(['region', 'amount'])
    expect(sqlData.rowCount).toBe(3)
    expect(sqlData.truncated).toBe(true)

    const badSql = dataOf(
      await exec(
        `query ($sql: String!) { biSql(sql: $sql) { status reason rowCount } }`,
        { sql: 'DELETE FROM sales' },
        { biToken: ownerToken },
      ),
    )
    expect(rec(badSql.biSql)).toMatchObject({ status: 'UNKNOWN', rowCount: 0 })
    expect(rec(badSql.biSql).reason).toBeTruthy()
  })
})
