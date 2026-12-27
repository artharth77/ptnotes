import { getMarkRange } from '@tiptap/core'
import type { EditorState } from '@tiptap/pm/state'

export interface LinkRange {
  from: number
  to: number
  href: string
}

export interface SelectionLinkInfo {
  from: number
  to: number
  /** The full range of the link mark containing the selection, if any. */
  link: LinkRange | null
}

function linkRangeAt(state: EditorState, pos: number): { from: number; to: number } | null {
  const type = state.schema.marks.link
  if (!type) return null
  if (pos < 0 || pos > state.doc.content.size) return null
  return getMarkRange(state.doc.resolve(pos), type) ?? null
}

function hrefInRange(state: EditorState, from: number, to: number): string | null {
  const type = state.schema.marks.link
  if (!type) return null
  let href: string | null = null
  state.doc.nodesBetween(from, to, (node) => {
    if (href != null || !node.isText) return
    const mark = node.marks.find((item) => item.type === type)
    if (mark) href = String(mark.attrs.href ?? '')
  })
  return href
}

/**
 * Snapshot what a link action should operate on: a selection wholly inside an
 * existing link is expanded to that link's full range so changing its URL never
 * splits the link, while any other selection keeps its own range.
 */
export function selectionLinkInfo(state: EditorState): SelectionLinkInfo {
  const { from, to, empty } = state.selection
  const start = linkRangeAt(state, from)
  const end = empty ? start : linkRangeAt(state, to)
  if (start && end && start.from === end.from && start.to === end.to) {
    const href = hrefInRange(state, start.from, start.to)
    if (href != null) return { from, to, link: { ...start, href } }
  }
  return { from, to, link: null }
}
