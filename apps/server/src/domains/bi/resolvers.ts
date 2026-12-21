/**
 * Резолверы подграфы `bi`: только перевод GraphQL-форм (enum-значения
 * заглавными, null-поля, входы дашбордов) в контракт BI-сервиса и обратно.
 * Аутентификация — по токену из контекста запроса (Authorization: Bearer
 * или X-BI-Token), в локальном режиме (0 пользователей) — владелец.
 */

import { GraphQLError } from 'graphql'

import { BiAuthError, BiForbiddenError, getBiService, periodForGraphQL } from './service.js'
import { BiDashboardError } from './dashboard.js'
import type { BiScenarioDefinition } from './scenarios.js'
import { BiStoreError } from './store.js'
import type {
  BiActor,
  BiAlertRule,
  BiAlertStatus,
  BiAnswer,
  BiAsking,
  BiAuditRecord,
  BiAuthUser,
  BiDashboardDefinition,
  BiDrillResult,
  BiFilterInput,
  BiFrame,
  BiPeriodInput,
  BiPulseCard,
  BiQueryInput,
  BiRankOrder,
  BiAction,
  BiRole,
  BiSqlResult,
  BiUserRecord,
  BiWidgetDefinition,
  BiWorkspaceRecord,
} from './types.js'

interface BiResolverContext {
  biToken?: string | null
}

interface GqlPeriodInput {
  kind: string
  days?: number | null
  year?: number | null
  month?: number | null
}

interface GqlQueryInput {
  metric: string
  period?: GqlPeriodInput | null
  filters?: Array<{ dimension: string; values: string[] }> | null
  groupBy?: string | null
  limit?: number | null
  action?: string | null
  order?: string | null
}

interface GqlWidgetInput {
  id?: string | null
  title: string
  kind: string
  query: GqlQueryInput
  size?: string | null
}

interface GqlDashboardInput {
  title: string
  description?: string | null
  filters?: Array<{ dimension: string; values: string[] }> | null
  widgets: GqlWidgetInput[]
}

interface GqlAlertRuleInput {
  metric: string
  thresholdPct: number
  enabled?: boolean | null
}

const PERIOD_FROM_GRAPHQL: Record<string, BiPeriodInput['kind']> = {
  TODAY: 'today',
  YESTERDAY: 'yesterday',
  LAST_DAYS: 'lastDays',
  MONTH: 'month',
  YEAR: 'year',
}

const ROLE_FROM_GRAPHQL: Record<string, BiRole> = {
  OWNER: 'owner',
  ANALYST: 'analyst',
  VIEWER: 'viewer',
}

function roleToGraphQL(role: BiRole): 'OWNER' | 'ANALYST' | 'VIEWER' {
  return role === 'owner' ? 'OWNER' : role === 'analyst' ? 'ANALYST' : 'VIEWER'
}

function periodFromGraphQL(input: GqlPeriodInput | null | undefined): BiPeriodInput | null {
  if (input == null) {
    return null
  }
  const kind = PERIOD_FROM_GRAPHQL[input.kind]
  if (kind == null) {
    throw new GraphQLError(`Неизвестный вид периода: ${input.kind}`, {
      extensions: { code: 'BAD_USER_INPUT' },
    })
  }
  return {
    kind,
    days: input.days ?? null,
    year: input.year ?? null,
    month: input.month ?? null,
  }
}

export function queryFromGraphQL(input: GqlQueryInput): BiQueryInput {
  return {
    metric: input.metric,
    period: periodFromGraphQL(input.period),
    filters: input.filters?.map((filter) => ({
      dimension: filter.dimension,
      values: [...filter.values],
    })),
    groupBy: input.groupBy ?? null,
    limit: input.limit ?? null,
    action: input.action == null ? null : (input.action.toLowerCase() as BiAction),
    order: input.order == null ? null : (input.order.toLowerCase() as BiRankOrder),
  }
}

function dashboardInputFromGraphQL(input: GqlDashboardInput): {
  title: string
  description: string | null
  filters: BiFilterInput[]
  widgets: BiWidgetDefinition[]
} {
  const filters: BiFilterInput[] = (input.filters ?? []).map((filter) => ({
    dimension: filter.dimension,
    values: [...filter.values],
  }))
  const widgets: BiWidgetDefinition[] = input.widgets.map((widget) => ({
    id: widget.id ?? '',
    title: widget.title,
    kind: widget.kind.toLowerCase() as BiWidgetDefinition['kind'],
    query: queryFromGraphQL(widget.query),
    size: widget.size == null ? 'half' : (widget.size.toLowerCase() as BiWidgetDefinition['size']),
  }))
  return {
    title: input.title,
    description: input.description ?? null,
    filters,
    widgets,
  }
}

function frameForGraphQL(frame: BiFrame): {
  metric: string
  period: ReturnType<typeof periodForGraphQL>
  filters: Array<{ dimension: string; values: string[] }>
  groupBy: string | null
  action: string
} {
  return {
    metric: frame.metric,
    period: periodForGraphQL(frame.period),
    filters: frame.filters.map((filter) => ({
      dimension: filter.dimension,
      values: [...filter.values],
    })),
    groupBy: frame.groupBy,
    action: frame.action.toUpperCase(),
  }
}

function provenanceForGraphQL(provenance: BiAnswer['provenance']): {
  sql: string
  params: string[]
  lineage: string[]
  freshness: string | null
  owner: string
} {
  return {
    sql: provenance.sql,
    params: provenance.params,
    lineage: provenance.lineage,
    freshness: provenance.freshness,
    owner: provenance.owner,
  }
}

function answerForGraphQL(answer: BiAnswer): {
  status: 'ANSWER' | 'UNKNOWN'
  value: string | null
  rawValue: number | null
  unit: string | null
  label: string
  detail: string
  meta: string
  reason: string | null
  items: Array<{ label: string; value: string; rawValue: number }>
  provenance: ReturnType<typeof provenanceForGraphQL>
} {
  return {
    status: answer.status === 'answer' ? 'ANSWER' : 'UNKNOWN',
    value: answer.value ?? null,
    rawValue: answer.rawValue ?? null,
    unit: answer.unit ?? null,
    label: answer.label,
    detail: answer.detail,
    meta: answer.meta,
    reason: answer.reason ?? null,
    items: answer.items,
    provenance: provenanceForGraphQL(answer.provenance),
  }
}

function askingForGraphQL(asking: BiAsking): {
  outcome: 'ANSWER' | 'REFUSE'
  understood: string[]
  answer: ReturnType<typeof answerForGraphQL> | null
  reason: string | null
  frame: ReturnType<typeof frameForGraphQL> | null
} {
  return {
    outcome: asking.outcome === 'answer' ? 'ANSWER' : 'REFUSE',
    understood: asking.understood,
    answer: asking.answer == null ? null : answerForGraphQL(asking.answer),
    reason: asking.reason,
    frame: asking.frame == null ? null : frameForGraphQL(asking.frame),
  }
}

function pulseCardForGraphQL(card: BiPulseCard): {
  metric: string
  label: string
  value: string | null
  rawValue: number | null
  unit: string | null
  changePct: number | null
  direction: string | null
  summary: string
  periodLabel: string
  goal: { target: number; direction: string } | null
  goalProgressPct: number | null
  status: 'ANSWER' | 'UNKNOWN'
  reason: string | null
} {
  return {
    metric: card.metric,
    label: card.label,
    value: card.value,
    rawValue: card.rawValue,
    unit: card.unit,
    changePct: card.changePct,
    direction: card.direction,
    summary: card.summary,
    periodLabel: card.periodLabel,
    goal: card.goal == null ? null : { target: card.goal.target, direction: card.goal.direction },
    goalProgressPct: card.goalProgressPct,
    status: card.status === 'answer' ? 'ANSWER' : 'UNKNOWN',
    reason: card.reason,
  }
}

function userForGraphQL(user: BiAuthUser | BiUserRecord): {
  id: string
  workspaceId: string
  login: string
  name: string
  role: 'OWNER' | 'ANALYST' | 'VIEWER'
} {
  return {
    id: user.id,
    workspaceId: user.workspaceId,
    login: user.login,
    name: user.name,
    role: roleToGraphQL(user.role),
  }
}

function workspaceForGraphQL(
  workspace: BiWorkspaceRecord & { userCount: number; dashboardCount: number },
): {
  id: string
  name: string
  createdAt: string
  userCount: number
  dashboardCount: number
} {
  return {
    id: workspace.id,
    name: workspace.name,
    createdAt: workspace.createdAt,
    userCount: workspace.userCount,
    dashboardCount: workspace.dashboardCount,
  }
}

function querySpecForGraphQL(
  widget: BiWidgetDefinition,
  fallbackPeriod: BiPeriodInput,
): {
  metric: string
  period: ReturnType<typeof periodForGraphQL>
  filters: Array<{ dimension: string; values: string[] }>
  groupBy: string | null
  limit: number
  action: string
  order: string
} {
  const query = widget.query
  const period = query.period ?? fallbackPeriod
  return {
    metric: query.metric,
    period: periodForGraphQL(period),
    filters: (query.filters ?? []).map((filter) => ({
      dimension: filter.dimension,
      values: [...filter.values],
    })),
    groupBy: query.groupBy ?? null,
    limit: query.limit ?? 5,
    action: (query.action ?? 'value').toUpperCase(),
    order: (query.order ?? 'desc').toUpperCase(),
  }
}

function alertRuleForGraphQL(rule: BiAlertRule): {
  id: string
  workspaceId: string
  metric: string
  thresholdPct: number
  enabled: boolean
  createdAt: string
  updatedAt: string
} {
  return {
    id: rule.id,
    workspaceId: rule.workspaceId,
    metric: rule.metric,
    thresholdPct: rule.thresholdPct,
    enabled: rule.enabled,
    createdAt: rule.createdAt,
    updatedAt: rule.updatedAt,
  }
}

function alertStatusForGraphQL(status: BiAlertStatus): {
  rule: ReturnType<typeof alertRuleForGraphQL>
  label: string
  progressPct: number | null
  triggered: boolean
} {
  return {
    rule: alertRuleForGraphQL(status.rule),
    label: status.label,
    progressPct: status.progressPct,
    triggered: status.triggered,
  }
}

function alertInputFromGraphQL(input: GqlAlertRuleInput): {
  metric: string
  thresholdPct: number
  enabled: boolean
} {
  return {
    metric: input.metric,
    thresholdPct: input.thresholdPct,
    enabled: input.enabled !== false,
  }
}

function widgetForGraphQL(
  widget: BiWidgetDefinition,
  fallbackPeriod: BiPeriodInput,
): {
  id: string
  title: string
  kind: string
  query: ReturnType<typeof querySpecForGraphQL>
  size: string
} {
  const service = getBiService()
  const metric = service.definition.metrics.find((item) => item.id === widget.query.metric)
  return {
    id: widget.id,
    title: widget.title,
    kind: widget.kind.toUpperCase(),
    query: querySpecForGraphQL(widget, metric?.defaultPeriod ?? fallbackPeriod),
    size: widget.size === 'full' ? 'FULL' : 'HALF',
  }
}

function scenarioForGraphQL(scenario: BiScenarioDefinition): {
  id: string
  title: string
  description: string
  scope: string
  category: string
  filters: Array<{ dimension: string; values: string[] }>
  widgets: Array<ReturnType<typeof widgetForGraphQL>>
  widgetCount: number
} {
  const metrics = getBiService().definition.metrics
  const fallbackPeriod: BiPeriodInput = metrics[0]?.defaultPeriod ?? { kind: 'year', year: 2024 }
  return {
    id: scenario.id,
    title: scenario.title,
    description: scenario.description,
    scope: scenario.scope.toUpperCase(),
    category: scenario.category,
    filters: scenario.filters.map((filter) => ({
      dimension: filter.dimension,
      values: [...filter.values],
    })),
    widgets: scenario.widgets.map((widget) => widgetForGraphQL(widget, fallbackPeriod)),
    widgetCount: scenario.widgets.length,
  }
}

function dashboardForGraphQL(dashboard: BiDashboardDefinition): {
  id: string
  workspaceId: string
  title: string
  description: string | null
  filters: Array<{ dimension: string; values: string[] }>
  widgets: Array<{
    id: string
    title: string
    kind: string
    query: ReturnType<typeof querySpecForGraphQL>
    size: string
  }>
  createdAt: string
  updatedAt: string
} {
  const metrics = getBiService().definition.metrics
  const fallbackPeriod: BiPeriodInput = metrics[0]?.defaultPeriod ?? { kind: 'year', year: 2024 }
  return {
    id: dashboard.id,
    workspaceId: dashboard.workspaceId,
    title: dashboard.title,
    description: dashboard.description,
    filters: (dashboard.filters ?? []).map((filter) => ({
      dimension: filter.dimension,
      values: [...filter.values],
    })),
    widgets: dashboard.widgets.map((widget) => widgetForGraphQL(widget, fallbackPeriod)),
    createdAt: dashboard.createdAt,
    updatedAt: dashboard.updatedAt,
  }
}

function drillForGraphQL(result: BiDrillResult): {
  status: 'ANSWER' | 'UNKNOWN'
  columns: Array<{ id: string; label: string }>
  rows: string[][]
  total: number
  truncated: boolean
  reason: string | null
  provenance: ReturnType<typeof provenanceForGraphQL>
  meta: string
} {
  return {
    status: result.status === 'answer' ? 'ANSWER' : 'UNKNOWN',
    columns: result.columns.map((column) => ({ id: column.id, label: column.label })),
    rows: result.rows,
    total: result.total,
    truncated: result.truncated,
    reason: result.reason ?? null,
    provenance: provenanceForGraphQL(result.provenance),
    meta: result.meta,
  }
}

function sqlForGraphQL(result: BiSqlResult): {
  status: 'ANSWER' | 'UNKNOWN'
  columns: string[]
  rows: string[][]
  rowCount: number
  truncated: boolean
  reason: string | null
  ms: number
  sql: string
} {
  return {
    status: result.status === 'answer' ? 'ANSWER' : 'UNKNOWN',
    columns: result.columns,
    rows: result.rows,
    rowCount: result.rowCount,
    truncated: result.truncated,
    reason: result.reason ?? null,
    ms: Math.round(result.ms),
    sql: result.sql,
  }
}

function auditForGraphQL(entry: BiAuditRecord): {
  id: string
  createdAt: string
  login: string | null
  role: string | null
  action: string
  metric: string | null
  question: string | null
  sql: string | null
  status: string | null
  rowCount: number | null
  ms: number | null
  detail: string | null
} {
  return {
    id: String(entry.id),
    createdAt: entry.createdAt,
    login: entry.login,
    role: entry.role,
    action: entry.action,
    metric: entry.metric,
    question: entry.question,
    sql: entry.sql,
    status: entry.status,
    rowCount: entry.rowCount,
    ms: entry.ms,
    detail: entry.detail,
  }
}

function tokenFromContext(context: BiResolverContext | undefined): string | null {
  const token = context?.biToken
  return typeof token === 'string' && token.length > 0 ? token : null
}

/**
 * Единый перевод ошибок BI-ядра в GraphQL: русский текст без стеков и
 * внутренних путей, машинный код в `extensions.code`.
 */
function asGraphQLError(error: unknown): GraphQLError {
  if (error instanceof GraphQLError) {
    return error
  }
  if (error instanceof BiAuthError) {
    return new GraphQLError(error.message, { extensions: { code: 'UNAUTHENTICATED' } })
  }
  if (error instanceof BiForbiddenError) {
    return new GraphQLError(error.message, { extensions: { code: 'FORBIDDEN' } })
  }
  if (error instanceof BiDashboardError) {
    return new GraphQLError(error.message, {
      extensions: {
        code: 'BAD_USER_INPUT',
        ...(error.field == null ? {} : { field: error.field }),
      },
    })
  }
  if (error instanceof BiStoreError) {
    const code =
      error.code === 'WORKSPACE_NOT_FOUND' ||
      error.code === 'USER_NOT_FOUND' ||
      error.code === 'LOGIN_TAKEN' ||
      error.code === 'WORKSPACE_EXISTS' ||
      error.code === 'DASHBOARD_EXISTS' ||
      error.code === 'INVALID_INPUT'
        ? 'BAD_USER_INPUT'
        : 'INTERNAL_SERVER_ERROR'
    return new GraphQLError(error.message, {
      extensions: { code, ...(error.field == null ? {} : { field: error.field }) },
    })
  }
  const message = error instanceof Error ? error.message : String(error)
  return new GraphQLError(`BI-запрос не выполнен: ${message}`, {
    extensions: { code: 'INTERNAL_SERVER_ERROR' },
  })
}

function guarded<Args extends unknown[], Result>(
  handler: (...args: Args) => Result,
): (...args: Args) => Result {
  return (...args: Args): Result => {
    try {
      return handler(...args)
    } catch (error) {
      throw asGraphQLError(error)
    }
  }
}

function actorFromContext(context: BiResolverContext | undefined): BiActor {
  return getBiService().resolveActor(tokenFromContext(context))
}

export const biResolvers = {
  Query: {
    biCatalog: guarded((_parent: unknown, _args: unknown, context?: BiResolverContext) => {
      const service = getBiService()
      const token = tokenFromContext(context)
      return service.catalog(token == null ? undefined : service.resolveActor(token))
    }),
    biQuery: guarded(
      (_parent: unknown, args: { input: GqlQueryInput }, context?: BiResolverContext) =>
        answerForGraphQL(
          getBiService().query(queryFromGraphQL(args.input), actorFromContext(context)),
        ),
    ),
    biAsk: guarded((_parent: unknown, args: { question: string }, context?: BiResolverContext) =>
      askingForGraphQL(getBiService().ask(args.question, actorFromContext(context))),
    ),
    biPulse: guarded(
      (_parent: unknown, args: { period?: GqlPeriodInput | null }, context?: BiResolverContext) =>
        getBiService()
          .pulse(periodFromGraphQL(args.period), actorFromContext(context))
          .map(pulseCardForGraphQL),
    ),
    biDashboards: guarded((_parent: unknown, _args: unknown, context?: BiResolverContext) =>
      getBiService().listDashboards(actorFromContext(context)).map(dashboardForGraphQL),
    ),
    biDashboard: guarded((_parent: unknown, args: { id: string }, context?: BiResolverContext) => {
      const dashboard = getBiService().getDashboard(args.id, actorFromContext(context))
      return dashboard == null ? null : dashboardForGraphQL(dashboard)
    }),
    biScenarios: guarded((_parent: unknown, _args: unknown, context?: BiResolverContext) => {
      const service = getBiService()
      const token = tokenFromContext(context)
      return service
        .listScenarios(token == null ? undefined : service.resolveActor(token))
        .map(scenarioForGraphQL)
    }),
    biDrill: guarded(
      (
        _parent: unknown,
        args: { input: GqlQueryInput; limit?: number | null },
        context?: BiResolverContext,
      ) =>
        drillForGraphQL(
          getBiService().drill(
            queryFromGraphQL(args.input),
            actorFromContext(context),
            args.limit ?? 50,
          ),
        ),
    ),
    biAudit: guarded(
      (_parent: unknown, args: { limit?: number | null }, context?: BiResolverContext) =>
        getBiService()
          .listAudit(actorFromContext(context), args.limit ?? 50)
          .map(auditForGraphQL),
    ),
    biSql: guarded(
      (
        _parent: unknown,
        args: { sql: string; sourceId?: string | null; limit?: number | null },
        context?: BiResolverContext,
      ) =>
        sqlForGraphQL(
          getBiService().sql(
            args.sql,
            actorFromContext(context),
            args.sourceId ?? null,
            args.limit ?? 100,
          ),
        ),
    ),
    biAuthState: guarded((_parent: unknown, _args: unknown, context?: BiResolverContext) => {
      const state = getBiService().authState(tokenFromContext(context))
      return {
        authRequired: state.authRequired,
        currentUser: state.currentUser == null ? null : userForGraphQL(state.currentUser),
        canSetupOwner: state.canSetupOwner,
        adhocSqlEnabled: state.adhocSqlEnabled,
      }
    }),
    biWorkspaces: guarded((_parent: unknown, _args: unknown, context?: BiResolverContext) =>
      getBiService().listWorkspaces(actorFromContext(context)).map(workspaceForGraphQL),
    ),
    biUsers: guarded(
      (_parent: unknown, args: { workspaceId?: string | null }, context?: BiResolverContext) =>
        getBiService()
          .listUsers(actorFromContext(context), args.workspaceId ?? null)
          .map(userForGraphQL),
    ),
    biAlertRules: guarded((_parent: unknown, _args: unknown, context?: BiResolverContext) =>
      getBiService().listAlertRules(actorFromContext(context)).map(alertRuleForGraphQL),
    ),
    biAlertStatuses: guarded((_parent: unknown, _args: unknown, context?: BiResolverContext) =>
      getBiService().alertStatuses(actorFromContext(context)).map(alertStatusForGraphQL),
    ),
    biAlertDigest: guarded((_parent: unknown, _args: unknown, context?: BiResolverContext) => {
      const digest = getBiService().alertDigest(actorFromContext(context))
      return {
        text: digest.text,
        triggeredCount: digest.triggeredCount,
        checkedAt: digest.checkedAt,
        items: digest.items.map(alertStatusForGraphQL),
      }
    }),
    biAlertDeliveries: guarded(
      (_parent: unknown, args: { limit?: number | null }, context?: BiResolverContext) =>
        getBiService()
          .listAlertDeliveries(actorFromContext(context), args.limit ?? 20)
          .map((delivery) => ({ ...delivery })),
    ),
  },
  Mutation: {
    biCreateDashboard: guarded(
      (_parent: unknown, args: { input: GqlDashboardInput }, context?: BiResolverContext) =>
        dashboardForGraphQL(
          getBiService().createDashboard(
            actorFromContext(context),
            dashboardInputFromGraphQL(args.input),
          ),
        ),
    ),
    biUpdateDashboard: guarded(
      (
        _parent: unknown,
        args: { id: string; input: GqlDashboardInput },
        context?: BiResolverContext,
      ) =>
        dashboardForGraphQL(
          getBiService().updateDashboard(
            actorFromContext(context),
            args.id,
            dashboardInputFromGraphQL(args.input),
          ),
        ),
    ),
    biDeleteDashboard: guarded(
      (_parent: unknown, args: { id: string }, context?: BiResolverContext) =>
        getBiService().deleteDashboard(actorFromContext(context), args.id),
    ),
    biCreateDashboardFromScenario: guarded(
      (_parent: unknown, args: { scenarioId: string }, context?: BiResolverContext) =>
        dashboardForGraphQL(
          getBiService().createDashboardFromScenario(actorFromContext(context), args.scenarioId),
        ),
    ),
    biLogin: guarded((_parent: unknown, args: { login: string; password: string }) => {
      const result = getBiService().login(args.login, args.password)
      return { token: result.token, user: userForGraphQL(result.user) }
    }),
    biLogout: guarded((_parent: unknown, _args: unknown, context?: BiResolverContext) =>
      getBiService().logout(tokenFromContext(context)),
    ),
    biSetupOwner: guarded(
      (_parent: unknown, args: { login: string; password: string; name: string }) => {
        const result = getBiService().setupOwner(args.login, args.password, args.name)
        return { token: result.token, user: userForGraphQL(result.user) }
      },
    ),
    biCreateUser: guarded(
      (
        _parent: unknown,
        args: {
          login: string
          password: string
          name: string
          role: string
          workspaceId?: string | null
        },
        context?: BiResolverContext,
      ) => {
        const role = ROLE_FROM_GRAPHQL[args.role]
        if (role == null) {
          throw new GraphQLError(`Неизвестная роль: ${args.role}`, {
            extensions: { code: 'BAD_USER_INPUT' },
          })
        }
        return userForGraphQL(
          getBiService().createUser(actorFromContext(context), {
            login: args.login,
            password: args.password,
            name: args.name,
            role,
            workspaceId: args.workspaceId ?? null,
          }),
        )
      },
    ),
    biSetUserRole: guarded(
      (_parent: unknown, args: { userId: string; role: string }, context?: BiResolverContext) => {
        const role = ROLE_FROM_GRAPHQL[args.role]
        if (role == null) {
          throw new GraphQLError(`Неизвестная роль: ${args.role}`, {
            extensions: { code: 'BAD_USER_INPUT' },
          })
        }
        return userForGraphQL(
          getBiService().setUserRole(actorFromContext(context), args.userId, role),
        )
      },
    ),
    biCreateWorkspace: guarded(
      (_parent: unknown, args: { name: string }, context?: BiResolverContext) => {
        const actor = actorFromContext(context)
        const created = getBiService().createWorkspace(actor, args.name)
        const found = getBiService()
          .listWorkspaces(actor)
          .find((workspace) => workspace.id === created.id)
        return workspaceForGraphQL(found ?? { ...created, userCount: 0, dashboardCount: 0 })
      },
    ),
    biCreateAlertRule: guarded(
      (_parent: unknown, args: { input: GqlAlertRuleInput }, context?: BiResolverContext) =>
        alertRuleForGraphQL(
          getBiService().createAlertRule(
            actorFromContext(context),
            alertInputFromGraphQL(args.input),
          ),
        ),
    ),
    biUpdateAlertRule: guarded(
      (
        _parent: unknown,
        args: { id: string; input: GqlAlertRuleInput },
        context?: BiResolverContext,
      ) =>
        alertRuleForGraphQL(
          getBiService().updateAlertRule(
            actorFromContext(context),
            args.id,
            alertInputFromGraphQL(args.input),
          ),
        ),
    ),
    biDeleteAlertRule: guarded(
      (_parent: unknown, args: { id: string }, context?: BiResolverContext) =>
        getBiService().deleteAlertRule(actorFromContext(context), args.id),
    ),
  },
}
