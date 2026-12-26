import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  mdiChevronDown,
  mdiContentCopy,
  mdiFileOutline,
  mdiFolderOpenOutline,
  mdiHistory,
  mdiKeyboardReturn,
  mdiMenuUp,
  mdiPencil,
  mdiSelect,
  mdiSelectAll,
  mdiTimelineClockOutline,
  mdiTrashCanOutline,
  mdiTrayArrowDown,
  mdiTrayArrowUp,
  mdiTrayFull
} from '@mdi/js'
import { useAppStore } from '../store/useAppStore'
import { MarkdownContent } from './MarkdownContent'
import { ModuleCard } from './ModuleCard'
import { MdiIcon } from './MdiIcon'
import { KANBAN_LINK_ICON, NOTE_LINK_ICON } from './contentIcons'
import { isReasoningOpen, splitContent } from './chatContent'
import { ThinkBox, UserBubble } from './chatBubbles'
import { builtinSlashCommands, builtinSlashNames } from '../commands'
import { newUid } from '@shared/uid'
import {
  MAX_COMMAND_ROWS,
  buildSkillCommandList,
  buildSkillMessage,
  extractSlashToken,
  filterSlashCommands
} from '@shared/slash'
import type { SlashCommand, SlashCommandContext } from '@shared/slash'
import type {
  AIConfig,
  ChatMessage,
  ChatSessionMeta,
  ModuleRun,
  NoteMeta,
  SkillList,
  KanbanCard,
  FileEntry
} from '@shared/types'
import { formatTokens, sumUsage } from '@shared/usage'
import { fileTokenHasBareSpace, encodeFileToken, parseFileToken } from '@shared/fileMention'
import { resolveNoteByName } from '@shared/noteLinks'
import { TOOL_STATE_LABELS, toolDisplayState } from './moduleStatus'

const NO_SESSIONS: ChatSessionMeta[] = []
const NO_MODULE_RUNS: ModuleRun[] = []

const IS_MAC =
  (typeof window !== 'undefined' &&
    window.electron &&
    window.electron.process &&
    window.electron.process.platform === 'darwin') ||
  (typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac'))

/** A row in the `#` file-mention popup: a project file or folder (`path` is relative to files/). */
interface FileMentionItem {
  name: string
  path: string
  isDir: boolean
}

function deriveLocalTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return 'Untitled chat'
  const words = clean.split(' ')
  const sliced = words.slice(0, 8).join(' ')
  return sliced.length > 60 ? `${sliced.slice(0, 60).trimEnd()}…` : sliced
}

function noteIdFromToolCall(name: string, result?: string): string | null {
  if (name !== 'create_note' && name !== 'update_note') return null
  if (!result) return null
  try {
    const data = JSON.parse(result) as { ok?: boolean; note?: string }
    return data.ok && data.note ? data.note : null
  } catch {
    return null
  }
}

/** Compact Q&A summary for `ask_user` tool bubbles (question → answer lines). */
function AskToolSummary({
  args,
  result
}: {
  args: Record<string, unknown>
  result: string
}): React.JSX.Element {
  const questions = useMemo(() => {
    const raw = Array.isArray(args.questions) ? args.questions : []
    return raw
      .map((r) =>
        typeof r === 'object' && r !== null
          ? (r as { id?: unknown; question?: unknown; secret?: unknown })
          : ({} as { id?: unknown; question?: unknown; secret?: unknown })
      )
      .map((q) => ({
        id: String(q.id ?? ''),
        question: String(q.question ?? ''),
        secret: q.secret === true
      }))
      .filter((q) => q.id && q.question)
  }, [args])
  const { cancelled, byId } = useMemo(() => {
    try {
      const data = JSON.parse(result) as {
        cancelled?: boolean
        answers?: { id?: string; answer?: string; selections?: string[] }[]
      }
      const map: Record<string, string> = {}
      for (const a of data.answers ?? []) {
        if (!a.id) continue
        map[a.id] =
          a.selections && a.selections.length > 0 ? a.selections.join(', ') : (a.answer ?? '')
      }
      return { cancelled: !!data.cancelled, byId: map }
    } catch {
      return { cancelled: false, byId: {} }
    }
  }, [result])
  if (questions.length === 0) {
    return <pre className="chat-tool-result">{result}</pre>
  }
  return (
    <div className="ask-tool-summary">
      {cancelled && <div className="ask-tool-cancelled">Cancelled by user</div>}
      {questions.map((q, i) => {
        const raw = byId[q.id]
        const shown = q.secret
          ? raw
            ? '••••••'
            : cancelled
              ? '—'
              : '…'
          : (raw ?? (cancelled ? '—' : '…'))
        return (
          <div key={q.id} className="ask-tool-item">
            <div className="ask-tool-qlabel">Question {i + 1}</div>
            <div className="ask-tool-qtext">{q.question}</div>
            <div className="ask-tool-atext">{shown}</div>
          </div>
        )
      })}
    </div>
  )
}

export function ChatDrawer({ width }: { width?: number }): React.JSX.Element {
  const activeProject = useAppStore((s) => s.activeProject)
  const activeNoteId = useAppStore((s) => s.activeNoteId)
  const activeScheduleId = useAppStore((s) => s.activeScheduleId)
  const activeKanbanCardId = useAppStore((s) => s.activeKanbanCardId)
  const notes = useAppStore((s) => s.notes)
  const kanban = useAppStore((s) => s.kanban)
  const setActiveKanbanCard = useAppStore((s) => s.setActiveKanbanCard)
  const projectFileEntries = useAppStore((s) => s.projectFileEntries)
  const refreshFiles = useAppStore((s) => s.refreshFiles)
  const messages = useAppStore((s) =>
    s.activeProject ? s.chatMessages[s.activeProject] : undefined
  )
  const chatBusy = useAppStore((s) => s.chatBusy)
  const chatStreamProject = useAppStore((s) => s.chatStreamProject)
  const chatWaitRuns = useAppStore((s) => s.chatWaitRuns)
  const appendChatMessage = useAppStore((s) => s.appendChatMessage)
  const setChatBusy = useAppStore((s) => s.setChatBusy)
  const setChatStreamProject = useAppStore((s) => s.setChatStreamProject)
  const setChatWaitRuns = useAppStore((s) => s.setChatWaitRuns)
  const sessions = useAppStore((s) =>
    s.activeProject ? (s.chatSessions[s.activeProject] ?? NO_SESSIONS) : NO_SESSIONS
  )
  const newChat = useAppStore((s) => s.newChat)
  const openChat = useAppStore((s) => s.openChat)
  const openSettings = useAppStore((s) => s.openSettings)
  const openSkillEditor = useAppStore((s) => s.openSkillEditor)
  const settingsOpen = useAppStore((s) => s.settingsOpen)
  const loadChatSessions = useAppStore((s) => s.loadChatSessions)
  const getActiveSessionId = useAppStore((s) => s.getActiveSessionId)
  const chatTitle = useAppStore((s) =>
    s.activeProject ? (s.chatTitles[s.activeProject] ?? '') : ''
  )
  const setChatTitle = useAppStore((s) => s.setChatTitle)
  const renameChat = useAppStore((s) => s.renameChat)
  const deleteChat = useAppStore((s) => s.deleteChat)
  const openTraceViewer = useAppStore((s) => s.openTraceViewer)
  const selectNote = useAppStore((s) => s.selectNote)
  const selectSchedule = useAppStore((s) => s.selectSchedule)
  const schedules = useAppStore((s) => s.schedules)
  const moduleRuns = useAppStore((s) =>
    s.activeProject ? (s.moduleRuns[s.activeProject] ?? NO_MODULE_RUNS) : NO_MODULE_RUNS
  )
  const setTab = useAppStore((s) => s.setTab)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyIndex, setHistoryIndex] = useState(0)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [historyPos, setHistoryPos] = useState<{ top: number; right: number } | null>(null)
  const historyBtnRef = useRef<HTMLButtonElement>(null)

  function closeHistory(): void {
    setHistoryOpen(false)
    setRenamingId(null)
    setRenameValue('')
    setHistoryPos(null)
  }

  function openHistory(): void {
    const el = historyBtnRef.current
    if (el) {
      const rect = el.getBoundingClientRect()
      setHistoryPos({ top: rect.bottom + 4, right: Math.max(0, window.innerWidth - rect.right) })
    }
    setHistoryIndex(0)
    setHistoryOpen(true)
    if (activeProject) void loadChatSessions(activeProject)
  }

  const [input, setInput] = useState('')
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({})
  const [mention, setMention] = useState<{
    kind: 'note' | 'kanban' | 'file'
    start: number
    query: string
  } | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [dirEntries, setDirEntries] = useState<Record<string, FileEntry[]>>({})
  const [dragActive, setDragActive] = useState(false)
  const [skillList, setSkillList] = useState<SkillList | null>(null)
  const [slashIndex, setSlashIndex] = useState(0)
  const [slashDismissed, setSlashDismissed] = useState(false)
  const [nav, setNav] = useState<{ entries: string[]; index: number } | null>(null)
  const [showJumpDown, setShowJumpDown] = useState(false)
  const [bubbleMenu, setBubbleMenu] = useState<{
    x: number
    y: number
    content: string
    role: string
    selectionText: string | null
    bubbleEl: HTMLElement | null
  } | null>(null)
  const bubbleMenuRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const prevBusy = useRef(false)
  const stopDelayRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [aiReady, setAiReady] = useState(false)
  const [activeModel, setActiveModel] = useState('')
  const [activeProfileName, setActiveProfileName] = useState('')
  const [activeProfileId, setActiveProfileId] = useState('')
  const [aiConfig, setAiConfig] = useState<AIConfig | null>(null)
  const [profileMenuPos, setProfileMenuPos] = useState<{ bottom: number; right: number } | null>(
    null
  )
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [profileCursor, setProfileCursor] = useState(0)
  const openedAtRef = useRef<number | null>(null)
  const firstKeyIgnoredRef = useRef(false)
  const [traceExists, setTraceExists] = useState(false)
  const profileNameBtnRef = useRef<HTMLButtonElement>(null)

  const chatBubbleOriginRef = useRef<Element | null>(null)
  const chatBubbleLockRef = useRef<Element[]>([])
  const chatBubbleBodyPrevRef = useRef<{ userSelect: string; webkitUserSelect: string } | null>(
    null
  )
  useEffect(() => {
    const scrollEl = scrollRef.current
    const lockOtherBubbles = (origin: Element | null): void => {
      if (!origin) return
      const drawerEl = document.querySelector('.chat-drawer') as HTMLElement | null
      const bodyEl = document.body as unknown as HTMLElement
      chatBubbleLockRef.current = []
      chatBubbleBodyPrevRef.current = {
        userSelect: bodyEl.style.userSelect,
        webkitUserSelect: (bodyEl.style as unknown as Record<string, string>).webkitUserSelect ?? ''
      }
      bodyEl.style.userSelect = 'none'
      ;(bodyEl.style as unknown as Record<string, string>).webkitUserSelect = 'none'
      if (drawerEl) {
        drawerEl.dataset.prevUserSelect = drawerEl.style.userSelect
        drawerEl.dataset.prevWebkitUserSelect = (
          drawerEl.style as unknown as Record<string, string>
        ).webkitUserSelect as string
        drawerEl.style.userSelect = 'none'
        ;(drawerEl.style as unknown as Record<string, string>).webkitUserSelect = 'none'
        chatBubbleLockRef.current.push(drawerEl)
      }
      if (!scrollEl) return
      const all = Array.from(scrollEl.querySelectorAll('.chat-msg')) as Element[]
      for (const el of all) {
        if (el !== origin) {
          const he = el as HTMLElement
          he.dataset.prevUserSelect = he.style.userSelect
          he.dataset.prevWebkitUserSelect = (he.style as unknown as Record<string, string>)[
            'webkitUserSelect'
          ] as string
          he.style.userSelect = 'none'
          ;(he.style as unknown as Record<string, string>).webkitUserSelect = 'none'
          chatBubbleLockRef.current.push(el)
        }
      }
      const heOrigin = origin as HTMLElement
      heOrigin.style.userSelect = 'text'
      ;(heOrigin.style as unknown as Record<string, string>).webkitUserSelect = 'text'
      chatBubbleLockRef.current.push(heOrigin)
    }
    const unlockBubbles = (): void => {
      const bodyEl = document.body as unknown as HTMLElement
      if (chatBubbleBodyPrevRef.current) {
        bodyEl.style.userSelect = chatBubbleBodyPrevRef.current.userSelect
        ;(bodyEl.style as unknown as Record<string, string>).webkitUserSelect =
          chatBubbleBodyPrevRef.current.webkitUserSelect
        chatBubbleBodyPrevRef.current = null
      } else {
        bodyEl.style.userSelect = ''
        ;(bodyEl.style as unknown as Record<string, string>).webkitUserSelect = ''
      }
      for (const el of chatBubbleLockRef.current) {
        const he = el as HTMLElement
        const prev = he.dataset.prevUserSelect
        const prevWebkit = he.dataset.prevWebkitUserSelect
        he.style.userSelect = prev ?? ''
        ;(he.style as unknown as Record<string, string>).webkitUserSelect = prevWebkit ?? ''
        delete he.dataset.prevUserSelect
        delete he.dataset.prevWebkitUserSelect
      }
      chatBubbleLockRef.current = []
    }
    const onMouseDown = (e: MouseEvent): void => {
      if (e.button !== 0) return
      const target = e.target as Element | null
      const bubble = target?.closest?.('.chat-msg') ?? null
      chatBubbleOriginRef.current = bubble
      if (bubble) lockOtherBubbles(bubble)
    }
    const onMouseUp = (): void => {
      unlockBubbles()
    }
    const onSelectionChange = (): void => {
      const sel = window.getSelection()
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return
      const anchorNode = sel.anchorNode
      const focusNode = sel.focusNode
      if (!anchorNode || !focusNode) return
      const anchorEl =
        anchorNode instanceof Element ? anchorNode : (anchorNode.parentElement as Element | null)
      const focusEl =
        focusNode instanceof Element ? focusNode : (focusNode.parentElement as Element | null)
      const anchorBubble = anchorEl?.closest?.('.chat-msg')
      const focusBubble = focusEl?.closest?.('.chat-msg')
      const inChatDrawer =
        anchorEl?.closest?.('.chat-drawer') != null || focusEl?.closest?.('.chat-drawer') != null
      if (!inChatDrawer) return
      if (anchorBubble && focusBubble && anchorBubble !== focusBubble) {
        const origin = chatBubbleOriginRef.current ?? anchorBubble
        if (!origin) return
        const range = document.createRange()
        range.selectNodeContents(origin)
        sel.removeAllRanges()
        sel.addRange(range)
        return
      }
      if (!anchorBubble && focusBubble) {
        const range = document.createRange()
        range.selectNodeContents(focusBubble)
        sel.removeAllRanges()
        sel.addRange(range)
        return
      }
      if (anchorBubble && !focusBubble) {
        const range = document.createRange()
        range.selectNodeContents(anchorBubble)
        sel.removeAllRanges()
        sel.addRange(range)
      }
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a' && !e.shiftKey && !e.altKey) {
        const ae = document.activeElement as HTMLElement | null
        if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable))
          return
        const sel = window.getSelection()
        const node = sel?.anchorNode as Node | null
        const el = (
          node instanceof Element ? node : (node?.parentElement as Element | null)
        ) as Element | null
        const bubble = el?.closest?.('.chat-msg') ?? (ae?.closest?.('.chat-msg') as Element | null)
        if (bubble) {
          e.preventDefault()
          const range = document.createRange()
          range.selectNodeContents(bubble)
          sel?.removeAllRanges()
          sel?.addRange(range)
          return
        }
        const inChatDrawer =
          el?.closest?.('.chat-drawer') != null || ae?.closest?.('.chat-drawer') != null
        if (inChatDrawer) {
          e.preventDefault()
          return
        }
        const inApp = ae === document.body || ae === document.documentElement || ae == null
        if (inApp) e.preventDefault()
      }
    }
    if (scrollEl) scrollEl.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mouseup', onMouseUp)
    document.addEventListener('selectionchange', onSelectionChange)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      if (scrollEl) scrollEl.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mouseup', onMouseUp)
      document.removeEventListener('selectionchange', onSelectionChange)
      window.removeEventListener('keydown', onKeyDown)
      unlockBubbles()
    }
  }, [])

  function onBubbleContextMenu(e: React.MouseEvent, content: string, role: string): void {
    e.preventDefault()
    e.stopPropagation()
    const sel = window.getSelection()
    let selectionText: string | null = null
    if (sel && !sel.isCollapsed) {
      const text = sel.toString()
      if (text.trim()) {
        const anchorNode = sel.anchorNode
        const focusNode = sel.focusNode
        const anchorEl =
          anchorNode instanceof Element ? anchorNode : (anchorNode?.parentElement as Element | null)
        const focusEl =
          focusNode instanceof Element ? focusNode : (focusNode?.parentElement as Element | null)
        const bubbleEl = (e.currentTarget as HTMLElement).closest('.chat-msg')
        const anchorBubble = anchorEl?.closest?.('.chat-msg')
        const focusBubble = focusEl?.closest?.('.chat-msg')
        if (bubbleEl && anchorBubble === bubbleEl && focusBubble === bubbleEl) {
          selectionText = text
        } else if (text && bubbleEl && (anchorBubble === bubbleEl || focusBubble === bubbleEl)) {
          selectionText = text
        }
      }
    }
    const x = Math.min(e.clientX, window.innerWidth - 240)
    const y = Math.min(e.clientY, window.innerHeight - 160)
    const bubbleEl = (e.currentTarget as HTMLElement).closest('.chat-msg') as HTMLElement | null
    setBubbleMenu({ x, y, content, role, selectionText, bubbleEl })
  }

  function selectAllInBubble(): void {
    const bubbleEl = bubbleMenu?.bubbleEl
    if (!bubbleEl) return
    const range = document.createRange()
    range.selectNodeContents(bubbleEl)
    const sel = window.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(range)
    setBubbleMenu(null)
  }

  async function copyToClipboard(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    setBubbleMenu(null)
  }

  function pasteToPrompt(text: string): void {
    setInput(text)
    setBubbleMenu(null)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(text.length, text.length)
      }
    })
  }

  useEffect(() => {
    if (!bubbleMenu) return
    const onClick = (): void => setBubbleMenu(null)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setBubbleMenu(null)
    }
    window.addEventListener('click', onClick)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', onClick)
      window.removeEventListener('keydown', onKey)
    }
  }, [bubbleMenu])

  useEffect(() => {
    if (!bubbleMenu) return
    const el = bubbleMenuRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const margin = 8
    let nx = bubbleMenu.x
    let ny = bubbleMenu.y
    if (rect.right > window.innerWidth - margin)
      nx = Math.max(margin, window.innerWidth - rect.width - margin)
    if (rect.bottom > window.innerHeight - margin)
      ny = Math.max(margin, window.innerHeight - rect.height - margin)
    if (rect.left < margin) nx = margin
    if (rect.top < margin) ny = margin
    if (nx !== bubbleMenu.x || ny !== bubbleMenu.y) {
      requestAnimationFrame(() =>
        setBubbleMenu((prev) => (prev ? { ...prev, x: nx, y: ny } : null))
      )
    }
  }, [bubbleMenu])

  useEffect(() => {
    let cancelled = false
    window.ptnotes.ai.getConfig().then((cfg) => {
      if (cancelled) return
      const local = /localhost|127\.0\.0\.1/.test(cfg.baseUrl || '')
      const key = (cfg.apiKey || '').trim()
      setAiReady(!!cfg.model.trim() && (!!key || !!local || !cfg.baseUrl.trim()))
    })
    window.ptnotes.ai.getProfiles().then((cfg) => {
      if (cancelled) return
      setAiConfig(cfg)
      setActiveProfileId(cfg.activeProfileId)
      const active = cfg.profiles.find((p) => p.id === cfg.activeProfileId)
      setActiveProfileName(active?.name ?? '')
      setActiveModel(active?.model ?? '')
    })
    return () => {
      cancelled = true
    }
  }, [settingsOpen])

  useEffect(() => {
    return () => {
      if (stopDelayRef.current) clearTimeout(stopDelayRef.current)
    }
  }, [])

  const profiles = useMemo(() => aiConfig?.profiles ?? [], [aiConfig])

  const switchProfile = useCallback(
    async (id: string): Promise<void> => {
      if (!aiConfig) return
      if (id === activeProfileId) {
        closeProfileMenu()
        return
      }
      closeProfileMenu()
      try {
        const saved = await window.ptnotes.ai.saveProfiles({ ...aiConfig, activeProfileId: id })
        setAiConfig(saved)
        setActiveProfileId(saved.activeProfileId)
        const active = saved.profiles.find((p) => p.id === saved.activeProfileId)
        setActiveProfileName(active?.name ?? '')
        setActiveModel(active?.model ?? '')
      } catch {
        // ignore switch failures
      }
    },
    [aiConfig, activeProfileId]
  )

  function openProfileMenu(): void {
    const el = profileNameBtnRef.current
    if (el) {
      const rect = el.getBoundingClientRect()
      // anchor the popup's bottom edge just above the button so it hugs the
      // statusbar regardless of how many profile rows it contains
      setProfileMenuPos({
        bottom: Math.max(4, window.innerHeight - rect.top + 4),
        right: Math.max(0, window.innerWidth - rect.right)
      })
    }
    const idx = profiles.findIndex((p) => p.id === activeProfileId)
    setProfileCursor(idx >= 0 ? idx : 0)
    openedAtRef.current = performance.now()
    firstKeyIgnoredRef.current = false
    setProfileMenuOpen(true)
  }

  // Up/Down move the cursor, Enter selects it, Escape cancels; either way the
  // conversation input gets focus back so typing resumes immediately
  useEffect(() => {
    if (!profileMenuOpen) return
    function onKey(e: KeyboardEvent): void {
      if (document.querySelector('.modal-overlay, .menu-overlay, .command-palette-backdrop')) return
      // Grace period: ignore only the first key within 100ms of opening — the
      // same Enter/Escape that opened the popup (slash keydown) arrives on
      // window right after attach. Any later key is honored immediately.
      if (
        openedAtRef.current !== null &&
        performance.now() - openedAtRef.current < 100 &&
        !firstKeyIgnoredRef.current
      ) {
        firstKeyIgnoredRef.current = true
        return
      }
      openedAtRef.current = null
      const n = profiles.length
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (n === 0) return
        const delta = e.key === 'ArrowDown' ? 1 : -1
        setProfileCursor((c) => Math.max(0, Math.min(n - 1, c + delta)))
      } else if (e.key === 'Enter') {
        const p = profiles[profileCursor]
        if (!p) return
        e.preventDefault()
        closeProfileMenu()
        textareaRef.current?.focus()
        void switchProfile(p.id)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        closeProfileMenu()
        textareaRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [profileMenuOpen, profiles, profileCursor, switchProfile])

  function closeProfileMenu(): void {
    setProfileMenuOpen(false)
  }

  useEffect(() => {
    if (!profileMenuOpen) return
    const el = document.querySelector('.chat-profile-item.cursor')
    el?.scrollIntoView({ block: 'nearest' })
  }, [profileCursor, profileMenuOpen])

  const list = useMemo(() => messages ?? [], [messages])

  const usageTotal = useMemo(() => sumUsage(list), [list])

  const userHistory = useMemo(
    () =>
      list.filter((m) => m.role === 'user' && m.content.trim().length > 0).map((m) => m.content),
    [list]
  )

  const fileMentionDir = mention?.kind === 'file' ? parseFileToken(mention.query).dir : null

  useEffect(() => {
    if (!fileMentionDir || !activeProject) return
    if (dirEntries[fileMentionDir]) return
    let cancelled = false
    void window.ptnotes.files
      .listEntries(activeProject, fileMentionDir)
      .then((entries) => {
        if (!cancelled) setDirEntries((prev) => ({ ...prev, [fileMentionDir]: entries }))
      })
      .catch(() => {
        if (!cancelled) setDirEntries((prev) => ({ ...prev, [fileMentionDir]: [] }))
      })
    return () => {
      cancelled = true
    }
  }, [fileMentionDir, activeProject, dirEntries])

  const mentionItems = useMemo<(NoteMeta | KanbanCard | FileMentionItem)[]>(() => {
    if (!mention) return []
    const q = mention.query.toLowerCase()
    if (mention.kind === 'kanban') {
      return (kanban?.cards ?? []).filter((c) => c.title.toLowerCase().includes(q))
    }
    if (mention.kind === 'file') {
      const { dir, filter } = parseFileToken(mention.query)
      const q = filter.toLowerCase()
      const entries = dir ? (dirEntries[dir] ?? []) : projectFileEntries
      return entries
        .filter((e) => e.name.toLowerCase().includes(q))
        .map((e) => ({ name: e.name, path: dir ? `${dir}/${e.name}` : e.name, isDir: e.isDir }))
    }
    const filtered = notes.filter(
      (n) =>
        n.name.toLowerCase().includes(q) ||
        (n.folder ? `${n.folder}/${n.name}`.toLowerCase().includes(q) : false)
    )
    const active = notes.find((n) => n.id === activeNoteId)
    if (mention.query === '' && active) {
      return [active, ...filtered.filter((n) => n.id !== active.id)]
    }
    return filtered
  }, [mention, notes, kanban, projectFileEntries, dirEntries, activeNoteId])

  const mentionName = (item: NoteMeta | KanbanCard | FileMentionItem): string =>
    'name' in item ? item.name : item.title

  const commands = useMemo<SlashCommand[]>(
    () =>
      activeProject
        ? [...builtinSlashCommands, ...buildSkillCommandList(skillList, builtinSlashNames)]
        : builtinSlashCommands,
    [skillList, activeProject]
  )

  const slashToken = useMemo(() => extractSlashToken(input), [input])

  const slashItems = useMemo<SlashCommand[]>(() => {
    if (slashToken === null || slashDismissed) return []
    return filterSlashCommands(commands, slashToken).slice(0, MAX_COMMAND_ROWS)
  }, [slashToken, commands, slashDismissed])

  function focusInput(): void {
    const el = textareaRef.current
    if (el && !el.disabled) el.focus()
  }

  useEffect(() => {
    if (!historyOpen) return
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        closeHistory()
        focusInput()
        return
      }
      if (renamingId !== null) return
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setHistoryIndex((i) => Math.min(i + 1, Math.max(0, sessions.length - 1)))
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setHistoryIndex((i) => Math.max(i - 1, 0))
        return
      }
      if (e.key === 'Enter' && sessions.length > 0) {
        e.preventDefault()
        const s = sessions[Math.min(historyIndex, sessions.length - 1)]
        if (s && activeProject) void openChat(activeProject, s.sessionId)
        closeHistory()
        focusInput()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [historyOpen, sessions, historyIndex, renamingId, activeProject, openChat])

  useEffect(() => {
    if (!historyOpen || sessions.length === 0) return
    const items = document.querySelectorAll('.chat-history-item')
    const active = items[Math.min(historyIndex, sessions.length - 1)]
    active?.scrollIntoView({ block: 'nearest' })
  }, [historyOpen, historyIndex, sessions.length])

  useEffect(() => {
    focusInput()
  }, [])

  const chatOpen = useAppStore((s) => s.chatOpen)
  const prevChatOpen = useRef(false)
  useEffect(() => {
    if (chatOpen && !prevChatOpen.current) focusInput()
    prevChatOpen.current = chatOpen
  }, [chatOpen])

  useEffect(() => {
    if (prevBusy.current && !chatBusy) {
      focusInput()
      if (activeProject) {
        window.ptnotes.skills
          .list(activeProject)
          .then(setSkillList)
          .catch(() => {})
      }
    }
    prevBusy.current = chatBusy
  }, [chatBusy, activeProject])

  // Trace button state: re-check when the session changes or an AI run ends
  const activeSessionId = activeProject ? getActiveSessionId(activeProject) : null
  useEffect(() => {
    if (!activeProject || !activeSessionId) return
    let cancelled = false
    window.ptnotes.chat
      .traceExists(activeProject, activeSessionId)
      .then((ok) => {
        if (!cancelled) setTraceExists(ok)
      })
      .catch(() => {
        if (!cancelled) setTraceExists(false)
      })
    return () => {
      cancelled = true
    }
  }, [activeProject, getActiveSessionId, chatBusy, activeSessionId])

  useEffect(() => {
    if (!activeProject) return
    let cancelled = false
    window.ptnotes.skills
      .list(activeProject)
      .then((list) => {
        if (!cancelled) setSkillList(list)
      })
      .catch(() => {
        if (!cancelled) setSkillList(null)
      })
    return () => {
      cancelled = true
    }
  }, [activeProject, settingsOpen])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [list, chatBusy])

  function onScroll(e: React.UIEvent<HTMLDivElement>): void {
    const el = e.currentTarget
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    setShowJumpDown(!atBottom)
  }

  function jumpToBottom(): void {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
    setShowJumpDown(false)
  }

  function updateMention(value: string, sel: number): void {
    const before = value.slice(0, sel)
    const at = before.lastIndexOf('@')
    const bang = before.lastIndexOf('!')
    const hash = before.lastIndexOf('#')
    const last = Math.max(at, bang, hash)
    if (last === -1) {
      setMention(null)
      return
    }
    const token = before.slice(last + 1)
    if (last === at || last === bang) {
      if (token.includes(' ')) {
        setMention(null)
        return
      }
      setMention(
        last === at
          ? { kind: 'note', start: last, query: token }
          : { kind: 'kanban', start: last, query: token }
      )
    } else {
      if (fileTokenHasBareSpace(token)) {
        setMention(null)
        return
      }
      if (!mention || mention.kind !== 'file' || mention.start !== last) {
        void refreshFiles()
      }
      setMention({ kind: 'file', start: last, query: token })
    }
    setMentionIndex(0)
  }

  function insertMention(item: NoteMeta | KanbanCard | FileMentionItem): void {
    if (!mention) return
    const before = input.slice(0, mention.start)
    const after = input.slice(mention.start + 1 + mention.query.length)
    if (mention.kind === 'file' && 'path' in item && item.isDir) {
      drillIntoFolder(item, before, after)
      return
    }
    const isCard = !('name' in item)
    const token =
      mention.kind === 'kanban'
        ? `kanban:${isCard ? item.id : mentionName(item)} `
        : mention.kind === 'file'
          ? `file:${'path' in item ? item.path : mentionName(item)} `
          : `note:${
              'folder' in item && item.folder ? `${item.folder}/${item.name}` : mentionName(item)
            } `
    setInput(`${before}${token}${after}`)
    setMention(null)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (el) {
        const pos = before.length + token.length
        el.focus()
        el.setSelectionRange(pos, pos)
      }
    })
  }

  /** Replace the current `#token` with `#folder/` and keep the popup open on that folder. */
  function drillIntoFolder(item: FileMentionItem, before: string, after: string): void {
    const token = `#${encodeFileToken(item.path)}/`
    const next = `${before}${token}${after}`
    const caret = before.length + token.length
    setInput(next)
    updateMention(next, caret)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(caret, caret)
      }
    })
  }

  function commandFromInput(value: string): SlashCommand | undefined {
    if (!value.startsWith('/')) return undefined
    const first = value.slice(1).split(/\s+/)[0]
    if (!first) return undefined
    return commands.find((c) => c.name === first)
  }

  function runCommand(cmd: SlashCommand, args: string): void {
    setInput('')
    setMention(null)
    setSlashDismissed(true)
    if (cmd.action) {
      const ctx: SlashCommandContext = {
        project: activeProject,
        newChat: (p: string) => newChat(p),
        openAiSettings: () => openSettings('ai'),
        openModelPopup: openProfileMenu
      }
      void cmd.action(ctx)
      return
    }
    const message = buildSkillMessage(cmd.name, cmd.scope ?? 'project', args)
    void send(message)
  }

  function acceptSlash(run: boolean, item?: SlashCommand): void {
    const cmd = item ?? slashItems[slashIndex] ?? slashItems[0]
    if (!cmd) return
    const nextInput = `/${cmd.name}${run ? '' : ' '}`
    setInput(nextInput)
    setSlashDismissed(true)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (el) {
        el.focus()
        const pos = nextInput.length
        el.setSelectionRange(pos, pos)
      }
    })
    if (run) {
      runCommand(cmd, '')
    }
  }

  async function send(textOverride?: string): Promise<void> {
    const project = activeProject
    const text = (textOverride ?? input).trim()
    if (!text || !project || chatBusy) return

    const isFirstMessage = list.length === 0
    const history = list
    const sessionId = getActiveSessionId(project)
    const userMsg: ChatMessage = { id: newUid(), role: 'user', content: text, toolCalls: [] }
    const assistantMsg: ChatMessage = {
      id: newUid(),
      role: 'assistant',
      content: '',
      toolCalls: []
    }
    appendChatMessage(project, userMsg)
    appendChatMessage(project, assistantMsg)
    if (isFirstMessage) {
      setChatTitle(project, deriveLocalTitle(text))
    }
    setInput('')
    setNav(null)
    setMention(null)
    setChatBusy(true)
    setChatStreamProject(project)
    setChatWaitRuns([])
    try {
      await window.ptnotes.ai.send(
        project,
        sessionId ?? '',
        text,
        history,
        activeNoteId,
        activeScheduleId,
        activeKanbanCardId
      )
    } finally {
      await saveCurrent(project)
      stopDelayRef.current = setTimeout(() => {
        stopDelayRef.current = null
        setChatBusy(false)
        setChatStreamProject(null)
        setChatWaitRuns([])
      }, 1000)
    }
    if (isFirstMessage) {
      void refineTitle(project, text)
    }
  }

  function onDragOver(e: React.DragEvent): void {
    if (chatBusy || !activeProject) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setDragActive(true)
  }

  function onDragLeave(e: React.DragEvent): void {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return
    setDragActive(false)
  }

  function onDrop(e: React.DragEvent): void {
    e.preventDefault()
    setDragActive(false)
    const project = activeProject
    if (chatBusy || !project) return
    const dropped = Array.from(e.dataTransfer.files)
    if (dropped.length === 0) return
    void (async () => {
      const tokens: string[] = []
      for (const file of dropped) {
        const path = window.ptnotes.files.getPathForFile(file)
        try {
          // Web UI: no dropped-file paths — send the bytes instead.
          const savedPath = path
            ? await window.ptnotes.files.copyToProject(project, path, file.name)
            : await window.ptnotes.files.copyBufferToProject(
                project,
                file.name,
                new Uint8Array(await file.arrayBuffer())
              )
          const idx = Math.max(savedPath.lastIndexOf('/'), savedPath.lastIndexOf('\\'))
          const fileName = idx === -1 ? savedPath : savedPath.slice(idx + 1)
          tokens.push(`file:${fileName}`)
        } catch (err) {
          console.error('Skipped unsupported file:', file.name, err)
        }
      }
      if (tokens.length === 0) {
        window.alert(
          'No supported files added. PDFs, Word (.docx), Excel (.xlsx/.xlsm) and text files (markdown, JSON, logs, YAML, plain text) can be added.'
        )
        return
      }
      await refreshFiles()
      const insert = `${tokens.join(' ')} `
      setInput((prev) => (prev ? `${prev.trimEnd()} ${insert}` : insert))
      setMention(null)
      requestAnimationFrame(() => {
        const el = textareaRef.current
        if (el) {
          el.focus()
          const pos = el.value.length
          el.setSelectionRange(pos, pos)
        }
      })
    })()
  }

  async function refineTitle(project: string, text: string): Promise<void> {
    const sessionId = getActiveSessionId(project)
    if (!sessionId) return
    let aiTitle = ''
    try {
      aiTitle = (await window.ptnotes.ai.generateTitle(project, sessionId, text)).trim()
    } catch {
      aiTitle = ''
    }
    if (!aiTitle) return
    aiTitle = aiTitle.replace(/^["“”']+|["“”']+$/g, '').trim()
    if (!aiTitle) return
    setChatTitle(project, aiTitle)
    await renameChat(project, sessionId, aiTitle)
  }

  async function saveCurrent(project: string): Promise<void> {
    const sessionId = getActiveSessionId(project)
    if (!sessionId) return
    const msgs = useAppStore.getState().chatMessages[project]
    if (!msgs || msgs.length === 0) return
    await window.ptnotes.chat.write(project, {
      sessionId,
      title: useAppStore.getState().chatTitles[project] ?? undefined,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: msgs
    })
    await loadChatSessions(project)
  }

  async function stop(): Promise<void> {
    if (stopDelayRef.current) {
      clearTimeout(stopDelayRef.current)
      stopDelayRef.current = null
    }
    const project = chatStreamProject ?? activeProject
    if (!project) return
    await window.ptnotes.ai.stop(project)
    useAppStore.getState().updateLastAssistantMessage(project, (m) => ({
      ...m,
      toolCalls: (m.toolCalls ?? []).map((t) =>
        t.ok === undefined ? { ...t, status: undefined } : t
      )
    }))
    setChatBusy(false)
    setChatStreamProject(null)
    setChatWaitRuns([])
  }

  async function openNote(noteName: string): Promise<void> {
    if (!activeProject) return
    const note = resolveNoteByName(notes, noteName, { substring: true })
    if (!note) return
    await selectNote(note.id)
    setTab('notes')
  }

  async function openSchedule(planName: string): Promise<void> {
    if (!activeProject) return
    const plan =
      schedules.find((s) => s.id === planName) ??
      schedules.find((s) => s.name === planName) ??
      schedules.find((s) => s.name.includes(planName))
    if (!plan) return
    await selectSchedule(plan.id)
    setTab('planner')
  }

  function openKanbanCard(ref: string): void {
    if (!activeProject || !kanban) return
    const q = ref.trim().toLowerCase()
    const card =
      kanban.cards.find((c) => c.id.toLowerCase() === q) ??
      kanban.cards.find((c) => c.title.toLowerCase() === q) ??
      kanban.cards.find((c) => {
        const t = c.title.toLowerCase()
        return t.includes(q) || q.includes(t)
      })
    if (!card) return
    setTab('kanban')
    setActiveKanbanCard(card.id)
  }

  function openFile(fileName: string): void {
    if (!activeProject) return
    void window.ptnotes.files.revealByName(activeProject, fileName)
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    const mod = (IS_MAC ? e.metaKey : e.ctrlKey) && e.shiftKey
    if (mod && !e.altKey) {
      const key = e.key.toLowerCase()
      if (key === 'n') {
        e.preventDefault()
        closeHistory()
        if (!chatBusy && activeProject) {
          void (async () => {
            await newChat(activeProject)
            focusInput()
          })()
        }
        return
      }
      if (key === 'h') {
        e.preventDefault()
        if (historyOpen) {
          closeHistory()
          focusInput()
        } else {
          openHistory()
          textareaRef.current?.blur()
        }
        return
      }
    }
    if (historyOpen) return
    if (e.ctrlKey && !e.metaKey && !e.altKey) {
      const el = scrollRef.current
      if (e.key === 'Home' || e.key === 'End' || e.key === 'PageUp' || e.key === 'PageDown') {
        e.preventDefault()
        if (!el) return
        if (e.key === 'Home') {
          el.scrollTo({ top: 0, behavior: 'auto' })
        } else if (e.key === 'End') {
          el.scrollTo({ top: el.scrollHeight, behavior: 'auto' })
        } else {
          const delta = el.clientHeight * 0.8
          el.scrollTo({
            top: e.key === 'PageUp' ? el.scrollTop - delta : el.scrollTop + delta,
            behavior: 'auto'
          })
        }
        return
      }
    }
    if (slashItems.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSlashIndex((i) => (i + 1) % slashItems.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSlashIndex((i) => (i - 1 + slashItems.length) % slashItems.length)
        return
      }
      if (e.key === 'Tab') {
        e.preventDefault()
        acceptSlash(false)
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        acceptSlash(true)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setSlashDismissed(true)
        return
      }
    }
    if (mentionItems.length > 0) {
      if (e.key === '/' && mention?.kind === 'file') {
        const item = mentionItems[mentionIndex]
        if (item && 'path' in item && item.isDir) {
          e.preventDefault()
          insertMention(item)
          return
        }
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setMentionIndex((i) => (i + 1) % mentionItems.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setMentionIndex((i) => (i - 1 + mentionItems.length) % mentionItems.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        insertMention(mentionItems[mentionIndex]!)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setMention(null)
        return
      }
    }
    if (e.key === 'ArrowUp') {
      if (userHistory.length === 0) return
      if (!nav && input !== '') return
      e.preventDefault()
      if (!nav) {
        const entries = [...userHistory]
        setNav({ entries, index: entries.length - 1 })
        setInput(entries[entries.length - 1]!)
      } else if (nav.index > 0) {
        setNav({ ...nav, index: nav.index - 1 })
        setInput(nav.entries[nav.index - 1]!)
      }
      return
    }
    if (e.key === 'ArrowDown') {
      if (!nav) return
      e.preventDefault()
      if (nav.index < nav.entries.length - 1) {
        setNav({ ...nav, index: nav.index + 1 })
        setInput(nav.entries[nav.index + 1]!)
      } else {
        setNav(null)
        setInput('')
      }
      return
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      const cmd = commandFromInput(input)
      if (cmd) {
        const first = input.slice(1).split(/\s+/)[0]
        const args = input.slice(1 + first.length).trim()
        runCommand(cmd, args)
      } else {
        void send()
      }
    }
  }

  return (
    <aside
      className="chat-drawer"
      style={width ? { width } : undefined}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="chat-header">
        <span className="chat-header-title" title={chatTitle || 'AI Assistant'}>
          {chatTitle || 'AI Assistant'}
        </span>
        <div className="chat-header-actions">
          <div className="chat-history-wrap">
            <button
              ref={historyBtnRef}
              className="btn small ghost"
              onClick={() => {
                if (historyOpen) {
                  closeHistory()
                } else {
                  openHistory()
                }
              }}
              title="Chat history"
            >
              <MdiIcon path={mdiHistory} size={16} />
            </button>
            {historyOpen &&
              createPortal(
                <>
                  <div className="chat-history-overlay" onClick={closeHistory} />
                  <div className="chat-history" style={historyPos ?? { top: 0, right: 0 }}>
                    {sessions.length === 0 && (
                      <div className="chat-history-empty">No past chats</div>
                    )}
                    {sessions.map((s, index) => (
                      <div
                        key={s.sessionId}
                        className={
                          index === Math.min(historyIndex, sessions.length - 1)
                            ? 'chat-history-item active'
                            : 'chat-history-item'
                        }
                        onMouseMove={() => setHistoryIndex(index)}
                      >
                        {renamingId === s.sessionId ? (
                          <div className="chat-history-rename">
                            <input
                              autoFocus
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  if (activeProject) {
                                    void renameChat(activeProject, s.sessionId, renameValue.trim())
                                  }
                                  setRenamingId(null)
                                } else if (e.key === 'Escape') {
                                  setRenamingId(null)
                                }
                              }}
                            />
                            <button
                              className="btn small primary"
                              onClick={() => {
                                if (activeProject) {
                                  void renameChat(activeProject, s.sessionId, renameValue.trim())
                                }
                                setRenamingId(null)
                              }}
                            >
                              Save
                            </button>
                          </div>
                        ) : (
                          <button
                            className="chat-history-open"
                            onClick={() => {
                              if (activeProject) void openChat(activeProject, s.sessionId)
                              closeHistory()
                              focusInput()
                            }}
                            title={`${s.title} · ${s.messageCount} message${s.messageCount === 1 ? '' : 's'} · ${new Date(s.createdAt).toLocaleString()}`}
                          >
                            <span className="chat-history-title">{s.title}</span>
                            <span className="chat-history-meta">
                              {s.messageCount} msg · {new Date(s.updatedAt).toLocaleDateString()}
                            </span>
                          </button>
                        )}
                        <button
                          className="chat-history-rename-btn"
                          title="Rename chat"
                          onClick={() => {
                            setRenamingId(s.sessionId)
                            setRenameValue(s.title)
                          }}
                        >
                          <span className="note-menu-icon">
                            <MdiIcon path={mdiPencil} size={16} />
                          </span>
                        </button>
                        <button
                          className="chat-history-rename-btn"
                          title="View raw AI trace"
                          onClick={() =>
                            openTraceViewer({ kind: 'chat', key: s.sessionId, title: s.title })
                          }
                        >
                          <MdiIcon path={mdiTimelineClockOutline} size={16} />
                        </button>
                        <button
                          className="chat-history-rename-btn"
                          title="Delete chat"
                          onClick={() => {
                            if (activeProject) void deleteChat(activeProject, s.sessionId)
                            if (renamingId === s.sessionId) setRenamingId(null)
                          }}
                        >
                          <MdiIcon path={mdiTrashCanOutline} size={16} />
                        </button>
                      </div>
                    ))}
                  </div>
                </>,
                document.body
              )}
          </div>
          <button
            className="btn small ghost"
            disabled={!traceExists}
            onClick={() => {
              if (!activeProject) return
              const id = getActiveSessionId(activeProject)
              if (id) openTraceViewer({ kind: 'chat', key: id, title: chatTitle || 'AI Assistant' })
            }}
            title={traceExists ? 'View AI trace' : 'No AI trace for this chat yet'}
          >
            <MdiIcon path={mdiTimelineClockOutline} size={16} />
          </button>
          <button
            className="btn small ghost"
            onClick={async () => {
              if (!activeProject) return
              await newChat(activeProject)
              focusInput()
            }}
            disabled={chatBusy}
            title="Start a new chat"
          >
            + New Chat
          </button>
        </div>
      </div>

      <div className="chat-scroll" ref={scrollRef} onScroll={onScroll}>
        {!aiReady && (
          <div className="chat-ai-hint">
            <div className="chat-ai-hint-title">AI not configured</div>
            <p className="chat-ai-hint-text">
              Set up an AI provider in Settings to use the chat assistant.
            </p>
            <button className="btn small primary" onClick={() => openSettings('ai')}>
              AI Settings
            </button>
          </div>
        )}
        {list.length === 0 && (
          <div className="chat-empty">
            <p>
              Ask me to create notes, manage kanban cards, or research the web and save findings.
            </p>
            <p className="chat-empty-project">
              Working on: <strong>{activeProject}</strong>
            </p>
            <p className="chat-empty-hint">
              Type / for commands and skills, @ to reference a note, ! to reference a kanban card, #
              to reference a file. Drop PDFs, Word (.docx), Excel (.xlsx/.xlsm) or text files
              (markdown, JSON, logs, YAML, plain text) to add them to the project&apos;s files.
            </p>
          </div>
        )}
        {list.map((m) => (
          <div key={m.id} className={`chat-msg ${m.role}`}>
            <div className="chat-msg-label">{m.role === 'user' ? 'You' : 'Assistant'}</div>
            {m.attachments && m.attachments.length > 0 && (
              <div className="chat-attachments">
                {(m.attachments ?? []).map((a) => (
                  <button
                    key={a.id}
                    className="chat-attachment"
                    title={a.savedPath}
                    onClick={() => void window.ptnotes.files.reveal(a.savedPath)}
                  >
                    <span className="chat-attachment-icon">📎</span>
                    <span className="chat-attachment-name">{a.name}</span>
                    {typeof a.pageCount === 'number' && (
                      <span className="chat-attachment-meta">{a.pageCount} pages</span>
                    )}
                    <span className="chat-attachment-mode">
                      {a.mode === 'extract' ? 'Extracted' : 'Uploaded'}
                    </span>
                    {a.truncated && (
                      <span
                        className="chat-attachment-warn"
                        title="PDF was truncated; the tail was cut off"
                      >
                        ⚠
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
            {m.content &&
              splitContent(m.content)
                .filter((part) => part.type === 'think')
                .map((part, i) => {
                  const streaming =
                    chatBusy && m.id === list[list.length - 1]?.id && isReasoningOpen(m.content)
                  return <ThinkBox key={i} content={part.content} streaming={streaming} />
                })}
            {m.content &&
              splitContent(m.content)
                .filter((part) => part.type === 'text')
                .map((part, i) => {
                  if (m.role === 'assistant' && !m.error) {
                    return (
                      <div
                        key={i}
                        className="chat-msg-content"
                        onContextMenu={(e) => onBubbleContextMenu(e, part.content, m.role)}
                      >
                        <MarkdownContent
                          content={part.content}
                          enableImageZoom
                          onOpenNote={(n) => void openNote(n)}
                          onOpenSkill={(n) => openSkillEditor(n)}
                          onOpenPlan={(n) => void openSchedule(n)}
                          onOpenKanban={(t) => openKanbanCard(t)}
                          onOpenFile={openFile}
                        />
                      </div>
                    )
                  }
                  if (m.role === 'user') {
                    return (
                      <div
                        key={i}
                        onContextMenu={(e) => onBubbleContextMenu(e, part.content, m.role)}
                      >
                        <UserBubble content={part.content} />
                      </div>
                    )
                  }
                  return (
                    <div
                      key={i}
                      className={`chat-msg-content ${m.error ? 'error' : ''}`}
                      onContextMenu={(e) => onBubbleContextMenu(e, part.content, m.role)}
                    >
                      {part.content}
                    </div>
                  )
                })}
            {m.role === 'assistant' && (m.toolCalls?.length ?? 0) > 0 && (
              <div className="chat-tools">
                {(m.toolCalls ?? []).map((tc) => {
                  const st = toolDisplayState(tc)
                  const label = st === 'interrupted' ? 'interrupted' : TOOL_STATE_LABELS[st]
                  return (
                    <div key={tc.id} className={`chat-tool ${st}`}>
                      <div className="chat-tool-header">
                        <button
                          className="chat-tool-toggle-btn"
                          onClick={() =>
                            setExpandedTools((prev) => ({ ...prev, [tc.id]: !prev[tc.id] }))
                          }
                        >
                          <span className="chat-tool-name">
                            {(st === 'receiving' || st === 'running') && (
                              <span className="chat-spinner chat-tool-spin" />
                            )}
                            {st === 'queued' && '⏳ '}
                            {st === 'ok' && '🛠 '}
                            {(st === 'fail' || st === 'interrupted') && '⚠️ '}
                            {tc.name}
                            {label && <span className="chat-tool-state">{label}</span>}
                          </span>
                          <span className="chat-tool-toggle">
                            {expandedTools[tc.id] ? '▲' : '▼'}
                          </span>
                        </button>
                        {(() => {
                          const noteId = noteIdFromToolCall(tc.name, tc.result)
                          return noteId ? (
                            <button
                              className="chat-tool-note"
                              title={`Open note: ${noteId}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                void openNote(noteId)
                              }}
                            >
                              <MdiIcon path={NOTE_LINK_ICON} size={16} /> {noteId}
                            </button>
                          ) : null
                        })()}
                      </div>
                      {expandedTools[tc.id] &&
                        tc.result &&
                        (tc.name === 'ask_user' ? (
                          <AskToolSummary args={tc.args} result={tc.result} />
                        ) : (
                          <pre className="chat-tool-result">{tc.result}</pre>
                        ))}
                      {tc.name === 'start_module' &&
                        (() => {
                          let runId = ''
                          try {
                            runId =
                              (JSON.parse(tc.result ?? '{}') as { runId?: string }).runId ?? ''
                          } catch {
                            /* unparseable start_module result */
                          }
                          const run = runId ? moduleRuns.find((r) => r.runId === runId) : undefined
                          return run ? <ModuleCard run={run} compact defaultExpanded /> : null
                        })()}
                    </div>
                  )
                })}
              </div>
            )}
            {chatBusy &&
              m.id === list[list.length - 1]?.id &&
              m.role === 'assistant' &&
              !m.content &&
              (m.toolCalls?.length ?? 0) === 0 && <span className="chat-typing">thinking…</span>}
          </div>
        ))}
        {chatBusy && (
          <div className="chat-status">
            <span className="chat-spinner" />
            {chatWaitRuns.length > 0 ? (
              <span>
                Waiting for {chatWaitRuns.length} module run{chatWaitRuns.length > 1 ? 's' : ''}…
              </span>
            ) : (
              <span>AI is thinking…</span>
            )}
          </div>
        )}
      </div>

      {(usageTotal || activeModel || activeProfileName) && (
        <div className="chat-statusbar">
          {(activeModel || activeProfileName) && (
            <span className="chat-statusbar-model">
              <button
                type="button"
                className="chat-statusbar-name"
                ref={profileNameBtnRef}
                title="Switch profile"
                aria-label="Switch profile"
                onClick={openProfileMenu}
              >
                <span className="chat-statusbar-name-text">
                  {activeModel ? activeModel : '---'}
                </span>
              </button>
              <button
                type="button"
                className="chat-statusbar-switch"
                title="Switch profile"
                aria-label="Switch profile"
                onClick={openProfileMenu}
              >
                <MdiIcon path={mdiMenuUp} size={16} />
              </button>
            </span>
          )}
          {usageTotal && (
            <>
              <span className="chat-statusbar-usage" title="Total input tokens for this chat">
                <MdiIcon path={mdiTrayArrowDown} size={16} />
                {formatTokens(usageTotal.input)}
              </span>
              <span className="chat-statusbar-usage" title="Total output tokens for this chat">
                <MdiIcon path={mdiTrayArrowUp} size={16} />
                {formatTokens(usageTotal.output)}
              </span>
              {usageTotal.cached !== undefined && (
                <span
                  className="chat-statusbar-usage"
                  title="Total cached input tokens for this chat"
                >
                  <MdiIcon path={mdiTrayFull} size={16} />
                  {formatTokens(usageTotal.cached)}
                </span>
              )}
            </>
          )}
        </div>
      )}

      {profileMenuOpen &&
        createPortal(
          <>
            <div className="chat-history-overlay" onClick={closeProfileMenu} />
            <div className="chat-profile-menu" style={profileMenuPos ?? { bottom: 0, right: 0 }}>
              {profiles.length === 0 && <div className="chat-profile-empty">No profiles</div>}
              {profiles.map((p, i) => (
                <button
                  key={p.id}
                  type="button"
                  className={[
                    'chat-profile-item',
                    p.id === activeProfileId ? 'active' : '',
                    profileCursor === i ? 'cursor' : ''
                  ].join(' ')}
                  onMouseEnter={() => setProfileCursor(i)}
                  onClick={() => void switchProfile(p.id)}
                >
                  <span className="chat-profile-item-name">{p.name}</span>
                  <span className="chat-profile-item-model">{p.model}</span>
                </button>
              ))}
            </div>
          </>,
          document.body
        )}

      <div className="chat-input">
        {showJumpDown && (
          <button
            className="chat-jump-down"
            onClick={jumpToBottom}
            title="Jump to bottom"
            aria-label="Jump to bottom"
          >
            <MdiIcon path={mdiChevronDown} size={20} />
          </button>
        )}
        {slashItems.length > 0 && (
          <div className="command-popup">
            {slashItems.map((c, i) => (
              <div
                key={c.name}
                ref={(el) => {
                  if (el && i === slashIndex) el.scrollIntoView({ block: 'nearest' })
                }}
                className={`command-item ${i === slashIndex ? 'active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault()
                  setSlashIndex(i)
                  acceptSlash(true, c)
                }}
                onMouseEnter={() => setSlashIndex(i)}
              >
                <span className="command-name">/{c.name}</span>
                {c.scope && (
                  <span className="command-badge">
                    {c.scope === 'builtin' ? 'Build-in' : c.scope}
                  </span>
                )}
                <span className="command-desc">{c.description}</span>
              </div>
            ))}
          </div>
        )}
        {mentionItems.length > 0 && (
          <div className="mention-popup">
            {mentionItems.map((item, i) => (
              <div
                key={'path' in item ? item.path : 'name' in item ? item.name : item.title}
                title={'path' in item && item.path !== item.name ? item.path : undefined}
                ref={(el) => {
                  if (el && i === mentionIndex) el.scrollIntoView({ block: 'nearest' })
                }}
                className={`mention-item ${i === mentionIndex ? 'active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault()
                  insertMention(item)
                }}
                onMouseEnter={() => setMentionIndex(i)}
              >
                <span className="mention-icon">
                  <MdiIcon
                    path={
                      'path' in item
                        ? item.isDir
                          ? mdiFolderOpenOutline
                          : mdiFileOutline
                        : mention?.kind === 'kanban'
                          ? KANBAN_LINK_ICON
                          : mention?.kind === 'file'
                            ? mdiFileOutline
                            : NOTE_LINK_ICON
                    }
                    size={16}
                  />
                </span>
                {'folder' in item ? (
                  <span className="mention-main">
                    <span className="mention-title">{item.name}</span>
                    {item.folder && <span className="mention-sub">{item.folder}</span>}
                  </span>
                ) : (
                  mentionName(item)
                )}
              </div>
            ))}
          </div>
        )}
        <textarea
          ref={textareaRef}
          value={input}
          placeholder={
            activeProject
              ? 'Ask the assistant… (@ note, ! kanban card, # file)'
              : 'Select a project first'
          }
          disabled={!activeProject || chatBusy}
          rows={2}
          onChange={(e) => {
            const value = e.target.value
            setInput(value)
            setNav(null)
            setSlashDismissed(false)
            if (extractSlashToken(value) !== slashToken) setSlashIndex(0)
            updateMention(value, e.target.selectionStart ?? value.length)
          }}
          onKeyDown={onKeyDown}
        />
        {chatBusy ? (
          <button className="btn danger" onClick={() => void stop()}>
            ⏹ Stop
          </button>
        ) : (
          <button
            className="btn primary"
            onClick={() => void send()}
            disabled={!input.trim() || !activeProject}
          >
            Send
          </button>
        )}
      </div>

      {dragActive && (
        <div className="chat-drop-overlay">
          <span className="chat-drop-icon">📄</span>
          <span>Drop PDF, Word or Excel files to add to project files</span>
        </div>
      )}
      {bubbleMenu &&
        createPortal(
          <>
            <div className="menu-overlay" onClick={() => setBubbleMenu(null)} />
            <div
              ref={bubbleMenuRef}
              className="note-menu"
              style={{ left: bubbleMenu.x, top: bubbleMenu.y, position: 'fixed' }}
            >
              <button
                className="note-menu-item"
                onClick={() => void copyToClipboard(bubbleMenu.content)}
              >
                <span className="note-menu-icon">
                  <MdiIcon path={mdiContentCopy} size={16} />
                </span>
                Copy message
              </button>
              {bubbleMenu.selectionText && (
                <button
                  className="note-menu-item"
                  onClick={() => void copyToClipboard(bubbleMenu.selectionText!)}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiSelect} size={16} />
                  </span>
                  Copy selection
                </button>
              )}
              <button className="note-menu-item" onClick={() => selectAllInBubble()}>
                <span className="note-menu-icon">
                  <MdiIcon path={mdiSelectAll} size={16} />
                </span>
                Select all
              </button>
              {bubbleMenu.role === 'user' && (
                <button
                  className="note-menu-item"
                  onClick={() => {
                    void copyToClipboard(bubbleMenu.content)
                    pasteToPrompt(bubbleMenu.content)
                  }}
                >
                  <span className="note-menu-icon">
                    <MdiIcon path={mdiKeyboardReturn} size={16} />
                  </span>
                  Copy &amp; paste to prompt
                </button>
              )}
            </div>
          </>,
          document.body
        )}
    </aside>
  )
}
