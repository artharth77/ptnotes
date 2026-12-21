import { useState } from 'react'
import { extractViewSelectSql, type DatabaseObject } from '@shared/database'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { Modal } from './Modal'

export function ViewModal({
  view,
  onClose
}: {
  view?: DatabaseObject
  onClose: () => void
}): React.JSX.Element {
  const saveView = useDatabaseStore((s) => s.saveView)
  const [name, setName] = useState(view?.name ?? '')
  const [selectSql, setSelectSql] = useState(() =>
    view ? extractViewSelectSql(view.sql ?? '') : ''
  )
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(): Promise<void> {
    if (busy) return
    if (!name.trim()) {
      setError('View name is required.')
      return
    }
    if (!selectSql.trim()) {
      setError('A SELECT statement is required.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await saveView({
        object: view?.name ?? null,
        name: name.trim(),
        select: selectSql.trim()
      })
      onClose()
    } catch (e) {
      setError(friendlyError(e))
      setBusy(false)
    }
  }

  return (
    <Modal
      title={view ? `Edit view ${view.name}` : 'New View'}
      onClose={onClose}
      className="db-view-modal"
    >
      <label className="db-field-label" htmlFor="db-view-name">
        View name
      </label>
      <input
        id="db-view-name"
        className="text-field"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="e.g. active_contacts"
        autoFocus
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit()
        }}
      />

      <label className="db-field-label db-view-select-label" htmlFor="db-view-select">
        SELECT statement
      </label>
      <textarea
        id="db-view-select"
        className="text-field db-textarea db-view-select"
        value={selectSql}
        onChange={(e) => setSelectSql(e.target.value)}
        placeholder={'SELECT id, name\nFROM contacts\nWHERE active = 1'}
        spellCheck={false}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void submit()
          }
        }}
      />
      <p className="db-hint">
        A view is a saved SELECT query. It appears in the sidebar and can be browsed like a
        read-only table.
      </p>
      {error && <p className="form-error">{error}</p>}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn primary" onClick={() => void submit()} disabled={busy}>
          {busy ? 'Saving…' : view ? 'Save View' : 'Create View'}
        </button>
      </div>
    </Modal>
  )
}
