import { mdiLinkPlus } from '@mdi/js'
import type { NoteMeta } from '@shared/types'
import { MdiIcon } from './MdiIcon'
import { NOTE_LINK_ICON } from './contentIcons'
import { wikiLinkName } from '../editor/wikiLink'

interface WikiLinkPopupProps {
  items: NoteMeta[]
  query: string
  index: number
  x: number
  y: number
  above: boolean
  onPick: (note: NoteMeta) => void
  onCreate: () => void
  onHover: (index: number) => void
}

export function WikiLinkPopup({
  items,
  query,
  index,
  x,
  y,
  above,
  onPick,
  onCreate,
  onHover
}: WikiLinkPopupProps): React.JSX.Element {
  const createName = wikiLinkName(query)
  return (
    <div
      className={`wiki-popup${above ? ' above' : ''}`}
      style={{ left: x, top: y }}
      role="listbox"
      aria-label="Link note"
    >
      {items.length === 0 ? (
        createName ? (
          <div
            className="mention-item active"
            role="option"
            aria-selected={true}
            onMouseDown={(e) => {
              e.preventDefault()
              onCreate()
            }}
            onMouseEnter={() => onHover(0)}
          >
            <span className="mention-icon">
              <MdiIcon path={mdiLinkPlus} size={16} />
            </span>
            Add new link “{createName}”
          </div>
        ) : (
          <div className="wiki-popup-empty">No notes found</div>
        )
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
            <span className="mention-main">
              <span className="mention-title">{note.name}</span>
              {note.folder && <span className="mention-sub">{note.folder}</span>}
            </span>
          </div>
        ))
      )}
    </div>
  )
}
