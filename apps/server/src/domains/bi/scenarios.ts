/**
 * Пакет готовых сценариев BI на существующем семантическом слое (metrics-as-code):
 * дашборды по отраслям (продажи, прибыль, клиенты) и странам/регионам
 * (мировая энергетика, энергопереход, углеродный след, богатство, доходные
 * группы, Европа, Северные страны, Центральная Европа).
 *
 * Сценарий — обычный `BiDashboardInput`: только семантические рамки, без
 * формул и SQL. Шаблоны, для которых в текущем реестре нет нужных показателей
 * или измерений, молча не показываются; каждый собранный сценарий проходит
 * ту же валидацию, что и сохранённый дашборд (`validateDashboardInput`).
 */
import { validateDashboardInput } from './dashboard.js'
import type {
  BiAction,
  BiDefinition,
  BiFilterInput,
  BiPeriodInput,
  BiQueryInput,
  BiRankOrder,
  BiWidgetDefinition,
  BiWidgetKind,
  BiWidgetSize,
} from './types.js'

export type BiScenarioScope = 'industry' | 'country' | 'region'

export interface BiScenarioDefinition {
  id: string
  title: string
  description: string
  scope: BiScenarioScope
  /** Тема сценария: «Продажи», «Энергетика», «Европа». */
  category: string
  filters: BiFilterInput[]
  widgets: BiWidgetDefinition[]
}

interface WidgetSpec {
  metric: string
  title: string
  kind: BiWidgetKind
  size: BiWidgetSize
  groupBy?: string
  action?: BiAction
  limit?: number
  order?: BiRankOrder
  filters?: BiFilterInput[]
  period?: BiPeriodInput
}

interface ScenarioSpec {
  id: string
  title: string
  description: string
  scope: BiScenarioScope
  category: string
  filters?: BiFilterInput[]
  widgets: WidgetSpec[]
}

const TEMPLATES: readonly ScenarioSpec[] = [
  // ---------- Демо-продажи: отраслевые сценарии ----------
  {
    id: 'sales-overview',
    title: 'Обзор продаж',
    description: 'Выручка, заказы, прибыль и маржинальность за 30 дней: регионы, каналы и товары.',
    scope: 'industry',
    category: 'Продажи',
    widgets: [
      { metric: 'sales.revenue', title: 'Выручка', kind: 'kpi', size: 'half' },
      {
        metric: 'sales.orders',
        title: 'Заказы: изменение',
        kind: 'kpi',
        size: 'half',
        action: 'change',
      },
      { metric: 'sales.profit', title: 'Прибыль', kind: 'kpi', size: 'half' },
      { metric: 'sales.margin', title: 'Маржинальность', kind: 'kpi', size: 'half' },
      {
        metric: 'sales.revenue',
        title: 'Выручка по регионам',
        kind: 'bar',
        size: 'half',
        groupBy: 'region',
        limit: 4,
      },
      {
        metric: 'sales.revenue',
        title: 'Выручка по каналам',
        kind: 'pie',
        size: 'half',
        groupBy: 'channel',
        limit: 3,
      },
      {
        metric: 'sales.revenue',
        title: 'Выручка по товарам',
        kind: 'table',
        size: 'full',
        groupBy: 'product',
        limit: 8,
      },
    ],
  },
  {
    id: 'sales-regions',
    title: 'Регионы и каналы',
    description: 'Где продаём: выручка, заказы, средний чек и сравнение регионов с каналами.',
    scope: 'industry',
    category: 'Продажи',
    widgets: [
      { metric: 'sales.revenue', title: 'Выручка', kind: 'kpi', size: 'half' },
      { metric: 'sales.orders', title: 'Заказы', kind: 'kpi', size: 'half' },
      {
        metric: 'sales.revenue',
        title: 'Выручка по регионам',
        kind: 'bar',
        size: 'half',
        groupBy: 'region',
        limit: 4,
      },
      {
        metric: 'sales.revenue',
        title: 'Выручка по каналам',
        kind: 'pie',
        size: 'half',
        groupBy: 'channel',
        limit: 3,
      },
      {
        metric: 'sales.orders',
        title: 'Заказы по регионам',
        kind: 'bar',
        size: 'half',
        groupBy: 'region',
        limit: 4,
      },
      {
        metric: 'sales.orders',
        title: 'Заказы по каналам',
        kind: 'bar',
        size: 'half',
        groupBy: 'channel',
        limit: 3,
      },
      {
        metric: 'sales.avg_check',
        title: 'Средний чек по регионам',
        kind: 'table',
        size: 'full',
        groupBy: 'region',
        limit: 4,
      },
    ],
  },
  {
    id: 'sales-profit',
    title: 'Прибыль и скидки',
    description: 'Прибыль, маржинальность, скидки и средний чек по регионам, каналам и товарам.',
    scope: 'industry',
    category: 'Финансы',
    widgets: [
      { metric: 'sales.profit', title: 'Прибыль', kind: 'kpi', size: 'half' },
      { metric: 'sales.margin', title: 'Маржинальность', kind: 'kpi', size: 'half' },
      { metric: 'sales.discount', title: 'Скидки', kind: 'kpi', size: 'half' },
      { metric: 'sales.avg_check', title: 'Средний чек', kind: 'kpi', size: 'half' },
      {
        metric: 'sales.profit',
        title: 'Прибыль по регионам',
        kind: 'bar',
        size: 'half',
        groupBy: 'region',
        limit: 4,
      },
      {
        metric: 'sales.profit',
        title: 'Прибыль по каналам',
        kind: 'pie',
        size: 'half',
        groupBy: 'channel',
        limit: 3,
      },
      {
        metric: 'sales.margin',
        title: 'Маржинальность по товарам',
        kind: 'table',
        size: 'full',
        groupBy: 'product',
        limit: 8,
      },
    ],
  },
  {
    id: 'sales-products',
    title: 'Товары и корзина',
    description: 'Продано товаров, средний чек, единиц в заказе и цена единицы по товарам.',
    scope: 'industry',
    category: 'Ассортимент',
    widgets: [
      { metric: 'sales.units', title: 'Продано товаров', kind: 'kpi', size: 'half' },
      { metric: 'sales.avg_check', title: 'Средний чек', kind: 'kpi', size: 'half' },
      {
        metric: 'sales.avg_units',
        title: 'Среднее количество в заказе',
        kind: 'kpi',
        size: 'half',
      },
      {
        metric: 'sales.avg_price',
        title: 'Средняя цена единицы',
        kind: 'kpi',
        size: 'half',
      },
      {
        metric: 'sales.units',
        title: 'Продано товаров по товарам',
        kind: 'bar',
        size: 'half',
        groupBy: 'product',
        limit: 4,
      },
      {
        metric: 'sales.avg_price',
        title: 'Средняя цена по товарам',
        kind: 'bar',
        size: 'half',
        groupBy: 'product',
        limit: 4,
      },
      {
        metric: 'sales.margin',
        title: 'Маржинальность по товарам',
        kind: 'table',
        size: 'full',
        groupBy: 'product',
        limit: 8,
      },
    ],
  },
  {
    id: 'sales-customers',
    title: 'Клиенты и каналы',
    description: 'Активные клиенты, заказы, выручка и средний чек по каналам и регионам.',
    scope: 'industry',
    category: 'Клиенты',
    widgets: [
      { metric: 'sales.customers', title: 'Клиенты', kind: 'kpi', size: 'half' },
      { metric: 'sales.orders', title: 'Заказы', kind: 'kpi', size: 'half' },
      { metric: 'sales.avg_check', title: 'Средний чек', kind: 'kpi', size: 'half' },
      { metric: 'sales.revenue', title: 'Выручка', kind: 'kpi', size: 'half' },
      {
        metric: 'sales.customers',
        title: 'Клиенты по каналам',
        kind: 'bar',
        size: 'half',
        groupBy: 'channel',
        limit: 3,
      },
      {
        metric: 'sales.orders',
        title: 'Заказы по каналам',
        kind: 'pie',
        size: 'half',
        groupBy: 'channel',
        limit: 3,
      },
      {
        metric: 'sales.customers',
        title: 'Клиенты по регионам',
        kind: 'table',
        size: 'full',
        groupBy: 'region',
        limit: 4,
      },
    ],
  },
  {
    id: 'sales-capitals',
    title: 'Москва и Санкт-Петербург',
    description: 'Столичные регионы: выручка, прибыль, маржинальность, каналы и товары.',
    scope: 'region',
    category: 'Столицы',
    filters: [{ dimension: 'region', values: ['moscow', 'spb'] }],
    widgets: [
      { metric: 'sales.revenue', title: 'Выручка', kind: 'kpi', size: 'half' },
      { metric: 'sales.profit', title: 'Прибыль', kind: 'kpi', size: 'half' },
      { metric: 'sales.margin', title: 'Маржинальность', kind: 'kpi', size: 'half' },
      { metric: 'sales.avg_check', title: 'Средний чек', kind: 'kpi', size: 'half' },
      {
        metric: 'sales.revenue',
        title: 'Выручка по каналам',
        kind: 'bar',
        size: 'half',
        groupBy: 'channel',
        limit: 3,
      },
      {
        metric: 'sales.revenue',
        title: 'Выручка по товарам',
        kind: 'pie',
        size: 'half',
        groupBy: 'product',
        limit: 4,
      },
      {
        metric: 'sales.orders',
        title: 'Заказы по регионам',
        kind: 'table',
        size: 'full',
        groupBy: 'region',
        limit: 4,
      },
    ],
  },

  // ---------- Пилот OWID: страновые и отраслевые сценарии ----------
  {
    id: 'owid-world-energy',
    title: 'Мировая энергетика',
    description:
      'Первичное потребление, генерация, спрос и энергия на человека по странам и регионам мира (OWID).',
    scope: 'country',
    category: 'Энергетика',
    widgets: [
      {
        metric: 'energy.primary',
        title: 'Первичное потребление энергии',
        kind: 'kpi',
        size: 'half',
      },
      {
        metric: 'energy.generation',
        title: 'Генерация электричества',
        kind: 'kpi',
        size: 'half',
      },
      { metric: 'energy.demand', title: 'Спрос на электричество', kind: 'kpi', size: 'half' },
      {
        metric: 'energy.per_capita',
        title: 'Энергия на человека',
        kind: 'kpi',
        size: 'half',
      },
      {
        metric: 'energy.primary',
        title: 'Первичное потребление по странам',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 8,
      },
      {
        metric: 'energy.primary',
        title: 'Первичное потребление по регионам',
        kind: 'pie',
        size: 'half',
        groupBy: 'region',
        limit: 7,
      },
      {
        metric: 'energy.generation',
        title: 'Генерация по странам',
        kind: 'table',
        size: 'full',
        groupBy: 'country',
        limit: 8,
      },
    ],
  },
  {
    id: 'owid-transition',
    title: 'Энергопереход',
    description:
      'Доли ВИЭ, ветра, солнца и атома в электричестве: средние по странам и разбивка по странам.',
    scope: 'country',
    category: 'Энергетика',
    widgets: [
      { metric: 'energy.renewables', title: 'Доля ВИЭ: средняя', kind: 'kpi', size: 'half' },
      { metric: 'energy.wind', title: 'Доля ветра: средняя', kind: 'kpi', size: 'half' },
      { metric: 'energy.solar', title: 'Доля солнца: средняя', kind: 'kpi', size: 'half' },
      { metric: 'energy.nuclear', title: 'Доля атома: средняя', kind: 'kpi', size: 'half' },
      {
        metric: 'energy.renewables',
        title: 'Доля ВИЭ по странам',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 8,
      },
      {
        metric: 'energy.wind',
        title: 'Доля ветра по странам',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 8,
      },
      {
        metric: 'energy.solar',
        title: 'Доля солнца по странам',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 8,
      },
      {
        metric: 'energy.nuclear',
        title: 'Доля атома по странам',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 8,
      },
    ],
  },
  {
    id: 'owid-carbon',
    title: 'Углеродный след электричества',
    description:
      'Углеродоёмкость генерации: средняя, самые углеродоёмкие и самые чистые страны, регионы и доходные группы.',
    scope: 'country',
    category: 'Экология',
    widgets: [
      {
        metric: 'energy.carbon',
        title: 'Углеродоёмкость: средняя',
        kind: 'kpi',
        size: 'half',
      },
      { metric: 'energy.generation', title: 'Генерация электричества', kind: 'kpi', size: 'half' },
      {
        metric: 'energy.carbon',
        title: 'Самые углеродоёмкие страны',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 8,
      },
      {
        metric: 'energy.carbon',
        title: 'Самая чистая генерация',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        order: 'asc',
        limit: 8,
      },
      {
        metric: 'energy.carbon',
        title: 'Углеродоёмкость по регионам',
        kind: 'bar',
        size: 'half',
        groupBy: 'region',
        limit: 7,
      },
      {
        metric: 'energy.carbon',
        title: 'Углеродоёмкость по доходным группам',
        kind: 'bar',
        size: 'half',
        groupBy: 'income',
        limit: 4,
      },
      {
        metric: 'energy.carbon',
        title: 'Углеродоёмкость по странам',
        kind: 'table',
        size: 'full',
        groupBy: 'country',
        limit: 8,
      },
    ],
  },
  {
    id: 'owid-wealth',
    title: 'Богатство и население',
    description: 'ВВП, население, ВВП на душу и энергия на человека по странам и регионам мира.',
    scope: 'country',
    category: 'Экономика',
    widgets: [
      { metric: 'energy.gdp', title: 'ВВП', kind: 'kpi', size: 'half' },
      { metric: 'energy.population', title: 'Население', kind: 'kpi', size: 'half' },
      { metric: 'energy.gdp_per_capita', title: 'ВВП на душу', kind: 'kpi', size: 'half' },
      {
        metric: 'energy.per_capita',
        title: 'Энергия на человека',
        kind: 'kpi',
        size: 'half',
      },
      {
        metric: 'energy.gdp_per_capita',
        title: 'ВВП на душу по странам',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 8,
      },
      {
        metric: 'energy.gdp',
        title: 'ВВП по регионам',
        kind: 'pie',
        size: 'half',
        groupBy: 'region',
        limit: 7,
      },
      {
        metric: 'energy.population',
        title: 'Население по странам',
        kind: 'table',
        size: 'full',
        groupBy: 'country',
        limit: 8,
      },
    ],
  },
  {
    id: 'owid-income',
    title: 'Доходные группы',
    description: 'Как энергетика и экономика различаются между группами стран по уровню дохода.',
    scope: 'country',
    category: 'Доходы',
    widgets: [
      { metric: 'energy.gdp', title: 'ВВП', kind: 'kpi', size: 'half' },
      { metric: 'energy.population', title: 'Население', kind: 'kpi', size: 'half' },
      {
        metric: 'energy.gdp',
        title: 'ВВП по доходным группам',
        kind: 'bar',
        size: 'half',
        groupBy: 'income',
        limit: 4,
      },
      {
        metric: 'energy.population',
        title: 'Население по доходным группам',
        kind: 'bar',
        size: 'half',
        groupBy: 'income',
        limit: 4,
      },
      {
        metric: 'energy.primary',
        title: 'Потребление энергии по доходным группам',
        kind: 'pie',
        size: 'half',
        groupBy: 'income',
        limit: 4,
      },
      {
        metric: 'energy.renewables',
        title: 'Доля ВИЭ по доходным группам',
        kind: 'bar',
        size: 'half',
        groupBy: 'income',
        limit: 4,
      },
      {
        metric: 'energy.gdp_per_capita',
        title: 'ВВП на душу по доходным группам',
        kind: 'table',
        size: 'full',
        groupBy: 'income',
        limit: 4,
      },
    ],
  },
  {
    id: 'owid-europe',
    title: 'Европа и Центральная Азия',
    description:
      'Регион Европы и Центральной Азии: энергия, ВВП, ВИЭ, углеродоёмкость и доходные группы.',
    scope: 'region',
    category: 'Европа',
    filters: [{ dimension: 'region', values: ['europe'] }],
    widgets: [
      {
        metric: 'energy.primary',
        title: 'Первичное потребление энергии',
        kind: 'kpi',
        size: 'half',
      },
      { metric: 'energy.gdp', title: 'ВВП', kind: 'kpi', size: 'half' },
      { metric: 'energy.renewables', title: 'Доля ВИЭ: средняя', kind: 'kpi', size: 'half' },
      {
        metric: 'energy.carbon',
        title: 'Углеродоёмкость: средняя',
        kind: 'kpi',
        size: 'half',
      },
      {
        metric: 'energy.generation',
        title: 'Генерация по странам',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 8,
      },
      {
        metric: 'energy.renewables',
        title: 'Доля ВИЭ по странам',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 8,
      },
      {
        metric: 'energy.demand',
        title: 'Спрос на электричество по странам',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 8,
      },
      {
        metric: 'energy.primary',
        title: 'Потребление энергии по доходным группам',
        kind: 'pie',
        size: 'half',
        groupBy: 'income',
        limit: 4,
      },
      {
        metric: 'energy.carbon',
        title: 'Углеродоёмкость по странам',
        kind: 'table',
        size: 'full',
        groupBy: 'country',
        limit: 8,
      },
    ],
  },
  {
    id: 'owid-nordics',
    title: 'Северные страны',
    description:
      'Швеция, Норвегия, Дания и Финляндия: ВИЭ, ветер, углеродоёмкость, энергия и ВВП на душу.',
    scope: 'country',
    category: 'Северные страны',
    filters: [{ dimension: 'country', values: ['swe', 'nor', 'dnk', 'fin'] }],
    widgets: [
      { metric: 'energy.renewables', title: 'Доля ВИЭ: средняя', kind: 'kpi', size: 'half' },
      {
        metric: 'energy.carbon',
        title: 'Углеродоёмкость: средняя',
        kind: 'kpi',
        size: 'half',
      },
      { metric: 'energy.gdp_per_capita', title: 'ВВП на душу', kind: 'kpi', size: 'half' },
      {
        metric: 'energy.per_capita',
        title: 'Энергия на человека',
        kind: 'kpi',
        size: 'half',
      },
      {
        metric: 'energy.renewables',
        title: 'Доля ВИЭ по странам',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 4,
      },
      {
        metric: 'energy.wind',
        title: 'Доля ветра по странам',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 4,
      },
      {
        metric: 'energy.generation',
        title: 'Генерация по странам',
        kind: 'pie',
        size: 'half',
        groupBy: 'country',
        limit: 4,
      },
      {
        metric: 'energy.carbon',
        title: 'Углеродоёмкость по странам',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 4,
      },
      {
        metric: 'energy.per_capita',
        title: 'Энергия на человека по странам',
        kind: 'table',
        size: 'full',
        groupBy: 'country',
        limit: 4,
      },
    ],
  },
  {
    id: 'owid-central-europe',
    title: 'Центральная Европа',
    description:
      'Польша, Германия, Чехия и Словакия: ВВП, население, генерация, ВИЭ и спрос на электричество.',
    scope: 'country',
    category: 'Центральная Европа',
    filters: [{ dimension: 'country', values: ['pol', 'deu', 'cze', 'svk'] }],
    widgets: [
      { metric: 'energy.gdp', title: 'ВВП', kind: 'kpi', size: 'half' },
      { metric: 'energy.population', title: 'Население', kind: 'kpi', size: 'half' },
      { metric: 'energy.gdp_per_capita', title: 'ВВП на душу', kind: 'kpi', size: 'half' },
      {
        metric: 'energy.carbon',
        title: 'Углеродоёмкость: средняя',
        kind: 'kpi',
        size: 'half',
      },
      {
        metric: 'energy.generation',
        title: 'Генерация по странам',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 4,
      },
      {
        metric: 'energy.renewables',
        title: 'Доля ВИЭ по странам',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 4,
      },
      {
        metric: 'energy.primary',
        title: 'Первичное потребление по странам',
        kind: 'pie',
        size: 'half',
        groupBy: 'country',
        limit: 4,
      },
      {
        metric: 'energy.demand',
        title: 'Спрос на электричество по странам',
        kind: 'bar',
        size: 'half',
        groupBy: 'country',
        limit: 4,
      },
      {
        metric: 'energy.solar',
        title: 'Доля солнца по странам',
        kind: 'table',
        size: 'full',
        groupBy: 'country',
        limit: 4,
      },
    ],
  },
]

function cloneFilter(filter: BiFilterInput): BiFilterInput {
  return { dimension: filter.dimension, values: [...filter.values] }
}

function buildScenario(def: BiDefinition, spec: ScenarioSpec): BiScenarioDefinition | null {
  const widgets: BiWidgetDefinition[] = []
  for (const [index, item] of spec.widgets.entries()) {
    const metric = def.metrics.find((entry) => entry.id === item.metric)
    if (metric == null) {
      return null
    }
    const query: BiQueryInput = {
      metric: item.metric,
      period: { ...(item.period ?? metric.defaultPeriod) },
      filters: (item.filters ?? []).map(cloneFilter),
      groupBy: item.groupBy ?? null,
      limit: item.limit ?? 5,
      action: item.action ?? 'value',
      order: item.order ?? 'desc',
    }
    widgets.push({
      id: `${spec.id}-w${index + 1}`,
      title: item.title,
      kind: item.kind,
      query,
      size: item.size,
    })
  }
  try {
    const validated = validateDashboardInput(def, {
      title: spec.title,
      description: spec.description,
      filters: spec.filters ?? [],
      widgets,
    })
    return {
      id: spec.id,
      title: spec.title,
      description: spec.description,
      scope: spec.scope,
      category: spec.category,
      filters: (validated.filters ?? []).map(cloneFilter),
      widgets: validated.widgets,
    }
  } catch {
    // Чужой реестр (или неполный набор показателей) просто не получает сценарий.
    return null
  }
}

/** Готовые сценарии, применимые к текущему реестру показателей. */
export function scenariosForDefinition(def: BiDefinition): BiScenarioDefinition[] {
  const scenarios: BiScenarioDefinition[] = []
  for (const spec of TEMPLATES) {
    const built = buildScenario(def, spec)
    if (built != null) {
      scenarios.push(built)
    }
  }
  return scenarios
}

/**
 * Запрос виджета с глобальными фильтрами сценария — как их накладывает
 * интерфейс дашборда (только по измерениям, которые поддерживает показатель).
 */
export function scenarioWidgetQuery(
  def: BiDefinition,
  scenario: Pick<BiScenarioDefinition, 'filters'>,
  widget: BiWidgetDefinition,
): BiQueryInput {
  const metric = def.metrics.find((item) => item.id === widget.query.metric)
  const allowed = metric?.dimensions ?? []
  const filters = (widget.query.filters ?? []).map(cloneFilter)
  for (const global of scenario.filters) {
    if (!allowed.includes(global.dimension)) {
      continue
    }
    const copy = cloneFilter(global)
    const index = filters.findIndex((filter) => filter.dimension === global.dimension)
    if (index >= 0) {
      filters[index] = copy
    } else {
      filters.push(copy)
    }
  }
  return { ...widget.query, filters }
}
