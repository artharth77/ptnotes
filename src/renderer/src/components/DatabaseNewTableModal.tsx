import { useRef, useState } from 'react'
import { mdiPlus, mdiTrashCanOutline } from '@mdi/js'
import {
  DATABASE_COLUMN_TYPES,
  defaultValueForEditor,
  type DatabaseColumnType,
  type DatabaseObject
} from '@shared/database'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { Modal } from './Modal'
import { MdiIcon } from './MdiIcon'

interface ColumnDraft {
  key: number
  name: string
  type: DatabaseColumnType
  defaultValue: string
  primaryKey: boolean
  notNull: boolean
  unique: boolean
  autoIncrement: boolean
  sourceName: string | null
}

let nextKey = 1
function makeColumn(partial: Partial<ColumnDraft> = {}): ColumnDraft {
  return {
    key: nextKey++,
    name: '',
    type: 'text',
    defaultValue: '',
    primaryKey: false,
    notNull: false,
    unique: false,
    autoIncrement: false,
    sourceName: null,
    ...partial
  }
}

function initialColumns(object?: DatabaseObject): ColumnDraft[] {
  if (!object) {
    return [
      makeColumn({
        name: 'id',
        type: 'integer',
        primaryKey: true,
        notNull: true,
        autoIncrement: true
      }),
      makeColumn({ name: 'name', type: 'text' })
    ]
  }
  return object.columns.map((col) =>
    makeColumn({
      name: col.name,
      type: col.logicalType,
      defaultValue: defaultValueForEditor(col.logicalType, col.defaultValue),
      primaryKey: col.primaryKey,
      notNull: col.notNull,
      unique: col.unique,
      autoIncrement: col.autoIncrement,
      sourceName: col.name
    })
  )
}

function TableEditorModal({
  object,
  onClose
}: {
  object?: DatabaseObject
  onClose: () => void
}): React.JSX.Element {
  const createTable = useDatabaseStore((s) => s.createTable)
  const alterTable = useDatabaseStore((s) => s.alterTable)
  const isEditing = !!object
  const [name, setName] = useState(object?.name ?? '')
  const [columns, setColumns] = useState<ColumnDraft[]>(() => initialColumns(object))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pendingFocus = useRef<number | null>(null)

  function updateColumn(key: number, patch: Partial<ColumnDraft>): void {
    setColumns((cols) => cols.map((c) => (c.key === key ? { ...c, ...patch } : c)))
  }

  function addColumn(): void {
    const col = makeColumn()
    pendingFocus.current = col.key
    setColumns((cols) => [...cols, col])
  }

  function removeColumn(key: number): void {
    setColumns((cols) => (cols.length > 1 ? cols.filter((c) => c.key !== key) : cols))
  }

  async function submit(): Promise<void> {
    if (busy) return
    const trimmed = name.trim()
    if (!trimmed) {
      setError('Table name is required.')
      return
    }
    const cleaned = columns.map((c) => ({
      name: c.name.trim(),
      type: c.type,
      defaultValue: c.defaultValue.trim() || null,
      primaryKey: c.primaryKey,
      notNull: c.notNull || c.primaryKey,
      unique: c.unique,
      autoIncrement: c.autoIncrement && c.primaryKey && c.type === 'integer'
    }))
    if (cleaned.some((c) => !c.name)) {
      setError('Every column needs a name.')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (object) {
        await alterTable({
          object: object.name,
          name: trimmed,
          columns: columns.map((c, index) => ({
            ...cleaned[index],
            sourceName: c.sourceName
          }))
        })
      } else {
        await createTable({ name: trimmed, columns: cleaned })
      }
      onClose()
    } catch (e) {
      setError(friendlyError(e))
      setBusy(false)
    }
  }

  return (
    <Modal
      title={isEditing ? `Edit table ${object.name}` : 'New Table'}
      onClose={onClose}
      className="db-new-table-modal"
    >
      <label className="db-field-label" htmlFor="db-new-table-name">
        Table name
      </label>
      <input
        id="db-new-table-name"
        className="text-field"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="e.g. contacts"
        autoFocus
        onKeyDown={(e) => {
          if (e.key === 'Enter') void submit()
        }}
      />

      <div className="db-columns-editor">
        <div className="db-columns-head">
          <span>Column</span>
          <span>Type</span>
          <span>Default</span>
          <span title="Primary key">PK</span>
          <span title="Required">Req</span>
          <span title="Unique">Uniq</span>
          <span title="Auto-increment">Auto</span>
          <span />
        </div>
        <div className="db-columns-list">
          {columns.map((col) => (
            <div className="db-column-row" key={col.key}>
              <input
                ref={(el) => {
                  if (!el) return
                  if (pendingFocus.current === col.key) {
                    pendingFocus.current = null
                    el.focus()
                    el.scrollIntoView({ block: 'nearest' })
                  }
                }}
                className="text-field"
                value={col.name}
                placeholder="column name"
                onChange={(e) => updateColumn(col.key, { name: e.target.value })}
              />
              <select
                className="db-select"
                value={col.type}
                onChange={(e) =>
                  updateColumn(col.key, {
                    type: e.target.value as DatabaseColumnType,
                    autoIncrement:
                      e.target.value === 'integer' && col.primaryKey ? col.autoIncrement : false
                  })
                }
              >
                {DATABASE_COLUMN_TYPES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
              <input
                className="text-field"
                value={col.defaultValue}
                placeholder="(none)"
                title="Default value (e.g. 0, N/A, CURRENT_TIMESTAMP)"
                onChange={(e) => updateColumn(col.key, { defaultValue: e.target.value })}
              />
              <input
                type="checkbox"
                checked={col.primaryKey}
                title="Primary key"
                onChange={(e) => {
                  const primaryKey = e.target.checked
                  updateColumn(col.key, {
                    primaryKey,
                    autoIncrement: primaryKey ? col.autoIncrement : false,
                    notNull: primaryKey ? true : col.notNull
                  })
                }}
              />
              <input
                type="checkbox"
                checked={col.primaryKey || col.notNull}
                disabled={col.primaryKey}
                title="Required"
                onChange={(e) => updateColumn(col.key, { notNull: e.target.checked })}
              />
              <input
                type="checkbox"
                checked={col.unique || col.primaryKey}
                disabled={col.primaryKey}
                title="Unique"
                onChange={(e) => updateColumn(col.key, { unique: e.target.checked })}
              />
              <input
                type="checkbox"
                checked={col.autoIncrement}
                disabled={!col.primaryKey || col.type !== 'integer'}
                title="Auto-increment (Integer primary key)"
                onChange={(e) => updateColumn(col.key, { autoIncrement: e.target.checked })}
              />
              <button
                className="icon-btn small"
                title="Remove column"
                disabled={columns.length <= 1}
                onClick={() => removeColumn(col.key)}
              >
                <MdiIcon path={mdiTrashCanOutline} size={14} />
              </button>
            </div>
          ))}
        </div>
        <button className="btn small db-add-column-btn" onClick={addColumn}>
          <MdiIcon path={mdiPlus} size={14} /> Add column
        </button>
      </div>

      {isEditing && (
        <p className="db-hint">
          Saving rebuilds the table with the new structure and saves a backup first. Removed columns
          and converted types may affect existing data.
        </p>
      )}
      {error && <p className="form-error">{error}</p>}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn primary" onClick={() => void submit()} disabled={busy}>
          {isEditing ? 'Save changes' : 'Create table'}
        </button>
      </div>
    </Modal>
  )
}

export function NewTableModal({ onClose }: { onClose: () => void }): React.JSX.Element {
  return <TableEditorModal onClose={onClose} />
}

export function EditTableModal({
  object,
  onClose
}: {
  object: DatabaseObject
  onClose: () => void
}): React.JSX.Element {
  return <TableEditorModal object={object} onClose={onClose} />
}
