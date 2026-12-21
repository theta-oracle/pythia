import { useQuery } from '@apollo/client/react'
import { useId, useMemo } from 'react'
import { dimensionLabel, goalTargetLabel, mergeQuery, type MergeQueryOptions } from '../../bi'
import { describeError } from '../../errors'
import { BI_QUERY_QUERY, type BiAnswer, type BiAnswerItem } from '../../graphql/bi'
import type {
  BiCatalog,
  BiMetricInfo,
  BiPeriodInput,
  BiWidget,
  BiFilterInput,
} from '../../graphql/bi'
import { useOverflowX } from './useOverflowX'

export interface WidgetCardProps {
  widget: BiWidget
  metric: BiMetricInfo | null
  catalog: BiCatalog | null
  periodOverride: BiPeriodInput | null
  globalFilters: readonly BiFilterInput[]
  canEdit: boolean
  compare: boolean
  editing: boolean
  onRemove: () => void
  onDrill: (clickedLabel: string | null) => void
}

/**
 * Виджет дашборда: сам запрашивает `biQuery` по сохранённому семантическому
 * запросу с наложенными глобальным периодом и фильтрами (только по
 * измерениям, которые поддерживает показатель). Вид — карточка, столбцы,
 * линия или таблица; у всех есть «Строки» (drill-down).
 */
export function WidgetCard({
  widget,
  metric,
  catalog,
  periodOverride,
  globalFilters,
  canEdit,
  compare,
  editing,
  onRemove,
  onDrill,
}: WidgetCardProps) {
  const headingId = useId()
  const input = useMemo(
    () =>
      mergeQuery(widget.query, {
        period: periodOverride,
        globalFilters,
        metric,
      } satisfies MergeQueryOptions),
    [widget.query, periodOverride, globalFilters, metric],
  )
  const { data, loading, error, refetch } = useQuery(BI_QUERY_QUERY, {
    variables: { input },
  })
  const answer = data?.biQuery ?? null
  const failure = error != null ? describeError(error) : null
  const canSlice = widget.query.groupBy != null
  const sliceLabel = dimensionLabel(catalog, widget.query.groupBy)
  const compareInput = useMemo(
    () =>
      compare && widget.kind === 'KPI' && widget.query.action !== 'CHANGE'
        ? { ...input, groupBy: null, limit: 1, action: 'CHANGE' as const }
        : null,
    [compare, input, widget.kind, widget.query.action],
  )
  const compareQuery = useQuery(BI_QUERY_QUERY, {
    variables: { input: compareInput ?? input },
    skip: compareInput == null,
  })
  const compareAnswer = compareQuery.data?.biQuery ?? null
  const compareText =
    compareInput == null
      ? null
      : compareQuery.loading
        ? 'к прошлому: …'
        : compareAnswer?.status === 'ANSWER'
          ? `к прошлому: ${compareAnswer.value ?? '—'}`
          : 'к прошлому: нет сравнения'
  const goal = metric?.goal ?? null
  const goalProgress =
    goal != null && goal.target > 0 && answer?.rawValue != null
      ? goal.direction === 'up'
        ? (answer.rawValue / goal.target) * 100
        : answer.rawValue <= 0
          ? 100
          : (goal.target / answer.rawValue) * 100
      : null
  const goalLine =
    goal != null && goalProgress != null
      ? `${goalTargetLabel(goal.target, goal.direction, metric?.unit ?? null)} · ${Math.round(goalProgress)} %`
      : null

  return (
    <article
      className={`bi-widget${widget.size === 'FULL' ? ' bi-widget--full' : ''}`}
      aria-labelledby={headingId}
    >
      <header className="bi-widget__head">
        <div className="bi-widget__heading">
          <h4 className="bi-widget__title" id={headingId}>
            {widget.title}
          </h4>
        </div>
        <div className="bi-widget__actions">
          <button
            type="button"
            className="btn btn--ghost bi-btn-sm"
            onClick={() => onDrill(null)}
            aria-label={`Строки виджета «${widget.title}»`}
          >
            Строки
          </button>
          {canEdit && editing && (
            <button
              type="button"
              className="btn btn--ghost bi-btn-sm"
              onClick={onRemove}
              aria-label={`Убрать виджет «${widget.title}»`}
            >
              Убрать
            </button>
          )}
        </div>
      </header>

      <div className="bi-widget__body">
        {loading && answer == null && (
          <p className="state state--loading bi-widget__state" role="status">
            <span className="spinner" aria-hidden="true" /> Считаю…
          </p>
        )}
        {failure != null && (
          <div className="bi-errorbox">
            <p className="state state--error" role="alert" title={failure.detail}>
              {failure.title}
            </p>
            <button
              type="button"
              className="btn btn--ghost bi-btn-sm"
              onClick={() => void refetch()}
            >
              Повторить
            </button>
          </div>
        )}
        {answer != null && (
          <AnswerBody
            answer={answer}
            kind={widget.kind}
            sliceLabel={sliceLabel}
            canSlice={canSlice}
            compareText={compareText}
            goalLine={goalLine}
            onDrill={onDrill}
          />
        )}
      </div>
    </article>
  )
}

function AnswerBody({
  answer,
  kind,
  sliceLabel,
  canSlice,
  compareText,
  goalLine,
  onDrill,
}: {
  answer: BiAnswer
  kind: BiWidget['kind']
  sliceLabel: string
  canSlice: boolean
  compareText: string | null
  goalLine: string | null
  onDrill: (clickedLabel: string | null) => void
}) {
  if (answer.status === 'UNKNOWN') {
    return (
      <p className="bi-widget__unknown">
        {answer.reason ?? 'Нет данных за выбранный период и фильтры.'}
      </p>
    )
  }

  const items = answer.items

  if (kind === 'KPI') {
    return (
      <div className="bi-kpi">
        <p className="bi-kpi__value" title={answer.detail}>
          {answer.value ?? '—'}
        </p>
        {goalLine != null && <p className="bi-kpi__goal">{goalLine}</p>}
        {compareText != null && <p className="bi-kpi__compare">{compareText}</p>}
      </div>
    )
  }

  if (items.length === 0) {
    return (
      <>
        <p className="bi-widget__unknown">Данных за выбранный период и фильтры нет.</p>
      </>
    )
  }

  if (kind === 'BAR') {
    return (
      <>
        <BarList items={items} canSlice={canSlice} onDrill={onDrill} />
      </>
    )
  }

  if (kind === 'LINE') {
    return (
      <>
        {items.length >= 2 ? (
          <LineChart items={items} title={answer.label} />
        ) : (
          <ItemsTable items={items} sliceLabel={sliceLabel} canSlice={canSlice} onDrill={onDrill} />
        )}
      </>
    )
  }

  if (kind === 'PIE') {
    const positive = items.filter((item) => item.rawValue > 0)
    if (positive.length >= 2) {
      return (
        <>
          <PieChart items={positive} title={answer.label} canSlice={canSlice} onDrill={onDrill} />
        </>
      )
    }
    return (
      <>
        <ItemsTable items={items} sliceLabel={sliceLabel} canSlice={canSlice} onDrill={onDrill} />
      </>
    )
  }

  return (
    <>
      <ItemsTable items={items} sliceLabel={sliceLabel} canSlice={canSlice} onDrill={onDrill} />
    </>
  )
}

function PieChart({
  items,
  title,
  canSlice,
  onDrill,
}: {
  items: readonly BiAnswerItem[]
  title: string
  canSlice: boolean
  onDrill: (clickedLabel: string | null) => void
}) {
  const total = items.reduce((sum, item) => sum + item.rawValue, 0)
  if (total <= 0) {
    return null
  }
  const radius = 42
  const circumference = 2 * Math.PI * radius
  let offset = 0
  const segments = items.map((item, index) => {
    const length = (item.rawValue / total) * circumference
    const segment = {
      item,
      index,
      length,
      offset,
      share: (item.rawValue / total) * 100,
    }
    offset += length
    return segment
  })
  const shareText = (share: number): string => `${share.toFixed(1).replace('.', ',')} %`
  const label = `Круговая диаграмма «${title}»: ${segments
    .map((segment) => `${segment.item.label} — ${segment.item.value} (${shareText(segment.share)})`)
    .join(', ')}`
  return (
    <div className="bi-pie">
      <svg
        className="bi-pie__chart"
        viewBox="0 0 110 110"
        role="img"
        aria-label={label}
        preserveAspectRatio="xMidYMid meet"
      >
        <circle className="bi-pie__track" cx="55" cy="55" r={radius} />
        {segments.map((segment) => (
          <circle
            key={`${segment.item.label}-${segment.index}`}
            className={`bi-pie__slice bi-pie__slice--${segment.index % 5}`}
            cx="55"
            cy="55"
            r={radius}
            fill="none"
            strokeWidth="18"
            strokeDasharray={`${segment.length} ${circumference}`}
            strokeDashoffset={-segment.offset}
            transform="rotate(-90 55 55)"
          />
        ))}
      </svg>
      <ul className="bi-pie__legend">
        {segments.map((segment) => {
          const inner = (
            <>
              <span
                className={`bi-pie__dot bi-pie__slice--${segment.index % 5}`}
                aria-hidden="true"
              />
              <span className="bi-pie__label">{segment.item.label}</span>
              <span className="bi-pie__value">{segment.item.value}</span>
              <span className="bi-pie__share">{shareText(segment.share)}</span>
            </>
          )
          return (
            <li key={`${segment.item.label}-${segment.index}`}>
              {canSlice ? (
                <button
                  type="button"
                  className="bi-pie__row"
                  onClick={() => onDrill(segment.item.label)}
                  aria-label={`${segment.item.label}: ${segment.item.value} (${shareText(segment.share)}). Показать строки`}
                >
                  {inner}
                </button>
              ) : (
                <div className="bi-pie__row">{inner}</div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function BarList({
  items,
  canSlice,
  onDrill,
}: {
  items: readonly BiAnswerItem[]
  canSlice: boolean
  onDrill: (clickedLabel: string | null) => void
}) {
  const maxAbs = items.reduce((best, item) => Math.max(best, Math.abs(item.rawValue)), 0)
  return (
    <ul className="bi-bars">
      {items.map((item, index) => {
        const pct =
          maxAbs > 0 ? Math.max(2, Math.round((Math.abs(item.rawValue) / maxAbs) * 100)) : 0
        const bar = (
          <>
            <span className="bi-bar__head">
              <span className="bi-bar__label">{item.label}</span>
              <span className="bi-bar__value">{item.value}</span>
            </span>
            <span className="bi-bar__track" aria-hidden="true">
              <span className="bi-bar__fill" style={{ width: `${pct}%` }} />
            </span>
          </>
        )
        return (
          <li key={`${item.label}-${index}`} className="bi-bars__item">
            {canSlice ? (
              <button
                type="button"
                className="bi-bar"
                onClick={() => onDrill(item.label)}
                aria-label={`${item.label}: ${item.value}. Показать строки`}
              >
                {bar}
              </button>
            ) : (
              <div className="bi-bar bi-bar--static">{bar}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function ItemsTable({
  items,
  sliceLabel,
  canSlice,
  onDrill,
}: {
  items: readonly BiAnswerItem[]
  sliceLabel: string
  canSlice: boolean
  onDrill: (clickedLabel: string | null) => void
}) {
  const wrap = useOverflowX<HTMLDivElement>()
  return (
    <div
      ref={wrap.ref}
      className="bi-table-wrap"
      tabIndex={wrap.overflows ? 0 : undefined}
      role={wrap.overflows ? 'region' : undefined}
      aria-label={wrap.overflows ? 'Таблица значений, прокручивается по горизонтали' : undefined}
    >
      <table className="bi-table">
        <caption className="vh">Значения по измерению</caption>
        <thead>
          <tr>
            <th scope="col">{sliceLabel}</th>
            <th scope="col" className="bi-num">
              Значение
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            <tr key={`${item.label}-${index}`}>
              <td>
                {canSlice ? (
                  <button
                    type="button"
                    className="bi-table__rowbtn"
                    onClick={() => onDrill(item.label)}
                    aria-label={`${item.label}: ${item.value}. Показать строки`}
                  >
                    {item.label}
                  </button>
                ) : (
                  item.label
                )}
              </td>
              <td className="bi-num">{item.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function shortLabel(text: string, limit = 14): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`
}

function LineChart({ items, title }: { items: readonly BiAnswerItem[]; title: string }) {
  const firstItem = items[0]
  if (firstItem == null) {
    return null
  }
  const width = 320
  const height = 140
  const padX = 14
  const padTop = 12
  const padBottom = 26
  const innerW = width - padX * 2
  const innerH = height - padTop - padBottom
  const values = items.map((item) => item.rawValue)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const step = items.length > 1 ? innerW / (items.length - 1) : 0
  const points = items.map((item, index) => ({
    x: padX + step * index,
    y: padTop + innerH - ((item.rawValue - min) / span) * innerH,
    item,
  }))
  const polyline = points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')
  const first = points[0]
  const last = points[points.length - 1]
  const peak = items.reduce(
    (best, item) => (item.rawValue > best.rawValue ? item : best),
    firstItem,
  )
  const label = `График «${title}»: ${items.length} точек, первая — ${firstItem.label}, последняя — ${last?.item.label ?? ''}, максимум — ${peak.label} (${peak.value})`

  return (
    <svg
      className="bi-line"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
      preserveAspectRatio="xMidYMid meet"
    >
      <line
        className="bi-line__axis"
        x1={padX}
        y1={padTop + innerH}
        x2={width - padX}
        y2={padTop + innerH}
      />
      <polyline className="bi-line__stroke" points={polyline} />
      {points.map((point, index) => (
        <circle
          key={`${point.item.label}-${index}`}
          className="bi-line__dot"
          cx={point.x}
          cy={point.y}
          r="2.6"
        />
      ))}
      {first != null && (
        <text className="bi-line__label" x={first.x} y={height - 8} textAnchor="start">
          {shortLabel(first.item.label)}
        </text>
      )}
      {last != null && points.length > 1 && (
        <text className="bi-line__label" x={last.x} y={height - 8} textAnchor="end">
          {shortLabel(last.item.label)}
        </text>
      )}
    </svg>
  )
}
