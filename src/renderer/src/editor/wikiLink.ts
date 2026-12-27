import { InputRule, Node, mergeAttributes, nodePasteRule } from '@tiptap/core'
import type { JSONContent } from '@tiptap/core'
import type { EditorState } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import type { NoteMeta } from '@shared/types'
import { slugify } from '@shared/slug'
import { parseWikiLinkContent } from '@shared/noteLinks'

const WIKI_LINK_RE = /\[\[([^[\]\n]+)\]\]/g
const WIKI_LINK_INPUT_RE = /\[\[([^[\]\n|]+)(?:\|([^[\]\n]*))?\]\]$/
const WIKI_TRIGGER_RE = /\[\[([^[\]\n\ufffc|]*)$/

export interface WikiTrigger {
  from: number
  to: number
  query: string
}

/**
 * Note filename format for a `[[...]]` link name: the text is slugified the
 * same way note files are, so a link always matches its note id. Blank input
 * has no name (the insert/create actions then stay a no-op).
 */
export function wikiLinkName(raw: string | null | undefined): string {
  const name = String(raw ?? '')
    .trim()
    .replace(/\\/g, '/')
  if (!name) return ''
  return name
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .map((seg) => slugify(seg))
    .join('/')
}

/**
 * The `[[name` token that sits right before the caret, if any. Returns null
 * inside code blocks / inline code or when the selection is not collapsed.
 */
export function findWikiTrigger(state: EditorState): WikiTrigger | null {
  const { selection } = state
  if (!selection.empty) return null
  const $from = selection.$from
  if (!$from.parent.isTextblock) return null
  if ($from.parent.type.name === 'codeBlock') return null
  const codeMark = state.schema.marks.code
  if (codeMark && codeMark.isInSet($from.marks())) return null
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc')
  const match = WIKI_TRIGGER_RE.exec(before)
  if (!match) return null
  return { from: $from.pos - match[0].length, to: $from.pos, query: match[1] }
}

/** Resolve the wikiLink node rendered as `el` and its document position. */
export function findWikiLinkAtDOM(
  view: EditorView,
  el: Element
): { pos: number; node: PMNode } | null {
  let base: number
  try {
    base = view.posAtDOM(el, 0)
  } catch {
    return null
  }
  for (const pos of [base - 1, base, base + 1]) {
    const node = view.state.doc.nodeAt(pos)
    if (node?.type.name === 'wikiLink' && view.nodeDOM(pos) === el) return { pos, node }
  }
  return null
}

/** Prefix matches first, then substring matches; the source order is kept within each group. */
export function filterNoteMatches(notes: NoteMeta[], query: string): NoteMeta[] {
  const q = query.trim().toLowerCase()
  if (!q) return notes
  const prefix: NoteMeta[] = []
  const rest: NoteMeta[] = []
  for (const note of notes) {
    const name = note.name.toLowerCase()
    const ref = note.folder ? `${note.folder}/${note.name}`.toLowerCase() : name
    if (name.startsWith(q) || ref.startsWith(q)) prefix.push(note)
    else if (name.includes(q) || ref.includes(q)) rest.push(note)
  }
  return [...prefix, ...rest]
}

/**
 * Obsidian-style `[[Note Name]]` link. Stored in the markdown in note filename
 * format (`[[note-name]]`) but rendered as a note chip (brackets hidden) that
 * opens on Cmd/Ctrl+click via the editor's existing `note:` link handling.
 */
export const WikiLink = Node.create({
  name: 'wikiLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      name: {
        default: '',
        parseHTML: (element: HTMLElement) =>
          wikiLinkName(element.getAttribute('data-note') ?? element.textContent ?? ''),
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-note': String(attributes.name ?? '')
        })
      },
      label: {
        default: '',
        parseHTML: (element: HTMLElement) => element.getAttribute('data-label') ?? '',
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.label ? { 'data-label': String(attributes.label) } : {}
      }
    }
  },

  parseHTML() {
    return [{ tag: 'a[data-wikilink]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    const name = String(node.attrs.name ?? '')
    const label = String(node.attrs.label ?? '')
    return [
      'a',
      mergeAttributes(HTMLAttributes, {
        href: `note:${name}`,
        'data-wikilink': 'true',
        class: 'editor-link wiki-link',
        title: label ? `Open note: ${name} (${label})` : `Open note: ${name}`
      }),
      label || name
    ]
  },

  parseMarkdown: (token, helpers) => {
    const name = wikiLinkName(String(token.name ?? ''))
    if (!name) return []
    const label = String(token.label ?? '').trim()
    return helpers.createNode('wikiLink', { name, label }, [])
  },

  renderMarkdown: (node: JSONContent) => {
    const name = String(node.attrs?.name ?? '')
    const label = String(node.attrs?.label ?? '').trim()
    return label ? `[[${name}|${label}]]` : `[[${name}]]`
  },

  markdownTokenizer: {
    name: 'wikiLink',
    level: 'inline',
    start: (src: string) => src.indexOf('[['),
    tokenize(src: string) {
      const match = /^\[\[([^[\]\n]+)\]\]/.exec(src)
      if (!match) return
      const parsed = parseWikiLinkContent(match[1])
      if (!parsed.target) return
      return {
        type: 'wikiLink',
        raw: match[0],
        name: parsed.target,
        label: parsed.label
      }
    }
  },

  addInputRules() {
    const type = this.type
    return [
      // `nodeInputRule` only replaces the regex capture group and leaves the
      // surrounding `[[` / `]]` as text, so replace the whole match instead.
      new InputRule({
        find: WIKI_LINK_INPUT_RE,
        handler: ({ state, range, match }) => {
          const name = wikiLinkName(match[1] ?? '')
          if (!name) return
          const label = String(match[2] ?? '').trim()
          state.tr.replaceWith(range.from, range.to, type.create({ name, label }))
        }
      })
    ]
  },

  addPasteRules() {
    return [
      nodePasteRule({
        find: WIKI_LINK_RE,
        type: this.type,
        getAttributes: (match) => {
          const parsed = parseWikiLinkContent(match[1] ?? '')
          return { name: wikiLinkName(parsed.target), label: parsed.label }
        }
      })
    ]
  }
})
