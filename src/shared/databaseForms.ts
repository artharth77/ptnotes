import type { DatabaseColumn, DatabaseObject } from './database'

export const FORM_LAYOUT_VERSION = 1 as const
export const FORM_CELL_PX = 8
export const FORM_DEFAULT_PAGE_WIDTH = 100
export const FORM_DEFAULT_PAGE_HEIGHT = 120
export const FORM_MIN_PAGE_CELLS = 10

export type FormElementKind = 'label' | 'input' | 'button'

export type FormLabelSize = 'normal' | 'h1' | 'h2' | 'h3'
export type FormLabelRotation = 0 | 90 | 180 | 270
export type FormAlign = 'left' | 'center' | 'right'
export type FormLabelPosition = 'top' | 'left'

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

export interface FormInputProps {
  column: string | null
  label: string
  labelPosition: FormLabelPosition
  align: FormAlign
  placeholder: string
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

export interface FormButtonElement extends FormElementBase {
  kind: 'button'
  props: FormButtonProps
}

export type FormElement = FormLabelElement | FormInputElement | FormButtonElement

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

export interface FormElementSize {
  w: number
  h: number
}

export const FORM_ELEMENT_DEFAULT_SIZE: Record<FormElementKind, FormElementSize> = {
  label: { w: 25, h: 4 },
  input: { w: 35, h: 8 },
  button: { w: 14, h: 5 }
}

export const FORM_INPUT_FIXED_HEIGHT = FORM_ELEMENT_DEFAULT_SIZE.input.h

export const FORM_ELEMENT_MIN_SIZE: Record<FormElementKind, FormElementSize> = {
  label: { w: 2, h: 2 },
  input: { w: 12, h: FORM_INPUT_FIXED_HEIGHT },
  button: { w: 6, h: 3 }
}

export function formElementFixedHeight(kind: FormElementKind): number | null {
  return kind === 'input' ? FORM_INPUT_FIXED_HEIGHT : null
}

export const FORM_ELEMENT_NAMES: Record<FormElementKind, string> = {
  label: 'Label',
  input: 'Input',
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
  return { ...base, kind, props: defaultButtonProps() }
}

export function isRequiredColumn(column: DatabaseColumn): boolean {
  const hasDefault =
    typeof column.defaultValue === 'string' &&
    column.defaultValue.trim() !== '' &&
    column.defaultValue.trim().toUpperCase() !== 'NULL'
  return column.notNull && !column.autoIncrement && !hasDefault
}

export function inputSupportsColumn(column: DatabaseColumn): boolean {
  return (
    !column.autoIncrement &&
    (column.logicalType === 'text' ||
      column.logicalType === 'integer' ||
      column.logicalType === 'real' ||
      column.logicalType === 'numeric')
  )
}

export function labelSupportsColumn(column: DatabaseColumn): boolean {
  return column.logicalType !== 'blob'
}

export function isEditableElement(element: FormElement): element is FormInputElement {
  return element.kind === 'input'
}

export function elementBoundColumn(element: FormElement): string | null {
  if (element.kind === 'input') return element.props.column
  if (element.kind === 'label') return element.props.column
  return null
}

export function elementDisplayName(element: FormElement): string {
  if (element.kind === 'label') {
    if (element.props.column) return `Label · ${element.props.column}`
    return element.props.text.trim() || 'Label'
  }
  if (element.kind === 'input') {
    const name = element.props.label.trim() || element.props.column
    return name ? `Input · ${name}` : 'Input (unbound)'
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

function normalizeInputProps(raw: unknown): FormInputProps {
  const props = asRecord(raw) ?? {}
  const labelPosition = String(props.labelPosition ?? 'top')
  const align = String(props.align ?? 'left')
  return {
    column: typeof props.column === 'string' && props.column.trim() ? props.column.trim() : null,
    label: normalizeText(props.label, 120),
    labelPosition: labelPosition === 'left' ? 'left' : 'top',
    align: align === 'center' || align === 'right' ? align : 'left',
    placeholder: normalizeText(props.placeholder, 120)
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
  const elements: FormElement[] = []
  for (const rawElement of record.elements) {
    const element = asRecord(rawElement)
    if (!element) throw new Error('Form element is invalid.')
    const id = normalizeText(element.id, 120).trim()
    if (!id) throw new Error('Form element id is required.')
    if (seen.has(id)) throw new Error(`Duplicate form element id: ${id}`)
    seen.add(id)
    const kind = String(element.kind ?? '')
    const fixedHeight = kind === 'input' ? FORM_INPUT_FIXED_HEIGHT : null
    const rawHeight = normalizeCell(element.h, 'Element height')
    const geometry = {
      id,
      x: normalizeCell(element.x, 'Element X'),
      y: normalizeCell(element.y, 'Element Y'),
      w: normalizeCell(element.w, 'Element width'),
      h: fixedHeight ?? rawHeight
    }
    if (geometry.w < 1 || geometry.h < 1) throw new Error('Element size must be positive.')
    if (kind === 'label') {
      elements.push({ ...geometry, kind: 'label', props: normalizeLabelProps(element.props) })
    } else if (kind === 'input') {
      elements.push({ ...geometry, kind: 'input', props: normalizeInputProps(element.props) })
    } else if (kind === 'button') {
      elements.push({ ...geometry, kind: 'button', props: normalizeButtonProps(element.props) })
    } else {
      throw new Error(`Unsupported form element: ${kind || '(empty)'}`)
    }
  }
  return { version: FORM_LAYOUT_VERSION, page, elements }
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
  const editableByColumn = new Map<string, FormInputElement>()

  for (const element of layout.elements) {
    const name = elementDisplayName(element)
    if (
      element.x < 0 ||
      element.y < 0 ||
      element.w < 1 ||
      element.h < 1 ||
      element.x + element.w > layout.page.width ||
      element.y + element.h > layout.page.height
    ) {
      add({
        severity: 'error',
        elementId: element.id,
        message: `"${name}" must fit inside the page.`
      })
    }
    const fixedHeight = formElementFixedHeight(element.kind)
    const min = FORM_ELEMENT_MIN_SIZE[element.kind]
    if (element.w < min.w || (fixedHeight === null && element.h < min.h)) {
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
    } else if (element.kind === 'input') {
      const columnName = element.props.column
      if (!columnName) {
        add({
          severity: 'error',
          elementId: element.id,
          message: `Input "${name}" must be bound to a column.`
        })
      } else {
        const column = columns?.get(columnName)
        if (columns && !column) {
          add({
            severity: 'error',
            elementId: element.id,
            column: columnName,
            message: `Input "${name}" is bound to a missing column "${columnName}".`
          })
        } else if (column && !inputSupportsColumn(column)) {
          add({
            severity: 'error',
            elementId: element.id,
            column: column.name,
            message: `Input "${name}" does not support ${column.type || column.logicalType} column "${column.name}".`
          })
        } else if (column) {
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

  const hasEditable = layout.elements.some((element) => element.kind === 'input')
  const hasSave = layout.elements.some(
    (element) =>
      element.kind === 'button' &&
      (element.props.action === 'save' || element.props.action === 'saveNew')
  )
  if (hasEditable && !hasSave) {
    add({
      severity: 'warning',
      message: 'This form has editable controls but no Save or Save and new button.'
    })
  }

  return {
    issues,
    errors: issues.filter((issue) => issue.severity === 'error'),
    warnings: issues.filter((issue) => issue.severity === 'warning')
  }
}
