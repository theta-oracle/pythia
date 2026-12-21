import { describe, expect, it } from 'vitest'

import { buildClimateRows, type ClimateRow } from './climate.js'

describe('коллектор климата: ежедневные проекции', () => {
  it('ответ Open-Meteo Climate разворачивается в строки по локации и дате', () => {
    const rows = buildClimateRows('minsk', {
      daily: {
        time: ['2025-01-01', '2025-01-02'],
        temperature_2m_mean: [-2.1, -3.4],
        temperature_2m_max: [0.2, -0.5],
        precipitation_sum: [1.2, 0],
      },
    })
    expect(rows).toEqual<ClimateRow[]>([
      {
        location: 'minsk',
        date: '2025-01-01',
        temperatureMean: -2.1,
        temperatureMax: 0.2,
        precipitation: 1.2,
      },
      {
        location: 'minsk',
        date: '2025-01-02',
        temperatureMean: -3.4,
        temperatureMax: -0.5,
        precipitation: 0,
      },
    ])
  })

  it('сутки без единого значения пропускаются, пустой ответ — пустой ряд', () => {
    const rows = buildClimateRows('berlin', {
      daily: {
        time: ['2025-01-01', '2025-01-02', '2025-01-03'],
        temperature_2m_mean: [null, 1.1, null],
        temperature_2m_max: [null, null, null],
        precipitation_sum: [null, 0.4, null],
      },
    })
    expect(rows).toEqual<ClimateRow[]>([
      {
        location: 'berlin',
        date: '2025-01-02',
        temperatureMean: 1.1,
        temperatureMax: null,
        precipitation: 0.4,
      },
    ])
    expect(buildClimateRows('minsk', {})).toEqual([])
  })
})
