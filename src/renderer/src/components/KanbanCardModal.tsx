import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  mdiArrowDown,
  mdiArrowUp,
  mdiClose,
  mdiKey,
  mdiMinus,
  mdiPencil,
  mdiPlus,
  mdiTrashCanOutline
} from '@mdi/js'
import { useAppStore } from '../store/useAppStore'
import { Modal } from './Modal'
import { MdiIcon } from './MdiIcon'
import { MarkdownContent } from './MarkdownContent'
import {
  newCommentId,
  type KanbanCard,
  type KanbanCardComment,
  type KanbanPriority
} from '@shared/kanban'
import { resolveNoteByName } from '@shared/noteLinks'
import { slugify } from '@shared/slug'

interface AttrDraft {
  key: string
  value: string
  secret: boolean
}

function withEditedComment(
  comments: KanbanCardComment[],
  id: string,
  text: string
): KanbanCardComment[] {
  return comments.map((c) => (c.id === id ? { ...c, comment: text } : c))
}

function withoutComment(comments: KanbanCardComment[], id: string): KanbanCardComment[] {
  return comments.filter((c) => c.id !== id)
}

function makeComment(text: string): KanbanCardComment {
  return { id: newCommentId(), comment: text, commentBy: 'you', timestamp: Date.now() }
}

type LinkTarget = { kind: 'note' | 'plan' | 'kanban' | 'file'; ref: string }

interface FieldValues {
  title: string
  description: string
  labels: string[]
  dueDate: string | null
  storyPoints: number | null
  assignee: string
  attributes: Record<string, string>
  secretAttributes: string[]
}

function storedFieldValues(card: KanbanCard): FieldValues {
  return {
    title: card.title.trim(),
    description: card.description.trim(),
    labels: card.labels.map((l) => l.trim()).filter(Boolean),
    dueDate: card.dueDate,
    storyPoints: card.storyPoints != null && card.storyPoints > 0 ? card.storyPoints : null,
    assignee: card.assignee.trim(),
    attributes: Object.fromEntries(
      Object.entries(card.attributes)
        .filter(([key]) => key.trim() !== '')
        .map(([key, value]) => [key.trim(), value.trim()])
    ),
    secretAttributes: card.secretAttributes.map((k) => k.trim())
  }
}

function sameStringList(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  const sorted = [...b].sort()
  return [...a].sort().every((v, i) => v === sorted[i])
}

function sameStringMap(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((k) => a[k] === b[k])
}

/** Normalize a typed attribute key to dash format (e.g. "My API Key" → "my-api-key").
 * Keeps a trailing separator while typing so the next word stays separated; invalid input clears. */
function slugKeyInput(value: string): string {
  const slug = slugify(value)
  if (slug === 'untitled') return ''
  return /[\s_-]$/.test(value) ? `${slug}-` : slug
}

/** Fixed viewport position for the portaled suggestion menus (clamped, flips upward
 * when the menu would overflow the bottom edge). */
function menuPos(r: DOMRect, estHeight: number): { left: number; top: number; width: number } {
  const left = Math.min(r.left, window.innerWidth - r.width - 8)
  const below = r.bottom + 6
  const top = below + estHeight > window.innerHeight - 16 ? r.top - estHeight - 6 : below
  return { left: Math.max(8, left), top, width: r.width }
}

export function KanbanCardModal(): React.JSX.Element {
  const kanban = useAppStore((s) => s.kanban)
  const kanbanArchive = useAppStore((s) => s.kanbanArchive)
  const editingId = useAppStore((s) => s.kanbanEditingId)
  const viewingId = useAppStore((s) => s.kanbanViewingId)
  const creatingColumnId = useAppStore((s) => s.kanbanCreatingColumnId)
  const createKanbanCard = useAppStore((s) => s.createKanbanCard)
  const updateKanbanCard = useAppStore((s) => s.updateKanbanCard)
  const deleteKanbanCard = useAppStore((s) => s.deleteKanbanCard)
  const addKanbanComment = useAppStore((s) => s.addKanbanComment)
  const updateKanbanComment = useAppStore((s) => s.updateKanbanComment)
  const deleteKanbanComment = useAppStore((s) => s.deleteKanbanComment)
  const closeKanbanEditor = useAppStore((s) => s.closeKanbanEditor)
  const closeKanbanViewer = useAppStore((s) => s.closeKanbanViewer)
  const closeKanbanCreate = useAppStore((s) => s.closeKanbanCreate)
  const openKanbanEditor = useAppStore((s) => s.openKanbanEditor)
  const openKanbanViewer = useAppStore((s) => s.openKanbanViewer)
  const activeProject = useAppStore((s) => s.activeProject)
  const notes = useAppStore((s) => s.notes)
  const schedules = useAppStore((s) => s.schedules)
  const selectNote = useAppStore((s) => s.selectNote)
  const selectSchedule = useAppStore((s) => s.selectSchedule)
  const setTab = useAppStore((s) => s.setTab)

  const archivedCard = viewingId
    ? (kanbanArchive?.cards.find((c) => c.id === viewingId) ?? null)
    : null
  const card =
    archivedCard ?? (editingId ? (kanban?.cards.find((c) => c.id === editingId) ?? null) : null)
  const isCreate = !card
  const readOnly = !!archivedCard

  const [title, setTitle] = useState(card?.title ?? '')
  const [columnId, setColumnId] = useState(card?.columnId ?? creatingColumnId ?? '')
  const [priority, setPriority] = useState<KanbanPriority | null>(card?.priority ?? null)
  const [dueDate, setDueDate] = useState(card?.dueDate ?? '')
  const [storyPoints, setStoryPoints] = useState(
    card?.storyPoints != null ? String(card.storyPoints) : ''
  )
  const [assignee, setAssignee] = useState(card?.assignee ?? '')
  const [assigneeMenuOpen, setAssigneeMenuOpen] = useState(false)
  const [assigneeActive, setAssigneeActive] = useState(0)
  const [labels, setLabels] = useState<string[]>(card?.labels ?? [])
  const [labelInput, setLabelInput] = useState('')
  const [labelMenuOpen, setLabelMenuOpen] = useState(false)
  const [labelActive, setLabelActive] = useState(0)
  const [description, setDescription] = useState(card?.description ?? '')
  const [descriptionFocused, setDescriptionFocused] = useState(false)
  const [comments, setComments] = useState<KanbanCardComment[]>(card?.comments ?? [])
  const [newComment, setNewComment] = useState('')
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null)
  const [commentDraft, setCommentDraft] = useState('')
  const [confirmCommentDelete, setConfirmCommentDelete] = useState<string | null>(null)
  const [pendingLink, setPendingLink] = useState<LinkTarget | null>(null)
  const [attrs, setAttrs] = useState<AttrDraft[]>([
    ...Object.entries(card?.attributes ?? {}).map(([key, value]) => ({
      key,
      value,
      secret: card?.secretAttributes.includes(key) ?? false
    })),
    { key: '', value: '', secret: false }
  ])
  const [titleError, setTitleError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const labelInputRef = useRef<HTMLInputElement>(null)
  const assigneeInputRef = useRef<HTMLInputElement>(null)
  const columnBtnRef = useRef<HTMLButtonElement>(null)
  const descTextareaRef = useRef<HTMLTextAreaElement>(null)
  interface MenuPos {
    left: number
    top: number
    width: number
  }
  const [assigneeMenuPos, setAssigneeMenuPos] = useState<MenuPos | null>(null)
  const [labelMenuPos, setLabelMenuPos] = useState<MenuPos | null>(null)
  const [columnMenuOpen, setColumnMenuOpen] = useState(false)
  const [columnActive, setColumnActive] = useState(0)
  const [columnMenuPos, setColumnMenuPos] = useState<MenuPos | null>(null)
  const columnCount = kanban?.columns.length ?? 0

  // Suggestion menus portal to body so they frost over app content instead of
  // stacking frost-on-frost against the modal card (which composites opaque)
  useLayoutEffect(() => {
    setAssigneeMenuPos(
      assigneeMenuOpen && assigneeInputRef.current
        ? menuPos(assigneeInputRef.current.getBoundingClientRect(), 180)
        : null
    )
    setLabelMenuPos(
      labelMenuOpen && labelInputRef.current
        ? menuPos(labelInputRef.current.getBoundingClientRect(), 220)
        : null
    )
    setColumnMenuPos(
      columnMenuOpen && columnBtnRef.current
        ? menuPos(columnBtnRef.current.getBoundingClientRect(), columnCount * 30 + 8)
        : null
    )
  }, [assigneeMenuOpen, labelMenuOpen, columnMenuOpen, columnCount])

  // The description textarea mounts on focus; put the caret at the end of the
  // text so clicking the preview continues typing instead of editing mid-word.
  useLayoutEffect(() => {
    const el = descTextareaRef.current
    if (!el) return
    const end = el.value.length
    el.focus()
    el.setSelectionRange(end, end)
    el.scrollTop = el.scrollHeight
  }, [descriptionFocused])

  const attrKeyCounts = new Map<string, number>()
  for (const a of attrs) {
    const k = a.key.trim()
    if (k) attrKeyCounts.set(k, (attrKeyCounts.get(k) ?? 0) + 1)
  }
  const hasDupAttrs = Array.from(attrKeyCounts.values()).some((n) => n > 1)

  if (!kanban) return <></>
  const boardLabels = Array.from(new Set(kanban.cards.flatMap((c) => c.labels)))
    .map((l) => l.trim())
    .filter(Boolean)
  const q = labelInput.trim().toLowerCase()
  const labelSuggestions = boardLabels
    .filter((l) => !labels.includes(l))
    .filter((l) => q === '' || l.toLowerCase().includes(q))
    .slice(0, 8)
  const createNew = q !== '' && !boardLabels.some((l) => l.toLowerCase() === q)
  const labelOptions = [...labelSuggestions, ...(createNew ? [labelInput.trim()] : [])]

  const boardAssignees = Array.from(new Set(kanban.cards.map((c) => c.assignee.trim()))).filter(
    Boolean
  )
  const aq = assignee.trim().toLowerCase()
  const assigneeSuggestions = boardAssignees
    .filter((a) => a.toLowerCase() !== aq)
    .filter((a) => aq === '' || a.toLowerCase().includes(aq))
    .slice(0, 8)

  function addLabel(raw: string): void {
    const value = raw.trim()
    if (!value) return
    if (!labels.includes(value)) setLabels((prev) => [...prev, value])
    setLabelInput('')
    setLabelMenuOpen(false)
    setLabelActive(0)
  }

  function removeLabel(value: string): void {
    setLabels((prev) => prev.filter((l) => l !== value))
  }

  function syncCommentsFromStore(): void {
    if (!card) return
    const latest = useAppStore.getState().kanban?.cards.find((c) => c.id === card.id)
    if (latest) setComments(latest.comments)
  }

  function addComment(): void {
    const text = newComment.trim()
    if (!text) return
    setNewComment('')
    if (card) {
      void addKanbanComment(card.id, text).then(syncCommentsFromStore)
      return
    }
    setComments((prev) => [...prev, makeComment(text)])
  }

  function saveCommentEdit(id: string): void {
    const text = commentDraft.trim()
    if (!text) return
    if (card) {
      setComments((prev) => withEditedComment(prev, id, text))
      setEditingCommentId(null)
      setCommentDraft('')
      void updateKanbanComment(card.id, id, text).then(syncCommentsFromStore)
      return
    }
    const nextComments = withEditedComment(comments, id, text)
    setComments(nextComments)
    setEditingCommentId(null)
    setCommentDraft('')
  }

  function cancelCommentEdit(): void {
    setEditingCommentId(null)
    setCommentDraft('')
  }

  function deleteComment(id: string): void {
    if (card) {
      setComments((prev) => withoutComment(prev, id))
      setConfirmCommentDelete(null)
      if (editingCommentId === id) cancelCommentEdit()
      void deleteKanbanComment(card.id, id).then(syncCommentsFromStore)
      return
    }
    const nextComments = withoutComment(comments, id)
    setComments(nextComments)
    setConfirmCommentDelete(null)
    if (editingCommentId === id) cancelCommentEdit()
  }

  function onLabelKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
    const options = labelOptions
    if (e.key === 'Enter' || e.key === ',') {
      if (labelMenuOpen && options.length > 0) {
        e.preventDefault()
        addLabel(options[labelActive] ?? labelInput)
        return
      }
      if (labelInput.trim()) {
        e.preventDefault()
        addLabel(labelInput)
      }
      return
    }
    if (e.key === 'Backspace' && labelInput === '' && labels.length > 0) {
      removeLabel(labels[labels.length - 1])
      return
    }
    if (e.key === 'Escape') {
      if (labelMenuOpen) {
        e.stopPropagation()
        setLabelMenuOpen(false)
      }
      return
    }
    if (labelMenuOpen && options.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setLabelActive((prev) => (prev + 1) % options.length)
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setLabelActive((prev) => (prev - 1 + options.length) % options.length)
      }
    }
  }

  function chooseColumn(id: string): void {
    setColumnId(id)
    setColumnMenuOpen(false)
  }

  function onColumnKeyDown(e: React.KeyboardEvent<HTMLButtonElement>): void {
    const cols = kanban?.columns ?? []
    if (e.key === 'Escape') {
      if (columnMenuOpen) {
        e.stopPropagation()
        setColumnMenuOpen(false)
      }
      return
    }
    if (e.key === 'Enter' && columnMenuOpen && cols.length > 0) {
      e.preventDefault()
      chooseColumn(cols[columnActive]?.id ?? columnId)
      return
    }
    if (columnMenuOpen && cols.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setColumnActive((prev) => (prev + 1) % cols.length)
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setColumnActive((prev) => (prev - 1 + cols.length) % cols.length)
      }
    }
  }

  function chooseAssignee(value: string): void {
    setAssignee(value)
    setAssigneeMenuOpen(false)
    setAssigneeActive(0)
  }

  function onAssigneeKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
    const options = assigneeSuggestions
    if (e.key === 'Enter') {
      if (assigneeMenuOpen && options.length > 0) {
        e.preventDefault()
        chooseAssignee(options[assigneeActive] ?? assignee)
      }
      return
    }
    if (e.key === 'Escape') {
      if (assigneeMenuOpen) {
        e.stopPropagation()
        setAssigneeMenuOpen(false)
      }
      return
    }
    if (assigneeMenuOpen && options.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setAssigneeActive((prev) => (prev + 1) % options.length)
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setAssigneeActive((prev) => (prev - 1 + options.length) % options.length)
      }
    }
  }

  function close(): void {
    if (readOnly) closeKanbanViewer()
    else if (isCreate) closeKanbanCreate()
    else closeKanbanEditor()
  }

  function fieldValues(): FieldValues {
    const trimmed = title.trim()
    const pts = storyPoints.trim() === '' ? null : Number.parseInt(storyPoints, 10)
    return {
      title: trimmed,
      description: description.trim(),
      labels: labels.map((l) => l.trim()).filter(Boolean),
      dueDate: dueDate || null,
      storyPoints: Number.isFinite(pts) && (pts as number) > 0 ? (pts as number) : null,
      assignee: assignee.trim(),
      attributes: Object.fromEntries(
        attrs.filter((a) => a.key.trim()).map((a) => [a.key.trim(), a.value.trim()])
      ),
      secretAttributes: attrs.filter((a) => a.key.trim() && a.secret).map((a) => a.key.trim())
    }
  }

  function hasUnsavedFields(): boolean {
    if (readOnly) return false
    const values = fieldValues()
    if (isCreate) {
      const hasAttrs = attrs.some((a) => a.key.trim() !== '' || a.value.trim() !== '')
      return (
        values.title !== '' ||
        values.description !== '' ||
        values.assignee !== '' ||
        values.dueDate !== null ||
        values.storyPoints !== null ||
        values.labels.length > 0 ||
        priority !== null ||
        hasAttrs ||
        comments.length > 0 ||
        newComment.trim() !== '' ||
        editingCommentId !== null
      )
    }
    if (!card) return false
    const saved = storedFieldValues(card)
    return (
      values.title !== saved.title ||
      values.description !== saved.description ||
      values.assignee !== saved.assignee ||
      values.dueDate !== saved.dueDate ||
      values.storyPoints !== saved.storyPoints ||
      columnId !== card.columnId ||
      priority !== card.priority ||
      !sameStringList(values.labels, saved.labels) ||
      !sameStringMap(values.attributes, saved.attributes) ||
      !sameStringList(values.secretAttributes, saved.secretAttributes)
    )
  }

  function draftComments(): KanbanCardComment[] {
    let list = comments
    if (editingCommentId) {
      const text = commentDraft.trim()
      if (text) list = withEditedComment(list, editingCommentId, text)
    }
    if (newComment.trim()) list = [...list, makeComment(newComment.trim())]
    return list
  }

  function navigateToLink(target: LinkTarget): void {
    if (target.kind === 'file') {
      if (activeProject) void window.ptnotes.files.revealByName(activeProject, target.ref)
      return
    }
    if (target.kind === 'kanban') {
      const q = target.ref.trim().toLowerCase()
      if (!q) return
      const findIn = (cards: KanbanCard[]): KanbanCard | undefined =>
        cards.find((c) => c.id.toLowerCase() === q) ??
        cards.find((c) => c.title.toLowerCase() === q) ??
        cards.find((c) => {
          const t = c.title.toLowerCase()
          return t.includes(q) || q.includes(t)
        })
      const found = findIn(kanban?.cards ?? [])
      if (found) {
        if (found.id === card?.id) return
        closeKanbanCreate()
        closeKanbanViewer()
        openKanbanEditor(found.id)
        setTab('kanban')
        return
      }
      const archived = findIn(kanbanArchive?.cards ?? [])
      if (archived && archived.id !== card?.id) {
        closeKanbanCreate()
        closeKanbanEditor()
        openKanbanViewer(archived.id)
        setTab('kanban')
      }
      return
    }
    if (target.kind === 'note') {
      const q = target.ref.trim()
      if (!q) return
      const note = notes.find((n) => n.id === q) ?? resolveNoteByName(notes, q, { substring: true })
      if (!note) return
      close()
      void selectNote(note.id).then(() => setTab('notes'))
      return
    }
    const q = target.ref.trim()
    if (!q) return
    const plan =
      schedules.find((s) => s.id === q) ??
      schedules.find((s) => s.name === q) ??
      schedules.find((s) => s.name.includes(q))
    if (!plan) return
    close()
    void selectSchedule(plan.id).then(() => setTab('planner'))
  }

  function requestOpenLink(target: LinkTarget): void {
    if (target.kind === 'file' || !hasUnsavedFields()) navigateToLink(target)
    else setPendingLink(target)
  }

  function saveAndOpen(): void {
    const target = pendingLink
    if (!target) return
    const saved = isCreate ? save(draftComments()) : save()
    if (!saved) {
      setPendingLink(null)
      return
    }
    setNewComment('')
    setPendingLink(null)
    navigateToLink(target)
  }

  function discardAndOpen(): void {
    const target = pendingLink
    if (!target) return
    setPendingLink(null)
    navigateToLink(target)
  }

  function save(commentsOverride?: KanbanCardComment[]): boolean {
    if (!kanban || hasDupAttrs) return false
    const values = fieldValues()
    if (!values.title) {
      setTitleError('Enter a card title')
      return false
    }
    if (isCreate) {
      void createKanbanCard({
        ...values,
        column: columnId,
        priority,
        comments: (commentsOverride ?? comments).map((c) => ({ ...c, comment: c.comment.trim() }))
      })
    } else if (card) {
      void updateKanbanCard(card.id, {
        ...values,
        columnId,
        priority
      })
    }
    return true
  }

  function remove(): void {
    if (!card || readOnly) return
    void deleteKanbanCard(card.id)
    close()
  }

  const descriptionMarkdown = (
    <MarkdownContent
      content={description}
      onOpenNote={(name) => requestOpenLink({ kind: 'note', ref: name })}
      onOpenPlan={(name) => requestOpenLink({ kind: 'plan', ref: name })}
      onOpenKanban={(title) => requestOpenLink({ kind: 'kanban', ref: title })}
      onOpenFile={(name) => {
        if (activeProject) void window.ptnotes.files.revealByName(activeProject, name)
      }}
    />
  )

  return (
    <Modal
      title={isCreate ? 'New card' : readOnly ? 'View card' : 'Edit card'}
      onClose={close}
      className="kanban-card-modal"
    >
      <fieldset className="kanban-form" disabled={readOnly}>
        <div className="kanban-form-row row-top">
          <div className="kanban-field grow3">
            <label>Title</label>
            <input
              className="text-field"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value)
                if (titleError) setTitleError(null)
              }}
              onKeyDown={(e) => {
                if (!readOnly && e.key === 'Enter' && save()) close()
              }}
              placeholder="Card title"
              autoFocus
            />
            {titleError && <p className="form-error">{titleError}</p>}
          </div>
          <div className="kanban-field grow1">
            <label>Assignee</label>
            <div className="kanban-assignee-input">
              <input
                ref={assigneeInputRef}
                className="text-field"
                value={assignee}
                onChange={(e) => {
                  setAssignee(e.target.value)
                  setAssigneeMenuOpen(true)
                  setAssigneeActive(0)
                }}
                onFocus={() => setAssigneeMenuOpen(true)}
                onBlur={() => setAssigneeMenuOpen(false)}
                onKeyDown={onAssigneeKeyDown}
                placeholder="—"
              />
              {assigneeMenuOpen &&
                assigneeSuggestions.length > 0 &&
                assigneeMenuPos &&
                createPortal(
                  <div
                    className="kanban-label-menu floating"
                    style={{
                      position: 'fixed',
                      left: assigneeMenuPos.left,
                      top: assigneeMenuPos.top,
                      width: assigneeMenuPos.width
                    }}
                  >
                    {assigneeSuggestions.map((a, i) => (
                      <button
                        key={a}
                        className={`kanban-label-option${i === assigneeActive ? ' active' : ''}`}
                        onMouseDown={(e) => {
                          e.preventDefault()
                          chooseAssignee(a)
                        }}
                        onMouseEnter={() => setAssigneeActive(i)}
                      >
                        {a}
                      </button>
                    ))}
                  </div>,
                  document.body
                )}
            </div>
          </div>
        </div>

        <div className="kanban-form-row">
          <div className="kanban-field grow1">
            <label>Column</label>
            <button
              ref={columnBtnRef}
              type="button"
              className="text-field kanban-column-btn"
              onClick={() => {
                setColumnActive(kanban.columns.findIndex((c) => c.id === columnId))
                setColumnMenuOpen((v) => !v)
              }}
              onKeyDown={onColumnKeyDown}
              title={kanban.columns.find((c) => c.id === columnId)?.title}
            >
              <span>{kanban.columns.find((c) => c.id === columnId)?.title ?? '—'}</span>
              <span aria-hidden>▼</span>
            </button>
            {columnMenuOpen &&
              kanban.columns.length > 0 &&
              columnMenuPos &&
              createPortal(
                <>
                  <div className="menu-overlay" onClick={() => setColumnMenuOpen(false)} />
                  <div
                    className="kanban-label-menu floating"
                    style={{
                      position: 'fixed',
                      left: columnMenuPos.left,
                      top: columnMenuPos.top,
                      width: columnMenuPos.width,
                      maxHeight: 280,
                      overflowY: 'auto'
                    }}
                  >
                    {kanban.columns.map((c, i) => (
                      <button
                        key={c.id}
                        className={`kanban-label-option${c.id === columnId ? ' selected' : ''}${
                          i === columnActive ? ' active' : ''
                        }`}
                        onMouseDown={(e) => {
                          e.preventDefault()
                          chooseColumn(c.id)
                        }}
                        onMouseEnter={() => setColumnActive(i)}
                      >
                        {c.title}
                      </button>
                    ))}
                  </div>
                </>,
                document.body
              )}
          </div>
          <div className="kanban-field grow1">
            <label>Due date</label>
            <input
              className="text-field"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>
          <div className="kanban-field grow1">
            <label>Story points</label>
            <input
              className="text-field"
              type="number"
              min="1"
              value={storyPoints}
              onChange={(e) => setStoryPoints(e.target.value)}
              placeholder="—"
            />
          </div>
          <div className="kanban-field grow1">
            <label>Priority</label>
            <div className="kanban-seg">
              <button
                type="button"
                className={`kanban-seg-btn${priority === null ? ' active' : ''}`}
                title="None"
                onClick={() => setPriority(null)}
              >
                <MdiIcon path={mdiClose} size={16} />
              </button>
              <button
                type="button"
                className={`kanban-seg-btn${priority === 'low' ? ' active' : ''}`}
                title="Low"
                onClick={() => setPriority('low')}
              >
                <MdiIcon path={mdiArrowDown} size={16} />
              </button>
              <button
                type="button"
                className={`kanban-seg-btn${priority === 'medium' ? ' active' : ''}`}
                title="Medium"
                onClick={() => setPriority('medium')}
              >
                <MdiIcon path={mdiMinus} size={16} />
              </button>
              <button
                type="button"
                className={`kanban-seg-btn${priority === 'high' ? ' active' : ''}`}
                title="High"
                onClick={() => setPriority('high')}
              >
                <MdiIcon path={mdiArrowUp} size={16} />
              </button>
            </div>
          </div>
        </div>

        <div className="kanban-field full">
          <label>Labels</label>
          <div className="kanban-label-input">
            <div className="kanban-label-chips">
              {labels.map((l) => (
                <span key={l} className="kanban-chip">
                  {l}
                  <button
                    className="kanban-chip-remove"
                    title="Remove label"
                    onClick={() => removeLabel(l)}
                  >
                    <MdiIcon path={mdiClose} size={16} />
                  </button>
                </span>
              ))}
              <input
                ref={labelInputRef}
                className="kanban-chip-input"
                value={labelInput}
                onChange={(e) => {
                  setLabelInput(e.target.value)
                  setLabelMenuOpen(true)
                  setLabelActive(0)
                }}
                onFocus={() => setLabelMenuOpen(true)}
                onBlur={() => setLabelMenuOpen(false)}
                onKeyDown={onLabelKeyDown}
                placeholder={labels.length === 0 ? 'Type to add a label…' : ''}
              />
            </div>
            {labelMenuOpen &&
              labelOptions.length > 0 &&
              labelMenuPos &&
              createPortal(
                <div
                  className="kanban-label-menu floating"
                  style={{
                    position: 'fixed',
                    left: labelMenuPos.left,
                    top: labelMenuPos.top,
                    width: labelMenuPos.width
                  }}
                >
                  {labelOptions.map((l, i) => (
                    <button
                      key={l}
                      className={`kanban-label-option${
                        i === labelActive ? ' active' : ''
                      }${i === labelOptions.length - 1 && createNew ? ' create' : ''}`}
                      onMouseDown={(e) => {
                        e.preventDefault()
                        addLabel(l)
                      }}
                      onMouseEnter={() => setLabelActive(i)}
                    >
                      {l}
                      {i === labelOptions.length - 1 && createNew && (
                        <span className="kanban-label-new">new</span>
                      )}
                    </button>
                  ))}
                </div>,
                document.body
              )}
          </div>
        </div>

        <div className="kanban-field full">
          <label>Description</label>
          {readOnly ? (
            <div
              className={`kanban-desc-preview read-only${
                description.trim() ? '' : ' kanban-desc-preview-empty'
              }`}
            >
              {description.trim() ? descriptionMarkdown : <span>—</span>}
            </div>
          ) : descriptionFocused ? (
            <textarea
              ref={descTextareaRef}
              className="text-area"
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              onBlur={() => setDescriptionFocused(false)}
              placeholder="Optional details…"
            />
          ) : (
            <div
              className={`kanban-desc-preview${
                description.trim() ? '' : ' kanban-desc-preview-empty'
              }`}
              tabIndex={0}
              title="Click to edit description (markdown)"
              onMouseDown={(e) => {
                if ((e.target as HTMLElement).closest('a')) return
                e.preventDefault()
                setDescriptionFocused(true)
              }}
              onFocus={(e) => {
                if (e.target === e.currentTarget) setDescriptionFocused(true)
              }}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('a')) return
                setDescriptionFocused(true)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  setDescriptionFocused(true)
                }
              }}
            >
              {description.trim() ? descriptionMarkdown : <span>Optional details…</span>}
            </div>
          )}
        </div>

        <div className="kanban-field full kanban-comments">
          <label>Comments{comments.length > 0 ? ` (${comments.length})` : ''}</label>
          {comments.length > 0 && (
            <div className="kanban-comments-list">
              {comments.map((c) =>
                editingCommentId === c.id ? (
                  <div key={c.id} className="kanban-comment editing">
                    <textarea
                      className="text-area"
                      rows={4}
                      value={commentDraft}
                      onChange={(e) => setCommentDraft(e.target.value)}
                      placeholder="Write a comment… (markdown)"
                      autoFocus
                    />
                    <div className="kanban-comment-actions">
                      <button className="btn small" onClick={cancelCommentEdit}>
                        Cancel
                      </button>
                      <button
                        className="btn primary small"
                        onClick={() => saveCommentEdit(c.id)}
                        disabled={!commentDraft.trim()}
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <div key={c.id} className="kanban-comment">
                    <div className="kanban-comment-head">
                      <span className="kanban-comment-by">{c.commentBy}</span>
                      <span className="kanban-comment-time">
                        {new Date(c.timestamp).toLocaleString()}
                      </span>
                      <span className="kanban-comment-spacer" />
                      {!readOnly &&
                        (confirmCommentDelete === c.id ? (
                          <button
                            className="btn small danger"
                            onMouseLeave={() => setConfirmCommentDelete(null)}
                            onClick={() => deleteComment(c.id)}
                          >
                            Confirm delete?
                          </button>
                        ) : (
                          <>
                            <button
                              className="icon-btn small"
                              title="Edit comment"
                              onClick={() => {
                                setConfirmCommentDelete(null)
                                setEditingCommentId(c.id)
                                setCommentDraft(c.comment)
                              }}
                            >
                              <MdiIcon path={mdiPencil} size={16} />
                            </button>
                            <button
                              className="icon-btn small danger"
                              title="Delete comment"
                              onClick={() => setConfirmCommentDelete(c.id)}
                            >
                              <MdiIcon path={mdiTrashCanOutline} size={16} />
                            </button>
                          </>
                        ))}
                    </div>
                    <div className="kanban-comment-body">
                      <MarkdownContent
                        content={c.comment}
                        onOpenNote={(name) => requestOpenLink({ kind: 'note', ref: name })}
                        onOpenPlan={(name) => requestOpenLink({ kind: 'plan', ref: name })}
                        onOpenKanban={(title) => requestOpenLink({ kind: 'kanban', ref: title })}
                        onOpenFile={(name) => {
                          if (activeProject) {
                            void window.ptnotes.files.revealByName(activeProject, name)
                          }
                        }}
                      />
                    </div>
                  </div>
                )
              )}
            </div>
          )}
          {!readOnly && editingCommentId === null && (
            <div className="kanban-comment-composer">
              <textarea
                className="text-area"
                rows={2}
                value={newComment}
                onChange={(e) => setNewComment(e.target.value)}
                placeholder="Write a comment… (markdown)"
              />
              <div className="kanban-comment-actions">
                <button
                  className="btn primary small"
                  onClick={addComment}
                  disabled={!newComment.trim()}
                >
                  Add comment
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="kanban-field full kanban-attrs">
          <div className="kanban-attrs-head">
            <label>Attributes</label>
            {!readOnly && (
              <button
                className="icon-btn small"
                title="Add attribute"
                onClick={() => setAttrs([...attrs, { key: '', value: '', secret: false }])}
              >
                <MdiIcon path={mdiPlus} size={16} />
              </button>
            )}
          </div>
          {hasDupAttrs && <p className="form-error">Duplicate attribute keys</p>}
          <div className="kanban-attrs-scroll">
            {attrs
              .filter((a) => !readOnly || a.key.trim() !== '' || a.value.trim() !== '')
              .map((a, i) => (
                <div key={i} className="kanban-attr-row">
                  <input
                    className={`text-field kanban-attr-key${
                      (a.key.trim() && (attrKeyCounts.get(a.key.trim()) ?? 0) > 1) ||
                      (!a.key.trim() && a.value.trim() !== '')
                        ? ' invalid'
                        : ''
                    }`}
                    value={a.key}
                    onChange={(e) =>
                      setAttrs(
                        attrs.map((x, j) =>
                          j === i ? { ...x, key: slugKeyInput(e.target.value) } : x
                        )
                      )
                    }
                    placeholder="Key"
                    title={
                      !a.key.trim() && a.value.trim() !== ''
                        ? 'Enter a key — attributes without a key are dropped on save'
                        : undefined
                    }
                  />
                  <input
                    className="text-field"
                    value={a.value}
                    onChange={(e) =>
                      setAttrs(attrs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))
                    }
                    placeholder="Value"
                  />
                  <button
                    type="button"
                    className={`icon-btn small kanban-secret${a.secret ? ' active' : ''}`}
                    title={
                      a.secret
                        ? 'Secret — value will not be sent to the AI'
                        : 'Mark as secret — value will not be sent to the AI'
                    }
                    onClick={() =>
                      setAttrs(attrs.map((x, j) => (j === i ? { ...x, secret: !x.secret } : x)))
                    }
                  >
                    <MdiIcon path={mdiKey} size={16} />
                  </button>
                  {!readOnly && (
                    <button
                      className="icon-btn small danger"
                      title="Remove attribute"
                      onClick={() => setAttrs(attrs.filter((_, j) => j !== i))}
                    >
                      <MdiIcon path={mdiTrashCanOutline} size={16} />
                    </button>
                  )}
                </div>
              ))}
          </div>
        </div>
      </fieldset>
      <div className="modal-actions">
        {readOnly ? (
          <button className="btn" onClick={close}>
            Close
          </button>
        ) : (
          <>
            {!isCreate && (
              <button
                className={`btn${confirmDelete ? ' danger' : ''}`}
                onClick={() => {
                  if (confirmDelete) remove()
                  else setConfirmDelete(true)
                }}
                onMouseLeave={() => setConfirmDelete(false)}
              >
                {confirmDelete ? 'Confirm delete?' : 'Delete'}
              </button>
            )}
            <span className="kanban-modal-spacer" />
            <button className="btn" onClick={close}>
              Cancel
            </button>
            <button
              className="btn primary"
              onClick={() => {
                if (save()) close()
              }}
              disabled={hasDupAttrs}
              title={hasDupAttrs ? 'Resolve duplicate attribute keys to save' : undefined}
            >
              {isCreate ? 'Add card' : 'Save'}
            </button>
          </>
        )}
      </div>
      {pendingLink &&
        createPortal(
          <Modal title="Unsaved changes" onClose={() => setPendingLink(null)}>
            <p className="confirm-message">Save changes to this card before opening the link?</p>
            <p className="hint">
              {isCreate
                ? 'The new card has not been saved yet.'
                : 'Don’t save discards your field edits. Comments are already saved.'}
            </p>
            <div className="modal-actions">
              <button className="btn" onClick={() => setPendingLink(null)}>
                Cancel
              </button>
              <button className="btn danger" onClick={discardAndOpen}>
                Don&apos;t save
              </button>
              <button
                className="btn primary"
                onClick={saveAndOpen}
                disabled={hasDupAttrs || !title.trim()}
                title={!title.trim() ? 'Enter a card title to save' : undefined}
              >
                Save
              </button>
            </div>
          </Modal>,
          document.body
        )}
    </Modal>
  )
}
