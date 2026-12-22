import { useEffect, useRef, useState } from 'react'
import {
  defaultValueForEditor,
  parseBooleanDefaultValue,
  type DatabaseCell,
  type DatabaseColumn,
  type DatabaseInputValue,
  type DatabaseObject,
  type DatabaseSqlParam
} from '@shared/database'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { Modal } from './Modal'
import { DropdownSelect } from './DropdownSelect'

export interface RowEditTarget {
  cells: DatabaseCell[]
  rowKey: DatabaseSqlParam[]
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

function initialInputs(object: DatabaseObject, edit?: RowEditTarget): Record<string, string> {
  const out: Record<string, string> = {}
  if (edit) {
    object.columns.forEach((col, index) => {
      out[col.name] = cellToInput(edit.cells[index], col)
    })
    return out
  }
  for (const col of object.columns) {
    if (col.logicalType !== 'boolean') continue
    const parsed = parseBooleanDefaultValue(col.defaultValue)
    if (parsed !== null) out[col.name] = parsed === 1 ? 'true' : 'false'
  }
  return out
}

function normalizeField(
  col: DatabaseColumn,
  raw: string,
  blankAsNull: boolean
): { include: boolean; value?: DatabaseInputValue } {
  if (raw === '') return blankAsNull ? { include: true, value: null } : { include: false }
  if (col.logicalType === 'boolean') {
    return { include: true, value: raw === 'true' }
  }
  if (col.logicalType === 'integer') {
    const num = Number(raw)
    if (!Number.isFinite(num) || !Number.isInteger(num)) {
      throw new Error(`"${col.name}" must be a whole number.`)
    }
    return { include: true, value: num }
  }
  if (col.logicalType === 'real' || col.logicalType === 'numeric') {
    const num = Number(raw)
    if (!Number.isFinite(num)) throw new Error(`"${col.name}" must be a number.`)
    return { include: true, value: num }
  }
  return { include: true, value: raw }
}

export function RowModal({
  object,
  edit,
  onClose
}: {
  object: DatabaseObject
  edit?: RowEditTarget
  onClose: () => void
}): React.JSX.Element {
  const addRow = useDatabaseStore((s) => s.addRow)
  const updateRow = useDatabaseStore((s) => s.updateRow)
  const isEditing = !!edit
  const [initial] = useState<Record<string, string>>(() => initialInputs(object, edit))
  const [values, setValues] = useState<Record<string, string>>(initial)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const formRef = useRef<HTMLDivElement>(null)
  const firstFocusIndex = object.columns.findIndex(
    (col) => col.logicalType !== 'blob' && !col.autoIncrement
  )

  useEffect(() => {
    const root = formRef.current
    if (!root) return
    const selector = 'input:not([disabled]), textarea:not([disabled]), select:not([disabled])'
    const scope = `[data-field-index="${firstFocusIndex}"]`
    const preferred =
      firstFocusIndex >= 0
        ? root.querySelector<HTMLElement>(
            `${scope} input:not([disabled]), ${scope} textarea:not([disabled]), ${scope} select:not([disabled])`
          )
        : null
    const fallback = root.querySelector<HTMLElement>(selector)
    ;(preferred ?? fallback)?.focus()
  }, [firstFocusIndex])

  function setValue(name: string, value: string): void {
    setValues((prev) => ({ ...prev, [name]: value }))
  }

  function collectInsert(): Record<string, DatabaseInputValue> {
    const out: Record<string, DatabaseInputValue> = {}
    for (const col of object.columns) {
      const raw = values[col.name] ?? ''
      const field = normalizeField(col, raw, false)
      if (field.include) out[col.name] = field.value!
    }
    return out
  }

  function collectUpdate(): Record<string, DatabaseInputValue> {
    const out: Record<string, DatabaseInputValue> = {}
    for (const col of object.columns) {
      if (col.logicalType === 'blob' || col.autoIncrement) continue
      const raw = values[col.name] ?? ''
      if (raw === (initial[col.name] ?? '')) continue
      const field = normalizeField(col, raw, true)
      if (field.include) out[col.name] = field.value!
    }
    return out
  }

  async function submit(): Promise<void> {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (edit) {
        const changes = collectUpdate()
        if (Object.keys(changes).length > 0) await updateRow(edit.rowKey, changes)
      } else {
        await addRow(collectInsert())
      }
      onClose()
    } catch (e) {
      setError(friendlyError(e))
      setBusy(false)
    }
  }

  return (
    <Modal
      title={isEditing ? `Edit row in ${object.name}` : `Add row to ${object.name}`}
      onClose={onClose}
      className="db-row-modal"
    >
      <div className="db-row-form" ref={formRef}>
        {object.columns.map((col, index) => {
          const val = values[col.name] ?? ''
          const set = (v: string): void => setValue(col.name, v)
          const auto = col.autoIncrement
          const disabled = col.logicalType === 'blob' || (isEditing && auto)
          return (
            <label
              className="db-row-field"
              key={col.name}
              data-field-index={index}
              onClick={(e) => {
                if (!disabled) return
                const control = e.currentTarget.querySelector<HTMLElement>('input, textarea')
                control?.focus()
              }}
            >
              <span className="db-row-field-label">
                {col.name}
                {col.notNull && !auto ? <span className="db-required"> *</span> : null}
                <span className="db-row-field-type">{col.type || col.logicalType}</span>
              </span>
              {col.logicalType === 'boolean' ? (
                <DropdownSelect
                  value={val}
                  options={[
                    { value: '', label: '[NULL]' },
                    { value: 'true', label: 'Yes' },
                    { value: 'false', label: 'No' }
                  ]}
                  onChange={set}
                  title="Boolean value"
                  ariaLabel="Boolean value"
                />
              ) : col.logicalType === 'longtext' ? (
                <textarea
                  className="text-field db-textarea"
                  value={val}
                  onChange={(e) => set(e.target.value)}
                  placeholder={defaultValueForEditor(col.logicalType, col.defaultValue)}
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
                  value={val}
                  onChange={(e) => set(e.target.value)}
                  placeholder={
                    auto
                      ? 'auto'
                      : col.logicalType === 'blob'
                        ? 'binary not supported yet'
                        : defaultValueForEditor(col.logicalType, col.defaultValue)
                  }
                  disabled={disabled}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void submit()
                  }}
                />
              )}
            </label>
          )
        })}
      </div>
      <p className="db-hint">
        {isEditing
          ? 'Edit the fields you want to change. Saving a blank field sets it to NULL.'
          : 'Leave a field empty to use NULL or the column default.'}
      </p>
      {error && <p className="form-error">{error}</p>}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn primary" onClick={() => void submit()} disabled={busy}>
          {isEditing ? 'Save changes' : 'Add row'}
        </button>
      </div>
    </Modal>
  )
}
