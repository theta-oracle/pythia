import { describe, expect, it } from 'vitest'

import {
  bestWindowInsight,
  carbonIndexLabel,
  currentCarbonInsight,
  pluralIntervals,
  windShareInsight,
} from './insights.js'

describe('правила наблюдений углеродоёмкости', () => {
  it('оценка: категория оператора важнее порогов', () => {
    expect(carbonIndexLabel(213, 'moderate')).toBe('умеренная')
    expect(carbonIndexLabel(213, 'low')).toBe('низкая')
    expect(carbonIndexLabel(213, 'very high')).toBe('очень высокая')
    expect(carbonIndexLabel(80, null)).toBe('низкая')
    expect(carbonIndexLabel(150, null)).toBe('умеренная')
    expect(carbonIndexLabel(250, null)).toBe('высокая')
    expect(carbonIndexLabel(350, null)).toBe('очень высокая')
  })

  it('текущая углеродоёмкость: значение, единицы и интервал', () => {
    const result = currentCarbonInsight({
      intervalFrom: '2026-12-08T07:00Z',
      actual: 213,
      indexName: 'moderate',
    })
    expect(result?.title).toBe('Углеродоёмкость сейчас: 213 — умеренная')
    expect(result?.detail).toContain('213 гCO₂/кВт·ч')
    expect(result?.detail).toContain('8 декабря, 07:00')
    expect(result?.refId).toBe('2026-12-08T07:00Z')
    expect(currentCarbonInsight(null)).toBeNull()
  })

  it('самый чистый интервал ближайших суток: без повтора «ближайшие сутки»', () => {
    const result = bestWindowInsight({ intervalFrom: '2026-12-08T14:00Z', forecast: 41 })
    expect(result?.title).toBe('Самый чистый интервал ближайших суток — 8 декабря, 14:00 UTC')
    expect(result?.title).not.toContain('окно')
    // Окно названо в заголовке — в деталях повторного оборота нет.
    expect(result?.detail).toContain('41')
    expect(result?.detail).not.toContain('ближайшие сутки')
    expect(result?.refId).toBe('2026-12-08T14:00Z')
    expect(bestWindowInsight(null)).toBeNull()
  })

  it('доля ветра за сутки: средняя и число интервалов со склонением', () => {
    const result = windShareInsight({ avgPerc: 32.4, intervals: 34 })
    expect(result?.title).toContain('32,4 %')
    expect(result?.detail).toContain('за последние 24 часа (34 интервала)')
    expect(result?.detail).not.toContain('посчитанным фактом')
    expect(windShareInsight({ avgPerc: 32.4, intervals: 0 })).toBeNull()
    expect(pluralIntervals(1)).toBe('интервал')
    expect(pluralIntervals(3)).toBe('интервала')
    expect(pluralIntervals(11)).toBe('интервалов')
    expect(pluralIntervals(24)).toBe('интервала')
    expect(pluralIntervals(46)).toBe('интервалов')
  })
})
