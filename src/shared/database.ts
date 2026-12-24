/** Types and pure helpers for the project database workspace (SQLite). */

export type DatabaseColumnType =
  'text' | 'longtext' | 'integer' | 'real' | 'numeric' | 'boolean' | 'date' | 'datetime' | 'blob'

export const DATABASE_COLUMN_TYPES: Array<{ id: DatabaseColumnType; label: string }> = [
  { id: 'text', label: 'Text' },
  { id: 'longtext', label: 'Long text' },
  { id: 'integer', label: 'Integer' },
  { id: 'real', label: 'Decimal' },
  { id: 'numeric', label: 'Number' },
  { id: 'boolean', label: 'Yes / No' },
  { id: 'date', label: 'Date' },
  { id: 'datetime', label: 'Date & time' },
  { id: 'blob', label: 'Binary' }
]

export interface DatabaseMeta {
  id: string
  name: string
  size: number
  modifiedAt: number
  tableCount: number
  viewCount: number
}

export interface DatabaseColumn {
  name: string
  /** Declared SQLite type, e.g. TEXT / INTEGER. */
  type: string
  logicalType: DatabaseColumnType
  notNull: boolean
  defaultValue: string | null
  primaryKey: boolean
  /** 1-based position inside a composite primary key (0 when not part of it). */
  primaryKeyOrder: number
  /** True when the value is generated automatically (INTEGER PRIMARY KEY rowid alias). */
  autoIncrement: boolean
  /** True when the column has a single-column UNIQUE constraint or unique index. */
  unique: boolean
}

export interface DatabaseObject {
  name: string
  kind: 'table' | 'view'
  columns: DatabaseColumn[]
  primaryKey: string[]
  withoutRowid: boolean
  /** True when rows can be addressed by primary key or rowid (not for views / WITHOUT ROWID without PK). */
  editable: boolean
  /** Name usable as row identity when there is no explicit primary key (null when shadowed). */
  rowidName: string | null
  /** Raw CREATE statement from sqlite_master (null when unavailable). */
  sql?: string | null
}

export interface DatabaseSchema {
  database: string
  tables: DatabaseObject[]
  views: DatabaseObject[]
}

export interface DatabaseBlobCell {
  blobSize: number
}

export type DatabaseCell = string | number | null | DatabaseBlobCell

export interface DatabaseBlobReadInput {
  object: string
  column: string
  key: DatabaseSqlParam[]
}

export interface DatabaseBlobPreview {
  column: string
  size: number
  kind: 'image' | 'text' | 'binary'
  mime: string | null
  dataUrl?: string
  text?: string
  truncated: boolean
}

export interface DatabaseBackup {
  filename: string
  label: string
  size: number
  createdAt: number
}

export const DATABASE_MAX_BACKUPS = 10

export type DatabaseFilterOp =
  | 'eq'
  | 'ne'
  | 'contains'
  | 'notContains'
  | 'startsWith'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'isNull'
  | 'notNull'
  | 'between'
  | 'in'

export interface DatabaseFilter {
  column: string
  op: DatabaseFilterOp
  value?: string | number | null
  value2?: string | number | null
  values?: Array<string | number>
}

export interface DatabaseSort {
  column: string
  direction: 'asc' | 'desc'
}

export interface DatabaseQueryRequest {
  object: string
  filters?: DatabaseFilter[]
  search?: string
  sort?: DatabaseSort[]
  limit?: number
  offset?: number
}

export interface DatabaseQueryResult {
  columns: string[]
  rows: DatabaseCell[][]
  total: number
  limit: number
  offset: number
  hasMore: boolean
  /** Row identity values (primary key columns or rowid) matching `rows`. */
  rowKeys: DatabaseSqlParam[][]
}

export interface DatabaseColumnDef {
  name: string
  type: DatabaseColumnType
  primaryKey?: boolean
  notNull?: boolean
  unique?: boolean
  autoIncrement?: boolean
  defaultValue?: string | null
}

export interface DatabaseCreateTableInput {
  name: string
  columns: DatabaseColumnDef[]
}

export interface DatabaseAlterColumnDef extends DatabaseColumnDef {
  /** Original column name on the existing table; null/omitted for a new column. */
  sourceName?: string | null
}

export interface DatabaseAlterTableInput {
  object: string
  name: string
  columns: DatabaseAlterColumnDef[]
}

export type DatabaseInputValue = string | number | boolean | null

export interface DatabaseInsertRowInput {
  object: string
  values: Record<string, DatabaseInputValue>
}

export interface DatabaseUpdateRowInput {
  object: string
  key: DatabaseSqlParam[]
  values: Record<string, DatabaseInputValue>
}

export interface DatabaseDeleteRowInput {
  object: string
  key: DatabaseSqlParam[]
}

export interface DatabaseSavedQuery {
  id: string
  name: string
  sql: string
  createdAt: number
  updatedAt: number
}

export interface DatabaseSaveQueryInput {
  id?: string | null
  name: string
  sql: string
}

export interface DatabaseSqlResult {
  columns: string[]
  rows: DatabaseCell[][]
  changes: number
  hasWrite: boolean
  truncated: boolean
}

export interface DatabaseSaveViewInput {
  object?: string | null
  name: string
  select: string
}

export type DatabaseSqlParam = string | number | null

export const DATABASE_QUERY_DEFAULT_LIMIT = 100
export const DATABASE_QUERY_MAX_LIMIT = 500
export const DATABASE_SQL_MAX_ROWS = 500
export const DATABASE_SQL_MAX_LENGTH = 100_000

const RESERVED_PREFIXES = ['sqlite_', '_ptnotes_']

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 32 || code === 127) return true
  }
  return false
}

export function isReservedDatabaseIdentifier(name: string): boolean {
  const lower = name.trim().toLowerCase()
  return RESERVED_PREFIXES.some((prefix) => lower.startsWith(prefix))
}

export function validateDatabaseId(id: string): string {
  const clean = String(id ?? '').trim()
  if (
    !clean ||
    clean === '.' ||
    clean === '..' ||
    clean.startsWith('.') ||
    clean.length > 80 ||
    clean.includes('/') ||
    clean.includes('\\') ||
    hasControlChars(clean) ||
    isReservedDatabaseIdentifier(clean)
  ) {
    throw new Error(`Invalid database id: ${id}`)
  }
  return clean
}

/** Validate a SQL identifier (table/column name). Names may contain spaces; they are always quoted. */
export function validateDatabaseIdentifier(name: string, kind = 'Name'): string {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error(`${kind} is required.`)
  if (clean.length > 64) throw new Error(`${kind} must be 64 characters or fewer.`)
  if (hasControlChars(clean)) throw new Error(`${kind} contains invalid characters.`)
  if (isReservedDatabaseIdentifier(clean)) {
    throw new Error(`${kind} uses a reserved prefix (sqlite_ or _ptnotes_).`)
  }
  return clean
}

export function validateDatabaseBackupFilename(filename: string): string {
  const clean = String(filename ?? '').trim()
  if (
    !clean ||
    clean.length > 160 ||
    clean === '.' ||
    clean === '..' ||
    clean.startsWith('.') ||
    clean.includes('/') ||
    clean.includes('\\') ||
    hasControlChars(clean) ||
    !clean.toLowerCase().endsWith('.db')
  ) {
    throw new Error('Invalid backup filename.')
  }
  return clean
}

const BACKUP_NAME_PATTERN = /^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-(\d{3})Z(?:-(.*))?$/

export function parseDatabaseBackupFilename(filename: string): {
  label: string
  createdAt: number | null
} {
  const base = String(filename ?? '').replace(/\.db$/i, '')
  const match = base.match(BACKUP_NAME_PATTERN)
  if (!match) return { label: base || 'backup', createdAt: null }
  const time = Date.parse(`${match[1]}:${match[2]}:${match[3]}.${match[4]}Z`)
  return {
    label: match[5] || 'backup',
    createdAt: Number.isFinite(time) ? time : null
  }
}

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

function hasUnquotedSemicolon(sql: string): boolean {
  let i = 0
  while (i < sql.length) {
    const ch = sql[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      i++
      while (i < sql.length) {
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            i += 2
            continue
          }
          i++
          break
        }
        i++
      }
      continue
    }
    if (ch === '[') {
      i++
      while (i < sql.length) {
        if (sql[i] === ']') {
          if (sql[i + 1] === ']') {
            i += 2
            continue
          }
          i++
          break
        }
        i++
      }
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
      i += 2
      continue
    }
    if (ch === ';') return true
    i++
  }
  return false
}

/** Trim a single SQL statement and reject scripts containing more than one. */
export function normalizeSqlStatement(raw: string): string {
  let statement = String(raw ?? '').trim()
  if (!statement) throw new Error('Enter a SQL statement.')
  while (statement.endsWith(';')) statement = statement.slice(0, -1).trimEnd()
  if (!statement) throw new Error('Enter a SQL statement.')
  if (hasUnquotedSemicolon(statement)) {
    throw new Error('Run one SQL statement at a time.')
  }
  if (statement.length > DATABASE_SQL_MAX_LENGTH) {
    throw new Error('This SQL statement is too long.')
  }
  return statement
}

function skipSqlSpaceAndComments(sql: string, start: number): number {
  let i = start
  while (i < sql.length) {
    const ch = sql[i]
    if (/\s/.test(ch)) {
      i++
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
    break
  }
  return i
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

function readSqlWord(sql: string, start: number): { word: string; end: number } {
  const i = skipSqlSpaceAndComments(sql, start)
  let j = i
  while (j < sql.length && /[A-Za-z_]/.test(sql[j])) j++
  return { word: sql.slice(i, j).toUpperCase(), end: j }
}

function skipSqlIdentifier(sql: string, start: number): number {
  const i = skipSqlSpaceAndComments(sql, start)
  const ch = sql[i]
  if (ch === '"' || ch === '`' || ch === '[') return skipSqlQuoted(sql, i)
  let j = i
  while (j < sql.length && !/[\s(),]/.test(sql[j])) j++
  return j
}

function skipSqlParenthesized(sql: string, start: number): number {
  let depth = 0
  let i = start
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
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) return i + 1
    }
    i++
  }
  return sql.length
}

function firstSqlKeyword(sql: string): string {
  const text = String(sql ?? '')
  const first = readSqlWord(text, 0)
  if (first.word !== 'WITH') return first.word
  let i = first.end
  const recursive = readSqlWord(text, i)
  if (recursive.word === 'RECURSIVE') i = recursive.end
  for (;;) {
    i = skipSqlIdentifier(text, i)
    i = skipSqlSpaceAndComments(text, i)
    if (text[i] === '(') {
      i = skipSqlParenthesized(text, i)
      i = skipSqlSpaceAndComments(text, i)
    }
    const asWord = readSqlWord(text, i)
    if (asWord.word !== 'AS') return 'WITH'
    i = asWord.end
    const modifier = readSqlWord(text, i)
    if (modifier.word === 'NOT') {
      const materialized = readSqlWord(text, modifier.end)
      if (materialized.word !== 'MATERIALIZED') return 'WITH'
      i = materialized.end
    } else if (modifier.word === 'MATERIALIZED') {
      i = modifier.end
    }
    i = skipSqlSpaceAndComments(text, i)
    if (text[i] !== '(') return 'WITH'
    i = skipSqlParenthesized(text, i)
    i = skipSqlSpaceAndComments(text, i)
    if (text[i] === ',') {
      i++
      continue
    }
    break
  }
  const main = readSqlWord(text, i)
  return main.word || 'WITH'
}

/** True when running the statement may change the database file. */
export function isPotentiallyWriteSql(sql: string): boolean {
  const keyword = firstSqlKeyword(sql)
  return !['SELECT', 'VALUES', 'EXPLAIN', 'PRAGMA'].includes(keyword)
}

export function isSelectSql(sql: string): boolean {
  return ['SELECT', 'VALUES'].includes(firstSqlKeyword(sql))
}

export function isFormOptionQuerySql(sql: string): boolean {
  const keyword = firstSqlKeyword(sql)
  return keyword === 'SELECT' || keyword === 'WITH'
}

export function buildCreateViewSql(name: string, select: string): string {
  const viewName = validateDatabaseIdentifier(name, 'View name')
  const selectSql = normalizeSqlStatement(select)
  if (!isSelectSql(selectSql)) throw new Error('A view needs a SELECT statement.')
  return `CREATE VIEW ${quoteIdent(viewName)} AS\n${selectSql}`
}

/** Extract the SELECT body from a CREATE VIEW statement produced by the app. */
export function extractViewSelectSql(createSql: string): string {
  const sql = String(createSql ?? '').trim()
  const quoted = sql.match(
    /^CREATE\s+(?:TEMP(?:ORARY)?\s+)?VIEW\s+"(?:[^"]|"")*"\s+AS\s+([\s\S]*)$/i
  )
  if (quoted) return quoted[1].trim()
  const fallback = sql.match(/^CREATE\s+(?:TEMP(?:ORARY)?\s+)?VIEW\s+[\s\S]+?\s+AS\s+([\s\S]*)$/i)
  return fallback ? fallback[1].trim() : sql
}

export function validateProjectKey(project: string): string {
  const clean = String(project ?? '').trim()
  if (
    !clean ||
    clean === '.' ||
    clean === '..' ||
    clean.includes('/') ||
    clean.includes('\\') ||
    hasControlChars(clean)
  ) {
    throw new Error(`Invalid project name: ${project}`)
  }
  return clean
}

export function sqlTypeFor(type: DatabaseColumnType): string {
  switch (type) {
    case 'text':
      return 'TEXT'
    case 'longtext':
      return 'LONGTEXT'
    case 'integer':
      return 'INTEGER'
    case 'real':
      return 'REAL'
    case 'numeric':
      return 'NUMERIC'
    case 'boolean':
      return 'BOOLEAN'
    case 'date':
      return 'DATE'
    case 'datetime':
      return 'DATETIME'
    case 'blob':
      return 'BLOB'
  }
}

export function logicalTypeFromDeclared(declared: string): DatabaseColumnType {
  const upper = declared.trim().toUpperCase()
  if (!upper) return 'blob'
  if (upper.includes('BOOL')) return 'boolean'
  if (upper.includes('DATETIME') || (upper.includes('DATE') && upper.includes('TIME'))) {
    return 'datetime'
  }
  if (upper.includes('DATE')) return 'date'
  if (upper.includes('INT')) return 'integer'
  if (upper.includes('LONGTEXT') || upper.includes('LONG TEXT')) return 'longtext'
  if (upper.includes('CHAR') || upper.includes('CLOB') || upper.includes('TEXT')) return 'text'
  if (upper.includes('REAL') || upper.includes('FLOA') || upper.includes('DOUB')) return 'real'
  if (upper.includes('BLOB')) return 'blob'
  if (upper.includes('NUM') || upper.includes('DEC')) return 'numeric'
  return 'text'
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

function isScalarParam(value: unknown): value is string | number {
  return typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))
}

/** Parse user-typed boolean filter text such as "yes", "no", "true", "1" or "0". */
export function parseBooleanFilterInput(raw: string): 0 | 1 | null {
  const value = raw.trim().toLowerCase()
  if (!value) return null
  if (value === '1' || 'yes'.startsWith(value) || 'true'.startsWith(value)) return 1
  if (value === '0' || 'no'.startsWith(value) || 'false'.startsWith(value)) return 0
  return null
}

function unquoteSingleStringLiteral(value: string): string | null {
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'")
  }
  return null
}

/** Parse a SQLite default value for a Yes/No column (1/0, Yes/No, True/False, Y/N, T/F). */
export function parseBooleanDefaultValue(raw: string | null | undefined): 0 | 1 | null {
  if (raw == null) return null
  const trimmed = String(raw).trim()
  if (!trimmed || trimmed.toUpperCase() === 'NULL') return null
  return parseBooleanFilterInput(unquoteSingleStringLiteral(trimmed) ?? trimmed)
}

/** Convert a schema default (raw SQL literal) into the text shown in an input field. */
export function defaultValueForEditor(
  type: DatabaseColumnType,
  raw: string | null | undefined
): string {
  const value = (raw ?? '').trim()
  if (!value) return ''
  const inner = unquoteSingleStringLiteral(value)
  if (type === 'boolean') {
    const parsed = parseBooleanDefaultValue(value)
    return parsed === null ? (inner ?? value) : String(parsed)
  }
  if (type === 'text' || type === 'longtext' || type === 'date' || type === 'datetime') {
    return inner ?? value
  }
  return value
}

export function findDatabaseObject(
  schema: DatabaseSchema,
  name: string
): DatabaseObject | undefined {
  return [...schema.tables, ...schema.views].find((o) => o.name === name)
}

export interface BuiltDataQuery {
  sql: string
  countSql: string
  params: DatabaseSqlParam[]
  countParams: DatabaseSqlParam[]
  limit: number
  offset: number
  columns: string[]
  hiddenRowId: boolean
}

export interface DataQueryOptions {
  includeRowId?: boolean
}

function buildWhere(
  object: DatabaseObject,
  request: DatabaseQueryRequest
): { clause: string; params: DatabaseSqlParam[] } {
  const columnsByName = new Map(object.columns.map((c) => [c.name, c]))
  const conditions: string[] = []
  const params: DatabaseSqlParam[] = []

  for (const filter of request.filters ?? []) {
    const column = columnsByName.get(filter?.column)
    if (!filter || !column) continue
    const col = quoteIdent(filter.column)
    if (
      column.logicalType === 'boolean' &&
      (filter.op === 'contains' || filter.op === 'notContains' || filter.op === 'startsWith') &&
      isScalarParam(filter.value)
    ) {
      const parsed = parseBooleanFilterInput(String(filter.value))
      if (parsed !== null) {
        const expr = `${col} = ${parsed}`
        conditions.push(filter.op === 'notContains' ? `NOT (${expr})` : expr)
        continue
      }
    }
    switch (filter.op) {
      case 'isNull':
        conditions.push(`${col} IS NULL`)
        break
      case 'notNull':
        conditions.push(`${col} IS NOT NULL`)
        break
      case 'eq':
        if (filter.value === null) conditions.push(`${col} IS NULL`)
        else if (filter.value !== undefined) {
          conditions.push(`${col} = ?`)
          params.push(filter.value)
        }
        break
      case 'ne':
        if (filter.value === null) conditions.push(`${col} IS NOT NULL`)
        else if (filter.value !== undefined) {
          conditions.push(`${col} <> ?`)
          params.push(filter.value)
        }
        break
      case 'contains':
      case 'notContains':
      case 'startsWith': {
        if (!isScalarParam(filter.value)) break
        const text = String(filter.value)
        if (!text) break
        const needle = escapeLike(text)
        const pattern = filter.op === 'startsWith' ? `${needle}%` : `%${needle}%`
        const expr = `CAST(${col} AS TEXT) LIKE ? ESCAPE '\\'`
        conditions.push(filter.op === 'notContains' ? `NOT (${expr})` : expr)
        params.push(pattern)
        break
      }
      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte': {
        if (!isScalarParam(filter.value)) break
        const op =
          filter.op === 'gt' ? '>' : filter.op === 'gte' ? '>=' : filter.op === 'lt' ? '<' : '<='
        conditions.push(`${col} ${op} ?`)
        params.push(filter.value)
        break
      }
      case 'between': {
        if (!isScalarParam(filter.value) || !isScalarParam(filter.value2)) break
        conditions.push(`${col} BETWEEN ? AND ?`)
        params.push(filter.value, filter.value2)
        break
      }
      case 'in': {
        const values = (filter.values ?? []).filter(isScalarParam)
        if (values.length === 0) break
        conditions.push(`${col} IN (${values.map(() => '?').join(', ')})`)
        params.push(...values)
        break
      }
      default:
        break
    }
  }

  const search = request.search?.trim()
  if (search) {
    const searchable = object.columns.filter((c) => c.logicalType !== 'blob')
    const boolSearch = parseBooleanFilterInput(search)
    const ors: string[] = []
    const orParams: DatabaseSqlParam[] = []
    if (searchable.length > 0) {
      const pattern = `%${escapeLike(search)}%`
      for (const c of searchable) {
        ors.push(`CAST(${quoteIdent(c.name)} AS TEXT) LIKE ? ESCAPE '\\'`)
        orParams.push(pattern)
      }
    }
    if (boolSearch !== null) {
      for (const c of object.columns.filter((col) => col.logicalType === 'boolean')) {
        ors.push(`${quoteIdent(c.name)} = ?`)
        orParams.push(boolSearch)
      }
    }
    if (ors.length > 0) {
      conditions.push(`(${ors.join(' OR ')})`)
      params.push(...orParams)
    }
  }

  return {
    clause: conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '',
    params
  }
}

export function buildDataQuery(
  object: DatabaseObject,
  request: DatabaseQueryRequest,
  options: DataQueryOptions = {}
): BuiltDataQuery {
  if (request.object !== object.name) {
    throw new Error(`Object not found: ${request.object}`)
  }
  const columns = object.columns.map((c) => c.name)
  const quotedColumns = columns.map(quoteIdent).join(', ')
  const hiddenRowId = !!(options.includeRowId && rowKeyUsesRowid(object))
  const extraSelect = hiddenRowId ? `, ${quoteIdent(object.rowidName!)} AS "__ptnotes_rowid"` : ''
  const { clause, params: whereParams } = buildWhere(object, request)

  const columnNames = new Set(columns)
  const orderParts: string[] = []
  for (const sort of request.sort ?? []) {
    if (!sort || !columnNames.has(sort.column)) continue
    orderParts.push(`${quoteIdent(sort.column)} ${sort.direction === 'desc' ? 'DESC' : 'ASC'}`)
  }
  if (orderParts.length === 0 && object.kind === 'table') {
    if (object.primaryKey.length > 0) {
      for (const col of object.primaryKey) orderParts.push(`${quoteIdent(col)} ASC`)
    } else if (object.rowidName) {
      orderParts.push(`${quoteIdent(object.rowidName)} ASC`)
    }
  }
  const orderClause = orderParts.length > 0 ? ` ORDER BY ${orderParts.join(', ')}` : ''

  const rawLimit = Number(request.limit ?? DATABASE_QUERY_DEFAULT_LIMIT)
  const limit = Number.isFinite(rawLimit)
    ? Math.min(DATABASE_QUERY_MAX_LIMIT, Math.max(1, Math.floor(rawLimit)))
    : DATABASE_QUERY_DEFAULT_LIMIT
  const rawOffset = Number(request.offset ?? 0)
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0

  const from = `FROM ${quoteIdent(object.name)}`
  return {
    sql: `SELECT ${quotedColumns}${extraSelect} ${from}${clause}${orderClause} LIMIT ? OFFSET ?`,
    countSql: `SELECT COUNT(*) AS total ${from}${clause}`,
    params: [...whereParams, limit, offset],
    countParams: whereParams,
    limit,
    offset,
    columns,
    hiddenRowId
  }
}

function normalizeDefaultValue(raw: string, type: DatabaseColumnType, columnName: string): string {
  const def = raw.trim()
  if (/[;\n\r]/.test(def)) throw new Error(`Invalid default value for "${columnName}".`)
  const upper = def.toUpperCase()
  if (type === 'boolean') {
    if (upper === 'NULL' || /^\(.*\)$/.test(def)) return def
    const parsed = parseBooleanDefaultValue(def)
    if (parsed !== null) return String(parsed)
    throw new Error(
      `Invalid default value for "${columnName}": use 1/0, Yes/No, True/False, Y/N, or T/F.`
    )
  }
  if (type === 'text' || type === 'longtext' || type === 'date' || type === 'datetime') {
    if (
      upper === 'NULL' ||
      upper.startsWith('CURRENT_') ||
      /^'.*'$/.test(def) ||
      /^\(.*\)$/.test(def) ||
      /^\w+\s*\(.*\)$/.test(def)
    ) {
      return def
    }
    return `'${def.replace(/'/g, "''")}'`
  }
  return def
}

export function buildCreateTableSql(input: DatabaseCreateTableInput): string {
  const tableName = validateDatabaseIdentifier(input.name, 'Table name')
  const defs = input.columns ?? []
  if (defs.length === 0) throw new Error('A table needs at least one column.')

  const seen = new Set<string>()
  const columns: DatabaseColumnDef[] = []
  for (const raw of defs) {
    const name = validateDatabaseIdentifier(raw.name, 'Column name')
    const key = name.toLowerCase()
    if (seen.has(key)) throw new Error(`Duplicate column name: ${name}`)
    seen.add(key)
    if (!DATABASE_COLUMN_TYPES.some((t) => t.id === raw.type)) {
      throw new Error(`Unknown column type for "${name}".`)
    }
    columns.push({ ...raw, name })
  }

  const pkColumns = columns.filter((c) => c.primaryKey)
  const autoInc = columns.filter((c) => c.autoIncrement)
  if (autoInc.length > 0) {
    if (autoInc.length > 1) throw new Error('Only one auto-increment column is allowed.')
    if (autoInc[0].type !== 'integer') {
      throw new Error('Auto-increment requires an Integer column.')
    }
    if (!autoInc[0].primaryKey || pkColumns.length !== 1) {
      throw new Error('Auto-increment requires that column to be the only primary key.')
    }
  }
  // Only an auto-increment Integer PK uses INTEGER PRIMARY KEY (rowid alias).
  // A manual Integer PK uses INT so SQLite does not auto-generate its value.
  const singlePk = pkColumns.length === 1 ? pkColumns[0] : null
  const rowidAliasPk = singlePk !== null && singlePk.type === 'integer' && !!singlePk.autoIncrement

  const parts: string[] = []
  for (const col of columns) {
    const decl =
      singlePk === col && col.type === 'integer' && !col.autoIncrement
        ? 'INT'
        : sqlTypeFor(col.type)
    const pieces = [`${quoteIdent(col.name)} ${decl}`]
    if (rowidAliasPk && col.primaryKey) {
      pieces.push('PRIMARY KEY')
      if (col.autoIncrement) pieces.push('AUTOINCREMENT')
    }
    if (col.notNull && !(rowidAliasPk && col.primaryKey)) pieces.push('NOT NULL')
    if (col.unique && !col.primaryKey) pieces.push('UNIQUE')
    if (col.type === 'boolean') pieces.push(`CHECK (${quoteIdent(col.name)} IN (0, 1))`)
    const def = col.defaultValue?.trim()
    if (def) {
      pieces.push(`DEFAULT ${normalizeDefaultValue(def, col.type, col.name)}`)
    }
    parts.push(pieces.join(' '))
  }
  if (pkColumns.length > 0 && !rowidAliasPk) {
    parts.push(`PRIMARY KEY (${pkColumns.map((c) => quoteIdent(c.name)).join(', ')})`)
  }
  return `CREATE TABLE ${quoteIdent(tableName)} (\n  ${parts.join(',\n  ')}\n)`
}

function normalizeInputValue(
  col: DatabaseColumn,
  value: DatabaseInputValue | undefined
): DatabaseSqlParam {
  if (value === null || value === undefined) return null
  if (col.logicalType === 'boolean') {
    if (typeof value === 'boolean') return value ? 1 : 0
    if (value === 0 || value === 1) return value
    if (typeof value === 'string') {
      const lower = value.trim().toLowerCase()
      if (lower === 'yes' || lower === 'true' || lower === '1') return 1
      if (lower === 'no' || lower === 'false' || lower === '0') return 0
    }
    throw new Error(`"${col.name}" must be Yes or No.`)
  }
  if (col.logicalType === 'integer') {
    const num =
      typeof value === 'number'
        ? value
        : typeof value === 'string' && /^[+-]?\d+$/.test(value.trim())
          ? Number(value.trim())
          : NaN
    if (!Number.isInteger(num)) throw new Error(`"${col.name}" must be a whole number.`)
    return num
  }
  if (col.logicalType === 'real' || col.logicalType === 'numeric') {
    const num =
      typeof value === 'number'
        ? value
        : typeof value === 'string' && value.trim() !== ''
          ? Number(value)
          : NaN
    if (!Number.isFinite(num)) throw new Error(`"${col.name}" must be a number.`)
    return num
  }
  if (typeof value === 'boolean') return value ? 1 : 0
  return value
}

export function buildInsertRowSql(
  object: DatabaseObject,
  values: Record<string, DatabaseInputValue>
): { sql: string; params: DatabaseSqlParam[] } {
  if (object.kind !== 'table') throw new Error('Views are read-only.')
  const byName = new Map(object.columns.map((c) => [c.name, c]))
  const names: string[] = []
  const params: DatabaseSqlParam[] = []
  for (const [name, value] of Object.entries(values ?? {})) {
    const col = byName.get(name)
    if (!col) continue
    names.push(name)
    params.push(normalizeInputValue(col, value))
  }
  if (names.length === 0) {
    return { sql: `INSERT INTO ${quoteIdent(object.name)} DEFAULT VALUES`, params: [] }
  }
  const placeholders = names.map(() => '?').join(', ')
  return {
    sql: `INSERT INTO ${quoteIdent(object.name)} (${names.map(quoteIdent).join(', ')}) VALUES (${placeholders})`,
    params
  }
}

export function rowKeyUsesRowid(object: DatabaseObject): boolean {
  if (object.kind !== 'table' || !object.editable) return false
  if (object.primaryKey.length === 0) return !!object.rowidName
  const hasBlobPk = object.primaryKey.some(
    (name) => object.columns.find((c) => c.name === name)?.logicalType === 'blob'
  )
  return hasBlobPk && !!object.rowidName
}

function buildRowKeyWhere(
  object: DatabaseObject,
  key: DatabaseSqlParam[]
): { clause: string; params: DatabaseSqlParam[] } {
  if (object.kind !== 'table' || !object.editable) throw new Error('Views are read-only.')
  const keys = Array.isArray(key) ? key : []
  if (!rowKeyUsesRowid(object) && object.primaryKey.length > 0) {
    if (keys.length !== object.primaryKey.length) throw new Error('Invalid row key.')
    return {
      clause: object.primaryKey.map((name) => `${quoteIdent(name)} IS ?`).join(' AND '),
      params: keys.map((value) => (value === undefined ? null : value))
    }
  }
  if (object.rowidName) {
    if (keys.length !== 1) throw new Error('Invalid row key.')
    return {
      clause: `${quoteIdent(object.rowidName)} = ?`,
      params: [keys[0] === undefined ? null : keys[0]]
    }
  }
  throw new Error('This table has no row identifier.')
}

export function buildUpdateRowSql(
  object: DatabaseObject,
  key: DatabaseSqlParam[],
  values: Record<string, DatabaseInputValue>
): { sql: string; params: DatabaseSqlParam[] } {
  const byName = new Map(object.columns.map((c) => [c.name, c]))
  const assignments: string[] = []
  const params: DatabaseSqlParam[] = []
  for (const [name, value] of Object.entries(values ?? {})) {
    const col = byName.get(name)
    if (!col) throw new Error(`Column not found: ${name}`)
    assignments.push(`${quoteIdent(name)} = ?`)
    params.push(normalizeInputValue(col, value))
  }
  if (assignments.length === 0) throw new Error('No changes provided.')
  const where = buildRowKeyWhere(object, key)
  return {
    sql: `UPDATE ${quoteIdent(object.name)} SET ${assignments.join(', ')} WHERE ${where.clause}`,
    params: [...params, ...where.params]
  }
}

export function buildDeleteRowSql(
  object: DatabaseObject,
  key: DatabaseSqlParam[]
): { sql: string; params: DatabaseSqlParam[] } {
  const where = buildRowKeyWhere(object, key)
  return {
    sql: `DELETE FROM ${quoteIdent(object.name)} WHERE ${where.clause}`,
    params: where.params
  }
}

export function buildBlobReadSql(
  object: DatabaseObject,
  column: string,
  key: DatabaseSqlParam[]
): { sql: string; params: DatabaseSqlParam[] } {
  const col = object.columns.find((c) => c.name === column)
  if (!col) throw new Error(`Column not found: ${column}`)
  const where = buildRowKeyWhere(object, key)
  return {
    sql: `SELECT ${quoteIdent(col.name)} FROM ${quoteIdent(object.name)} WHERE ${where.clause} LIMIT 1`,
    params: [...where.params]
  }
}

/** Turn raw SQLite error messages into short, field-oriented messages. */
export function friendlyDatabaseError(message: string): string {
  const raw = String(message ?? '').trim()
  const unique = raw.match(/UNIQUE constraint failed:\s*(.+)/i)
  if (unique) {
    const fields = unique[1]
      .split(',')
      .map((part) => part.trim().split('.').pop() || part.trim())
      .filter(Boolean)
    return fields.length === 1
      ? `"${fields[0]}" must be unique.`
      : `These fields must be unique together: ${fields.map((f) => `"${f}"`).join(', ')}.`
  }
  const notNull = raw.match(/NOT NULL constraint failed:\s*(.+)/i)
  if (notNull) {
    const field = notNull[1].trim().split('.').pop() || notNull[1].trim()
    return `"${field}" is required.`
  }
  if (/CHECK constraint failed/i.test(raw)) {
    const expr = raw.match(/CHECK constraint failed:\s*(.+)/i)
    return expr
      ? `Value does not satisfy the check constraint (${expr[1].trim()}).`
      : 'Value does not satisfy a check constraint.'
  }
  if (/FOREIGN KEY constraint failed/i.test(raw)) {
    return 'This change conflicts with a related record.'
  }
  if (/UNIQUE constraint failed|PRIMARY KEY/i.test(raw))
    return 'A record with this key already exists.'
  return raw.replace(/^Error:\s*/i, '')
}
