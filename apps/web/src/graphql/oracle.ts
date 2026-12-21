import { gql, type TypedDocumentNode } from '@apollo/client'

/**
 * Документы движка вопрос-ответ «Спросить»: вопрос живой речи уходит в
 * `oracleAsk` (решатель на сервере), пересчёт по готовой рамке — в
 * `oracleAnswer` без решателя. Рамка-выход и рамка-вход имеют одни поля,
 * поэтому ответ `oracleAsk` передаётся в `oracleAnswer` как есть.
 */

// ---------- Типы ответа ----------

/** Исход вопроса: ответ, уточнение, честный отказ или тишина без карточки. */
export type OracleOutcome = 'ANSWER' | 'CLARIFY' | 'REFUSE' | 'NONE'

/** Период рамки. */
export interface OraclePeriod {
  kind: string
  days: number | null
  year: number | null
  month: number | null
  weekday: number | null
}

/** Сущности рамки по видам; пустые списки — все значения вида. */
export interface OracleEntities {
  location: string[]
  currency: string[]
  country: string[]
  economy: string[]
  fuel: string[]
  project: string[]
  package: string[]
  topic: string[]
  team: string[]
}

/** Рамка, понятая решателем (выход `oracleAsk`). */
export interface OracleFrame {
  metric: string
  aggregate: string
  period: OraclePeriod
  entities: OracleEntities
  mode: string
  direction: 'UP' | 'DOWN' | null
  derive?: string | null
}

/**
 * Рамка для пересчёта `oracleAnswer`. Поля те же, что у рамки-выхода:
 * объект из ответа передаётся через {@link frameToInput} без преобразований.
 */
export interface OracleFrameInput {
  metric: string
  aggregate: string
  period: OraclePeriod
  entities: OracleEntities
  mode: string
  direction: 'UP' | 'DOWN' | null
  derive?: string | null
}

/** Строка списка ответа: по строке на сущность. */
export interface OracleAnswerItem {
  label: string
  value: string
  unit: string | null
  detail: string | null
}

/** Ответ оракула: значение или честное «не знает» с причиной. */
export interface OracleAnswer {
  status: 'ANSWER' | 'UNKNOWN'
  value: string
  unit: string | null
  label: string
  detail: string
  meta: string
  href: string
  items: OracleAnswerItem[] | null
  reason: string | null
}

/** Вариант уточнения: ось, подпись по-русски и готовая рамка варианта. */
export interface OracleAlternative {
  axis: string
  label: string
  frame: OracleFrame
}

/** Итог вопроса живой речи (выборка `ORACLE_ASK_QUERY`). */
export interface OracleAsking {
  outcome: OracleOutcome
  understood: string[]
  answer: OracleAnswer | null
  reason: string | null
  known: string[]
  alternatives: OracleAlternative[]
  frame: OracleFrame | null
}

// ---------- Документы ----------

export interface OracleAskData {
  oracleAsk: OracleAsking
}

export interface OracleAskVariables {
  question: string
  /** Прошлая понятая рамка: сервер применит чистое уточнение «а за месяц?». */
  previousFrame?: OracleFrameInput | null
}

/** Вопрос живой речи: исход, «Понято», ответ и варианты уточнения. */
export const ORACLE_ASK_QUERY: TypedDocumentNode<OracleAskData, OracleAskVariables> = gql`
  query OracleAsk($question: String!, $previousFrame: OracleFrameInput) {
    oracleAsk(question: $question, previousFrame: $previousFrame) {
      outcome
      understood
      reason
      known
      frame {
        metric
        aggregate
        period {
          kind
          days
          year
          month
          weekday
        }
        entities {
          location
          currency
          country
          economy
          fuel
          project
          package
          topic
          team
        }
        mode
        direction
        derive
      }
      answer {
        status
        value
        unit
        label
        detail
        meta
        href
        items {
          label
          value
          unit
          detail
        }
        reason
      }
      alternatives {
        axis
        label
        frame {
          metric
          aggregate
          period {
            kind
            days
            year
            month
            weekday
          }
          entities {
            location
            currency
            country
            economy
            fuel
            project
            package
            topic
            team
          }
          mode
          direction
          derive
        }
      }
    }
  }
`

export interface OracleAnswerData {
  oracleAnswer: OracleAnswer
}

export interface OracleAnswerVariables {
  frame: OracleFrameInput
}

/** Пересчёт по готовой рамке: смена периода, города, действия — без решателя. */
export const ORACLE_ANSWER_QUERY: TypedDocumentNode<OracleAnswerData, OracleAnswerVariables> = gql`
  query OracleAnswer($frame: OracleFrameInput!) {
    oracleAnswer(frame: $frame) {
      status
      value
      unit
      label
      detail
      meta
      href
      items {
        label
        value
        unit
        detail
      }
      reason
    }
  }
`

export interface OracleExamplesGroup {
  title: string
  questions: string[]
}

export interface OracleExamplesData {
  oracleCatalog: {
    examples: OracleExamplesGroup[]
  }
}

/** «Что я умею»: домены и проверенные примеры вопросов из каталога сервера. */
export const ORACLE_EXAMPLES_QUERY: TypedDocumentNode<OracleExamplesData> = gql`
  query OracleExamples {
    oracleCatalog {
      examples {
        title
        questions
      }
    }
  }
`

export interface OracleFeedbackData {
  oracleFeedback: {
    ok: boolean
    id: number
  }
}

export interface OracleFeedbackVariables {
  question: string
  frame?: OracleFrameInput | null
  comment?: string | null
}

/** Сообщить «Ответ неверный»: обезличенно, без пользователя и IP. */
export const ORACLE_FEEDBACK_MUTATION: TypedDocumentNode<
  OracleFeedbackData,
  OracleFeedbackVariables
> = gql`
  mutation OracleFeedback($question: String!, $frame: OracleFrameInput, $comment: String) {
    oracleFeedback(question: $question, frame: $frame, comment: $comment) {
      ok
      id
    }
  }
`

// ---------- Помощники карточки ----------

/**
 * Значение без служебных полей кэша Apollo: `__typename` не входит во входные
 * типы схемы, и шлюз отвергает рамку с ним (BAD_USER_INPUT).
 */
function withoutTypenames<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((entry) => withoutTypenames(entry)) as unknown as T
  }
  if (typeof value === 'object' && value !== null) {
    const clean: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      if (key !== '__typename') {
        clean[key] = withoutTypenames(entry)
      }
    }
    return clean as T
  }
  return value
}

/** Строка «Понято»: оси вопроса через « · », пустые слова пропадают. */
export function understoodLine(understood: readonly string[]): string {
  return understood.filter((part) => part.length > 0).join(' · ')
}

/** Строка «Знает»: до limit значений через запятую. */
export function knownLine(known: readonly string[], limit = 8): string {
  return known.slice(0, limit).join(', ')
}

/** Рамка-выход → вход пересчёта: та же геометрия полей, своя копия без `__typename`. */
export function frameToInput(frame: OracleFrame): OracleFrameInput {
  return withoutTypenames({
    metric: frame.metric,
    aggregate: frame.aggregate,
    period: { ...frame.period },
    entities: { ...frame.entities },
    mode: frame.mode,
    direction: frame.direction,
    ...(frame.derive == null ? {} : { derive: frame.derive }),
  })
}

/**
 * Строка «Понято» после выбора варианта: слово своей оси меняется на подпись
 * чипа. Порядок осей в `understood` — показатель, сущности, период, действие:
 * показатель стоит первым, действие — последним.
 */
export function understoodAfterChip(
  understood: readonly string[],
  axis: string,
  label: string,
): string[] {
  const parts = [...understood]
  if (parts.length === 0) {
    return [label]
  }
  if (axis === 'metric') {
    parts[0] = label
  } else if (axis === 'aggregate') {
    parts[parts.length - 1] = label
  } else {
    // сущность («Минск») — сразу за показателем, как в строке от сервера
    parts.splice(Math.min(1, parts.length), 0, label)
  }
  return parts
}
