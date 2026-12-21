/**
 * Морские наблюдения Open-Meteo (`src-marine`): волны, период, температура
 * морской воды; пять прибрежных городов, включая Осло вне словаря погоды.
 */

import { describe, expect, it } from 'vitest'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const gateOf = (question: string) => passGates(decide(question))
const frameFull = (question: string) => gateOf(question).frame

describe('море: волны у пяти прибрежных городов', () => {
  it('«какая высота волн в Осло за неделю» — высота волн, Осло как локация', () => {
    const frame = frameFull('какая высота волн в Осло за неделю')
    expect(frame?.metric).toBe('marine.wave_height')
    expect(frame?.aggregate).toBe('avg')
    expect(frame?.period).toEqual({ kind: 'lastDays', days: 7 })
    expect(frame?.entities.location).toEqual(['oslo'])
  })

  it('«какие волны в Хельсинки сейчас» — высота волн, а не период', () => {
    const gate = gateOf('какие волны в Хельсинки сейчас')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('marine.wave_height')
    expect(gate.frame?.aggregate).toBe('last')
    expect(gate.frame?.period).toEqual({ kind: 'now' })
    expect(gate.frame?.entities.location).toEqual(['helsinki'])
  })

  it('«какой период волн в Стокгольме» — период волн', () => {
    const frame = frameFull('какой период волн в Стокгольме')
    expect(frame?.metric).toBe('marine.wave_period')
    expect(frame?.entities.location).toEqual(['stockholm'])
  })

  it('«какая температура воды в Риге» — температура морской воды', () => {
    const frame = frameFull('какая температура воды в Риге')
    expect(frame?.metric).toBe('marine.sea_temperature')
    expect(frame?.entities.location).toEqual(['riga'])
  })

  it('«какая температура морской воды в Таллине за месяц» — среднее за 30 дней', () => {
    const frame = frameFull('какая температура морской воды в Таллине за месяц')
    expect(frame?.metric).toBe('marine.sea_temperature')
    expect(frame?.aggregate).toBe('avg')
    expect(frame?.period).toEqual({ kind: 'lastDays', days: 30 })
    expect(frame?.entities.location).toEqual(['tallinn'])
  })

  it('«что с волнами в Осло вчера» — архив моря, не велопарковки', () => {
    const frame = frameFull('что с волнами в Осло вчера')
    expect(frame?.metric).toBe('marine.wave_height')
    expect(frame?.period).toEqual({ kind: 'yesterday' })
    expect(frame?.entities.location).toEqual(['oslo'])
  })

  it('«какая температура воды в Осло сейчас» — море, не велосипеды и не воздух', () => {
    const gate = gateOf('какая температура воды в Осло сейчас')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('marine.sea_temperature')
    expect(gate.frame?.aggregate).toBe('last')
    expect(gate.frame?.entities.location).toEqual(['oslo'])
  })

  it('«где волны спокойнее всего сейчас» — рейтинг городов по минимуму высоты волн', () => {
    const gate = gateOf('где волны спокойнее всего сейчас')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('marine.wave_height')
    expect(gate.frame?.aggregate).toBe('min')
    expect(gate.frame?.mode).toBe('rank')
  })

  it('погода и велопрокат в Осло не перехватываются морем', () => {
    expect(frameFull('какая погода была в Минске вчера')?.metric).toBe('weather.temperature')
    expect(frameFull('свободные места на станциях Осло')?.metric).toBe('oslo.docks_free')
    expect(gateOf('будет ли дождь в Осло завтра').outcome).toBe('refuse')
  })
})
