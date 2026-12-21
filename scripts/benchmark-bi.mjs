/**
 * Бенчмарк BI-контура через живой GraphQL: biAsk, biQuery, biPulse.
 * Замеряет перцентили p50/p95/p99, печатает JSON в stdout и сохраняет
 * отчёт в reports/bi-benchmark.json при BENCH_OUT.
 */
const endpoint = process.env.PYTHIA_GRAPHQL_URL ?? 'http://localhost:4000/graphql'
const iterations = Number(process.env.BENCH_REQUESTS ?? 60)

const cases = [
  [
    'biAsk',
    `query($q: String!) { biAsk(question: $q) { outcome reason } }`,
    { q: 'выручка по регионам за 30 дней' },
  ],
  [
    'biQuery',
    `query { biQuery(input: { metric: "sales.revenue", period: { kind: LAST_DAYS, days: 30 }, filters: [], groupBy: "region", limit: 5, action: VALUE, order: DESC }) { status } }`,
    {},
  ],
  ['biPulse', `query { biPulse { metric } }`, {}],
]

async function call(query, variables) {
  const started = performance.now()
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    })
    const body = await response.json()
    return { ms: performance.now() - started, ok: response.ok && body.errors == null }
  } catch {
    return { ms: performance.now() - started, ok: false }
  }
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return Number(sorted[index].toFixed(1))
}

const result = {}
for (const [name, query, variables] of cases) {
  const samples = []
  let errors = 0
  for (let i = 0; i < iterations; i += 1) {
    const { ms, ok } = await call(query, variables)
    samples.push(ms)
    if (!ok) errors += 1
  }
  samples.sort((a, b) => a - b)
  result[name] = {
    requests: iterations,
    errors,
    p50: percentile(samples, 50),
    p95: percentile(samples, 95),
    p99: percentile(samples, 99),
    max: Number(samples[samples.length - 1].toFixed(1)),
  }
}
console.log(JSON.stringify(result, null, 2))
