import { useQuery } from '@apollo/client/react'
import { useEffect, useRef, useState } from 'react'
import { ThetaMark } from '../components/Brand'
import { InsightsPanel } from '../components/InsightsPanel'
import { MetricCard } from '../components/MetricCard'
import { OracleLoader } from '../components/OracleLoader'
import { RunsPanel } from '../components/RunsPanel'
import { describeError } from '../errors'
import {
  formatDataUntil,
  formatDateTime,
  formatTimeAgo,
  genitiveForm,
  numberFormat,
} from '../format'
import { isOverloadWaiting } from '../graphql/retry'
import { LIVE_CONTEXT, PYTHIA_HOME_QUERY, COLLECTOR_STATE_QUERY } from '../graphql/queries'
import { sourceKindLabel } from '../labels'
import { mergeInsights } from '../insights'
import { ratioText, SOURCE_STATUS_LABELS, sourceHost } from '../sources'

export function HomeScreen() {
  // Пока идёт сбор, точка теты в заголовке «ищет» ответ; когда данные собраны — встаёт в центр.
  // Состояние берём из кэша: его обновляет опрос кнопки «Собрать данные» в шапке.
  const { data: collector } = useQuery(COLLECTOR_STATE_QUERY, { fetchPolicy: 'cache-only' })
  const running = collector?.collectorState.running ?? false

  const { loading, error, data, refetch } = useQuery(PYTHIA_HOME_QUERY, {
    pollInterval: running ? 8000 : 30000,
    context: LIVE_CONTEXT,
    // Пока обёртка fetch ждёт Retry-After после перегрузки шлюза, опрос молчит.
    skipPollAttempt: () => document.hidden || isOverloadWaiting(),
  })

  // Сбор только что запустился — не ждём ближайшего тика, обновляем сводку сразу.
  const prevRunning = useRef(false)
  useEffect(() => {
    if (running && !prevRunning.current) {
      void refetch()
    }
    prevRunning.current = running
  }, [running, refetch])

  const sources = data?.sources ?? []
  const insights = data ? mergeInsights(data) : []
  const totalRecords = sources.reduce((sum, source) => sum + source.records, 0)
  // «Источники собраны без ошибок»: сколько источников имеют статус «собрано».
  const collected = sources.filter((source) => source.status === 'OK').length
  const latestRun = sources
    .map((source) => source.lastRunAt)
    .filter((value): value is string => value != null)
    .sort()
    .at(-1)

  // Пока идёт сбор, точка теты в заголовке «ищет» ответ; когда данные собраны — встаёт в центр.
  const wasRunning = useRef(false)
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (running) {
      wasRunning.current = true
      setSettled(false)
      return
    }
    if (!wasRunning.current) {
      return
    }
    wasRunning.current = false
    setSettled(true)
    const timer = setTimeout(() => setSettled(false), 900)
    return () => clearTimeout(timer)
  }, [running])
  const heroState = running ? ' hero--running' : settled ? ' hero--settled' : ''

  return (
    <>
      <section className={`hero${heroState}`} aria-labelledby="hero-title">
        <span className="hero__kicker">Оракул над данными · GraphQL</span>
        <h1 className="hero__title" id="hero-title">
          Много источников
          <span className="vh"> — </span>
          <ThetaMark className="hero__theta" />
          <br />
          один ответ
        </h1>
        <p className="hero__lead">
          {sources.length > 0
            ? `Pythia сама собирает данные из ${numberFormat.format(sources.length)} ${genitiveForm(sources.length, 'открытого источника', 'открытых источников')} и отвечает на вопросы через GraphQL. Ничего не нужно настраивать.`
            : 'Pythia сама собирает данные из открытых источников и отвечает на вопросы через GraphQL. Ничего не нужно настраивать.'}
        </p>
        <p className="hero__caption">
          {error
            ? 'Сводка источников сейчас недоступна'
            : loading
              ? 'Оракул подсчитывает записи…'
              : latestRun
                ? `Последний сбор · ${formatDateTime(latestRun)}`
                : 'Сбор ещё не запускался'}
        </p>
        <p className="hero__caption">
          <a className="source-link" href="#welcome">
            Что умеет Pythia и как считается честность →
          </a>
        </p>
      </section>

      {error && (
        <div className="errorbox">
          <p className="state state--error" role="alert" title={describeError(error).detail}>
            Оракул молчит: {describeError(error).title}
          </p>
          <button type="button" className="btn btn--ghost" onClick={() => void refetch()}>
            Повторить
          </button>
        </div>
      )}

      <section className="cards" aria-label="Сводка">
        <MetricCard
          label="Записи в хранилище"
          value={data != null ? numberFormat.format(totalRecords) : '—'}
        />
        <MetricCard
          label="Открытые источники"
          value={data != null ? numberFormat.format(sources.length) : '—'}
        />
        <MetricCard
          label="Источники собраны без ошибок"
          value={data != null ? ratioText(collected, sources.length) : '—'}
        />
      </section>

      {/* Наблюдения — смысл чисел, поэтому идут сразу за карточками: тихая строка, не лента. */}
      {insights.length > 0 && <InsightsPanel insights={insights} />}

      <section className="panel">
        <div className="panel__head">
          <h2 className="panel__title">Источники данных</h2>
        </div>
        {loading && <OracleLoader />}
        {data && (
          <ul className="rows">
            {sources.map((source) => {
              const ago = formatTimeAgo(source.lastRunAt)
              const until = formatDataUntil(source.dataUntil)
              // «Обновлён» — только когда последний запуск собрался без ошибок.
              const lead = source.status === 'OK' ? 'собран' : 'последний сбор'
              const freshness = [ago && `${lead} ${ago}`, until && `данные до ${until}`]
                .filter((part): part is string => part != null)
                .join(' · ')
              return (
                <li key={source.id} className="row row--static">
                  <span className="row__main">
                    <span className="row__title">
                      {source.name}
                      {freshness && <span className="row__meta">{freshness}</span>}
                      {(source.url || source.license) && (
                        <span className="row__meta">
                          {source.url && (
                            <a
                              className="source-link"
                              href={source.url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {sourceHost(source.url) ?? source.url}
                            </a>
                          )}
                          {source.url && source.license ? ' · ' : ''}
                          {source.license}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="badge">{sourceKindLabel(source.kind)}</span>
                  <span className={`badge badge--${source.status.toLowerCase()}`}>
                    {SOURCE_STATUS_LABELS[source.status] ?? source.status}
                  </span>
                  <span className="row__records">{numberFormat.format(source.records)}</span>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {/* Журнал сборов — под списком источников: последние запуски коллектора. */}
      <RunsPanel running={running} />
    </>
  )
}
