import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'

export const DB_COL_MIN_WIDTH = 64
export const DB_COL_DEFAULT_WIDTH = 160

function readStoredWidths(storageKey: string | null): Record<string, number> {
  if (!storageKey) return {}
  try {
    const raw = localStorage.getItem(storageKey)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const widths: Record<string, number> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        widths[key] = Math.max(DB_COL_MIN_WIDTH, Math.round(value))
      }
    }
    return widths
  } catch {
    return {}
  }
}

export interface ColumnResizeControls {
  widths: Record<string, number>
  resizingKey: string | null
  widthFor: (key: string) => number
  totalWidth: number
  startResize: (key: string, e: ReactPointerEvent<HTMLSpanElement>) => void
  moveResize: (e: ReactPointerEvent<HTMLSpanElement>) => void
  endResize: (e: ReactPointerEvent<HTMLSpanElement>) => void
  resetWidth: (key: string) => void
}

export function useColumnWidths(
  keys: string[],
  options: { defaultWidth?: number; storageKey?: string | null } = {}
): ColumnResizeControls {
  const defaultWidth = options.defaultWidth ?? DB_COL_DEFAULT_WIDTH
  const storageKey = options.storageKey ?? null
  const [widths, setWidths] = useState<Record<string, number>>(() => readStoredWidths(storageKey))
  const widthsRef = useRef(widths)
  const dragRef = useRef<{
    key: string
    pointerId: number
    startX: number
    startWidth: number
  } | null>(null)
  const [resizingKey, setResizingKey] = useState<string | null>(null)

  function persist(next: Record<string, number>): void {
    if (!storageKey) return
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      // Storage can be unavailable or full; widths still apply for this session.
    }
  }

  function applyWidths(next: Record<string, number>): void {
    widthsRef.current = next
    setWidths(next)
  }

  function startResize(key: string, e: ReactPointerEvent<HTMLSpanElement>): void {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    dragRef.current = {
      key,
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth: widthsRef.current[key] ?? defaultWidth
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    setResizingKey(key)
  }

  function moveResize(e: ReactPointerEvent<HTMLSpanElement>): void {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const width = Math.max(DB_COL_MIN_WIDTH, Math.round(drag.startWidth + e.clientX - drag.startX))
    if (widthsRef.current[drag.key] === width) return
    applyWidths({ ...widthsRef.current, [drag.key]: width })
  }

  function endResize(e: ReactPointerEvent<HTMLSpanElement>): void {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    dragRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    setResizingKey(null)
    persist(widthsRef.current)
  }

  function resetWidth(key: string): void {
    if (widthsRef.current[key] === undefined) return
    const next = { ...widthsRef.current }
    delete next[key]
    applyWidths(next)
    persist(next)
  }

  const widthFor = (key: string): number => widths[key] ?? defaultWidth
  const totalWidth = keys.reduce((sum, key) => sum + widthFor(key), 0)

  return {
    widths,
    resizingKey,
    widthFor,
    totalWidth,
    startResize,
    moveResize,
    endResize,
    resetWidth
  }
}
