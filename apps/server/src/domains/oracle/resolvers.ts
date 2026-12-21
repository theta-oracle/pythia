/**
 * Резолверы оракула: рамка из GraphQL-перечислений → рамка движка, каталог —
 * из реестра описателей. Распознавание вопроса сюда не входит.
 */

import {
  catalogForGraphQL,
  type Aggregate,
  type AnswerMode,
  type Frame,
  type OracleAnswer,
  type Period,
} from './catalog.js'
import { answerFrame } from './engine.js'

interface PeriodInput {
  kind: string
  days?: number | null
  year?: number | null
  month?: number | null
  weekday?: number | null
}

export interface FrameInput {
  metric: string
  aggregate: string
  period: PeriodInput
  entities?: Partial<Record<string, string[]>> | null
  mode?: string | null
  direction?: string | null
  derive?: string | null
}

const PERIOD_KINDS: Record<string, Period['kind']> = {
  NOW: 'now',
  TODAY: 'today',
  YESTERDAY: 'yesterday',
  TOMORROW: 'tomorrow',
  DAY_AFTER_TOMORROW: 'dayAfterTomorrow',
  LAST_DAYS: 'lastDays',
  NEXT_DAYS: 'nextDays',
  WEEKDAY: 'weekday',
  WEEKEND: 'weekend',
  MONTH: 'month',
  YEAR: 'year',
}

const ENTITY_KINDS: ReadonlyArray<keyof NonNullable<Frame['entities']>> = [
  'location',
  'currency',
  'country',
  'economy',
  'fuel',
  'project',
  'package',
  'topic',
  'team',
]

/** Рамка из GraphQL-входа: перечисления → строковые идентификаторы движка. */
export function frameFromInput(input: FrameInput): Frame {
  // Только собственные ключи: «constructor»/«toString» не должны находить
  // одноимённые свойства прототипа и проходить как вид периода.
  const kind = Object.prototype.hasOwnProperty.call(PERIOD_KINDS, input.period.kind)
    ? PERIOD_KINDS[input.period.kind]
    : undefined
  if (kind == null) {
    throw new Error(`Неизвестный вид периода: ${input.period.kind}`)
  }
  let period: Period
  if (kind === 'lastDays' || kind === 'nextDays') {
    period = { kind, days: input.period.days ?? 7 }
  } else if (kind === 'weekday') {
    period = { kind, weekday: input.period.weekday ?? 1 }
  } else if (kind === 'month') {
    period = {
      kind,
      year: input.period.year ?? new Date().getUTCFullYear(),
      month: input.period.month ?? 1,
    }
  } else if (kind === 'year') {
    period = { kind, year: input.period.year ?? new Date().getUTCFullYear() }
  } else {
    period = { kind }
  }
  const entities: Frame['entities'] = {}
  for (const entityKind of ENTITY_KINDS) {
    const values = input.entities?.[entityKind]
    if (values != null && values.length > 0) {
      entities[entityKind] = [...values]
    }
  }
  return {
    metric: input.metric,
    aggregate: input.aggregate.toLowerCase() as Aggregate,
    period,
    entities,
    mode: (input.mode == null ? 'value' : input.mode.toLowerCase()) as AnswerMode,
    direction:
      input.direction == null ? null : input.direction.toLowerCase() === 'down' ? 'down' : 'up',
    ...(input.derive == null
      ? {}
      : { derive: input.derive.toLowerCase() as Frame['derive'] & string }),
  }
}

/** Ответ для GraphQL: тот же payload, но статус в форме перечисления. */
type GraphQLAnswer = Omit<OracleAnswer, 'status'> & { status: 'ANSWER' | 'UNKNOWN' }

/** Статус движка → GraphQL-перечисление. */
function statusToGraphQL(status: OracleAnswer['status']): 'ANSWER' | 'UNKNOWN' {
  return status === 'answer' ? 'ANSWER' : 'UNKNOWN'
}

export const oracleResolvers = {
  Query: {
    oracleAnswer: async (_parent: unknown, args: { frame: FrameInput }): Promise<GraphQLAnswer> => {
      const answer = await answerFrame(frameFromInput(args.frame))
      return { ...answer, status: statusToGraphQL(answer.status) }
    },
    oracleCatalog: () => catalogForGraphQL(),
  },
}
