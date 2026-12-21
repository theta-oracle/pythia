import { gql } from 'graphql-tag'

/**
 * Схема подграфы `bi` (ADR-021, B0): каталог metrics-as-code, структурный
 * запрос `biQuery` и вопрос словами `biAsk`. Публичные `oracle*` не меняются.
 */
export const biTypeDefs = gql`
  type Query {
    "Каталог BI: источники, показатели, измерения и их версии."
    biCatalog: BiCatalog!
    "Структурный BI-запрос: показатель × период × фильтры × разрез → число или отказ."
    biQuery(input: BiQueryInput!): BiAnswer!
    "Вопрос словами по реестру BI; детерминированный разбор без LLM."
    biAsk(question: String!): BiAsking!
    "Пульс показателей: значение за период, изменение к предыдущему и краткая сводка."
    biPulse(period: BiPeriodInput): [BiPulseCard!]!
    "Дашборды рабочего пространства текущего пользователя."
    biDashboards: [BiDashboard!]!
    "Дашборд по идентификатору (в пределах рабочего пространства)."
    biDashboard(id: ID!): BiDashboard
    "Готовые сценарии дашбордов по отраслям и странам на текущем реестре показателей."
    biScenarios: [BiScenario!]!
    "Детальные строки под рамкой — drill-down до исходных записей (read-only, лимит строк)."
    biDrill(input: BiQueryInput!, limit: Int = 50): BiDrillResult!
    "Журнал действий BI (владелец), от новых к старым."
    biAudit(limit: Int = 50): [BiAuditEntry!]!
    "Ad-hoc SQL только на чтение (аналитик/владелец, если BI_ADHOC_SQL=1)."
    biSql(sql: String!, sourceId: String, limit: Int = 100): BiSqlResult!
    "Состояние входа: нужна ли аутентификация и кто текущий пользователь."
    biAuthState: BiAuthState!
    "Рабочие пространства (владелец)."
    biWorkspaces: [BiWorkspace!]!
    "Пользователи рабочего пространства (владелец); workspaceId по умолчанию — своё пространство."
    biUsers(workspaceId: ID): [BiUser!]!
    "Правила алертов по целям текущего пространства."
    biAlertRules: [BiAlertRule!]!
    "Состояние включённых алертов: прогресс к цели и признак срабатывания."
    biAlertStatuses: [BiAlertStatus!]!
    "Дайджест сработавших алертов: текст для отправки и список срабатываний."
    biAlertDigest: BiAlertDigest!
    "Журнал доставок дайджеста алертов (последние записи)."
    biAlertDeliveries(limit: Int = 20): [BiAlertDelivery!]!
  }

  type Mutation {
    "Создать дашборд (владелец/аналитик)."
    biCreateDashboard(input: BiDashboardInput!): BiDashboard!
    "Обновить дашборд (владелец/аналитик)."
    biUpdateDashboard(id: ID!, input: BiDashboardInput!): BiDashboard!
    "Удалить дашборд (владелец/аналитик)."
    biDeleteDashboard(id: ID!): Boolean!
    "Создать дашборд из готового сценария (владелец/аналитик)."
    biCreateDashboardFromScenario(scenarioId: ID!): BiDashboard!
    "Вход по логину и паролю; возвращает токен сессии."
    biLogin(login: String!, password: String!): BiLoginResult!
    "Выход: удалить текущую сессию."
    biLogout: Boolean!
    "Первый запуск: создать владельца, пока пользователей нет."
    biSetupOwner(login: String!, password: String!, name: String!): BiLoginResult!
    "Создать пользователя в рабочем пространстве (владелец; workspaceId по умолчанию — пространство владельца)."
    biCreateUser(
      login: String!
      password: String!
      name: String!
      role: BiRole!
      workspaceId: ID
    ): BiUser!
    "Сменить роль пользователя (владелец)."
    biSetUserRole(userId: ID!, role: BiRole!): BiUser!
    "Создать рабочее пространство (владелец)."
    biCreateWorkspace(name: String!): BiWorkspace!
    "Создать правило алерта (владелец/аналитик)."
    biCreateAlertRule(input: BiAlertRuleInput!): BiAlertRule!
    "Обновить правило алерта (владелец/аналитик)."
    biUpdateAlertRule(id: ID!, input: BiAlertRuleInput!): BiAlertRule!
    "Удалить правило алерта (владелец/аналитик)."
    biDeleteAlertRule(id: ID!): Boolean!
  }

  "Каталог BI-реестра (metrics-as-code)."
  type BiCatalog {
    version: Int!
    name: String!
    description: String
    sources: [BiSourceInfo!]!
    metrics: [BiMetricInfo!]!
    dimensions: [BiDimensionInfo!]!
  }

  "Источник BI-данных (read-only)."
  type BiSourceInfo {
    id: String!
    label: String!
    "csv | sqlite | rest"
    kind: String!
    table: String!
    timeColumn: String!
    freshness: String
  }

  "Показатель BI-реестра."
  type BiMetricInfo {
    id: String!
    label: String!
    description: String!
    owner: String!
    unit: String
    source: String!
    version: Int!
    synonyms: [String!]!
    defaultPeriod: BiPeriod!
    "Измерения, по которым можно фильтровать и строить разрез."
    dimensions: [String!]!
    freshness: String
    "Цель показателя для карточки metrics store; null — не задана."
    goal: BiGoal
    "Показатель проверен владельцем и допущен к использованию."
    certified: Boolean!
    "История версий показателя: что изменилось и когда."
    history: [BiMetricHistoryEntry!]!
  }

  "Запись истории версии показателя."
  type BiMetricHistoryEntry {
    version: Int!
    date: String!
    note: String!
  }

  "Цель показателя: направление и целевое значение."
  type BiGoal {
    target: Float!
    "up | down"
    direction: String!
  }

  "Измерение BI-источника."
  type BiDimensionInfo {
    id: String!
    label: String!
    source: String!
    synonyms: [String!]!
    values: [BiDimensionValue!]!
  }

  "Значение измерения."
  type BiDimensionValue {
    value: String!
    label: String!
    synonyms: [String!]!
  }

  enum BiPeriodKind {
    TODAY
    YESTERDAY
    LAST_DAYS
    MONTH
    YEAR
  }

  "Период BI-запроса."
  input BiPeriodInput {
    kind: BiPeriodKind!
    "Для LAST_DAYS: 1..3650."
    days: Int
    "Для MONTH и YEAR."
    year: Int
    "Для MONTH: 1..12."
    month: Int
  }

  "Период в ответе/рамке."
  type BiPeriod {
    kind: BiPeriodKind!
    days: Int
    year: Int
    month: Int
  }

  "Фильтр по измерению."
  input BiFilterInput {
    dimension: String!
    "Канонические значения измерения; пустой список недопустим."
    values: [String!]!
  }

  "Применённый фильтр в рамке."
  type BiAppliedFilter {
    dimension: String!
    values: [String!]!
  }

  enum BiAction {
    VALUE
    CHANGE
  }

  enum BiRankOrder {
    DESC
    ASC
  }

  "Структурный BI-запрос."
  input BiQueryInput {
    metric: String!
    period: BiPeriodInput
    filters: [BiFilterInput!]
    "Измерение для среза/рейтинга; null — одно число."
    groupBy: String
    "Для среза: 1..50, по умолчанию 5."
    limit: Int
    action: BiAction
    order: BiRankOrder
  }

  "Рамка, понятая по запросу."
  type BiFrame {
    metric: String!
    period: BiPeriod!
    filters: [BiAppliedFilter!]!
    groupBy: String
    action: BiAction!
  }

  enum BiOutcome {
    ANSWER
    REFUSE
  }

  enum BiAnswerStatus {
    ANSWER
    UNKNOWN
  }

  "Происхождение ответа: SQL, параметры, линейка, свежесть, владелец."
  type BiProvenance {
    "SQL с ?-плейсхолдерами; для CHANGE — два запроса через «; »."
    sql: String!
    "Значения bind-параметров по порядку."
    params: [String!]!
    "Цепочка: реестр → источник → таблица → метрика."
    lineage: [String!]!
    freshness: String
    owner: String!
  }

  "Строка среза/рейтинга."
  type BiAnswerItem {
    label: String!
    "Форматированное значение с единицей."
    value: String!
    rawValue: Float!
  }

  "Ответ BI-ядра."
  type BiAnswer {
    status: BiAnswerStatus!
    "Форматированное значение с единицей; для среза — лучшее значение."
    value: String
    rawValue: Float
    unit: String
    label: String!
    detail: String!
    meta: String!
    "Причина честного отказа; null — есть ответ."
    reason: String
    items: [BiAnswerItem!]!
    provenance: BiProvenance!
  }

  "Итог вопроса словами."
  type BiAsking {
    outcome: BiOutcome!
    "Что понято: показатель, фильтры, период, действие/разрез."
    understood: [String!]!
    answer: BiAnswer
    reason: String
    frame: BiFrame
  }

  "Карточка пульса показателя (metrics store B1)."
  type BiPulseCard {
    metric: String!
    label: String!
    value: String
    rawValue: Float
    unit: String
    changePct: Float
    "up | down | flat; null — изменения нет или данных мало."
    direction: String
    "Краткая детерминированная сводка по показателю."
    summary: String!
    periodLabel: String!
    goal: BiGoal
    "Прогресс к цели, %; null — цели нет."
    goalProgressPct: Float
    status: BiAnswerStatus!
    reason: String
  }

  enum BiRole {
    OWNER
    ANALYST
    VIEWER
  }

  enum BiWidgetKind {
    KPI
    BAR
    LINE
    PIE
    TABLE
  }

  enum BiWidgetSize {
    HALF
    FULL
  }

  "Пользователь BI-контура."
  type BiUser {
    id: ID!
    workspaceId: ID!
    login: String!
    name: String!
    role: BiRole!
  }

  "Рабочее пространство BI."
  type BiWorkspace {
    id: ID!
    name: String!
    createdAt: String!
    userCount: Int!
    dashboardCount: Int!
  }

  "Состояние входа и режима BI-контура."
  type BiAuthState {
    "Есть ли пользователи: true — нужен вход; false — локальный режим владельца."
    authRequired: Boolean!
    "Текущий пользователь; null — вход не выполнен."
    currentUser: BiUser
    "Можно ли создать первого владельца (пользователей ещё нет)."
    canSetupOwner: Boolean!
    "Включена ли SQL-консоль (BI_ADHOC_SQL=1)."
    adhocSqlEnabled: Boolean!
  }

  "Итог входа/создания владельца."
  type BiLoginResult {
    token: String!
    user: BiUser!
  }

  "Вход для сохранения дашборда."
  input BiDashboardInput {
    title: String!
    description: String
    "Глобальные фильтры дашборда (применяются к виджетам, где измерение доступно)."
    filters: [BiFilterInput!]
    widgets: [BiWidgetInput!]!
  }

  "Виджет дашборда на входе."
  input BiWidgetInput {
    id: ID
    title: String!
    kind: BiWidgetKind!
    query: BiQueryInput!
    size: BiWidgetSize = HALF
  }

  "Виджет дашборда."
  type BiWidget {
    id: ID!
    title: String!
    kind: BiWidgetKind!
    query: BiQuerySpec!
    size: BiWidgetSize!
  }

  "Сохранённый семантический запрос виджета."
  type BiQuerySpec {
    metric: String!
    period: BiPeriod!
    filters: [BiAppliedFilter!]!
    groupBy: String
    limit: Int!
    action: BiAction!
    order: BiRankOrder!
  }

  "Дашборд BI-контура."
  type BiDashboard {
    id: ID!
    workspaceId: ID!
    title: String!
    description: String
    filters: [BiAppliedFilter!]!
    widgets: [BiWidget!]!
    createdAt: String!
    updatedAt: String!
  }

  "Область готового сценария BI: отрасль, страна или регион/группа стран."
  enum BiScenarioScope {
    "Отраслевой сценарий (продажи, финансы, клиенты, ассортимент)."
    INDUSTRY
    "Сценарий по странам и доходным группам."
    COUNTRY
    "Сценарий по региону или группе стран (столицы, Европа)."
    REGION
  }

  "Готовый сценарий дашборда: семантические виджеты и глобальные фильтры без SQL."
  type BiScenario {
    id: ID!
    title: String!
    description: String!
    scope: BiScenarioScope!
    "Тема сценария: «Продажи», «Энергетика», «Европа»."
    category: String!
    filters: [BiAppliedFilter!]!
    widgets: [BiWidget!]!
    widgetCount: Int!
  }

  "Правило алерта по прогрессу к цели."
  type BiAlertRule {
    id: ID!
    workspaceId: ID!
    metric: String!
    thresholdPct: Int!
    enabled: Boolean!
    createdAt: String!
    updatedAt: String!
  }

  input BiAlertRuleInput {
    metric: String!
    thresholdPct: Int!
    enabled: Boolean = true
  }

  "Состояние алерта: правило, подпись показателя, прогресс и срабатывание."
  type BiAlertStatus {
    rule: BiAlertRule!
    label: String!
    progressPct: Float
    triggered: Boolean!
  }

  "Дайджест сработавших алертов."
  type BiAlertDigest {
    text: String!
    triggeredCount: Int!
    checkedAt: String!
    items: [BiAlertStatus!]!
  }

  "Запись о доставке дайджеста алертов."
  type BiAlertDelivery {
    id: ID!
    workspaceId: ID!
    channel: String!
    status: String!
    detail: String
    triggeredCount: Int!
    createdAt: String!
  }

  "Колонка детальной выгрузки."
  type BiDrillColumn {
    id: String!
    label: String!
  }

  "Drill-down: исходные строки под рамкой запроса."
  type BiDrillResult {
    status: BiAnswerStatus!
    columns: [BiDrillColumn!]!
    rows: [[String!]!]!
    total: Int!
    truncated: Boolean!
    reason: String
    provenance: BiProvenance!
    meta: String!
  }

  "Результат ad-hoc SQL (read-only)."
  type BiSqlResult {
    status: BiAnswerStatus!
    columns: [String!]!
    rows: [[String!]!]!
    rowCount: Int!
    truncated: Boolean!
    reason: String
    ms: Int!
    sql: String!
  }

  "Строка журнала аудита BI."
  type BiAuditEntry {
    id: ID!
    createdAt: String!
    login: String
    role: String
    action: String!
    metric: String
    question: String
    sql: String
    status: String
    rowCount: Int
    ms: Int
    detail: String
  }
`
