import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from 'react'
import {
  mdiArrowCollapseDown,
  mdiArrowCollapseUp,
  mdiArrowDown,
  mdiArrowUp,
  mdiButtonCursor,
  mdiCalendarOutline,
  mdiCheckboxMarkedOutline,
  mdiCheckCircleOutline,
  mdiClose,
  mdiContentCopy,
  mdiContentSaveOutline,
  mdiTrashCanOutline,
  mdiDragHorizontalVariant,
  mdiFormDropdown,
  mdiFormTextarea,
  mdiFormTextbox,
  mdiFormatAlignCenter,
  mdiFormatAlignLeft,
  mdiFormatAlignRight,
  mdiFormatBold,
  mdiFormatItalic,
  mdiFormatUnderline,
  mdiLabelOutline,
  mdiMinus,
  mdiRectangleOutline,
  mdiRedo,
  mdiResizeBottomRight,
  mdiUndo,
  mdiViewGridOutline,
  mdiViewListOutline,
  mdiViewSequentialOutline,
  mdiWindowMinimize,
  mdiWindowRestore
} from '@mdi/js'
import type { DatabaseColumn, DatabaseObject, DatabaseSqlParam } from '@shared/database'
import {
  applyFieldLabelPosition,
  applyLabelRotation,
  applySeparatorOrientation,
  buttonDefaultText,
  controlSupportsColumn,
  createFormElement,
  duplicateFormElement,
  elementBoundColumn,
  elementDisplayName,
  findFormElementLocation,
  FORM_BINDING_CONTROL_KINDS,
  FORM_BUTTON_ACTIONS,
  FORM_CELL_PX,
  FORM_ELEMENT_DEFAULT_SIZE,
  FORM_ELEMENT_NAMES,
  FORM_MIN_PAGE_CELLS,
  FORM_PALETTE_COLORS,
  FORM_PALETTE_HUES,
  formElementFixedHeight,
  formElementFixedWidth,
  formElementLocations,
  formElementMinSize,
  formPaletteCssVar,
  formSqlParamFromValue,
  formStaticOptionsForColumn,
  insertFormElement,
  isEditableElement,
  isOptionElement,
  isRequiredColumn,
  labelSupportsColumn,
  parseSqlPlaceholders,
  reconcileSqlParams,
  removeFormElement,
  reorderFormElement,
  reorderFormElementRelative,
  reparentFormElement,
  runtimeOptionsFromQueryResult,
  setFormElementPosition,
  sqlPlaceholderNameForColumn,
  updateFormElement,
  type DatabaseForm,
  type FormAlign,
  type FormBindingElement,
  type FormButtonAction,
  type FormElement,
  type FormElementKind,
  type FormFieldPropsBase,
  type FormFrameElement,
  type FormLabelPosition,
  type FormLabelRotation,
  type FormLabelSize,
  type FormLayout,
  type FormOptionElement,
  type FormOptionSource,
  type FormOptionSourceKind,
  type FormPage,
  type FormPaletteColor,
  type FormValidationResult
} from '@shared/databaseForms'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { MdiIcon } from './MdiIcon'
import { DropdownSelect, type DropdownSelectOption } from './DropdownSelect'

const CONTROL_KINDS: FormElementKind[] = [
  'label',
  'input',
  'textarea',
  'checkbox',
  'dropdown',
  'segment',
  'calendar',
  'separator',
  'frame',
  'button'
]
const CONTROL_ICONS: Record<FormElementKind, string> = {
  label: mdiLabelOutline,
  input: mdiFormTextbox,
  textarea: mdiFormTextarea,
  checkbox: mdiCheckboxMarkedOutline,
  dropdown: mdiFormDropdown,
  segment: mdiViewSequentialOutline,
  calendar: mdiCalendarOutline,
  separator: mdiMinus,
  frame: mdiRectangleOutline,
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
const LABEL_POSITION_OPTIONS: Array<{ value: FormLabelPosition; label: string }> = [
  { value: 'top', label: 'Top' },
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
  { value: 'bottom', label: 'Bottom' }
]

function justifyForAlign(align: FormAlign): 'flex-start' | 'center' | 'flex-end' {
  return align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start'
}
const PALETTE_KEY = 'ptnotes:formDesigner:paletteView'
const PANEL_WIDTH_KEY = 'ptnotes:formDesigner:panelWidth'
const ADD_HEIGHT_KEY = 'ptnotes:formDesigner:addHeight'
const PROPS_HEIGHT_KEY = 'ptnotes:formDesigner:propsHeight'
const COLLAPSED_PANES_KEY = 'ptnotes:formDesigner:collapsedPanes'

type DesignerPane = 'add' | 'elements' | 'properties'
type CollapsedPanes = Record<DesignerPane, boolean>

function storedCollapsedPanes(): CollapsedPanes {
  const fallback: CollapsedPanes = { add: false, elements: false, properties: false }
  try {
    const parsed = JSON.parse(
      localStorage.getItem(COLLAPSED_PANES_KEY) ?? 'null'
    ) as Partial<CollapsedPanes> | null
    if (!parsed || typeof parsed !== 'object') return fallback
    return {
      add: parsed.add === true,
      elements: parsed.elements === true,
      properties: parsed.properties === true
    }
  } catch {
    return fallback
  }
}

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

function paletteColorLabel(color: FormPaletteColor): string {
  if (color === 'none') return 'None'
  const [hue, tone] = color.split('-')
  const hueLabel = FORM_PALETTE_HUES.find((item) => item.id === hue)?.label ?? hue
  return `${hueLabel} ${tone}`
}

function insertSqlPlaceholderText(
  sql: string,
  textarea: HTMLTextAreaElement | null,
  placeholder: string
): string {
  const focused = textarea && document.activeElement === textarea
  const start = focused ? (textarea.selectionStart ?? sql.length) : sql.length
  const end = focused ? (textarea.selectionEnd ?? sql.length) : sql.length
  const before = sql.slice(0, start)
  const after = sql.slice(end)
  const lead = before && !/[\s(,]$/.test(before) ? ' ' : ''
  const trail = after && !/^[\s),;]/.test(after) ? ' ' : ''
  return `${before}${lead}${placeholder}${trail}${after}`
}

function draftSnapshot(name: string, layout: FormLayout): string {
  return JSON.stringify({ name, layout })
}

function placementFor(
  kind: FormElementKind,
  cellX: number,
  cellY: number,
  page: { width: number; height: number }
): { x: number; y: number; w: number; h: number } {
  const size = FORM_ELEMENT_DEFAULT_SIZE[kind]
  return {
    x: clamp(cellX, 0, Math.max(0, page.width - size.w)),
    y: clamp(cellY, 0, Math.max(0, page.height - size.h)),
    ...size
  }
}

function frameAtCell(layout: FormLayout, cellX: number, cellY: number): FormFrameElement | null {
  for (let index = layout.elements.length - 1; index >= 0; index--) {
    const element = layout.elements[index]
    if (
      element.kind === 'frame' &&
      cellX >= element.x &&
      cellX < element.x + element.w &&
      cellY >= element.y &&
      cellY < element.y + element.h
    ) {
      return element
    }
  }
  return null
}

function placementTarget(
  layout: FormLayout,
  kind: FormElementKind,
  cellX: number,
  cellY: number
): { parentId: string | null; x: number; y: number; bounds: { width: number; height: number } } {
  if (kind === 'frame') {
    return {
      parentId: null,
      x: cellX,
      y: cellY,
      bounds: { width: layout.page.width, height: layout.page.height }
    }
  }
  const frame = frameAtCell(layout, cellX, cellY)
  if (frame) {
    return {
      parentId: frame.id,
      x: cellX - frame.x,
      y: cellY - frame.y,
      bounds: { width: frame.w, height: frame.h }
    }
  }
  return {
    parentId: null,
    x: cellX,
    y: cellY,
    bounds: { width: layout.page.width, height: layout.page.height }
  }
}

function frameMinimumSize(frame: FormFrameElement): { w: number; h: number } {
  const base = formElementMinSize(frame)
  let w = base.w
  let h = base.h
  for (const child of frame.children) {
    w = Math.max(w, child.x + child.w)
    h = Math.max(h, child.y + child.h)
  }
  return { w, h }
}

function boundsForElement(layout: FormLayout, elementId: string): FormPage {
  const location = findFormElementLocation(layout, elementId)
  if (location?.parent) {
    return { width: location.parent.w, height: location.parent.h }
  }
  return layout.page
}

function paletteKindsForColumn(column: DatabaseColumn): FormElementKind[] {
  const kinds: FormElementKind[] = []
  if (labelSupportsColumn(column)) kinds.push('label')
  for (const kind of FORM_BINDING_CONTROL_KINDS) {
    if (controlSupportsColumn(kind, column)) kinds.push(kind)
  }
  return kinds
}

function placedFormElement(
  kind: FormElementKind,
  x: number,
  y: number,
  column?: DatabaseColumn
): FormElement {
  const created = createFormElement(kind, x, y, newElementId())
  if (column && created.kind === 'label' && labelSupportsColumn(column)) {
    return { ...created, props: { ...created.props, column: column.name } }
  }
  if (column && isEditableElement(created)) {
    return {
      ...created,
      props: { ...created.props, column: column.name, label: column.name }
    } as FormElement
  }
  return created
}

function ElementPreview({
  element,
  table
}: {
  element: FormElement
  table: DatabaseObject | null
}): React.JSX.Element {
  const boundColumnName = elementBoundColumn(element)
  const column = table?.columns.find((item) => item.name === boundColumnName) ?? null

  function fieldPreview(
    kind: 'input' | 'textarea' | 'checkbox' | 'dropdown' | 'segment' | 'calendar',
    p: {
      label: string
      labelPosition: FormLabelPosition
      align: FormAlign
      column: string | null
    },
    fallback: string,
    control: React.ReactNode,
    boxClass = ''
  ): React.JSX.Element {
    const label = p.label.trim() || p.column || fallback
    const isCheckbox = kind === 'checkbox'
    const labelStyle = isCheckbox
      ? undefined
      : { textAlign: p.align, justifyContent: justifyForAlign(p.align) }
    return (
      <div
        className={`db-fd-input-preview db-fd-input-label-${p.labelPosition} db-fd-preview-${kind}`}
      >
        <span className="db-fd-input-preview-label" style={labelStyle}>
          {label}
          {column && isRequiredColumn(column) ? <span className="db-required"> *</span> : null}
        </span>
        <div className={`db-fd-input-preview-box${boxClass ? ` ${boxClass}` : ''}`}>{control}</div>
      </div>
    )
  }

  function optionPreviewLabels(source: FormOptionElement['props']['options']): string[] {
    let labels: string[] = []
    if (source.kind === 'sql') return ['SQL options']
    if (column) labels = formStaticOptionsForColumn(column, source).map((option) => option.label)
    if (labels.length === 0 && source.kind === 'yesNo') labels = ['Yes', 'No']
    if (labels.length === 0 && source.kind === 'static') {
      labels = source.options.map((option) => option.label.trim() || option.value).filter(Boolean)
    }
    return labels
  }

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
    return fieldPreview(
      'input',
      p,
      'Input',
      <span>{p.placeholder || (column ? columnTypeLabel(column) : 'Input')}</span>
    )
  }
  if (element.kind === 'textarea') {
    const p = element.props
    return fieldPreview(
      'textarea',
      p,
      'Text area',
      <span>{p.placeholder || (column ? columnTypeLabel(column) : 'Long text')}</span>,
      'is-textarea'
    )
  }
  if (element.kind === 'checkbox') {
    const p = element.props
    return fieldPreview(
      'checkbox',
      p,
      'Checkbox',
      <span
        className={`db-fd-checkbox-preview-control${p.style === 'switch' ? ' is-switch' : ''}`}
        aria-hidden
      />,
      'is-checkbox'
    )
  }
  if (element.kind === 'dropdown') {
    const p = element.props
    const labels = optionPreviewLabels(p.options)
    return fieldPreview(
      'dropdown',
      p,
      'Dropdown',
      <>
        <span>{labels[0] ?? 'Select…'}</span>
        <span className="db-fd-dropdown-arrow" aria-hidden>
          ▾
        </span>
      </>,
      'is-dropdown'
    )
  }
  if (element.kind === 'segment') {
    const p = element.props
    const labels = optionPreviewLabels(p.options)
    const shown = labels.length > 0 ? labels : ['Option 1', 'Option 2']
    return fieldPreview(
      'segment',
      p,
      'Segment buttons',
      <span className="db-fd-segment-preview">
        {shown.slice(0, 4).map((label, index) => (
          <span key={`${label}-${index}`} className="db-fd-segment-chip">
            {label}
          </span>
        ))}
        {shown.length > 4 && <span className="db-fd-segment-chip">+{shown.length - 4}</span>}
      </span>,
      'is-segment'
    )
  }
  if (element.kind === 'calendar') {
    const p = element.props
    return fieldPreview(
      'calendar',
      p,
      'Calendar',
      <span>{column?.logicalType === 'datetime' ? 'YYYY-MM-DD HH:mm' : 'YYYY-MM-DD'}</span>,
      'is-calendar'
    )
  }
  if (element.kind === 'separator') {
    return <div className={`db-fd-separator-preview ${element.props.orientation}`} aria-hidden />
  }
  if (element.kind === 'frame') {
    const p = element.props
    return (
      <div
        className="db-fd-frame-preview"
        style={{
          backgroundColor: formPaletteCssVar(p.fill),
          borderColor: formPaletteCssVar(p.border)
        }}
      >
        {p.label.trim() && <span className="db-fd-frame-preview-label">{p.label}</span>}
      </div>
    )
  }
  return (
    <div className="db-fd-button-preview">
      {element.props.text || buttonDefaultText(element.props.action)}
    </div>
  )
}

function FormPalettePicker({
  label,
  value,
  onChange
}: {
  label: string
  value: FormPaletteColor
  onChange: (color: FormPaletteColor) => void
}): React.JSX.Element {
  return (
    <div className="db-fd-field">
      <span className="db-field-label">{label}</span>
      <div className="db-fd-palette-colors" role="group" aria-label={label}>
        {FORM_PALETTE_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className={`db-fd-color-swatch${value === color ? ' active' : ''}${
              color === 'none' ? ' is-none' : ''
            }`}
            style={{ background: formPaletteCssVar(color) }}
            title={paletteColorLabel(color)}
            aria-label={paletteColorLabel(color)}
            aria-pressed={value === color}
            onClick={() => onChange(color)}
          />
        ))}
      </div>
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
  const project = useDatabaseStore((s) => s.project)
  const activeDbId = useDatabaseStore((s) => s.activeDbId)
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
  const [collapsedPanes, setCollapsedPanes] = useState<CollapsedPanes>(() => storedCollapsedPanes())
  const [past, setPast] = useState<FormLayout[]>([])
  const [future, setFuture] = useState<FormLayout[]>([])
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [saveError, setSaveError] = useState('')
  const [dragGhost, setDragGhost] = useState<{
    kind: FormElementKind
    parentId: string | null
    x: number
    y: number
    w: number
    h: number
  } | null>(null)
  const [draggingRowId, setDraggingRowId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{
    id: string
    before: boolean
    into: boolean
  } | null>(null)
  const [rootDropOver, setRootDropOver] = useState(false)
  const [canvasDropParentId, setCanvasDropParentId] = useState<string | null>(null)
  const [sqlPreview, setSqlPreview] = useState<{
    elementId: string
    status: 'idle' | 'running' | 'ok' | 'error'
    message: string
    rows: string[]
  } | null>(null)
  const [previewParamValues, setPreviewParamValues] = useState<Record<string, string>>({})
  const [elementMenu, setElementMenu] = useState<{
    id: string
    x: number
    y: number
  } | null>(null)
  const [elementMenuPos, setElementMenuPos] = useState<{ x: number; y: number } | null>(null)
  const [canvasMenu, setCanvasMenu] = useState<{
    x: number
    y: number
    cellX: number
    cellY: number
    columnName: string | null
  } | null>(null)
  const [canvasMenuPos, setCanvasMenuPos] = useState<{ x: number; y: number } | null>(null)
  const [resizingPage, setResizingPage] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const elementMenuRef = useRef<HTMLDivElement>(null)
  const canvasMenuRef = useRef<HTMLDivElement>(null)
  const elementsListRef = useRef<HTMLDivElement>(null)
  const sqlTextareaRef = useRef<HTMLTextAreaElement>(null)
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

  const locations = useMemo(() => formElementLocations(layout), [layout])
  const selectedLocation = selectedId
    ? (locations.find((location) => location.element.id === selectedId) ?? null)
    : null
  const selected = selectedLocation?.element ?? null
  const selectedSiblings = selectedLocation
    ? selectedLocation.parent
      ? selectedLocation.parent.children
      : layout.elements
    : []
  const selectedIndex = selectedLocation?.index ?? -1
  const atBack = !selected || selectedIndex <= 0
  const atFront = !selected || selectedIndex >= selectedSiblings.length - 1
  const columns = useMemo(() => table?.columns ?? [], [table])
  const unboundColumns = useMemo(() => {
    const bound = new Set<string>()
    for (const element of locations.map((location) => location.element)) {
      const column = elementBoundColumn(element)
      if (column) bound.add(column)
    }
    return columns.filter((column) => !bound.has(column.name))
  }, [locations, columns])
  const canvasMenuColumn = canvasMenu?.columnName
    ? (columns.find((column) => column.name === canvasMenu.columnName) ?? null)
    : null
  const canvasMenuKinds = canvasMenuColumn ? paletteKindsForColumn(canvasMenuColumn) : []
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
    if (!selectedId || collapsedPanes.elements) return
    const list = elementsListRef.current
    const row = list?.querySelector<HTMLElement>('.db-fd-element-row.active')
    if (!list || !row) return
    const listRect = list.getBoundingClientRect()
    const rowRect = row.getBoundingClientRect()
    if (rowRect.top < listRect.top) {
      list.scrollTop -= listRect.top - rowRect.top + 4
    } else if (rowRect.bottom > listRect.bottom) {
      list.scrollTop += rowRect.bottom - listRect.bottom + 4
    }
  }, [selectedId, collapsedPanes.elements])

  useLayoutEffect(() => {
    if (!elementMenu) return
    const menu = elementMenuRef.current
    if (!menu) return
    setElementMenuPos({
      x: Math.max(8, Math.min(elementMenu.x, window.innerWidth - menu.offsetWidth - 8)),
      y: Math.max(8, Math.min(elementMenu.y, window.innerHeight - menu.offsetHeight - 8))
    })
  }, [elementMenu])

  useEffect(() => {
    if (!elementMenu) return
    function close(): void {
      setElementMenu(null)
      setElementMenuPos(null)
    }
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
    }
  }, [elementMenu])

  useLayoutEffect(() => {
    if (!canvasMenu) return
    const menu = canvasMenuRef.current
    if (!menu) return
    setCanvasMenuPos({
      x: Math.max(8, Math.min(canvasMenu.x, window.innerWidth - menu.offsetWidth - 8)),
      y: Math.max(8, Math.min(canvasMenu.y, window.innerHeight - menu.offsetHeight - 8))
    })
  }, [canvasMenu])

  useEffect(() => {
    if (!canvasMenu) return
    function close(): void {
      setCanvasMenu(null)
      setCanvasMenuPos(null)
    }
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
    }
  }, [canvasMenu])

  useEffect(() => {
    const nextName = form.name
    const previousName = formNameRef.current
    if (previousName === nextName) return
    formNameRef.current = nextName
    const localName = latestRef.current.name
    const unchangedLocally = localName === previousName || localName.trim() === previousName
    if (!unchangedLocally) return
    try {
      const saved = JSON.parse(savedSnapshotRef.current) as { layout: FormLayout }
      savedSnapshotRef.current = draftSnapshot(nextName, saved.layout)
    } catch {
      savedSnapshotRef.current = draftSnapshot(nextName, latestRef.current.layout)
    }
    if (localName !== nextName) {
      latestRef.current = { ...latestRef.current, name: nextName }
      setName(nextName)
    }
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

  useEffect(() => {
    localStorage.setItem(COLLAPSED_PANES_KEY, JSON.stringify(collapsedPanes))
  }, [collapsedPanes])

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
      updateLayout((previous) => updateFormElement(previous, id, updater), record)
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
    (kind: FormElementKind, cellX: number, cellY: number, column?: DatabaseColumn) => {
      const target = placementTarget(layoutRef.current, kind, cellX, cellY)
      const placed = placementFor(kind, target.x, target.y, target.bounds)
      const element = placedFormElement(kind, placed.x, placed.y, column)
      updateLayout((previous) => insertFormElement(previous, target.parentId, element))
      setSelectedId(element.id)
      setArmedKind(null)
    },
    [updateLayout]
  )

  const deleteSelected = useCallback(() => {
    if (!selectedId) return
    updateLayout((previous) => removeFormElement(previous, selectedId).layout)
    setSelectedId(null)
  }, [selectedId, updateLayout])

  const duplicateSelected = useCallback(() => {
    if (!selectedId) return
    const id = newElementId()
    const duplicated = duplicateFormElement(layoutRef.current, selectedId, id)
    if (!duplicated) return
    updateLayout(() => duplicated.layout)
    setSelectedId(id)
  }, [selectedId, updateLayout])

  const reorderElement = useCallback(
    (dragId: string, targetId: string, before: boolean) => {
      if (dragId === targetId) return
      updateLayout((previous) => reorderFormElementRelative(previous, dragId, targetId, before))
    },
    [updateLayout]
  )

  const endRowDrag = useCallback(() => {
    setDraggingRowId(null)
    setDropTarget(null)
    setRootDropOver(false)
  }, [])

  const dropRowToRoot = useCallback(() => {
    if (!draggingRowId) return
    updateLayout((previous) => reparentFormElement(previous, draggingRowId, null))
    endRowDrag()
  }, [draggingRowId, endRowDrag, updateLayout])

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

  function moveElement(id: string, move: 'front' | 'forward' | 'backward' | 'back'): void {
    updateLayout((previous) => reorderFormElement(previous, id, move))
  }

  function openElementMenu(event: React.MouseEvent<HTMLDivElement>, id: string): void {
    event.preventDefault()
    event.stopPropagation()
    closeCanvasMenu()
    setSelectedId(id)
    setElementMenuPos(null)
    setElementMenu({ id, x: event.clientX, y: event.clientY })
  }

  function closeElementMenu(): void {
    setElementMenu(null)
    setElementMenuPos(null)
  }

  function openCanvasMenu(event: React.MouseEvent<HTMLDivElement>): void {
    if (event.target !== event.currentTarget) return
    event.preventDefault()
    event.stopPropagation()
    closeElementMenu()
    setArmedKind(null)
    setSelectedId(null)
    const cell = cellFromClient(event.clientX, event.clientY, event.currentTarget)
    setCanvasMenuPos(null)
    setCanvasMenu({
      x: event.clientX,
      y: event.clientY,
      cellX: cell.x,
      cellY: cell.y,
      columnName: null
    })
  }

  function closeCanvasMenu(): void {
    setCanvasMenu(null)
    setCanvasMenuPos(null)
  }

  function chooseCanvasKind(kind: FormElementKind): void {
    if (!canvasMenu || !canvasMenuColumn) return
    addElement(kind, canvasMenu.cellX, canvasMenu.cellY, canvasMenuColumn)
    closeCanvasMenu()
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
    const startLocation = findFormElementLocation(layoutRef.current, element.id)
    if (!startLocation) return
    const startX = event.clientX
    const startY = event.clientY
    const origin = {
      x: element.x,
      y: element.y,
      absX: startLocation.absoluteX,
      absY: startLocation.absoluteY,
      w: element.w,
      h: element.h
    }
    const parent = startLocation.parent
    const parentWidth = parent ? parent.w : layoutRef.current.page.width
    const parentHeight = parent ? parent.h : layoutRef.current.page.height
    let changed = false
    const minSize =
      element.kind === 'frame' ? frameMinimumSize(element) : formElementMinSize(element)
    const fixedHeight = formElementFixedHeight(element.kind, element.props)
    const fixedWidth = formElementFixedWidth(element.kind, element.props)

    function onMove(moveEvent: PointerEvent): void {
      const rawDx = Math.round((moveEvent.clientX - startX) / FORM_CELL_PX)
      const rawDy = Math.round((moveEvent.clientY - startY) / FORM_CELL_PX)
      const dx = mode === 'resize' && fixedWidth !== null ? 0 : rawDx
      const dy = mode === 'move' || fixedHeight === null ? rawDy : 0
      if (!changed && dx === 0 && dy === 0) return
      if (!changed) {
        changed = true
        pushUndoSnapshot()
      }
      if (mode === 'move') {
        const pageEl = pageRef.current
        let targetFrame: FormFrameElement | null = null
        if (element.kind !== 'frame' && pageEl) {
          const cell = cellFromClient(moveEvent.clientX, moveEvent.clientY, pageEl)
          targetFrame = frameAtCell(layoutRef.current, cell.x, cell.y)
        }
        const targetParentId = targetFrame?.id ?? null
        setCanvasDropParentId(targetParentId)
        const localX = origin.absX + dx - (targetFrame?.x ?? 0)
        const localY = origin.absY + dy - (targetFrame?.y ?? 0)
        updateLayout(
          (previous) =>
            setFormElementPosition(previous, element.id, targetParentId, localX, localY),
          false
        )
        return
      }
      updateLayout(
        (previous) =>
          updateFormElement(previous, element.id, (current) => ({
            ...current,
            w:
              fixedWidth ??
              clamp(origin.w + dx, minSize.w, Math.max(minSize.w, parentWidth - origin.x)),
            h:
              fixedHeight ??
              clamp(origin.h + dy, minSize.h, Math.max(minSize.h, parentHeight - origin.y))
          })),
        false
      )
    }

    function onUp(): void {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      setCanvasDropParentId(null)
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
    if (event.button !== 0) return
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
    const target = placementTarget(layoutRef.current, kind, cell.x, cell.y)
    const placed = placementFor(kind, target.x, target.y, target.bounds)
    setDragGhost((current) =>
      current &&
      current.kind === kind &&
      current.parentId === target.parentId &&
      current.x === placed.x &&
      current.y === placed.y
        ? current
        : { kind, parentId: target.parentId, ...placed }
    )
  }

  function handleDragLeave(event: React.DragEvent<HTMLDivElement>): void {
    const next = event.relatedTarget as Node | null
    if (!next || !event.currentTarget.contains(next)) setDragGhost(null)
  }

  function togglePane(pane: DesignerPane): void {
    if (pane === 'add' && !collapsedPanes.add) setArmedKind(null)
    setCollapsedPanes((current) => ({ ...current, [pane]: !current[pane] }))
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

  function beginPageResize(event: ReactPointerEvent<HTMLSpanElement>): void {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startY = event.clientY
    const startLayout = layoutRef.current
    const startPage = startLayout.page
    const startLocations = formElementLocations(startLayout)
    const minWidth = Math.max(
      FORM_MIN_PAGE_CELLS,
      ...startLocations.map((location) => location.absoluteX + location.element.w)
    )
    const minHeight = Math.max(
      FORM_MIN_PAGE_CELLS,
      ...startLocations.map((location) => location.absoluteY + location.element.h)
    )
    const maxWidth = Math.max(400, startPage.width, minWidth)
    const maxHeight = Math.max(400, startPage.height, minHeight)
    let changed = false
    const previousCursor = document.body.style.cursor
    document.body.style.cursor = 'nwse-resize'
    setResizingPage(true)

    function onMove(moveEvent: PointerEvent): void {
      const dx = Math.round((moveEvent.clientX - startX) / FORM_CELL_PX)
      const dy = Math.round((moveEvent.clientY - startY) / FORM_CELL_PX)
      const width = clamp(startPage.width + dx, minWidth, maxWidth)
      const height = clamp(startPage.height + dy, minHeight, maxHeight)
      if (width === layoutRef.current.page.width && height === layoutRef.current.page.height) {
        return
      }
      if (!changed) {
        changed = true
        pushUndoSnapshot()
      }
      updateLayout(
        (previous) => ({
          ...previous,
          page: { ...previous.page, width, height }
        }),
        false
      )
    }

    function onUp(): void {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      document.body.style.cursor = previousCursor
      setResizingPage(false)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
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
      if (document.querySelector('.modal-overlay')) return
      if (elementMenu || canvasMenu) return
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
        updateLayout((previous) => {
          const location = findFormElementLocation(previous, selectedId)
          if (!location) return previous
          return setFormElementPosition(
            previous,
            selectedId,
            location.parentId,
            location.element.x + dx,
            location.element.y + dy
          )
        })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedId, deleteSelected, updateLayout, undo, redo, elementMenu, canvasMenu])

  function updateSelectedElement(
    updater: (element: FormElement) => FormElement,
    record = true
  ): void {
    if (!selectedId) return
    updateElement(selectedId, updater, record)
  }

  function changeBindingColumn(element: FormBindingElement, nextColumn: string): void {
    const next = nextColumn || null
    const previousColumn = element.props.column
    updateSelectedElement((current) =>
      isEditableElement(current)
        ? ({
            ...current,
            props: {
              ...current.props,
              column: next,
              label:
                !current.props.label.trim() || current.props.label === previousColumn
                  ? (next ?? '')
                  : current.props.label
            }
          } as FormElement)
        : current
    )
  }

  function updateEditableProps(patch: Partial<FormFieldPropsBase>): void {
    updateSelectedElement((current) =>
      isEditableElement(current)
        ? ({ ...current, props: { ...current.props, ...patch } } as FormElement)
        : current
    )
  }

  function updateOptionSource(updater: (source: FormOptionSource) => FormOptionSource): void {
    setSqlPreview((current) => (current?.elementId === selectedId ? null : current))
    updateSelectedElement((current) =>
      isOptionElement(current)
        ? { ...current, props: { ...current.props, options: updater(current.props.options) } }
        : current
    )
  }

  function changeFieldLabelPosition(next: FormLabelPosition): void {
    if (!selectedId) return
    const bounds = boundsForElement(layoutRef.current, selectedId)
    updateSelectedElement((current) =>
      isEditableElement(current) ? applyFieldLabelPosition(current, next, bounds) : current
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
    const columnName = elementBoundColumn(selected)
    return columnName ? (columns.find((column) => column.name === columnName) ?? null) : null
  }, [selected, columns])

  const representedColumns = useMemo(() => {
    const names = new Set<string>()
    for (const { element } of locations) {
      const bound = elementBoundColumn(element)
      if (bound) names.add(bound)
    }
    return columns.filter((column) => names.has(column.name))
  }, [locations, columns])

  function renderBindingColumnField(element: FormBindingElement): React.JSX.Element {
    const current = element.props.column
    const options = [
      { value: '', label: 'Select a column…' },
      ...(current && !columns.some((column) => column.name === current)
        ? [{ value: current, label: `${current} (missing)` }]
        : []),
      ...columns
        .filter((column) => controlSupportsColumn(element.kind, column) || column.name === current)
        .map((column) => ({
          value: column.name,
          label: `${column.name} · ${columnTypeLabel(column)}${isRequiredColumn(column) ? ' *' : ''}`
        }))
    ]
    return (
      <div className="db-fd-field">
        <label className="db-field-label" htmlFor={`db-fd-${element.kind}-column`}>
          Column
        </label>
        <DropdownSelect
          id={`db-fd-${element.kind}-column`}
          value={current ?? ''}
          options={options}
          onChange={(next) => changeBindingColumn(element, next)}
          ariaLabel={`${FORM_ELEMENT_NAMES[element.kind]} column`}
        />
        {current && !selectedColumn && (
          <span className="db-fd-field-error">Column no longer exists on this table.</span>
        )}
        {selectedColumn && !controlSupportsColumn(element.kind, selectedColumn) && (
          <span className="db-fd-field-error">
            {FORM_ELEMENT_NAMES[element.kind]} does not support {columnTypeLabel(selectedColumn)}{' '}
            columns.
          </span>
        )}
      </div>
    )
  }

  function renderBindingLabelField(element: FormBindingElement): React.JSX.Element {
    return (
      <div className="db-fd-field">
        <label className="db-field-label" htmlFor={`db-fd-${element.kind}-label`}>
          Label text
        </label>
        <input
          id={`db-fd-${element.kind}-label`}
          className="text-field"
          value={element.props.label}
          placeholder={element.props.column ?? 'Column name'}
          onChange={(event) => updateEditableProps({ label: event.target.value })}
        />
      </div>
    )
  }

  function renderBindingLabelAndAlign(element: FormBindingElement): React.JSX.Element {
    const labelPositionField = (
      <div className="db-fd-field">
        <label className="db-field-label" htmlFor={`db-fd-${element.kind}-label-pos`}>
          Label position
        </label>
        <DropdownSelect
          id={`db-fd-${element.kind}-label-pos`}
          value={element.props.labelPosition}
          options={LABEL_POSITION_OPTIONS}
          onChange={(next) => changeFieldLabelPosition(next as FormLabelPosition)}
          ariaLabel="Label position"
        />
      </div>
    )
    if (element.kind === 'checkbox') return labelPositionField
    return (
      <div className="db-fd-field-row">
        {labelPositionField}
        <div className="db-fd-field">
          <span className="db-field-label">Alignment</span>
          <AlignSegment
            value={element.props.align}
            onChange={(align) => updateEditableProps({ align })}
          />
        </div>
      </div>
    )
  }

  async function runSqlPreview(element: FormOptionElement): Promise<void> {
    const source = element.props.options
    if (!project || !activeDbId) {
      setSqlPreview({
        elementId: element.id,
        status: 'error',
        message: 'Open this form from a database to test its query.',
        rows: []
      })
      return
    }
    const parsed = parseSqlPlaceholders(source.sql)
    const params: Record<string, DatabaseSqlParam> = {}
    for (const name of parsed.names) {
      const raw = previewParamValues[`${element.id}:${name}`] ?? ''
      const param = source.params.find((item) => item.name === name)
      const column = param?.column
        ? (columns.find((item) => item.name === param.column) ?? null)
        : null
      params[name] = raw === '' ? null : column ? formSqlParamFromValue(column, raw) : raw
    }
    setSqlPreview({
      elementId: element.id,
      status: 'running',
      message: 'Testing query…',
      rows: []
    })
    try {
      const result = await window.ptnotes.database.runFormOptionQuery(project, activeDbId, {
        sql: source.sql,
        params,
        limit: 20
      })
      const options = runtimeOptionsFromQueryResult(result)
      const rows = options
        .slice(0, 5)
        .map((option) =>
          option.isNull
            ? '(NULL)'
            : option.label === String(option.value)
              ? option.label
              : `${option.label} → ${String(option.value)}`
        )
      setSqlPreview({
        elementId: element.id,
        status: 'ok',
        message: `${result.rows.length} row${result.rows.length === 1 ? '' : 's'} · ${
          result.columns.length
        } column${result.columns.length === 1 ? '' : 's'}${result.truncated ? ' · truncated' : ''}`,
        rows
      })
    } catch (error) {
      setSqlPreview({
        elementId: element.id,
        status: 'error',
        message: friendlyError(error),
        rows: []
      })
    }
  }

  function insertPlaceholder(element: FormOptionElement, columnName: string): void {
    const name = sqlPlaceholderNameForColumn(
      columnName,
      element.props.options.params.map((param) => param.name)
    )
    const nextSql = insertSqlPlaceholderText(
      element.props.options.sql,
      sqlTextareaRef.current,
      `:${name}`
    )
    setSqlPreview((current) => (current?.elementId === element.id ? null : current))
    updateSelectedElement((current) => {
      if (!isOptionElement(current)) return current
      const nextParams = reconcileSqlParams(nextSql, [
        ...current.props.options.params,
        { name, column: columnName }
      ])
      return {
        ...current,
        props: {
          ...current.props,
          options: { ...current.props.options, sql: nextSql, params: nextParams }
        }
      }
    })
  }

  function renderOptionSourceEditor(element: FormOptionElement): React.JSX.Element {
    const source = element.props.options
    const preview = sqlPreview?.elementId === element.id ? sqlPreview : null
    const sourceColumnOptions = (current: string | null): DropdownSelectOption[] => [
      { value: '', label: 'Choose source column…' },
      ...(current && !representedColumns.some((column) => column.name === current)
        ? [{ value: current, label: `${current} (not on form)` }]
        : []),
      ...representedColumns.map((column) => ({
        value: column.name,
        label: `${column.name} · ${columnTypeLabel(column)}`
      }))
    ]
    return (
      <>
        <div className="db-fd-field">
          <label className="db-field-label" htmlFor={`db-fd-${element.kind}-option-source`}>
            Option source
          </label>
          <DropdownSelect
            id={`db-fd-${element.kind}-option-source`}
            value={source.kind}
            options={[
              { value: 'static', label: 'Static options' },
              { value: 'yesNo', label: 'Yes / No preset' },
              { value: 'sql', label: 'SQL query' }
            ]}
            onChange={(next) => {
              const kind = next as FormOptionSourceKind
              setSqlPreview((current) => (current?.elementId === element.id ? null : current))
              updateOptionSource((current) => ({
                ...current,
                kind,
                params: kind === 'sql' ? reconcileSqlParams(current.sql, current.params) : []
              }))
            }}
            ariaLabel="Option source"
          />
        </div>
        {source.kind === 'yesNo' && (
          <p className="db-hint">
            Supplies None when nullable, plus Yes and No. Requires a Yes/No column.
          </p>
        )}
        {source.kind === 'static' && (
          <div className="db-fd-field">
            <div className="db-fd-option-head">
              <span className="db-field-label">Options</span>
              <button
                type="button"
                className="btn small"
                onClick={() =>
                  updateOptionSource((current) => ({
                    ...current,
                    options: [...current.options, { value: '', label: '' }]
                  }))
                }
              >
                Add option
              </button>
            </div>
            {source.options.length === 0 && (
              <div className="db-fd-option-empty">No options yet.</div>
            )}
            <div className="db-fd-options">
              {source.options.map((option, index) => (
                <div className="db-fd-option-row" key={index}>
                  <input
                    className="text-field"
                    value={option.label}
                    placeholder="Label"
                    aria-label={`Option ${index + 1} label`}
                    onChange={(event) =>
                      updateOptionSource((current) => ({
                        ...current,
                        options: current.options.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, label: event.target.value } : item
                        )
                      }))
                    }
                  />
                  <input
                    className="text-field"
                    value={option.value}
                    placeholder="Value"
                    aria-label={`Option ${index + 1} value`}
                    onChange={(event) =>
                      updateOptionSource((current) => ({
                        ...current,
                        options: current.options.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, value: event.target.value } : item
                        )
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="icon-btn small danger"
                    title="Remove option"
                    onClick={() =>
                      updateOptionSource((current) => ({
                        ...current,
                        options: current.options.filter((_, itemIndex) => itemIndex !== index)
                      }))
                    }
                  >
                    <MdiIcon path={mdiClose} size={13} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
        {source.kind === 'sql' && (
          <div className="db-fd-sql">
            <div className="db-fd-field">
              <label className="db-field-label" htmlFor={`db-fd-${element.kind}-sql`}>
                SQL query
              </label>
              <textarea
                id={`db-fd-${element.kind}-sql`}
                ref={sqlTextareaRef}
                className="text-field db-fd-sql-input"
                rows={4}
                value={source.sql}
                placeholder="select id, name from … where parent_id = :parent_id"
                onChange={(event) => {
                  const sql = event.target.value
                  setSqlPreview((current) => (current?.elementId === element.id ? null : current))
                  updateOptionSource((current) => ({
                    ...current,
                    sql,
                    params: reconcileSqlParams(sql, current.params)
                  }))
                }}
              />
            </div>
            <div className="db-fd-field">
              <label
                className="db-field-label"
                htmlFor={`db-fd-${element.kind}-insert-placeholder`}
              >
                Insert placeholder
              </label>
              <DropdownSelect
                id={`db-fd-${element.kind}-insert-placeholder`}
                value=""
                options={[
                  { value: '', label: 'Choose column…' },
                  ...representedColumns.map((column) => ({
                    value: column.name,
                    label: `${column.name} · ${columnTypeLabel(column)}`
                  }))
                ]}
                placeholder="Choose column…"
                disabled={representedColumns.length === 0}
                onChange={(next) => {
                  if (next) insertPlaceholder(element, next)
                }}
                ariaLabel="Insert placeholder"
              />
              {representedColumns.length === 0 && (
                <span className="db-hint">Bind a control or label to a column first.</span>
              )}
            </div>
            <div className="db-fd-field">
              <span className="db-field-label">Placeholders</span>
              {source.params.length === 0 && (
                <span className="db-hint">
                  No placeholders. Named placeholders like :province_id bind form column values.
                </span>
              )}
              <div className="db-fd-params">
                {source.params.map((param) => (
                  <div className="db-fd-param" key={param.name}>
                    <code className="db-fd-param-name">:{param.name}</code>
                    <DropdownSelect
                      id={`db-fd-param-${element.id}-${param.name}`}
                      value={param.column ?? ''}
                      options={sourceColumnOptions(param.column)}
                      onChange={(next) => {
                        setSqlPreview((current) =>
                          current?.elementId === element.id ? null : current
                        )
                        updateOptionSource((current) => ({
                          ...current,
                          params: current.params.map((item) =>
                            item.name === param.name ? { ...item, column: next || null } : item
                          )
                        }))
                      }}
                      placeholder="Source column"
                      ariaLabel={`Source column for :${param.name}`}
                    />
                  </div>
                ))}
              </div>
            </div>
            {source.params.length > 0 && (
              <div className="db-fd-field">
                <span className="db-field-label">Test values</span>
                <div className="db-fd-params">
                  {source.params.map((param) => {
                    const key = `${element.id}:${param.name}`
                    return (
                      <div className="db-fd-param" key={param.name}>
                        <code className="db-fd-param-name">:{param.name}</code>
                        <input
                          className="text-field"
                          value={previewParamValues[key] ?? ''}
                          placeholder="NULL"
                          aria-label={`Test value for :${param.name}`}
                          onChange={(event) =>
                            setPreviewParamValues((current) => ({
                              ...current,
                              [key]: event.target.value
                            }))
                          }
                        />
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
            <div className="db-fd-sql-actions">
              <button
                type="button"
                className="btn small"
                disabled={!source.sql.trim() || preview?.status === 'running'}
                onClick={() => void runSqlPreview(element)}
              >
                {preview?.status === 'running' ? 'Testing…' : 'Test query'}
              </button>
            </div>
            {preview && (
              <div className={`db-fd-sql-result ${preview.status}`}>
                <div className="db-fd-sql-result-msg">{preview.message}</div>
                {preview.rows.length > 0 && (
                  <div className="db-fd-sql-result-rows">
                    {preview.rows.map((row, index) => (
                      <div key={index}>{row}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </>
    )
  }

  function renderProperties(): React.JSX.Element {
    const fixedHeight = selected ? formElementFixedHeight(selected.kind, selected.props) : null
    const fixedWidth = selected ? formElementFixedWidth(selected.kind, selected.props) : null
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
              {locations.length} element{locations.length === 1 ? '' : 's'}
              {locations.length > layout.elements.length
                ? ` in ${layout.elements.length} top-level item${layout.elements.length === 1 ? '' : 's'}`
                : ''}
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
                            boundsForElement(layoutRef.current, element.id)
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

        {isEditableElement(element) && (
          <>
            {renderBindingColumnField(element)}
            {renderBindingLabelField(element)}
            {(element.kind === 'input' || element.kind === 'textarea') && (
              <div className="db-fd-field">
                <label className="db-field-label" htmlFor={`db-fd-${element.kind}-placeholder`}>
                  Placeholder
                </label>
                <input
                  id={`db-fd-${element.kind}-placeholder`}
                  className="text-field"
                  value={element.props.placeholder}
                  onChange={(event) =>
                    updateSelectedElement((current) =>
                      current.kind === 'input' || current.kind === 'textarea'
                        ? {
                            ...current,
                            props: { ...current.props, placeholder: event.target.value }
                          }
                        : current
                    )
                  }
                />
              </div>
            )}
            {element.kind === 'checkbox' && (
              <div className="db-fd-field">
                <label className="db-field-label" htmlFor="db-fd-checkbox-style">
                  Style
                </label>
                <DropdownSelect
                  id="db-fd-checkbox-style"
                  value={element.props.style}
                  options={[
                    { value: 'checkbox', label: 'Checkbox' },
                    { value: 'switch', label: 'Switch' }
                  ]}
                  onChange={(next) =>
                    updateSelectedElement((current) =>
                      current.kind === 'checkbox'
                        ? {
                            ...current,
                            props: {
                              ...current.props,
                              style: next === 'switch' ? 'switch' : 'checkbox'
                            }
                          }
                        : current
                    )
                  }
                  ariaLabel="Checkbox style"
                />
              </div>
            )}
            {renderBindingLabelAndAlign(element)}
            {isOptionElement(element) && renderOptionSourceEditor(element)}
          </>
        )}

        {element.kind === 'separator' && (
          <div className="db-fd-field">
            <label className="db-field-label" htmlFor="db-fd-separator-orientation">
              Orientation
            </label>
            <DropdownSelect
              id="db-fd-separator-orientation"
              value={element.props.orientation}
              options={[
                { value: 'horizontal', label: 'Horizontal' },
                { value: 'vertical', label: 'Vertical' }
              ]}
              onChange={(next) =>
                updateSelectedElement((current) =>
                  current.kind === 'separator'
                    ? applySeparatorOrientation(
                        current,
                        next === 'vertical' ? 'vertical' : 'horizontal',
                        boundsForElement(layoutRef.current, element.id)
                      )
                    : current
                )
              }
              ariaLabel="Separator orientation"
            />
          </div>
        )}

        {element.kind === 'frame' && (
          <>
            <div className="db-fd-field">
              <span className="db-field-label">Contains</span>
              <div className="db-fd-readonly">
                {element.children.length} element{element.children.length === 1 ? '' : 's'}
              </div>
            </div>
            <div className="db-fd-field">
              <label className="db-field-label" htmlFor="db-fd-frame-label">
                Frame label
              </label>
              <input
                id="db-fd-frame-label"
                className="text-field"
                value={element.props.label}
                placeholder="Optional label"
                onChange={(event) =>
                  updateSelectedElement((current) =>
                    current.kind === 'frame'
                      ? { ...current, props: { ...current.props, label: event.target.value } }
                      : current
                  )
                }
              />
            </div>
            <FormPalettePicker
              label="Fill"
              value={element.props.fill}
              onChange={(fill) =>
                updateSelectedElement((current) =>
                  current.kind === 'frame'
                    ? { ...current, props: { ...current.props, fill } }
                    : current
                )
              }
            />
            <FormPalettePicker
              label="Border"
              value={element.props.border}
              onChange={(border) =>
                updateSelectedElement((current) =>
                  current.kind === 'frame'
                    ? { ...current, props: { ...current.props, border } }
                    : current
                )
              }
            />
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
            {selectedLocation?.parent ? ' · relative to frame' : ''}
          </span>
          <span>
            W {element.w} · H {element.h} cells
            {fixedHeight !== null ? ' · height fixed' : ''}
            {fixedWidth !== null ? ' · width fixed' : ''}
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

  function rowDropInfo(
    element: FormElement,
    event: React.DragEvent<HTMLDivElement>
  ): { into: boolean; before: boolean; valid: boolean } {
    if (!draggingRowId) return { into: false, before: true, valid: false }
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5
    const layoutNow = layoutRef.current
    const dragLocation = findFormElementLocation(layoutNow, draggingRowId)
    const targetLocation = findFormElementLocation(layoutNow, element.id)
    if (!dragLocation || !targetLocation) return { into: false, before: true, valid: false }
    const canNest = element.kind === 'frame' && dragLocation.element.kind !== 'frame'
    const into = canNest && ratio > 0.28 && ratio < 0.72
    if (!into && dragLocation.element.kind === 'frame' && targetLocation.parentId !== null) {
      return { into: false, before: true, valid: false }
    }
    return { into, before: ratio < 0.5, valid: true }
  }

  function handleRowDragOver(element: FormElement, event: React.DragEvent<HTMLDivElement>): void {
    if (!draggingRowId || draggingRowId === element.id) return
    const info = rowDropInfo(element, event)
    if (!info.valid) {
      setDropTarget((current) => (current?.id === element.id ? null : current))
      return
    }
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'move'
    setRootDropOver(false)
    setDropTarget((current) =>
      current &&
      current.id === element.id &&
      current.before === info.before &&
      current.into === info.into
        ? current
        : { id: element.id, before: info.before, into: info.into }
    )
  }

  function handleRowDrop(element: FormElement, event: React.DragEvent<HTMLDivElement>): void {
    event.preventDefault()
    event.stopPropagation()
    if (!draggingRowId || draggingRowId === element.id) {
      endRowDrag()
      return
    }
    const info = rowDropInfo(element, event)
    if (!info.valid) {
      endRowDrag()
      return
    }
    if (info.into) {
      updateLayout((previous) => reparentFormElement(previous, draggingRowId, element.id))
    } else {
      reorderElement(draggingRowId, element.id, !info.before)
    }
    endRowDrag()
  }

  function renderElementRow(element: FormElement, isChild: boolean): React.JSX.Element {
    const isDropTarget = dropTarget?.id === element.id
    const hasError = validation.errors.some((issue) => issue.elementId === element.id)
    return (
      <div
        key={element.id}
        draggable
        className={`db-fd-element-row${isChild ? ' is-child' : ''}${
          selectedId === element.id ? ' active' : ''
        }${hasError ? ' has-error' : ''}${draggingRowId === element.id ? ' is-dragging' : ''}${
          isDropTarget
            ? dropTarget.into
              ? ' drop-into'
              : dropTarget.before
                ? ' drop-before'
                : ' drop-after'
            : ''
        }`}
        onClick={() => selectElement(element.id, true)}
        onDragStart={(event) => {
          setDraggingRowId(element.id)
          setDropTarget(null)
          setRootDropOver(false)
          event.dataTransfer.setData('application/x-ptnotes-form-element', element.id)
          event.dataTransfer.effectAllowed = 'move'
        }}
        onDragEnd={endRowDrag}
        onDragOver={(event) => handleRowDragOver(element, event)}
        onDrop={(event) => handleRowDrop(element, event)}
      >
        <MdiIcon path={mdiDragHorizontalVariant} size={13} />
        <MdiIcon path={CONTROL_ICONS[element.kind]} size={15} />
        <span className="db-fd-element-row-name" title={elementDisplayName(element)}>
          {elementDisplayName(element)}
        </span>
        {element.kind === 'frame' && element.children.length > 0 && (
          <span className="db-fd-element-row-count">{element.children.length}</span>
        )}
      </div>
    )
  }

  function renderCanvasElement(element: FormElement): React.JSX.Element {
    const isSelected = element.id === selectedId
    const hasError = validation.errors.some((issue) => issue.elementId === element.id)
    const fixedHeight = formElementFixedHeight(element.kind, element.props)
    const fixedWidth = formElementFixedWidth(element.kind, element.props)
    const isDropTarget =
      element.kind === 'frame' &&
      (dragGhost?.parentId === element.id || canvasDropParentId === element.id)
    return (
      <div
        key={element.id}
        id={`db-fd-el-${element.id}`}
        className={`db-fd-el db-fd-el-${element.kind}${isSelected ? ' selected' : ''}${
          hasError ? ' has-error' : ''
        }${isDropTarget ? ' is-drop-target' : ''}`}
        style={{
          left: element.x * FORM_CELL_PX,
          top: element.y * FORM_CELL_PX,
          width: element.w * FORM_CELL_PX,
          height: element.h * FORM_CELL_PX
        }}
        onPointerDown={(event) => beginInteraction(event, element, 'move')}
        onContextMenu={(event) => openElementMenu(event, element.id)}
      >
        <ElementPreview element={element} table={table} />
        {element.kind === 'frame' && element.children.map((child) => renderCanvasElement(child))}
        {isSelected && (
          <span
            className={`db-fd-resize-handle${
              fixedHeight !== null ? ' is-width-only' : ''
            }${fixedWidth !== null ? ' is-height-only' : ''}`}
            title={
              fixedHeight !== null
                ? 'Resize width'
                : fixedWidth !== null
                  ? 'Resize height'
                  : 'Resize'
            }
            onPointerDown={(event) => beginInteraction(event, element, 'resize')}
          />
        )}
      </div>
    )
  }

  return (
    <div className="db-fd-shell">
      <div className="db-fd-body">
        <aside className="db-fd-panel" style={{ width: panelWidth }} ref={panelRef}>
          <section
            className={`db-fd-pane${collapsedPanes.add ? ' is-collapsed' : ''}`}
            style={collapsedPanes.add ? undefined : { height: addHeight }}
          >
            <div className="db-fd-pane-head">
              <button
                type="button"
                className="db-fd-pane-toggle"
                title={`${collapsedPanes.add ? 'Restore' : 'Minimize'} Add pane`}
                aria-label={`${collapsedPanes.add ? 'Restore' : 'Minimize'} Add pane`}
                aria-expanded={!collapsedPanes.add}
                onClick={() => togglePane('add')}
              >
                <MdiIcon
                  path={collapsedPanes.add ? mdiWindowRestore : mdiWindowMinimize}
                  size={14}
                />
              </button>
              <span className="db-fd-pane-title">Add</span>
              {!collapsedPanes.add && (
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
              )}
            </div>
            {!collapsedPanes.add && (
              <>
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
              </>
            )}
          </section>
          {!collapsedPanes.add && (
            <div
              className="db-fd-divider"
              title="Resize Add pane"
              onPointerDown={(event) => beginPaneResize(event, 'add')}
            >
              <MdiIcon path={mdiDragHorizontalVariant} size={14} />
            </div>
          )}
          <section
            className={`db-fd-pane db-fd-elements-pane${
              collapsedPanes.elements ? ' is-collapsed' : ''
            }`}
          >
            <div className="db-fd-pane-head">
              <button
                type="button"
                className="db-fd-pane-toggle"
                title={`${collapsedPanes.elements ? 'Restore' : 'Minimize'} Elements pane`}
                aria-label={`${collapsedPanes.elements ? 'Restore' : 'Minimize'} Elements pane`}
                aria-expanded={!collapsedPanes.elements}
                onClick={() => togglePane('elements')}
              >
                <MdiIcon
                  path={collapsedPanes.elements ? mdiWindowRestore : mdiWindowMinimize}
                  size={14}
                />
              </button>
              <span className="db-fd-pane-title">Elements</span>
              {!collapsedPanes.elements && (
                <span className="db-fd-pane-count">{locations.length}</span>
              )}
            </div>
            {!collapsedPanes.elements && (
              <div
                className="db-fd-elements"
                ref={elementsListRef}
                onDragOver={(event) => {
                  if (!draggingRowId || event.target !== event.currentTarget) return
                  const dragLocation = findFormElementLocation(layoutRef.current, draggingRowId)
                  if (!dragLocation || dragLocation.parentId === null) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  setDropTarget(null)
                  setRootDropOver(true)
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  dropRowToRoot()
                }}
              >
                {layout.elements.length === 0 && (
                  <div className="db-fd-empty">Add a control, then place it on the page.</div>
                )}
                {[...layout.elements].reverse().map((element) => (
                  <Fragment key={element.id}>
                    {renderElementRow(element, false)}
                    {element.kind === 'frame' && element.children.length > 0 && (
                      <div className="db-fd-element-children">
                        {[...element.children]
                          .reverse()
                          .map((child) => renderElementRow(child, true))}
                      </div>
                    )}
                  </Fragment>
                ))}
                <div
                  className={`db-fd-elements-root-drop${rootDropOver ? ' is-over' : ''}`}
                  onDragOver={(event) => {
                    if (!draggingRowId) return
                    const dragLocation = findFormElementLocation(layoutRef.current, draggingRowId)
                    if (!dragLocation || dragLocation.parentId === null) return
                    event.preventDefault()
                    event.stopPropagation()
                    event.dataTransfer.dropEffect = 'move'
                    setDropTarget(null)
                    setRootDropOver(true)
                  }}
                  onDrop={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    dropRowToRoot()
                  }}
                >
                  Page · top level
                </div>
              </div>
            )}
          </section>
          {!collapsedPanes.properties && (
            <div
              className="db-fd-divider"
              title="Resize Properties pane"
              onPointerDown={(event) => beginPaneResize(event, 'props')}
            >
              <MdiIcon path={mdiDragHorizontalVariant} size={14} />
            </div>
          )}
          <section
            className={`db-fd-pane db-fd-props-pane${
              collapsedPanes.properties ? ' is-collapsed' : ''
            }`}
            style={collapsedPanes.properties ? undefined : { height: propsHeight }}
          >
            <div className="db-fd-pane-head">
              <button
                type="button"
                className="db-fd-pane-toggle"
                title={`${collapsedPanes.properties ? 'Restore' : 'Minimize'} Properties pane`}
                aria-label={`${collapsedPanes.properties ? 'Restore' : 'Minimize'} Properties pane`}
                aria-expanded={!collapsedPanes.properties}
                onClick={() => togglePane('properties')}
              >
                <MdiIcon
                  path={collapsedPanes.properties ? mdiWindowRestore : mdiWindowMinimize}
                  size={14}
                />
              </button>
              <span className="db-fd-pane-title">Properties</span>
            </div>
            {!collapsedPanes.properties && (
              <div className="db-fd-props-scroll">{renderProperties()}</div>
            )}
          </section>
        </aside>
        <div
          className="db-fd-panel-resizer"
          title="Resize panel"
          onPointerDown={beginPanelResize}
        />
        <div className="db-fd-stage">
          <div className="db-fd-stage-toolbar">
            <div className="db-icon-group">
              <button
                type="button"
                className="icon-btn"
                title="Undo"
                disabled={past.length === 0}
                onClick={undo}
              >
                <MdiIcon path={mdiUndo} size={16} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title="Redo"
                disabled={future.length === 0}
                onClick={redo}
              >
                <MdiIcon path={mdiRedo} size={16} />
              </button>
            </div>
            <span className="db-toolbar-divider" />
            <div className="db-icon-group">
              <button
                type="button"
                className="icon-btn"
                title="Bring to front"
                disabled={atFront}
                onClick={() => selected && moveElement(selected.id, 'front')}
              >
                <MdiIcon path={mdiArrowCollapseUp} size={16} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title="Bring forward"
                disabled={atFront}
                onClick={() => selected && moveElement(selected.id, 'forward')}
              >
                <MdiIcon path={mdiArrowUp} size={16} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title="Send backward"
                disabled={atBack}
                onClick={() => selected && moveElement(selected.id, 'backward')}
              >
                <MdiIcon path={mdiArrowDown} size={16} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title="Send to back"
                disabled={atBack}
                onClick={() => selected && moveElement(selected.id, 'back')}
              >
                <MdiIcon path={mdiArrowCollapseDown} size={16} />
              </button>
            </div>
            <span className="db-toolbar-divider" />
            <div className="db-icon-group">
              <button
                type="button"
                className="icon-btn"
                title="Duplicate selected"
                disabled={!selected}
                onClick={duplicateSelected}
              >
                <MdiIcon path={mdiContentCopy} size={16} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title="Delete selected"
                disabled={!selected}
                onClick={deleteSelected}
              >
                <MdiIcon path={mdiTrashCanOutline} size={16} />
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
              ref={pageRef}
              className={`db-fd-page${armedKind ? ' is-armed' : ''}${
                resizingPage ? ' is-resizing' : ''
              }`}
              style={{
                width: layout.page.width * FORM_CELL_PX,
                height: layout.page.height * FORM_CELL_PX
              }}
              onPointerDown={handlePagePointerDown}
              onContextMenu={openCanvasMenu}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
            >
              {layout.elements.map((element) => renderCanvasElement(element))}
              {dragGhost &&
                (() => {
                  const parentLocation = dragGhost.parentId
                    ? findFormElementLocation(layout, dragGhost.parentId)
                    : null
                  const left = (dragGhost.x + (parentLocation?.absoluteX ?? 0)) * FORM_CELL_PX
                  const top = (dragGhost.y + (parentLocation?.absoluteY ?? 0)) * FORM_CELL_PX
                  return (
                    <div
                      className="db-fd-ghost"
                      style={{
                        left,
                        top,
                        width: dragGhost.w * FORM_CELL_PX,
                        height: dragGhost.h * FORM_CELL_PX
                      }}
                    >
                      <span>{FORM_ELEMENT_NAMES[dragGhost.kind]}</span>
                    </div>
                  )
                })()}
              <span
                className={`db-fd-page-resize${resizingPage ? ' active' : ''}`}
                title="Drag to resize canvas"
                aria-label="Resize canvas"
                onPointerDown={beginPageResize}
                onContextMenu={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                }}
              >
                <MdiIcon path={mdiResizeBottomRight} size={16} />
              </span>
            </div>
          </div>
        </div>
      </div>
      {elementMenu && (
        <>
          <div
            className="menu-overlay"
            onClick={closeElementMenu}
            onContextMenu={(event) => {
              event.preventDefault()
              closeElementMenu()
            }}
          />
          <div
            ref={elementMenuRef}
            className="note-menu"
            style={{
              left: elementMenuPos?.x ?? elementMenu.x,
              top: elementMenuPos?.y ?? elementMenu.y,
              visibility: elementMenuPos ? 'visible' : 'hidden'
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="note-menu-item"
              disabled={atFront}
              onClick={() => {
                if (selected) moveElement(selected.id, 'front')
                closeElementMenu()
              }}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiArrowCollapseUp} size={16} />
              </span>
              Bring to front
            </button>
            <button
              type="button"
              className="note-menu-item"
              disabled={atFront}
              onClick={() => {
                if (selected) moveElement(selected.id, 'forward')
                closeElementMenu()
              }}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiArrowUp} size={16} />
              </span>
              Bring forward
            </button>
            <button
              type="button"
              className="note-menu-item"
              disabled={atBack}
              onClick={() => {
                if (selected) moveElement(selected.id, 'backward')
                closeElementMenu()
              }}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiArrowDown} size={16} />
              </span>
              Send backward
            </button>
            <button
              type="button"
              className="note-menu-item"
              disabled={atBack}
              onClick={() => {
                if (selected) moveElement(selected.id, 'back')
                closeElementMenu()
              }}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiArrowCollapseDown} size={16} />
              </span>
              Send to back
            </button>
            <div className="note-menu-sep" />
            <button
              type="button"
              className="note-menu-item"
              onClick={() => {
                duplicateSelected()
                closeElementMenu()
              }}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiContentCopy} size={16} />
              </span>
              Duplicate
            </button>
            <button
              type="button"
              className="note-menu-item danger"
              onClick={() => {
                deleteSelected()
                closeElementMenu()
              }}
            >
              <span className="note-menu-icon">
                <MdiIcon path={mdiTrashCanOutline} size={16} />
              </span>
              Delete
            </button>
          </div>
        </>
      )}
      {canvasMenu && (
        <>
          <div
            className="menu-overlay"
            onClick={closeCanvasMenu}
            onContextMenu={(event) => {
              event.preventDefault()
              closeCanvasMenu()
            }}
          />
          <div
            ref={canvasMenuRef}
            className="note-menu db-fd-canvas-menu"
            style={{
              left: canvasMenuPos?.x ?? canvasMenu.x,
              top: canvasMenuPos?.y ?? canvasMenu.y,
              visibility: canvasMenuPos ? 'visible' : 'hidden'
            }}
            onClick={(event) => event.stopPropagation()}
          >
            {canvasMenuColumn ? (
              <>
                <div className="db-fd-menu-title">
                  {canvasMenuColumn.name} · {columnTypeLabel(canvasMenuColumn)}
                </div>
                {canvasMenuKinds.length === 0 ? (
                  <div className="db-fd-menu-empty">No matching controls</div>
                ) : (
                  canvasMenuKinds.map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      className="note-menu-item"
                      onClick={() => chooseCanvasKind(kind)}
                    >
                      <span className="note-menu-icon">
                        <MdiIcon path={CONTROL_ICONS[kind]} size={16} />
                      </span>
                      {FORM_ELEMENT_NAMES[kind]}
                    </button>
                  ))
                )}
              </>
            ) : (
              <>
                <div className="note-menu-label">Add</div>
                {unboundColumns.length === 0 ? (
                  <div className="db-fd-menu-empty">No unbound columns</div>
                ) : (
                  unboundColumns.map((column) => (
                    <button
                      key={column.name}
                      type="button"
                      className="note-menu-item"
                      onClick={() => {
                        setCanvasMenuPos(null)
                        setCanvasMenu((current) =>
                          current ? { ...current, columnName: column.name } : current
                        )
                      }}
                    >
                      <span className="db-fd-menu-name">{column.name}</span>
                      <span className="db-fd-menu-meta">{columnTypeLabel(column)}</span>
                    </button>
                  ))
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  )
}
