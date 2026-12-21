import { describe, expect, it } from 'vitest'

import { resolveAsk } from './ask.js'
import { decide } from './decide/decide.js'
import { passGates } from './decide/gates.js'
import { derivationOf, resolveFrameIntent } from './derive.js'

function intentOf(question: string) {
  const decided = decide(question)
  const gate = passGates(decided)
  return resolveFrameIntent(question, decided, gate)
}

describe('производные сравнения: намерение по словам вопроса', () => {
  it('разница, отношение, сумма и среднее различаются', () => {
    expect(derivationOf('на сколько градусов в Минске холоднее Варшавы')).toEqual({
      kind: 'diff',
      label: 'разница',
    })
    expect(derivationOf('разница ВВП Польши и Чехии')?.kind).toBe('diff')
    expect(derivationOf('во сколько раз население Польши больше Литвы')?.kind).toBe('ratio')
    expect(derivationOf('сумма населения Польши и Германии')?.kind).toBe('sum')
    expect(derivationOf('сколько всего людей живёт в Польше и Германии')?.kind).toBe('sum')
    expect(derivationOf('среднее между температурой Минска и Варшавы')?.kind).toBe('avg')
  })

  it('обычное сравнение и вопрос без пары не получают производного действия', () => {
    expect(derivationOf('сравни температуру в Минске и Варшаве')).toBeNull()
    expect(derivationOf('какая температура в Минске')).toBeNull()
    expect(intentOf('на сколько градусов в Минске холоднее')).toBeNull()
  })
})

describe('производные сравнения: уточнение рамки после ворот', () => {
  it('разница температур сейчас — последние значения, режим compare, derive diff', () => {
    const intent = intentOf('на сколько градусов в Минске холоднее Варшавы сейчас')
    expect(intent).not.toBeNull()
    expect(intent?.frame).toMatchObject({
      metric: 'weather.temperature',
      aggregate: 'last',
      mode: 'compare',
      derive: 'diff',
      entities: { location: ['minsk', 'warsaw'] },
    })
  })

  it('отношение населения и сумма — поддерживаемое действие last', () => {
    const ratio = intentOf('во сколько раз население Польши больше населения Литвы')
    expect(ratio?.frame).toMatchObject({
      metric: 'macro.population',
      aggregate: 'last',
      mode: 'compare',
      derive: 'ratio',
    })
    const sum = intentOf('сколько всего людей живёт в Польше и Германии')
    expect(sum?.frame).toMatchObject({
      metric: 'macro.population',
      aggregate: 'last',
      mode: 'compare',
      derive: 'sum',
    })
  })

  it('обычное сравнение метрики без действия compare переводится на last', () => {
    const intent = intentOf('сравни долю ВИЭ в Польше и Германии')
    expect(intent?.frame).toMatchObject({
      metric: 'owid.renewables_share',
      aggregate: 'last',
      mode: 'compare',
    })
    expect(intent?.frame.derive).toBeUndefined()
  })

  it('сравнение температуры «сейчас» — последние значения, не среднее недели', () => {
    const intent = intentOf('сравни температуру в Минске и Варшаве сейчас')
    expect(intent?.frame).toMatchObject({
      metric: 'weather.temperature',
      aggregate: 'last',
      mode: 'compare',
    })
  })

  it('явное среднее сохраняется: «сравни среднюю температуру за неделю»', () => {
    const decided = decide('сравни среднюю температуру в Минске и Варшаве за неделю')
    const gate = passGates(decided)
    const intent = resolveFrameIntent(
      'сравни среднюю температуру в Минске и Варшаве за неделю',
      decided,
      gate,
    )
    const frame = intent?.frame ?? gate.frame
    expect(frame).toMatchObject({
      metric: 'weather.temperature',
      mode: 'compare',
    })
    expect(['avg', 'avg' as const]).toContain(frame?.aggregate)
  })
})

describe('производные сравнения: живой ответ', () => {
  it('разница температур отвечает числом с единицей и пояснением', async () => {
    const asking = await resolveAsk('на сколько градусов в Минске холоднее Варшавы сейчас')
    expect(asking.outcome).toBe('ANSWER')
    expect(asking.frame).toMatchObject({ derive: 'DIFF', mode: 'COMPARE' })
    expect(asking.answer?.label).toContain('разница')
    expect(asking.answer?.unit).toBe('°C')
    expect(asking.answer?.value).toMatch(/^\d/)
    expect(asking.answer?.detail).toContain('Минск')
    expect(asking.answer?.detail).toContain('Варшава')
    expect(asking.understood).toContain('разница')
  })

  it('отношение и сумма населения отвечают с подписью действия', async () => {
    const ratio = await resolveAsk('во сколько раз население Польши больше населения Литвы')
    expect(ratio.outcome).toBe('ANSWER')
    expect(ratio.frame?.derive).toBe('RATIO')
    expect(ratio.answer?.label).toContain('отношение')
    expect(ratio.answer?.unit).toMatch(/^раз/)
    expect(ratio.answer?.value).toMatch(/^\d/)

    const sum = await resolveAsk('сколько всего людей живёт в Польше и Германии')
    expect(sum.outcome).toBe('ANSWER')
    expect(sum.frame?.derive).toBe('SUM')
    expect(sum.answer?.label).toContain('сумма')
    expect(sum.answer?.value).toMatch(/^\d/)
  })

  it('обычное сравнение температуры отвечает списком, а не отказывает', async () => {
    const asking = await resolveAsk('сравни температуру в Минске и Варшаве сейчас')
    expect(asking.outcome).toBe('ANSWER')
    expect(asking.frame).toMatchObject({ mode: 'COMPARE', aggregate: 'LAST' })
    expect(asking.answer?.unit).toBe('°C')
    expect(asking.answer?.items?.length).toBe(2)
  })
})
