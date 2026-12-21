import { createPortal } from 'react-dom'
import { useQuery } from '@apollo/client/react'
import { useEffect, useId, useRef } from 'react'
import { biFileName, cellText, drillCellLabel, drillRowsNote, rowsToObjects } from '../../bi'
import { describeError } from '../../errors'
import { csvBlob, jsonBlob, saveBlob } from '../../export'
import { BI_DRILL_QUERY, type BiCatalog, type BiQueryInput } from '../../graphql/bi'
import { OracleLoader } from '../OracleLoader'
import { useOverflowX } from './useOverflowX'

export interface DrillRequest {
  title: string
  metric: string
  input: BiQueryInput
  /** Сужение по значению среза применилось. */
  narrowed: boolean
  clickedLabel: string | null
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Детализация: исходные строки под рамкой запроса. Модальное окно с
 * role="dialog", закрытием по Escape и кнопке, удержанием фокуса; выгрузка
 * CSV/JSON и раскрываемый SQL с параметрами (для проверки ответа).
 */
export function DrillDialog({
  request,
  catalog,
  onClose,
}: {
  request: DrillRequest
  catalog: BiCatalog | null
  onClose: () => void
}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const restoreRef = useRef<HTMLElement | null>(null)
  const { data, loading, error } = useQuery(BI_DRILL_QUERY, {
    variables: { input: request.input, limit: 50 },
    fetchPolicy: 'network-only',
  })
  const result = data?.biDrill ?? null
  const failure = error != null ? describeError(error) : null
  const tableWrap = useOverflowX<HTMLDivElement>((result?.rows.length ?? 0) > 0)

  useEffect(() => {
    restoreRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const root = document.getElementById('root')
    root?.setAttribute('inert', '')
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialogRef.current?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key !== 'Tab') {
        return
      }
      const dialog = dialogRef.current
      if (dialog == null) {
        return
      }
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE))
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (first == null || last == null) {
        return
      }
      const active = document.activeElement
      if (event.shiftKey && (active === first || active === dialog)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
      root?.removeAttribute('inert')
      restoreRef.current?.focus()
    }
  }, [onClose])

  const exportCsv = () => {
    if (result == null) {
      return
    }
    const headers = result.columns.map((column) => column.label)
    saveBlob(csvBlob(headers, result.rows), biFileName(request.metric, 'csv'))
  }

  const exportJson = () => {
    if (result == null) {
      return
    }
    const blob = jsonBlob({
      source: request.metric,
      exportedAt: new Date().toISOString(),
      filter: {
        metric: request.input.metric,
        period: request.input.period ?? null,
        filters: request.input.filters ?? [],
        groupBy: request.input.groupBy ?? null,
        action: request.input.action ?? null,
      },
      order: request.input.order ?? undefined,
      total: result.total,
      count: result.rows.length,
      truncated: result.truncated,
      items: rowsToObjects(result.columns, result.rows),
    })
    saveBlob(blob, biFileName(request.metric, 'json'))
  }

  return createPortal(
    <div
      className="bi-modal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <div
        className="bi-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={dialogRef}
      >
        <header className="bi-dialog__head">
          <div>
            <h3 className="bi-dialog__title" id={titleId}>
              {request.title}
            </h3>
            <p className="bi-dialog__hint">Строки под фильтрами запроса</p>
          </div>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Закрыть
          </button>
        </header>

        {!request.narrowed && request.clickedLabel != null && (
          <p className="bi-note">
            Не удалось определить значение среза «{request.clickedLabel}» — показаны все строки под
            фильтрами.
          </p>
        )}

        {loading && result == null && <OracleLoader text="Загружаю строки…" />}
        {failure != null && (
          <p className="state state--error" role="alert" title={failure.detail}>
            {failure.title}
          </p>
        )}

        {result != null && (
          <>
            {result.status === 'UNKNOWN' ? (
              <p className="bi-widget__unknown">
                {result.reason ?? 'Под фильтрами строк не нашлось.'}
              </p>
            ) : (
              <>
                <div className="bi-dialog__actions">
                  <span className="bi-meta">{drillRowsNote(result)}</span>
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
                  <p className="bi-note">Строк под фильтрами не нашлось.</p>
                ) : (
                  <div
                    ref={tableWrap.ref}
                    className="bi-table-wrap"
                    tabIndex={tableWrap.overflows ? 0 : undefined}
                    role={tableWrap.overflows ? 'region' : undefined}
                    aria-label={
                      tableWrap.overflows
                        ? 'Строки детализации, прокручивается по горизонтали'
                        : undefined
                    }
                  >
                    <table className="bi-table">
                      <thead>
                        <tr>
                          {result.columns.map((column, index) => (
                            <th key={`${column.id}-${index}`} scope="col">
                              {column.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {result.rows.map((row, rowIndex) => (
                          <tr key={rowIndex}>
                            {result.columns.map((column, columnIndex) => (
                              <td key={`${column.id}-${columnIndex}`}>
                                {cellText(drillCellLabel(column.id, row[columnIndex], catalog))}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {result.meta.length > 0 && <p className="bi-meta">{result.meta}</p>}
              </>
            )}

            <details className="bi-sql-details">
              <summary>SQL</summary>
              <pre className="devq__code">{result.provenance.sql}</pre>
              {result.provenance.params.length > 0 && (
                <>
                  <p className="bi-hint">Параметры</p>
                  <pre className="devq__code">
                    {result.provenance.params
                      .map((param, index) => `${index + 1}. ${param}`)
                      .join('\n')}
                  </pre>
                </>
              )}
            </details>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
