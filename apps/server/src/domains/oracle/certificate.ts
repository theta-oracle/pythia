/**
 * Сертификат честности оракула: итог замера на слепых наборах вопросов.
 * Файл `certificate.json` пишет только `pnpm femida:calibrate` после
 * успешного прогона на замороженном снимке данных; читает его публичный
 * `oracleHealth.certificate` и MCP `oracle_health`. Битый или отсутствующий
 * файл не роняет сервер — поле просто остаётся null.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** Публичная сводка сертификата: точность на слепых наборах. */
export interface OracleCertificate {
  /** Дата замера (YYYY-MM-DD). */
  date: string
  /** Сколько вопросов с известным ответом в слепых наборах. */
  questions: number
  /** Сколько ответов оказались точными. */
  exact: number
  /** Сколько вопросов получили неверный ответ (не ловушки). */
  wrong: number
  /** Сколько вопросов остались без ответа — честное молчание. */
  silent: number
  /** Сколько вопросов-ловушек в наборах. */
  traps: number
  /** Сколько ловушек получили ответ — это тоже ошибка. */
  trapAnswered: number
  /** Момент снимка данных, на котором считался сертификат (ISO 8601 UTC). */
  snapshotAt: string
}

/** Минимальная форма итога калибровки, нужная для сертификата. */
export interface CalibrationSummary {
  total: {
    positives: number
    answered: number
    exact: number
    wrongAnswered: number
    trapTotal: number
    trapAnswered: number
  }
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

/** Проверяет запись сертификата; всё, что нарушает арифметику, отбрасывается. */
export function parseOracleCertificate(raw: unknown): OracleCertificate | null {
  if (typeof raw !== 'object' || raw == null || Array.isArray(raw)) {
    return null
  }
  const value = raw as Partial<OracleCertificate>
  if (typeof value.date !== 'string' || !DATE_PATTERN.test(value.date)) {
    return null
  }
  if (
    typeof value.snapshotAt !== 'string' ||
    Number.isNaN(Date.parse(value.snapshotAt)) ||
    !isCount(value.questions) ||
    !isCount(value.exact) ||
    !isCount(value.wrong) ||
    !isCount(value.silent) ||
    !isCount(value.traps) ||
    !isCount(value.trapAnswered)
  ) {
    return null
  }
  if (value.exact + value.wrong + value.silent !== value.questions) {
    return null
  }
  if (value.trapAnswered > value.traps) {
    return null
  }
  return {
    date: value.date,
    questions: value.questions,
    exact: value.exact,
    wrong: value.wrong,
    silent: value.silent,
    traps: value.traps,
    trapAnswered: value.trapAnswered,
    snapshotAt: value.snapshotAt,
  }
}

/** Итог калибровки → запись сертификата для публичного интерфейса. */
export function certificateFromCalibration(
  result: CalibrationSummary,
  date: string,
  snapshotAt: string,
): OracleCertificate {
  const total = result.total
  const silent = Math.max(0, total.positives - total.answered)
  const certificate: OracleCertificate = {
    date,
    questions: total.positives,
    exact: total.exact,
    wrong: total.wrongAnswered,
    silent,
    traps: total.trapTotal,
    trapAnswered: total.trapAnswered,
    snapshotAt,
  }
  if (parseOracleCertificate(certificate) == null) {
    throw new Error('калибровка дала несогласованный сертификат')
  }
  return certificate
}

/** Читает сертификат с диска; отсутствие или порча файла — null. */
export function loadOracleCertificate(
  path: string = fileURLToPath(new URL('./certificate.json', import.meta.url)),
): OracleCertificate | null {
  try {
    return parseOracleCertificate(JSON.parse(readFileSync(path, 'utf8')) as unknown)
  } catch {
    return null
  }
}

/** Пишет сертификат в git-файл — только успешный `femida:calibrate`. */
export function writeOracleCertificate(path: string, certificate: OracleCertificate): void {
  writeFileSync(path, `${JSON.stringify(certificate, null, 2)}\n`, 'utf8')
}
