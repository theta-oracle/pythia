import type { ComponentType } from 'react'

/**
 * Реестры навигации. Первичный уровень живёт в шапке, источники — во втором
 * уровне под шапкой. Новый источник добавляется одной записью в SOURCES:
 * пилюля, адрес #source/<id>, перенаправление прежнего адреса и предзагрузка
 * экрана появляются сами.
 */

export type PrimaryId =
  'home' | 'ask' | 'sources' | 'monitor' | 'analytics' | 'welcome' | 'about' | 'api'

/** Тема страницы доверия (#about/<тема>). */
export type AboutTopic = 'sources' | 'honesty' | 'limits'

export interface PrimaryEntry {
  id: PrimaryId
  label: string
}

/** Первичный уровень навигации в шапке. */
export const PRIMARY: readonly PrimaryEntry[] = [
  { id: 'home', label: 'Обзор' },
  { id: 'ask', label: 'Спросить' },
  { id: 'analytics', label: 'Аналитика' },
  { id: 'sources', label: 'Источники' },
  { id: 'monitor', label: 'Мониторинг' },
]

/** Пропсы экрана источника: поиск и идентификатор источника из адреса. */
export interface SourceScreenProps {
  initialSearch?: string
  /** Идентификатор источника из маршрута (например, `forecast`): надёжнее чтения hash в рендере. */
  sourceId?: string
}

export interface SourceEntry {
  id: string
  label: string
  /** Прежние адреса, которые ведут на этот источник. */
  legacy?: readonly string[]
  /** Ленивая загрузка экрана: экспорт по имени, обёрнутый в default. */
  load: () => Promise<{ default: ComponentType<SourceScreenProps> }>
  /** Пропсы экрана из параметров адреса (#source/hn?search=…). */
  props?: (params: URLSearchParams) => SourceScreenProps
}

/** Второй уровень — источники; виден только внутри «Источников». */
export const SOURCES: readonly SourceEntry[] = [
  {
    id: 'hn',
    label: 'Лента',
    legacy: ['stories'],
    load: async () => ({ default: (await import('./screens/StoriesScreen')).StoriesScreen }),
    props: (params) => ({ initialSearch: params.get('search') ?? '' }),
  },
  {
    id: 'weather',
    label: 'Погода',
    legacy: ['weather'],
    load: async () => ({ default: (await import('./screens/WeatherScreen')).WeatherScreen }),
  },
  {
    id: 'air',
    label: 'Воздух',
    load: async () => ({ default: (await import('./screens/AirScreen')).AirScreen }),
    props: (params) => ({ initialSearch: params.get('search') ?? '' }),
  },
  {
    id: 'wiki',
    label: 'Вики',
    legacy: ['wiki'],
    load: async () => ({ default: (await import('./screens/WikiScreen')).WikiScreen }),
    props: (params) => ({ initialSearch: params.get('search') ?? '' }),
  },
  {
    id: 'geo',
    label: 'Землетрясения',
    load: async () => ({ default: (await import('./screens/GeoScreen')).GeoScreen }),
    props: (params) => ({ initialSearch: params.get('search') ?? '' }),
  },
  {
    id: 'energy',
    label: 'Энергия',
    load: async () => ({ default: (await import('./screens/EnergyScreen')).EnergyScreen }),
  },
  {
    id: 'finance',
    label: 'Курсы',
    load: async () => ({ default: (await import('./screens/FxScreen')).FxScreen }),
    props: (params) => ({ initialSearch: params.get('search') ?? '' }),
  },
  {
    id: 'forecast',
    label: 'Прогноз',
    load: async () => ({
      default: (await import('./screens/OracleSourceScreen')).OracleSourceScreen,
    }),
  },
  {
    id: 'worldbank',
    label: 'Макро',
    load: async () => ({
      default: (await import('./screens/OracleSourceScreen')).OracleSourceScreen,
    }),
  },
  {
    id: 'spaceweather',
    label: 'Космическая погода',
    load: async () => ({
      default: (await import('./screens/OracleSourceScreen')).OracleSourceScreen,
    }),
  },
  {
    id: 'eurostat',
    label: 'Евростат',
    load: async () => ({
      default: (await import('./screens/OracleSourceScreen')).OracleSourceScreen,
    }),
  },
  {
    id: 'owid',
    label: 'Энергетика мира',
    load: async () => ({
      default: (await import('./screens/OracleSourceScreen')).OracleSourceScreen,
    }),
  },
  {
    id: 'holidays',
    label: 'Праздники',
    load: async () => ({
      default: (await import('./screens/OracleSourceScreen')).OracleSourceScreen,
    }),
  },
  {
    id: 'oslo',
    label: 'Велопрокат Осло',
    load: async () => ({
      default: (await import('./screens/OracleSourceScreen')).OracleSourceScreen,
    }),
  },
  {
    id: 'sport',
    label: 'Спорт',
    load: async () => ({
      default: (await import('./screens/OracleSourceScreen')).OracleSourceScreen,
    }),
  },
  {
    id: 'news',
    label: 'Новости',
    load: async () => ({
      default: (await import('./screens/OracleSourceScreen')).OracleSourceScreen,
    }),
  },
  {
    id: 'politics',
    label: 'Политика',
    load: async () => ({
      default: (await import('./screens/OracleSourceScreen')).OracleSourceScreen,
    }),
  },
  {
    id: 'pypi',
    label: 'PyPI',
    load: async () => ({
      default: (await import('./screens/OracleSourceScreen')).OracleSourceScreen,
    }),
  },
  {
    id: 'marine',
    label: 'Море',
    load: async () => ({
      default: (await import('./screens/OracleSourceScreen')).OracleSourceScreen,
    }),
  },
  {
    id: 'climate',
    label: 'Климат',
    load: async () => ({
      default: (await import('./screens/OracleSourceScreen')).OracleSourceScreen,
    }),
  },
]

/** Первый источник реестра — выбор по умолчанию. */
export function firstSource(): SourceEntry {
  const first = SOURCES[0]
  if (!first) {
    throw new Error('Реестр источников пуст')
  }
  return first
}

/** Источник по адресу или первый из реестра. */
export function sourceById(id: string | null): SourceEntry {
  return SOURCES.find((entry) => entry.id === id) ?? firstSource()
}

/** Маршрут — то, что живёт в адресе страницы. */
export interface WebRoute {
  primary: PrimaryId
  /** Активный источник, когда первичный уровень — «Источники». */
  source: string | null
  /** Тема страницы доверия, когда первичный уровень — `about`. */
  topic?: AboutTopic
  /** Параметры после «?» в адресе. */
  params: URLSearchParams
}

/** Адрес источника: #source/hn?search=python. */
export function sourceHash(id: string, params?: Record<string, string>): string {
  const query = params == null ? '' : new URLSearchParams(params).toString()
  return `#source/${id}${query.length > 0 ? `?${query}` : ''}`
}

/** Канонический адрес маршрута; параметры («?q=…» вопроса) сохраняются — адрес можно переслать. */
export function routeToHash(route: WebRoute): string {
  if (route.primary === 'about') {
    return `#about/${route.topic ?? 'sources'}`
  }
  if (route.primary !== 'sources') {
    const query = new URLSearchParams(route.params).toString()
    return `#${route.primary}${query.length > 0 ? `?${query}` : ''}`
  }
  return sourceHash(sourceById(route.source).id, Object.fromEntries(route.params))
}

/**
 * Адрес страницы → маршрут. Прежние адреса (#stories, #weather, #wiki)
 * открывают те же экраны, неизвестное — «Обзор».
 */
export function parseHash(hash: string): WebRoute {
  const [path = '', query = ''] = hash.replace(/^#/, '').split('?')
  const params = new URLSearchParams(query)
  const legacy = SOURCES.find((entry) => entry.legacy?.includes(path))
  if (legacy) {
    return { primary: 'sources', source: legacy.id, params }
  }
  if (
    path === 'ask' ||
    path === 'monitor' ||
    path === 'analytics' ||
    path === 'welcome' ||
    path === 'api'
  ) {
    return { primary: path, source: null, params }
  }
  if (path === 'about' || path.startsWith('about/')) {
    const raw = path === 'about' ? '' : path.slice('about/'.length)
    const topic: AboutTopic =
      raw === 'honesty' || raw === 'limits' || raw === 'sources' ? raw : 'sources'
    return { primary: 'about', source: null, topic, params }
  }
  if (path === 'sources' || path.startsWith('source/')) {
    const id = path === 'sources' ? null : path.slice('source/'.length)
    return SOURCES.some((entry) => entry.id === id)
      ? { primary: 'sources', source: id, params }
      : { primary: 'sources', source: firstSource().id, params: new URLSearchParams() }
  }
  // #home, #top (знак в шапке) и всё неизвестное — «Обзор».
  return { primary: 'home', source: null, params: new URLSearchParams() }
}
