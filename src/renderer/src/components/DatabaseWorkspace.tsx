import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import {
  mdiArrowDown,
  mdiArrowUp,
  mdiDatabase,
  mdiMagnify,
  mdiPencilOutline,
  mdiPlus,
  mdiRefresh,
  mdiTable,
  mdiTableEye,
  mdiTrashCanOutline
} from '@mdi/js'
import type {
  DatabaseCell,
  DatabaseColumn,
  DatabaseObject,
  DatabaseSqlParam
} from '@shared/database'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { ConfirmModal } from './Modal'
import { MdiIcon } from './MdiIcon'
import { EditTableModal, NewTableModal } from './DatabaseNewTableModal'
import { RowModal, type RowEditTarget } from './DatabaseRowModal'
import { DatabaseSqlConsole } from './DatabaseSqlConsole'
import { ViewModal } from './DatabaseViewModal'
import { FormRunner } from './DatabaseFormRunner'
import { DatabaseBlobModal } from './DatabaseBlobModal'
import { ColumnResizer, GridPager } from './DatabaseGridControls'
import { useColumnWidths } from '../useColumnWidths'

function cellDisplay(
  cell: DatabaseCell,
  column: DatabaseColumn
): { text: string; className: string } {
  if (cell === null) return { text: 'NULL', className: 'db-cell db-null' }
  if (typeof cell === 'object') {
    return { text: `<BLOB ${cell.blobSize} bytes>`, className: 'db-cell db-blob' }
  }
  if (column.logicalType === 'boolean' && (cell === 0 || cell === 1)) {
    return { text: cell === 1 ? 'Yes' : 'No', className: 'db-cell db-bool' }
  }
  if (typeof cell === 'number') return { text: String(cell), className: 'db-cell db-num' }
  return { text: cell, className: 'db-cell' }
}

function Grid({
  object,
  widthStorageKey,
  onAddRow,
  onEditRow,
  onDeleteRows,
  onPreviewBlob
}: {
  object: DatabaseObject
  widthStorageKey: string | null
  onAddRow: () => void
  onEditRow: (cells: DatabaseCell[], rowKey: DatabaseSqlParam[]) => void
  onDeleteRows: (rowKeys: DatabaseSqlParam[][]) => void
  onPreviewBlob: (column: string, rowKey: DatabaseSqlParam[]) => void
}): React.JSX.Element {
  const result = useDatabaseStore((s) => s.result)
  const search = useDatabaseStore((s) => s.search)
  const filters = useDatabaseStore((s) => s.filters)
  const sort = useDatabaseStore((s) => s.sort)
  const page = useDatabaseStore((s) => s.page)
  const loadingQuery = useDatabaseStore((s) => s.loadingQuery)
  const queryError = useDatabaseStore((s) => s.queryError)
  const setSearch = useDatabaseStore((s) => s.setSearch)
  const setFilter = useDatabaseStore((s) => s.setFilter)
  const toggleSort = useDatabaseStore((s) => s.toggleSort)
  const setPage = useDatabaseStore((s) => s.setPage)
  const refreshQuery = useDatabaseStore((s) => s.refreshQuery)
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const anchorKeyRef = useRef<string | null>(null)
  const columnKeys = object.columns.map((col) => col.name)
  const columns = useColumnWidths(columnKeys, { storageKey: widthStorageKey })

  const filterKey = `${search}\u0000${JSON.stringify(filters)}`
  const prevFilterKey = useRef(filterKey)
  useEffect(() => {
    if (prevFilterKey.current === filterKey) return
    prevFilterKey.current = filterKey
    const timer = setTimeout(() => {
      void refreshQuery()
    }, 250)
    return () => clearTimeout(timer)
  }, [filterKey, refreshQuery])

  const total = result?.total ?? 0
  const rowStart = result && result.rows.length > 0 ? result.offset + 1 : 0
  const rowEnd = result ? result.offset + result.rows.length : 0
  const totalPages = result ? Math.max(1, Math.ceil(result.total / result.limit)) : 1
  const hasActiveFilters =
    search.trim().length > 0 || Object.values(filters).some((v) => v.trim().length > 0)
  const editable = object.kind === 'table' && object.editable
  const colSpan = object.columns.length + 1
  const rowIds = result
    ? result.rowKeys.map((key) => (key.length > 0 ? JSON.stringify(key) : ''))
    : []
  const selectedKeySet = new Set(selectedKeys)
  const selectedRows = result
    ? result.rows
        .map((cells, index) => ({
          cells,
          rowKey: result.rowKeys[index] ?? [],
          id: rowIds[index] ?? ''
        }))
        .filter((entry) => editable && entry.id !== '' && selectedKeySet.has(entry.id))
    : []

  function clearSelection(): void {
    if (selectedKeys.length > 0 || anchorKeyRef.current !== null) {
      setSelectedKeys([])
      anchorKeyRef.current = null
    }
  }

  function handleRowClick(e: ReactMouseEvent<HTMLTableRowElement>, rowIndex: number): void {
    if (!editable) return
    const id = rowIds[rowIndex] ?? ''
    if (!id) return
    if (e.shiftKey && anchorKeyRef.current && rowIds.includes(anchorKeyRef.current)) {
      const anchorIndex = rowIds.indexOf(anchorKeyRef.current)
      const start = Math.min(anchorIndex, rowIndex)
      const end = Math.max(anchorIndex, rowIndex)
      setSelectedKeys(rowIds.slice(start, end + 1).filter((key) => key !== ''))
      return
    }
    if (e.metaKey || e.ctrlKey) {
      setSelectedKeys((prev) =>
        prev.includes(id) ? prev.filter((key) => key !== id) : [...prev, id]
      )
      anchorKeyRef.current = id
      return
    }
    setSelectedKeys([id])
    anchorKeyRef.current = id
  }

  function handleRowDoubleClick(
    cells: DatabaseCell[],
    rowKey: DatabaseSqlParam[],
    rowIndex: number
  ): void {
    if (!editable || rowKey.length === 0) return
    const id = rowIds[rowIndex] ?? ''
    if (id) {
      setSelectedKeys([id])
      anchorKeyRef.current = id
    }
    onEditRow(cells, rowKey)
  }

  return (
    <>
      <div className="db-toolbar">
        <div className="note-filter-wrap db-search-wrap">
          <span className="db-search-icon">
            <MdiIcon path={mdiMagnify} size={14} />
          </span>
          <input
            type="text"
            className="note-filter db-search"
            placeholder="Search all columns…"
            value={search}
            onChange={(e) => {
              clearSelection()
              setSearch(e.target.value)
            }}
          />
          {search && (
            <button
              className="note-filter-clear"
              title="Clear search"
              onClick={() => {
                clearSelection()
                setSearch('')
              }}
            >
              ✕
            </button>
          )}
        </div>
        {editable && (
          <>
            <span className="db-toolbar-divider" />
            <div className="db-icon-group">
              <button type="button" className="icon-btn" title="Add row" onClick={onAddRow}>
                <MdiIcon path={mdiPlus} size={16} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title={selectedRows.length === 1 ? 'Edit selected row' : 'Select one row to edit'}
                disabled={selectedRows.length !== 1}
                onClick={() => {
                  const selected = selectedRows[0]
                  if (selected) onEditRow(selected.cells, selected.rowKey)
                }}
              >
                <MdiIcon path={mdiPencilOutline} size={16} />
              </button>
              <button
                type="button"
                className="icon-btn danger"
                title={
                  selectedRows.length > 0
                    ? `Delete ${selectedRows.length} selected row${
                        selectedRows.length === 1 ? '' : 's'
                      }`
                    : 'Select rows to delete'
                }
                disabled={selectedRows.length === 0}
                onClick={() => {
                  if (selectedRows.length > 0) {
                    onDeleteRows(selectedRows.map((selected) => selected.rowKey))
                  }
                }}
              >
                <MdiIcon path={mdiTrashCanOutline} size={16} />
              </button>
            </div>
          </>
        )}
        <div className="db-toolbar-spacer" />
        {queryError && <span className="db-query-error">{queryError}</span>}
        <GridPager
          summary={
            result
              ? total === 0
                ? `0 of 0`
                : `${rowStart}–${rowEnd} of ${total}`
              : loadingQuery
                ? 'Loading…'
                : ''
          }
          page={page + 1}
          totalPages={totalPages}
          canPrev={!!result && page > 0}
          canNext={!!result && result.hasMore}
          onPrev={() => {
            clearSelection()
            setPage(page - 1)
          }}
          onNext={() => {
            clearSelection()
            setPage(page + 1)
          }}
        />
      </div>
      <div className="db-grid-wrap">
        <table className="db-grid">
          <colgroup>
            {columnKeys.map((key) => (
              <col key={key} style={{ width: columns.widthFor(key) }} />
            ))}
            <col />
          </colgroup>
          <thead>
            <tr>
              {object.columns.map((col) => {
                const active = sort?.column === col.name
                return (
                  <th key={col.name} title={`${col.name} · ${col.type || col.logicalType}`}>
                    <button
                      className={`db-th-btn ${active ? 'active' : ''}`}
                      onClick={() => {
                        clearSelection()
                        toggleSort(col.name)
                      }}
                      title={`Sort by ${col.name}`}
                    >
                      <span className="db-th-name">{col.name}</span>
                      {col.primaryKey && (
                        <span className="db-pk-mark" title="Primary key">
                          PK
                        </span>
                      )}
                      {active && (
                        <MdiIcon
                          path={sort?.direction === 'desc' ? mdiArrowDown : mdiArrowUp}
                          size={13}
                        />
                      )}
                    </button>
                    <ColumnResizer columnKey={col.name} label={col.name} controls={columns} />
                  </th>
                )
              })}
              <th className="db-grid-filler" aria-hidden="true" />
            </tr>
            <tr className="db-filter-row">
              {object.columns.map((col) => (
                <th key={col.name}>
                  <input
                    className="db-col-filter"
                    value={filters[col.name] ?? ''}
                    placeholder={col.logicalType === 'boolean' ? 'Yes / No' : 'Filter'}
                    aria-label={`Filter ${col.name}`}
                    onChange={(e) => {
                      clearSelection()
                      setFilter(col.name, e.target.value)
                    }}
                  />
                </th>
              ))}
              <th className="db-grid-filler" aria-hidden="true" />
            </tr>
          </thead>
          <tbody>
            {loadingQuery && !result && (
              <tr>
                <td className="db-grid-message" colSpan={colSpan}>
                  Loading rows…
                </td>
              </tr>
            )}
            {!loadingQuery && queryError && !result && (
              <tr>
                <td className="db-grid-message db-grid-error" colSpan={colSpan}>
                  {queryError}
                </td>
              </tr>
            )}
            {result && result.rows.length === 0 && (
              <tr>
                <td className="db-grid-message" colSpan={colSpan}>
                  {hasActiveFilters ? 'No matching rows.' : 'No rows yet.'}
                  {editable && !hasActiveFilters && (
                    <button className="btn small db-empty-add" onClick={onAddRow}>
                      <MdiIcon path={mdiPlus} size={13} /> Add row
                    </button>
                  )}
                </td>
              </tr>
            )}
            {result &&
              result.rows.map((row, rowIndex) => {
                const rowKey = result.rowKeys[rowIndex] ?? []
                const rowId = rowIds[rowIndex] ?? ''
                const selected = editable && rowId !== '' && selectedKeySet.has(rowId)
                return (
                  <tr
                    key={`${result.offset}-${rowIndex}`}
                    className={selected ? 'db-row-selected' : undefined}
                    onClick={editable ? (e) => handleRowClick(e, rowIndex) : undefined}
                    onDoubleClick={
                      editable ? () => handleRowDoubleClick(row, rowKey, rowIndex) : undefined
                    }
                  >
                    {object.columns.map((col, colIndex) => {
                      const cell = row[colIndex] ?? null
                      const { text, className } = cellDisplay(cell, col)
                      const previewable =
                        typeof cell === 'object' && cell !== null && rowKey.length > 0
                      return (
                        <td
                          key={col.name}
                          className={`${className}${previewable ? ' db-blob-clickable' : ''}`}
                          title={previewable ? `${text} — click to preview` : text}
                          onClick={
                            previewable
                              ? (e) => {
                                  e.stopPropagation()
                                  onPreviewBlob(col.name, rowKey)
                                }
                              : undefined
                          }
                          onDoubleClick={previewable ? (e) => e.stopPropagation() : undefined}
                        >
                          {text}
                        </td>
                      )
                    })}
                    <td className="db-grid-filler" aria-hidden="true" />
                  </tr>
                )
              })}
          </tbody>
        </table>
        {loadingQuery && result && <div className="db-grid-loading-overlay">Loading…</div>}
      </div>
    </>
  )
}

export function DatabaseWorkspace(): React.JSX.Element {
  const project = useDatabaseStore((s) => s.project)
  const databases = useDatabaseStore((s) => s.databases)
  const activeDbId = useDatabaseStore((s) => s.activeDbId)
  const schema = useDatabaseStore((s) => s.schema)
  const activeObject = useDatabaseStore((s) => s.activeObject)
  const loadingDatabases = useDatabaseStore((s) => s.loadingDatabases)
  const loadingSchema = useDatabaseStore((s) => s.loadingSchema)
  const consoleOpen = useDatabaseStore((s) => s.consoleOpen)
  const forms = useDatabaseStore((s) => s.forms)
  const activeFormId = useDatabaseStore((s) => s.activeFormId)
  const error = useDatabaseStore((s) => s.error)
  const refreshSchema = useDatabaseStore((s) => s.refreshSchema)
  const refreshQuery = useDatabaseStore((s) => s.refreshQuery)
  const deleteTable = useDatabaseStore((s) => s.deleteTable)
  const deleteRows = useDatabaseStore((s) => s.deleteRows)
  const deleteView = useDatabaseStore((s) => s.deleteView)

  const [addRowOpen, setAddRowOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<RowEditTarget | null>(null)
  const [deleteRowKeys, setDeleteRowKeys] = useState<DatabaseSqlParam[][] | null>(null)
  const [newTableOpen, setNewTableOpen] = useState(false)
  const [newViewOpen, setNewViewOpen] = useState(false)
  const [editTableOpen, setEditTableOpen] = useState(false)
  const [editViewOpen, setEditViewOpen] = useState(false)
  const [deleteTableOpen, setDeleteTableOpen] = useState(false)
  const [deleteViewOpen, setDeleteViewOpen] = useState(false)
  const [blobTarget, setBlobTarget] = useState<{
    column: string
    rowKey: DatabaseSqlParam[]
  } | null>(null)
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)

  const dbMeta = databases.find((d) => d.id === activeDbId) ?? null
  const object = schema
    ? ([...schema.tables, ...schema.views].find((o) => o.name === activeObject) ?? null)
    : null

  if (!activeDbId) {
    return (
      <div className="db-workspace db-workspace-empty">
        <div className="empty-state">
          <MdiIcon path={mdiDatabase} size={36} />
          <p>
            {loadingDatabases
              ? 'Loading databases…'
              : 'No database selected. Create a database from the sidebar to start.'}
          </p>
        </div>
      </div>
    )
  }

  if (loadingSchema || (!schema && !error)) {
    return (
      <div className="db-workspace db-workspace-empty">
        <div className="empty-state">
          <p>Loading database…</p>
        </div>
      </div>
    )
  }

  if (!schema) {
    return (
      <div className="db-workspace db-workspace-empty">
        <div className="empty-state">
          <p>{error || 'Could not load this database.'}</p>
          <button className="btn" onClick={() => void refreshSchema()}>
            Retry
          </button>
        </div>
      </div>
    )
  }

  if (consoleOpen) {
    return <DatabaseSqlConsole />
  }

  if (activeFormId) {
    const activeForm = forms.find((f) => f.id === activeFormId) ?? null
    if (activeForm) {
      const formObject =
        [...schema.tables, ...schema.views].find((o) => o.name === activeForm.object) ?? null
      const formKey = `${activeForm.id}:${activeForm.updatedAt}:${activeForm.object}:${
        formObject?.columns.map((c) => `${c.name}:${c.type}`).join('|') ?? ''
      }`
      return <FormRunner key={formKey} form={activeForm} />
    }
    return (
      <div className="db-workspace db-workspace-empty">
        <div className="empty-state">
          <p>This form no longer exists.</p>
          <button className="btn" onClick={() => void refreshSchema()}>
            Refresh
          </button>
        </div>
      </div>
    )
  }

  if (!object) {
    return (
      <div className="db-workspace db-workspace-empty">
        <div className="empty-state">
          <MdiIcon path={mdiTable} size={32} />
          <p>
            {schema.tables.length === 0 && schema.views.length === 0
              ? 'This database has no tables yet.'
              : 'Select a table, view, or form from the sidebar.'}
          </p>
          {schema.tables.length === 0 && schema.views.length === 0 && (
            <div className="db-empty-actions">
              <button className="btn primary" onClick={() => setNewTableOpen(true)}>
                <MdiIcon path={mdiPlus} size={15} /> New Table
              </button>
              <button className="btn" onClick={() => setNewViewOpen(true)}>
                <MdiIcon path={mdiTableEye} size={15} /> New View
              </button>
            </div>
          )}
        </div>
        {newTableOpen && <NewTableModal onClose={() => setNewTableOpen(false)} />}
        {newViewOpen && <ViewModal onClose={() => setNewViewOpen(false)} />}
      </div>
    )
  }

  const readOnly = object.kind !== 'table' || !object.editable
  const widthStorageKey = project
    ? `ptnotes:db-col-widths:${project}:${activeDbId}:${object.name}`
    : null

  async function confirmDeleteRows(): Promise<void> {
    if (!deleteRowKeys || deleteRowKeys.length === 0 || busy) return
    setBusy(true)
    setActionError('')
    try {
      await deleteRows(deleteRowKeys)
      setDeleteRowKeys(null)
    } catch (e) {
      setDeleteRowKeys(null)
      setActionError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  async function confirmDeleteTable(): Promise<void> {
    if (!object || busy) return
    setBusy(true)
    setActionError('')
    try {
      await deleteTable(object.name)
      setDeleteTableOpen(false)
    } catch (e) {
      setDeleteTableOpen(false)
      setActionError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  async function confirmDeleteView(): Promise<void> {
    if (!object || busy) return
    setBusy(true)
    setActionError('')
    try {
      await deleteView(object.name)
      setDeleteViewOpen(false)
    } catch (e) {
      setDeleteViewOpen(false)
      setActionError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="db-workspace">
      <div className="db-header">
        <div className="db-header-title">
          <MdiIcon path={object.kind === 'view' ? mdiTableEye : mdiTable} size={18} />
          <h2>{object.name}</h2>
          <span className={`db-badge ${object.kind === 'view' ? 'view' : ''}`}>
            {object.kind === 'view' ? 'View' : 'Table'}
          </span>
          <span className="db-header-meta">
            {object.columns.length} column{object.columns.length === 1 ? '' : 's'}
            {dbMeta ? ` · ${dbMeta.name}.db` : ''}
            {readOnly ? ' · Read-only' : ''}
          </span>
        </div>
        <div className="db-header-actions">
          <button className="icon-btn" onClick={() => void refreshQuery()}>
            <MdiIcon path={mdiRefresh} size={16} />
            <span>Refresh</span>
          </button>
          {object.kind === 'table' && (
            <button
              className="icon-btn"
              title="Edit table structure"
              onClick={() => setEditTableOpen(true)}
            >
              <MdiIcon path={mdiPencilOutline} size={16} />
              <span>Edit table</span>
            </button>
          )}
          {object.kind === 'table' && (
            <button
              className="icon-btn danger"
              title="Delete table"
              onClick={() => setDeleteTableOpen(true)}
            >
              <MdiIcon path={mdiTrashCanOutline} size={16} />
              <span>Delete table</span>
            </button>
          )}
          {object.kind === 'view' && (
            <button className="icon-btn" title="Edit view" onClick={() => setEditViewOpen(true)}>
              <MdiIcon path={mdiPencilOutline} size={16} />
              <span>Edit view</span>
            </button>
          )}
          {object.kind === 'view' && (
            <button
              className="icon-btn danger"
              title="Delete view"
              onClick={() => setDeleteViewOpen(true)}
            >
              <MdiIcon path={mdiTrashCanOutline} size={16} />
              <span>Delete view</span>
            </button>
          )}
        </div>
      </div>
      {actionError && <div className="db-action-error">{actionError}</div>}
      <Grid
        key={`${project ?? ''}:${activeDbId}:${object.name}`}
        object={object}
        widthStorageKey={widthStorageKey}
        onAddRow={() => setAddRowOpen(true)}
        onEditRow={(cells, rowKey) => setEditTarget({ cells, rowKey })}
        onDeleteRows={(rowKeys) => setDeleteRowKeys(rowKeys)}
        onPreviewBlob={(column, rowKey) => setBlobTarget({ column, rowKey })}
      />
      {blobTarget && (
        <DatabaseBlobModal
          key={`${object.name}:${blobTarget.column}:${JSON.stringify(blobTarget.rowKey)}`}
          object={object.name}
          column={blobTarget.column}
          rowKey={blobTarget.rowKey}
          onClose={() => setBlobTarget(null)}
        />
      )}
      {addRowOpen && <RowModal object={object} onClose={() => setAddRowOpen(false)} />}
      {editTarget && (
        <RowModal
          key={JSON.stringify(editTarget.rowKey)}
          object={object}
          edit={editTarget}
          onClose={() => setEditTarget(null)}
        />
      )}
      {editTableOpen && <EditTableModal object={object} onClose={() => setEditTableOpen(false)} />}
      {editViewOpen && <ViewModal view={object} onClose={() => setEditViewOpen(false)} />}
      {deleteRowKeys && deleteRowKeys.length > 0 && (
        <ConfirmModal
          title={deleteRowKeys.length === 1 ? 'Delete Row' : 'Delete Rows'}
          message={
            deleteRowKeys.length === 1
              ? 'Delete this row? This cannot be undone.'
              : `Delete ${deleteRowKeys.length} selected rows? This cannot be undone.`
          }
          confirmLabel="Delete"
          disabled={busy}
          onClose={() => setDeleteRowKeys(null)}
          onConfirm={() => void confirmDeleteRows()}
        />
      )}
      {deleteTableOpen && (
        <ConfirmModal
          title="Delete Table"
          message={`Delete the table "${object.name}" and all of its rows? A backup is saved automatically.`}
          confirmLabel="Delete"
          disabled={busy}
          onClose={() => setDeleteTableOpen(false)}
          onConfirm={() => void confirmDeleteTable()}
        />
      )}
      {deleteViewOpen && (
        <ConfirmModal
          title="Delete View"
          message={`Delete the view "${object.name}"? The underlying tables are not changed. A backup is saved automatically.`}
          confirmLabel="Delete"
          disabled={busy}
          onClose={() => setDeleteViewOpen(false)}
          onConfirm={() => void confirmDeleteView()}
        />
      )}
    </div>
  )
}
