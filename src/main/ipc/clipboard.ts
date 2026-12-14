import { clipboard, ClipboardItem, net } from 'electron'
import { promises as fs } from 'fs'
import { basename, extname } from 'path'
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

export function registerClipboardIpc(): void {
  rpc.handle('clipboard:readImage', async (ctx: InvokeCtx, source: string) => {
    if (ctx.platform.mode === 'web') throw new Error('Clipboard image access is desktop-only.')
    if (typeof source !== 'string' || !source) throw new Error('Invalid image source.')
    return readImageSource(source)
  })

  rpc.handle(
    'clipboard:writeImage',
    async (ctx: InvokeCtx, data: Uint8Array, html: string, text: string) => {
      if (ctx.platform.mode === 'web') throw new Error('Clipboard image access is desktop-only.')
      if (!(data instanceof Uint8Array) || data.byteLength === 0) {
        throw new Error('Invalid image payload.')
      }
      const items: Record<string, Blob> = {
        'image/png': new Blob([new Uint8Array(data)], { type: 'image/png' })
      }
      if (typeof html === 'string' && html) {
        items['text/html'] = new Blob([html], { type: 'text/html' })
      }
      if (typeof text === 'string' && text) {
        items['text/plain'] = new Blob([text], { type: 'text/plain' })
      }
      await clipboard.write([new ClipboardItem(items)])
    }
  )
}
