import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export interface DropdownSelectOption {
  value: string
  label: string
}

interface MenuPos {
  left: number
  top: number
  width: number
}

const MENU_MAX_HEIGHT = 280
const ITEM_HEIGHT = 30

export function DropdownSelect({
  id,
  value,
  options,
  onChange,
  placeholder = 'Select…',
  title,
  disabled = false,
  className,
  ariaLabel,
  tabIndex
}: {
  id?: string
  value: string
  options: DropdownSelectOption[]
  onChange: (value: string) => void
  placeholder?: string
  title?: string
  disabled?: boolean
  className?: string
  ariaLabel?: string
  tabIndex?: number
}): React.JSX.Element {
  const btnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<MenuPos | null>(null)
  const [active, setActive] = useState(0)
  const selected = options.find((option) => option.value === value)

  useLayoutEffect(() => {
    if (!open || !btnRef.current) {
      setPos(null)
      return
    }
    const rect = btnRef.current.getBoundingClientRect()
    const height = Math.min(options.length * ITEM_HEIGHT + 8, MENU_MAX_HEIGHT)
    const below = rect.bottom + 6
    const top =
      below + height > window.innerHeight - 16 ? Math.max(8, rect.top - height - 6) : below
    setPos({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8)),
      top,
      width: rect.width
    })
  }, [open, options.length])

  useEffect(() => {
    if (!open) return
    const el = menuRef.current?.children[active]
    if (el instanceof HTMLElement) el.scrollIntoView({ block: 'nearest' })
  }, [open, active, pos])

  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (options.length === 0) return
        const delta = e.key === 'ArrowDown' ? 1 : -1
        setActive((prev) => (prev + delta + options.length) % options.length)
      } else if (e.key === 'Enter') {
        const option = options[active]
        if (!option) return
        e.preventDefault()
        setOpen(false)
        if (option.value !== value) onChange(option.value)
      } else if (e.key === 'Tab') {
        setOpen(false)
      }
    }
    function onScroll(e: Event): void {
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) return
      setOpen(false)
    }
    function onResize(): void {
      setOpen(false)
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [open, active, options, value, onChange])

  function openMenu(): void {
    setActive(
      Math.max(
        0,
        options.findIndex((option) => option.value === value)
      )
    )
    setOpen(true)
  }

  function choose(next: string): void {
    setOpen(false)
    if (next !== value) onChange(next)
  }

  return (
    <>
      <button
        ref={btnRef}
        id={id}
        type="button"
        className={`text-field db-dropdown-btn${className ? ` ${className}` : ''}`}
        title={title}
        disabled={disabled}
        tabIndex={tabIndex}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={(e) => {
          if (disabled) return
          if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !open) {
            e.preventDefault()
            openMenu()
          }
        }}
      >
        <span className={selected ? undefined : 'db-dropdown-placeholder'}>
          {selected?.label ?? placeholder}
        </span>
        <span aria-hidden>▼</span>
      </button>
      {open &&
        pos &&
        createPortal(
          <>
            <div
              className="menu-overlay"
              onClick={() => setOpen(false)}
              onContextMenu={(e) => {
                e.preventDefault()
                setOpen(false)
              }}
            />
            <div
              ref={menuRef}
              className="kanban-label-menu floating"
              style={{
                left: pos.left,
                top: pos.top,
                width: pos.width,
                maxHeight: MENU_MAX_HEIGHT,
                overflowY: 'auto'
              }}
              role="listbox"
            >
              {options.map((option, index) => (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  className={`kanban-label-option${option.value === value ? ' selected' : ''}${
                    index === active ? ' active' : ''
                  }`}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    choose(option.value)
                  }}
                  onMouseEnter={() => setActive(index)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </>,
          document.body
        )}
    </>
  )
}
