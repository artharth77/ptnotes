import { resolveImageGalleryPath } from './notePaths'

/**
 * References a note makes to files in its own gallery folder
 * (`<project>/notes/images/`), extracted from markdown body text.
 *
 * Only relative gallery references resolved from the note's folder are
 * returned; absolute paths, traversal outside the gallery, remote URLs and
 * backslashes are ignored so an export can never pull a file from outside the
 * gallery.
 */

/** Markdown links and images: `[alt](images/foo.png "title")` / `![alt](<../images/a b.png>)`. */
const MD_DEST = /\[[^\]]*\]\(\s*(<[^>\n]*>|[^\s)]+)/g
/** Reference-style definitions: `[id]: images/foo.png`. */
const MD_DEF = /^\s{0,3}\[[^\]]+\]:\s*(<[^>\n]*>|\S+)/gm
/** HTML images: `<img src="images/foo.png">`. */
const HTML_SRC = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi

function normalizeRef(raw: string, noteFolder: string): string | null {
  let value = raw.trim()
  if (!value) return null
  if (value.startsWith('<') && value.endsWith('>')) value = value.slice(1, -1).trim()
  const cut = value.search(/[?#]/)
  if (cut !== -1) value = value.slice(0, cut)
  if (!value) return null
  if (value.startsWith('/') || /^[a-zA-Z]:/.test(value) || /^[a-z][a-z0-9+.-]*:/i.test(value)) {
    return null
  }
  const gallery = resolveImageGalleryPath(noteFolder, value)
  if (!gallery) return null
  const segments = gallery.slice('images/'.length).split('/')
  if (segments.length === 0 || segments.some((s) => !s || s === '.' || s === '..')) return null
  return gallery
}

/** Unique gallery-root `images/...` references in the order they first appear. */
export function extractNoteImageRefs(markdown: string, noteFolder = ''): string[] {
  const refs: string[] = []
  const seen = new Set<string>()
  const push = (raw: string): void => {
    const ref = normalizeRef(raw, noteFolder)
    if (!ref || seen.has(ref)) return
    seen.add(ref)
    refs.push(ref)
  }
  for (const match of markdown.matchAll(MD_DEST)) push(match[1])
  for (const match of markdown.matchAll(MD_DEF)) push(match[1])
  for (const match of markdown.matchAll(HTML_SRC)) push(match[1] ?? match[2] ?? match[3] ?? '')
  return refs
}
