import { describe, expect, it } from 'vitest'
import type { Frame } from './catalog.js'
import type { GateResult } from './decide/gates.js'
import {
  buildFeedbackCase,
  canonicalFrame,
  describeFrame,
  emptyFeedbackCases,
  feedbackCaseVerdict,
  mergeFeedbackCases,
  normalizeFeedbackQuestion,
  parseFeedbackCasesFile,
  type FeedbackCase,
  type FeedbackSourceRow,
} from './feedback-cases.js'

const REPORTED_FRAME = JSON.stringify({
  metric: 'weather.temperature',
  aggregate: 'AVG',
  period: { kind: 'TODAY' },
  entities: { location: ['warsaw', 'minsk', 'minsk'], country: [] },
  mode: 'VALUE',
  direction: null,
})

const ROW: FeedbackSourceRow = {
  id: 1,
  created_at: '2026-12-21T15:00:00.000Z',
  question: '  Какая   температура в Минске и Варшаве сегодня? ',
  metric: 'weather.temperature',
  frame: REPORTED_FRAME,
  comment: '  не то среднее  ',
}

function gateReturning(frame: Frame | null, outcome: GateResult['outcome'] = 'answer'): GateResult {
  return {
    outcome,
    frame,
    reason: null,
    alternatives: [],
    understood: [],
  } as unknown as GateResult
}

const FORBIDDEN: Frame = canonicalFrame({
  metric: 'weather.temperature',
  aggregate: 'avg',
  period: { kind: 'today' },
  entities: { location: ['warsaw', 'minsk'] },
  mode: 'value',
  direction: null,
})

describe('обратная связь → минимальный кейс', () => {
  it('нормализует вопрос: пробелы, управляющие символы и длина', () => {
    expect(normalizeFeedbackQuestion('  Какая\tтемпература \u0007 в Минске?  ')).toBe(
      'Какая температура в Минске?',
    )
    expect(normalizeFeedbackQuestion('а'.repeat(600))).toHaveLength(500)
  })

  it('строит кейс из вопроса и рамки, сущности каноничны, id стабилен', () => {
    const built = buildFeedbackCase(ROW)
    expect('case' in built).toBe(true)
    if (!('case' in built)) return
    expect(built.case.q).toBe('Какая температура в Минске и Варшаве сегодня?')
    expect(built.case.comment).toBe('не то среднее')
    expect(built.case.forbidden).toEqual(FORBIDDEN)
    expect(built.case.id).toMatch(/^FB-[0-9A-F]{8}$/)
    const again = buildFeedbackCase({
      ...ROW,
      id: 99,
      question: 'какая температура в минске и варшаве сегодня',
    })
    expect('case' in again && again.case.id).toBe(built.case.id)
  })

  it('без рамки берёт текущий ответ как запрещённый; без ответа — пропускает', () => {
    const derived = buildFeedbackCase(
      { ...ROW, frame: null },
      () => gateReturning(FORBIDDEN) as GateResult,
    )
    expect('case' in derived && derived.case.forbidden).toEqual(FORBIDDEN)

    const refused = buildFeedbackCase({ ...ROW, frame: null }, () => gateReturning(null, 'refuse'))
    expect(refused).toEqual({ skipped: 'в жалобе нет рамки, а сейчас ответа нет' })
  })

  it('битая рамка и короткий вопрос не превращаются в кейс', () => {
    expect(
      buildFeedbackCase({ ...ROW, frame: '{' }, () => gateReturning(null, 'refuse')),
    ).toMatchObject({ skipped: 'в жалобе нет рамки, а сейчас ответа нет' })
    const unknownMetric = JSON.stringify({
      ...JSON.parse(REPORTED_FRAME),
      metric: 'no.such.metric',
    })
    expect(
      buildFeedbackCase({ ...ROW, frame: unknownMetric }, () => gateReturning(null, 'refuse')),
    ).toMatchObject({ skipped: 'в жалобе нет рамки, а сейчас ответа нет' })
    expect(buildFeedbackCase({ ...ROW, question: ' а ' }, () => gateReturning(FORBIDDEN))).toEqual({
      skipped: 'вопрос короче двух символов',
    })
  })
})

describe('слияние кейсов с существующей фикстурой', () => {
  it('добавляет новые, не дублирует повторы и сохраняет ручные пометки', () => {
    const existingCase: FeedbackCase = {
      id: 'FB-AAAAAAAA',
      q: 'Старый вопрос',
      comment: null,
      reportedAt: '2026-12-20T10:00:00.000Z',
      forbidden: FORBIDDEN,
      dismissed: true,
    }
    const duplicate: FeedbackSourceRow = {
      ...ROW,
      id: 2,
      question: 'какая температура в минске и варшаве сегодня',
    }
    const fresh: FeedbackSourceRow = {
      id: 3,
      created_at: '2026-12-21T16:00:00.000Z',
      question: 'курс доллара вчера',
      frame: JSON.stringify({
        metric: 'fx.rate',
        aggregate: 'LAST',
        period: { kind: 'YESTERDAY' },
        entities: { currency: ['USD', 'EUR'] },
        mode: 'VALUE',
      }),
      comment: null,
    }
    const result = mergeFeedbackCases(
      [fresh, ROW, duplicate, { ...fresh, id: 4, frame: '{' }],
      { version: 1, cases: [existingCase] },
      (question) =>
        question.includes('курс') ? gateReturning(null, 'refuse') : gateReturning(FORBIDDEN),
    )
    expect(result.file.cases).toHaveLength(3)
    expect(result.file.cases[0]).toEqual(existingCase)
    expect(result.stats.added).toBe(2)
    expect(result.stats.duplicates).toBe(1)
    expect(result.stats.skipped).toHaveLength(1)
    expect(new Set(result.file.cases.map((item) => item.id)).size).toBe(3)
    expect(result.addedIds).toHaveLength(2)
  })
})

describe('вердикт кейса', () => {
  const base: FeedbackCase = {
    id: 'FB-11111111',
    q: 'какая температура в Минске и Варшаве сегодня',
    comment: null,
    reportedAt: '2026-12-21T15:00:00.000Z',
    forbidden: FORBIDDEN,
  }

  it('та же рамка — воспроизводится; другая рамка или отказ — проходит', () => {
    const reproduced = feedbackCaseVerdict(base, () => gateReturning(FORBIDDEN))
    expect(reproduced.status).toBe('reproduced')
    expect(reproduced.reason).toContain('weather.temperature')

    const different = feedbackCaseVerdict(base, () =>
      gateReturning({ ...FORBIDDEN, metric: 'forecast.temperature' }),
    )
    expect(different.status).toBe('fixed')

    const refused = feedbackCaseVerdict(base, () => gateReturning(null, 'refuse'))
    expect(refused.status).toBe('fixed')
    expect(refused.reason).toContain('refuse')
  })

  it('ручное ожидание заменяет автоматическую проверку рамки', () => {
    const expected = { ...base, expected: { outcome: ['answer'], metric: 'weather.temperature' } }
    expect(feedbackCaseVerdict(expected, () => gateReturning(FORBIDDEN)).status).toBe('fixed')

    const wrongMetric = { ...base, expected: { outcome: ['refuse'] } }
    const verdict = feedbackCaseVerdict(wrongMetric, () => gateReturning(FORBIDDEN))
    expect(verdict.status).toBe('reproduced')
    expect(verdict.reason).toContain('ожидался исход refuse')
  })

  it('отклонённый кейс не проверяется', () => {
    const verdict = feedbackCaseVerdict({ ...base, dismissed: true }, () =>
      gateReturning(FORBIDDEN),
    )
    expect(verdict.status).toBe('dismissed')
  })
})

describe('чтение фикстуры кейсов', () => {
  it('сериализация и разбор сохраняют кейс; повреждённый файл отклоняется', () => {
    const item: FeedbackCase = {
      id: 'FB-22222222',
      q: 'какая температура в Минске?',
      comment: 'неверно',
      reportedAt: '2026-12-21T15:00:00.000Z',
      forbidden: FORBIDDEN,
    }
    const parsed = parseFeedbackCasesFile(JSON.stringify({ version: 1, cases: [item] }))
    expect(parsed).toEqual({ version: 1, cases: [item] })
    expect(parseFeedbackCasesFile(JSON.stringify(emptyFeedbackCases())).cases).toEqual([])

    expect(() => parseFeedbackCasesFile('{"version":2,"cases":[]}')).toThrow('версии 1')
    expect(() =>
      parseFeedbackCasesFile(
        JSON.stringify({ version: 1, cases: [{ ...item, forbidden: { metric: 'x' } }] }),
      ),
    ).toThrow('без корректной рамки')
    expect(() =>
      parseFeedbackCasesFile(JSON.stringify({ version: 1, cases: [item, item] })),
    ).toThrow('повторяется идентификатор')
  })

  it('описание рамки читается по-русски и не падает на пустых сущностях', () => {
    expect(describeFrame(FORBIDDEN)).toBe(
      'weather.temperature · avg · today · location=minsk,warsaw',
    )
  })
})
