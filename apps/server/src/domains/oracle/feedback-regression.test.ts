/**
 * Храповик обратной связи: каждый кейс из `feedback-cases.json` — минимальный
 * регрессионный тест вопроса, на который пожаловались («Ответ неверный»).
 * Кейс ломает проверку, пока оракул всё ещё отвечает запрещённой рамкой;
 * отклонённые (`dismissed`) не проверяются. Обновление кейсов —
 * `pnpm femida:feedback`.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { feedbackCaseVerdict, parseFeedbackCasesFile } from './feedback-cases.js'

const file = parseFeedbackCasesFile(
  readFileSync(new URL('./feedback-cases.json', import.meta.url), 'utf8'),
)

describe('обратная связь → регрессионные кейсы', () => {
  it('фикстура валидна и идентификаторы уникальны', () => {
    expect(file.version).toBe(1)
    expect(new Set(file.cases.map((item) => item.id)).size).toBe(file.cases.length)
    for (const item of file.cases) {
      expect(item.q.length, item.id).toBeGreaterThanOrEqual(2)
      expect(item.forbidden.metric.length, item.id).toBeGreaterThan(0)
    }
  })

  it('ни один активный кейс не воспроизводит ответ, на который пожаловались', () => {
    const failures = file.cases
      .map((item) => ({ item, verdict: feedbackCaseVerdict(item) }))
      .filter(({ verdict }) => verdict.status === 'reproduced')
      .map(
        ({ item, verdict }) =>
          `${item.id} «${item.q}»${item.comment == null ? '' : ` («${item.comment}»)`}: ${verdict.reason}`,
      )
    expect(failures).toEqual([])
  })
})
