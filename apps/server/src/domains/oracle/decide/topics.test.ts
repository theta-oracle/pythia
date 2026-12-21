import { describe, expect, it } from 'vitest'

import { decide } from './decide.js'
import { translateTopic } from './dicts.js'
import { passGates } from './gates.js'

describe('словарь тем ленты: расширенные темы и синонимы', () => {
  it('переводит экономику, политику, климат, космос и технологии', () => {
    expect(translateTopic('санкции')).toBe('sanctions')
    expect(translateTopic('Климата')).toBe('climate')
    expect(translateTopic('электромобили')).toBe('electric vehicles')
    expect(translateTopic('квантовые вычисления')).toBe('quantum computing')
    expect(translateTopic('социальные сети')).toBe('social media')
    expect(translateTopic('искусственный интеллект')).toBe('ai')
    expect(translateTopic('неизвестноеслово')).toBeNull()
  })

  it('вопрос о ленте с новой темой даёт английскую тему в рамке', () => {
    for (const [question, topic] of [
      ['Сколько новостей про санкции за неделю', 'sanctions'],
      ['Сколько новостей было про электромобили', 'electric vehicles'],
      ['истории про квантовые вычисления за месяц', 'quantum computing'],
      ['сколько новостей про климат', 'climate'],
    ] as const) {
      const gate = passGates(decide(question))
      expect(gate.outcome, question).toBe('answer')
      expect(gate.frame?.metric, question).toBe('hn.stories')
      expect(gate.frame?.entities, question).toEqual({ topic: [topic] })
    }
  })
})
