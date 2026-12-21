import { gql, type TypedDocumentNode } from '@apollo/client'

/**
 * Документы и типы подграфы `bi` (B1–B2): каталог показателей, структурный
 * запрос, пульс, дашборды, детализация, SQL-консоль, аудит и вход.
 * Поля и перечисления — строго по apps/server/src/domains/bi/schema.ts.
 * Токен сессии хранится в localStorage под ключом `pythia.bi.token`
 * (заголовок Authorization собирает apollo.ts).
 */

// ---------- Перечисления ----------

export type BiPeriodKind = 'TODAY' | 'YESTERDAY' | 'LAST_DAYS' | 'MONTH' | 'YEAR'
export type BiAction = 'VALUE' | 'CHANGE'
export type BiRankOrder = 'DESC' | 'ASC'
export type BiAnswerStatus = 'ANSWER' | 'UNKNOWN'
export type BiOutcome = 'ANSWER' | 'REFUSE'
export type BiRole = 'OWNER' | 'ANALYST' | 'VIEWER'
export type BiWidgetKind = 'KPI' | 'BAR' | 'LINE' | 'PIE' | 'TABLE'
export type BiWidgetSize = 'HALF' | 'FULL'

// ---------- Период и фильтры ----------

export interface BiPeriodInput {
  kind: BiPeriodKind
  days?: number | null
  year?: number | null
  month?: number | null
}

export interface BiPeriod {
  kind: BiPeriodKind
  days: number | null
  year: number | null
  month: number | null
}

export interface BiFilterInput {
  dimension: string
  values: string[]
}

export type BiAppliedFilter = BiFilterInput

// ---------- Каталог ----------

export interface BiGoal {
  target: number
  direction: string
}

export interface BiSourceInfo {
  id: string
  label: string
  kind: string
  table: string
  timeColumn: string
  freshness: string | null
}

export interface BiMetricHistoryEntry {
  version: number
  date: string
  note: string
}

export interface BiMetricInfo {
  id: string
  label: string
  description: string
  owner: string
  unit: string | null
  source: string
  version: number
  synonyms: string[]
  defaultPeriod: BiPeriod
  dimensions: string[]
  freshness: string | null
  goal: BiGoal | null
  certified: boolean
  history: BiMetricHistoryEntry[]
}

export interface BiDimensionValue {
  value: string
  label: string
}

export interface BiDimensionInfo {
  id: string
  label: string
  source: string
  synonyms: string[]
  values: BiDimensionValue[]
}

export interface BiCatalog {
  version: number
  name: string
  description: string | null
  sources: BiSourceInfo[]
  metrics: BiMetricInfo[]
  dimensions: BiDimensionInfo[]
}

// ---------- Запрос и ответ ----------

export interface BiQueryInput {
  metric: string
  period?: BiPeriodInput | null
  filters?: BiFilterInput[] | null
  groupBy?: string | null
  limit?: number | null
  action?: BiAction | null
  order?: BiRankOrder | null
}

export interface BiQuerySpec {
  metric: string
  period: BiPeriod
  filters: BiAppliedFilter[]
  groupBy: string | null
  limit: number
  action: BiAction
  order: BiRankOrder
}

export interface BiProvenance {
  sql: string
  params: string[]
  lineage: string[]
  freshness: string | null
  owner: string
}

export interface BiAnswerItem {
  label: string
  value: string
  rawValue: number
}

export interface BiAnswer {
  status: BiAnswerStatus
  value: string | null
  rawValue: number | null
  unit: string | null
  label: string
  detail: string
  meta: string
  reason: string | null
  items: BiAnswerItem[]
  provenance: BiProvenance
}

export interface BiFrame {
  metric: string
  period: BiPeriod
  filters: BiAppliedFilter[]
  groupBy: string | null
  action: BiAction
}

export interface BiAsking {
  outcome: BiOutcome
  understood: string[]
  answer: BiAnswer | null
  reason: string | null
  frame: BiFrame | null
}

export interface BiPulseCard {
  metric: string
  label: string
  value: string | null
  rawValue: number | null
  unit: string | null
  changePct: number | null
  direction: string | null
  summary: string
  periodLabel: string
  goal: BiGoal | null
  goalProgressPct: number | null
  status: BiAnswerStatus
  reason: string | null
}

// ---------- Пользователи и вход ----------

export interface BiUser {
  id: string
  workspaceId: string
  login: string
  name: string
  role: BiRole
}

export interface BiWorkspace {
  id: string
  name: string
  createdAt: string
  userCount: number
  dashboardCount: number
}

export interface BiAuthState {
  authRequired: boolean
  currentUser: BiUser | null
  canSetupOwner: boolean
  adhocSqlEnabled: boolean
}

export interface BiLoginResult {
  token: string
  user: BiUser
}

// ---------- Дашборды ----------

export interface BiWidgetInput {
  id?: string | null
  title: string
  kind: BiWidgetKind
  query: BiQueryInput
  size?: BiWidgetSize | null
}

export interface BiDashboardInput {
  title: string
  description?: string | null
  filters?: BiFilterInput[] | null
  widgets: BiWidgetInput[]
}

export interface BiWidget {
  id: string
  title: string
  kind: BiWidgetKind
  query: BiQuerySpec
  size: BiWidgetSize
}

export interface BiDashboard {
  id: string
  workspaceId: string
  title: string
  description: string | null
  filters: BiAppliedFilter[]
  widgets: BiWidget[]
  createdAt: string
  updatedAt: string
}

export type BiScenarioScope = 'INDUSTRY' | 'COUNTRY' | 'REGION'

export interface BiScenario {
  id: string
  title: string
  description: string
  scope: BiScenarioScope
  category: string
  filters: BiAppliedFilter[]
  widgets: BiWidget[]
  widgetCount: number
}

// ---------- Детализация, SQL, аудит ----------

export interface BiDrillColumn {
  id: string
  label: string
}

export interface BiDrillResult {
  status: BiAnswerStatus
  columns: BiDrillColumn[]
  rows: string[][]
  total: number
  truncated: boolean
  reason: string | null
  provenance: BiProvenance
  meta: string
}

export interface BiSqlResult {
  status: BiAnswerStatus
  columns: string[]
  rows: string[][]
  rowCount: number
  truncated: boolean
  reason: string | null
  ms: number
  sql: string
}

export interface BiAuditEntry {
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
}

// ---------- Фрагменты ----------

const PERIOD_FIELDS = /* GraphQL */ `
  fragment BiPeriodFields on BiPeriod {
    kind
    days
    year
    month
  }
`

const PROVENANCE_FIELDS = /* GraphQL */ `
  fragment BiProvenanceFields on BiProvenance {
    sql
    params
    lineage
    freshness
    owner
  }
`

const ANSWER_FIELDS = /* GraphQL */ `
  fragment BiAnswerFields on BiAnswer {
    status
    value
    rawValue
    unit
    label
    detail
    meta
    reason
    items {
      label
      value
      rawValue
    }
    provenance {
      ...BiProvenanceFields
    }
  }
`

const FRAME_FIELDS = /* GraphQL */ `
  fragment BiFrameFields on BiFrame {
    metric
    period {
      ...BiPeriodFields
    }
    filters {
      dimension
      values
    }
    groupBy
    action
  }
`

const USER_FIELDS = /* GraphQL */ `
  fragment BiUserFields on BiUser {
    id
    workspaceId
    login
    name
    role
  }
`

const WIDGET_FIELDS = /* GraphQL */ `
  fragment BiWidgetFields on BiWidget {
    id
    title
    kind
    query {
      metric
      period {
        kind
        days
        year
        month
      }
      filters {
        dimension
        values
      }
      groupBy
      limit
      action
      order
    }
    size
  }
`

const DASHBOARD_FIELDS = /* GraphQL */ `
  fragment BiDashboardFields on BiDashboard {
    id
    workspaceId
    title
    description
    filters {
      dimension
      values
    }
    widgets {
      ...BiWidgetFields
    }
    createdAt
    updatedAt
  }
`

const SCENARIO_FIELDS = /* GraphQL */ `
  fragment BiScenarioFields on BiScenario {
    id
    title
    description
    scope
    category
    filters {
      dimension
      values
    }
    widgets {
      ...BiWidgetFields
    }
    widgetCount
  }
`

// ---------- Запросы ----------

export interface BiCatalogData {
  biCatalog: BiCatalog
}

export const BI_CATALOG_QUERY: TypedDocumentNode<BiCatalogData> = gql`
  query BiCatalog {
    biCatalog {
      version
      name
      description
      sources {
        id
        label
        kind
        table
        timeColumn
        freshness
      }
      metrics {
        id
        label
        description
        owner
        unit
        source
        version
        synonyms
        defaultPeriod {
          kind
          days
          year
          month
        }
        dimensions
        freshness
        goal {
          target
          direction
        }
        certified
        history {
          version
          date
          note
        }
      }
      dimensions {
        id
        label
        source
        synonyms
        values {
          value
          label
        }
      }
    }
  }
`

export interface BiAskData {
  biAsk: BiAsking
}

export interface BiAskVariables {
  question: string
}

export const BI_ASK_QUERY: TypedDocumentNode<BiAskData, BiAskVariables> = gql`
  ${PROVENANCE_FIELDS}
  ${ANSWER_FIELDS}
  ${FRAME_FIELDS}
  ${PERIOD_FIELDS}
  query BiAsk($question: String!) {
    biAsk(question: $question) {
      outcome
      understood
      reason
      answer {
        ...BiAnswerFields
      }
      frame {
        ...BiFrameFields
      }
    }
  }
`

export interface BiQueryData {
  biQuery: BiAnswer
}

export interface BiQueryVariables {
  input: BiQueryInput
}

export const BI_QUERY_QUERY: TypedDocumentNode<BiQueryData, BiQueryVariables> = gql`
  ${PROVENANCE_FIELDS}
  ${ANSWER_FIELDS}
  query BiQuery($input: BiQueryInput!) {
    biQuery(input: $input) {
      ...BiAnswerFields
    }
  }
`

export interface BiPulseData {
  biPulse: BiPulseCard[]
}

export interface BiPulseVariables {
  period?: BiPeriodInput | null
}

export const BI_PULSE_QUERY: TypedDocumentNode<BiPulseData, BiPulseVariables> = gql`
  query BiPulse($period: BiPeriodInput) {
    biPulse(period: $period) {
      metric
      label
      value
      rawValue
      unit
      changePct
      direction
      summary
      periodLabel
      goal {
        target
        direction
      }
      goalProgressPct
      status
      reason
    }
  }
`

export interface BiDashboardsData {
  biDashboards: BiDashboard[]
}

export interface BiAlertRule {
  id: string
  workspaceId: string
  metric: string
  thresholdPct: number
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export interface BiAlertRuleInput {
  metric: string
  thresholdPct: number
  enabled: boolean
}

export interface BiAlertStatus {
  rule: BiAlertRule
  label: string
  progressPct: number | null
  triggered: boolean
}

export interface BiAlertDigest {
  text: string
  triggeredCount: number
  checkedAt: string
  items: BiAlertStatus[]
}

export interface BiAlertDigestData {
  biAlertDigest: BiAlertDigest
}

export interface BiAlertDelivery {
  id: string
  workspaceId: string
  channel: string
  status: string
  detail: string | null
  triggeredCount: number
  createdAt: string
}

export interface BiAlertDeliveriesData {
  biAlertDeliveries: BiAlertDelivery[]
}

export interface BiAlertRulesData {
  biAlertRules: BiAlertRule[]
}

export interface BiAlertStatusesData {
  biAlertStatuses: BiAlertStatus[]
}

export interface BiCreateAlertRuleData {
  biCreateAlertRule: BiAlertRule
}

export interface BiCreateAlertRuleVariables {
  input: BiAlertRuleInput
}

export interface BiUpdateAlertRuleData {
  biUpdateAlertRule: BiAlertRule
}

export interface BiUpdateAlertRuleVariables {
  id: string
  input: BiAlertRuleInput
}

export interface BiDeleteAlertRuleData {
  biDeleteAlertRule: boolean
}

export interface BiDeleteAlertRuleVariables {
  id: string
}

export const BI_ALERT_RULES_QUERY: TypedDocumentNode<BiAlertRulesData> = gql`
  query BiAlertRules {
    biAlertRules {
      id
      workspaceId
      metric
      thresholdPct
      enabled
      createdAt
      updatedAt
    }
  }
`

export const BI_ALERT_STATUSES_QUERY: TypedDocumentNode<BiAlertStatusesData> = gql`
  query BiAlertStatuses {
    biAlertStatuses {
      rule {
        id
        workspaceId
        metric
        thresholdPct
        enabled
        createdAt
        updatedAt
      }
      label
      progressPct
      triggered
    }
  }
`

export const BI_ALERT_DIGEST_QUERY: TypedDocumentNode<BiAlertDigestData> = gql`
  query BiAlertDigest {
    biAlertDigest {
      text
      triggeredCount
      checkedAt
      items {
        rule {
          id
          metric
          thresholdPct
          enabled
        }
        label
        progressPct
        triggered
      }
    }
  }
`

export const BI_ALERT_DELIVERIES_QUERY: TypedDocumentNode<BiAlertDeliveriesData> = gql`
  query BiAlertDeliveries {
    biAlertDeliveries(limit: 5) {
      id
      channel
      status
      detail
      triggeredCount
      createdAt
    }
  }
`

export const BI_CREATE_ALERT_RULE_MUTATION: TypedDocumentNode<
  BiCreateAlertRuleData,
  BiCreateAlertRuleVariables
> = gql`
  mutation BiCreateAlertRule($input: BiAlertRuleInput!) {
    biCreateAlertRule(input: $input) {
      id
      workspaceId
      metric
      thresholdPct
      enabled
      createdAt
      updatedAt
    }
  }
`

export const BI_UPDATE_ALERT_RULE_MUTATION: TypedDocumentNode<
  BiUpdateAlertRuleData,
  BiUpdateAlertRuleVariables
> = gql`
  mutation BiUpdateAlertRule($id: ID!, $input: BiAlertRuleInput!) {
    biUpdateAlertRule(id: $id, input: $input) {
      id
      workspaceId
      metric
      thresholdPct
      enabled
      createdAt
      updatedAt
    }
  }
`

export const BI_DELETE_ALERT_RULE_MUTATION: TypedDocumentNode<
  BiDeleteAlertRuleData,
  BiDeleteAlertRuleVariables
> = gql`
  mutation BiDeleteAlertRule($id: ID!) {
    biDeleteAlertRule(id: $id)
  }
`

export const BI_DASHBOARDS_QUERY: TypedDocumentNode<BiDashboardsData> = gql`
  ${WIDGET_FIELDS}
  ${DASHBOARD_FIELDS}
  query BiDashboards {
    biDashboards {
      ...BiDashboardFields
    }
  }
`

export interface BiDashboardData {
  biDashboard: BiDashboard | null
}

export interface BiDashboardVariables {
  id: string
}

export const BI_DASHBOARD_QUERY: TypedDocumentNode<BiDashboardData, BiDashboardVariables> = gql`
  ${WIDGET_FIELDS}
  ${DASHBOARD_FIELDS}
  query BiDashboard($id: ID!) {
    biDashboard(id: $id) {
      ...BiDashboardFields
    }
  }
`

export interface BiScenariosData {
  biScenarios: BiScenario[]
}

export const BI_SCENARIOS_QUERY: TypedDocumentNode<BiScenariosData> = gql`
  ${WIDGET_FIELDS}
  ${SCENARIO_FIELDS}
  query BiScenarios {
    biScenarios {
      ...BiScenarioFields
    }
  }
`

export interface BiDrillData {
  biDrill: BiDrillResult
}

export interface BiDrillVariables {
  input: BiQueryInput
  limit?: number | null
}

export const BI_DRILL_QUERY: TypedDocumentNode<BiDrillData, BiDrillVariables> = gql`
  ${PROVENANCE_FIELDS}
  query BiDrill($input: BiQueryInput!, $limit: Int) {
    biDrill(input: $input, limit: $limit) {
      status
      columns {
        id
        label
      }
      rows
      total
      truncated
      reason
      provenance {
        ...BiProvenanceFields
      }
      meta
    }
  }
`

export interface BiSqlData {
  biSql: BiSqlResult
}

export interface BiSqlVariables {
  sql: string
  sourceId?: string | null
  limit?: number | null
}

export const BI_SQL_QUERY: TypedDocumentNode<BiSqlData, BiSqlVariables> = gql`
  query BiSql($sql: String!, $sourceId: String, $limit: Int) {
    biSql(sql: $sql, sourceId: $sourceId, limit: $limit) {
      status
      columns
      rows
      rowCount
      truncated
      reason
      ms
      sql
    }
  }
`

export interface BiAuditData {
  biAudit: BiAuditEntry[]
}

export interface BiAuditVariables {
  limit?: number | null
}

export const BI_AUDIT_QUERY: TypedDocumentNode<BiAuditData, BiAuditVariables> = gql`
  query BiAudit($limit: Int) {
    biAudit(limit: $limit) {
      id
      createdAt
      login
      role
      action
      metric
      question
      sql
      status
      rowCount
      ms
      detail
    }
  }
`

export interface BiAuthStateData {
  biAuthState: BiAuthState
}

export const BI_AUTH_STATE_QUERY: TypedDocumentNode<BiAuthStateData> = gql`
  ${USER_FIELDS}
  query BiAuthState {
    biAuthState {
      authRequired
      currentUser {
        ...BiUserFields
      }
      canSetupOwner
      adhocSqlEnabled
    }
  }
`

export interface BiUsersData {
  biUsers: BiUser[]
}

export interface BiUsersVariables {
  workspaceId?: string | null
}

export const BI_USERS_QUERY: TypedDocumentNode<BiUsersData, BiUsersVariables> = gql`
  ${USER_FIELDS}
  query BiUsers($workspaceId: ID) {
    biUsers(workspaceId: $workspaceId) {
      ...BiUserFields
    }
  }
`

export interface BiWorkspacesData {
  biWorkspaces: BiWorkspace[]
}

export const BI_WORKSPACES_QUERY: TypedDocumentNode<BiWorkspacesData> = gql`
  query BiWorkspaces {
    biWorkspaces {
      id
      name
      createdAt
      userCount
      dashboardCount
    }
  }
`

// ---------- Мутации ----------

export interface BiLoginData {
  biLogin: BiLoginResult
}

export interface BiLoginVariables {
  login: string
  password: string
}

export const BI_LOGIN_MUTATION: TypedDocumentNode<BiLoginData, BiLoginVariables> = gql`
  ${USER_FIELDS}
  mutation BiLogin($login: String!, $password: String!) {
    biLogin(login: $login, password: $password) {
      token
      user {
        ...BiUserFields
      }
    }
  }
`

export interface BiSetupOwnerData {
  biSetupOwner: BiLoginResult
}

export interface BiSetupOwnerVariables {
  login: string
  password: string
  name: string
}

export const BI_SETUP_OWNER_MUTATION: TypedDocumentNode<BiSetupOwnerData, BiSetupOwnerVariables> =
  gql`
    ${USER_FIELDS}
    mutation BiSetupOwner($login: String!, $password: String!, $name: String!) {
      biSetupOwner(login: $login, password: $password, name: $name) {
        token
        user {
          ...BiUserFields
        }
      }
    }
  `

export interface BiLogoutData {
  biLogout: boolean
}

export const BI_LOGOUT_MUTATION: TypedDocumentNode<BiLogoutData> = gql`
  mutation BiLogout {
    biLogout
  }
`

export interface BiCreateDashboardData {
  biCreateDashboard: BiDashboard
}

export interface BiCreateDashboardVariables {
  input: BiDashboardInput
}

export const BI_CREATE_DASHBOARD_MUTATION: TypedDocumentNode<
  BiCreateDashboardData,
  BiCreateDashboardVariables
> = gql`
  ${WIDGET_FIELDS}
  ${DASHBOARD_FIELDS}
  mutation BiCreateDashboard($input: BiDashboardInput!) {
    biCreateDashboard(input: $input) {
      ...BiDashboardFields
    }
  }
`

export interface BiUpdateDashboardData {
  biUpdateDashboard: BiDashboard
}

export interface BiUpdateDashboardVariables {
  id: string
  input: BiDashboardInput
}

export const BI_UPDATE_DASHBOARD_MUTATION: TypedDocumentNode<
  BiUpdateDashboardData,
  BiUpdateDashboardVariables
> = gql`
  ${WIDGET_FIELDS}
  ${DASHBOARD_FIELDS}
  mutation BiUpdateDashboard($id: ID!, $input: BiDashboardInput!) {
    biUpdateDashboard(id: $id, input: $input) {
      ...BiDashboardFields
    }
  }
`

export interface BiCreateDashboardFromScenarioData {
  biCreateDashboardFromScenario: BiDashboard
}

export interface BiCreateDashboardFromScenarioVariables {
  scenarioId: string
}

export const BI_CREATE_DASHBOARD_FROM_SCENARIO_MUTATION: TypedDocumentNode<
  BiCreateDashboardFromScenarioData,
  BiCreateDashboardFromScenarioVariables
> = gql`
  ${WIDGET_FIELDS}
  ${DASHBOARD_FIELDS}
  mutation BiCreateDashboardFromScenario($scenarioId: ID!) {
    biCreateDashboardFromScenario(scenarioId: $scenarioId) {
      ...BiDashboardFields
    }
  }
`

export interface BiDeleteDashboardData {
  biDeleteDashboard: boolean
}

export interface BiDeleteDashboardVariables {
  id: string
}

export const BI_DELETE_DASHBOARD_MUTATION: TypedDocumentNode<
  BiDeleteDashboardData,
  BiDeleteDashboardVariables
> = gql`
  mutation BiDeleteDashboard($id: ID!) {
    biDeleteDashboard(id: $id)
  }
`

export interface BiCreateUserData {
  biCreateUser: BiUser
}

export interface BiCreateUserVariables {
  login: string
  password: string
  name: string
  role: BiRole
  workspaceId?: string | null
}

export const BI_CREATE_USER_MUTATION: TypedDocumentNode<BiCreateUserData, BiCreateUserVariables> =
  gql`
    ${USER_FIELDS}
    mutation BiCreateUser(
      $login: String!
      $password: String!
      $name: String!
      $role: BiRole!
      $workspaceId: ID
    ) {
      biCreateUser(
        login: $login
        password: $password
        name: $name
        role: $role
        workspaceId: $workspaceId
      ) {
        ...BiUserFields
      }
    }
  `

export interface BiSetUserRoleData {
  biSetUserRole: BiUser
}

export interface BiSetUserRoleVariables {
  userId: string
  role: BiRole
}

export const BI_SET_USER_ROLE_MUTATION: TypedDocumentNode<
  BiSetUserRoleData,
  BiSetUserRoleVariables
> = gql`
  ${USER_FIELDS}
  mutation BiSetUserRole($userId: ID!, $role: BiRole!) {
    biSetUserRole(userId: $userId, role: $role) {
      ...BiUserFields
    }
  }
`

export interface BiCreateWorkspaceData {
  biCreateWorkspace: BiWorkspace
}

export interface BiCreateWorkspaceVariables {
  name: string
}

export const BI_CREATE_WORKSPACE_MUTATION: TypedDocumentNode<
  BiCreateWorkspaceData,
  BiCreateWorkspaceVariables
> = gql`
  mutation BiCreateWorkspace($name: String!) {
    biCreateWorkspace(name: $name) {
      id
      name
      createdAt
      userCount
      dashboardCount
    }
  }
`
