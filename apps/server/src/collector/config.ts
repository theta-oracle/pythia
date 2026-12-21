/** Настройки коллектора: параметры источников, интервалы и окна сбора. */

const DAY_MS = 86_400_000

/** Локальная дата в формате YYYY-MM-DD — срез по поясу хоста, а не по UTC. */
function localIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** UTC-дата в формате YYYY-MM-DD — как дневник Frankfurter. */
function utcIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export const WEATHER = {
  /** Пятнадцать городов: русское название label — для интерфейса и словаря оракула. */
  locations: [
    { name: 'minsk', label: 'Минск', latitude: 53.9, longitude: 27.5667, timezone: 'Europe/Minsk' },
    {
      name: 'warsaw',
      label: 'Варшава',
      latitude: 52.2297,
      longitude: 21.0122,
      timezone: 'Europe/Warsaw',
    },
    {
      name: 'vilnius',
      label: 'Вильнюс',
      latitude: 54.6872,
      longitude: 25.2797,
      timezone: 'Europe/Vilnius',
    },
    { name: 'riga', label: 'Рига', latitude: 56.9496, longitude: 24.1052, timezone: 'Europe/Riga' },
    {
      name: 'tallinn',
      label: 'Таллин',
      latitude: 59.437,
      longitude: 24.7536,
      timezone: 'Europe/Tallinn',
    },
    { name: 'kyiv', label: 'Киев', latitude: 50.4501, longitude: 30.5234, timezone: 'Europe/Kyiv' },
    {
      name: 'moscow',
      label: 'Москва',
      latitude: 55.7558,
      longitude: 37.6173,
      timezone: 'Europe/Moscow',
    },
    {
      name: 'berlin',
      label: 'Берлин',
      latitude: 52.52,
      longitude: 13.405,
      timezone: 'Europe/Berlin',
    },
    {
      name: 'prague',
      label: 'Прага',
      latitude: 50.0755,
      longitude: 14.4378,
      timezone: 'Europe/Prague',
    },
    {
      name: 'vienna',
      label: 'Вена',
      latitude: 48.2082,
      longitude: 16.3738,
      timezone: 'Europe/Vienna',
    },
    {
      name: 'budapest',
      label: 'Будапешт',
      latitude: 47.4979,
      longitude: 19.0402,
      timezone: 'Europe/Budapest',
    },
    {
      name: 'bucharest',
      label: 'Бухарест',
      latitude: 44.4268,
      longitude: 26.1025,
      timezone: 'Europe/Bucharest',
    },
    {
      name: 'sofia',
      label: 'София',
      latitude: 42.6977,
      longitude: 23.3219,
      timezone: 'Europe/Sofia',
    },
    {
      name: 'stockholm',
      label: 'Стокгольм',
      latitude: 59.3293,
      longitude: 18.0686,
      timezone: 'Europe/Stockholm',
    },
    {
      name: 'helsinki',
      label: 'Хельсинки',
      latitude: 60.1699,
      longitude: 24.9384,
      timezone: 'Europe/Helsinki',
    },
  ],
  /** Глубина истории: часовой архив с 2010-01-01 (~1,9 млн строк на 15 городов). */
  startDate: '2010-01-01',
  /** Раз в 6 часов: архив с лагом, окно большое и меняется редко. */
  intervalMinutes: 360,
  /** Свежее окно планового прогона: последние 30 суток архива. */
  freshDays: 30,
  chunkDays: 90,
  /** Кусок дозагрузки истории — год: ответ ~8,8 тыс. часовых строк на город. */
  historyChunkDays: 366,
  /** Годовых кусков за прогон дозагрузки (всего ~75 кусков на 15 городов). */
  historyChunksPerRun: 8,
  /** Политика Open-Meteo: не быстрее 10 запросов в минуту — пауза 6,1 с. */
  historyPauseMs: 6_100,
  /**
   * Лаг архива ~6 суток: «сейчас», «сегодня» и «за неделю» по погоде без
   * свежих часов не отвечаются. Последние сутки добираются из forecast API
   * (past_days) в ту же таблицу наблюдений.
   */
  pastDays: 7,
  /** Пауза между запросами forecast API при добивке свежих часов. */
  recentPauseMs: 1_100,
  hourly: [
    'temperature_2m',
    'relative_humidity_2m',
    'precipitation',
    'wind_speed_10m',
    'weather_code',
  ] as const,
}

/**
 * Конец окна архива Open-Meteo на момент сбора: сегодня минус 6 дней.
 * У архива лаг ~5 дней; захардкоженная дата замораживала сбор в прошлом.
 * Срез — по локальной дате, а не UTC: в утренние часы пояса (до 03:00 в Минске)
 * UTC-дата ещё «вчерашняя», и окно на день меньше задуманного.
 */
export function weatherEndDate(now: Date = new Date()): string {
  return localIsoDate(new Date(now.getTime() - 6 * DAY_MS))
}

/** Начало свежего окна архива: локальная дата freshDays суток назад. */
export function weatherFreshStartDate(now: Date = new Date()): string {
  return localIsoDate(new Date(now.getTime() - WEATHER.freshDays * DAY_MS))
}

export const HACKER_NEWS = {
  days: 14,
  /** Раз в час. */
  intervalMinutes: 60,
  /** Свежее окно планового сбора: последние 2 суток. */
  freshDays: 2,
  /** Глубина истории: истории с 2025-01-01 (~820 тыс. историй). */
  startDate: '2025-01-01',
  /** Кусок дозагрузки — трое суток (~3,5 тыс. историй, делится на части окна). */
  historyChunkDays: 3,
  /** Кусков за прогон дозагрузки (~72 суток истории за прогон). */
  historyChunksPerRun: 24,
  /**
   * Страница поиска Algolia: максимум 1000. Algolia не отдаёт страницы глубже
   * первой тысячи результатов за запрос (nbPages = 1 при 1000 на страницу),
   * поэтому окно, в которое история не влезает, делится пополам.
   */
  historyHitsPerPage: 1000,
  /** Вежливый темп Algolia: пауза не меньше секунды между запросами. */
  requestPauseMs: 1_100,
}

export const PAGEVIEWS = {
  projects: ['en.wikipedia', 'ru.wikipedia'],
  days: 5,
  /** Раз в 6 часов: окно и так короткое, целиком. */
  intervalMinutes: 360,
}

/** Топ-статьи за сутки: глубина истории под таблицей wiki_top_articles. */
export const WIKI_TOP = {
  /** Только английская Википедия: топ-1000 статей в сутки, один запрос на день. */
  project: 'en.wikipedia',
  /** Глубина истории: с 2026-01-01 (~342 дня × 1000 статей). */
  startDate: '2026-01-01',
  /** Свежее окно планового прогона: последние 5 суток. */
  freshDays: 5,
  /** Кусок дозагрузки — месяц дней: по одному запросу на день. */
  chunkDays: 30,
  /** Месячный кусок за прогон дозагрузки: ~86 запросов подряд Wikimedia душит 429. */
  historyChunksPerRun: 1,
  /** Вежливый темп Wikimedia REST: sustained-очередь душится 429 — пауза 5 с. */
  requestPauseMs: 5_000,
}

export const AIR_QUALITY = {
  /** Те же 15 городов, что у погоды: воздух — по всем локациям прогноза. */
  locations: WEATHER.locations,
  /** Глубина истории: с 2020-01-01 (на 15 городов ~930 тыс. строк). */
  startDate: '2020-01-01',
  chunkDays: 365,
  hourly: ['pm10', 'pm2_5', 'european_aqi'] as const,
  /** Раз в час. */
  intervalMinutes: 60,
  /** Свежее окно планового сбора: последние 3 суток. */
  freshDays: 3,
  /** Кусок дозагрузки истории — год (ответ небольшой). */
  historyChunkDays: 365,
  /** Кусков за прогон дозагрузки. */
  historyChunksPerRun: 16,
  /** Вежливый темп Open-Meteo AQ: пауза не меньше секунды между запросами. */
  historyPauseMs: 1_100,
}

/**
 * Конец окна качества воздуха: вчерашняя локальная дата — последний день
 * с полными часами. Хост Open-Meteo AQ отдаёт и свежие дни, поэтому
 * отдельного «архивного» окна с лагом, как у погоды, здесь не нужно.
 */
export function airEndDate(now: Date = new Date()): string {
  return localIsoDate(new Date(now.getTime() - DAY_MS))
}

/** Начало свежего окна воздуха: локальная дата freshDays суток назад. */
export function airFreshStartDate(now: Date = new Date()): string {
  return localIsoDate(new Date(now.getTime() - AIR_QUALITY.freshDays * DAY_MS))
}

export const MARINE = {
  /** Open-Meteo Marine API: волны и температура поверхности моря у пяти городов. */
  apiBase: 'https://marine-api.open-meteo.com/v1/marine',
  locations: [
    {
      name: 'oslo',
      label: 'Осло',
      latitude: 59.55,
      longitude: 10.55,
      timezone: 'Europe/Oslo',
    },
    {
      name: 'helsinki',
      label: 'Хельсинки',
      latitude: 59.95,
      longitude: 24.95,
      timezone: 'Europe/Helsinki',
    },
    {
      name: 'stockholm',
      label: 'Стокгольм',
      latitude: 59.05,
      longitude: 18.65,
      timezone: 'Europe/Stockholm',
    },
    {
      name: 'riga',
      label: 'Рига',
      latitude: 57.03,
      longitude: 24.02,
      timezone: 'Europe/Riga',
    },
    {
      name: 'tallinn',
      label: 'Таллин',
      latitude: 59.44,
      longitude: 24.75,
      timezone: 'Europe/Tallinn',
    },
  ],
  hourly: ['wave_height', 'wave_period', 'wave_direction', 'sea_surface_temperature'] as const,
  /** Глубина истории: с 2020-01-01 (Open-Meteo Marine отдаёт модельный ряд с 2020). */
  startDate: '2020-01-01',
  /** Свежее окно планового сбора: последние 3 суток. */
  freshDays: 3,
  /** Раз в 6 часов: модельный ряд у моря обновляется поставщиком. */
  intervalMinutes: 360,
  /** Вежливый темп Open-Meteo: пауза не меньше секунды между городами. */
  requestPauseMs: 1_100,
}

/** Конец окна моря: вчерашняя локальная дата — последний полный час. */
export function marineEndDate(now: Date = new Date()): string {
  return localIsoDate(new Date(now.getTime() - DAY_MS))
}

/** Начало свежего окна моря: локальная дата freshDays суток назад. */
export function marineFreshStartDate(now: Date = new Date()): string {
  return localIsoDate(new Date(now.getTime() - MARINE.freshDays * DAY_MS))
}

export const CLIMATE = {
  /** Open-Meteo Climate API: климатические проекции по 15 городам до 2050 года. */
  apiBase: 'https://climate-api.open-meteo.com/v1/climate',
  locations: WEATHER.locations,
  /** Одна климатическая модель — детерминированный ежедневный ряд. */
  model: 'EC_Earth3P_HR',
  daily: ['temperature_2m_mean', 'temperature_2m_max', 'precipitation_sum'] as const,
  /** Горизонт климатической проекции. */
  startDate: '2025-01-01',
  endDate: '2050-12-31',
  /** Признак полной загрузки города: ряд доходит до 2050-01-01 (дальше модель пуста). */
  coverageEnd: '2050-01-01',
  /** Раз в сутки: климатические проекции меняются редко. */
  intervalMinutes: 1440,
  /**
   * Вежливый темп Open-Meteo Climate: проекция считается дольше, а API
   * ограничивает частоту строже — пауза 20 секунд (не чаще 3 запросов в минуту).
   */
  requestPauseMs: 20_000,
}

export const EARTHQUAKES = {
  /** Скользящее окно назад от сегодня; события mag≥4.5 — ~сотни в окно. */
  days: 14,
  minMagnitude: 4.5,
  /** Дневные порции fdsnws держат ответы небольшими. */
  chunkDays: 7,
  /** Раз в 15 минут — самый частый источник. */
  intervalMinutes: 15,
  /** Свежее окно планового сбора: последние 2 суток. */
  freshDays: 2,
  /** Глубина истории: каталог M≥4.5 с 2000-01-01 (~190 тыс. событий). */
  historyStartDate: '2000-01-01',
  /** Кусок истории — год: пик каталога ~10 тыс. событий в год при пределе 20 000. */
  historyChunkDays: 366,
  /** Годовых кусков за прогон дозагрузки (27 кусков до цели — ~7 прогонов). */
  historyChunksPerRun: 4,
  /** Вежливый темп fdsnws: не чаще запроса в секунду. */
  requestPauseMs: 1_100,
}

export const CARBON = {
  /** Сколько дней факта хвостом держим в базе. */
  pastDays: 14,
  /** Свежий прогноз забираем на 48 часов вперёд (горизонт API — 96). */
  forecastHours: 48,
  chunkDays: 7,
  /** Раз в полчаса. */
  intervalMinutes: 30,
  /** Свежее окно планового сбора: последние 2 суток плюс прогноз. */
  freshDays: 2,
  /** Глубина факта: получасовой ряд с 2019-01-01 (~140 тыс. интервалов). */
  historyStartDate: '2019-01-01',
  /** Кусок истории — месяц дневными границами (ответ ~1 500 интервалов). */
  historyChunkDays: 30,
  /** Месячных кусков за прогон (~97 кусков до цели — ~7 прогонов). */
  historyChunksPerRun: 16,
  /** Предел NESO — пять запросов в секунду; пауза держит темп ниже. */
  requestPauseMs: 220,
}

export const FX = {
  base: 'EUR',
  /** История курсов с 1999-01-04 — первого дня справочных курсов ЕЦБ. */
  startDate: '1999-01-04',
  /** Годовые куски: ~8 КБ на месяц × 30 валют, ответ остаётся небольшим. */
  chunkDays: 365,
  /** Раз в 6 часов: дневник ЕЦБ меняется раз в рабочий день. */
  intervalMinutes: 360,
  /** Свежее окно планового сбора: последние 30 суток. */
  freshDays: 30,
  /** Годовых кусков за прогон дозагрузки истории (26 кусков до 1999 года). */
  historyChunksPerRun: 8,
  /** Вежливый темп Frankfurter: не больше одного запроса в секунду. */
  requestPauseMs: 1_100,
}

/** Начало свежего окна курсов: UTC-дата freshDays суток назад (стиль fx.ts). */
export function fxFreshStartDate(now: Date = new Date()): string {
  return utcIsoDate(new Date(now.getTime() - FX.freshDays * DAY_MS))
}

export const FORECAST = {
  /** Те же две локации, что и у архива погоды. */
  locations: WEATHER.locations,
  /** Горизонт прогноза Open-Meteo Forecast API — 16 суток. */
  forecastDays: 16,
  hourly: ['temperature_2m', 'precipitation_probability'] as const,
  daily: [
    'temperature_2m_max',
    'temperature_2m_min',
    'precipitation_sum',
    'precipitation_probability_max',
    'wind_gusts_10m_max',
    'uv_index_max',
    'sunrise',
    'sunset',
  ] as const,
  /** Раз в час: прогноз пересчитывается поставщиком несколько раз в сутки. */
  intervalMinutes: 60,
  /**
   * Лимиты поставщика: не больше 600 запросов в минуту и 10 000 в сутки.
   * Прогон берёт всё одним запросом на локацию (2 запроса за прогон, 24 в сутки
   * на часовом интервале) — лимиты соблюдаются с запасом, свежего окна не нужно.
   */
}

export const MACRO = {
  /**
   * Показатели WDI, 25 серий: население, ВВП и ВВП на душу, продолжительность
   * жизни, CO₂ и парниковые газы, инфляция, здоровье, образование, энергия,
   * сельское хозяйство, торговля, долг, занятость, ИТ. Коды проверены живьём
   * 08.12.2026 (серия EN.ATM.* выведена из API — заменена на EN.GHG.*).
   */
  indicators: [
    // демография и базовые ряды
    'SP.POP.TOTL',
    'NY.GDP.MKTP.CD',
    'NY.GDP.PCAP.CD',
    'SP.DYN.LE00.IN',
    'FP.CPI.TOTL.ZG',
    // здоровье
    'SP.DYN.IMRT.IN',
    'SH.XPD.CHEX.GD.ZS',
    'SH.MED.BEDS.ZS',
    // образование
    'SE.PRM.ENRR',
    'SE.SEC.ENRR',
    'SE.ADT.LITR.ZS',
    // энергия
    'EG.USE.PCAP.KG.OE',
    'EG.FEC.RNEW.ZS',
    'EG.ELC.RNEW.ZS',
    // сельское хозяйство
    'AG.LND.AGRI.ZS',
    'AG.YLD.CREL.KG',
    'AG.PRD.CREL.MT',
    // климат и выбросы
    'EN.GHG.CO2.MT.CE.AR5',
    'EN.GHG.CO2.PC.CE.AR5',
    'EN.GHG.ALL.MT.CE.AR5',
    // торговля
    'NE.TRD.GNFS.ZS',
    'NE.EXP.GNFS.ZS',
    // долг
    'GC.DOD.TOTL.GD.ZS',
    // занятость
    'SL.UEM.TOTL.ZS',
    // ИТ
    'IT.NET.USER.ZS',
  ] as const,
  /** Первый год истории. */
  startYear: 1990,
  /** Страница запроса: ~10 000 строк на показатель — укладывается в одну страницу. */
  perPage: 20_000,
  /** Раз в сутки: годовые значения меняются раз в год. */
  intervalMinutes: 1440,
}

export const SPACE_WEATHER = {
  /** Раз в 15 минут: ряды поминутные, файлы небольшие, собираются целиком. */
  intervalMinutes: 15,
}

export const SUNSPOTS = {
  /** Суточный ряд SILSO с 1818 одним файлом (~76 тыс. строк, ~3 МБ). */
  url: 'https://www.sidc.be/SILSO/DATA/SN_d_tot_V2.0.txt',
  /** Ряд обновляется раз в сутки: чаще файла запрашивать нет смысла. */
  refreshHours: 24,
  /** Записи фиксируются кусками: перезапуск не теряет больше одного куска. */
  rowsPerChunk: 10_000,
}

export const HOLIDAYS = {
  url: 'https://date.nager.at/api/v3',
  /** Первый год истории праздников. */
  firstYear: 2020,
  /** Раз в сутки: календарь года у поставщика меняется редко. */
  intervalMinutes: 1440,
  /** Вежливый темп Nager.Date: сервис просит кэшировать ответы. */
  requestPauseMs: 220,
}

export const OWID = {
  csvUrl: 'https://ourworldindata.org/grapher',
  /** Три графика: доли генерации и охват интернетом; значение — четвёртая колонка CSV. */
  charts: [
    { slug: 'share-electricity-renewables', indicator: 'renewables_share' },
    { slug: 'share-electricity-nuclear', indicator: 'nuclear_share' },
    {
      slug: 'share-of-individuals-using-the-internet',
      indicator: 'internet_users',
    },
  ] as const,
  /** Раз в сутки: годовые ряды OWID обновляются по мере публикации. */
  intervalMinutes: 1440,
}

export const EUROSTAT = {
  api: 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data',
  /**
   * Четыре ряда одним запросом на ряд (все страны сразу, lastTimePeriod
   * отсчитывается от последнего периода набора): инфляция — HICP, все позиции,
   * годовой темп; безработица — сезонно сглаженная, % рабочей силы; рост ВВП —
   * цепные объёмы к тому же кварталу прошлого года; цена электричества для
   * домохозяйств — полосa DC (2 500–5 000 кВт·ч), все налоги, евро за кВт·ч.
   * Коды фильтров проверены живьём 08.12.2026.
   */
  series: [
    {
      dataset: 'prc_hicp_manr',
      id: 'inflation',
      filters: { unit: 'RCH_A', coicop: 'CP00' },
      lastPeriods: 120,
    },
    {
      dataset: 'une_rt_m',
      id: 'unemployment',
      filters: { s_adj: 'SA', unit: 'PC_ACT', age: 'TOTAL', sex: 'T' },
      lastPeriods: 120,
    },
    {
      dataset: 'namq_10_gdp',
      id: 'gdp_growth',
      filters: { unit: 'CLV_PCH_SM', s_adj: 'SCA', na_item: 'B1GQ' },
      lastPeriods: 44,
    },
    {
      dataset: 'nrg_pc_204',
      id: 'electricity_price',
      filters: {
        siec: 'E7000',
        nrg_cons: 'KWH2500-4999',
        unit: 'KWH',
        tax: 'I_TAX',
        currency: 'EUR',
      },
      lastPeriods: 16,
    },
  ] as const,
  /** Раз в 6 часов: месячные и квартальные ряды обновляются нерегулярно. */
  intervalMinutes: 360,
}

export const OSLO = {
  /** Метаданные ленты GBFS (список файлов) — один запрос за прогон. */
  gbfsUrl: 'https://gbfs.urbansharing.com/oslobysykkel.no/gbfs.json',
  /** Статусы станций — второй запрос за прогон. */
  statusUrl: 'https://gbfs.urbansharing.com/oslobysykkel.no/station_status.json',
  /** GBFS требует Client-Identifier в каждом запросе. */
  clientIdentifier: 'Pythia-lab (lab: client-server GraphQL app)',
  /** Снимок раз в 5 минут: ttl ленты — 15 секунд. */
  intervalMinutes: 5,
}

export const SPORT = {
  /** Открытый датасет openfootball: сезонные JSON АПЛ. */
  baseUrl: 'https://raw.githubusercontent.com/openfootball/football.json/master',
  /** Три сезона: два прошлых — история, текущий — свежие туры. */
  seasons: ['2024-25', '2025-26', '2026-27'],
  /** Раз в час: матчи играются по вечерам, счёт появляется по ходу дня. */
  intervalMinutes: 60,
}

export const NEWS = {
  /** RSS-лента новостей: элементы с категорией и датой публикации. */
  url: 'https://lenta.ru/rss/',
  /** Раз в час: лента держит около двухсот свежих элементов. */
  intervalMinutes: 60,
}

export const POLITICS = {
  /** Петиции британского парламента: открытый JSON без ключа. */
  listUrl: 'https://petition.parliament.uk/petitions.json',
  /** Страница списка: 50 петиций на запрос. */
  pageSize: 50,
  /**
   * Страниц за прогон: список всего (~30 страниц × 50) собирается целиком —
   * порядок страниц не по дате создания, свежие петиции разбросаны по списку.
   */
  pagesPerRun: 32,
  /** Раз в 6 часов: подписи растут постепенно, обновление идёт через upsert. */
  intervalMinutes: 360,
}

export const PYPI = {
  /** PyPI Stats (pypistats.org) — открытый API без ключа, дневные скачивания. */
  apiBase: 'https://pypistats.org/api',
  /** Пакеты, за которыми следит коллектор; имена — значения вида «пакет». */
  packages: [
    'requests',
    'numpy',
    'pandas',
    'fastapi',
    'flask',
    'django',
    'torch',
    'tensorflow',
    'openai',
    'pytest',
  ],
  /** Вежливая пауза между запросами пакетов: pypistats.org отвечает без ключа. */
  pauseMs: 1100,
  /** Раз в 6 часов: дневной ряд обновляется с небольшим лагом. */
  intervalMinutes: 360,
}
