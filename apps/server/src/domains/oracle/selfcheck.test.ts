/**
 * Тесты самопроверки оракула. База — временный файл: db.ts читает
 * PYTHIA_DB_PATH при первом импорте, поэтому окружение задаётся до
 * динамических импортов приложения, а витестируемые прогоны не трогают
 * живую базу разработчика.
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

process.env.PYTHIA_DB_PATH = join(mkdtempSync(join(tmpdir(), 'pythia-selfcheck-')), 'test.db')

// answerFrame оборачивается vi.fn: один тест подсовывает отказ, остальные
// идут через настоящий движок.
vi.mock('./engine.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./engine.js')>()
  return { ...actual, answerFrame: vi.fn(actual.answerFrame) }
})

const { answerFrame } = await import('./engine.js')
const { defaultFrameFor, runSelfCheck } = await import('./selfcheck.js')
const { ENTITY_VALUES, metricCatalog } = await import('./catalog.js')
// db.js тоже динамически: статический импорт вычислился бы до присвоения
// PYTHIA_DB_PATH и указал бы тестам на живую базу разработчика.
const {
  ORACLE_CHECK_RUNS_TO_KEEP,
  ORACLE_QUESTIONS_TO_KEEP,
  countOracleQuestions,
  getDb,
  getLastOracleCheckRun,
  getOracleChecks,
  getOracleUnanswered,
  logOracleChecks,
  logOracleQuestion,
  pruneOracleLogs,
} = await import('../../db.js')

// 8 декабря 2026, 13:25 UTC — как в остальных тестах домена.
const NOW = Date.parse('2026-12-08T13:25:00.000Z')

/** Число прогонов в журнале проверок. */
function distinctRuns(): number {
  return (
    getDb().prepare('SELECT count(DISTINCT ran_at) AS c FROM oracle_checks').get() as {
      c: number
    }
  ).c
}

/** Все метки прогонов от новых к старым. */
function runStamps(): string[] {
  return (
    getDb()
      .prepare('SELECT DISTINCT ran_at FROM oracle_checks ORDER BY ran_at DESC')
      .all() as Array<{ ran_at: string }>
  ).map((row) => row.ran_at)
}

describe('рамка по умолчанию', () => {
  it('период описателя, первое значение вида сущности, форма «значение»', () => {
    const temperature = metricCatalog.find((metric) => metric.id === 'weather.temperature')
    expect(temperature).not.toBeNull()
    const frame = defaultFrameFor(temperature!, 'avg')
    expect(frame).toEqual({
      metric: 'weather.temperature',
      aggregate: 'avg',
      period: temperature!.defaultPeriod,
      entities: { location: [ENTITY_VALUES.location[0]!.value] },
      mode: 'value',
      direction: null,
    })
  })

  it('показатель без сущностей — рамка без entities; compare — форма compare', () => {
    const meta = metricCatalog.find((metric) => metric.id === 'meta.records')
    expect(meta).not.toBeNull()
    expect(defaultFrameFor(meta!, 'count').entities).toEqual({})
    expect(defaultFrameFor(meta!, 'compare').mode).toBe('compare')
    expect(defaultFrameFor(meta!, 'count').mode).toBe('value')
  })

  it('самопроверка берёт сущность, доступную источнику', () => {
    const marine = metricCatalog.find((metric) => metric.id === 'marine.wave_height')
    const eurostat = metricCatalog.find((metric) => metric.id === 'eurostat.inflation')
    const holidays = metricCatalog.find((metric) => metric.id === 'holidays.count')
    expect(marine).not.toBeNull()
    expect(eurostat).not.toBeNull()
    expect(holidays).not.toBeNull()
    expect(defaultFrameFor(marine!, 'last').entities).toEqual({ location: ['oslo'] })
    expect(defaultFrameFor(eurostat!, 'avg').entities).toEqual({ economy: ['DEU'] })
    expect(defaultFrameFor(holidays!, 'count').entities).toEqual({ economy: ['POL'] })
  })

  it('каждая рамка — по агрегату из supports: всего рамок = Σ supports', () => {
    const total = metricCatalog.reduce((sum, metric) => sum + metric.supports.length, 0)
    const frames = metricCatalog.flatMap((metric) =>
      metric.supports.map((aggregate) => defaultFrameFor(metric, aggregate)),
    )
    expect(frames).toHaveLength(total)
    for (const frame of frames) {
      expect(frame.metric.length).toBeGreaterThan(0)
    }
  })
})

describe('прогон самопроверки', () => {
  it('сводка и журнал: все рамки одного прогона под одной меткой', async () => {
    const summary = await runSelfCheck(NOW)
    expect(summary).not.toBeNull()
    const expected = metricCatalog.reduce((sum, metric) => sum + metric.supports.length, 0)
    expect(summary!.ranAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(summary!.total).toBe(expected)
    expect(summary!.answered + summary!.unknown + summary!.errors).toBe(expected)
    expect(summary!.errors).toBe(0)
    expect(summary!.maxMs).toBeGreaterThanOrEqual(0)
    expect(summary!.avgMs).toBeLessThanOrEqual(summary!.maxMs)
    expect(summary!.slow).toHaveLength(Math.min(5, expected))
    for (const slow of summary!.slow) {
      expect(slow.ms).toBeLessThanOrEqual(summary!.maxMs)
    }
    // один прогон — одно значение ran_at, все строки под ним
    expect(distinctRuns()).toBe(1)
    expect(runStamps()).toEqual([summary!.ranAt])
    const rows = getOracleChecks(10_000, false)
    expect(rows).toHaveLength(expected)
    const run = getLastOracleCheckRun()
    expect(run?.ranAt).toBe(summary!.ranAt)
    expect(run?.prevCheckAt).toBeNull()
    expect(run?.total).toBe(expected)
    // топ-5 медленных отсортирован по времени
    const ms = summary!.slow.map((row) => row.ms)
    expect([...ms].sort((a, b) => b - a)).toEqual(ms)
  })

  it('второй прогон, пока идёт первый, не запускается', async () => {
    const first = runSelfCheck(NOW + 1_000)
    const second = await runSelfCheck(NOW + 2_000)
    expect(second).toBeNull()
    const summary = await first
    expect(summary).not.toBeNull()
    expect(distinctRuns()).toBe(2)
  })

  it('отказ рамки не покидает функцию — статус error в строке журнала', async () => {
    vi.mocked(answerFrame).mockRejectedValueOnce(new Error('тестовый отказ расчёта'))
    const summary = await runSelfCheck(NOW + 3_000)
    expect(summary).not.toBeNull()
    expect(summary!.errors).toBe(1)
    expect(summary!.answered + summary!.unknown).toBe(summary!.total - 1)
    const problem = getOracleChecks(10_000, true).find(
      (row) => row.error === 'тестовый отказ расчёта',
    )
    expect(problem?.status).toBe('error')
    expect(problem?.ran_at).toBe(summary!.ranAt)
    expect(getOracleChecks(10_000, true).every((row) => row.status !== 'answer')).toBe(true)
    vi.mocked(answerFrame).mockRestore()
  })
})

describe('чистка журналов по времени', () => {
  it('в журнале проверок остаются последние 20 прогонов', () => {
    const before = runStamps()
    // 30 синтетических прогонов, каждый старше реальных
    const synthetic: string[] = []
    for (let i = 0; i < 30; i++) {
      const ranAt = `2020-01-01T00:00:${String(i).padStart(2, '0')}.000Z`
      synthetic.push(ranAt)
      logOracleChecks([
        {
          ran_at: ranAt,
          metric: 'weather.temperature',
          aggregate: 'avg',
          status: 'answer',
          ms: 1,
          error: null,
        },
      ])
    }
    expect(distinctRuns()).toBe(before.length + 30)
    pruneOracleLogs()
    const kept = runStamps()
    expect(kept).toHaveLength(ORACLE_CHECK_RUNS_TO_KEEP)
    // остались новейшие: все реальные прогоны и хвост синтетических
    const keptSynthetic = kept.filter((stamp) => synthetic.includes(stamp))
    expect(kept.filter((stamp) => before.includes(stamp))).toEqual(before)
    // kept отсортирован от новых к старым: синтетический хвост — в обратном порядке
    expect(keptSynthetic).toEqual([...synthetic].reverse().slice(0, kept.length - before.length))
  })

  it('в журнале вопросов остаются последние 5000 строк', () => {
    const insert = getDb().prepare(
      `INSERT INTO oracle_questions (asked_at, question, outcome, metric, confidence, reason)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    const seed = getDb().transaction(() => {
      for (let i = 0; i < ORACLE_QUESTIONS_TO_KEEP + 5; i++) {
        insert.run(
          `2026-12-08T13:00:00.000Z`,
          `тестовый вопрос ${i}`,
          i % 2 === 0 ? 'CLARIFY' : 'ANSWER',
          'weather.temperature',
          0.9,
          i % 2 === 0 ? 'уточните действие' : null,
        )
      }
    })
    seed()
    pruneOracleLogs()
    const counts = countOracleQuestions()
    expect(counts.total).toBe(ORACLE_QUESTIONS_TO_KEEP)
    // хвост сохранён, голова удалена
    const oldest = getDb()
      .prepare('SELECT question FROM oracle_questions ORDER BY id ASC LIMIT 1')
      .get() as { question: string }
    expect(oldest.question).toBe(`тестовый вопрос 5`)
  })
})

describe('журнал вопросов и неотвеченные', () => {
  it('счётчики и выборка: исход не ANSWER — неотвеченный', () => {
    const counts = countOracleQuestions()
    const unanswered = getOracleUnanswered(10_000)
    expect(unanswered).toHaveLength(counts.unanswered)
    for (const row of unanswered) {
      expect(row.outcome).not.toBe('ANSWER')
    }
    expect(unanswered.every((row) => row.outcome === 'CLARIFY')).toBe(true)
  })

  it('новые строки сверху; ANSWER в выборку не попадает', () => {
    logOracleQuestion({
      asked_at: '2026-12-08T14:00:00.000Z',
      question: 'сколько записей в хранилище',
      outcome: 'ANSWER',
      metric: 'meta.records',
      confidence: 0.95,
      reason: null,
      unexplained: null,
      unknown_word: null,
      unknown_kind: null,
    })
    logOracleQuestion({
      asked_at: '2026-12-08T14:01:00.000Z',
      question: 'а что с погодой на Марсе',
      outcome: 'NONE',
      metric: null,
      confidence: null,
      reason: 'показатель не угадан',
      unexplained: ['марсе'],
      unknown_word: 'марсе',
      unknown_kind: 'location',
    })
    expect(countOracleQuestions().total).toBe(ORACLE_QUESTIONS_TO_KEEP + 2)
    const unanswered = getOracleUnanswered(2)
    expect(unanswered[0]?.question).toBe('а что с погодой на Марсе')
    expect(unanswered.every((row) => row.outcome !== 'ANSWER')).toBe(true)
  })
})
