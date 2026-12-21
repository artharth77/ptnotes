import { useRef, useState } from 'react'
import { mdiContentSaveOutline, mdiConsole, mdiPlay, mdiPlus, mdiTrashCanOutline } from '@mdi/js'
import type { DatabaseCell } from '@shared/database'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { ConfirmModal, PromptModal } from './Modal'
import { MdiIcon } from './MdiIcon'

function resultCell(cell: DatabaseCell): { text: string; className: string } {
  if (cell === null) return { text: 'NULL', className: 'db-cell db-null' }
  if (typeof cell === 'object') {
    return { text: `<BLOB ${cell.blobSize} bytes>`, className: 'db-cell db-blob' }
  }
  if (typeof cell === 'number') return { text: String(cell), className: 'db-cell db-num' }
  return { text: cell, className: 'db-cell' }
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
          <button className="btn small" title="Start a new query" onClick={newQuery}>
            <MdiIcon path={mdiPlus} size={14} /> New
          </button>
          {sqlLoadedQueryId && (
            <button
              className="btn small danger"
              title="Delete this saved query"
              onClick={() => {
                setDeleteError('')
                setDeleteOpen(true)
              }}
            >
              <MdiIcon path={mdiTrashCanOutline} size={14} /> Delete query
            </button>
          )}
          <button
            className="btn small"
            title="Save this query"
            disabled={!sqlText.trim() || sqlRunning}
            onClick={() => {
              setSaveError('')
              setSaveOpen(true)
            }}
          >
            <MdiIcon path={mdiContentSaveOutline} size={14} /> Save query
          </button>
          <button className="btn primary small" disabled={sqlRunning} onClick={runFromEditor}>
            <MdiIcon path={mdiPlay} size={14} /> {sqlRunning ? 'Running…' : 'Run'}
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
          <span className="db-console-hint">
            One statement at a time · writes save a backup automatically
          </span>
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
        <div className="db-console-status">{statusText}</div>
        {sqlResult && sqlResult.columns.length > 0 && (
          <div className="db-grid-wrap">
            <table className="db-grid db-sql-result-grid">
              <thead>
                <tr>
                  {sqlResult.columns.map((name, index) => (
                    <th key={`${name}-${index}`} className="db-sql-th" title={name}>
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sqlResult.rows.length === 0 && (
                  <tr>
                    <td className="db-grid-message" colSpan={sqlResult.columns.length}>
                      No rows returned.
                    </td>
                  </tr>
                )}
                {sqlResult.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {sqlResult.columns.map((_name, colIndex) => {
                      const { text, className } = resultCell(row[colIndex] ?? null)
                      return (
                        <td key={colIndex} className={className} title={text}>
                          {text}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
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
