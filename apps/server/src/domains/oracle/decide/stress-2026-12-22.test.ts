/**
 * Регрессии стресс-теста Femida (22.12.2026): «на сколько процентов»
 * больше не уводит в инфляцию, сравнение без собственного compare считает
 * сумму/максимум/среднее по смыслу периода, годы вне 1900–2100 разбираются
 * как период, «лента новостей» — новости СМИ, а не HN, и честные отказы для
 * температуры тела, чемпионата мира и криптовалют в ленте.
 */

import { describe, expect, it } from 'vitest'
import { ENTITY_VALUES } from '../catalog.js'
import { resolveFrameIntent } from '../derive.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'
import { parsePeriod } from './periods.js'
import { normalizeQuestion } from './text.js'

const gateOf = (question: string) => passGates(decide(question))

describe('стресс Femida: проценты и выбор показателя', () => {
  it('«на сколько процентов выросло население» — население, не инфляция', () => {
    const gate = gateOf('на сколько процентов выросло население Польши за 2024 год')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('macro.population')
    expect(gate.frame?.aggregate).toBe('change')
    expect(gate.frame?.period).toEqual({ kind: 'year', year: 2024 })
    expect(gate.frame?.entities.economy).toEqual(['POL'])
  })

  it('«на сколько процентов вырос ВВП» — не ВВП на душу', () => {
    const gate = gateOf('на сколько процентов вырос ВВП Польши в 2024 году')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('eurostat.gdp_growth')
    const changed = gateOf('на сколько изменился ВВП Польши в 2024 году')
    expect(changed.frame?.metric).toBe('macro.gdp')
  })

  it('«на сколько процентов изменился курс/ветер/просмотры» — отвечает, а не уточняет', () => {
    for (const [question, metric] of [
      ['на сколько процентов изменился курс доллара к евро за неделю', 'fx.rate'],
      ['на сколько процентов изменилась скорость ветра в Минске за неделю', 'weather.wind'],
      ['на сколько процентов изменились просмотры английской Википедии за неделю', 'wiki.views'],
    ] as const) {
      const gate = gateOf(question)
      expect(gate.outcome, question).toBe('answer')
      expect(gate.frame?.metric, question).toBe(metric)
      expect(gate.frame?.aggregate, question).toBe('change')
    }
  })

  it('«чему равна температура» — вопрос значения, а не тишина', () => {
    const gate = gateOf('чему равна температура в Минске сейчас?')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('weather.temperature')
    expect(gate.frame?.aggregate).toBe('last')
  })

  it('«какая страна самая бедная» — минимум душевого ВВП; агрегат FCV исключён', () => {
    const gate = gateOf('какая страна самая бедная')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('macro.gdp_per_capita')
    expect(gate.frame?.aggregate).toBe('min')
    expect(gate.frame?.mode).toBe('rank')
    const fcv = ENTITY_VALUES.economy.find((entry) => entry.value === 'FCV')
    expect(fcv?.aggregate).toBe(true)
  })
})

describe('стресс Femida: сравнение без собственного compare', () => {
  const intentFrame = (question: string) => {
    const decided = decide(question)
    const gate = passGates(decided)
    return resolveFrameIntent(question, decided, gate)?.frame ?? gate.frame
  }

  it('осадки за месяц — сумма, вероятность на завтра — максимум', () => {
    expect(intentFrame('сравни осадки в Минске и Москве за месяц')).toMatchObject({
      metric: 'weather.precipitation',
      aggregate: 'sum',
      mode: 'compare',
    })
    expect(intentFrame('сравни вероятность осадков в Минске и Варшаве завтра')).toMatchObject({
      metric: 'forecast.precipitation_probability',
      aggregate: 'max',
      mode: 'compare',
    })
  })

  it('климат за год — среднее, температура воды за неделю — среднее', () => {
    expect(
      intentFrame('сравни климатическую температуру в Минске и Варшаве в 2030 году'),
    ).toMatchObject({ metric: 'climate.temperature', aggregate: 'avg', mode: 'compare' })
    expect(intentFrame('сравни температуру воды в Риге и Таллине за неделю')).toMatchObject({
      metric: 'marine.sea_temperature',
      aggregate: 'avg',
      mode: 'compare',
    })
  })

  it('морская пара с Осло — сравнение, а не «не умею»', () => {
    const gate = gateOf('сравни высоту волн в Осло и Хельсинки сейчас')
    expect(gate.outcome).toBe('answer')
    const frame = intentFrame('сравни высоту волн в Осло и Хельсинки сейчас')
    expect(frame).toMatchObject({
      metric: 'marine.wave_height',
      aggregate: 'last',
      mode: 'compare',
    })
    expect([...(frame?.entities.location ?? [])].sort()).toEqual(['helsinki', 'oslo'])
  })
})

describe('стресс Femida: период, лента и честные отказы', () => {
  it('годы 1800/1900 — календарный период, а не 1800 дней', () => {
    expect(parsePeriod(normalizeQuestion('какая инфляция в Польше в 1800 году')).period).toEqual({
      kind: 'year',
      year: 1800,
    })
    expect(
      parsePeriod(normalizeQuestion('сколько новых историй на HN за 1800 год')).period,
    ).toEqual({
      kind: 'year',
      year: 1800,
    })
    const population = gateOf('население Польши в 1800 году')
    expect(population.frame?.metric).toBe('macro.population')
    expect(population.frame?.period).toEqual({ kind: 'year', year: 1800 })
  })

  it('«лента новостей» — новости СМИ, а не Hacker News', () => {
    for (const question of ['лента новостей за неделю', 'новости из ленты за последние 5 дней']) {
      const gate = gateOf(question)
      expect(gate.outcome, question).toBe('answer')
      expect(gate.frame?.metric, question).toBe('news.stories')
      expect(gate.frame?.aggregate, question).toBe('count')
    }
  })

  it('«сколько историй про криптовалюты» — тема ленты, не отказ о курсе', () => {
    const gate = gateOf('сколько историй на Hacker News про криптовалюты за неделю')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('hn.stories')
    expect(gate.frame?.entities.topic).toEqual(['crypto'])
  })

  it('температура тела и чемпионат мира — честный отказ', () => {
    expect(gateOf('температура тела в Минске сейчас').outcome).toBe('refuse')
    expect(gateOf('кто выиграл чемпионат мира по футболу 2022').outcome).toBe('refuse')
  })

  it('у какого города максимальная температура за 2025 год — погода, не жизнь', () => {
    const gate = gateOf('у какого города максимальная температура за 2025 год')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('weather.temperature')
    expect(gate.frame?.mode).toBe('rank')
  })
})
