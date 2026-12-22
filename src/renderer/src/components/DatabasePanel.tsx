import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  mdiChevronDown,
  mdiChevronRight,
  mdiConsole,
  mdiContentSaveOutline,
  mdiDatabase,
  mdiDotsVertical,
  mdiFormSelect,
  mdiHistory,
  mdiPencilOutline,
  mdiPlay,
  mdiPlus,
  mdiRefresh,
  mdiTable,
  mdiTableEye,
  mdiTrashCanOutline
} from '@mdi/js'
import type { DatabaseObject, DatabaseSavedQuery } from '@shared/database'
import type { DatabaseForm } from '@shared/databaseForms'
import { useAppStore } from '../store/useAppStore'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { ConfirmModal, PromptModal } from './Modal'
import { MdiIcon } from './MdiIcon'
import { DropdownSelect } from './DropdownSelect'
import { EditTableModal, NewTableModal } from './DatabaseNewTableModal'
import { RowModal } from './DatabaseRowModal'
import { ViewModal } from './DatabaseViewModal'
import { FormModal } from './DatabaseFormModal'
import { DatabaseBackupsModal } from './DatabaseBackupsModal'

type DbSection = 'tables' | 'views' | 'forms' | 'queries'

type MenuTarget =
  | { kind: 'table'; object: DatabaseObject }
  | { kind: 'view'; object: DatabaseObject }
  | { kind: 'form'; form: DatabaseForm }
  | { kind: 'query'; query: DatabaseSavedQuery }
  | { kind: 'database' }

type DeleteTarget =
  | { kind: 'table'; name: string }
  | { kind: 'view'; name: string }
  | { kind: 'form'; id: string; name: string }
  | { kind: 'query'; id: string; name: string }

function deleteTargetText(target: DeleteTarget): { title: string; message: string } {
  switch (target.kind) {
    case 'table':
      return {
        title: 'Delete Table',
        message: `Delete the table "${target.name}" and all of its rows? This cannot be undone.`
      }
    case 'view':
      return {
        title: 'Delete View',
        message: `Delete the view "${target.name}"? This cannot be undone.`
      }
    case 'form':
      return {
        title: 'Delete Form',
        message: `Delete the form "${target.name}"? This cannot be undone.`
      }
    case 'query':
      return {
        title: 'Delete Saved Query',
        message: `Delete the saved query "${target.name}"? This cannot be undone.`
      }
  }
}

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
  const deleteTable = useDatabaseStore((s) => s.deleteTable)
  const deleteView = useDatabaseStore((s) => s.deleteView)
  const deleteForm = useDatabaseStore((s) => s.deleteForm)
  const deleteQuery = useDatabaseStore((s) => s.deleteQuery)
  const runSql = useDatabaseStore((s) => s.runSql)
  const requestNewFormRecord = useDatabaseStore((s) => s.requestNewFormRecord)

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
  const [collapsedSections, setCollapsedSections] = useState<Record<DbSection, boolean>>({
    tables: false,
    views: false,
    forms: false,
    queries: false
  })
  const [editTable, setEditTable] = useState<DatabaseObject | null>(null)
  const [editView, setEditView] = useState<DatabaseObject | null>(null)
  const [editForm, setEditForm] = useState<DatabaseForm | null>(null)
  const [addRowObject, setAddRowObject] = useState<DatabaseObject | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null)
  const [menuTarget, setMenuTarget] = useState<MenuTarget | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  function toggleSection(section: DbSection): void {
    setCollapsedSections((prev) => ({ ...prev, [section]: !prev[section] }))
  }

  function openMenuAt(x: number, y: number, target: MenuTarget): void {
    setMenuTarget(target)
    setMenu({ x, y })
    setMenuPos(null)
  }

  function openMenu(e: React.MouseEvent, target: MenuTarget): void {
    e.preventDefault()
    e.stopPropagation()
    openMenuAt(e.clientX, e.clientY, target)
  }

  function closeMenu(): void {
    setMenu(null)
    setMenuPos(null)
    setMenuTarget(null)
  }

  useLayoutEffect(() => {
    if (!menu) return
    const el = menuRef.current
    if (!el) return
    setMenuPos({
      x: Math.max(8, Math.min(menu.x, window.innerWidth - el.offsetWidth - 8)),
      y: Math.max(8, Math.min(menu.y, window.innerHeight - el.offsetHeight - 8))
    })
  }, [menu])

  useEffect(() => {
    if (!menu) return
    function close(): void {
      setMenu(null)
      setMenuPos(null)
    }
    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
    }
  }, [menu])

  function formEditable(form: DatabaseForm): boolean {
    const object = schema
      ? [...schema.tables, ...schema.views].find((o) => o.name === form.object)
      : null
    return (
      object?.kind === 'table' &&
      object.editable &&
      form.fields.some((field) => object.columns.some((column) => column.name === field.column))
    )
  }

  async function handleDeleteObject(): Promise<void> {
    if (!deleteTarget || busy) return
    setBusy(true)
    setActionError('')
    try {
      if (deleteTarget.kind === 'table') await deleteTable(deleteTarget.name)
      else if (deleteTarget.kind === 'view') await deleteView(deleteTarget.name)
      else if (deleteTarget.kind === 'form') await deleteForm(deleteTarget.id)
      else await deleteQuery(deleteTarget.id)
      setDeleteTarget(null)
    } catch (e) {
      setDeleteTarget(null)
      setActionError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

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
        <DropdownSelect
          className="db-picker-btn"
          value={activeDbId ?? ''}
          options={databases.map((db) => ({ value: db.id, label: db.name }))}
          onChange={(id) => void selectDatabase(id || null)}
          placeholder={databases.length === 0 ? 'No databases' : 'Select database'}
          title="Active database"
          ariaLabel="Active database"
          disabled={databases.length === 0}
        />
        <div className="note-header-actions">
          <button
            className="icon-btn"
            title="Refresh databases"
            onClick={() => void refreshDatabases()}
          >
            <MdiIcon path={mdiRefresh} size={15} />
          </button>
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
            title="Database actions"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              openMenuAt(rect.right - 4, rect.bottom + 4, { kind: 'database' })
            }}
          >
            <MdiIcon path={mdiDotsVertical} size={16} />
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
              <button
                type="button"
                className="db-section-toggle"
                aria-expanded={!collapsedSections.tables}
                onClick={() => toggleSection('tables')}
              >
                <MdiIcon
                  path={collapsedSections.tables ? mdiChevronRight : mdiChevronDown}
                  size={14}
                />
                <span>Tables</span>
              </button>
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
            {!collapsedSections.tables && (
              <>
                {schema.tables.length === 0 && <div className="db-section-empty">No tables</div>}
                {schema.tables.map((obj) => (
                  <div
                    key={obj.name}
                    className={`note-item db-object-item ${!consoleOpen && activeObject === obj.name ? 'active' : ''}`}
                    onClick={() => void selectObject(obj.name)}
                    onContextMenu={(e) => openMenu(e, { kind: 'table', object: obj })}
                    title={`${obj.columns.length} column${obj.columns.length === 1 ? '' : 's'}`}
                  >
                    <MdiIcon path={mdiTable} size={15} />
                    <span className="note-item-title">{obj.name}</span>
                  </div>
                ))}
              </>
            )}
            <div className="db-section-head">
              <button
                type="button"
                className="db-section-toggle"
                aria-expanded={!collapsedSections.views}
                onClick={() => toggleSection('views')}
              >
                <MdiIcon
                  path={collapsedSections.views ? mdiChevronRight : mdiChevronDown}
                  size={14}
                />
                <span>Views</span>
              </button>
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
            {!collapsedSections.views && (
              <>
                {schema.views.length === 0 && <div className="db-section-empty">No views</div>}
                {schema.views.map((obj) => (
                  <div
                    key={obj.name}
                    className={`note-item db-object-item ${!consoleOpen && activeObject === obj.name ? 'active' : ''}`}
                    onClick={() => void selectObject(obj.name)}
                    onContextMenu={(e) => openMenu(e, { kind: 'view', object: obj })}
                    title="Read-only view"
                  >
                    <MdiIcon path={mdiTableEye} size={15} />
                    <span className="note-item-title">{obj.name}</span>
                  </div>
                ))}
              </>
            )}
            <div className="db-section-head">
              <button
                type="button"
                className="db-section-toggle"
                aria-expanded={!collapsedSections.forms}
                onClick={() => toggleSection('forms')}
              >
                <MdiIcon
                  path={collapsedSections.forms ? mdiChevronRight : mdiChevronDown}
                  size={14}
                />
                <span>Forms</span>
              </button>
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
            {!collapsedSections.forms && (
              <>
                {forms.length === 0 && <div className="db-section-empty">No forms</div>}
                {forms.map((form) => (
                  <div
                    key={form.id}
                    className={`note-item db-object-item ${!consoleOpen && activeFormId === form.id ? 'active' : ''}`}
                    onClick={() => void selectForm(form.id)}
                    onContextMenu={(e) => openMenu(e, { kind: 'form', form })}
                    title={`Form bound to ${form.object}`}
                  >
                    <MdiIcon path={mdiFormSelect} size={15} />
                    <span className="note-item-title">{form.name}</span>
                  </div>
                ))}
              </>
            )}
            <div className="db-section-head">
              <button
                type="button"
                className="db-section-toggle"
                aria-expanded={!collapsedSections.queries}
                onClick={() => toggleSection('queries')}
              >
                <MdiIcon
                  path={collapsedSections.queries ? mdiChevronRight : mdiChevronDown}
                  size={14}
                />
                <span>Saved Queries</span>
              </button>
              <span className="db-section-actions">
                <span className="db-section-count">{savedQueries.length}</span>
              </span>
            </div>
            {!collapsedSections.queries && (
              <>
                {savedQueries.length === 0 && (
                  <div className="db-section-empty">No saved queries</div>
                )}
                {savedQueries.map((query) => (
                  <div
                    key={query.id}
                    className={`note-item db-object-item ${consoleOpen && sqlLoadedQueryId === query.id ? 'active' : ''}`}
                    onClick={() => loadSavedQuery(query.id)}
                    onContextMenu={(e) => openMenu(e, { kind: 'query', query })}
                    title={query.sql}
                  >
                    <MdiIcon path={mdiContentSaveOutline} size={15} />
                    <span className="note-item-title">{query.name}</span>
                  </div>
                ))}
              </>
            )}
          </>
        ) : (
          <div className="list-empty">Select a database</div>
        )}
      </div>

      {menu && menuTarget && (
        <>
          <div
            className="menu-overlay"
            onClick={closeMenu}
            onContextMenu={(e) => {
              e.preventDefault()
              closeMenu()
            }}
          />
          <div
            ref={menuRef}
            className="note-menu"
            style={{
              left: menuPos?.x ?? menu.x,
              top: menuPos?.y ?? menu.y,
              visibility: menuPos ? 'visible' : 'hidden'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {menuTarget.kind === 'database' && (
              <>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    closeMenu()
                    setCreateError('')
                    setCreateOpen(true)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiPlus} size={16} />
                  </span>
                  New database
                </button>
                <button
                  className="note-menu-item"
                  disabled={!activeDbId}
                  onClick={() => {
                    closeMenu()
                    setRenameError('')
                    setRenameOpen(true)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiPencilOutline} size={16} />
                  </span>
                  Rename database
                </button>
                <button
                  className="note-menu-item danger"
                  disabled={!activeDbId}
                  onClick={() => {
                    closeMenu()
                    setDeleteOpen(true)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiTrashCanOutline} size={16} />
                  </span>
                  Delete database
                </button>
                <div className="note-menu-sep" />
                <button
                  className="note-menu-item"
                  disabled={!activeDbId}
                  onClick={() => {
                    closeMenu()
                    setBackupsOpen(true)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiHistory} size={16} />
                  </span>
                  Backup / Restore
                </button>
              </>
            )}
            {menuTarget.kind === 'table' && (
              <>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    closeMenu()
                    setNewTableOpen(true)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiPlus} size={16} />
                  </span>
                  New table
                </button>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    closeMenu()
                    setEditTable(menuTarget.object)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiPencilOutline} size={16} />
                  </span>
                  Edit table
                </button>
                <button
                  className="note-menu-item danger"
                  onClick={() => {
                    closeMenu()
                    setDeleteTarget({ kind: 'table', name: menuTarget.object.name })
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiTrashCanOutline} size={16} />
                  </span>
                  Delete table
                </button>
                <div className="note-menu-sep" />
                <button
                  className="note-menu-item"
                  disabled={!menuTarget.object.editable}
                  title={
                    menuTarget.object.editable
                      ? undefined
                      : 'This table has no primary key or rowid'
                  }
                  onClick={() => {
                    const object = menuTarget.object
                    closeMenu()
                    void selectObject(object.name).then(() => setAddRowObject(object))
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiPlus} size={16} />
                  </span>
                  New record
                </button>
              </>
            )}
            {menuTarget.kind === 'view' && (
              <>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    closeMenu()
                    setNewViewOpen(true)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiPlus} size={16} />
                  </span>
                  New view
                </button>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    closeMenu()
                    setEditView(menuTarget.object)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiPencilOutline} size={16} />
                  </span>
                  Edit view
                </button>
                <button
                  className="note-menu-item danger"
                  onClick={() => {
                    closeMenu()
                    setDeleteTarget({ kind: 'view', name: menuTarget.object.name })
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiTrashCanOutline} size={16} />
                  </span>
                  Delete view
                </button>
              </>
            )}
            {menuTarget.kind === 'form' && (
              <>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    closeMenu()
                    setNewFormOpen(true)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiPlus} size={16} />
                  </span>
                  New form
                </button>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    closeMenu()
                    setEditForm(menuTarget.form)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiPencilOutline} size={16} />
                  </span>
                  Edit form
                </button>
                <button
                  className="note-menu-item danger"
                  onClick={() => {
                    closeMenu()
                    setDeleteTarget({
                      kind: 'form',
                      id: menuTarget.form.id,
                      name: menuTarget.form.name
                    })
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiTrashCanOutline} size={16} />
                  </span>
                  Delete form
                </button>
                <div className="note-menu-sep" />
                <button
                  className="note-menu-item"
                  disabled={!formEditable(menuTarget.form)}
                  title={
                    formEditable(menuTarget.form)
                      ? undefined
                      : 'This form is bound to a read-only object'
                  }
                  onClick={() => {
                    const form = menuTarget.form
                    closeMenu()
                    void selectForm(form.id).then(() => requestNewFormRecord())
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiPlus} size={16} />
                  </span>
                  New record
                </button>
              </>
            )}
            {menuTarget.kind === 'query' && (
              <>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    const query = menuTarget.query
                    closeMenu()
                    loadSavedQuery(query.id)
                    void runSql()
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiPlay} size={16} />
                  </span>
                  Run query
                </button>
                <button
                  className="note-menu-item danger"
                  onClick={() => {
                    closeMenu()
                    setDeleteTarget({
                      kind: 'query',
                      id: menuTarget.query.id,
                      name: menuTarget.query.name
                    })
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiTrashCanOutline} size={16} />
                  </span>
                  Delete query
                </button>
              </>
            )}
          </div>
        </>
      )}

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
      {editTable && <EditTableModal object={editTable} onClose={() => setEditTable(null)} />}
      {editView && <ViewModal view={editView} onClose={() => setEditView(null)} />}
      {editForm && <FormModal form={editForm} onClose={() => setEditForm(null)} />}
      {addRowObject && <RowModal object={addRowObject} onClose={() => setAddRowObject(null)} />}
      {deleteTarget && (
        <ConfirmModal
          title={deleteTargetText(deleteTarget).title}
          message={deleteTargetText(deleteTarget).message}
          confirmLabel="Delete"
          disabled={busy}
          onClose={() => setDeleteTarget(null)}
          onConfirm={() => void handleDeleteObject()}
        />
      )}
      {backupsOpen && activeDbId && <DatabaseBackupsModal onClose={() => setBackupsOpen(false)} />}
    </div>
  )
}
