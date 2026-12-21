import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { BiSourceError } from './connectors.js'
import { runAdhocSql, validateAdhocSql } from './sql-sandbox.js'
import type { BiSourceDefinition, BiSourceHandle } from './types.js'

const SOURCE: BiSourceDefinition = {
  id: 'sales',
  label: 'Витрина продаж',
  kind: 'sqlite',
  path: 'sales.db',
  table: 'sales',
  timeColumn: 'order_date',
  columns: {
    order_date: 'date',
    region: 'text',
    product: 'text',
    amount: 'real',
    cost: 'real',
  },
  freshness: 'ежедневно до 06:00',
}

interface Row {
  order_date: string
  region: string
  product: string
  amount: number | null
  cost: number
}

const ROWS: Row[] = [
  { order_date: '2026-12-16', region: 'north', product: 'alpha', amount: 200, cost: 80 },
  { order_date: '2026-12-16', region: 'south', product: 'beta', amount: 150, cost: 60 },
  { order_date: '2026-12-17', region: 'north', product: 'beta', amount: 300, cost: 100 },
  { order_date: '2026-12-17', region: 'south', product: 'alpha', amount: 50, cost: 20 },
  { order_date: '2026-12-18', region: 'north', product: 'alpha', amount: null, cost: 10 },
]

let db: Database.Database

beforeAll(() => {
  db = new Database(':memory:')
  db.exec(`
    CREATE TABLE sales (
      order_date TEXT,
      region TEXT,
      product TEXT,
      amount REAL,
      cost REAL
    )
  `)
  const insert = db.prepare(`
    INSERT INTO sales (order_date, region, product, amount, cost)
    VALUES (?, ?, ?, ?, ?)
  `)
  for (const row of ROWS) {
    insert.run(row.order_date, row.region, row.product, row.amount, row.cost)
  }
  db.pragma('query_only = ON')
})

afterAll(() => {
  db.close()
})

function makeHandle(definition: BiSourceDefinition = SOURCE): BiSourceHandle {
  return {
    definition,
    all<T extends Record<string, unknown>>(sql: string, params: readonly unknown[]): T[] {
      return db.prepare(sql).all(...params) as T[]
    },
    get<T extends Record<string, unknown>>(sql: string, params: readonly unknown[]): T | undefined {
      return db.prepare(sql).get(...params) as T | undefined
    },
    bounds() {
      const row = db
        .prepare('SELECT MIN("order_date") AS min, MAX("order_date") AS max FROM "sales"')
        .get() as { min: string | null; max: string | null } | undefined
      if (row == null || row.min == null || row.max == null) {
        return null
      }
      return { min: row.min.slice(0, 10), max: row.max.slice(0, 10) }
    },
    close() {
      // база закрывается в afterAll
    },
  }
}

function okSql(sql: string, options: { hiddenColumns?: string[] } = {}): string {
  const result = validateAdhocSql(sql, SOURCE, options)
  if (!result.ok) {
    throw new Error(`ожидался ok, получен отказ: ${result.reason}`)
  }
  return result.sql
}

function rejectReason(sql: string, options: { hiddenColumns?: string[] } = {}): string {
  const result = validateAdhocSql(sql, SOURCE, options)
  expect(result.ok).toBe(false)
  return result.ok ? '' : result.reason
}

describe('validateAdhocSql: допустимые запросы', () => {
  it('пропускает SELECT с WHERE/GROUP BY/ORDER BY/LIMIT и алиасами', () => {
    expect(
      okSql(
        "SELECT region, SUM(amount) AS total FROM sales WHERE order_date >= '2026-12-16' " +
          'GROUP BY region HAVING COUNT(*) > 0 ORDER BY total DESC LIMIT 2',
      ),
    ).toContain('SELECT region')
    expect(
      okSql("SELECT s.region AS r FROM sales s WHERE s.region <> 'north' ORDER BY s.region"),
    ).toContain('FROM sales s')
  })

  it('пропускает COUNT(*) и функции', () => {
    expect(okSql('SELECT COUNT(*) AS n FROM sales')).toBe('SELECT COUNT(*) AS n FROM sales')
    expect(
      okSql(
        "SELECT UPPER(region) AS r, ROUND(AVG(amount), 1) AS a, COALESCE(product, 'нет') AS p, " +
          "LENGTH(region) AS len, IFNULL(amount, 0) AS amt, NULLIF(region, '') AS nn " +
          'FROM sales GROUP BY region',
      ),
    ).toContain('UPPER(region)')
  })

  it('пропускает WITH CTE, несколько CTE и CLOSE с алиасами', () => {
    expect(
      okSql(
        'WITH totals AS (SELECT region, SUM(amount) AS total FROM sales GROUP BY region) ' +
          "SELECT region, total FROM totals WHERE region <> 'south' ORDER BY total DESC",
      ),
    ).toContain('WITH totals')
    expect(
      okSql(
        'WITH a AS (SELECT region FROM sales), b AS (SELECT region FROM a) ' +
          'SELECT region FROM b LIMIT 1',
      ),
    ).toContain('FROM b')
    expect(
      okSql(
        'WITH totals (region, total) AS (SELECT region, SUM(amount) FROM sales GROUP BY region) ' +
          'SELECT region, total FROM totals',
      ),
    ).toContain('WITH totals (region, total)')
  })

  it('пропускает неявные псевдонимы и кавычки идентификаторов', () => {
    expect(
      okSql('SELECT region r, SUM(amount) total FROM sales GROUP BY region ORDER BY total DESC'),
    ).toContain('SELECT region r')
    expect(okSql('SELECT "region" FROM "sales" LIMIT 1')).toContain('"region"')
    expect(okSql('SELECT `region` FROM `sales` LIMIT 1')).toContain('`region`')
    expect(okSql('SELECT [region] FROM [sales] LIMIT 1')).toContain('[region]')
  })

  it('пропускает строковые литералы с комментариями, ; и экранированием кавычек', () => {
    expect(okSql("SELECT region FROM sales WHERE region <> 'a -- b /* c */ ; d'")).toContain('-- b')
    expect(okSql("SELECT region FROM sales WHERE region <> 'a;b'")).toContain('a;b')
    expect(okSql("SELECT 'a''b' AS s, region FROM sales LIMIT 1")).toContain("'a''b'")
    expect(okSql("SELECT '/* не комментарий */' AS s, region FROM sales LIMIT 1")).toContain(
      'не комментарий',
    )
  })

  it('снимает один завершающий ; и возвращает очищенный SQL', () => {
    expect(okSql('SELECT region FROM sales LIMIT 1;')).toBe('SELECT region FROM sales LIMIT 1')
    expect(okSql('  SELECT region FROM sales LIMIT 1;   ')).toBe('SELECT region FROM sales LIMIT 1')
  })
})

describe('validateAdhocSql: отказы', () => {
  it('отклоняет пустой SQL и SQL длиннее 5000 символов', () => {
    expect(rejectReason('')).toContain('пуст')
    expect(rejectReason('   ')).toContain('пуст')
    expect(rejectReason(';')).toContain('пуст')
    expect(rejectReason(`SELECT region FROM sales WHERE region = '${'x'.repeat(5001)}'`)).toContain(
      'длиннее',
    )
  })

  it('отклоняет INSERT/UPDATE/DELETE/DROP/PRAGMA/ATTACH/CREATE/REPLACE и другие запрещённые слова', () => {
    const forbidden = [
      "INSERT INTO sales (region) VALUES ('x')",
      "UPDATE sales SET region = 'x'",
      'DELETE FROM sales',
      'DROP TABLE sales',
      'ALTER TABLE sales ADD COLUMN x TEXT',
      'CREATE TABLE x (id INTEGER)',
      'PRAGMA table_info(sales)',
      "ATTACH DATABASE ':memory:' AS x",
      'DETACH DATABASE x',
      'VACUUM',
      'REINDEX sales',
      'ANALYZE',
      'BEGIN',
      'COMMIT',
      'ROLLBACK',
      'SAVEPOINT x',
      'RELEASE x',
      "SELECT LOAD_EXTENSION('x') FROM sales",
      'SELECT TRUNCATE(1) FROM sales',
      "SELECT region FROM sales WHERE replace(region, 'a', 'b') = 'x'",
      "SELECT region FROM sales WHERE region = 'x' AND pragma",
    ]
    for (const sql of forbidden) {
      const result = validateAdhocSql(sql, SOURCE)
      expect(result.ok, sql).toBe(false)
    }
  })

  it('отклоняет несколько стейтментов', () => {
    expect(rejectReason('SELECT region FROM sales; SELECT region FROM sales')).toContain(';')
    expect(rejectReason('SELECT region FROM sales; DROP TABLE sales')).toContain(';')
    expect(rejectReason('SELECT region FROM sales;;')).toContain(';')
    expect(rejectReason('; SELECT region FROM sales')).toContain(';')
  })

  it('отклоняет комментарии -- и /* */ вне строк', () => {
    expect(rejectReason('SELECT region FROM sales -- comment')).toContain('комментарии')
    expect(rejectReason('SELECT region FROM sales /* comment */')).toContain('комментарии')
    expect(rejectReason("SELECT region FROM sales WHERE region = 'x' /*")).toContain('комментарии')
    expect(rejectReason('SELECT region FROM sales */')).toContain('комментарии')
  })

  it('отклоняет SELECT * и table.*, но разрешает count(*)', () => {
    expect(rejectReason('SELECT * FROM sales')).toContain('«*»')
    expect(rejectReason('SELECT region, * FROM sales')).toContain('«*»')
    expect(rejectReason('SELECT s.* FROM sales s')).toContain('«*»')
    expect(rejectReason('SELECT region * 2 FROM sales')).toContain('«*»')
    expect(okSql('SELECT COUNT(*) FROM sales')).toBe('SELECT COUNT(*) FROM sales')
  })

  it('отклоняет чужие таблицы в FROM и JOIN', () => {
    const fromOther = rejectReason('SELECT name FROM sqlite_master')
    expect(fromOther).toContain('недоступна')
    expect(fromOther).toContain('sales')

    const joinOther = rejectReason(
      'SELECT s.region FROM sales s JOIN secret s2 ON s.region = s2.region',
    )
    expect(joinOther).toContain('недоступна')

    expect(rejectReason('WITH a AS (SELECT region FROM sales) SELECT region FROM b')).toContain(
      'недоступна',
    )
  })

  it('отклоняет неизвестные идентификаторы (включая кавычки)', () => {
    expect(rejectReason('SELECT secret_col FROM sales')).toContain('неизвестный идентификатор')
    expect(rejectReason('SELECT region FROM sales WHERE unknown = 1')).toContain(
      'неизвестный идентификатор',
    )
    expect(rejectReason('SELECT "secret" FROM sales')).toContain('неизвестный идентификатор')
    expect(rejectReason('SELECT region FROM sales ORDER BY ghost')).toContain(
      'неизвестный идентификатор',
    )
  })

  it('отклоняет скрытые колонки (в т.ч. в кавычках), но не строковые литералы', () => {
    const options = { hiddenColumns: ['CoSt'] }
    expect(rejectReason('SELECT region, cost FROM sales', options)).toContain('скрыта')
    expect(rejectReason('SELECT "cost" FROM sales', options)).toContain('скрыта')
    expect(rejectReason('SELECT `cost` FROM sales', options)).toContain('скрыта')
    expect(rejectReason('SELECT region FROM sales WHERE cost > 10', options)).toContain('скрыта')
    expect(rejectReason('SELECT region AS cost FROM sales', options)).toContain('скрыта')
    expect(okSql("SELECT region FROM sales WHERE region = 'cost'", options)).toContain("'cost'")
  })

  it('требует FROM и SELECT/WITH в начале', () => {
    expect(rejectReason('SELECT 1')).toContain('FROM')
    expect(rejectReason('SELECT 1 AS one')).toContain('FROM')
    expect(rejectReason('WITH x AS (SELECT 1)')).toContain('FROM')
    expect(rejectReason('(SELECT region FROM sales)')).toContain('SELECT или WITH')
    expect(rejectReason('VALUES (1)')).toContain('SELECT или WITH')
  })

  it('отклоняет подзапрос в FROM и незакрытые кавычки/строки', () => {
    expect(rejectReason('SELECT region FROM (SELECT region FROM sales)')).toContain('FROM/JOIN')
    expect(rejectReason("SELECT region FROM sales WHERE region = 'x")).toContain('незакрытая')
    expect(rejectReason('SELECT region FROM sales WHERE region = "x')).toContain('незакрытая')
    expect(rejectReason('SELECT region FROM sales WHERE region = [x')).toContain('незакрытая')
  })

  it('отклоняет рекурсивные CTE и декартово перечисление таблиц через запятую', () => {
    expect(
      rejectReason(
        'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT x FROM c',
      ),
    ).toContain('рекурсивные CTE')
    expect(rejectReason('SELECT a.region FROM sales a, sales b, sales c')).toContain(
      'через запятую',
    )
    // Запятые в списке выборки, аргументах функций и определении нескольких CTE — не join.
    expect(okSql('SELECT region, ROUND(AVG(amount), 1) FROM sales GROUP BY region')).toContain(
      'SELECT region',
    )
  })
})

describe('runAdhocSql: исполнение read-only', () => {
  it('возвращает колонки, строки строками, null → пустая строка, и очищенный SQL', () => {
    const result = runAdhocSql(
      makeHandle(),
      'SELECT region, amount FROM sales ORDER BY order_date, region;',
    )
    expect(result.status).toBe('answer')
    expect(result.columns).toEqual(['region', 'amount'])
    expect(result.rows).toEqual([
      ['north', '200'],
      ['south', '150'],
      ['north', '300'],
      ['south', '50'],
      ['north', ''],
    ])
    expect(result.rowCount).toBe(5)
    expect(result.truncated).toBe(false)
    expect(result.reason).toBeNull()
    expect(result.sql).toBe('SELECT region, amount FROM sales ORDER BY order_date, region')
    expect(result.ms).toBeGreaterThanOrEqual(0)
  })

  it('исполняет count(*), CTE и GROUP BY', () => {
    const count = runAdhocSql(makeHandle(), 'SELECT COUNT(*) AS n FROM sales')
    expect(count.columns).toEqual(['n'])
    expect(count.rows).toEqual([['5']])

    const grouped = runAdhocSql(
      makeHandle(),
      'WITH totals AS (SELECT region, SUM(amount) AS total FROM sales GROUP BY region) ' +
        "SELECT region, total FROM totals WHERE region <> 'south' ORDER BY total DESC",
    )
    expect(grouped.status).toBe('answer')
    expect(grouped.columns).toEqual(['region', 'total'])
    expect(grouped.rows).toEqual([['north', '500']])
  })

  it('лимит обрезает строки, truncated и rowCount согласованы', () => {
    const truncated = runAdhocSql(makeHandle(), 'SELECT region FROM sales', { limit: 3 })
    expect(truncated.status).toBe('answer')
    expect(truncated.rows).toHaveLength(3)
    expect(truncated.rowCount).toBe(3)
    expect(truncated.truncated).toBe(true)

    const exact = runAdhocSql(makeHandle(), 'SELECT region FROM sales', { limit: 5 })
    expect(exact.rows).toHaveLength(5)
    expect(exact.truncated).toBe(false)

    const byDefault = runAdhocSql(makeHandle(), 'SELECT region FROM sales')
    expect(byDefault.rows).toHaveLength(5)
    expect(byDefault.truncated).toBe(false)

    const clamped = runAdhocSql(makeHandle(), 'SELECT region FROM sales', { limit: 0 })
    expect(clamped.rows).toHaveLength(1)
    expect(clamped.truncated).toBe(true)
  })

  it('пустая выборка — columns [] и rows []', () => {
    const result = runAdhocSql(
      makeHandle(),
      "SELECT region, amount FROM sales WHERE region = 'нет'",
    )
    expect(result.status).toBe('answer')
    expect(result.columns).toEqual([])
    expect(result.rows).toEqual([])
    expect(result.rowCount).toBe(0)
    expect(result.truncated).toBe(false)
  })

  it('попытка записи не доходит до источника: валидация отсекает до вызова', () => {
    const calls: string[] = []
    const spy: BiSourceHandle = {
      ...makeHandle(),
      all<T extends Record<string, unknown>>(sql: string, params: readonly unknown[]): T[] {
        calls.push(sql)
        return makeHandle().all<T>(sql, params)
      },
    }
    for (const sql of [
      "DELETE FROM sales WHERE region = 'north'",
      "UPDATE sales SET region = 'x'",
      "INSERT INTO sales (region) VALUES ('x')",
      'DROP TABLE sales',
      'PRAGMA query_only = OFF',
    ]) {
      const result = runAdhocSql(spy, sql)
      expect(result.status).toBe('unknown')
      expect(result.reason).toBeTruthy()
      expect(result.columns).toEqual([])
      expect(result.rows).toEqual([])
      expect(result.rowCount).toBe(0)
      expect(result.truncated).toBe(false)
      expect(result.ms).toBeGreaterThanOrEqual(0)
      expect(result.sql).toBe(sql.trim())
    }
    expect(calls).toEqual([])
  })

  it('скрытая колонка в runAdhocSql отсекается без вызова источника', () => {
    const calls: string[] = []
    const spy: BiSourceHandle = {
      ...makeHandle(),
      all<T extends Record<string, unknown>>(sql: string, params: readonly unknown[]): T[] {
        calls.push(sql)
        return makeHandle().all<T>(sql, params)
      },
    }
    const result = runAdhocSql(spy, 'SELECT region, cost FROM sales', {
      hiddenColumns: ['cost'],
    })
    expect(result.status).toBe('unknown')
    expect(result.reason).toContain('скрыта')
    expect(calls).toEqual([])
  })

  it('ошибка SQLite (несуществующая колонка) превращается в unknown с причиной', () => {
    const drift: BiSourceDefinition = {
      ...SOURCE,
      columns: { ...SOURCE.columns, ghost: 'text' },
    }
    const result = runAdhocSql(makeHandle(drift), 'SELECT ghost FROM sales')
    expect(result.status).toBe('unknown')
    expect(result.reason).toMatch(/^ошибка SQL: /)
    expect(result.reason).toContain('ghost')
    expect(result.columns).toEqual([])
    expect(result.rows).toEqual([])
    expect(result.rowCount).toBe(0)
    expect(result.truncated).toBe(false)
    expect(result.sql).toBe('SELECT ghost FROM sales')
  })

  it('ошибка источника (BiSourceError) — unknown с русской причиной без путей', () => {
    const failing: BiSourceHandle = {
      definition: SOURCE,
      all() {
        throw new BiSourceError('QUERY_FAILED', 'Ошибка выполнения запроса к источнику')
      },
      get() {
        throw new BiSourceError('QUERY_FAILED', 'Ошибка выполнения запроса к источнику')
      },
      bounds() {
        return null
      },
      close() {
        // ничего
      },
    }
    const result = runAdhocSql(failing, 'SELECT region FROM sales')
    expect(result.status).toBe('unknown')
    expect(result.reason).toBe('ошибка SQL: Ошибка выполнения запроса к источнику')
    expect(result.sql).toBe('SELECT region FROM sales')
  })
})
