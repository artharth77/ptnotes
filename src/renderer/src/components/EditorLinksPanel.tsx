import type { NoteLinkGroup, NoteLinksResult } from '@shared/types'

interface EditorLinksPanelProps {
  links: NoteLinksResult
  loading: boolean
  onOpen: (group: NoteLinkGroup) => void
}

export function EditorLinksPanel({
  links,
  loading,
  onOpen
}: EditorLinksPanelProps): React.JSX.Element {
  const renderGroup = (group: NoteLinkGroup, key: string): React.JSX.Element => {
    const unresolved = group.noteId == null
    const target = group.folder ? `${group.folder}/${group.name}` : group.name
    return (
      <button
        key={key}
        type="button"
        className={`links-item${unresolved ? ' unresolved' : ''}`}
        title={unresolved ? `Create note: ${target}` : `Open note: ${target}`}
        onClick={() => onOpen(group)}
      >
        <span className="links-item-name">{group.name}</span>
        {group.labels.length > 0 && (
          <span className="links-labels">
            {group.labels.map((label) => (
              <span key={label} className="links-label">
                {label}
              </span>
            ))}
          </span>
        )}
      </button>
    )
  }

  const empty = !links.incoming.length && !links.outgoing.length
  return (
    <div className="links-body">
      {loading && empty ? (
        <div className="toc-empty">Loading…</div>
      ) : (
        <>
          <div className="links-section-title">Incoming Links</div>
          {links.incoming.length ? (
            <div className="links-list">
              {links.incoming.map((group) =>
                renderGroup(group, `in-${group.noteId ?? group.name}`)
              )}
            </div>
          ) : (
            <div className="toc-empty">No incoming links</div>
          )}
          <div className="links-separator" />
          <div className="links-section-title">Outgoing Links</div>
          {links.outgoing.length ? (
            <div className="links-list">
              {links.outgoing.map((group) =>
                renderGroup(group, `out-${group.noteId ?? `missing-${group.name}`}`)
              )}
            </div>
          ) : (
            <div className="toc-empty">No outgoing links</div>
          )}
        </>
      )}
    </div>
  )
}
