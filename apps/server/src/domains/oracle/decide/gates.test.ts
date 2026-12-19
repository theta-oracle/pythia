import { describe, expect, it } from 'vitest'

import { decide } from './decide.js'
import { passGates } from './gates.js'
import { resolveAsk } from '../ask.js'

describe('ворота — по строке на случай таблицы', () => {
  it('названа неизвестная сущность — отказ со словом, видом и «что знаю»', () => {
    const gate = passGates(decide('какая погода в Лиссабоне'))
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason).toContain('Лиссабоне')
    expect(gate.reason).toContain('места')
    expect(gate.known).toContain('Минск')
    // Словарь локаций вырос до пятнадцати городов: «что знаю» обрезается до 12 значений.
    expect(gate.known.some((entry) => entry.startsWith('и ещё'))).toBe(true)
  })

  it('вне данных — отказ, тишина или уточнение без ответа', () => {
    // восьмой круг: «кто выиграл матч» — род без величины. Пока спорта в
    // каталоге не было — тишина; теперь домен знает «матч» — честное
    // уточнение (карточка с альтернативами величин) вместо ответа.
    const gate = passGates(decide('кто выиграл матч'))
    expect(['none', 'refuse', 'clarify']).toContain(gate.outcome)
    expect(gate.outcome === 'answer').toBe(false)
    if (gate.outcome === 'refuse') {
      expect(gate.reason).toContain('вне данных')
      expect(gate.known.length).toBeGreaterThan(3)
    }
  })

  it('приветствие — вежливый отказ', () => {
    const gate = passGates(decide('привет'))
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason).toContain('Привет')
  })

  it('показатель не назван — тишина без карточки', () => {
    const gate = passGates(decide('сколько в Минске'))
    expect(gate.outcome).toBe('none')
    expect(gate.frame).toBeNull()
  })

  it('уверенность ниже нижнего порога: с свидетельствами — уточнение, без них — тишина', () => {
    const decided = decide('какая температура воздуха в Минске сейчас')
    decided.metric.confidence = 0.05
    expect(passGates(decided).outcome).toBe('clarify')
    expect(passGates(decide('сколько в Минске')).outcome).toBe('none')
  })

  it('уверенность в середине шкалы — уточнение с рамкой догадки и двумя вариантами', () => {
    const decided = decide('какая температура воздуха в Минске сейчас')
    decided.metric.confidence = 0.25
    const gate = passGates(decided)
    expect(gate.outcome).toBe('clarify')
    expect(gate.frame?.metric).toBe('weather.temperature')
    expect(gate.alternatives.length).toBeGreaterThan(0)
    expect(gate.alternatives[0]?.axis).toBe('metric')
    expect(gate.alternatives[0]?.frame.metric.length).toBeGreaterThan(0)
  })

  it('сущность не потребляется показателем — отказ чужого вида', () => {
    // восьмой круг: «Минск» — не валюта; перестановка на другой предмет
    // (ближайшее землетрясение, погода) ответом не является
    const gate = passGates(decide('какой курс в Минске'))
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason).toContain('Минск')
  })

  it('агрегат не поддерживается — уточнение: что умеет и кто умеет', () => {
    const gate = passGates(decide('сколько было пыли pm10 в Варшаве'))
    expect(gate.outcome).toBe('clarify')
    expect(gate.reason).toContain('не умеет')
    expect(gate.reason).toContain('умею')
    expect(gate.alternatives[0]?.axis).toBe('aggregate')
    expect(gate.alternatives[0]?.frame.metric).toBe('air.pm10')
  })

  it('периода нет в данных («на следующей неделе») — честный отказ', () => {
    const gate = passGates(decide('температура на следующей неделе'))
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason).toContain('следующая неделя')
  })

  it('всё чисто — ответ с рамкой и строкой «Понято»', () => {
    const gate = passGates(decide('какая температура воздуха в Минске сейчас'))
    expect(gate.outcome).toBe('answer')
    expect(gate.frame).not.toBeNull()
    expect(gate.understood.join(' · ')).toContain('температура воздуха')
    expect(gate.understood.join(' · ')).toContain('Минск')
  })
})

describe('конвейер «спросить»', () => {
  it('исход отражает ворота, ответ движка приходит карточкой', async () => {
    const asking = await resolveAsk('какая температура воздуха в Минске сейчас')
    expect(asking.outcome).toBe('ANSWER')
    expect(asking.answer?.status).toBe('ANSWER')
    expect(asking.answer?.value.length).toBeGreaterThan(0)
    expect(asking.frame?.metric).toBe('weather.temperature')
    const decision = JSON.parse(asking.decision ?? '{}') as Record<string, unknown>
    expect(Object.keys(decision).sort()).toEqual(
      [
        'aggregate',
        'compare',
        'entities',
        'frame',
        'metric',
        'ms',
        'outOfScope',
        'period',
        'rank',
        'source',
        'unknownEntity',
        'unexplained',
      ].sort(),
    )
    expect(Object.keys(decision.metric as object).sort()).toEqual(
      ['choice', 'confidence', 'probabilities'].sort(),
    )
    expect(Object.keys(decision.aggregate as object).sort()).toEqual(
      ['choice', 'confidence', 'explicit'].sort(),
    )
    expect(typeof decision.ms).toBe('number')
  })

  it('незнакомый период в живом конвейере — отказ с причиной', async () => {
    const asking = await resolveAsk('температура воздуха в Минске на следующей неделе')
    expect(asking.outcome).toBe('REFUSE')
    expect(asking.reason).toContain('следующая неделя')
  })

  it('периода нет в данных — отказ с причиной движка', async () => {
    const asking = await resolveAsk('курс доллара завтра')
    expect(asking.outcome).toBe('REFUSE')
    expect((asking.reason ?? '').length).toBeGreaterThan(8)
  })
})
