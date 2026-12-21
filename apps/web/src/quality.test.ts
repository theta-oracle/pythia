import { describe, expect, it } from 'vitest'

import {
  percentText,
  qualityCards,
  sharePercent,
  sourceFreshness,
  wrongAnswerTotal,
  type QualityHealth,
  type QualitySource,
} from './quality'

const CERTIFICATE = {
  date: '2026-12-21',
  questions: 770,
  exact: 767,
  wrong: 0,
  silent: 3,
  traps: 240,
  trapAnswered: 0,
  snapshotAt: '2026-12-21T14:07:32.954Z',
}

const HEALTH: QualityHealth = {
  checked: true,
  ranAt: '2026-12-21T14:41:25.843Z',
  prevCheckAt: '2026-12-21T14:39:14.386Z',
  total: 268,
  answered: 267,
  unknown: 1,
  errors: 0,
  maxMs: 731,
  avgMs: 92.55597014925372,
  questionsTotal: 5000,
  unansweredTotal: 241,
  certificate: CERTIFICATE,
}

const SOURCES: QualitySource[] = [
  { status: 'OK', lastRunAt: '2026-12-21T14:39:58.455Z' },
  { status: 'OK', lastRunAt: '2026-12-21T14:48:25.397Z' },
  { status: 'OK', lastRunAt: '2026-12-21T13:35:33.742Z' },
]

describe('доли и проценты', () => {
  it('доля считается с защитой от пустой базы', () => {
    expect(sharePercent(767, 770)).toBeCloseTo(99.610389, 4)
    expect(sharePercent(0, 770)).toBe(0)
    expect(sharePercent(1, 0)).toBeNull()
    expect(sharePercent(Number.NaN, 10)).toBeNull()
    expect(sharePercent(-5, 10)).toBe(0)
  })

  it('проценты — с запятой, знаком % и прочерком без базы', () => {
    expect(percentText(767, 770)).toBe('99,6 %')
    expect(percentText(1, 268)).toBe('0,4 %')
    expect(percentText(0, 0)).toBe('—')
  })

  it('неверные ответы — ошибки на вопросах плюс отвеченные ловушки', () => {
    expect(wrongAnswerTotal(CERTIFICATE)).toBe(0)
    expect(wrongAnswerTotal({ ...CERTIFICATE, wrong: 2, trapAnswered: 1 })).toBe(3)
  })
})

describe('свежесть источников', () => {
  it('успешные сборы считаются отдельно, последний берётся по времени', () => {
    expect(
      sourceFreshness([
        ...SOURCES,
        { status: 'FAILED', lastRunAt: '2026-12-21T15:00:00.000Z' },
        { status: 'OK', lastRunAt: null },
      ]),
    ).toEqual({ total: 5, ok: 4, latestOkAt: '2026-12-21T14:48:25.397Z' })
  })

  it('пустой список — нет источников и нет последнего сбора', () => {
    expect(sourceFreshness([])).toEqual({ total: 0, ok: 0, latestOkAt: null })
  })
})

describe('плитки «Качество ответов»', () => {
  const now = new Date('2026-12-21T14:50:25.397Z')

  it('четыре метрики: точность, свежесть, время ответа, честные отказы', () => {
    const cards = qualityCards({ health: HEALTH, sources: SOURCES, now })
    expect(cards.map((card) => card.label)).toEqual([
      'Точность',
      'Свежесть',
      'Время ответа',
      'Честные отказы',
    ])
    expect(cards[0]).toMatchObject({
      value: '99,6 %',
      note: '767 из 770 точных · неверных 0',
    })
    expect(cards[1]).toMatchObject({
      value: '3 из 3',
      note: 'все источники в порядке · последний сбор 2 минуты назад',
    })
    expect(cards[2]).toMatchObject({
      value: '92,6',
      unit: 'мс',
      note: 'в среднем · самое долгое 731 мс',
    })
    expect(cards[3]).toMatchObject({
      value: '0,4 %',
      note: '1 из 268 рамок · «не знаю», а не догадка',
    })
  })

  it('сбой источника виден в пояснении свежести', () => {
    const cards = qualityCards({
      health: HEALTH,
      sources: [...SOURCES, { status: 'FAILED', lastRunAt: null }],
      now,
    })
    expect(cards[1]!.value).toBe('3 из 4')
    expect(cards[1]!.note).toContain('с перебоями 1 источник')
  })

  it('без сертификата и самопроверки — прочерки с честной причиной', () => {
    const cards = qualityCards({
      health: {
        ...HEALTH,
        checked: false,
        avgMs: null,
        maxMs: null,
        total: 0,
        unknown: 0,
        certificate: null,
      },
      sources: null,
      now,
    })
    expect(cards[0]).toMatchObject({ value: '—', note: 'сертификат ещё не снят' })
    expect(cards[1]).toMatchObject({ value: '—', note: 'источники недоступны' })
    expect(cards[2]).toMatchObject({
      value: '—',
      note: 'самопроверка ещё не запускалась',
    })
    expect(cards[3]).toMatchObject({
      value: '—',
      note: 'самопроверка ещё не запускалась',
    })
  })
})
