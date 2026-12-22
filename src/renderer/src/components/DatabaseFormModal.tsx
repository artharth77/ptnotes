import { useState } from 'react'
import type { DatabaseObject } from '@shared/database'
import type { DatabaseForm, DatabaseFormColumns } from '@shared/databaseForms'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { Modal } from './Modal'
import { DropdownSelect } from './DropdownSelect'

interface FieldDraft {
  column: string
  typeLabel: string
  include: boolean
  label: string
  span: DatabaseFormColumns
}

function buildDrafts(object: DatabaseObject | null, form?: DatabaseForm): FieldDraft[] {
  if (!object) return []
  const existing = new Map((form?.fields ?? []).map((field) => [field.column, field]))
  return object.columns.map((column) => {
    const saved = existing.get(column.name)
    return {
      column: column.name,
      typeLabel: column.type || column.logicalType,
      include: saved ? true : !form && column.logicalType !== 'blob',
      label: saved?.label ?? column.name,
      span: saved
        ? (Math.min(saved.span, form?.columns ?? 1) as DatabaseFormColumns)
        : (1 as DatabaseFormColumns)
    }
  })
}

export function FormModal({
  form,
  onClose
}: {
  form?: DatabaseForm
  onClose: () => void
}): React.JSX.Element {
  const schema = useDatabaseStore((s) => s.schema)
  const saveForm = useDatabaseStore((s) => s.saveForm)
  const objects = schema ? [...schema.tables, ...schema.views] : []
  const initialObjectName = form?.object ?? objects[0]?.name ?? ''
  const initialObject = objects.find((o) => o.name === initialObjectName) ?? null
  const [name, setName] = useState(form?.name ?? '')
  const [objectName, setObjectName] = useState(initialObjectName)
  const [columns, setColumns] = useState<DatabaseFormColumns>(form?.columns ?? 1)
  const [drafts, setDrafts] = useState<FieldDraft[]>(() => buildDrafts(initialObject, form))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function changeObject(nextName: string): void {
    setObjectName(nextName)
    const nextObject = objects.find((o) => o.name === nextName) ?? null
    setDrafts(buildDrafts(nextObject, form && nextName === form.object ? form : undefined))
  }

  function changeColumns(next: DatabaseFormColumns): void {
    setColumns(next)
    setDrafts((prev) =>
      prev.map((draft) => ({
        ...draft,
        span: Math.min(draft.span, next) as DatabaseFormColumns
      }))
    )
  }

  function updateDraft(column: string, patch: Partial<FieldDraft>): void {
    setDrafts((prev) =>
      prev.map((draft) => (draft.column === column ? { ...draft, ...patch } : draft))
    )
  }

  async function submit(): Promise<void> {
    if (busy) return
    const trimmed = name.trim()
    if (!trimmed) {
      setError('Form name is required.')
      return
    }
    const target = objects.find((o) => o.name === objectName)
    if (!target) {
      setError('Select a table or view to bind this form to.')
      return
    }
    const selected = drafts.filter((draft) => draft.include)
    if (selected.length === 0) {
      setError('Select at least one field for this form.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await saveForm({
        id: form?.id ?? null,
        name: trimmed,
        object: target.name,
        columns,
        fields: selected.map((draft) => ({
          column: draft.column,
          label: draft.label.trim() || draft.column,
          span: draft.span
        }))
      })
      onClose()
    } catch (e) {
      setError(friendlyError(e))
      setBusy(false)
    }
  }

  return (
    <Modal
      title={form ? `Edit form ${form.name}` : 'New Form'}
      onClose={onClose}
      className="db-form-modal"
    >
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
            Bound table or view
          </label>
          <DropdownSelect
            id="db-form-object"
            value={objectName}
            options={[
              ...(objectName && !objects.some((o) => o.name === objectName)
                ? [{ value: objectName, label: `${objectName} (missing)` }]
                : []),
              ...objects.map((o) => ({ value: o.name, label: `${o.name} (${o.kind})` }))
            ]}
            onChange={changeObject}
            placeholder={objects.length === 0 ? 'No tables or views' : 'Select table or view'}
            disabled={objects.length === 0}
            ariaLabel="Bound table or view"
          />
        </div>
        <div className="db-form-modal-col db-form-grid-col">
          <label className="db-field-label" htmlFor="db-form-columns">
            Grid columns
          </label>
          <DropdownSelect
            id="db-form-columns"
            value={String(columns)}
            options={[
              { value: '1', label: '1 column' },
              { value: '2', label: '2 columns' },
              { value: '3', label: '3 columns' }
            ]}
            onChange={(next) => changeColumns(Number(next) as DatabaseFormColumns)}
            ariaLabel="Grid columns"
          />
        </div>
      </div>

      <div className="db-form-fields-editor">
        <div className="db-form-fields-head">
          <span>Use</span>
          <span>Column</span>
          <span>Label</span>
          <span>Width</span>
        </div>
        <div className="db-form-fields-list">
          {drafts.length === 0 && <div className="db-section-empty">No columns available.</div>}
          {drafts.map((draft) => (
            <div className="db-form-field-row" key={draft.column}>
              <input
                type="checkbox"
                checked={draft.include}
                title={`Include ${draft.column}`}
                onChange={(e) => updateDraft(draft.column, { include: e.target.checked })}
              />
              <span className="db-form-field-column" title={`${draft.column} · ${draft.typeLabel}`}>
                {draft.column}
                <span className="db-row-field-type">{draft.typeLabel}</span>
              </span>
              <input
                className="text-field"
                value={draft.label}
                placeholder={draft.column}
                disabled={!draft.include}
                onChange={(e) => updateDraft(draft.column, { label: e.target.value })}
              />
              <DropdownSelect
                value={String(Math.min(draft.span, columns))}
                options={Array.from({ length: columns }, (_, index) => ({
                  value: String(index + 1),
                  label: `${index + 1} col${index === 0 ? '' : 's'}`
                }))}
                onChange={(next) =>
                  updateDraft(draft.column, {
                    span: Number(next) as DatabaseFormColumns
                  })
                }
                disabled={!draft.include}
                ariaLabel="Field width"
              />
            </div>
          ))}
        </div>
      </div>

      <p className="db-hint">
        Forms are saved layouts bound to a table or view. They open in the Data workspace to browse
        and edit records, without scripting or macros.
      </p>
      {error && <p className="form-error">{error}</p>}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn primary" onClick={() => void submit()} disabled={busy}>
          {busy ? 'Saving…' : form ? 'Save Form' : 'Create Form'}
        </button>
      </div>
    </Modal>
  )
}
