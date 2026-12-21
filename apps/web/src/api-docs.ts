/**
 * Тексты витрины API и MCP (#api): примеры запросов, конфигурация клиентов и
 * списки инструментов. Чистые данные без React — покрываются api.test.ts.
 */

export const GRAPHQL_ENDPOINT = 'POST /graphql'

export const GRAPHQL_CURL = `curl -s http://localhost:4000/graphql \\
  -H 'content-type: application/json' \\
  -d '{"query":"{ oracleAsk(question: \\"на сколько градусов в Минске холоднее Варшавы сейчас?\\") { outcome understood answer { label value unit detail } frame { metric aggregate mode derive } } }"}'`

export const GRAPHQL_BI_CURL = `curl -s http://localhost:4000/graphql \\
  -H 'content-type: application/json' \\
  -d '{"query":"{ biScenarios { id title scope category widgetCount } }"}'`

export const ORACLE_OPERATIONS = [
  'oracleAsk',
  'oracleAnswer',
  'oracleCatalog',
  'oracleHealth',
  'oracleChecks',
  'oracleFeedback',
] as const

export const BI_OPERATIONS = [
  'biCatalog',
  'biAsk',
  'biQuery',
  'biPulse',
  'biScenarios',
  'biDashboards',
  'biDashboard',
  'biDrill',
  'biAuthState',
] as const

export const ORACLE_TOOLS = [
  { name: 'oracle_catalog', text: 'показатели, сущности и проверенные примеры вопросов' },
  { name: 'oracle_ask', text: 'вопрос словами; previousFrame включает follow-up' },
  { name: 'oracle_answer', text: 'пересчёт по готовой рамке, включая derive' },
  { name: 'oracle_health', text: 'самопроверка, сертификат и счётчики журнала' },
] as const

export const BI_TOOLS = [
  { name: 'bi_catalog', text: 'метрики, единицы, владельцы, версии и цели' },
  { name: 'bi_ask', text: 'вопрос словами по реестру BI' },
  { name: 'bi_query', text: 'структурная рамка с фильтрами и разрезом' },
  { name: 'bi_pulse', text: 'значения, изменение и прогресс к цели' },
] as const

export const MCP_CLIENT_CONFIG = `{
  "mcp": {
    "pythia-oracle": {
      "type": "local",
      "command": ["pnpm", "--silent", "oracle:mcp"],
      "enabled": true
    },
    "pythia-bi": {
      "type": "local",
      "command": ["pnpm", "--silent", "bi:mcp"],
      "enabled": true
    }
  }
}`

export const MCP_CLIENTS_CONFIG = `{
  "mcpServers": {
    "pythia-oracle": { "command": "pnpm", "args": ["--silent", "oracle:mcp"] },
    "pythia-bi": { "command": "pnpm", "args": ["--silent", "bi:mcp"] }
  }
}`

export const REST_ROUTES = [
  { method: 'GET', path: '/api', text: 'машиночитаемый манифест: операции GraphQL, REST и MCP' },
  { method: 'GET', path: '/health', text: 'здоровье шлюза и подграф' },
  { method: 'GET', path: '/monitoring', text: 'rps, p50/p95, трейсы и кэш' },
  { method: 'GET', path: '/metrics', text: 'метрики Prometheus' },
  { method: 'GET', path: '/share?q=…&frame=…', text: 'публичная ссылка с OG-метатегами' },
  {
    method: 'GET',
    path: '/og/answer.svg?q=…&frame=…',
    text: 'детерминированная OG-карточка ответа',
  },
] as const
