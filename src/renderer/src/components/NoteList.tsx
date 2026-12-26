import { useEffect, useMemo, useRef, useState } from 'react'
import {
  mdiArrowDown,
  mdiArrowUp,
  mdiCheck,
  mdiChevronDown,
  mdiChevronRight,
  mdiDotsVertical,
  mdiFileExportOutline,
  mdiFolderMoveOutline,
  mdiFolderOpenOutline,
  mdiFolderOutline,
  mdiFolderPlusOutline,
  mdiPencil,
  mdiPin,
  mdiPinOff,
  mdiPlus,
  mdiSort,
  mdiTrashCanOutline
} from '@mdi/js'
import type { NoteMeta, NoteMoveAnalysis } from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { Modal, ConfirmModal, TextField } from './Modal'
import { MdiIcon } from './MdiIcon'
import { exportIcon, exportLabel, isWebUi, revealIcon, revealLabel } from '../uiMode'
import { friendlyError } from '../errors'

const SORT_MENU_W = 200
const SORT_MENU_H = 220
const CONTEXT_MENU_W = 210
const CONTEXT_MENU_H = 380
const MENU_MARGIN = 8
const DRAG_MIME = 'application/x-ptnotes-note'

function formatDate(ms: number): string {
  if (!ms) return ''
  const d = new Date(ms)
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function folderLabel(path: string): string {
  return path ? path : 'Notes root'
}

function folderDepth(path: string): number {
  return path ? path.split('/').length : 0
}

function compareNotes(
  a: NoteMeta,
  b: NoteMeta,
  sortKey: 'name' | 'created' | 'modified',
  dirMul: number,
  pinnedFirst: boolean
): number {
  if (pinnedFirst && a.starred !== b.starred) return a.starred ? -1 : 1
  if (sortKey === 'name') return a.name.localeCompare(b.name) * dirMul
  if (sortKey === 'created') return (a.createdAt - b.createdAt) * dirMul
  return (a.updatedAt - b.updatedAt) * dirMul
}

interface MoveFlowState {
  noteId: string
  noteName: string
  fromFolder: string
  toFolder: string
  analysis: NoteMoveAnalysis
  moving: boolean
  error: string | null
}

interface FolderPromptState {
  mode: 'create' | 'rename'
  parent: string
  folder?: string
}

export function NoteList(): React.JSX.Element {
  const notes = useAppStore((s) => s.notes)
  const folders = useAppStore((s) => s.folders)
  const activeProject = useAppStore((s) => s.activeProject)
  const activeNoteId = useAppStore((s) => s.activeNoteId)
  const notesSort = useAppStore((s) => s.notesSort)
  const notesSortDir = useAppStore((s) => s.notesSortDir)
  const noteCollapsed = useAppStore((s) => s.noteCollapsed)
  const selectNote = useAppStore((s) => s.selectNote)
  const renameNote = useAppStore((s) => s.renameNote)
  const deleteNote = useAppStore((s) => s.deleteNote)
  const setNotesSort = useAppStore((s) => s.setNotesSort)
  const toggleNotesSortDir = useAppStore((s) => s.toggleNotesSortDir)
  const toggleNoteStarred = useAppStore((s) => s.toggleNoteStarred)
  const openNoteCreate = useAppStore((s) => s.openNoteCreate)
  const createNoteFolder = useAppStore((s) => s.createNoteFolder)
  const renameNoteFolder = useAppStore((s) => s.renameNoteFolder)
  const deleteNoteFolder = useAppStore((s) => s.deleteNoteFolder)
  const toggleNoteFolder = useAppStore((s) => s.toggleNoteFolder)
  const expandNoteFolders = useAppStore((s) => s.expandNoteFolders)
  const moveNote = useAppStore((s) => s.moveNote)

  const [renaming, setRenaming] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [filter, setFilter] = useState('')
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [menuMode, setMenuMode] = useState<'note' | 'move'>('note')
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null)
  const [folderMenuFor, setFolderMenuFor] = useState<string | null>(null)
  const [folderMenuPos, setFolderMenuPos] = useState<{ x: number; y: number } | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<string | null>(null)
  const [sortMenuOpen, setSortMenuOpen] = useState(false)
  const [sortMenuPos, setSortMenuPos] = useState<{ x: number; y: number } | null>(null)
  const [folderPrompt, setFolderPrompt] = useState<FolderPromptState | null>(null)
  const [folderName, setFolderName] = useState('')
  const [dragNoteId, setDragNoteId] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState<string | null>(null)
  const [moveFlow, setMoveFlow] = useState<MoveFlowState | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const folderMenuRef = useRef<HTMLDivElement>(null)
  const sortMenuRef = useRef<HTMLDivElement>(null)
  const sortBtnRef = useRef<HTMLButtonElement>(null)
  const listScrollRef = useRef<HTMLDivElement>(null)

  const activeNote = notes.find((n) => n.id === activeNoteId) ?? null

  useEffect(() => {
    if (!sortMenuOpen) return
    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        setSortMenuOpen(false)
        setSortMenuPos(null)
        sortBtnRef.current?.focus()
      }
    }
    function close(): void {
      setSortMenuOpen(false)
      setSortMenuPos(null)
    }
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [sortMenuOpen])

  // Auto-expand the ancestors of the active note when it changes.
  useEffect(() => {
    if (!activeNote?.folder) return
    const parts = activeNote.folder.split('/')
    const paths: string[] = []
    for (let i = 1; i <= parts.length; i++) paths.push(parts.slice(0, i).join('/'))
    expandNoteFolders(paths)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeNoteId, activeNote?.folder])

  // Reveal the active note's row in the tree (after its folder ancestors expand).
  useEffect(() => {
    if (!activeNoteId) return
    const frame = window.requestAnimationFrame(() => {
      const root = listScrollRef.current
      if (!root) return
      const row = root.querySelector<HTMLElement>(
        `.note-item[data-note-id="${CSS.escape(activeNoteId)}"]`
      )
      row?.scrollIntoView({ block: 'nearest' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [activeNoteId, activeNote?.folder, noteCollapsed])

  useEffect(() => {
    if (!menuFor && !folderMenuFor) return
    function onClick(e: MouseEvent): void {
      const target = e.target as Node
      const inNote = menuRef.current?.contains(target) ?? false
      const inFolder = folderMenuRef.current?.contains(target) ?? false
      if (!inNote && !inFolder) {
        setMenuFor(null)
        setFolderMenuFor(null)
        setMenuMode('note')
      }
    }
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        setMenuFor(null)
        setFolderMenuFor(null)
        setMenuMode('note')
      }
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuFor, folderMenuFor])

  useEffect(() => {
    if (!sortMenuOpen) return
    function onClick(e: MouseEvent): void {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node))
        setSortMenuOpen(false)
    }
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') setSortMenuOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [sortMenuOpen])

  const dirMul = notesSortDir === 'asc' ? 1 : -1
  const q = filter.trim().toLowerCase()

  const visibleNotes = useMemo(() => {
    if (!q) return notes
    return notes.filter(
      (note) => note.name.toLowerCase().includes(q) || note.folder.toLowerCase().includes(q)
    )
  }, [notes, q])

  const pinnedNotes = useMemo(
    () =>
      visibleNotes
        .filter((n) => n.starred)
        .sort((a, b) => compareNotes(a, b, notesSort, dirMul, false)),
    [visibleNotes, notesSort, dirMul]
  )

  const notesByFolder = useMemo(() => {
    const map = new Map<string, NoteMeta[]>()
    for (const note of visibleNotes) {
      const arr = map.get(note.folder) ?? []
      arr.push(note)
      map.set(note.folder, arr)
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => compareNotes(a, b, notesSort, dirMul, true))
    }
    return map
  }, [visibleNotes, notesSort, dirMul])

  const foldersByParent = useMemo(() => {
    const map = new Map<string, typeof folders>()
    for (const folder of folders) {
      const arr = map.get(folder.parent) ?? []
      arr.push(folder)
      map.set(folder.parent, arr)
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => a.name.localeCompare(b.name) * (notesSort === 'name' ? dirMul : 1))
    }
    return map
  }, [folders, notesSort, dirMul])

  const folderHasVisibleContent = useMemo(() => {
    const has = new Map<string, boolean>()
    const mark = (path: string): void => {
      let current = path
      while (current) {
        has.set(current, true)
        const at = current.lastIndexOf('/')
        current = at < 0 ? '' : current.slice(0, at)
      }
    }
    for (const note of visibleNotes) {
      if (note.folder) mark(note.folder)
    }
    if (q) {
      for (const folder of folders) {
        if (folder.path.toLowerCase().includes(q)) mark(folder.path)
      }
    }
    return has
  }, [visibleNotes, folders, q])

  const noteCountByFolder = useMemo(() => {
    const counts = new Map<string, number>()
    for (const note of notes) {
      let path = note.folder
      while (path) {
        counts.set(path, (counts.get(path) ?? 0) + 1)
        const at = path.lastIndexOf('/')
        path = at < 0 ? '' : path.slice(0, at)
      }
    }
    return counts
  }, [notes])

  const menuNote = menuFor ? (notes.find((n) => n.id === menuFor) ?? null) : null
  const folderToDelete = confirmDeleteFolder
  const folderDeleteCount = folderToDelete ? (noteCountByFolder.get(folderToDelete) ?? 0) : 0

  async function handleRename(): Promise<void> {
    const trimmed = name.trim()
    if (!trimmed || !renaming) return
    try {
      await renameNote(renaming, trimmed)
      setName('')
      setRenaming(null)
    } catch (err) {
      window.alert(friendlyError(err))
    }
  }

  async function handleDelete(id: string): Promise<void> {
    setMenuFor(null)
    setConfirmDeleteId(id)
  }

  async function doDelete(): Promise<void> {
    if (!confirmDeleteId) return
    await deleteNote(confirmDeleteId)
    setConfirmDeleteId(null)
  }

  async function doDeleteFolder(): Promise<void> {
    if (!confirmDeleteFolder) return
    const folder = confirmDeleteFolder
    setConfirmDeleteFolder(null)
    try {
      await deleteNoteFolder(folder)
    } catch (err) {
      window.alert(friendlyError(err))
    }
  }

  async function handleReveal(id: string): Promise<void> {
    setMenuFor(null)
    if (activeProject) {
      await window.ptnotes.notes.reveal(activeProject, id)
    }
  }

  async function handleExport(id: string): Promise<void> {
    setMenuFor(null)
    if (!activeProject) return
    try {
      const result = await window.ptnotes.notes.export(activeProject, id)
      if (!result.ok && !result.canceled) window.alert(friendlyError(result.error))
    } catch (err) {
      window.alert(friendlyError(err))
    }
  }

  function openMenu(e: React.MouseEvent, id: string): void {
    if (e.type === 'contextmenu') e.preventDefault()
    e.stopPropagation()
    setFolderMenuFor(null)
    if (menuFor === id && e.type !== 'contextmenu') {
      setMenuFor(null)
      return
    }
    let menuX: number
    let menuY: number
    if (e.type === 'contextmenu') {
      menuX = Math.min(e.clientX, window.innerWidth - CONTEXT_MENU_W - MENU_MARGIN)
      menuY = Math.min(e.clientY, window.innerHeight - CONTEXT_MENU_H - MENU_MARGIN)
    } else {
      const t = e.currentTarget as HTMLElement | null
      if (!t) return
      const rect = t.getBoundingClientRect()
      menuX = Math.min(rect.right, window.innerWidth - CONTEXT_MENU_W - MENU_MARGIN)
      menuY = Math.min(rect.bottom, window.innerHeight - CONTEXT_MENU_H - MENU_MARGIN)
    }
    setMenuMode('note')
    setMenuPos({ x: Math.max(MENU_MARGIN, menuX), y: Math.max(MENU_MARGIN, menuY) })
    setMenuFor(id)
  }

  function openFolderMenu(e: React.MouseEvent, path: string): void {
    if (e.type === 'contextmenu') e.preventDefault()
    e.stopPropagation()
    setMenuFor(null)
    if (folderMenuFor === path && e.type !== 'contextmenu') {
      setFolderMenuFor(null)
      return
    }
    let menuX: number
    let menuY: number
    if (e.type === 'contextmenu') {
      menuX = Math.min(e.clientX, window.innerWidth - CONTEXT_MENU_W - MENU_MARGIN)
      menuY = Math.min(e.clientY, window.innerHeight - 260 - MENU_MARGIN)
    } else {
      const t = e.currentTarget as HTMLElement | null
      if (!t) return
      const rect = t.getBoundingClientRect()
      menuX = Math.min(rect.right, window.innerWidth - CONTEXT_MENU_W - MENU_MARGIN)
      menuY = Math.min(rect.bottom, window.innerHeight - 260 - MENU_MARGIN)
    }
    setFolderMenuPos({ x: Math.max(MENU_MARGIN, menuX), y: Math.max(MENU_MARGIN, menuY) })
    setFolderMenuFor(path)
  }

  function toggleSortMenu(e: React.MouseEvent): void {
    e.stopPropagation()
    if (sortMenuOpen) {
      setSortMenuOpen(false)
      setSortMenuPos(null)
      return
    }
    const t = e.currentTarget as HTMLElement | null
    if (!t) return
    const rect = t.getBoundingClientRect()
    const x = Math.min(rect.right, window.innerWidth - SORT_MENU_W - MENU_MARGIN)
    const y = Math.min(rect.bottom + 4, window.innerHeight - SORT_MENU_H - MENU_MARGIN)
    setSortMenuPos({ x: Math.max(MENU_MARGIN, x), y: Math.max(MENU_MARGIN, y) })
    setSortMenuOpen(true)
  }

  function startMove(note: NoteMeta, toFolder: string): void {
    setMenuFor(null)
    setMenuMode('note')
    if (note.folder === toFolder) return
    if (!activeProject) return
    void window.ptnotes.notes
      .analyzeMove(activeProject, note.id, toFolder)
      .then(async (analysis) => {
        if (analysis.imageLinks.length === 0) {
          try {
            await moveNote(note.id, toFolder, true)
          } catch (err) {
            window.alert(friendlyError(err))
          }
          return
        }
        setMoveFlow({
          noteId: note.id,
          noteName: note.name,
          fromFolder: note.folder,
          toFolder,
          analysis,
          moving: false,
          error: null
        })
      })
      .catch((err: unknown) => {
        window.alert(friendlyError(err))
      })
  }

  async function confirmMove(update: boolean): Promise<void> {
    if (!moveFlow) return
    setMoveFlow((prev) => (prev ? { ...prev, moving: true, error: null } : prev))
    try {
      await moveNote(moveFlow.noteId, moveFlow.toFolder, update)
      setMoveFlow(null)
    } catch (err) {
      setMoveFlow((prev) => (prev ? { ...prev, moving: false, error: friendlyError(err) } : prev))
    }
  }

  function openFolderPrompt(prompt: FolderPromptState): void {
    setFolderPrompt(prompt)
    setFolderName(
      prompt.mode === 'rename' && prompt.folder ? (prompt.folder.split('/').pop() ?? '') : ''
    )
    setFolderMenuFor(null)
  }

  async function submitFolderPrompt(): Promise<void> {
    const trimmed = folderName.trim()
    if (!folderPrompt || !trimmed) return
    try {
      if (folderPrompt.mode === 'create') {
        await createNoteFolder(folderPrompt.parent, trimmed)
        // Remember newly-created folder expanded.
        expandNoteFolders([folderPrompt.parent].filter(Boolean))
      } else if (folderPrompt.folder) {
        await renameNoteFolder(folderPrompt.folder, trimmed)
      }
      setFolderPrompt(null)
      setFolderName('')
    } catch (err) {
      window.alert(friendlyError(err))
    }
  }

  function handleDragStart(e: React.DragEvent, noteId: string): void {
    e.stopPropagation()
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData(DRAG_MIME, noteId)
    e.dataTransfer.setData('text/plain', noteId)
    setDragNoteId(noteId)
  }

  function hasDraggedNote(e: React.DragEvent): boolean {
    const types = Array.from(e.dataTransfer.types ?? [])
    return types.includes(DRAG_MIME) || !!dragNoteId
  }

  function readDraggedNoteId(e: React.DragEvent): string | null {
    const fromMime = e.dataTransfer.getData(DRAG_MIME)
    if (fromMime) return fromMime
    const fromText = e.dataTransfer.getData('text/plain')
    return fromText || dragNoteId
  }

  function handleDragEnd(): void {
    setDragNoteId(null)
    setDragOver(null)
  }

  function handleFolderDragOver(e: React.DragEvent, path: string): void {
    if (!hasDraggedNote(e)) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    if (dragOver !== path) setDragOver(path)
  }

  function handleFolderDrop(e: React.DragEvent, folder: string): void {
    if (!hasDraggedNote(e)) return
    e.preventDefault()
    e.stopPropagation()
    const id = readDraggedNoteId(e)
    setDragNoteId(null)
    setDragOver(null)
    if (!id) return
    const note = notes.find((n) => n.id === id)
    if (note) startMove(note, folder)
  }

  const sortLabel = notesSort === 'name' ? 'Name' : notesSort === 'created' ? 'Created' : 'Modified'
  const dateKey = notesSort === 'created' ? 'createdAt' : 'updatedAt'

  function renderNoteRow(note: NoteMeta, depth: number): React.JSX.Element {
    return (
      <div
        key={note.id}
        className={`note-item ${note.id === activeNoteId ? 'active' : ''} ${note.starred ? 'starred' : ''} ${dragNoteId === note.id ? 'dragging' : ''}`}
        data-note-id={note.id}
        style={{ paddingLeft: 6 + depth * 14 }}
        draggable
        onDragStart={(e) => handleDragStart(e, note.id)}
        onDragEnd={handleDragEnd}
        onClick={() => void selectNote(note.id)}
        onContextMenu={(e) => openMenu(e, note.id)}
      >
        <span className="note-item-title">{note.name}</span>
        <span className="note-item-actions">
          <span className="note-item-date">{formatDate(note[dateKey])}</span>
          {note.starred && (
            <button
              className="note-pin-icon"
              title="Unpin note"
              onClick={(e) => {
                e.stopPropagation()
                void toggleNoteStarred(note.id, false)
              }}
            >
              <MdiIcon path={mdiPin} size={14} />
            </button>
          )}
          <button
            className="icon-btn small note-menu-btn"
            title="More actions"
            onClick={(e) => openMenu(e, note.id)}
          >
            <MdiIcon path={mdiDotsVertical} size={16} />
          </button>
        </span>
      </div>
    )
  }

  function renderFolder(path: string, depth: number): React.JSX.Element[] {
    const out: React.JSX.Element[] = []
    const collapsed = q ? false : !!noteCollapsed[path]
    const folder = folders.find((f) => f.path === path)
    const folderName = folder?.name ?? path.split('/').pop() ?? path
    const childFolders = foldersByParent.get(path) ?? []
    const childNotes = notesByFolder.get(path) ?? []
    const visible = q ? !!folderHasVisibleContent.get(path) : true
    if (!visible) return out
    out.push(
      <div
        key={`folder:${path}`}
        className={`note-folder-row ${dragOver === path ? 'drag-over' : ''}`}
        style={{ paddingLeft: 6 + depth * 14 }}
        onClick={() => toggleNoteFolder(path)}
        onContextMenu={(e) => openFolderMenu(e, path)}
        onDragOver={(e) => handleFolderDragOver(e, path)}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setDragOver((prev) => (prev === path ? null : prev))
          }
        }}
        onDrop={(e) => handleFolderDrop(e, path)}
      >
        <span className="note-folder-chevron">
          <MdiIcon path={collapsed ? mdiChevronRight : mdiChevronDown} size={16} />
        </span>
        <span className="note-folder-icon">
          <MdiIcon path={collapsed ? mdiFolderOutline : mdiFolderOpenOutline} size={16} />
        </span>
        <span className="note-folder-name">{folderName}</span>
        <span className="note-folder-actions">
          <button
            className="icon-btn small note-menu-btn"
            title="Folder actions"
            onClick={(e) => openFolderMenu(e, path)}
          >
            <MdiIcon path={mdiDotsVertical} size={16} />
          </button>
        </span>
      </div>
    )
    if (!collapsed) {
      for (const child of childFolders) out.push(...renderFolder(child.path, depth + 1))
      for (const note of childNotes) out.push(renderNoteRow(note, depth + 1))
    }
    return out
  }

  const rootFolders = foldersByParent.get('') ?? []
  const rootNotes = notesByFolder.get('') ?? []
  const treeRows: React.JSX.Element[] = []
  for (const child of rootFolders) treeRows.push(...renderFolder(child.path, 0))
  for (const note of rootNotes) treeRows.push(renderNoteRow(note, 0))
  const emptyTree = treeRows.length === 0

  return (
    <div className="note-list">
      <div className="list-header">
        <div className="note-filter-wrap">
          <input
            type="text"
            className="note-filter"
            placeholder="Filter notes"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {filter && (
            <button
              className="note-filter-clear"
              title="Clear filter"
              onClick={() => setFilter('')}
            >
              ✕
            </button>
          )}
        </div>
        <div className="note-header-actions">
          <div style={{ position: 'relative' }}>
            <button
              ref={sortBtnRef}
              className="icon-btn refresh-btn"
              title={`Sort: ${sortLabel} · ${notesSortDir}`}
              aria-label={`Sort notes: ${sortLabel}, ${notesSortDir}`}
              aria-haspopup="menu"
              aria-expanded={sortMenuOpen}
              onClick={toggleSortMenu}
            >
              <MdiIcon path={mdiSort} size={16} />
            </button>
            {sortMenuOpen && sortMenuPos && (
              <>
                <div
                  className="menu-overlay"
                  onClick={() => {
                    setSortMenuOpen(false)
                    setSortMenuPos(null)
                  }}
                />
                <div
                  ref={sortMenuRef}
                  className="note-menu"
                  role="menu"
                  aria-label="Sort notes"
                  style={{ left: sortMenuPos.x, top: sortMenuPos.y, width: SORT_MENU_W }}
                  onClick={(e) => e.stopPropagation()}
                >
                  {(['modified', 'created', 'name'] as const).map((k) => {
                    const active = notesSort === k
                    const label =
                      k === 'modified' ? 'Modified' : k === 'created' ? 'Created' : 'Name'
                    return (
                      <button
                        key={k}
                        role="menuitemradio"
                        aria-checked={active}
                        className={`note-menu-item${active ? ' active' : ''}`}
                        onClick={() => {
                          setNotesSort(k)
                          setSortMenuOpen(false)
                          setSortMenuPos(null)
                          sortBtnRef.current?.focus()
                        }}
                      >
                        <span className="note-menu-icon">
                          {active ? (
                            <MdiIcon path={mdiCheck} size={16} />
                          ) : (
                            <span style={{ display: 'inline-block', width: 14 }} />
                          )}
                        </span>{' '}
                        {label}
                        {active && (
                          <span
                            style={{
                              marginLeft: 'auto',
                              paddingLeft: 8,
                              display: 'inline-flex'
                            }}
                          >
                            <MdiIcon
                              path={notesSortDir === 'asc' ? mdiArrowUp : mdiArrowDown}
                              size={16}
                              style={{ color: 'var(--text-dim)' }}
                            />
                          </span>
                        )}
                      </button>
                    )
                  })}
                  <div
                    role="separator"
                    style={{
                      height: 1,
                      background: 'var(--border)',
                      margin: '4px 8px'
                    }}
                  />
                  {(['asc', 'desc'] as const).map((d) => {
                    const active = notesSortDir === d
                    const label = d === 'asc' ? 'Ascending' : 'Descending'
                    return (
                      <button
                        key={d}
                        role="menuitemradio"
                        aria-checked={active}
                        className={`note-menu-item${active ? ' active' : ''}`}
                        onClick={() => {
                          if (notesSortDir !== d) toggleNotesSortDir()
                          setSortMenuOpen(false)
                          setSortMenuPos(null)
                          sortBtnRef.current?.focus()
                        }}
                      >
                        <span className="note-menu-icon">
                          {active ? (
                            <MdiIcon path={mdiCheck} size={16} />
                          ) : (
                            <span style={{ display: 'inline-block', width: 14 }} />
                          )}
                        </span>{' '}
                        {label}
                      </button>
                    )
                  })}
                </div>
              </>
            )}
          </div>
          <button
            className="icon-btn refresh-btn"
            title="New folder"
            aria-label="New folder"
            onClick={() => openFolderPrompt({ mode: 'create', parent: '' })}
          >
            <MdiIcon path={mdiFolderPlusOutline} size={16} />
          </button>
          <button
            className="icon-btn refresh-btn"
            title="New Note"
            aria-label="New Note"
            onClick={() => openNoteCreate(activeNote?.folder ?? '')}
          >
            <MdiIcon path={mdiPlus} size={16} />
          </button>
        </div>
      </div>

      {pinnedNotes.length > 0 && (
        <div className="note-pinned-pane" aria-label="Pinned notes">
          <div className="note-pinned-label">
            <MdiIcon path={mdiPin} size={12} /> Pinned
          </div>
          {pinnedNotes.map((note) => renderNoteRow(note, 0))}
        </div>
      )}

      <div
        ref={listScrollRef}
        className={`list-scroll ${dragNoteId && dragOver === '' ? 'drag-root-over' : ''}`}
        onDragOver={(e) => {
          if (!hasDraggedNote(e)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          if (dragOver !== '') setDragOver('')
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setDragOver((prev) => (prev === '' ? null : prev))
          }
        }}
        onDrop={(e) => handleFolderDrop(e, '')}
      >
        {emptyTree && (
          <div className="list-empty">
            {notes.length === 0 && folders.length === 0 ? 'No notes yet' : 'No matching notes'}
          </div>
        )}
        {treeRows}
        {dragNoteId && (
          <div
            className={`note-root-drop ${dragOver === '' ? 'drag-over' : ''}`}
            onDragOver={(e) => handleFolderDragOver(e, '')}
            onDrop={(e) => handleFolderDrop(e, '')}
          >
            Drop here to move to the notes root
          </div>
        )}
      </div>

      {menuFor && menuPos && menuNote && (
        <>
          <div
            className="menu-overlay"
            onClick={() => {
              setMenuFor(null)
              setMenuMode('note')
            }}
          />
          <div
            ref={menuRef}
            className="note-menu note-context-menu"
            style={{ left: menuPos.x, top: menuPos.y, width: CONTEXT_MENU_W }}
            onClick={(e) => e.stopPropagation()}
          >
            {menuMode === 'move' ? (
              <>
                <button
                  className="note-menu-item note-menu-back"
                  onClick={() => setMenuMode('note')}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiFolderMoveOutline} size={16} />
                  </span>{' '}
                  Move “{menuNote.name}” to…
                </button>
                <div className="note-menu-sep" />
                {['', ...folders.map((f) => f.path).sort((a, b) => a.localeCompare(b))].map(
                  (path) => (
                    <button
                      key={path || '__root__'}
                      className={`note-menu-item move-target ${path === menuNote.folder ? 'active' : ''}`}
                      disabled={path === menuNote.folder}
                      style={{ paddingLeft: 10 + folderDepth(path) * 14 }}
                      onClick={() => startMove(menuNote, path)}
                    >
                      <span className="note-menu-icon">
                        <MdiIcon path={mdiFolderOutline} size={16} />
                      </span>{' '}
                      {folderLabel(path)}
                      {path === menuNote.folder && (
                        <span className="move-target-current">current</span>
                      )}
                    </button>
                  )
                )}
              </>
            ) : (
              <>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    void toggleNoteStarred(menuNote.id, !menuNote.starred)
                    setMenuFor(null)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={menuNote.starred ? mdiPinOff : mdiPin} size={16} />
                  </span>{' '}
                  {menuNote.starred ? 'Unpin' : 'Pin'}
                </button>
                <button
                  className="note-menu-item"
                  disabled={folders.length === 0}
                  onClick={() => setMenuMode('move')}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiFolderMoveOutline} size={16} />
                  </span>{' '}
                  Move to folder…
                </button>
                <button
                  className="note-menu-item"
                  onClick={() => {
                    setName(menuNote.name)
                    setRenaming(menuNote.id)
                    setMenuFor(null)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiPencil} size={16} />
                  </span>{' '}
                  Rename
                </button>
                <button className="note-menu-item" onClick={() => void handleExport(menuNote.id)}>
                  <span className="note-menu-icon">
                    <MdiIcon path={exportIcon(mdiFileExportOutline)} size={16} />
                  </span>{' '}
                  {exportLabel('Export')}
                </button>
                {!isWebUi() && (
                  <button className="note-menu-item" onClick={() => void handleReveal(menuNote.id)}>
                    <span className="note-menu-icon">
                      <MdiIcon path={revealIcon(mdiFolderOpenOutline)} size={16} />
                    </span>{' '}
                    {revealLabel('Show in Folder')}
                  </button>
                )}
                <button
                  className="note-menu-item danger"
                  onClick={() => void handleDelete(menuNote.id)}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiTrashCanOutline} size={16} />
                  </span>{' '}
                  Delete
                </button>
              </>
            )}
          </div>
        </>
      )}

      {folderMenuFor && folderMenuPos && (
        <>
          <div className="menu-overlay" onClick={() => setFolderMenuFor(null)} />
          <div
            ref={folderMenuRef}
            className="note-menu note-context-menu"
            style={{ left: folderMenuPos.x, top: folderMenuPos.y, width: CONTEXT_MENU_W }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="note-menu-item"
              onClick={() => {
                openNoteCreate(folderMenuFor)
                setFolderMenuFor(null)
              }}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiPlus} size={16} />
              </span>{' '}
              New note here
            </button>
            <button
              className="note-menu-item"
              onClick={() => openFolderPrompt({ mode: 'create', parent: folderMenuFor })}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiFolderPlusOutline} size={16} />
              </span>{' '}
              New subfolder
            </button>
            <button
              className="note-menu-item"
              onClick={() =>
                openFolderPrompt({ mode: 'rename', parent: '', folder: folderMenuFor })
              }
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiPencil} size={16} />
              </span>{' '}
              Rename folder
            </button>
            <button
              className="note-menu-item danger"
              onClick={() => {
                setConfirmDeleteFolder(folderMenuFor)
                setFolderMenuFor(null)
              }}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiTrashCanOutline} size={16} />
              </span>{' '}
              Delete folder
            </button>
          </div>
        </>
      )}

      {renaming && (
        <Modal title="Rename Note" onClose={() => setRenaming(null)}>
          <TextField
            value={name}
            onChange={setName}
            onEnter={() => void handleRename()}
            placeholder="New title"
            autoFocus
          />
          <div className="modal-actions">
            <button className="btn" onClick={() => setRenaming(null)}>
              Cancel
            </button>
            <button
              className="btn primary"
              onClick={() => void handleRename()}
              disabled={!name.trim()}
            >
              Rename
            </button>
          </div>
        </Modal>
      )}

      {folderPrompt && (
        <Modal
          title={
            folderPrompt.mode === 'create'
              ? folderPrompt.parent
                ? `New Folder in “${folderPrompt.parent}”`
                : 'New Folder'
              : 'Rename Folder'
          }
          onClose={() => setFolderPrompt(null)}
        >
          <TextField
            value={folderName}
            onChange={setFolderName}
            onEnter={() => void submitFolderPrompt()}
            placeholder="Folder name"
            autoFocus
          />
          <div className="modal-actions">
            <button className="btn" onClick={() => setFolderPrompt(null)}>
              Cancel
            </button>
            <button
              className="btn primary"
              onClick={() => void submitFolderPrompt()}
              disabled={!folderName.trim()}
            >
              {folderPrompt.mode === 'create' ? 'Create' : 'Rename'}
            </button>
          </div>
        </Modal>
      )}

      {confirmDeleteId && (
        <ConfirmModal
          title="Delete Note"
          onClose={() => setConfirmDeleteId(null)}
          onConfirm={() => void doDelete()}
          message={<>Delete note &quot;{confirmDeleteId}&quot;? This cannot be undone.</>}
        />
      )}

      {confirmDeleteFolder && (
        <ConfirmModal
          title="Delete Folder"
          onClose={() => setConfirmDeleteFolder(null)}
          onConfirm={() => void doDeleteFolder()}
          message={
            folderDeleteCount > 0 ? (
              <>
                Delete folder &quot;{confirmDeleteFolder}&quot; and all {folderDeleteCount} note
                {folderDeleteCount === 1 ? '' : 's'} inside it (including subfolders)? This cannot
                be undone.
              </>
            ) : (
              <>Delete folder &quot;{confirmDeleteFolder}&quot;? This cannot be undone.</>
            )
          }
        />
      )}

      {moveFlow && (
        <Modal
          title="Move Note"
          className="move-modal"
          onClose={() => {
            if (!moveFlow.moving) setMoveFlow(null)
          }}
        >
          <p className="confirm-message">
            Move <strong>{moveFlow.noteName}</strong> from &quot;
            {folderLabel(moveFlow.fromFolder)}&quot; to &quot;{folderLabel(moveFlow.toFolder)}
            &quot;?
          </p>
          {moveFlow.error && <div className="move-error">{moveFlow.error}</div>}
          <div className="move-analysis">
            <div className="move-analysis-section">
              <strong>Image links to update ({moveFlow.analysis.imageLinks.length})</strong>
              <ul className="move-link-list">
                {moveFlow.analysis.imageLinks.map((l, i) => (
                  <li key={i} className="mono small">
                    {l.from} → {l.to}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="move-skip-warning">
            “Move without update” leaves the affected image links broken.
          </div>
          <div className="modal-actions move-actions">
            <button className="btn" disabled={moveFlow.moving} onClick={() => setMoveFlow(null)}>
              Cancel
            </button>
            <button
              className="btn"
              disabled={moveFlow.moving}
              onClick={() => void confirmMove(false)}
            >
              Move without update
            </button>
            <button
              className="btn primary"
              disabled={moveFlow.moving}
              onClick={() => void confirmMove(true)}
            >
              Move
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
