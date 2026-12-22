import { useApolloClient, useQuery } from '@apollo/client/react'
import { useCallback, useMemo, useState } from 'react'
import { Pagination } from '../components/Pagination'
import { ExportButton, type ExportColumn } from '../components/ExportButton'
import { Select } from '../components/Select'
import { MetricCard } from '../components/MetricCard'
import { OracleEmpty } from '../components/OracleEmpty'
import { OracleLoader } from '../components/OracleLoader'
import { TrendStrip } from '../components/TrendStrip'
import { useOverflowX } from '../components/bi/useOverflowX'
import { describeError } from '../errors'
import { EXPORT_PAGE_LIMIT } from '../export'
import { CARBON_CLEAN_QUERY, ENERGY_SCREEN_QUERY, type EnergyScreenData } from '../graphql/queries'
import { ENERGY_TREND_QUERY } from '../graphql/trends'
import { fetchExportPage } from '../graphql/page'
import {
  carbonIndexClass,
  carbonIndexLabel,
  CLEAN_WINDOW_MS,
  cleanSlotText,
  fuelLabel,
  fuelShare,
  mixBarClass,
  pickCleanInterval,
  sortFuelMix,
  utcMinuteStamp,
} from '../sources'
import {
  formatCount,
  formatFraction,
  formatLocationTime,
  formatNumber,
  numberFormat,
} from '../format'

const PAGE_LIMIT = 20

const ORDER_OPTIONS = [
  { value: 'INTERVAL_DESC', label: 'по времени ↓' },
  { value: 'INTERVAL_ASC', label: 'по времени ↑' },
  { value: 'FORECAST_DESC', label: 'по прогнозу ↓' },
  { value: 'ACTUAL_DESC', label: 'по факту ↓' },
]

const INDEX_OPTIONS = [
  { value: '', label: 'любой индекс' },
  { value: 'low', label: 'низкий' },
  { value: 'moderate', label: 'умеренный' },
  { value: 'high', label: 'высокий' },
  { value: 'very high', label: 'очень высокий' },
]

type EnergyRow = EnergyScreenData['carbonIntervals']['items'][number]

/** Колонки CSV: прогноз и факт числами, индекс — по-русски, как в таблице. */
const ENERGY_COLUMNS: ExportColumn<EnergyRow>[] = [
  { header: 'Начало (UTC)', text: (row) => formatLocationTime(row.intervalFrom) ?? '' },
  {
    header: 'Прогноз',
    text: (row) => (row.forecast == null ? '' : formatNumber(row.forecast)),
  },
  { header: 'Факт', text: (row) => (row.actual == null ? '' : formatNumber(row.actual)) },
  { header: 'Индекс', text: (row) => (row.index == null ? '' : carbonIndexLabel(row.index)) },
]

/** Углеродоёмкость: текущий интервал, чистое окно, состав генерации и таблица. */
export function EnergyScreen() {
  const [index, setIndex] = useState<string | null>(null)
  const [order, setOrder] = useState('INTERVAL_DESC')
  const [page, setPage] = useState(1)

  const variables = useMemo(
    () => ({
      filter: { index },
      order,
      limit: PAGE_LIMIT,
      offset: (page - 1) * PAGE_LIMIT,
    }),
    [index, order, page],
  )

  const { loading, error, data, refetch } = useQuery(ENERGY_SCREEN_QUERY, {
    variables,
    notifyOnNetworkStatusChange: true,
  })

  // Дневной ряд средней углеродоёмкости (факт).
  const trend = useQuery(ENERGY_TREND_QUERY)

  // Выгрузка: тот же запрос списка, но страницами по EXPORT_PAGE_LIMIT,
  // без кэша — страница собирается на момент нажатия.
  const client = useApolloClient()
  const fetchPage = useCallback(
    (offset: number) =>
      fetchExportPage(
        client,
        ENERGY_SCREEN_QUERY,
        { filter: { index }, order, limit: EXPORT_PAGE_LIMIT, offset },
        (data) => data.carbonIntervals,
      ),
    [client, index, order],
  )

  const intervals = data?.carbonIntervals.items ?? []
  const total = data?.carbonIntervals.total ?? 0
  const stats = data?.carbonStats
  const current = data?.currentInterval.items[0]
  const failure = error ? describeError(error) : null

  // Ближайшее чистое время: прогнозные интервалы ближайших суток одним окном,
  // минимум по прогнозу считает клиент (сортировки FORECAST_ASC в схеме нет).
  const now = useMemo(() => new Date(), [])
  const clean =
    useQuery(CARBON_CLEAN_QUERY, {
      variables: {
        from: utcMinuteStamp(now),
        to: utcMinuteStamp(new Date(now.getTime() + CLEAN_WINDOW_MS)),
      },
    }).data?.cleanInterval.items ?? []
  const cleanSlot = pickCleanInterval(clean, now)
  // В узкой карточке главным числом служит показатель чистоты, время — примечанием.
  const cleanStamp = cleanSlot ? (cleanSlotText(cleanSlot.intervalFrom, now) ?? null) : null
  const cleanClock = cleanStamp?.split(', ')[1] ?? null
  const table = useOverflowX<HTMLDivElement>(intervals.length > 0)

  return (
    <section className="screen">
      <header className="screen__header">
        <h1 className="screen__title">Энергия · углеродоёмкость</h1>
        <p className="screen__hint">
          {stats
            ? `${formatCount(stats.intervals, ['интервал', 'интервала', 'интервалов'])} за 7 дней · Национальная энергосеть Великобритании · гCO₂/кВт·ч`
            : 'Национальная энергосеть Великобритании · гCO₂/кВт·ч'}
        </p>
      </header>

      {stats && (
        <div className="cards cards--six">
          <MetricCard
            label={['Сейчас,', 'факт']}
            value={current?.actual == null ? '—' : numberFormat.format(current.actual)}
            unit="гCO₂/кВт·ч"
            note={
              current?.forecast == null
                ? undefined
                : `прогноз ${numberFormat.format(current.forecast)}`
            }
          />
          <MetricCard
            label={['Прогноз в', 'чистое время']}
            value={cleanSlot?.forecast == null ? '—' : numberFormat.format(cleanSlot.forecast)}
            unit="гCO₂/кВт·ч"
            note={cleanClock ? `${cleanStamp} UTC` : undefined}
          />
          <MetricCard
            label={['Средняя,', 'факт']}
            value={formatFraction(stats.avgActual, 0)}
            unit="гCO₂/кВт·ч"
          />
          <MetricCard
            label={['Средняя,', 'прогноз']}
            value={formatFraction(stats.avgForecast, 0)}
            unit="гCO₂/кВт·ч"
          />
          <MetricCard
            label={['Максимум', 'за 7 дней']}
            value={stats.maxActual == null ? '—' : numberFormat.format(stats.maxActual)}
            unit="гCO₂/кВт·ч"
          />
          <MetricCard
            label={['Минимум', 'за 7 дней']}
            value={stats.minActual == null ? '—' : numberFormat.format(stats.minActual)}
            unit="гCO₂/кВт·ч"
          />
        </div>
      )}

      <TrendStrip
        label="Углеродоёмкость за день"
        unit="гCO₂/кВт·ч"
        points={(trend.data?.carbonDays ?? []).map((entry) => ({
          day: entry.day,
          value: entry.avgActual,
        }))}
        loading={trend.loading}
      />

      {stats && stats.fuelMix.length > 0 && (
        <section className="panel">
          <div className="panel__head">
            <h3 className="panel__title">Состав генерации</h3>
            <span className="panel__hint">в среднем за 7 дней · %</span>
          </div>
          <div className="mix">
            {sortFuelMix(stats.fuelMix).map((part, position) => {
              const share = fuelShare(part)
              return (
                <div key={part.fuel} className="mix__row">
                  <span className="wloc">{fuelLabel(part.fuel)}</span>
                  <span className="mix__track">
                    <span
                      className={mixBarClass(position)}
                      style={{ width: `${Math.min(Math.max(share, 0), 100)}%` }}
                      title={`максимум ${formatFraction(part.maxPerc, 1)} %`}
                    />
                  </span>
                  <span className="mix__value">{formatFraction(share, 1)} %</span>
                </div>
              )
            })}
          </div>
        </section>
      )}

      <div className="toolbar">
        <Select
          className="field field--select"
          ariaLabel="Категория индекса"
          value={index ?? ''}
          options={INDEX_OPTIONS}
          onChange={(next) => {
            setIndex(next === '' ? null : next)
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
        <ExportButton
          source="energy"
          fetchPage={fetchPage}
          filter={{ index }}
          order={order}
          columns={ENERGY_COLUMNS}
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
      {data && intervals.length === 0 && (
        <OracleEmpty title="Нет интервалов" hint="Выберите другую категорию или сортировку." />
      )}

      {data && intervals.length > 0 && (
        <div
          ref={table.ref}
          className="wtable"
          role="table"
          aria-label="Углеродоёмкость по получасовым интервалам"
          tabIndex={table.overflows ? 0 : undefined}
        >
          <div className="wtable__head wtable__head--carbon" role="row">
            <span role="columnheader">Начало (UTC)</span>
            <span role="columnheader">Прогноз</span>
            <span role="columnheader">Факт</span>
            <span role="columnheader">Индекс</span>
          </div>
          {intervals.map((entry) => (
            <div key={entry.id} className="wtable__row wtable__row--carbon" role="row">
              <span className="wdate" role="cell">
                {formatLocationTime(entry.intervalFrom) ?? '—'}
              </span>
              <span role="cell">
                {entry.forecast == null ? '—' : numberFormat.format(entry.forecast)}
              </span>
              <span role="cell">
                {entry.actual == null ? '—' : numberFormat.format(entry.actual)}
              </span>
              <span className={carbonIndexClass(entry.index)} role="cell">
                {carbonIndexLabel(entry.index)}
              </span>
            </div>
          ))}
        </div>
      )}

      {data && <Pagination page={page} total={total} limit={PAGE_LIMIT} onChange={setPage} />}
    </section>
  )
}
