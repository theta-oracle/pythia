import { useApolloClient, useQuery } from '@apollo/client/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pagination } from '../components/Pagination'
import { SearchIcon } from '../components/Icons'
import { ExportButton, type ExportColumn } from '../components/ExportButton'
import { Select } from '../components/Select'
import { MetricCard } from '../components/MetricCard'
import { OracleEmpty } from '../components/OracleEmpty'
import { OracleLoader } from '../components/OracleLoader'
import { TrendStrip } from '../components/TrendStrip'
import { useOverflowX } from '../components/bi/useOverflowX'
import { describeError } from '../errors'
import { EXPORT_PAGE_LIMIT } from '../export'
import { FX_DAY_QUERY, FX_SCREEN_QUERY, type FxScreenData } from '../graphql/queries'
import { FX_TREND_QUERY } from '../graphql/trends'
import { fetchExportPage } from '../graphql/page'
import { dayChangePct, fxDayText } from '../sources'
import { formatCount, formatFraction, formatPercent, numberFormat } from '../format'

const PAGE_LIMIT = 20

type FxRow = FxScreenData['fxHistory']['items'][number]

/** Курсы ЕЦБ к евро: день, история и изменение за 7 и 30 дней. */
export function FxScreen({ initialSearch = '' }: { initialSearch?: string }) {
  const [currency, setCurrency] = useState('USD')
  const [searchInput, setSearchInput] = useState(initialSearch)
  const [search, setSearch] = useState(initialSearch)
  const [page, setPage] = useState(1)

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput)
      setPage(1)
    }, 400)
    return () => clearTimeout(timer)
  }, [searchInput])

  const variables = useMemo(
    () => ({
      currency,
      search: search.length > 0 ? search : null,
      limit: PAGE_LIMIT,
      offset: (page - 1) * PAGE_LIMIT,
    }),
    [currency, search, page],
  )

  const { loading, error, data, refetch } = useQuery(FX_SCREEN_QUERY, {
    variables,
    notifyOnNetworkStatusChange: true,
  })

  // Дневной ряд курса пары — следует за выбранной валютой.
  const trend = useQuery(FX_TREND_QUERY, { variables: { currency } })

  // Выгрузка: тот же запрос списка, но страницами по EXPORT_PAGE_LIMIT,
  // без кэша — страница собирается на момент нажатия.
  const client = useApolloClient()
  const fetchPage = useCallback(
    (offset: number) =>
      fetchExportPage(
        client,
        FX_SCREEN_QUERY,
        { currency, search: null, limit: EXPORT_PAGE_LIMIT, offset },
        (data) => data.fxHistory,
      ),
    [client, currency],
  )

  // Список идёт от свежих дат: сосед справа — предыдущий рабочий день,
  // поэтому «за день» считается по соседней строке, как на экране.
  const columns = useMemo<ExportColumn<FxRow>[]>(
    () => [
      { header: 'День', text: (row) => fxDayText(row.date) },
      {
        header: `Курс EUR → ${currency}`,
        text: (row) => (row.rate == null ? '' : formatFraction(row.rate, 4)),
      },
      {
        header: 'За день, %',
        text: (row, index, rows) =>
          formatPercent(dayChangePct(rows[index + 1]?.rate ?? null, row.rate)),
      },
    ],
    [currency],
  )

  // Валюта из «Спросить» (#source/finance?search=USD): подставляю один раз,
  // когда список валют дошёл из ответа.
  const appliedSearch = useRef(false)
  useEffect(() => {
    if (appliedSearch.current || initialSearch === '') {
      return
    }
    if ((data?.fxCurrencies.items ?? []).some((entry) => entry.code === initialSearch)) {
      appliedSearch.current = true
      setCurrency(initialSearch)
    }
  }, [data, initialSearch])

  const history = data?.fxHistory.items ?? []
  const total = data?.fxHistory.total ?? 0
  const latest = data?.fxLatest.items[0]
  const stats7 = data?.fxStats7
  const stats30 = data?.fxStats30
  const currencies = data?.fxCurrencies.items ?? []
  const failure = error ? describeError(error) : null

  // Курсы всех валют на последнюю дату — второй проход, когда дата известна.
  const latestDate = latest?.date ?? null
  const day = useQuery(FX_DAY_QUERY, {
    variables: { date: latestDate ?? '' },
    skip: latestDate == null,
  })
  const historyTable = useOverflowX<HTMLDivElement>(history.length > 0)
  const dayTable = useOverflowX<HTMLDivElement>((day.data?.fxDay.items.length ?? 0) > 0)

  const pickCurrency = (code: string) => {
    setCurrency(code)
    setPage(1)
  }

  return (
    <section className="screen">
      <header className="screen__header">
        <h1 className="screen__title">Курсы · ЕЦБ к евро</h1>
        <p className="screen__hint">
          {latest
            ? `${currency} · последняя котировка ${fxDayText(latest.date)} · база — евро`
            : 'Европейский центральный банк через Frankfurter · база — евро'}
        </p>
      </header>

      {stats7 && stats30 && (
        <div className="cards cards--six">
          <MetricCard
            label={['Курс', `EUR → ${currency}`]}
            value={formatFraction(latest?.rate ?? null, 4)}
          />
          <MetricCard label={['Изменение', 'за 7 дней']} value={formatPercent(stats7.changePct)} />
          <MetricCard
            label={['Изменение', 'за 30 дней']}
            value={formatPercent(stats30.changePct)}
          />
          <MetricCard
            label={['Минимум', 'за 30 дней']}
            value={formatFraction(stats30.minRate, 4)}
            note={stats30.minRateDate ? fxDayText(stats30.minRateDate) : undefined}
          />
          <MetricCard
            label={['Максимум', 'за 30 дней']}
            value={formatFraction(stats30.maxRate, 4)}
            note={stats30.maxRateDate ? fxDayText(stats30.maxRateDate) : undefined}
          />
          <MetricCard
            label={['Котировок', 'за 30 дней']}
            value={numberFormat.format(stats30.rates)}
            note="по рабочим дням"
          />
        </div>
      )}

      <TrendStrip
        label="Курс за день"
        digits={4}
        points={(trend.data?.fxDays ?? []).map((entry) => ({
          day: entry.day,
          value: entry.rate,
        }))}
        loading={trend.loading}
      />

      <div className="toolbar">
        <label className="field field--search">
          <SearchIcon />
          <input
            type="search"
            aria-label="Поиск по валюте"
            placeholder="Поиск по валюте…"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </label>
        <Select
          className="field field--select"
          ariaLabel="Валюта"
          value={currency}
          options={[
            ...(currencies.some((entry) => entry.code === currency)
              ? []
              : [{ value: currency, label: currency }]),
            ...currencies.map((entry) => ({ value: entry.code, label: entry.code })),
          ]}
          onChange={pickCurrency}
        />
        <ExportButton
          source="fx"
          fetchPage={fetchPage}
          filter={{ currency }}
          order="DATE_DESC"
          columns={columns}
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
      {data && history.length === 0 && (
        <OracleEmpty
          title="Котировок нет"
          hint="Выберите другую валюту — в выходные и праздники ЕЦБ котировок не публикует."
        />
      )}

      {data && history.length > 0 && (
        <div
          ref={historyTable.ref}
          className="wtable"
          role="table"
          aria-label="Курс по дням"
          tabIndex={historyTable.overflows ? 0 : undefined}
        >
          <div className="wtable__head wtable__head--fx" role="row">
            <span role="columnheader">День</span>
            <span role="columnheader">Курс EUR → {currency}</span>
            <span role="columnheader">За день</span>
          </div>
          {history.map((entry, position) => {
            // Список идёт от свежих дат: сосед сверху — предыдущий рабочий день.
            const previous = history[position + 1]?.rate ?? null
            return (
              <div key={entry.id} className="wtable__row wtable__row--fx" role="row">
                <span className="wdate" role="cell">
                  {fxDayText(entry.date)}
                </span>
                <span role="cell">{formatFraction(entry.rate, 4)}</span>
                <span role="cell">{formatPercent(dayChangePct(previous, entry.rate))}</span>
              </div>
            )
          })}
        </div>
      )}

      {data && <Pagination page={page} total={total} limit={PAGE_LIMIT} onChange={setPage} />}

      {day.data && day.data.fxDay.items.length > 0 && (
        <section className="panel">
          <div className="panel__head">
            <h3 className="panel__title">Курсы на {fxDayText(latestDate)}</h3>
            <span className="panel__hint">
              {formatCount(day.data.fxDay.total, ['валюта', 'валюты', 'валют'])} к евро
            </span>
          </div>
          <div
            ref={dayTable.ref}
            className="wtable"
            role="table"
            aria-label="Курсы валют на дату"
            tabIndex={dayTable.overflows ? 0 : undefined}
          >
            <div className="wtable__head wtable__head--fxday" role="row">
              <span role="columnheader">Валюта</span>
              <span role="columnheader">Курс</span>
            </div>
            {day.data.fxDay.items.map((entry) => (
              <div key={entry.id} className="wtable__row wtable__row--fxday" role="row">
                <span className="wloc" role="cell">
                  EUR → {entry.currency.code}
                </span>
                <span role="cell">{formatFraction(entry.rate, 4)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </section>
  )
}
