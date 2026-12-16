import { slugify } from './slug'
import type { NoteMeta } from './types'

/**
 * Resolves a note link name against the note list: exact id/name, then the
 * filename-format slug. Only `.md` links may fall back to a substring match.
 */
export function resolveNoteByName(
  notes: NoteMeta[],
  name: string,
  options?: { substring?: boolean }
): NoteMeta | undefined {
  const slug = slugify(name)
  return (
    notes.find((n) => n.id === name) ??
    notes.find((n) => n.name === name) ??
    notes.find((n) => n.id === slug) ??
    notes.find((n) => n.name === slug) ??
    (options?.substring ? notes.find((n) => n.name.includes(slug)) : undefined)
  )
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

function decodeName(name: string): string {
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

/** True when a wiki-link/markdown-link name resolves to the note id. */
function linkNameMatches(name: string, noteId: string): boolean {
  return slugify(decodeName(name.trim())) === noteId
}

const WIKI_LINK_RE = /\[\[([^[\]\n|]+)\]\]/g

/** `[label](dest "title")` — the destination, optionally in angle brackets. */
const MD_LINK_RE = /\]\(\s*(<[^>\n]*>|[^()\s]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\s*\)/g

function rewriteWikiLinks(text: string, oldId: string, newId: string): string {
  return text.replace(WIKI_LINK_RE, (match, raw: string) =>
    linkNameMatches(raw, oldId) ? `[[${newId}]]` : match
  )
}

/** Rewrites an internal `.md` destination when it points at the renamed note. */
function rewriteNoteDestination(dest: string, oldId: string, newId: string): string | null {
  const angled = dest.startsWith('<') && dest.endsWith('>')
  const raw = angled ? dest.slice(1, -1) : dest
  if (!raw || raw.startsWith('#') || raw.startsWith('/')) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return null
  const path = raw.split(/[?#]/, 1)[0]
  if (!/\.md$/i.test(path)) return null
  const base = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const stem = base.slice(0, -3)
  if (!stem || !linkNameMatches(stem, oldId)) return null
  const newPath = `${path.slice(0, path.length - base.length)}${newId}${base.slice(-3)}`
  const next = `${newPath}${raw.slice(path.length)}`
  return angled ? `<${next}>` : next
}

function rewriteMdLinks(text: string, oldId: string, newId: string): string {
  return text.replace(MD_LINK_RE, (match, dest: string) => {
    const next = rewriteNoteDestination(dest, oldId, newId)
    if (next == null) return match
    const at = match.indexOf(dest)
    return `${match.slice(0, at)}${next}${match.slice(at + dest.length)}`
  })
}

/** Applies link rewriting only outside inline code spans. */
function rewriteOutsideCode(line: string, rewrite: (text: string) => string): string {
  let out = ''
  let i = 0
  while (i < line.length) {
    const tick = line.indexOf('`', i)
    if (tick < 0) {
      out += rewrite(line.slice(i))
      break
    }
    out += rewrite(line.slice(i, tick))
    let runEnd = tick
    while (line[runEnd] === '`') runEnd++
    const run = line.slice(tick, runEnd)
    const close = line.indexOf(run, runEnd)
    if (close < 0) {
      out += line.slice(tick)
      break
    }
    out += line.slice(tick, close + run.length)
    i = close + run.length
  }
  return out
}

/**
 * Rewrites every wiki link (`[[name]]`) and standard markdown note link
 * (`[label](name.md)`) that points at `oldName` so it points at `newName`
 * instead. Fenced code blocks and inline code spans are left untouched, link
 * labels, directory prefixes, `#fragment`/`?query` suffixes and the extension
 * case are preserved.
 */
export function rewriteNoteLinks(markdown: string, oldName: string, newName: string): string {
  const oldTitle = oldName.trim()
  const newTitle = newName.trim()
  if (!oldTitle || !newTitle) return markdown
  const oldId = slugify(oldTitle)
  const newId = slugify(newTitle)
  if (oldId === newId) return markdown

  const lines = markdown.split('\n')
  let fence: { char: string; len: number } | null = null
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence.char && fenceMatch[1].length >= fence.len) {
        fence = null
      }
      continue
    }
    if (fenceMatch) {
      fence = { char: fenceMatch[1][0], len: fenceMatch[1].length }
      continue
    }
    lines[i] = rewriteOutsideCode(line, (segment) =>
      rewriteMdLinks(rewriteWikiLinks(segment, oldId, newId), oldId, newId)
    )
  }
  return lines.join('\n')
}
