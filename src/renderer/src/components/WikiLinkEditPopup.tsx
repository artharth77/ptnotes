import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { NoteMeta } from '@shared/types'
import { filterNoteMatches, wikiLinkName } from '../editor/wikiLink'
import { MdiIcon } from './MdiIcon'
import { NOTE_LINK_ICON } from './contentIcons'

const MAX_SUGGESTIONS = 5

interface WikiLinkEditPopupProps {
  name: string
  label: string
  notes: NoteMeta[]
  x: number
  y: number
  above: boolean
  onSave: (name: string, label: string) => void
  onUnlink: () => void
  onCancel: () => void
}

export function WikiLinkEditPopup({
  name,
  label,
  notes,
  x,
  y,
  above,
  onSave,
  onUnlink,
  onCancel
}: WikiLinkEditPopupProps): React.JSX.Element {
  const [nameValue, setNameValue] = useState(name)
  const [labelValue, setLabelValue] = useState(label)
  const [active, setActive] = useState(-1)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const input = nameRef.current
    if (!input) return
    input.focus()
    input.select()
  }, [])

  const items = dirty ? filterNoteMatches(notes, nameValue).slice(0, MAX_SUGGESTIONS) : []

  function save(): void {
    const nextName = wikiLinkName(nameValue)
    if (!nextName) {
      setError('Note name is required')
      return
    }
    onSave(nextName, labelValue.trim())
  }

  function pick(note: NoteMeta): void {
    setNameValue(note.name)
    setActive(-1)
    setDirty(false)
    setError(null)
    nameRef.current?.focus()
  }

  function onNameKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
    if (e.key === 'Escape') {
      e.preventDefault()
      onCancel()
      return
    }
    if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault()
      setActive((prev) => (prev + 1) % items.length)
      return
    }
    if (e.key === 'ArrowUp' && items.length) {
      e.preventDefault()
      setActive((prev) => (prev <= 0 ? items.length - 1 : prev - 1))
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const picked = active >= 0 ? items[active] : undefined
      if (picked) {
        onSave(wikiLinkName(picked.name), labelValue.trim())
      } else {
        save()
      }
      return
    }
    if (e.key === 'Tab' && active >= 0 && items[active]) {
      e.preventDefault()
      pick(items[active])
    }
  }

  function onLabelKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
    if (e.key === 'Escape') {
      e.preventDefault()
      onCancel()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      save()
    }
  }

  return (
    <div
      className={`wiki-edit-popup${above ? ' above' : ''}`}
      style={{ left: x, top: y }}
      role="dialog"
      aria-label="Edit note link"
    >
      <label className="wiki-edit-field">
        <span className="wiki-edit-field-label">Note</span>
        <input
          ref={nameRef}
          className={`text-field wiki-edit-input${error ? ' invalid' : ''}`}
          value={nameValue}
          placeholder="Note name"
          spellCheck={false}
          onChange={(e) => {
            setNameValue(e.target.value)
            setActive(-1)
            setDirty(true)
            setError(null)
          }}
          onKeyDown={onNameKeyDown}
        />
      </label>
      {items.length > 0 && (
        <div className="wiki-edit-suggestions" role="listbox" aria-label="Matching notes">
          {items.map((note, i) => (
            <div
              key={note.id}
              className={`mention-item${i === active ? ' active' : ''}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(note)
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="mention-icon">
                <MdiIcon path={NOTE_LINK_ICON} size={16} />
              </span>
              <span className="mention-main">
                <span className="mention-title">{note.name}</span>
                {note.folder && <span className="mention-sub">{note.folder}</span>}
              </span>
            </div>
          ))}
        </div>
      )}
      <label className="wiki-edit-field">
        <span className="wiki-edit-field-label">Label (optional)</span>
        <input
          className="text-field wiki-edit-input"
          value={labelValue}
          placeholder="Shown instead of the note name"
          onChange={(e) => setLabelValue(e.target.value)}
          onKeyDown={onLabelKeyDown}
        />
      </label>
      {error && <p className="form-error">{error}</p>}
      <div className="wiki-edit-actions">
        <button type="button" className="btn small danger" onClick={onUnlink}>
          Unlink
        </button>
        <button type="button" className="btn small" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn small primary" onClick={save}>
          Save
        </button>
      </div>
    </div>
  )
}
