import { describe, expect, it } from 'vitest'

import type { OracleFrameInput } from './graphql/oracle'
import { askHash, decodeAskFrame, encodeAskFrame, shareUrl } from './share'

const FRAME: OracleFrameInput = {
  metric: 'macro.population',
  aggregate: 'LAST',
  period: { kind: 'NOW', days: null, year: null, month: null, weekday: null },
  entities: {
    location: [],
    currency: [],
    country: ['PL'],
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

describe('ссылка на ответ', () => {
  it('shareUrl кодирует вопрос и не двоит слэш', () => {
    expect(shareUrl('где теплее — в Минске?', 'https://pythia.example/')).toBe(
      'https://pythia.example/share?q=' + encodeURIComponent('где теплее — в Минске?'),
    )
  })

  it('askHash: пустой вопрос — просто #ask, иначе параметр q', () => {
    expect(askHash('   ')).toBe('#ask')
    expect(askHash('какая погода?')).toBe(
      '#ask?q=' + encodeURIComponent('какая погода?').replaceAll('%20', '+'),
    )
  })

  it('shareUrl с рамкой выбранного чипа добавляет frame и не ломает q', () => {
    const url = shareUrl('сколько людей в Польше?', 'https://pythia.example/', FRAME)
    const parsed = new URL(url)
    expect(parsed.pathname).toBe('/share')
    expect(parsed.searchParams.get('q')).toBe('сколько людей в Польше?')
    expect(decodeAskFrame(parsed.searchParams.get('frame'))).toEqual(FRAME)
    expect(shareUrl('сколько людей в Польше?', 'https://pythia.example/')).not.toContain('frame=')
  })

  it('askHash с рамкой выбранного чипа: frame кодируется и разбирается обратно', () => {
    const hash = askHash('сколько людей в Польше?', FRAME)
    expect(hash.startsWith('#ask?q=')).toBe(true)
    expect(hash).toContain('&frame=')
    const params = new URLSearchParams(hash.slice('#ask?'.length))
    expect(params.get('q')).toBe('сколько людей в Польше?')
    expect(decodeAskFrame(params.get('frame'))).toEqual(FRAME)
    expect(encodeAskFrame(FRAME)).not.toMatch(/[+/=]/)
  })

  it('decodeAskFrame отклоняет битое, чужое и неполное значение', () => {
    expect(decodeAskFrame(null)).toBeNull()
    expect(decodeAskFrame('')).toBeNull()
    expect(decodeAskFrame('не base64!')).toBeNull()
    expect(decodeAskFrame(encodeAskFrame(FRAME) + 'A')).toBeNull()
    const tampered = (json: unknown): OracleFrameInput | null =>
      decodeAskFrame(
        btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(json))))
          .replaceAll('+', '-')
          .replaceAll('/', '_')
          .replace(/=+$/, ''),
      )
    expect(tampered({ ...FRAME, period: { kind: 'NO_SUCH' } })).toBeNull()
    expect(tampered({ ...FRAME, aggregate: 'DROP TABLE' })).toBeNull()
    expect(tampered({ ...FRAME, metric: '' })).toBeNull()
    const customEntities = { ...FRAME.entities, location: ['минск'], team: ['arsenal'] }
    expect(tampered({ ...FRAME, entities: customEntities })).toEqual({
      ...FRAME,
      entities: customEntities,
    })
    expect(tampered(null)).toBeNull()
  })
})
