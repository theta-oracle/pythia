/**
 * Климатические проекции Open-Meteo (`src-climate`): три показателя по 15
 * городам до 2050 года; слова «климат / климатический» выбирают показатель
 * семейства, архив погоды остаётся каноном для обычных «осадков» и «температуры».
 */

import { describe, expect, it } from 'vitest'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const gateOf = (question: string) => passGates(decide(question))
const frameFull = (question: string) => gateOf(question).frame

describe('климат: сценарий до 2050 года', () => {
  it('«климатическая температура в Минске» — средняя климатическая температура', () => {
    const frame = frameFull('климатическая температура в Минске')
    expect(frame?.metric).toBe('climate.temperature')
    expect(frame?.aggregate).toBe('avg')
    expect(frame?.period).toEqual({ kind: 'lastDays', days: 730 })
    expect(frame?.entities.location).toEqual(['minsk'])
  })

  it('«средняя температура по климату в Берлине за 2050 год» — годовая климатическая температура', () => {
    const frame = frameFull('средняя температура по климату в Берлине за 2050 год')
    expect(frame?.metric).toBe('climate.temperature')
    expect(frame?.aggregate).toBe('avg')
    expect(frame?.period).toEqual({ kind: 'year', year: 2050 })
    expect(frame?.entities.location).toEqual(['berlin'])
  })

  it('«климатический пик температуры в Вене» — пик температуры по климату', () => {
    const gate = gateOf('климатический пик температуры в Вене')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('climate.temperature_max')
    expect(gate.frame?.aggregate).toBe('max')
    expect(gate.frame?.entities.location).toEqual(['vienna'])
  })

  it('«в каком городе климатический пик температуры выше всего» — рейтинг городов', () => {
    const gate = gateOf('в каком городе климатический пик температуры выше всего')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('climate.temperature_max')
    expect(gate.frame?.mode).toBe('rank')
  })

  it('«верхняя граница температуры по климату» и «самый жаркий день» — пик, не разбор слов', () => {
    const upper = gateOf('верхняя граница температуры по климату в Минске')
    expect(upper.outcome).toBe('answer')
    expect(upper.frame?.metric).toBe('climate.temperature_max')
    const hottest = gateOf('самый жаркий день по климатическому сценарию в Минске')
    expect(hottest.outcome).toBe('answer')
    expect(hottest.frame?.metric).toBe('climate.temperature_max')
  })

  it('«сколько климатических осадков в Варшаве за 2030 год» — сумма за год', () => {
    const frame = frameFull('сколько климатических осадков в Варшаве за 2030 год')
    expect(frame?.metric).toBe('climate.precipitation')
    expect(frame?.aggregate).toBe('sum')
    expect(frame?.period).toEqual({ kind: 'year', year: 2030 })
    expect(frame?.entities.location).toEqual(['warsaw'])
  })

  it('«какие осадки по климату в Праге» — климатические осадки, окно каталога', () => {
    const frame = frameFull('какие осадки по климату в Праге')
    expect(frame?.metric).toBe('climate.precipitation')
    expect(frame?.aggregate).toBe('sum')
    expect(frame?.period).toEqual({ kind: 'lastDays', days: 730 })
    expect(frame?.entities.location).toEqual(['prague'])
  })

  it('обычные осадки и температура без климатических слов остаются архивом погоды', () => {
    expect(frameFull('сколько осадков в Минске за неделю')?.metric).toBe('weather.precipitation')
    expect(frameFull('какая температура в Минске сейчас')?.metric).toBe('weather.temperature')
  })
})
