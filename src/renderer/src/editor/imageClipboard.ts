import { isWebUi } from '../uiMode'
import { imageClipboardSource, resolveImageSrc } from './imageSource'

export interface CopyImageInput {
  /** Markdown `src` of the image node. */
  src: string
  /** Alt text of the image, written into the clipboard HTML. */
  alt: string
  /** Absolute path of the active project (for gallery-relative `images/…` srcs). */
  projectPath: string | null
  /** HTML fallback (the editor's own slice serialization). */
  html: string
  /** Plain-text fallback, pasted into text-only targets. */
  text: string
}

function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('PNG encoding failed.'))
    }, 'image/png')
  })
}

/** Decode a `data:` image URL without a fetch (CSP `connect-src` need not allow it). */
function dataUrlBlob(url: string): Blob {
  const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/i.exec(url)
  if (!match) throw new Error('Invalid image data URL.')
  const mime = match[1] || 'application/octet-stream'
  const body = match[3]
  if (!match[2]) return new Blob([decodeURIComponent(body)], { type: mime })
  const binary = atob(body)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

/** Read a blob as a `data:` URL (allowed by the CSP `img-src`, unlike `blob:`). */
function blobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('Image could not be read.'))
    reader.readAsDataURL(blob)
  })
}

/**
 * The system clipboard only accepts PNG bitmaps, so decode any other image
 * (JPEG/WebP/GIF/SVG/BMP/ICO) through an `<img>` and rasterize it. The image is
 * fed in as a `data:` URL because the renderer CSP blocks `blob:` in `img-src`.
 */
async function rasterizeToPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob
  const image = new Image()
  image.src = await blobDataUrl(blob)
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas is unavailable.')
  ctx.drawImage(image, 0, 0)
  return await canvasPng(canvas)
}

/** Load the image bytes in the current mode and normalize them to a PNG blob. */
async function imagePngBlob(input: CopyImageInput): Promise<Blob> {
  if (isWebUi()) {
    const source = resolveImageSrc(input.src, input.projectPath)
    if (/^data:/i.test(source)) return await rasterizeToPng(dataUrlBlob(source))
    const response = await fetch(source)
    if (!response.ok) throw new Error(`Image request failed (${response.status}).`)
    return await rasterizeToPng(await response.blob())
  }
  const source = imageClipboardSource(input.src, input.projectPath)
  if (!source) throw new Error('Image source is unavailable.')
  const { data, mime } = await window.ptnotes.clipboard.readImage(source)
  return await rasterizeToPng(new Blob([new Uint8Array(data)], { type: mime }))
}

/** HTML/plain-text fallbacks for an image copy (used by the hover Copy button). */
export function imageCopyFallbacks(src: string, alt: string): { html: string; text: string } {
  const holder = document.createElement('div')
  const img = document.createElement('img')
  img.setAttribute('src', src)
  if (alt) img.setAttribute('alt', alt)
  holder.appendChild(img)
  return { html: holder.innerHTML, text: `![${alt}](${src})` }
}

/**
 * Flash the image white for a moment so the copy is visible. Called once the
 * clipboard write resolved; the element is gone already when the image was cut.
 */
export function flashCopiedImage(frame: HTMLElement | null | undefined): void {
  if (!frame || !frame.isConnected) return
  frame.classList.remove('flash')
  void frame.offsetWidth
  frame.classList.add('flash')
  window.setTimeout(() => frame.classList.remove('flash'), 600)
}

/**
 * Put the image on the system clipboard as a standard image copy (PNG bitmap,
 * an HTML `<img>` with an absolute file URL, and the image file). Desktop writes
 * through the main process; the web UI uses the Async Clipboard API. Rejects when
 * the image cannot be loaded or written.
 */
export function copyImageToClipboard(input: CopyImageInput): Promise<void> {
  if (isWebUi()) {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      return Promise.reject(new Error('Clipboard image write is unavailable.'))
    }
    // ClipboardItem accepts a pending Blob, so write() runs under the copy
    // event's user activation while the image is still loading.
    const png = imagePngBlob(input)
    return navigator.clipboard.write([
      new ClipboardItem({
        'image/png': png,
        ...(input.html ? { 'text/html': new Blob([input.html], { type: 'text/html' }) } : {}),
        ...(input.text ? { 'text/plain': new Blob([input.text], { type: 'text/plain' }) } : {})
      })
    ])
  }
  return imagePngBlob(input).then(async (png) => {
    const data = new Uint8Array(await png.arrayBuffer())
    const source = imageClipboardSource(input.src, input.projectPath)
    await window.ptnotes.clipboard.writeImage(data, source ?? undefined, input.alt || undefined)
  })
}
