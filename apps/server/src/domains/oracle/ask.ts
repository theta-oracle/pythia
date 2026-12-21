/**
 * Конвейер «Спросить»: нормализация → решение (решатель, кэш на 60 секунд) →
 * ворота → ответ движка по готовой рамке. Решение кэшируется по
 * нормализованному вопросу — данные меняются, поэтому ответ пересчитывается
 * каждый раз. Бюджет решателя — доли миллисекунды, без обращения к базе.
 */

import type { EntityKind, Frame, OracleAnswer } from './catalog.js'
import { findMetric } from './catalog.js'
import { answerFrame, suggestEntities } from './engine.js'
import { applyFollowUp } from './followup.js'
import type { GateAlternative } from './decide/gates.js'
import { passGates } from './decide/gates.js'
import {
  decide,
  type DecisionJson,
  type Decided,
  type DecideAux,
  UNDERSTOOD_AGGREGATE,
} from './decide/decide.js'
import { resolveFrameIntent } from './derive.js'
import { primeMorphology } from './decide/morph.js'
import { FEATURES } from './decide/params.js'
import { semanticEvidenceFor } from './decide/semantic.js'
import { llmSecondOpinion } from './decide/llm.js'
import { toPeriodInput } from './catalog.js'

/** Рамка и ответ в форме GraphQL-типов (перечисления — заглавными). */
export interface AskingFrame {
  metric: string
  aggregate: string
  period: {
    kind: string
    days: number | null
    weekday: number | null
    year: number | null
    month: number | null
  }
  entities: Record<EntityKind, string[]>
  mode: string
  direction: 'UP' | 'DOWN' | null
  derive: string | null
}

export interface AskingAnswer extends Omit<OracleAnswer, 'status'> {
  status: 'ANSWER' | 'UNKNOWN'
}

export interface AskingAlternative {
  axis: string
  label: string
  frame: AskingFrame
}

export interface Asking {
  outcome: 'ANSWER' | 'CLARIFY' | 'REFUSE' | 'NONE'
  understood: string[]
  answer: AskingAnswer | null
  reason: string | null
  known: string[]
  alternatives: AskingAlternative[]
  frame: AskingFrame | null
  decision: string
}

const ENTITY_KINDS: ReadonlyArray<EntityKind> = [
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

const CACHE_TTL_MS = 60_000
const CACHE_MAX = 200

const cache = new Map<string, { at: number; decided: Decided }>()

/** Решение из кэша (60 секунд) или свежий прогон решателя. */
function decideCached(question: string, aux: DecideAux = {}): Decided {
  const normalized = question.toLowerCase().replaceAll('ё', 'е').trim()
  // Смысловое свидетельство — часть ключа: разные уровни — разные решения.
  const key =
    aux.semantic == null
      ? normalized
      : `${normalized}︰sem:${aux.semantic.metricId}:${aux.semantic.level}`
  const hit = cache.get(key)
  const fresh = hit != null && Date.now() - hit.at < CACHE_TTL_MS
  if (fresh && hit != null) {
    return hit.decided
  }
  const decided = decide(question, undefined, aux)
  if (cache.size >= CACHE_MAX) {
    const oldest = [...cache.entries()].sort((left, right) => left[1].at - right[1].at)[0]
    if (oldest != null) {
      cache.delete(oldest[0])
    }
  }
  cache.set(key, { at: Date.now(), decided })
  return decided
}

/** Рамка движка → форма GraphQL. */
function frameToGraphQL(frame: Frame): AskingFrame {
  const entities = {} as Record<EntityKind, string[]>
  for (const kind of ENTITY_KINDS) {
    entities[kind] = [...(frame.entities[kind] ?? [])]
  }
  return {
    metric: frame.metric,
    aggregate: frame.aggregate.toUpperCase(),
    period: toPeriodInput(frame.period),
    entities,
    mode: frame.mode.toUpperCase(),
    direction: frame.direction == null ? null : frame.direction === 'down' ? 'DOWN' : 'UP',
    derive: frame.derive == null ? null : frame.derive.toUpperCase(),
  }
}

function alternativeToGraphQL(alternative: GateAlternative): AskingAlternative {
  return {
    axis: alternative.axis,
    label: alternative.label,
    frame: frameToGraphQL(alternative.frame),
  }
}

/** Главный вход: вопрос живой речи → исход, рамка и ответ. */
export async function resolveAsk(
  question: string,
  previousFrame: Frame | null = null,
): Promise<Asking> {
  const followUp = previousFrame == null ? null : applyFollowUp(question, previousFrame)
  if (followUp != null) {
    const frame = frameToGraphQL(followUp.frame)
    const decision = JSON.stringify({ source: 'followup', kind: followUp.kind, frame })
    const answer = await answerFrame(followUp.frame)
    if (answer.status === 'answer') {
      return {
        outcome: 'ANSWER',
        understood: followUp.understood,
        answer: { ...answer, status: 'ANSWER' },
        reason: null,
        known: [],
        alternatives: [],
        frame,
        decision,
      }
    }
    return {
      outcome: 'REFUSE',
      understood: followUp.understood,
      answer: null,
      reason: answer.reason ?? 'за этот период данных нет',
      known: [],
      alternatives: [],
      frame,
      decision,
    }
  }
  // Звено 1 ADR-012: морфология — примох разборов в кэш; без сервиса —
  // мгновенный выход, решатель идёт прежним путём.
  if (FEATURES.morph) {
    await primeMorphology(question)
  }
  let decided = decideCached(question)
  // Звено 2 ADR-012: смысловая близость — второй проход только там, где
  // остались необъяснённые словарём слова (до 0,3 с; недоступен — как сейчас).
  if (FEATURES.semantic && decided.unexplainedContent.length > 0) {
    const semantic = await semanticEvidenceFor(
      decided.unexplainedContent,
      decided.maxRawEvidence > 0,
    )
    if (semantic != null) {
      decided = decideCached(question, { semantic })
    }
  }
  const gate = passGates(decided)
  const decisionJson = decided.toDecisionJson() satisfies DecisionJson
  const decision = JSON.stringify(decisionJson)

  // Производные сравнения и сравнение любого показателя с двумя сущностями:
  // уточняем рамку после ворот (сами ворота и калибровка не меняются).
  const intent = resolveFrameIntent(question, decided, gate)
  if (intent != null) {
    const answer = await answerFrame(intent.frame)
    // Для производного расчёта прежнее слово действия («минимум», «сравнение»)
    // в «Понято» было бы ложным — оставляем сущности и период, добавляем суть.
    const aggregateWords = new Set(Object.values(UNDERSTOOD_AGGREGATE))
    const baseUnderstood =
      intent.frame.derive == null
        ? [...gate.understood]
        : gate.understood.filter((part) => !aggregateWords.has(part))
    const understood =
      intent.understood.length > 0 && !baseUnderstood.includes(intent.understood)
        ? [...baseUnderstood, intent.understood]
        : baseUnderstood
    if (answer.status === 'unknown') {
      return {
        outcome: 'REFUSE',
        understood,
        answer: null,
        reason: answer.reason ?? 'данных для расчёта нет',
        known: gate.known,
        alternatives: [],
        frame: frameToGraphQL(intent.frame),
        decision,
      }
    }
    return {
      outcome: 'ANSWER',
      understood,
      answer: { ...answer, status: 'ANSWER' },
      reason: null,
      known: [],
      alternatives: [],
      frame: frameToGraphQL(intent.frame),
      decision,
    }
  }

  // Звено 3 ADR-012, режим подтверждения: модель отвечает только тогда, когда
  // независимо выбрала тот же показатель, что и правила. На вопросах-ловушках
  // выбор правил случаен — совпадения не бывает; сомнение правил на настоящем
  // вопросе (необъяснённое слово, близнецы) два независимых пути снимают.
  // Отказ (REFUSE) модель не отменяет: чужая сущность и срок вне данных — за кодом.
  if (FEATURES.llm && (gate.outcome === 'clarify' || gate.outcome === 'none')) {
    const proposal = await llmSecondOpinion(question)
    if (proposal?.kind === 'frame' && proposal.frame.metric === decided.metric?.choice) {
      const decisionLlm = JSON.stringify({ ...decisionJson, source: 'llm' })
      const answer = await answerFrame(proposal.frame)
      if (answer.status === 'unknown') {
        // Периода или наблюдений нет в данных — честный отказ с причиной движка.
        return {
          outcome: 'REFUSE',
          understood: proposal.understood,
          answer: null,
          reason: answer.reason ?? 'ответа на этот вопрос в данных нет',
          known: [],
          alternatives: [],
          frame: frameToGraphQL(proposal.frame),
          decision: decisionLlm,
        }
      }
      return {
        outcome: 'ANSWER',
        understood: proposal.understood,
        answer: { ...answer, status: 'ANSWER' },
        reason: null,
        known: [],
        alternatives: [],
        frame: frameToGraphQL(proposal.frame),
        decision: decisionLlm,
      }
    }
  }

  if (gate.outcome === 'answer' && gate.frame != null) {
    const answer = await answerFrame(gate.frame)
    if (answer.status === 'unknown') {
      // Периода или наблюдений нет в данных — честный отказ с причиной движка.
      // Исключение (седьмой круг): архив источника лагает («данные источника
      // заканчиваются …»), а последнее наблюдение у показателя есть —
      // тогда уточнение с чипом «последнее значение», не пустой отказ.
      const descriptor = findMetric(gate.frame.metric)
      // Сущность не названа («какая температура сейчас»): движок честно просит
      // город, страну или вид топлива — это уточнение с чипами значений, не отказ.
      const unnamedKind =
        descriptor != null &&
        descriptor.entityKind != null &&
        descriptor.entityKind !== 'topic' &&
        descriptor.entityOptional !== true &&
        gate.frame.mode === 'value' &&
        (gate.frame.entities[descriptor.entityKind]?.length ?? 0) === 0 &&
        answer.reason?.startsWith('назовите ') === true
          ? descriptor.entityKind
          : null
      if (unnamedKind != null) {
        const frame: Frame = gate.frame
        return {
          outcome: 'CLARIFY',
          understood: gate.understood,
          answer: null,
          reason: answer.reason ?? null,
          known: suggestEntities(unnamedKind, 8).map((ref) => ref.label),
          alternatives: suggestEntities(unnamedKind, 3).map((ref) =>
            alternativeToGraphQL({
              axis: 'entity',
              label: ref.label,
              frame: { ...frame, entities: { ...frame.entities, [unnamedKind]: [ref.value] } },
            }),
          ),
          frame: frameToGraphQL(frame),
          decision,
        }
      }
      const lagChipable =
        answer.reason?.includes('заканчиваются') === true &&
        gate.frame.aggregate !== 'last' &&
        descriptor != null &&
        descriptor.supports.includes('last')
      if (lagChipable) {
        const chipFrame: Frame = { ...gate.frame, aggregate: 'last', period: { kind: 'now' } }
        return {
          outcome: 'CLARIFY',
          understood: gate.understood,
          answer: null,
          reason: answer.reason ?? null,
          known: [],
          alternatives: [
            alternativeToGraphQL({
              axis: 'aggregate',
              label: 'последнее значение',
              frame: chipFrame,
            }),
          ],
          frame: frameToGraphQL(gate.frame),
          decision,
        }
      }
      return {
        outcome: 'REFUSE',
        understood: gate.understood,
        answer: null,
        reason: answer.reason ?? 'ответа на этот вопрос в данных нет',
        known: [],
        alternatives: [],
        frame: frameToGraphQL(gate.frame),
        decision,
      }
    }
    return {
      outcome: 'ANSWER',
      understood: gate.understood,
      answer: { ...answer, status: 'ANSWER' },
      reason: null,
      known: [],
      alternatives: gate.alternatives.map(alternativeToGraphQL),
      frame: frameToGraphQL(gate.frame),
      decision,
    }
  }

  return {
    outcome: gate.outcome.toUpperCase() as Asking['outcome'],
    understood: gate.understood,
    answer: null,
    reason: gate.reason,
    known: gate.known,
    alternatives: gate.alternatives.map(alternativeToGraphQL),
    frame: gate.frame == null ? null : frameToGraphQL(gate.frame),
    decision,
  }
}
