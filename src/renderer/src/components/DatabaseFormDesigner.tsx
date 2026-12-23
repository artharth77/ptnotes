import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from 'react'
import {
  mdiArrowDownBold,
  mdiArrowUpBold,
  mdiButtonCursor,
  mdiCheckCircleOutline,
  mdiClose,
  mdiContentCopy,
  mdiContentSaveOutline,
  mdiDeleteOutline,
  mdiDragHorizontalVariant,
  mdiFormTextbox,
  mdiFormatAlignCenter,
  mdiFormatAlignLeft,
  mdiFormatAlignRight,
  mdiFormatBold,
  mdiFormatItalic,
  mdiFormatUnderline,
  mdiLabelOutline,
  mdiRedo,
  mdiUndo,
  mdiViewGridOutline,
  mdiViewListOutline
} from '@mdi/js'
import type { DatabaseColumn, DatabaseObject } from '@shared/database'
import {
  applyLabelRotation,
  buttonDefaultText,
  createFormElement,
  elementDisplayName,
  FORM_BUTTON_ACTIONS,
  FORM_CELL_PX,
  FORM_ELEMENT_DEFAULT_SIZE,
  FORM_ELEMENT_MIN_SIZE,
  FORM_ELEMENT_NAMES,
  FORM_MIN_PAGE_CELLS,
  formElementFixedHeight,
  inputSupportsColumn,
  isRequiredColumn,
  labelSupportsColumn,
  type DatabaseForm,
  type FormAlign,
  type FormButtonAction,
  type FormElement,
  type FormElementKind,
  type FormInputElement,
  type FormLabelPosition,
  type FormLabelRotation,
  type FormLabelSize,
  type FormLayout,
  type FormPage,
  type FormValidationResult
} from '@shared/databaseForms'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { MdiIcon } from './MdiIcon'
import { DropdownSelect } from './DropdownSelect'

const CONTROL_KINDS: FormElementKind[] = ['label', 'input', 'button']
const CONTROL_ICONS: Record<FormElementKind, string> = {
  label: mdiLabelOutline,
  input: mdiFormTextbox,
  button: mdiButtonCursor
}
const ALIGN_ICONS: Record<FormAlign, string> = {
  left: mdiFormatAlignLeft,
  center: mdiFormatAlignCenter,
  right: mdiFormatAlignRight
}
const ALIGN_LABELS: Record<FormAlign, string> = {
  left: 'Align left',
  center: 'Align center',
  right: 'Align right'
}
const PALETTE_KEY = 'ptnotes:formDesigner:paletteView'
const PANEL_WIDTH_KEY = 'ptnotes:formDesigner:panelWidth'
const ADD_HEIGHT_KEY = 'ptnotes:formDesigner:addHeight'
const PROPS_HEIGHT_KEY = 'ptnotes:formDesigner:propsHeight'

type PaletteView = 'list' | 'grid'
type SaveState = 'idle' | 'saving' | 'saved' | 'error'
type InteractionMode = 'move' | 'resize'

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function cloneLayout(layout: FormLayout): FormLayout {
  return JSON.parse(JSON.stringify(layout)) as FormLayout
}

function storedNumber(key: string, fallback: number): number {
  const raw = Number(localStorage.getItem(key))
  return Number.isFinite(raw) && raw > 0 ? raw : fallback
}

function newElementId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `el-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

function columnTypeLabel(column: DatabaseColumn): string {
  return column.type || column.logicalType
}

function draftSnapshot(name: string, layout: FormLayout): string {
  return JSON.stringify({ name, layout })
}

function placementFor(
  kind: FormElementKind,
  cellX: number,
  cellY: number,
  page: FormPage
): { x: number; y: number; w: number; h: number } {
  const size = FORM_ELEMENT_DEFAULT_SIZE[kind]
  return {
    x: clamp(cellX - Math.floor(size.w / 2), 0, Math.max(0, page.width - size.w)),
    y: clamp(cellY - Math.floor(size.h / 2), 0, Math.max(0, page.height - size.h)),
    ...size
  }
}

function ElementPreview({
  element,
  table
}: {
  element: FormElement
  table: DatabaseObject | null
}): React.JSX.Element {
  const boundColumnName =
    element.kind === 'label' || element.kind === 'input' ? element.props.column : null
  const column = table?.columns.find((item) => item.name === boundColumnName) ?? null
  if (element.kind === 'label') {
    const p = element.props
    const text = p.column ? `{${p.column}}` : p.text || 'Label'
    const quarter = p.rotation === 90 || p.rotation === 270
    return (
      <div
        className={`db-fd-label-preview db-fd-label-${p.size}${p.bold ? ' is-bold' : ''}${
          p.italic ? ' is-italic' : ''
        }${p.underline ? ' is-underline' : ''}`}
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: (quarter ? element.h : element.w) * FORM_CELL_PX,
          height: (quarter ? element.w : element.h) * FORM_CELL_PX,
          transform: `translate(-50%, -50%) rotate(${p.rotation}deg)`,
          textAlign: p.align
        }}
      >
        {text}
      </div>
    )
  }
  if (element.kind === 'input') {
    const p = element.props
    const label = p.label.trim() || p.column || 'Input'
    return (
      <div
        className={`db-fd-input-preview db-fd-input-label-${p.labelPosition}`}
        style={{ textAlign: p.align }}
      >
        <span className="db-fd-input-preview-label">
          {label}
          {column && isRequiredColumn(column) ? <span className="db-required"> *</span> : null}
        </span>
        <div className="db-fd-input-preview-box" style={{ textAlign: p.align }}>
          <span>{p.placeholder || (column ? columnTypeLabel(column) : 'Input')}</span>
        </div>
      </div>
    )
  }
  return (
    <div className="db-fd-button-preview">
      {element.props.text || buttonDefaultText(element.props.action)}
    </div>
  )
}

function AlignSegment({
  value,
  onChange
}: {
  value: FormAlign
  onChange: (align: FormAlign) => void
}): React.JSX.Element {
  return (
    <div className="db-fd-segmented">
      {(['left', 'center', 'right'] as FormAlign[]).map((align) => (
        <button
          key={align}
          type="button"
          className={value === align ? 'active' : ''}
          title={ALIGN_LABELS[align]}
          aria-label={ALIGN_LABELS[align]}
          onClick={() => onChange(align)}
        >
          <MdiIcon path={ALIGN_ICONS[align]} size={15} />
        </button>
      ))}
    </div>
  )
}

export function FormDesigner({
  form,
  initialName,
  initialLayout,
  table,
  validation,
  showIssues,
  onDraftChange,
  onDismissIssues
}: {
  form: DatabaseForm
  initialName: string
  initialLayout: FormLayout
  table: DatabaseObject | null
  validation: FormValidationResult
  showIssues: boolean
  onDraftChange: (name: string, layout: FormLayout) => void
  onDismissIssues: () => void
}): React.JSX.Element {
  const autosaveForm = useDatabaseStore((s) => s.autosaveForm)
  const [name, setName] = useState(initialName)
  const [layout, setLayout] = useState<FormLayout>(() => cloneLayout(initialLayout))
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [armedKind, setArmedKind] = useState<FormElementKind | null>(null)
  const [paletteView, setPaletteView] = useState<PaletteView>(() =>
    localStorage.getItem(PALETTE_KEY) === 'grid' ? 'grid' : 'list'
  )
  const [panelWidth, setPanelWidth] = useState(() => storedNumber(PANEL_WIDTH_KEY, 280))
  const [addHeight, setAddHeight] = useState(() => storedNumber(ADD_HEIGHT_KEY, 210))
  const [propsHeight, setPropsHeight] = useState(() => storedNumber(PROPS_HEIGHT_KEY, 330))
  const [past, setPast] = useState<FormLayout[]>([])
  const [future, setFuture] = useState<FormLayout[]>([])
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [saveError, setSaveError] = useState('')
  const [dragGhost, setDragGhost] = useState<{
    kind: FormElementKind
    x: number
    y: number
    w: number
    h: number
  } | null>(null)
  const [draggingRowId, setDraggingRowId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; before: boolean } | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const layoutRef = useRef(layout)
  const latestRef = useRef({ name, layout })
  const pastRef = useRef<FormLayout[]>([])
  const futureRef = useRef<FormLayout[]>([])
  const dirtyRef = useRef(false)
  const savingRef = useRef(false)
  const queuedRef = useRef(false)
  const mountedRef = useRef(true)
  const savedSnapshotRef = useRef(draftSnapshot(initialName, initialLayout))
  const formNameRef = useRef(form.name)
  const dragKindRef = useRef<FormElementKind | null>(null)

  const selected = layout.elements.find((element) => element.id === selectedId) ?? null
  const columns = useMemo(() => table?.columns ?? [], [table])
  const errorCount = validation.errors.length
  const warningCount = validation.warnings.length
  const selectedIssues = selected
    ? validation.issues.filter((issue) => issue.elementId === selected.id)
    : []
  const formIssues = validation.issues.filter((issue) => !issue.elementId)

  useEffect(() => {
    layoutRef.current = layout
    latestRef.current = { name, layout }
  }, [name, layout])

  useEffect(() => {
    formNameRef.current = form.name
  }, [form.name])

  useEffect(() => {
    onDraftChange(name, layout)
  }, [name, layout, onDraftChange])

  useEffect(() => {
    localStorage.setItem(PALETTE_KEY, paletteView)
  }, [paletteView])

  useEffect(() => {
    localStorage.setItem(PANEL_WIDTH_KEY, String(panelWidth))
  }, [panelWidth])

  useEffect(() => {
    localStorage.setItem(ADD_HEIGHT_KEY, String(addHeight))
  }, [addHeight])

  useEffect(() => {
    localStorage.setItem(PROPS_HEIGHT_KEY, String(propsHeight))
  }, [propsHeight])

  const flushAutosave = useCallback(async (): Promise<void> => {
    if (savingRef.current) {
      queuedRef.current = true
      return
    }
    const snapshot = draftSnapshot(latestRef.current.name, latestRef.current.layout)
    if (snapshot === savedSnapshotRef.current) {
      dirtyRef.current = false
      if (mountedRef.current) setSaveState('saved')
      return
    }
    savingRef.current = true
    dirtyRef.current = true
    if (mountedRef.current) {
      setSaveState('saving')
      setSaveError('')
    }
    const latest = latestRef.current
    try {
      await autosaveForm({
        id: form.id,
        name: latest.name.trim() || formNameRef.current,
        object: form.object,
        layout: latest.layout
      })
      savedSnapshotRef.current = snapshot
      const currentSnapshot = draftSnapshot(latestRef.current.name, latestRef.current.layout)
      if (currentSnapshot !== snapshot) {
        dirtyRef.current = true
        queuedRef.current = true
      } else {
        dirtyRef.current = false
        if (mountedRef.current) setSaveState('saved')
      }
    } catch (e) {
      dirtyRef.current = true
      if (mountedRef.current) {
        setSaveState('error')
        setSaveError(friendlyError(e))
      }
    } finally {
      savingRef.current = false
      if (queuedRef.current) {
        queuedRef.current = false
        void flushAutosave()
      }
    }
  }, [autosaveForm, form.id, form.object])

  useEffect(() => {
    const snapshot = draftSnapshot(name, layout)
    if (snapshot === savedSnapshotRef.current) {
      dirtyRef.current = false
      if (!savingRef.current) setSaveState('saved')
      return
    }
    dirtyRef.current = true
    setSaveState('saving')
    setSaveError('')
    const timer = window.setTimeout(() => {
      void flushAutosave()
    }, 500)
    return () => window.clearTimeout(timer)
  }, [name, layout, flushAutosave])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (dirtyRef.current) void flushAutosave()
    }
  }, [flushAutosave])

  const pushUndoSnapshot = useCallback(() => {
    const nextPast = [...pastRef.current.slice(-49), layoutRef.current]
    pastRef.current = nextPast
    futureRef.current = []
    setPast(nextPast)
    setFuture([])
  }, [])

  const updateLayout = useCallback(
    (updater: (previous: FormLayout) => FormLayout, record = true) => {
      const previous = layoutRef.current
      const next = updater(previous)
      if (next === previous) return
      if (record) pushUndoSnapshot()
      layoutRef.current = next
      setLayout(next)
    },
    [pushUndoSnapshot]
  )

  const updateElement = useCallback(
    (id: string, updater: (element: FormElement) => FormElement, record = true) => {
      updateLayout(
        (previous) => ({
          ...previous,
          elements: previous.elements.map((element) =>
            element.id === id ? updater(element) : element
          )
        }),
        record
      )
    },
    [updateLayout]
  )

  const undo = useCallback((): void => {
    const items = pastRef.current
    const previous = items[items.length - 1]
    if (!previous) return
    const nextPast = items.slice(0, -1)
    const nextFuture = [layoutRef.current, ...futureRef.current.slice(0, 49)]
    pastRef.current = nextPast
    futureRef.current = nextFuture
    layoutRef.current = previous
    setPast(nextPast)
    setFuture(nextFuture)
    setLayout(previous)
  }, [])

  const redo = useCallback((): void => {
    const items = futureRef.current
    const next = items[0]
    if (!next) return
    const nextFuture = items.slice(1)
    const nextPast = [...pastRef.current.slice(-49), layoutRef.current]
    pastRef.current = nextPast
    futureRef.current = nextFuture
    layoutRef.current = next
    setPast(nextPast)
    setFuture(nextFuture)
    setLayout(next)
  }, [])

  const addElement = useCallback(
    (kind: FormElementKind, cellX: number, cellY: number) => {
      const placed = placementFor(kind, cellX, cellY, layoutRef.current.page)
      const element = createFormElement(kind, placed.x, placed.y, newElementId())
      updateLayout((previous) => ({ ...previous, elements: [...previous.elements, element] }))
      setSelectedId(element.id)
      setArmedKind(null)
    },
    [updateLayout]
  )

  const deleteSelected = useCallback(() => {
    if (!selectedId) return
    updateLayout((previous) => ({
      ...previous,
      elements: previous.elements.filter((element) => element.id !== selectedId)
    }))
    setSelectedId(null)
  }, [selectedId, updateLayout])

  const duplicateSelected = useCallback(() => {
    if (!selected) return
    const currentLayout = layoutRef.current
    const copy = cloneLayout({
      version: currentLayout.version,
      page: currentLayout.page,
      elements: [selected]
    }).elements[0]
    const id = newElementId()
    const x = clamp(copy.x + 1, 0, Math.max(0, currentLayout.page.width - copy.w))
    const y = clamp(copy.y + 1, 0, Math.max(0, currentLayout.page.height - copy.h))
    const nextElement: FormElement =
      copy.kind === 'input'
        ? { ...copy, id, x, y, props: { ...copy.props, column: null, label: '' } }
        : { ...copy, id, x, y }
    updateLayout((previous) => ({ ...previous, elements: [...previous.elements, nextElement] }))
    setSelectedId(id)
  }, [selected, updateLayout])

  const reorderElement = useCallback(
    (dragId: string, targetId: string, before: boolean) => {
      if (dragId === targetId) return
      updateLayout((previous) => {
        const dragged = previous.elements.find((element) => element.id === dragId)
        if (!dragged) return previous
        const visual = [...previous.elements].reverse()
        const without = visual.filter((element) => element.id !== dragId)
        const targetIndex = without.findIndex((element) => element.id === targetId)
        if (targetIndex === -1) return previous
        without.splice(before ? targetIndex : targetIndex + 1, 0, dragged)
        return { ...previous, elements: without.reverse() }
      })
    },
    [updateLayout]
  )

  const selectElement = useCallback((id: string, scroll: boolean): void => {
    setSelectedId(id)
    if (!scroll) return
    window.setTimeout(() => {
      document.getElementById(`db-fd-el-${id}`)?.scrollIntoView({
        block: 'center',
        inline: 'center'
      })
    }, 0)
  }, [])

  function moveElementToEdge(id: string, edge: 'front' | 'back'): void {
    updateLayout((previous) => {
      const element = previous.elements.find((item) => item.id === id)
      if (!element) return previous
      const rest = previous.elements.filter((item) => item.id !== id)
      return {
        ...previous,
        elements: edge === 'front' ? [...rest, element] : [element, ...rest]
      }
    })
  }

  function beginInteraction(
    event: ReactPointerEvent<HTMLElement>,
    element: FormElement,
    mode: InteractionMode
  ): void {
    if (armedKind) return
    if (event.button !== 0) return
    event.stopPropagation()
    setSelectedId(element.id)
    const startX = event.clientX
    const startY = event.clientY
    const origin = { x: element.x, y: element.y, w: element.w, h: element.h }
    let changed = false
    const minSize = FORM_ELEMENT_MIN_SIZE[element.kind]
    const fixedHeight = formElementFixedHeight(element.kind)

    function onMove(moveEvent: PointerEvent): void {
      const dx = Math.round((moveEvent.clientX - startX) / FORM_CELL_PX)
      const rawDy = Math.round((moveEvent.clientY - startY) / FORM_CELL_PX)
      const dy = mode === 'move' || fixedHeight === null ? rawDy : 0
      if (!changed && dx === 0 && dy === 0) return
      if (!changed) {
        changed = true
        pushUndoSnapshot()
      }
      updateLayout(
        (previous) => ({
          ...previous,
          elements: previous.elements.map((item) => {
            if (item.id !== element.id) return item
            if (mode === 'move') {
              return {
                ...item,
                x: clamp(origin.x + dx, 0, Math.max(0, previous.page.width - origin.w)),
                y: clamp(origin.y + dy, 0, Math.max(0, previous.page.height - origin.h))
              }
            }
            return {
              ...item,
              w: clamp(
                origin.w + dx,
                minSize.w,
                Math.max(minSize.w, previous.page.width - origin.x)
              ),
              h:
                fixedHeight ??
                clamp(
                  origin.h + dy,
                  minSize.h,
                  Math.max(minSize.h, previous.page.height - origin.y)
                )
            }
          })
        }),
        false
      )
    }

    function onUp(): void {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  function cellFromClient(
    clientX: number,
    clientY: number,
    pageEl: HTMLElement
  ): { x: number; y: number } {
    const rect = pageEl.getBoundingClientRect()
    return {
      x: Math.floor((clientX - rect.left) / FORM_CELL_PX),
      y: Math.floor((clientY - rect.top) / FORM_CELL_PX)
    }
  }

  function handlePagePointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    if (armedKind) {
      const cell = cellFromClient(event.clientX, event.clientY, event.currentTarget)
      addElement(armedKind, cell.x, cell.y)
      return
    }
    if (event.target !== event.currentTarget) return
    setSelectedId(null)
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>): void {
    event.preventDefault()
    setDragGhost(null)
    const transferred = event.dataTransfer.getData('application/x-ptnotes-form-control')
    const kind = (
      CONTROL_KINDS.includes(transferred as FormElementKind) ? transferred : dragKindRef.current
    ) as FormElementKind | null
    dragKindRef.current = null
    if (!kind || !CONTROL_KINDS.includes(kind)) return
    const cell = cellFromClient(event.clientX, event.clientY, event.currentTarget)
    addElement(kind, cell.x, cell.y)
  }

  function handleDragOver(event: React.DragEvent<HTMLDivElement>): void {
    if (!event.dataTransfer.types.includes('application/x-ptnotes-form-control')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    const transferred = event.dataTransfer.getData('application/x-ptnotes-form-control')
    const kind = (
      CONTROL_KINDS.includes(transferred as FormElementKind) ? transferred : dragKindRef.current
    ) as FormElementKind | null
    if (!kind || !CONTROL_KINDS.includes(kind)) return
    const cell = cellFromClient(event.clientX, event.clientY, event.currentTarget)
    const placed = placementFor(kind, cell.x, cell.y, layoutRef.current.page)
    setDragGhost((current) =>
      current && current.kind === kind && current.x === placed.x && current.y === placed.y
        ? current
        : { kind, ...placed }
    )
  }

  function handleDragLeave(event: React.DragEvent<HTMLDivElement>): void {
    const next = event.relatedTarget as Node | null
    if (!next || !event.currentTarget.contains(next)) setDragGhost(null)
  }

  function beginPanelResize(event: ReactPointerEvent<HTMLDivElement>): void {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = panelWidth
    function onMove(moveEvent: PointerEvent): void {
      setPanelWidth(clamp(startWidth + moveEvent.clientX - startX, 220, 460))
    }
    function onUp(): void {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  function beginPaneResize(event: ReactPointerEvent<HTMLDivElement>, pane: 'add' | 'props'): void {
    event.preventDefault()
    const startY = event.clientY
    const start = pane === 'add' ? addHeight : propsHeight
    const panelHeight = panelRef.current?.clientHeight ?? 720
    const other = pane === 'add' ? propsHeight : addHeight
    const max = Math.max(120, panelHeight - other - 160)
    function onMove(moveEvent: PointerEvent): void {
      const delta = moveEvent.clientY - startY
      if (pane === 'add') {
        setAddHeight(clamp(start + delta, 110, max))
      } else {
        setPropsHeight(clamp(start - delta, 140, max))
      }
    }
    function onUp(): void {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  useEffect(() => {
    function isTypingTarget(target: EventTarget | null): boolean {
      if (!(target instanceof HTMLElement)) return false
      return (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      )
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented) return
      const mod = event.metaKey || event.ctrlKey
      if (mod && event.key.toLowerCase() === 'z') {
        if (isTypingTarget(event.target)) return
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (mod && event.key.toLowerCase() === 'y') {
        if (isTypingTarget(event.target)) return
        event.preventDefault()
        redo()
        return
      }
      if (isTypingTarget(event.target)) return
      if (event.key === 'Escape') {
        setArmedKind(null)
        setSelectedId(null)
        return
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (!selectedId) return
        event.preventDefault()
        deleteSelected()
        return
      }
      if (event.key.startsWith('Arrow') && selectedId) {
        event.preventDefault()
        const dx = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
        const dy = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
        updateLayout((previous) => ({
          ...previous,
          elements: previous.elements.map((element) =>
            element.id === selectedId
              ? {
                  ...element,
                  x: clamp(element.x + dx, 0, Math.max(0, previous.page.width - element.w)),
                  y: clamp(element.y + dy, 0, Math.max(0, previous.page.height - element.h))
                }
              : element
          )
        }))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedId, deleteSelected, updateLayout, undo, redo])

  function updateSelectedElement(
    updater: (element: FormElement) => FormElement,
    record = true
  ): void {
    if (!selectedId) return
    updateElement(selectedId, updater, record)
  }

  function changeInputColumn(element: FormInputElement, nextColumn: string): void {
    const next = nextColumn || null
    const previousColumn = element.props.column
    updateSelectedElement((current) =>
      current.kind === 'input'
        ? {
            ...current,
            props: {
              ...current.props,
              column: next,
              label:
                !current.props.label.trim() || current.props.label === previousColumn
                  ? (next ?? '')
                  : current.props.label
            }
          }
        : current
    )
  }

  function changeButtonAction(nextAction: string): void {
    const action = nextAction as FormButtonAction
    updateSelectedElement((current) =>
      current.kind === 'button'
        ? {
            ...current,
            props: {
              ...current.props,
              action,
              text:
                !current.props.text.trim() ||
                current.props.text === buttonDefaultText(current.props.action)
                  ? buttonDefaultText(action)
                  : current.props.text
            }
          }
        : current
    )
  }

  function selectIssue(elementId?: string): void {
    if (!elementId) return
    selectElement(elementId, true)
  }

  const selectedColumn = useMemo(() => {
    if (!selected) return null
    const columnName =
      selected.kind === 'input' || selected.kind === 'label' ? selected.props.column : null
    return columnName ? (columns.find((column) => column.name === columnName) ?? null) : null
  }, [selected, columns])

  function renderProperties(): React.JSX.Element {
    if (!selected) {
      return (
        <div className="db-fd-props">
          <div className="db-fd-field">
            <label className="db-field-label" htmlFor="db-fd-form-name">
              Form name
            </label>
            <input
              id="db-fd-form-name"
              className="text-field"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="db-fd-field">
            <span className="db-field-label">Bound table</span>
            <div className="db-fd-readonly">{table?.name ?? `${form.object} (missing)`}</div>
          </div>
          <div className="db-fd-page-size">
            <div className="db-fd-field">
              <label className="db-field-label" htmlFor="db-fd-page-w">
                Page width
              </label>
              <input
                id="db-fd-page-w"
                className="text-field"
                type="number"
                min={FORM_MIN_PAGE_CELLS}
                max={400}
                value={layout.page.width}
                onChange={(event) => {
                  const value = Number(event.target.value)
                  if (!Number.isFinite(value)) return
                  updateLayout((previous) => ({
                    ...previous,
                    page: {
                      ...previous.page,
                      width: clamp(Math.round(value), FORM_MIN_PAGE_CELLS, 400)
                    }
                  }))
                }}
              />
              <span className="db-fd-unit">cells</span>
            </div>
            <div className="db-fd-field">
              <label className="db-field-label" htmlFor="db-fd-page-h">
                Page height
              </label>
              <input
                id="db-fd-page-h"
                className="text-field"
                type="number"
                min={FORM_MIN_PAGE_CELLS}
                max={400}
                value={layout.page.height}
                onChange={(event) => {
                  const value = Number(event.target.value)
                  if (!Number.isFinite(value)) return
                  updateLayout((previous) => ({
                    ...previous,
                    page: {
                      ...previous.page,
                      height: clamp(Math.round(value), FORM_MIN_PAGE_CELLS, 400)
                    }
                  }))
                }}
              />
              <span className="db-fd-unit">cells</span>
            </div>
          </div>
          <p className="db-hint">
            Grid is fixed at 8 px. The page is {layout.page.width * FORM_CELL_PX} ×{' '}
            {layout.page.height * FORM_CELL_PX} px in Use.
          </p>
          <div className="db-fd-selected-meta">
            <span>
              {layout.elements.length} element{layout.elements.length === 1 ? '' : 's'}
            </span>
            {errorCount > 0 && <span className="db-fd-issue-count error">{errorCount} errors</span>}
            {warningCount > 0 && (
              <span className="db-fd-issue-count warning">{warningCount} warnings</span>
            )}
          </div>
          {formIssues.length > 0 && (
            <div className="db-fd-prop-issues">
              <div className="db-fd-prop-issues-head">Form issues</div>
              {formIssues.map((issue, index) => (
                <div
                  key={`${issue.column ?? 'issue'}-${index}`}
                  className={`db-fd-prop-issue ${issue.severity}`}
                >
                  <span className="db-fd-issue-dot" />
                  <span>{issue.message}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )
    }

    const element = selected
    return (
      <div className="db-fd-props">
        <div className="db-fd-props-head">
          <div>
            <div className="db-fd-props-kind">{FORM_ELEMENT_NAMES[element.kind]}</div>
            <div className="db-fd-props-name">{elementDisplayName(element)}</div>
          </div>
          <div className="db-fd-el-actions">
            <button
              type="button"
              className="icon-btn small"
              title="Send to back"
              onClick={() => moveElementToEdge(element.id, 'back')}
            >
              <MdiIcon path={mdiArrowDownBold} size={14} />
            </button>
            <button
              type="button"
              className="icon-btn small"
              title="Bring to front"
              onClick={() => moveElementToEdge(element.id, 'front')}
            >
              <MdiIcon path={mdiArrowUpBold} size={14} />
            </button>
            <button
              type="button"
              className="icon-btn small"
              title="Duplicate"
              onClick={duplicateSelected}
            >
              <MdiIcon path={mdiContentCopy} size={14} />
            </button>
            <button
              type="button"
              className="icon-btn small danger"
              title="Delete"
              onClick={deleteSelected}
            >
              <MdiIcon path={mdiDeleteOutline} size={14} />
            </button>
          </div>
        </div>

        {element.kind === 'label' && (
          <>
            <div className="db-fd-field">
              <label className="db-field-label" htmlFor="db-fd-label-column">
                Column
              </label>
              <DropdownSelect
                id="db-fd-label-column"
                value={element.props.column ?? ''}
                options={[
                  { value: '', label: 'None (static text)' },
                  ...(element.props.column &&
                  !columns.some((column) => column.name === element.props.column)
                    ? [{ value: element.props.column, label: `${element.props.column} (missing)` }]
                    : []),
                  ...columns
                    .filter((column) => labelSupportsColumn(column))
                    .map((column) => ({
                      value: column.name,
                      label: `${column.name} · ${columnTypeLabel(column)}`
                    }))
                ]}
                onChange={(next) =>
                  updateSelectedElement((current) =>
                    current.kind === 'label'
                      ? { ...current, props: { ...current.props, column: next || null } }
                      : current
                  )
                }
                ariaLabel="Label column"
              />
            </div>
            <div className="db-fd-field">
              <label className="db-field-label" htmlFor="db-fd-label-text">
                Text
              </label>
              <input
                id="db-fd-label-text"
                className="text-field"
                value={element.props.text}
                disabled={!!element.props.column}
                placeholder={element.props.column ? 'Shows the column value' : 'Label text'}
                onChange={(event) =>
                  updateSelectedElement((current) =>
                    current.kind === 'label'
                      ? { ...current, props: { ...current.props, text: event.target.value } }
                      : current
                  )
                }
              />
            </div>
            <div className="db-fd-field-row">
              <div className="db-fd-field">
                <label className="db-field-label" htmlFor="db-fd-label-size">
                  Size
                </label>
                <DropdownSelect
                  id="db-fd-label-size"
                  value={element.props.size}
                  options={[
                    { value: 'normal', label: 'Normal' },
                    { value: 'h1', label: 'Heading 1' },
                    { value: 'h2', label: 'Heading 2' },
                    { value: 'h3', label: 'Heading 3' }
                  ]}
                  onChange={(next) =>
                    updateSelectedElement((current) =>
                      current.kind === 'label'
                        ? { ...current, props: { ...current.props, size: next as FormLabelSize } }
                        : current
                    )
                  }
                  ariaLabel="Label size"
                />
              </div>
              <div className="db-fd-field">
                <label className="db-field-label" htmlFor="db-fd-label-rotation">
                  Rotation
                </label>
                <DropdownSelect
                  id="db-fd-label-rotation"
                  value={String(element.props.rotation)}
                  options={['0', '90', '180', '270'].map((value) => ({
                    value,
                    label: `${value}°`
                  }))}
                  onChange={(next) =>
                    updateSelectedElement((current) =>
                      current.kind === 'label'
                        ? applyLabelRotation(
                            current,
                            Number(next) as FormLabelRotation,
                            layoutRef.current.page
                          )
                        : current
                    )
                  }
                  ariaLabel="Label rotation"
                />
              </div>
            </div>
            <div className="db-fd-field-row">
              <div className="db-fd-field">
                <span className="db-field-label">Alignment</span>
                <AlignSegment
                  value={element.props.align}
                  onChange={(align) =>
                    updateSelectedElement((current) =>
                      current.kind === 'label'
                        ? { ...current, props: { ...current.props, align } }
                        : current
                    )
                  }
                />
              </div>
              <div className="db-fd-field">
                <span className="db-field-label">Style</span>
                <div className="db-fd-style-buttons">
                  <button
                    type="button"
                    className={element.props.bold ? 'active' : ''}
                    title="Bold"
                    onClick={() =>
                      updateSelectedElement((current) =>
                        current.kind === 'label'
                          ? { ...current, props: { ...current.props, bold: !current.props.bold } }
                          : current
                      )
                    }
                  >
                    <MdiIcon path={mdiFormatBold} size={16} />
                  </button>
                  <button
                    type="button"
                    className={element.props.italic ? 'active' : ''}
                    title="Italic"
                    onClick={() =>
                      updateSelectedElement((current) =>
                        current.kind === 'label'
                          ? {
                              ...current,
                              props: { ...current.props, italic: !current.props.italic }
                            }
                          : current
                      )
                    }
                  >
                    <MdiIcon path={mdiFormatItalic} size={16} />
                  </button>
                  <button
                    type="button"
                    className={element.props.underline ? 'active' : ''}
                    title="Underline"
                    onClick={() =>
                      updateSelectedElement((current) =>
                        current.kind === 'label'
                          ? {
                              ...current,
                              props: { ...current.props, underline: !current.props.underline }
                            }
                          : current
                      )
                    }
                  >
                    <MdiIcon path={mdiFormatUnderline} size={16} />
                  </button>
                </div>
              </div>
            </div>
          </>
        )}

        {element.kind === 'input' && (
          <>
            <div className="db-fd-field">
              <label className="db-field-label" htmlFor="db-fd-input-column">
                Column
              </label>
              <DropdownSelect
                id="db-fd-input-column"
                value={element.props.column ?? ''}
                options={[
                  { value: '', label: 'Select a column…' },
                  ...(element.props.column &&
                  !columns.some((column) => column.name === element.props.column)
                    ? [{ value: element.props.column, label: `${element.props.column} (missing)` }]
                    : []),
                  ...columns
                    .filter(
                      (column) =>
                        inputSupportsColumn(column) || column.name === element.props.column
                    )
                    .map((column) => ({
                      value: column.name,
                      label: `${column.name} · ${columnTypeLabel(column)}${
                        isRequiredColumn(column) ? ' *' : ''
                      }`
                    }))
                ]}
                onChange={(next) => changeInputColumn(element, next)}
                ariaLabel="Input column"
              />
              {element.props.column && !selectedColumn && (
                <span className="db-fd-field-error">Column no longer exists on this table.</span>
              )}
              {selectedColumn && !inputSupportsColumn(selectedColumn) && (
                <span className="db-fd-field-error">
                  Input does not support {columnTypeLabel(selectedColumn)} columns.
                </span>
              )}
            </div>
            <div className="db-fd-field">
              <label className="db-field-label" htmlFor="db-fd-input-label">
                Label text
              </label>
              <input
                id="db-fd-input-label"
                className="text-field"
                value={element.props.label}
                placeholder={element.props.column ?? 'Column name'}
                onChange={(event) =>
                  updateSelectedElement((current) =>
                    current.kind === 'input'
                      ? { ...current, props: { ...current.props, label: event.target.value } }
                      : current
                  )
                }
              />
            </div>
            <div className="db-fd-field">
              <label className="db-field-label" htmlFor="db-fd-input-placeholder">
                Placeholder
              </label>
              <input
                id="db-fd-input-placeholder"
                className="text-field"
                value={element.props.placeholder}
                onChange={(event) =>
                  updateSelectedElement((current) =>
                    current.kind === 'input'
                      ? { ...current, props: { ...current.props, placeholder: event.target.value } }
                      : current
                  )
                }
              />
            </div>
            <div className="db-fd-field-row">
              <div className="db-fd-field">
                <label className="db-field-label" htmlFor="db-fd-input-label-pos">
                  Label position
                </label>
                <DropdownSelect
                  id="db-fd-input-label-pos"
                  value={element.props.labelPosition}
                  options={[
                    { value: 'top', label: 'Top' },
                    { value: 'left', label: 'Left' }
                  ]}
                  onChange={(next) =>
                    updateSelectedElement((current) =>
                      current.kind === 'input'
                        ? {
                            ...current,
                            props: {
                              ...current.props,
                              labelPosition: next as FormLabelPosition
                            }
                          }
                        : current
                    )
                  }
                  ariaLabel="Label position"
                />
              </div>
              <div className="db-fd-field">
                <span className="db-field-label">Alignment</span>
                <AlignSegment
                  value={element.props.align}
                  onChange={(align) =>
                    updateSelectedElement((current) =>
                      current.kind === 'input'
                        ? { ...current, props: { ...current.props, align } }
                        : current
                    )
                  }
                />
              </div>
            </div>
          </>
        )}

        {element.kind === 'button' && (
          <>
            <div className="db-fd-field">
              <label className="db-field-label" htmlFor="db-fd-button-action">
                Action
              </label>
              <DropdownSelect
                id="db-fd-button-action"
                value={element.props.action}
                options={FORM_BUTTON_ACTIONS.map((action) => ({
                  value: action.id,
                  label: action.label
                }))}
                onChange={(next) => changeButtonAction(next)}
                ariaLabel="Button action"
              />
            </div>
            <div className="db-fd-field">
              <label className="db-field-label" htmlFor="db-fd-button-text">
                Button text
              </label>
              <input
                id="db-fd-button-text"
                className="text-field"
                value={element.props.text}
                onChange={(event) =>
                  updateSelectedElement((current) =>
                    current.kind === 'button'
                      ? { ...current, props: { ...current.props, text: event.target.value } }
                      : current
                  )
                }
              />
            </div>
          </>
        )}

        <div className="db-fd-position">
          <span>
            X {element.x} · Y {element.y}
          </span>
          <span>
            W {element.w} · H {element.h} cells
            {formElementFixedHeight(element.kind) !== null ? ' · height fixed' : ''}
          </span>
        </div>
        {selectedIssues.length > 0 && (
          <div className="db-fd-prop-issues">
            <div className="db-fd-prop-issues-head">Element issues</div>
            {selectedIssues.map((issue, index) => (
              <div
                key={`${issue.column ?? 'issue'}-${index}`}
                className={`db-fd-prop-issue ${issue.severity}`}
              >
                <span className="db-fd-issue-dot" />
                <span>{issue.message}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="db-fd-shell">
      <div className="db-fd-body">
        <aside className="db-fd-panel" style={{ width: panelWidth }} ref={panelRef}>
          <section className="db-fd-pane" style={{ height: addHeight }}>
            <div className="db-fd-pane-head">
              <span>Add</span>
              <div className="db-fd-palette-toggle">
                <button
                  type="button"
                  className={paletteView === 'list' ? 'active' : ''}
                  title="List view"
                  onClick={() => setPaletteView('list')}
                >
                  <MdiIcon path={mdiViewListOutline} size={14} />
                </button>
                <button
                  type="button"
                  className={paletteView === 'grid' ? 'active' : ''}
                  title="Icon view"
                  onClick={() => setPaletteView('grid')}
                >
                  <MdiIcon path={mdiViewGridOutline} size={14} />
                </button>
              </div>
            </div>
            <div className={`db-fd-palette ${paletteView === 'grid' ? 'is-grid' : ''}`}>
              {CONTROL_KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  draggable
                  className={`db-fd-palette-item${armedKind === kind ? ' active' : ''}`}
                  title={`Add ${FORM_ELEMENT_NAMES[kind]}`}
                  onClick={() => setArmedKind((current) => (current === kind ? null : kind))}
                  onDragStart={(event) => {
                    event.dataTransfer.setData('application/x-ptnotes-form-control', kind)
                    event.dataTransfer.effectAllowed = 'copy'
                    dragKindRef.current = kind
                    setArmedKind(null)
                  }}
                  onDragEnd={() => {
                    dragKindRef.current = null
                    setDragGhost(null)
                  }}
                >
                  <MdiIcon path={CONTROL_ICONS[kind]} size={18} />
                  <span>{FORM_ELEMENT_NAMES[kind]}</span>
                </button>
              ))}
            </div>
            {armedKind && (
              <div className="db-fd-palette-hint">
                Click on the page to place {FORM_ELEMENT_NAMES[armedKind]}.
              </div>
            )}
          </section>
          <div
            className="db-fd-divider"
            title="Resize Add pane"
            onPointerDown={(event) => beginPaneResize(event, 'add')}
          >
            <MdiIcon path={mdiDragHorizontalVariant} size={14} />
          </div>
          <section className="db-fd-pane db-fd-elements-pane">
            <div className="db-fd-pane-head">
              <span>Elements</span>
              <span className="db-fd-pane-count">{layout.elements.length}</span>
            </div>
            <div className="db-fd-elements">
              {layout.elements.length === 0 && (
                <div className="db-fd-empty">Add a control, then place it on the page.</div>
              )}
              {[...layout.elements].reverse().map((element) => {
                const isDropTarget = dropTarget?.id === element.id
                return (
                  <div
                    key={element.id}
                    draggable
                    className={`db-fd-element-row${selectedId === element.id ? ' active' : ''}${
                      validation.errors.some((issue) => issue.elementId === element.id)
                        ? ' has-error'
                        : ''
                    }${draggingRowId === element.id ? ' is-dragging' : ''}${
                      isDropTarget ? (dropTarget.before ? ' drop-before' : ' drop-after') : ''
                    }`}
                    onClick={() => selectElement(element.id, true)}
                    onDragStart={(event) => {
                      setDraggingRowId(element.id)
                      event.dataTransfer.setData('application/x-ptnotes-form-element', element.id)
                      event.dataTransfer.effectAllowed = 'move'
                    }}
                    onDragEnd={() => {
                      setDraggingRowId(null)
                      setDropTarget(null)
                    }}
                    onDragOver={(event) => {
                      if (!draggingRowId || draggingRowId === element.id) return
                      event.preventDefault()
                      event.dataTransfer.dropEffect = 'move'
                      const rect = event.currentTarget.getBoundingClientRect()
                      const before = event.clientY < rect.top + rect.height / 2
                      setDropTarget((current) =>
                        current && current.id === element.id && current.before === before
                          ? current
                          : { id: element.id, before }
                      )
                    }}
                    onDrop={(event) => {
                      event.preventDefault()
                      if (!draggingRowId || draggingRowId === element.id) return
                      const rect = event.currentTarget.getBoundingClientRect()
                      const before = event.clientY < rect.top + rect.height / 2
                      reorderElement(draggingRowId, element.id, before)
                      setDraggingRowId(null)
                      setDropTarget(null)
                    }}
                  >
                    <MdiIcon path={mdiDragHorizontalVariant} size={13} />
                    <MdiIcon path={CONTROL_ICONS[element.kind]} size={15} />
                    <span className="db-fd-element-row-name" title={elementDisplayName(element)}>
                      {elementDisplayName(element)}
                    </span>
                  </div>
                )
              })}
            </div>
          </section>
          <div
            className="db-fd-divider"
            title="Resize Properties pane"
            onPointerDown={(event) => beginPaneResize(event, 'props')}
          >
            <MdiIcon path={mdiDragHorizontalVariant} size={14} />
          </div>
          <section className="db-fd-pane db-fd-props-pane" style={{ height: propsHeight }}>
            <div className="db-fd-pane-head">
              <span>Properties</span>
            </div>
            <div className="db-fd-props-scroll">{renderProperties()}</div>
          </section>
        </aside>
        <div
          className="db-fd-panel-resizer"
          title="Resize panel"
          onPointerDown={beginPanelResize}
        />
        <div className="db-fd-stage">
          <div className="db-fd-stage-toolbar">
            <div className="db-fd-toolbar-group">
              <button
                type="button"
                className="icon-btn small"
                title="Undo"
                disabled={past.length === 0}
                onClick={undo}
              >
                <MdiIcon path={mdiUndo} size={15} />
              </button>
              <button
                type="button"
                className="icon-btn small"
                title="Redo"
                disabled={future.length === 0}
                onClick={redo}
              >
                <MdiIcon path={mdiRedo} size={15} />
              </button>
              <button
                type="button"
                className="icon-btn small"
                title="Duplicate selected"
                disabled={!selected}
                onClick={duplicateSelected}
              >
                <MdiIcon path={mdiContentCopy} size={15} />
              </button>
              <button
                type="button"
                className="icon-btn small"
                title="Delete selected"
                disabled={!selected}
                onClick={deleteSelected}
              >
                <MdiIcon path={mdiDeleteOutline} size={15} />
              </button>
            </div>
            <span className="db-fd-grid-meta">
              8 px grid · {layout.page.width} × {layout.page.height} cells
            </span>
            <span className={`db-fd-save-state ${saveState}`}>
              {saveState === 'saving' ? (
                <>
                  <MdiIcon path={mdiContentSaveOutline} size={14} /> Saving…
                </>
              ) : saveState === 'error' ? (
                `Save failed: ${saveError}`
              ) : (
                <>
                  <MdiIcon path={mdiCheckCircleOutline} size={14} /> Saved
                </>
              )}
            </span>
          </div>
          {showIssues && validation.issues.length > 0 && (
            <div className="db-fd-issues">
              <div className="db-fd-issues-head">
                <strong>
                  {errorCount > 0
                    ? `${errorCount} issue${errorCount === 1 ? '' : 's'} must be fixed before Use`
                    : `${warningCount} warning${warningCount === 1 ? '' : 's'}`}
                </strong>
                <button
                  type="button"
                  className="icon-btn small"
                  title="Dismiss"
                  onClick={onDismissIssues}
                >
                  <MdiIcon path={mdiClose} size={14} />
                </button>
              </div>
              <div className="db-fd-issues-list">
                {validation.issues.map((issue, index) => (
                  <button
                    type="button"
                    key={`${issue.elementId ?? issue.column ?? 'issue'}-${index}`}
                    className={`db-fd-issue ${issue.severity}`}
                    onClick={() => selectIssue(issue.elementId)}
                  >
                    <span className="db-fd-issue-dot" />
                    <span>{issue.message}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="db-fd-scroll">
            <div
              className={`db-fd-page${armedKind ? ' is-armed' : ''}`}
              style={{
                width: layout.page.width * FORM_CELL_PX,
                height: layout.page.height * FORM_CELL_PX
              }}
              onPointerDown={handlePagePointerDown}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
            >
              {layout.elements.map((element) => {
                const isSelected = element.id === selectedId
                const hasError = validation.errors.some((issue) => issue.elementId === element.id)
                return (
                  <div
                    key={element.id}
                    id={`db-fd-el-${element.id}`}
                    className={`db-fd-el db-fd-el-${element.kind}${isSelected ? ' selected' : ''}${
                      hasError ? ' has-error' : ''
                    }`}
                    style={{
                      left: element.x * FORM_CELL_PX,
                      top: element.y * FORM_CELL_PX,
                      width: element.w * FORM_CELL_PX,
                      height: element.h * FORM_CELL_PX
                    }}
                    onPointerDown={(event) => beginInteraction(event, element, 'move')}
                  >
                    <ElementPreview element={element} table={table} />
                    {isSelected && (
                      <span
                        className={`db-fd-resize-handle${
                          formElementFixedHeight(element.kind) !== null ? ' is-width-only' : ''
                        }`}
                        title={
                          formElementFixedHeight(element.kind) !== null ? 'Resize width' : 'Resize'
                        }
                        onPointerDown={(event) => beginInteraction(event, element, 'resize')}
                      />
                    )}
                  </div>
                )
              })}
              {dragGhost && (
                <div
                  className="db-fd-ghost"
                  style={{
                    left: dragGhost.x * FORM_CELL_PX,
                    top: dragGhost.y * FORM_CELL_PX,
                    width: dragGhost.w * FORM_CELL_PX,
                    height: dragGhost.h * FORM_CELL_PX
                  }}
                >
                  <span>{FORM_ELEMENT_NAMES[dragGhost.kind]}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
