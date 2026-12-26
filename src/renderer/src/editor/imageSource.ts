import { resolveImageGalleryPath } from '@shared/notePaths'
import { isWebUi } from '../uiMode'

/** Turn a legacy `ptfile://local/…` URL back into an absolute path. */
export function fromPtFileUrl(url: string): string {
  const path = decodeURIComponent(url.replace(/^ptfile:\/\//i, '')).replace(/^local/, '')
  return /^\/[a-zA-Z]:\//.test(path) ? path.replace(/^\//, '') : path
}

/**
 * URL for an absolute local file: `ptfile://` in the desktop app, `/api/file`
 * (same-origin, root-restricted) in the web UI.
 */
export function ptFileUrl(absPath: string): string {
  if (isWebUi()) return `/api/file?path=${encodeURIComponent(absPath)}`
  if (/^[a-zA-Z]:/.test(absPath)) return `ptfile://local/${absPath.replace(/\\/g, '/')}`
  return `ptfile://local${absPath}`
}

/**
 * Resolve a markdown image src to a URL the renderer can load. Absolute local
 * paths go through the `ptfile://` protocol (or `/api/file` in the web UI).
 * Relative gallery paths resolve from the owning note's folder (e.g.
 * `../images/x.png` for a note in `sub/`); non-note contexts fall back to the
 * notes root.
 */
export function resolveImageSrc(src: string, projectPath: string | null, noteFolder = ''): string {
  if (!src) return src
  if (/^(https?|data):/i.test(src)) return src
  if (/^ptfile:/i.test(src)) return isWebUi() ? ptFileUrl(fromPtFileUrl(src)) : src
  if (/^[a-zA-Z]:/.test(src)) return ptFileUrl(src)
  if (src.startsWith('/')) return ptFileUrl(src)
  if (projectPath) {
    const base = `${projectPath.replace(/\\/g, '/').replace(/\/$/, '')}/notes`
    const gallery = resolveImageGalleryPath(noteFolder, src)
    return ptFileUrl(`${base}/${gallery ?? src.replace(/^\.\//, '')}`)
  }
  return src
}

/**
 * Source the main process can read for a clipboard copy: a URL/data URI, a
 * `ptfile://` URL, or an absolute local path (gallery-relative markdown srcs
 * resolve from the note folder, falling back to `<project>/notes/<src>`).
 */
export function imageClipboardSource(
  src: string,
  projectPath: string | null,
  noteFolder = ''
): string | null {
  if (!src) return null
  if (/^(https?|data|ptfile):/i.test(src)) return src
  if (/^[a-zA-Z]:/.test(src) || src.startsWith('/')) return src
  if (!projectPath) return null
  const base = `${projectPath.replace(/\\/g, '/').replace(/\/$/, '')}/notes`
  const gallery = resolveImageGalleryPath(noteFolder, src)
  return `${base}/${gallery ?? src.replace(/^\.\//, '')}`
}
