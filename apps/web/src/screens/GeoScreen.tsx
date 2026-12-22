import { useApolloClient, useQuery } from '@apollo/client/react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pagination } from '../components/Pagination'
import { ExternalIcon, SearchIcon } from '../components/Icons'
import { ExportButton, type ExportColumn } from '../components/ExportButton'
import { Select } from '../components/Select'
import { MetricCard } from '../components/MetricCard'
import { OracleEmpty } from '../components/OracleEmpty'
import { OracleLoader } from '../components/OracleLoader'
import { TrendStrip } from '../components/TrendStrip'
import { describeError } from '../errors'
import { EXPORT_PAGE_LIMIT } from '../export'
import { GEO_SCREEN_QUERY, QUAKE_DETAIL_QUERY, type GeoScreenData } from '../graphql/queries'
import { GEO_TREND_QUERY } from '../graphql/trends'
import { fetchExportPage } from '../graphql/page'
import { quakeDepthText, quakeMagText, quakeMetaText } from '../sources'
import {
  formatCount,
  formatFraction,
  formatLocationTime,
  formatNumber,
  numberFormat,
} from '../format'

const PAGE_LIMIT = 20

type GeoRow = GeoScreenData['quakeEvents']['items'][number]

/** Колонки CSV: место по-русски, магнитуда и глубина с запятой, время — «8 дек, 14:00». */
const GEO_COLUMNS: ExportColumn<GeoRow>[] = [
  { header: 'Место', text: (row) => row.placeLabel ?? row.place ?? '' },
  { header: 'Магнитуда', text: (row) => (row.mag == null ? '' : formatFraction(row.mag, 1)) },
  { header: 'Время (UTC)', text: (row) => formatLocationTime(row.time) ?? '' },
  {
    header: 'Глубина, км',
    text: (row) => (row.depth == null ? '' : formatFraction(row.depth, 1)),
  },
  { header: 'Цунами', text: (row) => (row.tsunami ? 'да' : 'нет') },
  { header: 'Значимость', text: (row) => (row.sig == null ? '' : formatNumber(row.sig)) },
  { header: 'Ссылка', text: (row) => row.url ?? '' },
]

const ORDER_OPTIONS = [
  { value: 'TIME_DESC', label: 'по времени ↓' },
  { value: 'TIME_ASC', label: 'по времени ↑' },
  { value: 'MAG_DESC', label: 'по магнитуде ↓' },
  { value: 'MAG_ASC', label: 'по магнитуде ↑' },
  { value: 'SIG_DESC', label: 'по значимости ↓' },
]

const MAG_OPTIONS = [
  { value: '', label: 'любая магнитуда' },
  { value: '3', label: 'М ≥ 3' },
  { value: '4', label: 'М ≥ 4' },
  { value: '4.5', label: 'М ≥ 4,5' },
  { value: '5', label: 'М ≥ 5' },
  { value: '6', label: 'М ≥ 6' },
]

/** Землетрясения USGS: агрегаты за 30 дней и список событий с фильтрами. */
export function GeoScreen({ initialSearch = '' }: { initialSearch?: string }) {
  const [searchInput, setSearchInput] = useState(initialSearch)
  const [search, setSearch] = useState(initialSearch)
  const [magGte, setMagGte] = useState<number | null>(null)
  const [order, setOrder] = useState('TIME_DESC')
  const [page, setPage] = useState(1)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput)
      setPage(1)
    }, 400)
    return () => clearTimeout(timer)
  }, [searchInput])

  const variables = useMemo(
    () => ({
      filter: { search: search.length > 0 ? search : null, magGte },
      order,
      limit: PAGE_LIMIT,
      offset: (page - 1) * PAGE_LIMIT,
    }),
    [search, magGte, order, page],
  )

  const { loading, error, data, refetch } = useQuery(GEO_SCREEN_QUERY, {
    variables,
    notifyOnNetworkStatusChange: true,
  })

  // Дневной ряд числа событий — пустой день честно ноль.
  const trend = useQuery(GEO_TREND_QUERY)

  // Выгрузка: тот же запрос списка, но страницами по EXPORT_PAGE_LIMIT,
  // без кэша — страница собирается на момент нажатия.
  const client = useApolloClient()
  const fetchPage = useCallback(
    (offset: number) =>
      fetchExportPage(
        client,
        GEO_SCREEN_QUERY,
        {
          filter: { search: search.length > 0 ? search : null, magGte },
          order,
          limit: EXPORT_PAGE_LIMIT,
          offset,
        },
        (data) => data.quakeEvents,
      ),
    [client, search, magGte, order],
  )

  const events = data?.quakeEvents.items ?? []
  const total = data?.quakeEvents.total ?? 0
  const stats = data?.quakeStats
  const latest = data?.latestQuake.items[0]
  // В узкой карточке помещается только время: дата и страна уходят в примечание,
  // полное место — в первой строке списка.
  const latestLabel = latest?.placeLabel ?? latest?.place ?? null
  const latestStamp = latest?.time ? (formatLocationTime(latest.time) ?? null) : null
  const latestDay = latestStamp?.split(', ')[0] ?? null
  const latestClock = latestStamp?.split(', ')[1] ?? null
  const latestRegion = latestLabel?.includes(', ')
    ? (latestLabel.slice(latestLabel.lastIndexOf(', ') + 2) ?? null)
    : latestLabel
  const failure = error ? describeError(error) : null
  const updating = loading && data != null
  const filtered = search.length > 0 || magGte != null

  const resetFilters = () => {
    setSearchInput('')
    setSearch('')
    setMagGte(null)
    setOrder('TIME_DESC')
    setPage(1)
  }

  return (
    <section className="screen">
      <header className="screen__header">
        <h1 className="screen__title">Землетрясения · USGS</h1>
        <p
          className="screen__hint"
          title={stats?.maxMagPlaceLabel ?? stats?.maxMagPlace ?? undefined}
        >
          {stats
            ? `${formatCount(stats.events, ['событие', 'события', 'событий'])} за 30 дней${
                stats.maxMag != null
                  ? ` · максимальная магнитуда ${formatFraction(stats.maxMag, 1)}${
                      stats.maxMagPlace ? ` — ${stats.maxMagPlaceLabel ?? stats.maxMagPlace}` : ''
                    }`
                  : ''
              }`
            : 'данные USGS, магнитуды и места событий'}
        </p>
      </header>

      {stats && (
        <div className="cards cards--six">
          <MetricCard label={['События', 'за 30 дней']} value={numberFormat.format(stats.events)} />
          <MetricCard label={['Магнитуда,', 'средняя']} value={formatFraction(stats.avgMag, 1)} />
          <MetricCard label={['Магнитуда,', 'максимум']} value={formatFraction(stats.maxMag, 1)} />
          <MetricCard
            label={['С отметкой', 'цунами']}
            value={numberFormat.format(stats.tsunamiEvents)}
          />
          <MetricCard
            label={['Последнее', 'событие']}
            value={latestClock ?? '—'}
            unit={latestClock ? 'UTC' : undefined}
            note={[latestDay, latestRegion].filter(Boolean).join(' · ') || undefined}
          />
          <MetricCard
            label={['Дней', 'с событиями']}
            value={numberFormat.format(stats.byDay.length)}
          />
        </div>
      )}

      <TrendStrip
        label="События за день"
        points={(trend.data?.quakeDays ?? []).map((entry) => ({
          day: entry.day,
          value: entry.events,
        }))}
        loading={trend.loading}
      />

      <div className="toolbar">
        <label className="field field--search">
          <SearchIcon />
          <input
            type="search"
            aria-label="Поиск по месту"
            placeholder="Поиск по месту…"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </label>
        <Select
          className="field field--select"
          ariaLabel="Минимальная магнитуда"
          value={magGte == null ? '' : String(magGte)}
          options={MAG_OPTIONS}
          onChange={(next) => {
            setMagGte(next === '' ? null : Number(next))
            setPage(1)
          }}
        />
        <Select
          className="field field--select"
          ariaLabel="Сортировка"
          value={order}
          options={ORDER_OPTIONS}
          onChange={(next) => {
            setOrder(next)
            setPage(1)
          }}
        />
        {filtered && (
          <button className="btn btn--ghost" type="button" onClick={resetFilters}>
            Сбросить фильтры
          </button>
        )}
        <ExportButton
          source="earthquakes"
          fetchPage={fetchPage}
          filter={{ search: search.length > 0 ? search : null, magGte }}
          order={order}
          columns={GEO_COLUMNS}
        />
        {updating && <span className="toolbar__updating">обновляю…</span>}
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
      {data && events.length === 0 && (
        <OracleEmpty title="Событий не нашлось" hint="Ослабьте фильтры или измените запрос." />
      )}

      {data && events.length > 0 && (
        <div className="panel panel--flush">
          <ul className="rows">
            {events.map((event) => (
              <li key={event.id} className="row">
                <button
                  className="row__main"
                  type="button"
                  onClick={() => setExpandedId(expandedId === event.id ? null : event.id)}
                  aria-expanded={expandedId === event.id}
                >
                  <span className="row__title" title={event.place ?? undefined}>
                    {event.placeLabel ?? event.place ?? 'Место не указано'}
                  </span>
                  <span className="row__meta">{quakeMetaText(event)}</span>
                </button>
                {event.url && (
                  <a
                    className="iconbtn"
                    href={event.url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Страница события на сайте USGS"
                    title="Страница события на сайте USGS"
                  >
                    <ExternalIcon />
                  </a>
                )}
                {expandedId === event.id && <QuakeDetail id={event.id} />}
              </li>
            ))}
          </ul>
        </div>
      )}

      {data && <Pagination page={page} total={total} limit={PAGE_LIMIT} onChange={setPage} />}
    </section>
  )
}

function QuakeDetail({ id }: { id: string }) {
  const { loading, error, data } = useQuery(QUAKE_DETAIL_QUERY, { variables: { id } })

  if (loading) {
    return <div className="detail detail--muted">Спрашиваю оракула…</div>
  }
  if (error) {
    const failure = describeError(error)
    return (
      <div className="detail detail--error" title={failure.detail}>
        {failure.title}
      </div>
    )
  }
  const event = data?.quakeEvent
  if (!event) {
    return <div className="detail detail--muted">Событие не найдено.</div>
  }

  return (
    <div className="detail">
      <div className="detail__author">
        <span className="detail__author-name">{quakeMagText(event.mag)}</span>
        <span className="detail__author-meta">
          значимость {event.sig == null ? '—' : numberFormat.format(event.sig)} · пересмотрено{' '}
          {event.updated != null && formatLocationTime(event.updated) != null
            ? `${formatLocationTime(event.updated)} UTC`
            : '—'}{' '}
          · {quakeDepthText(event.depth)}
          {event.tsunami ? ' · угроза цунами' : ''}
        </span>
      </div>
      <p className="detail__label">Страница события</p>
      <ul className="detail__stories">
        <li>
          <span>USGS</span>
          {event.url ? (
            <a href={event.url} target="_blank" rel="noreferrer">
              earthquake.usgs.gov
            </a>
          ) : (
            <span className="detail__points">—</span>
          )}
        </li>
      </ul>
    </div>
  )
}
