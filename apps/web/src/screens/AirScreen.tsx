import { useApolloClient, useQuery } from '@apollo/client/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pagination } from '../components/Pagination'
import { ChevronIcon } from '../components/Icons'
import { ExportButton, type ExportColumn } from '../components/ExportButton'
import { MetricCard } from '../components/MetricCard'
import { OracleEmpty } from '../components/OracleEmpty'
import { OracleLoader } from '../components/OracleLoader'
import { TrendStrip } from '../components/TrendStrip'
import { useOverflowX } from '../components/bi/useOverflowX'
import { describeError } from '../errors'
import { EXPORT_PAGE_LIMIT } from '../export'
import { AIR_SCREEN_QUERY, type AirScreenData } from '../graphql/queries'
import { AIR_TREND_QUERY } from '../graphql/trends'
import { fetchExportPage } from '../graphql/page'
import { airAqiClass } from '../sources'
import { locationLabel } from '../labels'
import { formatCount, formatFraction, formatLocationTime, numberFormat } from '../format'

const PAGE_LIMIT = 20

type AirRow = AirScreenData['airObservations']['items'][number]

/** Колонки CSV: индекс и частицы числами, час — местным временем. */
const AIR_COLUMNS: ExportColumn<AirRow>[] = [
  { header: 'Час (местное время)', text: (row) => formatLocationTime(row.observedAt) ?? '' },
  {
    header: 'Индекс',
    text: (row) => (row.europeanAqi == null ? '' : numberFormat.format(row.europeanAqi)),
  },
  {
    header: 'PM2,5, мкг/м³',
    text: (row) => (row.pm25 == null ? '' : formatFraction(row.pm25, 1)),
  },
  {
    header: 'PM10, мкг/м³',
    text: (row) => (row.pm10 == null ? '' : formatFraction(row.pm10, 1)),
  },
  { header: 'Локация', text: (row) => locationLabel(row.location.name) },
]

const ORDER_OPTIONS = [
  { value: 'OBSERVED_AT_DESC', label: 'по времени ↓' },
  { value: 'OBSERVED_AT_ASC', label: 'по времени ↑' },
  { value: 'EUROPEAN_AQI_DESC', label: 'по индексу ↓' },
  { value: 'PM25_DESC', label: 'по PM2,5 ↓' },
  { value: 'PM10_DESC', label: 'по PM10 ↓' },
]

/** Качество воздуха по часам: те же локации, что и у погоды. */
export function AirScreen({ initialSearch = '' }: { initialSearch?: string }) {
  const [location, setLocation] = useState<string | null>(null)
  const [order, setOrder] = useState('OBSERVED_AT_DESC')
  const [page, setPage] = useState(1)

  const variables = useMemo(
    () => ({
      statsLocation: location,
      filter: { location },
      order,
      limit: PAGE_LIMIT,
      offset: (page - 1) * PAGE_LIMIT,
    }),
    [location, order, page],
  )

  const { loading, error, data, refetch } = useQuery(AIR_SCREEN_QUERY, {
    variables,
    notifyOnNetworkStatusChange: true,
  })

  // Дневной ряд среднего индекса — следует за выбранной локацией.
  const trend = useQuery(AIR_TREND_QUERY, { variables: { location } })

  // Выгрузка: тот же запрос списка, но страницами по EXPORT_PAGE_LIMIT,
  // без кэша — страница собирается на момент нажатия.
  const client = useApolloClient()
  const fetchPage = useCallback(
    (offset: number) =>
      fetchExportPage(
        client,
        AIR_SCREEN_QUERY,
        {
          statsLocation: location,
          filter: { location },
          order,
          limit: EXPORT_PAGE_LIMIT,
          offset,
        },
        (data) => data.airObservations,
      ),
    [client, location, order],
  )

  // Локация из «Спросить» (#source/air?search=minsk): подставляю один раз,
  // когда список локаций дошёл из ответа.
  const appliedSearch = useRef(false)
  useEffect(() => {
    if (appliedSearch.current || initialSearch === '') {
      return
    }
    if ((data?.airLocations ?? []).some((entry) => entry.name === initialSearch)) {
      appliedSearch.current = true
      setLocation(initialSearch)
    }
  }, [data, initialSearch])

  const observations = data?.airObservations.items ?? []
  const total = data?.airObservations.total ?? 0
  const stats = data?.airStats
  const failure = error ? describeError(error) : null
  const table = useOverflowX<HTMLDivElement>(observations.length > 0)

  return (
    <section className="screen">
      <header className="screen__header">
        <h1 className="screen__title">Воздух · качество по часам</h1>
        <p className="screen__hint">
          {stats
            ? `${formatCount(stats.observations, ['наблюдение', 'наблюдения', 'наблюдений'])} · по всем городам, с 2020 года`
            : 'по всем городам, с 2020 года'}
        </p>
      </header>

      {stats && (
        <div className="cards cards--six">
          <MetricCard
            label={['Индекс,', 'средний']}
            value={formatFraction(stats.avgEuropeanAqi, 1)}
          />
          <MetricCard
            label={['Индекс,', 'максимум']}
            value={stats.maxEuropeanAqi == null ? '—' : numberFormat.format(stats.maxEuropeanAqi)}
          />
          <MetricCard
            label={['PM2,5,', 'средняя']}
            value={formatFraction(stats.avgPm25, 1)}
            unit={stats.avgPm25 == null ? undefined : 'мкг/м³'}
          />
          <MetricCard
            label={['PM2,5,', 'максимум']}
            value={formatFraction(stats.maxPm25, 1)}
            unit={stats.maxPm25 == null ? undefined : 'мкг/м³'}
          />
          <MetricCard
            label={['Выше нормы', 'ВОЗ']}
            value={numberFormat.format(stats.hoursAbovePm25Who)}
            unit="ч"
          />
          <MetricCard
            label={['Наблюдения', 'с 2020 года']}
            value={numberFormat.format(stats.observations)}
          />
        </div>
      )}

      <TrendStrip
        label="Индекс за день"
        digits={1}
        points={(trend.data?.airDays ?? []).map((entry) => ({
          day: entry.day,
          value: entry.avgAqi,
        }))}
        loading={trend.loading}
      />

      <div className="toolbar">
        <label className="field field--select">
          <select
            aria-label="Локация"
            value={location ?? ''}
            onChange={(event) => {
              setLocation(event.target.value === '' ? null : event.target.value)
              setPage(1)
            }}
          >
            <option value="">все локации</option>
            {(data?.airLocations ?? []).map((entry) => (
              <option key={entry.name} value={entry.name}>
                {locationLabel(entry.name)}
              </option>
            ))}
          </select>
          <ChevronIcon />
        </label>
        <label className="field field--select">
          <select
            aria-label="Сортировка"
            value={order}
            onChange={(event) => {
              setOrder(event.target.value)
              setPage(1)
            }}
          >
            {ORDER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <ChevronIcon />
        </label>
        <ExportButton
          source="air"
          fetchPage={fetchPage}
          filter={{ location }}
          order={order}
          columns={AIR_COLUMNS}
        />
        {loading && data != null && <span className="toolbar__updating">обновляю…</span>}
      </div>

      {failure && (
        <div className="errorbox">
          <p className="state state--error" role="alert" title={failure.detail}>
            {failure.title}
          </p>
          <button type="button" className="btn btn--ghost" onClick={() => void refetch()}>
            Повторить
          </button>
        </div>
      )}
      {loading && !data && <OracleLoader />}
      {data && observations.length === 0 && (
        <OracleEmpty title="Нет наблюдений" hint="Выберите другую локацию или сортировку." />
      )}

      {data && observations.length > 0 && (
        <div
          ref={table.ref}
          className="wtable"
          role="table"
          aria-label="Качество воздуха по часам"
          tabIndex={table.overflows ? 0 : undefined}
        >
          <div className="wtable__head wtable__head--air" role="row">
            <span role="columnheader">Час (местное время)</span>
            <span className="wnum" role="columnheader">
              Индекс
            </span>
            <span className="wnum" role="columnheader">
              PM2,5, мкг/м³
            </span>
            <span className="wnum" role="columnheader">
              PM10, мкг/м³
            </span>
            <span role="columnheader">Локация</span>
          </div>
          {observations.map((entry) => (
            <div key={entry.id} className="wtable__row wtable__row--air" role="row">
              <span className="wdate" role="cell">
                {formatLocationTime(entry.observedAt) ?? '—'}
              </span>
              <span className={`${airAqiClass(entry.europeanAqi)} wnum`} role="cell">
                {entry.europeanAqi == null ? '—' : numberFormat.format(entry.europeanAqi)}
              </span>
              <span className="wnum" role="cell">
                {formatFraction(entry.pm25, 1)}
              </span>
              <span className="wnum" role="cell">
                {formatFraction(entry.pm10, 1)}
              </span>
              <span className="wloc" role="cell">
                {locationLabel(entry.location.name)}
              </span>
            </div>
          ))}
        </div>
      )}

      {data && <Pagination page={page} total={total} limit={PAGE_LIMIT} onChange={setPage} />}
    </section>
  )
}
