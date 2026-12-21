import { formatCount, formatFraction, formatTimeAgo, numberFormat } from './format'

/**
 * Чистый расчёт метрик качества ответов для публичного интерфейса:
 * точность по сертификату, свежесть источников, время ответа самопроверки
 * и доля честных отказов. Без React и Apollo — покрывается quality.test.ts.
 */

export interface QualityCertificate {
  date: string
  questions: number
  exact: number
  wrong: number
  silent: number
  traps: number
  trapAnswered: number
  snapshotAt: string
}

export interface QualityHealth {
  checked: boolean
  ranAt: string | null
  prevCheckAt: string | null
  total: number
  answered: number
  unknown: number
  errors: number
  maxMs: number | null
  avgMs: number | null
  questionsTotal: number
  unansweredTotal: number
  certificate: QualityCertificate | null
}

export interface QualitySource {
  status: string
  lastRunAt: string | null
}

export interface SourceFreshness {
  total: number
  ok: number
  /** Самый свежий успешный сбор источников (ISO 8601); null — успешных сборов нет. */
  latestOkAt: string | null
}

export interface QualityCard {
  id: 'accuracy' | 'freshness' | 'speed' | 'refusals'
  label: string
  value: string
  unit?: string
  note: string
}

/** Доля в процентах; при пустом или нулевом целом — null, а не NaN. */
export function sharePercent(part: number, total: number): number | null {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) {
    return null
  }
  return Math.min(100, Math.max(0, (part / total) * 100))
}

/** «767 из 770» → «99,6 %»; нет базы — прочерк. */
export function percentText(part: number, total: number, digits = 1): string {
  const percent = sharePercent(part, total)
  return percent == null ? '—' : `${formatFraction(percent, digits)} %`
}

/** Неверные ответы всего: ошибки на вопросах плюс отвеченные ловушки. */
export function wrongAnswerTotal(certificate: QualityCertificate): number {
  return certificate.wrong + certificate.trapAnswered
}

/** Свежесть источников: сколько собрано без ошибок и когда был последний такой сбор. */
export function sourceFreshness(sources: readonly QualitySource[]): SourceFreshness {
  let ok = 0
  let latestMs = Number.NEGATIVE_INFINITY
  let latestOkAt: string | null = null
  for (const source of sources) {
    if (source.status !== 'OK') {
      continue
    }
    ok += 1
    const ms = source.lastRunAt == null ? Number.NaN : Date.parse(source.lastRunAt)
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms
      latestOkAt = source.lastRunAt
    }
  }
  return { total: sources.length, ok, latestOkAt }
}

/**
 * Четыре плитки «Качество ответов»: значения и пояснения — по-русски и
 * с единицами. Нет данных — плитка показывает прочерк и честную причину.
 */
export function qualityCards(input: {
  health: QualityHealth
  sources: readonly QualitySource[] | null
  now?: Date
}): QualityCard[] {
  const { health, sources, now = new Date() } = input
  const certificate = health.certificate

  const accuracy: QualityCard = certificate
    ? {
        id: 'accuracy',
        label: 'Точность',
        value: percentText(certificate.exact, certificate.questions),
        note: `${numberFormat.format(certificate.exact)} из ${numberFormat.format(certificate.questions)} точных · неверных ${numberFormat.format(wrongAnswerTotal(certificate))}`,
      }
    : {
        id: 'accuracy',
        label: 'Точность',
        value: '—',
        note: 'сертификат ещё не снят',
      }

  let freshness: QualityCard
  if (sources == null) {
    freshness = {
      id: 'freshness',
      label: 'Свежесть',
      value: '—',
      note: 'источники недоступны',
    }
  } else {
    const summary = sourceFreshness(sources)
    if (summary.total === 0) {
      freshness = {
        id: 'freshness',
        label: 'Свежесть',
        value: '—',
        note: 'источники ещё не подключены',
      }
    } else {
      const ago = formatTimeAgo(summary.latestOkAt, now)
      const state =
        summary.ok === summary.total
          ? 'все источники в порядке'
          : `с перебоями ${formatCount(summary.total - summary.ok, ['источник', 'источника', 'источников'])}`
      const note = [
        state,
        ago != null ? `последний сбор ${ago}` : 'успешных сборов ещё не было',
      ].join(' · ')
      freshness = {
        id: 'freshness',
        label: 'Свежесть',
        value: `${numberFormat.format(summary.ok)} из ${numberFormat.format(summary.total)}`,
        note,
      }
    }
  }

  const speed: QualityCard =
    health.checked && health.avgMs != null
      ? {
          id: 'speed',
          label: 'Время ответа',
          value: formatFraction(health.avgMs, 1),
          unit: 'мс',
          note:
            health.maxMs != null
              ? `в среднем · самое долгое ${numberFormat.format(health.maxMs)} мс`
              : 'в среднем на рамку',
        }
      : {
          id: 'speed',
          label: 'Время ответа',
          value: '—',
          note: health.checked ? 'замеров времени нет' : 'самопроверка ещё не запускалась',
        }

  const refusals: QualityCard =
    health.checked && health.total > 0
      ? {
          id: 'refusals',
          label: 'Честные отказы',
          value: percentText(health.unknown, health.total),
          note: `${numberFormat.format(health.unknown)} из ${numberFormat.format(health.total)} рамок · «не знаю», а не догадка`,
        }
      : {
          id: 'refusals',
          label: 'Честные отказы',
          value: '—',
          note: health.checked ? 'рамок нет' : 'самопроверка ещё не запускалась',
        }

  return [accuracy, freshness, speed, refusals]
}
