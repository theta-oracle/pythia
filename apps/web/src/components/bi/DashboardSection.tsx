import { useApolloClient, useMutation, useQuery } from '@apollo/client/react'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  ACTION_OPTIONS,
  PERIOD_OPTIONS,
  WIDGET_KIND_OPTIONS,
  WIDGET_SIZE_OPTIONS,
  biErrorMessage,
  buildDrillInput,
  dashboardToInput,
  draftFromDashboard,
  draftFromScenario,
  emptyDraft,
  filterChipLabel,
  filterKey,
  findDimension,
  findMetric,
  isDraftDirty,
  makeWidget,
  mergeQuery,
  metricOptionLabel,
  periodForOption,
  removeFilter,
  scenarioScopeLabel,
  upsertFilter,
  type DashboardDraft,
  type PeriodOption,
} from '../../bi'
import { describeError } from '../../errors'
import { csvBlob, exportFileName, saveBlob } from '../../export'
import { formatDateTime } from '../../format'
import {
  BI_CREATE_DASHBOARD_FROM_SCENARIO_MUTATION,
  BI_CREATE_DASHBOARD_MUTATION,
  BI_DASHBOARDS_QUERY,
  BI_DELETE_DASHBOARD_MUTATION,
  BI_QUERY_QUERY,
  BI_SCENARIOS_QUERY,
  BI_UPDATE_DASHBOARD_MUTATION,
  type BiAction,
  type BiCatalog,
  type BiDashboard,
  type BiDimensionInfo,
  type BiScenario,
  type BiWidget,
  type BiWidgetKind,
  type BiWidgetSize,
} from '../../graphql/bi'
import { OracleEmpty } from '../OracleEmpty'
import { OracleLoader } from '../OracleLoader'
import { Select } from '../Select'
import { DrillDialog, type DrillRequest } from './DrillDialog'
import { PulsePanel } from './PulsePanel'
import { WidgetCard } from './WidgetCard'

export interface DashboardSectionProps {
  catalog: BiCatalog | null
  catalogLoading: boolean
  catalogError: unknown
  onRetryCatalog: () => void
  canEdit: boolean
}

const FAVORITE_DASHBOARDS_KEY = 'pythia.bi.favoriteDashboards'

function readFavoriteDashboards(): string[] {
  if (typeof window === 'undefined') {
    return []
  }
  try {
    const parsed = JSON.parse(window.localStorage.getItem(FAVORITE_DASHBOARDS_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}

function writeFavoriteDashboards(ids: readonly string[]): void {
  try {
    window.localStorage.setItem(FAVORITE_DASHBOARDS_KEY, JSON.stringify(ids))
  } catch {
    // localStorage может быть недоступен — избранное останется в памяти
  }
}

function widgetCountLabel(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100
  const word =
    mod10 === 1 && mod100 !== 11
      ? 'виджет'
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)
        ? 'виджета'
        : 'виджетов'
  return `${count} ${word}`
}

/**
 * Раздел «Дашборд»: список дашбордов и черновик, пульс показателей,
 * глобальные период и фильтры, сетка виджетов и конструктор «Добавить
 * виджет». Дашборд хранит только ссылки на семантические запросы и
 * раскладку — формулы живут в реестре показателей.
 */
export function DashboardSection({
  catalog,
  catalogLoading,
  catalogError,
  onRetryCatalog,
  canEdit,
}: DashboardSectionProps) {
  const dashboardsQuery = useQuery(BI_DASHBOARDS_QUERY)
  const scenariosQuery = useQuery(BI_SCENARIOS_QUERY)
  const client = useApolloClient()
  const [createDashboard] = useMutation(BI_CREATE_DASHBOARD_MUTATION)
  const [createFromScenario] = useMutation(BI_CREATE_DASHBOARD_FROM_SCENARIO_MUTATION)
  const [updateDashboard] = useMutation(BI_UPDATE_DASHBOARD_MUTATION)
  const [deleteDashboard] = useMutation(BI_DELETE_DASHBOARD_MUTATION)

  const dashboards = dashboardsQuery.data?.biDashboards ?? []
  const scenarios = scenariosQuery.data?.biScenarios ?? []
  const [draft, setDraft] = useState<DashboardDraft | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)
  const [scenarioBusy, setScenarioBusy] = useState<string | null>(null)
  const [scenarioError, setScenarioError] = useState<string | null>(null)
  const [previewScenarioId, setPreviewScenarioId] = useState<string | null>(null)
  const [periodOption, setPeriodOption] = useState<PeriodOption>('default')
  const [compare, setCompare] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [librarySearch, setLibrarySearch] = useState('')
  const [favorites, setFavorites] = useState<string[]>(readFavoriteDashboards)
  const [editing, setEditing] = useState(false)
  const editButtonRef = useRef<HTMLButtonElement>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const focusAfterEdit = useRef(false)
  const favoriteSet = useMemo(() => new Set(favorites), [favorites])
  const libraryDashboards = useMemo(() => {
    const query = librarySearch.trim().toLowerCase()
    return dashboards
      .filter((dashboard) => {
        if (query.length === 0) {
          return true
        }
        return (
          dashboard.title.toLowerCase().includes(query) ||
          (dashboard.description ?? '').toLowerCase().includes(query)
        )
      })
      .sort((left, right) => Number(favoriteSet.has(right.id)) - Number(favoriteSet.has(left.id)))
  }, [dashboards, favoriteSet, librarySearch])
  const toggleFavorite = (id: string) => {
    setFavorites((current) => {
      const next = current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]
      writeFavoriteDashboards(next)
      return next
    })
  }
  const [filterDimId, setFilterDimId] = useState('')
  const [filterValue, setFilterValue] = useState('')
  const [metricId, setMetricId] = useState('')
  const [dimensionId, setDimensionId] = useState('')
  const [action, setAction] = useState<BiAction>('VALUE')
  const [kind, setKind] = useState<BiWidgetKind>('KPI')
  const [size, setSize] = useState<BiWidgetSize>('HALF')
  const [drill, setDrill] = useState<DrillRequest | null>(null)
  const localSeq = useRef(0)

  const periodOverride = useMemo(() => periodForOption(periodOption), [periodOption])
  const saved =
    draft != null && draft.id != null ? (dashboards.find((d) => d.id === draft.id) ?? null) : null
  const dirty = draft != null && isDraftDirty(draft, saved)

  // Первый загруженный дашборд становится активным; черновик не перетирается.
  useEffect(() => {
    if (draft != null || dashboardsQuery.data == null) {
      return
    }
    const first = dashboardsQuery.data.biDashboards[0]
    if (first != null) {
      setDraft(draftFromDashboard(first))
    }
  }, [dashboardsQuery.data, draft])

  // Фокус следует за режимом: в правке он в поле «Название», после выхода из
  // правки — снова на кнопке «Изменить» (кнопки режима размонтируются).
  useEffect(() => {
    if (editing) {
      titleInputRef.current?.focus()
    } else if (focusAfterEdit.current) {
      focusAfterEdit.current = false
      editButtonRef.current?.focus()
    }
  }, [editing])

  const updateDraft = (patch: Partial<DashboardDraft>) => {
    setDraft((current) => (current == null ? current : { ...current, ...patch }))
  }

  const startNew = () => {
    if (
      draft != null &&
      dirty &&
      !window.confirm('Несохранённые изменения будут потеряны. Создать новый дашборд?')
    ) {
      return
    }
    setSaveError(null)
    setDraft(emptyDraft())
    setEditing(true)
  }

  const selectDashboard = (id: string) => {
    if (draft == null || id === (draft.id ?? '')) {
      return
    }
    const target = dashboards.find((entry) => entry.id === id)
    if (target == null) {
      return
    }
    if (
      dirty &&
      !window.confirm('Несохранённые изменения будут потеряны. Перейти к другому дашборду?')
    ) {
      return
    }
    setSaveError(null)
    setDraft(draftFromDashboard(target))
    setEditing(false)
  }

  const saveDraft = async () => {
    if (draft == null) {
      return
    }
    if (draft.title.trim().length === 0) {
      setSaveError('Укажите название дашборда.')
      return
    }
    setSaveError(null)
    setBusy('save')
    try {
      const input = dashboardToInput(draft)
      let result: BiDashboard | null
      if (draft.id == null) {
        const response = await createDashboard({ variables: { input } })
        result = response.data?.biCreateDashboard ?? null
      } else {
        const response = await updateDashboard({ variables: { id: draft.id, input } })
        result = response.data?.biUpdateDashboard ?? null
      }
      if (result == null) {
        setSaveError('Не удалось сохранить дашборд. Попробуйте ещё раз.')
        return
      }
      await dashboardsQuery.refetch().catch(() => undefined)
      setDraft(draftFromDashboard(result))
      focusAfterEdit.current = true
      setEditing(false)
    } catch (err) {
      setSaveError(biErrorMessage(err, 'Не удалось сохранить дашборд. Попробуйте ещё раз.'))
    } finally {
      setBusy(null)
    }
  }

  const deleteDraft = async () => {
    if (draft == null || draft.id == null) {
      return
    }
    const title = saved?.title ?? draft.title
    if (!window.confirm(`Удалить дашборд «${title}»? Это действие нельзя отменить.`)) {
      return
    }
    setSaveError(null)
    setBusy('delete')
    try {
      await deleteDashboard({ variables: { id: draft.id } })
      const refetched = await dashboardsQuery.refetch()
      const remaining = refetched.data?.biDashboards ?? []
      const next = remaining[0]
      setDraft(next != null ? draftFromDashboard(next) : null)
      focusAfterEdit.current = true
      setEditing(false)
    } catch (err) {
      setSaveError(biErrorMessage(err, 'Не удалось удалить дашборд. Попробуйте ещё раз.'))
    } finally {
      setBusy(null)
    }
  }

  const cancelEdit = () => {
    if (draft?.id != null) {
      const target = dashboards.find((entry) => entry.id === draft.id)
      if (target != null) {
        setDraft(draftFromDashboard(target))
      }
    } else {
      const first = dashboards[0] ?? null
      setDraft(first != null ? draftFromDashboard(first) : null)
    }
    focusAfterEdit.current = true
    setEditing(false)
    setSaveError(null)
  }

  const previewScenario = useMemo(
    () => scenarios.find((entry) => entry.id === previewScenarioId) ?? null,
    [scenarios, previewScenarioId],
  )
  const previewDraft = useMemo(
    () => (previewScenario == null ? null : draftFromScenario(previewScenario)),
    [previewScenario],
  )

  const createScenarioDashboard = async (scenario: BiScenario) => {
    if (scenarioBusy != null || busy != null) {
      return
    }
    if (
      dirty &&
      !window.confirm('Несохранённые изменения будут потеряны. Создать дашборд из сценария?')
    ) {
      return
    }
    setScenarioError(null)
    setScenarioBusy(scenario.id)
    try {
      const response = await createFromScenario({ variables: { scenarioId: scenario.id } })
      const created = response.data?.biCreateDashboardFromScenario ?? null
      if (created == null) {
        setScenarioError('Не удалось создать дашборд из сценария. Попробуйте ещё раз.')
        return
      }
      await dashboardsQuery.refetch().catch(() => undefined)
      setPreviewScenarioId(null)
      setPeriodOption('default')
      setCompare(false)
      setSaveError(null)
      setDraft(draftFromDashboard(created))
      setEditing(false)
    } catch (err) {
      setScenarioError(
        biErrorMessage(err, 'Не удалось создать дашборд из сценария. Попробуйте ещё раз.'),
      )
    } finally {
      setScenarioBusy(null)
    }
  }

  const openPreviewDrill = (widget: BiWidget, clickedLabel: string | null) => {
    if (previewScenario == null || previewDraft == null || catalog == null) {
      return
    }
    const metric = findMetric(catalog, widget.query.metric)
    const dimension = findDimension(catalog, widget.query.groupBy)
    const plan = buildDrillInput(widget.query, {
      period: null,
      globalFilters: previewDraft.filters,
      metric,
      dimension,
      clickedLabel,
    })
    setDrill({
      title: `${previewScenario.title} · ${widget.title}`,
      metric: widget.query.metric,
      input: plan.input,
      narrowed: plan.narrowed,
      clickedLabel,
    })
  }

  const exportCsv = async () => {
    if (draft == null || catalog == null) {
      return
    }
    setExporting(true)
    try {
      const rows: string[][] = []
      for (const widget of draft.widgets) {
        const metric = findMetric(catalog, widget.query.metric)
        const input = mergeQuery(widget.query, {
          period: periodOverride,
          globalFilters: draft.filters,
          metric,
        })
        const { data } = await client.query({ query: BI_QUERY_QUERY, variables: { input } })
        const answer = data?.biQuery
        if (answer == null || answer.status === 'UNKNOWN') {
          rows.push([widget.title, '', '', '', answer?.reason ?? 'нет данных'])
          continue
        }
        if (widget.kind === 'KPI') {
          rows.push([widget.title, '', answer.value ?? '', answer.unit ?? '', answer.detail])
          continue
        }
        for (const item of answer.items) {
          rows.push([widget.title, item.label, item.value, '', ''])
        }
      }
      saveBlob(
        csvBlob(['Виджет', 'Разрез', 'Значение', 'Единица', 'Комментарий'], rows),
        exportFileName('bi-dashboard', 'csv'),
      )
    } catch (err) {
      setSaveError(biErrorMessage(err, 'Не удалось выгрузить дашборд.'))
    } finally {
      setExporting(false)
    }
  }

  // ---------- Глобальные фильтры дашборда ----------

  const activeDim =
    catalog?.dimensions.find((dimension) => dimension.id === filterDimId) ??
    catalog?.dimensions[0] ??
    null
  const activeDimId = activeDim?.id ?? ''
  const activeValue =
    activeDim?.values.find((entry) => entry.value === filterValue)?.value ??
    activeDim?.values[0]?.value ??
    ''

  const addFilter = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (draft == null || activeDim == null || activeValue.length === 0) {
      return
    }
    updateDraft({
      filters: upsertFilter(draft.filters, {
        dimension: activeDim.id,
        values: [activeValue],
      }),
    })
  }

  const removeDraftFilter = (dimension: string) => {
    if (draft == null) {
      return
    }
    updateDraft({ filters: removeFilter(draft.filters, dimension) })
  }

  // ---------- Конструктор виджета ----------

  const activeMetric =
    catalog?.metrics.find((metric) => metric.id === metricId) ?? catalog?.metrics[0] ?? null
  const selectedDimId =
    activeMetric != null && activeMetric.dimensions.includes(dimensionId) ? dimensionId : ''
  const dimensionInfo = selectedDimId.length > 0 ? findDimension(catalog, selectedDimId) : null
  const metricDimensions: BiDimensionInfo[] =
    activeMetric == null
      ? []
      : activeMetric.dimensions
          .map((id) => findDimension(catalog, id))
          .filter((entry): entry is BiDimensionInfo => entry != null)

  const addWidget = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (draft == null || activeMetric == null) {
      return
    }
    localSeq.current += 1
    const widget = makeWidget(
      activeMetric,
      dimensionInfo,
      action,
      kind,
      size,
      `local-${localSeq.current}`,
    )
    setDraft({ ...draft, widgets: [...draft.widgets, widget] })
  }

  const removeWidget = (id: string) => {
    if (draft == null) {
      return
    }
    setDraft({ ...draft, widgets: draft.widgets.filter((widget) => widget.id !== id) })
  }

  // ---------- Drill-down ----------

  const openDrill = (widget: BiWidget, clickedLabel: string | null) => {
    if (draft == null) {
      return
    }
    const metric = findMetric(catalog, widget.query.metric)
    const dimension = findDimension(catalog, widget.query.groupBy)
    const plan = buildDrillInput(widget.query, {
      period: periodOverride,
      globalFilters: draft.filters,
      metric,
      dimension,
      clickedLabel,
    })
    setDrill({
      title: widget.title,
      metric: widget.query.metric,
      input: plan.input,
      narrowed: plan.narrowed,
      clickedLabel,
    })
  }

  const closeDrill = useCallback(() => setDrill(null), [])

  const catalogFailure =
    catalogError != null && catalog == null ? describeError(catalogError) : null
  const draftIdMissing =
    draft != null && draft.id != null && !dashboards.some((entry) => entry.id === draft.id)

  return (
    <section className="bi-block" aria-labelledby="bi-dash-title">
      <div className="bi-block__head">
        <h3 className="vh" id="bi-dash-title">
          Дашборд
        </h3>
        {dirty && <span className="bi-dirty">Несохранённые изменения</span>}
      </div>

      {scenariosQuery.loading && scenariosQuery.data == null && (
        <p className="bi-hint bi-scenarios__loading">Загружаю готовые сценарии…</p>
      )}
      {scenariosQuery.error != null && scenariosQuery.data == null && (
        <div className="bi-errorbox">
          <p
            className="state state--error"
            role="alert"
            title={describeError(scenariosQuery.error).detail}
          >
            Готовые сценарии не загрузились: {describeError(scenariosQuery.error).title}
          </p>
          <button
            type="button"
            className="btn btn--ghost bi-btn-sm"
            onClick={() => void scenariosQuery.refetch()}
          >
            Повторить
          </button>
        </div>
      )}
      {scenarios.length > 0 && (
        <details className="bi-scenarios" open>
          <summary className="bi-library__summary">
            <span className="bi-library__title">Готовые сценарии</span>
            <span className="bi-library__count">{scenarios.length}</span>
          </summary>
          <div className="bi-scenarios__list">
            {scenarios.map((scenario) => {
              const active = previewScenarioId === scenario.id
              return (
                <article key={scenario.id} className={`bi-scenario${active ? ' is-active' : ''}`}>
                  <div className="bi-scenario__head">
                    <span className="badge badge--info">{scenarioScopeLabel(scenario.scope)}</span>
                    <span className="bi-scenario__category">{scenario.category}</span>
                  </div>
                  <h4 className="bi-scenario__title">{scenario.title}</h4>
                  <p className="bi-scenario__desc">{scenario.description}</p>
                  <span className="bi-scenario__meta">
                    {widgetCountLabel(scenario.widgetCount)}
                  </span>
                  <div className="bi-actions bi-scenario__actions">
                    <button
                      type="button"
                      className="btn btn--ghost bi-btn-sm"
                      aria-expanded={active}
                      onClick={() => setPreviewScenarioId(active ? null : scenario.id)}
                    >
                      {active ? 'Свернуть' : 'Посмотреть'}
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        className="btn bi-btn-sm"
                        disabled={scenarioBusy != null || busy != null}
                        onClick={() => void createScenarioDashboard(scenario)}
                      >
                        {scenarioBusy === scenario.id ? 'Создаю…' : 'Создать дашборд'}
                      </button>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
          {scenarioError != null && (
            <p className="bi-error bi-scenarios__error" role="alert">
              {scenarioError}
            </p>
          )}
          {previewScenario != null && previewDraft != null && catalog != null && (
            <div
              className="bi-scenario-preview"
              aria-label={`Предпросмотр сценария «${previewScenario.title}»`}
            >
              <div className="bi-dash-view">
                <h4 className="bi-dash-view__title">{previewScenario.title}</h4>
                <span className="bi-dash-view__meta">
                  предпросмотр · {widgetCountLabel(previewScenario.widgetCount)}
                </span>
                <button
                  type="button"
                  className="btn btn--ghost bi-btn-sm"
                  onClick={() => setPreviewScenarioId(null)}
                >
                  Закрыть
                </button>
              </div>
              {previewDraft.filters.length > 0 && (
                <div className="bi-filterbar">
                  <span className="bi-filterbar__label">Фильтры сценария</span>
                  <div className="bi-filterchips">
                    {previewDraft.filters.map((filter) => (
                      <span key={filterKey(filter)} className="bi-filterchip">
                        {filterChipLabel(filter, catalog)}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <div className="bi-grid">
                {previewDraft.widgets.map((widget) => (
                  <WidgetCard
                    key={widget.id}
                    widget={widget}
                    metric={findMetric(catalog, widget.query.metric)}
                    catalog={catalog}
                    periodOverride={null}
                    globalFilters={previewDraft.filters}
                    canEdit={false}
                    compare={false}
                    editing={false}
                    onRemove={() => undefined}
                    onDrill={(clickedLabel) => openPreviewDrill(widget, clickedLabel)}
                  />
                ))}
              </div>
            </div>
          )}
        </details>
      )}

      {dashboardsQuery.loading && dashboardsQuery.data == null && (
        <OracleLoader text="Загружаю дашборды…" />
      )}
      {dashboardsQuery.error != null && dashboardsQuery.data == null && (
        <div className="bi-errorbox">
          <p
            className="state state--error"
            role="alert"
            title={describeError(dashboardsQuery.error).detail}
          >
            {describeError(dashboardsQuery.error).title}
          </p>
          <button
            type="button"
            className="btn btn--ghost bi-btn-sm"
            onClick={() => void dashboardsQuery.refetch()}
          >
            Повторить
          </button>
        </div>
      )}

      {!canEdit && draft != null && (
        <p className="bi-note">Наблюдатель — только просмотр; изменяют владелец и аналитик.</p>
      )}

      {dashboardsQuery.data != null && draft == null && (
        <>
          <OracleEmpty
            title="Дашбордов пока нет"
            hint={
              canEdit
                ? 'Создайте первый дашборд и добавьте показатели.'
                : 'Дашборды создаёт владелец или аналитик.'
            }
          />
          {canEdit && (
            <div className="bi-actions bi-actions--center">
              <button type="button" className="btn" onClick={startNew}>
                Создать дашборд
              </button>
            </div>
          )}
        </>
      )}

      {draft != null && (
        <>
          <div className="bi-dashbar">
            <div className="bi-control">
              <span>Дашборд</span>
              <Select
                className="bi-select"
                triggerClassName="bi-input"
                ariaLabel="Дашборд"
                value={draft.id ?? ''}
                disabled={busy != null}
                options={[
                  ...(draft.id == null
                    ? [{ value: '', label: 'Новый дашборд (не сохранён)' }]
                    : []),
                  ...(draftIdMissing && draft.id != null
                    ? [{ value: draft.id, label: draft.title || 'Без названия' }]
                    : []),
                  ...dashboards.map((entry) => ({ value: entry.id, label: entry.title })),
                ]}
                onChange={selectDashboard}
              />
            </div>

            <div className="bi-control">
              <span>Период</span>
              <Select
                className="bi-select"
                triggerClassName="bi-input"
                ariaLabel="Период"
                value={periodOption}
                options={PERIOD_OPTIONS.map((option) => ({
                  value: option.id,
                  label: option.label,
                }))}
                onChange={(next) => setPeriodOption(next as PeriodOption)}
              />
            </div>

            <label className="bi-control bi-control--check">
              <input
                type="checkbox"
                checked={compare}
                onChange={(event) => setCompare(event.target.checked)}
              />
              <span>Сравнить с прошлым</span>
            </label>

            <div className="bi-actions bi-dashbar__actions">
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => void exportCsv()}
                disabled={exporting || draft.widgets.length === 0}
              >
                {exporting ? 'Готовлю…' : 'Выгрузить CSV'}
              </button>
              {canEdit && !editing && (
                <>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={startNew}
                    disabled={busy != null}
                  >
                    Создать
                  </button>
                  <button
                    ref={editButtonRef}
                    type="button"
                    className="btn"
                    onClick={() => setEditing(true)}
                    disabled={busy != null}
                  >
                    Изменить
                  </button>
                </>
              )}
            </div>
          </div>

          {!editing && (
            <div className="bi-dash-view">
              <h4 className="bi-dash-view__title">{draft.title}</h4>
              <span className="bi-dash-view__meta">
                {widgetCountLabel(draft.widgets.length)}
                {saved?.updatedAt ? ` · обновлён ${formatDateTime(saved.updatedAt) ?? ''}` : ''}
              </span>
            </div>
          )}

          {canEdit && editing && (
            <div className="bi-dash-edit">
              <label className="bi-control bi-control--grow">
                <span>Название</span>
                <input
                  ref={titleInputRef}
                  className="bi-input"
                  type="text"
                  value={draft.title}
                  placeholder="Название дашборда"
                  onChange={(event) => updateDraft({ title: event.target.value })}
                />
              </label>
              <label className="bi-control bi-control--grow">
                <span>Описание</span>
                <input
                  className="bi-input"
                  type="text"
                  value={draft.description}
                  placeholder="Необязательно"
                  onChange={(event) => updateDraft({ description: event.target.value })}
                />
              </label>
              <div className="bi-actions">
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={cancelEdit}
                  disabled={busy != null}
                >
                  Отмена
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void saveDraft()}
                  disabled={busy != null || !dirty || draft.title.trim().length === 0}
                >
                  {busy === 'save' ? 'Сохраняю…' : 'Сохранить'}
                </button>
                {draft.id != null && (
                  <button
                    type="button"
                    className="btn btn--ghost bi-btn-danger"
                    onClick={() => void deleteDraft()}
                    disabled={busy != null}
                  >
                    {busy === 'delete' ? 'Удаляю…' : 'Удалить'}
                  </button>
                )}
              </div>
            </div>
          )}

          {saveError != null && (
            <p className="bi-error" role="alert">
              {saveError}
            </p>
          )}
        </>
      )}

      {dashboards.length > 0 && (
        <details className="bi-library">
          <summary className="bi-library__summary">
            <span className="bi-library__title">Библиотека дашбордов</span>
            <span className="bi-library__count">{dashboards.length}</span>
          </summary>
          <div className="bi-library__search">
            <input
              className="bi-input"
              type="search"
              value={librarySearch}
              onChange={(event) => setLibrarySearch(event.target.value)}
              placeholder="Поиск дашборда"
              aria-label="Поиск дашборда"
            />
          </div>
          <div className="bi-library__list">
            {libraryDashboards.length === 0 ? (
              <p className="bi-library__empty">По запросу ничего не найдено.</p>
            ) : (
              libraryDashboards.map((dashboard) => {
                const favorite = favoriteSet.has(dashboard.id)
                return (
                  <div
                    key={dashboard.id}
                    className={`bi-library__item${draft?.id === dashboard.id ? ' is-active' : ''}`}
                  >
                    <button
                      type="button"
                      className="bi-library__open"
                      onClick={() => selectDashboard(dashboard.id)}
                    >
                      <span className="bi-library__name">{dashboard.title}</span>
                      <span className="bi-library__meta">
                        {widgetCountLabel(dashboard.widgets.length)}
                        {dashboard.updatedAt.length > 0
                          ? ` · ${formatDateTime(dashboard.updatedAt) ?? ''}`
                          : ''}
                      </span>
                      <span className="bi-library__desc">
                        {dashboard.description?.trim() || 'Без описания'}
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`bi-library__fav${favorite ? ' is-on' : ''}`}
                      onClick={() => toggleFavorite(dashboard.id)}
                      aria-pressed={favorite}
                      aria-label={favorite ? 'Убрать из избранного' : 'Добавить в избранное'}
                    >
                      {favorite ? '★' : '☆'}
                    </button>
                  </div>
                )
              })
            )}
          </div>
        </details>
      )}

      {catalogLoading && catalog == null && <OracleLoader text="Загружаю каталог…" />}
      {catalogFailure != null && (
        <div className="bi-errorbox">
          <p className="state state--error" role="alert" title={catalogFailure.detail}>
            {catalogFailure.title}
          </p>
          <button type="button" className="btn btn--ghost bi-btn-sm" onClick={onRetryCatalog}>
            Повторить
          </button>
        </div>
      )}

      {draft != null && (
        <>
          <div className="bi-filterbar">
            <span className="bi-filterbar__label" title="Применяются к виджетам">
              Фильтры
            </span>
            <div className="bi-filterchips">
              {draft.filters.length === 0 ? (
                <span className="bi-hint">все данные</span>
              ) : (
                draft.filters.map((filter) => {
                  const label = filterChipLabel(filter, catalog)
                  return canEdit ? (
                    <span key={filterKey(filter)} className="bi-filterchip">
                      {label}
                      <button
                        type="button"
                        className="bi-filterchip__x"
                        aria-label={`Убрать фильтр «${label}»`}
                        onClick={() => removeDraftFilter(filter.dimension)}
                      >
                        ×
                      </button>
                    </span>
                  ) : (
                    <span key={filterKey(filter)} className="bi-filterchip">
                      {label}
                    </span>
                  )
                })
              )}
            </div>

            {canEdit && catalog != null && catalog.dimensions.length > 0 && (
              <form className="bi-filterform bi-filterform--inline" onSubmit={addFilter}>
                <Select
                  className="bi-select"
                  triggerClassName="bi-input"
                  ariaLabel="Измерение фильтра"
                  value={activeDimId}
                  options={catalog.dimensions.map((dimension) => ({
                    value: dimension.id,
                    label: dimension.label,
                  }))}
                  onChange={(next) => {
                    setFilterDimId(next)
                    setFilterValue('')
                  }}
                />
                <Select
                  className="bi-select"
                  triggerClassName="bi-input"
                  ariaLabel="Значение фильтра"
                  value={activeValue}
                  disabled={activeDim == null || activeDim.values.length === 0}
                  options={(activeDim?.values ?? []).map((entry) => ({
                    value: entry.value,
                    label: entry.label,
                  }))}
                  onChange={setFilterValue}
                />
                <button
                  type="submit"
                  className="btn btn--ghost bi-btn-sm"
                  disabled={activeDim == null || activeValue.length === 0}
                >
                  Добавить
                </button>
              </form>
            )}
          </div>

          <PulsePanel period={periodOverride} />

          {draft.widgets.length === 0 ? (
            <p className="panel__note bi-empty-note">
              Виджетов пока нет
              {canEdit ? ' — нажмите «Изменить» и добавьте показатель.' : '.'}
            </p>
          ) : (
            <div className="bi-grid">
              {draft.widgets.map((widget) => (
                <WidgetCard
                  key={widget.id}
                  widget={widget}
                  metric={findMetric(catalog, widget.query.metric)}
                  catalog={catalog}
                  periodOverride={periodOverride}
                  globalFilters={draft.filters}
                  canEdit={canEdit}
                  compare={compare}
                  editing={editing}
                  onRemove={() => removeWidget(widget.id)}
                  onDrill={(clickedLabel) => openDrill(widget, clickedLabel)}
                />
              ))}
            </div>
          )}

          {canEdit && editing && catalog != null && catalog.metrics.length > 0 && (
            <form className="bi-builder" onSubmit={addWidget} aria-labelledby="bi-builder-title">
              <h4 className="panel__title" id="bi-builder-title">
                Добавить виджет
              </h4>
              <div className="bi-builder__grid">
                <div className="bi-control">
                  <span>Показатель</span>
                  <Select
                    className="bi-select"
                    triggerClassName="bi-input"
                    ariaLabel="Показатель"
                    value={activeMetric?.id ?? ''}
                    options={catalog.metrics.map((metric) => ({
                      value: metric.id,
                      label: metricOptionLabel(metric),
                    }))}
                    onChange={(next) => {
                      setMetricId(next)
                      setDimensionId('')
                    }}
                  />
                </div>
                <div className="bi-control">
                  <span>Группировка</span>
                  <Select
                    className="bi-select"
                    triggerClassName="bi-input"
                    ariaLabel="Группировка"
                    value={selectedDimId}
                    options={[
                      { value: '', label: 'Без группировки' },
                      ...metricDimensions.map((dimension) => ({
                        value: dimension.id,
                        label: dimension.label,
                      })),
                    ]}
                    onChange={setDimensionId}
                  />
                </div>
                <div className="bi-control">
                  <span>Действие</span>
                  <Select
                    className="bi-select"
                    triggerClassName="bi-input"
                    ariaLabel="Действие"
                    value={action}
                    options={ACTION_OPTIONS.map((option) => ({
                      value: option.id,
                      label: option.label,
                    }))}
                    onChange={(next) => setAction(next as BiAction)}
                  />
                </div>
                <div className="bi-control">
                  <span>Тип</span>
                  <Select
                    className="bi-select"
                    triggerClassName="bi-input"
                    ariaLabel="Тип"
                    value={kind}
                    options={WIDGET_KIND_OPTIONS.map((option) => ({
                      value: option.id,
                      label: option.label,
                    }))}
                    onChange={(next) => setKind(next as BiWidgetKind)}
                  />
                </div>
                <div className="bi-control">
                  <span>Размер</span>
                  <Select
                    className="bi-select"
                    triggerClassName="bi-input"
                    ariaLabel="Размер"
                    value={size}
                    options={WIDGET_SIZE_OPTIONS.map((option) => ({
                      value: option.id,
                      label: option.label,
                    }))}
                    onChange={(next) => setSize(next as BiWidgetSize)}
                  />
                </div>
                <button type="submit" className="btn" disabled={activeMetric == null}>
                  Добавить виджет
                </button>
              </div>
            </form>
          )}
        </>
      )}

      {drill != null && <DrillDialog request={drill} catalog={catalog} onClose={closeDrill} />}
    </section>
  )
}
