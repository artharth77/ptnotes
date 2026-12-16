import { isImageFile } from '@shared/filesExplorer'

const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico'
}

function imageExtension(type: string): string {
  const mime = type.toLowerCase().split(';')[0].trim()
  if (MIME_EXT[mime]) return MIME_EXT[mime]
  if (!mime.startsWith('image/')) return ''
  return mime.slice(6).replace(/[^a-z0-9]/g, '')
}

function withImageExtension(file: File, type: string): File | null {
  if (isImageFile(file.name)) return file
  const ext = imageExtension(type || file.type)
  if (!ext) return null
  const stem = file.name.trim() || 'image'
  return new File([file], `${stem}.${ext}`, { type: type || file.type })
}

/** Image files from a paste/drop clipboard, reading both `files` and `items`. */
export function clipboardImageFiles(
  clipboard: Pick<DataTransfer, 'files' | 'items'> | null | undefined
): File[] {
  if (!clipboard) return []
  const out: File[] = []
  const seen = new Set<string>()
  const add = (file: File | null | undefined, type = ''): void => {
    if (!file) return
    const mime = (file.type || type).toLowerCase()
    if (!isImageFile(file.name) && !mime.startsWith('image/')) return
    const normalized = withImageExtension(file, mime)
    if (!normalized) return
    const key = `${normalized.name}|${normalized.size}|${normalized.type}`
    if (seen.has(key)) return
    seen.add(key)
    out.push(normalized)
  }
  for (const file of Array.from(clipboard.files ?? [])) add(file)
  for (const item of Array.from(clipboard.items ?? [])) {
    if (item.kind !== 'file') continue
    if (!item.type.toLowerCase().startsWith('image/')) continue
    add(item.getAsFile(), item.type)
  }
  return out
}
