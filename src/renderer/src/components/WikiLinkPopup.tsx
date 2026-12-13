import type { NoteMeta } from '@shared/types'
import { MdiIcon } from './MdiIcon'
import { NOTE_LINK_ICON } from './contentIcons'

interface WikiLinkPopupProps {
  items: NoteMeta[]
  index: number
  x: number
  y: number
  above: boolean
  onPick: (note: NoteMeta) => void
  onHover: (index: number) => void
}

export function WikiLinkPopup({
  items,
  index,
  x,
  y,
  above,
  onPick,
  onHover
}: WikiLinkPopupProps): React.JSX.Element {
  return (
    <div
      className={`wiki-popup${above ? ' above' : ''}`}
      style={{ left: x, top: y }}
      role="listbox"
      aria-label="Link note"
    >
      {items.length === 0 ? (
        <div className="wiki-popup-empty">No notes found</div>
      ) : (
        items.map((note, i) => (
          <div
            key={note.id}
            ref={(el) => {
              if (el && i === index) el.scrollIntoView({ block: 'nearest' })
            }}
            className={`mention-item${i === index ? ' active' : ''}`}
            role="option"
            aria-selected={i === index}
            onMouseDown={(e) => {
              e.preventDefault()
              onPick(note)
            }}
            onMouseEnter={() => onHover(i)}
          >
            <span className="mention-icon">
              <MdiIcon path={NOTE_LINK_ICON} size={16} />
            </span>
            {note.name}
          </div>
        ))
      )}
    </div>
  )
}
