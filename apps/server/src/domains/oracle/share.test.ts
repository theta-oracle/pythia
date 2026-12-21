import { describe, expect, it } from 'vitest'

import type { Asking } from './ask.js'
import {
  askingFromFrameAnswer,
  decodeShareFrame,
  encodeShareFrame,
  escapeHtml,
  renderAnswerSvg,
  renderShareHtml,
  shareCardModel,
  shareQuestion,
  wrapSvgText,
} from './share.js'
import type { FrameInput } from './resolvers.js'

const FRAME: FrameInput = {
  metric: 'macro.population',
  aggregate: 'LAST',
  period: { kind: 'NOW', days: null, year: null, month: null, weekday: null },
  entities: {
    country: ['POL'],
    location: [],
    currency: [],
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

const answered: Asking = {
  outcome: 'ANSWER',
  understood: ['Температура воздуха', 'Минск', 'сейчас', 'последнее значение'],
  answer: {
    status: 'ANSWER',
    value: '−2,4',
    unit: '°C',
    label: 'Температура воздуха',
    detail: 'сейчас, Минск: последнее наблюдение — 17 дек, 07:00',
    meta: 'Open-Meteo · архив погоды · данные до 17 дек, 07:00 · получено 07:30',
    href: '#source/weather',
  },
  reason: null,
  known: [],
  alternatives: [],
  frame: null,
  decision: '{}',
}

const refused: Asking = {
  ...answered,
  outcome: 'REFUSE',
  answer: null,
  reason: '«Атлантида» — такого места нет в данных оракула',
  frame: null,
}

describe('ссылка на ответ и OG-карточка', () => {
  it('вопрос из query: обрезка и отказ на пустой', () => {
    expect(shareQuestion('  какая погода?  ')).toBe('какая погода?')
    expect(shareQuestion('')).toBeNull()
    expect(shareQuestion('x'.repeat(500))?.length).toBe(500)
    expect(shareQuestion('x'.repeat(1200))?.length).toBe(1000)
  })

  it('модель ответа: число, единица и пояснение', () => {
    const model = shareCardModel('какая температура в Минске?', answered)
    expect(model.isAnswer).toBe(true)
    expect(model.value).toBe('−2,4 °C')
    expect(model.description).toContain('Температура воздуха: −2,4 °C')
  })

  it('модель отказа: честный отказ, не выдумка', () => {
    const model = shareCardModel('погода в Атлантиде?', refused)
    expect(model.isAnswer).toBe(false)
    expect(model.title).toContain('не знает')
    expect(model.description).toContain('Атлантида')
  })

  it('HTML экранирует вопрос и содержит OG-разметку и редирект', () => {
    const html = renderShareHtml(
      'вопрос <script>alert(1)</script>',
      answered,
      'https://pythia.example',
    )
    expect(html).toContain('og:title')
    expect(html).toContain('https://pythia.example/og/answer.svg?q=')
    expect(html).toContain('location.replace("/#ask?q=')
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('SVG карточка: 1200×630, вопрос и ответ внутри, без сырых угловых скобок', () => {
    const svg = renderAnswerSvg('температура <в> Минске', answered)
    expect(svg).toContain('width="1200" height="630"')
    expect(svg).toContain('−2,4 °C')
    expect(svg).toContain('&lt;в&gt;')
    expect(svg).not.toContain('<в>')
    expect(svg.trim().startsWith('<svg')).toBe(true)
  })

  it('перенос текста не превышает лимит строк и длины', () => {
    const lines = wrapSvgText('очень длинный вопрос '.repeat(10), 20, 2)
    expect(lines).toHaveLength(2)
    expect(lines.every((line) => line.length <= 20)).toBe(true)
    expect(escapeHtml('a & b < c')).toBe('a &amp; b &lt; c')
  })

  it('рамка выбранного чипа в ссылке: кодирование, разбор и отказ битой', () => {
    const encoded = encodeShareFrame(FRAME)
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(decodeShareFrame(encoded)).toEqual(FRAME)
    expect(decodeShareFrame([encoded])).toEqual(FRAME)
    expect(decodeShareFrame(null)).toBeNull()
    expect(decodeShareFrame('')).toBeNull()
    expect(decodeShareFrame('не base64!')).toBeNull()
    expect(decodeShareFrame(encoded + 'A')).toBeNull()
    const tampered = (value: unknown): FrameInput | null =>
      decodeShareFrame(Buffer.from(JSON.stringify(value), 'utf8').toString('base64url'))
    expect(tampered({ ...FRAME, period: { kind: 'NO_SUCH' } })).toBeNull()
    expect(tampered({ ...FRAME, aggregate: 'DROP TABLE' })).toBeNull()
    expect(tampered({ ...FRAME, metric: '' })).toBeNull()
    expect(tampered({ ...FRAME, entities: { country: ['POL'], team: ['arsenal'] } })).toEqual({
      ...FRAME,
      entities: { ...FRAME.entities, team: ['arsenal'] },
    })
  })

  it('share HTML с рамкой: редирект и og:image несут frame, canonical тоже', () => {
    const encoded = encodeShareFrame(FRAME)
    const framed: Asking = {
      ...answered,
      answer: { ...answered.answer!, status: 'ANSWER', value: '36,4 млн', unit: 'чел.' },
    }
    const html = renderShareHtml(
      'сколько людей в Польше?',
      framed,
      'https://pythia.example',
      encoded,
    )
    expect(html).toContain(`&amp;frame=${encoded}`)
    expect(html).toContain(`location.replace("/#ask?q=`)
    expect(html).toContain(`frame=${encoded}`)
    expect(html).toContain('36,4 млн')
  })

  it('askingFromFrameAnswer: ответ и честный отказ по рамке', () => {
    const ok = askingFromFrameAnswer({
      status: 'answer',
      value: '36,4 млн',
      unit: 'чел.',
      label: 'Население',
      detail: 'по стране: Польша',
      meta: 'World Bank · данные 2025',
      href: '#source/worldbank',
    })
    expect(ok.outcome).toBe('ANSWER')
    expect(ok.answer?.status).toBe('ANSWER')
    expect(ok.answer?.value).toBe('36,4 млн')
    const refusedByFrame = askingFromFrameAnswer({
      status: 'unknown',
      value: '',
      label: 'Население',
      detail: 'за этот период данных нет',
      meta: '',
      href: '',
      reason: 'данных нет',
    })
    expect(refusedByFrame.outcome).toBe('REFUSE')
    expect(refusedByFrame.answer).toBeNull()
    expect(refusedByFrame.reason).toBe('данных нет')
  })
})
