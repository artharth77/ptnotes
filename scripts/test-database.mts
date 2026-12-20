import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import {
  buildCreateTableSql,
  buildDataQuery,
  buildInsertRowSql,
  findDatabaseObject,
  friendlyDatabaseError,
  logicalTypeFromDeclared,
  parseBooleanFilterInput,
  quoteIdent,
  validateDatabaseId,
  validateDatabaseIdentifier
} from '../src/shared/database'
import { DatabaseStore } from '../src/main/database/store'
import { installAuthorizer } from '../src/main/database/executor'

// ---- identifiers ----

assert.equal(quoteIdent('order details'), '"order details"')
assert.equal(quoteIdent('a"b'), '"a""b"')
assert.equal(validateDatabaseIdentifier('  my table  '), 'my table')
assert.throws(() => validateDatabaseIdentifier(''))
assert.throws(() => validateDatabaseIdentifier('sqlite_master'))
assert.throws(() => validateDatabaseIdentifier('_ptnotes_forms'))
assert.equal(validateDatabaseId('main-db'), 'main-db')
assert.throws(() => validateDatabaseId('../evil'))
assert.throws(() => validateDatabaseId('.hidden'))
assert.throws(() => validateDatabaseId('_ptnotes_x'))

// ---- logical types ----

assert.equal(logicalTypeFromDeclared('INTEGER'), 'integer')
assert.equal(logicalTypeFromDeclared('BOOLEAN'), 'boolean')
assert.equal(logicalTypeFromDeclared('DATETIME'), 'datetime')
assert.equal(logicalTypeFromDeclared('DATE'), 'date')
assert.equal(logicalTypeFromDeclared('TEXT'), 'text')
assert.equal(logicalTypeFromDeclared('REAL'), 'real')
assert.equal(logicalTypeFromDeclared('BLOB'), 'blob')

// ---- create table SQL ----

const createSql = buildCreateTableSql({
  name: 'contacts',
  columns: [
    { name: 'id', type: 'integer', primaryKey: true, autoIncrement: true },
    { name: 'full name', type: 'text', notNull: true, unique: true },
    { name: 'active', type: 'boolean', defaultValue: '1' }
  ]
})
assert.match(createSql, /CREATE TABLE "contacts"/)
assert.match(createSql, /"id" INTEGER PRIMARY KEY AUTOINCREMENT/)
assert.match(createSql, /"full name" TEXT NOT NULL UNIQUE/)
assert.match(createSql, /CHECK \("active" IN \(0, 1\)\)/)
assert.match(createSql, /DEFAULT 1/)

// Unchecking auto-increment keeps an Integer PK manual: INT, not rowid alias.
const manualPkSql = buildCreateTableSql({
  name: 'manual',
  columns: [
    { name: 'id', type: 'integer', primaryKey: true, notNull: true },
    { name: 'label', type: 'text' }
  ]
})
assert.match(manualPkSql, /"id" INT NOT NULL/)
assert.match(manualPkSql, /PRIMARY KEY \("id"\)/)
assert.ok(!manualPkSql.includes('AUTOINCREMENT'))

// Composite primary key uses a table constraint.
const compositeSql = buildCreateTableSql({
  name: 'pairs',
  columns: [
    { name: 'a', type: 'text', primaryKey: true },
    { name: 'b', type: 'integer', primaryKey: true }
  ]
})
assert.match(compositeSql, /PRIMARY KEY \("a", "b"\)/)
assert.match(compositeSql, /"a" TEXT/)
assert.ok(!/"a" TEXT PRIMARY KEY/.test(compositeSql))

assert.throws(() => buildCreateTableSql({ name: 't', columns: [] }))
assert.throws(() =>
  buildCreateTableSql({
    name: 't',
    columns: [
      { name: 'a', type: 'text' },
      { name: 'A', type: 'text' }
    ]
  })
)
assert.throws(() =>
  buildCreateTableSql({
    name: 't',
    columns: [{ name: 'id', type: 'text', primaryKey: true, autoIncrement: true }]
  })
)
assert.throws(() =>
  buildCreateTableSql({
    name: 't',
    columns: [{ name: 'x', type: 'text', defaultValue: '0; DROP TABLE t' }]
  })
)

// Text defaults are quoted automatically; SQL keywords/functions/expressions pass through.
const defaultSql = buildCreateTableSql({
  name: 'defaults',
  columns: [
    { name: 'status', type: 'text', defaultValue: "N/A's" },
    { name: 'created', type: 'datetime', defaultValue: 'CURRENT_TIMESTAMP' },
    { name: 'active', type: 'boolean', defaultValue: 'yes' },
    { name: 'n', type: 'integer', defaultValue: '0' }
  ]
})
assert.match(defaultSql, /"status" TEXT DEFAULT 'N\/A''s'/)
assert.match(defaultSql, /"created" DATETIME DEFAULT CURRENT_TIMESTAMP/)
assert.match(defaultSql, /"active" BOOLEAN CHECK \("active" IN \(0, 1\)\) DEFAULT 1/)
assert.match(defaultSql, /"n" INTEGER DEFAULT 0/)

// ---- query builder ----

const object = {
  name: 'contacts',
  kind: 'table' as const,
  columns: [
    {
      name: 'id',
      type: 'INTEGER',
      logicalType: 'integer' as const,
      notNull: false,
      defaultValue: null,
      primaryKey: true,
      primaryKeyOrder: 1
    },
    {
      name: 'full name',
      type: 'TEXT',
      logicalType: 'text' as const,
      notNull: true,
      defaultValue: null,
      primaryKey: false,
      primaryKeyOrder: 0
    }
  ],
  primaryKey: ['id'],
  withoutRowid: false,
  editable: true,
  rowidName: 'rowid'
}

const built = buildDataQuery(object, {
  object: 'contacts',
  filters: [
    { column: 'full name', op: 'contains', value: '50%_off' },
    { column: 'id', op: 'gte', value: 10 },
    { column: 'id', op: 'between', value: 10, value2: 20 }
  ],
  search: 'bob',
  sort: [{ column: 'full name', direction: 'desc' }],
  limit: 9999,
  offset: 50
})
assert.equal(built.limit, 500)
assert.equal(built.offset, 50)
assert.match(built.sql, /ORDER BY "full name" DESC LIMIT \? OFFSET \?/)
assert.ok(built.sql.includes('CAST("full name" AS TEXT) LIKE ? ESCAPE \'\\\''))
assert.equal(built.params[0], '%50\\%\\_off%')
assert.ok(built.countParams.length < built.params.length)
assert.match(built.countSql, /^SELECT COUNT\(\*\) AS total FROM "contacts" WHERE/)

// Invalid columns are ignored.
const ignored = buildDataQuery(object, {
  object: 'contacts',
  filters: [{ column: 'nope', op: 'eq', value: 1 }],
  sort: [{ column: 'nope', direction: 'asc' }]
})
assert.ok(!ignored.countSql.includes('nope'))
assert.match(ignored.sql, /ORDER BY "id" ASC/)

// Default ordering: rowid for a table without PK.
const noPk = { ...object, primaryKey: [], columns: object.columns.slice(1), rowidName: 'rowid' }
const byRowid = buildDataQuery(noPk, { object: 'contacts' })
assert.match(byRowid.sql, /ORDER BY "rowid" ASC/)

// Views have no implicit ordering.
const view = { ...object, kind: 'view' as const, primaryKey: [], editable: false, rowidName: null }
const viewQuery = buildDataQuery(view, { object: 'contacts' })
assert.ok(!viewQuery.sql.includes('ORDER BY'))

// Boolean columns accept yes/no text filters and search.
assert.equal(parseBooleanFilterInput('yes'), 1)
assert.equal(parseBooleanFilterInput('NO'), 0)
assert.equal(parseBooleanFilterInput('true'), 1)
assert.equal(parseBooleanFilterInput('0'), 0)
assert.equal(parseBooleanFilterInput('maybe'), null)

const booleanObject = {
  ...object,
  columns: [
    ...object.columns,
    {
      name: 'active',
      type: 'BOOLEAN',
      logicalType: 'boolean' as const,
      notNull: false,
      defaultValue: null,
      primaryKey: false,
      primaryKeyOrder: 0
    }
  ]
}
const boolFiltered = buildDataQuery(booleanObject, {
  object: 'contacts',
  filters: [{ column: 'active', op: 'contains', value: 'Yes' }]
})
assert.ok(boolFiltered.countSql.includes('"active" = 1'))
assert.ok(!boolFiltered.countSql.includes('LIKE'))
const boolSearched = buildDataQuery(booleanObject, {
  object: 'contacts',
  search: 'no'
})
assert.ok(boolSearched.countSql.includes('OR "active" = ?'))
assert.equal(boolSearched.countParams[boolSearched.countParams.length - 1], 0)

// ---- insert builder ----

const insert = buildInsertRowSql(object, { 'full name': 'Ada', id: 1 })
assert.equal(insert.sql, 'INSERT INTO "contacts" ("full name", "id") VALUES (?, ?)')
assert.deepEqual(insert.params, ['Ada', 1])
assert.equal(buildInsertRowSql(object, {}).sql, 'INSERT INTO "contacts" DEFAULT VALUES')
assert.throws(() => buildInsertRowSql(view, { 'full name': 'x' }), /read-only/)
assert.throws(
  () => buildInsertRowSql(object, { 'full name': 'Ada', id: 50.2 }),
  /"id" must be a whole number\./
)
assert.equal(buildInsertRowSql(object, { 'full name': 'Ada', id: 50 }).params[1], 50)

// ---- friendly errors ----

assert.equal(
  friendlyDatabaseError('UNIQUE constraint failed: contacts.email'),
  '"email" must be unique.'
)
assert.equal(
  friendlyDatabaseError('NOT NULL constraint failed: contacts.full name'),
  '"full name" is required.'
)
assert.equal(
  friendlyDatabaseError('FOREIGN KEY constraint failed'),
  'This change conflicts with a related record.'
)

// ---- authorizer ----

{
  const mem = new DatabaseSync(':memory:')
  mem.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)')
  mem.exec("INSERT INTO t (v) VALUES ('ok')")
  installAuthorizer(mem)
  assert.equal((mem.prepare('SELECT v FROM t').get() as { v: string }).v, 'ok')
  assert.throws(() => mem.exec("ATTACH DATABASE '/tmp/ptnotes-should-not-exist.db' AS x"))
  assert.throws(() => mem.exec('PRAGMA writable_schema = ON'))
  assert.throws(() => mem.exec('CREATE TABLE _ptnotes_forms (id TEXT)'))
  assert.throws(() => mem.exec("SELECT load_extension('nope')"))
  mem.close()
  await fs.rm('/tmp/ptnotes-should-not-exist.db', { force: true })
}

// ---- store + executor round trip ----

const root = await fs.mkdtemp(join(tmpdir(), 'ptnotes-db-test-'))
try {
  const store = new DatabaseStore(() => root)
  const project = 'Demo Project'
  await fs.mkdir(join(root, project), { recursive: true })

  assert.deepEqual(await store.listDatabases(project), [])

  const created = await store.createDatabase(project, 'My Contacts')
  assert.equal(created.id, 'my-contacts')
  assert.equal(created.tableCount, 0)
  assert.equal((await store.listDatabases(project)).length, 1)
  await assert.rejects(() => store.createDatabase(project, 'My Contacts'), /already exists/)

  const schema = await store.createTable(project, created.id, {
    name: 'contacts',
    columns: [
      { name: 'id', type: 'integer', primaryKey: true, autoIncrement: true },
      { name: 'full name', type: 'text', notNull: true },
      { name: 'email', type: 'text', unique: true },
      { name: 'active', type: 'boolean', defaultValue: '1' }
    ]
  })
  const table = findDatabaseObject(schema, 'contacts')
  assert.ok(table)
  assert.equal(table.primaryKey[0], 'id')
  assert.equal(table.editable, true)
  assert.equal(table.columns[0].autoIncrement, true)
  assert.equal(table.columns[1].logicalType, 'text')
  assert.equal(table.columns[3].logicalType, 'boolean')

  // A manual Integer PK (auto unchecked) must require an explicit value.
  const manualSchema = await store.createTable(project, created.id, {
    name: 'manual_ids',
    columns: [
      { name: 'id', type: 'integer', primaryKey: true, notNull: true },
      { name: 'label', type: 'text' }
    ]
  })
  const manualTable = findDatabaseObject(manualSchema, 'manual_ids')
  assert.ok(manualTable)
  assert.equal(manualTable.columns[0].autoIncrement, false)
  assert.equal(manualTable.columns[0].logicalType, 'integer')
  await assert.rejects(
    () =>
      store.insertRow(project, created.id, {
        object: 'manual_ids',
        values: { label: 'Missing id' }
      }),
    /"id" is required\./
  )
  assert.equal(
    await store.insertRow(project, created.id, {
      object: 'manual_ids',
      values: { id: 7, label: 'Explicit id' }
    }),
    1
  )
  const manualRows = await store.query(project, created.id, { object: 'manual_ids' })
  assert.equal(manualRows.total, 1)
  assert.equal(manualRows.rows[0][0], 7)
  assert.equal(manualRows.rows[0][1], 'Explicit id')
  await assert.rejects(
    () =>
      store.createTable(project, created.id, {
        name: 'CONTACTS',
        columns: [{ name: 'x', type: 'text' }]
      }),
    /already exists/
  )

  assert.equal(
    await store.insertRow(project, created.id, {
      object: 'contacts',
      values: { 'full name': 'Ada Lovelace', email: 'ada@example.com', active: true }
    }),
    1
  )
  await store.insertRow(project, created.id, {
    object: 'contacts',
    values: { 'full name': 'Grace Hopper', email: 'grace@example.com', active: false }
  })
  await assert.rejects(
    () =>
      store.insertRow(project, created.id, {
        object: 'contacts',
        values: { 'full name': 'Duplicate', email: 'ada@example.com' }
      }),
    /"email" must be unique\./
  )
  await assert.rejects(
    () =>
      store.insertRow(project, created.id, {
        object: 'contacts',
        values: { email: 'noname@example.com' }
      }),
    /"full name" is required\./
  )

  const all = await store.query(project, created.id, { object: 'contacts' })
  assert.equal(all.total, 2)
  assert.deepEqual(all.columns, ['id', 'full name', 'email', 'active'])
  assert.equal(all.rows[0][1], 'Ada Lovelace')
  assert.equal(all.rows[0][3], 1)
  assert.equal(all.hasMore, false)

  const page = await store.query(project, created.id, { object: 'contacts', limit: 1 })
  assert.equal(page.rows.length, 1)
  assert.equal(page.total, 2)
  assert.equal(page.hasMore, true)

  const page2 = await store.query(project, created.id, {
    object: 'contacts',
    limit: 1,
    offset: 1
  })
  assert.equal(page2.rows[0][1], 'Grace Hopper')

  const search = await store.query(project, created.id, {
    object: 'contacts',
    search: 'ada'
  })
  assert.equal(search.total, 1)
  assert.equal(search.rows[0][1], 'Ada Lovelace')

  const filtered = await store.query(project, created.id, {
    object: 'contacts',
    filters: [{ column: 'full name', op: 'startsWith', value: 'Gra' }]
  })
  assert.equal(filtered.total, 1)
  assert.equal(filtered.rows[0][1], 'Grace Hopper')

  const sorted = await store.query(project, created.id, {
    object: 'contacts',
    sort: [{ column: 'full name', direction: 'desc' }]
  })
  assert.equal(sorted.rows[0][1], 'Grace Hopper')

  // Boolean filters accept words: "yes" matches active=1.
  const activeFilter = await store.query(project, created.id, {
    object: 'contacts',
    filters: [{ column: 'active', op: 'contains', value: 'yes' }]
  })
  assert.equal(activeFilter.total, 1)
  assert.equal(activeFilter.rows[0][1], 'Ada Lovelace')
  const inactiveFilter = await store.query(project, created.id, {
    object: 'contacts',
    filters: [{ column: 'active', op: 'contains', value: 'No' }]
  })
  assert.equal(inactiveFilter.total, 1)
  assert.equal(inactiveFilter.rows[0][1], 'Grace Hopper')
  await assert.rejects(
    () =>
      store.insertRow(project, created.id, {
        object: 'contacts',
        values: { id: 50.2, 'full name': 'Fraction' }
      }),
    /"id" must be a whole number\./
  )

  // A view (created outside the API) is listed read-only and rejects inserts.
  const dbPath = store.dbPath(project, created.id)
  const raw = new DatabaseSync(dbPath)
  raw.exec('CREATE VIEW active_contacts AS SELECT id, "full name" FROM contacts WHERE active = 1')
  raw.close()
  const withView = await store.schema(project, created.id)
  const viewObj = findDatabaseObject(withView, 'active_contacts')
  assert.ok(viewObj)
  assert.equal(viewObj.kind, 'view')
  assert.equal(viewObj.editable, false)
  const viewRows = await store.query(project, created.id, { object: 'active_contacts' })
  assert.equal(viewRows.total, 1)
  assert.equal(viewRows.rows[0][1], 'Ada Lovelace')
  await assert.rejects(
    () =>
      store.insertRow(project, created.id, {
        object: 'active_contacts',
        values: { id: 1 }
      }),
    /read-only/
  )

  // No journal/WAL sidecar files remain after operations.
  const dirEntries = await fs.readdir(join(root, project, 'database'))
  assert.deepEqual(
    dirEntries.filter((n) => /-(journal|wal|shm)$/.test(n)),
    []
  )

  // Rename / delete move or remove the database file.
  const renamed = await store.renameDatabase(project, created.id, 'Clients')
  assert.deepEqual(
    renamed.map((d) => d.id),
    ['clients']
  )
  assert.equal(renamed[0].tableCount, 2)
  await assert.rejects(() => store.schema(project, created.id), /not found/)
  const empty = await store.deleteDatabase(project, 'clients')
  assert.deepEqual(empty, [])
  assert.equal((await store.listDatabases(project)).length, 0)

  // Invalid ids never escape the database folder.
  await assert.rejects(() => store.schema(project, '../evil'), /Invalid database id/)
  await assert.rejects(() => store.schema('../Demo Project', 'clients'), /Invalid project name/)
} finally {
  await fs.rm(root, { recursive: true, force: true })
}

console.log('database tests passed')
