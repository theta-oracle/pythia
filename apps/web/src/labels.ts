/**
 * Словари пользовательских подписей. Значения из данных («REST», «en.wikipedia»,
 * «minsk», «ok») переводятся в русский текст в одном месте; незнакомое значение
 * показывается как в данных. Без React — только преобразования, их покрывает
 * labels.test.ts.
 */

// ---------- Типы источников ----------

export const SOURCE_KIND_LABELS: Record<string, string> = {
  REST: 'REST API',
  OPEN_API: 'открытый API',
  OPEN_DATA: 'открытые данные',
  RSS: 'RSS-лента',
}

/** Тип источника бейджем: «REST», «OPEN_API» → «REST API», «открытый API». */
export function sourceKindLabel(kind: string): string {
  return SOURCE_KIND_LABELS[kind] ?? kind
}

// ---------- Проекты Википедии ----------

export const WIKI_PROJECT_LABELS: Record<string, string> = {
  'en.wikipedia': 'Английская Википедия',
  'ru.wikipedia': 'Русская Википедия',
}

/** Проект Википедии в шапке и переключателе; незнакомый — как в данных. */
export function wikiProjectLabel(project: string): string {
  return WIKI_PROJECT_LABELS[project] ?? project
}

// ---------- Локации погоды и воздуха ----------

export const LOCATION_LABELS: Record<string, string> = {
  minsk: 'Минск',
  warsaw: 'Варшава',
  vilnius: 'Вильнюс',
  riga: 'Рига',
  tallinn: 'Таллин',
  kyiv: 'Киев',
  moscow: 'Москва',
  berlin: 'Берлин',
  prague: 'Прага',
  vienna: 'Вена',
  budapest: 'Будапешт',
  bucharest: 'Бухарест',
  sofia: 'София',
  stockholm: 'Стокгольм',
  helsinki: 'Хельсинки',
}

/** Локация в фильтрах и таблицах: «minsk» → «Минск»; незнакомая — как в данных. */
export function locationLabel(name: string): string {
  return LOCATION_LABELS[name] ?? name
}

// ---------- Названия источников ----------

/** Названия источников на общем экране по каталогу оракула, ключ — адрес (#source/<id>). */
export const SOURCE_TITLE_LABELS: Record<string, string> = {
  forecast: 'Прогноз погоды',
  worldbank: 'Макропоказатели',
  spaceweather: 'Космическая погода',
  eurostat: 'Евростат',
  owid: 'Энергетика мира',
  holidays: 'Праздники',
  oslo: 'Велопрокат Осло',
  sport: 'Спорт',
  news: 'Новости',
  politics: 'Политика',
  pypi: 'Скачивания PyPI',
  marine: 'Морские наблюдения',
  climate: 'Климатические проекции',
}

/** Название источника по адресу: «forecast» → «Прогноз погоды»; незнакомое — как в адресе. */
export function sourceTitleLabel(id: string): string {
  return SOURCE_TITLE_LABELS[id] ?? id
}

// ---------- Состояния базы на «Мониторинге» ----------

/** Состояние базы подграфы: ok → «в порядке», unknown → «неизвестно», иное — «сбой». */
export function dbStatusLabel(db: string): string {
  if (db === 'ok') {
    return 'в порядке'
  }
  return db === 'unknown' ? 'неизвестно' : 'сбой'
}

// ---------- Назначение источников (страница «Источники и лицензии») ----------

const SOURCE_PURPOSE_LABELS: Record<string, string> = {
  hn: 'Истории и обсуждения',
  weather: 'Погода: факт',
  air: 'Качество воздуха',
  wiki: 'Просмотры Википедии',
  earthquakes: 'Землетрясения',
  carbon: 'Углеродоёмкость сети',
  fx: 'Курсы валют',
  forecast: 'Прогноз погоды',
  worldbank: 'Макро: население, ВВП',
  spaceweather: 'Солнечная активность',
  holidays: 'Праздники стран',
  owid: 'Ряды по странам',
  eurostat: 'Экономика ЕС',
  oslo: 'Велопрокат Осло',
  sport: 'Футбол: Премьер-лига',
  news: 'Новости',
  politics: 'Петиции парламента',
  pypi: 'Скачивания пакетов Python',
  marine: 'Волны и температура моря',
  climate: 'Климатические проекции до 2050',
}

/** Коротко, что даёт источник: id реестра (`src-hn`) → «Истории и обсуждения». */
export function sourcePurposeLabel(id: string): string {
  const key = id.trim().toLowerCase().replace(/^src-/, '')
  return SOURCE_PURPOSE_LABELS[key] ?? 'Данные источника'
}

// ---------- «Мониторинг»: службы и запросы ----------

const SUBGRAPH_LABELS: Record<string, string> = {
  core: 'Ядро оракула',
  weather: 'Погода',
  hn: 'Лента',
  wiki: 'Википедия',
  geo: 'Землетрясения',
  energy: 'Энергия',
  finance: 'Курсы',
  bi: 'Аналитика',
}

/** Название службы шлюза по имени подграфы: `hn` → «Лента»; незнакомое — «Служба». */
export function subgraphLabel(name: string): string {
  return SUBGRAPH_LABELS[name.trim().toLowerCase()] ?? 'Служба'
}

const OPERATION_LABELS: Record<string, string> = {
  anonymous: 'Запрос без имени',
  PythiaHome: 'Обзор',
  CollectorState: 'Состояние сбора',
  SourceRuns: 'Журнал сборов',
  CollectNow: 'Запуск сбора',
  GatewayMonitoring: 'Мониторинг',
  OracleAsk: 'Вопрос оракулу',
  OracleExamples: 'Примеры',
  OracleCatalog: 'Каталог оракула',
  OracleSource: 'Экран источника',
  OracleSourceInfo: 'Справка источника',
  OracleAnswer: 'Ответ оракула',
  OracleMetricAnswer: 'Показатель источника',
  OracleInsights: 'Наблюдения',
  InsightLog: 'Архив наблюдений',
  WeatherScreen: 'Погода',
  AirScreen: 'Воздух',
  WikiScreen: 'Википедия',
  GeoScreen: 'Землетрясения',
  EnergyScreen: 'Энергия',
  FxScreen: 'Курсы',
  HnStories: 'Лента',
  BiCatalog: 'Каталог показателей',
  BiPulse: 'Пульс показателей',
  BiDashboards: 'Дашборды',
  BiQuery: 'Запрос показателя',
  BiAudit: 'Журнал действий',
  BiAlertStatuses: 'Оповещения',
}

/** Название операции GraphQL по-русски; незнакомая — «Запрос», без сырого имени. */
export function operationLabel(operation: string): string {
  const trimmed = operation.trim()
  return OPERATION_LABELS[trimmed] ?? (trimmed.length === 0 ? 'Запрос' : 'Запрос')
}

// ---------- Строки фактов ----------

/** Формы «источников» для строк фактов: «Источник», а не «подграфа». */
export const SOURCE_COUNT_FORMS: [string, string, string] = ['источник', 'источника', 'источников']
