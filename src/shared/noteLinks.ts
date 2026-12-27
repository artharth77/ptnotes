import { slugify } from './slug'
import { normalizeFolderPath } from './notePaths'
import type { NoteMeta } from './types'

function decodeName(name: string): string {
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

export function normalizeNoteRefName(raw: string): string {
  return decodeName(raw)
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s && s !== '.')
    .join('/')
}

function lastSegment(value: string): string {
  const at = value.lastIndexOf('/')
  return at < 0 ? value : value.slice(at + 1)
}

function folderOfRef(value: string): string {
  const at = value.lastIndexOf('/')
  return at < 0 ? '' : value.slice(0, at)
}

function matchNoteInFolder(notes: NoteMeta[], folder: string, base: string): NoteMeta | undefined {
  const slug = slugify(base)
  const folderKey = folder.toLowerCase()
  const inFolder = notes.filter(
    (n) => normalizeFolderPath(n.folder ?? '').toLowerCase() === folderKey
  )
  return (
    inFolder.find((n) => n.id === base) ??
    inFolder.find((n) => n.name === base) ??
    inFolder.find((n) => n.id === slug) ??
    inFolder.find((n) => n.name === slug)
  )
}

/**
 * Resolves a note reference (plain id/name, or folder-qualified `folder/name`)
 * against the note list: exact folder+name first, then exact id/name, then the
 * filename-format slug. Only `.md` links may fall back to a substring match.
 */
export function resolveNoteByName(
  notes: NoteMeta[],
  name: string,
  options?: { substring?: boolean }
): NoteMeta | undefined {
  const normalized = normalizeNoteRefName(name)
  if (!normalized) return undefined
  const slug = slugify(normalized)
  const compact = normalized.replace(/\//g, '-')
  const base = lastSegment(normalized)
  const folder = folderOfRef(normalized)
  const baseSlug = slugify(base)
  const folderMatch = folder ? matchNoteInFolder(notes, folder, base) : undefined
  if (folderMatch) return folderMatch
  // A stale/renamed folder prefix still resolves by its unique note name.
  if (folder) {
    const fallback =
      notes.find((n) => n.id === base) ??
      notes.find((n) => n.name === base) ??
      notes.find((n) => n.id === baseSlug) ??
      notes.find((n) => n.name === baseSlug)
    if (fallback) return fallback
  }
  const direct =
    notes.find((n) => n.id === normalized) ??
    notes.find((n) => n.name === normalized) ??
    notes.find((n) => n.id === slug) ??
    notes.find((n) => n.name === slug) ??
    notes.find((n) => n.id === compact)
  if (direct) return direct
  if (folder) return undefined
  return options?.substring
    ? (notes.find((n) => n.name.includes(slug)) ?? notes.find((n) => n.name.includes(baseSlug)))
    : undefined
}

/**
 * `[text](note.md)` / `[text](folder/note.md)` — a relative, scheme-less
 * markdown link ending in `.md` is an internal note link. Returns the note name
 * (no extension, decoded, folder prefix kept) or null.
 */
export function noteNameFromMdHref(href: string): string | null {
  const raw = href.trim()
  if (!raw || raw.startsWith('#') || raw.startsWith('/')) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return null
  const path = raw.split(/[?#]/, 1)[0]
  if (!/\.md$/i.test(path)) return null
  const stripped = path
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .split('/')
    .filter((seg) => seg && seg !== '.')
    .join('/')
  const name = stripped.slice(0, -3).trim()
  if (!name) return null
  return decodeName(name)
}

/** Basename-only variant used where the folder of the link is not known. */
export function noteBaseNameFromMdHref(href: string): string | null {
  const full = noteNameFromMdHref(href)
  if (!full) return null
  const base = full.slice(full.lastIndexOf('/') + 1).trim()
  return base || null
}

/** True when a wiki-link/markdown-link target resolves to the note id. */
function linkNameMatches(name: string, noteId: string): boolean {
  const normalized = normalizeNoteRefName(name)
  return slugify(lastSegment(normalized)) === noteId || slugify(normalized) === noteId
}

/** Normalize one path segment of a wiki target (folder segments are slugified too). */
function slugWikiTarget(raw: string): string {
  return normalizeNoteRefName(raw)
    .split('/')
    .filter(Boolean)
    .map((seg) => slugify(seg))
    .join('/')
}

/** `[[...]]` with an optional `|label` part. */
const WIKI_LINK_RE = /\[\[([^[\]\n|]+)(\|[^[\]\n]*)?\]\]/g

type WikiTargetReplacer = (targetRaw: string) => string | null

function replaceWikiTargets(text: string, replacer: WikiTargetReplacer): string {
  return text.replace(WIKI_LINK_RE, (match, targetRaw: string, labelPart?: string) => {
    const next = replacer(targetRaw)
    if (next == null) return match
    return `[[${next}${labelPart ?? ''}]]`
  })
}

function rewriteWikiLinks(text: string, oldId: string, newId: string): string {
  return replaceWikiTargets(text, (targetRaw) => {
    const normalized = normalizeNoteRefName(targetRaw)
    if (!linkNameMatches(normalized, oldId)) return null
    const folder = folderOfRef(normalized)
    const targetBase = lastSegment(normalized)
    if (!folder) return newId
    return `${normalized.slice(0, normalized.length - targetBase.length)}${newId}`
  })
}

/** `[label](dest "title")` — the destination, optionally in angle brackets. */
const MD_LINK_RE = /\]\(\s*(<[^>\n]*>|[^()\s]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\s*\)/g

function unangle(dest: string): { angled: boolean; raw: string } {
  const angled = dest.startsWith('<') && dest.endsWith('>')
  return { angled, raw: angled ? dest.slice(1, -1) : dest }
}

function rewriteNoteDestination(dest: string, oldId: string, newId: string): string | null {
  const { angled, raw } = unangle(dest)
  if (!raw || raw.startsWith('#') || raw.startsWith('/')) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return null
  const path = raw.split(/[?#]/, 1)[0]
  if (!/\.md$/i.test(path)) return null
  const base = path.slice(path.lastIndexOf('/') + 1).slice(0, -3)
  if (!base || !linkNameMatches(base, oldId)) return null
  const dir = path.slice(0, path.length - path.slice(path.lastIndexOf('/') + 1).length)
  const nextPath = `${dir}${newId}${path.slice(-3)}`
  const next = `${nextPath}${raw.slice(path.length)}`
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

/** Applies `map` only outside inline code spans, preserving the code spans. */
function mapOutsideCode(line: string, map: (text: string) => string): string {
  let out = ''
  let i = 0
  while (i < line.length) {
    const tick = line.indexOf('`', i)
    if (tick < 0) {
      out += map(line.slice(i))
      break
    }
    out += map(line.slice(i, tick))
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

/** Applies link rewriting only outside inline code spans. */
function rewriteOutsideCode(line: string, rewrite: (text: string) => string): string {
  return mapOutsideCode(line, rewrite)
}

function rewriteMarkdownLines(markdown: string, rewrite: (text: string) => string): string {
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
    lines[i] = rewriteOutsideCode(line, rewrite)
  }
  return lines.join('\n')
}

/**
 * Rewrites every wiki link (`[[name]]`, `[[name|label]]`) and standard
 * markdown note link (`[label](name.md)`) that points at `oldName` so it points
 * at `newName` instead. Fenced code blocks and inline code spans are left
 * untouched, labels, directory prefixes, `#fragment`/`?query` suffixes and the
 * extension case are preserved.
 */
export function rewriteNoteLinks(markdown: string, oldName: string, newName: string): string {
  const oldTitle = oldName.trim()
  const newTitle = newName.trim()
  if (!oldTitle || !newTitle) return markdown
  const oldId = slugify(lastSegment(normalizeNoteRefName(oldTitle)))
  const newId = slugify(lastSegment(normalizeNoteRefName(newTitle)))
  if (oldId === newId) return markdown
  return rewriteMarkdownLines(markdown, (segment) =>
    rewriteMdLinks(rewriteWikiLinks(segment, oldId, newId), oldId, newId)
  )
}

export interface ExtractedNoteLink {
  target: string
  label: string
}

const MD_EXTRACT_LINK_RE =
  /(!?)\[([^\]\n]*)\]\(\s*(<[^>\n]*>|[^()\s]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\s*\)/g

/**
 * Extracts every internal note reference from markdown in document order:
 * `[[target]]` / `[[target|label]]`, `[label](note:target)` and
 * `[label](relative/path.md)`. Fenced code blocks and inline code are skipped.
 */
export function extractNoteLinks(markdown: string): ExtractedNoteLink[] {
  const out: ExtractedNoteLink[] = []
  const collect = (segment: string): string => {
    const found: Array<{ index: number; link: ExtractedNoteLink }> = []
    for (const match of segment.matchAll(WIKI_LINK_RE)) {
      const parsed = parseWikiLinkContent(match[0].slice(2, -2))
      if (!parsed.target) continue
      found.push({
        index: match.index ?? 0,
        link: { target: parsed.target, label: parsed.label.trim() }
      })
    }
    for (const match of segment.matchAll(MD_EXTRACT_LINK_RE)) {
      if (match[1] === '!') continue
      const { raw } = unangle(match[3])
      if (!raw) continue
      let target = ''
      if (/^note:/i.test(raw)) {
        target = normalizeNoteRefName(raw.slice(5))
      } else {
        const mdName = noteNameFromMdHref(raw)
        if (mdName) target = normalizeNoteRefName(mdName)
      }
      if (!target) continue
      found.push({
        index: match.index ?? 0,
        link: { target, label: (match[2] ?? '').trim() }
      })
    }
    found.sort((a, b) => a.index - b.index)
    for (const item of found) out.push(item.link)
    return segment
  }
  const lines = markdown.split('\n')
  let fence: { char: string; len: number } | null = null
  for (const line of lines) {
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
    mapOutsideCode(line, collect)
  }
  return out
}

/** Parse `[[target|label]]` content into a normalized target and display label. */
export function parseWikiLinkContent(raw: string): { target: string; label: string } {
  const at = raw.indexOf('|')
  const targetPart = at < 0 ? raw : raw.slice(0, at)
  const labelPart = at < 0 ? '' : raw.slice(at + 1).trim()
  return {
    target: slugWikiTarget(targetPart.trim()),
    label: labelPart
  }
}
