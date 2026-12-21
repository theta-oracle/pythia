import { mkdirSync, writeFileSync } from 'node:fs'

const endpoint =
  process.env.PYTHIA_GRAPHQL_URL ??
  `${(process.env.PYTHIA_GATEWAY_URL ?? 'http://localhost:4000').replace(/\/+$/, '')}/graphql`

/**
 * Проверка доменного API Фазы 2: фильтры, сортировка, поиск (FTS5),
 * пагинация, вложенность 4 уровней, переменные и фрагменты.
 */
const query = `
  query ApiSmoke(
    $search: String
    $from: String
    $minPoints: Int
    $minMag: Float
    $minAqi: Int
    $periodDays: Int
    $currency: String
  ) {
    sources {
      ...SourceSummary
    }
    sourceRuns(filter: { status: FAILED }, limit: 3) {
      total
      hasMore
      items {
        id
        status
        startedAt
        finishedAt
        durationMs
        inserted
        updated
        error
        source {
          id
          name
        }
      }
    }
    hnRuns: sourceRuns(filter: { sourceId: "src-hn" }, limit: 3) {
      total
      hasMore
      items {
        id
        status
        startedAt
        durationMs
        inserted
        updated
        source {
          id
          name
        }
      }
    }
    weatherStats {
      observations
      avgTemperature
      maxTemperature
    }
    weatherInsights {
      id
      kind
      title
      detail
      significance
      observedAt
      refId
      refLabel
    }
    hnInsights {
      id
      kind
      title
      significance
      refId
    }
    wikiInsights {
      id
      kind
      title
      significance
      refId
    }
    geoInsights {
      id
      kind
      title
      significance
      refId
    }
    energyInsights {
      id
      kind
      title
      significance
      refId
    }
    financeInsights {
      id
      kind
      title
      significance
      refId
    }
    hnStoriesByDay(days: 7) {
      day
      stories
    }
    weatherDays(location: "minsk", days: 7) {
      day
      avgTemperature
      maxWindSpeed
      precipitation
    }
    airDays(location: "minsk", days: 7) {
      day
      avgAqi
    }
    wikiViewsByDay(days: 7) {
      day
      views
    }
    quakeDays(days: 7) {
      day
      events
      maxMag
    }
    carbonDays(days: 7) {
      day
      avgActual
      avgForecast
      windShare
    }
    fxDays(currency: "USD", days: 7) {
      day
      rate
    }
    insightLog(daysAgo: 0) {
      id
      day
      insightId
      kind
      title
      significance
      observedAt
      refId
      refLabel
      source {
        id
        name
      }
    }
    weatherObservations(
      filter: { temperatureGte: 25, observedFrom: $from }
      order: TEMPERATURE_DESC
      limit: 3
    ) {
      total
      items {
        observedAt
        temperature
        location {
          name
          timezone
          stats {
            maxTemperature
          }
        }
      }
    }
    hnStories(filter: { search: $search, pointsGte: $minPoints }, order: POINTS_DESC, limit: 3) {
      total
      items {
        title
        points
        author {
          name
          totalStories
          stories(limit: 2, order: POINTS_DESC) {
            items {
              title
              points
            }
          }
        }
      }
    }
    hnAuthors(search: "a", limit: 3) {
      total
      items {
        name
        totalStories
      }
    }
    wikiProjects {
      name
      daysTracked
    }
    wikiArticles(filter: { project: "en.wikipedia" }, order: VIEWS_TOTAL_DESC, limit: 3) {
      total
      items {
        title
        viewsTotal
        dailyViews(limit: 2) {
          items {
            date
            views
            article {
              title
              viewsTotal
            }
          }
        }
      }
    }
    wikiArticle(id: "en.wikipedia::Main_Page") {
      title
      viewsTotal
      daysTracked
      bestDay {
        date
        views
      }
      project {
        name
        totalPageviews
      }
    }
    weatherLocations {
      name
      stats {
        observations
        avgTemperature
      }
    }
    airStats {
      observations
      avgPm10
      avgPm25
      maxPm25
      avgEuropeanAqi
      maxEuropeanAqi
      hoursAbovePm25Who
    }
    airObservations(
      filter: { europeanAqiGte: $minAqi, observedFrom: $from }
      order: EUROPEAN_AQI_DESC
      limit: 3
    ) {
      total
      items {
        id
        observedAt
        pm10
        pm25
        europeanAqi
        location {
          name
          timezone
        }
      }
    }
    quakeEvents(filter: { magGte: $minMag, timeFrom: $from }, order: MAG_DESC, limit: 3) {
      total
      items {
        id
        mag
        place
        time
        tsunami
        sig
        url
      }
    }
    quakeStats(periodDays: $periodDays) {
      periodDays
      events
      avgMag
      maxMag
      maxMagPlace
      tsunamiEvents
      byDay {
        day
        events
        maxMag
      }
    }
    carbonIntervals(filter: { from: $from, actualGte: 0 }, order: ACTUAL_DESC, limit: 3) {
      total
      items {
        id
        intervalFrom
        intervalTo
        forecast
        actual
        index
        generation {
          fuel
          perc
        }
      }
    }
    carbonStats(periodDays: $periodDays) {
      periodDays
      intervals
      avgForecast
      avgActual
      minActual
      maxActual
      fuelMix {
        fuel
        avgPerc
        maxPerc
      }
    }
    fxRates(filter: { currency: $currency, dateFrom: $from }, order: RATE_DESC, limit: 3) {
      total
      items {
        id
        date
        base
        rate
        currency {
          code
        }
      }
    }
    fxCurrencies(search: $currency, limit: 5) {
      total
      items {
        code
        ratesCount
        firstDate
        lastDate
      }
    }
    fxStats(currency: $currency, periodDays: $periodDays) {
      currency
      periodDays
      rates
      avgRate
      minRate
      maxRate
      minRateDate
      maxRateDate
      firstDate
      lastDate
      changePct
    }
    gatewayMonitoring {
      gateway {
        uptimeSec
        requests
        rps
        p95Ms
        cacheHits
        rateLimit {
          limitRps
          burst
          limitedTotal
        }
      }
      subgraphs {
        name
        status
        code
        latencyMs
        uptimeSec
        db
      }
      traces {
        operation
        durationMs
        status
        fromCache
        error
        spans {
          subgraph
          durationMs
          error
        }
      }
    }
  }

  fragment SourceSummary on Source {
    id
    url
    license
    records
    status
    dataUntil
  }
`

const variables = {
  search: 'AI',
  from: '2025-06-01',
  minPoints: 100,
  minMag: 4.5,
  minAqi: 20,
  periodDays: 30,
  currency: 'USD',
}

/** Детализация новых доменов по id из списка — второй проход после основного запроса. */
const detailQuery = `
  query ApiSmokeDetails($quakeId: ID!, $carbonId: ID!, $fxId: ID!, $currency: String!, $periodDays: Int) {
    quakeEvent(id: $quakeId) {
      id
      mag
      place
      time
      updated
      tsunami
      sig
      url
    }
    carbonInterval(id: $carbonId) {
      id
      intervalFrom
      intervalTo
      forecast
      actual
      index
      generation {
        fuel
        perc
      }
    }
    fxRate(id: $fxId) {
      id
      date
      base
      rate
      currency {
        code
      }
    }
    fxCurrency(code: $currency) {
      code
      stats(periodDays: $periodDays) {
        rates
        avgRate
        changePct
      }
    }
  }
`

async function tryOnce(query, vars, bypassCache = false) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(bypassCache ? { 'x-bypass-cache': '1' } : {}),
    },
    body: JSON.stringify({ query, variables: vars }),
  })
  const body = await response.json()
  if (body.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(body.errors)}`)
  }
  return body
}

let body = null
let lastError = null

for (let attempt = 1; attempt <= 40; attempt++) {
  try {
    body = await tryOnce(query, variables)
    break
  } catch (error) {
    lastError = error
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

if (!body) {
  console.error('API SMOKE FAILED:', String(lastError))
  process.exit(1)
}

// Детализация по id из собранных списков: пока данных нет — пропускаем тихо,
// после первого сбора идёт обязательная проверка по живым строкам.
const quakeId = body.data?.quakeEvents?.items?.[0]?.id
const carbonId = body.data?.carbonIntervals?.items?.[0]?.id
const fxId = body.data?.fxRates?.items?.[0]?.id
if (quakeId && carbonId && fxId) {
  const details = await tryOnce(detailQuery, {
    quakeId,
    carbonId,
    fxId,
    currency: variables.currency,
    periodDays: variables.periodDays,
  })
  const missing = ['quakeEvent', 'carbonInterval', 'fxRate'].filter(
    (field) => details.data?.[field] == null,
  )
  if (missing.length > 0) {
    console.error(`API SMOKE FAILED: detail не найден: ${missing.join(', ')}`)
    process.exit(1)
  }
  body.data.details = details.data
} else {
  body.data.details = { skipped: 'списки пусты — детализация не проверялась' }
}

// Журнал сборов, свежесть данных и наблюдения оракула: сводка и мягкие проверки.
const d = body.data ?? {}
const journal = d.sourceRuns ?? []
const failedRuns = Array.isArray(journal) ? journal : []
const sources = Array.isArray(d.sources) ? d.sources : []
const insightsSummary = {
  weather: Array.isArray(d.weatherInsights) ? d.weatherInsights.length : 0,
  hn: Array.isArray(d.hnInsights) ? d.hnInsights.length : 0,
  wiki: Array.isArray(d.wikiInsights) ? d.wikiInsights.length : 0,
  geo: Array.isArray(d.geoInsights) ? d.geoInsights.length : 0,
  energy: Array.isArray(d.energyInsights) ? d.energyInsights.length : 0,
  finance: Array.isArray(d.financeInsights) ? d.financeInsights.length : 0,
}
body.data.smoke = { insights: insightsSummary }
const trendSummary = {
  hn: d.hnStoriesByDay?.length ?? 0,
  weather: d.weatherDays?.length ?? 0,
  air: d.airDays?.length ?? 0,
  wiki: d.wikiViewsByDay?.length ?? 0,
  geo: d.quakeDays?.length ?? 0,
  energy: d.carbonDays?.length ?? 0,
  fx: d.fxDays?.length ?? 0,
  archiveToday: d.insightLog?.length ?? 0,
}
body.data.smoke.trends = trendSummary
console.log(
  `journal: recent-runs=${failedRuns.length}, hn-total=${
    d.hnRuns?.total ?? 'n/a'
  }, sources-with-dataUntil=${sources.filter((s) => s.dataUntil != null).length}/${sources.length}`,
)
console.log(`insights: ${JSON.stringify(insightsSummary)}`)
console.log(`trends: ${JSON.stringify(trendSummary)}`)

writeFileSync(new URL('./smoke-api-result.json', import.meta.url), JSON.stringify(body, null, 2))
console.log('API SMOKE OK')

// ---- Движок рамки оракула: живой прогон «показатель × агрегат» через шлюз ----
// Для каждого показателя каталога и каждого его поддерживаемого агрегата —
// рамка по умолчанию (период описателя, первое значение вида сущности);
// плюс рамки режима rank по всем значениям вида. Падение — ошибка GraphQL
// или статус, которого нет. Результат — reports/F1a-answers.json.

const oracleCatalogQuery = `
  query OracleCatalog {
    oracleCatalog {
      metrics {
        id
        label
        unit
        sourceId
        sourceLabel
        supports
        entityKind
        defaultPeriod { kind days year month }
      }
      entities { kind values { value label aliases } }
    }
  }
`

const oracleAnswerQuery = `
  query OracleAnswer($frame: OracleFrameInput!) {
    oracleAnswer(frame: $frame) {
      status
      value
      unit
      label
      detail
      meta
      href
      reason
      items { label value unit detail }
    }
  }
`

async function runOracleSweep() {
  const catalog = (await tryOnce(oracleCatalogQuery, {})).data?.oracleCatalog
  if (!catalog || !Array.isArray(catalog.metrics) || catalog.metrics.length === 0) {
    console.error('ORACLE SWEEP FAILED: каталог оракула пуст')
    process.exit(1)
  }
  const firstValueOf = (kind) => {
    const group = catalog.entities.find((entry) => entry.kind === kind)
    return group?.values?.[0]?.value ?? null
  }
  const frames = []
  for (const metric of catalog.metrics) {
    for (const aggregate of metric.supports) {
      const entities = {}
      if (metric.entityKind != null) {
        const value = firstValueOf(metric.entityKind)
        if (value != null) {
          entities[metric.entityKind.toLowerCase()] = [value]
        }
      }
      frames.push({
        metric: metric.id,
        aggregate,
        period: metric.defaultPeriod,
        entities,
        mode: aggregate === 'COMPARE' ? 'COMPARE' : 'VALUE',
      })
    }
    // Режим rank: рамка со всеми значениями вида — сортированный список.
    if (metric.entityKind != null && metric.entityKind !== 'TOPIC') {
      const group = catalog.entities.find((entry) => entry.kind === metric.entityKind)
      const values = group?.values ?? []
      if (values.length > 1) {
        frames.push({
          metric: metric.id,
          aggregate: metric.supports[0],
          period: metric.defaultPeriod,
          entities: { [metric.entityKind.toLowerCase()]: values.map((value) => value.value) },
          mode: 'RANK',
        })
      }
    }
  }

  const results = []
  let broken = 0
  for (const frame of frames) {
    const label = `${frame.metric} · ${frame.aggregate}${frame.mode === 'RANK' ? ' · rank' : ''}`
    const started = Date.now()
    let row
    try {
      const answer = (await tryOnce(oracleAnswerQuery, { frame })).data?.oracleAnswer
      const ms = Date.now() - started
      const valid = answer != null && ['ANSWER', 'UNKNOWN'].includes(answer.status)
      if (!valid) {
        broken += 1
      }
      row = {
        metric: frame.metric,
        aggregate: frame.aggregate,
        mode: frame.mode,
        period: frame.period,
        status: valid ? answer.status : 'INVALID',
        ms,
        value: answer?.value ?? '',
        unit: answer?.unit ?? null,
        label: answer?.label ?? '',
        detail: answer?.detail ?? '',
        meta: answer?.meta ?? '',
        href: answer?.href ?? '',
        reason: answer?.reason ?? null,
        items: answer?.items ?? null,
      }
    } catch (error) {
      broken += 1
      row = {
        metric: frame.metric,
        aggregate: frame.aggregate,
        mode: frame.mode,
        period: frame.period,
        status: 'ERROR',
        ms: Date.now() - started,
        value: '',
        unit: null,
        label: '',
        detail: '',
        meta: '',
        href: '',
        reason: String(error).slice(0, 400),
        items: null,
      }
    }
    results.push(row)
    console.log(
      `${String(row.status).padEnd(7)} ${String(row.ms).padStart(5)} ms  ${label} → ${row.value.slice(0, 40) || row.reason?.slice(0, 40) || '—'}`,
    )
  }

  // На CI каталога reports/ нет (в git не входит) — создаём перед записью.
  mkdirSync(new URL('../reports/', import.meta.url), { recursive: true })
  writeFileSync(
    new URL('../reports/F1a-answers.json', import.meta.url),
    JSON.stringify({ at: new Date().toISOString(), frames: results }, null, 2),
  )
  const times = results.map((row) => row.ms).sort((a, b) => a - b)
  const answered = results.filter((row) => row.status === 'ANSWER').length
  const unknown = results.filter((row) => row.status === 'UNKNOWN').length
  console.log(
    `oracle sweep: frames=${results.length}, answer=${answered}, unknown=${unknown}, broken=${broken}; ms min=${times[0]}, median=${times[Math.floor(times.length / 2)]}, max=${times[times.length - 1]}`,
  )
  if (broken > 0) {
    console.error('ORACLE SWEEP FAILED: ошибка GraphQL или недопустимый статус ответа')
    process.exit(1)
  }
}

await runOracleSweep()

// ---- Оракул против домена: значения движка обязаны совпасть с независимыми ----
// доменными запросами на тех же границах периода. Где у доменного запроса
// другая граница или направление (одна валюта = «валюта к евро»), эталон
// считается в проверке: прямой SQL-выборкой или 1/котировка.
// Допуск = половина последнего печатного знака (значения приходят строкой).

const oracleCrossQuery = `
  query OracleCross($from30: String!, $from7: String!, $today: String!) {
    quakes30: quakeEvents(filter: { timeFrom: $from30 }, limit: 1) { total }
    quakes7: quakeEvents(filter: { timeFrom: $from7 }, limit: 1) { total }
    quakesToday: quakeEvents(filter: { timeFrom: $today }, limit: 1) { total }
    quakeMax30: quakeEvents(filter: { timeFrom: $from30 }, order: MAG_DESC, limit: 1) {
      items { mag }
    }
    hn7: hnStoriesByDay(days: 7) { stories }
    wikiEn7: wikiViewsByDay(project: "en.wikipedia", days: 7) { views }
    wikiRu7: wikiViewsByDay(project: "ru.wikipedia", days: 7) { views }
    usdQuote: fxRates(filter: { currency: "USD", base: "EUR" }, order: DATE_DESC, limit: 1) {
      items { rate }
    }
    chfQuote: fxRates(filter: { currency: "CHF", base: "EUR" }, order: DATE_DESC, limit: 1) {
      items { rate }
    }
    weatherLast: weatherObservations(filter: { location: "minsk" }, order: OBSERVED_AT_DESC, limit: 1) {
      items { temperature }
    }
    carbonLast: carbonIntervals(filter: { actualGte: 0 }, order: INTERVAL_DESC, limit: 1) {
      items { actual }
    }
    airLast: airObservations(filter: { location: "minsk" }, order: OBSERVED_AT_DESC, limit: 1) {
      items { europeanAqi }
    }
  }
`

function parseAnswerNumber(value) {
  const cleaned = value
    .replaceAll(/\u2212/g, '-')
    .replaceAll(/[\s\u00A0]/g, '')
    .replace(',', '.')
    .replace('%', '')
  return Number(cleaned)
}

async function oracleValue(frame) {
  const body = await tryOnce(oracleAnswerQuery, { frame }, true)
  const answer = body.data?.oracleAnswer
  if (answer == null || answer.status !== 'ANSWER') {
    throw new Error(`oracle не ответил числом: ${answer?.status ?? 'null'} ${answer?.reason ?? ''}`)
  }
  return parseAnswerNumber(answer.value)
}

async function runOracleCrossCheck() {
  const DAY = 86_400_000
  const day = (offset) => new Date(Date.now() - offset * DAY).toISOString().slice(0, 10)
  const from30 = day(29)
  const from7 = day(6)
  const today = day(0)

  const fetchRefs = async () => {
    // Повтор после ответа оракула обязан видеть свежие данные, а не 30-секундный
    // кэш шлюза (иначе живое наблюдение 1.5/1.4 не догоняется повтором).
    const data = (await tryOnce(oracleCrossQuery, { from30, from7, today }, true)).data
    if (data == null) {
      console.error('ORACLE CROSS FAILED: доменные ссылки не получились')
      process.exit(1)
    }
    return data
  }
  const refs = await fetchRefs()

  // Прямая SQL-выборка для средней температуры за полный месяц:
  // у доменного ряда (weatherDays) нет месячной границы.
  const { createRequire } = await import('node:module')
  const { fileURLToPath } = await import('node:url')
  const requireFromServer = createRequire(
    fileURLToPath(new URL('../apps/server/package.json', import.meta.url)),
  )
  const Database = requireFromServer('better-sqlite3')
  const db = new Database(
    fileURLToPath(new URL('../apps/server/data/pythia.db', import.meta.url)),
    { readonly: true },
  )
  const sqlWeatherAvg = db
    .prepare(
      "SELECT avg(temperature) AS v FROM weather_observations WHERE location = 'minsk' AND temperature IS NOT NULL AND observed_at >= '2026-11-01' AND observed_at <= '2026-11-30~'",
    )
    .get().v

  // Прямые выборки котировок CHF по окнам рамки lastDays 30 и её предыдущего
  // окна — эталон для «изменения стоимости франка в евро» (r_prev/r_now − 1).
  const quoteLast = (from, to) =>
    db
      .prepare(
        "SELECT rate FROM fx_rates WHERE currency = 'CHF' AND rate IS NOT NULL AND date >= ? AND date <= ? ORDER BY date DESC LIMIT 1",
      )
      .get(from, to)?.rate
  const chfRNow = quoteLast(from30, `${day(0)}~`)
  const chfRPrev = quoteLast(day(59), `${day(30)}~`)
  const chfChangeExpect = chfRNow > 0 && chfRPrev > 0 ? (chfRPrev / chfRNow - 1) * 100 : null

  // Сумма счётчиков всех источников реестра — те же запросы, что в db.ts.
  const sourceRows = db.prepare('SELECT id FROM sources').all()
  const counterSql = {
    'src-hn': 'SELECT count(*) AS c FROM hn_stories',
    'src-weather': 'SELECT count(*) AS c FROM weather_observations',
    'src-air': 'SELECT count(*) AS c FROM air_observations',
    'src-wiki':
      'SELECT (SELECT count(*) FROM wiki_pageviews) + (SELECT count(*) FROM wiki_top_articles) AS c',
    'src-earthquakes': 'SELECT count(*) AS c FROM quake_events',
    'src-carbon':
      'SELECT (SELECT count(*) FROM carbon_intervals) + (SELECT count(*) FROM carbon_generation) AS c',
    'src-fx': 'SELECT count(*) AS c FROM fx_rates',
    'src-forecast':
      'SELECT (SELECT count(*) FROM forecast_days) + (SELECT count(*) FROM forecast_hours) AS c',
    'src-worldbank': 'SELECT count(*) AS c FROM macro_values',
    'src-spaceweather':
      'SELECT (SELECT count(*) FROM kp_index) + (SELECT count(*) FROM solar_wind) + (SELECT count(*) FROM sunspot_number) AS c',
    'src-holidays': 'SELECT count(*) AS c FROM holiday_days',
    'src-owid': 'SELECT count(*) AS c FROM owid_values',
    'src-eurostat': 'SELECT count(*) AS c FROM eurostat_values',
    'src-oslo': 'SELECT count(*) AS c FROM oslo_station_status',
    'src-sport':
      'SELECT (SELECT count(*) FROM sport_matches) + (SELECT count(*) FROM sport_team_games) AS c',
    'src-news': 'SELECT count(*) AS c FROM news_stories',
    'src-politics': 'SELECT count(*) AS c FROM politics_petitions',
    'src-pypi': 'SELECT count(*) AS c FROM pypi_downloads',
    'src-marine': 'SELECT count(*) AS c FROM marine_observations',
    'src-climate': 'SELECT count(*) AS c FROM climate_daily',
  }
  const recordsExpectOf = () => {
    let total = 0
    for (const row of sourceRows) {
      const sql = counterSql[row.id]
      if (sql != null) {
        total += db.prepare(sql).get().c
      }
    }
    return total
  }
  const recordsExpect = recordsExpectOf()

  const pairs = [
    {
      name: 'geo.quakes count 30 дней = quakeEvents(total)',
      expect: refs.quakes30.total,
      value: () =>
        oracleValue({
          metric: 'geo.quakes',
          aggregate: 'COUNT',
          period: { kind: 'LAST_DAYS', days: 30 },
          entities: {},
          mode: 'VALUE',
        }),
      // Живой сборщик может вставить событие между доменным запросом и
      // вопросом оракулу (все окна разом +1): сверяем и с повтором после.
      refetch: async () => (await fetchRefs()).quakes30.total,
      tol: 0.5,
    },
    {
      name: 'geo.quakes count 7 дней = quakeEvents(total)',
      expect: refs.quakes7.total,
      value: () =>
        oracleValue({
          metric: 'geo.quakes',
          aggregate: 'COUNT',
          period: { kind: 'LAST_DAYS', days: 7 },
          entities: {},
          mode: 'VALUE',
        }),
      refetch: async () => (await fetchRefs()).quakes7.total,
      tol: 0.5,
    },
    {
      name: 'geo.quakes count сегодня = quakeEvents(total)',
      expect: refs.quakesToday.total,
      value: () =>
        oracleValue({
          metric: 'geo.quakes',
          aggregate: 'COUNT',
          period: { kind: 'TODAY' },
          entities: {},
          mode: 'VALUE',
        }),
      refetch: async () => (await fetchRefs()).quakesToday.total,
      tol: 0.5,
    },
    {
      name: 'geo.magnitude max 30 дней = quakeEvents(MAG_DESC).mag',
      expect: refs.quakeMax30.items[0].mag,
      value: () =>
        oracleValue({
          metric: 'geo.magnitude',
          aggregate: 'MAX',
          period: { kind: 'LAST_DAYS', days: 30 },
          entities: {},
          mode: 'VALUE',
        }),
      refetch: async () => (await fetchRefs()).quakeMax30.items[0].mag,
      tol: 0.051,
    },
    {
      name: 'hn.stories count 7 дней = сумма hnStoriesByDay',
      expect: refs.hn7.reduce((sum, row) => sum + row.stories, 0),
      value: () =>
        oracleValue({
          metric: 'hn.stories',
          aggregate: 'COUNT',
          period: { kind: 'LAST_DAYS', days: 7 },
          entities: {},
          mode: 'VALUE',
        }),
      // Живой сборщик может вставить событие/наблюдение между доменным
      // запросом и вопросом оракулу: сверяем и с повтором после ответа.
      refetch: async () => {
        const fresh = await fetchRefs()
        return fresh.hn7.reduce((sum, row) => sum + row.stories, 0)
      },
      tol: 0.5,
    },
    {
      name: 'wiki.views count 7 дней [en] = сумма wikiViewsByDay',
      expect: refs.wikiEn7.reduce((sum, row) => sum + row.views, 0),
      value: () =>
        oracleValue({
          metric: 'wiki.views',
          aggregate: 'COUNT',
          period: { kind: 'LAST_DAYS', days: 7 },
          entities: { project: ['en.wikipedia'] },
          mode: 'VALUE',
        }),
      refetch: async () => {
        const fresh = await fetchRefs()
        return fresh.wikiEn7.reduce((sum, row) => sum + row.views, 0)
      },
      tol: 0.5,
    },
    {
      name: 'wiki.views count 7 дней [ru] = сумма wikiViewsByDay',
      expect: refs.wikiRu7.reduce((sum, row) => sum + row.views, 0),
      value: () =>
        oracleValue({
          metric: 'wiki.views',
          aggregate: 'COUNT',
          period: { kind: 'LAST_DAYS', days: 7 },
          entities: { project: ['ru.wikipedia'] },
          mode: 'VALUE',
        }),
      refetch: async () => {
        const fresh = await fetchRefs()
        return fresh.wikiRu7.reduce((sum, row) => sum + row.views, 0)
      },
      tol: 0.5,
    },
    {
      name: 'fx.rate last [EUR, USD] = fxRates(USD).rate',
      expect: refs.usdQuote.items[0].rate,
      value: () =>
        oracleValue({
          metric: 'fx.rate',
          aggregate: 'LAST',
          period: { kind: 'LAST_DAYS', days: 7 },
          entities: { currency: ['EUR', 'USD'] },
          mode: 'VALUE',
        }),
      refetch: async () => (await fetchRefs()).usdQuote.items[0].rate,
      tol: 0.00005,
    },
    {
      name: 'fx.rate last [CHF] = 1 / fxRates(CHF).rate (валюта к евро)',
      expect: 1 / refs.chfQuote.items[0].rate,
      value: () =>
        oracleValue({
          metric: 'fx.rate',
          aggregate: 'LAST',
          period: { kind: 'LAST_DAYS', days: 7 },
          entities: { currency: ['CHF'] },
          mode: 'VALUE',
        }),
      refetch: async () => 1 / (await fetchRefs()).chfQuote.items[0].rate,
      tol: 0.00005,
    },
    {
      name: 'fx.rate change 30 дней [CHF] = r_prev/r_now − 1 по прямым выборкам',
      expect: chfChangeExpect,
      value: () =>
        oracleValue({
          metric: 'fx.rate',
          aggregate: 'CHANGE',
          period: { kind: 'LAST_DAYS', days: 30 },
          entities: { currency: ['CHF'] },
          mode: 'VALUE',
        }),
      refetch: () => {
        const rNow = quoteLast(from30, `${day(0)}~`)
        const rPrev = quoteLast(day(59), `${day(30)}~`)
        return rNow > 0 && rPrev > 0 ? (rPrev / rNow - 1) * 100 : null
      },
      tol: 0.051,
    },
    {
      name: 'meta.records count = сумма счётчиков всех источников реестра',
      expect: recordsExpect,
      value: () =>
        oracleValue({
          metric: 'meta.records',
          aggregate: 'COUNT',
          period: { kind: 'NOW' },
          entities: {},
          mode: 'VALUE',
        }),
      refetch: async () => recordsExpectOf(),
      tol: 0.5,
    },
    {
      name: 'weather.temperature avg ноябрь 2026 [minsk] = SQL avg',
      expect: sqlWeatherAvg,
      value: () =>
        oracleValue({
          metric: 'weather.temperature',
          aggregate: 'AVG',
          period: { kind: 'MONTH', year: 2026, month: 11 },
          entities: { location: ['minsk'] },
          mode: 'VALUE',
        }),
      tol: 0.051,
    },
    {
      name: 'weather.temperature last 7 дней [minsk] = последнее наблюдение домена',
      expect: refs.weatherLast.items[0].temperature,
      value: () =>
        oracleValue({
          metric: 'weather.temperature',
          aggregate: 'LAST',
          period: { kind: 'LAST_DAYS', days: 7 },
          entities: { location: ['minsk'] },
          mode: 'VALUE',
        }),
      refetch: async () => (await fetchRefs()).weatherLast.items[0].temperature,
      tol: 0.051,
    },
    {
      name: 'energy.intensity last 7 дней = последний факт домена',
      expect: refs.carbonLast.items[0].actual,
      value: () =>
        oracleValue({
          metric: 'energy.intensity',
          aggregate: 'LAST',
          period: { kind: 'LAST_DAYS', days: 7 },
          entities: {},
          mode: 'VALUE',
        }),
      refetch: async () => (await fetchRefs()).carbonLast.items[0].actual,
      tol: 0.5,
    },
    {
      name: 'air.aqi last 7 дней [minsk] = последнее наблюдение воздуха',
      expect: refs.airLast.items[0].europeanAqi,
      value: () =>
        oracleValue({
          metric: 'air.aqi',
          aggregate: 'LAST',
          period: { kind: 'LAST_DAYS', days: 7 },
          entities: { location: ['minsk'] },
          mode: 'VALUE',
        }),
      refetch: async () => (await fetchRefs()).airLast.items[0].europeanAqi,
      tol: 0.5,
    },
  ]

  const results = []
  let mismatched = 0
  for (const pair of pairs) {
    let oracle
    try {
      oracle = await pair.value()
    } catch (error) {
      mismatched += 1
      results.push({
        name: pair.name,
        expect: pair.expect,
        oracle: null,
        ok: false,
        error: String(error).slice(0, 200),
      })
      console.log(`MISMATCH ${pair.name}: oracle error — ${String(error).slice(0, 120)}`)
      continue
    }
    const closeEnough = (expected) =>
      expected != null && Number.isFinite(oracle) && Math.abs(oracle - expected) <= pair.tol
    let expected = pair.expect
    let ok = closeEnough(expected)
    if (!ok && typeof pair.refetch === 'function') {
      try {
        const fresh = await pair.refetch()
        if (closeEnough(fresh)) {
          expected = fresh
          ok = true
        }
      } catch {
        // повтор доменного запроса не удался — остаётся первое сравнение
      }
    }
    if (!ok) {
      mismatched += 1
    }
    results.push({ name: pair.name, expect: expected, oracle, tol: pair.tol, ok })
    console.log(`${ok ? 'MATCH  ' : 'MISMATCH'} ${pair.name}: oracle=${oracle}, domain=${expected}`)
  }
  db.close()

  mkdirSync(new URL('../reports/', import.meta.url), { recursive: true })
  writeFileSync(
    new URL('../reports/F1a-crosscheck.json', import.meta.url),
    JSON.stringify({ at: new Date().toISOString(), pairs: results }, null, 2),
  )
  console.log(
    `oracle cross-check: pairs=${pairs.length}, matched=${pairs.length - mismatched}, mismatched=${mismatched}`,
  )
  if (mismatched > 0) {
    console.error('ORACLE CROSS FAILED: значения оракула разошлись с доменными запросами')
    process.exit(1)
  }
}

const biSmokeQuery = `
  query BiSmoke($question: String!) {
    biCatalog {
      name
      metrics {
        id
      }
      dimensions {
        id
      }
    }
    biAsk(question: $question) {
      outcome
      understood
      reason
      frame {
        metric
        period {
          kind
          days
        }
        groupBy
        action
      }
      answer {
        status
        value
        rawValue
        unit
        detail
        provenance {
          sql
          params
          lineage
          owner
        }
      }
    }
    biQuery(
      input: {
        metric: "sales.revenue"
        period: { kind: LAST_DAYS, days: 30 }
        filters: [{ dimension: "region", values: ["moscow"] }]
      }
    ) {
      status
      value
      rawValue
      provenance {
        sql
        params
      }
    }
    biAuthState {
      authRequired
      canSetupOwner
      adhocSqlEnabled
      currentUser {
        login
        role
      }
    }
    biPulse(period: { kind: LAST_DAYS, days: 30 }) {
      metric
      label
      status
      rawValue
      changePct
      summary
      goal {
        target
        direction
      }
    }
    biDashboards {
      id
      title
      widgets {
        id
        title
        kind
        size
        query {
          metric
          limit
          action
          order
        }
      }
    }
    biScenarios {
      id
      title
      scope
      category
      widgetCount
      filters {
        dimension
        values
      }
      widgets {
        id
        title
        kind
        size
        query {
          metric
          groupBy
          limit
          action
          order
        }
      }
    }
    biDrill(
      input: {
        metric: "sales.revenue"
        period: { kind: LAST_DAYS, days: 30 }
        filters: [{ dimension: "region", values: ["moscow"] }]
      }
      limit: 3
    ) {
      status
      total
      truncated
      columns {
        id
        label
      }
      rows
      reason
      provenance {
        sql
        params
      }
    }
  }
`

async function runBiSmoke() {
  const question = 'какая выручка в Москве за последние 30 дней?'
  const data = (await tryOnce(biSmokeQuery, { question }, true)).data
  const catalog = data?.biCatalog
  if (
    catalog == null ||
    (catalog.metrics?.length ?? 0) < 10 ||
    (catalog.dimensions?.length ?? 0) < 3
  ) {
    console.error('BI SMOKE FAILED: каталог BI пуст или меньше 10 метрик / 3 измерений')
    process.exit(1)
  }
  const ask = data.biAsk
  const direct = data.biQuery
  if (
    ask?.outcome !== 'ANSWER' ||
    ask.answer?.status !== 'ANSWER' ||
    ask.frame?.metric !== 'sales.revenue' ||
    ask.frame?.period?.kind !== 'LAST_DAYS' ||
    ask.answer?.rawValue == null
  ) {
    console.error(`BI SMOKE FAILED: biAsk не ответил по контракту (${JSON.stringify(ask)})`)
    process.exit(1)
  }
  if (
    direct?.status !== 'ANSWER' ||
    direct.rawValue == null ||
    Math.abs(direct.rawValue - ask.answer.rawValue) > 0.01
  ) {
    console.error('BI SMOKE FAILED: biQuery и biAsk разошлись по одному показателю')
    process.exit(1)
  }
  const sql = direct.provenance?.sql ?? ''
  const params = direct.provenance?.params ?? []
  if (!sql.includes('?') || sql.includes('moscow') || !params.includes('moscow')) {
    console.error('BI SMOKE FAILED: значение фильтра не связано bind-параметром')
    process.exit(1)
  }

  const authState = data.biAuthState
  if (
    authState?.authRequired !== false ||
    authState?.canSetupOwner !== true ||
    authState?.currentUser != null ||
    authState?.adhocSqlEnabled !== false
  ) {
    console.error(`BI SMOKE FAILED: неожиданное состояние входа BI (${JSON.stringify(authState)})`)
    process.exit(1)
  }

  const pulse = Array.isArray(data.biPulse) ? data.biPulse : []
  const revenueCard = pulse.find((card) => card.metric === 'sales.revenue')
  if (pulse.length < 10 || revenueCard?.status !== 'ANSWER' || revenueCard?.rawValue == null) {
    console.error('BI SMOKE FAILED: пульс показателей не вернул карточку выручки')
    process.exit(1)
  }

  const dashboards = Array.isArray(data.biDashboards) ? data.biDashboards : []
  const firstDashboard = dashboards[0]
  if (
    dashboards.length === 0 ||
    firstDashboard?.id == null ||
    !Array.isArray(firstDashboard.widgets) ||
    firstDashboard.widgets.length === 0 ||
    firstDashboard.widgets.some((widget) => typeof widget?.query?.metric !== 'string')
  ) {
    console.error('BI SMOKE FAILED: дашборды BI пусты или виджеты без семантической рамки')
    process.exit(1)
  }

  const scenarios = Array.isArray(data.biScenarios) ? data.biScenarios : []
  const capitals = scenarios.find((scenario) => scenario?.id === 'sales-capitals')
  if (
    scenarios.length < 5 ||
    scenarios.length > 10 ||
    scenarios.some(
      (scenario) =>
        typeof scenario?.id !== 'string' ||
        typeof scenario?.category !== 'string' ||
        !Array.isArray(scenario.widgets) ||
        scenario.widgets.length !== scenario.widgetCount ||
        scenario.widgets.some(
          (widget) =>
            typeof widget?.title !== 'string' || typeof widget?.query?.metric !== 'string',
        ),
    ) ||
    capitals == null ||
    !Array.isArray(capitals.filters) ||
    capitals.filters.length !== 1 ||
    capitals.filters[0]?.dimension !== 'region'
  ) {
    console.error('BI SMOKE FAILED: готовые сценарии BI отсутствуют или без рамок/фильтров')
    process.exit(1)
  }

  const drill = data.biDrill
  const drillSql = drill?.provenance?.sql ?? ''
  const drillParams = drill?.provenance?.params ?? []
  if (
    drill?.status !== 'ANSWER' ||
    !Array.isArray(drill.rows) ||
    drill.rows.length !== 3 ||
    drill.truncated !== true ||
    (drill.total ?? 0) <= 3 ||
    !Array.isArray(drill.columns) ||
    drill.columns.length === 0 ||
    !drillSql.includes('?') ||
    drillSql.includes('moscow') ||
    !drillParams.includes('moscow')
  ) {
    console.error(`BI SMOKE FAILED: drill-down не ответил по контракту (${JSON.stringify(drill)})`)
    process.exit(1)
  }

  console.log(
    `bi smoke: метрик=${catalog.metrics.length}, измерений=${catalog.dimensions.length}, ответ=${ask.answer.value}, пульс=${pulse.length}, дашбордов=${dashboards.length}, сценариев=${scenarios.length}, drill=${drill.rows.length}/${drill.total}, sql=${sql}`,
  )
}

const coreBase = (process.env.PYTHIA_CORE_URL ?? 'http://localhost:4001').replace(/\/+$/, '')
const gatewayBase = (process.env.PYTHIA_GATEWAY_URL ?? 'http://localhost:4000').replace(/\/+$/, '')

/** Проверка публичной витрины API: манифест /api перечисляет GraphQL, REST и MCP. */
async function runApiManifestSmoke() {
  const response = await fetch(`${gatewayBase}/api`, { signal: AbortSignal.timeout(10_000) })
  const manifest = await response.json()
  const tools = (manifest.mcp ?? []).flatMap((server) => server.tools ?? [])
  const paths = (manifest.rest ?? []).map((entry) => entry.path ?? '')
  const queries = manifest.graphql?.queries ?? []
  const mutations = manifest.graphql?.mutations ?? []
  if (
    !response.ok ||
    manifest.graphql?.endpoint !== '/graphql' ||
    !queries.includes('oracleAsk') ||
    !queries.includes('biAsk') ||
    !mutations.includes('oracleFeedback') ||
    !paths.includes('/api') ||
    !paths.includes('/health') ||
    tools.length < 8 ||
    !tools.includes('oracle_answer') ||
    !tools.includes('bi_query')
  ) {
    console.error(`API SMOKE FAILED: GET /api вернул ${response.status} или неполный манифест`)
    process.exit(1)
  }
  console.log(
    `api smoke: GET /api 200 · GraphQL ${queries.length}+${mutations.length} операций · REST ${paths.length} · MCP ${(manifest.mcp ?? []).length} сервера / ${tools.length} инструментов`,
  )
}

/**
 * Проверка публичных маршрутов ответа core: страница /share с OG-метатегами
 * и детерминированная SVG-карточка /og/answer.svg (ARCHITECTURE / ADR-019).
 */
async function runShareSmoke() {
  const question = encodeURIComponent('курс доллара')
  const shareResponse = await fetch(`${coreBase}/share?q=${question}`, {
    signal: AbortSignal.timeout(10_000),
  })
  const shareHtml = await shareResponse.text()
  if (
    !shareResponse.ok ||
    !/<html/i.test(shareHtml) ||
    !/og:title/i.test(shareHtml) ||
    !/og:image/i.test(shareHtml) ||
    !shareHtml.includes('/og/answer.svg')
  ) {
    console.error(
      `SHARE SMOKE FAILED: /share ответил ${shareResponse.status}, нет HTML/OG-метатегов/ссылки на карточку`,
    )
    process.exit(1)
  }

  const ogResponse = await fetch(`${coreBase}/og/answer.svg?q=${question}`, {
    signal: AbortSignal.timeout(10_000),
  })
  const contentType = ogResponse.headers.get('content-type') ?? ''
  const ogSvg = await ogResponse.text()
  if (!ogResponse.ok || !contentType.includes('image/svg+xml') || !/<svg/i.test(ogSvg)) {
    console.error(
      `SHARE SMOKE FAILED: /og/answer.svg ответил ${ogResponse.status} (${contentType}), ожидался SVG`,
    )
    process.exit(1)
  }

  // Ссылка с рамкой выбранного чипа уточнения: страница и OG-карточка считают
  // ответ по рамке (oracleAnswer) и передают frame в редирект/og:image.
  const framedQuestion = encodeURIComponent('какая сейчас температура в Минске?')
  const frameParam = Buffer.from(
    JSON.stringify({
      metric: 'weather.temperature',
      aggregate: 'LAST',
      period: { kind: 'NOW', days: null, year: null, month: null, weekday: null },
      entities: {
        location: ['minsk'],
        currency: [],
        country: [],
        economy: [],
        fuel: [],
        project: [],
        package: [],
        topic: [],
        team: [],
      },
      mode: 'VALUE',
      direction: null,
    }),
    'utf8',
  ).toString('base64url')
  const framedShareResponse = await fetch(
    `${coreBase}/share?q=${framedQuestion}&frame=${frameParam}`,
    { signal: AbortSignal.timeout(10_000) },
  )
  const framedHtml = await framedShareResponse.text()
  if (
    !framedShareResponse.ok ||
    !framedHtml.includes(`&amp;frame=${frameParam}`) ||
    !framedHtml.includes(`/#ask?q=${framedQuestion}&amp;frame=${frameParam}`) ||
    !/Температура воздуха/i.test(framedHtml)
  ) {
    console.error(
      `SHARE SMOKE FAILED: /share с frame ответил ${framedShareResponse.status}, нет редиректа/OG с рамкой или ответа по рамке`,
    )
    process.exit(1)
  }
  const framedOgResponse = await fetch(
    `${coreBase}/og/answer.svg?q=${framedQuestion}&frame=${frameParam}`,
    { signal: AbortSignal.timeout(10_000) },
  )
  const framedSvg = await framedOgResponse.text()
  if (!framedOgResponse.ok || !/<svg/i.test(framedSvg) || !/Температура воздуха/i.test(framedSvg)) {
    console.error(
      `SHARE SMOKE FAILED: /og/answer.svg с frame ответил ${framedOgResponse.status}, нет SVG ответа по рамке`,
    )
    process.exit(1)
  }

  console.log(
    `share smoke: /share ${shareResponse.status} (${shareHtml.length} Б HTML с OG), /og/answer.svg ${ogResponse.status} (${ogSvg.length} Б SVG), frame: /share ${framedShareResponse.status} (${framedHtml.length} Б) + /og/answer.svg ${framedOgResponse.status} (${framedSvg.length} Б)`,
  )
}

await runOracleCrossCheck()
await runBiSmoke()
await runShareSmoke()
await runApiManifestSmoke()
