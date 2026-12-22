import { useRef, useState } from 'react'
import { mdiContentSaveOutline, mdiConsole, mdiPlay, mdiPlus, mdiTrashCanOutline } from '@mdi/js'
import type { DatabaseCell, DatabaseSqlResult } from '@shared/database'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { ConfirmModal, PromptModal } from './Modal'
import { MdiIcon } from './MdiIcon'
import { ColumnResizer, GridPager } from './DatabaseGridControls'
import { useColumnWidths } from '../useColumnWidths'

const SQL_RESULT_PAGE_SIZE = 100

function resultCell(cell: DatabaseCell): { text: string; className: string } {
  if (cell === null) return { text: 'NULL', className: 'db-cell db-null' }
  if (typeof cell === 'object') {
    return { text: `<BLOB ${cell.blobSize} bytes>`, className: 'db-cell db-blob' }
  }
  if (typeof cell === 'number') return { text: String(cell), className: 'db-cell db-num' }
  return { text: cell, className: 'db-cell' }
}

function SqlResultGrid({
  result,
  statusText
}: {
  result: DatabaseSqlResult
  statusText: string
}): React.JSX.Element {
  const [page, setPage] = useState(0)
  const columnKeys = result.columns.map((_name, index) => String(index))
  const columns = useColumnWidths(columnKeys)
  const totalPages = Math.max(1, Math.ceil(result.rows.length / SQL_RESULT_PAGE_SIZE))
  const safePage = Math.min(page, totalPages - 1)
  const start = safePage * SQL_RESULT_PAGE_SIZE
  const rows = result.rows.slice(start, start + SQL_RESULT_PAGE_SIZE)
  const summary =
    result.rows.length === 0
      ? '0 of 0'
      : `${start + 1}–${start + rows.length} of ${result.rows.length}`

  return (
    <>
      <div className="db-console-status">
        <span className="db-console-status-text">{statusText}</span>
        <GridPager
          summary={summary}
          page={safePage + 1}
          totalPages={totalPages}
          canPrev={safePage > 0}
          canNext={safePage < totalPages - 1}
          onPrev={() => setPage(Math.max(0, safePage - 1))}
          onNext={() => setPage(Math.min(totalPages - 1, safePage + 1))}
        />
      </div>
      <div className="db-grid-wrap">
        <table className="db-grid db-sql-result-grid">
          <colgroup>
            {columnKeys.map((key) => (
              <col key={key} style={{ width: columns.widthFor(key) }} />
            ))}
            <col />
          </colgroup>
          <thead>
            <tr>
              {result.columns.map((name, index) => (
                <th key={`${name}-${index}`} className="db-sql-th" title={name}>
                  {name}
                  <ColumnResizer
                    columnKey={String(index)}
                    label={name || `Column ${index + 1}`}
                    controls={columns}
                  />
                </th>
              ))}
              <th className="db-grid-filler" aria-hidden="true" />
            </tr>
          </thead>
          <tbody>
            {result.rows.length === 0 && (
              <tr>
                <td className="db-grid-message" colSpan={result.columns.length + 1}>
                  No rows returned.
                </td>
              </tr>
            )}
            {rows.map((row, rowIndex) => (
              <tr key={start + rowIndex}>
                {result.columns.map((_name, colIndex) => {
                  const { text, className } = resultCell(row[colIndex] ?? null)
                  return (
                    <td key={colIndex} className={className} title={text}>
                      {text}
                    </td>
                  )
                })}
                <td className="db-grid-filler" aria-hidden="true" />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

export function DatabaseSqlConsole(): React.JSX.Element {
  const databases = useDatabaseStore((s) => s.databases)
  const activeDbId = useDatabaseStore((s) => s.activeDbId)
  const savedQueries = useDatabaseStore((s) => s.savedQueries)
  const sqlText = useDatabaseStore((s) => s.sqlText)
  const sqlResult = useDatabaseStore((s) => s.sqlResult)
  const sqlError = useDatabaseStore((s) => s.sqlError)
  const sqlRunning = useDatabaseStore((s) => s.sqlRunning)
  const sqlLoadedQueryId = useDatabaseStore((s) => s.sqlLoadedQueryId)
  const sqlLoadedQueryName = useDatabaseStore((s) => s.sqlLoadedQueryName)
  const setSqlText = useDatabaseStore((s) => s.setSqlText)
  const runSql = useDatabaseStore((s) => s.runSql)
  const newQuery = useDatabaseStore((s) => s.newQuery)
  const loadSavedQuery = useDatabaseStore((s) => s.loadSavedQuery)
  const saveQuery = useDatabaseStore((s) => s.saveQuery)
  const deleteQuery = useDatabaseStore((s) => s.deleteQuery)

  const [saveOpen, setSaveOpen] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [quickSaveError, setQuickSaveError] = useState('')
  const editorRef = useRef<HTMLTextAreaElement>(null)

  const dbMeta = databases.find((d) => d.id === activeDbId) ?? null

  function runFromEditor(): void {
    const el = editorRef.current
    const selected =
      el && el.selectionEnd > el.selectionStart
        ? el.value.slice(el.selectionStart, el.selectionEnd)
        : undefined
    void runSql(selected)
  }

  async function handleSave(name: string): Promise<void> {
    if (saving) return
    setSaving(true)
    setSaveError('')
    try {
      await saveQuery({
        id: sqlLoadedQueryId ?? null,
        name,
        sql: sqlText
      })
      setSaveOpen(false)
    } catch (e) {
      setSaveError(friendlyError(e))
    } finally {
      setSaving(false)
    }
  }

  async function quickSave(): Promise<void> {
    if (!sqlText.trim() || sqlRunning || saving) return
    if (!sqlLoadedQueryId || !sqlLoadedQueryName) {
      setSaveError('')
      setSaveOpen(true)
      return
    }
    setSaving(true)
    setQuickSaveError('')
    try {
      await saveQuery({ id: sqlLoadedQueryId, name: sqlLoadedQueryName, sql: sqlText })
    } catch (e) {
      setQuickSaveError(friendlyError(e))
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(): Promise<void> {
    if (!sqlLoadedQueryId || deleting) return
    setDeleting(true)
    setDeleteError('')
    try {
      await deleteQuery(sqlLoadedQueryId)
      setDeleteOpen(false)
    } catch (e) {
      setDeleteError(friendlyError(e))
      setDeleteOpen(false)
    } finally {
      setDeleting(false)
    }
  }

  const statusText = sqlRunning
    ? 'Running…'
    : sqlResult
      ? sqlResult.columns.length > 0
        ? `${sqlResult.rows.length} row${sqlResult.rows.length === 1 ? '' : 's'} returned${
            sqlResult.truncated ? ' · showing the first 500' : ''
          }${sqlResult.hasWrite ? ' · backup saved' : ''}`
        : `Statement executed${
            sqlResult.changes > 0
              ? ` · ${sqlResult.changes} row${sqlResult.changes === 1 ? '' : 's'} affected`
              : ''
          }${sqlResult.hasWrite ? ' · backup saved' : ''}`
      : 'Run a statement to see results.'

  return (
    <div className="db-workspace db-console-workspace">
      <div className="db-header">
        <div className="db-header-title">
          <MdiIcon path={mdiConsole} size={18} />
          <h2>SQL Console</h2>
          <span className="db-badge">SQL</span>
          <span className="db-header-meta">
            {dbMeta ? `${dbMeta.name}.db` : ''}
            {sqlLoadedQueryName ? ` · Saved query: ${sqlLoadedQueryName}` : ''}
          </span>
        </div>
        <div className="db-header-actions">
          <button className="icon-btn" title="Start a new query" onClick={newQuery}>
            <MdiIcon path={mdiPlus} size={16} />
            <span>New</span>
          </button>
          {sqlLoadedQueryId && (
            <button
              className="icon-btn danger"
              title="Delete this saved query"
              onClick={() => {
                setDeleteError('')
                setDeleteOpen(true)
              }}
            >
              <MdiIcon path={mdiTrashCanOutline} size={16} />
              <span>Delete query</span>
            </button>
          )}
          <button
            className="icon-btn"
            title="Save this query"
            disabled={!sqlText.trim() || sqlRunning}
            onClick={() => {
              setSaveError('')
              setSaveOpen(true)
            }}
          >
            <MdiIcon path={mdiContentSaveOutline} size={16} />
            <span>Save query</span>
          </button>
          <button className="icon-btn" disabled={sqlRunning} onClick={runFromEditor}>
            <MdiIcon path={mdiPlay} size={16} />
            <span>{sqlRunning ? 'Running…' : 'Run'}</span>
          </button>
        </div>
      </div>

      {(deleteError || quickSaveError) && (
        <div className="db-action-error">{deleteError || quickSaveError}</div>
      )}

      <div className="db-console-editor-wrap">
        <div className="db-console-bar">
          {savedQueries.length > 0 && (
            <select
              className="db-select db-console-query-select"
              value={sqlLoadedQueryId ?? ''}
              title="Load a saved query"
              onChange={(e) => {
                if (e.target.value) loadSavedQuery(e.target.value)
              }}
            >
              <option value="">Saved queries…</option>
              {savedQueries.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.name}
                </option>
              ))}
            </select>
          )}
          <span className="db-console-shortcut">
            ⌘/Ctrl+Enter run selection/all · ⌘/Ctrl+S save
          </span>
        </div>
        <textarea
          ref={editorRef}
          className="db-sql-editor"
          value={sqlText}
          spellCheck={false}
          autoFocus
          placeholder={'SELECT * FROM contacts\n-- or\nUPDATE contacts SET active = 1 WHERE id = 1'}
          aria-label="SQL statement"
          onChange={(e) => setSqlText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              runFromEditor()
            } else if (e.key.toLowerCase() === 's' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              void quickSave()
            }
          }}
        />
      </div>

      {sqlError && <div className="db-action-error">{sqlError}</div>}

      <div className="db-console-result">
        {sqlResult && sqlResult.columns.length > 0 ? (
          <SqlResultGrid result={sqlResult} statusText={statusText} />
        ) : (
          <div className="db-console-status">
            <span className="db-console-status-text">{statusText}</span>
          </div>
        )}
      </div>

      {saveOpen && (
        <PromptModal
          title="Save Query"
          placeholder="Query name"
          initialValue={sqlLoadedQueryName ?? ''}
          submitLabel="Save"
          error={saveError}
          onClose={() => setSaveOpen(false)}
          onSubmit={(name) => void handleSave(name)}
        />
      )}
      {deleteOpen && sqlLoadedQueryName && (
        <ConfirmModal
          title="Delete Saved Query"
          message={`Delete the saved query "${sqlLoadedQueryName}"? The SQL text stays in the editor.`}
          confirmLabel="Delete"
          disabled={deleting}
          onClose={() => setDeleteOpen(false)}
          onConfirm={() => void handleDelete()}
        />
      )}
    </div>
  )
}
