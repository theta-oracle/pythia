import { describe, expect, it } from 'vitest'

import { getDb, getOracleFeedback } from '../../db.js'
import { askResolvers } from './ask-resolvers.js'
import { frameFromInput } from './resolvers.js'

const previous = {
  metric: 'weather.temperature',
  aggregate: 'LAST',
  period: { kind: 'NOW' },
  entities: { location: ['minsk'] },
  mode: 'VALUE',
  direction: null,
}

describe('резолверы «Спросить»', () => {
  it('oracleAsk принимает прошлую рамку и применяет follow-up', async () => {
    const asking = (await askResolvers.Query.oracleAsk(
      {},
      { question: 'а за месяц?', previousFrame: previous },
    )) as {
      decision: string
      frame: { period: { kind: string; days: number | null } } | null
    }
    const decision = JSON.parse(asking.decision) as { source?: string; kind?: string }
    expect(decision.source).toBe('followup')
    expect(decision.kind).toBe('period')
    expect(asking.frame?.period.kind).toBe('LAST_DAYS')
    expect(asking.frame?.period.days).toBe(30)
  })

  it('oracleFeedback пишет строку обезличенно и отклоняет пустой вопрос', () => {
    const result = askResolvers.Mutation.oracleFeedback(
      {},
      {
        question: 'какая погода в Минске?',
        frame: previous,
        comment: '  неверно  ',
      },
    )
    expect(result.ok).toBe(true)
    expect(result.id).toBeGreaterThan(0)
    try {
      const row = getOracleFeedback(500).find((entry) => entry.id === result.id)
      expect(row).toMatchObject({
        question: 'какая погода в Минске?',
        metric: 'weather.temperature',
        comment: 'неверно',
        kind: 'wrong',
      })
    } finally {
      getDb().prepare('DELETE FROM oracle_feedback WHERE id = ?').run(result.id)
    }
    expect(askResolvers.Mutation.oracleFeedback({}, { question: '   ' })).toEqual({
      ok: false,
      id: 0,
    })
  })

  it('oracleAsk отклоняет вопрос длиннее 1000 символов', async () => {
    await expect(askResolvers.Query.oracleAsk({}, { question: 'а'.repeat(1001) })).rejects.toThrow(
      'длиннее 1000',
    )
  })

  it('oracleFeedback отклоняет некорректную и слишком большую рамку', () => {
    expect(
      askResolvers.Mutation.oracleFeedback({}, { question: 'вопрос', frame: {} as never }),
    ).toEqual({ ok: false, id: 0 })
    const huge = {
      ...previous,
      entities: { location: ['minsk'], topic: ['т'.repeat(5000)] },
    }
    expect(askResolvers.Mutation.oracleFeedback({}, { question: 'вопрос', frame: huge })).toEqual({
      ok: false,
      id: 0,
    })
  })

  it('frameFromInput не принимает свойства прототипа за вид периода', () => {
    for (const kind of ['constructor', 'toString', '__proto__']) {
      expect(() =>
        frameFromInput({
          metric: 'weather.temperature',
          aggregate: 'LAST',
          period: { kind },
          entities: { location: ['minsk'] },
          mode: 'VALUE',
          direction: null,
        }),
      ).toThrow('Неизвестный вид периода')
    }
  })
})
