/**
 * Резолверы самопроверки и журналов оракула: сводка последнего прогона,
 * страницы журналов. Расчётов здесь нет — только чтение oracle_checks и
 * oracle_questions.
 */

import {
  countOracleQuestions,
  getLastOracleCheckRun,
  getOracleChecks,
  type OracleCheckRow,
} from '../../db.js'
import { loadOracleCertificate } from './certificate.js'

/** Статус рамки самопроверки в форме GraphQL-перечисления. */
type CheckStatus = 'ANSWER' | 'UNKNOWN' | 'ERROR'

/** Статус строки журнала → перечисление схемы. */
function statusToGraphQL(status: string): CheckStatus {
  switch (status) {
    case 'answer':
      return 'ANSWER'
    case 'error':
      return 'ERROR'
    default:
      return 'UNKNOWN'
  }
}

/** Строка журнала проверок → поля GraphQL. */
function checkToGraphQL(row: OracleCheckRow) {
  return {
    ranAt: row.ran_at,
    metric: row.metric,
    aggregate: row.aggregate,
    status: statusToGraphQL(row.status),
    ms: row.ms,
    error: row.error,
  }
}

/** limit аргумента → безопасная граница (по умолчанию 50, сверху 200). */
function clampLimit(limit: number | null | undefined, fallback = 50): number {
  return Math.min(Math.max(limit ?? fallback, 1), 200)
}

export const oracleHealthResolvers = {
  Query: {
    oracleHealth: () => {
      const run = getLastOracleCheckRun()
      const questions = countOracleQuestions()
      return {
        checked: run != null,
        ranAt: run?.ranAt ?? null,
        prevCheckAt: run?.prevCheckAt ?? null,
        total: run?.total ?? 0,
        answered: run?.answered ?? 0,
        unknown: run?.unknown ?? 0,
        errors: run?.errors ?? 0,
        maxMs: run == null || run.total === 0 ? null : run.maxMs,
        avgMs: run == null || run.total === 0 ? null : run.avgMs,
        slow:
          run == null
            ? []
            : run.slow.map((entry) => ({
                ranAt: run.ranAt,
                metric: entry.metric,
                aggregate: entry.aggregate,
                status: statusToGraphQL(entry.status),
                ms: entry.ms,
                error: null,
              })),
        questionsTotal: questions.total,
        unansweredTotal: questions.unanswered,
        certificate: loadOracleCertificate(),
      }
    },
    oracleChecks: (
      _parent: unknown,
      args: { limit?: number | null; onlyProblems?: boolean | null },
    ) => getOracleChecks(clampLimit(args.limit), args.onlyProblems === true).map(checkToGraphQL),
  },
}
