import { randomUUID } from 'node:crypto'
import { existsSync } from 'fs'
import { basename } from 'path'
import { DatabaseSync, constants } from 'node:sqlite'
import {
  buildBlobReadSql,
  buildCreateTableSql,
  buildCreateViewSql,
  buildDataQuery,
  buildDeleteRowSql,
  buildInsertRowSql,
  buildUpdateRowSql,
  DATABASE_SQL_MAX_ROWS,
  findDatabaseObject,
  friendlyDatabaseError,
  isFormOptionQuerySql,
  isPotentiallyWriteSql,
  logicalTypeFromDeclared,
  normalizeSqlStatement,
  quoteIdent,
  rowKeyUsesRowid,
  validateDatabaseIdentifier,
  type DatabaseAlterColumnDef,
  type DatabaseAlterTableInput,
  type DatabaseBlobPreview,
  type DatabaseCell,
  type DatabaseColumn,
  type DatabaseObject,
  type DatabaseQueryResult,
  type DatabaseSavedQuery,
  type DatabaseSaveQueryInput,
  type DatabaseSaveViewInput,
  type DatabaseSchema,
  type DatabaseSqlParam,
  type DatabaseSqlResult
} from '@shared/database'
import {
  createEmptyFormLayout,
  FORM_OPTION_QUERY_DEFAULT_LIMIT,
  FORM_OPTION_QUERY_MAX_LIMIT,
  normalizeFormLayout,
  parseSqlPlaceholders,
  parseStoredFormLayout,
  serializeFormLayout,
  type DatabaseForm,
  type DatabaseFormOptionQueryInput,
  type DatabaseFormOptionQueryResult,
  type DatabaseSaveFormInput
} from '@shared/databaseForms'
import type { DatabaseOp } from './protocol'

const READ_ONLY_PRAGMAS = new Set([
  'table_info',
  'table_xinfo',
  'table_list',
  'index_list',
  'index_info',
  'index_xinfo',
  'foreign_key_list',
  'foreign_key_check',
  'integrity_check',
  'quick_check'
])

const DENIED_FUNCTIONS = new Set([
  'load_extension',
  'readfile',
  'writefile',
  'edit',
  'fts3_tokenizer'
])

const BLOCKED_ACTIONS = new Set<number>([
  constants.SQLITE_ATTACH,
  constants.SQLITE_DETACH,
  constants.SQLITE_CREATE_VTABLE,
  constants.SQLITE_DROP_VTABLE
])

const TABLE_ACTIONS = new Set<number>([
  constants.SQLITE_READ,
  constants.SQLITE_INSERT,
  constants.SQLITE_UPDATE,
  constants.SQLITE_DELETE,
  constants.SQLITE_CREATE_TABLE,
  constants.SQLITE_CREATE_VIEW,
  constants.SQLITE_CREATE_INDEX,
  constants.SQLITE_CREATE_TRIGGER,
  constants.SQLITE_DROP_TABLE,
  constants.SQLITE_DROP_VIEW,
  constants.SQLITE_DROP_INDEX,
  constants.SQLITE_DROP_TRIGGER,
  constants.SQLITE_ALTER_TABLE
])

function isInternalName(name: string | null): boolean {
  return typeof name === 'string' && name.toLowerCase().startsWith('_ptnotes_')
}

export function installAuthorizer(db: DatabaseSync): void {
  db.setAuthorizer((action, arg1, arg2) => {
    if (BLOCKED_ACTIONS.has(action)) return constants.SQLITE_DENY
    if (action === constants.SQLITE_PRAGMA) {
      const name = String(arg1 ?? '').toLowerCase()
      return READ_ONLY_PRAGMAS.has(name) ? constants.SQLITE_OK : constants.SQLITE_DENY
    }
    if (action === constants.SQLITE_FUNCTION) {
      const fn = String(arg2 ?? '').toLowerCase()
      return DENIED_FUNCTIONS.has(fn) ? constants.SQLITE_DENY : constants.SQLITE_OK
    }
    if (TABLE_ACTIONS.has(action)) {
      // SELECT action names the object in arg1; ALTER/INDEX/TRIGGER carry the
      // table in arg2 as well, so guard both when present.
      if (isInternalName(arg1) || isInternalName(arg2)) return constants.SQLITE_DENY
    }
    return constants.SQLITE_OK
  })
}

const READ_ONLY_ACTIONS = new Set<number>([
  constants.SQLITE_SELECT,
  constants.SQLITE_READ,
  constants.SQLITE_FUNCTION,
  constants.SQLITE_RECURSIVE
])

export function installReadOnlyAuthorizer(db: DatabaseSync): void {
  db.setAuthorizer((action, arg1, arg2) => {
    if (action === constants.SQLITE_FUNCTION) {
      const fn = String(arg2 ?? '').toLowerCase()
      return DENIED_FUNCTIONS.has(fn) ? constants.SQLITE_DENY : constants.SQLITE_OK
    }
    if (!READ_ONLY_ACTIONS.has(action)) return constants.SQLITE_DENY
    if (action === constants.SQLITE_READ && (isInternalName(arg1) || isInternalName(arg2))) {
      return constants.SQLITE_DENY
    }
    return constants.SQLITE_OK
  })
}

interface TableInfoRow {
  cid: number
  name: string
  type: string
  notnull: number
  dflt_value: string | null
  pk: number
}

function rowidCandidate(columns: DatabaseColumn[]): string | null {
  const names = new Set(columns.map((c) => c.name.toLowerCase()))
  for (const candidate of ['rowid', '_rowid_', 'oid']) {
    if (!names.has(candidate)) return candidate
  }
  return null
}

function uniqueColumnsForTable(db: DatabaseSync, tableName: string): Set<string> {
  const unique = new Set<string>()
  const indexes = db
    .prepare(`PRAGMA index_list(${quoteIdent(tableName)})`)
    .all() as unknown as Array<{ name: string; unique?: number }>
  for (const index of indexes) {
    if (!index.unique) continue
    const info = db
      .prepare(`PRAGMA index_info(${quoteIdent(index.name)})`)
      .all() as unknown as Array<{ name: string | null }>
    const cols = info.map((i) => i.name).filter((name): name is string => typeof name === 'string')
    if (cols.length === 1) unique.add(cols[0])
  }
  return unique
}

function loadSchema(db: DatabaseSync, dbId: string): DatabaseSchema {
  const rows = db
    .prepare(
      "SELECT name, type, sql FROM sqlite_master WHERE type IN ('table', 'view') ORDER BY name COLLATE NOCASE"
    )
    .all() as unknown as Array<{ name: string; type: string; sql: string | null }>
  const tables: DatabaseObject[] = []
  const views: DatabaseObject[] = []

  for (const row of rows) {
    const lower = row.name.toLowerCase()
    if (lower.startsWith('sqlite_') || lower.startsWith('_ptnotes_')) continue
    const info = db
      .prepare(`PRAGMA table_info(${quoteIdent(row.name)})`)
      .all() as unknown as TableInfoRow[]
    const primaryKey = info
      .filter((c) => c.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((c) => c.name)
    const kind = row.type === 'view' ? 'view' : 'table'
    const withoutRowid = kind === 'table' && /WITHOUT\s+ROWID/i.test(row.sql ?? '')
    const rowidAliasPk =
      kind === 'table' &&
      !withoutRowid &&
      primaryKey.length === 1 &&
      info.some(
        (c) => c.name === primaryKey[0] && (c.type ?? '').trim().toUpperCase() === 'INTEGER'
      )
    const uniqueColumns = kind === 'table' ? uniqueColumnsForTable(db, row.name) : new Set<string>()
    const columns: DatabaseColumn[] = info.map((c) => ({
      name: c.name,
      type: c.type ?? '',
      logicalType: logicalTypeFromDeclared(c.type ?? ''),
      notNull: !!c.notnull,
      defaultValue: c.dflt_value ?? null,
      primaryKey: c.pk > 0,
      primaryKeyOrder: c.pk > 0 ? c.pk : 0,
      autoIncrement: rowidAliasPk && c.name === primaryKey[0],
      unique: kind === 'table' && c.pk === 0 && uniqueColumns.has(c.name)
    }))
    const rowid = kind === 'table' && !withoutRowid ? rowidCandidate(columns) : null

    const obj: DatabaseObject = {
      name: row.name,
      kind,
      columns,
      primaryKey,
      withoutRowid,
      editable: kind === 'table' && (primaryKey.length > 0 || rowid !== null),
      rowidName: rowid,
      sql: row.sql
    }
    if (kind === 'table') tables.push(obj)
    else views.push(obj)
  }

  return { database: dbId, tables, views }
}

function normalizeCell(value: unknown): DatabaseCell {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' || typeof value === 'number') return value
  if (typeof value === 'bigint') {
    const num = Number(value)
    return Number.isSafeInteger(num) ? num : value.toString()
  }
  if (value instanceof Uint8Array) return { blobSize: value.byteLength }
  if (value instanceof ArrayBuffer) return { blobSize: value.byteLength }
  if (typeof value === 'boolean') return value ? 1 : 0
  return String(value)
}

const BLOB_IMAGE_PREVIEW_MAX = 2 * 1024 * 1024
const BLOB_TEXT_PREVIEW_MAX = 64 * 1024
const BLOB_HEX_PREVIEW_MAX = 256

function detectImageMime(bytes: Uint8Array): string | null {
  const starts = (sig: number[], offset = 0): boolean =>
    sig.every((byte, index) => bytes[offset + index] === byte)
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (starts([0x47, 0x49, 0x46, 0x38])) return 'image/gif'
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) {
    return 'image/webp'
  }
  if (starts([0x42, 0x4d])) return 'image/bmp'
  if (starts([0x00, 0x00, 0x01, 0x00])) return 'image/x-icon'
  return null
}

function looksLikeSvg(bytes: Uint8Array): boolean {
  const head = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 1024)))
    .toString('utf8')
    .trimStart()
  return head.startsWith('<') && /<svg[\s>]/i.test(head)
}

function decodePreviewText(bytes: Uint8Array): { text: string; truncated: boolean } | null {
  const sample = bytes.subarray(0, Math.min(bytes.length, 4096))
  for (const byte of sample) {
    if (byte === 0) return null
    if (byte < 0x09 || (byte > 0x0d && byte < 0x20 && byte !== 0x1b)) return null
  }
  const truncated = bytes.length > BLOB_TEXT_PREVIEW_MAX
  const slice = bytes.subarray(0, Math.min(bytes.length, BLOB_TEXT_PREVIEW_MAX))
  for (let trim = 0; trim <= (truncated ? 3 : 0); trim++) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(
        trim > 0 ? slice.subarray(0, slice.length - trim) : slice
      )
      return { text, truncated }
    } catch {
      // A truncated multibyte sequence at the slice boundary is retried with fewer bytes.
    }
  }
  return null
}

function hexPreview(bytes: Uint8Array, limit = BLOB_HEX_PREVIEW_MAX): string {
  const length = Math.min(bytes.length, limit)
  const lines: string[] = []
  for (let offset = 0; offset < length; offset += 16) {
    const chunk = bytes.subarray(offset, Math.min(offset + 16, length))
    const hex = Array.from(chunk, (byte) => byte.toString(16).padStart(2, '0'))
      .join(' ')
      .padEnd(47, ' ')
    const ascii = Array.from(chunk, (byte) =>
      byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : '.'
    ).join('')
    lines.push(`${offset.toString(16).padStart(8, '0')}  ${hex}  ${ascii}`)
  }
  if (bytes.length > limit) lines.push(`… ${bytes.length - limit} more bytes`)
  return lines.join('\n')
}

function previewBlob(column: string, value: unknown): DatabaseBlobPreview {
  let bytes: Uint8Array
  if (value instanceof Uint8Array) bytes = value
  else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value)
  else throw new Error('This value is not binary data.')
  const size = bytes.byteLength
  const imageMime = detectImageMime(bytes) ?? (looksLikeSvg(bytes) ? 'image/svg+xml' : null)
  if (imageMime) {
    if (size <= BLOB_IMAGE_PREVIEW_MAX) {
      return {
        column,
        size,
        kind: 'image',
        mime: imageMime,
        dataUrl: `data:${imageMime};base64,${Buffer.from(bytes).toString('base64')}`,
        truncated: false
      }
    }
    return {
      column,
      size,
      kind: 'binary',
      mime: imageMime,
      text: `Image is too large to preview (${size} bytes).\n\n${hexPreview(bytes)}`,
      truncated: true
    }
  }
  const text = decodePreviewText(bytes)
  if (text) {
    return {
      column,
      size,
      kind: 'text',
      mime: 'text/plain',
      text: text.text,
      truncated: text.truncated
    }
  }
  return {
    column,
    size,
    kind: 'binary',
    mime: 'application/octet-stream',
    text: hexPreview(bytes),
    truncated: size > BLOB_HEX_PREVIEW_MAX
  }
}

function normalizeKeyValue(value: unknown): DatabaseSqlParam {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' || typeof value === 'number') return value
  if (typeof value === 'bigint') {
    const num = Number(value)
    return Number.isSafeInteger(num) ? num : value.toString()
  }
  if (typeof value === 'boolean') return value ? 1 : 0
  return null
}

function metaCounts(db: DatabaseSync): { tableCount: number; viewCount: number } {
  const rows = db
    .prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view')")
    .all() as unknown as Array<{ name: string; type: string }>
  let tableCount = 0
  let viewCount = 0
  for (const row of rows) {
    const lower = row.name.toLowerCase()
    if (lower.startsWith('sqlite_') || lower.startsWith('_ptnotes_')) continue
    if (row.type === 'view') viewCount++
    else tableCount++
  }
  return { tableCount, viewCount }
}

const SAVED_QUERY_TABLE = '_ptnotes_queries'
const FORMS_TABLE = '_ptnotes_forms_v1'

function savedQueryTableExists(db: DatabaseSync): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(SAVED_QUERY_TABLE) as unknown as { name?: string } | undefined
  return !!row
}

function ensureSavedQueryTable(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS ${quoteIdent(SAVED_QUERY_TABLE)} (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  sql TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`)
}

interface SavedQueryRow {
  id: string
  name: string
  sql: string
  created_at: number | bigint
  updated_at: number | bigint
}

function mapSavedQuery(row: SavedQueryRow): DatabaseSavedQuery {
  return {
    id: row.id,
    name: row.name,
    sql: row.sql,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at)
  }
}

function listSavedQueries(db: DatabaseSync): DatabaseSavedQuery[] {
  if (!savedQueryTableExists(db)) return []
  const rows = db
    .prepare(
      `SELECT id, name, sql, created_at, updated_at FROM ${quoteIdent(SAVED_QUERY_TABLE)} ORDER BY name COLLATE NOCASE`
    )
    .all() as unknown as SavedQueryRow[]
  return rows.map(mapSavedQuery)
}

function saveSavedQuery(db: DatabaseSync, input: DatabaseSaveQueryInput): DatabaseSavedQuery[] {
  const name = validateDatabaseIdentifier(String(input.name ?? '').trim(), 'Query name')
  const sql = normalizeSqlStatement(String(input.sql ?? ''))
  const requestedId = String(input.id ?? '').trim()
  ensureSavedQueryTable(db)
  const existingByName = db
    .prepare(
      `SELECT id FROM ${quoteIdent(SAVED_QUERY_TABLE)} WHERE name = ? COLLATE NOCASE AND id <> ?`
    )
    .get(name, requestedId) as unknown as { id?: string } | undefined
  if (existingByName) {
    throw new Error(`A saved query named "${name}" already exists.`)
  }
  const now = Date.now()
  if (requestedId) {
    const info = db
      .prepare(
        `UPDATE ${quoteIdent(SAVED_QUERY_TABLE)} SET name = ?, sql = ?, updated_at = ? WHERE id = ?`
      )
      .run(name, sql, now, requestedId)
    if (Number(info.changes) === 0) throw new Error('Saved query not found.')
  } else {
    db.prepare(
      `INSERT INTO ${quoteIdent(SAVED_QUERY_TABLE)} (id, name, sql, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`
    ).run(randomUUID(), name, sql, now, now)
  }
  return listSavedQueries(db)
}

function deleteSavedQuery(db: DatabaseSync, id: string): DatabaseSavedQuery[] {
  const clean = String(id ?? '').trim()
  if (!clean) throw new Error('Saved query not found.')
  if (!savedQueryTableExists(db)) throw new Error('Saved query not found.')
  db.prepare(`DELETE FROM ${quoteIdent(SAVED_QUERY_TABLE)} WHERE id = ?`).run(clean)
  return listSavedQueries(db)
}

interface FormRow {
  id: string
  name: string
  object_name: string
  layout: string
  created_at: number | bigint
  updated_at: number | bigint
}

function formsTableExists(db: DatabaseSync): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(FORMS_TABLE) as unknown as { name?: string } | undefined
  return !!row
}

function ensureFormsTable(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS ${quoteIdent(FORMS_TABLE)} (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  object_name TEXT NOT NULL,
  layout TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`)
}

function mapStoredForm(row: FormRow): DatabaseForm | null {
  const layout = parseStoredFormLayout(row.layout)
  if (!layout) return null
  return {
    id: row.id,
    name: row.name,
    object: row.object_name,
    layout,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at)
  }
}

function listForms(db: DatabaseSync): DatabaseForm[] {
  if (!formsTableExists(db)) return []
  const rows = db
    .prepare(
      `SELECT id, name, object_name, layout, created_at, updated_at FROM ${quoteIdent(FORMS_TABLE)} ORDER BY name COLLATE NOCASE`
    )
    .all() as unknown as FormRow[]
  return rows.map(mapStoredForm).filter((form): form is DatabaseForm => form !== null)
}

function saveFormInPlace(
  db: DatabaseSync,
  dbId: string,
  input: DatabaseSaveFormInput
): DatabaseForm[] {
  const schema = loadSchema(db, dbId)
  const requestedId = String(input.id ?? '').trim()
  const name = validateDatabaseIdentifier(String(input.name ?? ''), 'Form name')
  if (requestedId && !formsTableExists(db)) throw new Error('Form not found.')
  const existing = requestedId
    ? (db
        .prepare(`SELECT id, object_name, layout FROM ${quoteIdent(FORMS_TABLE)} WHERE id = ?`)
        .get(requestedId) as unknown as
        { id: string; object_name: string; layout: string } | undefined)
    : undefined
  if (requestedId && !existing) throw new Error('Form not found.')
  const requestedObject = String(input.object ?? '').trim()
  if (existing && requestedObject && requestedObject !== existing.object_name) {
    throw new Error("A form's bound table cannot be changed.")
  }
  const objectName = existing ? existing.object_name : requestedObject
  const object = findDatabaseObject(schema, objectName)
  if (!object || object.kind !== 'table') throw new Error(`Table not found: ${objectName}`)
  if (!object.editable) {
    throw new Error(
      `Table "${object.name}" cannot be edited because it has no usable row identity.`
    )
  }
  const existingLayout = existing ? parseStoredFormLayout(existing.layout) : null
  const rawLayout = input.layout ?? existingLayout ?? createEmptyFormLayout()
  const layout = normalizeFormLayout(rawLayout)
  const layoutJson = serializeFormLayout(layout)
  ensureFormsTable(db)
  const existingByName = db
    .prepare(`SELECT id FROM ${quoteIdent(FORMS_TABLE)} WHERE name = ? COLLATE NOCASE AND id <> ?`)
    .get(name, requestedId) as unknown as { id?: string } | undefined
  if (existingByName) {
    throw new Error(`A form named "${name}" already exists.`)
  }
  const now = Date.now()
  if (existing) {
    db.prepare(
      `UPDATE ${quoteIdent(FORMS_TABLE)} SET name = ?, layout = ?, updated_at = ? WHERE id = ?`
    ).run(name, layoutJson, now, requestedId)
  } else {
    db.prepare(
      `INSERT INTO ${quoteIdent(FORMS_TABLE)} (id, name, object_name, layout, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(randomUUID(), name, object.name, layoutJson, now, now)
  }
  return listForms(db)
}

function renameFormInPlace(db: DatabaseSync, id: string, rawName: string): DatabaseForm[] {
  const clean = String(id ?? '').trim()
  if (!clean) throw new Error('Form not found.')
  if (!formsTableExists(db)) throw new Error('Form not found.')
  const existing = db
    .prepare(`SELECT id FROM ${quoteIdent(FORMS_TABLE)} WHERE id = ?`)
    .get(clean) as unknown as { id?: string } | undefined
  if (!existing) throw new Error('Form not found.')
  const name = validateDatabaseIdentifier(String(rawName ?? ''), 'Form name')
  const duplicate = db
    .prepare(`SELECT id FROM ${quoteIdent(FORMS_TABLE)} WHERE name = ? COLLATE NOCASE AND id <> ?`)
    .get(name, clean) as unknown as { id?: string } | undefined
  if (duplicate) throw new Error(`A form named "${name}" already exists.`)
  db.prepare(`UPDATE ${quoteIdent(FORMS_TABLE)} SET name = ?, updated_at = ? WHERE id = ?`).run(
    name,
    Date.now(),
    clean
  )
  return listForms(db)
}

function deleteFormInPlace(db: DatabaseSync, id: string): DatabaseForm[] {
  const clean = String(id ?? '').trim()
  if (!clean) throw new Error('Form not found.')
  if (!formsTableExists(db)) throw new Error('Form not found.')
  db.prepare(`DELETE FROM ${quoteIdent(FORMS_TABLE)} WHERE id = ?`).run(clean)
  return listForms(db)
}

function updateFormsBoundObject(db: DatabaseSync, oldName: string, newName: string | null): void {
  if (!formsTableExists(db)) return
  if (newName === null) {
    db.prepare(`DELETE FROM ${quoteIdent(FORMS_TABLE)} WHERE object_name = ?`).run(oldName)
  } else {
    db.prepare(`UPDATE ${quoteIdent(FORMS_TABLE)} SET object_name = ? WHERE object_name = ?`).run(
      newName,
      oldName
    )
  }
}

function withInternalAccess<T>(db: DatabaseSync, fn: () => T): T {
  db.setAuthorizer(null)
  try {
    return fn()
  } finally {
    installAuthorizer(db)
  }
}

function runFormOptionQuery(
  db: DatabaseSync,
  input: DatabaseFormOptionQueryInput
): DatabaseFormOptionQueryResult {
  const statement = normalizeSqlStatement(String(input.sql ?? ''))
  if (!isFormOptionQuerySql(statement)) {
    throw new Error('Option queries must be a single SELECT or WITH statement.')
  }
  const parsed = parseSqlPlaceholders(statement)
  if (parsed.hasUnsupported) {
    throw new Error('Use named placeholders like :column_name in option queries.')
  }
  const rawParams = input.params && typeof input.params === 'object' ? input.params : {}
  const bind: Record<string, DatabaseSqlParam> = {}
  for (const name of parsed.names) {
    const raw = rawParams[name]
    if (raw === null || raw === undefined) bind[`:${name}`] = null
    else if (typeof raw === 'string') bind[`:${name}`] = raw
    else if (typeof raw === 'number' && Number.isFinite(raw)) bind[`:${name}`] = raw
    else if (typeof raw === 'boolean') bind[`:${name}`] = raw ? 1 : 0
    else bind[`:${name}`] = null
  }
  const stmt = db.prepare(statement)
  const columns = stmt.columns().map((column) => column.name)
  if (columns.length < 1 || columns.length > 2) {
    throw new Error('Option queries must return one or two columns.')
  }
  if (input.prepareOnly) return { columns, rows: [], truncated: false }
  const rawLimit = Number(input.limit)
  const limit = Number.isFinite(rawLimit)
    ? Math.min(FORM_OPTION_QUERY_MAX_LIMIT, Math.max(1, Math.trunc(rawLimit)))
    : FORM_OPTION_QUERY_DEFAULT_LIMIT
  stmt.setReturnArrays(true)
  const rows: DatabaseCell[][] = []
  let truncated = false
  const iterable = parsed.names.length > 0 ? stmt.iterate(bind) : stmt.iterate()
  for (const raw of iterable) {
    if (rows.length >= limit) {
      truncated = true
      break
    }
    rows.push((raw as unknown as unknown[]).map(normalizeCell))
  }
  return { columns, rows, truncated }
}

function runSqlStatement(db: DatabaseSync, sql: string): DatabaseSqlResult {
  const statement = normalizeSqlStatement(sql)
  const hasWrite = isPotentiallyWriteSql(statement)
  const stmt = db.prepare(statement)
  const columns = stmt.columns().map((c) => c.name)
  if (columns.length > 0) {
    stmt.setReturnArrays(true)
    const rows: DatabaseCell[][] = []
    let truncated = false
    for (const raw of stmt.iterate()) {
      if (rows.length >= DATABASE_SQL_MAX_ROWS) {
        truncated = true
        break
      }
      rows.push((raw as unknown as unknown[]).map(normalizeCell))
    }
    return { columns, rows, changes: 0, hasWrite, truncated }
  }
  const info = stmt.run()
  return {
    columns: [],
    rows: [],
    changes: Number(info.changes),
    hasWrite,
    truncated: false
  }
}

function saveViewInPlace(
  db: DatabaseSync,
  dbId: string,
  input: DatabaseSaveViewInput
): DatabaseSchema {
  const schema = loadSchema(db, dbId)
  const oldName = String(input.object ?? '').trim()
  const oldObj = oldName ? findDatabaseObject(schema, oldName) : undefined
  if (oldName && !oldObj) throw new Error(`View not found: ${oldName}`)
  if (oldObj && oldObj.kind !== 'view') throw new Error('Tables cannot be edited as views.')
  const newName = validateDatabaseIdentifier(input.name, 'View name')
  const conflict = [...schema.tables, ...schema.views].find(
    (o) => o.name !== oldObj?.name && o.name.toLowerCase() === newName.toLowerCase()
  )
  if (conflict) throw new Error(`A table or view named "${newName}" already exists.`)
  const createSql = buildCreateViewSql(newName, input.select)

  db.exec('BEGIN IMMEDIATE')
  let committed = false
  try {
    if (oldObj) db.exec(`DROP VIEW ${quoteIdent(oldObj.name)}`)
    db.exec(createSql)
    if (oldObj && oldObj.name !== newName) {
      withInternalAccess(db, () => updateFormsBoundObject(db, oldObj.name, newName))
    }
    db.exec('COMMIT')
    committed = true
  } finally {
    if (!committed) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // The transaction may already be rolled back by SQLite.
      }
    }
  }
  return loadSchema(db, dbId)
}

function deleteViewInPlace(db: DatabaseSync, dbId: string, name: string): DatabaseSchema {
  const schema = loadSchema(db, dbId)
  const wanted = String(name ?? '').trim()
  const obj = findDatabaseObject(schema, wanted)
  if (!obj) throw new Error(`View not found: ${wanted}`)
  if (obj.kind !== 'view') throw new Error('Only views can be deleted here.')
  db.exec(`DROP VIEW ${quoteIdent(obj.name)}`)
  withInternalAccess(db, () => updateFormsBoundObject(db, obj.name, null))
  return loadSchema(db, dbId)
}

function openConfigured(
  dbPath: string,
  opts: { create?: boolean; readOnly?: boolean; foreignKeys?: boolean }
): DatabaseSync {
  if (!opts.create && !existsSync(dbPath)) {
    throw new Error('Database not found.')
  }
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA busy_timeout = 5000;')
  db.exec('PRAGMA journal_mode = DELETE;')
  if (opts.foreignKeys !== false) db.exec('PRAGMA foreign_keys = ON;')
  if (opts.readOnly) db.exec('PRAGMA query_only = ON;')
  return db
}

let tempTableCounter = 0

function nextTempTableName(schema: DatabaseSchema): string {
  const existing = new Set([...schema.tables, ...schema.views].map((o) => o.name.toLowerCase()))
  let name = ''
  do {
    name = `__ptnotes_rebuild_${Date.now().toString(36)}_${tempTableCounter++}`
  } while (existing.has(name.toLowerCase()) || name.length > 60)
  return name
}

/** Run an internal table rename without SQLite re-validating dependent views. */
function withLegacyAlterTable<T>(db: DatabaseSync, fn: () => T): T {
  db.setAuthorizer(null)
  let previous = 0
  try {
    const row = db.prepare('PRAGMA legacy_alter_table').get() as unknown as
      { legacy_alter_table?: number | bigint } | undefined
    previous = Number(row?.legacy_alter_table ?? 0)
    if (!previous) db.exec('PRAGMA legacy_alter_table = ON')
    return fn()
  } finally {
    try {
      if (!previous) db.exec('PRAGMA legacy_alter_table = OFF')
    } finally {
      installAuthorizer(db)
    }
  }
}

function alterTableInPlace(
  db: DatabaseSync,
  dbId: string,
  input: DatabaseAlterTableInput
): DatabaseSchema {
  const schema = loadSchema(db, dbId)
  const oldName = String(input.object ?? '').trim()
  const oldObj = findDatabaseObject(schema, oldName)
  if (!oldObj) throw new Error(`Table not found: ${input.object}`)
  if (oldObj.kind !== 'table') throw new Error('Views cannot be edited.')

  const newName = validateDatabaseIdentifier(input.name, 'Table name')
  const conflict = [...schema.tables, ...schema.views].find(
    (o) => o.name !== oldObj.name && o.name.toLowerCase() === newName.toLowerCase()
  )
  if (conflict) throw new Error(`A table or view named "${newName}" already exists.`)

  const defs = input.columns ?? []
  if (defs.length === 0) throw new Error('A table needs at least one column.')

  const oldByName = new Map(oldObj.columns.map((c) => [c.name, c]))
  const oldByLower = new Map(oldObj.columns.map((c) => [c.name.toLowerCase(), c]))
  const usedSources = new Set<string>()
  const cleanColumns: Array<DatabaseAlterColumnDef & { name: string }> = []
  for (const raw of defs) {
    const name = validateDatabaseIdentifier(raw.name, 'Column name')
    const sourceRaw = raw.sourceName == null ? '' : String(raw.sourceName).trim()
    let sourceName: string | null = null
    if (sourceRaw) {
      const oldCol = oldByName.get(sourceRaw) ?? oldByLower.get(sourceRaw.toLowerCase())
      if (!oldCol) throw new Error(`Original column not found: ${sourceRaw}`)
      if (usedSources.has(oldCol.name)) {
        throw new Error(`Column "${oldCol.name}" is mapped more than once.`)
      }
      usedSources.add(oldCol.name)
      sourceName = oldCol.name
    }
    cleanColumns.push({ ...raw, name, sourceName })
  }

  const rowCountRow = db
    .prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(oldObj.name)}`)
    .get() as unknown as { n?: number | bigint } | undefined
  const rowCount = Number(rowCountRow?.n ?? 0)
  if (rowCount > 0) {
    for (const col of cleanColumns) {
      if (col.sourceName) continue
      const hasDefault =
        typeof col.defaultValue === 'string' &&
        col.defaultValue.trim() !== '' &&
        col.defaultValue.trim().toUpperCase() !== 'NULL'
      if ((col.notNull || col.primaryKey) && !col.autoIncrement && !hasDefault) {
        throw new Error(
          `New column "${col.name}" is required and needs a default value for the existing rows.`
        )
      }
    }
  }

  const tempName = nextTempTableName(schema)
  const createSql = buildCreateTableSql({
    name: tempName,
    columns: cleanColumns.map(({ sourceName: _source, ...def }) => def)
  })
  const mapped = cleanColumns.filter(
    (c): c is DatabaseAlterColumnDef & { name: string; sourceName: string } =>
      typeof c.sourceName === 'string'
  )
  const newCols = mapped.map((c) => quoteIdent(c.name)).join(', ')
  const oldCols = mapped.map((c) => quoteIdent(c.sourceName)).join(', ')

  db.exec('BEGIN IMMEDIATE')
  let committed = false
  try {
    // Rename first so SQLite updates references in dependent views/triggers.
    if (newName !== oldObj.name) {
      db.exec(`ALTER TABLE ${quoteIdent(oldObj.name)} RENAME TO ${quoteIdent(newName)}`)
    }
    db.exec(createSql)
    if (mapped.length > 0) {
      db.exec(
        `INSERT INTO ${quoteIdent(tempName)} (${newCols}) SELECT ${oldCols} FROM ${quoteIdent(newName)}`
      )
    } else {
      for (let i = 0; i < rowCount; i++) {
        db.exec(`INSERT INTO ${quoteIdent(tempName)} DEFAULT VALUES`)
      }
    }
    db.exec(`DROP TABLE ${quoteIdent(newName)}`)
    withLegacyAlterTable(db, () =>
      db.exec(`ALTER TABLE ${quoteIdent(tempName)} RENAME TO ${quoteIdent(newName)}`)
    )
    const fkProblems = db.prepare('PRAGMA foreign_key_check').all() as unknown[]
    if (fkProblems.length > 0) {
      throw new Error('This change would break a relationship between tables.')
    }
    if (newName !== oldObj.name) {
      withInternalAccess(db, () => updateFormsBoundObject(db, oldObj.name, newName))
    }
    db.exec('COMMIT')
    committed = true
  } finally {
    if (!committed) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // The transaction may already be rolled back by SQLite.
      }
    }
  }
  return loadSchema(db, dbId)
}

/**
 * Run one database operation on a single open/close cycle. Safe to call from
 * the utility-process worker or directly in plain-Node tests.
 */
export function executeDatabaseOp(dbPath: string, op: DatabaseOp): unknown {
  const dbId = basename(dbPath).replace(/\.db$/i, '')
  if (op.kind === 'init') {
    const db = openConfigured(dbPath, { create: true })
    try {
      installAuthorizer(db)
      return null
    } finally {
      db.close()
    }
  }

  const internalOp =
    op.kind === 'queriesList' ||
    op.kind === 'saveQuery' ||
    op.kind === 'deleteQuery' ||
    op.kind === 'formsList' ||
    op.kind === 'saveForm' ||
    op.kind === 'renameForm' ||
    op.kind === 'deleteForm'
  const sqlReadOnly = op.kind === 'sql' && !isPotentiallyWriteSql(op.sql)
  const readOnly =
    op.kind === 'meta' ||
    op.kind === 'schema' ||
    op.kind === 'query' ||
    op.kind === 'readBlob' ||
    op.kind === 'queriesList' ||
    op.kind === 'formsList' ||
    op.kind === 'formOptionQuery' ||
    sqlReadOnly
  const db = openConfigured(dbPath, { readOnly, foreignKeys: op.kind !== 'alterTable' })
  try {
    if (op.kind === 'formOptionQuery') installReadOnlyAuthorizer(db)
    else if (!internalOp) installAuthorizer(db)
    try {
      switch (op.kind) {
        case 'meta':
          return metaCounts(db)
        case 'schema':
          return loadSchema(db, dbId)
        case 'query': {
          const schema = loadSchema(db, dbId)
          const object = findDatabaseObject(schema, op.request.object)
          if (!object) throw new Error(`Table or view not found: ${op.request.object}`)
          const usesRowId = rowKeyUsesRowid(object)
          const built = buildDataQuery(object, op.request, { includeRowId: usesRowId })
          const countRow = db.prepare(built.countSql).get(...built.countParams) as unknown as
            { total?: number | bigint } | undefined
          const total = Number(countRow?.total ?? 0)
          const stmt = db.prepare(built.sql)
          stmt.setReturnArrays(true)
          const columnMeta = stmt.columns()
          const rawRows = stmt.all(...built.params) as unknown as unknown[][]
          const rawColumns =
            columnMeta.length > 0
              ? columnMeta.map((c) => c.name)
              : usesRowId
                ? [...built.columns, '__ptnotes_rowid']
                : built.columns
          const displayColumns =
            usesRowId && rawColumns.length > built.columns.length
              ? rawColumns.slice(0, built.columns.length)
              : rawColumns
          const rows = rawRows.map((row) =>
            (usesRowId ? row.slice(0, row.length - 1) : row).map(normalizeCell)
          )
          const pkIndexes = object.primaryKey.map((name) => rawColumns.indexOf(name))
          const rowKeys = rawRows.map((row) => {
            if (object.kind !== 'table' || !object.editable) return []
            if (usesRowId) return [normalizeKeyValue(row[row.length - 1])]
            return pkIndexes.map((i) => normalizeKeyValue(i >= 0 ? row[i] : null))
          })
          const result: DatabaseQueryResult = {
            columns: displayColumns,
            rows,
            total,
            limit: built.limit,
            offset: built.offset,
            hasMore: built.offset + rows.length < total,
            rowKeys
          }
          return result
        }
        case 'createTable': {
          const schema = loadSchema(db, dbId)
          const wantedName = String(op.input.name ?? '').trim()
          const existing = findDatabaseObject(schema, wantedName)
          if (
            existing ||
            [...schema.tables, ...schema.views].some(
              (o) => o.name.toLowerCase() === wantedName.toLowerCase()
            )
          ) {
            throw new Error(`A table or view named "${wantedName}" already exists.`)
          }
          const sql = buildCreateTableSql(op.input)
          db.exec(sql)
          return loadSchema(db, dbId)
        }
        case 'insertRow': {
          const schema = loadSchema(db, dbId)
          const object = findDatabaseObject(schema, op.input.object)
          if (!object) throw new Error(`Table not found: ${op.input.object}`)
          const built = buildInsertRowSql(object, op.input.values)
          const info = db.prepare(built.sql).run(...built.params)
          return { changes: Number(info.changes) }
        }
        case 'updateRow': {
          const schema = loadSchema(db, dbId)
          const object = findDatabaseObject(schema, op.input.object)
          if (!object) throw new Error(`Table not found: ${op.input.object}`)
          const built = buildUpdateRowSql(object, op.input.key, op.input.values)
          const info = db.prepare(built.sql).run(...built.params)
          return { changes: Number(info.changes) }
        }
        case 'deleteRow': {
          const schema = loadSchema(db, dbId)
          const object = findDatabaseObject(schema, op.input.object)
          if (!object) throw new Error(`Table not found: ${op.input.object}`)
          const built = buildDeleteRowSql(object, op.input.key)
          const info = db.prepare(built.sql).run(...built.params)
          return { changes: Number(info.changes) }
        }
        case 'alterTable':
          return alterTableInPlace(db, dbId, op.input)
        case 'deleteTable': {
          const schema = loadSchema(db, dbId)
          const wanted = String(op.name ?? '').trim()
          const object = findDatabaseObject(schema, wanted)
          if (!object) throw new Error(`Table or view not found: ${wanted}`)
          if (object.kind !== 'table') throw new Error('Only tables can be deleted here.')
          db.exec(`DROP TABLE ${quoteIdent(object.name)}`)
          withInternalAccess(db, () => updateFormsBoundObject(db, object.name, null))
          return loadSchema(db, dbId)
        }
        case 'readBlob': {
          const schema = loadSchema(db, dbId)
          const object = findDatabaseObject(schema, op.input.object)
          if (!object) throw new Error(`Table or view not found: ${op.input.object}`)
          const built = buildBlobReadSql(object, op.input.column, op.input.key)
          const row = db.prepare(built.sql).get(...built.params) as
            Record<string, unknown> | undefined
          if (!row) throw new Error('Row not found. It may have been deleted.')
          return previewBlob(op.input.column, row[op.input.column])
        }
        case 'sql':
          return runSqlStatement(db, op.sql)
        case 'queriesList':
          return listSavedQueries(db)
        case 'saveQuery':
          return saveSavedQuery(db, op.input)
        case 'deleteQuery':
          return deleteSavedQuery(db, op.id)
        case 'saveView':
          return saveViewInPlace(db, dbId, op.input)
        case 'deleteView':
          return deleteViewInPlace(db, dbId, op.name)
        case 'formsList':
          return listForms(db)
        case 'saveForm':
          return saveFormInPlace(db, dbId, op.input)
        case 'renameForm':
          return renameFormInPlace(db, op.id, op.name)
        case 'deleteForm':
          return deleteFormInPlace(db, op.id)
        case 'formOptionQuery':
          return runFormOptionQuery(db, op.input)
        default:
          return null
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new Error(friendlyDatabaseError(message))
    }
  } finally {
    db.close()
  }
}
