/**
 * Производные сравнения оракула: «на сколько … больше/меньше», «во сколько
 * раз …», «сумма …» и «среднее …» двух сущностей одного показателя.
 *
 * Решатель и ворота остаются прежними (калибровка и слепые наборы не
 * меняются); после ворот намерение «посчитать разницу/отношение/сумму»
 * уточняет готовую рамку: режим сравнения, поддерживаемое действие и флаг
 * `derive`, который движок считает по уже полученным значениям. Так работает
 * для любого показателя с двумя названными сущностями, а не только для
 * валют, топлива и макро.
 */
import {
  findMetric,
  type Aggregate,
  type Derivation,
  type Frame,
  type MetricDescriptor,
} from './catalog.js'
import type { Decided } from './decide/decide.js'
import type { GateResult } from './decide/gates.js'

export interface DeriveIntent {
  kind: Derivation
  label: string
}

const DERIVE_LABEL: Record<Derivation, string> = {
  diff: 'разница',
  ratio: 'во сколько раз',
  sum: 'сумма',
  avg: 'среднее',
}

/** Намерение производного расчёта по словам вопроса; null — обычный вопрос. */
export function derivationOf(question: string): DeriveIntent | null {
  const words = question
    .toLowerCase()
    .replaceAll('ё', 'е')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  const has = (stem: string): boolean => words.some((word) => word.startsWith(stem))
  const phrase = (left: string, right: string): boolean =>
    words.some((word, index) => word === left && words[index + 1] === right)
  let kind: Derivation | null = null
  if (phrase('во', 'сколько') && words.includes('раз')) {
    kind = 'ratio'
  } else if (phrase('на', 'сколько') || has('наскольк') || has('разниц') || has('отлич')) {
    kind = 'diff'
  } else if (has('сумм') || phrase('сколько', 'всего') || words.includes('вместе')) {
    kind = 'sum'
  } else if (
    phrase('среднее', 'между') ||
    phrase('среднее', 'из') ||
    (phrase('среднее', 'по') && words.includes('и'))
  ) {
    kind = 'avg'
  }
  return kind == null ? null : { kind, label: DERIVE_LABEL[kind] }
}

function pairOf(frame: Frame, kind: Derivation): string[] | null {
  const groups = Object.entries(frame.entities).filter(
    (entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].length >= 2,
  )
  if (groups.length !== 1) {
    return null
  }
  const [kindName, values] = groups[0]!
  const total = Object.values(frame.entities).reduce((sum, list) => sum + (list?.length ?? 0), 0)
  if (values.length !== total) {
    return null
  }
  // Курс валютной пары — уже отношение котировки к базе; его не пересчитываем.
  if (frame.metric === 'fx.rate' && kindName === 'currency') {
    return null
  }
  if (kind === 'sum' || kind === 'avg') {
    return values.length >= 2 ? values : null
  }
  return values.length === 2 ? values : null
}

function supportedAggregate(
  descriptor: MetricDescriptor,
  frame: Frame,
  decided: Decided,
  mode: 'compare' | Derivation,
): Frame['aggregate'] {
  const supports = (aggregate: Frame['aggregate']): boolean =>
    descriptor.supports.includes(aggregate)
  const base = frame.aggregate
  const explicit = decided.aggregate.explicit && decided.aggregate.choice === base
  // Явное «в среднем / сумма / сколько» сохраняем: человек прямо назвал действие.
  if (explicit && ['avg', 'sum', 'count'].includes(base) && supports(base)) {
    return base
  }
  // «Сейчас» у мгновенного ряда — последние значения, а не среднее за неделю
  // (окно по умолчанию для avg давало сравнение недельных средних).
  if (
    frame.period.kind === 'now' &&
    descriptor.supports.includes('last') &&
    (mode !== 'compare' || base === 'compare' || !explicit) &&
    descriptor.accumulate !== true
  ) {
    return 'last'
  }
  if (mode === 'compare') {
    if (base === 'compare') {
      if (descriptor.accumulate === true && supports('sum')) {
        return 'sum'
      }
      if (supports('last')) {
        return 'last'
      }
      if (supports(descriptor.defaultAggregate)) {
        return descriptor.defaultAggregate
      }
    }
    if (supports(base)) {
      return base
    }
    if (
      descriptor.defaultAggregate === 'compare' &&
      descriptor.accumulate === true &&
      supports('sum')
    ) {
      return 'sum'
    }
    for (const candidate of ['last', 'avg', 'sum', 'count', 'max', 'min'] as const) {
      if (supports(candidate)) {
        return candidate
      }
    }
  }
  if (mode === 'sum') {
    if (base === 'sum' && supports('sum')) {
      return 'sum'
    }
    if (base === 'last' && supports('last')) {
      return 'last'
    }
  }
  if (supports(descriptor.defaultAggregate) && descriptor.defaultAggregate !== 'compare') {
    return descriptor.defaultAggregate
  }
  if (supports('last')) {
    return 'last'
  }
  if (supports('avg')) {
    return 'avg'
  }
  if (supports('sum')) {
    return 'sum'
  }
  return descriptor.defaultAggregate
}

export interface ResolvedIntent {
  frame: Frame
  understood: string
}

/**
 * Действие сравнения для показателей, которые не объявляют собственное
 * `compare`: повторяет обычный выбор действия по умолчанию для периода —
 * накопление суммируется, у мгновенного ряда «сейчас» последнее значение,
 * у средней величины среднее, у вероятности/максимума максимум.
 */
function comparisonAggregate(
  descriptor: MetricDescriptor,
  frame: Frame,
  decided: Decided,
): Aggregate {
  const supports = (aggregate: Aggregate): boolean => descriptor.supports.includes(aggregate)
  const explicit = decided.aggregate
  if (explicit.explicit && explicit.choice !== 'compare' && supports(explicit.choice)) {
    return explicit.choice
  }
  if (frame.period.kind === 'now') {
    if (supports('last')) {
      return 'last'
    }
  }
  const named = decided.namedPeriod
  const multiDay =
    named != null &&
    (named.kind === 'lastDays' ||
      named.kind === 'nextDays' ||
      named.kind === 'month' ||
      named.kind === 'year')
  if (multiDay && descriptor.kind === 'series') {
    const value = descriptor.series?.value ?? ''
    const isCount = value === '1' || /\bcount\s*\(/i.test(value)
    if (isCount && supports('count')) {
      return 'count'
    }
    if (descriptor.accumulate === true && supports('sum')) {
      return 'sum'
    }
    if (descriptor.defaultAggregate === 'sum' && supports('sum')) {
      return 'sum'
    }
    if (descriptor.defaultAggregate === 'max' && descriptor.worse != null && supports('max')) {
      return 'max'
    }
    if (supports('avg')) {
      return 'avg'
    }
  }
  if (descriptor.defaultAggregate !== 'compare' && supports(descriptor.defaultAggregate)) {
    return descriptor.defaultAggregate
  }
  for (const aggregate of ['last', 'avg', 'sum', 'max', 'min'] as const) {
    if (supports(aggregate)) {
      return aggregate
    }
  }
  return frame.aggregate
}

/**
 * Уточняет готовую рамку после ворот: сравнение любого показателя с двумя
 * сущностями и производные действия. null — рамка остаётся прежней.
 */
export function resolveFrameIntent(
  question: string,
  decided: Decided,
  gate: GateResult,
): ResolvedIntent | null {
  const frame = gate.frame ?? decided.bestFrame()
  if (frame == null) {
    return null
  }
  const descriptor = findMetric(frame.metric)
  if (descriptor == null) {
    return null
  }
  const intent = derivationOf(question)
  const entities = intent == null ? null : pairOf(frame, intent.kind)
  if (intent != null && entities != null) {
    const aggregate = supportedAggregate(descriptor, frame, decided, intent.kind)
    return {
      frame: { ...frame, aggregate, mode: 'compare', derive: intent.kind },
      understood: intent.label,
    }
  }
  // Сравнение пары на показателе без собственного действия compare:
  // подбираем действие по смыслу периода, как для обычного вопроса (осадки
  // за месяц — сумма, вероятность на завтра — максимум, температура воды за
  // неделю — среднее, сейчас — последнее значение). Рамка ворот могла
  // подставить defaultAggregate (last) при снятии ничьей — пересчитываем.
  if (
    frame.mode === 'compare' &&
    !descriptor.supports.includes('compare') &&
    decided.aggregate.choice === 'compare'
  ) {
    const target = comparisonAggregate(descriptor, frame, decided)
    if (target !== frame.aggregate) {
      return { frame: { ...frame, aggregate: target }, understood: '' }
    }
  }
  // Обычное сравнение пары на показателе, который не объявляет действие
  // compare: считаем его поддерживаемым действием (последнее/окно/сумма),
  // а не отказываем «показатель не поддерживает действие «сравнение»».
  // Сравнение мгновенного ряда «сейчас» — последние значения, не среднее недели.
  if (frame.mode === 'compare') {
    const groups = Object.entries(frame.entities).filter(
      (entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].length === 2,
    )
    if (groups.length !== 1) {
      return null
    }
    const explicitAverage = question.toLowerCase().includes('средн')
    const currentNeedsLast =
      frame.period.kind === 'now' &&
      frame.aggregate === 'avg' &&
      !explicitAverage &&
      descriptor.supports.includes('last') &&
      descriptor.accumulate !== true
    if (!descriptor.supports.includes(frame.aggregate) || currentNeedsLast) {
      const aggregate = supportedAggregate(descriptor, frame, decided, 'compare')
      if (aggregate !== frame.aggregate) {
        return {
          frame: { ...frame, aggregate },
          understood: '',
        }
      }
    }
  }
  return null
}
