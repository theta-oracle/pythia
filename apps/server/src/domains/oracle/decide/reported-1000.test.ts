/**
 * Регрессии живой батареи 1000 вопросов (21.12.2026): различающее слово
 * максимума прогноза не должно уводиться канонической ничьей к почасовой
 * температуре; родительный падеж «румынского лея» узнаётся без морфологии
 * и не дублирует валюту; «пропустил голы» — пропущенные, не забитые.
 */

import { describe, expect, it } from 'vitest'
import { decide } from './decide.js'
import { passGates } from './gates.js'

describe('живая батарея: прогноз, валюта, спорт', () => {
  it('«максимум температуры … завтра» — суточный максимум, не почасовой ряд', () => {
    for (const question of [
      'максимум температуры в Минске завтра',
      'максимум температуры в Минске на послезавтра',
    ]) {
      const gate = passGates(decide(question))
      expect(gate.outcome).toBe('answer')
      expect(gate.frame?.metric).toBe('forecast.temperature_max')
      expect(gate.frame?.aggregate).toBe('max')
    }
  })

  it('«румынского лея» — RON и евро без уточнения и без дубля валюты', () => {
    for (const question of [
      'какой курс румынского лея к евро',
      'средний курс румынского лея к евро в 2024 году',
    ]) {
      const gate = passGates(decide(question))
      expect(gate.outcome).toBe('answer')
      expect(gate.frame?.metric).toBe('fx.rate')
      expect(gate.frame?.entities.currency).toEqual(['RON', 'EUR'])
    }
  })

  it('«сколько голов пропустил» — пропущенные мячи, «забил» — голы', () => {
    const conceded = passGates(decide('сколько голов пропустил Арсенал за 2025 год'))
    expect(conceded.outcome).toBe('answer')
    expect(conceded.frame?.metric).toBe('sport.conceded')
    expect(conceded.frame?.aggregate).toBe('sum')

    const scored = passGates(decide('сколько голов забил Арсенал за 2025 год'))
    expect(scored.outcome).toBe('answer')
    expect(scored.frame?.metric).toBe('sport.goals')
  })
})
