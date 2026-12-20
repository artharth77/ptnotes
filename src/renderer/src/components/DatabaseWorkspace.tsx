import { useEffect, useRef, useState } from 'react'
import {
  mdiArrowDown,
  mdiArrowUp,
  mdiChevronLeft,
  mdiChevronRight,
  mdiDatabase,
  mdiMagnify,
  mdiPlus,
  mdiRefresh,
  mdiTable,
  mdiTableEye
} from '@mdi/js'
import type { DatabaseCell, DatabaseColumn, DatabaseObject } from '@shared/database'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { MdiIcon } from './MdiIcon'
import { InsertRowModal } from './DatabaseInsertRowModal'
import { NewTableModal } from './DatabaseNewTableModal'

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
  onAddRow
}: {
  object: DatabaseObject
  onAddRow: () => void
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
  const clearFilters = useDatabaseStore((s) => s.clearFilters)
  const toggleSort = useDatabaseStore((s) => s.toggleSort)
  const setPage = useDatabaseStore((s) => s.setPage)
  const refreshQuery = useDatabaseStore((s) => s.refreshQuery)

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
  const readOnly = object.kind !== 'table' || !object.editable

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
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              className="note-filter-clear"
              title="Clear search"
              onClick={() => setSearch('')}
            >
              ✕
            </button>
          )}
        </div>
        {hasActiveFilters && (
          <button className="btn small ghost" onClick={clearFilters}>
            Clear filters
          </button>
        )}
        <div className="db-toolbar-spacer" />
        {queryError && <span className="db-query-error">{queryError}</span>}
        <span className="db-row-summary">
          {result
            ? total === 0
              ? `0 of 0`
              : `${rowStart}–${rowEnd} of ${total}`
            : loadingQuery
              ? 'Loading…'
              : ''}
        </span>
        <button
          className="icon-btn"
          title="Previous page"
          disabled={!result || page === 0}
          onClick={() => setPage(page - 1)}
        >
          <MdiIcon path={mdiChevronLeft} size={16} />
        </button>
        <span className="db-page-info">
          Page {page + 1}
          {totalPages > 1 ? ` of ${totalPages}` : ''}
        </span>
        <button
          className="icon-btn"
          title="Next page"
          disabled={!result || !result.hasMore}
          onClick={() => setPage(page + 1)}
        >
          <MdiIcon path={mdiChevronRight} size={16} />
        </button>
      </div>
      <div className="db-grid-wrap">
        <table className="db-grid">
          <thead>
            <tr>
              {object.columns.map((col) => {
                const active = sort?.column === col.name
                return (
                  <th key={col.name} title={`${col.name} · ${col.type || col.logicalType}`}>
                    <button
                      className={`db-th-btn ${active ? 'active' : ''}`}
                      onClick={() => toggleSort(col.name)}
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
                  </th>
                )
              })}
            </tr>
            <tr className="db-filter-row">
              {object.columns.map((col) => (
                <th key={col.name}>
                  <input
                    className="db-col-filter"
                    value={filters[col.name] ?? ''}
                    placeholder={col.logicalType === 'boolean' ? 'Yes / No' : 'Filter'}
                    aria-label={`Filter ${col.name}`}
                    onChange={(e) => setFilter(col.name, e.target.value)}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loadingQuery && !result && (
              <tr>
                <td className="db-grid-message" colSpan={object.columns.length}>
                  Loading rows…
                </td>
              </tr>
            )}
            {!loadingQuery && queryError && !result && (
              <tr>
                <td className="db-grid-message db-grid-error" colSpan={object.columns.length}>
                  {queryError}
                </td>
              </tr>
            )}
            {result && result.rows.length === 0 && (
              <tr>
                <td className="db-grid-message" colSpan={object.columns.length}>
                  {hasActiveFilters ? 'No matching rows.' : 'No rows yet.'}
                  {!readOnly && !hasActiveFilters && (
                    <button className="btn small db-empty-add" onClick={onAddRow}>
                      <MdiIcon path={mdiPlus} size={13} /> Add row
                    </button>
                  )}
                </td>
              </tr>
            )}
            {result &&
              result.rows.map((row, rowIndex) => (
                <tr key={`${result.offset}-${rowIndex}`}>
                  {object.columns.map((col, colIndex) => {
                    const cell = row[colIndex] ?? null
                    const { text, className } = cellDisplay(cell, col)
                    return (
                      <td key={col.name} className={className} title={text}>
                        {text}
                      </td>
                    )
                  })}
                </tr>
              ))}
          </tbody>
        </table>
        {loadingQuery && result && <div className="db-grid-loading-overlay">Loading…</div>}
      </div>
    </>
  )
}

export function DatabaseWorkspace(): React.JSX.Element {
  const databases = useDatabaseStore((s) => s.databases)
  const activeDbId = useDatabaseStore((s) => s.activeDbId)
  const schema = useDatabaseStore((s) => s.schema)
  const activeObject = useDatabaseStore((s) => s.activeObject)
  const loadingDatabases = useDatabaseStore((s) => s.loadingDatabases)
  const loadingSchema = useDatabaseStore((s) => s.loadingSchema)
  const error = useDatabaseStore((s) => s.error)
  const refreshSchema = useDatabaseStore((s) => s.refreshSchema)
  const refreshQuery = useDatabaseStore((s) => s.refreshQuery)

  const [addRowOpen, setAddRowOpen] = useState(false)
  const [newTableOpen, setNewTableOpen] = useState(false)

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

  if (!object) {
    return (
      <div className="db-workspace db-workspace-empty">
        <div className="empty-state">
          <MdiIcon path={mdiTable} size={32} />
          <p>
            {schema.tables.length === 0 && schema.views.length === 0
              ? 'This database has no tables yet.'
              : 'Select a table or view from the sidebar.'}
          </p>
          {schema.tables.length === 0 && schema.views.length === 0 && (
            <button className="btn primary" onClick={() => setNewTableOpen(true)}>
              <MdiIcon path={mdiPlus} size={15} /> New Table
            </button>
          )}
        </div>
        {newTableOpen && <NewTableModal onClose={() => setNewTableOpen(false)} />}
      </div>
    )
  }

  const readOnly = object.kind !== 'table' || !object.editable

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
          <button className="btn small" onClick={() => void refreshQuery()}>
            <MdiIcon path={mdiRefresh} size={14} /> Refresh
          </button>
          {!readOnly && (
            <button className="btn primary small" onClick={() => setAddRowOpen(true)}>
              <MdiIcon path={mdiPlus} size={14} /> Add row
            </button>
          )}
        </div>
      </div>
      <Grid key={object.name} object={object} onAddRow={() => setAddRowOpen(true)} />
      {addRowOpen && <InsertRowModal object={object} onClose={() => setAddRowOpen(false)} />}
    </div>
  )
}
