/**
 * Пилотная база BI из интернета: OWID energy-data (CC BY 4.0) + метаданные
 * регионов/дохода World Bank (CC BY 4.0) → SQLite `owid-energy.sqlite` и
 * JSON-реестр metrics-as-code `registry.json` рядом.
 *
 * Запуск: `pnpm bi:pilot` (в PowerShell/Windows корпоративный TLS:
 * `NODE_OPTIONS=--use-system-ca`). Каталог: apps/server/data/bi-pilot или
 * BI_PILOT_DIR. Данные не коммитятся; скрипт можно повторять.
 */

import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const outDir = resolve(process.env.BI_PILOT_DIR ?? resolve(repoRoot, 'apps/server/data/bi-pilot'))
const require = createRequire(new URL('../apps/server/package.json', import.meta.url))
const Database = require('better-sqlite3')

const OWID_URL = 'https://raw.githubusercontent.com/owid/energy-data/master/owid-energy-data.csv'
const WB_URL = 'https://api.worldbank.org/v2/country?format=json&per_page=400'
const FROM_YEAR = 2000
const TO_YEAR = 2024

/** Выбранные экономики: ISO3 → русское название. */
const COUNTRIES = [
  ['POL', 'Польша'],
  ['DEU', 'Германия'],
  ['FRA', 'Франция'],
  ['GBR', 'Великобритания'],
  ['ITA', 'Италия'],
  ['ESP', 'Испания'],
  ['NLD', 'Нидерланды'],
  ['SWE', 'Швеция'],
  ['NOR', 'Норвегия'],
  ['DNK', 'Дания'],
  ['FIN', 'Финляндия'],
  ['CZE', 'Чехия'],
  ['SVK', 'Словакия'],
  ['UKR', 'Украина'],
  ['BLR', 'Беларусь'],
  ['TUR', 'Турция'],
  ['USA', 'США'],
  ['CAN', 'Канада'],
  ['MEX', 'Мексика'],
  ['BRA', 'Бразилия'],
  ['ARG', 'Аргентина'],
  ['CHN', 'Китай'],
  ['IND', 'Индия'],
  ['JPN', 'Япония'],
  ['KOR', 'Южная Корея'],
  ['AUS', 'Австралия'],
  ['ZAF', 'ЮАР'],
  ['SAU', 'Саудовская Аравия'],
  ['IDN', 'Индонезия'],
]

const REGION_RU = {
  'Europe & Central Asia': [
    'europe',
    'Европа и Центральная Азия',
    ['европа', 'европе', 'центральная азия'],
  ],
  'North America': ['north-america', 'Северная Америка', ['северная америка', 'америка']],
  'Latin America & Caribbean': [
    'latin-america',
    'Латинская Америка и Карибы',
    ['латинская америка', 'карибы'],
  ],
  'East Asia & Pacific': [
    'east-asia',
    'Восточная Азия и Тихий океан',
    ['восточная азия', 'тихий океан'],
  ],
  'South Asia': ['south-asia', 'Южная Азия', ['южная азия']],
  'Middle East, North Africa, Afghanistan & Pakistan': [
    'middle-east',
    'Ближний Восток и Северная Африка',
    ['ближний восток', 'северная африка'],
  ],
  'Sub-Saharan Africa': ['sub-saharan', 'Африка южнее Сахары', ['африка', 'сахара']],
}

const INCOME_RU = {
  'High income': ['high', 'Высокий доход', ['высокий доход', 'высокодоходные']],
  'Upper middle income': ['upper-middle', 'Доход выше среднего', ['выше среднего']],
  'Lower middle income': ['lower-middle', 'Доход ниже среднего', ['ниже среднего']],
  'Low income': ['low', 'Низкий доход', ['низкий доход']],
}

/** Простой CSV-парсер OWID (запятые, кавычки, переводы строк в полях). */
function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          quoted = false
        }
      } else {
        field += ch
      }
      continue
    }
    if (ch === '"') {
      quoted = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (ch !== '\r') {
      field += ch
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

function toNumber(value) {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'PythiaBI/0.1 (open-data pilot; OWID + World Bank)' },
  })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} для ${new URL(url).host}`)
  }
  return res.text()
}

async function main() {
  console.log('[bi:pilot] загрузка World Bank metadata…')
  const wbText = await fetchText(WB_URL)
  const wbJson = JSON.parse(wbText)
  const wbRows = Array.isArray(wbJson) && Array.isArray(wbJson[1]) ? wbJson[1] : []
  const metaByIso = new Map()
  for (const row of wbRows) {
    if (row?.id == null || row?.region?.value == null) continue
    const regionValue = String(row.region.value).trim()
    const incomeValue = row.incomeLevel?.value == null ? null : String(row.incomeLevel.value).trim()
    if (regionValue === 'Aggregates') continue
    metaByIso.set(String(row.id).toUpperCase(), {
      region: regionValue,
      income: incomeValue,
    })
  }

  console.log('[bi:pilot] загрузка OWID energy-data…')
  const csvText = await fetchText(OWID_URL)
  const rows = parseCsv(csvText)
  const header = rows[0] ?? []
  const col = Object.fromEntries(header.map((name, index) => [name, index]))
  const names = new Map(COUNTRIES)
  const needed = [
    'country',
    'year',
    'iso_code',
    'gdp',
    'population',
    'electricity_demand',
    'electricity_generation',
    'carbon_intensity_elec',
    'renewables_share_elec',
    'wind_share_elec',
    'solar_share_elec',
    'gas_share_elec',
    'nuclear_share_elec',
    'energy_per_capita',
    'primary_energy_consumption',
  ]
  for (const name of needed) {
    if (!(name in col)) throw new Error(`в OWID нет колонки ${name}`)
  }

  const records = []
  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r]
    if (row == null || row.length < header.length) continue
    const iso = String(row[col.iso_code] ?? '').toUpperCase()
    if (!names.has(iso)) continue
    const year = Number(row[col.year])
    if (!Number.isInteger(year) || year < FROM_YEAR || year > TO_YEAR) continue
    const meta = metaByIso.get(iso)
    const region = meta?.region != null ? REGION_RU[meta.region] : null
    const income = meta?.income != null ? INCOME_RU[meta.income] : null
    if (region == null || income == null) {
      throw new Error(`нет метаданных World Bank для ${iso}`)
    }
    const gdp = toNumber(row[col.gdp])
    const population = toNumber(row[col.population])
    const gdpPerCapita =
      gdp != null && population != null && population > 0 ? gdp / population : null
    records.push({
      country_code: iso.toLowerCase(),
      country: names.get(iso),
      region: region[0],
      income: income[0],
      year_date: `${year}-12-31`,
      year,
      gdp,
      gdp_bln: gdp == null ? null : gdp / 1e9,
      population,
      population_mln: population == null ? null : population / 1e6,
      gdp_per_capita: gdpPerCapita,
      electricity_demand: toNumber(row[col.electricity_demand]),
      electricity_generation: toNumber(row[col.electricity_generation]),
      carbon_intensity_elec: toNumber(row[col.carbon_intensity_elec]),
      renewables_share_elec: toNumber(row[col.renewables_share_elec]),
      wind_share_elec: toNumber(row[col.wind_share_elec]),
      solar_share_elec: toNumber(row[col.solar_share_elec]),
      gas_share_elec: toNumber(row[col.gas_share_elec]),
      nuclear_share_elec: toNumber(row[col.nuclear_share_elec]),
      energy_per_capita: toNumber(row[col.energy_per_capita]),
      primary_energy_consumption: toNumber(row[col.primary_energy_consumption]),
    })
  }
  if (records.length === 180) throw new Error('подозрительно мало строк OWID')
  records.sort((a, b) => a.country_code.localeCompare(b.country_code) || a.year - b.year)

  mkdirSync(outDir, { recursive: true })
  const dbPath = resolve(outDir, 'owid-energy.sqlite')
  const tmpDb = `${dbPath}.tmp-${process.pid}`
  rmSync(tmpDb, { force: true })
  const db = new Database(tmpDb)
  try {
    db.exec(`
      CREATE TABLE energy (
        country_code            TEXT NOT NULL,
        country                 TEXT NOT NULL,
        region                  TEXT NOT NULL,
        income                  TEXT NOT NULL,
        year_date               TEXT NOT NULL,
        year                    INTEGER NOT NULL,
        gdp                     REAL,
        gdp_bln                 REAL,
        population              REAL,
        population_mln          REAL,
        gdp_per_capita          REAL,
        electricity_demand      REAL,
        electricity_generation  REAL,
        carbon_intensity_elec   REAL,
        renewables_share_elec   REAL,
        wind_share_elec         REAL,
        solar_share_elec        REAL,
        gas_share_elec          REAL,
        nuclear_share_elec      REAL,
        energy_per_capita       REAL,
        primary_energy_consumption REAL,
        PRIMARY KEY (country_code, year)
      );
      CREATE INDEX idx_bi_pilot_energy_date ON energy (year_date);
      CREATE INDEX idx_bi_pilot_energy_region ON energy (region, year_date);
      CREATE INDEX idx_bi_pilot_energy_income ON energy (income, year_date);
    `)
    const insert = db.prepare(`
      INSERT INTO energy (
        country_code, country, region, income, year_date, year, gdp, gdp_bln,
        population, population_mln, gdp_per_capita, electricity_demand,
        electricity_generation, carbon_intensity_elec, renewables_share_elec,
        wind_share_elec, solar_share_elec, gas_share_elec, nuclear_share_elec,
        energy_per_capita, primary_energy_consumption
      ) VALUES (
        @country_code, @country, @region, @income, @year_date, @year, @gdp, @gdp_bln,
        @population, @population_mln, @gdp_per_capita, @electricity_demand,
        @electricity_generation, @carbon_intensity_elec, @renewables_share_elec,
        @wind_share_elec, @solar_share_elec, @gas_share_elec, @nuclear_share_elec,
        @energy_per_capita, @primary_energy_consumption
      )
    `)
    const write = db.transaction((list) => {
      for (const row of list) insert.run(row)
    })
    write(records)
  } finally {
    db.close()
  }
  renameSync(tmpDb, dbPath)

  const countryValues = COUNTRIES.map(([iso, label]) => ({
    value: iso.toLowerCase(),
    label,
    synonyms: [label.toLowerCase()],
  }))
  const regionValues = Object.values(REGION_RU).map(([value, label, synonyms]) => ({
    value,
    label,
    synonyms,
  }))
  const incomeValues = Object.values(INCOME_RU).map(([value, label, synonyms]) => ({
    value,
    label,
    synonyms,
  }))
  const dims = ['country', 'region', 'income']
  const defaultPeriod = { kind: 'year', year: 2024 }
  const metric = (id, label, description, unit, synonyms, agg, goal) => ({
    id,
    label,
    description,
    owner: 'Аналитика OWID / World Bank',
    source: 'energy',
    unit,
    synonyms,
    aggregate: agg,
    ...(goal == null ? {} : { goal }),
    defaultPeriod,
    dimensions: dims,
    version: 1,
  })
  const ratioMetric = (id, label, description, unit, synonyms, numerator, denominator, goal) => ({
    id,
    label,
    description,
    owner: 'Аналитика OWID / World Bank',
    source: 'energy',
    unit,
    synonyms,
    ratio: { numerator, denominator },
    ...(goal == null ? {} : { goal }),
    defaultPeriod,
    dimensions: dims,
    version: 1,
  })
  const registry = {
    version: 1,
    name: 'Мировая энергетика и экономика',
    description:
      'Пилотная база BI из интернета: OWID energy-data (CC BY 4.0) и метаданные стран World Bank (CC BY 4.0), 28 экономик, 2000–2024. Цели показателей — конфигурация реестра, а не данные.',
    sources: [
      {
        id: 'energy',
        label: 'OWID · энергетика и экономика',
        kind: 'sqlite',
        path: 'owid-energy.sqlite',
        table: 'energy',
        timeColumn: 'year_date',
        freshness: 'статический срез OWID на 17.12.2026; обновляется скриптом pnpm bi:pilot',
        columnLabels: {
          country_code: 'Код страны',
          country: 'Страна',
          region: 'Регион',
          income: 'Уровень дохода',
          year_date: 'Дата (конец года)',
          year: 'Год',
          gdp: 'ВВП, $',
          gdp_bln: 'ВВП, млрд $',
          population: 'Население, чел.',
          population_mln: 'Население, млн',
          gdp_per_capita: 'ВВП на душу, $',
          electricity_demand: 'Спрос на электричество, ТВт·ч',
          electricity_generation: 'Генерация, ТВт·ч',
          carbon_intensity_elec: 'Углеродоёмкость, г CO₂/кВт·ч',
          renewables_share_elec: 'Доля ВИЭ, %',
          wind_share_elec: 'Доля ветра, %',
          solar_share_elec: 'Доля солнца, %',
          gas_share_elec: 'Доля газа, %',
          nuclear_share_elec: 'Доля атома, %',
          energy_per_capita: 'Энергия на человека, кВт·ч',
          primary_energy_consumption: 'Первичное потребление, ТВт·ч',
        },
        columns: {
          country_code: 'text',
          country: 'text',
          region: 'text',
          income: 'text',
          year_date: 'date',
          year: 'integer',
          gdp: 'real',
          gdp_bln: 'real',
          population: 'real',
          population_mln: 'real',
          gdp_per_capita: 'real',
          electricity_demand: 'real',
          electricity_generation: 'real',
          carbon_intensity_elec: 'real',
          renewables_share_elec: 'real',
          wind_share_elec: 'real',
          solar_share_elec: 'real',
          gas_share_elec: 'real',
          nuclear_share_elec: 'real',
          energy_per_capita: 'real',
          primary_energy_consumption: 'real',
        },
      },
    ],
    dimensions: [
      {
        id: 'country',
        source: 'energy',
        label: 'Страна',
        column: 'country_code',
        synonyms: ['страна', 'страны', 'стране', 'странах', 'страну', 'государство'],
        values: countryValues,
      },
      {
        id: 'region',
        source: 'energy',
        label: 'Регион',
        column: 'region',
        synonyms: ['регион', 'регионы', 'региона', 'регионах', 'часть света'],
        values: regionValues,
      },
      {
        id: 'income',
        source: 'energy',
        label: 'Уровень дохода',
        column: 'income',
        synonyms: ['доход', 'уровень дохода', 'группа дохода', 'дохода'],
        values: incomeValues,
      },
    ],
    metrics: [
      metric(
        'energy.gdp',
        'ВВП',
        'Валовой внутренний продукт страны в миллиардах долларов',
        'млрд $',
        ['ввп', 'экономика', 'валовой продукт'],
        { op: 'sum', column: 'gdp_bln' },
      ),
      metric(
        'energy.population',
        'Население',
        'Численность населения страны в миллионах человек',
        'млн чел.',
        ['население', 'жители', 'численность населения', 'населения'],
        { op: 'sum', column: 'population_mln' },
      ),
      ratioMetric(
        'energy.gdp_per_capita',
        'ВВП на душу',
        'ВВП на одного жителя в долларах',
        '$',
        [
          'ввп на душу',
          'ввп на душу населения',
          'доход на человека',
          'подушевой ввп',
          'населения',
          'на душу населения',
        ],
        { op: 'sum', column: 'gdp' },
        { op: 'sum', column: 'population' },
      ),
      metric(
        'energy.demand',
        'Спрос на электричество',
        'Потребление электроэнергии в тераватт-часах',
        'ТВт·ч',
        [
          'спрос на электричество',
          'потребление электричества',
          'спрос на электроэнергию',
          'электроэнергия',
        ],
        { op: 'sum', column: 'electricity_demand' },
      ),
      metric(
        'energy.generation',
        'Генерация электричества',
        'Производство электроэнергии в тераватт-часах',
        'ТВт·ч',
        ['генерация электричества', 'генерация', 'производство электричества', 'выработка'],
        { op: 'sum', column: 'electricity_generation' },
      ),
      metric(
        'energy.carbon',
        'Углеродоёмкость электричества',
        'Средняя углеродоёмкость выработки электроэнергии, г CO₂ на кВт·ч',
        'г CO₂/кВт·ч',
        ['углеродоемкость', 'углеродоёмкость', 'углеродный след', 'выбросы'],
        { op: 'avg', column: 'carbon_intensity_elec' },
        { target: 100, direction: 'down' },
      ),
      metric(
        'energy.renewables',
        'Доля ВИЭ в электричестве',
        'Средняя доля возобновляемых источников в генерации электричества, %',
        '%',
        ['доля виэ', 'виэ', 'возобновляемая энергетика', 'возобновляемые источники'],
        { op: 'avg', column: 'renewables_share_elec' },
        { target: 50, direction: 'up' },
      ),
      metric(
        'energy.wind',
        'Доля ветра',
        'Средняя доля ветровой генерации в электричестве, %',
        '%',
        ['доля ветра', 'ветер', 'ветроэнергетика', 'ветряная'],
        { op: 'avg', column: 'wind_share_elec' },
      ),
      metric(
        'energy.solar',
        'Доля солнца',
        'Средняя доля солнечной генерации в электричестве, %',
        '%',
        ['доля солнца', 'солнечная энергетика', 'солнце', 'солнечная'],
        { op: 'avg', column: 'solar_share_elec' },
      ),
      metric(
        'energy.gas',
        'Доля газа',
        'Средняя доля газовой генерации в электричестве, %',
        '%',
        ['доля газа', 'газ', 'газовая генерация'],
        { op: 'avg', column: 'gas_share_elec' },
      ),
      metric(
        'energy.nuclear',
        'Доля атома',
        'Средняя доля атомной генерации в электричестве, %',
        '%',
        ['доля атома', 'атом', 'атомная энергетика', 'ядерная'],
        { op: 'avg', column: 'nuclear_share_elec' },
      ),
      metric(
        'energy.per_capita',
        'Энергия на человека',
        'Потребление первичной энергии на одного жителя, кВт·ч',
        'кВт·ч',
        ['энергия на человека', 'энергопотребление', 'энергия на душу'],
        { op: 'avg', column: 'energy_per_capita' },
      ),
      metric(
        'energy.primary',
        'Первичное потребление энергии',
        'Суммарное потребление первичной энергии, ТВт·ч',
        'ТВт·ч',
        ['первичное потребление', 'потребление энергии', 'энергопотребление стран'],
        { op: 'sum', column: 'primary_energy_consumption' },
      ),
    ],
  }
  // ВВП OWID обновляется с лагом: последний общий год для ВВП и ВВП на душу — 2022.
  for (const entry of registry.metrics) {
    if (entry.id === 'energy.gdp' || entry.id === 'energy.gdp_per_capita') {
      entry.defaultPeriod = { kind: 'year', year: 2022 }
    }
  }
  writeFileSync(resolve(outDir, 'registry.json'), `${JSON.stringify(registry, null, 2)}\n`, 'utf8')
  console.log(
    `[bi:pilot] готово: строк ${records.length}, ${COUNTRIES.length} стран, ${FROM_YEAR}–${TO_YEAR} → ${dbPath}`,
  )
  console.log(`[bi:pilot] реестр: ${resolve(outDir, 'registry.json')}`)
}

main().catch((error) => {
  console.error(`[bi:pilot] ошибка: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
