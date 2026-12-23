import { useCallback, useMemo, useState } from 'react'
import { mdiFormSelect, mdiPencilOutline, mdiPlayOutline, mdiTrashCanOutline } from '@mdi/js'
import type { FormLayout } from '@shared/databaseForms'
import { validateDatabaseForm, type DatabaseForm } from '@shared/databaseForms'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { ConfirmModal } from './Modal'
import { MdiIcon } from './MdiIcon'
import { FormDesigner } from './DatabaseFormDesigner'
import { FormUse } from './DatabaseFormUse'

type FormMode = 'design' | 'use'

export function FormRunner({ form }: { form: DatabaseForm }): React.JSX.Element {
  const schema = useDatabaseStore((s) => s.schema)
  const deleteForm = useDatabaseStore((s) => s.deleteForm)
  const table = schema?.tables.find((item) => item.name === form.object) ?? null

  const [draft, setDraft] = useState<{ name: string; layout: FormLayout }>(() => ({
    name: form.name,
    layout: form.layout
  }))
  const [useDirty, setUseDirty] = useState(false)
  const [status, setStatus] = useState('')
  const [pendingDesign, setPendingDesign] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)

  const validation = useMemo(
    () => validateDatabaseForm({ object: form.object, layout: draft.layout }, table),
    [form.object, draft.layout, table]
  )

  const [mode, setMode] = useState<FormMode>(() =>
    form.layout.elements.length > 0 && validation.errors.length === 0 ? 'use' : 'design'
  )
  const [showIssues, setShowIssues] = useState(() => validation.errors.length > 0)

  const onDraftChange = useCallback((name: string, layout: FormLayout): void => {
    setDraft({ name, layout })
  }, [])

  const showingDesign = mode === 'design' || validation.errors.length > 0

  function requestMode(next: FormMode): void {
    if (next === 'use') {
      if (mode === 'use' && validation.errors.length === 0) return
      if (validation.errors.length > 0) {
        setShowIssues(true)
        setMode('design')
        return
      }
      setShowIssues(false)
      setMode('use')
      return
    }
    if (mode === 'design') return
    if (showingDesign) {
      setMode('design')
      setUseDirty(false)
      setShowIssues(validation.errors.length > 0)
      return
    }
    if (useDirty) {
      setPendingDesign(true)
      return
    }
    setMode('design')
    setShowIssues(validation.errors.length > 0)
  }

  async function confirmDelete(): Promise<void> {
    setDeleteOpen(false)
    await deleteForm(form.id)
  }

  const displayName = draft.name.trim() || form.name
  const elementCount = draft.layout.elements.length
  const meta = table
    ? `Table ${table.name} · ${elementCount} element${elementCount === 1 ? '' : 's'}`
    : `Table ${form.object} (missing)`

  return (
    <div className="db-workspace db-form-workspace">
      <div className="db-header db-fd-header">
        <div className="db-header-title">
          <MdiIcon path={mdiFormSelect} size={18} />
          <h2>{displayName}</h2>
          <span className="db-badge form">Form</span>
          <span className="db-header-meta">
            {meta}
            {!showingDesign && status ? ` · ${status}` : ''}
            {!showingDesign && useDirty ? ' · Unsaved changes' : ''}
          </span>
        </div>
        <div className="db-header-actions db-form-header-actions">
          <div className="view-toggle" role="group" aria-label="Form mode">
            <button
              type="button"
              className={`view-btn${showingDesign ? ' active' : ''}`}
              title="Design form"
              onClick={() => requestMode('design')}
            >
              <MdiIcon path={mdiPencilOutline} size={15} />
              <span>Design</span>
            </button>
            <button
              type="button"
              className={`view-btn${!showingDesign ? ' active' : ''}`}
              title={
                validation.errors.length > 0
                  ? 'Fix validation issues before using this form'
                  : 'Use form'
              }
              onClick={() => requestMode('use')}
            >
              <MdiIcon path={mdiPlayOutline} size={15} />
              <span>Use</span>
              {validation.errors.length > 0 && (
                <span className="db-fd-mode-issue">{validation.errors.length}</span>
              )}
            </button>
          </div>
          <button
            type="button"
            className="icon-btn danger"
            title="Delete form"
            onClick={() => setDeleteOpen(true)}
          >
            <MdiIcon path={mdiTrashCanOutline} size={16} />
            <span>Delete form</span>
          </button>
        </div>
      </div>

      {showingDesign ? (
        <FormDesigner
          form={form}
          initialName={draft.name}
          initialLayout={draft.layout}
          table={table}
          validation={validation}
          showIssues={showIssues}
          onDraftChange={onDraftChange}
          onDismissIssues={() => setShowIssues(false)}
        />
      ) : (
        <FormUse
          layout={draft.layout}
          table={table!}
          onDirtyChange={setUseDirty}
          onStatusChange={setStatus}
        />
      )}

      {pendingDesign && (
        <ConfirmModal
          title="Unsaved changes"
          message="This record has unsaved changes. Discard them and switch to Design?"
          confirmLabel="Discard and switch"
          onClose={() => setPendingDesign(false)}
          onConfirm={() => {
            setPendingDesign(false)
            setUseDirty(false)
            setMode('design')
            setShowIssues(validation.errors.length > 0)
          }}
        />
      )}
      {deleteOpen && (
        <ConfirmModal
          title="Delete Form"
          message={`Delete the form "${displayName}"? The table and its records are not changed.`}
          confirmLabel="Delete"
          onClose={() => setDeleteOpen(false)}
          onConfirm={() => void confirmDelete()}
        />
      )}
    </div>
  )
}
