/**
 * Случайный новый домен-источник PyPI Stats (`src-pypi`) в решателе Femida:
 * пакеты, скачивания, периоды, агрегаты, сравнение, рейтинг и честные границы.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const gateOf = (question: string) => passGates(decide(question))
const frameFull = (question: string): Frame | null => gateOf(question).frame

describe('PyPI Stats: пакеты и скачивания', () => {
  it('сколько скачиваний у пакета за период — сумма окна по пакету', () => {
    const week = frameFull('сколько скачиваний у requests за неделю')
    expect(week?.metric).toBe('pypi.downloads')
    expect(week?.aggregate).toBe('sum')
    expect(week?.period).toEqual({ kind: 'lastDays', days: 7 })
    expect(week?.entities.package).toEqual(['requests'])

    const month = frameFull('сколько загрузок библиотеки pandas за месяц')
    expect(month?.metric).toBe('pypi.downloads')
    expect(month?.period).toEqual({ kind: 'lastDays', days: 30 })
    expect(month?.entities.package).toEqual(['pandas'])
  })

  it('среднее, максимум, минимум и изменение — действия над рядом', () => {
    expect(frameFull('средние скачивания pytest за неделю')?.aggregate).toBe('avg')
    expect(frameFull('какой максимум скачиваний у requests за месяц')?.aggregate).toBe('max')
    expect(frameFull('минимальные скачивания pandas за неделю')?.aggregate).toBe('min')

    const change = frameFull('на сколько процентов изменились скачивания numpy за месяц')
    expect(change?.metric).toBe('pypi.downloads')
    expect(change?.aggregate).toBe('change')
    expect(change?.period).toEqual({ kind: 'lastDays', days: 30 })

    const quarter = frameFull('скачивания torch за квартал')
    expect(quarter?.metric).toBe('pypi.downloads')
    expect(quarter?.period).toEqual({ kind: 'lastDays', days: 90 })
  })

  it('сравнение и рейтинг пакетов: явное сравнение, пара, топ и лидер', () => {
    const compare = frameFull('сравни скачивания requests и numpy')
    expect(compare?.metric).toBe('pypi.downloads')
    expect(compare?.aggregate).toBe('compare')
    expect(compare?.mode).toBe('compare')
    expect([...(compare?.entities.package ?? [])].sort()).toEqual(['numpy', 'requests'])

    const pair = frameFull('какой пакет скачивают больше — requests или numpy')
    expect(pair?.metric).toBe('pypi.downloads')
    expect(pair?.mode).toBe('rank')
    expect(pair?.entities.package).toEqual(['requests', 'numpy'])

    const top = frameFull('топ пакетов python')
    expect(top?.metric).toBe('pypi.downloads')
    expect(top?.mode).toBe('rank')
    expect(top?.aggregate).toBe('sum')

    const leader = frameFull('у какого пакета больше всего загрузок за месяц')
    expect(leader?.metric).toBe('pypi.downloads')
    expect(leader?.mode).toBe('rank')
    expect(leader?.aggregate).toBe('max')

    const popular = frameFull('популярные python пакеты')
    expect(popular?.metric).toBe('pypi.downloads')
    expect(popular?.mode).toBe('rank')
  })

  it('скачивания python-пакетов без имени — сумма по всем пакетам, а не тишина', () => {
    const all = frameFull('скачивания python-пакетов за неделю')
    expect(all?.metric).toBe('pypi.downloads')
    expect(all?.aggregate).toBe('sum')
    expect(all?.entities).toEqual({})
  })

  it('неизвестный пакет — отказ о пакете, «про Python» остаётся темой ленты', () => {
    const unknown = gateOf('сколько скачиваний у superlib')
    expect(unknown.outcome).toBe('refuse')
    expect(unknown.reason).toContain('пакета')

    const story = gateOf('Самый обсуждаемый пост про Python за неделю — чё по комментариям?')
    expect(story.outcome).toBe('answer')
    expect(story.frame?.metric).toBe('hn.comments')
    expect(story.frame?.entities.topic).toEqual(['python'])
  })

  it('прошлое и будущее вне данных — рамка pypi без выдумки значения', () => {
    const past = frameFull('сколько скачиваний у requests за 2020 год')
    expect(past?.metric).toBe('pypi.downloads')
    expect(past?.period).toEqual({ kind: 'year', year: 2020 })

    const future = frameFull('сколько скачиваний у requests в 2027 году')
    expect(future?.metric).toBe('pypi.downloads')
    expect(future?.period).toEqual({ kind: 'year', year: 2027 })
  })
})
