import { useLazyQuery } from '@apollo/client/react'
import { useState, type FormEvent } from 'react'
import { biFileName, cellText, rowsToObjects, sqlRowsNote } from '../../bi'
import { describeError } from '../../errors'
import { csvBlob, jsonBlob, saveBlob } from '../../export'
import { BI_SQL_QUERY, type BiCatalog } from '../../graphql/bi'
import { OracleLoader } from '../OracleLoader'
import { Select } from '../Select'

const SQL_LIMIT = 100

/**
 * Ad-hoc SQL только на чтение: выполняется, когда консоль включена на
 * сервере и роль — владелец или аналитик. Результат — таблица, время и
 * выгрузка CSV/JSON; ошибки и отказы показываются по-русски.
 */
export function SqlPanel({ catalog }: { catalog: BiCatalog }) {
  const [sql, setSql] = useState('')
  const [sourceId, setSourceId] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)
  const [runSql, state] = useLazyQuery(BI_SQL_QUERY, { fetchPolicy: 'network-only' })

  const effectiveSourceId = catalog.sources.some((source) => source.id === sourceId)
    ? sourceId
    : (catalog.sources[0]?.id ?? '')
  const result = state.data?.biSql ?? null
  const failure = state.error != null ? describeError(state.error) : null

  const run = () => {
    const trimmed = sql.trim()
    if (trimmed.length === 0) {
      setLocalError('Введите SQL-запрос.')
      return
    }
    setLocalError(null)
    void runSql({
      variables: {
        sql: trimmed,
        sourceId: effectiveSourceId.length > 0 ? effectiveSourceId : null,
        limit: SQL_LIMIT,
      },
    })
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    run()
  }

  const exportCsv = () => {
    if (result == null) {
      return
    }
    saveBlob(csvBlob(result.columns, result.rows), biFileName('sql', 'csv'))
  }

  const exportJson = () => {
    if (result == null) {
      return
    }
    const blob = jsonBlob({
      source: 'sql',
      exportedAt: new Date().toISOString(),
      filter: { sql: result.sql, sourceId: effectiveSourceId },
      total: result.rowCount,
      count: result.rows.length,
      truncated: result.truncated,
      items: rowsToObjects(
        result.columns.map((column) => ({ id: column, label: column })),
        result.rows,
      ),
    })
    saveBlob(blob, biFileName('sql', 'json'))
  }

  return (
    <section className="bi-block" aria-labelledby="bi-sql-title">
      <div className="bi-block__head">
        <h3 className="panel__title" id="bi-sql-title">
          SQL-консоль
        </h3>
        <span className="panel__hint">
          Только SELECT, чтение · ролям с RLS-политиками SQL закрыт · лимит 100 строк
        </span>
      </div>

      <form className="bi-sql" onSubmit={submit}>
        <div className="bi-sqlbar">
          <div className="bi-control">
            <span>Источник</span>
            <Select
              className="bi-select"
              triggerClassName="bi-input"
              ariaLabel="Источник"
              value={effectiveSourceId}
              options={catalog.sources.map((source) => ({
                value: source.id,
                label: source.label,
              }))}
              onChange={setSourceId}
            />
          </div>
          <span className="bi-hint">Ctrl+Enter — выполнить</span>
        </div>
        <label className="bi-control">
          <span>Запрос</span>
          <textarea
            className="bi-sql__input"
            value={sql}
            rows={5}
            spellCheck={false}
            placeholder="SELECT ... FROM ... LIMIT 10"
            onChange={(event) => setSql(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault()
                run()
              }
            }}
          />
        </label>
        <div className="bi-actions">
          <button type="submit" className="btn" disabled={state.loading}>
            {state.loading ? 'Выполняю…' : 'Выполнить'}
          </button>
        </div>
      </form>

      {localError != null && (
        <p className="bi-error" role="alert">
          {localError}
        </p>
      )}
      {failure != null && (
        <p className="state state--error" role="alert" title={failure.detail}>
          {failure.title}
        </p>
      )}
      {state.loading && result == null && <OracleLoader text="Выполняю запрос…" />}

      {result != null && (
        <div className="bi-sql__result">
          {result.status === 'UNKNOWN' ? (
            <p className="bi-error">{result.reason ?? 'Запрос не выполнен.'}</p>
          ) : (
            <>
              <div className="bi-dialog__actions">
                <span className="bi-meta">{sqlRowsNote(result)}</span>
                <div className="bi-actions">
                  <button
                    type="button"
                    className="btn btn--ghost bi-btn-sm"
                    onClick={exportCsv}
                    disabled={result.rows.length === 0}
                  >
                    CSV
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost bi-btn-sm"
                    onClick={exportJson}
                    disabled={result.rows.length === 0}
                  >
                    JSON
                  </button>
                </div>
              </div>
              {result.rows.length === 0 ? (
                <p className="bi-note">Запрос не вернул строк.</p>
              ) : (
                <div className="bi-table-wrap">
                  <table className="bi-table">
                    <thead>
                      <tr>
                        {result.columns.map((column, index) => (
                          <th key={`${column}-${index}`} scope="col">
                            {column}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.rows.map((row, rowIndex) => (
                        <tr key={rowIndex}>
                          {result.columns.map((column, columnIndex) => (
                            <td key={`${column}-${columnIndex}`}>{cellText(row[columnIndex])}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}
