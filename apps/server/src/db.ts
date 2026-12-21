import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { buildPage, clampPage, type Page } from './query-utils.js'

const DEFAULT_DB_PATH = fileURLToPath(new URL('../data/pythia.db', import.meta.url))

export const DB_PATH = process.env.PYTHIA_DB_PATH
  ? resolve(process.env.PYTHIA_DB_PATH)
  : DEFAULT_DB_PATH

export type SourceStatus = 'NEVER' | 'RUNNING' | 'OK' | 'FAILED' | 'SKIPPED'

export interface SourceOverview {
  id: string
  name: string
  kind: string
  url: string | null
  license: string | null
  records: number
  lastRunAt: string | null
  status: SourceStatus
  dataUntil: string | null
}

interface SourceRow {
  id: string
  name: string
  kind: string
}

interface RunRow {
  started_at: string
  finished_at: string | null
  status: string
}

/** Строка журнала сборов (source_runs). */
export interface SourceRunRow {
  id: number
  source_id: string
  started_at: string
  finished_at: string | null
  status: string
  inserted: number
  updated: number
  error: string | null
}

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS sources (
    id   TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS source_runs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id   TEXT NOT NULL REFERENCES sources (id),
    started_at  TEXT NOT NULL,
    finished_at TEXT,
    status      TEXT NOT NULL DEFAULT 'running',
    inserted    INTEGER NOT NULL DEFAULT 0,
    updated     INTEGER NOT NULL DEFAULT 0,
    error       TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_source_runs_source ON source_runs (source_id, id);

  CREATE TABLE IF NOT EXISTS weather_observations (
    location      TEXT NOT NULL,
    observed_at   TEXT NOT NULL,
    temperature   REAL,
    humidity      REAL,
    precipitation REAL,
    wind_speed    REAL,
    weather_code  INTEGER,
    PRIMARY KEY (location, observed_at)
  );
  CREATE INDEX IF NOT EXISTS idx_weather_observed_at ON weather_observations (observed_at);

  CREATE TABLE IF NOT EXISTS hn_stories (
    id          INTEGER PRIMARY KEY,
    title       TEXT NOT NULL,
    author      TEXT,
    url         TEXT,
    points      INTEGER,
    comments    INTEGER,
    created_at  TEXT,
    upserted_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hn_created_at ON hn_stories (created_at);
  CREATE INDEX IF NOT EXISTS idx_hn_stories_points ON hn_stories (points DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_hn_stories_comments ON hn_stories (comments DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_hn_stories_author_points ON hn_stories (author, points);

  CREATE VIRTUAL TABLE IF NOT EXISTS hn_stories_fts USING fts5 (
    title,
    content = 'hn_stories',
    content_rowid = 'id'
  );

  CREATE TRIGGER IF NOT EXISTS hn_stories_fts_insert AFTER INSERT ON hn_stories BEGIN
    INSERT INTO hn_stories_fts (rowid, title) VALUES (new.id, new.title);
  END;

  CREATE TRIGGER IF NOT EXISTS hn_stories_fts_delete AFTER DELETE ON hn_stories BEGIN
    INSERT INTO hn_stories_fts (hn_stories_fts, rowid, title) VALUES ('delete', old.id, old.title);
  END;

  CREATE TRIGGER IF NOT EXISTS hn_stories_fts_update AFTER UPDATE ON hn_stories BEGIN
    INSERT INTO hn_stories_fts (hn_stories_fts, rowid, title) VALUES ('delete', old.id, old.title);
    INSERT INTO hn_stories_fts (rowid, title) VALUES (new.id, new.title);
  END;

  CREATE TABLE IF NOT EXISTS wiki_pageviews (
    project TEXT NOT NULL,
    article TEXT NOT NULL,
    date    TEXT NOT NULL,
    views   INTEGER NOT NULL,
    PRIMARY KEY (project, article, date)
  );
  CREATE INDEX IF NOT EXISTS idx_wiki_date ON wiki_pageviews (date);
  CREATE INDEX IF NOT EXISTS idx_wiki_article_views ON wiki_pageviews (project, article, views);

  -- Топ-статьи Википедии за сутки («top per day», en.wikipedia): место в топе
  -- и просмотры дня. История с 2026-01-01; уникальность — статья в проекте
  -- за день, индекс по дню и месту — для «топа дня» и дозагрузки от минимума.
  CREATE TABLE IF NOT EXISTS wiki_top_articles (
    date    TEXT NOT NULL,
    project TEXT NOT NULL,
    article TEXT NOT NULL,
    rank    INTEGER NOT NULL,
    views   INTEGER NOT NULL,
    PRIMARY KEY (project, article, date)
  );
  CREATE INDEX IF NOT EXISTS idx_wiki_top_date_rank ON wiki_top_articles (date, project, rank);

  CREATE TABLE IF NOT EXISTS air_observations (
    location     TEXT NOT NULL,
    observed_at  TEXT NOT NULL,
    pm10         REAL,
    pm2_5        REAL,
    european_aqi INTEGER,
    PRIMARY KEY (location, observed_at)
  );
  CREATE INDEX IF NOT EXISTS idx_air_observed_at ON air_observations (observed_at);

  CREATE TABLE IF NOT EXISTS quake_events (
    id        TEXT PRIMARY KEY,
    mag       REAL,
    place     TEXT,
    time      TEXT,
    updated   TEXT,
    tsunami   INTEGER NOT NULL DEFAULT 0,
    sig       INTEGER,
    url       TEXT,
    depth     REAL,
    latitude  REAL,
    longitude REAL
  );
  CREATE INDEX IF NOT EXISTS idx_quake_time ON quake_events (time, id);
  CREATE INDEX IF NOT EXISTS idx_quake_mag ON quake_events (mag DESC, id DESC);

  CREATE TABLE IF NOT EXISTS carbon_intervals (
    interval_from TEXT PRIMARY KEY,
    interval_to   TEXT NOT NULL,
    forecast      INTEGER,
    actual        INTEGER,
    index_name    TEXT
  );

  CREATE TABLE IF NOT EXISTS carbon_generation (
    interval_from TEXT NOT NULL,
    fuel          TEXT NOT NULL,
    perc          REAL,
    PRIMARY KEY (interval_from, fuel)
  );

  CREATE TABLE IF NOT EXISTS fx_rates (
    date     TEXT NOT NULL,
    base     TEXT NOT NULL,
    currency TEXT NOT NULL,
    rate     REAL,
    PRIMARY KEY (date, base, currency)
  );
  CREATE INDEX IF NOT EXISTS idx_fx_currency_date ON fx_rates (currency, date);

  -- Прогноз погоды Open-Meteo: время местное по timezone локации (Open-Meteo
  -- с параметром timezone отдаёт строки без смещения) — как в weather_observations.
  CREATE TABLE IF NOT EXISTS forecast_days (
    location                       TEXT NOT NULL,
    valid_date                     TEXT NOT NULL,
    temperature_max                REAL,
    temperature_min                REAL,
    precipitation_sum              REAL,
    precipitation_probability_max  INTEGER,
    wind_gusts_max                 REAL,
    uv_index_max                   REAL,
    sunrise                        TEXT,
    sunset                         TEXT,
    PRIMARY KEY (location, valid_date)
  );
  CREATE INDEX IF NOT EXISTS idx_forecast_days_date ON forecast_days (valid_date);

  CREATE TABLE IF NOT EXISTS forecast_hours (
    location                  TEXT NOT NULL,
    valid_at                  TEXT NOT NULL,
    temperature               REAL,
    precipitation_probability INTEGER,
    PRIMARY KEY (location, valid_at)
  );
  CREATE INDEX IF NOT EXISTS idx_forecast_hours_valid_at ON forecast_hours (valid_at);

  -- Макропоказатели World Bank: год — INTEGER, код страны — ISO3
  -- (словарь русских названий — domains/macro/countries.ts).
  CREATE TABLE IF NOT EXISTS macro_values (
    indicator    TEXT NOT NULL,
    country_code TEXT NOT NULL,
    year         INTEGER NOT NULL,
    value        REAL,
    PRIMARY KEY (indicator, country_code, year)
  );
  CREATE INDEX IF NOT EXISTS idx_macro_year ON macro_values (year);
  CREATE INDEX IF NOT EXISTS idx_macro_country_year ON macro_values (country_code, year);

  -- Космическая погода NOAA SWPC: время ISO 8601 UTC (SWPC отдаёт метки без
  -- суффикса зоны, по UTC). Ряды Kp — трёхчасовой и минутный; сущность — серия.
  CREATE TABLE IF NOT EXISTS kp_index (
    series        TEXT NOT NULL,
    observed_at   TEXT NOT NULL,
    kp            REAL,
    a_running     INTEGER,
    station_count INTEGER,
    PRIMARY KEY (series, observed_at)
  );
  CREATE INDEX IF NOT EXISTS idx_kp_observed_at ON kp_index (observed_at);

  -- Скорость солнечного ветра: активный спутник — одна метка = одна запись,
  -- PRIMARY KEY по времени и служит индексом «по времени».
  CREATE TABLE IF NOT EXISTS solar_wind (
    observed_at TEXT NOT NULL PRIMARY KEY,
    speed       REAL
  );

  -- Суточные числа солнечных пятен SILSO с 1818: сутки — первичный ключ,
  -- он же индекс «по времени». sn = null — в файле −1 (наблюдения нет):
  -- день хранится, чтобы сетка суток оставалась непрерывной.
  CREATE TABLE IF NOT EXISTS sunspot_number (
    date     TEXT PRIMARY KEY,
    sn       REAL,
    std      REAL,
    stations INTEGER
  );

  -- Праздники Nager.Date: страна (ISO 3) × дата × название — естественная
  -- идентичность (в один день бывает несколько праздников). Название —
  -- каноническое английское, local_name — на языке страны. Составитель
  -- спрашивает годы с маркерами (holiday_fetch), поэтому повторный прогон
  -- не перекачивает собранное.
  CREATE TABLE IF NOT EXISTS holiday_days (
    country_code  TEXT NOT NULL,
    date          TEXT NOT NULL,
    name          TEXT NOT NULL,
    local_name    TEXT,
    holiday_types TEXT,
    PRIMARY KEY (country_code, date, name)
  );
  CREATE INDEX IF NOT EXISTS idx_holiday_date ON holiday_days (date, country_code);

  -- Маркер сбора «страна × год»: страна-год запрашивается повторно только
  -- если маркера нет или записей у него не оказалось (календарь ещё не
  -- опубликован поставщиком). fetched_at — метка успешного запроса.
  CREATE TABLE IF NOT EXISTS holiday_fetch (
    country_code TEXT NOT NULL,
    year         INTEGER NOT NULL,
    fetched_at   TEXT NOT NULL,
    PRIMARY KEY (country_code, year)
  );

  -- Показатели Our World in Data (CSV-экспорт графиков): годовые значения
  -- по странам, код страны — ISO 3 (колонка Code). Строки без кода
  -- (агрегаты графиков) не хранятся, поэтому любой год в таблице —
  -- «есть значение», как у macro_values.
  CREATE TABLE IF NOT EXISTS owid_values (
    indicator    TEXT NOT NULL,
    country_code TEXT NOT NULL,
    year         INTEGER NOT NULL,
    value        REAL,
    PRIMARY KEY (indicator, country_code, year)
  );
  CREATE INDEX IF NOT EXISTS idx_owid_year ON owid_values (year);
  CREATE INDEX IF NOT EXISTS idx_owid_country_year ON owid_values (country_code, year);

  -- Ряды Евростата: серия (инфляция, безработица…) × страна × конец периода.
  -- Время — дата конца периода ('YYYY-MM-DD'), чтобы ряд ходил по тем же
  -- лексикографическим окнам оракула, что и дневные. geo — код ISO 3
  -- (EL→GRC, UK→GBR; союзы EU27_2020→EUU, EA21→EMU).
  CREATE TABLE IF NOT EXISTS eurostat_values (
    series TEXT NOT NULL,
    geo    TEXT NOT NULL,
    time   TEXT NOT NULL,
    value  REAL,
    PRIMARY KEY (series, geo, time)
  );
  CREATE INDEX IF NOT EXISTS idx_eurostat_time ON eurostat_values (time);
  CREATE INDEX IF NOT EXISTS idx_eurostat_geo_time ON eurostat_values (geo, time);

  -- Снимки статусов станций велопроката Осло: станция × момент снимка.
  -- minute — срез до минут (индекс под группировку представления);
  -- is_renting/is_returning — 0/1.
  CREATE TABLE IF NOT EXISTS oslo_station_status (
    station_id   TEXT NOT NULL,
    observed_at  TEXT NOT NULL,
    minute       TEXT NOT NULL,
    bikes        INTEGER,
    docks_free   INTEGER,
    is_renting   INTEGER,
    is_returning INTEGER,
    PRIMARY KEY (station_id, observed_at)
  );
  CREATE INDEX IF NOT EXISTS idx_oslo_minute ON oslo_station_status (minute, station_id);

  -- Спорт: матчи АПЛ (openfootball) и раскладка по командам — по строке
  -- на клуб в матче (забитые и пропущенные мячи) для рядов оракула.
  CREATE TABLE IF NOT EXISTS sport_matches (
    id         INTEGER PRIMARY KEY,
    season     TEXT NOT NULL,
    played_at  TEXT NOT NULL,
    home       TEXT NOT NULL,
    away       TEXT NOT NULL,
    home_goals INTEGER NOT NULL,
    away_goals INTEGER NOT NULL,
    label      TEXT NOT NULL,
    UNIQUE (season, played_at, home, away)
  );
  CREATE INDEX IF NOT EXISTS idx_sport_matches_played ON sport_matches (played_at);

  CREATE TABLE IF NOT EXISTS sport_team_games (
    season        TEXT NOT NULL,
    played_at     TEXT NOT NULL,
    team          TEXT NOT NULL,
    opponent      TEXT NOT NULL,
    goals_for     INTEGER NOT NULL,
    goals_against INTEGER NOT NULL,
    PRIMARY KEY (season, played_at, team, opponent)
  );
  CREATE INDEX IF NOT EXISTS idx_sport_games_team ON sport_team_games (team, played_at);

  -- Новости: элементы RSS-ленты; guid гасит повторы канала.
  CREATE TABLE IF NOT EXISTS news_stories (
    id           INTEGER PRIMARY KEY,
    guid         TEXT NOT NULL UNIQUE,
    feed         TEXT NOT NULL,
    title        TEXT NOT NULL,
    link         TEXT,
    category     TEXT,
    published_at TEXT,
    upserted_at  TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_news_published ON news_stories (published_at);

  -- Политика: петиции британского парламента с числом подписей на момент сбора.
  CREATE TABLE IF NOT EXISTS politics_petitions (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    signatures  INTEGER NOT NULL,
    state       TEXT,
    created_at  TEXT,
    updated_at  TEXT,
    upserted_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_politics_created ON politics_petitions (created_at);

  -- PyPI: дневные скачивания пакетов Python (pypistats.org, открытый API).
  CREATE TABLE IF NOT EXISTS pypi_downloads (
    package   TEXT NOT NULL,
    date      TEXT NOT NULL,
    downloads INTEGER NOT NULL,
    PRIMARY KEY (package, date)
  );
  CREATE INDEX IF NOT EXISTS idx_pypi_downloads_date ON pypi_downloads (date);

  -- Море: часовые волны и температура поверхности моря у пяти городов Open-Meteo Marine.
  CREATE TABLE IF NOT EXISTS marine_observations (
    location         TEXT NOT NULL,
    observed_at      TEXT NOT NULL,
    wave_height      REAL,
    wave_period      REAL,
    wave_direction   REAL,
    sea_temperature  REAL,
    PRIMARY KEY (location, observed_at)
  );

  -- Климат: ежедневные климатические проекции Open-Meteo Climate по 15 городам.
  CREATE TABLE IF NOT EXISTS climate_daily (
    location        TEXT NOT NULL,
    date            TEXT NOT NULL,
    temperature_mean REAL,
    temperature_max  REAL,
    precipitation    REAL,
    PRIMARY KEY (location, date)
  );

  -- Минутный срез оракула: суммы по всем станциям каждого снимка.
  -- Ряды показателей Осло читают представление, а не таблицу.
  CREATE VIEW IF NOT EXISTS oslo_status_minutes AS
  SELECT minute,
         sum(bikes)      AS bikes_total,
         sum(docks_free) AS docks_free,
         count(*)        AS stations
  FROM oslo_station_status
  GROUP BY minute;

  -- Архив наблюдений: что оракул записал в день сбора. День + источник + наблюдение
  -- уникальны; повторная запись за тот же день заменяет строки источника целиком.
  CREATE TABLE IF NOT EXISTS insight_log (
    day          TEXT NOT NULL,
    source_id    TEXT NOT NULL REFERENCES sources (id),
    insight_id   TEXT NOT NULL,
    kind         TEXT NOT NULL,
    title        TEXT NOT NULL,
    detail       TEXT NOT NULL,
    significance REAL NOT NULL,
    observed_at  TEXT,
    ref_id       TEXT,
    ref_label    TEXT,
    PRIMARY KEY (day, source_id, insight_id)
  );
  CREATE INDEX IF NOT EXISTS idx_insight_log_day ON insight_log (day, source_id);

  -- Журнал самопроверки оракула: одна строка = одна рамка «показатель ×
  -- агрегат» одного прогона; ran_at — метка прогона (один прогон — одно значение).
  CREATE TABLE IF NOT EXISTS oracle_checks (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    ran_at    TEXT NOT NULL,
    metric    TEXT NOT NULL,
    aggregate TEXT NOT NULL,
    status    TEXT NOT NULL,
    ms        INTEGER NOT NULL,
    error     TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_oracle_checks_ran ON oracle_checks (ran_at);

  -- Журнал вопросов «Спросить»: что спросили, какой исход и почему. Руда для
  -- контура обучения (ADR-014): unexplained — JSON-массив неразобранных слов,
  -- unknown_word/unknown_kind — слово и вид сущности, которой нет в словарях.
  CREATE TABLE IF NOT EXISTS oracle_questions (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    asked_at     TEXT NOT NULL,
    question     TEXT NOT NULL,
    outcome      TEXT NOT NULL,
    metric       TEXT,
    confidence   REAL,
    reason       TEXT,
    unexplained  TEXT,
    unknown_word TEXT,
    unknown_kind TEXT
  );

  -- Обратная связь «Ответ неверный»: обезличенно (без IP и пользователя).
  CREATE TABLE IF NOT EXISTS oracle_feedback (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    kind       TEXT NOT NULL DEFAULT 'wrong',
    question   TEXT NOT NULL,
    metric     TEXT,
    frame      TEXT,
    comment    TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_oracle_feedback_created ON oracle_feedback (created_at);

  INSERT OR IGNORE INTO sources (id, name, kind) VALUES
    ('src-weather', 'Open-Meteo · архив погоды', 'OPEN_API'),
    ('src-hn', 'Hacker News · Algolia', 'REST'),
    ('src-wiki', 'Wikimedia · Pageviews', 'REST'),
    ('src-air', 'Open-Meteo · качество воздуха', 'REST'),
    ('src-earthquakes', 'USGS · землетрясения', 'REST'),
    ('src-carbon', 'National Grid ESO · углеродоёмкость', 'REST'),
    ('src-fx', 'Frankfurter · курсы ЕЦБ', 'REST'),
    ('src-forecast', 'Open-Meteo · прогноз погоды', 'OPEN_API'),
    ('src-worldbank', 'World Bank · макропоказатели', 'REST'),
    ('src-spaceweather', 'NOAA SWPC · космическая погода', 'REST'),
    ('src-holidays', 'Nager.Date · праздники', 'REST'),
    ('src-owid', 'Our World in Data · ряды по странам', 'REST'),
    ('src-eurostat', 'Евростат · экономика ЕС', 'REST'),
    ('src-oslo', 'Осло · велопрокат', 'REST'),
    ('src-sport', 'openfootball · Премьер-лига', 'OPEN_DATA'),
    ('src-news', 'Lenta.ru · новости', 'RSS'),
    ('src-politics', 'UK Parliament · петиции', 'REST'),
    ('src-pypi', 'PyPI Stats · скачивания пакетов', 'REST'),
    ('src-marine', 'Open-Meteo · морские наблюдения', 'OPEN_API'),
    ('src-climate', 'Open-Meteo · климатические проекции', 'OPEN_API');
`

export const RECORD_COUNTS: Record<string, string> = {
  'src-weather': 'SELECT count(*) AS c FROM weather_observations',
  'src-hn': 'SELECT count(*) AS c FROM hn_stories',
  'src-wiki':
    'SELECT (SELECT count(*) FROM wiki_pageviews) + (SELECT count(*) FROM wiki_top_articles) AS c',
  'src-air': 'SELECT count(*) AS c FROM air_observations',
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

/**
 * Витрина источника: адрес и лицензия. Держится в коде, а не в таблице:
 * значения статичны, и живую базу не нужно мигрировать ради двух колонок.
 */
export const SOURCE_LINKS: Record<string, { url: string; license: string }> = {
  'src-weather': { url: 'https://open-meteo.com/', license: 'CC BY 4.0' },
  'src-hn': {
    url: 'https://hn.algolia.com/api',
    license: 'Открытый API, контент принадлежит авторам',
  },
  'src-wiki': { url: 'https://wikimedia.org/api/rest_v1/', license: 'CC0' },
  'src-air': { url: 'https://open-meteo.com/en/docs/air-quality-api', license: 'CC BY 4.0' },
  'src-earthquakes': {
    url: 'https://earthquake.usgs.gov/fdsnws/event/1/',
    license: 'Public domain (правительство США)',
  },
  'src-carbon': { url: 'https://carbonintensity.org.uk/', license: 'CC BY 4.0' },
  'src-fx': {
    url: 'https://frankfurter.dev/',
    license: 'MIT, данные ЕЦБ',
  },
  'src-forecast': { url: 'https://open-meteo.com/en/docs/forecast-api', license: 'CC BY 4.0' },
  'src-worldbank': { url: 'https://api.worldbank.org/v2/', license: 'CC BY 4.0' },
  'src-spaceweather': {
    url: 'https://services.swpc.noaa.gov/',
    license: 'Public domain (правительство США)',
  },
  'src-holidays': {
    url: 'https://date.nager.at/api/v3/',
    license: 'Свободный API, данные с атрибуцией Nager.Date',
  },
  'src-owid': {
    url: 'https://ourworldindata.org/grapher/',
    license: 'CC BY 4.0 (Our World in Data)',
  },
  'src-eurostat': {
    url: 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/',
    license: 'Политика повторного использования Евростата (атрибуция «© Eurostat»)',
  },
  'src-oslo': {
    url: 'https://gbfs.urbansharing.com/oslobysykkel.no/gbfs.json',
    license: 'NLOD 2.0 (Oslo Bysykkel)',
  },
  'src-sport': {
    url: 'https://github.com/openfootball/football.json',
    license: 'Открытые данные (openfootball)',
  },
  'src-news': {
    url: 'https://lenta.ru/rss/',
    license: 'RSS-лента издания, ссылка на источник в каждой записи',
  },
  'src-politics': {
    url: 'https://petition.parliament.uk/',
    license: 'OGL (UK Parliament)',
  },
  'src-pypi': {
    url: 'https://pypistats.org/api/',
    license: 'Открытый API PyPI Stats (агрегированные данные скачиваний PyPI)',
  },
  'src-marine': {
    url: 'https://open-meteo.com/en/docs/marine-weather-api',
    license: 'CC BY 4.0',
  },
  'src-climate': {
    url: 'https://open-meteo.com/en/docs/climate-api',
    license: 'CC BY 4.0',
  },
}

/**
 * Свежесть данных: источник → самый поздний момент в его таблице.
 * У дневных источников (вики, курсы) это дата, у часовых — дата-время.
 * Сопоставление держится в одном месте, запрос идёт по индексу (max по индексированной колонке).
 */
const DATA_UNTIL_SQL: Record<string, string> = {
  'src-weather': 'SELECT max(observed_at) AS v FROM weather_observations',
  'src-hn': 'SELECT max(created_at) AS v FROM hn_stories',
  // Обе таблицы вики под одним источником: горизонт — самый поздний день из двух.
  'src-wiki': `SELECT max(t.v) AS v FROM (
     SELECT max(date) AS v FROM wiki_pageviews
     UNION ALL
     SELECT max(date) AS v FROM wiki_top_articles
   ) AS t`,
  'src-air': 'SELECT max(observed_at) AS v FROM air_observations',
  'src-earthquakes': 'SELECT max(time) AS v FROM quake_events',
  // Горизонт факта, а не прогноза: прогнозные интервалы (actual IS NULL) вперёд не считаются.
  'src-carbon': 'SELECT max(interval_from) AS v FROM carbon_intervals WHERE actual IS NOT NULL',
  'src-fx': 'SELECT max(date) AS v FROM fx_rates',
  // Самый поздний срок прогноза — последняя дата суточного ряда.
  'src-forecast': 'SELECT max(valid_date) AS v FROM forecast_days',
  // Строки без значения не сохраняются, поэтому любой год в таблице «есть значение».
  'src-worldbank': 'SELECT CAST(max(year) AS TEXT) AS v FROM macro_values',
  'src-spaceweather': `SELECT max(t.v) AS v FROM (
     SELECT max(observed_at) AS v FROM kp_index
     UNION ALL
     SELECT max(observed_at) AS v FROM solar_wind
     UNION ALL
     SELECT max(date) AS v FROM sunspot_number
   ) AS t`,
  // Праздники назначены вперёд: горизонт — последний день запланированного года.
  'src-holidays': 'SELECT max(date) AS v FROM holiday_days',
  // Строки без значения не хранятся, поэтому любой год в таблице «есть значение».
  'src-owid': 'SELECT CAST(max(year) AS TEXT) AS v FROM owid_values',
  // Время ряда — конец периода (месяц, квартал, полугодие).
  'src-eurostat': 'SELECT max(time) AS v FROM eurostat_values',
  'src-oslo': 'SELECT max(minute) AS v FROM oslo_station_status',
  'src-sport': `SELECT max(t.v) AS v FROM (
     SELECT max(played_at) AS v FROM sport_matches
     UNION ALL
     SELECT max(played_at) AS v FROM sport_team_games
   ) AS t`,
  'src-news': 'SELECT max(published_at) AS v FROM news_stories',
  'src-politics': 'SELECT max(created_at) AS v FROM politics_petitions',
  'src-pypi': 'SELECT max(date) AS v FROM pypi_downloads',
  'src-marine': 'SELECT max(observed_at) AS v FROM marine_observations',
  'src-climate': 'SELECT max(date) AS v FROM climate_daily',
}

/** «Данные до»: время самой поздней записи источника; null — нет данных или нет маппинга. */
export function getDataUntil(sourceId: string): string | null {
  const sql = DATA_UNTIL_SQL[sourceId]
  if (!sql) {
    return null
  }
  const row = getDb().prepare(sql).get() as { v: string | null } | undefined
  return row?.v ?? null
}

/** Значения статуса в таблице source_runs для фильтра журнала; NEVER в таблице не хранится. */
const RUN_STATUS_RAW: Record<SourceStatus, string | null> = {
  NEVER: null,
  RUNNING: 'running',
  OK: 'ok',
  FAILED: 'failed',
  SKIPPED: 'skipped',
}

export interface SourceRunFilter {
  sourceId?: string | null
  status?: SourceStatus | null
}

/**
 * Журнал сборов: страница запусков от новых к старым (ORDER BY id DESC).
 * Фильтры — по источнику и по статусу; NEVER совпадений не даёт.
 */
export function getSourceRuns(
  filter: SourceRunFilter,
  limit?: number | null,
  offset?: number | null,
): Page<SourceRunRow> {
  const conditions: string[] = []
  const params: Array<string | number> = []
  if (filter.sourceId != null) {
    conditions.push('source_id = ?')
    params.push(filter.sourceId)
  }
  if (filter.status != null) {
    const raw = RUN_STATUS_RAW[filter.status]
    conditions.push(raw === null ? '1=0' : 'status = ?')
    if (raw !== null) {
      params.push(raw)
    }
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const { limit: safeLimit, offset: safeOffset } = clampPage(limit, offset)
  const items = getDb()
    .prepare(
      `SELECT id, source_id, started_at, finished_at, status, inserted, updated, error
       FROM source_runs ${where}
       ORDER BY id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, safeLimit, safeOffset) as SourceRunRow[]
  const total = (
    getDb()
      .prepare(`SELECT count(*) AS c FROM source_runs ${where}`)
      .get(...params) as {
      c: number
    }
  ).c
  return buildPage(items, total, safeOffset)
}

/** Запуск журнала → поля GraphQL: длительность в мс и статус с учётом зависших. */
export function toSourceRun(row: SourceRunRow): SourceRunRow & {
  sourceId: string
  startedAt: string
  finishedAt: string | null
  durationMs: number | null
  status: SourceStatus
} {
  const started = Date.parse(row.started_at)
  const finished = row.finished_at ? Date.parse(row.finished_at) : Number.NaN
  const durationMs =
    Number.isFinite(started) && Number.isFinite(finished) ? Math.max(finished - started, 0) : null
  return {
    ...row,
    sourceId: row.source_id,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    durationMs,
    status: toStatus({
      started_at: row.started_at,
      finished_at: row.finished_at,
      status: row.status,
    }),
  }
}

let db: Database.Database | undefined

// Замороженный снимок для замеров открывается только на чтение: схема и
// служебные pragma не должны менять файл-эталон (его sha256 — часть сертификата).
const DB_READONLY = process.env.PYTHIA_DB_READONLY === '1'

export function getDb(): Database.Database {
  if (db) {
    return db
  }
  if (DB_READONLY) {
    db = new Database(DB_PATH, { readonly: true, fileMustExist: true })
    db.pragma('busy_timeout = 30000')
    return db
  }
  mkdirSync(dirname(DB_PATH), { recursive: true })
  db = new Database(DB_PATH)
  db.pragma('journal_mode = WAL')
  // 30 секунд: под большой загрузкой истории (транзакции коллектора на тысячи строк
  // держат запись дольше пяти секунд) процессы, перезапущенные на правке, падали
  // на старте с «database is locked», и флот оставался без подграф.
  db.pragma('busy_timeout = 30000')
  db.pragma('foreign_keys = ON')
  db.exec(SCHEMA_SQL)
  ensureQuakeGeoColumns(db)
  ensureOracleQuestionOre(db)
  // Полнотекстовый индекс ленты поддерживают триггеры на вставку, правку и удаление —
  // пересборка на старте не нужна. С ростом архива (сотни тысяч историй) она держала
  // базу за запись в каждом из восьми процессов при каждом перезапуске.
  if (process.env.PYTHIA_FTS_REBUILD === '1') {
    rebuildFullTextIndex(db)
  }
  return db
}

/**
 * Пересобирает FTS-индекс из таблицы-источника (команда 'rebuild').
 * У внешних FTS-таблиц SELECT по rowid читает контент, а не индекс,
 * поэтому обычная «дозагрузка» не видит дыр. Rebuild идемпотентен.
 */
function rebuildFullTextIndex(database: Database.Database): void {
  database.exec(`INSERT INTO hn_stories_fts (hn_stories_fts) VALUES ('rebuild')`)
}

/**
 * Координаты и глубина появились в quake_events позже самой таблицы: живой базе
 * их добавляет ALTER TABLE. SQLite не умеет ADD COLUMN IF NOT EXISTS, поэтому
 * колонки сверяются с pragma; гонка двух процессов (tsx watch перезапускает
 * подграфы одновременно) гасится повторной проверкой и прощением «duplicate column».
 */
const QUAKE_EXTRA_COLUMNS: ReadonlyArray<readonly [name: string, ddl: string]> = [
  ['depth', 'ALTER TABLE quake_events ADD COLUMN depth REAL'],
  ['latitude', 'ALTER TABLE quake_events ADD COLUMN latitude REAL'],
  ['longitude', 'ALTER TABLE quake_events ADD COLUMN longitude REAL'],
]

function ensureQuakeGeoColumns(database: Database.Database): void {
  const existing = new Set(
    (database.prepare('PRAGMA table_info(quake_events)').all() as Array<{ name: string }>).map(
      (column) => column.name,
    ),
  )
  for (const [name, ddl] of QUAKE_EXTRA_COLUMNS) {
    if (existing.has(name)) {
      continue
    }
    try {
      database.exec(ddl)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!/duplicate column/i.test(message)) {
        throw error
      }
    }
  }
}

/**
 * Руда журнала вопросов (ADR-014) появилась позже таблицы: живой базе три
 * колонки добавляет ALTER TABLE — той же pragma-защитой от повторов, что и
 * координаты землетрясений.
 */
const ORACLE_QUESTION_ORE_COLUMNS: ReadonlyArray<readonly [name: string, ddl: string]> = [
  ['unexplained', 'ALTER TABLE oracle_questions ADD COLUMN unexplained TEXT'],
  ['unknown_word', 'ALTER TABLE oracle_questions ADD COLUMN unknown_word TEXT'],
  ['unknown_kind', 'ALTER TABLE oracle_questions ADD COLUMN unknown_kind TEXT'],
]

function ensureOracleQuestionOre(database: Database.Database): void {
  const existing = new Set(
    (database.prepare('PRAGMA table_info(oracle_questions)').all() as Array<{ name: string }>).map(
      (column) => column.name,
    ),
  )
  for (const [name, ddl] of ORACLE_QUESTION_ORE_COLUMNS) {
    if (existing.has(name)) {
      continue
    }
    try {
      database.exec(ddl)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!/duplicate column/i.test(message)) {
        throw error
      }
    }
  }
}

/**
 * Порядок источников в списках и сводке: как в переключателе на клиенте —
 * лента, погода, воздух, вики, землетрясения, энергия, курсы. Источник вне
 * списка идёт после известных (по алфавиту между собой).
 */
export const SOURCE_ORDER: readonly string[] = [
  'src-hn',
  'src-weather',
  'src-air',
  'src-wiki',
  'src-earthquakes',
  'src-carbon',
  'src-fx',
  'src-forecast',
  'src-worldbank',
  'src-spaceweather',
  'src-holidays',
  'src-owid',
  'src-eurostat',
  'src-oslo',
  'src-sport',
  'src-news',
  'src-politics',
  'src-pypi',
  'src-marine',
  'src-climate',
]

function orderSources<T extends { id: string }>(rows: readonly T[]): T[] {
  const rank = new Map(SOURCE_ORDER.map((id, index) => [id, index]))
  return [...rows].sort((a, b) => {
    const left = rank.get(a.id) ?? SOURCE_ORDER.length
    const right = rank.get(b.id) ?? SOURCE_ORDER.length
    return left === right ? a.id.localeCompare(b.id) : left - right
  })
}

/**
 * Сводка по источникам для GraphQL: счётчики записей + последний запуск коллектора.
 */
export function getSourceOverviews(): SourceOverview[] {
  const database = getDb()
  const rows = database
    .prepare('SELECT id, name, kind FROM sources ORDER BY id')
    .all() as SourceRow[]
  return orderSources(rows.map((row) => sourceOverview(database, row)))
}

/** Сводка одного источника (федерация Source @key) — одним запросом, без пересчёта всех. */
export function getSourceOverview(id: string): SourceOverview | null {
  const database = getDb()
  const row = database.prepare('SELECT id, name, kind FROM sources WHERE id = ?').get(id) as
    SourceRow | undefined
  return row ? sourceOverview(database, row) : null
}

function sourceOverview(database: Database.Database, row: SourceRow): SourceOverview {
  const countSql = RECORD_COUNTS[row.id] ?? 'SELECT 0 AS c'
  const count = database.prepare(countSql).get() as { c: number }
  const run = database
    .prepare(
      'SELECT started_at, finished_at, status FROM source_runs WHERE source_id = ? ORDER BY id DESC LIMIT 1',
    )
    .get(row.id) as RunRow | undefined
  const links = SOURCE_LINKS[row.id]
  return {
    ...row,
    url: links?.url ?? null,
    license: links?.license ?? null,
    records: count.c,
    lastRunAt: run?.finished_at ?? run?.started_at ?? null,
    status: toStatus(run),
    dataUntil: getDataUntil(row.id),
  }
}

/**
 * Сводка нескольких источников одним списком — для загрузчика журнала сборов,
 * чтобы страница SourceRun не порождала запрос на каждую строку.
 */
export function getSourceOverviewsByIds(ids: readonly string[]): SourceOverview[] {
  const database = getDb()
  const unique = [...new Set(ids)]
  if (unique.length === 0) {
    return []
  }
  const rows = database
    .prepare(
      `SELECT id, name, kind FROM sources
       WHERE id IN (${unique.map(() => '?').join(', ')})
       ORDER BY id`,
    )
    .all(...unique) as SourceRow[]
  return orderSources(rows.map((row) => sourceOverview(database, row)))
}

/** Запуск без финала дольше этого порога — процесс упал во время сбора. */
export const RUN_STALL_MS = 30 * 60 * 1000

/** Зависший запуск: статус 'running', а started_at старше порога. */
export function isStalledRun(startedAt: string, now: number, thresholdMs = RUN_STALL_MS): boolean {
  const started = Date.parse(startedAt)
  return !Number.isNaN(started) && now - started > thresholdMs
}

/** Статус последнего запуска для источника; зависший 'running' считается сбоем. */
export function toStatus(run: RunRow | undefined, now: number = Date.now()): SourceStatus {
  if (!run) {
    return 'NEVER'
  }
  if (run.status === 'ok') {
    return 'OK'
  }
  if (run.status === 'failed') {
    return 'FAILED'
  }
  if (run.status === 'skipped') {
    return 'SKIPPED'
  }
  return isStalledRun(run.started_at, now) ? 'FAILED' : 'RUNNING'
}

export function startRun(sourceId: string): number {
  const database = getDb()
  const result = database
    .prepare('INSERT INTO source_runs (source_id, started_at, status) VALUES (?, ?, ?)')
    .run(sourceId, new Date().toISOString(), 'running')
  return Number(result.lastInsertRowid)
}

export function finishRun(
  runId: number,
  patch: {
    status: 'ok' | 'failed' | 'skipped'
    inserted: number
    updated: number
    error?: string
  },
): void {
  getDb()
    .prepare(
      `UPDATE source_runs
       SET finished_at = ?, status = ?, inserted = ?, updated = ?, error = ?
       WHERE id = ?`,
    )
    .run(
      new Date().toISOString(),
      patch.status,
      patch.inserted,
      patch.updated,
      patch.error ?? null,
      runId,
    )
}

/**
 * Момент окончания последнего запуска источника (любой статус): finished_at,
 * а у ещё не завершённого — started_at. Запусков не было — null.
 * Тикер частоты смотрит сюда, поэтому после рестарта процесса свежие
 * источники не пересобираются зря.
 */
export function getLastRunEndAt(sourceId: string): string | null {
  const row = getDb()
    .prepare(
      'SELECT started_at, finished_at FROM source_runs WHERE source_id = ? ORDER BY id DESC LIMIT 1',
    )
    .get(sourceId) as { started_at: string; finished_at: string | null } | undefined
  if (!row) {
    return null
  }
  return row.finished_at ?? row.started_at
}

/**
 * Пуста ли таблица источника. Маппинга нет — считаем пустой: плановый
 * прогон возьмёт полное окно и историю не потеряем.
 */
export function isSourceTableEmpty(sourceId: string): boolean {
  const sql = RECORD_COUNTS[sourceId]
  if (!sql) {
    return true
  }
  return (getDb().prepare(sql).get() as { c: number }).c === 0
}

// ---------- Журналы оракула: самопроверка и вопросы ----------

/** Сколько последних прогонов самопроверки остаётся в журнале. */
export const ORACLE_CHECK_RUNS_TO_KEEP = 20

/** Сколько последних строк остаётся в журнале вопросов. */
export const ORACLE_QUESTIONS_TO_KEEP = 5_000

/** Сколько последних строк остаётся в журнале обратной связи. */
export const ORACLE_FEEDBACK_TO_KEEP = 5_000

/** Строка журнала самопроверки (oracle_checks). */
export interface OracleCheckRow {
  id?: number
  ran_at: string
  metric: string
  aggregate: string
  status: string
  ms: number
  error: string | null
}

/** Строка журнала вопросов (oracle_questions). */
export interface OracleQuestionRow {
  asked_at: string
  question: string
  outcome: string
  metric: string | null
  confidence: number | null
  reason: string | null
  /** Неразобранные слова вопроса (JSON-массив в базе) — руда контура ADR-014. */
  unexplained: string[] | null
  /** Слово сущности, которой нет в словарях, и её предполагаемый вид. */
  unknown_word: string | null
  unknown_kind: string | null
}

/**
 * Строки одного прогона самопроверки — одной транзакцией: журнал либо
 * целиком содержит прогон, либо не содержит ни строки.
 */
export function logOracleChecks(rows: readonly OracleCheckRow[]): void {
  if (rows.length === 0) {
    return
  }
  const insert = getDb().prepare(
    `INSERT INTO oracle_checks (ran_at, metric, aggregate, status, ms, error)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
  const write = getDb().transaction((batch: readonly OracleCheckRow[]) => {
    for (const row of batch) {
      insert.run(row.ran_at, row.metric, row.aggregate, row.status, row.ms, row.error)
    }
  })
  write(rows)
}

/** Вопрос живой речи → строка журнала вопросов. */
export function logOracleQuestion(row: OracleQuestionRow): void {
  getDb()
    .prepare(
      `INSERT INTO oracle_questions
         (asked_at, question, outcome, metric, confidence, reason, unexplained, unknown_word, unknown_kind)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.asked_at,
      row.question,
      row.outcome,
      row.metric,
      row.confidence,
      row.reason,
      row.unexplained == null ? null : JSON.stringify(row.unexplained),
      row.unknown_word,
      row.unknown_kind,
    )
}

/** Строка обратной связи «Ответ неверный» (обезличенная). */
export interface OracleFeedbackRow {
  created_at: string
  kind?: string
  question: string
  metric: string | null
  frame: string | null
  comment: string | null
}

/** Записать обратную связь; возвращает id строки. */
export function logOracleFeedback(row: OracleFeedbackRow): number {
  const info = getDb()
    .prepare(
      `INSERT INTO oracle_feedback (created_at, kind, question, metric, frame, comment)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(row.created_at, row.kind ?? 'wrong', row.question, row.metric, row.frame, row.comment)
  return Number(info.lastInsertRowid)
}

/** Последние сообщения «неверный ответ» для недельной сводки. */
export function getOracleFeedback(limit = 100): Array<OracleFeedbackRow & { id: number }> {
  return getDb()
    .prepare(
      `SELECT id, created_at, kind, question, metric, frame, comment
       FROM oracle_feedback ORDER BY id DESC LIMIT ?`,
    )
    .all(Math.min(Math.max(Math.trunc(limit), 1), 1000)) as Array<
    OracleFeedbackRow & { id: number }
  >
}

/** Сводка одного прогона самопроверки — вход oracleHealth. */
export interface OracleCheckRun {
  ranAt: string
  prevCheckAt: string | null
  total: number
  answered: number
  unknown: number
  errors: number
  maxMs: number
  avgMs: number
  slow: Array<{ metric: string; aggregate: string; status: string; ms: number }>
}

interface RunTotalsRow {
  c: number
  answered: number | null
  unknown: number | null
  errors: number | null
  max_ms: number | null
  avg_ms: number | null
}

/**
 * Сводка последнего прогона из журнала: итоги по ran_at, время предыдущего
 * прогона и топ-5 самых медленных рамок. Прогонов не было — null.
 */
export function getLastOracleCheckRun(): OracleCheckRun | null {
  const database = getDb()
  const ranAt = (
    database.prepare('SELECT ran_at FROM oracle_checks ORDER BY ran_at DESC LIMIT 1').get() as
      { ran_at: string } | undefined
  )?.ran_at
  if (ranAt == null) {
    return null
  }
  const prevCheckAt =
    (
      database
        .prepare('SELECT DISTINCT ran_at FROM oracle_checks ORDER BY ran_at DESC LIMIT 1 OFFSET 1')
        .get() as { ran_at: string } | undefined
    )?.ran_at ?? null
  const totals = database
    .prepare(
      `SELECT count(*) AS c,
              sum(CASE WHEN status = 'answer' THEN 1 ELSE 0 END) AS answered,
              sum(CASE WHEN status = 'unknown' THEN 1 ELSE 0 END) AS unknown,
              sum(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors,
              max(ms) AS max_ms,
              avg(ms) AS avg_ms
       FROM oracle_checks WHERE ran_at = ?`,
    )
    .get(ranAt) as RunTotalsRow
  const slow = database
    .prepare(
      'SELECT metric, aggregate, status, ms FROM oracle_checks WHERE ran_at = ? ORDER BY ms DESC, id ASC LIMIT 5',
    )
    .all(ranAt) as Array<{ metric: string; aggregate: string; status: string; ms: number }>
  return {
    ranAt,
    prevCheckAt,
    total: totals.c,
    answered: totals.answered ?? 0,
    unknown: totals.unknown ?? 0,
    errors: totals.errors ?? 0,
    maxMs: totals.max_ms ?? 0,
    avgMs: totals.avg_ms ?? 0,
    slow,
  }
}

/** Строки журнала проверок от новых к старым; onlyProblems — без статуса answer. */
export function getOracleChecks(limit: number, onlyProblems: boolean): OracleCheckRow[] {
  const where = onlyProblems ? "WHERE status != 'answer'" : ''
  return getDb()
    .prepare(
      `SELECT id, ran_at, metric, aggregate, status, ms, error
       FROM oracle_checks ${where}
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(limit) as OracleCheckRow[]
}

/** Неотвеченные вопросы (исход не ANSWER) от новых к старым. */
export function getOracleUnanswered(limit: number): Array<OracleQuestionRow & { id: number }> {
  return (
    getDb()
      .prepare(
        `SELECT id, asked_at, question, outcome, metric, confidence, reason,
                unexplained, unknown_word, unknown_kind
         FROM oracle_questions
         WHERE outcome != 'ANSWER'
         ORDER BY id DESC
         LIMIT ?`,
      )
      .all(limit) as Array<
      OracleQuestionRow & {
        id: number
        unexplained: string | null
        unknown_word: string | null
        unknown_kind: string | null
      }
    >
  ).map((row) => ({
    ...row,
    unexplained: parseUnexplained(row.unexplained),
  }))
}

/** Руда из базы — JSON-массив строк; битое — null, журнал читается всегда. */
function parseUnexplained(raw: string | null): string[] | null {
  if (raw == null) {
    return null
  }
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) && parsed.every((word) => typeof word === 'string')
      ? (parsed as string[])
      : null
  } catch {
    return null
  }
}

/** Счётчики журнала вопросов: всего и не приведших к ответу. */
export function countOracleQuestions(): { total: number; unanswered: number } {
  const row = getDb()
    .prepare(
      `SELECT count(*) AS total,
              sum(CASE WHEN outcome != 'ANSWER' THEN 1 ELSE 0 END) AS unanswered
       FROM oracle_questions`,
    )
    .get() as { total: number; unanswered: number | null }
  return { total: row.total, unanswered: row.unanswered ?? 0 }
}

/**
 * Чистка журналов: в проверках остаются последние 20 прогонов,
 * в вопросах — последние 5 000 строк. Метки ISO 8601 сортируются
 * лексикографически, поэтому ORDER BY ran_at — это порядок по времени.
 */
export function pruneOracleLogs(): void {
  const database = getDb()
  database
    .prepare(
      `DELETE FROM oracle_checks WHERE ran_at NOT IN (
         SELECT DISTINCT ran_at FROM oracle_checks ORDER BY ran_at DESC LIMIT ?
       )`,
    )
    .run(ORACLE_CHECK_RUNS_TO_KEEP)
  database
    .prepare(
      `DELETE FROM oracle_questions WHERE id NOT IN (
         SELECT id FROM oracle_questions ORDER BY id DESC LIMIT ?
       )`,
    )
    .run(ORACLE_QUESTIONS_TO_KEEP)
  database
    .prepare(
      `DELETE FROM oracle_feedback WHERE id NOT IN (
         SELECT id FROM oracle_feedback ORDER BY id DESC LIMIT ?
       )`,
    )
    .run(ORACLE_FEEDBACK_TO_KEEP)
}
