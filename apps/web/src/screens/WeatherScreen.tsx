import { useApolloClient, useQuery } from '@apollo/client/react'
import { useCallback, useMemo, useState } from 'react'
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
import { WEATHER_SCREEN_QUERY, type WeatherScreenData } from '../graphql/queries'
import { WEATHER_TREND_QUERY } from '../graphql/trends'
import { fetchExportPage } from '../graphql/page'
import { locationLabel } from '../labels'
import {
  formatCount,
  formatFraction,
  formatLocationTime,
  formatTemperature,
  numberFormat,
} from '../format'

const PAGE_LIMIT = 20

type WeatherRow = WeatherScreenData['weatherObservations']['items'][number]

/** Колонки CSV: единицы в заголовках, числа с запятой, час — местным временем. */
const WEATHER_COLUMNS: ExportColumn<WeatherRow>[] = [
  { header: 'Час (местное время)', text: (row) => formatLocationTime(row.observedAt) ?? '' },
  {
    header: 'Температура, °C',
    text: (row) => (row.temperature == null ? '' : formatFraction(row.temperature, 1)),
  },
  {
    header: 'Влажность, %',
    text: (row) => (row.humidity == null ? '' : formatFraction(row.humidity, 0)),
  },
  {
    header: 'Осадки, мм',
    text: (row) => (row.precipitation == null ? '' : formatFraction(row.precipitation, 1)),
  },
  {
    header: 'Ветер, м/с',
    text: (row) => (row.windSpeed == null ? '' : formatFraction(row.windSpeed, 1)),
  },
  { header: 'Локация', text: (row) => locationLabel(row.location.name) },
]

const ORDER_OPTIONS = [
  { value: 'OBSERVED_AT_DESC', label: 'по дате ↓' },
  { value: 'OBSERVED_AT_ASC', label: 'по дате ↑' },
  { value: 'TEMPERATURE_DESC', label: 'по теплу ↓' },
  { value: 'TEMPERATURE_ASC', label: 'по холоду ↑' },
  { value: 'WIND_SPEED_DESC', label: 'по ветру ↓' },
  { value: 'PRECIPITATION_DESC', label: 'по осадкам ↓' },
]

function temperatureClass(value: number | null): string {
  if (value == null) {
    return 'wtemp'
  }
  if (value >= 22) {
    return 'wtemp wtemp--hot'
  }
  if (value <= 0) {
    return 'wtemp wtemp--cold'
  }
  return 'wtemp'
}

export function WeatherScreen() {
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

  const { loading, error, data, refetch } = useQuery(WEATHER_SCREEN_QUERY, {
    variables,
    notifyOnNetworkStatusChange: true,
  })

  // Дневной ряд средней температуры — следует за выбранной локацией.
  const trend = useQuery(WEATHER_TREND_QUERY, { variables: { location } })

  // Выгрузка: тот же запрос списка, но страницами по EXPORT_PAGE_LIMIT,
  // без кэша — страница собирается на момент нажатия.
  const client = useApolloClient()
  const fetchPage = useCallback(
    (offset: number) =>
      fetchExportPage(
        client,
        WEATHER_SCREEN_QUERY,
        {
          statsLocation: location,
          filter: { location },
          order,
          limit: EXPORT_PAGE_LIMIT,
          offset,
        },
        (data) => data.weatherObservations,
      ),
    [client, location, order],
  )

  const observations = data?.weatherObservations.items ?? []
  const total = data?.weatherObservations.total ?? 0
  const stats = data?.weatherStats
  const failure = error ? describeError(error) : null
  const table = useOverflowX<HTMLDivElement>(observations.length > 0)

  return (
    <section className="screen">
      <header className="screen__header">
        <h1 className="screen__title">Погода · архив по часам</h1>
        <p className="screen__hint">
          {stats
            ? `${formatCount(stats.observations, ['наблюдение', 'наблюдения', 'наблюдений'])} · по всем городам, с 2010 года`
            : 'по всем городам, с 2010 года'}
        </p>
      </header>

      {stats && (
        <div className="cards cards--six">
          <MetricCard
            label={['Температура,', 'средняя']}
            value={formatFraction(stats.avgTemperature, 1)}
            unit={stats.avgTemperature == null ? undefined : '°C'}
          />
          <MetricCard
            label={['Температура,', 'минимум']}
            value={formatFraction(stats.minTemperature, 1)}
            unit={stats.minTemperature == null ? undefined : '°C'}
          />
          <MetricCard
            label={['Температура,', 'максимум']}
            value={formatFraction(stats.maxTemperature, 1)}
            unit={stats.maxTemperature == null ? undefined : '°C'}
          />
          <MetricCard
            label={['Ветер,', 'максимум']}
            value={stats.maxWindSpeed == null ? '—' : formatFraction(stats.maxWindSpeed, 1)}
            unit={stats.maxWindSpeed == null ? undefined : 'м/с'}
          />
          <MetricCard
            label={['Осадки,', 'сумма']}
            value={
              stats.totalPrecipitation == null ? '—' : formatFraction(stats.totalPrecipitation, 0)
            }
            unit={stats.totalPrecipitation == null ? undefined : 'мм'}
          />
          <MetricCard
            label={['Наблюдения', 'с 2010 года']}
            value={numberFormat.format(stats.observations)}
          />
        </div>
      )}

      <TrendStrip
        label="Температура за день"
        unit="°C"
        digits={1}
        compare="difference"
        points={(trend.data?.weatherDays ?? []).map((entry) => ({
          day: entry.day,
          value: entry.avgTemperature,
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
            {(data?.weatherLocations ?? []).map((entry) => (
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
          source="weather"
          fetchPage={fetchPage}
          filter={{ location }}
          order={order}
          columns={WEATHER_COLUMNS}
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
          aria-label="Погода по часам"
          tabIndex={table.overflows ? 0 : undefined}
        >
          <div className="wtable__head" role="row">
            <span role="columnheader">Час (местное время)</span>
            <span className="wnum" role="columnheader">
              Температура
            </span>
            <span className="wnum" role="columnheader">
              Влажность
            </span>
            <span className="wnum" role="columnheader">
              Осадки
            </span>
            <span className="wnum" role="columnheader">
              Ветер
            </span>
            <span role="columnheader">Локация</span>
          </div>
          {observations.map((entry) => (
            <div
              key={`${entry.location.name}-${entry.observedAt}`}
              className="wtable__row"
              role="row"
            >
              <span className="wdate" role="cell">
                {formatLocationTime(entry.observedAt) ?? '—'}
              </span>
              <span className={`${temperatureClass(entry.temperature)} wnum`} role="cell">
                {formatTemperature(entry.temperature)}
              </span>
              <span className="wnum" role="cell">
                {entry.humidity == null ? '—' : `${formatFraction(entry.humidity, 0)} %`}
              </span>
              <span className="wnum" role="cell">
                {entry.precipitation == null ? '—' : `${formatFraction(entry.precipitation, 1)} мм`}
              </span>
              <span className="wnum" role="cell">
                {entry.windSpeed == null ? '—' : `${formatFraction(entry.windSpeed, 1)} м/с`}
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
