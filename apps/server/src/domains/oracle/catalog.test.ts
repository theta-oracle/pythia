import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { getDb } from '../../db.js'
import { ENTITY_VALUES, metricCatalog } from './catalog.js'
import { answerFrame } from './engine.js'
import { formatRate } from './format.js'

/** 55 показателей: 49 прежних + спорт, новости и политика (ADR-015 вживую). */
const EXPECTED_IDS = [
  'weather.temperature',
  'weather.wind',
  'weather.precipitation',
  'air.aqi',
  'air.pm25',
  'air.pm10',
  'hn.stories',
  'hn.points',
  'hn.comments',
  'wiki.views',
  'geo.quakes',
  'geo.magnitude',
  'geo.nearest',
  'energy.intensity',
  'energy.intensity_forecast',
  'energy.fuel_share',
  'fx.rate',
  'forecast.temperature_max',
  'forecast.temperature_min',
  'forecast.temperature',
  'forecast.precipitation_probability',
  'forecast.precipitation_sum',
  'forecast.wind_gusts',
  'forecast.uv_index',
  'forecast.sunrise',
  'forecast.sunset',
  'macro.population',
  'macro.gdp',
  'macro.gdp_per_capita',
  'macro.life_expectancy',
  'macro.co2_emissions',
  'macro.inflation',
  'space.kp_index',
  'space.solar_wind_speed',
  'space.sunspots',
  'holidays.count',
  'holidays.next',
  'owid.renewables_share',
  'owid.nuclear_share',
  'owid.internet_users',
  'eurostat.inflation',
  'eurostat.unemployment',
  'eurostat.gdp_growth',
  'eurostat.electricity_price',
  'oslo.bikes_available',
  'oslo.docks_free',
  'sport.matches',
  'sport.goals',
  'sport.conceded',
  'news.stories',
  'politics.petitions',
  'politics.signatures',
  'pypi.downloads',
  'marine.wave_height',
  'marine.wave_period',
  'marine.sea_temperature',
  'climate.temperature',
  'climate.temperature_max',
  'climate.precipitation',
  'meta.records',
  'meta.insights',
  'meta.last_run',
]

/** Новые источники G2: решатель узнаёт их показатели по about — описания обязаны быть различимы. */
const NEW_PREFIXES = ['forecast.', 'macro.', 'space.']

const STOP_WORDS = new Set([
  'и',
  'в',
  'во',
  'не',
  'ни',
  'на',
  'по',
  'за',
  'из',
  'от',
  'до',
  'для',
  'при',
  'ли',
  'как',
  'что',
  'с',
  'к',
  'у',
  'о',
  'об',
  'а',
  'но',
  'или',
  'же',
  'бы',
  'то',
  'э',
])

/** Содержательные слова описания: токены от трёх букв, без служебных. */
function aboutWords(about: string): Set<string> {
  return new Set(
    about
      .toLowerCase()
      .split(/[^a-zа-яё0-9]+/)
      .filter((word) => word.length >= 3 && !STOP_WORDS.has(word)),
  )
}

describe('каталог показателей оракула', () => {
  it('каталог собран: ровно 62 показателя и все идентификаторы из задания', () => {
    expect(metricCatalog).toHaveLength(62)
    expect([...metricCatalog].map((descriptor) => descriptor.id).sort()).toEqual(
      [...EXPECTED_IDS].sort(),
    )
  })

  it('идентификаторы уникальны', () => {
    const ids = metricCatalog.map((descriptor) => descriptor.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('supports непустые и без повторов', () => {
    for (const descriptor of metricCatalog) {
      expect(descriptor.supports.length, descriptor.id).toBeGreaterThan(0)
      expect(new Set(descriptor.supports).size, descriptor.id).toBe(descriptor.supports.length)
    }
  })

  it('счётные показатели без avg; норма только у температуры; best_time только у энергии', () => {
    const byId = new Map(metricCatalog.map((descriptor) => [descriptor.id, descriptor]))
    for (const id of ['hn.stories', 'geo.quakes', 'meta.records', 'meta.insights']) {
      expect(byId.get(id)?.supports).not.toContain('avg')
    }
    for (const descriptor of metricCatalog) {
      expect(descriptor.supports.includes('vs_normal'), descriptor.id).toBe(
        descriptor.id === 'weather.temperature',
      )
      expect(descriptor.supports.includes('best_time'), descriptor.id).toBe(
        descriptor.id === 'energy.intensity' || descriptor.id === 'energy.intensity_forecast',
      )
      expect(descriptor.supports.includes('compare'), descriptor.id).toBe(
        descriptor.id === 'energy.fuel_share' ||
          descriptor.id === 'fx.rate' ||
          descriptor.id === 'meta.records' ||
          descriptor.id === 'pypi.downloads' ||
          descriptor.id.startsWith('macro.') ||
          descriptor.id.startsWith('eurostat.'),
      )
    }
    expect(byId.get('weather.temperature')?.change).toBe('absolute')
    expect(byId.get('weather.temperature')?.normal).toBeTypeOf('function')
    // Выше — грязнее: углеродоёмкость растёт ко вреду. Прежнее 'lower'
    // переворачивало полярность («самое чистое» — максимум, ров 3).
    expect(byId.get('energy.intensity')?.worse).toBe('higher')
    expect(byId.get('energy.intensity_forecast')?.worse).toBe('higher')
    expect(byId.get('weather.temperature')?.worse).toBeNull()
  })

  it('ENTITY_VALUES заполнены для всех видов, кроме topic', () => {
    for (const [kind, values] of Object.entries(ENTITY_VALUES)) {
      if (kind === 'topic') {
        expect(values, kind).toHaveLength(0)
        continue
      }
      expect(values.length, kind).toBeGreaterThan(0)
      for (const value of values) {
        expect(value.value.length, `${kind}:${value.value}`).toBeGreaterThan(0)
        expect(value.label.length, `${kind}:${value.value}`).toBeGreaterThan(0)
      }
    }
  })

  it('каждый вид сущности каталога объявлен в схеме GraphQL (урок 16.12: TEAM ронял oracleCatalog)', () => {
    const schema = readFileSync(new URL('./schema.ts', import.meta.url), 'utf8')
    const enumStart = schema.indexOf('enum OracleEntityKind')
    const enumBody = schema.slice(enumStart, schema.indexOf('}', enumStart))
    for (const descriptor of metricCatalog) {
      if (descriptor.entityKind == null) {
        continue
      }
      const kind = descriptor.entityKind.toUpperCase()
      expect(enumBody, `вид ${kind} отсутствует в enum OracleEntityKind`).toContain(kind)
    }
    for (const kind of Object.keys(ENTITY_VALUES)) {
      expect(enumBody, `вид ${kind.toUpperCase()} отсутствует в enum OracleEntityKind`).toContain(
        kind.toUpperCase(),
      )
    }
  })

  it('источник показателя существует в реестре источников (meta — псевдоисточник core)', () => {
    const db = getDb()
    const registered = new Set(
      (db.prepare('SELECT id FROM sources').all() as Array<{ id: string }>).map((row) => row.id),
    )
    for (const descriptor of metricCatalog) {
      if (descriptor.sourceId === 'meta') {
        expect(descriptor.id.startsWith('meta.'), descriptor.id).toBe(true)
        continue
      }
      expect(registered.has(descriptor.sourceId), `${descriptor.id} → ${descriptor.sourceId}`).toBe(
        true,
      )
    }
  })

  it('у рядов и записей описаны таблицы и колонки, у defaultPeriod — вид', () => {
    for (const descriptor of metricCatalog) {
      expect(descriptor.defaultPeriod.kind.length, descriptor.id).toBeGreaterThan(0)
      if (descriptor.custom != null) {
        continue
      }
      const needsSeries = descriptor.supports.some((aggregate) =>
        ['last', 'avg', 'max', 'min', 'count', 'sum', 'change', 'vs_normal', 'best_time'].includes(
          aggregate,
        ),
      )
      expect(descriptor.series != null || descriptor.records != null, descriptor.id).toBe(true)
      if (needsSeries) {
        expect(descriptor.series, descriptor.id).not.toBeNull()
        expect(descriptor.series?.table.length, descriptor.id).toBeGreaterThan(0)
        expect(descriptor.series?.value.length, descriptor.id).toBeGreaterThan(0)
      }
    }
  })

  it('у каждого описателя задано действие по умолчанию из его supports (дефект 10)', () => {
    for (const descriptor of metricCatalog) {
      expect(descriptor.defaultAggregate.length, descriptor.id).toBeGreaterThan(0)
      expect(
        descriptor.supports.includes(descriptor.defaultAggregate),
        `${descriptor.id}: ${descriptor.defaultAggregate}`,
      ).toBe(true)
    }
  })

  it('custom отвечает на любой агрегат, включая last (дефект 10)', async () => {
    const answer = await answerFrame({
      metric: 'meta.records',
      aggregate: 'last',
      period: { kind: 'now' },
      entities: {},
      mode: 'value',
      direction: null,
    })
    expect(answer.status).toBe('answer')
    expect(answer.reason).toBeUndefined()
    expect(answer.value.length).toBeGreaterThan(0)
  })

  it('last за «сейчас» — без «за всё время» (дефект 11)', async () => {
    const answer = await answerFrame({
      metric: 'weather.temperature',
      aggregate: 'last',
      period: { kind: 'now' },
      entities: { location: ['minsk'] },
      mode: 'value',
      direction: null,
    })
    expect(answer.status).toBe('answer')
    expect(answer.detail).not.toContain('за всё время')
    expect(answer.detail).toContain('последнее наблюдение')
  })

  it('одна валюта — «валюта к евро»: 1/котировка из таблицы (дефект 5)', async () => {
    const db = getDb()
    const row = db
      .prepare(
        "SELECT rate FROM fx_rates WHERE currency = 'USD' AND rate IS NOT NULL ORDER BY date DESC LIMIT 1",
      )
      .get() as { rate: number }
    const answer = await answerFrame({
      metric: 'fx.rate',
      aggregate: 'last',
      period: { kind: 'lastDays', days: 7 },
      entities: { currency: ['USD'] },
      mode: 'value',
      direction: null,
    })
    expect(answer.status).toBe('answer')
    expect(answer.detail).toContain('доллар США → евро')
    const parsed = Number(answer.value.replaceAll(/\s/g, '').replace(',', '.'))
    expect(parsed).toBeCloseTo(1 / row.rate, 4)
  })

  it('тема фильтрует ленту: с темой не больше, чем без неё (дефект 6)', async () => {
    const count = async (topic?: string[]): Promise<number> => {
      const answer = await answerFrame({
        metric: 'hn.stories',
        aggregate: 'count',
        period: { kind: 'lastDays', days: 7 },
        entities: topic == null ? {} : { topic },
        mode: 'value',
        direction: null,
      })
      expect(answer.status).toBe('answer')
      return Number(answer.value.replaceAll(/\s/g, ''))
    }
    const total = await count(undefined)
    const withTopic = await count(['rust'])
    expect(withTopic).toBeLessThanOrEqual(total)
    const nonsense = await count(['zzqqxx'])
    expect(nonsense).toBe(0)
  })

  it('чужая сущность в рамке — честный unknown (дефект 6)', async () => {
    const answer = await answerFrame({
      metric: 'fx.rate',
      aggregate: 'last',
      period: { kind: 'lastDays', days: 7 },
      entities: { location: ['minsk'] },
      mode: 'value',
      direction: null,
    })
    expect(answer.status).toBe('unknown')
    expect(answer.reason).toContain('не учитывает')
  })

  it('окно до начала покрытия — честный unknown со свежестью источника (дефект 9)', async () => {
    const answer = await answerFrame({
      metric: 'weather.temperature',
      aggregate: 'avg',
      period: { kind: 'lastDays', days: 9000 },
      entities: { location: ['minsk'] },
      mode: 'value',
      direction: null,
    })
    // архив погоды начинается с 2010 года: окно длиннее 24 лет целиком до
    // первой строки — редкое окно (часть покрыта); честность проверяем на пустом окне
    expect(answer.status).toBe('unknown')
    expect(answer.reason).toContain('данных нет')
    // причина называет границу данных источника — «данные источника заканчиваются …»
    // (разрежённое окно) или «данные заканчиваются …» (окно целиком за покрытием)
    expect(answer.reason).toMatch(/данные (источника )?заканчиваются/)
  })

  it('окно до начала покрытия и для max ветра — unknown (правило для всех агрегатов)', async () => {
    const answer = await answerFrame({
      metric: 'weather.wind',
      aggregate: 'max',
      period: { kind: 'lastDays', days: 9000 },
      entities: { location: ['minsk'] },
      mode: 'value',
      direction: null,
    })
    expect(answer.status).toBe('unknown')
    expect(answer.reason).toContain('данных нет')
  })

  it('change франка — по котировкам CHF, знак по стоимости франка (пункт 1)', async () => {
    const db = getDb()
    const quoteAt = (from: string, to: string): number => {
      const row = db
        .prepare(
          "SELECT rate FROM fx_rates WHERE currency = 'CHF' AND rate IS NOT NULL AND date >= ? AND date <= ? ORDER BY date DESC LIMIT 1",
        )
        .get(from, to) as { rate: number }
      return row.rate
    }
    const nowIso = new Date().toISOString()
    const day = (offset: number): string =>
      new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10)
    // те же границы, что у рамки lastDays 30 и её предыдущего окна
    const rNow = quoteAt(day(29), nowIso.slice(0, 10))
    const rPrev = quoteAt(day(59), day(30))
    const answer = await answerFrame({
      metric: 'fx.rate',
      aggregate: 'change',
      period: { kind: 'lastDays', days: 30 },
      entities: { currency: ['CHF'] },
      mode: 'value',
      direction: null,
    })
    expect(answer.status).toBe('answer')
    // формат курса — общий formatRate (до 4 знаков без лишних нулей): на
    // «ровном» курсе (0,94) фиксированный toFixed(4) давал лишние нули
    expect(answer.detail).toContain(formatRate(rNow))
    expect(answer.detail).toContain(formatRate(rPrev))
    const expected = (rPrev / rNow - 1) * 100
    const parsed = Number(
      answer.value.replaceAll(/[\s\u2212%]/g, (m) => (m === '\u2212' ? '-' : '')).replace(',', '.'),
    )
    expect(parsed).toBeCloseTo(expected, 1)
    // Заметное движение (< 0,05 %) даёт слово направления; около нуля
    // (ставки совпали) — «без заметных изменений».
    if (Math.abs(expected) < 0.05) {
      expect(answer.detail).toContain('без заметных изменений')
    } else {
      expect(answer.detail).toContain(expected > 0 ? 'подорожал' : 'подешевел')
    }
    expect(answer.detail).toContain('евро стоил')
  })

  it('rank: главное значение — имя сущности, число в первом пункте (пункт 2)', async () => {
    const answer = await answerFrame({
      metric: 'energy.fuel_share',
      aggregate: 'last',
      period: { kind: 'lastDays', days: 7 },
      entities: {},
      mode: 'rank',
      direction: null,
    })
    expect(answer.status).toBe('answer')
    expect(answer.items?.length).toBeGreaterThan(1)
    // главное значение — имя вида топлива, не число
    expect(Number.isNaN(Number(answer.value.replaceAll(/\s/g, '').replace(',', '.')))).toBe(true)
    expect(answer.items?.[0]?.label).toBe(answer.value)
    // самое большое — сверху
    const first = Number(answer.items?.[0]?.value.replace(',', '.'))
    const second = Number(answer.items?.[1]?.value.replace(',', '.'))
    expect(first).toBeGreaterThanOrEqual(second)
  })

  it('rank по change с direction: up — выросшие сверху, down — упавшие (пункт 2)', async () => {
    const run = async (direction: 'UP' | 'DOWN'): Promise<string> => {
      const answer = await answerFrame({
        metric: 'fx.rate',
        aggregate: 'change',
        period: { kind: 'lastDays', days: 30 },
        entities: {},
        mode: 'rank',
        direction: direction as never,
      })
      expect(answer.status).toBe('answer')
      return answer.items?.[0]?.value ?? ''
    }
    const up = await run('UP')
    const down = await run('DOWN')
    const parse = (text: string): number =>
      Number(text.replaceAll(/[\s\u2212%]/g, (m) => (m === '\u2212' ? '-' : '')).replace(',', '.'))
    expect(parse(up)).toBeGreaterThanOrEqual(parse(down))
  })

  it('best_time факта на сегодня — будущие интервалы из прогноза, «по прогнозу» (пункт 3)', async () => {
    const answer = await answerFrame({
      metric: 'energy.intensity',
      aggregate: 'best_time',
      period: { kind: 'today' },
      entities: {},
      mode: 'value',
      direction: null,
    })
    if (answer.status === 'answer') {
      expect(answer.unit).toBeUndefined()
      expect(answer.detail).toContain('по прогнозу')
    } else {
      // Ночь после полуночи UTC: факта за сегодня ещё нет — движок честно
      // просит спросить про завтра либо называет границу данных.
      expect(answer.reason).toMatch(/спросите про завтра|за этот период данных нет/)
    }
  })

  it('сравнение городов за «сейчас» — без «за всё время» и «позиции» (пункт 5)', async () => {
    const answer = await answerFrame({
      metric: 'air.aqi',
      aggregate: 'last',
      period: { kind: 'now' },
      entities: { location: ['minsk', 'warsaw'] },
      mode: 'compare',
      direction: null,
    })
    expect(answer.status).toBe('answer')
    expect(answer.detail).not.toContain('за всё время')
    expect(answer.detail).not.toContain('позицион')
    expect(answer.detail).toContain('Минск')
    expect(answer.detail).toContain('Варшава')
  })

  it('meta.records — по реестру источников, счёт из тех же таблиц (пункт 6)', async () => {
    const db = getDb()
    const registrySize = (db.prepare('SELECT count(*) AS c FROM sources').get() as { c: number }).c
    const scalar = await answerFrame({
      metric: 'meta.records',
      aggregate: 'count',
      period: { kind: 'now' },
      entities: {},
      mode: 'value',
      direction: null,
    })
    const compare = await answerFrame({
      metric: 'meta.records',
      aggregate: 'count',
      period: { kind: 'now' },
      entities: {},
      mode: 'compare',
      direction: null,
    })
    expect(scalar.status).toBe('answer')
    expect(compare.status).toBe('answer')
    expect(compare.items?.length).toBe(registrySize)
    const total = Number(scalar.value.replaceAll(/\s/g, ''))
    const sumOfItems =
      compare.items?.reduce((sum, item) => sum + Number(item.value.replaceAll(/\s/g, '')), 0) ?? 0
    expect(total).toBe(sumOfItems)
    expect(total).toBeGreaterThan(0)
    expect(scalar.detail).toContain(`из ${registrySize} источников`)
  })

  it('новые описатели различимы: общих содержательных слов у двух about меньше трети', () => {
    const fresh = metricCatalog.filter((descriptor) =>
      NEW_PREFIXES.some((prefix) => descriptor.id.startsWith(prefix)),
    )
    expect(fresh.length).toBe(18)
    const overlap = (a: string, b: string): number => {
      const left = aboutWords(a)
      const right = aboutWords(b)
      let common = 0
      for (const word of left) {
        if (right.has(word)) {
          common += 1
        }
      }
      return common / Math.min(left.size, right.size)
    }
    for (let i = 0; i < fresh.length; i += 1) {
      for (let j = i + 1; j < fresh.length; j += 1) {
        const first = fresh[i]
        const second = fresh[j]
        expect(
          overlap(first?.about ?? '', second?.about ?? ''),
          `${first?.id} × ${second?.id}`,
        ).toBeLessThan(1 / 3)
      }
    }
  })

  it('у восхода и заката значение — местное время, у остальных — число', () => {
    const byId = new Map(metricCatalog.map((descriptor) => [descriptor.id, descriptor]))
    for (const descriptor of metricCatalog) {
      const expected =
        descriptor.id === 'forecast.sunrise' || descriptor.id === 'forecast.sunset'
          ? 'localTime'
          : 'number'
      expect(descriptor.valueKind ?? 'number', descriptor.id).toBe(expected)
    }
    for (const id of ['forecast.sunrise', 'forecast.sunset']) {
      const descriptor = byId.get(id)
      expect(descriptor?.supports, id).toEqual(['last'])
      expect(descriptor?.unit, id).toBeUndefined()
    }
  })

  it('шкалы уровней: пороги идут снизу вверх, подписи непустые, шкала у УФ и Kp', () => {
    const withLevels = metricCatalog
      .filter((descriptor) => descriptor.levels != null)
      .map((descriptor) => descriptor.id)
    expect([...withLevels].sort()).toEqual(['forecast.uv_index', 'space.kp_index'])
    for (const descriptor of metricCatalog) {
      if (descriptor.levels == null) {
        continue
      }
      let previous = Number.NEGATIVE_INFINITY
      for (const level of descriptor.levels) {
        expect(level.from, descriptor.id).toBeGreaterThan(previous)
        expect(level.label.length, descriptor.id).toBeGreaterThan(0)
        previous = level.from
      }
    }
  })

  it('прогноз: горизонт 16 суток и период по умолчанию — завтра; макро: два года', () => {
    const byId = new Map(metricCatalog.map((descriptor) => [descriptor.id, descriptor]))
    for (const descriptor of metricCatalog) {
      if (descriptor.sourceId === 'src-forecast') {
        expect(descriptor.horizonDays, descriptor.id).toBe(16)
        expect(descriptor.defaultPeriod.kind, descriptor.id).toBe('tomorrow')
      }
      if (descriptor.sourceId === 'src-worldbank') {
        expect(descriptor.defaultPeriod, descriptor.id).toEqual({ kind: 'lastDays', days: 730 })
        expect(descriptor.entityKind, descriptor.id).toBe('economy')
      }
    }
    for (const id of ['macro.population', 'macro.gdp', 'macro.gdp_per_capita']) {
      expect(byId.get(id)?.compactValue, id).toBe(true)
    }
  })
})
