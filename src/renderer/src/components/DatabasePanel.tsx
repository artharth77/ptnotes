import { useEffect, useState } from 'react'
import {
  mdiConsole,
  mdiContentSaveOutline,
  mdiDatabase,
  mdiFormSelect,
  mdiHistory,
  mdiPencilOutline,
  mdiPlus,
  mdiRefresh,
  mdiTable,
  mdiTableEye,
  mdiTrashCanOutline
} from '@mdi/js'
import { useAppStore } from '../store/useAppStore'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { ConfirmModal, PromptModal } from './Modal'
import { MdiIcon } from './MdiIcon'
import { NewTableModal } from './DatabaseNewTableModal'
import { ViewModal } from './DatabaseViewModal'
import { FormModal } from './DatabaseFormModal'
import { DatabaseBackupsModal } from './DatabaseBackupsModal'

export function DatabasePanel(): React.JSX.Element {
  const activeProject = useAppStore((s) => s.activeProject)
  const databases = useDatabaseStore((s) => s.databases)
  const activeDbId = useDatabaseStore((s) => s.activeDbId)
  const schema = useDatabaseStore((s) => s.schema)
  const activeObject = useDatabaseStore((s) => s.activeObject)
  const loadingDatabases = useDatabaseStore((s) => s.loadingDatabases)
  const loadingSchema = useDatabaseStore((s) => s.loadingSchema)
  const error = useDatabaseStore((s) => s.error)
  const selectDatabase = useDatabaseStore((s) => s.selectDatabase)
  const refreshDatabases = useDatabaseStore((s) => s.refreshDatabases)
  const selectObject = useDatabaseStore((s) => s.selectObject)
  const createDatabase = useDatabaseStore((s) => s.createDatabase)
  const renameDatabase = useDatabaseStore((s) => s.renameDatabase)
  const deleteDatabase = useDatabaseStore((s) => s.deleteDatabase)
  const consoleOpen = useDatabaseStore((s) => s.consoleOpen)
  const savedQueries = useDatabaseStore((s) => s.savedQueries)
  const sqlLoadedQueryId = useDatabaseStore((s) => s.sqlLoadedQueryId)
  const forms = useDatabaseStore((s) => s.forms)
  const activeFormId = useDatabaseStore((s) => s.activeFormId)
  const openConsole = useDatabaseStore((s) => s.openConsole)
  const loadSavedQuery = useDatabaseStore((s) => s.loadSavedQuery)
  const selectForm = useDatabaseStore((s) => s.selectForm)

  const [createOpen, setCreateOpen] = useState(false)
  const [createError, setCreateError] = useState('')
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameError, setRenameError] = useState('')
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [newTableOpen, setNewTableOpen] = useState(false)
  const [newViewOpen, setNewViewOpen] = useState(false)
  const [newFormOpen, setNewFormOpen] = useState(false)
  const [backupsOpen, setBackupsOpen] = useState(false)
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (activeProject) void useDatabaseStore.getState().loadProject(activeProject)
  }, [activeProject])

  async function handleCreate(value: string): Promise<void> {
    if (busy) return
    setBusy(true)
    setActionError('')
    try {
      await createDatabase(value)
      setCreateError('')
      setCreateOpen(false)
    } catch (e) {
      setCreateError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  async function handleRename(value: string): Promise<void> {
    if (!activeDbId || busy) return
    setBusy(true)
    setActionError('')
    try {
      await renameDatabase(activeDbId, value)
      setRenameError('')
      setRenameOpen(false)
    } catch (e) {
      setRenameError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete(): Promise<void> {
    if (!activeDbId || busy) return
    setBusy(true)
    try {
      await deleteDatabase(activeDbId)
      setDeleteOpen(false)
      setActionError('')
    } catch (e) {
      setDeleteOpen(false)
      setActionError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="note-list db-panel">
      <div className="list-header db-panel-header">
        <select
          className="db-select db-db-select"
          value={activeDbId ?? ''}
          title="Active database"
          disabled={databases.length === 0}
          onChange={(e) => void selectDatabase(e.target.value || null)}
        >
          {databases.length === 0 && <option value="">No databases</option>}
          {databases.map((db) => (
            <option key={db.id} value={db.id}>
              {db.name}
            </option>
          ))}
        </select>
        <div className="note-header-actions">
          <button
            className="icon-btn"
            title="New database"
            onClick={() => {
              setCreateError('')
              setCreateOpen(true)
            }}
          >
            <MdiIcon path={mdiPlus} size={16} />
          </button>
          <button
            className="icon-btn"
            title="Rename database"
            disabled={!activeDbId}
            onClick={() => {
              setRenameError('')
              setRenameOpen(true)
            }}
          >
            <MdiIcon path={mdiPencilOutline} size={15} />
          </button>
          <button
            className="icon-btn danger"
            title="Delete database"
            disabled={!activeDbId}
            onClick={() => setDeleteOpen(true)}
          >
            <MdiIcon path={mdiTrashCanOutline} size={15} />
          </button>
          <button
            className="icon-btn"
            title="Backups"
            disabled={!activeDbId}
            onClick={() => setBackupsOpen(true)}
          >
            <MdiIcon path={mdiHistory} size={15} />
          </button>
          <button
            className="icon-btn"
            title="Refresh databases"
            onClick={() => void refreshDatabases()}
          >
            <MdiIcon path={mdiRefresh} size={15} />
          </button>
        </div>
      </div>

      {(actionError || error) && <div className="db-panel-error">{actionError || error}</div>}

      <div className="list-scroll db-objects-scroll">
        {!activeDbId ? (
          <div className="list-empty db-panel-empty">
            {loadingDatabases ? (
              'Loading…'
            ) : (
              <>
                <p>No databases yet.</p>
                <button
                  className="btn primary small"
                  onClick={() => {
                    setCreateError('')
                    setCreateOpen(true)
                  }}
                >
                  <MdiIcon path={mdiDatabase} size={14} /> New Database
                </button>
              </>
            )}
          </div>
        ) : loadingSchema ? (
          <div className="list-empty">Loading tables…</div>
        ) : schema ? (
          <>
            <div
              className={`note-item db-object-item db-console-item ${consoleOpen ? 'active' : ''}`}
              onClick={() => openConsole()}
              title="Run SQL statements and save queries"
            >
              <MdiIcon path={mdiConsole} size={15} />
              <span className="note-item-title">SQL Console</span>
            </div>
            <div className="db-section-head">
              <span>Tables</span>
              <span className="db-section-actions">
                <span className="db-section-count">{schema.tables.length}</span>
                <button
                  className="icon-btn small"
                  title="New table"
                  onClick={() => setNewTableOpen(true)}
                >
                  <MdiIcon path={mdiPlus} size={14} />
                </button>
              </span>
            </div>
            {schema.tables.length === 0 && <div className="db-section-empty">No tables</div>}
            {schema.tables.map((obj) => (
              <div
                key={obj.name}
                className={`note-item db-object-item ${!consoleOpen && activeObject === obj.name ? 'active' : ''}`}
                onClick={() => void selectObject(obj.name)}
                title={`${obj.columns.length} column${obj.columns.length === 1 ? '' : 's'}`}
              >
                <MdiIcon path={mdiTable} size={15} />
                <span className="note-item-title">{obj.name}</span>
                <span className="db-object-cols">{obj.columns.length}</span>
              </div>
            ))}
            <div className="db-section-head">
              <span>Views</span>
              <span className="db-section-actions">
                <span className="db-section-count">{schema.views.length}</span>
                <button
                  className="icon-btn small"
                  title="New view"
                  onClick={() => setNewViewOpen(true)}
                >
                  <MdiIcon path={mdiPlus} size={14} />
                </button>
              </span>
            </div>
            {schema.views.length === 0 && <div className="db-section-empty">No views</div>}
            {schema.views.map((obj) => (
              <div
                key={obj.name}
                className={`note-item db-object-item ${!consoleOpen && activeObject === obj.name ? 'active' : ''}`}
                onClick={() => void selectObject(obj.name)}
                title="Read-only view"
              >
                <MdiIcon path={mdiTableEye} size={15} />
                <span className="note-item-title">{obj.name}</span>
                <span className="db-object-cols">{obj.columns.length}</span>
              </div>
            ))}
            <div className="db-section-head">
              <span>Forms</span>
              <span className="db-section-actions">
                <span className="db-section-count">{forms.length}</span>
                <button
                  className="icon-btn small"
                  title="New form"
                  onClick={() => setNewFormOpen(true)}
                >
                  <MdiIcon path={mdiPlus} size={14} />
                </button>
              </span>
            </div>
            {forms.length === 0 && <div className="db-section-empty">No forms</div>}
            {forms.map((form) => (
              <div
                key={form.id}
                className={`note-item db-object-item ${!consoleOpen && activeFormId === form.id ? 'active' : ''}`}
                onClick={() => void selectForm(form.id)}
                title={`Form bound to ${form.object}`}
              >
                <MdiIcon path={mdiFormSelect} size={15} />
                <span className="note-item-title">{form.name}</span>
                <span className="db-object-cols">{form.fields.length}</span>
              </div>
            ))}
            <div className="db-section-head">
              <span>Saved Queries</span>
              <span className="db-section-count">{savedQueries.length}</span>
            </div>
            {savedQueries.length === 0 && <div className="db-section-empty">No saved queries</div>}
            {savedQueries.map((query) => (
              <div
                key={query.id}
                className={`note-item db-object-item ${consoleOpen && sqlLoadedQueryId === query.id ? 'active' : ''}`}
                onClick={() => loadSavedQuery(query.id)}
                title={query.sql}
              >
                <MdiIcon path={mdiContentSaveOutline} size={15} />
                <span className="note-item-title">{query.name}</span>
              </div>
            ))}
          </>
        ) : (
          <div className="list-empty">Select a database</div>
        )}
      </div>

      {createOpen && (
        <PromptModal
          title="New Database"
          placeholder="Database name"
          submitLabel="Create"
          error={createError}
          onClose={() => setCreateOpen(false)}
          onSubmit={(value) => void handleCreate(value)}
        />
      )}
      {renameOpen && activeDbId && (
        <PromptModal
          title="Rename Database"
          placeholder="Database name"
          initialValue={activeDbId}
          submitLabel="Rename"
          error={renameError}
          onClose={() => setRenameOpen(false)}
          onSubmit={(value) => void handleRename(value)}
        />
      )}
      {deleteOpen && activeDbId && (
        <ConfirmModal
          title="Delete Database"
          message={`Delete the database "${activeDbId}" and all of its tables? This cannot be undone.`}
          confirmLabel="Delete"
          onClose={() => setDeleteOpen(false)}
          onConfirm={() => void handleDelete()}
        />
      )}
      {newTableOpen && <NewTableModal onClose={() => setNewTableOpen(false)} />}
      {newViewOpen && <ViewModal onClose={() => setNewViewOpen(false)} />}
      {newFormOpen && <FormModal onClose={() => setNewFormOpen(false)} />}
      {backupsOpen && activeDbId && <DatabaseBackupsModal onClose={() => setBackupsOpen(false)} />}
    </div>
  )
}
