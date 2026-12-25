import { useRef, useState } from 'react'
import {
  mdiArchiveArrowDownOutline,
  mdiArchiveArrowUpOutline,
  mdiArrowDown,
  mdiArrowUp,
  mdiChevronDown,
  mdiChevronRight,
  mdiDeleteSweepOutline,
  mdiDrag,
  mdiEyeOutline,
  mdiMinus,
  mdiPencilOutline,
  mdiPlus,
  mdiTarget,
  mdiTrashCanOutline
} from '@mdi/js'
import { useAppStore } from '../store/useAppStore'
import { Modal, TextField } from './Modal'
import { MdiIcon } from './MdiIcon'
import { useFlip } from './useFlip'
import { slugify } from '@shared/slug'
import {
  formatDueDate,
  isOverdue,
  KANBAN_COLUMN_COLORS,
  type KanbanArchive,
  type KanbanCard,
  type KanbanPriority
} from '@shared/kanban'

const PRIORITY_ICONS: Record<KanbanPriority, string> = {
  low: mdiArrowDown,
  medium: mdiMinus,
  high: mdiArrowUp
}

interface MenuState {
  kind: 'card' | 'column' | 'archived'
  id: string
  x: number
  y: number
}

export function KanbanPanel(): React.JSX.Element {
  const kanban = useAppStore((s) => s.kanban)
  const kanbanArchive = useAppStore((s) => s.kanbanArchive)
  const kanbanListView = useAppStore((s) => s.kanbanListView)
  const activeCardId = useAppStore((s) => s.activeKanbanCardId)
  const activeProject = useAppStore((s) => s.activeProject)
  const kanbanCollapsed = useAppStore((s) => s.kanbanCollapsed)
  const addKanbanColumn = useAppStore((s) => s.addKanbanColumn)
  const updateKanbanColumn = useAppStore((s) => s.updateKanbanColumn)
  const moveKanbanColumn = useAppStore((s) => s.moveKanbanColumn)
  const deleteKanbanColumn = useAppStore((s) => s.deleteKanbanColumn)
  const moveKanbanCard = useAppStore((s) => s.moveKanbanCard)
  const deleteKanbanCard = useAppStore((s) => s.deleteKanbanCard)
  const setKanbanListView = useAppStore((s) => s.setKanbanListView)
  const archiveKanbanCard = useAppStore((s) => s.archiveKanbanCard)
  const archiveKanbanColumn = useAppStore((s) => s.archiveKanbanColumn)
  const restoreKanbanCards = useAppStore((s) => s.restoreKanbanCards)
  const deleteArchivedKanbanCards = useAppStore((s) => s.deleteArchivedKanbanCards)
  const clearKanbanArchive = useAppStore((s) => s.clearKanbanArchive)
  const setActiveKanbanCard = useAppStore((s) => s.setActiveKanbanCard)
  const openKanbanEditor = useAppStore((s) => s.openKanbanEditor)
  const openKanbanViewer = useAppStore((s) => s.openKanbanViewer)
  const openKanbanCreate = useAppStore((s) => s.openKanbanCreate)
  const toggleKanbanColumn = useAppStore((s) => s.toggleKanbanColumn)

  const [menu, setMenu] = useState<MenuState | null>(null)
  const [editColumn, setEditColumn] = useState<{
    id: string
    title: string
    color: string | null
    highlightOverdue: boolean
  } | null>(null)
  const [editColumnError, setEditColumnError] = useState<string | null>(null)
  const [addColumnOpen, setAddColumnOpen] = useState(false)
  const [newColumnTitle, setNewColumnTitle] = useState('')
  const [newColumnColor, setNewColumnColor] = useState<string | null>(null)
  const [newColumnHighlightOverdue, setNewColumnHighlightOverdue] = useState(true)
  const [columnError, setColumnError] = useState<string | null>(null)
  const [deleteColumn, setDeleteColumn] = useState<{
    id: string
    title: string
    cardCount: number
  } | null>(null)
  const [deleteColumnMode, setDeleteColumnMode] = useState<'move' | 'delete'>('move')
  const [deleteCard, setDeleteCard] = useState<KanbanCard | null>(null)
  const [deleteArchived, setDeleteArchived] = useState<{
    ids: string[]
    clearAll: boolean
  } | null>(null)
  const [removingIds, setRemovingIds] = useState<Set<string>>(new Set())
  const [dragColId, setDragColId] = useState<string | null>(null)
  const [overColId, setOverColId] = useState<string | null>(null)
  const [archiveSelection, setArchiveSelection] = useState<{
    project: string | null
    view: 'active' | 'archived'
    archive: KanbanArchive | null
    ids: Set<string>
  }>({ project: null, view: 'active', archive: null, ids: new Set() })
  const archivedAnchorRef = useRef<{
    project: string | null
    view: 'active' | 'archived'
    archive: KanbanArchive | null
    id: string | null
  }>({ project: null, view: 'active', archive: null, id: null })
  const suppressArchivedClickRef = useRef(false)
  const dragSelectRef = useRef<{
    startId: string
    startX: number
    startY: number
    base: Set<string>
    additive: boolean
    active: boolean
  } | null>(null)
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const listRef = useRef<HTMLDivElement>(null)
  useFlip(rowRefs, listRef)

  const selectionMatches =
    archiveSelection.project === activeProject &&
    archiveSelection.view === kanbanListView &&
    archiveSelection.archive === kanbanArchive
  const selectedArchivedIds = selectionMatches ? archiveSelection.ids : new Set<string>()

  if (!kanban) return <div className="kanban-panel" />

  function openMenu(kind: 'card' | 'column' | 'archived', id: string, e: React.MouseEvent): void {
    e.preventDefault()
    e.stopPropagation()
    setMenu({ kind, id, x: e.clientX, y: e.clientY })
  }

  function setArchiveSelected(updater: Set<string> | ((prev: Set<string>) => Set<string>)): void {
    setArchiveSelection((prev) => {
      const base =
        prev.project === activeProject &&
        prev.view === kanbanListView &&
        prev.archive === kanbanArchive
          ? prev.ids
          : new Set<string>()
      const ids = typeof updater === 'function' ? updater(base) : updater
      return { project: activeProject, view: kanbanListView, archive: kanbanArchive, ids }
    })
  }

  function getArchivedAnchor(): string | null {
    const anchor = archivedAnchorRef.current
    if (
      anchor.project !== activeProject ||
      anchor.view !== kanbanListView ||
      anchor.archive !== kanbanArchive
    ) {
      return null
    }
    return anchor.id
  }

  function setArchivedAnchor(id: string | null): void {
    archivedAnchorRef.current = {
      project: activeProject,
      view: kanbanListView,
      archive: kanbanArchive,
      id
    }
  }

  function openArchivedMenu(cardId: string, e: React.MouseEvent): void {
    e.preventDefault()
    e.stopPropagation()
    if (!selectedArchivedIds.has(cardId)) {
      setArchiveSelected(new Set([cardId]))
      setArchivedAnchor(cardId)
    }
    setMenu({ kind: 'archived', id: cardId, x: e.clientX, y: e.clientY })
  }

  function clearArchivedSelection(ids?: string[]): void {
    if (!ids) {
      setArchiveSelected(new Set())
      setArchivedAnchor(null)
      return
    }
    const remove = new Set(ids)
    setArchiveSelected((prev) => {
      let changed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (remove.has(id)) changed = true
        else next.add(id)
      }
      return changed ? next : prev
    })
    const anchor = getArchivedAnchor()
    if (anchor && remove.has(anchor)) setArchivedAnchor(null)
  }

  function handleArchivedRowClick(e: React.MouseEvent, cardId: string): void {
    if (suppressArchivedClickRef.current) return
    if (e.shiftKey) {
      const anchor = getArchivedAnchor()
      const order = kanbanArchive?.cards.map((c) => c.id) ?? []
      const anchorIndex = anchor ? order.indexOf(anchor) : -1
      const targetIndex = order.indexOf(cardId)
      if (anchorIndex !== -1 && targetIndex !== -1) {
        const lo = Math.min(anchorIndex, targetIndex)
        const hi = Math.max(anchorIndex, targetIndex)
        setArchiveSelected(new Set(order.slice(lo, hi + 1)))
        return
      }
      setArchiveSelected(new Set([cardId]))
      setArchivedAnchor(cardId)
      return
    }
    if (e.metaKey || e.ctrlKey) {
      setArchiveSelected((prev) => {
        const next = new Set(prev)
        if (next.has(cardId)) next.delete(cardId)
        else next.add(cardId)
        return next
      })
      setArchivedAnchor(cardId)
      return
    }
    setArchiveSelected(new Set([cardId]))
    setArchivedAnchor(cardId)
  }

  function handleArchivedRowDoubleClick(cardId: string): void {
    if (suppressArchivedClickRef.current) return
    setArchiveSelected(new Set([cardId]))
    setArchivedAnchor(cardId)
    openKanbanViewer(cardId)
  }

  function startArchivedDrag(e: React.PointerEvent, cardId: string): void {
    if (e.button !== 0 || !kanbanArchive) return
    const target = e.target as HTMLElement
    if (target.closest('button')) return
    const order = kanbanArchive.cards.map((c) => c.id)
    const additive = e.metaKey || e.ctrlKey
    const base = additive ? new Set(selectedArchivedIds) : new Set<string>()
    const state = {
      startId: cardId,
      startX: e.clientX,
      startY: e.clientY,
      base,
      additive,
      active: false
    }
    dragSelectRef.current = state
    const finish = (): void => {
      dragSelectRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
    const onMove = (ev: PointerEvent): void => {
      if (!dragSelectRef.current) return
      if (ev.buttons === 0) {
        if (state.active) {
          setTimeout(() => {
            suppressArchivedClickRef.current = false
          }, 0)
        }
        finish()
        return
      }
      if (!state.active) {
        if (Math.hypot(ev.clientX - state.startX, ev.clientY - state.startY) < 4) return
        state.active = true
      }
      const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null
      const overId = el?.closest<HTMLElement>('[data-archive-id]')?.dataset.archiveId
      if (!overId) return
      const startIndex = order.indexOf(state.startId)
      const overIndex = order.indexOf(overId)
      if (startIndex === -1 || overIndex === -1) return
      const lo = Math.min(startIndex, overIndex)
      const hi = Math.max(startIndex, overIndex)
      const range = order.slice(lo, hi + 1)
      if (state.additive) {
        const next = new Set(state.base)
        for (const id of range) next.add(id)
        setArchiveSelected(next)
      } else {
        setArchiveSelected(new Set(range))
      }
      suppressArchivedClickRef.current = true
      setArchivedAnchor(state.startId)
    }
    const onUp = (): void => {
      if (state.active) {
        setArchivedAnchor(state.startId)
        setTimeout(() => {
          suppressArchivedClickRef.current = false
        }, 0)
      }
      finish()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  async function applyRestoreArchived(ids: string[]): Promise<void> {
    if (ids.length === 0) return
    await restoreKanbanCards(ids)
    clearArchivedSelection(ids)
  }

  async function applyDeleteArchived(ids: string[]): Promise<void> {
    if (ids.length === 0) return
    await deleteArchivedKanbanCards(ids)
    clearArchivedSelection(ids)
  }

  async function applyClearArchive(): Promise<void> {
    await clearKanbanArchive()
    clearArchivedSelection()
  }

  function applyEditColumn(): void {
    if (!kanban || !editColumn) return
    const trimmed = editColumn.title.trim()
    const slug = slugify(trimmed)
    if (!slug) {
      setEditColumnError('Enter a column name')
      return
    }
    if (kanban.columns.some((c) => c.id === slug && c.id !== editColumn.id)) {
      setEditColumnError(`A column named "${trimmed}" already exists`)
      return
    }
    void updateKanbanColumn(editColumn.id, {
      title: trimmed,
      color: editColumn.color,
      highlightOverdue: editColumn.highlightOverdue
    })
    setEditColumn(null)
    setEditColumnError(null)
  }

  function applyAddColumn(): void {
    if (!kanban) return
    const trimmed = newColumnTitle.trim()
    const slug = slugify(trimmed)
    if (!slug) {
      setColumnError('Enter a column name')
      return
    }
    if (kanban.columns.some((c) => c.id === slug)) {
      setColumnError(`A column named "${trimmed}" already exists`)
      return
    }
    void addKanbanColumn({
      title: trimmed,
      color: newColumnColor,
      highlightOverdue: newColumnHighlightOverdue
    })
    setAddColumnOpen(false)
    setNewColumnTitle('')
    setNewColumnColor(null)
    setNewColumnHighlightOverdue(true)
    setColumnError(null)
  }

  function applyDeleteColumn(): void {
    if (!kanban || !deleteColumn) return
    if (kanban.columns.length <= 4) return
    const target = kanban.columns.find((c) => c.id !== deleteColumn.id)
    if (!target) return
    void deleteKanbanColumn(deleteColumn.id, {
      mode: deleteColumnMode,
      targetColumnId: target.id
    })
    setDeleteColumn(null)
  }

  function applyDeleteCard(id: string): void {
    setDeleteCard(null)
    setRemovingIds((prev) => new Set(prev).add(id))
    setTimeout(() => {
      setRemovingIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
      void deleteKanbanCard(id)
    }, 200)
  }

  function applyMoveCard(cardId: string, columnId: string): void {
    if (!kanban) return
    const card = kanban.cards.find((c) => c.id === cardId)
    if (!card || card.columnId === columnId) return
    void moveKanbanCard(cardId, columnId)
    setMenu(null)
  }

  function moveColumn(colId: string, overColId: string): void {
    if (!kanban || colId === overColId) return
    const from = kanban.columns.findIndex((c) => c.id === colId)
    const over = kanban.columns.findIndex((c) => c.id === overColId)
    if (from === -1 || over === -1) return
    void moveKanbanColumn(colId, from < over ? over - 1 : over)
  }

  const menuCard = menu?.kind === 'card' ? kanban.cards.find((c) => c.id === menu.id) : null
  const menuArchivedCard =
    menu?.kind === 'archived' ? (kanbanArchive?.cards.find((c) => c.id === menu.id) ?? null) : null
  const menuColumn = menu?.kind === 'column' ? kanban.columns.find((c) => c.id === menu.id) : null
  const selectedArchivedOrder = kanbanArchive
    ? kanbanArchive.cards.filter((c) => selectedArchivedIds.has(c.id)).map((c) => c.id)
    : []
  const menuArchivedIds =
    menu?.kind === 'archived'
      ? selectedArchivedIds.has(menu.id)
        ? selectedArchivedOrder
        : [menu.id]
      : []
  const deleteArchivedCards =
    deleteArchived && kanbanArchive
      ? deleteArchived.ids
          .map((id) => kanbanArchive.cards.find((c) => c.id === id))
          .filter((c): c is KanbanCard => !!c)
      : []
  const archivedCardCount = kanbanArchive?.cards.length ?? 0
  const deleteColumnTarget = deleteColumn
    ? kanban.columns.find((c) => c.id !== deleteColumn.id)
    : null

  return (
    <div className="kanban-panel">
      <div className="list-header">
        <span>Kanban</span>
        {kanbanListView === 'active' ? (
          <button
            className="icon-btn small"
            title="Add column"
            onClick={() => {
              setAddColumnOpen(true)
              setNewColumnTitle('')
              setNewColumnColor(null)
              setNewColumnHighlightOverdue(true)
              setColumnError(null)
            }}
          >
            <MdiIcon path={mdiPlus} size={16} />
          </button>
        ) : (
          <div className="kanban-header-actions">
            <button
              className="icon-btn small"
              disabled={selectedArchivedOrder.length === 0}
              title={
                selectedArchivedOrder.length > 0
                  ? `Restore ${selectedArchivedOrder.length} selected card${
                      selectedArchivedOrder.length === 1 ? '' : 's'
                    }`
                  : 'Select archived cards to restore'
              }
              onClick={() => void applyRestoreArchived(selectedArchivedOrder)}
            >
              <MdiIcon path={mdiArchiveArrowUpOutline} size={16} />
            </button>
            <button
              className="icon-btn small danger"
              disabled={selectedArchivedOrder.length === 0}
              title={
                selectedArchivedOrder.length > 0
                  ? `Delete ${selectedArchivedOrder.length} selected card${
                      selectedArchivedOrder.length === 1 ? '' : 's'
                    }`
                  : 'Select archived cards to delete'
              }
              onClick={() => {
                if (selectedArchivedOrder.length > 0) {
                  setDeleteArchived({ ids: selectedArchivedOrder, clearAll: false })
                }
              }}
            >
              <MdiIcon path={mdiTrashCanOutline} size={16} />
            </button>
            <button
              className="icon-btn small danger"
              disabled={archivedCardCount === 0}
              title={
                archivedCardCount > 0
                  ? `Delete all ${archivedCardCount} archived card${
                      archivedCardCount === 1 ? '' : 's'
                    }`
                  : 'Archive is empty'
              }
              onClick={() => {
                const ids = kanbanArchive?.cards.map((c) => c.id) ?? []
                if (ids.length > 0) setDeleteArchived({ ids, clearAll: true })
              }}
            >
              <MdiIcon path={mdiDeleteSweepOutline} size={16} />
            </button>
          </div>
        )}
      </div>
      <div className="kanban-view-toggle view-toggle">
        <button
          type="button"
          className={`view-btn${kanbanListView === 'active' ? ' active' : ''}`}
          onClick={() => {
            if (kanbanListView !== 'active') clearArchivedSelection()
            setKanbanListView('active')
          }}
        >
          Active
        </button>
        <button
          type="button"
          className={`view-btn${kanbanListView === 'archived' ? ' active' : ''}`}
          onClick={() => {
            if (kanbanListView !== 'archived') clearArchivedSelection()
            setKanbanListView('archived')
          }}
        >
          Archived
        </button>
      </div>
      {kanbanListView === 'archived' ? (
        <div
          className="list-scroll kanban-panel-scroll"
          onClick={(e) => {
            if (suppressArchivedClickRef.current) return
            if (e.target === e.currentTarget) clearArchivedSelection()
          }}
        >
          {!kanbanArchive || kanbanArchive.cards.length === 0 ? (
            <div className="list-empty">No archived cards</div>
          ) : (
            kanbanArchive.cards.map((card) => {
              const selected = selectedArchivedIds.has(card.id)
              return (
                <div
                  key={card.id}
                  data-archive-id={card.id}
                  className={`kanban-card-row kanban-archived-row${selected ? ' selected' : ''}`}
                  title={card.title}
                  onClick={(e) => handleArchivedRowClick(e, card.id)}
                  onDoubleClick={() => handleArchivedRowDoubleClick(card.id)}
                  onPointerDown={(e) => startArchivedDrag(e, card.id)}
                  onContextMenu={(e) => openArchivedMenu(card.id, e)}
                >
                  <span className="kanban-card-row-title">{card.title}</span>
                </div>
              )
            })
          )}
        </div>
      ) : (
        <div className="list-scroll kanban-panel-scroll" ref={listRef}>
          {kanban.columns.length === 0 && <div className="list-empty">No columns yet</div>}
          {kanban.columns.map((col) => {
            const cards = kanban.cards.filter((c) => c.columnId === col.id)
            const collapsed = !!kanbanCollapsed[col.id]
            return (
              <div
                key={col.id}
                className={`kanban-col-section${dragColId ? ' dragging' : ''}${
                  overColId === col.id && dragColId !== col.id ? ' drag-over' : ''
                }`}
                onDragOver={(e) => {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  if (dragColId && dragColId !== col.id) setOverColId(col.id)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  moveColumn(dragColId ?? '', col.id)
                  setOverColId(null)
                }}
              >
                <div
                  className="kanban-col-header"
                  onClick={() => toggleKanbanColumn(col.id)}
                  onContextMenu={(e) => openMenu('column', col.id, e)}
                >
                  <MdiIcon
                    path={collapsed ? mdiChevronRight : mdiChevronDown}
                    size={16}
                    className="kanban-col-chevron"
                  />
                  {col.color && (
                    <span className="kanban-col-swatch" style={{ background: col.color }} />
                  )}
                  <span className="kanban-col-title" title={col.title}>
                    {col.title}
                  </span>
                  <span className="kanban-col-count">{cards.length}</span>
                  <span
                    className="kanban-col-grip"
                    title="Drag to reorder column"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move'
                      setDragColId(col.id)
                    }}
                    onDragEnd={() => {
                      setDragColId(null)
                      setOverColId(null)
                    }}
                  >
                    <MdiIcon path={mdiDrag} size={16} />
                  </span>
                </div>
                {!collapsed &&
                  cards.map((card) => (
                    <div
                      key={card.id}
                      ref={(el) => {
                        if (el) rowRefs.current.set(card.id, el)
                        else rowRefs.current.delete(card.id)
                      }}
                      className={`kanban-card-row${card.id === activeCardId ? ' active' : ''}${
                        removingIds.has(card.id) ? ' removing' : ''
                      }`}
                      title={card.title}
                      onClick={() => setActiveKanbanCard(card.id)}
                      onDoubleClick={() => openKanbanEditor(card.id)}
                      onContextMenu={(e) => openMenu('card', card.id, e)}
                    >
                      {card.priority && (
                        <span
                          className={`kanban-priority kanban-priority-${card.priority}`}
                          title={`Priority: ${card.priority}`}
                        >
                          <MdiIcon path={PRIORITY_ICONS[card.priority]} size={16} />
                        </span>
                      )}
                      <span className="kanban-card-row-title">{card.title}</span>
                      {card.dueDate && (
                        <span
                          className={`kanban-due${
                            col.highlightOverdue && isOverdue(card.dueDate) ? ' overdue' : ''
                          }`}
                          title={card.dueDate}
                        >
                          {formatDueDate(card.dueDate)}
                        </span>
                      )}
                    </div>
                  ))}
              </div>
            )
          })}
        </div>
      )}

      {menu && (
        <>
          <div className="menu-overlay" onClick={() => setMenu(null)} />
          <div
            className="note-menu"
            style={{ left: menu.x, top: menu.y }}
            onClick={(e) => e.stopPropagation()}
          >
            {menuCard && (
              <>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    setActiveKanbanCard(menuCard.id)
                    setMenu(null)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiTarget} size={16} />
                  </span>
                  Jump to card
                </button>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    openKanbanEditor(menuCard.id)
                    setMenu(null)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiPencilOutline} size={16} />
                  </span>
                  Edit
                </button>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    void archiveKanbanCard(menuCard.id)
                    setMenu(null)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiArchiveArrowDownOutline} size={16} />
                  </span>
                  Archive
                </button>
                <button
                  className="note-menu-item danger"
                  onClick={() => {
                    setDeleteCard(menuCard)
                    setMenu(null)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiTrashCanOutline} size={16} />
                  </span>
                  Delete
                </button>
                <div className="note-menu-sep" />
                <div className="note-menu-label">Move to</div>
                {kanban.columns
                  .filter((c) => c.id !== menuCard.columnId)
                  .map((c) => (
                    <button
                      key={c.id}
                      className="note-menu-item sub"
                      onClick={() => applyMoveCard(menuCard.id, c.id)}
                    >
                      {c.title}
                    </button>
                  ))}
              </>
            )}
            {menuArchivedCard && (
              <>
                <button
                  className="note-menu-item"
                  disabled={menuArchivedIds.length !== 1}
                  title={menuArchivedIds.length !== 1 ? 'Select a single card to view' : undefined}
                  onClick={() => {
                    openKanbanViewer(menuArchivedCard.id)
                    setMenu(null)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiEyeOutline} size={16} />
                  </span>
                  View
                </button>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    setMenu(null)
                    void applyRestoreArchived(menuArchivedIds)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiArchiveArrowUpOutline} size={16} />
                  </span>
                  {menuArchivedIds.length > 1
                    ? `Restore ${menuArchivedIds.length} cards`
                    : 'Restore'}
                </button>
                <button
                  className="note-menu-item danger"
                  onClick={() => {
                    setDeleteArchived({ ids: menuArchivedIds, clearAll: false })
                    setMenu(null)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiTrashCanOutline} size={16} />
                  </span>
                  {menuArchivedIds.length > 1 ? `Delete ${menuArchivedIds.length} cards` : 'Delete'}
                </button>
              </>
            )}
            {menuColumn && (
              <>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    openKanbanCreate(menuColumn.id)
                    setMenu(null)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiPlus} size={16} />
                  </span>
                  Add card
                </button>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    setEditColumn({
                      id: menuColumn.id,
                      title: menuColumn.title,
                      color: menuColumn.color,
                      highlightOverdue: menuColumn.highlightOverdue
                    })
                    setEditColumnError(null)
                    setMenu(null)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiPencilOutline} size={16} />
                  </span>
                  Edit column
                </button>
                <button
                  className="note-menu-item"
                  disabled={kanban.cards.every((c) => c.columnId !== menuColumn.id)}
                  onClick={() => {
                    void archiveKanbanColumn(menuColumn.id)
                    setMenu(null)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiArchiveArrowDownOutline} size={16} />
                  </span>
                  Move all to archived
                </button>
                <button
                  className="note-menu-item danger"
                  disabled={kanban.columns.length <= 4}
                  title={
                    kanban.columns.length <= 4 ? 'A board needs at least four columns' : undefined
                  }
                  onClick={() => {
                    const cardCount = kanban.cards.filter(
                      (c) => c.columnId === menuColumn.id
                    ).length
                    setDeleteColumn({ id: menuColumn.id, title: menuColumn.title, cardCount })
                    setDeleteColumnMode('move')
                    setMenu(null)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiTrashCanOutline} size={16} />
                  </span>
                  Delete column
                </button>
              </>
            )}
          </div>
        </>
      )}

      {editColumn && (
        <Modal title="Edit column" onClose={() => setEditColumn(null)}>
          <TextField
            value={editColumn.title}
            onChange={(v) => setEditColumn({ ...editColumn, title: v })}
            onEnter={applyEditColumn}
            placeholder="Column name"
            autoFocus
          />
          <div className="kanban-color-picker">
            <button
              type="button"
              className={`kanban-color-swatch none${editColumn.color === null ? ' selected' : ''}`}
              title="No color"
              onClick={() => setEditColumn({ ...editColumn, color: null })}
            />
            {KANBAN_COLUMN_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`kanban-color-swatch${editColumn.color === c ? ' selected' : ''}`}
                style={{ background: c }}
                title={c}
                onClick={() => setEditColumn({ ...editColumn, color: c })}
              />
            ))}
          </div>
          <label className="kanban-col-option">
            <input
              type="checkbox"
              checked={editColumn.highlightOverdue}
              onChange={(e) => setEditColumn({ ...editColumn, highlightOverdue: e.target.checked })}
            />
            Highlight overdue cards
          </label>
          {editColumnError && <p className="form-error">{editColumnError}</p>}
          <div className="modal-actions">
            <button className="btn" onClick={() => setEditColumn(null)}>
              Cancel
            </button>
            <button className="btn primary" onClick={applyEditColumn}>
              Save
            </button>
          </div>
        </Modal>
      )}

      {addColumnOpen && (
        <Modal title="Add column" onClose={() => setAddColumnOpen(false)}>
          <TextField
            value={newColumnTitle}
            onChange={setNewColumnTitle}
            onEnter={applyAddColumn}
            placeholder="Column name"
            autoFocus
          />
          <div className="kanban-color-picker">
            <button
              type="button"
              className={`kanban-color-swatch none${newColumnColor === null ? ' selected' : ''}`}
              title="No color"
              onClick={() => setNewColumnColor(null)}
            />
            {KANBAN_COLUMN_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`kanban-color-swatch${newColumnColor === c ? ' selected' : ''}`}
                style={{ background: c }}
                title={c}
                onClick={() => setNewColumnColor(c)}
              />
            ))}
          </div>
          <label className="kanban-col-option">
            <input
              type="checkbox"
              checked={newColumnHighlightOverdue}
              onChange={(e) => setNewColumnHighlightOverdue(e.target.checked)}
            />
            Highlight overdue cards
          </label>
          {columnError && <p className="form-error">{columnError}</p>}
          <div className="modal-actions">
            <button className="btn" onClick={() => setAddColumnOpen(false)}>
              Cancel
            </button>
            <button className="btn primary" onClick={applyAddColumn}>
              Add
            </button>
          </div>
        </Modal>
      )}

      {deleteColumn && (
        <Modal title="Delete column" onClose={() => setDeleteColumn(null)}>
          <p>
            Delete column “{deleteColumn.title}”
            {deleteColumn.cardCount > 0
              ? ` and its ${deleteColumn.cardCount} card${deleteColumn.cardCount === 1 ? '' : 's'}`
              : ''}
            ?
          </p>
          {deleteColumn.cardCount > 0 && (
            <div className="kanban-delete-options">
              <label>
                <input
                  type="radio"
                  name="kanban-delete-mode"
                  checked={deleteColumnMode === 'move'}
                  onChange={() => setDeleteColumnMode('move')}
                />
                Move cards to {deleteColumnTarget?.title ?? 'the first column'}
              </label>
              <label>
                <input
                  type="radio"
                  name="kanban-delete-mode"
                  checked={deleteColumnMode === 'delete'}
                  onChange={() => setDeleteColumnMode('delete')}
                />
                Delete cards
              </label>
            </div>
          )}
          <div className="modal-actions">
            <button className="btn" onClick={() => setDeleteColumn(null)}>
              Cancel
            </button>
            <button className="btn danger" onClick={applyDeleteColumn}>
              Delete
            </button>
          </div>
        </Modal>
      )}

      {deleteCard && (
        <Modal title="Delete card" onClose={() => setDeleteCard(null)}>
          <p>Delete card “{deleteCard.title}”? This cannot be undone.</p>
          <div className="modal-actions">
            <button className="btn" onClick={() => setDeleteCard(null)}>
              Cancel
            </button>
            <button className="btn danger" onClick={() => applyDeleteCard(deleteCard.id)}>
              Delete
            </button>
          </div>
        </Modal>
      )}

      {deleteArchived && (
        <Modal
          title={
            deleteArchived.clearAll
              ? 'Clear archive'
              : deleteArchived.ids.length > 1
                ? 'Delete archived cards'
                : 'Delete archived card'
          }
          onClose={() => setDeleteArchived(null)}
        >
          {deleteArchived.clearAll ? (
            <p>
              Delete all {deleteArchived.ids.length} archived card
              {deleteArchived.ids.length === 1 ? '' : 's'}? This cannot be undone.
            </p>
          ) : deleteArchived.ids.length === 1 ? (
            <p>
              Delete archived card “{deleteArchivedCards[0]?.title ?? ''}”? This cannot be undone.
            </p>
          ) : (
            <p>Delete {deleteArchived.ids.length} archived cards? This cannot be undone.</p>
          )}
          <div className="modal-actions">
            <button className="btn" onClick={() => setDeleteArchived(null)}>
              Cancel
            </button>
            <button
              className="btn danger"
              onClick={() => {
                const target = deleteArchived
                setDeleteArchived(null)
                if (target.clearAll) void applyClearArchive()
                else void applyDeleteArchived(target.ids)
              }}
            >
              Delete
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
