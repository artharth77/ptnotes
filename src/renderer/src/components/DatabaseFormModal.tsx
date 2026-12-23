import { useState } from 'react'
import { createEmptyFormLayout } from '@shared/databaseForms'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { Modal } from './Modal'
import { DropdownSelect } from './DropdownSelect'

export function FormModal({ onClose }: { onClose: () => void }): React.JSX.Element {
  const schema = useDatabaseStore((s) => s.schema)
  const saveForm = useDatabaseStore((s) => s.saveForm)
  const tables = (schema?.tables ?? []).filter((table) => table.editable)
  const [name, setName] = useState('')
  const [objectName, setObjectName] = useState(tables[0]?.name ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(): Promise<void> {
    if (busy) return
    const trimmed = name.trim()
    if (!trimmed) {
      setError('Form name is required.')
      return
    }
    if (!tables.some((table) => table.name === objectName)) {
      setError('Select a table to bind this form to.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await saveForm({
        name: trimmed,
        object: objectName,
        layout: createEmptyFormLayout()
      })
      onClose()
    } catch (e) {
      setError(friendlyError(e))
      setBusy(false)
    }
  }

  return (
    <Modal title="New Form" onClose={onClose} className="db-form-modal">
      <div className="db-form-modal-row">
        <div className="db-form-modal-col">
          <label className="db-field-label" htmlFor="db-form-name">
            Form name
          </label>
          <input
            id="db-form-name"
            className="text-field"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Contact details"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submit()
            }}
          />
        </div>
        <div className="db-form-modal-col">
          <label className="db-field-label" htmlFor="db-form-object">
            Table
          </label>
          <DropdownSelect
            id="db-form-object"
            value={objectName}
            options={tables.map((table) => ({ value: table.name, label: table.name }))}
            onChange={setObjectName}
            placeholder={tables.length === 0 ? 'No editable tables' : 'Select a table'}
            disabled={tables.length === 0}
            ariaLabel="Bound table"
          />
        </div>
      </div>
      <p className="db-hint">
        The table is fixed after creation. You will design the form on a blank page.
      </p>
      {error && <p className="form-error">{error}</p>}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn primary"
          onClick={() => void submit()}
          disabled={busy || tables.length === 0}
        >
          {busy ? 'Creating…' : 'Create Form'}
        </button>
      </div>
    </Modal>
  )
}
