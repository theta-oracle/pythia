/**
 * Сидер детерминированных данных для CI и локальной проверки на чистой
 * выкладке: заполняет таблицы строками с датами относительно «сейчас»,
 * чтобы тесты движка и смоук видели живой ряд, а не пустую базу. Значения
 * фиксированные (без случайности), объём маленький: минуты работы, мегабайты.
 *
 * Предохранитель: на базе с данными сидер отказывает (INSERT OR REPLACE
 * перезаписал бы собранные строки) — живая база лечится только коллектором.
 * Обход — флаг `--force`, осознанный и на свой страх.
 *
 * Запуск: `pnpm --filter @pythia/server exec tsx src/db-seed.ts`
 * (в CI — перед `pnpm test`; база создаётся схемой при первом открытии).
 */

import { getDb } from './db.js'
import { WEATHER } from './collector/config.js'

if (process.argv.includes('--force') === false) {
  const probe = getDb()
  const weather = (
    probe.prepare('SELECT count(*) AS c FROM weather_observations').get() as { c: number }
  ).c
  const fx = (probe.prepare('SELECT count(*) AS c FROM fx_rates').get() as { c: number }).c
  if (weather > 2000 || fx > 1000) {
    console.error(
      `[seed] отказ: в базе уже есть собранные данные (weather=${weather}, fx=${fx}). ` +
        'Сидер перезаписал бы свежие строки синтетикой. `--force` — если это точно пустая база CI.',
    )
    process.exit(1)
  }
}

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000

const now = new Date()
const nowIso = now.toISOString()
const dayIso = (offsetDays: number): string =>
  new Date(now.getTime() + offsetDays * DAY_MS).toISOString()
const dayDate = (offsetDays: number): string => dayIso(offsetDays).slice(0, 10)
const hourIso = (offsetHours: number): string =>
  new Date(now.getTime() + offsetHours * HOUR_MS).toISOString()

const db = getDb()

// ---------- Погода: часовой архив по городам, последние 21 сутки ----------

// Города погоды — из конфига коллектора: тест «место в пояснении по-русски
// для всех городов конфига» ходит по всем 15 городам.
const WEATHER_CITIES = WEATHER.locations.map((location) => location.name)

const insertWeather = db.prepare(`
  INSERT OR REPLACE INTO weather_observations
    (location, observed_at, temperature, humidity, precipitation, wind_speed, weather_code)
  VALUES (@location, @observedAt, @temperature, @humidity, @precipitation, @windSpeed, @code)
`)

const seedWeather = db.transaction(() => {
  for (const [cityIndex, location] of WEATHER_CITIES.entries()) {
    for (let hour = 21 * 24; hour >= 0; hour -= 1) {
      const observedAt = hourIso(-hour)
      const wave = Math.sin((hour / 24) * Math.PI * 2)
      insertWeather.run({
        location,
        observedAt,
        temperature: Number((6 + cityIndex * 0.7 + wave * 4).toFixed(1)),
        humidity: 70 + (cityIndex % 5) * 3,
        precipitation: hour % 12 === 0 ? 1.4 : 0,
        windSpeed: Number((3 + wave * 2 + cityIndex * 0.3).toFixed(1)),
        code: hour % 12 === 0 ? 61 : 3,
      })
    }
  }
})

// ---------- Курсы ЕЦБ: дневник за 40 суток, значения меняются по дням ----------

const FX_CURRENCIES: Array<[string, number]> = [
  ['USD', 1.08],
  ['CHF', 0.94],
  ['GBP', 0.86],
  ['JPY', 158],
  ['CNY', 7.8],
  ['RUB', 98],
]

const insertFx = db.prepare(`
  INSERT OR REPLACE INTO fx_rates (date, base, currency, rate) VALUES (@date, 'EUR', @currency, @rate)
`)

const seedFx = db.transaction(() => {
  // Дневник с первого дня справочных курсов ЕЦБ: тесты корпуса сверяют
  // минимальную дату базы с константой 1999 года. Последняя строка — сегодня
  // (floor, не round: round после полудня дописывал «завтра», и тесты
  // «курс на завтра» меняли исход в зависимости от времени прогона).
  const start = Date.parse('1999-01-04T00:00:00Z')
  const days = Math.floor((now.getTime() - start) / DAY_MS)
  for (let day = days; day >= 0; day -= 1) {
    const date = new Date(start + day * DAY_MS).toISOString().slice(0, 10)
    for (const [currency, base] of FX_CURRENCIES) {
      // Курс гуляет по дням: тесты изменения видят два разных значения.
      const rate = Number((base * (1 + ((day % 7) - 3) * 0.004)).toFixed(6))
      insertFx.run({ date, currency, rate })
    }
  }
})

// ---------- Воздух: часовые наблюдения по тем же 15 городам, что у погоды ----------

const AIR_CITIES = WEATHER_CITIES

const insertAir = db.prepare(`
  INSERT OR REPLACE INTO air_observations
    (location, observed_at, pm10, pm2_5, european_aqi)
  VALUES (@location, @observedAt, @pm10, @pm25, @aqi)
`)

const seedAir = db.transaction(() => {
  for (const [cityIndex, location] of AIR_CITIES.entries()) {
    for (let hour = 10 * 24; hour >= 0; hour -= 1) {
      insertAir.run({
        location,
        observedAt: hourIso(-hour),
        pm10: 12 + cityIndex * 3 + (hour % 6),
        pm25: 7 + cityIndex * 2 + (hour % 4),
        aqi: 25 + cityIndex * 8 + (hour % 10),
      })
    }
  }
})

// ---------- Hacker News: истории с очками и комментариями за неделю ----------

const insertStory = db.prepare(`
  INSERT OR REPLACE INTO hn_stories (id, title, author, url, points, comments, created_at, upserted_at)
  VALUES (@id, @title, @author, @url, @points, @comments, @createdAt, @upsertedAt)
`)

const HN_TITLES = [
  'Show HN: детерминированный оракул над базой',
  'GraphQL Federation на практике',
  'Что нового в TypeScript 24',
  'Почему SQLite хватает для большинства сервисов',
  'Разбор мутационного тестирования',
  'Как мы считаем углеродоёмкость сети',
]

const seedHn = db.transaction(() => {
  let id = 700000
  for (let day = 7; day >= 0; day -= 1) {
    for (let slot = 0; slot < 6; slot += 1) {
      id += 1
      // Метки — в прошлое от «сейчас» (как у остальных рядов сида): «сейчас +
      // 10 часов» после полудня UTC писал бы историй завтрашнего дня, и тренд
      // по дням (только нижняя граница) расходился с окном oracle на 1 (16.12).
      insertStory.run({
        id,
        title: `${HN_TITLES[slot % HN_TITLES.length]} (${id})`,
        author: `author${slot}`,
        url: `https://example.com/${id}`,
        points: 40 + ((day * 7 + slot * 13) % 180),
        comments: 5 + ((day + slot * 3) % 60),
        createdAt: new Date(now.getTime() - day * DAY_MS - slot * 2 * HOUR_MS).toISOString(),
        upsertedAt: nowIso,
      })
    }
  }
})

// ---------- Википедия: просмотры статей и топ дня ----------

const insertPageviews = db.prepare(`
  INSERT OR REPLACE INTO wiki_pageviews (project, article, date, views)
  VALUES (@project, @article, @date, @views)
`)

const WIKI_TOP: Array<[string, string, number]> = [
  ['en.wikipedia', 'Main Page', 1000],
  ['en.wikipedia', 'GraphQL', 400],
  ['en.wikipedia', 'Earthquake', 250],
  ['ru.wikipedia', 'Главная страница', 800],
  ['ru.wikipedia', 'Графовая база данных', 150],
]

const seedWiki = db.transaction(() => {
  for (let day = 14; day >= 0; day -= 1) {
    const date = dayDate(-day)
    for (const [project, article, base] of WIKI_TOP) {
      insertPageviews.run({ project, article, date, views: base + (day % 5) * 12 })
    }
  }
})

const insertWikiTop = db.prepare(`
  INSERT OR REPLACE INTO wiki_top_articles (date, project, article, rank, views)
  VALUES (@date, @project, @article, @rank, @views)
`)

const seedWikiTop = db.transaction(() => {
  for (let day = 14; day >= 0; day -= 1) {
    const date = dayDate(-day)
    for (const [rank, [project, article, base]] of WIKI_TOP.entries()) {
      insertWikiTop.run({ date, project, article, rank: rank + 1, views: base + (day % 5) * 12 })
    }
  }
})

// ---------- Землетрясения: события за неделю по странам ----------

const insertQuake = db.prepare(`
  INSERT OR REPLACE INTO quake_events (id, mag, place, time, updated, tsunami, sig, url, depth, latitude, longitude)
  VALUES (@id, @mag, @place, @time, @updated, 0, @sig, @url, @depth, @latitude, @longitude)
`)

const QUAKE_PLACES = [
  ['TURKEY', 39.0, 36.0],
  ['CHILE', -33.0, -71.0],
  ['JAPAN', 36.0, 138.0],
  ['INDONESIA', -2.0, 120.0],
  ['ALASKA', 61.0, -150.0],
]

const seedQuakes = db.transaction(() => {
  let seq = 0
  for (let day = 7; day >= 0; day -= 1) {
    for (const [placeIndex, [place, latitude, longitude]] of QUAKE_PLACES.entries()) {
      seq += 1
      const mag = 4.5 + ((day * 5 + placeIndex * 3) % 20) / 10
      insertQuake.run({
        id: `ci-quake-${seq}`,
        mag,
        place: `${place} region`,
        // Все сидовые события — в прошлом: «+ placeIndex * HOUR» при UTC ≥ 20:00
        // заводило событие на завтра (домен его считал, оракул честно резал
        // верхней границей «сегодня» — smoke расходился на 1).
        time: new Date(now.getTime() - day * DAY_MS - placeIndex * HOUR_MS).toISOString(),
        updated: nowIso,
        sig: Math.round(mag * 100),
        url: `https://example.com/quake/${seq}`,
        depth: 10 + (seq % 30),
        latitude,
        longitude,
      })
    }
  }
})

// ---------- Энергия: факт за 3 суток и прогноз на 48 часов ----------

const insertCarbon = db.prepare(`
  INSERT OR REPLACE INTO carbon_intervals (interval_from, interval_to, forecast, actual, index_name)
  VALUES (@from, @to, @forecast, @actual, @indexName)
`)

const insertGeneration = db.prepare(`
  INSERT OR REPLACE INTO carbon_generation (interval_from, fuel, perc) VALUES (@from, @fuel, @perc)
`)

const seedCarbon = db.transaction(() => {
  for (let halfHour = 3 * 48; halfHour >= -96; halfHour -= 1) {
    const from = new Date(now.getTime() - halfHalfHourMs(halfHour))
    const to = new Date(from.getTime() + 30 * 60_000)
    const fromIso = from.toISOString()
    const wave = Math.sin((from.getHours() / 24) * Math.PI * 2)
    const isForecast = halfHour < 0
    insertCarbon.run({
      from: fromIso,
      to: to.toISOString(),
      forecast: isForecast ? Math.round(140 + wave * 60) : null,
      actual: isForecast ? null : Math.round(180 + wave * 70),
      indexName: 'ci',
    })
    if (halfHour % 2 === 0) {
      insertGeneration.run({ from: fromIso, fuel: 'wind', perc: 25 + wave * 10 })
      insertGeneration.run({ from: fromIso, fuel: 'gas', perc: 40 - wave * 5 })
    }
  }
})

function halfHalfHourMs(count: number): number {
  return count * 30 * 60_000
}

// ---------- Космическая погода и солнечные пятна ----------

const insertKp = db.prepare(`
  INSERT OR REPLACE INTO kp_index (series, observed_at, kp, a_running, station_count)
  VALUES (@series, @observedAt, @kp, @a, @stations)
`)

const seedSpace = db.transaction(() => {
  for (let hours = 48; hours >= 0; hours -= 3) {
    insertKp.run({
      series: 'report',
      observedAt: hourIso(-hours),
      kp: 2 + (hours % 9) / 3,
      a: 12,
      stations: 8,
    })
  }
  const insertWind = db.prepare(
    'INSERT OR REPLACE INTO solar_wind (observed_at, speed) VALUES (@observedAt, @speed)',
  )
  for (let hours = 48; hours >= 0; hours -= 1) {
    insertWind.run({ observedAt: hourIso(-hours), speed: 350 + (hours % 24) * 4 })
  }
  const insertSunspot = db.prepare(
    'INSERT OR REPLACE INTO sunspot_number (date, sn, std, stations) VALUES (@date, @sn, @std, @stations)',
  )
  for (let day = 30; day >= 0; day -= 1) {
    insertSunspot.run({ date: dayDate(-day), sn: 90 + (day % 10), std: 6, stations: 5 })
  }
})

// ---------- Праздники: Беларусь, Польша, Швеция, Германия, Финляндия ----------

const insertHoliday = db.prepare(`
  INSERT OR REPLACE INTO holiday_days (country_code, date, name, local_name, holiday_types)
  VALUES (@countryCode, @date, @name, @localName, @types)
`)

const seedHolidays = db.transaction(() => {
  const rows = [
    ['BLR', '2026-01-01', "New Year's Day", 'Новы год'],
    ['BLR', '2026-03-25', 'Freedom Day', 'Дзень Волі'],
    ['POL', '2026-05-01', 'Labour Day', 'Święto Pracy'],
    ['SE', '2026-06-06', 'National Day', 'Sveriges nationaldag'],
    ['DEU', '2026-10-03', 'German Unity Day', 'Tag der Deutschen Einheit'],
    ['FIN', '2026-12-06', 'Independence Day', 'Itsenäisyyspäivä'],
    ['BLR', dayDate(30), 'Seeded Holiday', 'Сеядный свята'],
    ['POL', dayDate(45), 'Seeded Holiday PL', 'Święto'],
  ]
  for (const [countryCode, date, name, localName] of rows) {
    insertHoliday.run({ countryCode, date, name, localName, types: 'public' })
  }
  const mark = db.prepare(
    'INSERT OR REPLACE INTO holiday_fetch (country_code, year, fetched_at) VALUES (@countryCode, @year, @fetchedAt)',
  )
  for (const countryCode of ['BLR', 'POL', 'SE', 'DEU', 'FIN']) {
    mark.run({ countryCode, year: 2026, fetchedAt: nowIso })
  }
})

// ---------- Макро и OWID: годовые ряды по странам ----------

const insertMacro = db.prepare(`
  INSERT OR REPLACE INTO macro_values (indicator, country_code, year, value)
  VALUES (@indicator, @countryCode, @year, @value)
`)

const MACRO_POPULATIONS: Array<[string, number]> = [
  ['CHN', 1412],
  ['IND', 1428],
  ['USA', 335],
  ['ESP', 48],
  ['POL', 37],
  ['LTU', 2.8],
  ['GBR', 68],
  ['DEU', 84],
]

const seedMacro = db.transaction(() => {
  for (const [countryCode, millions] of MACRO_POPULATIONS) {
    for (const year of [2023, 2024]) {
      insertMacro.run({
        indicator: 'SP.POP.TOTL',
        countryCode,
        year,
        value: millions * 1_000_000,
      })
      insertMacro.run({
        indicator: 'SP.DYN.LE00.IN',
        countryCode,
        year,
        value: 76 + (millions % 7),
      })
      insertMacro.run({
        indicator: 'NY.GDP.MKTP.CD',
        countryCode,
        year,
        value: millions * 1_000_000 * 20,
      })
    }
  }
  // Выбросы: Китай первым в ранге, выше США; агрегатов («Весь мир») в базе нет.
  const CO2: Array<[string, number]> = [
    ['CHN', 1140],
    ['USA', 500],
    ['IND', 280],
    ['JPN', 105],
    ['DEU', 67],
    ['GBR', 35],
    ['POL', 40],
    ['ESP', 25],
    ['CZE', 10],
    ['LTU', 4],
  ]
  for (const [countryCode, millions] of CO2) {
    for (const year of [2023, 2024]) {
      insertMacro.run({
        indicator: 'EN.GHG.CO2.MT.CE.AR5',
        countryCode,
        year,
        value: millions,
      })
    }
  }
  // Инфляция за два года подряд — тест изменения с разницей в п.п.
  const INFLATION: Array<[string, number, number]> = [
    ['POL', 6.8, 11.4],
    ['ESP', 3.1, 8.4],
    ['LTU', 7.4, 18.9],
    ['CZE', 6.9, 15.1],
    ['DEU', 5.9, 6.9],
  ]
  for (const [countryCode, y2022, y2023] of INFLATION) {
    insertMacro.run({ indicator: 'FP.CPI.TOTL.ZG', countryCode, year: 2022, value: y2022 })
    insertMacro.run({ indicator: 'FP.CPI.TOTL.ZG', countryCode, year: 2023, value: y2023 })
  }
  const insertOwid = db.prepare(`
    INSERT OR REPLACE INTO owid_values (indicator, country_code, year, value)
    VALUES (@indicator, @countryCode, @year, @value)
  `)
  insertOwid.run({ indicator: 'nuclear_share', countryCode: 'GBR', year: 2024, value: 14.2 })
  insertOwid.run({ indicator: 'renewables_share', countryCode: 'DEU', year: 2024, value: 52.4 })
  insertOwid.run({ indicator: 'internet_users', countryCode: 'UKR', year: 2024, value: 79.1 })
})

// ---------- Евростат: инфляция, безработица, рост, цены ----------

const insertEurostat = db.prepare(`
  INSERT OR REPLACE INTO eurostat_values (series, geo, time, value)
  VALUES (@series, @geo, @time, @value)
`)

const EUROSTAT_GEO = ['POL', 'LTU', 'ESP', 'CZE', 'DEU']

const seedEurostat = db.transaction(() => {
  for (let month = 12; month >= 0; month -= 1) {
    const date = dayDate(-month * 30).slice(0, 8) + '01'
    for (const [geoIndex, geo] of EUROSTAT_GEO.entries()) {
      insertEurostat.run({
        series: 'inflation',
        geo,
        time: date,
        value: 3 + geoIndex + (month % 4),
      })
      insertEurostat.run({ series: 'unemployment', geo, time: date, value: 5 + geoIndex * 1.5 })
      insertEurostat.run({ series: 'gdp_growth', geo, time: date, value: 1 + geoIndex * 0.4 })
      insertEurostat.run({
        series: 'electricity_price',
        geo,
        time: date,
        value: 0.15 + geoIndex * 0.03,
      })
    }
  }
})

// ---------- Осло: минутные снимки за последние часы ----------

const insertOslo = db.prepare(`
  INSERT OR REPLACE INTO oslo_station_status (station_id, observed_at, minute, bikes, docks_free, is_renting, is_returning)
  VALUES (@stationId, @observedAt, @minute, @bikes, @docks, @renting, @returning)
`)

const seedOslo = db.transaction(() => {
  for (let minutes = 12 * 60; minutes >= 0; minutes -= 5) {
    const at = new Date(now.getTime() - minutes * 60_000)
    const minute = at.toISOString().slice(0, 16)
    for (let station = 1; station <= 5; station += 1) {
      insertOslo.run({
        stationId: `ci-station-${station}`,
        observedAt: at.toISOString(),
        minute,
        bikes: 4 + ((minutes / 5 + station) % 10),
        docks: 3 + ((minutes / 5) % 8),
        renting: 1,
        returning: 1,
      })
    }
  }
})

// ---------- Прогноз: сутки-двое вперёд для минска, варшавы, вены ----------

const insertForecastDay = db.prepare(`
  INSERT OR REPLACE INTO forecast_days
    (location, valid_date, temperature_max, temperature_min, precipitation_sum, precipitation_probability_max, wind_gusts_max, uv_index_max, sunrise, sunset)
  VALUES (@location, @validDate, @tMax, @tMin, @precip, @prob, @gusts, @uv, @sunrise, @sunset)
`)

const insertForecastHour = db.prepare(`
  INSERT OR REPLACE INTO forecast_hours (location, valid_at, temperature, precipitation_probability)
  VALUES (@location, @validAt, @temperature, @probability)
`)

const seedForecast = db.transaction(() => {
  for (const [cityIndex, location] of WEATHER_CITIES.entries()) {
    for (let day = 0; day <= 3; day += 1) {
      const validDate = dayDate(day)
      insertForecastDay.run({
        location,
        validDate,
        tMax: 8 + cityIndex - day,
        tMin: 1 + cityIndex - day,
        precip: day === 1 ? 2.5 : 0,
        prob: day === 1 ? 70 : 10,
        gusts: 12 + cityIndex,
        uv: 2,
        sunrise: '09:00',
        sunset: '17:00',
      })
      for (let hour = 0; hour < 24; hour += 1) {
        insertForecastHour.run({
          location,
          validAt: `${validDate}T${String(hour).padStart(2, '0')}:00:00Z`,
          temperature: 4 + cityIndex + Math.sin(hour / 4) * 3,
          probability: hour % 6 === 0 ? 60 : 5,
        })
      }
    }
  }
})

// ---------- Исторические вехи: константы начал рядов корпуса (corpus.ts) ----------

const seedHistory = db.transaction(() => {
  const insertQuakeOld = db.prepare(`
    INSERT OR REPLACE INTO quake_events (id, mag, place, time, updated, tsunami, sig, url, depth, latitude, longitude)
    VALUES (@id, @mag, @place, @time, @updated, 0, @sig, @url, @depth, @latitude, @longitude)
  `)
  // geo. — каталог с 2000-01-01.
  for (let year = 2000; year <= 2019; year += 1) {
    insertQuakeOld.run({
      id: `ci-historic-quake-${year}`,
      mag: 5,
      place: 'Historic region',
      time: `${year}-06-15T00:00:00Z`,
      updated: nowIso,
      sig: 500,
      url: `https://example.com/historic/${year}`,
      depth: 12,
      latitude: 0,
      longitude: 0,
    })
  }
  // macro. — ряды с 1990 года.
  for (let year = 1990; year <= 2022; year += 1) {
    insertMacro.run({
      indicator: 'SP.POP.TOTL',
      countryCode: 'USA',
      year,
      value: 250_000_000 + year * 400_000,
    })
  }
  // energy. — интервалы с 2018-12-31.
  for (let year = 2018; year <= 2025; year += 1) {
    insertCarbon.run({
      from: `${year}-01-01T00:00:00Z`,
      to: `${year}-01-01T00:30:00Z`,
      forecast: null,
      actual: 200,
      indexName: 'ci',
    })
  }
  // eurostat. — периоды с 2015-12-31.
  for (let year = 2015; year <= 2024; year += 1) {
    insertEurostat.run({
      series: 'inflation',
      geo: 'DEU',
      time: `${year}-12-31`,
      value: 1 + (year % 5),
    })
  }
  // owid. — ряды с 1900 года.
  const insertOwid = db.prepare(`
    INSERT OR REPLACE INTO owid_values (indicator, country_code, year, value)
    VALUES (@indicator, @countryCode, @year, @value)
  `)
  for (const year of [1900, 1950, 1980, 2000]) {
    insertOwid.run({
      indicator: 'renewables_share',
      countryCode: 'DEU',
      year,
      value: 5 + (year % 10),
    })
  }
  // holidays. — календари с 2020 года.
  for (let year = 2020; year <= 2025; year += 1) {
    for (const countryCode of ['BLR', 'POL', 'SE', 'DEU', 'FIN']) {
      insertHoliday.run({
        countryCode,
        date: `${year}-01-01`,
        name: `New Year's Day ${year}`,
        localName: null,
        types: 'public',
      })
    }
  }
  // weather. — архив с 2010-01-01; air. — с 2020-01-01 (как константы корпуса).
  const insertWeatherOld = db.prepare(`
    INSERT OR REPLACE INTO weather_observations
      (location, observed_at, temperature, humidity, precipitation, wind_speed, weather_code)
    VALUES (@location, @observedAt, @temperature, @humidity, @precipitation, @windSpeed, @code)
  `)
  for (const location of WEATHER_CITIES) {
    for (let year = 2010; year <= 2025; year += 1) {
      insertWeatherOld.run({
        location,
        observedAt: `${year}-01-01T12:00:00Z`,
        temperature: 2,
        humidity: 80,
        precipitation: 0,
        windSpeed: 3,
        code: 3,
      })
    }
  }
  for (const location of AIR_CITIES) {
    for (let year = 2020; year <= 2025; year += 1) {
      insertAir.run({
        location,
        observedAt: `${year}-01-01T12:00:00Z`,
        pm10: 15,
        pm25: 9,
        aqi: 30,
      })
    }
  }
})

// ---------- Прогон ----------

const run = db.transaction(() => {
  seedWeather()
  seedFx()
  seedAir()
  seedHn()
  seedWiki()
  seedWikiTop()
  seedQuakes()
  seedCarbon()
  seedSpace()
  seedHolidays()
  seedMacro()
  seedEurostat()
  seedOslo()
  seedForecast()
  seedHistory()
})

const seeded = run()
// Самопроверка: архивные ряды не заглядывают в завтра — иначе тесты «периода
// нет в данных» меняют исход в зависимости от времени прогона сида.
const maxFx = (db.prepare('SELECT max(date) AS d FROM fx_rates').get() as { d: string }).d
if (maxFx > dayDate(0)) {
  console.error(`[seed] отказ: курс датирован ${maxFx} — позже сегодняшнего ${dayDate(0)}`)
  process.exit(1)
}
const tables = [
  'weather_observations',
  'fx_rates',
  'air_observations',
  'hn_stories',
  'wiki_pageviews',
  'quake_events',
  'carbon_intervals',
  'holiday_days',
  'macro_values',
  'oslo_station_status',
]
for (const table of tables) {
  const row = db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }
  console.log(`[seed] ${table}: ${row.c}`)
}
console.log(seeded === undefined ? '[seed] готово' : '[seed] готово')
