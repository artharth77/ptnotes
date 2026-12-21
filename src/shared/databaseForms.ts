import type { DatabaseObject } from './database'

export type DatabaseFormColumns = 1 | 2 | 3

export interface DatabaseFormField {
  column: string
  label: string
  span: DatabaseFormColumns
}

export interface DatabaseFormLayout {
  columns: DatabaseFormColumns
  fields: DatabaseFormField[]
}

export interface DatabaseForm {
  id: string
  name: string
  object: string
  columns: DatabaseFormColumns
  fields: DatabaseFormField[]
  createdAt: number
  updatedAt: number
}

export interface DatabaseFormFieldInput {
  column: string
  label?: string | null
  span?: number | null
}

export interface DatabaseSaveFormInput {
  id?: string | null
  name: string
  object: string
  columns?: number | null
  fields: DatabaseFormFieldInput[]
}

export function normalizeFormColumns(value: unknown): DatabaseFormColumns {
  const n = Number(value ?? 1)
  if (n !== 1 && n !== 2 && n !== 3) {
    throw new Error('Form grid must have 1, 2, or 3 columns.')
  }
  return n as DatabaseFormColumns
}

function normalizeFormSpan(value: unknown, columns: DatabaseFormColumns): DatabaseFormColumns {
  const n = Math.trunc(Number(value ?? 1))
  if (!Number.isFinite(n) || n < 1) return 1
  return Math.min(n, columns) as DatabaseFormColumns
}

export function normalizeFormLayout(
  input: { columns?: number | null; fields?: DatabaseFormFieldInput[] },
  object: DatabaseObject
): DatabaseFormLayout {
  const columns = normalizeFormColumns(input.columns ?? 1)
  const columnNames = new Set(object.columns.map((c) => c.name))
  const seen = new Set<string>()
  const fields: DatabaseFormField[] = []
  for (const raw of input.fields ?? []) {
    const column = String(raw?.column ?? '').trim()
    if (!columnNames.has(column)) {
      throw new Error(`Column not found in "${object.name}": ${column || '(empty)'}`)
    }
    if (seen.has(column)) throw new Error(`Field "${column}" is listed more than once.`)
    seen.add(column)
    const rawLabel = String(raw.label ?? '').trim()
    if (rawLabel.length > 120) {
      throw new Error('Field labels must be 120 characters or fewer.')
    }
    fields.push({
      column,
      label: rawLabel || column,
      span: normalizeFormSpan(raw.span, columns)
    })
  }
  if (fields.length === 0) throw new Error('A form needs at least one field.')
  return { columns, fields }
}

export function serializeFormLayout(layout: DatabaseFormLayout): string {
  return JSON.stringify({ columns: layout.columns, fields: layout.fields })
}

export function parseStoredFormLayout(raw: unknown): DatabaseFormLayout {
  try {
    const parsed = JSON.parse(String(raw ?? '')) as { columns?: unknown; fields?: unknown }
    let columns: DatabaseFormColumns = 1
    try {
      columns = normalizeFormColumns(parsed?.columns ?? 1)
    } catch {
      columns = 1
    }
    const fields: DatabaseFormField[] = []
    const seen = new Set<string>()
    if (Array.isArray(parsed?.fields)) {
      for (const item of parsed.fields as Array<Record<string, unknown>>) {
        const column = String(item?.column ?? '').trim()
        if (!column || seen.has(column)) continue
        seen.add(column)
        const label =
          String(item?.label ?? '')
            .trim()
            .slice(0, 120) || column
        fields.push({ column, label, span: normalizeFormSpan(item?.span, columns) })
      }
    }
    return { columns, fields }
  } catch {
    return { columns: 1, fields: [] }
  }
}
