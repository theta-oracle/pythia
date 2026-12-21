import { describe, expect, it } from 'vitest'
import {
  BI_TOKEN_KEY,
  actionLabel,
  alertStateFor,
  auditActionLabel,
  auditDetails,
  auditMeta,
  auditStatusLabel,
  auditSummary,
  authErrorText,
  biErrorMessage,
  biFileName,
  buildDrillInput,
  buildWidgetTitle,
  canEditRole,
  canUseSql,
  canViewAudit,
  canonicalValue,
  cellText,
  changeArrow,
  changeDirectionWord,
  changeTone,
  clampProgress,
  clearBiToken,
  dashboardToInput,
  defaultPeriodForMetric,
  dimensionLabel,
  dimensionValueLabel,
  drillCellLabel,
  draftFromDashboard,
  draftFromScenario,
  draftSignature,
  drillRowsNote,
  effectiveRole,
  emptyDraft,
  filterChipLabel,
  formatChange,
  goalTargetLabel,
  goalTargetShort,
  graphqlErrorMessage,
  isDraftDirty,
  isLocalWidgetId,
  makeWidget,
  makeWidgetQuery,
  mergeFilters,
  mergeQuery,
  metricLabel,
  metricOptionLabel,
  periodForOption,
  periodToInput,
  readBiToken,
  removeFilter,
  roleLabel,
  rowsToObjects,
  sanitizeFileNamePart,
  scenarioScopeLabel,
  sqlRowsNote,
  upsertFilter,
  widgetKindLabel,
  widgetSizeLabel,
  widgetToInput,
  writeBiToken,
  type DashboardDraft,
} from './bi'
import type {
  BiCatalog,
  BiDashboard,
  BiDimensionInfo,
  BiMetricInfo,
  BiQuerySpec,
  BiScenario,
  BiWidget,
} from './graphql/bi'

// ---------- Образцы ----------

const revenue: BiMetricInfo = {
  id: 'sales.revenue',
  label: 'Выручка',
  description: 'Сумма продаж',
  owner: 'finance',
  unit: 'руб.',
  source: 'demo',
  version: 1,
  synonyms: [],
  defaultPeriod: { kind: 'LAST_DAYS', days: 30, year: null, month: null },
  dimensions: ['region'],
  freshness: null,
  goal: null,
  certified: false,
  history: [],
}

const region: BiDimensionInfo = {
  id: 'region',
  label: 'Регион',
  source: 'demo',
  synonyms: [],
  values: [
    { value: 'minsk', label: 'Минск' },
    { value: 'warsaw', label: 'Варшава' },
  ],
}

const catalog: Pick<BiCatalog, 'dimensions' | 'metrics'> = {
  metrics: [revenue],
  dimensions: [region],
}

const spec: BiQuerySpec = {
  metric: 'sales.revenue',
  period: { kind: 'LAST_DAYS', days: 30, year: null, month: null },
  filters: [],
  groupBy: 'region',
  limit: 5,
  action: 'VALUE',
  order: 'DESC',
}

const savedWidget: BiWidget = {
  id: 'w1',
  title: 'Выручка по региону',
  kind: 'BAR',
  size: 'HALF',
  query: spec,
}

const savedDashboard: BiDashboard = {
  id: 'd1',
  workspaceId: 'ws1',
  title: 'Продажи',
  description: 'Основной дашборд',
  filters: [{ dimension: 'region', values: ['minsk'] }],
  widgets: [savedWidget],
  createdAt: '2026-12-17T10:00:00.000Z',
  updatedAt: '2026-12-17T10:00:00.000Z',
}

// ---------- Токен ----------

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    },
  }
}

describe('токен сессии', () => {
  it('хранится под ключом pythia.bi.token', () => {
    expect(BI_TOKEN_KEY).toBe('pythia.bi.token')
    const storage = fakeStorage()
    writeBiToken('tok-1', storage)
    expect(storage.data.get('pythia.bi.token')).toBe('tok-1')
    expect(readBiToken(storage)).toBe('tok-1')
    clearBiToken(storage)
    expect(readBiToken(storage)).toBeNull()
  })

  it('без хранилища молчит', () => {
    expect(readBiToken(null)).toBeNull()
    expect(() => writeBiToken('tok', null)).not.toThrow()
    expect(() => clearBiToken(null)).not.toThrow()
  })
})

// ---------- Роли и права ----------

describe('роли', () => {
  it('подписи по-русски', () => {
    expect(roleLabel('OWNER')).toBe('Владелец')
    expect(roleLabel('ANALYST')).toBe('Аналитик')
    expect(roleLabel('VIEWER')).toBe('Наблюдатель')
    expect(roleLabel('analyst')).toBe('Аналитик')
    expect(roleLabel(null)).toBe('—')
  })

  it('действующая роль: локальный режим — владелец', () => {
    expect(effectiveRole({ authRequired: false, currentUser: null })).toBe('OWNER')
    expect(effectiveRole({ authRequired: true, currentUser: null })).toBe('VIEWER')
    expect(
      effectiveRole({
        authRequired: true,
        currentUser: {
          id: 'u1',
          workspaceId: 'ws1',
          login: 'a',
          name: 'Аня',
          role: 'ANALYST',
        },
      }),
    ).toBe('ANALYST')
  })

  it('права: править — владелец и аналитик, SQL — с флагом, журнал — владелец', () => {
    expect(canEditRole('OWNER')).toBe(true)
    expect(canEditRole('ANALYST')).toBe(true)
    expect(canEditRole('VIEWER')).toBe(false)
    expect(canUseSql('OWNER', true)).toBe(true)
    expect(canUseSql('ANALYST', true)).toBe(true)
    expect(canUseSql('VIEWER', true)).toBe(false)
    expect(canUseSql('OWNER', false)).toBe(false)
    expect(canViewAudit('OWNER')).toBe(true)
    expect(canViewAudit('ANALYST')).toBe(false)
    expect(canViewAudit('VIEWER')).toBe(false)
  })
})

// ---------- Подписи ----------

describe('подписи видов и действий', () => {
  it('вид, размер, действие', () => {
    expect(widgetKindLabel('KPI')).toBe('Карточка')
    expect(widgetKindLabel('BAR')).toBe('Столбцы')
    expect(widgetKindLabel('LINE')).toBe('Линия')
    expect(widgetKindLabel('TABLE')).toBe('Таблица')
    expect(widgetSizeLabel('HALF')).toBe('Половина')
    expect(widgetSizeLabel('FULL')).toBe('Во всю ширину')
    expect(actionLabel('VALUE')).toBe('Значение')
    expect(actionLabel('CHANGE')).toBe('Изменение')
  })

  it('действия журнала по-русски, без сырых кодов', () => {
    expect(auditActionLabel('query')).toBe('Запрос')
    expect(auditActionLabel('ask')).toBe('Вопрос')
    expect(auditActionLabel('drill')).toBe('Детализация')
    expect(auditActionLabel('sql')).toBe('SQL')
    expect(auditActionLabel('login')).toBe('Вход')
    expect(auditActionLabel('logout')).toBe('Выход')
    expect(auditActionLabel('setup')).toBe('Создан владелец')
    expect(auditActionLabel('dashboard.create')).toBe('Создан дашборд')
    expect(auditActionLabel('dashboard.update')).toBe('Изменён дашборд')
    expect(auditActionLabel('dashboard.delete')).toBe('Удалён дашборд')
    expect(auditActionLabel('unknown.action')).toBe('Действие')
  })

  it('статус журнала и детали строки', () => {
    expect(auditStatusLabel('ANSWER')).toBe('есть ответ')
    expect(auditStatusLabel('unknown')).toBe('нет данных')
    expect(auditStatusLabel('ok')).toBe('выполнено')
    expect(auditStatusLabel('ERROR')).toBe('ошибка')
    expect(auditStatusLabel(null)).toBe('—')
    expect(auditStatusLabel('что-то новое')).toBe('—')
    expect(auditDetails({ rowCount: 12, detail: 'ок', sql: 'SELECT 1' })).toBe(
      'строк: 12 · ок · SELECT 1',
    )
    expect(auditDetails({ rowCount: null, detail: null, sql: null })).toBe('—')
    expect(auditMeta({ rowCount: 12, detail: 'ок' })).toBe('строк: 12 · ок')
    expect(auditMeta({ rowCount: null, detail: '  ' })).toBe('')
  })

  it('сводка журнала считает запросы, вопросы и сбои', () => {
    const entry = (action: string, status: string | null, ms: number | null) => ({
      id: `${action}-${String(status)}-${String(ms)}`,
      createdAt: '2026-12-19T00:20:00.000Z',
      login: 'local',
      role: 'OWNER',
      action,
      metric: null,
      question: null,
      sql: null,
      status,
      rowCount: null,
      ms,
      detail: null,
    })
    const summary = auditSummary([
      entry('query', 'ANSWER', 1),
      entry('query', 'ERROR', 12),
      entry('pulse', 'ANSWER', 0),
      entry('sql', 'FORBIDDEN', 3),
      entry('ask', 'REFUSE', 5),
      entry('drill', 'OK', null),
      entry('login', null, 2),
    ])
    expect(summary).toEqual({
      total: 7,
      queries: 4,
      questions: 1,
      drills: 1,
      refusals: 1,
      errors: 1,
      denied: 1,
      maxMs: 12,
    })
    expect(auditSummary([]).maxMs).toBeNull()
  })
})

// ---------- Периоды ----------

describe('периоды', () => {
  const now = new Date('2026-12-17T10:00:00.000Z')

  it('глобальный период дашборда', () => {
    expect(periodForOption('default', now)).toBeNull()
    expect(periodForOption('TODAY', now)).toEqual({ kind: 'TODAY' })
    expect(periodForOption('YESTERDAY', now)).toEqual({ kind: 'YESTERDAY' })
    expect(periodForOption('LAST_7', now)).toEqual({ kind: 'LAST_DAYS', days: 7 })
    expect(periodForOption('LAST_30', now)).toEqual({ kind: 'LAST_DAYS', days: 30 })
    expect(periodForOption('LAST_90', now)).toEqual({ kind: 'LAST_DAYS', days: 90 })
    expect(periodForOption('MONTH', now)).toEqual({ kind: 'MONTH', year: 2026, month: 12 })
    expect(periodForOption('YEAR', now)).toEqual({ kind: 'YEAR', year: 2026 })
  })

  it('период метрики переносится как есть', () => {
    expect(defaultPeriodForMetric(revenue)).toEqual({
      kind: 'LAST_DAYS',
      days: 30,
      year: null,
      month: null,
    })
    expect(periodToInput({ kind: 'MONTH', days: null, year: 2026, month: 12 })).toEqual({
      kind: 'MONTH',
      days: null,
      year: 2026,
      month: 12,
    })
  })
})

// ---------- Изменение и прогресс ----------

describe('изменение показателя', () => {
  it('формат процента со знаком', () => {
    expect(formatChange(null)).toBe('—')
    expect(formatChange(2.34)).toBe('+2,3 %')
    expect(formatChange(-2.9)).toBe('−2,9 %')
    expect(formatChange(0)).toBe('0,0 %')
  })

  it('стрелка, слово направления и тон с учётом цели', () => {
    expect(changeArrow('up')).toBe('↑')
    expect(changeArrow('down')).toBe('↓')
    expect(changeArrow('flat')).toBe('→')
    expect(changeArrow(null)).toBe('')
    expect(changeDirectionWord('up')).toBe('рост')
    expect(changeDirectionWord('down')).toBe('снижение')
    expect(changeDirectionWord('flat')).toBe('без изменений')
    expect(changeDirectionWord(null)).toBe('')
    expect(changeTone('up')).toBe('ok')
    expect(changeTone('down')).toBe('danger')
    expect(changeTone('up', 'up')).toBe('ok')
    expect(changeTone('down', 'down')).toBe('ok')
    expect(changeTone('up', 'down')).toBe('danger')
    expect(changeTone('flat')).toBe('muted')
    expect(changeTone(null)).toBe('muted')
  })

  it('короткая строка цели с единицей показателя', () => {
    expect(goalTargetLabel(50, 'up', '%')).toBe('Цель: рост до 50 %')
    expect(goalTargetLabel(100, 'down', 'г CO₂/кВт·ч')).toBe('Цель: снижение до 100 г CO₂/кВт·ч')
    expect(goalTargetLabel(45, 'up', null)).toBe('Цель: рост до 45')
    expect(goalTargetLabel(45, null, '')).toBe('Цель: рост до 45')
    expect(goalTargetLabel(null, 'up', '%')).toBe('')
    expect(goalTargetLabel(Number.NaN, 'up', '%')).toBe('')
  })

  it('цель без слова «Цель:» — для колонок таблиц', () => {
    expect(goalTargetShort(50, 'up', '%')).toBe('рост до 50 %')
    expect(goalTargetShort(100, 'down', null)).toBe('снижение до 100')
    expect(goalTargetShort(null, 'up', '%')).toBe('')
  })

  it('состояние оповещения: риск ставит сервер, без правила — прогресс из пульса', () => {
    expect(alertStateFor(null, null, { goalProgressPct: 81 })).toEqual({
      state: 'none',
      progress: 81,
      label: 'Нет правила',
    })
    expect(alertStateFor({ enabled: false }, null, { goalProgressPct: 81 }).state).toBe('off')
    expect(alertStateFor({ enabled: true }, { progressPct: 62, triggered: true }, null)).toEqual({
      state: 'risk',
      progress: 62,
      label: 'Риск',
    })
    expect(alertStateFor({ enabled: true }, { progressPct: 95, triggered: false }, null)).toEqual({
      state: 'ok',
      progress: 95,
      label: 'Норма',
    })
    expect(
      alertStateFor({ enabled: true }, { progressPct: null, triggered: false }, null),
    ).toMatchObject({ state: 'nodata', progress: null })
  })

  it('прогресс к цели зажат в 0…100', () => {
    expect(clampProgress(null)).toBe(0)
    expect(clampProgress(-10)).toBe(0)
    expect(clampProgress(42)).toBe(42)
    expect(clampProgress(150)).toBe(100)
  })
})

// ---------- Каталог ----------

describe('каталог', () => {
  it('подписи показателя, измерения и значения', () => {
    expect(metricOptionLabel(revenue)).toBe('Выручка, руб.')
    expect(metricOptionLabel({ ...revenue, unit: null })).toBe('Выручка')
    expect(metricLabel(catalog, 'sales.revenue')).toBe('Выручка')
    expect(metricLabel(catalog, 'нет-такого')).toBe('—')
    expect(dimensionLabel(catalog, 'region')).toBe('Регион')
    expect(dimensionLabel(catalog, 'нет-такого')).toBe('Измерение')
    expect(dimensionValueLabel(catalog, 'region', 'minsk')).toBe('Минск')
    expect(filterChipLabel({ dimension: 'region', values: ['minsk', 'warsaw'] }, catalog)).toBe(
      'Регион: Минск, Варшава',
    )
  })

  it('ячейка детализации: код измерения → подпись, прочие колонки как есть', () => {
    expect(drillCellLabel('region', 'minsk', catalog)).toBe('Минск')
    expect(drillCellLabel('region', 'неизвестный', catalog)).toBe('неизвестный')
    expect(drillCellLabel('amount', 17500, catalog)).toBe('17500')
    expect(drillCellLabel('region', null, catalog)).toBe('')
  })

  it('каноническое значение ищется по подписи и по значению', () => {
    expect(canonicalValue(region, 'Минск')).toBe('minsk')
    expect(canonicalValue(region, ' минск ')).toBe('minsk')
    expect(canonicalValue(region, 'minsk')).toBe('minsk')
    expect(canonicalValue(region, 'Гомель')).toBeNull()
    expect(canonicalValue(null, 'Минск')).toBeNull()
  })
})

// ---------- Фильтры и запросы ----------

describe('фильтры и запрос виджета', () => {
  it('фильтры одного измерения заменяются, разные соседствуют', () => {
    const base = [{ dimension: 'region', values: ['minsk'] }]
    expect(mergeFilters(base, [{ dimension: 'region', values: ['warsaw'] }])).toEqual([
      { dimension: 'region', values: ['warsaw'] },
    ])
    expect(mergeFilters(base, [{ dimension: 'channel', values: ['web'] }])).toEqual([
      { dimension: 'region', values: ['minsk'] },
      { dimension: 'channel', values: ['web'] },
    ])
    const added = upsertFilter(base, { dimension: 'region', values: ['warsaw'] })
    expect(added).toEqual([{ dimension: 'region', values: ['warsaw'] }])
    expect(base).toEqual([{ dimension: 'region', values: ['minsk'] }])
    expect(removeFilter(added, 'region')).toEqual([])
  })

  it('глобальные фильтры применяются только к поддерживаемым измерениям', () => {
    const query = mergeQuery(spec, {
      period: { kind: 'LAST_DAYS', days: 7 },
      globalFilters: [
        { dimension: 'region', values: ['warsaw'] },
        { dimension: 'channel', values: ['web'] },
      ],
      metric: revenue,
    })
    expect(query.period).toEqual({ kind: 'LAST_DAYS', days: 7 })
    expect(query.filters).toEqual([{ dimension: 'region', values: ['warsaw'] }])
    expect(query.groupBy).toBe('region')
    expect(query.limit).toBe(5)
    expect(query.action).toBe('VALUE')
    expect(query.order).toBe('DESC')
  })

  it('без переопределения берётся период виджета, свои фильтры остаются', () => {
    const own: BiQuerySpec = {
      ...spec,
      filters: [{ dimension: 'region', values: ['minsk'] }],
    }
    const query = mergeQuery(own, {
      period: null,
      globalFilters: [{ dimension: 'channel', values: ['web'] }],
      metric: revenue,
    })
    expect(query.period).toEqual(spec.period)
    expect(query.filters).toEqual([{ dimension: 'region', values: ['minsk'] }])
  })

  it('дополнительные фильтры накладываются поверх', () => {
    const query = mergeQuery(spec, {
      globalFilters: [{ dimension: 'region', values: ['warsaw'] }],
      metric: revenue,
      extraFilters: [{ dimension: 'region', values: ['minsk'] }],
    })
    expect(query.filters).toEqual([{ dimension: 'region', values: ['minsk'] }])
  })
})

// ---------- Drill-down ----------

describe('drill-down', () => {
  it('клик по срезу сужает запрос каноническим значением', () => {
    const plan = buildDrillInput(spec, {
      period: { kind: 'LAST_DAYS', days: 7 },
      globalFilters: [{ dimension: 'region', values: ['warsaw'] }],
      metric: revenue,
      dimension: region,
      clickedLabel: 'Минск',
    })
    expect(plan.narrowed).toBe(true)
    expect(plan.extraFilter).toEqual({ dimension: 'region', values: ['minsk'] })
    expect(plan.input.filters).toEqual([{ dimension: 'region', values: ['minsk'] }])
    expect(plan.input.period).toEqual({ kind: 'LAST_DAYS', days: 7 })
    expect(plan.input.groupBy).toBe('region')
  })

  it('незнакомая подпись — без сужения, запрос виджета остаётся', () => {
    const plan = buildDrillInput(spec, {
      dimension: region,
      clickedLabel: 'Гомель',
    })
    expect(plan.narrowed).toBe(false)
    expect(plan.extraFilter).toBeNull()
    expect(plan.input.filters).toEqual([])
  })

  it('без измерения среза или без клика — строки под всей рамкой', () => {
    expect(
      buildDrillInput({ ...spec, groupBy: null }, { dimension: region, clickedLabel: 'Минск' })
        .narrowed,
    ).toBe(false)
    expect(buildDrillInput(spec, { dimension: region, clickedLabel: null }).narrowed).toBe(false)
    expect(buildDrillInput(spec, { clickedLabel: 'Минск' }).narrowed).toBe(false)
  })

  it('подпись и заметка о строках', () => {
    expect(drillRowsNote({ rows: [['a'], ['b']], total: 5, truncated: false })).toBe(
      'Показано 2 строки из 5 · выгрузка ограничена',
    )
    expect(drillRowsNote({ rows: [['a'], ['b']], total: 2, truncated: false })).toBe(
      'Показано 2 строки из 2',
    )
  })
})

// ---------- Виджеты ----------

describe('виджеты', () => {
  it('человеческий заголовок без сырых id', () => {
    expect(buildWidgetTitle(revenue, region, 'VALUE')).toBe('Выручка по измерению «Регион»')
    expect(buildWidgetTitle(revenue, null, 'VALUE')).toBe('Выручка')
    expect(buildWidgetTitle(revenue, null, 'CHANGE')).toBe('Выручка — изменение')
    expect(buildWidgetTitle(revenue, region, 'CHANGE')).toBe(
      'Выручка по измерению «Регион» — изменение',
    )
  })

  it('запрос по умолчанию: период метрики, лимит 5, порядок по убыванию', () => {
    const query = makeWidgetQuery(revenue, { dimensionId: 'region', action: 'CHANGE' })
    expect(query).toEqual({
      metric: 'sales.revenue',
      period: { kind: 'LAST_DAYS', days: 30, year: null, month: null },
      filters: [],
      groupBy: 'region',
      limit: 5,
      action: 'CHANGE',
      order: 'DESC',
    })
    expect(query.period).not.toBe(revenue.defaultPeriod)
  })

  it('новый виджет получает локальный id до сохранения', () => {
    const widget = makeWidget(revenue, region, 'VALUE', 'BAR', 'FULL', 'local-1')
    expect(isLocalWidgetId(widget.id)).toBe(true)
    expect(isLocalWidgetId('w1')).toBe(false)
    expect(widget.title).toBe('Выручка по измерению «Регион»')
    expect(widget.kind).toBe('BAR')
    expect(widget.size).toBe('FULL')
    expect(widget.query.groupBy).toBe('region')
    expect(widget.query.metric).toBe('sales.revenue')
  })

  it('виджет на вход: локальный id не отправляется, поля запроса — по схеме', () => {
    const input = widgetToInput({ ...savedWidget, id: 'local-2' })
    expect(input.id).toBeNull()
    expect(input.query).toEqual({
      metric: 'sales.revenue',
      period: { kind: 'LAST_DAYS', days: 30, year: null, month: null },
      filters: [],
      groupBy: 'region',
      limit: 5,
      action: 'VALUE',
      order: 'DESC',
    })
    expect(widgetToInput(savedWidget).id).toBe('w1')
  })
})

// ---------- Черновик дашборда ----------

describe('черновик дашборда', () => {
  it('сборка входа BiDashboardInput', () => {
    const draft: DashboardDraft = {
      id: null,
      title: '  Продажи ',
      description: '  ',
      filters: [{ dimension: 'region', values: ['minsk'] }],
      widgets: [savedWidget, makeWidget(revenue, region, 'CHANGE', 'LINE', 'FULL', 'local-1')],
    }
    expect(dashboardToInput(draft)).toEqual({
      title: 'Продажи',
      description: null,
      filters: [{ dimension: 'region', values: ['minsk'] }],
      widgets: [
        {
          id: 'w1',
          title: 'Выручка по региону',
          kind: 'BAR',
          size: 'HALF',
          query: {
            metric: 'sales.revenue',
            period: { kind: 'LAST_DAYS', days: 30, year: null, month: null },
            filters: [],
            groupBy: 'region',
            limit: 5,
            action: 'VALUE',
            order: 'DESC',
          },
        },
        {
          id: null,
          title: 'Выручка по измерению «Регион» — изменение',
          kind: 'LINE',
          size: 'FULL',
          query: {
            metric: 'sales.revenue',
            period: { kind: 'LAST_DAYS', days: 30, year: null, month: null },
            filters: [],
            groupBy: 'region',
            limit: 5,
            action: 'CHANGE',
            order: 'DESC',
          },
        },
      ],
    })
    expect(draftFromDashboard(savedDashboard)).toMatchObject({
      id: 'd1',
      title: 'Продажи',
      description: 'Основной дашборд',
    })
  })

  it('несохранённые изменения видны по подписи', () => {
    const draft = draftFromDashboard(savedDashboard)
    expect(isDraftDirty(draft, savedDashboard)).toBe(false)
    expect(isDraftDirty({ ...draft, title: 'Продажи 2' }, savedDashboard)).toBe(true)
    expect(isDraftDirty(draft, null)).toBe(true)
    expect(isDraftDirty(draft, { ...savedDashboard, id: 'd2' })).toBe(true)
    expect(draftSignature(draftFromDashboard(savedDashboard))).toBe(draftSignature(draft))
  })

  it('пустой черновик: новый дашборд без фильтров и виджетов', () => {
    expect(emptyDraft()).toEqual({
      id: null,
      title: 'Новый дашборд',
      description: '',
      filters: [],
      widgets: [],
    })
  })

  it('сценарий → черновик предпросмотра: без id, фильтры и виджеты копируются', () => {
    const scenario: BiScenario = {
      id: 'sales-overview',
      title: 'Обзор продаж',
      description: 'Выручка и заказы',
      scope: 'INDUSTRY',
      category: 'Продажи',
      filters: [{ dimension: 'region', values: ['moscow', 'spb'] }],
      widgets: [{ ...savedWidget, id: 'sales-overview-w1' }],
      widgetCount: 1,
    }
    const draft = draftFromScenario(scenario)
    expect(draft).toMatchObject({
      id: null,
      title: 'Обзор продаж',
      description: 'Выручка и заказы',
      filters: [{ dimension: 'region', values: ['moscow', 'spb'] }],
    })
    expect(draft.widgets).toEqual(scenario.widgets)
    expect(draft.widgets[0]).not.toBe(scenario.widgets[0])
    expect(scenarioScopeLabel('INDUSTRY')).toBe('Отрасль')
    expect(scenarioScopeLabel('COUNTRY')).toBe('Страна')
    expect(scenarioScopeLabel('REGION')).toBe('Регион')
    expect(scenarioScopeLabel('неизвестно')).toBe('Сценарий')
  })
})

// ---------- Экспорт, SQL и ошибки ----------

describe('выгрузка и подписи', () => {
  it('имя файла bi-<metric>.csv / .json', () => {
    expect(biFileName('sales.revenue', 'csv')).toBe('bi-sales.revenue.csv')
    expect(biFileName('sales.revenue', 'json')).toBe('bi-sales.revenue.json')
    expect(biFileName('продажи', 'csv')).toBe('bi-data.csv')
    expect(sanitizeFileNamePart('../x y')).toBe('x-y')
  })

  it('строки таблицы → объекты по id колонок', () => {
    expect(
      rowsToObjects(
        [
          { id: 'region', label: 'Регион' },
          { id: 'amount', label: 'Сумма' },
        ],
        [['minsk', '100']],
      ),
    ).toEqual([{ region: 'minsk', amount: '100' }])
    expect(cellText('')).toBe('—')
    expect(cellText(null)).toBe('—')
    expect(cellText('x')).toBe('x')
  })

  it('подпись к результату SQL', () => {
    expect(
      sqlRowsNote({ rows: [['a'], ['b'], ['c']], rowCount: 3, truncated: false, ms: 12 }),
    ).toBe('3 строки · 12 мс')
    expect(sqlRowsNote({ rows: [['a']], rowCount: 150, truncated: true, ms: 40 })).toBe(
      '150 строк · 40 мс · показаны не все строки',
    )
  })

  it('ошибки: русское сообщение сервера важнее запасной фразы', () => {
    const serverError = { errors: [{ message: 'Неверный логин или пароль' }] }
    expect(graphqlErrorMessage(serverError)).toBe('Неверный логин или пароль')
    expect(biErrorMessage(serverError, 'Не удалось войти.')).toBe('Неверный логин или пароль')
    expect(authErrorText(serverError, 'Не удалось войти.')).toBe('Неверный логин или пароль')
    expect(biErrorMessage(new Error('boom'), 'Не удалось сохранить дашборд.')).toBe(
      'Не удалось сохранить дашборд.',
    )
    expect(graphqlErrorMessage(new Error('boom'))).toBeNull()
  })
})
