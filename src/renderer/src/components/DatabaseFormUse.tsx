import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react'
import type {
  DatabaseCell,
  DatabaseColumn,
  DatabaseInputValue,
  DatabaseObject,
  DatabaseQueryResult,
  DatabaseSqlParam
} from '@shared/database'
import { defaultValueForEditor, type DatabaseColumnType } from '@shared/database'
import {
  buttonDefaultText,
  isRequiredColumn,
  type FormButtonAction,
  type FormElement,
  type FormInputElement,
  type FormLabelElement,
  type FormLayout
} from '@shared/databaseForms'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { ConfirmModal, Modal } from './Modal'

const PAGE_SIZE = 100

interface InputField {
  element: FormInputElement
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

function cellToDisplay(cell: DatabaseCell | undefined, column: DatabaseColumn): string {
  if (cell === null || cell === undefined) return ''
  if (typeof cell === 'object') return ''
  if (column.logicalType === 'boolean') {
    if (cell === 1 || cell === '1') return 'Yes'
    if (cell === 0 || cell === '0') return 'No'
  }
  return String(cell)
}

function buildFieldValues(fields: InputField[], row?: DatabaseCell[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const { col, index } of fields) {
    if (row) {
      out[col.name] = cellToInput(row[index], col)
    } else {
      out[col.name] = defaultValueForEditor(col.logicalType, col.defaultValue)
    }
  }
  return out
}

function normalizeValue(column: DatabaseColumn, raw: string): DatabaseInputValue {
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
  fields: InputField[],
  values: Record<string, string>,
  baseline: Record<string, string>,
  mode: 'existing' | 'new'
): Record<string, DatabaseInputValue> {
  const out: Record<string, DatabaseInputValue> = {}
  for (const { col, element } of fields) {
    const raw = values[col.name] ?? ''
    if (mode === 'existing') {
      if (raw === (baseline[col.name] ?? '')) continue
      if (raw === '') {
        if (col.notNull) {
          throw new Error(`"${element.props.label.trim() || col.name}" cannot be empty.`)
        }
        out[col.name] = null
        continue
      }
      out[col.name] = normalizeValue(col, raw)
    } else {
      if (raw === '') {
        if (isRequiredColumn(col)) {
          throw new Error(`"${element.props.label.trim() || col.name}" is required.`)
        }
        continue
      }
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

function inputTypeFor(column: DatabaseColumn): string {
  if (
    column.logicalType === 'integer' ||
    column.logicalType === 'real' ||
    column.logicalType === 'numeric'
  ) {
    return 'number'
  }
  return 'text'
}

function inputStepFor(column: DatabaseColumn): string | undefined {
  if (column.logicalType === 'integer') return '1'
  if (column.logicalType === 'real' || column.logicalType === 'numeric') return 'any'
  return undefined
}

function isFormDirty(values: Record<string, string>, baseline: Record<string, string>): boolean {
  const keys = new Set([...Object.keys(values), ...Object.keys(baseline)])
  for (const key of keys) {
    if ((values[key] ?? '') !== (baseline[key] ?? '')) return true
  }
  return false
}

export function FormUse({
  layout,
  table,
  onDirtyChange,
  onStatusChange
}: {
  layout: FormLayout
  table: DatabaseObject
  onDirtyChange: (dirty: boolean) => void
  onStatusChange: (status: string) => void
}): React.JSX.Element {
  const project = useDatabaseStore((s) => s.project)
  const activeDbId = useDatabaseStore((s) => s.activeDbId)
  const addRow = useDatabaseStore((s) => s.addRow)
  const updateRow = useDatabaseStore((s) => s.updateRow)
  const deleteRow = useDatabaseStore((s) => s.deleteRow)

  const inputs = useMemo<InputField[]>(() => {
    const lookup = new Map(table.columns.map((column, index) => [column.name, { column, index }]))
    const out: InputField[] = []
    for (const element of layout.elements) {
      if (element.kind !== 'input') continue
      const columnName = element.props.column
      if (!columnName) continue
      const found = lookup.get(columnName)
      if (!found) continue
      out.push({ element, col: found.column, index: found.index })
    }
    return out
  }, [layout.elements, table.columns])

  const inputsByColumn = useMemo(() => {
    const map = new Map<string, InputField>()
    for (const field of inputs) map.set(field.col.name, field)
    return map
  }, [inputs])

  const tabIndexById = useMemo(() => {
    const focusable = layout.elements
      .map((element, index) => ({ element, index }))
      .filter(
        (entry): entry is { element: FormElement; index: number } =>
          entry.element.kind === 'input' || entry.element.kind === 'button'
      )
      .sort((a, b) => a.element.y - b.element.y || a.element.x - b.element.x || a.index - b.index)
    const map = new Map<string, number>()
    focusable.forEach((entry, index) => map.set(entry.element.id, index + 1))
    return map
  }, [layout.elements])

  const [windowOffset, setWindowOffset] = useState(0)
  const [rows, setRows] = useState<DatabaseCell[][]>([])
  const [rowKeys, setRowKeys] = useState<DatabaseSqlParam[][]>([])
  const [total, setTotal] = useState(0)
  const [recordIndex, setRecordIndex] = useState(0)
  const [mode, setMode] = useState<'existing' | 'new'>('existing')
  const [values, setValues] = useState<Record<string, string>>({})
  const [baseline, setBaseline] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [guardAction, setGuardAction] = useState<(() => void) | null>(null)
  const [revertOpen, setRevertOpen] = useState(false)
  const loadSeq = useRef(0)

  const loadWindow = useCallback(
    async (offset: number, focusIndex: number | null): Promise<void> => {
      if (!project || !activeDbId) return
      const token = ++loadSeq.current
      setLoading(true)
      setLoadError('')
      try {
        const { res, offset: nextOffset } = await fetchWindow(
          project,
          activeDbId,
          table.name,
          offset
        )
        if (token !== loadSeq.current) return
        setWindowOffset(nextOffset)
        setRows(res.rows)
        setRowKeys(res.rowKeys)
        setTotal(res.total)
        if (res.rows.length === 0) {
          const next = buildFieldValues(inputs)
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
          const next = buildFieldValues(inputs, res.rows[local])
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
    [project, activeDbId, table.name, inputs]
  )

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load the first record window when the form opens
    void loadWindow(0, null)
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- invalidate in-flight loads on unmount
      loadSeq.current++
    }
  }, [loadWindow])

  const hasEdits = useMemo(() => isFormDirty(values, baseline), [values, baseline])

  useEffect(() => {
    onDirtyChange(hasEdits)
  }, [hasEdits, onDirtyChange])

  useEffect(() => {
    const status =
      mode === 'new'
        ? total > 0
          ? `New record · ${total} total`
          : 'New record'
        : total === 0
          ? 'No records'
          : `Record ${recordIndex + 1} of ${total}`
    onStatusChange(status)
  }, [mode, total, recordIndex, onStatusChange])

  const localIndex = recordIndex - windowOffset
  const currentRowKey = mode === 'existing' ? (rowKeys[localIndex] ?? null) : null
  const selectedRow = mode === 'existing' ? rows[localIndex] : undefined

  function applyExisting(
    index: number,
    sourceRows: DatabaseCell[][] = rows,
    sourceOffset = windowOffset
  ): void {
    const local = index - sourceOffset
    const row = sourceRows[local]
    if (!row) return
    const next = buildFieldValues(inputs, row)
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

  const runGuarded = useCallback(
    (action: () => void): void => {
      if (hasEdits) {
        setGuardAction(() => action)
        return
      }
      action()
    },
    [hasEdits]
  )

  function requestNavigate(target: number): void {
    if (target < 0 || target >= total) return
    runGuarded(() => navigate(target))
  }

  const startBlankNew = useCallback((): void => {
    const next = buildFieldValues(inputs)
    setMode('new')
    setValues(next)
    setBaseline(next)
    setActionError('')
    setLoadError('')
  }, [inputs])

  const beginNew = useCallback((): void => {
    runGuarded(startBlankNew)
  }, [runGuarded, startBlankNew])

  function revertCurrent(): void {
    setRevertOpen(false)
    setActionError('')
    if (mode === 'new') {
      startBlankNew()
    } else if (rows.length > 0) {
      const index = Math.min(recordIndex, total - 1)
      if (index >= windowOffset && index < windowOffset + rows.length) {
        applyExisting(index)
      } else {
        void loadWindow(Math.floor(index / PAGE_SIZE) * PAGE_SIZE, index)
      }
    }
  }

  function requestRevert(): void {
    if (!hasEdits) return
    setRevertOpen(true)
  }

  function setFieldValue(column: string, value: string): void {
    setValues((prev) => ({ ...prev, [column]: value }))
  }

  async function saveRecord(andNew: boolean): Promise<boolean> {
    if (saving || loading) return false
    setSaving(true)
    setActionError('')
    try {
      if (mode === 'new') {
        const payload = collectValues(inputs, values, baseline, 'new')
        await addRow(payload, table.name)
        const newTotal = total + 1
        const target = Math.max(0, newTotal - 1)
        await loadWindow(Math.floor(target / PAGE_SIZE) * PAGE_SIZE, target)
        if (andNew) startBlankNew()
      } else {
        const key = currentRowKey
        if (!key) throw new Error('This record cannot be identified for editing.')
        const changes = collectValues(inputs, values, baseline, 'existing')
        if (Object.keys(changes).length > 0) {
          await updateRow(key, changes, table.name)
          await loadWindow(Math.floor(recordIndex / PAGE_SIZE) * PAGE_SIZE, recordIndex)
        }
        if (andNew) startBlankNew()
      }
      return true
    } catch (e) {
      setActionError(friendlyError(e))
      return false
    } finally {
      setSaving(false)
    }
  }

  async function saveAndContinue(): Promise<void> {
    if (!guardAction) return
    const action = guardAction
    const ok = await saveRecord(false)
    setGuardAction(null)
    if (ok) action()
  }

  async function confirmDelete(): Promise<void> {
    if (saving) return
    const key = currentRowKey
    if (!key) return
    setSaving(true)
    setActionError('')
    try {
      await deleteRow(key, table.name)
      setDeleteOpen(false)
      const newTotal = Math.max(0, total - 1)
      if (newTotal === 0) {
        await loadWindow(0, null)
      } else {
        const target = Math.min(recordIndex, newTotal - 1)
        await loadWindow(Math.floor(target / PAGE_SIZE) * PAGE_SIZE, target)
      }
    } catch (e) {
      setDeleteOpen(false)
      setActionError(friendlyError(e))
    } finally {
      setSaving(false)
    }
  }

  function buttonDisabled(action: FormButtonAction): boolean {
    if (saving || loading || loadError) return true
    if (action === 'save') return mode === 'existing' && !hasEdits
    if (action === 'saveNew') return false
    if (action === 'delete') return mode === 'new' || !currentRowKey
    if (action === 'new') return false
    if (action === 'revert') return !hasEdits
    if (total === 0) return true
    if (action === 'first') return mode === 'existing' && recordIndex <= 0
    if (action === 'previous') return mode === 'existing' && recordIndex <= 0
    if (action === 'next') return mode === 'new' || recordIndex >= total - 1
    if (action === 'last') return mode === 'new' || recordIndex >= total - 1
    return false
  }

  function handleButton(action: FormButtonAction): void {
    if (buttonDisabled(action)) return
    if (action === 'first') requestNavigate(0)
    else if (action === 'previous') requestNavigate(mode === 'new' ? total - 1 : recordIndex - 1)
    else if (action === 'next') requestNavigate(recordIndex + 1)
    else if (action === 'last') requestNavigate(total - 1)
    else if (action === 'save') void saveRecord(false)
    else if (action === 'saveNew') void saveRecord(true)
    else if (action === 'delete') setDeleteOpen(true)
    else if (action === 'new') beginNew()
    else if (action === 'revert') requestRevert()
  }

  function columnValueForLabel(column: DatabaseColumn): string {
    if (inputsByColumn.has(column.name)) {
      return values[column.name] ?? ''
    }
    if (mode === 'existing' && selectedRow) {
      return cellToDisplay(
        selectedRow[table.columns.findIndex((item) => item.name === column.name)],
        column
      )
    }
    const fallback = defaultValueForEditor(
      column.logicalType as DatabaseColumnType,
      column.defaultValue
    )
    if (column.logicalType === 'boolean') {
      if (fallback === '1' || fallback.toLowerCase() === 'true') return 'Yes'
      if (fallback === '0' || fallback.toLowerCase() === 'false') return 'No'
    }
    return fallback
  }

  function renderLabel(element: FormLabelElement): React.JSX.Element {
    const p = element.props
    let text = p.text
    if (p.column) {
      const column = table.columns.find((item) => item.name === p.column)
      text = column ? columnValueForLabel(column) : ''
    }
    const quarter = p.rotation === 90 || p.rotation === 270
    return (
      <div
        className={`db-form-use-label db-fd-label-${p.size}${p.bold ? ' is-bold' : ''}${
          p.italic ? ' is-italic' : ''
        }${p.underline ? ' is-underline' : ''}`}
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: (quarter ? element.h : element.w) * 8,
          height: (quarter ? element.w : element.h) * 8,
          transform: `translate(-50%, -50%) rotate(${p.rotation}deg)`,
          textAlign: p.align
        }}
      >
        {text}
      </div>
    )
  }

  function renderInput(element: FormInputElement): React.JSX.Element | null {
    const columnName = element.props.column
    if (!columnName) return null
    const column = table.columns.find((item) => item.name === columnName)
    if (!column) return null
    const p = element.props
    const label = p.label.trim() || column.name
    return (
      <div
        className={`db-form-use-input db-fd-input-label-${p.labelPosition}`}
        style={{ textAlign: p.align }}
      >
        <label className="db-form-use-input-label" htmlFor={`db-form-input-${element.id}`}>
          {label}
          {isRequiredColumn(column) ? <span className="db-required"> *</span> : null}
        </label>
        <input
          id={`db-form-input-${element.id}`}
          className="text-field db-form-use-input-control"
          type={inputTypeFor(column)}
          step={inputStepFor(column)}
          tabIndex={tabIndexById.get(element.id)}
          value={values[column.name] ?? ''}
          style={{ textAlign: p.align }}
          placeholder={
            p.placeholder || defaultValueForEditor(column.logicalType, column.defaultValue)
          }
          disabled={saving}
          onChange={(event) => setFieldValue(column.name, event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || saving) return
            event.preventDefault()
            if (mode === 'new' || hasEdits) void saveRecord(false)
          }}
        />
      </div>
    )
  }

  function renderElement(element: FormElement): React.JSX.Element {
    const style: CSSProperties = {
      left: element.x * 8,
      top: element.y * 8,
      width: element.w * 8,
      height: element.h * 8
    }
    let content: React.JSX.Element | null = null
    if (element.kind === 'label') content = renderLabel(element)
    else if (element.kind === 'input') content = renderInput(element)
    else {
      const action = element.props.action
      const disabled = buttonDisabled(action)
      const styleClass =
        action === 'save' || action === 'saveNew'
          ? ' primary'
          : action === 'delete'
            ? ' danger'
            : ''
      content = (
        <button
          type="button"
          className={`btn db-form-use-button${styleClass}`}
          tabIndex={tabIndexById.get(element.id)}
          disabled={disabled}
          onClick={() => handleButton(action)}
        >
          {element.props.text || buttonDefaultText(action)}
        </button>
      )
    }
    return (
      <div
        key={element.id}
        className={`db-form-use-el db-form-use-el-${element.kind}`}
        style={style}
      >
        {content}
      </div>
    )
  }

  const pageWidth = layout.page.width * 8
  const pageHeight = layout.page.height * 8

  function handlePageKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
    const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, button'))
      .filter((node) => !node.hasAttribute('disabled') && node.tabIndex >= 0)
      .sort((a, b) => a.tabIndex - b.tabIndex)
    if (focusable.length === 0) {
      event.preventDefault()
      return
    }
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const currentIndex = active ? focusable.indexOf(active) : -1
    const nextIndex =
      currentIndex === -1
        ? event.shiftKey
          ? focusable.length - 1
          : 0
        : (currentIndex + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length
    event.preventDefault()
    focusable[nextIndex]?.focus()
  }

  return (
    <div className="db-form-use">
      <div className="db-form-use-top">
        <span className="db-form-use-hint">
          {mode === 'new'
            ? 'New record — empty fields use the column default or NULL.'
            : 'Edit fields, then use a Save button. Empty optional fields are saved as NULL.'}
        </span>
      </div>
      {(actionError || loadError) && (
        <div className="db-action-error">
          {actionError || loadError}
          {(actionError || loadError) && (
            <button
              type="button"
              className="icon-btn small"
              onClick={() => {
                setActionError('')
                setLoadError('')
              }}
              title="Dismiss"
            >
              ✕
            </button>
          )}
        </div>
      )}
      <div className="db-form-use-scroll">
        <div className="db-form-use-page-wrap" style={{ width: pageWidth, height: pageHeight }}>
          <div
            className="db-form-use-page"
            style={{ width: pageWidth, height: pageHeight }}
            onKeyDown={handlePageKeyDown}
          >
            {layout.elements.map(renderElement)}
          </div>
          {loading && <div className="db-form-use-loading">Loading records…</div>}
        </div>
      </div>

      {guardAction && (
        <Modal title="Unsaved changes" onClose={() => setGuardAction(null)}>
          <p className="confirm-message">
            This record has unsaved changes. Save before leaving it?
          </p>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => setGuardAction(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn danger"
              onClick={() => {
                const action = guardAction
                setGuardAction(null)
                action()
              }}
            >
              Discard
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={saving}
              onClick={() => void saveAndContinue()}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </Modal>
      )}
      {revertOpen && (
        <ConfirmModal
          title="Revert Changes"
          message={
            mode === 'new'
              ? 'Discard all values in this new record?'
              : 'Discard unsaved changes and restore the saved record?'
          }
          confirmLabel="Revert"
          onClose={() => setRevertOpen(false)}
          onConfirm={revertCurrent}
        />
      )}
      {deleteOpen && (
        <ConfirmModal
          title="Delete Record"
          message="Delete this record? This cannot be undone."
          confirmLabel="Delete"
          disabled={saving}
          onClose={() => setDeleteOpen(false)}
          onConfirm={() => void confirmDelete()}
        />
      )}
    </div>
  )
}
