import { useQuery } from '@apollo/client/react'
import { useEffect, useState } from 'react'
import { MetricCard } from '../components/MetricCard'
import { useOverflowX } from '../components/bi/useOverflowX'
import { OracleEmpty } from '../components/OracleEmpty'
import { OracleLoader } from '../components/OracleLoader'
import { describeError } from '../errors'
import {
  formatCompact,
  formatCount,
  formatDataUntil,
  formatFraction,
  formatTimeAgo,
  numberFormat,
} from '../format'
import { dbStatusLabel, operationLabel, sourcePurposeLabel, subgraphLabel } from '../labels'
import { ABOUT_SOURCES_QUERY } from '../graphql/about'
import { GATEWAY_MONITORING_QUERY, LIVE_CONTEXT } from '../graphql/queries'
import { SOURCE_STATUS_LABELS } from '../sources'

const SUBGRAPH_STATUS: Record<string, { label: string; tone: string }> = {
  ok: { label: 'в порядке', tone: 'ok' },
  degraded: { label: 'с перебоями', tone: 'warn' },
  unhealthy: { label: 'сбой', tone: 'danger' },
  unreachable: { label: 'недоступна', tone: 'danger' },
  unknown: { label: 'неизвестно', tone: 'muted' },
}

const clockFormat = new Intl.DateTimeFormat('ru-RU', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

export function MonitorScreen() {
  const { data, error, refetch } = useQuery(GATEWAY_MONITORING_QUERY, {
    pollInterval: 5000,
    context: LIVE_CONTEXT,
    skipPollAttempt: () => document.hidden,
  })
  const monitoring = data?.gatewayMonitoring ?? null
  const failure = error ? describeError(error) : null
  const sourcesQuery = useQuery(ABOUT_SOURCES_QUERY)
  const sources = sourcesQuery.data?.sources ?? []
  const sourcesFailure = sourcesQuery.error != null ? describeError(sourcesQuery.error) : null
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)

  useEffect(() => {
    if (monitoring) {
      setUpdatedAt(clockFormat.format(new Date()))
    }
  }, [monitoring])

  // Пока вкладка скрыта опрос не ходит (skipPollAttempt); при возврате — обновляем сразу.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (!document.hidden) {
        void refetch()
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [refetch])

  // Таблицы на узком экране прокручиваются — с клавиатуры тоже (tabIndex при переполнении).
  const servicesTable = useOverflowX<HTMLDivElement>(monitoring != null)
  const sourcesTable = useOverflowX<HTMLDivElement>(sources.length > 0 || sourcesFailure != null)
  const gateway = monitoring?.gateway

  return (
    <section className="screen">
      <header className="screen__header">
        <h1 className="screen__title">Мониторинг</h1>
        <p className="screen__hint">
          Шлюз, службы и запросы
          {updatedAt ? ` · обновлено ${updatedAt}` : ''}
          {gateway ? ` · лимит ${gateway.rateLimit.limitRps} запросов/с` : ''}
        </p>
      </header>

      {failure && (
        <p className="state state--error" role="alert" title={failure.detail}>
          {failure.title}
        </p>
      )}
      {!data && !failure && <OracleLoader text="Собираю показания…" />}
      {data && !monitoring && (
        <OracleEmpty
          title="Показатели шлюза недоступны"
          hint="Опрос продолжается — покажу сводку, как только шлюз ответит."
        />
      )}

      {gateway && (
        <div className="cards cards--six">
          <MetricCard label={['Запросов', 'в секунду']} value={formatFraction(gateway.rps, 1)} />
          <MetricCard label={['Всего', 'запросов']} value={formatCompact(gateway.requests)} />
          <MetricCard
            label={['Отклик', 'P95']}
            value={formatFraction(gateway.p95Ms, 1)}
            unit="мс"
          />
          <MetricCard
            label={['Выполняется', 'сейчас']}
            value={numberFormat.format(gateway.inFlight)}
          />
          <MetricCard label={['Попаданий', 'в кэш']} value={formatCompact(gateway.cacheHits)} />
          <MetricCard
            label={['Отклонено', 'лимитом']}
            value={formatCompact(gateway.rateLimit.limitedTotal)}
          />
        </div>
      )}

      {monitoring && (
        <div
          ref={servicesTable.ref}
          className="wtable"
          role="table"
          aria-label="Службы шлюза"
          tabIndex={servicesTable.overflows ? 0 : undefined}
        >
          <div className="wtable__head wtable__head--subgraphs" role="row">
            <span role="columnheader">Служба</span>
            <span role="columnheader">Статус</span>
            <span role="columnheader">Отклик</span>
            <span role="columnheader">База</span>
            <span role="columnheader">Работает</span>
          </div>
          {monitoring.subgraphs.map((subgraph) => {
            const meta = SUBGRAPH_STATUS[subgraph.status] ?? {
              label: 'неизвестно',
              tone: 'muted',
            }
            return (
              <div key={subgraph.name} className="wtable__row wtable__row--subgraphs" role="row">
                <span className="wloc" role="cell">
                  {subgraphLabel(subgraph.name)}
                </span>
                <span role="cell">
                  <span className={`badge badge--${meta.tone}`}>{meta.label}</span>
                </span>
                <span role="cell">
                  {subgraph.latencyMs >= 0 ? `${subgraph.latencyMs} мс` : '—'}
                </span>
                <span role="cell">{dbStatusLabel(subgraph.db)}</span>
                <span role="cell">{formatUptime(subgraph.uptimeSec)}</span>
              </div>
            )
          })}
        </div>
      )}

      {(sources.length > 0 || sourcesFailure != null) && (
        <>
          <div
            ref={sourcesTable.ref}
            className="wtable"
            role="table"
            aria-label="Источники данных"
            tabIndex={sourcesTable.overflows ? 0 : undefined}
          >
            <div className="wtable__head wtable__head--sources" role="row">
              <span role="columnheader">Источник</span>
              <span role="columnheader">Что даёт</span>
              <span role="columnheader">Статус</span>
              <span role="columnheader">Данные до</span>
              <span role="columnheader">Последний сбор</span>
            </div>
            {sources.map((source) => (
              <div key={source.id} className="wtable__row wtable__row--sources" role="row">
                <span className="monitor-src__name" role="cell">
                  {source.name}
                </span>
                <span role="cell">{sourcePurposeLabel(source.id)}</span>
                <span role="cell">
                  <span className={`badge badge--${source.status.toLowerCase()}`}>
                    {SOURCE_STATUS_LABELS[source.status] ?? 'нет данных'}
                  </span>
                </span>
                <span role="cell">{formatDataUntil(source.dataUntil) ?? '—'}</span>
                <span role="cell">{formatTimeAgo(source.lastRunAt) ?? '—'}</span>
              </div>
            ))}
          </div>
          <p className="panel__note">
            Свежесть и статус сбора по всем источникам. Что даёт каждый и его лицензия — в разделе{' '}
            <a href="#about/sources">«Источники и лицензии»</a>.
          </p>
        </>
      )}
      {sourcesQuery.loading && sources.length === 0 && sourcesFailure == null && (
        <OracleLoader text="Читаю источники…" />
      )}
      {sourcesFailure != null && (
        <div className="errorbox">
          <p className="state state--error" role="alert" title={sourcesFailure.detail}>
            Источники не загрузились: {sourcesFailure.title}
          </p>
          <button
            type="button"
            className="btn btn--ghost bi-btn-sm"
            onClick={() => void sourcesQuery.refetch()}
          >
            Повторить
          </button>
        </div>
      )}

      {monitoring && (
        <section className="panel">
          <div className="panel__head">
            <h3 className="panel__title">Последние запросы</h3>
            <span className="panel__hint">
              {formatCount(monitoring.traces.length, ['запрос', 'запроса', 'запросов'])}
            </span>
          </div>
          {monitoring.traces.length === 0 && (
            <p className="panel__note">Запросов пока нет — откройте любой экран с данными.</p>
          )}
          <ul className="traces">
            {monitoring.traces.map((trace) => (
              <li key={trace.traceId} className="trace">
                <span className="trace__operation">
                  <span className="trace__name">{operationLabel(trace.operation)}</span>
                  <span className="trace__meta">
                    {formatFraction(trace.durationMs, 0)} мс · {trace.traceId.slice(0, 8)}
                    {trace.status === 'error' ? ' · с ошибкой' : ''}
                  </span>
                </span>
                <span className="trace__spans">
                  {trace.fromCache && <span className="badge badge--muted">кэш</span>}
                  {trace.error && (
                    <span className="badge badge--danger" title={trace.error}>
                      ошибка
                    </span>
                  )}
                  {trace.spans.map((span, index) => (
                    <span
                      key={`${span.subgraph}-${index}`}
                      className={`spanchip${span.error ? ' spanchip--error' : ''}`}
                      title={
                        span.error ??
                        `${subgraphLabel(span.subgraph)}: ${formatFraction(span.durationMs, 1)} мс`
                      }
                    >
                      {subgraphLabel(span.subgraph)} {formatFraction(span.durationMs, 0)} мс
                      {span.error != null && <span className="vh">, ошибка: {span.error}</span>}
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  )
}

function formatUptime(seconds: number): string {
  if (seconds < 60) {
    return `${seconds} с`
  }
  if (seconds < 3600) {
    return `${Math.floor(seconds / 60)} мин`
  }
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  return minutes === 0 ? `${hours} ч` : `${hours} ч ${minutes} мин`
}
