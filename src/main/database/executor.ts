import { existsSync } from 'fs'
import { basename } from 'path'
import { DatabaseSync, constants } from 'node:sqlite'
import {
  buildCreateTableSql,
  buildDataQuery,
  buildInsertRowSql,
  findDatabaseObject,
  friendlyDatabaseError,
  logicalTypeFromDeclared,
  quoteIdent,
  type DatabaseCell,
  type DatabaseColumn,
  type DatabaseObject,
  type DatabaseQueryResult,
  type DatabaseSchema
} from '@shared/database'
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
    const columns: DatabaseColumn[] = info.map((c) => ({
      name: c.name,
      type: c.type ?? '',
      logicalType: logicalTypeFromDeclared(c.type ?? ''),
      notNull: !!c.notnull,
      defaultValue: c.dflt_value ?? null,
      primaryKey: c.pk > 0,
      primaryKeyOrder: c.pk > 0 ? c.pk : 0,
      autoIncrement: rowidAliasPk && c.name === primaryKey[0]
    }))
    const rowid = kind === 'table' && !withoutRowid ? rowidCandidate(columns) : null

    const obj: DatabaseObject = {
      name: row.name,
      kind,
      columns,
      primaryKey,
      withoutRowid,
      editable: kind === 'table' && (primaryKey.length > 0 || rowid !== null),
      rowidName: rowid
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

function openConfigured(
  dbPath: string,
  opts: { create?: boolean; readOnly?: boolean }
): DatabaseSync {
  if (!opts.create && !existsSync(dbPath)) {
    throw new Error('Database not found.')
  }
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA busy_timeout = 5000;')
  db.exec('PRAGMA journal_mode = DELETE;')
  db.exec('PRAGMA foreign_keys = ON;')
  if (opts.readOnly) db.exec('PRAGMA query_only = ON;')
  return db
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

  const readOnly = op.kind === 'meta' || op.kind === 'schema' || op.kind === 'query'
  const db = openConfigured(dbPath, { readOnly })
  try {
    installAuthorizer(db)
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
          const built = buildDataQuery(object, op.request)
          const countRow = db.prepare(built.countSql).get(...built.countParams) as unknown as
            { total?: number | bigint } | undefined
          const total = Number(countRow?.total ?? 0)
          const stmt = db.prepare(built.sql)
          stmt.setReturnArrays(true)
          const columnMeta = stmt.columns()
          const rawRows = stmt.all(...built.params) as unknown as unknown[][]
          const rows = rawRows.map((row) => row.map(normalizeCell))
          const result: DatabaseQueryResult = {
            columns: columnMeta.length > 0 ? columnMeta.map((c) => c.name) : built.columns,
            rows,
            total,
            limit: built.limit,
            offset: built.offset,
            hasMore: built.offset + rows.length < total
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
