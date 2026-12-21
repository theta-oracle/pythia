import { useQuery } from '@apollo/client/react'
import { useState } from 'react'
import { OracleLoader } from './OracleLoader'
import { useOverflowX } from './bi/useOverflowX'
import { describeError } from '../errors'
import { formatDataUntil, formatDuration, formatRelativeTime, numberFormat } from '../format'
import { isOverloadWaiting } from '../graphql/retry'
import { LIVE_CONTEXT, SOURCE_RUNS_QUERY, type SourceRunItem } from '../graphql/queries'
import { SOURCE_STATUS_LABELS } from '../sources'

/** Строк в журнале на экране. */
const RUNS_LIMIT = 10

/** Переключатель журнала: фильтр уходит переменной в sourceRuns(filter:). */
const RUN_FILTERS = [
  { id: 'all', label: 'все', status: null },
  { id: 'ok', label: 'собрано', status: 'OK' },
  { id: 'failed', label: 'сбои', status: 'FAILED' },
  { id: 'skipped', label: 'паузы', status: 'SKIPPED' },
] as const

type RunFilterId = (typeof RUN_FILTERS)[number]['id']

/**
 * «Журнал сборов» на главном экране: строгая сетка с заголовками колонок —
 * Источник · Статус · Когда · Длительность · Новых · Изменено. Счётчики
 * статусов стоят в самих фильтрах, у сбоев текст ошибки идёт отдельной строкой
 * под запуском. На узком экране таблица прокручивается горизонтально.
 */
export function RunsPanel({ running }: { running: boolean }) {
  const [filterId, setFilterId] = useState<RunFilterId>('all')
  const filter = RUN_FILTERS.find((entry) => entry.id === filterId) ?? RUN_FILTERS[0]

  const { loading, error, data } = useQuery(SOURCE_RUNS_QUERY, {
    variables: { status: filter.status, limit: RUNS_LIMIT },
    pollInterval: running ? 8000 : 30000,
    context: LIVE_CONTEXT,
    // Пока обёртка fetch ждёт Retry-After после перегрузки, опрос приостанавливается.
    skipPollAttempt: () => document.hidden || isOverloadWaiting(),
  })

  const failure = error ? describeError(error) : null
  const runs = data?.runs.items ?? []
  const wrap = useOverflowX<HTMLDivElement>(runs.length > 0)
  const totals: Record<RunFilterId, number> | null = data
    ? {
        all: data.allRuns.total,
        ok: data.okRuns.total,
        failed: data.failedRuns.total,
        skipped: data.skippedRuns.total,
      }
    : null

  return (
    <section className="panel panel--flush runs" aria-label="Журнал сборов">
      <div className="panel__head">
        <h2 className="panel__title">Журнал сборов</h2>
      </div>
      <div className="chips runs__chips" role="group" aria-label="Фильтр журнала">
        {RUN_FILTERS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className={`chip${filterId === entry.id ? ' chip--on' : ''}`}
            aria-pressed={filterId === entry.id}
            onClick={() => setFilterId(entry.id)}
          >
            {entry.label}
            {totals && (
              <span className="runs__count"> {numberFormat.format(totals[entry.id])}</span>
            )}
          </button>
        ))}
      </div>
      {failure && (
        <p className="state state--error" role="alert" title={failure.detail}>
          {failure.title}
        </p>
      )}
      {loading && runs.length === 0 && <OracleLoader text="Читаю журнал…" />}
      {data && runs.length === 0 && (
        <p className="panel__note">Запусков с таким фильтром ещё не было.</p>
      )}
      {runs.length > 0 && (
        <div
          ref={wrap.ref}
          className="runs-scroll"
          tabIndex={wrap.overflows ? 0 : undefined}
          role={wrap.overflows ? 'region' : undefined}
          aria-label={wrap.overflows ? 'Журнал сборов, прокручивается по горизонтали' : undefined}
        >
          <div className="runs-table" role="table" aria-label="Запуски сбора">
            <div className="runs-head" role="row">
              <span role="columnheader">Источник</span>
              <span role="columnheader">Статус</span>
              <span role="columnheader">Когда</span>
              <span className="runs-head__num" role="columnheader">
                Длительность
              </span>
              <span className="runs-head__num" role="columnheader">
                Новых
              </span>
              <span className="runs-head__num" role="columnheader">
                Изменено
              </span>
            </div>
            <ul className="rows" role="rowgroup">
              {runs.map((run) => (
                <RunsRow key={run.id} run={run} />
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  )
}

/** Строка запуска: колонки сетки, у сбоя — текст ошибки отдельной строкой. */
function RunsRow({ run }: { run: SourceRunItem }) {
  const time = formatRelativeTime(run.startedAt) ?? '—'
  const until = formatDataUntil(run.source.dataUntil)
  return (
    <li className="runs-row" role="row">
      <span
        className="runs-row__source"
        role="cell"
        title={until ? `данные до ${until}` : undefined}
      >
        <span className="runs-row__name">{run.source.name}</span>
        {until != null && <span className="vh">, данные до {until}</span>}
      </span>
      <span className={`badge badge--${run.status.toLowerCase()}`} role="cell">
        {SOURCE_STATUS_LABELS[run.status] ?? run.status}
      </span>
      <span className="runs-row__time" role="cell">
        {time}
      </span>
      <span className="runs-row__num" role="cell">
        {formatDuration(run.durationMs)}
      </span>
      <span className="runs-row__num" role="cell">
        {numberFormat.format(run.inserted)}
      </span>
      <span className="runs-row__num" role="cell">
        {numberFormat.format(run.updated)}
      </span>
      {run.error && <span className="runs-row__error">{run.error}</span>}
    </li>
  )
}
