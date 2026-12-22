import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  mdiChevronLeft,
  mdiChevronRight,
  mdiClose,
  mdiContentSaveOutline,
  mdiFormSelect,
  mdiPencilOutline,
  mdiPlus,
  mdiRefresh,
  mdiTrashCanOutline
} from '@mdi/js'
import {
  defaultValueForEditor,
  parseBooleanDefaultValue,
  type DatabaseCell,
  type DatabaseColumn,
  type DatabaseInputValue,
  type DatabaseObject,
  type DatabaseQueryResult,
  type DatabaseSqlParam
} from '@shared/database'
import type { DatabaseForm, DatabaseFormField } from '@shared/databaseForms'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { ConfirmModal } from './Modal'
import { MdiIcon } from './MdiIcon'
import { DropdownSelect } from './DropdownSelect'
import { FormModal } from './DatabaseFormModal'

const PAGE_SIZE = 100

interface FormFieldWithColumn {
  field: DatabaseFormField
  col: DatabaseColumn
  index: number
}

function cellToInput(cell: DatabaseCell | undefined, column: DatabaseColumn): string {
  if (cell === null || cell === undefined) return ''
  if (typeof cell === 'object') return ''
  if (column.logicalType === 'boolean') {
    if (cell === 1 || cell === '1') return 'true'
    if (cell === 0 || cell === '0') return 'false'
  }
  return String(cell)
}

function buildFieldValues(
  fields: FormFieldWithColumn[],
  row?: DatabaseCell[]
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const { col, index } of fields) {
    if (row) {
      out[col.name] = cellToInput(row[index], col)
    } else if (col.logicalType === 'boolean') {
      const parsed = parseBooleanDefaultValue(col.defaultValue)
      out[col.name] = parsed === null ? '' : parsed === 1 ? 'true' : 'false'
    } else {
      out[col.name] = ''
    }
  }
  return out
}

function normalizeValue(column: DatabaseColumn, raw: string): DatabaseInputValue {
  if (column.logicalType === 'boolean') return raw === 'true'
  if (column.logicalType === 'integer') {
    const num = Number(raw)
    if (!Number.isFinite(num) || !Number.isInteger(num)) {
      throw new Error(`"${column.name}" must be a whole number.`)
    }
    return num
  }
  if (column.logicalType === 'real' || column.logicalType === 'numeric') {
    const num = Number(raw)
    if (!Number.isFinite(num)) throw new Error(`"${column.name}" must be a number.`)
    return num
  }
  return raw
}

function collectValues(
  fields: FormFieldWithColumn[],
  values: Record<string, string>,
  baseline: Record<string, string>,
  mode: 'existing' | 'new'
): Record<string, DatabaseInputValue> {
  const out: Record<string, DatabaseInputValue> = {}
  for (const { col } of fields) {
    if (col.logicalType === 'blob') continue
    if (mode === 'existing' && col.autoIncrement) continue
    const raw = values[col.name] ?? ''
    if (mode === 'existing') {
      if (raw === (baseline[col.name] ?? '')) continue
      if (raw === '') {
        out[col.name] = null
        continue
      }
      out[col.name] = normalizeValue(col, raw)
    } else {
      if (raw === '') continue
      out[col.name] = normalizeValue(col, raw)
    }
  }
  return out
}

async function fetchWindow(
  project: string,
  dbId: string,
  objectName: string,
  offset: number
): Promise<{ res: DatabaseQueryResult; offset: number }> {
  let nextOffset = offset
  let res = await window.ptnotes.database.query(project, dbId, {
    object: objectName,
    limit: PAGE_SIZE,
    offset: nextOffset
  })
  if (res.rows.length === 0 && res.total > 0) {
    nextOffset = Math.max(0, Math.floor((res.total - 1) / PAGE_SIZE) * PAGE_SIZE)
    res = await window.ptnotes.database.query(project, dbId, {
      object: objectName,
      limit: PAGE_SIZE,
      offset: nextOffset
    })
  }
  return { res, offset: nextOffset }
}

export function FormRunner({ form }: { form: DatabaseForm }): React.JSX.Element {
  const project = useDatabaseStore((s) => s.project)
  const activeDbId = useDatabaseStore((s) => s.activeDbId)
  const schema = useDatabaseStore((s) => s.schema)
  const addRow = useDatabaseStore((s) => s.addRow)
  const updateRow = useDatabaseStore((s) => s.updateRow)
  const deleteRow = useDatabaseStore((s) => s.deleteRow)
  const deleteForm = useDatabaseStore((s) => s.deleteForm)
  const formNewRecordRequest = useDatabaseStore((s) => s.formNewRecordRequest)
  const consumeNewFormRecordRequest = useDatabaseStore((s) => s.consumeNewFormRecordRequest)

  const boundObject = useMemo<DatabaseObject | null>(
    () =>
      schema
        ? ([...schema.tables, ...schema.views].find((o) => o.name === form.object) ?? null)
        : null,
    [schema, form.object]
  )

  const layoutFields = useMemo<FormFieldWithColumn[]>(() => {
    if (!boundObject) return []
    const lookup = new Map(boundObject.columns.map((col, index) => [col.name, { col, index }]))
    const out: FormFieldWithColumn[] = []
    for (const field of form.fields) {
      const found = lookup.get(field.column)
      if (found) out.push({ field, col: found.col, index: found.index })
    }
    return out
  }, [boundObject, form.fields])

  const missingFields = useMemo(
    () =>
      form.fields.filter((field) => !layoutFields.some((f) => f.col.name === field.column)).length,
    [form.fields, layoutFields]
  )

  const readOnly = !boundObject || boundObject.kind !== 'table' || !boundObject.editable
  const canEditRecords = !readOnly && layoutFields.length > 0
  const canLoad = !!boundObject && layoutFields.length > 0

  const [windowOffset, setWindowOffset] = useState(0)
  const [rows, setRows] = useState<DatabaseCell[][]>([])
  const [rowKeys, setRowKeys] = useState<DatabaseSqlParam[][]>([])
  const [total, setTotal] = useState(0)
  const [recordIndex, setRecordIndex] = useState(0)
  const [mode, setMode] = useState<'existing' | 'new'>('existing')
  const [values, setValues] = useState<Record<string, string>>({})
  const [baseline, setBaseline] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(canLoad)
  const [loadError, setLoadError] = useState('')
  const [saving, setSaving] = useState(false)
  const [actionError, setActionError] = useState('')
  const [editOpen, setEditOpen] = useState(false)
  const [deleteFormOpen, setDeleteFormOpen] = useState(false)
  const [deleteRecordOpen, setDeleteRecordOpen] = useState(false)
  const [discardAction, setDiscardAction] = useState<(() => void) | null>(null)
  const [jumpValue, setJumpValue] = useState('')
  const [jumpEditing, setJumpEditing] = useState(false)
  const loadSeq = useRef(0)

  const loadWindow = useCallback(
    async (offset: number, focusIndex: number | null): Promise<void> => {
      if (!project || !activeDbId || !boundObject) return
      const token = ++loadSeq.current
      await Promise.resolve()
      if (token !== loadSeq.current) return
      setLoading(true)
      setLoadError('')
      try {
        const { res, offset: nextOffset } = await fetchWindow(
          project,
          activeDbId,
          boundObject.name,
          offset
        )
        if (token !== loadSeq.current) return
        setWindowOffset(nextOffset)
        setRows(res.rows)
        setRowKeys(res.rowKeys)
        setTotal(res.total)
        if (res.rows.length === 0) {
          const next = buildFieldValues(layoutFields)
          setMode('new')
          setRecordIndex(0)
          setValues(next)
          setBaseline(next)
        } else {
          const target =
            focusIndex === null
              ? nextOffset
              : Math.max(nextOffset, Math.min(nextOffset + res.rows.length - 1, focusIndex))
          const local = target - nextOffset
          const next = buildFieldValues(layoutFields, res.rows[local])
          setMode('existing')
          setRecordIndex(target)
          setValues(next)
          setBaseline(next)
        }
        setLoading(false)
      } catch (e) {
        if (token !== loadSeq.current) return
        setLoading(false)
        setLoadError(friendlyError(e))
      }
    },
    [project, activeDbId, boundObject, layoutFields]
  )

  useEffect(() => {
    if (!canLoad || !project || !activeDbId || !boundObject) return
    let cancelled = false
    const token = ++loadSeq.current
    void (async () => {
      try {
        const { res, offset: nextOffset } = await fetchWindow(
          project,
          activeDbId,
          boundObject.name,
          0
        )
        if (cancelled || token !== loadSeq.current) return
        setWindowOffset(nextOffset)
        setRows(res.rows)
        setRowKeys(res.rowKeys)
        setTotal(res.total)
        if (res.rows.length === 0) {
          const next = buildFieldValues(layoutFields)
          setMode('new')
          setRecordIndex(0)
          setValues(next)
          setBaseline(next)
        } else {
          const next = buildFieldValues(layoutFields, res.rows[0])
          setMode('existing')
          setRecordIndex(nextOffset)
          setValues(next)
          setBaseline(next)
        }
        setLoading(false)
      } catch (e) {
        if (cancelled || token !== loadSeq.current) return
        setLoading(false)
        setLoadError(friendlyError(e))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [canLoad, project, activeDbId, boundObject, layoutFields])

  const hasEdits = useMemo(() => {
    const keys = new Set([...Object.keys(values), ...Object.keys(baseline)])
    for (const key of keys) {
      if ((values[key] ?? '') !== (baseline[key] ?? '')) return true
    }
    return false
  }, [values, baseline])

  const localIndex = recordIndex - windowOffset
  const currentRowKey = mode === 'existing' ? (rowKeys[localIndex] ?? null) : null
  const selectedRow = mode === 'existing' ? rows[localIndex] : undefined
  const firstFocusColumn =
    layoutFields.find(({ col }) => !col.autoIncrement && col.logicalType !== 'blob')?.col.name ??
    null
  const firstFocusRef = useRef<HTMLLabelElement | null>(null)
  const lastModeRef = useRef(mode)

  useEffect(() => {
    const wasNew = lastModeRef.current === 'new'
    lastModeRef.current = mode
    if (mode !== 'new' || wasNew || !canEditRecords) return
    firstFocusRef.current?.querySelector<HTMLElement>('input, textarea, select')?.focus()
  }, [mode, canEditRecords])

  function applyExisting(
    index: number,
    sourceRows: DatabaseCell[][] = rows,
    sourceOffset = windowOffset
  ): void {
    const local = index - sourceOffset
    const row = sourceRows[local]
    if (!row) return
    const next = buildFieldValues(layoutFields, row)
    setMode('existing')
    setRecordIndex(index)
    setValues(next)
    setBaseline(next)
    setActionError('')
  }

  function navigate(target: number): void {
    if (target < 0 || target >= total) return
    if (target >= windowOffset && target < windowOffset + rows.length) {
      applyExisting(target)
    } else {
      void loadWindow(Math.floor(target / PAGE_SIZE) * PAGE_SIZE, target)
    }
  }

  function requestNavigate(target: number): void {
    if (target < 0 || target >= total) return
    runGuarded(() => navigate(target))
  }

  function commitJump(): void {
    const next = Number.parseInt(jumpValue, 10)
    setJumpEditing(false)
    setJumpValue('')
    if (Number.isFinite(next) && next >= 1 && next <= total) {
      requestNavigate(next - 1)
    }
  }

  const runGuarded = useCallback(
    (action: () => void): void => {
      if (hasEdits) {
        setDiscardAction(() => action)
        return
      }
      action()
    },
    [hasEdits]
  )

  const beginNew = useCallback((): void => {
    const next = buildFieldValues(layoutFields)
    runGuarded(() => {
      setMode('new')
      setValues(next)
      setBaseline(next)
      setActionError('')
      setLoadError('')
    })
  }, [layoutFields, runGuarded])

  useEffect(() => {
    if (!formNewRecordRequest || loading) return
    consumeNewFormRecordRequest()
    if (canEditRecords) beginNew()
  }, [formNewRecordRequest, canEditRecords, loading, consumeNewFormRecordRequest, beginNew])

  function cancelNew(): void {
    runGuarded(() => {
      if (rows.length > 0) {
        const fallback = Math.min(recordIndex, total - 1)
        if (fallback >= windowOffset && fallback < windowOffset + rows.length) {
          applyExisting(fallback)
        } else {
          void loadWindow(Math.floor(fallback / PAGE_SIZE) * PAGE_SIZE, fallback)
        }
      } else {
        const next = buildFieldValues(layoutFields)
        setMode('new')
        setValues(next)
        setBaseline(next)
      }
    })
  }

  function refreshCurrent(): void {
    runGuarded(() => {
      const target = mode === 'existing' ? Math.min(recordIndex, Math.max(0, total - 1)) : null
      void loadWindow(target === null ? 0 : Math.floor(target / PAGE_SIZE) * PAGE_SIZE, target)
    })
  }

  function setFieldValue(column: string, value: string): void {
    setValues((prev) => ({ ...prev, [column]: value }))
  }

  async function saveRecord(): Promise<void> {
    if (saving || !canEditRecords || !boundObject) return
    setSaving(true)
    setActionError('')
    try {
      if (mode === 'new') {
        const payload = collectValues(layoutFields, values, baseline, 'new')
        await addRow(payload, boundObject.name)
        const newTotal = total + 1
        const target = Math.max(0, newTotal - 1)
        await loadWindow(Math.floor(target / PAGE_SIZE) * PAGE_SIZE, target)
      } else {
        const key = currentRowKey
        if (!key) throw new Error('This record cannot be identified for editing.')
        const changes = collectValues(layoutFields, values, baseline, 'existing')
        if (Object.keys(changes).length > 0) {
          await updateRow(key, changes, boundObject.name)
          await loadWindow(Math.floor(recordIndex / PAGE_SIZE) * PAGE_SIZE, recordIndex)
        }
      }
    } catch (e) {
      setActionError(friendlyError(e))
    } finally {
      setSaving(false)
    }
  }

  async function confirmDeleteRecord(): Promise<void> {
    if (saving || !boundObject) return
    const key = currentRowKey
    if (!key) return
    setSaving(true)
    setActionError('')
    try {
      await deleteRow(key, boundObject.name)
      setDeleteRecordOpen(false)
      const newTotal = Math.max(0, total - 1)
      if (newTotal === 0) {
        await loadWindow(0, null)
      } else {
        const target = Math.min(recordIndex, newTotal - 1)
        await loadWindow(Math.floor(target / PAGE_SIZE) * PAGE_SIZE, target)
      }
    } catch (e) {
      setDeleteRecordOpen(false)
      setActionError(friendlyError(e))
    } finally {
      setSaving(false)
    }
  }

  async function confirmDeleteForm(): Promise<void> {
    if (saving) return
    setDeleteFormOpen(false)
    setSaving(true)
    try {
      await deleteForm(form.id)
    } catch (e) {
      setActionError(friendlyError(e))
      setSaving(false)
    }
  }

  const headerMeta = boundObject
    ? `${form.fields.length} field${form.fields.length === 1 ? '' : 's'} · Bound to ${boundObject.name}`
    : `Bound to ${form.object} (missing)`

  return (
    <div className="db-workspace db-form-workspace">
      <div className="db-header">
        <div className="db-header-title">
          <MdiIcon path={mdiFormSelect} size={18} />
          <h2>{form.name}</h2>
          <span className="db-badge form">Form</span>
          <span className="db-header-meta">
            {headerMeta}
            {boundObject && readOnly ? ' · Read-only' : ''}
          </span>
        </div>
        <div className="db-header-actions db-form-header-actions">
          {canLoad && (
            <button
              className="icon-btn"
              title="Refresh records"
              disabled={saving || loading}
              onClick={refreshCurrent}
            >
              <MdiIcon path={mdiRefresh} size={16} />
              <span>Refresh</span>
            </button>
          )}
          <button
            className="icon-btn"
            title="Edit form"
            disabled={saving}
            onClick={() => runGuarded(() => setEditOpen(true))}
          >
            <MdiIcon path={mdiPencilOutline} size={16} />
            <span>Edit form</span>
          </button>
          <button
            className="icon-btn danger"
            title="Delete form"
            disabled={saving}
            onClick={() => runGuarded(() => setDeleteFormOpen(true))}
          >
            <MdiIcon path={mdiTrashCanOutline} size={16} />
            <span>Delete form</span>
          </button>
        </div>
      </div>

      {actionError && <div className="db-action-error">{actionError}</div>}

      {canLoad && (
        <div className="db-toolbar db-form-toolbar">
          {canEditRecords && (
            <div className="db-icon-group">
              {mode === 'existing' && (
                <button
                  className="icon-btn"
                  title="New record"
                  disabled={saving || loading}
                  onClick={beginNew}
                >
                  <MdiIcon path={mdiPlus} size={16} />
                </button>
              )}
              {mode === 'new' && total > 0 && (
                <button
                  className="icon-btn"
                  title="Cancel new record"
                  disabled={saving}
                  onClick={cancelNew}
                >
                  <MdiIcon path={mdiClose} size={16} />
                </button>
              )}
              <button
                className="icon-btn"
                title={mode === 'new' ? 'Add record' : 'Save changes'}
                disabled={saving || loading || (mode === 'existing' && !hasEdits)}
                onClick={() => void saveRecord()}
              >
                <MdiIcon path={mdiContentSaveOutline} size={16} />
              </button>
              {mode === 'existing' && (
                <button
                  className="icon-btn danger"
                  title="Delete record"
                  disabled={saving || loading || !currentRowKey}
                  onClick={() => setDeleteRecordOpen(true)}
                >
                  <MdiIcon path={mdiTrashCanOutline} size={16} />
                </button>
              )}
            </div>
          )}
          <div className="db-toolbar-spacer" />
          {loadError && <span className="db-query-error">{loadError}</span>}
          <span className="db-row-summary db-record-jump">
            {mode === 'new' ? (
              `New record${total > 0 ? ` · ${total} total` : ''}`
            ) : total === 0 ? (
              '0 of 0'
            ) : (
              <>
                <span>Record</span>
                <input
                  className="db-record-jump-input"
                  type="text"
                  inputMode="numeric"
                  aria-label="Record number"
                  title={`Jump to record (1–${total})`}
                  value={jumpEditing ? jumpValue : String(recordIndex + 1)}
                  onFocus={(e) => {
                    setJumpEditing(true)
                    setJumpValue(String(recordIndex + 1))
                    e.currentTarget.select()
                  }}
                  onChange={(e) => setJumpValue(e.target.value.replace(/[^0-9]/g, ''))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitJump()
                      e.currentTarget.blur()
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      setJumpEditing(false)
                      setJumpValue('')
                      e.currentTarget.blur()
                    }
                  }}
                  onBlur={() => {
                    setJumpEditing(false)
                    setJumpValue('')
                  }}
                />
                <span>of {total}</span>
              </>
            )}
          </span>
          <button
            className="icon-btn"
            title="Previous record"
            disabled={loading || mode === 'new' || recordIndex <= 0}
            onClick={() => requestNavigate(recordIndex - 1)}
          >
            <MdiIcon path={mdiChevronLeft} size={16} />
          </button>
          <button
            className="icon-btn"
            title="Next record"
            disabled={loading || mode === 'new' || recordIndex >= total - 1}
            onClick={() => requestNavigate(recordIndex + 1)}
          >
            <MdiIcon path={mdiChevronRight} size={16} />
          </button>
          {hasEdits && <span className="db-form-dirty">Unsaved changes</span>}
        </div>
      )}

      <div className="db-form-body">
        {!boundObject ? (
          <div className="db-form-card db-form-missing">
            <p>The bound table or view no longer exists.</p>
            <p className="db-hint">
              Edit the form to bind it to another table or view, or delete the form.
            </p>
          </div>
        ) : (
          <div className="db-form-card">
            {loading && <div className="db-form-loading">Loading records…</div>}
            {loadError && rows.length === 0 && !loading && (
              <p className="form-error">{loadError}</p>
            )}
            {missingFields > 0 && (
              <div className="db-form-warning">
                {layoutFields.length === 0
                  ? `None of this form's fields exist on "${boundObject.name}" anymore. Edit the form to choose fields.`
                  : `${missingFields} field${missingFields === 1 ? '' : 's'} in this form no longer exist on "${boundObject.name}" and cannot be shown.`}
              </div>
            )}
            {layoutFields.length > 0 && (
              <div
                className="db-form-grid"
                style={{
                  gridTemplateColumns: `repeat(${form.columns}, minmax(0, 1fr))`
                }}
              >
                {layoutFields.map(({ field, col, index }) => {
                  const isNew = mode === 'new'
                  const auto = col.autoIncrement
                  const isBlob = col.logicalType === 'blob'
                  const disabled = readOnly || isBlob || (!isNew && auto)
                  const cell = !isNew ? selectedRow?.[index] : undefined
                  const blobLabel =
                    cell && typeof cell === 'object'
                      ? `<BLOB ${cell.blobSize} bytes>`
                      : 'binary not supported yet'
                  const placeholder = auto
                    ? 'auto'
                    : isBlob
                      ? blobLabel
                      : defaultValueForEditor(col.logicalType, col.defaultValue)
                  const span = Math.max(1, Math.min(field.span, form.columns))
                  return (
                    <label
                      className="db-row-field db-form-field"
                      key={col.name}
                      style={{ gridColumn: `span ${span}` }}
                      ref={
                        col.name === firstFocusColumn
                          ? (el) => {
                              firstFocusRef.current = el
                            }
                          : undefined
                      }
                      onClick={(e) => {
                        if (!disabled) return
                        const control =
                          e.currentTarget.querySelector<HTMLElement>('input, textarea')
                        control?.focus()
                      }}
                    >
                      <span className="db-row-field-label">
                        {field.label || col.name}
                        {col.notNull && !auto ? <span className="db-required"> *</span> : null}
                        <span className="db-row-field-type">{col.type || col.logicalType}</span>
                      </span>
                      {col.logicalType === 'boolean' ? (
                        <DropdownSelect
                          value={values[col.name] ?? ''}
                          options={[
                            { value: '', label: '[NULL]' },
                            { value: 'true', label: 'Yes' },
                            { value: 'false', label: 'No' }
                          ]}
                          onChange={(next) => setFieldValue(col.name, next)}
                          disabled={disabled}
                          title="Boolean value"
                          ariaLabel="Boolean value"
                        />
                      ) : col.logicalType === 'longtext' ? (
                        <textarea
                          className="text-field db-textarea db-form-textarea"
                          value={values[col.name] ?? ''}
                          disabled={disabled}
                          placeholder={placeholder}
                          onChange={(e) => setFieldValue(col.name, e.target.value)}
                        />
                      ) : (
                        <input
                          className="text-field"
                          type={
                            col.logicalType === 'integer' ||
                            col.logicalType === 'real' ||
                            col.logicalType === 'numeric'
                              ? 'number'
                              : col.logicalType === 'date'
                                ? 'date'
                                : col.logicalType === 'datetime'
                                  ? 'datetime-local'
                                  : 'text'
                          }
                          step={
                            col.logicalType === 'integer'
                              ? 1
                              : col.logicalType === 'real' || col.logicalType === 'numeric'
                                ? 'any'
                                : undefined
                          }
                          value={values[col.name] ?? ''}
                          disabled={disabled}
                          placeholder={placeholder}
                          onChange={(e) => setFieldValue(col.name, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key !== 'Enter' || disabled) return
                            e.preventDefault()
                            if (!saving && (mode === 'new' || hasEdits)) void saveRecord()
                          }}
                        />
                      )}
                    </label>
                  )
                })}
              </div>
            )}
            {boundObject && (
              <p className="db-hint">
                {readOnly
                  ? boundObject.kind === 'view'
                    ? 'Views are read-only. Use the table behind this view to edit records.'
                    : 'This table has no primary key or rowid and is read-only.'
                  : mode === 'new'
                    ? 'Empty fields use the column default or NULL. Required fields are marked with *.'
                    : 'Edit the fields you want to change, then save. Saving a blank field sets it to NULL.'}
              </p>
            )}
          </div>
        )}
      </div>

      {editOpen && <FormModal form={form} onClose={() => setEditOpen(false)} />}
      {deleteFormOpen && (
        <ConfirmModal
          title="Delete Form"
          message={`Delete the form "${form.name}"? Tables and data are not changed.`}
          confirmLabel="Delete"
          disabled={saving}
          onClose={() => setDeleteFormOpen(false)}
          onConfirm={() => void confirmDeleteForm()}
        />
      )}
      {deleteRecordOpen && (
        <ConfirmModal
          title="Delete Record"
          message="Delete this record? This cannot be undone."
          confirmLabel="Delete"
          disabled={saving}
          onClose={() => setDeleteRecordOpen(false)}
          onConfirm={() => void confirmDeleteRecord()}
        />
      )}
      {discardAction && (
        <ConfirmModal
          title="Discard Changes"
          message="You have unsaved changes in this record. Discard them?"
          confirmLabel="Discard"
          onClose={() => setDiscardAction(null)}
          onConfirm={() => {
            const action = discardAction
            setDiscardAction(null)
            action()
          }}
        />
      )}
    </div>
  )
}
