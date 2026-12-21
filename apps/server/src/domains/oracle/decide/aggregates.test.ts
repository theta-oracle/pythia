import { describe, expect, it } from 'vitest'

import { polarAggregate, scanAggregates } from './aggregates.js'
import { isStopWord } from './dicts.js'
import { normalizeQuestion } from './text.js'
import type { Aggregate } from '../catalog.js'

/** Скан фразы: какие действия названы (без повторов). */
function hits(text: string): Aggregate[] {
  return [
    ...new Set(
      scanAggregates(normalizeQuestion(text), isStopWord).hits.map((hit) => hit.aggregate),
    ),
  ]
}

describe('общий словарь действий', () => {
  it('сколько было — счёт; сколько стоит и сколько будет — значение', () => {
    expect(hits('сколько было землетрясений')).toEqual(['count'])
    expect(hits('сколько стоит доллар')).toEqual(['last'])
    expect(hits('сколько будет градусов завтра')).toEqual(['last'])
    expect(hits('сколько историй случилось на хн')).toEqual(['count'])
    expect(hits('количество записей')).toEqual(['count'])
    // голое «сколько» — слабый счёт: у ряда-величины это просьба значения,
    // счётом командует только «было / случилось / количество»
    expect(hits('сколько историй на хн')).toEqual(['count'])
    expect(hits('сколько-нибудь было простых вопросов')).toEqual(['count'])
  })

  it('среднее, максимум и минимум во всех формах', () => {
    expect(hits('средняя температура')).toEqual(['avg'])
    expect(hits('в среднем за неделю')).toEqual(['avg'])
    expect(hits('максимальный порыв')).toEqual(['max'])
    expect(hits('пик температуры')).toEqual(['max'])
    expect(hits('рекордный ветер')).toEqual(['max'])
    expect(hits('минимальный курс')).toEqual(['min'])
    expect(hits('наименьшая доля')).toEqual(['min'])
    expect(hits('сумма осадков')).toEqual(['sum'])
  })

  it('изменение, относительно обычного, лучшее время, сравнение', () => {
    expect(hits('насколько изменился курс')).toEqual(['change'])
    expect(hits('валюты подорожали')).toEqual(['change'])
    expect(hits('истории подешевели')).toEqual(['change'])
    expect(hits('холоднее обычного')).toEqual(['vs_normal'])
    expect(hits('относительно нормы')).toEqual(['vs_normal'])
    expect(hits('нормально дышать в Праге')).toEqual([])
    expect(hits('лучшее время для прогулки')).toEqual(['best_time'])
    expect(hits('когда чище')).toEqual(['best_time'])
    expect(hits('когда выгоднее')).toEqual(['best_time'])
    expect(hits('сравнение городов')).toEqual(['compare'])
    expect(hits('доллар против евро')).toEqual(['compare'])
  })

  it('самая популярная — запись-рекорд', () => {
    expect(hits('самая популярная статья')).toEqual(['top'])
    expect(hits('какая запись самая обсуждаемая')).toEqual(['top'])
    expect(hits('топ историй')).toEqual(['top'])
    expect(hits('набрал больше всего очков')).toEqual(['top'])
    // «хуже / лучше всего» — полярное слово + ранжирование, сторона по worse.
    const worst = scanAggregates(normalizeQuestion('когда было хуже всего'), isStopWord)
    expect(worst.rank).toBe(1)
    expect(worst.polar?.side).toBe('bad')
    const best = scanAggregates(normalizeQuestion('когда было лучше всего'), isStopWord)
    expect(best.polar?.side).toBe('good')
  })

  it('стоп-слова не триггерят словарь', () => {
    expect(hits('насколько изменилась погода')).toEqual(['change'])
    expect(hits('сколько-нибудь было простых вопросов')).toEqual(['count'])
  })
})

describe('полярные слова и worse показателя', () => {
  it('сторона вопроса + worse дают максимум или минимум', () => {
    // хуже = выше: хорошая сторона — это минимум, плохая — максимум
    expect(polarAggregate('good', 'higher')).toBe('min')
    expect(polarAggregate('bad', 'higher')).toBe('max')
    // хуже = ниже: хорошая сторона — максимум, плохая — минимум
    expect(polarAggregate('good', 'lower')).toBe('max')
    expect(polarAggregate('bad', 'lower')).toBe('min')
    // направление не фиксировано: «тёплый» → максимум, «холодный» → минимум
    expect(polarAggregate('good', null)).toBe('max')
    expect(polarAggregate('bad', null)).toBe('min')
  })

  it('сторона распознаётся в вопросе, включая сравнительную форму', () => {
    const dirty = scanAggregates(normalizeQuestion('какой город самый грязный'), isStopWord)
    expect(dirty.polar?.side).toBe('bad')
    const clean = scanAggregates(normalizeQuestion('где воздух чище'), isStopWord)
    expect(clean.polar?.side).toBe('good')
    const cold = scanAggregates(normalizeQuestion('самая холодная ночь'), isStopWord)
    expect(cold.polar?.side).toBe('bad')
    const warm = scanAggregates(normalizeQuestion('самое тёплое утро'), isStopWord)
    expect(warm.polar?.side).toBe('good')
  })

  it('полярность рейтинга: больше всех — максимум, меньше всех — минимум', () => {
    expect(hits('больше всех голосов')).toEqual(['max'])
    expect(hits('меньше всех ошибок')).toEqual(['min'])
  })

  it('лучшее время по глаголу: «когда поехать» — лучшее время', () => {
    const scan = scanAggregates(normalizeQuestion('когда лучше поехать в Британию'), isStopWord)
    expect(scan.when).toBe(true)
    expect(scan.whenVerb).toBe(true)
    expect(hits('в какое время углеродоёмкость ниже')).toEqual(['best_time'])
  })

  it('ранжирование, сравнение и направление', () => {
    const rank = scanAggregates(normalizeQuestion('какая валюта самая сильная'), isStopWord)
    expect(rank.rank).toBe(1)
    expect(scanAggregates(normalizeQuestion('какое топливо лидирует'), isStopWord).rank).toBe(1)
    expect(scanAggregates(normalizeQuestion('больше всех голосов'), isStopWord).rank).toBe(1)
    const compare = scanAggregates(normalizeQuestion('сравни Минск и Варшаву'), isStopWord)
    expect(compare.compare).toBe(1)
    expect(scanAggregates(normalizeQuestion('в Минске или Варшаве'), isStopWord).compare).toBe(1)
    const down = scanAggregates(normalizeQuestion('какие валюты подешевели'), isStopWord)
    expect(down.direction).toBe('down')
    const up = scanAggregates(normalizeQuestion('какие выросли'), isStopWord)
    expect(up.direction).toBe('up')
  })

  it('«когда» с полярной стороной — пометка когда', () => {
    const when = scanAggregates(normalizeQuestion('когда в Британии будет чище'), isStopWord)
    expect(when.when).toBe(true)
    expect(when.polar?.side).toBe('good')
  })
})
