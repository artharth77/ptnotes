import { app, clipboard, ClipboardItem, net } from 'electron'
import { createHash } from 'crypto'
import { promises as fs } from 'fs'
import { basename, extname, join } from 'path'
import { pathToFileURL } from 'url'
import { isImageFile } from '@shared/filesExplorer'
import { rpc, type InvokeCtx } from '../rpc/registry'

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon'
}

/** Keep a pathological copy from buffering gigabytes into the main process. */
const MAX_IMAGE_BYTES = 64 * 1024 * 1024

function imageMime(name: string): string {
  return IMAGE_MIME[extname(name).toLowerCase()] ?? 'application/octet-stream'
}

/** Turn a legacy `ptfile://local/…` URL back into an absolute path. */
function fromPtFileUrl(url: string): string {
  const path = decodeURIComponent(url.replace(/^ptfile:\/\//i, '')).replace(/^local/, '')
  return /^\/[a-zA-Z]:\//.test(path) ? path.replace(/^\//, '') : path
}

function decodeDataUrl(source: string): { data: Uint8Array; mime: string } {
  const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/i.exec(source)
  if (!match) throw new Error('Invalid image data URL.')
  const mime = match[1] || 'application/octet-stream'
  const body = match[3]
  const data = match[2]
    ? Buffer.from(body, 'base64')
    : Buffer.from(decodeURIComponent(body), 'latin1')
  return { data: new Uint8Array(data), mime }
}

/**
 * Read the bytes behind a markdown/image `src`: an `http(s)` URL, a `data:`
 * URL, a `ptfile://` URL or an absolute local path (the renderer resolves
 * gallery-relative sources before calling). Raises when the source is missing
 * or not an image file.
 */
async function readImageSource(source: string): Promise<{ data: Uint8Array; mime: string }> {
  if (/^data:/i.test(source)) return decodeDataUrl(source)

  if (/^https?:\/\//i.test(source)) {
    const response = await net.fetch(source)
    if (!response.ok) throw new Error(`Image request failed (${response.status}).`)
    const data = new Uint8Array(await response.arrayBuffer())
    if (data.byteLength > MAX_IMAGE_BYTES) throw new Error('Image is too large.')
    const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim()
    return { data, mime: mime || 'application/octet-stream' }
  }

  const filePath = /^ptfile:/i.test(source) ? fromPtFileUrl(source) : source
  if (!isImageFile(filePath)) throw new Error(`Unsupported image: ${basename(filePath)}`)
  const stat = await fs.stat(filePath)
  if (!stat.isFile()) throw new Error('Image source is not a file.')
  if (stat.size > MAX_IMAGE_BYTES) throw new Error('Image is too large.')
  return { data: new Uint8Array(await fs.readFile(filePath)), mime: imageMime(filePath) }
}

/** Absolute local path behind a source (plain path or `ptfile://`), or null for URLs. */
function localSourcePath(source: string | undefined): string | null {
  if (!source) return null
  if (/^ptfile:/i.test(source)) return fromPtFileUrl(source)
  if (/^(https?|data):/i.test(source)) return null
  return source
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/**
 * Standard image-copy HTML (`<img src>`), like the fragment a browser puts on
 * the clipboard. The URL is absolute so Word/Pages — which paste the HTML flavor
 * rather than the bitmap — can resolve it; a relative `src` silently pastes
 * nothing.
 */
function imageHtml(fileUrl: string, alt: string): string {
  return `<meta charset="utf-8"><img src="${escapeHtml(fileUrl)}" alt="${escapeHtml(alt)}"/>`
}

/**
 * File URL to put beside the bitmap, so "paste as file" targets (Finder,
 * attachments, upload fields) receive the image file. Pasting the original
 * file keeps its real format; clipboard-only sources (data:/remote, or a
 * converted non-PNG) are materialized as a PNG in the temp folder.
 */
async function clipboardFileUrl(data: Uint8Array, source?: string): Promise<string | null> {
  const localPath = localSourcePath(source)
  if (localPath) {
    const stat = await fs.stat(localPath).catch(() => null)
    if (stat?.isFile()) return pathToFileURL(localPath).href
  }
  const hash = createHash('sha256').update(data).digest('hex').slice(0, 16)
  const tempPath = join(app.getPath('temp'), `ptnotes-copy-${hash}.png`)
  const stat = await fs.stat(tempPath).catch(() => null)
  if (!stat?.isFile()) await fs.writeFile(tempPath, data)
  return pathToFileURL(tempPath).href
}

export function registerClipboardIpc(): void {
  rpc.handle('clipboard:readImage', async (ctx: InvokeCtx, source: string) => {
    if (ctx.platform.mode === 'web') throw new Error('Clipboard image access is desktop-only.')
    if (typeof source !== 'string' || !source) throw new Error('Invalid image source.')
    return readImageSource(source)
  })

  rpc.handle(
    'clipboard:writeImage',
    async (ctx: InvokeCtx, data: Uint8Array, source?: string, alt?: string) => {
      if (ctx.platform.mode === 'web') throw new Error('Clipboard image access is desktop-only.')
      if (!(data instanceof Uint8Array) || data.byteLength === 0) {
        throw new Error('Invalid image payload.')
      }
      // Standard image copy: the PNG bitmap, an HTML <img> with an absolute file
      // URL (Word/Pages paste this flavor), and the file reference for Finder and
      // attachment/upload targets. No plain-text flavor — that only pasted markdown.
      const items: Record<string, Blob | string> = {
        'image/png': new Blob([new Uint8Array(data)], { type: 'image/png' })
      }
      const fileUrl = await clipboardFileUrl(data, typeof source === 'string' ? source : undefined)
      if (fileUrl) {
        items['text/html'] = new Blob([imageHtml(fileUrl, typeof alt === 'string' ? alt : '')], {
          type: 'text/html'
        })
        items[
          process.platform === 'darwin'
            ? 'electron application/osclipboard;format="public.file-url"'
            : 'text/uri-list'
        ] = fileUrl
      }
      await clipboard.write([new ClipboardItem(items)])
    }
  )
}
