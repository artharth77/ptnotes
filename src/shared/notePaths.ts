import { slugify } from './slug'

export const NOTE_IMAGES_DIR = 'images'
export const MAX_NOTE_FOLDER_DEPTH = 12

/** Normalize a folder path to slash-separated segments without leading/trailing slashes. */
export function normalizeFolderPath(input: string | null | undefined): string {
  const raw = String(input ?? '').replace(/\\/g, '/')
  return raw
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.')
    .join('/')
}

/** Validate a project-relative note folder path ('' means the notes root). */
export function validateFolderPath(input: string | null | undefined): string {
  const normalized = normalizeFolderPath(input)
  if (!normalized) return ''
  if (normalized.includes('\0')) throw new Error('Invalid folder path')
  const segments = normalized.split('/')
  if (segments.length > MAX_NOTE_FOLDER_DEPTH) {
    throw new Error(`Folder path is nested too deeply (max ${MAX_NOTE_FOLDER_DEPTH})`)
  }
  segments.forEach((seg, i) => {
    if (
      !seg ||
      seg === '.' ||
      seg === '..' ||
      seg.includes('/') ||
      seg.includes('\\') ||
      hasControlChar(seg)
    ) {
      throw new Error(`Invalid folder name: ${seg || '(empty)'}`)
    }
    if (seg.startsWith('.')) throw new Error(`Folder names cannot start with a dot: ${seg}`)
    if (i === 0 && seg.toLowerCase() === NOTE_IMAGES_DIR) {
      throw new Error(`"${NOTE_IMAGES_DIR}" is reserved for note images`)
    }
  })
  return normalized
}

/** Folder form of a user-typed folder name (each name is slugified like note titles). */
export function folderSegmentFromName(name: string): string {
  if (!String(name ?? '').trim()) throw new Error(`Invalid folder name: ${name}`)
  const seg = slugify(name)
  if (!seg || seg === '.' || seg === '..') throw new Error(`Invalid folder name: ${name}`)
  return seg
}

/** Join a parent folder path and a user-typed new folder name. */
export function joinFolderPath(parent: string, name: string): string {
  const base = validateFolderPath(parent)
  const seg = folderSegmentFromName(name)
  return validateFolderPath(base ? `${base}/${seg}` : seg)
}

/** Normalize a user/AI-supplied folder path by slugifying each segment. */
export function slugifyFolderPath(path: string | null | undefined): string {
  const normalized = normalizeFolderPath(path)
  if (!normalized) return ''
  return normalized
    .split('/')
    .map((seg) => folderSegmentFromName(seg))
    .join('/')
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    if (value.charCodeAt(i) < 32) return true
  }
  return false
}

export function folderParent(path: string): string {
  const normalized = normalizeFolderPath(path)
  const at = normalized.lastIndexOf('/')
  return at < 0 ? '' : normalized.slice(0, at)
}

export function folderBaseName(path: string): string {
  const normalized = normalizeFolderPath(path)
  const at = normalized.lastIndexOf('/')
  return at < 0 ? normalized : normalized.slice(at + 1)
}

export function isRootReservedFolder(path: string): boolean {
  const normalized = normalizeFolderPath(path)
  return normalized.toLowerCase() === NOTE_IMAGES_DIR
}

/** Relative image src for a gallery image file seen from a note in `noteFolder`. */
export function relativeImageSrc(noteFolder: string, imagePath: string): string {
  const gallery = normalizeGalleryImagePath(imagePath)
  if (!gallery) return ''
  const depth = normalizeFolderPath(noteFolder)
    ? normalizeFolderPath(noteFolder).split('/').length
    : 0
  return `${'../'.repeat(depth)}${gallery}`
}

/** Normalize `images/...` (allow optional leading `./`, reject escaping outside the gallery). */
export function normalizeGalleryImagePath(raw: string): string | null {
  let value = raw.trim()
  if (!value) return null
  const cut = value.search(/[?#]/)
  if (cut !== -1) value = value.slice(0, cut)
  try {
    value = decodeURIComponent(value)
  } catch {
    return null
  }
  value = value.replace(/\\/g, '/')
  if (value.startsWith('/') || /^[a-zA-Z]:/.test(value) || /^[a-z][a-z0-9+.-]*:/i.test(value)) {
    return null
  }
  while (value.startsWith('./')) value = value.slice(2)
  // Already a root-level gallery path.
  if (value.startsWith(`${NOTE_IMAGES_DIR}/`)) {
    const rest = value.slice(NOTE_IMAGES_DIR.length + 1)
    const segments = rest.split('/')
    if (segments.some((s) => !s || s === '.' || s === '..')) return null
    return `${NOTE_IMAGES_DIR}/${segments.join('/')}`
  }
  return null
}

/**
 * Resolve an image src written in a note living in `noteFolder` to a
 * notes-root gallery path (`images/foo.png`). Returns null for references that
 * do not point inside the root gallery (remote, absolute, outside traversal).
 */
export function resolveImageGalleryPath(noteFolder: string, src: string): string | null {
  let value = src.trim()
  if (!value) return null
  const cut = value.search(/[?#]/)
  if (cut !== -1) value = value.slice(0, cut)
  try {
    value = decodeURIComponent(value)
  } catch {
    return null
  }
  value = value.replace(/\\/g, '/')
  if (value.startsWith('/') || /^[a-zA-Z]:/.test(value) || /^[a-z][a-z0-9+.-]*:/i.test(value)) {
    return null
  }
  const stack = normalizeFolderPath(noteFolder) ? normalizeFolderPath(noteFolder).split('/') : []
  for (const seg of value.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (!stack.length) return null
      stack.pop()
      continue
    }
    stack.push(seg)
  }
  if (stack.length < 2 || stack[0].toLowerCase() !== NOTE_IMAGES_DIR) return null
  if (stack.slice(1).some((s) => !s || s === '.' || s === '..')) return null
  return `${NOTE_IMAGES_DIR}/${stack.slice(1).join('/')}`
}

const MD_DEST = /\[[^\]]*\]\(\s*(<[^>\n]*>|[^()\s]+)/g
const MD_DEF = /^\s{0,3}\[[^\]]+\]:\s*(<[^>\n]*>|\S+)/gm
const HTML_SRC = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi

type RefReplacer = (rawRef: string) => string | null

function replaceWithRef(raw: string, replacer: RefReplacer): string {
  const match = replacer(raw)
  return match == null ? raw : match
}

/**
 * Rewrite every root-gallery reference in markdown so it stays valid when the
 * note moves from `fromFolder` to `toFolder`.
 */
export function rewriteNoteImageRefs(
  markdown: string,
  fromFolder: string,
  toFolder: string,
  sourceFolderForResolve: string = fromFolder
): string {
  if (normalizeFolderPath(fromFolder) === normalizeFolderPath(toFolder)) return markdown
  const rewriteRef = (rawRef: string): string | null => {
    let raw = rawRef.trim()
    if (!raw) return null
    const angled = raw.startsWith('<') && raw.endsWith('>')
    if (angled) raw = raw.slice(1, -1).trim()
    const cut = raw.search(/[?#]/)
    const suffix = cut === -1 ? '' : raw.slice(cut)
    const pathPart = cut === -1 ? raw : raw.slice(0, cut)
    const gallery = resolveImageGalleryPath(sourceFolderForResolve, pathPart)
    if (!gallery) return null
    const next = `${relativeImageSrc(toFolder, gallery)}${suffix}`
    return angled ? `<${next}>` : next
  }
  let out = markdown.replace(MD_DEST, (match, dest: string) => {
    const next = replaceWithRef(dest, rewriteRef)
    if (next === dest) return match
    const at = match.indexOf(dest)
    return `${match.slice(0, at)}${next}${match.slice(at + dest.length)}`
  })
  out = out.replace(MD_DEF, (match, dest: string) => {
    const next = replaceWithRef(dest, rewriteRef)
    if (next === dest) return match
    const at = match.indexOf(dest)
    return `${match.slice(0, at)}${next}${match.slice(at + dest.length)}`
  })
  out = out.replace(HTML_SRC, (match, dq?: string, sq?: string, bare?: string) => {
    const dest = dq ?? sq ?? bare ?? ''
    const next = rewriteRef(dest)
    if (next == null) return match
    const quote = dq != null ? '"' : sq != null ? "'" : ''
    return match.replace(
      dq != null ? `"${dest}"` : sq != null ? `'${dest}'` : `=${dest}`,
      `${quote}${next}${quote}`
    )
  })
  return out
}
