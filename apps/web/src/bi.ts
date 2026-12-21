/**
 * Чистые помощники экрана «Аналитика»: права по ролям, подписи действий и
 * видов, периоды, сборка запроса виджета с глобальными фильтрами, drill-down,
 * черновик дашборда и экспорт. Без React и Apollo — покрыто bi.test.ts.
 */

import { describeError, GENERIC_ERROR_TITLE } from './errors'
import { formatCount, formatNumber, formatPercent } from './format'
import type {
  BiAction,
  BiAlertRule,
  BiAlertStatus,
  BiAppliedFilter,
  BiAuditEntry,
  BiAuthState,
  BiCatalog,
  BiDashboard,
  BiDashboardInput,
  BiDimensionInfo,
  BiDrillResult,
  BiFilterInput,
  BiMetricInfo,
  BiPeriod,
  BiPeriodInput,
  BiPeriodKind,
  BiPulseCard,
  BiQueryInput,
  BiQuerySpec,
  BiRole,
  BiScenario,
  BiScenarioScope,
  BiSqlResult,
  BiWidget,
  BiWidgetInput,
  BiWidgetKind,
  BiWidgetSize,
} from './graphql/bi'

// ---------- Токен сессии ----------

export const BI_TOKEN_KEY = 'pythia.bi.token'

type TokenStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function resolveStorage(storage?: TokenStorage | null): TokenStorage | null {
  if (storage !== undefined) {
    return storage
  }
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function readBiToken(storage?: TokenStorage | null): string | null {
  const store = resolveStorage(storage)
  if (store == null) {
    return null
  }
  try {
    const value = store.getItem(BI_TOKEN_KEY)
    return value != null && value.length > 0 ? value : null
  } catch {
    return null
  }
}

export function writeBiToken(token: string, storage?: TokenStorage | null): void {
  const store = resolveStorage(storage)
  if (store == null) {
    return
  }
  try {
    store.setItem(BI_TOKEN_KEY, token)
  } catch {
    // Приватный режим может запрещать запись — экран просто попросит вход снова.
  }
}

export function clearBiToken(storage?: TokenStorage | null): void {
  const store = resolveStorage(storage)
  if (store == null) {
    return
  }
  try {
    store.removeItem(BI_TOKEN_KEY)
  } catch {
    // Ничего не делаем: хранилища нет — токена тоже.
  }
}

// ---------- Роли и права ----------

export const ROLE_LABELS: Record<string, string> = {
  OWNER: 'Владелец',
  ANALYST: 'Аналитик',
  VIEWER: 'Наблюдатель',
}

/** Роль по-русски: OWNER → «Владелец», пустая — прочерк. */
export function roleLabel(role: string | null | undefined): string {
  if (role == null || role.trim().length === 0) {
    return '—'
  }
  return ROLE_LABELS[role.trim().toUpperCase()] ?? 'Участник'
}

/** Действующая роль: без обязательного входа — локальный владелец. */
export function effectiveRole(auth: Pick<BiAuthState, 'authRequired' | 'currentUser'>): BiRole {
  if (!auth.authRequired) {
    return 'OWNER'
  }
  return auth.currentUser?.role ?? 'VIEWER'
}

/** Владелец и аналитик собирают и сохраняют дашборды; наблюдатель — только смотрит. */
export function canEditRole(role: BiRole): boolean {
  return role === 'OWNER' || role === 'ANALYST'
}

/** SQL-консоль: только владелец/аналитик и только когда она включена на сервере. */
export function canUseSql(role: BiRole, adhocSqlEnabled: boolean): boolean {
  return adhocSqlEnabled && canEditRole(role)
}

/** Журнал действий видит только владелец. */
export function canViewAudit(role: BiRole): boolean {
  return role === 'OWNER'
}

// ---------- Подписи видов и действий ----------

export const WIDGET_KIND_OPTIONS: readonly { id: BiWidgetKind; label: string }[] = [
  { id: 'KPI', label: 'Карточка' },
  { id: 'BAR', label: 'Столбцы' },
  { id: 'LINE', label: 'Линия' },
  { id: 'PIE', label: 'Круговая' },
  { id: 'TABLE', label: 'Таблица' },
]

export const WIDGET_SIZE_OPTIONS: readonly { id: BiWidgetSize; label: string }[] = [
  { id: 'HALF', label: 'Половина' },
  { id: 'FULL', label: 'Во всю ширину' },
]

export const ACTION_OPTIONS: readonly { id: BiAction; label: string }[] = [
  { id: 'VALUE', label: 'Значение' },
  { id: 'CHANGE', label: 'Изменение' },
]

export function widgetKindLabel(kind: BiWidgetKind): string {
  return WIDGET_KIND_OPTIONS.find((option) => option.id === kind)?.label ?? 'Виджет'
}

export function widgetSizeLabel(size: BiWidgetSize): string {
  return WIDGET_SIZE_OPTIONS.find((option) => option.id === size)?.label ?? 'Половина'
}

export function actionLabel(action: BiAction): string {
  return ACTION_OPTIONS.find((option) => option.id === action)?.label ?? 'Значение'
}

export function periodKindLabel(kind: BiPeriodKind): string {
  switch (kind) {
    case 'TODAY':
      return 'Сегодня'
    case 'YESTERDAY':
      return 'Вчера'
    case 'LAST_DAYS':
      return 'Последние дни'
    case 'MONTH':
      return 'Месяц'
    case 'YEAR':
      return 'Год'
    default:
      return 'Период'
  }
}

export function goalDirectionLabel(direction: string | null | undefined): string {
  return direction === 'down' ? 'снижение' : 'рост'
}

// ---------- Журнал действий ----------

const AUDIT_ACTION_LABELS: Record<string, string> = {
  query: 'Запрос',
  ask: 'Вопрос',
  drill: 'Детализация',
  sql: 'SQL',
  login: 'Вход',
  logout: 'Выход',
  setup: 'Создан владелец',
  'dashboard.create': 'Создан дашборд',
  'dashboard.update': 'Изменён дашборд',
  'dashboard.delete': 'Удалён дашборд',
  'user.create': 'Создан пользователь',
  'user.role': 'Смена роли',
  'workspace.create': 'Создано пространство',
  pulse: 'Пульс',
  catalog: 'Каталог',
}

export function auditActionLabel(action: string): string {
  const key = action.trim().toLowerCase()
  return AUDIT_ACTION_LABELS[key] ?? 'Действие'
}

export function auditStatusLabel(status: string | null | undefined): string {
  if (status == null || status.trim().length === 0) {
    return '—'
  }
  switch (status.trim().toUpperCase()) {
    case 'ANSWER':
      return 'есть ответ'
    case 'UNKNOWN':
      return 'нет данных'
    case 'REFUSE':
      return 'отказ'
    case 'OK':
    case 'SUCCESS':
    case 'DONE':
      return 'выполнено'
    case 'ERROR':
    case 'FAILED':
      return 'ошибка'
    case 'DENIED':
    case 'FORBIDDEN':
      return 'отказ в доступе'
    default:
      return '—'
  }
}

/** Строка журнала без SQL: число строк и примечание — «строк: 12 · ок»; пусто — ''. */
export function auditMeta(entry: Pick<BiAuditEntry, 'detail' | 'rowCount'>): string {
  const parts: string[] = []
  if (entry.rowCount != null) {
    parts.push(`строк: ${formatNumber(entry.rowCount)}`)
  }
  if (entry.detail != null && entry.detail.trim().length > 0) {
    parts.push(entry.detail.trim())
  }
  return parts.join(' · ')
}

/** Детали строки журнала: число строк, примечание и SQL — одной строкой. */
export function auditDetails(entry: Pick<BiAuditEntry, 'detail' | 'sql' | 'rowCount'>): string {
  const parts: string[] = []
  const meta = auditMeta(entry)
  if (meta.length > 0) {
    parts.push(meta)
  }
  if (entry.sql != null && entry.sql.trim().length > 0) {
    parts.push(entry.sql.trim())
  }
  return parts.length > 0 ? parts.join(' · ') : '—'
}

export interface AuditSummary {
  total: number
  queries: number
  questions: number
  drills: number
  refusals: number
  errors: number
  denied: number
  maxMs: number | null
}

/** Сводка по загруженным строкам журнала: сколько было запросов, вопросов и сбоев. */
export function auditSummary(entries: readonly BiAuditEntry[]): AuditSummary {
  const summary: AuditSummary = {
    total: entries.length,
    queries: 0,
    questions: 0,
    drills: 0,
    refusals: 0,
    errors: 0,
    denied: 0,
    maxMs: null,
  }
  for (const entry of entries) {
    switch (entry.action.trim().toLowerCase()) {
      case 'query':
      case 'pulse':
      case 'sql':
        summary.queries += 1
        break
      case 'ask':
        summary.questions += 1
        break
      case 'drill':
        summary.drills += 1
        break
      default:
        break
    }
    const status = auditStatusLabel(entry.status)
    if (status === 'отказ') {
      summary.refusals += 1
    } else if (status === 'ошибка') {
      summary.errors += 1
    } else if (status === 'отказ в доступе') {
      summary.denied += 1
    }
    if (entry.ms != null && Number.isFinite(entry.ms)) {
      summary.maxMs = Math.max(summary.maxMs ?? 0, entry.ms)
    }
  }
  return summary
}

// ---------- Периоды ----------

export type PeriodOption =
  'default' | 'TODAY' | 'YESTERDAY' | 'LAST_7' | 'LAST_30' | 'LAST_90' | 'MONTH' | 'YEAR'

export const PERIOD_OPTIONS: readonly { id: PeriodOption; label: string }[] = [
  { id: 'default', label: 'как в виджете' },
  { id: 'TODAY', label: 'Сегодня' },
  { id: 'YESTERDAY', label: 'Вчера' },
  { id: 'LAST_7', label: '7 дней' },
  { id: 'LAST_30', label: '30 дней' },
  { id: 'LAST_90', label: '90 дней' },
  { id: 'MONTH', label: 'Месяц' },
  { id: 'YEAR', label: 'Год' },
]

/**
 * Глобальный период дашборда → вход `BiPeriodInput`. Для «Месяц» и «Год»
 * берётся текущий год и месяц по UTC: период один для всех виджетов и не
 * зависит от часового пояса браузера. «Как в виджете» — null (не переопределяет).
 */
export function periodForOption(
  option: PeriodOption,
  now: Date = new Date(),
): BiPeriodInput | null {
  switch (option) {
    case 'TODAY':
      return { kind: 'TODAY' }
    case 'YESTERDAY':
      return { kind: 'YESTERDAY' }
    case 'LAST_7':
      return { kind: 'LAST_DAYS', days: 7 }
    case 'LAST_30':
      return { kind: 'LAST_DAYS', days: 30 }
    case 'LAST_90':
      return { kind: 'LAST_DAYS', days: 90 }
    case 'MONTH':
      return { kind: 'MONTH', year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 }
    case 'YEAR':
      return { kind: 'YEAR', year: now.getUTCFullYear() }
    case 'default':
    default:
      return null
  }
}

export function periodToInput(period: BiPeriod): BiPeriodInput {
  return {
    kind: period.kind,
    days: period.days,
    year: period.year,
    month: period.month,
  }
}

export function defaultPeriodForMetric(metric: Pick<BiMetricInfo, 'defaultPeriod'>): BiPeriodInput {
  return periodToInput(metric.defaultPeriod)
}

// ---------- Изменение и цель ----------

export function formatChange(changePct: number | null | undefined): string {
  return changePct == null ? '—' : formatPercent(changePct)
}

export function changeArrow(direction: string | null | undefined): string {
  if (direction === 'up') {
    return '↑'
  }
  if (direction === 'down') {
    return '↓'
  }
  if (direction === 'flat') {
    return '→'
  }
  return ''
}

/**
 * Тон изменения: рост хорош по умолчанию; если у показателя цель «снижение»
 * (direction = down), хорошим считается падение.
 */
export function changeTone(
  direction: string | null | undefined,
  goalDirection?: string | null,
): 'ok' | 'danger' | 'muted' {
  if (direction === 'up' || direction === 'down') {
    const good = goalDirection === 'down' ? 'down' : 'up'
    return direction === good ? 'ok' : 'danger'
  }
  return 'muted'
}

/** Слово направления для скринридера (стрелка декоративная). */
export function changeDirectionWord(direction: string | null | undefined): string {
  if (direction === 'up') {
    return 'рост'
  }
  if (direction === 'down') {
    return 'снижение'
  }
  if (direction === 'flat') {
    return 'без изменений'
  }
  return ''
}

/** Цель без слова «Цель:» — для колонок таблиц: «рост до 50 %». */
export function goalTargetShort(
  target: number | null | undefined,
  direction: string | null | undefined,
  unit: string | null | undefined,
): string {
  if (target == null || !Number.isFinite(target)) {
    return ''
  }
  const prefix = direction === 'down' ? 'снижение до' : 'рост до'
  const suffix = unit != null && unit.trim().length > 0 ? ` ${unit.trim()}` : ''
  return `${prefix} ${formatNumber(target)}${suffix}`
}

/** Короткая строка цели для компактной карточки: «Цель: рост до 50 %». */
export function goalTargetLabel(
  target: number | null | undefined,
  direction: string | null | undefined,
  unit: string | null | undefined,
): string {
  const short = goalTargetShort(target, direction, unit)
  return short.length > 0 ? `Цель: ${short}` : ''
}

export type AlertState = 'risk' | 'ok' | 'nodata' | 'off' | 'none'

export interface AlertStateView {
  state: AlertState
  progress: number | null
  label: string
}

/**
 * Состояние оповещения по цели. Риск — прогресс ниже порога включённого
 * правила (признак ставит сервер). Без правила прогресс всё равно показывается
 * из пульса — та же серверная формула, чтобы цель была видна сразу.
 */
export function alertStateFor(
  rule: Pick<BiAlertRule, 'enabled'> | null,
  status: Pick<BiAlertStatus, 'progressPct' | 'triggered'> | null,
  card: Pick<BiPulseCard, 'goalProgressPct'> | null,
): AlertStateView {
  const progress = status?.progressPct ?? card?.goalProgressPct ?? null
  if (rule == null) {
    return { state: 'none', progress, label: 'Нет правила' }
  }
  if (!rule.enabled) {
    return { state: 'off', progress, label: 'Выключено' }
  }
  if (status?.triggered === true) {
    return { state: 'risk', progress, label: 'Риск' }
  }
  if (progress == null) {
    return { state: 'nodata', progress, label: 'Нет данных' }
  }
  return { state: 'ok', progress, label: 'Норма' }
}

export function clampProgress(pct: number | null | undefined): number {
  if (pct == null || !Number.isFinite(pct)) {
    return 0
  }
  return Math.max(0, Math.min(100, pct))
}

// ---------- Каталог: подписи ----------

export function findMetric(
  catalog: Pick<BiCatalog, 'metrics'> | null | undefined,
  id: string | null | undefined,
): BiMetricInfo | null {
  if (catalog == null || id == null) {
    return null
  }
  return catalog.metrics.find((metric) => metric.id === id) ?? null
}

export function metricLabel(
  catalog: Pick<BiCatalog, 'metrics'> | null | undefined,
  id: string | null | undefined,
): string {
  return findMetric(catalog, id)?.label ?? '—'
}

export function metricOptionLabel(metric: Pick<BiMetricInfo, 'label' | 'unit'>): string {
  const unit = metric.unit != null && metric.unit.trim().length > 0 ? metric.unit.trim() : null
  return unit == null ? metric.label : `${metric.label}, ${unit}`
}

export function findDimension(
  catalog: Pick<BiCatalog, 'dimensions'> | null | undefined,
  id: string | null | undefined,
): BiDimensionInfo | null {
  if (catalog == null || id == null) {
    return null
  }
  return catalog.dimensions.find((dimension) => dimension.id === id) ?? null
}

export function dimensionLabel(
  catalog: Pick<BiCatalog, 'dimensions'> | null | undefined,
  id: string | null | undefined,
): string {
  return findDimension(catalog, id)?.label ?? 'Измерение'
}

export function dimensionValueLabel(
  catalog: Pick<BiCatalog, 'dimensions'> | null | undefined,
  dimensionId: string,
  value: string,
): string {
  const dimension = findDimension(catalog, dimensionId)
  const found = dimension?.values.find((entry) => entry.value === value)
  return found?.label ?? value
}

/** Ячейка детализации BI: код измерения (`moscow`) → подпись каталога («Москва»); иначе как есть. */
export function drillCellLabel(
  columnId: string,
  raw: unknown,
  catalog: Pick<BiCatalog, 'dimensions'> | null | undefined,
): string {
  if (raw == null) {
    return ''
  }
  const text = String(raw)
  const dimension = catalog?.dimensions.find((entry) => entry.id === columnId)
  return dimension?.values.find((entry) => entry.value === text)?.label ?? text
}

/** Подпись фильтра для чипа: «Регион: Минск, Варшава». */
export function filterChipLabel(
  filter: BiFilterInput,
  catalog: Pick<BiCatalog, 'dimensions'> | null | undefined,
): string {
  const dimension = findDimension(catalog, filter.dimension)
  const label = dimension?.label ?? 'Измерение'
  const values = filter.values.map((value) => {
    const found = dimension?.values.find((entry) => entry.value === value)
    return found?.label ?? value
  })
  return values.length > 0 ? `${label}: ${values.join(', ')}` : label
}

/** Каноническое значение измерения по подписи (или самому значению). */
export function canonicalValue(
  dimension: Pick<BiDimensionInfo, 'values'> | null | undefined,
  labelOrValue: string,
): string | null {
  if (dimension == null) {
    return null
  }
  const needle = labelOrValue.trim().toLowerCase()
  if (needle.length === 0) {
    return null
  }
  for (const entry of dimension.values) {
    if (
      entry.value.trim().toLowerCase() === needle ||
      entry.label.trim().toLowerCase() === needle
    ) {
      return entry.value
    }
  }
  return null
}

// ---------- Фильтры и запросы ----------

function cloneFilter(filter: BiFilterInput): BiFilterInput {
  return { dimension: filter.dimension, values: [...filter.values] }
}

/**
 * Наложение фильтров: свои фильтры виджета, затем глобальные (только по
 * измерениям, которые поддерживает показатель), затем дополнительные (drill).
 * Один фильтр на измерение: новый заменяет прежний по тому же измерению.
 */
export function mergeFilters(
  base: readonly BiFilterInput[],
  extra: readonly BiFilterInput[],
  allowedDimensions?: readonly string[] | null,
): BiFilterInput[] {
  const result = base.map(cloneFilter)
  for (const filter of extra) {
    if (allowedDimensions != null && !allowedDimensions.includes(filter.dimension)) {
      continue
    }
    const index = result.findIndex((entry) => entry.dimension === filter.dimension)
    if (index >= 0) {
      result[index] = cloneFilter(filter)
    } else {
      result.push(cloneFilter(filter))
    }
  }
  return result
}

export function upsertFilter(
  filters: readonly BiFilterInput[],
  filter: BiFilterInput,
): BiFilterInput[] {
  const result = filters.map(cloneFilter)
  const index = result.findIndex((entry) => entry.dimension === filter.dimension)
  if (index >= 0) {
    result[index] = cloneFilter(filter)
  } else {
    result.push(cloneFilter(filter))
  }
  return result
}

export function removeFilter(
  filters: readonly BiFilterInput[],
  dimension: string,
): BiFilterInput[] {
  return filters.filter((entry) => entry.dimension !== dimension).map(cloneFilter)
}

export interface MergeQueryOptions {
  /** Глобальный период дашборда; null — период из самого виджета. */
  period?: BiPeriodInput | null
  /** Глобальные фильтры дашборда пользователя. */
  globalFilters?: readonly BiFilterInput[]
  /** Показатель из каталога: по его dimensions отбираются применимые фильтры. */
  metric?: Pick<BiMetricInfo, 'dimensions'> | null
  /** Дополнительные фильтры (например, сужение drill-down). */
  extraFilters?: readonly BiFilterInput[]
}

/** Запрос виджета + глобальный период + применимые глобальные фильтры. */
export function mergeQuery(spec: BiQuerySpec, options: MergeQueryOptions = {}): BiQueryInput {
  const allowed = options.metric != null ? options.metric.dimensions : null
  let filters = mergeFilters(spec.filters, options.globalFilters ?? [], allowed)
  if (options.extraFilters != null && options.extraFilters.length > 0) {
    filters = mergeFilters(filters, options.extraFilters, null)
  }
  return {
    metric: spec.metric,
    period: options.period ?? periodToInput(spec.period),
    filters,
    groupBy: spec.groupBy ?? null,
    limit: spec.limit,
    action: spec.action,
    order: spec.order,
  }
}

export interface DrillOptions {
  period?: BiPeriodInput | null
  globalFilters?: readonly BiFilterInput[]
  metric?: Pick<BiMetricInfo, 'dimensions'> | null
  /** Измерение среза: по его values ищем каноническое значение по подписи. */
  dimension?: Pick<BiDimensionInfo, 'values'> | null
  /** Подпись нажатой строки среза; null — строки под всей рамкой виджета. */
  clickedLabel?: string | null
}

export interface DrillPlan {
  input: BiQueryInput
  /** Сужение по значению среза удалось применить. */
  narrowed: boolean
  extraFilter: BiFilterInput | null
}

/**
 * Вход `biDrill`: запрос виджета + глобальные фильтры; при клике по строке
 * среза добавляется фильтр по измерению среза с каноническим значением,
 * найденным по подписи. Не нашли значение — открываем без сужения.
 */
export function buildDrillInput(spec: BiQuerySpec, options: DrillOptions = {}): DrillPlan {
  const extraFilters: BiFilterInput[] = []
  let extraFilter: BiFilterInput | null = null
  if (options.clickedLabel != null && spec.groupBy != null && spec.groupBy.length > 0) {
    const canonical = canonicalValue(options.dimension ?? null, options.clickedLabel)
    if (canonical != null) {
      extraFilter = { dimension: spec.groupBy, values: [canonical] }
      extraFilters.push(extraFilter)
    }
  }
  const input = mergeQuery(spec, {
    period: options.period,
    globalFilters: options.globalFilters,
    metric: options.metric,
    extraFilters,
  })
  return { input, narrowed: extraFilter != null, extraFilter }
}

// ---------- Виджеты ----------

export function buildWidgetTitle(
  metric: Pick<BiMetricInfo, 'label'>,
  dimension: Pick<BiDimensionInfo, 'label'> | null,
  action: BiAction,
): string {
  const base = `${metric.label}${dimension != null ? ` по измерению «${dimension.label}»` : ''}`
  return action === 'CHANGE' ? `${base} — изменение` : base
}

export function makeWidgetQuery(
  metric: Pick<BiMetricInfo, 'id' | 'defaultPeriod'>,
  options: {
    dimensionId?: string | null
    action?: BiAction
    limit?: number
    order?: BiQuerySpec['order']
  } = {},
): BiQuerySpec {
  return {
    metric: metric.id,
    period: { ...metric.defaultPeriod },
    filters: [],
    groupBy: options.dimensionId ?? null,
    limit: options.limit ?? 5,
    action: options.action ?? 'VALUE',
    order: options.order ?? 'DESC',
  }
}

export const LOCAL_WIDGET_PREFIX = 'local-'

export function isLocalWidgetId(id: string): boolean {
  return id.startsWith(LOCAL_WIDGET_PREFIX)
}

/** Новый виджет черновика: локальный id до первого сохранения дашборда. */
export function makeWidget(
  metric: BiMetricInfo,
  dimension: BiDimensionInfo | null,
  action: BiAction,
  kind: BiWidgetKind,
  size: BiWidgetSize,
  localId: string,
): BiWidget {
  return {
    id: localId,
    title: buildWidgetTitle(metric, dimension, action),
    kind,
    query: makeWidgetQuery(metric, { dimensionId: dimension?.id ?? null, action }),
    size,
  }
}

// ---------- Черновик дашборда и сохранение ----------

export interface DashboardDraft {
  /** null — новый дашборд, ещё не сохранён. */
  id: string | null
  title: string
  description: string
  filters: BiFilterInput[]
  widgets: BiWidget[]
}

export function emptyDraft(title = 'Новый дашборд'): DashboardDraft {
  return { id: null, title, description: '', filters: [], widgets: [] }
}

function cloneWidget(widget: BiWidget): BiWidget {
  return {
    id: widget.id,
    title: widget.title,
    kind: widget.kind,
    size: widget.size,
    query: {
      metric: widget.query.metric,
      period: { ...widget.query.period },
      filters: widget.query.filters.map(cloneFilter),
      groupBy: widget.query.groupBy,
      limit: widget.query.limit,
      action: widget.query.action,
      order: widget.query.order,
    },
  }
}

export function draftFromDashboard(dashboard: BiDashboard): DashboardDraft {
  return {
    id: dashboard.id,
    title: dashboard.title,
    description: dashboard.description ?? '',
    filters: dashboard.filters.map(cloneFilter),
    widgets: dashboard.widgets.map(cloneWidget),
  }
}

export const SCENARIO_SCOPE_LABELS: Record<BiScenarioScope, string> = {
  INDUSTRY: 'Отрасль',
  COUNTRY: 'Страна',
  REGION: 'Регион',
}

export function scenarioScopeLabel(scope: string): string {
  return SCENARIO_SCOPE_LABELS[scope as BiScenarioScope] ?? 'Сценарий'
}

/** Готовый сценарий → черновик для предпросмотра без сохранения в рабочем пространстве. */
export function draftFromScenario(scenario: BiScenario): DashboardDraft {
  return {
    id: null,
    title: scenario.title,
    description: scenario.description,
    filters: scenario.filters.map(cloneFilter),
    widgets: scenario.widgets.map(cloneWidget),
  }
}

export function widgetToInput(widget: BiWidget): BiWidgetInput {
  const query: BiQueryInput = {
    metric: widget.query.metric,
    period: periodToInput(widget.query.period),
    filters: widget.query.filters.map(cloneFilter),
    groupBy: widget.query.groupBy ?? null,
    limit: widget.query.limit,
    action: widget.query.action,
    order: widget.query.order,
  }
  return {
    id: isLocalWidgetId(widget.id) ? null : widget.id,
    title: widget.title.trim(),
    kind: widget.kind,
    size: widget.size,
    query,
  }
}

/** Черновик → вход `BiDashboardInput`: фильтры и виджеты в формате схемы. */
export function dashboardToInput(draft: DashboardDraft): BiDashboardInput {
  const description = draft.description.trim()
  return {
    title: draft.title.trim(),
    description: description.length > 0 ? description : null,
    filters: draft.filters.map(cloneFilter),
    widgets: draft.widgets.map(widgetToInput),
  }
}

/** Каноническая подпись черновика для сравнения «есть ли несохранённые правки». */
export function draftSignature(draft: DashboardDraft): string {
  return JSON.stringify({
    title: draft.title.trim(),
    description: draft.description.trim(),
    filters: draft.filters.map((filter) => ({
      dimension: filter.dimension,
      values: [...filter.values],
    })),
    widgets: draft.widgets.map((widget) => ({
      id: isLocalWidgetId(widget.id) ? '' : widget.id,
      title: widget.title.trim(),
      kind: widget.kind,
      size: widget.size,
      query: {
        metric: widget.query.metric,
        period: {
          kind: widget.query.period.kind,
          days: widget.query.period.days ?? null,
          year: widget.query.period.year ?? null,
          month: widget.query.period.month ?? null,
        },
        filters: widget.query.filters.map((filter) => ({
          dimension: filter.dimension,
          values: [...filter.values],
        })),
        groupBy: widget.query.groupBy ?? null,
        limit: widget.query.limit,
        action: widget.query.action,
        order: widget.query.order,
      },
    })),
  })
}

export function isDraftDirty(draft: DashboardDraft, saved: BiDashboard | null): boolean {
  if (saved == null || draft.id !== saved.id) {
    return true
  }
  return draftSignature(draft) !== draftSignature(draftFromDashboard(saved))
}

// ---------- Детализация и SQL: подписи, экспорт ----------

export function drillRowsNote(result: Pick<BiDrillResult, 'rows' | 'total' | 'truncated'>): string {
  const shown = result.rows.length
  const base = `Показано ${formatCount(shown, ['строка', 'строки', 'строк'])} из ${formatNumber(result.total)}`
  return result.truncated || result.total > shown ? `${base} · выгрузка ограничена` : base
}

export function sqlRowsNote(
  result: Pick<BiSqlResult, 'rows' | 'rowCount' | 'truncated' | 'ms'>,
): string {
  const parts = [
    formatCount(result.rowCount, ['строка', 'строки', 'строк']),
    `${formatNumber(result.ms)} мс`,
  ]
  if (result.truncated || result.rowCount > result.rows.length) {
    parts.push('показаны не все строки')
  }
  return parts.join(' · ')
}

export function rowsToObjects(
  columns: readonly { id: string; label: string }[],
  rows: readonly (readonly string[])[],
): Array<Record<string, string>> {
  return rows.map((row) => {
    const item: Record<string, string> = {}
    columns.forEach((column, index) => {
      item[column.id] = row[index] ?? ''
    })
    return item
  })
}

/** Безопасная часть имени файла: «sales.revenue» → «sales.revenue». */
export function sanitizeFileNamePart(value: string): string {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
  return cleaned.length > 0 ? cleaned : 'data'
}

/** Имя выгрузки: bi-<metric>.csv / .json. */
export function biFileName(metric: string, extension: 'csv' | 'json'): string {
  return `bi-${sanitizeFileNamePart(metric)}.${extension}`
}

// ---------- Ошибки ----------

export function graphqlErrorMessage(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) {
    return null
  }
  const candidate = error as { graphQLErrors?: unknown; errors?: unknown }
  const list = Array.isArray(candidate.graphQLErrors)
    ? candidate.graphQLErrors
    : Array.isArray(candidate.errors)
      ? candidate.errors
      : null
  if (list == null) {
    return null
  }
  for (const entry of list) {
    if (typeof entry === 'string' && entry.length > 0) {
      return entry
    }
    if (typeof entry === 'object' && entry !== null) {
      const message = (entry as { message?: unknown }).message
      if (typeof message === 'string' && message.length > 0) {
        return message
      }
    }
  }
  return null
}

/**
 * Текст ошибки для форм и действий BI: русское сообщение сервера показываем
 * как есть, остальное переводит describeError; ничего не поняли — запасная фраза.
 */
export function biErrorMessage(error: unknown, fallback: string): string {
  const message = graphqlErrorMessage(error)
  if (message != null && /[А-Яа-яЁё]/.test(message)) {
    return message
  }
  const described = describeError(error)
  if (described.title === GENERIC_ERROR_TITLE) {
    return fallback
  }
  return described.title
}

export function authErrorText(error: unknown, fallback: string): string {
  return biErrorMessage(error, fallback)
}

/** Пустая ячейка таблицы: «—» вместо пустой строки. */
export function cellText(value: string | null | undefined): string {
  return value == null || value.length === 0 ? '—' : value
}

/** Фильтры черновика без лишних копий (для списков ключей). */
export function filterKey(filter: BiAppliedFilter): string {
  return `${filter.dimension}=${filter.values.join(',')}`
}
