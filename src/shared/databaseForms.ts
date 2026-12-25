import {
  isFormOptionQuerySql,
  normalizeSqlStatement,
  parseBooleanFilterInput,
  type DatabaseCell,
  type DatabaseColumn,
  type DatabaseObject,
  type DatabaseSqlParam
} from './database'

export const FORM_LAYOUT_VERSION = 1 as const
export const FORM_CELL_PX = 8
export const FORM_DEFAULT_PAGE_WIDTH = 100
export const FORM_DEFAULT_PAGE_HEIGHT = 120
export const FORM_MIN_PAGE_CELLS = 10

export const FORM_OPTION_QUERY_DEFAULT_LIMIT = 500
export const FORM_OPTION_QUERY_MAX_LIMIT = 1000

export type FormElementKind =
  | 'label'
  | 'input'
  | 'textarea'
  | 'checkbox'
  | 'dropdown'
  | 'segment'
  | 'calendar'
  | 'separator'
  | 'frame'
  | 'button'

export const FORM_BINDING_CONTROL_KINDS = [
  'input',
  'textarea',
  'checkbox',
  'dropdown',
  'segment',
  'calendar'
] as const
export type FormBindingControlKind = (typeof FORM_BINDING_CONTROL_KINDS)[number]

export type FormLabelSize = 'normal' | 'h1' | 'h2' | 'h3'
export type FormLabelRotation = 0 | 90 | 180 | 270
export type FormAlign = 'left' | 'center' | 'right'
export type FormLabelPosition = 'top' | 'left' | 'right' | 'bottom'
export type FormCheckboxStyle = 'checkbox' | 'switch'
export type FormSeparatorOrientation = 'horizontal' | 'vertical'
export type FormOptionSourceKind = 'static' | 'yesNo' | 'sql'

export type FormButtonAction =
  'first' | 'previous' | 'next' | 'last' | 'save' | 'saveNew' | 'delete' | 'new' | 'revert'

export const FORM_BUTTON_ACTIONS: Array<{ id: FormButtonAction; label: string; text: string }> = [
  { id: 'first', label: 'First record', text: 'First' },
  { id: 'previous', label: 'Previous record', text: 'Previous' },
  { id: 'next', label: 'Next record', text: 'Next' },
  { id: 'last', label: 'Last record', text: 'Last' },
  { id: 'save', label: 'Save record', text: 'Save' },
  { id: 'saveNew', label: 'Save and new', text: 'Save and new' },
  { id: 'delete', label: 'Delete record', text: 'Delete' },
  { id: 'new', label: 'New record', text: 'New' },
  { id: 'revert', label: 'Revert changes', text: 'Revert' }
]

export function buttonDefaultText(action: FormButtonAction): string {
  return FORM_BUTTON_ACTIONS.find((item) => item.id === action)?.text ?? 'Button'
}

export const FORM_PALETTE_HUES = [
  { id: 'slate', label: 'Slate' },
  { id: 'red', label: 'Red' },
  { id: 'orange', label: 'Orange' },
  { id: 'amber', label: 'Amber' },
  { id: 'green', label: 'Green' },
  { id: 'teal', label: 'Teal' },
  { id: 'blue', label: 'Blue' },
  { id: 'violet', label: 'Violet' }
] as const
export type FormPaletteHue = (typeof FORM_PALETTE_HUES)[number]['id']
export type FormPaletteTone = 'light' | 'dark'
export type FormPaletteColor = 'none' | `${FormPaletteHue}-${FormPaletteTone}`

export const FORM_PALETTE_COLORS: FormPaletteColor[] = [
  'none',
  ...FORM_PALETTE_HUES.flatMap((hue) => [
    `${hue.id}-light` as FormPaletteColor,
    `${hue.id}-dark` as FormPaletteColor
  ])
]

export function isFormPaletteColor(value: unknown): value is FormPaletteColor {
  return typeof value === 'string' && (FORM_PALETTE_COLORS as string[]).includes(value)
}

export function formPaletteCssVar(color: FormPaletteColor): string {
  return color === 'none' ? 'transparent' : `var(--form-color-${color})`
}

export interface FormLabelProps {
  text: string
  column: string | null
  rotation: FormLabelRotation
  size: FormLabelSize
  bold: boolean
  italic: boolean
  underline: boolean
  align: FormAlign
}

export interface FormFieldPropsBase {
  column: string | null
  label: string
  labelPosition: FormLabelPosition
  align: FormAlign
}

export interface FormInputProps extends FormFieldPropsBase {
  placeholder: string
}

export interface FormTextareaProps extends FormFieldPropsBase {
  placeholder: string
}

export interface FormCheckboxProps extends FormFieldPropsBase {
  style: FormCheckboxStyle
}

export interface FormStaticOption {
  value: string
  label: string
}

export interface FormOptionParam {
  name: string
  column: string | null
}

export interface FormOptionSource {
  kind: FormOptionSourceKind
  options: FormStaticOption[]
  sql: string
  params: FormOptionParam[]
}

export interface FormOptionProps extends FormFieldPropsBase {
  options: FormOptionSource
}

export type FormCalendarProps = FormFieldPropsBase

export interface FormSeparatorProps {
  orientation: FormSeparatorOrientation
}

export interface FormFrameProps {
  label: string
  fill: FormPaletteColor
  border: FormPaletteColor
}

export interface FormButtonProps {
  action: FormButtonAction
  text: string
}

interface FormElementBase {
  id: string
  x: number
  y: number
  w: number
  h: number
}

export interface FormLabelElement extends FormElementBase {
  kind: 'label'
  props: FormLabelProps
}

export interface FormInputElement extends FormElementBase {
  kind: 'input'
  props: FormInputProps
}

export interface FormTextareaElement extends FormElementBase {
  kind: 'textarea'
  props: FormTextareaProps
}

export interface FormCheckboxElement extends FormElementBase {
  kind: 'checkbox'
  props: FormCheckboxProps
}

export interface FormDropdownElement extends FormElementBase {
  kind: 'dropdown'
  props: FormOptionProps
}

export interface FormSegmentElement extends FormElementBase {
  kind: 'segment'
  props: FormOptionProps
}

export interface FormCalendarElement extends FormElementBase {
  kind: 'calendar'
  props: FormCalendarProps
}

export interface FormSeparatorElement extends FormElementBase {
  kind: 'separator'
  props: FormSeparatorProps
}

export interface FormFrameElement extends FormElementBase {
  kind: 'frame'
  props: FormFrameProps
  children: FormContainedElement[]
}

export interface FormButtonElement extends FormElementBase {
  kind: 'button'
  props: FormButtonProps
}

export type FormBindingElement =
  | FormInputElement
  | FormTextareaElement
  | FormCheckboxElement
  | FormDropdownElement
  | FormSegmentElement
  | FormCalendarElement

export type FormOptionElement = FormDropdownElement | FormSegmentElement

export type FormContainedElement =
  FormLabelElement | FormBindingElement | FormButtonElement | FormSeparatorElement

export type FormElement = FormContainedElement | FormFrameElement

export function isFormContainerKind(kind: FormElementKind): boolean {
  return kind === 'frame'
}

export interface FormPage {
  width: number
  height: number
}

export interface FormLayout {
  version: typeof FORM_LAYOUT_VERSION
  page: FormPage
  elements: FormElement[]
}

export interface DatabaseForm {
  id: string
  name: string
  object: string
  layout: FormLayout
  createdAt: number
  updatedAt: number
}

export interface DatabaseSaveFormInput {
  id?: string | null
  name: string
  object: string
  layout?: FormLayout | null
}

export interface DatabaseFormOptionQueryInput {
  sql: string
  params?: Record<string, DatabaseSqlParam>
  limit?: number
  prepareOnly?: boolean
}

export interface DatabaseFormOptionQueryResult {
  columns: string[]
  rows: DatabaseCell[][]
  truncated: boolean
}

export interface FormRuntimeOption {
  key: string
  value: DatabaseSqlParam
  label: string
  isNull: boolean
  unknown?: boolean
}

export interface FormElementSize {
  w: number
  h: number
}

export const FORM_ELEMENT_DEFAULT_SIZE: Record<FormElementKind, FormElementSize> = {
  label: { w: 25, h: 4 },
  input: { w: 35, h: 8 },
  textarea: { w: 40, h: 18 },
  checkbox: { w: 25, h: 5 },
  dropdown: { w: 35, h: 8 },
  segment: { w: 35, h: 8 },
  calendar: { w: 30, h: 8 },
  separator: { w: 40, h: 1 },
  frame: { w: 50, h: 30 },
  button: { w: 14, h: 5 }
}

export const FORM_FIELD_ROW_FIXED_HEIGHT = 5
export const FORM_FIELD_STACK_FIXED_HEIGHT = FORM_ELEMENT_DEFAULT_SIZE.input.h
export const FORM_INPUT_FIXED_HEIGHT = FORM_FIELD_STACK_FIXED_HEIGHT
export const FORM_SEPARATOR_FIXED_THICKNESS = 1

export const FORM_ELEMENT_MIN_SIZE: Record<FormElementKind, FormElementSize> = {
  label: { w: 2, h: 2 },
  input: { w: 12, h: FORM_INPUT_FIXED_HEIGHT },
  textarea: { w: 12, h: 8 },
  checkbox: { w: 10, h: 4 },
  dropdown: { w: 12, h: 6 },
  segment: { w: 12, h: 6 },
  calendar: { w: 16, h: 6 },
  separator: { w: 1, h: 1 },
  frame: { w: 4, h: 4 },
  button: { w: 6, h: 3 }
}

function fixedDimensionProps(props?: object | null): Record<string, unknown> {
  return props && typeof props === 'object' ? (props as Record<string, unknown>) : {}
}

export function formElementFixedHeight(
  kind: FormElementKind,
  props?: object | null
): number | null {
  const record = fixedDimensionProps(props)
  if (kind === 'input' || kind === 'dropdown' || kind === 'segment' || kind === 'calendar') {
    const labelPosition = String(record.labelPosition ?? 'top')
    return labelPosition === 'left' || labelPosition === 'right'
      ? FORM_FIELD_ROW_FIXED_HEIGHT
      : FORM_FIELD_STACK_FIXED_HEIGHT
  }
  if (kind === 'separator') {
    return String(record.orientation ?? 'horizontal') === 'vertical'
      ? null
      : FORM_SEPARATOR_FIXED_THICKNESS
  }
  return null
}

export function formElementFixedWidth(kind: FormElementKind, props?: object | null): number | null {
  if (kind !== 'separator') return null
  const record = fixedDimensionProps(props)
  return String(record.orientation ?? 'horizontal') === 'vertical'
    ? FORM_SEPARATOR_FIXED_THICKNESS
    : null
}

export function formElementMinSize(
  element: Pick<FormElement, 'kind'> & { props?: FormElement['props'] }
): FormElementSize {
  if (element.kind === 'separator') {
    const orientation = (element.props as FormSeparatorProps | undefined)?.orientation
    return orientation === 'vertical' ? { w: 1, h: 4 } : { w: 4, h: 1 }
  }
  return FORM_ELEMENT_MIN_SIZE[element.kind]
}

export const FORM_ELEMENT_NAMES: Record<FormElementKind, string> = {
  label: 'Label',
  input: 'Input',
  textarea: 'Text area',
  checkbox: 'Checkbox',
  dropdown: 'Dropdown',
  segment: 'Segment buttons',
  calendar: 'Calendar',
  separator: 'Separator',
  frame: 'Frame',
  button: 'Button'
}

export function createEmptyFormLayout(): FormLayout {
  return {
    version: FORM_LAYOUT_VERSION,
    page: { width: FORM_DEFAULT_PAGE_WIDTH, height: FORM_DEFAULT_PAGE_HEIGHT },
    elements: []
  }
}

export function defaultLabelProps(): FormLabelProps {
  return {
    text: 'Label',
    column: null,
    rotation: 0,
    size: 'normal',
    bold: false,
    italic: false,
    underline: false,
    align: 'left'
  }
}

export function defaultInputProps(): FormInputProps {
  return {
    column: null,
    label: '',
    labelPosition: 'top',
    align: 'left',
    placeholder: ''
  }
}

export function defaultTextareaProps(): FormTextareaProps {
  return {
    column: null,
    label: '',
    labelPosition: 'top',
    align: 'left',
    placeholder: ''
  }
}

export function defaultCheckboxProps(): FormCheckboxProps {
  return {
    column: null,
    label: '',
    labelPosition: 'left',
    align: 'left',
    style: 'checkbox'
  }
}

export function defaultOptionSource(): FormOptionSource {
  return { kind: 'static', options: [], sql: '', params: [] }
}

export function defaultOptionProps(): FormOptionProps {
  return {
    column: null,
    label: '',
    labelPosition: 'top',
    align: 'left',
    options: defaultOptionSource()
  }
}

export function defaultCalendarProps(): FormCalendarProps {
  return {
    column: null,
    label: '',
    labelPosition: 'top',
    align: 'left'
  }
}

export function defaultSeparatorProps(): FormSeparatorProps {
  return { orientation: 'horizontal' }
}

export function defaultFrameProps(): FormFrameProps {
  return { label: '', fill: 'slate-light', border: 'slate-dark' }
}

export function defaultButtonProps(): FormButtonProps {
  return { action: 'next', text: buttonDefaultText('next') }
}

export function createFormElement(
  kind: FormElementKind,
  x: number,
  y: number,
  id: string
): FormElement {
  const size = FORM_ELEMENT_DEFAULT_SIZE[kind]
  const base = { id, x: Math.max(0, Math.trunc(x)), y: Math.max(0, Math.trunc(y)), ...size }
  if (kind === 'label') return { ...base, kind, props: defaultLabelProps() }
  if (kind === 'input') return { ...base, kind, props: defaultInputProps() }
  if (kind === 'textarea') return { ...base, kind, props: defaultTextareaProps() }
  if (kind === 'checkbox') return { ...base, kind, props: defaultCheckboxProps() }
  if (kind === 'dropdown') return { ...base, kind, props: defaultOptionProps() }
  if (kind === 'segment') return { ...base, kind, props: defaultOptionProps() }
  if (kind === 'calendar') return { ...base, kind, props: defaultCalendarProps() }
  if (kind === 'separator') return { ...base, kind, props: defaultSeparatorProps() }
  if (kind === 'frame') {
    return { ...base, kind, props: defaultFrameProps(), children: [] }
  }
  return { ...base, kind, props: defaultButtonProps() }
}

export interface FormElementLocation {
  element: FormElement
  parent: FormFrameElement | null
  parentId: string | null
  index: number
  absoluteX: number
  absoluteY: number
}

export function formElementLocations(layout: FormLayout): FormElementLocation[] {
  const out: FormElementLocation[] = []
  function addElements(
    elements: FormElement[],
    parent: FormFrameElement | null,
    offsetX: number,
    offsetY: number
  ): void {
    elements.forEach((element, index) => {
      const absoluteX = offsetX + element.x
      const absoluteY = offsetY + element.y
      out.push({
        element,
        parent,
        parentId: parent?.id ?? null,
        index,
        absoluteX,
        absoluteY
      })
      if (element.kind === 'frame') {
        addElements(element.children, element, absoluteX, absoluteY)
      }
    })
  }
  addElements(layout.elements, null, 0, 0)
  return out
}

export function allFormElements(layout: FormLayout): FormElement[] {
  return formElementLocations(layout).map((location) => location.element)
}

export function findFormElementLocation(
  layout: FormLayout,
  elementId: string
): FormElementLocation | null {
  return formElementLocations(layout).find((location) => location.element.id === elementId) ?? null
}

export function updateFormElement(
  layout: FormLayout,
  elementId: string,
  updater: (element: FormElement) => FormElement
): FormLayout {
  let changed = false
  function updateChildren(children: FormContainedElement[]): FormContainedElement[] {
    let listChanged = false
    const next = children.map((element) => {
      if (element.id !== elementId) return element
      const updated = updater(element)
      if (updated === element) return element
      listChanged = true
      changed = true
      return updated as FormContainedElement
    })
    return listChanged ? next : children
  }
  const elements = layout.elements.map((element) => {
    if (element.id === elementId) {
      const updated = updater(element)
      if (updated === element) return element
      changed = true
      return updated
    }
    if (element.kind === 'frame' && element.children.length > 0) {
      const children = updateChildren(element.children)
      if (children !== element.children) return { ...element, children }
    }
    return element
  })
  return changed ? { ...layout, elements } : layout
}

export function removeFormElement(
  layout: FormLayout,
  elementId: string
): { layout: FormLayout; removed: FormElement | null } {
  let removed: FormElement | null = null
  const elements: FormElement[] = []
  for (const element of layout.elements) {
    if (element.id === elementId) {
      removed = element
      continue
    }
    if (element.kind === 'frame' && element.children.length > 0 && !removed) {
      const children = element.children.filter((child) => {
        if (child.id === elementId) {
          removed = child
          return false
        }
        return true
      })
      elements.push(children === element.children ? element : { ...element, children })
      continue
    }
    elements.push(element)
  }
  if (!removed) return { layout, removed: null }
  return { layout: { ...layout, elements }, removed }
}

function replaceFormElementList(
  layout: FormLayout,
  parentId: string | null,
  nextList: FormElement[]
): FormLayout {
  if (parentId === null) return { ...layout, elements: nextList }
  return updateFormElement(layout, parentId, (element) =>
    element.kind === 'frame'
      ? { ...element, children: nextList as FormContainedElement[] }
      : element
  )
}

export function insertFormElement(
  layout: FormLayout,
  parentId: string | null,
  element: FormElement,
  index?: number
): FormLayout {
  if (parentId !== null) {
    if (element.kind === 'frame') return layout
    const parentLocation = findFormElementLocation(layout, parentId)
    if (!parentLocation || parentLocation.element.kind !== 'frame') return layout
    const children = [...parentLocation.element.children]
    const at = Math.max(0, Math.min(index ?? children.length, children.length))
    children.splice(at, 0, element as FormContainedElement)
    return updateFormElement(layout, parentId, (current) =>
      current.kind === 'frame' ? { ...current, children } : current
    )
  }
  const elements = [...layout.elements]
  const at = Math.max(0, Math.min(index ?? elements.length, elements.length))
  elements.splice(at, 0, element)
  return { ...layout, elements }
}

export function moveFormElement(
  layout: FormLayout,
  elementId: string,
  parentId: string | null,
  index?: number
): FormLayout {
  const location = findFormElementLocation(layout, elementId)
  if (!location) return layout
  if (location.element.kind === 'frame' && parentId !== null) return layout
  if (parentId === elementId) return layout
  if (parentId !== null) {
    const parentLocation = findFormElementLocation(layout, parentId)
    if (!parentLocation || parentLocation.element.kind !== 'frame') return layout
  }
  const removed = removeFormElement(layout, elementId)
  if (!removed.removed) return layout
  return insertFormElement(removed.layout, parentId, removed.removed, index)
}

export function reorderFormElement(
  layout: FormLayout,
  elementId: string,
  move: 'front' | 'forward' | 'backward' | 'back'
): FormLayout {
  const location = findFormElementLocation(layout, elementId)
  if (!location) return layout
  const siblings: FormElement[] = location.parent ? location.parent.children : layout.elements
  const index = location.index
  const last = siblings.length - 1
  const target =
    move === 'front'
      ? last
      : move === 'back'
        ? 0
        : move === 'forward'
          ? Math.min(last, index + 1)
          : Math.max(0, index - 1)
  if (target === index) return layout
  const reordered = [...siblings]
  const [item] = reordered.splice(index, 1)
  reordered.splice(target, 0, item)
  return replaceFormElementList(layout, location.parentId, reordered)
}

function formParentBounds(
  layout: FormLayout,
  parentId: string | null
): { x: number; y: number; w: number; h: number } | null {
  if (parentId === null) {
    return { x: 0, y: 0, w: layout.page.width, h: layout.page.height }
  }
  const parentLocation = findFormElementLocation(layout, parentId)
  if (!parentLocation || parentLocation.element.kind !== 'frame') return null
  return {
    x: parentLocation.absoluteX,
    y: parentLocation.absoluteY,
    w: parentLocation.element.w,
    h: parentLocation.element.h
  }
}

function clampFormElementPosition(
  bounds: { w: number; h: number },
  element: FormElement,
  x: number,
  y: number
): { x: number; y: number } {
  return {
    x: Math.max(0, Math.min(Math.round(x), Math.max(0, bounds.w - element.w))),
    y: Math.max(0, Math.min(Math.round(y), Math.max(0, bounds.h - element.h)))
  }
}

export function setFormElementPosition(
  layout: FormLayout,
  elementId: string,
  parentId: string | null,
  x: number,
  y: number
): FormLayout {
  const location = findFormElementLocation(layout, elementId)
  if (!location) return layout
  if (location.element.kind === 'frame' && parentId !== null) return layout
  if (parentId === elementId) return layout
  const bounds = formParentBounds(layout, parentId)
  if (!bounds) return layout
  const next = clampFormElementPosition(bounds, location.element, x, y)
  if (location.parentId === parentId) {
    if (next.x === location.element.x && next.y === location.element.y) return layout
    return updateFormElement(layout, elementId, (element) => ({
      ...element,
      x: next.x,
      y: next.y
    }))
  }
  const moved: FormElement = { ...location.element, x: next.x, y: next.y }
  const removed = removeFormElement(layout, elementId)
  if (!removed.removed) return layout
  return insertFormElement(removed.layout, parentId, moved)
}

export function reparentFormElement(
  layout: FormLayout,
  elementId: string,
  parentId: string | null
): FormLayout {
  const location = findFormElementLocation(layout, elementId)
  if (!location) return layout
  if (location.parentId === parentId) return layout
  if (location.element.kind === 'frame' && parentId !== null) return layout
  const bounds = formParentBounds(layout, parentId)
  if (!bounds) return layout
  return setFormElementPosition(
    layout,
    elementId,
    parentId,
    location.absoluteX - bounds.x,
    location.absoluteY - bounds.y
  )
}

export function reorderFormElementRelative(
  layout: FormLayout,
  dragId: string,
  targetId: string,
  before: boolean
): FormLayout {
  if (dragId === targetId) return layout
  const dragLocation = findFormElementLocation(layout, dragId)
  const targetLocation = findFormElementLocation(layout, targetId)
  if (!dragLocation || !targetLocation) return layout
  if (dragLocation.element.kind === 'frame' && targetLocation.parentId !== null) return layout
  const bounds = formParentBounds(layout, targetLocation.parentId)
  if (!bounds) return layout
  let moved = dragLocation.element
  if (dragLocation.parentId !== targetLocation.parentId) {
    const next = clampFormElementPosition(
      bounds,
      dragLocation.element,
      dragLocation.absoluteX - bounds.x,
      dragLocation.absoluteY - bounds.y
    )
    moved = { ...dragLocation.element, x: next.x, y: next.y }
  }
  const removed = removeFormElement(layout, dragId)
  if (!removed.removed) return layout
  const targetAfterRemoval = findFormElementLocation(removed.layout, targetId)
  if (!targetAfterRemoval) return layout
  const insertIndex = before ? targetAfterRemoval.index : targetAfterRemoval.index + 1
  return insertFormElement(removed.layout, targetAfterRemoval.parentId, moved, insertIndex)
}

function clearDuplicatedEditable(
  element: FormElement,
  id: string,
  x: number,
  y: number,
  nextChildId: () => string
): FormElement {
  if (isEditableElement(element)) {
    return {
      ...element,
      id,
      x,
      y,
      props: {
        ...element.props,
        column: null,
        label: element.props.label === element.props.column ? '' : element.props.label
      }
    } as FormElement
  }
  if (element.kind === 'frame') {
    return {
      ...element,
      id,
      x,
      y,
      children: element.children.map((child) => {
        const childId = nextChildId()
        if (isEditableElement(child)) {
          return {
            ...child,
            id: childId,
            props: {
              ...child.props,
              column: null,
              label: child.props.label === child.props.column ? '' : child.props.label
            }
          } as FormContainedElement
        }
        return { ...child, id: childId }
      })
    }
  }
  return { ...element, id, x, y }
}

/**
 * Copies an element one cell down/right within its parent (clamped to bounds).
 * Editable controls never keep their column binding; a label that only repeated
 * the old column name is cleared so the duplicate does not look pre-bound.
 * Duplicating a frame duplicates its children with fresh ids.
 */
export function duplicateFormElement(
  layout: FormLayout,
  elementId: string,
  newId: string,
  newChildId?: () => string
): { layout: FormLayout; element: FormElement } | null {
  const location = findFormElementLocation(layout, elementId)
  if (!location) return null
  const source = JSON.parse(JSON.stringify(location.element)) as FormElement
  const boundsWidth = location.parent ? location.parent.w : layout.page.width
  const boundsHeight = location.parent ? location.parent.h : layout.page.height
  const x = Math.max(0, Math.min(source.x + 1, boundsWidth - source.w))
  const y = Math.max(0, Math.min(source.y + 1, boundsHeight - source.h))
  const usedIds = new Set(allFormElements(layout).map((element) => element.id))
  usedIds.add(newId)
  let fallbackIndex = 2
  const nextChildId = (): string => {
    if (newChildId) {
      let candidate = newChildId()
      while (usedIds.has(candidate)) candidate = newChildId()
      usedIds.add(candidate)
      return candidate
    }
    let candidate = `${newId}-${fallbackIndex++}`
    while (usedIds.has(candidate)) candidate = `${newId}-${fallbackIndex++}`
    usedIds.add(candidate)
    return candidate
  }
  const element = clearDuplicatedEditable(source, newId, x, y, nextChildId)
  return {
    layout: insertFormElement(layout, location.parentId, element),
    element
  }
}

export function isRequiredColumn(column: DatabaseColumn): boolean {
  const hasDefault =
    typeof column.defaultValue === 'string' &&
    column.defaultValue.trim() !== '' &&
    column.defaultValue.trim().toUpperCase() !== 'NULL'
  return column.notNull && !column.autoIncrement && !hasDefault
}

export function controlSupportsColumn(
  kind: FormBindingControlKind,
  column: DatabaseColumn
): boolean {
  if (column.autoIncrement) return false
  const type = column.logicalType
  if (kind === 'input') {
    return type === 'text' || type === 'integer' || type === 'real' || type === 'numeric'
  }
  if (kind === 'textarea') return type === 'longtext'
  if (kind === 'checkbox') return type === 'boolean'
  if (kind === 'dropdown' || kind === 'segment') {
    return (
      type === 'text' ||
      type === 'longtext' ||
      type === 'integer' ||
      type === 'real' ||
      type === 'numeric' ||
      type === 'boolean'
    )
  }
  if (kind === 'calendar') return type === 'date' || type === 'datetime'
  return false
}

export function inputSupportsColumn(column: DatabaseColumn): boolean {
  return controlSupportsColumn('input', column)
}

export function labelSupportsColumn(column: DatabaseColumn): boolean {
  return column.logicalType !== 'blob'
}

export function isEditableElement(element: FormElement): element is FormBindingElement {
  return (FORM_BINDING_CONTROL_KINDS as readonly string[]).includes(element.kind)
}

export function isOptionElement(element: FormElement): element is FormOptionElement {
  return element.kind === 'dropdown' || element.kind === 'segment'
}

export function elementBoundColumn(element: FormElement): string | null {
  if (element.kind === 'label') return element.props.column
  if (isEditableElement(element)) return element.props.column
  return null
}

export function elementDisplayName(element: FormElement): string {
  if (element.kind === 'label') {
    if (element.props.column) return `Label · ${element.props.column}`
    return element.props.text.trim() || 'Label'
  }
  if (isEditableElement(element)) {
    const name = element.props.label.trim() || element.props.column
    return name
      ? `${FORM_ELEMENT_NAMES[element.kind]} · ${name}`
      : `${FORM_ELEMENT_NAMES[element.kind]} (unbound)`
  }
  if (element.kind === 'separator') {
    return element.props.orientation === 'vertical' ? 'Separator (vertical)' : 'Separator'
  }
  if (element.kind === 'frame') {
    return element.props.label.trim() ? `Frame · ${element.props.label.trim()}` : 'Frame'
  }
  return element.props.text.trim() || buttonDefaultText(element.props.action)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function normalizeText(value: unknown, max = 500): string {
  return String(value ?? '').slice(0, max)
}

function normalizeCell(value: unknown, label: string): number {
  const n = Number(value)
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    throw new Error(`${label} must be a whole number of cells.`)
  }
  return n
}

function normalizePaletteColor(value: unknown, fallback: FormPaletteColor): FormPaletteColor {
  return isFormPaletteColor(value) ? value : fallback
}

export function applyLabelRotation(
  element: FormLabelElement,
  rotation: FormLabelRotation,
  page: FormPage
): FormLabelElement {
  if (element.props.rotation === rotation) return element
  const wasQuarter = element.props.rotation === 90 || element.props.rotation === 270
  const isQuarter = rotation === 90 || rotation === 270
  let { x, y, w, h } = element
  if (wasQuarter !== isQuarter) {
    const centerX = x + w / 2
    const centerY = y + h / 2
    const nextW = h
    const nextH = w
    const maxX = Math.max(0, page.width - nextW)
    const maxY = Math.max(0, page.height - nextH)
    x = Math.min(maxX, Math.max(0, Math.round(centerX - nextW / 2)))
    y = Math.min(maxY, Math.max(0, Math.round(centerY - nextH / 2)))
    w = nextW
    h = nextH
  }
  return { ...element, x, y, w, h, props: { ...element.props, rotation } }
}

export function applySeparatorOrientation(
  element: FormSeparatorElement,
  orientation: FormSeparatorOrientation,
  page: FormPage
): FormSeparatorElement {
  if (element.props.orientation === orientation) return element
  const length = element.props.orientation === 'horizontal' ? element.w : element.h
  const centerX = element.x + element.w / 2
  const centerY = element.y + element.h / 2
  const nextW = orientation === 'horizontal' ? length : FORM_SEPARATOR_FIXED_THICKNESS
  const nextH = orientation === 'vertical' ? length : FORM_SEPARATOR_FIXED_THICKNESS
  const maxX = Math.max(0, page.width - nextW)
  const maxY = Math.max(0, page.height - nextH)
  const x = Math.min(maxX, Math.max(0, Math.round(centerX - nextW / 2)))
  const y = Math.min(maxY, Math.max(0, Math.round(centerY - nextH / 2)))
  return {
    ...element,
    x,
    y,
    w: nextW,
    h: nextH,
    props: { ...element.props, orientation }
  }
}

export function applyFieldLabelPosition<T extends FormBindingElement>(
  element: T,
  labelPosition: FormLabelPosition,
  page: FormPage
): T {
  if (element.props.labelPosition === labelPosition) return element
  const props = { ...element.props, labelPosition }
  const h = formElementFixedHeight(element.kind, props) ?? element.h
  const maxY = Math.max(0, page.height - h)
  const y = Math.min(maxY, Math.max(0, element.y))
  return { ...element, y, h, props } as T
}

function normalizeLabelProps(raw: unknown): FormLabelProps {
  const props = asRecord(raw) ?? {}
  const rotation = Number(props.rotation)
  const size = String(props.size ?? 'normal')
  const align = String(props.align ?? 'left')
  return {
    text: normalizeText(props.text, 240),
    column: typeof props.column === 'string' && props.column.trim() ? props.column.trim() : null,
    rotation: rotation === 90 || rotation === 180 || rotation === 270 ? rotation : 0,
    size: size === 'h1' || size === 'h2' || size === 'h3' ? size : 'normal',
    bold: !!props.bold,
    italic: !!props.italic,
    underline: !!props.underline,
    align: align === 'center' || align === 'right' ? align : 'left'
  }
}

function normalizeFieldBase(raw: unknown): FormFieldPropsBase {
  const props = asRecord(raw) ?? {}
  const labelPosition = String(props.labelPosition ?? 'top')
  const align = String(props.align ?? 'left')
  return {
    column: typeof props.column === 'string' && props.column.trim() ? props.column.trim() : null,
    label: normalizeText(props.label, 120),
    labelPosition:
      labelPosition === 'left' || labelPosition === 'right' || labelPosition === 'bottom'
        ? labelPosition
        : 'top',
    align: align === 'center' || align === 'right' ? align : 'left'
  }
}

function normalizeInputProps(raw: unknown): FormInputProps {
  const props = asRecord(raw) ?? {}
  return {
    ...normalizeFieldBase(raw),
    placeholder: normalizeText(props.placeholder, 120)
  }
}

function normalizeTextareaProps(raw: unknown): FormTextareaProps {
  const props = asRecord(raw) ?? {}
  return {
    ...normalizeFieldBase(raw),
    placeholder: normalizeText(props.placeholder, 120)
  }
}

function normalizeCheckboxProps(raw: unknown): FormCheckboxProps {
  const props = asRecord(raw) ?? {}
  return {
    ...normalizeFieldBase(raw),
    style: String(props.style ?? 'checkbox') === 'switch' ? 'switch' : 'checkbox'
  }
}

function normalizeStaticOptions(raw: unknown): FormStaticOption[] {
  if (!Array.isArray(raw)) return []
  const out: FormStaticOption[] = []
  for (const item of raw.slice(0, 300)) {
    const record = asRecord(item)
    if (!record) continue
    out.push({
      value: normalizeText(record.value, 500),
      label: normalizeText(record.label, 240)
    })
  }
  return out
}

function normalizeRawParams(raw: unknown): FormOptionParam[] {
  if (!Array.isArray(raw)) return []
  const out: FormOptionParam[] = []
  for (const item of raw.slice(0, 100)) {
    const record = asRecord(item)
    if (!record) continue
    const name = normalizeText(record.name, 120).trim()
    if (!name) continue
    const column =
      typeof record.column === 'string' && record.column.trim() ? record.column.trim() : null
    out.push({ name, column })
  }
  return out
}

function normalizeOptionSource(raw: unknown): FormOptionSource {
  const props = asRecord(raw) ?? {}
  const kindRaw = String(props.kind ?? 'static')
  const kind: FormOptionSourceKind = kindRaw === 'yesNo' || kindRaw === 'sql' ? kindRaw : 'static'
  const sql = normalizeText(props.sql, 4000)
  const rawParams = normalizeRawParams(props.params)
  return {
    kind,
    options: normalizeStaticOptions(props.options),
    sql,
    params: kind === 'sql' ? reconcileSqlParams(sql, rawParams) : []
  }
}

function normalizeOptionProps(raw: unknown): FormOptionProps {
  const props = asRecord(raw) ?? {}
  return {
    ...normalizeFieldBase(raw),
    options: normalizeOptionSource(props.options)
  }
}

function normalizeButtonProps(raw: unknown): FormButtonProps {
  const props = asRecord(raw) ?? {}
  const action = String(props.action ?? 'next')
  const found = FORM_BUTTON_ACTIONS.find((item) => item.id === action)
  const normalizedAction = (found?.id ?? 'next') as FormButtonAction
  return {
    action: normalizedAction,
    text: normalizeText(props.text, 60) || buttonDefaultText(normalizedAction)
  }
}

function normalizeSeparatorProps(raw: unknown): FormSeparatorProps {
  const props = asRecord(raw) ?? {}
  return {
    orientation:
      String(props.orientation ?? 'horizontal') === 'vertical' ? 'vertical' : 'horizontal'
  }
}

function normalizeFrameProps(raw: unknown): FormFrameProps {
  const props = asRecord(raw) ?? {}
  return {
    label: normalizeText(props.label, 120),
    fill: normalizePaletteColor(props.fill, 'slate-light'),
    border: normalizePaletteColor(props.border, 'slate-dark')
  }
}

function normalizeFormElement(
  rawElement: unknown,
  seen: Set<string>,
  allowContainer: boolean
): FormElement {
  const element = asRecord(rawElement)
  if (!element) throw new Error('Form element is invalid.')
  const id = normalizeText(element.id, 120).trim()
  if (!id) throw new Error('Form element id is required.')
  if (seen.has(id)) throw new Error(`Duplicate form element id: ${id}`)
  seen.add(id)
  const kind = String(element.kind ?? '')
  const rawProps = asRecord(element.props) ?? {}
  const fixedHeight = isFormElementKind(kind) ? formElementFixedHeight(kind, rawProps) : null
  const fixedWidth = isFormElementKind(kind) ? formElementFixedWidth(kind, rawProps) : null
  const rawWidth = normalizeCell(element.w, 'Element width')
  const rawHeight = normalizeCell(element.h, 'Element height')
  const geometry = {
    id,
    x: normalizeCell(element.x, 'Element X'),
    y: normalizeCell(element.y, 'Element Y'),
    w: fixedWidth ?? rawWidth,
    h: fixedHeight ?? rawHeight
  }
  if (geometry.w < 1 || geometry.h < 1) throw new Error('Element size must be positive.')
  if (kind === 'label') {
    return { ...geometry, kind: 'label', props: normalizeLabelProps(element.props) }
  }
  if (kind === 'input') {
    return { ...geometry, kind: 'input', props: normalizeInputProps(element.props) }
  }
  if (kind === 'textarea') {
    return { ...geometry, kind: 'textarea', props: normalizeTextareaProps(element.props) }
  }
  if (kind === 'checkbox') {
    return { ...geometry, kind: 'checkbox', props: normalizeCheckboxProps(element.props) }
  }
  if (kind === 'dropdown') {
    return { ...geometry, kind: 'dropdown', props: normalizeOptionProps(element.props) }
  }
  if (kind === 'segment') {
    return { ...geometry, kind: 'segment', props: normalizeOptionProps(element.props) }
  }
  if (kind === 'calendar') {
    return {
      ...geometry,
      kind: 'calendar',
      props: normalizeFieldBase(element.props) as FormCalendarProps
    }
  }
  if (kind === 'separator') {
    return { ...geometry, kind: 'separator', props: normalizeSeparatorProps(element.props) }
  }
  if (kind === 'frame') {
    if (!allowContainer) throw new Error('Frames cannot be nested.')
    if (element.children !== undefined && !Array.isArray(element.children)) {
      throw new Error('Form frame children must be a list.')
    }
    const rawChildren = Array.isArray(element.children) ? element.children : []
    const children = rawChildren.map((rawChild) => {
      const child = normalizeFormElement(rawChild, seen, false)
      if (child.kind === 'frame') throw new Error('Frames cannot be nested.')
      return child as FormContainedElement
    })
    return {
      ...geometry,
      kind: 'frame',
      props: normalizeFrameProps(element.props),
      children
    }
  }
  if (kind === 'button') {
    return { ...geometry, kind: 'button', props: normalizeButtonProps(element.props) }
  }
  throw new Error(`Unsupported form element: ${kind || '(empty)'}`)
}

export function normalizeFormLayout(raw: unknown): FormLayout {
  const record = asRecord(raw)
  if (!record) throw new Error('Form layout is missing or invalid.')
  if (record.version !== FORM_LAYOUT_VERSION) {
    throw new Error('Unsupported form layout version.')
  }
  const pageRecord = asRecord(record.page)
  if (!pageRecord) throw new Error('Form page settings are missing.')
  const page = {
    width: normalizeCell(pageRecord.width, 'Page width'),
    height: normalizeCell(pageRecord.height, 'Page height')
  }
  if (page.width < FORM_MIN_PAGE_CELLS || page.height < FORM_MIN_PAGE_CELLS) {
    throw new Error(`Form page must be at least ${FORM_MIN_PAGE_CELLS} cells in each direction.`)
  }
  if (!Array.isArray(record.elements)) throw new Error('Form elements must be a list.')
  const seen = new Set<string>()
  const elements = record.elements.map((rawElement) => normalizeFormElement(rawElement, seen, true))
  return { version: FORM_LAYOUT_VERSION, page, elements }
}

function isFormElementKind(value: string): value is FormElementKind {
  return value in FORM_ELEMENT_NAMES
}

export function serializeFormLayout(layout: FormLayout): string {
  return JSON.stringify(layout)
}

export function parseStoredFormLayout(raw: unknown): FormLayout | null {
  try {
    const parsed = JSON.parse(String(raw ?? '')) as unknown
    return normalizeFormLayout(parsed)
  } catch {
    return null
  }
}

function skipSqlQuoted(sql: string, start: number): number {
  const open = sql[start]
  if (open === '[') {
    let i = start + 1
    while (i < sql.length) {
      if (sql[i] === ']') {
        if (sql[i + 1] === ']') {
          i += 2
          continue
        }
        return i + 1
      }
      i++
    }
    return i
  }
  let i = start + 1
  while (i < sql.length) {
    if (sql[i] === open) {
      if (sql[i + 1] === open) {
        i += 2
        continue
      }
      return i + 1
    }
    i++
  }
  return i
}

export interface ParsedSqlPlaceholders {
  names: string[]
  hasUnsupported: boolean
}

export function parseSqlPlaceholders(sql: string): ParsedSqlPlaceholders {
  const names: string[] = []
  let hasUnsupported = false
  const addName = (name: string): void => {
    if (!names.includes(name)) names.push(name)
  }
  let i = 0
  while (i < sql.length) {
    const ch = sql[i]
    if (ch === "'" || ch === '"' || ch === '`' || ch === '[') {
      i = skipSqlQuoted(sql, i)
      continue
    }
    if (ch === '-' && sql[i + 1] === '-') {
      i += 2
      while (i < sql.length && sql[i] !== '\n') i++
      continue
    }
    if (ch === '/' && sql[i + 1] === '*') {
      i += 2
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i++
      i = Math.min(sql.length, i + 2)
      continue
    }
    if (ch === ':') {
      if (sql[i + 1] === ':') {
        i += 2
        continue
      }
      const next = sql[i + 1] ?? ''
      if (/[A-Za-z_]/.test(next)) {
        let j = i + 1
        while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) j++
        addName(sql.slice(i + 1, j))
        i = j
        continue
      }
      if (/[0-9]/.test(next)) {
        hasUnsupported = true
        let j = i + 1
        while (j < sql.length && /[0-9]/.test(sql[j])) j++
        i = j
        continue
      }
      i++
      continue
    }
    if (ch === '?') {
      hasUnsupported = true
      i++
      continue
    }
    if ((ch === '@' || ch === '$') && /[A-Za-z_]/.test(sql[i + 1] ?? '')) {
      hasUnsupported = true
      let j = i + 1
      while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) j++
      i = j
      continue
    }
    i++
  }
  return { names, hasUnsupported }
}

export function reconcileSqlParams(sql: string, existing: FormOptionParam[]): FormOptionParam[] {
  const { names } = parseSqlPlaceholders(sql)
  const byName = new Map(existing.map((param) => [param.name, param.column]))
  return names.map((name) => ({ name, column: byName.get(name) ?? null }))
}

export function sqlPlaceholderNameForColumn(columnName: string, existingNames: string[]): string {
  let base = String(columnName ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
  if (!base) base = 'param'
  if (!/^[A-Za-z_]/.test(base)) base = `p_${base}`
  base = base.slice(0, 48)
  const taken = new Set(existingNames.map((name) => name.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  let counter = 2
  while (taken.has(`${base}_${counter}`.toLowerCase())) counter++
  return `${base}_${counter}`
}

export function parseFormOptionValue(
  column: Pick<DatabaseColumn, 'logicalType'>,
  raw: string
): { ok: true; value: string | number } | { ok: false } {
  if (column.logicalType === 'boolean') {
    const parsed = parseBooleanFilterInput(raw)
    return parsed === null ? { ok: false } : { ok: true, value: parsed }
  }
  if (column.logicalType === 'integer') {
    const text = raw.trim()
    if (!/^[+-]?\d+$/.test(text)) return { ok: false }
    const value = Number(text)
    return Number.isSafeInteger(value) ? { ok: true, value } : { ok: false }
  }
  if (column.logicalType === 'real' || column.logicalType === 'numeric') {
    const text = raw.trim()
    if (!text || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) {
      return { ok: false }
    }
    const value = Number(text)
    return Number.isFinite(value) ? { ok: true, value } : { ok: false }
  }
  if (column.logicalType === 'blob') return { ok: false }
  return { ok: true, value: raw }
}

export function formOptionKey(value: string | number | null): string {
  return value === null ? '' : String(value)
}

export function formSqlParamFromValue(
  column: DatabaseColumn | null | undefined,
  raw: string
): DatabaseSqlParam {
  if (raw === '') return null
  if (!column) return raw
  if (column.logicalType === 'boolean') return parseBooleanFilterInput(raw)
  if (column.logicalType === 'integer') {
    const text = raw.trim()
    if (/^[+-]?\d+$/.test(text)) {
      const value = Number(text)
      if (Number.isSafeInteger(value)) return value
    }
    return raw
  }
  if (column.logicalType === 'real' || column.logicalType === 'numeric') {
    const text = raw.trim()
    const value = Number(text)
    if (text && Number.isFinite(value)) return value
    return raw
  }
  return raw
}

function nullRuntimeOption(): FormRuntimeOption {
  return { key: '', value: null, label: 'None', isNull: true }
}

function dedupeRuntimeOptions(options: FormRuntimeOption[]): FormRuntimeOption[] {
  const seen = new Set<string>()
  const out: FormRuntimeOption[] = []
  for (const option of options) {
    if (seen.has(option.key)) continue
    seen.add(option.key)
    out.push(option)
  }
  return out
}

export function formStaticOptionsForColumn(
  column: DatabaseColumn,
  source: FormOptionSource
): FormRuntimeOption[] {
  if (source.kind === 'yesNo') {
    if (column.logicalType !== 'boolean') return []
    const list: FormRuntimeOption[] = [
      { key: '1', value: 1, label: 'Yes', isNull: false },
      { key: '0', value: 0, label: 'No', isNull: false }
    ]
    return column.notNull ? list : [nullRuntimeOption(), ...list]
  }
  if (source.kind === 'static') {
    const list: FormRuntimeOption[] = []
    for (const option of source.options) {
      if (!option.value) continue
      const parsed = parseFormOptionValue(column, option.value)
      if (!parsed.ok) continue
      const key = formOptionKey(parsed.value)
      if (list.some((item) => item.key === key)) continue
      list.push({
        key,
        value: parsed.value,
        label: option.label.trim() || option.value,
        isNull: false
      })
    }
    if (!column.notNull && !list.some((item) => item.key === '')) {
      return [nullRuntimeOption(), ...list]
    }
    return list
  }
  return []
}

export function formSqlOptionsForColumn(
  column: DatabaseColumn,
  options: FormRuntimeOption[]
): FormRuntimeOption[] {
  const list: FormRuntimeOption[] = []
  for (const option of options) {
    if (option.isNull && column.notNull) continue
    list.push(option.isNull ? { ...option, label: option.label.trim() || 'None' } : option)
  }
  const deduped = dedupeRuntimeOptions(list)
  if (!column.notNull && !deduped.some((item) => item.isNull)) {
    return [nullRuntimeOption(), ...deduped]
  }
  return deduped
}

export function runtimeOptionsFromQueryResult(
  result: DatabaseFormOptionQueryResult
): FormRuntimeOption[] {
  return result.rows.map((row) => {
    const labelCell = row[0]
    const valueCell = result.columns.length >= 2 ? row[1] : row[0]
    const value: DatabaseSqlParam =
      typeof valueCell === 'string' || typeof valueCell === 'number' ? valueCell : null
    const isNull = value === null
    const label =
      labelCell === null || labelCell === undefined
        ? ''
        : typeof labelCell === 'object'
          ? '[binary]'
          : String(labelCell)
    return {
      key: formOptionKey(value),
      value,
      label: isNull && !label ? 'None' : label,
      isNull
    }
  })
}

export function withUnknownFormOption(
  options: FormRuntimeOption[],
  currentKey: string
): FormRuntimeOption[] {
  if (!currentKey || options.some((option) => option.key === currentKey)) return options
  return [
    ...options,
    {
      key: currentKey,
      value: currentKey,
      label: `${currentKey} (not in list)`,
      isNull: false,
      unknown: true
    }
  ]
}

export interface FormOptionQueryTarget {
  elementId: string
  column: string
  sql: string
  params: FormOptionParam[]
}

export function formOptionQueryTargets(layout: FormLayout): FormOptionQueryTarget[] {
  const out: FormOptionQueryTarget[] = []
  for (const element of allFormElements(layout)) {
    if (!isOptionElement(element)) continue
    if (element.props.options.kind !== 'sql') continue
    const column = element.props.column
    if (!column) continue
    out.push({
      elementId: element.id,
      column,
      sql: element.props.options.sql,
      params: element.props.options.params.map((param) => ({ ...param }))
    })
  }
  return out
}

export interface FormDependencyGraph {
  direct: Record<string, string[]>
  order: string[]
  sourcesByTarget: Record<string, string[]>
}

export function buildFormDependencyGraph(layout: FormLayout): FormDependencyGraph {
  const targets = formOptionQueryTargets(layout)
  const targetColumns = targets.map((target) => target.column)
  const direct: Record<string, string[]> = {}
  const sourcesByTarget: Record<string, string[]> = {}
  const addDirect = (source: string, target: string): void => {
    const list = direct[source] ?? (direct[source] = [])
    if (!list.includes(target)) list.push(target)
  }
  for (const target of targets) {
    const sources: string[] = []
    for (const param of target.params) {
      if (!param.column) continue
      if (!sources.includes(param.column)) sources.push(param.column)
      addDirect(param.column, target.column)
    }
    sourcesByTarget[target.column] = sources
  }
  const targetSet = new Set(targetColumns)
  const indegree: Record<string, number> = {}
  for (const column of targetColumns) indegree[column] = 0
  for (const target of targetColumns) {
    for (const source of sourcesByTarget[target] ?? []) {
      if (targetSet.has(source)) indegree[target] = (indegree[target] ?? 0) + 1
    }
  }
  const queue = targetColumns.filter((column) => indegree[column] === 0)
  const order: string[] = []
  while (queue.length > 0) {
    const column = queue.shift()!
    order.push(column)
    for (const next of direct[column] ?? []) {
      if (!targetSet.has(next)) continue
      indegree[next] = (indegree[next] ?? 0) - 1
      if (indegree[next] === 0) queue.push(next)
    }
  }
  for (const column of targetColumns) {
    if (!order.includes(column)) order.push(column)
  }
  return { direct, order, sourcesByTarget }
}

/** Focus/Tab order in Use: visual top-to-bottom, then left-to-right (page coordinates). */
export function formTabOrder(layout: FormLayout): FormElement[] {
  return formElementLocations(layout)
    .map((location, order) => ({ location, order }))
    .filter(
      ({ location }) => isEditableElement(location.element) || location.element.kind === 'button'
    )
    .sort(
      (a, b) =>
        a.location.absoluteY - b.location.absoluteY ||
        a.location.absoluteX - b.location.absoluteX ||
        a.order - b.order
    )
    .map(({ location }) => location.element)
}

export function formDownstreamTargets(graph: FormDependencyGraph, changedColumn: string): string[] {
  const reachable = new Set<string>()
  const queue = [changedColumn]
  while (queue.length > 0) {
    const column = queue.shift()!
    for (const target of graph.direct[column] ?? []) {
      if (reachable.has(target)) continue
      reachable.add(target)
      queue.push(target)
    }
  }
  return graph.order.filter((column) => reachable.has(column))
}

export function detectFormDependencyCycles(graph: FormDependencyGraph): string[][] {
  const nodes = new Set<string>()
  for (const [source, targets] of Object.entries(graph.direct)) {
    nodes.add(source)
    for (const target of targets) nodes.add(target)
  }
  const color = new Map<string, number>()
  const stack: string[] = []
  const cycles: string[][] = []
  const seenKeys = new Set<string>()
  const visit = (node: string): void => {
    color.set(node, 1)
    stack.push(node)
    for (const next of graph.direct[node] ?? []) {
      const nextColor = color.get(next) ?? 0
      if (nextColor === 0) {
        visit(next)
      } else if (nextColor === 1) {
        const startIndex = stack.indexOf(next)
        if (startIndex >= 0) {
          const cycle = [...stack.slice(startIndex), next]
          const key = [...new Set(cycle)].sort().join('\u0000')
          if (!seenKeys.has(key)) {
            seenKeys.add(key)
            cycles.push(cycle)
          }
        }
      }
    }
    stack.pop()
    color.set(node, 2)
  }
  for (const node of nodes) {
    if ((color.get(node) ?? 0) === 0) visit(node)
  }
  return cycles
}

export interface FormValidationIssue {
  severity: 'error' | 'warning'
  message: string
  elementId?: string
  column?: string
}

export interface FormValidationResult {
  issues: FormValidationIssue[]
  errors: FormValidationIssue[]
  warnings: FormValidationIssue[]
}

export function validateDatabaseForm(
  form: Pick<DatabaseForm, 'object' | 'layout'>,
  table: DatabaseObject | null
): FormValidationResult {
  const issues: FormValidationIssue[] = []
  const layout = form.layout
  const add = (issue: FormValidationIssue): void => {
    issues.push(issue)
  }

  if (!table || table.kind !== 'table') {
    add({ severity: 'error', message: `Table "${form.object}" no longer exists.` })
  } else if (!table.editable) {
    add({
      severity: 'error',
      message: `Table "${table.name}" cannot be edited because it has no usable row identity.`
    })
  }

  if (layout.page.width < FORM_MIN_PAGE_CELLS || layout.page.height < FORM_MIN_PAGE_CELLS) {
    add({
      severity: 'error',
      message: `Page must be at least ${FORM_MIN_PAGE_CELLS} cells wide and high.`
    })
  }

  const columns = table ? new Map(table.columns.map((column) => [column.name, column])) : null
  const editableByColumn = new Map<string, FormBindingElement>()
  const representedColumns = new Set<string>()
  const locations = formElementLocations(layout)
  for (const { element } of locations) {
    const bound = elementBoundColumn(element)
    if (bound) representedColumns.add(bound)
  }

  for (const { element, parent } of locations) {
    const name = elementDisplayName(element)
    const maxX = parent ? parent.w : layout.page.width
    const maxY = parent ? parent.h : layout.page.height
    if (
      element.x < 0 ||
      element.y < 0 ||
      element.w < 1 ||
      element.h < 1 ||
      element.x + element.w > maxX ||
      element.y + element.h > maxY
    ) {
      add({
        severity: 'error',
        elementId: element.id,
        message: parent
          ? `"${name}" must fit inside its frame.`
          : `"${name}" must fit inside the page.`
      })
    }
    const fixedHeight = formElementFixedHeight(element.kind, element.props)
    const fixedWidth = formElementFixedWidth(element.kind, element.props)
    const min = formElementMinSize(element)
    if ((fixedWidth === null && element.w < min.w) || (fixedHeight === null && element.h < min.h)) {
      add({
        severity: 'error',
        elementId: element.id,
        message: `"${name}" is smaller than its minimum size (${min.w} × ${min.h} cells).`
      })
    }
    if (fixedHeight !== null && element.h !== fixedHeight) {
      add({
        severity: 'error',
        elementId: element.id,
        message: `"${name}" must keep a fixed height of ${fixedHeight} cells.`
      })
    }
    if (fixedWidth !== null && element.w !== fixedWidth) {
      add({
        severity: 'error',
        elementId: element.id,
        message: `"${name}" must keep a fixed width of ${fixedWidth} cells.`
      })
    }

    if (element.kind === 'label') {
      if (element.props.column) {
        const column = columns?.get(element.props.column)
        if (columns && !column) {
          add({
            severity: 'error',
            elementId: element.id,
            column: element.props.column,
            message: `"${name}" is bound to a missing column "${element.props.column}".`
          })
        } else if (column && !labelSupportsColumn(column)) {
          add({
            severity: 'error',
            elementId: element.id,
            column: column.name,
            message: `"${name}" cannot display binary column "${column.name}".`
          })
        }
      }
    } else if (isEditableElement(element)) {
      const columnName = element.props.column
      let boundColumn: DatabaseColumn | null = null
      if (!columnName) {
        add({
          severity: 'error',
          elementId: element.id,
          message: `${FORM_ELEMENT_NAMES[element.kind]} "${name}" must be bound to a column.`
        })
      } else {
        const column = columns?.get(columnName)
        if (columns && !column) {
          add({
            severity: 'error',
            elementId: element.id,
            column: columnName,
            message: `${FORM_ELEMENT_NAMES[element.kind]} "${name}" is bound to a missing column "${columnName}".`
          })
        } else if (column && !controlSupportsColumn(element.kind, column)) {
          add({
            severity: 'error',
            elementId: element.id,
            column: column.name,
            message: `${FORM_ELEMENT_NAMES[element.kind]} "${name}" does not support ${column.type || column.logicalType} column "${column.name}".`
          })
        } else if (column) {
          boundColumn = column
          const existing = editableByColumn.get(column.name)
          if (existing) {
            add({
              severity: 'error',
              elementId: element.id,
              column: column.name,
              message: `Column "${column.name}" is edited by more than one control.`
            })
          } else {
            editableByColumn.set(column.name, element)
          }
        }
      }

      if (isOptionElement(element)) {
        validateOptionSource(element, name, boundColumn, columns, representedColumns, add)
      }
    } else if (element.kind === 'button') {
      if (!FORM_BUTTON_ACTIONS.some((action) => action.id === element.props.action)) {
        add({
          severity: 'error',
          elementId: element.id,
          message: `Button "${name}" has an unknown action.`
        })
      }
    }
  }

  if (table) {
    for (const column of table.columns) {
      if (!isRequiredColumn(column)) continue
      if (!editableByColumn.has(column.name)) {
        add({
          severity: 'error',
          column: column.name,
          message: `Required column "${column.name}" needs an editable control.`
        })
      }
    }
  }

  const allElements = locations.map((location) => location.element)
  const graph = buildFormDependencyGraph(layout)
  for (const cycle of detectFormDependencyCycles(graph)) {
    const targetColumn = cycle.find((column) =>
      allElements.some(
        (element) =>
          isOptionElement(element) &&
          element.props.column === column &&
          element.props.options.kind === 'sql'
      )
    )
    const element = targetColumn
      ? allElements.find(
          (item): item is FormOptionElement =>
            isOptionElement(item) &&
            item.props.column === targetColumn &&
            item.props.options.kind === 'sql'
        )
      : undefined
    add({
      severity: 'error',
      elementId: element?.id,
      column: targetColumn,
      message: `Dependency cycle between columns: ${cycle.join(' → ')}.`
    })
  }

  return {
    issues,
    errors: issues.filter((issue) => issue.severity === 'error'),
    warnings: issues.filter((issue) => issue.severity === 'warning')
  }
}

function validateOptionSource(
  element: FormOptionElement,
  name: string,
  column: DatabaseColumn | null,
  columns: Map<string, DatabaseColumn> | null,
  representedColumns: Set<string>,
  add: (issue: FormValidationIssue) => void
): void {
  const source = element.props.options
  if (source.kind === 'yesNo') {
    if (column && column.logicalType !== 'boolean') {
      add({
        severity: 'error',
        elementId: element.id,
        column: column.name,
        message: `Yes/No options on "${name}" need a Yes/No column.`
      })
    }
    return
  }
  if (source.kind === 'static') {
    if (source.options.length === 0) {
      add({
        severity: 'error',
        elementId: element.id,
        message: `Static options on "${name}" need at least one option.`
      })
      return
    }
    const keys = new Set<string>()
    for (const option of source.options) {
      const raw = option.value
      if (!raw) {
        add({
          severity: 'error',
          elementId: element.id,
          message: `Option "${option.label.trim() || '(unnamed)'}" on "${name}" needs a value.`
        })
        continue
      }
      if (column) {
        const parsed = parseFormOptionValue(column, raw)
        if (!parsed.ok) {
          add({
            severity: 'error',
            elementId: element.id,
            column: column.name,
            message: `Option value "${raw}" on "${name}" is not valid for ${column.type || column.logicalType} column "${column.name}".`
          })
          continue
        }
        const key = formOptionKey(parsed.value)
        if (keys.has(key)) {
          add({
            severity: 'error',
            elementId: element.id,
            message: `Option values on "${name}" must be unique (duplicate "${raw}").`
          })
          continue
        }
        keys.add(key)
      } else {
        if (keys.has(raw)) {
          add({
            severity: 'error',
            elementId: element.id,
            message: `Option values on "${name}" must be unique (duplicate "${raw}").`
          })
          continue
        }
        keys.add(raw)
      }
    }
    return
  }
  if (source.kind === 'sql') {
    if (!source.sql.trim()) {
      add({
        severity: 'error',
        elementId: element.id,
        message: `SQL options on "${name}" need a query.`
      })
      return
    }
    let statement: string
    try {
      statement = normalizeSqlStatement(source.sql)
    } catch (error) {
      add({
        severity: 'error',
        elementId: element.id,
        message: error instanceof Error ? error.message : String(error)
      })
      return
    }
    if (!isFormOptionQuerySql(statement)) {
      add({
        severity: 'error',
        elementId: element.id,
        message: `SQL options on "${name}" must be a single SELECT or WITH statement.`
      })
      return
    }
    const parsed = parseSqlPlaceholders(statement)
    if (parsed.hasUnsupported) {
      add({
        severity: 'error',
        elementId: element.id,
        message: `SQL options on "${name}" must use named placeholders like :column_name.`
      })
    }
    const paramByName = new Map(source.params.map((param) => [param.name, param.column]))
    for (const placeholder of parsed.names) {
      const sourceColumn = paramByName.get(placeholder)
      if (!sourceColumn) {
        add({
          severity: 'error',
          elementId: element.id,
          message: `Placeholder ":${placeholder}" on "${name}" needs a source column.`
        })
        continue
      }
      if (columns && !columns.has(sourceColumn)) {
        add({
          severity: 'error',
          elementId: element.id,
          message: `Placeholder ":${placeholder}" on "${name}" refers to missing column "${sourceColumn}".`
        })
        continue
      }
      if (!representedColumns.has(sourceColumn)) {
        add({
          severity: 'error',
          elementId: element.id,
          message: `Placeholder ":${placeholder}" on "${name}" must use a column that is on the form ("${sourceColumn}" is not).`
        })
      }
    }
  }
}
