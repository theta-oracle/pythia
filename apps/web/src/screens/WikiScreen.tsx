import { useApolloClient, useQuery } from '@apollo/client/react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pagination } from '../components/Pagination'
import { SearchIcon } from '../components/Icons'
import { ExportButton, type ExportColumn } from '../components/ExportButton'
import { Select } from '../components/Select'
import { OracleEmpty } from '../components/OracleEmpty'
import { OracleLoader } from '../components/OracleLoader'
import { TrendStrip } from '../components/TrendStrip'
import { describeError } from '../errors'
import { EXPORT_PAGE_LIMIT } from '../export'
import {
  WIKI_ARTICLE_DETAIL_QUERY,
  WIKI_SCREEN_QUERY,
  type WikiScreenData,
} from '../graphql/queries'
import { WIKI_TREND_QUERY } from '../graphql/trends'
import { fetchExportPage } from '../graphql/page'
import { wikiProjectLabel } from '../labels'
import { formatCompact, formatCount, formatNumber, formatDate } from '../format'

const PAGE_LIMIT = 20

type WikiRow = WikiScreenData['wikiArticles']['items'][number]

/** Колонки CSV: статья, охват и срок наблюдения — числа с разрядами. */
const WIKI_COLUMNS: ExportColumn<WikiRow>[] = [
  { header: 'Статья', text: (row) => row.title.replaceAll('_', ' ') },
  { header: 'Просмотры', text: (row) => formatNumber(row.viewsTotal) },
  { header: 'Дней в наблюдении', text: (row) => formatNumber(row.daysTracked) },
]

const ORDER_OPTIONS = [
  { value: 'VIEWS_TOTAL_DESC', label: 'по охвату ↓' },
  { value: 'VIEWS_TOTAL_ASC', label: 'по охвату ↑' },
  { value: 'TITLE_ASC', label: 'по алфавиту' },
]

export function WikiScreen({ initialSearch = '' }: { initialSearch?: string }) {
  const [project, setProject] = useState<string | null>('en.wikipedia')
  const [searchInput, setSearchInput] = useState(initialSearch)
  const [search, setSearch] = useState(initialSearch)
  const [order, setOrder] = useState('VIEWS_TOTAL_DESC')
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
      filter: { project, search: search.length > 0 ? search : null },
      order,
      limit: PAGE_LIMIT,
      offset: (page - 1) * PAGE_LIMIT,
    }),
    [project, search, order, page],
  )

  const { loading, error, data, refetch } = useQuery(WIKI_SCREEN_QUERY, {
    variables,
    notifyOnNetworkStatusChange: true,
  })

  // Дневной ряд просмотров — следует за выбранным проектом.
  const trend = useQuery(WIKI_TREND_QUERY, { variables: { project } })

  // Выгрузка: тот же запрос списка, но страницами по EXPORT_PAGE_LIMIT,
  // без кэша — страница собирается на момент нажатия.
  const client = useApolloClient()
  const fetchPage = useCallback(
    (offset: number) =>
      fetchExportPage(
        client,
        WIKI_SCREEN_QUERY,
        {
          filter: { project, search: search.length > 0 ? search : null },
          order,
          limit: EXPORT_PAGE_LIMIT,
          offset,
        },
        (data) => data.wikiArticles,
      ),
    [client, project, search, order],
  )

  const articles = data?.wikiArticles.items ?? []
  const total = data?.wikiArticles.total ?? 0
  const activeProject = data?.wikiProjects.find((entry) => entry.name === project)
  const failure = error ? describeError(error) : null

  const pickProject = (name: string | null) => {
    setProject(name)
    setPage(1)
    setExpandedId(null)
  }

  return (
    <section className="screen">
      <header className="screen__header">
        <h1 className="screen__title">Википедия · просмотры</h1>
        <p className="screen__hint">
          {project == null
            ? 'все проекты'
            : activeProject
              ? `${wikiProjectLabel(activeProject.name)}: ${formatCompact(activeProject.totalPageviews)} просмотров за ${formatCount(activeProject.daysTracked, ['день', 'дня', 'дней'])}`
              : '…'}
        </p>
      </header>

      <div className="chips" role="group" aria-label="Проект">
        <button
          type="button"
          aria-pressed={project == null}
          className={`chip${project == null ? ' chip--on' : ''}`}
          onClick={() => pickProject(null)}
        >
          все проекты
        </button>
        {(data?.wikiProjects ?? []).map((entry) => (
          <button
            key={entry.name}
            type="button"
            aria-pressed={entry.name === project}
            className={`chip${entry.name === project ? ' chip--on' : ''}`}
            onClick={() => pickProject(entry.name)}
          >
            {wikiProjectLabel(entry.name)}
          </button>
        ))}
      </div>

      <TrendStrip
        label="Просмотры за день"
        points={(trend.data?.wikiViewsByDay ?? []).map((entry) => ({
          day: entry.day,
          value: entry.views,
        }))}
        loading={trend.loading}
      />

      <div className="toolbar">
        <label className="field field--search">
          <SearchIcon />
          <input
            type="search"
            aria-label="Поиск по названию статьи"
            placeholder="Поиск по названию статьи…"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </label>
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
          source="wiki"
          fetchPage={fetchPage}
          filter={{ project, search: search.length > 0 ? search : null }}
          order={order}
          columns={WIKI_COLUMNS}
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
      {data && articles.length === 0 && (
        <OracleEmpty title="Ничего не нашлось" hint="Измените запрос или выберите другой проект." />
      )}

      {data && articles.length > 0 && (
        <div className="panel panel--flush">
          <ul className="rows">
            {articles.map((article) => (
              <li key={article.id} className="row">
                <button
                  className="row__main"
                  type="button"
                  onClick={() => setExpandedId(expandedId === article.id ? null : article.id)}
                  aria-expanded={expandedId === article.id}
                >
                  <span className="row__title">{article.title.replaceAll('_', ' ')}</span>
                  <span className="row__meta">
                    {formatCount(article.viewsTotal, ['просмотр', 'просмотра', 'просмотров'])} ·{' '}
                    {formatCount(article.daysTracked, ['день', 'дня', 'дней'])}
                  </span>
                </button>
                <span className="row__records">{formatCompact(article.viewsTotal)}</span>
                {expandedId === article.id && <ArticleDetail id={article.id} />}
              </li>
            ))}
          </ul>
        </div>
      )}

      {data && <Pagination page={page} total={total} limit={PAGE_LIMIT} onChange={setPage} />}
    </section>
  )
}

function ArticleDetail({ id }: { id: string }) {
  const { loading, error, data } = useQuery(WIKI_ARTICLE_DETAIL_QUERY, { variables: { id } })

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
  const article = data?.wikiArticle
  if (!article) {
    return <div className="detail detail--muted">Статья не найдена.</div>
  }

  return (
    <div className="detail">
      <div className="detail__author">
        <span className="detail__author-name">{wikiProjectLabel(article.project.name)}</span>
        <span className="detail__author-meta">
          {formatCount(article.viewsTotal, ['просмотр', 'просмотра', 'просмотров'])} · лучший день{' '}
          {article.bestDay
            ? `${formatDate(article.bestDay.date) ?? article.bestDay.date} (${formatCompact(article.bestDay.views)})`
            : '—'}
        </span>
      </div>
      <p className="detail__label">По дням · свежие сверху</p>
      <ul className="detail__stories">
        {article.dailyViews.items.map((view) => (
          <li key={view.date}>
            <span>{formatDate(view.date) ?? view.date}</span>
            <span className="detail__points">{formatNumber(view.views)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
