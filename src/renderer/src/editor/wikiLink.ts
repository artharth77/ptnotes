import { Node, mergeAttributes, nodeInputRule, nodePasteRule } from '@tiptap/core'
import type { JSONContent } from '@tiptap/core'
import type { EditorState } from '@tiptap/pm/state'
import type { NoteMeta } from '@shared/types'

const WIKI_LINK_RE = /\[\[([^[\]\n|]+)\]\]/g
const WIKI_LINK_INPUT_RE = /\[\[([^[\]\n|]+)\]\]$/
const WIKI_TRIGGER_RE = /\[\[([^[\]\n\ufffc]*)$/

export interface WikiTrigger {
  from: number
  to: number
  query: string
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

/**
 * `[text](note.md)` — a relative, scheme-less markdown link ending in `.md` is
 * an internal note link. Returns the note name (no extension, decoded) or null.
 */
export function noteNameFromMdHref(href: string): string | null {
  const raw = href.trim()
  if (!raw || raw.startsWith('#') || raw.startsWith('/')) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return null
  const path = raw.split(/[?#]/, 1)[0]
  if (!/\.md$/i.test(path)) return null
  const base = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const name = base.slice(0, -3).trim()
  if (!name) return null
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

/** Prefix matches first, then substring matches; the source order is kept within each group. */
export function filterNoteMatches(notes: NoteMeta[], query: string): NoteMeta[] {
  const q = query.trim().toLowerCase()
  if (!q) return notes
  const prefix: NoteMeta[] = []
  const rest: NoteMeta[] = []
  for (const note of notes) {
    const name = note.name.toLowerCase()
    if (name.startsWith(q)) prefix.push(note)
    else if (name.includes(q)) rest.push(note)
  }
  return [...prefix, ...rest]
}

/**
 * Obsidian-style `[[Note Name]]` link. Stored verbatim in the markdown but
 * rendered as a note chip (brackets hidden) that opens on Cmd/Ctrl+click via
 * the editor's existing `note:` link handling.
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
          element.getAttribute('data-note') ?? element.textContent ?? '',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-note': String(attributes.name ?? '')
        })
      }
    }
  },

  parseHTML() {
    return [{ tag: 'a[data-wikilink]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    const name = String(node.attrs.name ?? '')
    return [
      'a',
      mergeAttributes(HTMLAttributes, {
        href: `note:${name}`,
        'data-wikilink': 'true',
        class: 'editor-link wiki-link',
        title: `Open note: ${name}`
      }),
      name
    ]
  },

  parseMarkdown: (token, helpers) =>
    helpers.createNode('wikiLink', { name: String(token.name ?? '').trim() }, []),

  renderMarkdown: (node: JSONContent) => `[[${String(node.attrs?.name ?? '')}]]`,

  markdownTokenizer: {
    name: 'wikiLink',
    level: 'inline',
    start: (src: string) => src.indexOf('[['),
    tokenize(src: string) {
      const match = /^\[\[([^[\]\n|]+)\]\]/.exec(src)
      if (!match) return
      const name = match[1].trim()
      if (!name) return
      return { type: 'wikiLink', raw: match[0], name }
    }
  },

  addInputRules() {
    return [
      nodeInputRule({
        find: WIKI_LINK_INPUT_RE,
        type: this.type,
        getAttributes: (match) => ({ name: String(match[1] ?? '').trim() })
      })
    ]
  },

  addPasteRules() {
    return [
      nodePasteRule({
        find: WIKI_LINK_RE,
        type: this.type,
        getAttributes: (match) => ({ name: String(match[1] ?? '').trim() })
      })
    ]
  }
})
