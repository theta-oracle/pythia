/**
 * Read-only SQL-песочница BI-ядра Pythia (спринт B2): ad-hoc SELECT от роли
 * аналитика поверх таблицы источника без новых зависимостей.
 *
 * Инварианты безопасности:
 *  - валидация до исполнения: только одно SELECT-выражение (WITH ... SELECT),
 *    запрет комментариев, нескольких стейтментов, DDL/DML/PRAGMA/ATTACH,
 *    `SELECT *`/`table.*` и любых неизвестных идентификаторов;
 *  - таблицы — только таблица источника или объявленная CTE; колонки — только
 *    из описания источника и не скрытые политикой options.hiddenColumns;
 *  - исполнение через обёртку `SELECT * FROM (...) AS __bi_sql LIMIT ?` с
 *    bind-параметром лимита; источник остаётся read-only;
 *  - ошибки источника превращаются в unknown с русской причиной без путей.
 */
import { performance } from 'node:perf_hooks'

import type { BiSourceDefinition, BiSourceHandle, BiSqlResult } from './types.js'

const MAX_SQL_LENGTH = 5000
const DEFAULT_LIMIT = 100
const MAX_LIMIT = 500
const MAX_REASON_LENGTH = 200

const FORBIDDEN_KEYWORDS = new Set([
  'insert',
  'update',
  'delete',
  'drop',
  'alter',
  'create',
  'replace',
  'attach',
  'detach',
  'pragma',
  'vacuum',
  'reindex',
  'analyze',
  'begin',
  'commit',
  'rollback',
  'savepoint',
  'release',
  'load_extension',
  'truncate',
])

const SQL_KEYWORDS = new Set([
  'select',
  'from',
  'where',
  'group',
  'by',
  'order',
  'limit',
  'offset',
  'as',
  'and',
  'or',
  'not',
  'in',
  'is',
  'null',
  'like',
  'between',
  'distinct',
  'case',
  'when',
  'then',
  'else',
  'end',
  'asc',
  'desc',
  'join',
  'left',
  'inner',
  'on',
  'with',
  'union',
  'all',
  'having',
  'true',
  'false',
  'cast',
  'integer',
  'real',
  'text',
  'numeric',
])

const FUNCTIONS = new Set([
  'count',
  'sum',
  'avg',
  'min',
  'max',
  'round',
  'abs',
  'coalesce',
  'ifnull',
  'nullif',
  'lower',
  'upper',
  'length',
  'substr',
  'date',
  'strftime',
])

const PUNCT_CHARS = '(),.;*?+-/%=<>!|&~^'

type TokenKind = 'word' | 'quoted' | 'string' | 'number' | 'punct'

interface Token {
  kind: TokenKind
  /** Для word — как написано, для quoted — имя без кавычек, для прочих — текст. */
  value: string
  start: number
  end: number
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9'
}

function isIdentStart(ch: string): boolean {
  if (ch === '') return false
  return (
    (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch.charCodeAt(0) > 127
  )
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || isDigit(ch)
}

function isWhite(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f'
}

type TokenizeResult = { tokens: Token[] } | { error: string }

/** Простой лексер SQL: строки '...', кавычки идентификаторов, числа, слова, знаки. */
function tokenize(sql: string): TokenizeResult {
  const tokens: Token[] = []
  const length = sql.length
  let i = 0

  while (i < length) {
    const ch = sql.charAt(i)
    if (isWhite(ch)) {
      i += 1
      continue
    }

    if (ch === "'") {
      const start = i
      i += 1
      let value = ''
      let closed = false
      while (i < length) {
        const current = sql.charAt(i)
        if (current === "'") {
          if (sql.charAt(i + 1) === "'") {
            value += "'"
            i += 2
            continue
          }
          i += 1
          closed = true
          break
        }
        value += current
        i += 1
      }
      if (!closed) {
        return { error: 'незакрытая строка в SQL' }
      }
      tokens.push({ kind: 'string', value, start, end: i })
      continue
    }

    if (ch === '"' || ch === '`') {
      const start = i
      const quote = ch
      i += 1
      let value = ''
      let closed = false
      while (i < length) {
        const current = sql.charAt(i)
        if (current === quote) {
          if (sql.charAt(i + 1) === quote) {
            value += quote
            i += 2
            continue
          }
          i += 1
          closed = true
          break
        }
        value += current
        i += 1
      }
      if (!closed) {
        return { error: 'незакрытая кавычка идентификатора в SQL' }
      }
      tokens.push({ kind: 'quoted', value, start, end: i })
      continue
    }

    if (ch === '[') {
      const start = i
      i += 1
      let value = ''
      let closed = false
      while (i < length) {
        const current = sql.charAt(i)
        if (current === ']') {
          i += 1
          closed = true
          break
        }
        value += current
        i += 1
      }
      if (!closed) {
        return { error: 'незакрытая кавычка идентификатора в SQL' }
      }
      tokens.push({ kind: 'quoted', value, start, end: i })
      continue
    }

    if (ch === '-' && sql.charAt(i + 1) === '-') {
      return { error: 'комментарии в SQL запрещены' }
    }
    if (ch === '/' && sql.charAt(i + 1) === '*') {
      return { error: 'комментарии в SQL запрещены' }
    }
    if (ch === '*' && sql.charAt(i + 1) === '/') {
      return { error: 'комментарии в SQL запрещены' }
    }

    if (isDigit(ch) || (ch === '.' && isDigit(sql.charAt(i + 1)))) {
      const start = i
      while (isDigit(sql.charAt(i))) i += 1
      if (sql.charAt(i) === '.') {
        i += 1
        while (isDigit(sql.charAt(i))) i += 1
      }
      if (sql.charAt(i) === 'e' || sql.charAt(i) === 'E') {
        let j = i + 1
        if (sql.charAt(j) === '+' || sql.charAt(j) === '-') j += 1
        if (isDigit(sql.charAt(j))) {
          i = j
          while (isDigit(sql.charAt(i))) i += 1
        }
      }
      tokens.push({ kind: 'number', value: sql.slice(start, i), start, end: i })
      continue
    }

    if (isIdentStart(ch)) {
      const start = i
      i += 1
      while (isIdentPart(sql.charAt(i))) i += 1
      tokens.push({ kind: 'word', value: sql.slice(start, i), start, end: i })
      continue
    }

    if (PUNCT_CHARS.includes(ch)) {
      tokens.push({ kind: 'punct', value: ch, start: i, end: i + 1 })
      i += 1
      continue
    }

    return { error: 'недопустимый символ в SQL' }
  }

  return { tokens }
}

function isWord(token: Token | undefined, keyword: string): boolean {
  return token != null && token.kind === 'word' && token.value.toLowerCase() === keyword
}

function isPunct(token: Token | undefined, char: string): boolean {
  return token != null && token.kind === 'punct' && token.value === char
}

function skipBalanced(tokens: Token[], openIndex: number): number {
  if (!isPunct(tokens[openIndex], '(')) return -1
  let depth = 0
  for (let i = openIndex; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (isPunct(token, '(')) depth += 1
    else if (isPunct(token, ')')) {
      depth -= 1
      if (depth === 0) return i + 1
    }
  }
  return -1
}

/** Имена CTE из `WITH [RECURSIVE] name AS (...)` и последующих `, name AS (...)`. */
function extractCteNames(tokens: Token[], aliases: Set<string>): Set<string> {
  const names = new Set<string>()
  if (tokens.length === 0 || !isWord(tokens[0], 'with')) return names
  let i = 1
  if (isWord(tokens[i], 'recursive')) i += 1

  while (i < tokens.length) {
    const nameToken = tokens[i]
    if (nameToken == null || (nameToken.kind !== 'word' && nameToken.kind !== 'quoted')) break
    if (nameToken.kind === 'word' && SQL_KEYWORDS.has(nameToken.value.toLowerCase())) break
    const name = nameToken.value.toLowerCase()
    i += 1

    // Необязательный список колонок CTE: name (a, b) AS (...)
    if (isPunct(tokens[i], '(')) {
      const after = skipBalanced(tokens, i)
      if (after < 0) break
      for (let j = i + 1; j < after - 1; j += 1) {
        const inner = tokens[j]
        if (inner != null && (inner.kind === 'word' || inner.kind === 'quoted')) {
          aliases.add(inner.value.toLowerCase())
        }
      }
      i = after
    }

    if (!isWord(tokens[i], 'as')) break
    i += 1
    if (!isPunct(tokens[i], '(')) break
    const afterBody = skipBalanced(tokens, i)
    if (afterBody < 0) break
    names.add(name)
    i = afterBody

    if (isPunct(tokens[i], ',')) {
      const next = tokens[i + 1]
      if (next != null && (next.kind === 'word' || next.kind === 'quoted')) {
        i += 1
        continue
      }
    }
    break
  }

  return names
}

function extractTableNames(
  tokens: Token[],
): { names: string[]; sawFrom: boolean } | { error: string } {
  const names: string[] = []
  let sawFrom = false
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token == null || token.kind !== 'word') continue
    const lower = token.value.toLowerCase()
    if (lower !== 'from' && lower !== 'join') continue
    if (lower === 'from') sawFrom = true
    const next = tokens[i + 1]
    if (next == null || (next.kind !== 'word' && next.kind !== 'quoted')) {
      return { error: 'после FROM/JOIN ожидается имя таблицы источника' }
    }
    if (next.kind === 'word' && SQL_KEYWORDS.has(next.value.toLowerCase())) {
      return { error: 'после FROM/JOIN ожидается имя таблицы источника' }
    }
    names.push(next.value)
  }
  return { names, sawFrom }
}

function canEndExpression(token: Token): boolean {
  if (token.kind === 'number' || token.kind === 'string' || token.kind === 'quoted') return true
  if (token.kind === 'punct') return token.value === ')'
  const lower = token.value.toLowerCase()
  if (!SQL_KEYWORDS.has(lower)) return true
  return lower === 'null' || lower === 'true' || lower === 'false' || lower === 'end'
}

/** Псевдонимы: явные `AS alias` и неявные (`SELECT col alias`, `FROM t alias`). */
function collectAliases(tokens: Token[]): Set<string> {
  const aliases = new Set<string>()
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token == null) continue
    if (isWord(token, 'as')) {
      const next = tokens[i + 1]
      if (next != null && (next.kind === 'word' || next.kind === 'quoted')) {
        const lower = next.value.toLowerCase()
        if (next.kind === 'quoted' || !SQL_KEYWORDS.has(lower)) {
          aliases.add(lower)
        }
      }
      continue
    }
    if (token.kind !== 'word' && token.kind !== 'quoted') continue
    if (token.kind === 'word') {
      const lower = token.value.toLowerCase()
      if (SQL_KEYWORDS.has(lower) || FUNCTIONS.has(lower)) continue
    }
    const prev = i > 0 ? tokens[i - 1] : undefined
    if (prev == null || !canEndExpression(prev)) continue
    aliases.add(token.value.toLowerCase())
  }
  return aliases
}

/** Запятая на верхнем уровне FROM — неявное декартово произведение таблиц. */
function hasCommaJoin(tokens: Token[]): boolean {
  let depth = 0
  const inFrom: boolean[] = [false]
  const clauseEnd = new Set([
    'where',
    'group',
    'having',
    'order',
    'limit',
    'offset',
    'union',
    'intersect',
    'except',
    'window',
    'returning',
  ])
  for (const token of tokens) {
    if (token.kind === 'punct' && token.value === '(') {
      depth += 1
      inFrom[depth] = false
      continue
    }
    if (token.kind === 'punct' && token.value === ')') {
      inFrom[depth] = false
      depth = Math.max(0, depth - 1)
      continue
    }
    if (token.kind === 'punct' && token.value === ',') {
      if (inFrom[depth] === true) {
        return true
      }
      continue
    }
    if (token.kind !== 'word') continue
    const lower = token.value.toLowerCase()
    if (lower === 'from') {
      inFrom[depth] = true
    } else if (clauseEnd.has(lower)) {
      inFrom[depth] = false
    }
  }
  return false
}

function checkStars(tokens: Token[]): string | null {
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isPunct(tokens[i], '*')) continue
    const prev = tokens[i - 1]
    const beforePrev = tokens[i - 2]
    const next = tokens[i + 1]
    const allowed = isPunct(prev, '(') && isWord(beforePrev, 'count') && isPunct(next, ')')
    if (!allowed) {
      return 'выбор всех колонок «*» запрещён — перечислите колонки явно'
    }
  }
  return null
}

/**
 * Проверяет ad-hoc SQL до исполнения: одно read-only SELECT-выражение,
 * без комментариев/нескольких стейтментов/DDL/DML, только разрешённые таблицы
 * и колонки источника. Возвращает очищенный SQL (без завершающей `;`).
 */
export function validateAdhocSql(
  sql: string,
  source: BiSourceDefinition,
  options: { hiddenColumns?: string[] } = {},
): { ok: true; sql: string } | { ok: false; reason: string } {
  if (typeof sql !== 'string') {
    return { ok: false, reason: 'SQL-запрос должен быть строкой' }
  }
  const trimmed = sql.trim()
  if (trimmed === '') {
    return { ok: false, reason: 'SQL-запрос пуст' }
  }
  if (sql.length > MAX_SQL_LENGTH) {
    return { ok: false, reason: `SQL-запрос длиннее ${MAX_SQL_LENGTH} символов` }
  }

  const lexed = tokenize(trimmed)
  if ('error' in lexed) {
    return { ok: false, reason: lexed.error }
  }
  let tokens = lexed.tokens
  let cleanSql = trimmed

  const last = tokens[tokens.length - 1]
  if (last != null && isPunct(last, ';') && last.end === trimmed.length) {
    cleanSql = trimmed.slice(0, last.start).trimEnd()
    tokens = tokens.slice(0, -1)
  }
  if (tokens.length === 0 || cleanSql === '') {
    return { ok: false, reason: 'SQL-запрос пуст' }
  }
  for (const token of tokens) {
    if (isPunct(token, ';')) {
      return { ok: false, reason: 'разрешено одно SQL-выражение без «;» внутри' }
    }
  }

  const first = tokens[0]
  if (
    first == null ||
    (first.kind === 'word' && !['select', 'with'].includes(first.value.toLowerCase()))
  ) {
    return { ok: false, reason: 'запрос должен начинаться с SELECT или WITH' }
  }
  if (first.kind !== 'word') {
    return { ok: false, reason: 'запрос должен начинаться с SELECT или WITH' }
  }

  const starError = checkStars(tokens)
  if (starError != null) {
    return { ok: false, reason: starError }
  }
  if (tokens.some((token) => token.kind === 'word' && token.value.toLowerCase() === 'recursive')) {
    return { ok: false, reason: 'рекурсивные CTE (WITH RECURSIVE) запрещены' }
  }
  if (hasCommaJoin(tokens)) {
    return {
      ok: false,
      reason: 'перечисление таблиц через запятую запрещено — используйте JOIN или одну таблицу',
    }
  }

  const aliases = new Set<string>()
  const cteNames = extractCteNames(tokens, aliases)
  for (const alias of collectAliases(tokens)) {
    aliases.add(alias)
  }

  const tables = extractTableNames(tokens)
  if ('error' in tables) {
    return { ok: false, reason: tables.error }
  }
  if (!tables.sawFrom) {
    return { ok: false, reason: 'запрос должен читать таблицу источника (нужен FROM)' }
  }

  const tableLower = source.table.toLowerCase()
  const tableSet = new Set<string>([tableLower])
  for (const name of tables.names) {
    const lower = name.toLowerCase()
    if (!tableSet.has(lower) && !cteNames.has(lower)) {
      return {
        ok: false,
        reason: `таблица «${name.slice(0, 60)}» недоступна — разрешена только «${source.table}»`,
      }
    }
  }

  const columnSet = new Set(Object.keys(source.columns).map((column) => column.toLowerCase()))
  const hiddenSet = new Set((options.hiddenColumns ?? []).map((column) => column.toLowerCase()))

  for (const token of tokens) {
    if (token.kind === 'string' || token.kind === 'number' || token.kind === 'punct') continue
    const lower = token.value.toLowerCase()
    if (hiddenSet.has(lower)) {
      return {
        ok: false,
        reason: `колонка «${token.value.slice(0, 60)}» скрыта политикой доступа`,
      }
    }
    if (token.kind === 'quoted') {
      const known =
        tableSet.has(lower) || cteNames.has(lower) || columnSet.has(lower) || aliases.has(lower)
      if (!known) {
        return { ok: false, reason: `неизвестный идентификатор «${token.value.slice(0, 60)}»` }
      }
      continue
    }
    if (FORBIDDEN_KEYWORDS.has(lower)) {
      return { ok: false, reason: `ключевое слово «${lower}» запрещено` }
    }
    if (
      SQL_KEYWORDS.has(lower) ||
      FUNCTIONS.has(lower) ||
      tableSet.has(lower) ||
      cteNames.has(lower) ||
      columnSet.has(lower) ||
      aliases.has(lower)
    ) {
      continue
    }
    return { ok: false, reason: `неизвестный идентификатор «${token.value.slice(0, 60)}»` }
  }

  return { ok: true, sql: cleanSql }
}

function clampLimit(raw: number | undefined): number {
  if (raw == null || typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_LIMIT
  }
  return Math.min(MAX_LIMIT, Math.max(1, Math.trunc(raw)))
}

/** Русская причина ошибки источника без абсолютных путей; префикс «ошибка SQL:». */
function sourceErrorReason(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  const cleaned = message
    .replace(/[A-Za-z]:\\[^\s'"]+/g, '')
    .replace(/file:\/\/[^\s'"]+/g, '')
    .replace(/(?:^|\s)\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const detail = cleaned === '' ? 'неизвестная ошибка' : cleaned.slice(0, MAX_REASON_LENGTH)
  return `ошибка SQL: ${detail}`
}

/**
 * Исполняет проверенный ad-hoc SELECT через read-only источник и возвращает
 * строки с обрезкой по лимиту (1..500, по умолчанию 100).
 */
export function runAdhocSql(
  source: BiSourceHandle,
  sql: string,
  options: { limit?: number; hiddenColumns?: string[] } = {},
): BiSqlResult {
  const started = performance.now()
  const limit = clampLimit(options.limit)
  const validation = validateAdhocSql(
    sql,
    source.definition,
    options.hiddenColumns === undefined ? {} : { hiddenColumns: options.hiddenColumns },
  )
  if (!validation.ok) {
    return {
      status: 'unknown',
      columns: [],
      rows: [],
      rowCount: 0,
      truncated: false,
      reason: validation.reason,
      ms: Math.max(0, performance.now() - started),
      sql: typeof sql === 'string' ? sql.trim() : '',
    }
  }

  const cleanSql = validation.sql
  try {
    const rawRows = source.all<Record<string, unknown>>(
      `SELECT * FROM (${cleanSql}) AS __bi_sql LIMIT ?`,
      [limit + 1],
    )
    const first = rawRows[0]
    const columns = first == null ? [] : Object.keys(first)
    const mapped = rawRows.map((row) =>
      columns.map((column) => {
        const value = row[column]
        return value == null ? '' : String(value)
      }),
    )
    const truncated = mapped.length > limit
    const rows = truncated ? mapped.slice(0, limit) : mapped
    return {
      status: 'answer',
      columns,
      rows,
      rowCount: rows.length,
      truncated,
      reason: null,
      ms: Math.max(0, performance.now() - started),
      sql: cleanSql,
    }
  } catch (error) {
    return {
      status: 'unknown',
      columns: [],
      rows: [],
      rowCount: 0,
      truncated: false,
      reason: sourceErrorReason(error),
      ms: Math.max(0, performance.now() - started),
      sql: cleanSql,
    }
  }
}
