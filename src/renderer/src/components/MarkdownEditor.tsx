import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction
} from 'react'
import {
  mdiCodeBraces,
  mdiCodeJson,
  mdiCodeTags,
  mdiCloseCircle,
  mdiFormatBold,
  mdiFormatHeader1,
  mdiFormatHeader2,
  mdiFormatHeader3,
  mdiFormatItalic,
  mdiFormatListBulleted,
  mdiFormatListChecks,
  mdiFormatListNumbered,
  mdiFormatQuoteOpen,
  mdiFormatStrikethroughVariant,
  mdiFormatText,
  mdiFormatUnderline,
  mdiChevronDown,
  mdiChevronDoubleLeft,
  mdiChevronUp,
  mdiClose,
  mdiFileArrowLeftRightOutline,
  mdiFileReplaceOutline,
  mdiFindReplace,
  mdiFormatLetterCase,
  mdiImageOutline,
  mdiLinkVariant,
  mdiMagnify,
  mdiMinus,
  mdiRedoVariant,
  mdiSizeL,
  mdiSizeM,
  mdiSizeS,
  mdiSizeXl,
  mdiTableColumnPlusAfter,
  mdiTableColumnPlusBefore,
  mdiTableColumnRemove,
  mdiTableOfContents,
  mdiTablePlus,
  mdiTableRemove,
  mdiTableRowPlusAfter,
  mdiTableRowPlusBefore,
  mdiTableRowRemove,
  mdiUndoVariant,
  mdiXml
} from '@mdi/js'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import type { Editor } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import { PluginKey, NodeSelection, TextSelection } from '@tiptap/pm/state'
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import Placeholder from '@tiptap/extension-placeholder'
import Typography from '@tiptap/extension-typography'
import Link, { isAllowedUri } from '@tiptap/extension-link'
import { mergeAttributes } from '@tiptap/core'
import type { VirtualElement } from '@floating-ui/dom'
import type { NoteLinkGroup, NoteLinksResult, NoteMeta } from '@shared/types'
import { isImageFile } from '@shared/filesExplorer'

const CustomLink = Link.extend({
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'editor-link' }), 0]
  }
})
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { TableKit } from '@tiptap/extension-table'
import { suggestLanguage } from '../editor/lowlightRegistry'
import { codeBlockSelectAll } from '../editor/mermaidCodeBlock'
import { setEditorSelectAllHandler } from '../editor/selectAll'
import { MermaidCodeBlock } from '../editor/mermaidNodeView'
import { EditorImage, activeNoteFolderFromStore } from '../editor/imageNodeView'
import { copyImageToClipboard, flashCopiedImage } from '../editor/imageClipboard'
import {
  WikiLink,
  filterNoteMatches,
  findWikiLinkAtDOM,
  findWikiTrigger,
  wikiLinkName
} from '../editor/wikiLink'
import { clipboardImageFiles } from '../editor/imagePaste'
import { noteNameFromMdHref, resolveNoteByName } from '@shared/noteLinks'
import { relativeImageSrc, slugifyFolderPath } from '@shared/notePaths'
import { selectionLinkInfo } from '../editor/linkRange'
import { WikiLinkStatus, wikiLinkStatusKey } from '../editor/wikiLinkStatus'
import { GalleryModal } from './GalleryModal'
import { EditorLinksPanel } from './EditorLinksPanel'
import { WikiLinkPopup } from './WikiLinkPopup'
import { WikiLinkEditPopup } from './WikiLinkEditPopup'
import { toggleCodeBlockMerged } from '../editor/codeBlockToggle'
import { isJsonText, prettyJsonInCodeBlock } from '../editor/jsonFormat'
import { isMarkupText, prettyMarkupInCodeBlock, type MarkupMode } from '../editor/markupFormat'
import { SUPPORTED_LANGUAGES } from '../editor/supportedLanguages'
import { useAppStore } from '../store/useAppStore'
import { slugify } from '@shared/slug'
import { PromptModal } from './Modal'
import { MdiIcon } from './MdiIcon'
import {
  FindReplace,
  clearFind,
  findStep,
  getFindState,
  replaceAll,
  replaceCurrent,
  setFind
} from '../editor/findReplace'

interface MarkdownEditorProps {
  noteId: string
  content: string
}

interface TocHeading {
  pos: number
  level: number
  text: string
}

interface WikiPopupState {
  from: number
  to: number
  query: string
  x: number
  y: number
  above: boolean
  index: number
}

interface WikiEditState {
  pos: number
  name: string
  label: string
  x: number
  y: number
  above: boolean
}

interface LinkPromptState {
  from: number
  to: number
  link: { from: number; to: number; href: string } | null
  href: string
  error: string | null
}

const WIKI_POPUP_WIDTH = 300
const WIKI_POPUP_HEIGHT = 230
const WIKI_EDIT_WIDTH = 300
const WIKI_EDIT_HEIGHT = 340
const LINK_PROTOCOLS = ['note', 'skill', 'file']

const TOC_DEFAULT_WIDTH = 260
const TOC_MIN_WIDTH = 200
const TOC_MAX_WIDTH = 480

const FONT_SIZE_OPTIONS: Array<{
  value: 'small' | 'default' | 'large' | 'xlarge'
  icon: string
  label: string
}> = [
  { value: 'small', icon: mdiSizeS, label: 'Small (13px)' },
  { value: 'default', icon: mdiSizeM, label: 'Medium (14px)' },
  { value: 'large', icon: mdiSizeL, label: 'Large (15px)' },
  { value: 'xlarge', icon: mdiSizeXl, label: 'Extra large (16px)' }
]

function ToolbarBtn({
  icon,
  title,
  active,
  onClick,
  disabled
}: {
  icon: string
  title?: string
  active?: boolean
  onClick: () => void
  disabled?: boolean
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={`tb-btn ${active ? 'active' : ''}`}
      title={title}
      disabled={disabled}
      onClick={onClick}
    >
      <MdiIcon path={icon} size={16} />
    </button>
  )
}

const bubbleMenuKey = new PluginKey('formatHelperBubble')
const codeBlockLangMenuKey = new PluginKey('codeBlockLangBubble')

function getCodeBlockAtCursor(editor: Editor): {
  pos: number
  text: string
  langRaw: string | undefined
} | null {
  const $from = editor.state.selection.$from
  for (let d = $from.depth; d >= 0; d--) {
    const node = $from.node(d)
    if (node.type.name === 'codeBlock') {
      return {
        pos: $from.before(d),
        text: node.textContent,
        langRaw: node.attrs.language as string | undefined
      }
    }
  }
  return null
}

function applyCodeBlockLang(editor: Editor, nextLang: string): void {
  const restore = editor.state.selection
  const block = getCodeBlockAtCursor(editor)
  if (!block) return
  editor
    .chain()
    .setNodeSelection(block.pos)
    .updateAttributes('codeBlock', { language: nextLang })
    .setTextSelection(restore.empty ? restore.$from.pos : { from: restore.from, to: restore.to })
    .focus()
    .run()
}

function chromeBottomFor(el: Element): number {
  const wrap = el?.closest<HTMLElement>('.editor-wrap')
  const toolbar = wrap?.querySelector<HTMLElement>('.editor-toolbar')
  const findBar = wrap?.querySelector<HTMLElement>('.find-bar')
  return toolbar
    ? toolbar.getBoundingClientRect().bottom +
        (findBar ? findBar.getBoundingClientRect().height : 0)
    : 0
}

// The status bar is absolutely positioned over the scroller, so native caret
// scrolling can leave the caret hidden underneath it. Scroll just enough to
// bring the caret back above the bar.
const STATUS_BAR_CLEARANCE = 18

function scrollCaretAboveStatusBar(
  scroller: { scrollTop: number; scrollHeight: number; clientHeight: number },
  caretBottom: number,
  statusTop: number
): void {
  const overflow = caretBottom + STATUS_BAR_CLEARANCE - statusTop
  if (overflow <= 0) return
  const max = scroller.scrollHeight - scroller.clientHeight
  const next = Math.min(scroller.scrollTop + overflow, max)
  if (next > scroller.scrollTop) scroller.scrollTop = next
}

function scrollRatio(el: {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}): number {
  const max = el.scrollHeight - el.clientHeight
  if (max <= 0) return 0
  return Math.max(0, Math.min(1, el.scrollTop / max))
}

function applyScrollRatio(
  el: { scrollTop: number; scrollHeight: number; clientHeight: number },
  ratio: number
): void {
  const max = el.scrollHeight - el.clientHeight
  el.scrollTop = max > 0 ? Math.max(0, Math.min(1, ratio)) * max : 0
}

function revealEditorCaret(editor: Editor, content: HTMLElement, status: HTMLElement | null): void {
  if (!status) return
  const rect = editor.view.coordsAtPos(editor.state.selection.head)
  if (!rect) return
  // A focus event can arrive before a click updates the selection, so skip a
  // stale caret that is outside the visible scroller instead of jumping to it.
  const box = content.getBoundingClientRect()
  if (rect.bottom < box.top || rect.top > box.bottom) return
  scrollCaretAboveStatusBar(content, rect.bottom, status.getBoundingClientRect().top)
}

// Textareas expose no caret rectangle, so mirror the text before the caret in
// an off-screen div with the same metrics and measure the marker after it.
function measureRawCaretBottom(ta: HTMLTextAreaElement): number | null {
  const style = getComputedStyle(ta)
  const mirror = document.createElement('div')
  mirror.style.position = 'absolute'
  mirror.style.top = '0'
  mirror.style.left = '-9999px'
  mirror.style.visibility = 'hidden'
  mirror.style.boxSizing = 'border-box'
  mirror.style.border = '0'
  mirror.style.overflow = 'hidden'
  mirror.style.width = `${ta.clientWidth}px`
  for (const prop of [
    'white-space',
    'overflow-wrap',
    'word-break',
    'font-family',
    'font-size',
    'font-weight',
    'font-style',
    'line-height',
    'letter-spacing',
    'word-spacing',
    'text-indent',
    'text-transform',
    'tab-size',
    'padding-top',
    'padding-right',
    'padding-left'
  ]) {
    mirror.style.setProperty(prop, style.getPropertyValue(prop))
  }
  mirror.textContent = ta.value.slice(0, ta.selectionStart)
  const marker = document.createElement('span')
  marker.textContent = '\u200b'
  mirror.appendChild(marker)
  document.body.appendChild(mirror)
  const markerTop = marker.offsetTop
  document.body.removeChild(mirror)
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2
  const rect = ta.getBoundingClientRect()
  const borderTop = parseFloat(style.borderTopWidth) || 0
  return rect.top + borderTop + markerTop + lineHeight - ta.scrollTop
}

function revealRawCaret(ta: HTMLTextAreaElement, status: HTMLElement | null): void {
  if (!status) return
  const caretBottom = measureRawCaretBottom(ta)
  if (caretBottom == null) return
  const rect = ta.getBoundingClientRect()
  if (caretBottom < rect.top || caretBottom > rect.bottom) return
  scrollCaretAboveStatusBar(ta, caretBottom, status.getBoundingClientRect().top)
}

function getFormatMenuAnchor(editor: Editor): VirtualElement | null {
  const { from, to } = editor.state.selection
  const start = editor.view.coordsAtPos(from)
  const end = editor.view.coordsAtPos(to)
  const left = Math.min(start.left, end.left)
  const right = Math.max(start.left, end.left)
  const top = Math.min(start.top, end.top)
  const bottom = Math.max(start.bottom, end.bottom)
  const rect = new DOMRect(left, top, Math.max(right - left, 1), Math.max(bottom - top, 1))
  const scroller = editor.view.dom.closest<HTMLElement>('.editor-content')
  const cRect = scroller?.getBoundingClientRect()
  // Same chrome-aware clamp as the language menu: never slide beneath the
  // frosted toolbar (+ find bar when open)
  const clampTop = cRect
    ? Math.max(cRect.top + 18, chromeBottomFor(editor.view.dom) + 18)
    : rect.top
  const anchorTop = Math.max(rect.top, clampTop)
  const elementRect = new DOMRect(
    rect.left,
    anchorTop,
    rect.width,
    Math.max(rect.bottom - anchorTop, 1)
  )
  return {
    getBoundingClientRect: () => elementRect,
    getClientRects: () => [elementRect]
  }
}

function getLangMenuAnchor(editor: Editor): VirtualElement | null {
  if (!editor.isActive('codeBlock')) return null
  const block = getCodeBlockAtCursor(editor)
  if (!block) return null
  const resolved = editor.view.domAtPos(block.pos + 1)
  const raw = resolved.node
  let el: Element | null = raw instanceof Element ? raw : raw.parentElement
  el = el?.closest('pre.code-block-wrapper') ?? el?.closest('pre') ?? el
  if (!el) return null
  const rect = el.getBoundingClientRect()
  if (!rect.width && !rect.height) return null
  const container = el.closest<HTMLElement>('.editor-content')
  const cRect = container?.getBoundingClientRect()
  // The frosted toolbar (+ find bar when open) overlays the content top — the
  // menu must never slide beneath it, so clamp below the chrome
  const top = Math.max(
    rect.top + 12,
    cRect ? Math.max(cRect.top + 18, chromeBottomFor(el) + 18) : rect.top + 12
  )
  const bottom = cRect ? Math.min(rect.bottom, cRect.bottom) : rect.bottom
  const left = Math.max(rect.left - 14, cRect ? cRect.left : rect.left - 14)
  const right = cRect ? Math.min(rect.right, cRect.right) : rect.right
  const elementRect = new DOMRect(left, top, Math.max(right - left, 1), Math.max(bottom - top, 1))
  return {
    getBoundingClientRect: () => elementRect,
    getClientRects: () => [elementRect]
  }
}

function wikiPopupCoords(
  editor: Editor,
  pos: number
): { x: number; y: number; above: boolean } | null {
  let rect: { left: number; right: number; top: number; bottom: number }
  try {
    rect = editor.view.coordsAtPos(pos)
  } catch {
    return null
  }
  if (!rect) return null
  const margin = 8
  const x = Math.max(margin, Math.min(rect.left, window.innerWidth - WIKI_POPUP_WIDTH - margin))
  const spaceBelow = window.innerHeight - rect.bottom
  const above = spaceBelow < WIKI_POPUP_HEIGHT && rect.top > spaceBelow
  return { x, y: above ? rect.top - 6 : rect.bottom + 6, above }
}

function relocateWikiPopup(
  editor: Editor,
  popup: WikiPopupState,
  setPopup: Dispatch<SetStateAction<WikiPopupState | null>>
): void {
  const coords = wikiPopupCoords(editor, popup.to)
  if (!coords) {
    setPopup(() => null)
    return
  }
  setPopup((prev) =>
    prev && (prev.x !== coords.x || prev.y !== coords.y || prev.above !== coords.above)
      ? { ...prev, ...coords }
      : prev
  )
}

function wikiEditCoords(rect: { left: number; top: number; bottom: number }): {
  x: number
  y: number
  above: boolean
} {
  const margin = 8
  const x = Math.max(margin, Math.min(rect.left, window.innerWidth - WIKI_EDIT_WIDTH - margin))
  const spaceBelow = window.innerHeight - rect.bottom
  const above = spaceBelow < WIKI_EDIT_HEIGHT && rect.top > spaceBelow
  return { x, y: above ? rect.top - 6 : rect.bottom + 6, above }
}

function relocateWikiEdit(
  editor: Editor,
  edit: WikiEditState,
  setEdit: Dispatch<SetStateAction<WikiEditState | null>>
): void {
  const dom = editor.view.nodeDOM(edit.pos)
  if (!(dom instanceof Element)) {
    setEdit((prev) => (prev ? null : prev))
    return
  }
  const coords = wikiEditCoords(dom.getBoundingClientRect())
  setEdit((prev) =>
    prev && (prev.x !== coords.x || prev.y !== coords.y || prev.above !== coords.above)
      ? { ...prev, ...coords }
      : prev
  )
}

function internalNameFromHref(href: string, prefix: string): string {
  const raw = href.slice(prefix.length)
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function noteLinkTooltipLabel(name: string, substring = false): string {
  const note = findNoteByName(name, substring)
  return note ? `Open note: ${note.name}` : `New note: ${wikiLinkName(name)}`
}

function linkTooltipLabel(href: string): string {
  if (href.startsWith('note:')) return noteLinkTooltipLabel(internalNameFromHref(href, 'note:'))
  const mdNote = noteNameFromMdHref(href)
  if (mdNote) return noteLinkTooltipLabel(mdNote, true)
  if (href.startsWith('skill:'))
    return `Open skill: ${slugify(internalNameFromHref(href, 'skill:'))}`
  if (href.startsWith('plan:') || href.startsWith('schedule:')) {
    const prefix = href.startsWith('plan:') ? 'plan:' : 'schedule:'
    return `Open plan: ${slugify(internalNameFromHref(href, prefix))}`
  }
  if (href.startsWith('file:')) return `Open file location: ${internalNameFromHref(href, 'file:')}`
  return `Open link: ${href}`
}

function findNoteByName(name: string, substring = false): NoteMeta | undefined {
  return resolveNoteByName(useAppStore.getState().notes, name, { substring })
}

async function openNoteByName(name: string, substring = false): Promise<void> {
  const note = findNoteByName(name, substring)
  if (note) {
    const st = useAppStore.getState()
    await st.selectNote(note.id)
    st.setTab('notes')
    return
  }
  const full = wikiLinkName(name)
  if (!full) return
  const at = full.lastIndexOf('/')
  const title = at >= 0 ? full.slice(at + 1) : full
  const folder = at >= 0 ? slugifyFolderPath(full.slice(0, at)) : ''
  if (!title) return
  await useAppStore.getState().createNote(title, undefined, folder)
}

function handleEditorLink(href: string): void {
  if (href.startsWith('note:')) {
    void openNoteByName(internalNameFromHref(href, 'note:')).catch(() => {})
    return
  }
  const mdNote = noteNameFromMdHref(href)
  if (mdNote) {
    void openNoteByName(mdNote, true).catch(() => {})
    return
  }
  if (href.startsWith('plan:') || href.startsWith('schedule:')) {
    const prefix = href.startsWith('plan:') ? 'plan:' : 'schedule:'
    const name = slugify(internalNameFromHref(href, prefix))
    const st = useAppStore.getState()
    const plan =
      st.schedules.find((s) => s.id === name) ??
      st.schedules.find((s) => s.name === name) ??
      st.schedules.find((s) => s.name.includes(name))
    if (!plan) return
    void st.selectSchedule(plan.id)
    st.setTab('planner')
  } else if (href.startsWith('skill:')) {
    const name = slugify(internalNameFromHref(href, 'skill:'))
    useAppStore.getState().openSkillEditor(name)
  } else if (href.startsWith('file:')) {
    const name = internalNameFromHref(href, 'file:')
    const project = useAppStore.getState().activeProject
    if (project) void window.ptnotes.files.revealByName(project, name)
  } else {
    try {
      const parsed = new URL(href)
      if (['http:', 'https:', 'mailto:'].includes(parsed.protocol)) {
        window.open(href, '_blank')
      }
    } catch {
      // Invalid URL, ignore
    }
  }
}

function altFromFileName(name: string): string {
  return name.replace(/\.[^.]+$/, '')
}

function altFromGalleryName(name: string): string {
  return altFromFileName(name.replace(/^[0-9a-f]{16}-/, ''))
}

interface InsertedImage {
  name: string
  alt: string
}

/** Copy image files into the project gallery; returns the stored names. */
async function importImagesToGallery(files: File[]): Promise<InsertedImage[]> {
  const state = useAppStore.getState()
  const project = state.activeProject
  if (!project) return []
  const projectPath = state.projects.find((p) => p.name === project)?.path ?? null
  const galleryDir = projectPath
    ? `${projectPath.replace(/\\/g, '/').replace(/\/$/, '')}/notes/images/`
    : null
  const out: InsertedImage[] = []
  for (const file of files) {
    const path = window.ptnotes.files.getPathForFile(file)
    const normalized = path?.replace(/\\/g, '/').replace(/\/$/, '') ?? null
    // A pasted image that already lives in this gallery (copied inside PTNotes)
    // is reused in place instead of being duplicated.
    if (normalized && galleryDir && normalized.startsWith(galleryDir)) {
      out.push({ name: normalized.slice(galleryDir.length), alt: altFromFileName(file.name) })
      continue
    }
    try {
      const name = path
        ? await window.ptnotes.gallery.import(project, path, file.name)
        : await window.ptnotes.gallery.importData(
            project,
            file.name,
            new Uint8Array(await file.arrayBuffer())
          )
      out.push({ name, alt: altFromFileName(file.name) })
    } catch {
      // skip files the gallery rejects
    }
  }
  return out
}

/** Insert image nodes at the current selection (or `coords`) in one transaction. */
function insertImageNodes(
  view: Editor['view'],
  images: InsertedImage[],
  noteFolder: string,
  coords?: { left: number; top: number }
): void {
  if (view.isDestroyed) return
  const nodeType = view.state.schema.nodes.image
  if (!nodeType) return
  let tr = view.state.tr
  if (coords) {
    const pos = view.posAtCoords(coords)
    if (pos) tr = tr.setSelection(TextSelection.near(view.state.doc.resolve(pos.pos)))
  }
  for (const img of images) {
    tr = tr.replaceSelectionWith(
      nodeType.create({
        src: relativeImageSrc(noteFolder, `images/${img.name}`),
        alt: img.alt
      })
    )
  }
  view.dispatch(tr.scrollIntoView())
}

/**
 * Cmd/Ctrl+C (or X) on an image: replace the clipboard with a standard image
 * copy (PNG bitmap, HTML `<img>` with an absolute file URL, and the image file)
 * so other apps paste the picture or the file instead of an HTML fragment with
 * an unresolvable `src`. Matches a node selection, a selection whose only
 * content is one image, and a caret sitting right next to an image.
 */
function handleImageClipboard(view: EditorView, event: ClipboardEvent, cut: boolean): boolean {
  const picked = selectedImage(view)
  if (!picked) return false
  const { node, pos } = picked
  const src = (node.attrs.src as string) ?? ''
  if (!src) return false
  const alt = (node.attrs.alt as string) ?? ''

  // The image write owns the clipboard; the web UI gets the editor's HTML
  // fallback because the Async Clipboard write happens there.
  event.preventDefault()
  const { dom } = view.serializeForClipboard(new Slice(Fragment.from(node), 0, 0))
  const html = dom.innerHTML

  const state = useAppStore.getState()
  const projectPath = state.projects.find((p) => p.name === state.activeProject)?.path ?? null
  const noteFolder = activeNoteFolderFromStore()
  const frame = cut ? null : imageFrameAt(view, pos)
  void copyImageToClipboard({ src, alt, projectPath, noteFolder, html })
    .then(() => flashCopiedImage(frame))
    .catch((err: unknown) => {
      // Nothing else is on the clipboard, so make the failure visible.
      console.warn('[clipboard] image copy failed:', err)
    })

  if (cut) {
    const tr = view.state.tr
    if (pos == null) tr.deleteSelection()
    else tr.delete(pos, pos + node.nodeSize)
    view.dispatch(tr.scrollIntoView().setMeta('uiEvent', 'cut'))
  }
  return true
}

/** The `.editor-image-frame` element of the copied image, when it can be found. */
function imageFrameAt(view: EditorView, pos: number | null): HTMLElement | null {
  if (pos != null) {
    const dom = view.nodeDOM(pos)
    if (dom instanceof HTMLElement) {
      const frame = dom.classList.contains('editor-image-frame')
        ? dom
        : dom.querySelector<HTMLElement>('.editor-image-frame')
      if (frame) return frame
    }
  }
  const frames = view.dom.querySelectorAll<HTMLElement>('.editor-image-frame')
  if (frames.length === 1) return frames[0]
  const selection = window.getSelection()
  for (const frame of frames) {
    if (selection?.containsNode(frame, true)) return frame
  }
  return null
}

/** The image node the copy/cut should target, plus its position when known. */
function selectedImage(view: EditorView): { node: PMNode; pos: number | null } | null {
  const selection = view.state.selection
  if (selection instanceof NodeSelection) {
    return selection.node.type.name === 'image'
      ? { node: selection.node, pos: selection.from }
      : null
  }
  if (!selection.empty) {
    const node = onlyImageNode(selection.content().content)
    return node ? { node, pos: null } : null
  }
  const { $from } = selection
  if ($from.nodeBefore?.type.name === 'image') {
    return { node: $from.nodeBefore, pos: $from.pos - $from.nodeBefore.nodeSize }
  }
  if ($from.nodeAfter?.type.name === 'image') {
    return { node: $from.nodeAfter, pos: $from.pos }
  }
  return null
}

/** The image node when a fragment's sole content is one image (possibly wrapped in a block). */
function onlyImageNode(fragment: Fragment): PMNode | null {
  if (fragment.childCount !== 1) return null
  const child = fragment.firstChild
  if (!child) return null
  if (child.type.name === 'image') return child
  return child.isLeaf ? null : onlyImageNode(child.content)
}

function FormatButtons({
  editor,
  state,
  withLabels,
  onRun
}: {
  editor: Editor
  state: {
    isBold: boolean
    isItalic: boolean
    isUnderline: boolean
    isStrike: boolean
    isCode: boolean
  }
  withLabels?: boolean
  onRun?: () => void
}): React.JSX.Element {
  const items = [
    {
      icon: mdiFormatBold,
      label: 'Bold',
      active: state.isBold,
      run: () => editor.chain().focus().toggleBold().run()
    },
    {
      icon: mdiFormatItalic,
      label: 'Italic',
      active: state.isItalic,
      run: () => editor.chain().focus().toggleItalic().run()
    },
    {
      icon: mdiFormatUnderline,
      label: 'Underline',
      active: state.isUnderline,
      run: () => editor.chain().focus().toggleUnderline().run()
    },
    {
      icon: mdiFormatStrikethroughVariant,
      label: 'Strikethrough',
      active: state.isStrike,
      run: () => editor.chain().focus().toggleStrike().run()
    },
    {
      icon: mdiCodeTags,
      label: 'Inline code',
      active: state.isCode,
      run: () => editor.chain().focus().toggleCode().run()
    }
  ]
  if (withLabels) {
    return (
      <>
        {items.map((it) => (
          <button
            key={it.label}
            type="button"
            className={`note-menu-item ${it.active ? 'active' : ''}`}
            onClick={() => {
              it.run()
              onRun?.()
            }}
          >
            <span className="note-menu-icon">
              <MdiIcon path={it.icon} size={16} />
            </span>
            {it.label}
          </button>
        ))}
      </>
    )
  }
  return (
    <>
      {items.map((it) => (
        <ToolbarBtn
          key={it.label}
          icon={it.icon}
          title={it.label}
          active={it.active}
          onClick={() => {
            it.run()
            onRun?.()
          }}
        />
      ))}
    </>
  )
}

export function MarkdownEditor({ noteId, content }: MarkdownEditorProps): React.JSX.Element {
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingContent = useRef<string | null>(null)
  const pendingProject = useRef<string | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const [contentEl, setContentEl] = useState<HTMLElement | null>(null)
  const appliedContent = useRef(content)
  const onUpdateCount = useRef(0)
  const txCount = useRef(0)
  const formatHelperEnabled = useAppStore((s) => s.formatHelperEnabled)
  const setFormatHelperEnabled = useAppStore((s) => s.setFormatHelperEnabled)
  const fontSize = useAppStore((s) => s.fontSize)
  const setFontSize = useAppStore((s) => s.setFontSize)
  const editorPanel = useAppStore((s) => s.editorPanel)
  const setEditorPanel = useAppStore((s) => s.setEditorPanel)
  const activeProject = useAppStore((s) => s.activeProject)
  const notes = useAppStore((s) => s.notes)
  const noteFolder = useAppStore((s) => s.notes.find((n) => n.id === noteId)?.folder ?? '')
  const editorRef = useRef<Editor | null>(null)
  const [wikiPopup, setWikiPopup] = useState<WikiPopupState | null>(null)
  const wikiPopupRef = useRef<WikiPopupState | null>(null)
  const [wikiEdit, setWikiEdit] = useState<WikiEditState | null>(null)
  const wikiEditRef = useRef<WikiEditState | null>(null)
  const [linkPrompt, setLinkPrompt] = useState<LinkPromptState | null>(null)
  const [noteLinks, setNoteLinks] = useState<NoteLinksResult | null>(null)
  const [linksVersion, setLinksVersion] = useState(0)
  // Timestamp of the last `]`-commit, so a habitually typed second `]` is ignored.
  const wikiAutoCloseRef = useRef(0)

  useEffect(() => {
    wikiPopupRef.current = wikiPopup
  }, [wikiPopup])

  useEffect(() => {
    wikiEditRef.current = wikiEdit
  }, [wikiEdit])

  // Debounced persistence. `appliedContent` is advanced alongside the store
  // update so the content-sync effect below never resets the live editor to the
  // value it just saved (which would drop the caret/selection).
  function scheduleSave(value: string): void {
    appliedContent.current = value
    pendingContent.current = value
    pendingProject.current = useAppStore.getState().activeProject
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null
      const project = pendingProject.current
      pendingContent.current = null
      pendingProject.current = null
      void useAppStore
        .getState()
        .saveNote(value, noteId, project ?? undefined)
        .then(() => {
          const st = useAppStore.getState()
          if (st.editorPanel === 'links' && st.activeNoteId === noteId) {
            setLinksVersion((v) => v + 1)
          }
        })
        .catch(() => {})
    }, 800)
  }

  useEffect(() => {
    onUpdateCount.current = 0
    txCount.current = 0
  }, [noteId])

  function syncWikiPopup(editor: Editor): void {
    if (editor.view.composing) return
    if (!editor.view.hasFocus()) {
      setWikiPopup((prev) => (prev ? null : prev))
      return
    }
    const trigger = findWikiTrigger(editor.state)
    const coords = trigger ? wikiPopupCoords(editor, trigger.to) : null
    if (!trigger || !coords) {
      setWikiPopup((prev) => (prev ? null : prev))
      return
    }
    setWikiPopup((prev) => ({
      ...trigger,
      ...coords,
      index: prev && prev.from === trigger.from && prev.query === trigger.query ? prev.index : 0
    }))
  }

  function acceptWikiNote(name: string, from: number, to: number): void {
    const editor = editorRef.current
    const linkName = wikiLinkName(name)
    if (!editor || !linkName) return
    setWikiPopup(null)
    editor
      .chain()
      .focus()
      .insertContentAt({ from, to }, { type: 'wikiLink', attrs: { name: linkName } })
      .run()
  }

  function createWikiLink(from: number, to: number, query: string): void {
    acceptWikiNote(wikiLinkName(query), from, to)
  }

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ codeBlock: false }),
      MermaidCodeBlock,
      EditorImage,
      WikiLink,
      WikiLinkStatus.configure({ isMissing: (name: string) => !findNoteByName(name) }),
      Markdown.configure({
        indentation: { style: 'space', size: 2 }
      }),
      Placeholder.configure({ placeholder: 'Start writing…' }),
      Typography,
      CustomLink.configure({
        openOnClick: false,
        autolink: true,
        protocols: [...LINK_PROTOCOLS]
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit,
      FindReplace
    ],
    content,
    contentType: 'markdown',
    editorProps: {
      handleKeyDown: (_view, event) => {
        if (event.isComposing) return false
        if (wikiAutoCloseRef.current) {
          const swallow = event.key === ']' && Date.now() - wikiAutoCloseRef.current < 2000
          wikiAutoCloseRef.current = 0
          if (swallow) {
            event.preventDefault()
            return true
          }
        }
        const popup = wikiPopupRef.current
        if (!popup) return false
        if (event.key === 'Escape') {
          event.preventDefault()
          wikiAutoCloseRef.current = 0
          setWikiPopup(null)
          return true
        }
        if (event.key === ']') {
          const name = wikiLinkName(popup.query)
          if (!name) return false
          event.preventDefault()
          acceptWikiNote(name, popup.from, popup.to)
          wikiAutoCloseRef.current = Date.now()
          return true
        }
        const items = filterNoteMatches(useAppStore.getState().notes, popup.query)
        const createName = items.length ? '' : wikiLinkName(popup.query)
        if (!items.length && !createName) return false
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          if (!items.length) return true
          setWikiPopup((prev) =>
            prev ? { ...prev, index: (prev.index + 1) % items.length } : prev
          )
          return true
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          if (!items.length) return true
          setWikiPopup((prev) =>
            prev ? { ...prev, index: (prev.index - 1 + items.length) % items.length } : prev
          )
          return true
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          event.preventDefault()
          if (items.length) {
            const note = items[popup.index] ?? items[0]
            if (note) {
              acceptWikiNote(note.name, popup.from, popup.to)
            }
          } else {
            createWikiLink(popup.from, popup.to, popup.query)
          }
          return true
        }
        return false
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false
        const files = Array.from(event.dataTransfer?.files ?? []).filter((f) => isImageFile(f.name))
        if (!files.length) return false
        event.preventDefault()
        const coords = { left: event.clientX, top: event.clientY }
        void importImagesToGallery(files).then((images) => {
          if (images.length) insertImageNodes(view, images, activeNoteFolderFromStore(), coords)
        })
        return true
      },
      handlePaste: (view, event) => {
        const files = clipboardImageFiles(event.clipboardData)
        if (!files.length) return false
        event.preventDefault()
        void importImagesToGallery(files).then((images) => {
          if (images.length) insertImageNodes(view, images, activeNoteFolderFromStore())
        })
        return true
      },
      handleDOMEvents: {
        copy: (view, event) => handleImageClipboard(view, event as ClipboardEvent, false),
        cut: (view, event) => handleImageClipboard(view, event as ClipboardEvent, true)
      }
    },
    onTransaction() {
      txCount.current += 1
    },
    onSelectionUpdate({ editor: e }) {
      syncWikiPopup(e)
    },
    onBlur() {
      wikiAutoCloseRef.current = 0
      setWikiPopup(null)
    },
    onUpdate({ editor: e }) {
      onUpdateCount.current += 1
      scheduleSave(e.getMarkdown())
      syncWikiPopup(e)
    }
  })

  // `useEditor` may build a throwaway instance (StrictMode, dep changes) whose
  // deferred destroy must not clear the live editor, so track the returned one.
  useEffect(() => {
    editorRef.current = editor ?? null
  }, [editor])

  // Broken-link styling depends on the note list, which is not part of the
  // editor state — nudge the status plugin whenever notes change.
  useEffect(() => {
    if (!editor) return
    editor.view.dispatch(editor.state.tr.setMeta(wikiLinkStatusKey, true))
  }, [editor, notes])

  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = null
      const pending = pendingContent.current
      const project = pendingProject.current
      pendingContent.current = null
      pendingProject.current = null
      if (pending != null) {
        void useAppStore
          .getState()
          .saveNote(pending, noteId, project ?? undefined)
          .catch(() => {})
      }
    }
  }, [noteId])

  useEffect(() => {
    if (!contentEl) return
    const reposition = (): void => {
      editor.view.dispatch(
        editor.state.tr
          .setMeta(codeBlockLangMenuKey, 'updatePosition')
          .setMeta(bubbleMenuKey, 'updatePosition')
      )
      const popup = wikiPopupRef.current
      if (popup) relocateWikiPopup(editor, popup, setWikiPopup)
      const edit = wikiEditRef.current
      if (edit) relocateWikiEdit(editor, edit, setWikiEdit)
    }
    const onScroll = (): void => reposition()
    contentEl.addEventListener('scroll', onScroll, true)
    return () => contentEl.removeEventListener('scroll', onScroll, true)
  }, [contentEl, editor])

  useEffect(() => {
    if (!contentEl) return
    const reposition = (): void => {
      editor.view.dispatch(
        editor.state.tr
          .setMeta(codeBlockLangMenuKey, 'updatePosition')
          .setMeta(bubbleMenuKey, 'updatePosition')
      )
      const popup = wikiPopupRef.current
      if (popup) relocateWikiPopup(editor, popup, setWikiPopup)
      const edit = wikiEditRef.current
      if (edit) relocateWikiEdit(editor, edit, setWikiEdit)
    }
    const observer = new ResizeObserver(reposition)
    observer.observe(contentEl)
    return () => observer.disconnect()
  }, [contentEl, editor])

  useEffect(() => {
    if (!editor || !contentEl) return
    const reveal = (): void => revealEditorCaret(editor, contentEl, metaRef.current)
    editor.on('selectionUpdate', reveal)
    editor.on('focus', reveal)
    return () => {
      editor.off('selectionUpdate', reveal)
      editor.off('focus', reveal)
    }
  }, [editor, contentEl])

  useEffect(() => {
    if (!editor) return
    if (content !== appliedContent.current) {
      appliedContent.current = content
      try {
        editor.commands.setContent(content, { contentType: 'markdown', emitUpdate: false })
      } catch {
        /* ignore */
      }
    }
  }, [editor, content])

  const state = useEditorState({
    editor,
    selector: (ctx) => {
      const ed = ctx.editor
      const cb = getCodeBlockAtCursor(ed)
      return {
        isBold: ed.isActive('bold'),
        isItalic: ed.isActive('italic'),
        isUnderline: ed.isActive('underline'),
        isStrike: ed.isActive('strike'),
        isCode: ed.isActive('code'),
        isBullet: ed.isActive('bulletList'),
        isOrdered: ed.isActive('orderedList'),
        isTask: ed.isActive('taskList'),
        isQuote: ed.isActive('blockquote'),
        isCodeBlock: ed.isActive('codeBlock'),
        codeBlockLang: cb ? (cb.langRaw ?? '') : null,
        codeBlockText: cb ? cb.text : null,
        isH1: ed.isActive('heading', { level: 1 }),
        isH2: ed.isActive('heading', { level: 2 }),
        isH3: ed.isActive('heading', { level: 3 }),
        isTable: ed.isActive('table'),
        canDeleteColumn: ed.can().deleteColumn(),
        canDeleteRow: ed.can().deleteRow(),
        canUndo: ed.can().undo(),
        canRedo: ed.can().redo()
      }
    }
  })

  const findState = useEditorState({
    editor,
    selector: (ctx) => {
      const st = getFindState(ctx.editor)
      return { count: st.results.length, index: st.index }
    }
  })

  const tocHeadings = useEditorState({
    editor,
    selector: (ctx) => {
      const out: TocHeading[] = []
      ctx.editor.state.doc.descendants((node, pos) => {
        if (node.type.name !== 'heading') return
        const level = node.attrs.level as number
        if (level >= 1 && level <= 3) {
          out.push({ pos, level, text: node.textContent || 'Untitled heading' })
        }
      })
      return out
    }
  })

  const wikiItems = wikiPopup ? filterNoteMatches(notes, wikiPopup.query) : []
  const wikiIndex = wikiItems.length ? Math.min(wikiPopup?.index ?? 0, wikiItems.length - 1) : 0

  const cbLang = state?.codeBlockLang
  const cbText = state?.codeBlockText
  const suggestedLang = useMemo(
    () => (cbLang === '' ? suggestLanguage(cbText ?? '') : null),
    [cbLang, cbText]
  )
  const showPrettyJson =
    cbLang === 'json' || (cbLang === '' && suggestedLang === 'json' && isJsonText(cbText ?? ''))
  const markupMode: MarkupMode | null =
    cbLang === 'html'
      ? 'html'
      : cbLang === 'xml'
        ? 'xml'
        : cbLang === '' && (suggestedLang === 'html' || suggestedLang === 'xml')
          ? (suggestedLang as MarkupMode)
          : null
  const showPrettyMarkup = markupMode != null && isMarkupText(cbText ?? '', markupMode)

  const [tableMenu, setTableMenu] = useState<{ x: number; y: number } | null>(null)
  const [formatMenu, setFormatMenu] = useState<{ x: number; y: number } | null>(null)
  const [rawMode, setRawMode] = useState(false)
  const [rawText, setRawText] = useState('')
  const [modKeyDown, setModKeyDown] = useState(false)
  const [linkTooltip, setLinkTooltip] = useState<{ label: string; x: number; y: number } | null>(
    null
  )
  const [findOpen, setFindOpen] = useState(false)
  const [findTerm, setFindTerm] = useState('')
  const [replaceTerm, setReplaceTerm] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [dropActive, setDropActive] = useState(false)
  const [tocWidth, setTocWidth] = useState(() => {
    const saved = Number(localStorage.getItem('ptnotes:tocWidth'))
    if (!Number.isFinite(saved) || saved < TOC_MIN_WIDTH) return TOC_DEFAULT_WIDTH
    return Math.min(saved, TOC_MAX_WIDTH)
  })
  const findInputRef = useRef<HTMLInputElement | null>(null)
  const findBarRef = useRef<HTMLDivElement | null>(null)
  const metaRef = useRef<HTMLDivElement | null>(null)
  const rawRef = useRef<HTMLTextAreaElement | null>(null)
  const pendingScrollRatio = useRef<number | null>(null)

  // Chrome heights drive the scroller's top/bottom padding, so update them
  // before restoring the scroll position in the layout phase.
  useLayoutEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const tb = rawMode ? null : toolbarRef.current
    const fb = rawMode ? null : findBarRef.current
    const meta = metaRef.current
    const apply = (): void => {
      if (meta) wrap.style.setProperty('--editor-meta-h', `${meta.offsetHeight}px`)
      if (tb) wrap.style.setProperty('--editor-toolbar-h', `${tb.offsetHeight}px`)
      else wrap.style.setProperty('--editor-toolbar-h', '0px')
      if (fb) wrap.style.setProperty('--editor-findbar-h', `${fb.offsetHeight}px`)
      if (!fb) wrap.style.setProperty('--editor-findbar-h', '0px')
    }
    apply()
    const ro = new ResizeObserver(apply)
    if (meta) ro.observe(meta)
    if (tb) ro.observe(tb)
    if (fb) ro.observe(fb)
    return () => ro.disconnect()
  }, [rawMode, noteId, findOpen])

  // Restore the proportional scroll position after the raw/rich view swap
  // before paint, so toggling RAW never jumps back to the top.
  useLayoutEffect(() => {
    const ratio = pendingScrollRatio.current
    if (ratio == null) return
    if (rawMode) {
      const ta = rawRef.current
      if (!ta) return
      pendingScrollRatio.current = null
      applyScrollRatio(ta, ratio)
    } else {
      const scroller = wrapRef.current?.querySelector<HTMLElement>('.editor-content')
      if (!scroller) return
      pendingScrollRatio.current = null
      applyScrollRatio(scroller, ratio)
    }
  }, [rawMode])

  useEffect(() => {
    if (!rawMode) return
    const ta = rawRef.current
    if (!ta) return
    const reveal = (): void => revealRawCaret(ta, metaRef.current)
    const onKeyUp = (e: KeyboardEvent): void => {
      if (
        [
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
          'Home',
          'End',
          'PageUp',
          'PageDown'
        ].includes(e.key)
      ) {
        reveal()
      }
    }
    ta.addEventListener('keyup', onKeyUp)
    ta.addEventListener('select', reveal)
    ta.addEventListener('click', reveal)
    reveal()
    return () => {
      ta.removeEventListener('keyup', onKeyUp)
      ta.removeEventListener('select', reveal)
      ta.removeEventListener('click', reveal)
    }
  }, [rawMode])

  useEffect(() => {
    if (!tableMenu && !formatMenu) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setTableMenu(null)
        setFormatMenu(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tableMenu, formatMenu])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Meta' || e.key === 'Control') setModKeyDown(true)
    }
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.key === 'Meta' || e.key === 'Control') setModKeyDown(false)
    }
    const onBlur = (): void => setModKeyDown(false)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [])
  useEffect(() => {
    if (!editor) return
    const dom = editor.view.dom
    const onMove = (e: MouseEvent): void => {
      if (!e.metaKey && !e.ctrlKey) {
        setLinkTooltip(null)
        return
      }
      const target = e.target instanceof Element ? e.target : null
      const link = target?.closest('.editor-link')
      if (!link) {
        setLinkTooltip(null)
        return
      }
      const href = link.getAttribute('href') ?? ''
      setLinkTooltip({ label: linkTooltipLabel(href), x: e.clientX, y: e.clientY })
    }
    const onLeave = (): void => setLinkTooltip(null)
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.key === 'Meta' || e.key === 'Control') setLinkTooltip(null)
    }
    dom.addEventListener('mousemove', onMove)
    dom.addEventListener('mouseleave', onLeave)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      dom.removeEventListener('mousemove', onMove)
      dom.removeEventListener('mouseleave', onLeave)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [editor])
  useEffect(() => {
    if (!editor) return
    const dom = editor.view.dom
    const onClick = (e: MouseEvent): void => {
      const target = e.target instanceof Element ? e.target : null
      const link = target?.closest('.editor-link')
      if (!link) return

      const href = link.getAttribute('href') ?? ''
      if (link.hasAttribute('data-wikilink')) {
        e.preventDefault()
        e.stopPropagation()
        if (e.metaKey || e.ctrlKey) {
          handleEditorLink(href)
          return
        }
        const info = findWikiLinkAtDOM(editor.view, link)
        if (!info) return
        const coords = wikiEditCoords(link.getBoundingClientRect())
        setWikiPopup(null)
        setWikiEdit({
          pos: info.pos,
          name: String(info.node.attrs.name ?? ''),
          label: String(info.node.attrs.label ?? ''),
          ...coords
        })
        return
      }
      if (e.metaKey || e.ctrlKey) {
        e.preventDefault()
        e.stopPropagation()
        handleEditorLink(href)
      } else {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    dom.addEventListener('click', onClick, true)
    return () => dom.removeEventListener('click', onClick, true)
  }, [editor])

  useEffect(() => {
    if (!wikiEdit) return
    const onDown = (e: MouseEvent): void => {
      const target = e.target instanceof Element ? e.target : null
      if (target?.closest('.wiki-edit-popup')) return
      if (target?.closest('a[data-wikilink]')) return
      setWikiEdit(null)
    }
    window.addEventListener('mousedown', onDown, true)
    return () => window.removeEventListener('mousedown', onDown, true)
  }, [wikiEdit])

  useEffect(() => {
    if (!editor) return
    if (findTerm) {
      setFind(editor, findTerm, matchCase)
    } else {
      clearFind(editor)
    }
  }, [editor, findTerm, matchCase])

  useEffect(() => {
    if (!editor) return
    if (!findOpen) clearFind(editor)
  }, [editor, findOpen])

  // Menu Select All routing: caret inside a code block selects that block only,
  // everything else falls back to the app-wide select-all handler.
  useEffect(() => {
    if (!editor) return
    setEditorSelectAllHandler(() => {
      if (!editor.view.hasFocus()) return false
      if (!rawMode && codeBlockSelectAll(editor)) return true
      editor.commands.selectAll()
      return true
    })
    return () => setEditorSelectAllHandler(null)
  }, [editor, rawMode])

  useEffect(() => {
    if (findOpen && !rawMode) findInputRef.current?.focus()
  }, [findOpen, rawMode])

  useEffect(() => {
    if (editorPanel !== 'links' || rawMode || !activeProject) return
    let cancelled = false
    window.ptnotes.notes
      .links(activeProject, noteId)
      .then((result) => {
        if (!cancelled) setNoteLinks(result)
      })
      .catch(() => {
        if (!cancelled) setNoteLinks({ incoming: [], outgoing: [] })
      })
    return () => {
      cancelled = true
    }
  }, [editorPanel, rawMode, activeProject, noteId, notes, linksVersion])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        if (rawMode) return
        e.preventDefault()
        e.stopPropagation()
        if (findOpen) {
          findInputRef.current?.focus()
          findInputRef.current?.select()
        } else {
          setFindOpen(true)
        }
        return
      }
      if (e.key === 'Escape' && findOpen) {
        setFindOpen(false)
        editor?.commands.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [findOpen, rawMode, editor])

  if (!editor) {
    return <div className="editor empty-state">Loading editor…</div>
  }

  function toggleLink(): void {
    const info = selectionLinkInfo(editor.state)
    setLinkPrompt({
      from: info.from,
      to: info.to,
      link: info.link,
      href: info.link?.href ?? '',
      error: null
    })
  }

  function closeLinkPrompt(): void {
    const prompt = linkPrompt
    setLinkPrompt(null)
    if (prompt) editor.chain().focus().setTextSelection({ from: prompt.from, to: prompt.to }).run()
  }

  function submitLinkPrompt(url: string): void {
    const prompt = linkPrompt
    if (!prompt) return
    const range = prompt.link
      ? { from: prompt.link.from, to: prompt.link.to }
      : { from: prompt.from, to: prompt.to }
    if (range.from === range.to) {
      setLinkPrompt({
        ...prompt,
        error: 'Select some text, or click inside a link to edit its URL.'
      })
      return
    }
    if (!isAllowedUri(url, [...LINK_PROTOCOLS])) {
      setLinkPrompt({
        ...prompt,
        error: 'Unsupported URL. Use https://…, mailto:, note:, skill: or file:.'
      })
      return
    }
    const ok = editor.chain().focus().setTextSelection(range).setLink({ href: url }).run()
    if (!ok) {
      setLinkPrompt({ ...prompt, error: 'Could not apply that URL.' })
      return
    }
    setLinkPrompt(null)
  }

  function removeLink(): void {
    const prompt = linkPrompt
    if (!prompt) return
    const range = prompt.link
      ? { from: prompt.link.from, to: prompt.link.to }
      : { from: prompt.from, to: prompt.to }
    setLinkPrompt(null)
    if (range.from === range.to) return
    editor.chain().focus().setTextSelection(range).unsetLink().run()
  }

  function closeWikiEdit(): void {
    const edit = wikiEdit
    setWikiEdit(null)
    if (!edit) return
    const node = editor.state.doc.nodeAt(edit.pos)
    if (node && node.type.name === 'wikiLink') {
      editor
        .chain()
        .focus()
        .setTextSelection(edit.pos + node.nodeSize)
        .run()
    } else {
      editor.commands.focus()
    }
  }

  function saveWikiEdit(name: string, label: string): void {
    const edit = wikiEdit
    if (!edit) return
    const node = editor.state.doc.nodeAt(edit.pos)
    if (!node || node.type.name !== 'wikiLink') {
      setWikiEdit(null)
      return
    }
    const linkName = wikiLinkName(name)
    if (!linkName) return
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(edit.pos, undefined, { name: linkName, label: label.trim() })
    )
    closeWikiEdit()
  }

  function unlinkWikiEdit(): void {
    const edit = wikiEdit
    if (!edit) return
    const node = editor.state.doc.nodeAt(edit.pos)
    if (!node || node.type.name !== 'wikiLink') {
      setWikiEdit(null)
      return
    }
    const text = String(node.attrs.label || node.attrs.name || '')
    const tr = editor.state.tr
    if (text) tr.replaceWith(edit.pos, edit.pos + node.nodeSize, editor.state.schema.text(text))
    else tr.delete(edit.pos, edit.pos + node.nodeSize)
    tr.setSelection(TextSelection.create(tr.doc, edit.pos + text.length))
    editor.view.dispatch(tr)
    setWikiEdit(null)
    editor.commands.focus()
  }

  function insertGalleryNames(names: string[]): void {
    if (!editor || !names.length) return
    editor
      .chain()
      .focus()
      .insertContent(
        names.map((name) => ({
          type: 'image',
          attrs: {
            src: relativeImageSrc(noteFolder, `images/${name}`),
            alt: altFromGalleryName(name)
          }
        }))
      )
      .run()
  }

  function toggleRaw(): void {
    setWikiPopup(null)
    setWikiEdit(null)
    setLinkPrompt(null)
    if (rawMode) {
      const ta = rawRef.current
      pendingScrollRatio.current = ta ? scrollRatio(ta) : null
      editor.commands.setContent(rawText, { contentType: 'markdown', emitUpdate: false })
      setRawMode(false)
    } else {
      const scroller =
        contentEl ?? wrapRef.current?.querySelector<HTMLElement>('.editor-content') ?? null
      pendingScrollRatio.current = scroller ? scrollRatio(scroller) : null
      setRawText(editor.getMarkdown())
      setTableMenu(null)
      setFormatMenu(null)
      setFindOpen(false)
      setRawMode(true)
    }
  }

  function handleRawChange(e: React.ChangeEvent<HTMLTextAreaElement>): void {
    const text = e.target.value
    setRawText(text)
    scheduleSave(text)
    revealRawCaret(e.target, metaRef.current)
  }

  function scrollToHeading(pos: number): void {
    const node = editor.view.nodeDOM(pos)
    const el = node instanceof HTMLElement ? node : node instanceof Node ? node.parentElement : null
    if (!el) return
    const scroller = editor.view.dom.closest<HTMLElement>('.editor-content')
    if (!scroller) {
      el.scrollIntoView({ block: 'start' })
      return
    }
    const top = Math.max(
      0,
      scroller.scrollTop + el.getBoundingClientRect().top - chromeBottomFor(el) - 12
    )
    scroller.scrollTo({ top, behavior: 'smooth' })
  }

  function startTocResize(e: React.PointerEvent): void {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const wrapWidth = wrapRef.current?.getBoundingClientRect().width ?? 0
    const maxWidth = Math.max(TOC_MIN_WIDTH, Math.min(TOC_MAX_WIDTH, wrapWidth - 24))
    const startWidth = Math.min(tocWidth, maxWidth)
    let last = startWidth
    document.body.style.cursor = 'col-resize'
    const onMove = (ev: PointerEvent): void => {
      last = Math.min(
        maxWidth,
        Math.max(TOC_MIN_WIDTH, Math.round(startWidth + ev.clientX - startX))
      )
      setTocWidth(last)
    }
    const onUp = (): void => {
      document.body.style.cursor = ''
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      document.removeEventListener('pointercancel', onUp)
      localStorage.setItem('ptnotes:tocWidth', String(last))
    }
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
    document.addEventListener('pointercancel', onUp)
  }

  function resetTocWidth(): void {
    setTocWidth(TOC_DEFAULT_WIDTH)
    localStorage.setItem('ptnotes:tocWidth', String(TOC_DEFAULT_WIDTH))
  }

  function openLinkGroup(group: NoteLinkGroup): void {
    if (group.noteId) {
      const st = useAppStore.getState()
      void st
        .selectNote(group.noteId)
        .then(() => st.setTab('notes'))
        .catch(() => {})
      return
    }
    void openNoteByName(group.name).catch(() => {})
  }

  return (
    <div
      className={`editor-wrap${findOpen && !rawMode ? ' editor-find-open' : ''}`}
      ref={wrapRef}
      onDragOver={(e) => {
        if (rawMode || !e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDropActive(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return
        setDropActive(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDropActive(false)
      }}
    >
      {!rawMode && (
        <div className="editor-toolbar" ref={toolbarRef}>
          <ToolbarBtn
            icon={mdiFormatHeader1}
            title="Heading 1"
            active={state.isH1}
            onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
          />
          <ToolbarBtn
            icon={mdiFormatHeader2}
            title="Heading 2"
            active={state.isH2}
            onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          />
          <ToolbarBtn
            icon={mdiFormatHeader3}
            title="Heading 3"
            active={state.isH3}
            onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          />
          <span className="tb-sep" />
          <ToolbarBtn
            icon={mdiFormatBold}
            title="Bold"
            active={state.isBold}
            onClick={() => editor.chain().focus().toggleBold().run()}
          />
          <ToolbarBtn
            icon={mdiFormatItalic}
            title="Italic"
            active={state.isItalic}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          />
          <ToolbarBtn
            icon={mdiFormatUnderline}
            title="Underline"
            active={state.isUnderline}
            onClick={() => editor.chain().focus().toggleUnderline().run()}
          />
          <ToolbarBtn
            icon={mdiFormatStrikethroughVariant}
            title="Strikethrough"
            active={state.isStrike}
            onClick={() => editor.chain().focus().toggleStrike().run()}
          />
          <ToolbarBtn
            icon={mdiCodeTags}
            title="Inline code"
            active={state.isCode}
            onClick={() => editor.chain().focus().toggleCode().run()}
          />
          <span className="tb-sep" />
          <ToolbarBtn
            icon={mdiFormatListBulleted}
            title="Bullet list"
            active={state.isBullet}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          />
          <ToolbarBtn
            icon={mdiFormatListNumbered}
            title="Numbered list"
            active={state.isOrdered}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
          />
          <ToolbarBtn
            icon={mdiFormatListChecks}
            title="Task list"
            active={state.isTask}
            onClick={() => editor.chain().focus().toggleTaskList().run()}
          />
          <span className="tb-sep" />
          <ToolbarBtn
            icon={mdiFormatQuoteOpen}
            title="Blockquote"
            active={state.isQuote}
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
          />
          <ToolbarBtn
            icon={mdiCodeBraces}
            title="Code block"
            active={state.isCodeBlock}
            onClick={() => {
              editor.commands.focus()
              toggleCodeBlockMerged(editor)
            }}
          />
          <ToolbarBtn icon={mdiLinkVariant} title="Link" onClick={toggleLink} />
          <ToolbarBtn
            icon={mdiImageOutline}
            title="Insert image"
            onClick={() => setGalleryOpen(true)}
          />
          <ToolbarBtn
            icon={mdiTablePlus}
            title="Insert table"
            active={state.isTable}
            onClick={() =>
              editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
            }
          />
          {state.isTable && (
            <>
              <span className="tb-sep" />
              <ToolbarBtn
                icon={mdiTableColumnPlusBefore}
                title="Insert column before"
                onClick={() => editor.chain().focus().addColumnBefore().run()}
              />
              <ToolbarBtn
                icon={mdiTableColumnPlusAfter}
                title="Insert column after"
                onClick={() => editor.chain().focus().addColumnAfter().run()}
              />
              <ToolbarBtn
                icon={mdiTableColumnRemove}
                title="Delete column"
                disabled={!state.canDeleteColumn}
                onClick={() => editor.chain().focus().deleteColumn().run()}
              />
              <ToolbarBtn
                icon={mdiTableRowPlusBefore}
                title="Insert row before"
                onClick={() => editor.chain().focus().addRowBefore().run()}
              />
              <ToolbarBtn
                icon={mdiTableRowPlusAfter}
                title="Insert row after"
                onClick={() => editor.chain().focus().addRowAfter().run()}
              />
              <ToolbarBtn
                icon={mdiTableRowRemove}
                title="Delete row"
                disabled={!state.canDeleteRow}
                onClick={() => editor.chain().focus().deleteRow().run()}
              />
              <ToolbarBtn
                icon={mdiTableRemove}
                title="Delete table"
                onClick={() => editor.chain().focus().deleteTable().run()}
              />
            </>
          )}
          <ToolbarBtn
            icon={mdiMinus}
            title="Horizontal rule"
            onClick={() => editor.chain().focus().setHorizontalRule().run()}
          />
          <span className="tb-sep" />
          <ToolbarBtn
            icon={mdiMagnify}
            title="Find"
            active={findOpen}
            onClick={() => setFindOpen(!findOpen)}
          />
          <ToolbarBtn
            icon={mdiUndoVariant}
            title="Undo"
            disabled={!state.canUndo}
            onClick={() => editor.chain().focus().undo().run()}
          />
          <ToolbarBtn
            icon={mdiRedoVariant}
            title="Redo"
            disabled={!state.canRedo}
            onClick={() => editor.chain().focus().redo().run()}
          />
        </div>
      )}
      {!rawMode && findOpen && (
        <div className="find-bar" ref={findBarRef}>
          <input
            ref={findInputRef}
            className="find-input"
            value={findTerm}
            placeholder="Find"
            spellCheck={false}
            onChange={(e) => setFindTerm(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                findStep(editor, 1)
              }
            }}
          />
          {findTerm && (
            <span className="find-count">
              {findState.count ? `${findState.index + 1}/${findState.count}` : '0/0'}
            </span>
          )}
          <button
            type="button"
            className="tb-btn"
            title="Previous match"
            disabled={!findState.count}
            onClick={() => findStep(editor, -1)}
          >
            <MdiIcon path={mdiChevronUp} size={16} />
          </button>
          <button
            type="button"
            className="tb-btn"
            title="Next match"
            disabled={!findState.count}
            onClick={() => findStep(editor, 1)}
          >
            <MdiIcon path={mdiChevronDown} size={16} />
          </button>
          <button
            type="button"
            className={`tb-btn ${matchCase ? 'active' : ''}`}
            title="Match case"
            onClick={() => setMatchCase(!matchCase)}
          >
            <MdiIcon path={mdiFormatLetterCase} size={16} />
          </button>
          <span className="tb-sep" />
          <input
            className="find-input find-replace-input"
            value={replaceTerm}
            placeholder="Replace"
            spellCheck={false}
            onChange={(e) => setReplaceTerm(e.target.value)}
          />
          <button
            type="button"
            className="tb-btn"
            title="Replace"
            disabled={!findState.count}
            onClick={() => replaceCurrent(editor, replaceTerm)}
          >
            <MdiIcon path={mdiFileReplaceOutline} size={16} />
          </button>
          <button
            type="button"
            className="tb-btn"
            title="Replace all"
            disabled={!findState.count}
            onClick={() => replaceAll(editor, replaceTerm)}
          >
            <MdiIcon path={mdiFindReplace} size={16} />
          </button>
          <span className="find-spacer" />
          <button
            type="button"
            className="tb-btn"
            title="Close find (Esc)"
            onClick={() => setFindOpen(false)}
          >
            <MdiIcon path={mdiClose} size={16} />
          </button>
        </div>
      )}
      {!rawMode && (
        <div className="editor-capsule" role="group" aria-label="Editor panels">
          <button
            type="button"
            className={`editor-capsule-btn${editorPanel === 'toc' ? ' active' : ''}`}
            title="Table of contents"
            aria-label="Table of contents"
            aria-pressed={editorPanel === 'toc'}
            onClick={() => setEditorPanel(editorPanel === 'toc' ? null : 'toc')}
          >
            <MdiIcon path={mdiTableOfContents} size={18} />
          </button>
          <button
            type="button"
            className={`editor-capsule-btn${editorPanel === 'links' ? ' active' : ''}`}
            title="Links"
            aria-label="Links"
            aria-pressed={editorPanel === 'links'}
            onClick={() => setEditorPanel(editorPanel === 'links' ? null : 'links')}
          >
            <MdiIcon path={mdiFileArrowLeftRightOutline} size={18} />
          </button>
        </div>
      )}
      {!rawMode && editorPanel && (
        <div className="toc-panel frost" style={{ width: tocWidth }}>
          <div className="toc-header">
            <span>{editorPanel === 'toc' ? 'Table of Contents' : 'Links'}</span>
            <button
              type="button"
              className="toc-close"
              title={editorPanel === 'toc' ? 'Hide table of contents' : 'Hide links'}
              aria-label={editorPanel === 'toc' ? 'Hide table of contents' : 'Hide links'}
              onClick={() => setEditorPanel(null)}
            >
              <MdiIcon path={mdiClose} size={16} />
            </button>
          </div>
          {editorPanel === 'toc' ? (
            <div className="toc-list">
              {tocHeadings.length ? (
                tocHeadings.map((h) => (
                  <button
                    key={`${h.pos}-${h.level}`}
                    type="button"
                    className={`toc-item toc-level-${h.level}`}
                    title={h.text}
                    onClick={() => scrollToHeading(h.pos)}
                  >
                    {h.text}
                  </button>
                ))
              ) : (
                <div className="toc-empty">No headings</div>
              )}
            </div>
          ) : (
            <EditorLinksPanel
              links={noteLinks ?? { incoming: [], outgoing: [] }}
              loading={noteLinks === null}
              onOpen={openLinkGroup}
            />
          )}
          <span
            className="toc-resize-handle"
            title="Drag to resize — double-click to reset"
            onPointerDown={startTocResize}
            onDoubleClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              resetTocWidth()
            }}
          />
        </div>
      )}
      {rawMode ? (
        <textarea
          className="editor-raw"
          ref={rawRef}
          value={rawText}
          onChange={handleRawChange}
          spellCheck={false}
          autoFocus
        />
      ) : (
        <EditorContent
          editor={editor}
          ref={setContentEl}
          className={`editor-content${modKeyDown ? ' mod-key-down' : ''}`}
          onContextMenu={(e) => {
            const target = e.target instanceof Element ? e.target : null
            if (target?.closest('table')) {
              setFormatMenu(null)
              e.preventDefault()
              const coords = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })
              if (coords) editor.commands.setTextSelection(coords.pos)
              setTableMenu({
                x: Math.min(e.clientX, window.innerWidth - 200),
                y: Math.min(e.clientY, window.innerHeight - 280)
              })
              return
            }
            e.preventDefault()
            const coords = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })
            if (coords) {
              const sel = editor.state.selection
              const insideSelection = !sel.empty && sel.from <= coords.pos && coords.pos <= sel.to
              if (!insideSelection) editor.commands.setTextSelection(coords.pos)
            }
            setTableMenu(null)
            setFormatMenu({
              x: Math.min(e.clientX, window.innerWidth - 220),
              y: Math.min(e.clientY, window.innerHeight - 280)
            })
            editor.view.dispatch(editor.state.tr.setMeta(bubbleMenuKey, 'hide'))
          }}
        />
      )}
      {!rawMode && formatHelperEnabled && (
        <BubbleMenu
          editor={editor}
          pluginKey={bubbleMenuKey}
          appendTo={() => document.body}
          options={{ placement: 'top', offset: 0 }}
          getReferencedVirtualElement={() => getFormatMenuAnchor(editor)}
          shouldShow={({ view, state }) => {
            if (state.selection.empty) return false
            if (!view.hasFocus()) return false
            if (editor.isActive('codeBlock')) return false
            if (editor.isActive('image')) return false
            if (editor.isActive('table')) return false
            return true
          }}
        >
          <div className="bubble-menu">
            <FormatButtons editor={editor} state={state} />
            <button
              type="button"
              className="bubble-close"
              title="Turn off format helper"
              onClick={() => setFormatHelperEnabled(false)}
            >
              <MdiIcon path={mdiCloseCircle} size={16} />
            </button>
          </div>
        </BubbleMenu>
      )}
      {!rawMode && editor && (
        <BubbleMenu
          editor={editor}
          pluginKey={codeBlockLangMenuKey}
          appendTo={() => document.body}
          updateDelay={120}
          options={{ placement: 'top-start', offset: 0 }}
          getReferencedVirtualElement={() => getLangMenuAnchor(editor)}
          shouldShow={({ view }) => {
            if (!view.hasFocus()) return false
            return editor.isActive('codeBlock')
          }}
        >
          <div className="code-block-lang-menu">
            <span className="code-block-lang-label">Language</span>
            <select
              aria-label="Change code block language"
              value={state?.codeBlockLang ? state.codeBlockLang : 'text'}
              onMouseDown={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onChange={(e) => {
                applyCodeBlockLang(editor, e.target.value)
              }}
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.key} value={l.key}>
                  {l.label}
                </option>
              ))}
            </select>
            {suggestedLang && (
              <button
                type="button"
                className="code-block-lang-suggest"
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => applyCodeBlockLang(editor, suggestedLang)}
              >
                <MdiIcon path={mdiChevronDoubleLeft} size={16} />
                suggest{' '}
                {SUPPORTED_LANGUAGES.find((l) => l.key === suggestedLang)?.label ?? suggestedLang}
              </button>
            )}
            {showPrettyJson && (
              <button
                type="button"
                className="code-block-lang-pretty"
                title="Pretty JSON"
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => prettyJsonInCodeBlock(editor)}
              >
                <MdiIcon path={mdiCodeJson} size={16} />
                Pretty JSON
              </button>
            )}
            {showPrettyMarkup && markupMode && (
              <button
                type="button"
                className="code-block-lang-pretty"
                title={`Pretty ${markupMode === 'html' ? 'HTML' : 'XML'}`}
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => prettyMarkupInCodeBlock(editor, markupMode)}
              >
                <MdiIcon path={mdiXml} size={16} />
                Pretty {markupMode === 'html' ? 'HTML' : 'XML'}
              </button>
            )}
          </div>
        </BubbleMenu>
      )}
      <div className="editor-meta" ref={metaRef}>
        <span>
          Saving to{' '}
          <code>
            notes/{noteFolder ? `${noteFolder}/` : ''}
            {noteId}.md
          </code>{' '}
          · markdown
        </span>
        <div className="editor-meta-actions">
          <div className="seg editor-size-seg" role="radiogroup" aria-label="Font size">
            {FONT_SIZE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={fontSize === opt.value}
                className={`seg-btn${fontSize === opt.value ? ' active' : ''}`}
                title={opt.label}
                onClick={() => setFontSize(opt.value)}
              >
                <MdiIcon path={opt.icon} size={15} />
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`format-helper-toggle ${rawMode ? 'active' : ''}`}
            title="Show raw markdown"
            onClick={toggleRaw}
          >
            RAW
          </button>
          <button
            type="button"
            className={`format-helper-toggle ${formatHelperEnabled ? 'active' : ''}`}
            title="Format helper"
            onClick={() => setFormatHelperEnabled(!formatHelperEnabled)}
          >
            <MdiIcon path={mdiFormatText} size={16} />
          </button>
        </div>
      </div>
      {!rawMode && tableMenu && state.isTable && (
        <>
          <div
            className="menu-overlay"
            onClick={() => setTableMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault()
              setTableMenu(null)
            }}
          />
          <div
            className="note-menu"
            style={{ left: tableMenu.x, top: tableMenu.y }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="note-menu-item"
              onClick={() => {
                editor.chain().focus().addColumnBefore().run()
                setTableMenu(null)
              }}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiTableColumnPlusBefore} size={16} />
              </span>
              Insert column before
            </button>
            <button
              className="note-menu-item"
              onClick={() => {
                editor.chain().focus().addColumnAfter().run()
                setTableMenu(null)
              }}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiTableColumnPlusAfter} size={16} />
              </span>
              Insert column after
            </button>
            <button
              className="note-menu-item"
              disabled={!state.canDeleteColumn}
              onClick={() => {
                editor.chain().focus().deleteColumn().run()
                setTableMenu(null)
              }}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiTableColumnRemove} size={16} />
              </span>
              Delete column
            </button>
            <div className="note-menu-sep" />
            <button
              className="note-menu-item"
              onClick={() => {
                editor.chain().focus().addRowBefore().run()
                setTableMenu(null)
              }}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiTableRowPlusBefore} size={16} />
              </span>
              Insert row before
            </button>
            <button
              className="note-menu-item"
              onClick={() => {
                editor.chain().focus().addRowAfter().run()
                setTableMenu(null)
              }}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiTableRowPlusAfter} size={16} />
              </span>
              Insert row after
            </button>
            <button
              className="note-menu-item"
              disabled={!state.canDeleteRow}
              onClick={() => {
                editor.chain().focus().deleteRow().run()
                setTableMenu(null)
              }}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiTableRowRemove} size={16} />
              </span>
              Delete row
            </button>
            <div className="note-menu-sep" />
            <button
              className="note-menu-item danger"
              onClick={() => {
                editor.chain().focus().deleteTable().run()
                setTableMenu(null)
              }}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiTableRemove} size={16} />
              </span>
              Delete table
            </button>
          </div>
        </>
      )}
      {!rawMode && formatMenu && (
        <>
          <div
            className="menu-overlay"
            onClick={() => setFormatMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault()
              setFormatMenu(null)
            }}
          />
          <div
            className="note-menu"
            style={{ left: formatMenu.x, top: formatMenu.y }}
            onClick={(e) => e.stopPropagation()}
          >
            <FormatButtons
              editor={editor}
              state={state}
              withLabels
              onRun={() => setFormatMenu(null)}
            />
          </div>
        </>
      )}
      {linkPrompt && (
        <PromptModal
          title={linkPrompt.link ? 'Edit link' : 'Link URL'}
          placeholder="https://…"
          initialValue={linkPrompt.href}
          submitLabel={linkPrompt.link ? 'Update' : 'Insert'}
          error={linkPrompt.error}
          onRemove={linkPrompt.link ? removeLink : undefined}
          removeLabel="Remove link"
          onClose={closeLinkPrompt}
          onSubmit={submitLinkPrompt}
        />
      )}
      {galleryOpen && (
        <GalleryModal
          onClose={() => setGalleryOpen(false)}
          onInsert={(names) => {
            setGalleryOpen(false)
            insertGalleryNames(names)
          }}
        />
      )}
      {!rawMode && dropActive && <div className="editor-drop-overlay">Drop images to insert</div>}
      {!rawMode && wikiPopup && (
        <WikiLinkPopup
          items={wikiItems}
          query={wikiPopup.query}
          index={wikiIndex}
          x={wikiPopup.x}
          y={wikiPopup.y}
          above={wikiPopup.above}
          onPick={(note) => acceptWikiNote(note.name, wikiPopup.from, wikiPopup.to)}
          onCreate={() => createWikiLink(wikiPopup.from, wikiPopup.to, wikiPopup.query)}
          onHover={(index) => setWikiPopup((prev) => (prev ? { ...prev, index } : prev))}
        />
      )}
      {!rawMode && wikiEdit && (
        <WikiLinkEditPopup
          key={wikiEdit.pos}
          name={wikiEdit.name}
          label={wikiEdit.label}
          notes={notes}
          x={wikiEdit.x}
          y={wikiEdit.y}
          above={wikiEdit.above}
          onSave={saveWikiEdit}
          onUnlink={unlinkWikiEdit}
          onCancel={closeWikiEdit}
        />
      )}
      {linkTooltip && (
        <div className="editor-link-tooltip" style={{ left: linkTooltip.x, top: linkTooltip.y }}>
          {linkTooltip.label}
        </div>
      )}
    </div>
  )
}
