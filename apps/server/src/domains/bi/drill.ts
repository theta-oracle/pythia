/**
 * Drill-down BI-ядра Pythia (спринт B1–B2): детальные строки источника по
 * проверенной рамке запроса (метрика × фильтры × период).
 *
 * Правила SQL-безопасности:
 *  - рамка проверяется через resolveBiFrame (значения фильтров — только из
 *    реестра допустимых значений измерения);
 *  - таблица и колонки — только из описания источника BiSourceDefinition;
 *    скрытые колонки (options.hiddenColumns) в выборку не попадают;
 *  - все значения (границы периода, значения фильтров, LIMIT) — bind-параметры ?;
 *  - ошибки источника превращаются в честный unknown с русской причиной без
 *    путей и секретов.
 */
import { paramsToDisplay, quoteBiIdent, resolveBiFrame } from './compiler.js'
import { resolveBiPeriod } from './time.js'
import type {
  BiDefinition,
  BiDrillResult,
  BiProvenance,
  BiQueryInput,
  BiSourceHandle,
} from './types.js'

const DEFAULT_DRILL_LIMIT = 50
const MAX_DRILL_LIMIT = 200
const MAX_REASON_LENGTH = 300

export interface BiDrillOptions {
  nowMs?: number
  limit?: number
  hiddenColumns?: string[]
}

function clampLimit(raw: number | undefined): number {
  if (raw == null || typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_DRILL_LIMIT
  }
  return Math.min(MAX_DRILL_LIMIT, Math.max(1, Math.trunc(raw)))
}

/** Русская причина ошибки источника без абсолютных путей и лишней длины. */
function reasonFromError(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  const cleaned = message
    .replace(/[A-Za-z]:\\[^\s'"]+/g, '')
    .replace(/file:\/\/[^\s'"]+/g, '')
    .replace(/(?:^|\s)\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleaned === '') {
    return 'ошибка выполнения запроса к источнику'
  }
  return cleaned.slice(0, MAX_REASON_LENGTH)
}

function emptyProvenance(owner: string): BiProvenance {
  return {
    sql: '',
    params: [],
    lineage: [],
    freshness: null,
    owner,
  }
}

function unknownDrill(def: BiDefinition, reason: string, owner: string): BiDrillResult {
  return {
    status: 'unknown',
    columns: [],
    rows: [],
    total: 0,
    truncated: false,
    reason,
    provenance: emptyProvenance(owner),
    meta: def.name,
  }
}

/**
 * Детальные строки источника по рамке запроса. Порядок — по колонке времени
 * источника (новые сверху), общее число строк считается отдельным COUNT(*) с
 * теми же условиями.
 */
export function drillBiQuery(
  def: BiDefinition,
  input: BiQueryInput,
  source: BiSourceHandle,
  options: BiDrillOptions = {},
): BiDrillResult {
  const nowMs = options.nowMs ?? Date.now()
  const metric = def.metrics.find((item) => item.id === input.metric)
  const owner = metric?.owner ?? ''

  const resolved = resolveBiFrame(def, input, nowMs)
  if ('error' in resolved) {
    return unknownDrill(def, resolved.error, owner)
  }
  if (!metric) {
    return unknownDrill(def, 'показатель не найден в реестре', owner)
  }

  const frame = resolved.frame
  const sourceDef = source.definition
  const declared = Object.keys(sourceDef.columns)
  const hidden = new Set((options.hiddenColumns ?? []).map((column) => column.toLowerCase()))
  const visible = declared.filter((column) => !hidden.has(column.toLowerCase()))
  if (visible.length === 0) {
    return unknownDrill(def, 'нет доступных колонок для вывода', metric.owner)
  }
  if (!declared.includes(sourceDef.timeColumn)) {
    return unknownDrill(def, 'колонка времени отсутствует в описании источника', metric.owner)
  }

  let range: { from: string; to: string }
  try {
    range = resolveBiPeriod(frame.period, nowMs).range
  } catch (error) {
    return unknownDrill(def, reasonFromError(error), metric.owner)
  }

  const timeSql = quoteBiIdent(sourceDef.timeColumn)
  const conditions = [`${timeSql} >= ?`, `${timeSql} <= ?`]
  const whereParams: unknown[] = [range.from, range.to]
  for (const filter of frame.filters) {
    const dim = def.dimensions.find((item) => item.id === filter.dimension)
    if (!dim) {
      return unknownDrill(def, 'измерение фильтра не найдено в реестре', metric.owner)
    }
    if (!Object.prototype.hasOwnProperty.call(sourceDef.columns, dim.column)) {
      return unknownDrill(
        def,
        `колонка измерения «${dim.label}» отсутствует в описании источника`,
        metric.owner,
      )
    }
    const columnSql = quoteBiIdent(dim.column)
    const placeholders = filter.values.map(() => '?').join(', ')
    conditions.push(`${columnSql} IN (${placeholders})`)
    whereParams.push(...filter.values)
  }

  const tableSql = quoteBiIdent(sourceDef.table)
  const whereSql = `WHERE ${conditions.join(' AND ')}`
  const limit = clampLimit(options.limit)
  const selectSql =
    `SELECT ${visible.map((column) => quoteBiIdent(column)).join(', ')} ` +
    `FROM ${tableSql} ${whereSql} ORDER BY ${timeSql} DESC LIMIT ?`
  const countSql = `SELECT COUNT(*) AS c FROM ${tableSql} ${whereSql}`
  const selectParams = [...whereParams, limit]

  try {
    const countRow = source.get<{ c?: unknown }>(countSql, whereParams)
    const rawTotal = countRow?.c == null ? 0 : Number(countRow.c)
    const total = Number.isFinite(rawTotal) ? Math.max(0, Math.trunc(rawTotal)) : 0
    const rawRows = source.all<Record<string, unknown>>(selectSql, selectParams)
    const rows = rawRows.map((row) =>
      visible.map((column) => {
        const value = row[column]
        return value == null ? '' : String(value)
      }),
    )
    const columns = visible.map((column) => ({
      id: column,
      label: sourceDef.columnLabels?.[column] ?? column,
    }))
    const freshness = metric.freshness ?? sourceDef.freshness ?? null
    const meta = `${def.name} · ${sourceDef.label} · ${freshness ?? 'свежесть не задана'} · владелец: ${metric.owner}`
    return {
      status: 'answer',
      columns,
      rows,
      total,
      truncated: total > rows.length,
      reason: null,
      provenance: {
        sql: selectSql,
        params: paramsToDisplay(selectParams),
        lineage: [
          `реестр v${def.version}`,
          `источник ${sourceDef.label}`,
          `таблица ${sourceDef.table}`,
          `метрика ${metric.id} v${metric.version}`,
        ],
        freshness,
        owner: metric.owner,
      },
      meta,
    }
  } catch (error) {
    return unknownDrill(def, reasonFromError(error), metric.owner)
  }
}
