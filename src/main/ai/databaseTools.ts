import { slugify } from '@shared/slug'
import {
  DATABASE_QUERY_MAX_LIMIT,
  friendlyDatabaseError,
  isPotentiallyWriteSql,
  normalizeSqlStatement,
  type DatabaseFilter,
  type DatabaseFilterOp,
  type DatabaseMeta,
  type DatabaseObject,
  type DatabaseQueryRequest,
  type DatabaseSqlParam,
  type DatabaseSort
} from '@shared/database'
import type { FormElement } from '@shared/databaseForms'
import { DatabaseStore } from '../database/store'
import type { PTTool, ToolContext } from './tools'

const stores = new WeakMap<object, DatabaseStore>()

function storeFor(ctx: ToolContext): DatabaseStore {
  let store = stores.get(ctx.service)
  if (!store) {
    store = new DatabaseStore(() => ctx.service.root)
    stores.set(ctx.service, store)
  }
  return store
}

function projectOf(args: Record<string, unknown>, ctx: ToolContext): string {
  const p = args.project
  return typeof p === 'string' && p.trim() ? p.trim() : ctx.activeProject
}

function errorText(err: unknown): string {
  return friendlyDatabaseError(err instanceof Error ? err.message : String(err))
}

async function resolveDatabase(
  store: DatabaseStore,
  project: string,
  value: unknown
): Promise<DatabaseMeta> {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw) {
    throw new Error('A database name or id is required. Call database_schema to list databases.')
  }
  const list = await store.listDatabases(project)
  if (list.length === 0) throw new Error(`No databases found in project "${project}".`)
  const slug = slugify(raw)
  const lower = raw.toLowerCase()
  const exact =
    list.find((d) => d.id === raw) ??
    list.find((d) => d.id === slug) ??
    list.find((d) => d.id.toLowerCase() === lower || d.name.toLowerCase() === lower)
  if (exact) return exact
  const matches = list.filter(
    (d) => d.id.toLowerCase().includes(slug) || d.name.toLowerCase().includes(lower)
  )
  if (matches.length === 1) return matches[0]
  throw new Error(
    `Database "${raw}" not found in project "${project}". Available databases: ${list
      .map((d) => d.id)
      .join(', ')}`
  )
}

const FILTER_OPS: DatabaseFilterOp[] = [
  'eq',
  'ne',
  'contains',
  'notContains',
  'startsWith',
  'gt',
  'gte',
  'lt',
  'lte',
  'isNull',
  'notNull',
  'between',
  'in'
]

function scalarParam(value: unknown): DatabaseSqlParam | undefined {
  if (value === null) return null
  if (typeof value === 'string' || typeof value === 'number') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  return undefined
}

function parseQueryRequest(args: Record<string, unknown>): DatabaseQueryRequest | null {
  const object = typeof args.object === 'string' ? args.object.trim() : ''
  if (!object) return null
  const request: DatabaseQueryRequest = { object }
  if (Array.isArray(args.filters)) {
    const filters: DatabaseFilter[] = []
    for (const raw of args.filters) {
      if (!raw || typeof raw !== 'object') continue
      const item = raw as Record<string, unknown>
      const column = typeof item.column === 'string' ? item.column.trim() : ''
      const op = String(item.op ?? '') as DatabaseFilterOp
      if (!column || !FILTER_OPS.includes(op)) continue
      const filter: DatabaseFilter = { column, op }
      const value = scalarParam(item.value)
      if (value !== undefined) filter.value = value
      const value2 = scalarParam(item.value2)
      if (value2 !== undefined) filter.value2 = value2
      if (Array.isArray(item.values)) {
        filter.values = item.values
          .map(scalarParam)
          .filter((v): v is string | number => typeof v === 'string' || typeof v === 'number')
      }
      filters.push(filter)
    }
    if (filters.length > 0) request.filters = filters
  }
  if (typeof args.search === 'string' && args.search.trim()) request.search = args.search
  if (Array.isArray(args.sort)) {
    const sort: DatabaseSort[] = []
    for (const raw of args.sort) {
      if (!raw || typeof raw !== 'object') continue
      const item = raw as Record<string, unknown>
      const column = typeof item.column === 'string' ? item.column.trim() : ''
      if (!column) continue
      sort.push({ column, direction: item.direction === 'desc' ? 'desc' : 'asc' })
    }
    if (sort.length > 0) request.sort = sort
  }
  const limit = Number(args.limit)
  if (Number.isFinite(limit) && limit >= 1) {
    request.limit = Math.min(DATABASE_QUERY_MAX_LIMIT, Math.floor(limit))
  }
  const offset = Number(args.offset)
  if (Number.isFinite(offset) && offset >= 0) request.offset = Math.floor(offset)
  return request
}

function sqlPreview(sql: string): string {
  return sql.length > 1200 ? `${sql.slice(0, 1200)}…` : sql
}

export const databaseTools: PTTool[] = [
  {
    definition: {
      type: 'function',
      function: {
        name: 'database_schema',
        description:
          'Inspect the project databases workspace. Omit `database` to list every SQLite database in the project with table/view counts; pass a database id or name to get its tables, views, columns, primary keys, editable status, saved queries and bound forms. Form frames are containers whose children have x/y relative to their frame. Call this before writing SQL so you know exact table and column names.',
        parameters: {
          type: 'object',
          properties: {
            project: {
              type: 'string',
              description: 'Project name; omit to use the active project.'
            },
            database: {
              type: 'string',
              description: 'Database id or name to inspect. Omit to list databases in the project.'
            }
          }
        }
      }
    },
    async execute(args, ctx) {
      try {
        const project = projectOf(args, ctx)
        const store = storeFor(ctx)
        const rawDb = typeof args.database === 'string' ? args.database.trim() : ''
        if (!rawDb) {
          const databases = await store.listDatabases(project)
          return JSON.stringify({
            ok: true,
            project,
            databases: databases.map((d) => ({
              id: d.id,
              name: d.name,
              tableCount: d.tableCount,
              viewCount: d.viewCount,
              size: d.size,
              modifiedAt: d.modifiedAt
            }))
          })
        }
        const db = await resolveDatabase(store, project, rawDb)
        const [schema, queries, forms] = await Promise.all([
          store.schema(project, db.id),
          store.listQueries(project, db.id),
          store.listForms(project, db.id)
        ])
        const formatObject = (obj: DatabaseObject): Record<string, unknown> => ({
          name: obj.name,
          kind: obj.kind,
          editable: obj.editable,
          primaryKey: obj.primaryKey,
          rowidName: obj.rowidName,
          columns: obj.columns.map((c) => ({
            name: c.name,
            type: c.logicalType,
            sqlType: c.type,
            notNull: c.notNull,
            primaryKey: c.primaryKey,
            autoIncrement: c.autoIncrement,
            unique: c.unique,
            defaultValue: c.defaultValue
          })),
          ...(obj.kind === 'view' && obj.sql ? { sql: obj.sql } : {})
        })
        return JSON.stringify({
          ok: true,
          project,
          database: {
            id: db.id,
            name: db.name,
            size: db.size,
            modifiedAt: db.modifiedAt,
            tableCount: db.tableCount,
            viewCount: db.viewCount,
            tables: schema.tables.map(formatObject),
            views: schema.views.map(formatObject),
            savedQueries: queries.map((q) => ({ id: q.id, name: q.name, sql: q.sql })),
            forms: forms.map((f) => {
              const summarizeElement = (element: FormElement): Record<string, unknown> => ({
                kind: element.kind,
                x: element.x,
                y: element.y,
                w: element.w,
                h: element.h,
                ...(element.kind === 'label'
                  ? { column: element.props.column, text: element.props.text }
                  : element.kind === 'button'
                    ? { action: element.props.action, text: element.props.text }
                    : element.kind === 'separator'
                      ? { orientation: element.props.orientation }
                      : element.kind === 'frame'
                        ? {
                            label: element.props.label,
                            children: element.children.map(summarizeElement)
                          }
                        : 'column' in element.props
                          ? {
                              column: element.props.column,
                              label: element.props.label,
                              ...(element.kind === 'dropdown' || element.kind === 'segment'
                                ? { optionSource: element.props.options.kind }
                                : {})
                            }
                          : {})
              })
              return {
                id: f.id,
                name: f.name,
                object: f.object,
                page: f.layout.page,
                elements: f.layout.elements.map(summarizeElement)
              }
            })
          }
        })
      } catch (err) {
        return JSON.stringify({ ok: false, error: errorText(err) })
      }
    }
  },
  {
    definition: {
      type: 'function',
      function: {
        name: 'database_query',
        description:
          'Run a read-only query against a project database. Provide either `sql` (one read-only statement: SELECT, VALUES, EXPLAIN or a read-only PRAGMA) or `object` (a table/view name plus optional filters, search, sort, limit and offset for a structured row query). Writes are rejected — use database_execute for CREATE/ALTER/DROP/INSERT/UPDATE/DELETE. Results are capped at 500 rows with a `truncated` flag; BLOB values are returned as { blobSize }.',
        parameters: {
          type: 'object',
          properties: {
            project: {
              type: 'string',
              description: 'Project name; omit to use the active project.'
            },
            database: {
              type: 'string',
              description: 'Database id or name (from database_schema).'
            },
            sql: {
              type: 'string',
              description:
                'One read-only SQL statement (SELECT, VALUES, EXPLAIN or read-only PRAGMA). Mutually exclusive with `object`.'
            },
            object: {
              type: 'string',
              description:
                'Table or view name for a structured query. Mutually exclusive with `sql`.'
            },
            filters: {
              type: 'array',
              description: 'Optional filters for an object query (ANDed together).',
              items: {
                type: 'object',
                properties: {
                  column: { type: 'string' },
                  op: {
                    type: 'string',
                    enum: FILTER_OPS
                  },
                  value: { type: ['string', 'number', 'boolean', 'null'] },
                  value2: { type: ['string', 'number', 'boolean', 'null'] },
                  values: {
                    type: 'array',
                    items: { type: ['string', 'number'] }
                  }
                },
                required: ['column', 'op']
              }
            },
            search: {
              type: 'string',
              description: 'Optional search text matched across non-BLOB columns.'
            },
            sort: {
              type: 'array',
              description: 'Optional sort order for an object query.',
              items: {
                type: 'object',
                properties: {
                  column: { type: 'string' },
                  direction: { type: 'string', enum: ['asc', 'desc'] }
                },
                required: ['column']
              }
            },
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: DATABASE_QUERY_MAX_LIMIT,
              description: 'Max rows to return for an object query (default 100, max 500).'
            },
            offset: {
              type: 'integer',
              minimum: 0,
              description: 'Row offset for an object query.'
            }
          },
          required: ['database']
        }
      }
    },
    async execute(args, ctx) {
      try {
        const project = projectOf(args, ctx)
        const store = storeFor(ctx)
        const db = await resolveDatabase(store, project, args.database)
        const sql = typeof args.sql === 'string' ? args.sql.trim() : ''
        const object = typeof args.object === 'string' ? args.object.trim() : ''
        if (sql && object) {
          return JSON.stringify({
            ok: false,
            error: 'Provide either `sql` or `object`, not both.'
          })
        }
        if (sql) {
          const statement = normalizeSqlStatement(sql)
          if (isPotentiallyWriteSql(statement)) {
            return JSON.stringify({
              ok: false,
              error:
                'database_query only runs read-only statements (SELECT, VALUES, EXPLAIN or read-only PRAGMA). Use database_execute with confirmation for writes.'
            })
          }
          const result = await store.runSql(project, db.id, statement)
          return JSON.stringify({
            ok: true,
            project,
            database: db.id,
            mode: 'sql',
            columns: result.columns,
            rows: result.rows,
            rowCount: result.rows.length,
            truncated: result.truncated
          })
        }
        if (object) {
          const request = parseQueryRequest(args)
          if (!request) {
            return JSON.stringify({ ok: false, error: 'Invalid object query request.' })
          }
          const result = await store.query(project, db.id, request)
          return JSON.stringify({
            ok: true,
            project,
            database: db.id,
            mode: 'object',
            object: request.object,
            columns: result.columns,
            rows: result.rows,
            rowKeys: result.rowKeys,
            rowCount: result.rows.length,
            total: result.total,
            limit: result.limit,
            offset: result.offset,
            hasMore: result.hasMore
          })
        }
        return JSON.stringify({
          ok: false,
          error: 'Provide `sql` (read-only statement) or `object` (table/view name).'
        })
      } catch (err) {
        return JSON.stringify({ ok: false, error: errorText(err) })
      }
    }
  },
  {
    definition: {
      type: 'function',
      function: {
        name: 'database_execute',
        description:
          'Execute one write SQL statement against a project database (CREATE, ALTER, DROP, INSERT, UPDATE, DELETE, REPLACE, …). A confirmation dialog is shown automatically before executing and a backup of the database is saved first — do not ask the user first via ask_user. Use database_query for read-only SELECTs. Only one statement is allowed per call.',
        parameters: {
          type: 'object',
          properties: {
            project: {
              type: 'string',
              description: 'Project name; omit to use the active project.'
            },
            database: {
              type: 'string',
              description: 'Database id or name (from database_schema).'
            },
            sql: {
              type: 'string',
              description: 'One write SQL statement to execute.'
            }
          },
          required: ['database', 'sql']
        }
      }
    },
    async execute(args, ctx) {
      try {
        const project = projectOf(args, ctx)
        const store = storeFor(ctx)
        const db = await resolveDatabase(store, project, args.database)
        const statement = normalizeSqlStatement(String(args.sql ?? ''))
        if (!isPotentiallyWriteSql(statement)) {
          return JSON.stringify({
            ok: false,
            error:
              'database_execute only runs statements that change the database. Use database_query for read-only SELECTs.'
          })
        }
        const approved = await ctx.confirm({
          project,
          title: 'Confirm SQL Write',
          confirmLabel: 'Run SQL',
          message: `Run this SQL write on database "${db.id}" in project "${project}"? A backup is saved automatically.`,
          items: [sqlPreview(statement)]
        })
        if (!approved) {
          return JSON.stringify({ ok: false, cancelled: true, project, database: db.id })
        }
        const result = await store.runSql(project, db.id, statement)
        return JSON.stringify({
          ok: true,
          project,
          database: db.id,
          columns: result.columns,
          rows: result.rows,
          rowCount: result.rows.length,
          changes: result.changes,
          truncated: result.truncated
        })
      } catch (err) {
        return JSON.stringify({ ok: false, error: errorText(err) })
      }
    }
  }
]
