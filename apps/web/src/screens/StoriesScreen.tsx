import { useApolloClient, useQuery } from '@apollo/client/react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pagination } from '../components/Pagination'
import { ExternalIcon, SearchIcon } from '../components/Icons'
import { ExportButton, type ExportColumn } from '../components/ExportButton'
import { Select } from '../components/Select'
import { OracleEmpty } from '../components/OracleEmpty'
import { OracleLoader } from '../components/OracleLoader'
import { TrendStrip } from '../components/TrendStrip'
import { describeError } from '../errors'
import { EXPORT_PAGE_LIMIT } from '../export'
import { HN_STORIES_QUERY, HN_STORY_DETAIL_QUERY, type HnStoryItem } from '../graphql/queries'
import { HN_TREND_QUERY } from '../graphql/trends'
import { fetchExportPage } from '../graphql/page'
import { formatDateTime, formatCount, formatFraction, formatNumber, numberFormat } from '../format'

const PAGE_LIMIT = 20

const ORDER_OPTIONS = [
  { value: 'POINTS_DESC', label: 'по очкам ↓' },
  { value: 'POINTS_ASC', label: 'по очкам ↑' },
  { value: 'COMMENTS_DESC', label: 'по комментариям ↓' },
  { value: 'CREATED_AT_DESC', label: 'по новизне ↓' },
  { value: 'CREATED_AT_ASC', label: 'по старости ↑' },
]

const POINTS_OPTIONS = [
  { value: '', label: 'любые очки' },
  { value: '50', label: '≥ 50 очков' },
  { value: '100', label: '≥ 100 очков' },
  { value: '300', label: '≥ 300 очков' },
  { value: '500', label: '≥ 500 очков' },
]

/** Колонки CSV: заголовки по-русски, значения — как в строке ленты. */
const HN_COLUMNS: ExportColumn<HnStoryItem>[] = [
  { header: 'Заголовок', text: (row) => row.title },
  { header: 'Ссылка', text: (row) => row.url ?? '' },
  { header: 'Очки', text: (row) => (row.points == null ? '' : formatNumber(row.points)) },
  {
    header: 'Комментарии',
    text: (row) => (row.comments == null ? '' : formatNumber(row.comments)),
  },
  { header: 'Опубликовано', text: (row) => formatDateTime(row.createdAt) ?? '' },
  { header: 'Автор', text: (row) => row.author.name },
]

export function StoriesScreen({ initialSearch = '' }: { initialSearch?: string }) {
  const [searchInput, setSearchInput] = useState(initialSearch)
  const [search, setSearch] = useState(initialSearch)
  const [order, setOrder] = useState('POINTS_DESC')
  const [pointsGte, setPointsGte] = useState<number | null>(null)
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
      filter: { search: search.length > 0 ? search : null, pointsGte },
      order,
      limit: PAGE_LIMIT,
      offset: (page - 1) * PAGE_LIMIT,
    }),
    [search, pointsGte, order, page],
  )

  const { loading, error, data, refetch } = useQuery(HN_STORIES_QUERY, {
    variables,
    notifyOnNetworkStatusChange: true,
  })

  // Дневной ряд ленты — одна строка под заголовком экрана.
  const trend = useQuery(HN_TREND_QUERY)

  // Выгрузка: тот же запрос списка, но страницами по EXPORT_PAGE_LIMIT,
  // без кэша — страница собирается на момент нажатия.
  const client = useApolloClient()
  const fetchPage = useCallback(
    (offset: number) =>
      fetchExportPage(
        client,
        HN_STORIES_QUERY,
        {
          filter: { search: search.length > 0 ? search : null, pointsGte },
          order,
          limit: EXPORT_PAGE_LIMIT,
          offset,
        },
        (data) => data.hnStories,
      ),
    [client, search, pointsGte, order],
  )

  const stories = data?.hnStories.items ?? []
  const total = data?.hnStories.total ?? 0
  const updating = loading && data != null
  const filtered = search.length > 0 || pointsGte != null
  const failure = error ? describeError(error) : null

  const resetFilters = () => {
    setSearchInput('')
    setSearch('')
    setPointsGte(null)
    setOrder('POINTS_DESC')
    setPage(1)
  }

  return (
    <section className="screen">
      <header className="screen__header">
        <h1 className="screen__title">Лента Hacker News</h1>
        <p className="screen__hint">
          Ищите по заголовкам, задайте минимум очков и выберите сортировку.
        </p>
      </header>

      <TrendStrip
        label="Новые истории за день"
        points={(trend.data?.hnStoriesByDay ?? []).map((entry) => ({
          day: entry.day,
          value: entry.stories,
        }))}
        loading={trend.loading}
      />

      <div className="toolbar">
        <label className="field field--search">
          <SearchIcon />
          <input
            type="search"
            aria-label="Поиск по заголовкам"
            placeholder="Поиск по заголовкам…"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </label>
        <Select
          className="field field--select"
          ariaLabel="Минимум очков"
          value={pointsGte == null ? '' : String(pointsGte)}
          options={POINTS_OPTIONS}
          onChange={(next) => {
            setPointsGte(next === '' ? null : Number(next))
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
          source="hn"
          fetchPage={fetchPage}
          filter={{ search: search.length > 0 ? search : null, pointsGte }}
          order={order}
          columns={HN_COLUMNS}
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
      {data && stories.length === 0 && (
        <OracleEmpty title="Ничего не нашлось" hint="Ослабьте фильтры или измените запрос." />
      )}

      {data && stories.length > 0 && (
        <div className="panel panel--flush">
          <ul className="rows">
            {stories.map((story) => (
              <li key={story.id} className="row">
                <button
                  className="row__main"
                  type="button"
                  onClick={() => setExpandedId(expandedId === story.id ? null : story.id)}
                  aria-expanded={expandedId === story.id}
                >
                  <span className="row__title">{story.title}</span>
                  <span className="row__meta">
                    {formatCount(story.points ?? 0, ['очко', 'очка', 'очков'])} ·{' '}
                    {formatCount(story.comments ?? 0, [
                      'комментарий',
                      'комментария',
                      'комментариев',
                    ])}{' '}
                    · {formatDateTime(story.createdAt) ?? '—'} · {story.author.name}
                  </span>
                </button>
                {story.url && (
                  <a
                    className="iconbtn"
                    href={story.url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Открыть оригинал"
                    title="Открыть оригинал"
                  >
                    <ExternalIcon />
                  </a>
                )}
                {expandedId === story.id && <StoryDetail id={story.id} />}
              </li>
            ))}
          </ul>
        </div>
      )}

      {data && <Pagination page={page} total={total} limit={PAGE_LIMIT} onChange={setPage} />}
    </section>
  )
}

function StoryDetail({ id }: { id: string }) {
  const { loading, error, data } = useQuery(HN_STORY_DETAIL_QUERY, { variables: { id } })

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
  const story = data?.hnStory
  if (!story) {
    return <div className="detail detail--muted">История не найдена.</div>
  }

  return (
    <div className="detail">
      <div className="detail__author">
        <span className="detail__author-name">{story.author.name}</span>
        <span className="detail__author-meta">
          {formatCount(story.author.totalStories, ['история', 'истории', 'историй'])} ·{' '}
          {story.author.avgPoints != null
            ? `в среднем ${formatFraction(story.author.avgPoints, 1)} очка`
            : 'без очков'}
        </span>
      </div>
      <p className="detail__label">Ещё истории автора</p>
      <ul className="detail__stories">
        {story.author.stories.items.map((item) => (
          <li key={item.id}>
            <span>{item.title}</span>
            <span className="detail__points">{numberFormat.format(item.points ?? 0)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
