import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  mdiChevronLeft,
  mdiChevronRight,
  mdiContentSaveOutline,
  mdiTrashCanOutline,
  mdiPageFirst,
  mdiPageLast,
  mdiPlus,
  mdiRestore
} from '@mdi/js'
import type {
  DatabaseCell,
  DatabaseColumn,
  DatabaseInputValue,
  DatabaseObject,
  DatabaseQueryResult,
  DatabaseSqlParam
} from '@shared/database'
import { defaultValueForEditor, parseBooleanDefaultValue } from '@shared/database'
import {
  allFormElements,
  buildFormDependencyGraph,
  buttonDefaultText,
  formDownstreamTargets,
  formOptionKey,
  formOptionQueryTargets,
  formPaletteCssVar,
  formSqlOptionsForColumn,
  formSqlParamFromValue,
  formStaticOptionsForColumn,
  formTabOrder,
  isEditableElement,
  isRequiredColumn,
  parseFormOptionValue,
  runtimeOptionsFromQueryResult,
  withUnknownFormOption,
  type FormBindingElement,
  type FormAlign,
  type FormButtonAction,
  type FormElement,
  type FormLabelElement,
  type FormLayout,
  type FormOptionElement,
  type FormRuntimeOption
} from '@shared/databaseForms'
import { useDatabaseStore } from '../store/useDatabaseStore'
import { friendlyError } from '../errors'
import { ConfirmModal, Modal } from './Modal'
import { DropdownSelect } from './DropdownSelect'
import { MdiIcon } from './MdiIcon'

const PAGE_SIZE = 100
const OPTION_RELOAD_DEBOUNCE = 120

const USE_TOOLBAR_NAV: Array<{ action: FormButtonAction; title: string; icon: string }> = [
  { action: 'first', title: 'First record', icon: mdiPageFirst },
  { action: 'previous', title: 'Previous record', icon: mdiChevronLeft },
  { action: 'next', title: 'Next record', icon: mdiChevronRight },
  { action: 'last', title: 'Last record', icon: mdiPageLast }
]

const USE_TOOLBAR_ACTIONS: Array<{
  action: FormButtonAction
  title: string
  icon: string
  danger?: boolean
}> = [
  { action: 'new', title: 'New record', icon: mdiPlus },
  { action: 'save', title: 'Save', icon: mdiContentSaveOutline },
  { action: 'delete', title: 'Delete record', icon: mdiTrashCanOutline, danger: true },
  { action: 'revert', title: 'Revert changes', icon: mdiRestore }
]

interface BindingField {
  element: FormBindingElement
  col: DatabaseColumn
  index: number
}

function hasColumnDefault(column: DatabaseColumn): boolean {
  return (
    typeof column.defaultValue === 'string' &&
    column.defaultValue.trim() !== '' &&
    column.defaultValue.trim().toUpperCase() !== 'NULL'
  )
}

function cellToInput(cell: DatabaseCell | undefined, column: DatabaseColumn): string {
  if (cell === null || cell === undefined) return ''
  if (typeof cell === 'object') return ''
  if (column.logicalType === 'boolean') {
    const text = String(cell).trim().toLowerCase()
    if (cell === 1 || text === '1' || text === 'true' || text === 'yes') return '1'
    if (cell === 0 || text === '0' || text === 'false' || text === 'no') return '0'
  }
  return String(cell)
}

function cellToDisplay(cell: DatabaseCell | undefined, column: DatabaseColumn): string {
  if (cell === null || cell === undefined) return ''
  if (typeof cell === 'object') return ''
  if (column.logicalType === 'boolean') {
    if (cell === 1 || cell === '1') return 'Yes'
    if (cell === 0 || cell === '0') return 'No'
  }
  return String(cell)
}

function displayFromRaw(column: DatabaseColumn, raw: string): string {
  if (column.logicalType === 'boolean') {
    if (raw === '1') return 'Yes'
    if (raw === '0') return 'No'
  }
  return raw
}

function initialNewValue(column: DatabaseColumn): string {
  if (column.logicalType === 'boolean') {
    const parsed = parseBooleanDefaultValue(column.defaultValue)
    return parsed === null ? '' : String(parsed)
  }
  return defaultValueForEditor(column.logicalType, column.defaultValue)
}

function buildFieldValues(fields: BindingField[], row?: DatabaseCell[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const { col, index } of fields) {
    if (row) {
      out[col.name] = cellToInput(row[index], col)
    } else {
      out[col.name] = initialNewValue(col)
    }
  }
  return out
}

function normalizeValue(column: DatabaseColumn, raw: string): DatabaseInputValue {
  if (column.logicalType === 'boolean') {
    const text = raw.trim().toLowerCase()
    return text === '1' || text === 'true' || text === 'yes'
  }
  if (column.logicalType === 'integer') {
    const num = Number(raw)
    if (!Number.isFinite(num) || !Number.isInteger(num)) {
      throw new Error(`"${column.name}" must be a whole number.`)
    }
    return num
  }
  if (column.logicalType === 'real' || column.logicalType === 'numeric') {
    const num = Number(raw)
    if (!Number.isFinite(num)) throw new Error(`"${column.name}" must be a number.`)
    return num
  }
  return raw
}

function collectValues(
  fields: BindingField[],
  values: Record<string, string>,
  baseline: Record<string, string>,
  mode: 'existing' | 'new'
): Record<string, DatabaseInputValue> {
  const out: Record<string, DatabaseInputValue> = {}
  for (const { col, element } of fields) {
    const raw = values[col.name] ?? ''
    const base = baseline[col.name] ?? ''
    const label = element.props.label.trim() || col.name
    if (col.logicalType === 'boolean' && element.kind === 'checkbox') {
      if (mode === 'existing') {
        if (raw === base) continue
        if (raw === '') {
          if (col.notNull) throw new Error(`"${label}" cannot be empty.`)
          out[col.name] = null
          continue
        }
        out[col.name] = raw === '1'
        continue
      }
      if (hasColumnDefault(col) && raw === base) continue
      if (raw === '') {
        if (isRequiredColumn(col)) out[col.name] = false
        continue
      }
      out[col.name] = raw === '1'
      continue
    }
    if (mode === 'existing') {
      if (raw === base) continue
      if (raw === '') {
        if (col.notNull) {
          throw new Error(`"${label}" cannot be empty.`)
        }
        out[col.name] = null
        continue
      }
      out[col.name] = normalizeValue(col, raw)
    } else {
      if (raw === '') {
        if (isRequiredColumn(col)) {
          throw new Error(`"${label}" is required.`)
        }
        continue
      }
      out[col.name] = normalizeValue(col, raw)
    }
  }
  return out
}

async function fetchWindow(
  project: string,
  dbId: string,
  objectName: string,
  offset: number
): Promise<{ res: DatabaseQueryResult; offset: number }> {
  let nextOffset = offset
  let res = await window.ptnotes.database.query(project, dbId, {
    object: objectName,
    limit: PAGE_SIZE,
    offset: nextOffset
  })
  if (res.rows.length === 0 && res.total > 0) {
    nextOffset = Math.max(0, Math.floor((res.total - 1) / PAGE_SIZE) * PAGE_SIZE)
    res = await window.ptnotes.database.query(project, dbId, {
      object: objectName,
      limit: PAGE_SIZE,
      offset: nextOffset
    })
  }
  return { res, offset: nextOffset }
}

function justifyForAlign(align: FormAlign): 'flex-start' | 'center' | 'flex-end' {
  return align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start'
}

function inputTypeFor(column: DatabaseColumn): string {
  if (
    column.logicalType === 'integer' ||
    column.logicalType === 'real' ||
    column.logicalType === 'numeric'
  ) {
    return 'number'
  }
  return 'text'
}

function inputStepFor(column: DatabaseColumn): string | undefined {
  if (column.logicalType === 'integer') return '1'
  if (column.logicalType === 'real' || column.logicalType === 'numeric') return 'any'
  return undefined
}

function optionKeyForRaw(column: DatabaseColumn, raw: string): string {
  if (raw === '') return ''
  const parsed = parseFormOptionValue(column, raw)
  return parsed.ok ? formOptionKey(parsed.value) : raw
}

function isFormDirty(values: Record<string, string>, baseline: Record<string, string>): boolean {
  const keys = new Set([...Object.keys(values), ...Object.keys(baseline)])
  for (const key of keys) {
    if ((values[key] ?? '') !== (baseline[key] ?? '')) return true
  }
  return false
}

export function FormUse({
  layout,
  table,
  onDirtyChange,
  onStatusChange
}: {
  layout: FormLayout
  table: DatabaseObject
  onDirtyChange: (dirty: boolean) => void
  onStatusChange: (status: string) => void
}): React.JSX.Element {
  const project = useDatabaseStore((s) => s.project)
  const activeDbId = useDatabaseStore((s) => s.activeDbId)
  const addRow = useDatabaseStore((s) => s.addRow)
  const updateRow = useDatabaseStore((s) => s.updateRow)
  const deleteRow = useDatabaseStore((s) => s.deleteRow)

  const fields = useMemo<BindingField[]>(() => {
    const lookup = new Map(table.columns.map((column, index) => [column.name, { column, index }]))
    const out: BindingField[] = []
    for (const element of allFormElements(layout)) {
      if (!isEditableElement(element)) continue
      const columnName = element.props.column
      if (!columnName) continue
      const found = lookup.get(columnName)
      if (!found) continue
      out.push({ element, col: found.column, index: found.index })
    }
    return out
  }, [layout, table.columns])

  const fieldsByColumn = useMemo(() => {
    const map = new Map<string, BindingField>()
    for (const field of fields) map.set(field.col.name, field)
    return map
  }, [fields])

  const columnByName = useMemo(
    () => new Map(table.columns.map((column) => [column.name, column])),
    [table.columns]
  )

  const queryTargets = useMemo(() => formOptionQueryTargets(layout), [layout])
  const targetByElement = useMemo(
    () => new Map(queryTargets.map((target) => [target.elementId, target])),
    [queryTargets]
  )
  const dependencyGraph = useMemo(() => buildFormDependencyGraph(layout), [layout])

  const tabIndexById = useMemo(() => {
    const map = new Map<string, number>()
    formTabOrder(layout).forEach((element, index) => map.set(element.id, index + 1))
    return map
  }, [layout])

  const [windowOffset, setWindowOffset] = useState(0)
  const [rows, setRows] = useState<DatabaseCell[][]>([])
  const [rowKeys, setRowKeys] = useState<DatabaseSqlParam[][]>([])
  const [total, setTotal] = useState(0)
  const [recordIndex, setRecordIndex] = useState(0)
  const [mode, setMode] = useState<'existing' | 'new'>('existing')
  const [values, setValues] = useState<Record<string, string>>({})
  const [baseline, setBaseline] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [guardAction, setGuardAction] = useState<{
    run: () => void
    afterSave: 'run' | 'skip'
  } | null>(null)
  const [sqlOptionsByElement, setSqlOptionsByElement] = useState<
    Record<string, FormRuntimeOption[]>
  >({})
  const [optionErrors, setOptionErrors] = useState<Record<string, string>>({})
  const [loadingOptionIds, setLoadingOptionIds] = useState<Set<string>>(() => new Set())

  const loadSeq = useRef(0)
  const optionSeq = useRef(0)
  const optionTimer = useRef<number | null>(null)
  const activeOptionTargetsRef = useRef<Set<string>>(new Set())
  const valuesRef = useRef<Record<string, string>>({})
  const modeRef = useRef<'existing' | 'new'>('existing')
  const selectedRowRef = useRef<DatabaseCell[] | undefined>(undefined)
  const pageRef = useRef<HTMLDivElement>(null)
  const lastLoadRef = useRef<{ offset: number; focusIndex: number | null }>({
    offset: 0,
    focusIndex: null
  })

  const applyValues = useCallback((next: Record<string, string>): void => {
    valuesRef.current = next
    setValues(next)
  }, [])

  const scheduleOptionReload = useCallback(
    (elementIds: string[], delay = 0): void => {
      if (optionTimer.current !== null) {
        window.clearTimeout(optionTimer.current)
        optionTimer.current = null
      }
      const active = activeOptionTargetsRef.current
      for (const id of elementIds) {
        if (targetByElement.has(id)) active.add(id)
      }
      if (active.size === 0) {
        optionSeq.current++
        setLoadingOptionIds(new Set())
        return
      }
      const seq = ++optionSeq.current
      const activeIds = new Set(active)
      setLoadingOptionIds(activeIds)
      setOptionErrors((previous) => {
        let changed = false
        const next = { ...previous }
        for (const id of activeIds) {
          if (id in next) {
            delete next[id]
            changed = true
          }
        }
        return changed ? next : previous
      })
      setSqlOptionsByElement((previous) => {
        let changed = false
        const next = { ...previous }
        for (const id of activeIds) {
          if (id in next) {
            delete next[id]
            changed = true
          }
        }
        return changed ? next : previous
      })

      const rawValueForColumn = (column: DatabaseColumn): string => {
        if (fieldsByColumn.has(column.name)) return valuesRef.current[column.name] ?? ''
        if (modeRef.current === 'existing' && selectedRowRef.current) {
          const index = table.columns.findIndex((item) => item.name === column.name)
          if (index >= 0) return cellToInput(selectedRowRef.current[index], column)
        }
        return initialNewValue(column)
      }

      const run = async (): Promise<void> => {
        optionTimer.current = null
        const targetIds = new Set(activeOptionTargetsRef.current)
        const ordered = queryTargets
          .filter((target) => targetIds.has(target.elementId))
          .sort((a, b) => {
            const ai = dependencyGraph.order.indexOf(a.column)
            const bi = dependencyGraph.order.indexOf(b.column)
            return (
              (ai === -1 ? Number.MAX_SAFE_INTEGER : ai) -
              (bi === -1 ? Number.MAX_SAFE_INTEGER : bi)
            )
          })
        for (const target of ordered) {
          if (seq !== optionSeq.current) return
          if (!project || !activeDbId) {
            setOptionErrors((previous) => ({
              ...previous,
              [target.elementId]: 'Database is not open.'
            }))
            continue
          }
          const params: Record<string, DatabaseSqlParam> = {}
          for (const param of target.params) {
            if (!param.column) {
              params[param.name] = null
              continue
            }
            const column = columnByName.get(param.column)
            if (!column) {
              params[param.name] = null
              continue
            }
            params[param.name] = formSqlParamFromValue(column, rawValueForColumn(column))
          }
          try {
            const result = await window.ptnotes.database.runFormOptionQuery(project, activeDbId, {
              sql: target.sql,
              params,
              limit: 500
            })
            if (seq !== optionSeq.current) return
            const options = runtimeOptionsFromQueryResult(result)
            setSqlOptionsByElement((previous) => ({
              ...previous,
              [target.elementId]: options
            }))
            setOptionErrors((previous) => {
              if (!(target.elementId in previous)) return previous
              const next = { ...previous }
              delete next[target.elementId]
              return next
            })
          } catch (error) {
            if (seq !== optionSeq.current) return
            setOptionErrors((previous) => ({
              ...previous,
              [target.elementId]: friendlyError(error)
            }))
            setSqlOptionsByElement((previous) => ({
              ...previous,
              [target.elementId]: []
            }))
          }
        }
        if (seq === optionSeq.current) {
          activeOptionTargetsRef.current = new Set()
          setLoadingOptionIds(new Set())
        }
      }

      optionTimer.current = window.setTimeout(
        () => {
          void run()
        },
        delay > 0 ? delay : 0
      )
    },
    [
      queryTargets,
      targetByElement,
      dependencyGraph,
      columnByName,
      fieldsByColumn,
      project,
      activeDbId,
      table.columns
    ]
  )

  const loadWindow = useCallback(
    async (offset: number, focusIndex: number | null): Promise<void> => {
      if (!project || !activeDbId) return
      lastLoadRef.current = { offset, focusIndex }
      const token = ++loadSeq.current
      setLoading(true)
      setLoadError('')
      try {
        const { res, offset: nextOffset } = await fetchWindow(
          project,
          activeDbId,
          table.name,
          offset
        )
        if (token !== loadSeq.current) return
        setWindowOffset(nextOffset)
        setRows(res.rows)
        setRowKeys(res.rowKeys)
        setTotal(res.total)
        let next: Record<string, string>
        if (res.rows.length === 0) {
          next = buildFieldValues(fields)
          modeRef.current = 'new'
          selectedRowRef.current = undefined
          setMode('new')
          setRecordIndex(0)
        } else {
          const target =
            focusIndex === null
              ? nextOffset
              : Math.max(nextOffset, Math.min(nextOffset + res.rows.length - 1, focusIndex))
          const local = target - nextOffset
          next = buildFieldValues(fields, res.rows[local])
          modeRef.current = 'existing'
          selectedRowRef.current = res.rows[local]
          setMode('existing')
          setRecordIndex(target)
        }
        applyValues(next)
        setBaseline(next)
        setLoading(false)
        scheduleOptionReload(
          queryTargets.map((target) => target.elementId),
          0
        )
      } catch (e) {
        if (token !== loadSeq.current) return
        setLoading(false)
        setLoadError(friendlyError(e))
      }
    },
    [project, activeDbId, table.name, fields, applyValues, queryTargets, scheduleOptionReload]
  )

  useEffect(() => {
    // Load the first record window when the form opens.
    void loadWindow(0, null)
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- invalidate in-flight loads on unmount
      loadSeq.current++
    }
  }, [loadWindow])

  useEffect(() => {
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- invalidate in-flight option loads on unmount
      optionSeq.current++
      if (optionTimer.current !== null) window.clearTimeout(optionTimer.current)
      activeOptionTargetsRef.current = new Set()
    }
  }, [])

  const hasEdits = useMemo(() => isFormDirty(values, baseline), [values, baseline])
  const optionsReloading = loadingOptionIds.size > 0

  useEffect(() => {
    onDirtyChange(hasEdits)
  }, [hasEdits, onDirtyChange])

  useEffect(() => {
    const status =
      mode === 'new'
        ? total > 0
          ? `New record · ${total} total`
          : 'New record'
        : total === 0
          ? 'No records'
          : `Record ${recordIndex + 1} of ${total}`
    onStatusChange(status)
  }, [mode, total, recordIndex, onStatusChange])

  const localIndex = recordIndex - windowOffset
  const currentRowKey = mode === 'existing' ? (rowKeys[localIndex] ?? null) : null
  const selectedRow = mode === 'existing' ? rows[localIndex] : undefined

  function applyExisting(
    index: number,
    sourceRows: DatabaseCell[][] = rows,
    sourceOffset = windowOffset
  ): void {
    const local = index - sourceOffset
    const row = sourceRows[local]
    if (!row) return
    const next = buildFieldValues(fields, row)
    modeRef.current = 'existing'
    selectedRowRef.current = row
    setMode('existing')
    setRecordIndex(index)
    applyValues(next)
    setBaseline(next)
    setActionError('')
    scheduleOptionReload(
      queryTargets.map((target) => target.elementId),
      0
    )
  }

  function navigate(target: number): void {
    if (target < 0 || target >= total) return
    if (target >= windowOffset && target < windowOffset + rows.length) {
      applyExisting(target)
    } else {
      void loadWindow(Math.floor(target / PAGE_SIZE) * PAGE_SIZE, target)
    }
  }

  const runGuarded = useCallback(
    (action: () => void, afterSave: 'run' | 'skip' = 'run'): void => {
      if (hasEdits) {
        setGuardAction({ run: action, afterSave })
        return
      }
      action()
    },
    [hasEdits]
  )

  function requestNavigate(target: number): void {
    if (target < 0 || target >= total) return
    runGuarded(() => navigate(target))
  }

  const startBlankNew = useCallback((): void => {
    const next = buildFieldValues(fields)
    modeRef.current = 'new'
    selectedRowRef.current = undefined
    setMode('new')
    applyValues(next)
    setBaseline(next)
    setActionError('')
    setLoadError('')
    scheduleOptionReload(
      queryTargets.map((target) => target.elementId),
      0
    )
  }, [fields, applyValues, queryTargets, scheduleOptionReload])

  const beginNew = useCallback((): void => {
    runGuarded(startBlankNew)
  }, [runGuarded, startBlankNew])

  function revertCurrent(): void {
    setActionError('')
    if (mode === 'new') {
      startBlankNew()
    } else if (rows.length > 0) {
      const index = Math.min(recordIndex, total - 1)
      if (index >= windowOffset && index < windowOffset + rows.length) {
        applyExisting(index)
      } else {
        void loadWindow(Math.floor(index / PAGE_SIZE) * PAGE_SIZE, index)
      }
    }
  }

  function requestRevert(): void {
    if (!hasEdits) return
    // Saving already leaves the form clean, so there is nothing left to revert.
    runGuarded(revertCurrent, 'skip')
  }

  function setFieldValue(column: string, value: string): void {
    const previous = valuesRef.current
    if ((previous[column] ?? '') === value) return
    const next = { ...previous, [column]: value }
    const downstream = formDownstreamTargets(dependencyGraph, column)
    if (downstream.length === 0) {
      applyValues(next)
      return
    }
    for (const targetColumn of downstream) next[targetColumn] = ''
    applyValues(next)
    const targetIds = queryTargets
      .filter((target) => downstream.includes(target.column))
      .map((target) => target.elementId)
    scheduleOptionReload(targetIds, targetIds.length > 0 ? OPTION_RELOAD_DEBOUNCE : 0)
  }

  async function saveRecord(andNew: boolean): Promise<boolean> {
    if (saving || loading || loadingOptionIds.size > 0) return false
    setSaving(true)
    setActionError('')
    try {
      if (mode === 'new') {
        const payload = collectValues(fields, values, baseline, 'new')
        await addRow(payload, table.name)
        const newTotal = total + 1
        const target = Math.max(0, newTotal - 1)
        await loadWindow(Math.floor(target / PAGE_SIZE) * PAGE_SIZE, target)
        if (andNew) startBlankNew()
      } else {
        const key = currentRowKey
        if (!key) throw new Error('This record cannot be identified for editing.')
        const changes = collectValues(fields, values, baseline, 'existing')
        if (Object.keys(changes).length > 0) {
          await updateRow(key, changes, table.name)
          await loadWindow(Math.floor(recordIndex / PAGE_SIZE) * PAGE_SIZE, recordIndex)
        }
        if (andNew) startBlankNew()
      }
      return true
    } catch (e) {
      setActionError(friendlyError(e))
      return false
    } finally {
      setSaving(false)
    }
  }

  async function saveAndContinue(): Promise<void> {
    const guard = guardAction
    if (!guard) return
    const ok = await saveRecord(false)
    setGuardAction(null)
    if (ok && guard.afterSave === 'run') guard.run()
  }

  async function confirmDelete(): Promise<void> {
    if (saving) return
    const key = currentRowKey
    if (!key) return
    setSaving(true)
    setActionError('')
    try {
      await deleteRow(key, table.name)
      setDeleteOpen(false)
      const newTotal = Math.max(0, total - 1)
      if (newTotal === 0) {
        await loadWindow(0, null)
      } else {
        const target = Math.min(recordIndex, newTotal - 1)
        await loadWindow(Math.floor(target / PAGE_SIZE) * PAGE_SIZE, target)
      }
    } catch (e) {
      setDeleteOpen(false)
      setActionError(friendlyError(e))
    } finally {
      setSaving(false)
    }
  }

  function buttonDisabled(action: FormButtonAction): boolean {
    if (saving || loading || loadError) return true
    if ((action === 'save' || action === 'saveNew') && loadingOptionIds.size > 0) return true
    if (action === 'save') return mode === 'existing' && !hasEdits
    if (action === 'saveNew') return false
    if (action === 'delete') return mode === 'new' || !currentRowKey
    if (action === 'new') return false
    if (action === 'revert') return !hasEdits
    if (total === 0) return true
    if (action === 'first') return mode === 'existing' && recordIndex <= 0
    if (action === 'previous') return mode === 'existing' && recordIndex <= 0
    if (action === 'next') return mode === 'new' || recordIndex >= total - 1
    if (action === 'last') return mode === 'new' || recordIndex >= total - 1
    return false
  }

  function handleButton(action: FormButtonAction): void {
    if (buttonDisabled(action)) return
    if (action === 'first') requestNavigate(0)
    else if (action === 'previous') requestNavigate(mode === 'new' ? total - 1 : recordIndex - 1)
    else if (action === 'next') requestNavigate(recordIndex + 1)
    else if (action === 'last') requestNavigate(total - 1)
    else if (action === 'save') void saveRecord(false)
    else if (action === 'saveNew') void saveRecord(true)
    else if (action === 'delete') setDeleteOpen(true)
    else if (action === 'new') beginNew()
    else if (action === 'revert') requestRevert()
  }

  function columnValueForLabel(column: DatabaseColumn): string {
    if (fieldsByColumn.has(column.name)) {
      return displayFromRaw(column, values[column.name] ?? '')
    }
    if (mode === 'existing' && selectedRow) {
      return cellToDisplay(
        selectedRow[table.columns.findIndex((item) => item.name === column.name)],
        column
      )
    }
    if (column.logicalType === 'boolean') {
      const parsed = parseBooleanDefaultValue(column.defaultValue)
      return parsed === 1 ? 'Yes' : parsed === 0 ? 'No' : ''
    }
    return defaultValueForEditor(column.logicalType, column.defaultValue)
  }

  function renderLabel(element: FormLabelElement): React.JSX.Element {
    const p = element.props
    let text = p.text
    if (p.column) {
      const column = columnByName.get(p.column)
      text = column ? columnValueForLabel(column) : ''
    }
    const quarter = p.rotation === 90 || p.rotation === 270
    return (
      <div
        className={`db-form-use-label db-fd-label-${p.size}${p.bold ? ' is-bold' : ''}${
          p.italic ? ' is-italic' : ''
        }${p.underline ? ' is-underline' : ''}`}
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: (quarter ? element.h : element.w) * 8,
          height: (quarter ? element.w : element.h) * 8,
          transform: `translate(-50%, -50%) rotate(${p.rotation}deg)`,
          textAlign: p.align
        }}
      >
        {text}
      </div>
    )
  }

  function fieldLabel(element: FormBindingElement, column: DatabaseColumn): React.JSX.Element {
    const labelStyle =
      element.kind === 'checkbox'
        ? undefined
        : { textAlign: element.props.align, justifyContent: justifyForAlign(element.props.align) }
    return (
      <label
        className="db-form-use-input-label"
        htmlFor={`db-form-input-${element.id}`}
        style={labelStyle}
      >
        {element.props.label.trim() || column.name}
        {isRequiredColumn(column) ? <span className="db-required"> *</span> : null}
      </label>
    )
  }

  function fieldWrapper(
    element: FormBindingElement,
    label: React.JSX.Element,
    control: React.ReactNode
  ): React.JSX.Element {
    const p = element.props
    return (
      <div
        className={`db-form-use-input db-fd-input-label-${p.labelPosition} db-form-use-field-${element.kind}`}
      >
        {label}
        <div className="db-form-use-control-wrap">{control}</div>
      </div>
    )
  }

  function optionsForElement(element: FormOptionElement): FormRuntimeOption[] {
    const columnName = element.props.column
    if (!columnName) return []
    const column = columnByName.get(columnName)
    if (!column) return []
    const source = element.props.options
    if (source.kind === 'sql') {
      return formSqlOptionsForColumn(column, sqlOptionsByElement[element.id] ?? [])
    }
    return formStaticOptionsForColumn(column, source)
  }

  function renderOptionState(elementId: string, queryError: string): React.JSX.Element | null {
    if (queryError) {
      return (
        <div className="db-form-use-option-state error">
          <span className="db-form-use-option-error-text" title={queryError}>
            {queryError}
          </span>
          <button
            type="button"
            className="db-form-use-retry"
            tabIndex={tabIndexById.get(elementId)}
            onClick={() => scheduleOptionReload([elementId], 0)}
          >
            Retry
          </button>
        </div>
      )
    }
    return null
  }

  function renderBindingElement(element: FormBindingElement): React.JSX.Element | null {
    const columnName = element.props.column
    if (!columnName) return null
    const column = columnByName.get(columnName)
    if (!column) return null
    const p = element.props
    const id = `db-form-input-${element.id}`
    const raw = values[column.name] ?? ''
    const tabIndex = tabIndexById.get(element.id)

    if (element.kind === 'input') {
      return fieldWrapper(
        element,
        fieldLabel(element, column),
        <input
          id={id}
          className="text-field db-form-use-input-control"
          type={inputTypeFor(column)}
          step={inputStepFor(column)}
          tabIndex={tabIndex}
          value={raw}
          placeholder={
            element.props.placeholder ||
            defaultValueForEditor(column.logicalType, column.defaultValue)
          }
          disabled={saving}
          onChange={(event) => setFieldValue(column.name, event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || saving) return
            event.preventDefault()
            if (mode === 'new' || hasEdits) void saveRecord(false)
          }}
        />
      )
    }

    if (element.kind === 'textarea') {
      return fieldWrapper(
        element,
        fieldLabel(element, column),
        <textarea
          id={id}
          className="text-field db-form-use-input-control db-form-use-textarea"
          tabIndex={tabIndex}
          value={raw}
          placeholder={
            element.props.placeholder ||
            defaultValueForEditor(column.logicalType, column.defaultValue)
          }
          disabled={saving}
          onChange={(event) => setFieldValue(column.name, event.target.value)}
        />
      )
    }

    if (element.kind === 'calendar') {
      return fieldWrapper(
        element,
        fieldLabel(element, column),
        <input
          id={id}
          className="text-field db-form-use-input-control"
          type={column.logicalType === 'datetime' ? 'datetime-local' : 'date'}
          tabIndex={tabIndex}
          value={raw}
          disabled={saving}
          onChange={(event) => setFieldValue(column.name, event.target.value)}
        />
      )
    }

    if (element.kind === 'checkbox') {
      return fieldWrapper(
        element,
        fieldLabel(element, column),
        <input
          id={id}
          className={`db-form-use-checkbox-input${
            element.props.style === 'switch' ? ' is-switch' : ''
          }`}
          type="checkbox"
          tabIndex={tabIndex}
          checked={raw === '1'}
          disabled={saving}
          onChange={(event) => setFieldValue(column.name, event.target.checked ? '1' : '0')}
        />
      )
    }

    const target = targetByElement.get(element.id)
    const isLoading = loadingOptionIds.has(element.id)
    const queryError = target ? (optionErrors[element.id] ?? '') : ''
    const currentKey = optionKeyForRaw(column, raw)
    const options = withUnknownFormOption(optionsForElement(element), currentKey)
    const disabled = saving || loading || isLoading || !!queryError
    const state = renderOptionState(element.id, queryError)

    if (element.kind === 'dropdown') {
      return fieldWrapper(
        element,
        fieldLabel(element, column),
        <>
          <DropdownSelect
            id={id}
            value={currentKey}
            options={options.map((option) => ({ value: option.key, label: option.label }))}
            onChange={(key) => {
              const chosen = options.find((option) => option.key === key)
              if (!chosen) return
              setFieldValue(column.name, chosen.isNull ? '' : chosen.key)
            }}
            placeholder={queryError ? 'Options unavailable' : isLoading ? 'Loading…' : 'Select…'}
            disabled={disabled}
            className="db-form-use-dropdown-control"
            ariaLabel={p.label.trim() || column.name}
            tabIndex={tabIndex}
          />
          {state}
        </>
      )
    }

    const labelId = `db-form-label-${element.id}`
    return (
      <div
        className={`db-form-use-input db-fd-input-label-${p.labelPosition} db-form-use-field-segment`}
      >
        <span
          className="db-form-use-input-label"
          id={labelId}
          style={{ textAlign: p.align, justifyContent: justifyForAlign(p.align) }}
        >
          {p.label.trim() || column.name}
          {isRequiredColumn(column) ? <span className="db-required"> *</span> : null}
        </span>
        <div className="db-form-use-control-wrap">
          <div className="db-form-use-segments" role="group" aria-labelledby={labelId}>
            {options.length === 0 && !isLoading && !queryError && (
              <span className="db-form-use-option-empty">No options</span>
            )}
            {options.map((option) => (
              <button
                key={option.key}
                type="button"
                className={`db-form-use-segment${currentKey === option.key ? ' active' : ''}${
                  option.unknown ? ' unknown' : ''
                }`}
                aria-pressed={currentKey === option.key}
                disabled={disabled}
                tabIndex={tabIndex}
                onClick={() => setFieldValue(column.name, option.isNull ? '' : option.key)}
              >
                {option.label}
              </button>
            ))}
          </div>
          {state}
        </div>
      </div>
    )
  }

  function renderElement(element: FormElement): React.JSX.Element {
    const style: CSSProperties = {
      left: element.x * 8,
      top: element.y * 8,
      width: element.w * 8,
      height: element.h * 8
    }
    if (element.kind === 'frame') {
      return (
        <div key={element.id} className="db-form-use-el db-form-use-el-frame" style={style}>
          <div
            className="db-form-use-frame"
            style={{
              backgroundColor: formPaletteCssVar(element.props.fill),
              borderColor: formPaletteCssVar(element.props.border)
            }}
          >
            {element.props.label.trim() && (
              <span className="db-form-use-frame-label">{element.props.label}</span>
            )}
          </div>
          {element.children.map(renderElement)}
        </div>
      )
    }
    let content: React.JSX.Element | null = null
    if (element.kind === 'label') {
      content = renderLabel(element)
    } else if (isEditableElement(element)) {
      content = renderBindingElement(element)
    } else if (element.kind === 'separator') {
      content = <div className={`db-form-use-separator ${element.props.orientation}`} aria-hidden />
    } else {
      const action = element.props.action
      const disabled = buttonDisabled(action)
      const styleClass =
        action === 'save' || action === 'saveNew'
          ? ' primary'
          : action === 'delete'
            ? ' danger'
            : ''
      content = (
        <button
          type="button"
          className={`btn db-form-use-button${styleClass}`}
          tabIndex={tabIndexById.get(element.id)}
          disabled={disabled}
          onClick={() => handleButton(action)}
        >
          {element.props.text || buttonDefaultText(action)}
        </button>
      )
    }
    return (
      <div
        key={element.id}
        className={`db-form-use-el db-form-use-el-${element.kind}`}
        style={style}
      >
        {content}
      </div>
    )
  }

  const pageWidth = layout.page.width * 8
  const pageHeight = layout.page.height * 8

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
      if (event.defaultPrevented) return
      if (document.querySelector('.modal-overlay')) return
      const page = pageRef.current
      if (!page) return
      const focusable = Array.from(page.querySelectorAll<HTMLElement>('input, textarea, button'))
        .filter((node) => !node.hasAttribute('disabled') && node.tabIndex >= 0)
        .sort((a, b) => a.tabIndex - b.tabIndex)
      if (focusable.length === 0) {
        event.preventDefault()
        return
      }
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const currentIndex = active ? focusable.indexOf(active) : -1
      const nextIndex =
        currentIndex === -1
          ? event.shiftKey
            ? focusable.length - 1
            : 0
          : (currentIndex + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length
      event.preventDefault()
      focusable[nextIndex]?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <div className="db-form-use">
      <div className="db-form-use-toolbar">
        <div className="db-icon-group">
          {USE_TOOLBAR_NAV.map((item) => (
            <button
              key={item.action}
              type="button"
              className="icon-btn"
              title={item.title}
              aria-label={item.title}
              disabled={buttonDisabled(item.action)}
              onClick={() => handleButton(item.action)}
            >
              <MdiIcon path={item.icon} size={16} />
            </button>
          ))}
        </div>
        <span className="db-toolbar-divider" />
        <div className="db-icon-group">
          {USE_TOOLBAR_ACTIONS.map((item) => (
            <button
              key={item.action}
              type="button"
              className={`icon-btn${item.danger ? ' danger' : ''}`}
              title={item.title}
              aria-label={item.title}
              disabled={buttonDisabled(item.action)}
              onClick={() => handleButton(item.action)}
            >
              <MdiIcon path={item.icon} size={16} />
            </button>
          ))}
        </div>
      </div>
      {(actionError || loadError) && (
        <div className="db-action-error">
          <span>{actionError || loadError}</span>
          <div className="db-form-use-error-actions">
            {loadError && (
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setLoadError('')
                  const pending = lastLoadRef.current
                  void loadWindow(pending.offset, pending.focusIndex)
                }}
              >
                Retry
              </button>
            )}
            <button
              type="button"
              className="icon-btn small"
              onClick={() => {
                setActionError('')
                setLoadError('')
              }}
              title="Dismiss"
            >
              ✕
            </button>
          </div>
        </div>
      )}
      <div className="db-form-use-scroll">
        <div className="db-form-use-page-wrap" style={{ width: pageWidth, height: pageHeight }}>
          <div
            ref={pageRef}
            className="db-form-use-page"
            style={{ width: pageWidth, height: pageHeight }}
          >
            {layout.elements.map(renderElement)}
          </div>
          {loading && <div className="db-form-use-loading">Loading records…</div>}
        </div>
      </div>

      {guardAction && (
        <Modal
          title="Unsaved changes"
          onClose={() => {
            if (!saving) setGuardAction(null)
          }}
        >
          <p className="confirm-message">
            This record has unsaved changes. Save them before continuing?
          </p>
          <div className="modal-actions">
            <button
              type="button"
              className="btn"
              disabled={saving}
              onClick={() => setGuardAction(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn danger"
              disabled={saving}
              onClick={() => {
                const guard = guardAction
                setGuardAction(null)
                guard.run()
              }}
            >
              Discard
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={saving || optionsReloading}
              onClick={() => void saveAndContinue()}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </Modal>
      )}
      {deleteOpen && (
        <ConfirmModal
          title="Delete Record"
          message="Delete this record? This cannot be undone."
          confirmLabel="Delete"
          disabled={saving}
          onClose={() => setDeleteOpen(false)}
          onConfirm={() => void confirmDelete()}
        />
      )}
    </div>
  )
}
