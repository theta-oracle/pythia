import { describe, expect, it } from 'vitest'

import {
  frameToInput,
  knownLine,
  understoodAfterChip,
  understoodLine,
  type OracleFrame,
} from './oracle'

const FRAME: OracleFrame = {
  metric: 'weather.temperature',
  aggregate: 'AVG',
  period: { kind: 'TODAY', days: null, year: null, month: null, weekday: null },
  entities: {
    location: ['minsk'],
    currency: [],
    country: [],
    economy: [],
    fuel: [],
    project: [],
    package: [],
    topic: [],
    team: [],
  },
  mode: 'VALUE',
  direction: null,
}

describe('understoodLine', () => {
  it('соединяет оси вопроса через « · »', () => {
    expect(understoodLine(['температура воздуха', 'Минск', 'сейчас'])).toBe(
      'температура воздуха · Минск · сейчас',
    )
  })

  it('пустые слова пропадают', () => {
    expect(understoodLine(['температура воздуха', '', 'сейчас'])).toBe(
      'температура воздуха · сейчас',
    )
  })

  it('пустой список — пустая строка', () => {
    expect(understoodLine([])).toBe('')
  })
})

describe('knownLine', () => {
  it('до восьми значений через запятую', () => {
    const known = [
      'погода',
      'воздух',
      'лента',
      'вики',
      'землетрясения',
      'электрика',
      'курсы',
      'макро',
      'космическая погода',
    ]
    expect(knownLine(known)).toBe(
      'погода, воздух, лента, вики, землетрясения, электрика, курсы, макро',
    )
  })

  it('короткий список — как есть', () => {
    expect(knownLine(['Минск', 'Варшава'])).toBe('Минск, Варшава')
  })

  it('пустой список — пустая строка', () => {
    expect(knownLine([])).toBe('')
  })
})

describe('frameToInput', () => {
  it('переносит все поля рамки', () => {
    expect(frameToInput(FRAME)).toEqual(FRAME)
  })

  it('переносит derive производного сравнения и не добавляет поле без него', () => {
    const withDerive = frameToInput({ ...FRAME, derive: 'DIFF' })
    expect(withDerive.derive).toBe('DIFF')
    expect(frameToInput(FRAME)).not.toHaveProperty('derive')
  })

  it('убирает __typename — служебные поля кэша Apollo не входят во входные типы', () => {
    const cached = {
      ...FRAME,
      __typename: 'OracleFrame',
      period: { ...FRAME.period, __typename: 'OraclePeriod' },
      entities: { ...FRAME.entities, __typename: 'OracleEntities' },
    } as OracleFrame
    expect(frameToInput(cached)).toEqual(FRAME)
    expect(JSON.stringify(frameToInput(cached))).not.toContain('__typename')
  })

  it('возвращает свою копию: правки копии не трогают исходную рамку', () => {
    const input = frameToInput(FRAME)
    input.entities.location.push('warsaw')
    input.period.days = 7
    expect(FRAME.entities.location).toEqual(['minsk'])
    expect(FRAME.period.days).toBeNull()
  })
})

describe('understoodAfterChip', () => {
  const understood = ['Температура воздуха', 'Минск', 'сегодня', 'среднее']

  it('чип по оси показателя меняет первое слово', () => {
    expect(understoodAfterChip(understood, 'metric', 'Курс валют')).toEqual([
      'Курс валют',
      'Минск',
      'сегодня',
      'среднее',
    ])
  })

  it('чип по оси действия меняет последнее слово', () => {
    expect(understoodAfterChip(understood, 'aggregate', 'максимум')).toEqual([
      'Температура воздуха',
      'Минск',
      'сегодня',
      'максимум',
    ])
  })

  it('незнакомая ось добавляет слово за показателем', () => {
    expect(understoodAfterChip(['Минск'], 'period', 'неделя')).toEqual(['Минск', 'неделя'])
  })

  it('чип сущности («назовите город») встаёт сразу за показателем', () => {
    expect(understoodAfterChip(['температура воздуха', 'сейчас'], 'entity', 'Минск')).toEqual([
      'температура воздуха',
      'Минск',
      'сейчас',
    ])
  })

  it('пустая строка «Понято» начинается со слова чипа', () => {
    expect(understoodAfterChip([], 'metric', 'Курс валют')).toEqual(['Курс валют'])
  })

  it('исходная строка не меняется', () => {
    understoodAfterChip(understood, 'metric', 'Курс валют')
    expect(understood).toEqual(['Температура воздуха', 'Минск', 'сегодня', 'среднее'])
  })
})
