import { describe, expect, it } from 'vitest'

import { buildMarineRows, type MarineRow } from './marine.js'

describe('коллектор моря: часовые волны и температура воды', () => {
  it('ответ Open-Meteo Marine разворачивается в строки по локации и часу', () => {
    const rows = buildMarineRows('oslo', {
      hourly: {
        time: ['2026-12-20T22:00', '2026-12-20T23:00'],
        wave_height: [1.2, 1.4],
        wave_period: [5.5, 6],
        wave_direction: [210, 220],
        sea_surface_temperature: [4.1, 4.2],
      },
    })
    expect(rows).toEqual<MarineRow[]>([
      {
        location: 'oslo',
        observedAt: '2026-12-20T22:00',
        waveHeight: 1.2,
        wavePeriod: 5.5,
        waveDirection: 210,
        seaTemperature: 4.1,
      },
      {
        location: 'oslo',
        observedAt: '2026-12-20T23:00',
        waveHeight: 1.4,
        wavePeriod: 6,
        waveDirection: 220,
        seaTemperature: 4.2,
      },
    ])
  })

  it('час без единого значения пропускается, пустой ответ — пустой ряд', () => {
    const rows = buildMarineRows('riga', {
      hourly: {
        time: ['2026-12-20T22:00', '2026-12-20T23:00', '2026-12-21T00:00'],
        wave_height: [null, 0.8, null],
        wave_period: [null, null, null],
        wave_direction: [null, null, null],
        sea_surface_temperature: [null, 3.5, null],
      },
    })
    expect(rows).toEqual<MarineRow[]>([
      {
        location: 'riga',
        observedAt: '2026-12-20T23:00',
        waveHeight: 0.8,
        wavePeriod: null,
        waveDirection: null,
        seaTemperature: 3.5,
      },
    ])
    expect(buildMarineRows('oslo', {})).toEqual([])
  })
})
