/**
 * BI-сервис: реестр metrics-as-code (JSON клиента или демо-набор), read-only
 * источники, компиляция/исполнение запросов, вопрос словами, дашборды,
 * drill-down, ad-hoc SQL, роли/аутентификация, RLS/CLS-политики, аудит и
 * кэш ответов (B0–B3, ADR-021). Схема GraphQL и CLI работают через фасад.
 */

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'

import { formatRu } from '@pythia/femida'
import { DB_PATH } from '../../db.js'
import { parseBiQuestion } from './ask.js'
import { resolveBiFrame } from './compiler.js'
import { openBiSource } from './connectors.js'
import {
  BiDashboardError,
  defaultDashboardInput,
  normalizeWidgetQuery,
  validateDashboardInput,
  type BiDashboardInput,
} from './dashboard.js'
import { ensureDemoSalesDatabase, demoBiRegistry, DEMO_SALES_FILE } from './demo.js'
import { drillBiQuery } from './drill.js'
import { answerBiFrame } from './engine.js'
import { parseBiRegistryJson, validateBiDefinition } from './registry.js'
import {
  scenarioWidgetQuery,
  scenariosForDefinition,
  type BiScenarioDefinition,
} from './scenarios.js'
import { runAdhocSql } from './sql-sandbox.js'
import { BiStore, BiStoreError } from './store.js'
import { resolveBiPeriod } from './time.js'
import type {
  BiActor,
  BiAlertRule,
  BiAlertRuleInput,
  BiAlertStatus,
  BiAlertDigest,
  BiAlertDelivery,
  BiAlertDeliveryInput,
  BiAnswer,
  BiAsking,
  BiAuditRecord,
  BiAuthUser,
  BiDashboardDefinition,
  BiDefinition,
  BiDrillResult,
  BiFilterInput,
  BiFrame,
  BiGoal,
  BiMetricDefinition,
  BiMetricHistoryEntry,
  BiPeriodInput,
  BiPulseCard,
  BiQueryInput,
  BiRole,
  BiSourceHandle,
  BiSqlResult,
  BiUserRecord,
  BiWorkspaceRecord,
  LoadedBiRegistry,
} from './types.js'

export class BiAuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BiAuthError'
  }
}

export class BiForbiddenError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BiForbiddenError'
  }
}

/**
 * Путь к JSON-реестру: абсолютный — как есть; относительный ищется от
 * каталога вызова pnpm (`INIT_CWD`, корень репозитория), если файл там есть
 * или в текущем каталоге процесса его нет; иначе — от текущего каталога.
 * Так `pnpm bi:demo`/`pnpm bi:sync` из корня понимают путь вида
 * `apps/server/data/bi-pilot/registry.json`, хотя pnpm запускает скрипт
 * пакета в `apps/server`.
 */
export function resolveBiRegistryPath(raw: string): string {
  if (isAbsolute(raw)) {
    return resolve(raw)
  }
  const cwdPath = resolve(raw)
  const initCwd = process.env.INIT_CWD
  if (initCwd != null && initCwd.length > 0) {
    const fromInit = resolve(initCwd, raw)
    if (existsSync(fromInit) || !existsSync(cwdPath)) {
      return fromInit
    }
  }
  return cwdPath
}

export interface BiServiceOptions {
  /** Путь к JSON-реестру клиента; нет — встроенный демо-набор. */
  registryPath?: string | null
  /** Каталог для демо-файла или относительных путей реестра. */
  baseDir?: string
  /** Путь к метаданным BI (workspaces/users/dashboards/audit); по умолчанию рядом с реестром/БД. */
  metaDbPath?: string
  /** Включить ad-hoc SQL (по умолчанию env BI_ADHOC_SQL=1). */
  adhocSql?: boolean
  /** TTL кэша ответов, мс (0 — выключен). */
  cacheTtlMs?: number
  /** Готовый метаданный стор (для тестов/общего рантайма). */
  store?: BiStore
  /** Часы сервиса (для тестов и замороженных прогонов). */
  nowMs?: () => number
}

export const LOCAL_OWNER: BiActor = {
  id: 'local',
  login: 'local',
  name: 'Локальный владелец',
  role: 'owner',
  workspaceId: 'default',
}

const ROLE_LABEL: Record<BiRole, string> = {
  owner: 'владелец',
  analyst: 'аналитик',
  viewer: 'наблюдатель',
}

const PERIOD_KIND_GRAPHQL: Record<BiPeriodInput['kind'], string> = {
  today: 'TODAY',
  yesterday: 'YESTERDAY',
  lastDays: 'LAST_DAYS',
  month: 'MONTH',
  year: 'YEAR',
}

function clonePeriod(period: BiPeriodInput): BiPeriodInput {
  return {
    kind: period.kind,
    ...(period.days == null ? {} : { days: period.days }),
    ...(period.year == null ? {} : { year: period.year }),
    ...(period.month == null ? {} : { month: period.month }),
  }
}

function unknownAnswer(
  definition: BiDefinition,
  metric: BiMetricDefinition | undefined,
  reason: string,
  sql = '',
): BiAnswer {
  return {
    status: 'unknown',
    value: undefined,
    rawValue: null,
    unit: metric?.unit ?? null,
    label: metric?.label ?? 'BI-запрос',
    detail: '',
    meta: `${definition.name} · BI-реестр v${definition.version}`,
    reason,
    items: [],
    provenance: {
      sql,
      params: [],
      lineage: metric == null ? [] : [`реестр v${definition.version}`, `метрика ${metric.id}`],
      freshness: metric?.freshness ?? null,
      owner: metric?.owner ?? '—',
    },
  }
}

function metricColumns(metric: BiMetricDefinition): string[] {
  if (metric.aggregate != null) {
    return metric.aggregate.column == null ? [] : [metric.aggregate.column]
  }
  const ratio = metric.ratio
  if (ratio == null) {
    return []
  }
  return [ratio.numerator.column, ratio.denominator.column].filter(
    (column): column is string => column != null,
  )
}

function hiddenColumnsFor(definition: BiDefinition, role: BiRole): string[] {
  const columns = new Set<string>()
  for (const policy of definition.policies?.hiddenColumns ?? []) {
    if (policy.roles.includes(role)) {
      columns.add(policy.column.toLowerCase())
    }
  }
  return [...columns]
}

/** Каталог в форме GraphQL-полей (резолвер и CLI). */
export function biCatalogGraphQL(definition: BiDefinition): {
  version: number
  name: string
  description: string | null
  sources: Array<{
    id: string
    label: string
    kind: string
    table: string
    timeColumn: string
    freshness: string | null
  }>
  metrics: Array<{
    id: string
    label: string
    description: string
    owner: string
    unit: string | null
    source: string
    version: number
    synonyms: string[]
    defaultPeriod: {
      kind: string
      days: number | null
      year: number | null
      month: number | null
    }
    dimensions: string[]
    freshness: string | null
    goal: BiGoal | null
    certified: boolean
    history: BiMetricHistoryEntry[]
  }>
  dimensions: Array<{
    id: string
    label: string
    source: string
    synonyms: string[]
    values: Array<{ value: string; label: string; synonyms: string[] }>
  }>
} {
  return {
    version: definition.version,
    name: definition.name,
    description: definition.description ?? null,
    sources: definition.sources.map((source) => ({
      id: source.id,
      label: source.label,
      kind: source.kind,
      table: source.table,
      timeColumn: source.timeColumn,
      freshness: source.freshness ?? null,
    })),
    metrics: definition.metrics.map((metric) => ({
      id: metric.id,
      label: metric.label,
      description: metric.description,
      owner: metric.owner,
      unit: metric.unit ?? null,
      source: metric.source,
      version: metric.version,
      synonyms: [...metric.synonyms],
      defaultPeriod: {
        kind: PERIOD_KIND_GRAPHQL[metric.defaultPeriod.kind],
        days: metric.defaultPeriod.days ?? null,
        year: metric.defaultPeriod.year ?? null,
        month: metric.defaultPeriod.month ?? null,
      },
      dimensions: [...metric.dimensions],
      freshness: metric.freshness ?? null,
      goal: metric.goal == null ? null : { ...metric.goal },
      certified: metric.certified === true,
      history: (metric.history ?? []).map((entry) => ({ ...entry })),
    })),
    dimensions: definition.dimensions.map((dimension) => ({
      id: dimension.id,
      label: dimension.label,
      source: dimension.source,
      synonyms: [...(dimension.synonyms ?? [])],
      values: dimension.values.map((entry) => ({
        value: entry.value,
        label: entry.label,
        synonyms: [...(entry.synonyms ?? [])],
      })),
    })),
  }
}

export interface PreparedBiQuery {
  input: BiQueryInput
  frame: BiFrame
  metric: BiMetricDefinition
  hiddenColumns: string[]
}

interface CachedBiAnswer {
  expiresAt: number
  answer: BiAnswer
}

interface AnswerRun {
  answer: BiAnswer
  prepared: PreparedBiQuery | null
  ms: number
}

export class BiService {
  readonly loaded: LoadedBiRegistry
  readonly store: BiStore
  private readonly ownsStore: boolean
  private readonly nowMs: () => number
  private readonly adhocOption: boolean | undefined
  private readonly cacheTtlMs: number
  private readonly cache = new Map<string, CachedBiAnswer>()
  private readonly sources = new Map<string, BiSourceHandle>()

  constructor(options: BiServiceOptions = {}) {
    this.nowMs = options.nowMs ?? (() => Date.now())
    this.adhocOption = options.adhocSql
    const rawTtl = options.cacheTtlMs ?? Number(process.env.BI_CACHE_TTL_MS ?? 30_000)
    this.cacheTtlMs = Number.isFinite(rawTtl) && rawTtl > 0 ? rawTtl : 0
    const registryPath = options.registryPath ?? process.env.BI_REGISTRY_PATH ?? null
    let baseForMeta: string
    if (registryPath != null && registryPath.length > 0) {
      const file = resolveBiRegistryPath(registryPath)
      const text = readFileSync(file, 'utf8')
      const baseDir = resolve(options.baseDir ?? dirname(file))
      this.loaded = parseBiRegistryJson(text, baseDir)
      baseForMeta = baseDir
    } else {
      const baseDir = resolve(options.baseDir ?? dirname(DB_PATH))
      mkdirSync(baseDir, { recursive: true })
      ensureDemoSalesDatabase(resolve(baseDir, DEMO_SALES_FILE), this.nowMs())
      this.loaded = validateBiDefinition(demoBiRegistry(DEMO_SALES_FILE), baseDir)
      baseForMeta = baseDir
    }
    const metaPath = resolve(
      options.metaDbPath ?? process.env.BI_META_DB_PATH ?? join(baseForMeta, 'bi-meta.sqlite'),
    )
    if (options.store != null) {
      this.store = options.store
      this.ownsStore = false
    } else {
      this.store = new BiStore(metaPath)
      this.ownsStore = true
    }
  }

  get definition(): BiDefinition {
    return this.loaded.definition
  }

  catalog(actor?: BiActor): ReturnType<typeof biCatalogGraphQL> {
    const base = biCatalogGraphQL(this.definition)
    const hidden = new Set<string>()
    if (actor != null) {
      for (const column of hiddenColumnsFor(this.definition, actor.role)) {
        hidden.add(column)
      }
    } else if (this.authRequired()) {
      // Без входа каталог не должен раскрывать скрытые политиками измерения.
      for (const policy of this.definition.policies?.hiddenColumns ?? []) {
        hidden.add(policy.column.toLowerCase())
      }
    }
    if (hidden.size === 0) {
      return base
    }
    const hiddenDimensions = new Set(
      this.definition.dimensions
        .filter((dimension) => hidden.has(dimension.column.toLowerCase()))
        .map((dimension) => dimension.id),
    )
    if (hiddenDimensions.size === 0) {
      return base
    }
    return {
      ...base,
      dimensions: base.dimensions.filter((dimension) => !hiddenDimensions.has(dimension.id)),
      metrics: base.metrics.map((metric) => ({
        ...metric,
        dimensions: metric.dimensions.filter((id) => !hiddenDimensions.has(id)),
      })),
    }
  }

  adhocSqlEnabled(): boolean {
    return this.adhocOption ?? process.env.BI_ADHOC_SQL === '1'
  }

  private withSource<T>(sourceId: string, run: (source: BiSourceHandle) => T): T {
    const definition = this.definition.sources.find((source) => source.id === sourceId)
    if (definition == null) {
      throw new Error(`источник «${sourceId}» не найден в реестре`)
    }
    // REST-кэш перечитывается на каждый запрос: bi:sync может заменить файл,
    // пока подграфа работает (на Windows открытый handle блокирует замену).
    if (definition.kind === 'rest') {
      const handle = openBiSource(definition, { baseDir: this.loaded.baseDir })
      try {
        return run(handle)
      } finally {
        try {
          handle.close()
        } catch {
          // Закрытие временного handle не должно ломать ответ.
        }
      }
    }
    const existing = this.sources.get(sourceId)
    if (existing != null) {
      return run(existing)
    }
    const handle = openBiSource(definition, { baseDir: this.loaded.baseDir })
    this.sources.set(sourceId, handle)
    return run(handle)
  }

  // ---------- Аутентификация и роли (B2) ----------

  authRequired(): boolean {
    return this.store.countUsers() > 0
  }

  authState(token: string | null): {
    authRequired: boolean
    currentUser: BiAuthUser | null
    canSetupOwner: boolean
    adhocSqlEnabled: boolean
  } {
    const users = this.store.countUsers()
    const currentUser = users > 0 && token != null ? this.store.authenticate(token) : null
    return {
      authRequired: users > 0,
      currentUser,
      canSetupOwner: users === 0,
      adhocSqlEnabled: this.adhocSqlEnabled(),
    }
  }

  resolveActor(token: string | null): BiActor {
    if (this.store.countUsers() === 0) {
      return LOCAL_OWNER
    }
    const user = token == null ? null : this.store.authenticate(token)
    if (user == null) {
      throw new BiAuthError('нужен вход: войдите в BI-контур')
    }
    return {
      id: user.id,
      login: user.login,
      name: user.name,
      role: user.role,
      workspaceId: user.workspaceId,
    }
  }

  login(login: string, password: string): { token: string; user: BiUserRecord } {
    const user = this.store.verifyPassword(login, password)
    if (user == null) {
      throw new BiAuthError('неверный логин или пароль')
    }
    const session = this.store.createSession(user.id)
    this.recordAudit(
      {
        id: user.id,
        login: user.login,
        name: user.name,
        role: user.role,
        workspaceId: user.workspaceId,
      },
      { action: 'login', status: 'ok' },
    )
    return { token: session.token, user }
  }

  setupOwner(login: string, password: string, name: string): { token: string; user: BiUserRecord } {
    if (this.store.countUsers() > 0) {
      throw new BiAuthError('владелец уже создан — выполните вход')
    }
    const user = this.store.createUser({
      workspaceId: 'default',
      login,
      password,
      name,
      role: 'owner',
    })
    const session = this.store.createSession(user.id)
    this.recordAudit(
      {
        id: user.id,
        login: user.login,
        name: user.name,
        role: user.role,
        workspaceId: user.workspaceId,
      },
      { action: 'setup', status: 'ok' },
    )
    return { token: session.token, user }
  }

  logout(token: string | null): boolean {
    if (token == null || token.length === 0) {
      return false
    }
    const user = this.store.authenticate(token)
    const deleted = this.store.deleteSession(token)
    if (user != null) {
      this.recordAudit(
        {
          id: user.id,
          login: user.login,
          name: user.name,
          role: user.role,
          workspaceId: user.workspaceId,
        },
        { action: 'logout', status: deleted ? 'ok' : 'miss' },
      )
    }
    return deleted
  }

  private requireRole(actor: BiActor, roles: readonly BiRole[], message?: string): void {
    if (!roles.includes(actor.role)) {
      const allowed = roles.map((role) => ROLE_LABEL[role]).join(', ')
      throw new BiForbiddenError(
        message ??
          `недостаточно прав: действие доступно роли «${allowed}», вы — «${ROLE_LABEL[actor.role]}»`,
      )
    }
  }

  listUsers(actor: BiActor = LOCAL_OWNER, workspaceId?: string | null): BiUserRecord[] {
    this.requireRole(actor, ['owner'])
    const target =
      typeof workspaceId === 'string' && workspaceId.trim().length > 0
        ? workspaceId.trim()
        : actor.workspaceId
    if (target !== actor.workspaceId && this.store.getWorkspace(target) == null) {
      throw new BiStoreError(
        'WORKSPACE_NOT_FOUND',
        'Рабочее пространство не найдено',
        'workspaceId',
      )
    }
    return this.store.listUsers(target)
  }

  createUser(
    actor: BiActor,
    input: {
      login: string
      password: string
      name: string
      role: BiRole
      workspaceId?: string | null
    },
  ): BiUserRecord {
    this.requireRole(actor, ['owner'])
    if (this.store.countUsers() === 0) {
      throw new BiAuthError('сначала создайте владельца: пока работает локальный режим')
    }
    const requestedWorkspace =
      typeof input.workspaceId === 'string' && input.workspaceId.trim().length > 0
        ? input.workspaceId.trim()
        : null
    const user = this.store.createUser({
      workspaceId: requestedWorkspace ?? actor.workspaceId,
      login: input.login,
      password: input.password,
      name: input.name,
      role: input.role,
    })
    this.recordAudit(actor, { action: 'user.create', detail: user.login, status: 'ok' })
    return user
  }

  setUserRole(actor: BiActor, userId: string, role: BiRole): BiUserRecord {
    this.requireRole(actor, ['owner'])
    const target = this.store.findUserById(userId)
    if (target == null || target.workspaceId !== actor.workspaceId) {
      throw new BiAuthError('пользователь не найден в вашем рабочем пространстве')
    }
    if (target.role === 'owner' && role !== 'owner') {
      const owners = this.store.listUsers(actor.workspaceId).filter((user) => user.role === 'owner')
      if (owners.length <= 1) {
        throw new BiForbiddenError('в рабочем пространстве должен остаться хотя бы один владелец')
      }
    }
    const updated = this.store.setUserRole(userId, role)
    if (updated == null) {
      throw new BiAuthError('пользователь не найден')
    }
    this.recordAudit(actor, { action: 'user.role', detail: updated.login, status: 'ok' })
    return updated
  }

  listWorkspaces(
    actor: BiActor = LOCAL_OWNER,
  ): Array<BiWorkspaceRecord & { userCount: number; dashboardCount: number }> {
    this.requireRole(actor, ['owner'])
    return this.store.listWorkspaces().map((workspace) => ({
      ...workspace,
      userCount: this.store.listUsers(workspace.id).length,
      dashboardCount: this.store.listDashboards(workspace.id).length,
    }))
  }

  createWorkspace(actor: BiActor, name: string): BiWorkspaceRecord {
    this.requireRole(actor, ['owner'])
    const workspace = this.store.createWorkspace(name)
    this.recordAudit(actor, { action: 'workspace.create', detail: workspace.name, status: 'ok' })
    return workspace
  }

  // ---------- Политики доступа, подготовка запроса ----------

  private prepareQuery(
    input: BiQueryInput,
    actor: BiActor,
    nowMs: number,
  ): PreparedBiQuery | { error: string } {
    const def = this.definition
    const resolved = resolveBiFrame(def, input, nowMs)
    if ('error' in resolved) {
      return { error: resolved.error }
    }
    const frame = resolved.frame
    const metric = def.metrics.find((item) => item.id === frame.metric)
    if (metric == null) {
      return { error: `показатель «${frame.metric}» не найден в реестре` }
    }
    const hiddenColumns = hiddenColumnsFor(def, actor.role)
    const hiddenSet = new Set(hiddenColumns)
    const usedColumns = metricColumns(metric).map((column) => column.toLowerCase())
    if (hiddenColumns.length > 0 && usedColumns.some((column) => hiddenSet.has(column))) {
      return { error: `недостаточно прав для показателя «${metric.label}»` }
    }
    // Колоночная политика скрывает не только колонки агрегата, но и
    // измерения: иначе скрытое значение читается через фильтр/разрез/drill.
    const hiddenDimensionIds = new Set(
      def.dimensions
        .filter((dim) => dim.source === metric.source && hiddenSet.has(dim.column.toLowerCase()))
        .map((dim) => dim.id),
    )
    for (const filter of frame.filters) {
      if (hiddenDimensionIds.has(filter.dimension)) {
        const dimension = def.dimensions.find((item) => item.id === filter.dimension)
        return {
          error: `недостаточно прав для измерения «${dimension?.label ?? filter.dimension}»`,
        }
      }
    }
    if (frame.groupBy != null && hiddenDimensionIds.has(frame.groupBy)) {
      const dimension = def.dimensions.find((item) => item.id === frame.groupBy)
      return {
        error: `недостаточно прав для измерения «${dimension?.label ?? frame.groupBy}»`,
      }
    }
    const filters: BiFilterInput[] = frame.filters.map((filter) => ({
      dimension: filter.dimension,
      values: [...filter.values],
    }))
    for (const policy of def.policies?.rowPolicies ?? []) {
      if (!policy.roles.includes(actor.role)) {
        continue
      }
      const dimension = def.dimensions.find((item) => item.id === policy.dimension)
      if (dimension == null) {
        return { error: 'политика доступа ссылается на неизвестное измерение' }
      }
      if (dimension.source !== metric.source) {
        continue
      }
      if (!metric.dimensions.includes(dimension.id)) {
        return {
          error: `политика доступа ограничивает показатель «${metric.label}», но измерение «${dimension.label}» недоступно`,
        }
      }
      const existing = filters.find((filter) => filter.dimension === dimension.id)
      if (existing != null) {
        const allowed = new Set(policy.values)
        const narrowed = existing.values.filter((value) => allowed.has(value))
        if (narrowed.length === 0) {
          return {
            error: `нет доступа: значения фильтра «${dimension.label}» вне разрешённых политикой`,
          }
        }
        existing.values = narrowed
      } else {
        filters.push({ dimension: dimension.id, values: [...policy.values] })
      }
    }
    const preparedFrame: BiFrame = { ...frame, filters }
    const limit = input.limit ?? 5
    const order = input.order ?? 'desc'
    return {
      input: {
        metric: frame.metric,
        period: frame.period,
        filters,
        groupBy: frame.groupBy,
        limit,
        action: frame.action,
        order,
      },
      frame: preparedFrame,
      metric,
      hiddenColumns,
    }
  }

  private cacheKey(prepared: PreparedBiQuery, actor: BiActor): string {
    return JSON.stringify({
      v: this.definition.version,
      role: actor.role,
      workspace: actor.workspaceId,
      metric: prepared.input.metric,
      period: prepared.input.period,
      filters: prepared.input.filters,
      groupBy: prepared.input.groupBy ?? null,
      limit: prepared.input.limit ?? 5,
      action: prepared.input.action ?? 'value',
      order: prepared.input.order ?? 'desc',
      hidden: prepared.hiddenColumns,
    })
  }

  private computeAnswer(input: BiQueryInput, actor: BiActor): AnswerRun {
    const started = performance.now()
    const def = this.definition
    const now = this.nowMs()
    const metric = def.metrics.find((item) => item.id === input.metric)
    const prepared = this.prepareQuery(input, actor, now)
    if ('error' in prepared) {
      return {
        answer: unknownAnswer(def, metric, prepared.error),
        prepared: null,
        ms: performance.now() - started,
      }
    }
    const key = this.cacheKey(prepared, actor)
    if (this.cacheTtlMs > 0) {
      const hit = this.cache.get(key)
      if (hit != null) {
        if (hit.expiresAt > Date.now()) {
          return {
            answer: structuredClone(hit.answer),
            prepared,
            ms: performance.now() - started,
          }
        }
        this.cache.delete(key)
      }
    }
    let answer: BiAnswer
    try {
      answer = this.withSource(prepared.metric.source, (source) =>
        answerBiFrame(def, prepared.frame, source, {
          nowMs: now,
          limit: prepared.input.limit ?? 5,
          order: prepared.input.order ?? 'desc',
        }),
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      answer = unknownAnswer(def, prepared.metric, `не удалось выполнить запрос: ${message}`)
    }
    if (this.cacheTtlMs > 0) {
      if (this.cache.size >= 500) {
        const oldest = this.cache.keys().next().value
        if (oldest != null) {
          this.cache.delete(oldest)
        }
      }
      this.cache.set(key, {
        expiresAt: Date.now() + this.cacheTtlMs,
        answer: structuredClone(answer),
      })
    }
    return { answer, prepared, ms: performance.now() - started }
  }

  private recordAudit(
    actor: BiActor,
    fields: {
      action: string
      metric?: string | null
      question?: string | null
      sql?: string | null
      status?: string | null
      rowCount?: number | null
      ms?: number | null
      detail?: string | null
    },
  ): void {
    try {
      this.store.appendAudit({
        createdAt: new Date().toISOString(),
        workspaceId: actor.workspaceId,
        userId: actor.id,
        login: actor.login,
        role: actor.role,
        action: fields.action,
        metric: fields.metric ?? null,
        question: fields.question ?? null,
        sql: fields.sql ?? null,
        status: fields.status ?? null,
        rowCount: fields.rowCount ?? null,
        ms: fields.ms == null ? null : Math.round(fields.ms),
        detail: fields.detail ?? null,
      })
    } catch {
      // Сбой журнала аудита не должен ломать ответ пользователю.
    }
  }

  // ---------- Запросы и вопросы (B0/B1) ----------

  query(input: BiQueryInput, actor: BiActor = LOCAL_OWNER): BiAnswer {
    const started = performance.now()
    const run = this.computeAnswer(input, actor)
    this.recordAudit(actor, {
      action: 'query',
      metric: input.metric,
      sql: run.answer.provenance.sql,
      status: run.answer.status,
      ms: performance.now() - started,
      detail: run.answer.reason ?? null,
    })
    return run.answer
  }

  ask(question: string, actor: BiActor = LOCAL_OWNER): BiAsking {
    const started = performance.now()
    const def = this.definition
    const now = this.nowMs()
    const parsed = parseBiQuestion(def, question, now)
    const auditAsk = (run: { answer: BiAnswer | null; reason: string | null; status: string }) => {
      this.recordAudit(actor, {
        action: 'ask',
        metric: null,
        question,
        sql: run.answer?.provenance.sql ?? null,
        status: run.status,
        ms: performance.now() - started,
        detail: run.reason,
      })
    }
    if ('error' in parsed) {
      auditAsk({ answer: null, reason: parsed.error, status: 'refused' })
      return {
        outcome: 'refuse',
        understood: [],
        answer: null,
        reason: parsed.error,
        frame: null,
      }
    }
    const run = this.computeAnswer(parsed.input, actor)
    const metricId = run.prepared?.metric.id ?? parsed.input.metric
    this.recordAudit(actor, {
      action: 'ask',
      metric: metricId,
      question,
      sql: run.answer.provenance.sql,
      status: run.answer.status,
      ms: performance.now() - started,
      detail: run.answer.reason ?? null,
    })
    if (run.answer.status === 'answer') {
      return {
        outcome: 'answer',
        understood: parsed.understood,
        answer: run.answer,
        reason: null,
        frame: run.prepared?.frame ?? null,
      }
    }
    return {
      outcome: 'refuse',
      understood: parsed.understood,
      answer: null,
      reason: run.answer.reason ?? 'ответа на вопрос в данных нет',
      frame: run.prepared?.frame ?? null,
    }
  }

  /** Пульс показателей: значение за период, изменение и краткая сводка. */
  pulse(period?: BiPeriodInput | null, actor: BiActor = LOCAL_OWNER): BiPulseCard[] {
    const def = this.definition
    const now = this.nowMs()
    return def.metrics.map((metric) => {
      const periodInput = period ?? metric.defaultPeriod
      let periodLabel: string
      try {
        periodLabel = resolveBiPeriod(periodInput, now).label
      } catch {
        periodLabel = 'за период'
      }
      const valueAnswer = this.computeAnswer(
        {
          metric: metric.id,
          period: periodInput,
          filters: [],
          groupBy: null,
          limit: 5,
          action: 'value',
          order: 'desc',
        },
        actor,
      ).answer
      const changeAnswer = this.computeAnswer(
        {
          metric: metric.id,
          period: periodInput,
          filters: [],
          groupBy: null,
          limit: 5,
          action: 'change',
          order: 'desc',
        },
        actor,
      ).answer
      const goal = metric.goal ?? null
      if (valueAnswer.status !== 'answer' || valueAnswer.rawValue == null) {
        const reason = valueAnswer.reason ?? 'за этот период данных нет'
        return {
          metric: metric.id,
          label: metric.label,
          value: null,
          rawValue: null,
          unit: metric.unit ?? null,
          changePct: null,
          direction: null,
          summary: reason,
          periodLabel,
          goal,
          goalProgressPct: null,
          status: 'unknown',
          reason,
        }
      }
      const rawValue = valueAnswer.rawValue
      const changePct =
        changeAnswer.status === 'answer' && typeof changeAnswer.rawValue === 'number'
          ? changeAnswer.rawValue
          : null
      const direction =
        changePct == null ? null : changePct > 0 ? 'up' : changePct < 0 ? 'down' : 'flat'
      const changeText =
        changePct == null
          ? ''
          : `, к предыдущему периоду ${changePct > 0 ? '+' : ''}${formatRu(changePct, 1)} %`
      let goalProgressPct: number | null = null
      if (goal != null && goal.target > 0) {
        const progress =
          goal.direction === 'up'
            ? (rawValue / goal.target) * 100
            : rawValue <= 0
              ? 100
              : (goal.target / rawValue) * 100
        goalProgressPct = Math.max(0, Math.min(100, Math.round(progress * 10) / 10))
      }
      return {
        metric: metric.id,
        label: metric.label,
        value: valueAnswer.value ?? null,
        rawValue,
        unit: valueAnswer.unit ?? metric.unit ?? null,
        changePct,
        direction,
        summary: `${periodLabel}: ${valueAnswer.value ?? formatRu(rawValue)}${changeText}`,
        periodLabel,
        goal,
        goalProgressPct,
        status: 'answer',
        reason: null,
      }
    })
  }

  // ---------- Дашборды (B1) ----------

  private normalizeDashboard(record: BiDashboardDefinition): BiDashboardDefinition {
    return {
      ...record,
      filters: record.filters ?? [],
      widgets: record.widgets.map((widget) => ({
        ...widget,
        query: normalizeWidgetQuery(widget.query),
        size: widget.size ?? 'half',
      })),
    }
  }

  listDashboards(actor: BiActor = LOCAL_OWNER): BiDashboardDefinition[] {
    const workspaceId = actor.workspaceId
    let dashboards = this.store.listDashboards(workspaceId)
    if (dashboards.length === 0) {
      try {
        const seed = defaultDashboardInput(this.definition)
        const id = workspaceId === 'default' ? 'default' : `default-${workspaceId}`
        if (this.store.getDashboard(id, workspaceId) == null) {
          this.store.createDashboard(workspaceId, {
            id,
            title: seed.title,
            description: seed.description ?? null,
            filters: seed.filters ?? [],
            widgets: seed.widgets,
            createdBy: actor.id === 'local' ? null : actor.id,
          })
        }
        dashboards = this.store.listDashboards(workspaceId)
      } catch {
        dashboards = []
      }
    }
    return dashboards.map((record) => this.normalizeDashboard(record))
  }

  private scenarioAllowed(scenario: BiScenarioDefinition, actor: BiActor): boolean {
    return scenario.widgets.every((widget) => {
      const query = scenarioWidgetQuery(this.definition, scenario, widget)
      return !('error' in this.prepareQuery(query, actor, this.nowMs()))
    })
  }

  /**
   * Готовые сценарии дашбордов для текущего реестра. Для роли сценарий
   * доступен, только если каждый его виджет проходит политики RLS/CLS;
   * без входа при включённом входе — только сценарии без скрытых колонок.
   */
  listScenarios(actor?: BiActor): BiScenarioDefinition[] {
    const scenarios = scenariosForDefinition(this.definition)
    if (actor != null) {
      return scenarios.filter((scenario) => this.scenarioAllowed(scenario, actor))
    }
    if (!this.authRequired()) {
      return scenarios
    }
    const samples = (['owner', 'analyst', 'viewer'] as const).map((role) => ({
      ...LOCAL_OWNER,
      id: `public-${role}`,
      login: `public-${role}`,
      role,
    }))
    return scenarios.filter((scenario) =>
      samples.every((sample) => this.scenarioAllowed(scenario, sample)),
    )
  }

  createDashboardFromScenario(actor: BiActor, scenarioId: string): BiDashboardDefinition {
    this.requireRole(actor, ['owner', 'analyst'])
    const scenario = scenariosForDefinition(this.definition).find((item) => item.id === scenarioId)
    if (scenario == null) {
      throw new BiDashboardError('сценарий не найден в текущем реестре')
    }
    if (!this.scenarioAllowed(scenario, actor)) {
      throw new BiDashboardError('сценарий недоступен для вашей роли')
    }
    return this.createDashboard(actor, {
      title: scenario.title,
      description: scenario.description,
      filters: scenario.filters.map((filter) => ({
        dimension: filter.dimension,
        values: [...filter.values],
      })),
      widgets: scenario.widgets,
    })
  }

  getDashboard(id: string, actor: BiActor = LOCAL_OWNER): BiDashboardDefinition | null {
    const record = this.store.getDashboard(id, actor.workspaceId)
    return record == null ? null : this.normalizeDashboard(record)
  }

  createDashboard(actor: BiActor, input: BiDashboardInput): BiDashboardDefinition {
    this.requireRole(actor, ['owner', 'analyst'])
    const validated = validateDashboardInput(this.definition, input)
    const record = this.store.createDashboard(actor.workspaceId, {
      title: validated.title,
      description: validated.description ?? null,
      filters: validated.filters ?? [],
      widgets: validated.widgets,
      createdBy: actor.id === 'local' ? null : actor.id,
    })
    this.recordAudit(actor, {
      action: 'dashboard.create',
      status: 'ok',
      detail: validated.title,
    })
    return this.normalizeDashboard(record)
  }

  updateDashboard(actor: BiActor, id: string, input: BiDashboardInput): BiDashboardDefinition {
    this.requireRole(actor, ['owner', 'analyst'])
    const validated = validateDashboardInput(this.definition, input)
    const record = this.store.updateDashboard(id, actor.workspaceId, {
      title: validated.title,
      description: validated.description ?? null,
      filters: validated.filters ?? [],
      widgets: validated.widgets,
    })
    if (record == null) {
      throw new BiDashboardError('дашборд не найден')
    }
    this.recordAudit(actor, {
      action: 'dashboard.update',
      status: 'ok',
      detail: validated.title,
    })
    return this.normalizeDashboard(record)
  }

  deleteDashboard(actor: BiActor, id: string): boolean {
    this.requireRole(actor, ['owner', 'analyst'])
    const deleted = this.store.deleteDashboard(id, actor.workspaceId)
    if (deleted) {
      this.recordAudit(actor, { action: 'dashboard.delete', status: 'ok' })
    }
    return deleted
  }

  // ---------- Drill-down (B1) ----------

  drill(input: BiQueryInput, actor: BiActor = LOCAL_OWNER, limit = 50): BiDrillResult {
    const started = performance.now()
    const def = this.definition
    const now = this.nowMs()
    const metric = def.metrics.find((item) => item.id === input.metric)
    const prepared = this.prepareQuery(input, actor, now)
    if ('error' in prepared) {
      const result: BiDrillResult = {
        status: 'unknown',
        columns: [],
        rows: [],
        total: 0,
        truncated: false,
        reason: prepared.error,
        provenance: unknownAnswer(def, metric, prepared.error).provenance,
        meta: `${def.name} · BI-реестр v${def.version}`,
      }
      this.recordAudit(actor, {
        action: 'drill',
        metric: input.metric,
        status: 'denied',
        ms: performance.now() - started,
        detail: prepared.error,
      })
      return result
    }
    let result: BiDrillResult
    try {
      result = this.withSource(prepared.metric.source, (source) =>
        drillBiQuery(def, prepared.input, source, {
          nowMs: now,
          limit,
          hiddenColumns: prepared.hiddenColumns,
        }),
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const reason = `не удалось выполнить детализацию: ${message}`
      result = {
        status: 'unknown',
        columns: [],
        rows: [],
        total: 0,
        truncated: false,
        reason,
        provenance: unknownAnswer(def, prepared.metric, reason).provenance,
        meta: `${def.name} · BI-реестр v${def.version}`,
      }
    }
    this.recordAudit(actor, {
      action: 'drill',
      metric: prepared.metric.id,
      sql: result.provenance.sql,
      status: result.status,
      rowCount: result.rows.length,
      ms: performance.now() - started,
      detail: result.reason ?? null,
    })
    return result
  }

  // ---------- Ad-hoc SQL (B2): только чтение, за флагом и ролью ----------

  sql(
    sql: string,
    actor: BiActor = LOCAL_OWNER,
    sourceId?: string | null,
    limit = 100,
  ): BiSqlResult {
    if (!this.adhocSqlEnabled()) {
      throw new BiForbiddenError('SQL-консоль выключена: включите BI_ADHOC_SQL=1')
    }
    this.requireRole(actor, ['owner', 'analyst'], 'SQL-консоль доступна аналитику и владельцу')
    const def = this.definition
    const rowPolicies = (def.policies?.rowPolicies ?? []).filter((policy) =>
      policy.roles.includes(actor.role),
    )
    if (rowPolicies.length > 0) {
      throw new BiForbiddenError(
        'SQL-консоль недоступна: для вашей роли действуют строковые RLS-политики — используйте запросы и дашборды с фильтрами',
      )
    }
    const started = performance.now()
    const sourceDef =
      sourceId == null ? def.sources[0] : def.sources.find((source) => source.id === sourceId)
    if (sourceDef == null) {
      throw new BiForbiddenError('источник не найден в реестре')
    }
    const hiddenColumns = hiddenColumnsFor(def, actor.role)
    let result: BiSqlResult
    try {
      result = this.withSource(sourceDef.id, (source) =>
        runAdhocSql(source, sql, { limit, hiddenColumns }),
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      result = {
        status: 'unknown',
        columns: [],
        rows: [],
        rowCount: 0,
        truncated: false,
        reason: `не удалось выполнить SQL: ${message}`,
        ms: Math.round(performance.now() - started),
        sql,
      }
    }
    this.recordAudit(actor, {
      action: 'sql',
      sql,
      status: result.status,
      rowCount: result.rowCount,
      ms: performance.now() - started,
      detail: result.reason ?? null,
    })
    return result
  }

  // ---------- Аудит (B2) ----------

  listAudit(actor: BiActor = LOCAL_OWNER, limit = 50): BiAuditRecord[] {
    this.requireRole(actor, ['owner'])
    const clamped = Math.min(Math.max(Math.trunc(limit), 1), 500)
    return this.store.listAudit(actor.workspaceId, clamped)
  }

  // ---------- Алерты ----------

  listAlertRules(actor: BiActor = LOCAL_OWNER): BiAlertRule[] {
    return this.store.listAlertRules(actor.workspaceId)
  }

  listAlertDeliveries(actor: BiActor = LOCAL_OWNER, limit = 20): BiAlertDelivery[] {
    this.requireRole(actor, ['owner', 'analyst'], 'Отправка отчёта доступна аналитику и владельцу')
    return this.store.listAlertDeliveries(actor.workspaceId, limit)
  }

  recordAlertDelivery(actor: BiActor, input: BiAlertDeliveryInput): BiAlertDelivery {
    this.requireRole(actor, ['owner', 'analyst'], 'Отправка отчёта доступна аналитику и владельцу')
    return this.store.recordAlertDelivery(actor.workspaceId, input)
  }

  createAlertRule(actor: BiActor, input: BiAlertRuleInput): BiAlertRule {
    this.requireRole(actor, ['owner', 'analyst'], 'Оповещения доступны аналитику и владельцу')
    if (this.definition.metrics.find((metric) => metric.id === input.metric) == null) {
      throw new BiStoreError('INVALID_INPUT', 'Показатель не найден в реестре', 'metric')
    }
    return this.store.createAlertRule(actor.workspaceId, input)
  }

  updateAlertRule(actor: BiActor, id: string, input: Partial<BiAlertRuleInput>): BiAlertRule {
    this.requireRole(actor, ['owner', 'analyst'], 'Оповещения доступны аналитику и владельцу')
    if (
      input.metric != null &&
      this.definition.metrics.find((metric) => metric.id === input.metric) == null
    ) {
      throw new BiStoreError('INVALID_INPUT', 'Показатель не найден в реестре', 'metric')
    }
    const updated = this.store.updateAlertRule(id, actor.workspaceId, input)
    if (updated === null) {
      throw new BiStoreError('NOT_FOUND', 'Правило оповещения не найдено', 'id')
    }
    return updated
  }

  deleteAlertRule(actor: BiActor, id: string): boolean {
    this.requireRole(actor, ['owner', 'analyst'], 'Оповещения доступны аналитику и владельцу')
    if (!this.store.deleteAlertRule(id, actor.workspaceId)) {
      throw new BiStoreError('NOT_FOUND', 'Правило оповещения не найдено', 'id')
    }
    return true
  }

  alertStatuses(actor: BiActor = LOCAL_OWNER): BiAlertStatus[] {
    const rules = this.store.listAlertRules(actor.workspaceId).filter((rule) => rule.enabled)
    if (rules.length === 0) {
      return []
    }
    const cards = this.pulse(null, actor)
    return rules.map((rule) => {
      const card = cards.find((entry) => entry.metric === rule.metric)
      const progress = card?.goalProgressPct ?? null
      return {
        rule,
        label:
          card?.label ??
          this.definition.metrics.find((metric) => metric.id === rule.metric)?.label ??
          rule.metric,
        progressPct: progress,
        triggered: progress != null && card?.status === 'answer' && progress < rule.thresholdPct,
      }
    })
  }

  alertDigest(actor: BiActor = LOCAL_OWNER): BiAlertDigest {
    const items = this.alertStatuses(actor).filter((status) => status.triggered)
    const checkedAt = new Date().toISOString()
    // 2026-12-19T21:20:00.000Z → «19.12.2026 21:20 UTC»: дата понятна человеку.
    const day = checkedAt.slice(0, 10).split('-').reverse().join('.')
    const stamp = `${day} ${checkedAt.slice(11, 16)} UTC`
    const lines = [`Отчёт по оповещениям — ${stamp}`]
    if (items.length === 0) {
      lines.push('Сработавших оповещений нет.')
    } else {
      for (const item of items) {
        const progress =
          item.progressPct == null ? 'нет данных' : `${Math.round(item.progressPct)} %`
        const metric = this.definition.metrics.find((entry) => entry.id === item.rule.metric)
        const goal = metric?.goal ?? null
        const unit = metric?.unit != null && metric.unit.length > 0 ? ` ${metric.unit}` : ''
        const target =
          goal == null
            ? ''
            : `, цель ${goal.direction === 'down' ? 'снижение до' : 'рост до'} ${formatRu(goal.target)}${unit}`
        lines.push(`- ${item.label}: ${progress}, порог ${item.rule.thresholdPct} %${target}`)
      }
    }
    return {
      text: lines.join('\n'),
      triggeredCount: items.length,
      checkedAt,
      items,
    }
  }

  close(): void {
    for (const source of this.sources.values()) {
      try {
        source.close()
      } catch {
        // Закрытие источника не должно ронять сервер.
      }
    }
    this.sources.clear()
    if (this.ownsStore) {
      try {
        this.store.close()
      } catch {
        // Закрытие метаданных не должно ронять сервер.
      }
    }
  }
}

let shared: BiService | null = null

/** Один BI-сервис на процесс (лениво; реестр задаётся BI_REGISTRY_PATH). */
export function getBiService(): BiService {
  shared ??= new BiService()
  return shared
}

/** Сброс синглтона для тестов/перечитывания реестра. */
export function resetBiService(): void {
  shared?.close()
  shared = null
}

export function periodForGraphQL(period: BiPeriodInput): {
  kind: string
  days: number | null
  year: number | null
  month: number | null
} {
  const copy = clonePeriod(period)
  return {
    kind: PERIOD_KIND_GRAPHQL[copy.kind],
    days: copy.days ?? null,
    year: copy.year ?? null,
    month: copy.month ?? null,
  }
}

export function existsBiMetaFile(path: string): boolean {
  return existsSync(path)
}

export function randomBiId(): string {
  return randomUUID()
}
