import { useEffect, useRef, useState } from 'react'
import type { DatabaseInputValue, DatabaseObject } from '@shared/database'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { Modal } from './Modal'

export function InsertRowModal({
  object,
  onClose
}: {
  object: DatabaseObject
  onClose: () => void
}): React.JSX.Element {
  const addRow = useDatabaseStore((s) => s.addRow)
  const [values, setValues] = useState<Record<string, string>>({})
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

  function collect(): Record<string, DatabaseInputValue> {
    const out: Record<string, DatabaseInputValue> = {}
    for (const col of object.columns) {
      const raw = values[col.name]
      if (raw === undefined || raw === '') continue
      if (col.logicalType === 'boolean') {
        out[col.name] = raw === 'true'
      } else if (col.logicalType === 'integer') {
        const num = Number(raw)
        if (!Number.isFinite(num) || !Number.isInteger(num)) {
          throw new Error(`"${col.name}" must be a whole number.`)
        }
        out[col.name] = num
      } else if (col.logicalType === 'real' || col.logicalType === 'numeric') {
        const num = Number(raw)
        if (!Number.isFinite(num)) {
          throw new Error(`"${col.name}" must be a number.`)
        }
        out[col.name] = num
      } else {
        out[col.name] = raw
      }
    }
    return out
  }

  async function submit(): Promise<void> {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await addRow(collect())
      onClose()
    } catch (e) {
      setError(friendlyError(e))
      setBusy(false)
    }
  }

  return (
    <Modal title={`Add row to ${object.name}`} onClose={onClose} className="db-row-modal">
      <div className="db-row-form" ref={formRef}>
        {object.columns.map((col, index) => {
          const val = values[col.name] ?? ''
          const set = (v: string): void => setValue(col.name, v)
          const auto = col.autoIncrement
          return (
            <label className="db-row-field" key={col.name} data-field-index={index}>
              <span className="db-row-field-label">
                {col.name}
                {col.notNull && !auto ? <span className="db-required"> *</span> : null}
                <span className="db-row-field-type">{col.type || col.logicalType}</span>
              </span>
              {col.logicalType === 'boolean' ? (
                <select className="db-select" value={val} onChange={(e) => set(e.target.value)}>
                  <option value="">(default / empty)</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              ) : col.logicalType === 'longtext' ? (
                <textarea
                  className="text-field db-textarea"
                  value={val}
                  onChange={(e) => set(e.target.value)}
                  placeholder={col.defaultValue ?? ''}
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
                      : col.type === 'blob'
                        ? 'binary not supported yet'
                        : (col.defaultValue ?? '')
                  }
                  disabled={col.logicalType === 'blob'}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void submit()
                  }}
                />
              )}
            </label>
          )
        })}
      </div>
      <p className="db-hint">Leave a field empty to use NULL or the column default.</p>
      {error && <p className="form-error">{error}</p>}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn primary" onClick={() => void submit()} disabled={busy}>
          Add row
        </button>
      </div>
    </Modal>
  )
}
