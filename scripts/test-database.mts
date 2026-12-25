import assert from 'node:assert/strict'
import { existsSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import {
  DATABASE_MAX_BACKUPS,
  buildBlobReadSql,
  buildCreateTableSql,
  buildCreateViewSql,
  buildDataQuery,
  buildDeleteRowSql,
  buildInsertRowSql,
  buildUpdateRowSql,
  defaultValueForEditor,
  extractViewSelectSql,
  findDatabaseObject,
  friendlyDatabaseError,
  isPotentiallyWriteSql,
  logicalTypeFromDeclared,
  normalizeSqlStatement,
  parseBooleanDefaultValue,
  parseBooleanFilterInput,
  parseDatabaseBackupFilename,
  quoteIdent,
  rowKeyUsesRowid,
  sqlTypeFor,
  validateDatabaseBackupFilename,
  validateDatabaseId,
  validateDatabaseIdentifier,
  type DatabaseColumn,
  type DatabaseObject
} from '../src/shared/database'
import {
  FORM_DEFAULT_PAGE_HEIGHT,
  FORM_DEFAULT_PAGE_WIDTH,
  FORM_ELEMENT_MIN_SIZE,
  FORM_FIELD_ROW_FIXED_HEIGHT,
  FORM_INPUT_FIXED_HEIGHT,
  FORM_LAYOUT_VERSION,
  FORM_PALETTE_COLORS,
  allFormElements,
  applyFieldLabelPosition,
  applyLabelRotation,
  applySeparatorOrientation,
  buildFormDependencyGraph,
  controlSupportsColumn,
  createEmptyFormLayout,
  createFormElement,
  detectFormDependencyCycles,
  duplicateFormElement,
  findFormElementLocation,
  formDownstreamTargets,
  formElementFixedHeight,
  formElementFixedWidth,
  formElementLocations,
  formElementMinSize,
  formOptionKey,
  formOptionQueryTargets,
  formPaletteCssVar,
  formSqlOptionsForColumn,
  formSqlParamFromValue,
  formStaticOptionsForColumn,
  formTabOrder,
  insertFormElement,
  isFormPaletteColor,
  isRequiredColumn,
  normalizeFormLayout,
  parseFormOptionValue,
  parseSqlPlaceholders,
  parseStoredFormLayout,
  reconcileSqlParams,
  removeFormElement,
  reorderFormElement,
  reorderFormElementRelative,
  reparentFormElement,
  runtimeOptionsFromQueryResult,
  serializeFormLayout,
  setFormElementPosition,
  updateFormElement,
  sqlPlaceholderNameForColumn,
  validateDatabaseForm,
  withUnknownFormOption,
  type FormLayout
} from '../src/shared/databaseForms'
import { DatabaseStore } from '../src/main/database/store'
import { databaseTools } from '../src/main/ai/databaseTools'
import type { ToolContext } from '../src/main/ai/tools'
import { installAuthorizer, installReadOnlyAuthorizer } from '../src/main/database/executor'

// ---- identifiers ----

assert.equal(quoteIdent('order details'), '"order details"')
assert.equal(quoteIdent('a"b'), '"a""b"')
assert.equal(validateDatabaseIdentifier('  my table  '), 'my table')
assert.throws(() => validateDatabaseIdentifier(''))
assert.throws(() => validateDatabaseIdentifier('sqlite_master'))

assert.equal(
  validateDatabaseBackupFilename('2026-12-21T10-00-00-000Z-sql.db'),
  '2026-12-21T10-00-00-000Z-sql.db'
)
assert.throws(() => validateDatabaseBackupFilename('../evil.db'), /Invalid backup filename/)
assert.throws(() => validateDatabaseBackupFilename('notes.txt'), /Invalid backup filename/)
assert.deepEqual(parseDatabaseBackupFilename('2026-12-21T10-00-00-000Z-sql.db'), {
  label: 'sql',
  createdAt: Date.parse('2026-12-21T10:00:00.000Z')
})
assert.deepEqual(parseDatabaseBackupFilename('legacy.db'), { label: 'legacy', createdAt: null })

// BLOB read SQL addresses the row by primary key and validates the column.
const blobObject = {
  name: 'contacts',
  kind: 'table' as const,
  editable: true,
  withoutRowid: false,
  primaryKey: ['id'],
  rowidName: null,
  columns: [
    {
      name: 'id',
      type: 'INTEGER',
      logicalType: 'integer' as const,
      notNull: false,
      defaultValue: null,
      primaryKey: true,
      primaryKeyOrder: 1,
      autoIncrement: true,
      unique: false
    },
    {
      name: 'photo',
      type: 'BLOB',
      logicalType: 'blob' as const,
      notNull: false,
      defaultValue: null,
      primaryKey: false,
      primaryKeyOrder: 0,
      autoIncrement: false,
      unique: false
    }
  ]
}
assert.deepEqual(buildBlobReadSql(blobObject, 'photo', [7]), {
  sql: 'SELECT "photo" FROM "contacts" WHERE "id" IS ? LIMIT 1',
  params: [7]
})
assert.throws(() => buildBlobReadSql(blobObject, 'missing', [7]), /Column not found/)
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
assert.equal(logicalTypeFromDeclared('LONGTEXT'), 'longtext')
assert.equal(logicalTypeFromDeclared('LONG TEXT'), 'longtext')
assert.equal(sqlTypeFor('longtext'), 'LONGTEXT')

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

// Boolean defaults accept all common Yes/No spellings.
for (const raw of ['1', 'yes', 'true', 'y', 't', 'YES', 'T']) {
  assert.equal(parseBooleanDefaultValue(raw), 1)
  const sql = buildCreateTableSql({
    name: 'bools',
    columns: [{ name: 'flag', type: 'boolean', defaultValue: raw }]
  })
  assert.match(sql, /DEFAULT 1/)
}
for (const raw of ['0', 'no', 'false', 'n', 'f', 'NO', 'F']) {
  assert.equal(parseBooleanDefaultValue(raw), 0)
  const sql = buildCreateTableSql({
    name: 'bools',
    columns: [{ name: 'flag', type: 'boolean', defaultValue: raw }]
  })
  assert.match(sql, /DEFAULT 0/)
}
assert.equal(parseBooleanDefaultValue("'yes'"), 1)
assert.equal(parseBooleanDefaultValue('NULL'), null)
assert.throws(
  () =>
    buildCreateTableSql({
      name: 'bools',
      columns: [{ name: 'flag', type: 'boolean', defaultValue: 'maybe' }]
    }),
  /Invalid default value for "flag"/
)

// Schema defaults are shown unquoted in edit dialogs and re-quoted on save.
assert.equal(defaultValueForEditor('text', "'hello'"), 'hello')
assert.equal(defaultValueForEditor('text', "'N/A''s'"), "N/A's")
assert.equal(defaultValueForEditor('date', "'2024-01-01'"), '2024-01-01')
assert.equal(defaultValueForEditor('datetime', 'CURRENT_TIMESTAMP'), 'CURRENT_TIMESTAMP')
assert.equal(defaultValueForEditor('boolean', "'yes'"), '1')
assert.equal(defaultValueForEditor('boolean', 't'), '1')
assert.equal(defaultValueForEditor('integer', '5'), '5')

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
      primaryKeyOrder: 1,
      autoIncrement: true,
      unique: false
    },
    {
      name: 'full name',
      type: 'TEXT',
      logicalType: 'text' as const,
      notNull: true,
      defaultValue: null,
      primaryKey: false,
      primaryKeyOrder: 0,
      autoIncrement: false,
      unique: false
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
assert.equal(rowKeyUsesRowid(noPk), true)
const withHiddenRowid = buildDataQuery(noPk, { object: 'contacts' }, { includeRowId: true })
assert.equal(withHiddenRowid.hiddenRowId, true)
assert.match(withHiddenRowid.sql, /"rowid" AS "__ptnotes_rowid"/)

// Blob primary keys cannot be addressed reliably, so the hidden rowid is used.
const blobPk = {
  ...object,
  primaryKey: ['id'],
  columns: [{ ...object.columns[0], type: 'BLOB', logicalType: 'blob' as const }]
}
assert.equal(rowKeyUsesRowid(blobPk), true)
assert.equal(
  buildDataQuery(blobPk, { object: 'contacts' }, { includeRowId: true }).hiddenRowId,
  true
)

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
      primaryKeyOrder: 0,
      autoIncrement: false,
      unique: false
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

// ---- update / delete builders ----

const updateSql = buildUpdateRowSql(object, [1], { 'full name': 'Ada Byron' })
assert.equal(updateSql.sql, 'UPDATE "contacts" SET "full name" = ? WHERE "id" IS ?')
assert.deepEqual(updateSql.params, ['Ada Byron', 1])
assert.equal(buildDeleteRowSql(object, [1]).sql, 'DELETE FROM "contacts" WHERE "id" IS ?')
assert.throws(() => buildUpdateRowSql(view, [1], { 'full name': 'x' }), /read-only/)
assert.throws(() => buildUpdateRowSql(object, [1], {}), /No changes provided/)
assert.throws(() => buildUpdateRowSql(object, [], { 'full name': 'x' }), /Invalid row key/)

const rowidUpdate = buildUpdateRowSql(noPk, [42], { 'full name': 'Rowid update' })
assert.match(rowidUpdate.sql, /WHERE "rowid" = \?/)
assert.deepEqual(rowidUpdate.params, ['Rowid update', 42])
assert.deepEqual(buildDeleteRowSql(noPk, [42]).params, [42])

// ---- SQL console / view helpers ----

assert.equal(normalizeSqlStatement('  SELECT 1;  '), 'SELECT 1')
assert.equal(normalizeSqlStatement("SELECT ';' AS value"), "SELECT ';' AS value")
assert.throws(() => normalizeSqlStatement('   '), /Enter a SQL statement/)
assert.throws(() => normalizeSqlStatement('SELECT 1; SELECT 2;'), /one SQL statement at a time/)
assert.throws(
  () => normalizeSqlStatement('DROP TABLE t; -- cleanup'),
  /one SQL statement at a time/
)

assert.equal(isPotentiallyWriteSql('SELECT * FROM t'), false)
assert.equal(isPotentiallyWriteSql('  /* read */ PRAGMA table_info(t)'), false)
assert.equal(isPotentiallyWriteSql('EXPLAIN SELECT 1'), false)
assert.equal(isPotentiallyWriteSql('INSERT INTO t VALUES (1)'), true)
assert.equal(isPotentiallyWriteSql('WITH x AS (SELECT 1) SELECT * FROM x'), false)
assert.equal(
  isPotentiallyWriteSql(
    'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 3) SELECT * FROM c'
  ),
  false
)
assert.equal(
  isPotentiallyWriteSql(
    'WITH "a,b" (id) AS MATERIALIZED (SELECT id FROM t), d AS NOT MATERIALIZED (SELECT 2) SELECT * FROM a, d'
  ),
  false
)
assert.equal(isPotentiallyWriteSql('WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x'), true)
assert.equal(isPotentiallyWriteSql('CREATE VIEW v AS SELECT 1'), true)

const createViewSql = buildCreateViewSql('active people', 'SELECT id, name FROM people')
assert.match(createViewSql, /^CREATE VIEW "active people" AS\nSELECT/)
assert.equal(extractViewSelectSql(createViewSql), 'SELECT id, name FROM people')
assert.match(
  buildCreateViewSql('cte_view', 'WITH x AS (SELECT 1) SELECT * FROM x'),
  /^CREATE VIEW "cte_view" AS\nWITH/
)
assert.throws(() => buildCreateViewSql('bad', 'DELETE FROM people'), /needs a SELECT/)
assert.throws(
  () => buildCreateViewSql('bad_cte', 'WITH x AS (SELECT 1) DELETE FROM people'),
  /needs a SELECT/
)
assert.throws(() => buildCreateViewSql('sqlite_bad', 'SELECT 1'), /reserved prefix/)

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

// ---- forms layout helpers ----

const formLayoutObject = {
  name: 'people',
  kind: 'table' as const,
  columns: [
    {
      name: 'id',
      type: 'INTEGER',
      logicalType: 'integer' as const,
      notNull: true,
      defaultValue: null,
      primaryKey: true,
      primaryKeyOrder: 1,
      autoIncrement: true,
      unique: false
    },
    {
      name: 'name',
      type: 'TEXT',
      logicalType: 'text' as const,
      notNull: false,
      defaultValue: null,
      primaryKey: false,
      primaryKeyOrder: 0,
      autoIncrement: false,
      unique: false
    }
  ],
  primaryKey: ['id'],
  withoutRowid: false,
  editable: true,
  rowidName: 'rowid'
}
assert.deepEqual(createEmptyFormLayout(), {
  version: FORM_LAYOUT_VERSION,
  page: { width: FORM_DEFAULT_PAGE_WIDTH, height: FORM_DEFAULT_PAGE_HEIGHT },
  elements: []
})
const labelElement = createFormElement('label', 2, 3, 'label-1')
const inputElement = createFormElement('input', 4, 8, 'input-1')
const buttonElement = createFormElement('button', 6, 20, 'button-1')
assert.equal(labelElement.kind, 'label')
assert.equal(labelElement.x, 2)
assert.equal(labelElement.y, 3)
assert.equal(inputElement.kind, 'input')
assert.equal(buttonElement.kind, 'button')
const formLayout = normalizeFormLayout({
  version: FORM_LAYOUT_VERSION,
  page: { width: 100, height: 120 },
  elements: [
    { ...labelElement, props: { ...labelElement.props, text: ' Name ', bold: true } },
    {
      ...inputElement,
      props: { ...inputElement.props, column: 'name', label: ' Full Name ', labelPosition: 'left' }
    },
    buttonElement
  ]
})
assert.equal(formLayout.elements.length, 3)
assert.equal(formLayout.elements[0].kind === 'label' && formLayout.elements[0].props.text, ' Name ')
assert.equal(
  formLayout.elements[1].kind === 'input' && formLayout.elements[1].props.labelPosition,
  'left'
)
assert.deepEqual(parseStoredFormLayout(serializeFormLayout(formLayout)), formLayout)

const tabOrderLayout = normalizeFormLayout({
  version: 1,
  page: { width: 100, height: 120 },
  elements: [
    {
      id: 'tab-input-right',
      kind: 'input',
      x: 20,
      y: 10,
      w: 35,
      h: 8,
      props: { column: 'b', label: 'B' }
    },
    {
      id: 'tab-button-left',
      kind: 'button',
      x: 1,
      y: 10,
      w: 14,
      h: 5,
      props: { action: 'save', text: 'Save' }
    },
    {
      id: 'tab-label-ignored',
      kind: 'label',
      x: 0,
      y: 0,
      w: 25,
      h: 4,
      props: { text: 'Title' }
    },
    {
      id: 'tab-dropdown-top',
      kind: 'dropdown',
      x: 30,
      y: 2,
      w: 35,
      h: 8,
      props: { column: 'a', label: 'A', options: { kind: 'yesNo' } }
    },
    {
      id: 'tab-input-left',
      kind: 'input',
      x: 5,
      y: 10,
      w: 35,
      h: 8,
      props: { column: 'c', label: 'C' }
    }
  ]
})
assert.deepEqual(
  formTabOrder(tabOrderLayout).map((element) => element.id),
  ['tab-dropdown-top', 'tab-button-left', 'tab-input-left', 'tab-input-right']
)

const duplicateLayout = normalizeFormLayout({
  version: 1,
  page: { width: 100, height: 120 },
  elements: [
    {
      id: 'dup-input',
      kind: 'input',
      x: 99,
      y: 0,
      w: 35,
      h: 8,
      props: { column: 'email', label: 'email' }
    },
    {
      id: 'dup-label',
      kind: 'label',
      x: 10,
      y: 10,
      w: 25,
      h: 4,
      props: { text: 'Name', column: 'name' }
    }
  ]
})
const duplicatedInput = duplicateFormElement(duplicateLayout, 'dup-input', 'dup-input-2')
assert.ok(duplicatedInput)
assert.equal(duplicatedInput.element.id, 'dup-input-2')
assert.equal(duplicatedInput.element.x, 65)
assert.equal(duplicatedInput.element.y, 1)
assert.equal(
  duplicatedInput.element.kind === 'input' ? duplicatedInput.element.props.column : 'x',
  null
)
assert.equal(
  duplicatedInput.element.kind === 'input' ? duplicatedInput.element.props.label : 'x',
  ''
)
assert.equal(duplicatedInput.layout.elements.length, 3)
assert.equal(duplicateLayout.elements.length, 2)
const duplicatedLabel = duplicateFormElement(duplicateLayout, 'dup-label', 'dup-label-2')
assert.ok(duplicatedLabel)
assert.equal(duplicatedLabel.element.kind, 'label')
if (duplicatedLabel.element.kind === 'label') {
  assert.equal(duplicatedLabel.element.props.column, 'name')
  assert.equal(duplicatedLabel.element.props.text, 'Name')
}
assert.equal(duplicateFormElement(duplicateLayout, 'missing', 'x'), null)
assert.throws(
  () => normalizeFormLayout({ version: 2, page: { width: 100, height: 120 }, elements: [] }),
  /Unsupported form layout version/
)
assert.throws(
  () => normalizeFormLayout({ version: 1, page: { width: 5, height: 120 }, elements: [] }),
  /at least/
)
assert.throws(
  () =>
    normalizeFormLayout({
      version: 1,
      page: { width: 100, height: 120 },
      elements: [{ id: 'x', kind: 'bogus', x: 0, y: 0, w: 2, h: 2 }]
    }),
  /Unsupported form element/
)
assert.throws(
  () =>
    normalizeFormLayout({
      version: 1,
      page: { width: 100, height: 120 },
      elements: [labelElement, labelElement]
    }),
  /Duplicate form element id/
)
const fixedHeightLayout = normalizeFormLayout({
  version: FORM_LAYOUT_VERSION,
  page: { width: 100, height: 120 },
  elements: [{ ...inputElement, h: 20 }]
})
assert.equal(fixedHeightLayout.elements[0].h, FORM_INPUT_FIXED_HEIGHT)
const fixedLeftHeightLayout = normalizeFormLayout({
  version: FORM_LAYOUT_VERSION,
  page: { width: 100, height: 120 },
  elements: [
    {
      ...inputElement,
      h: 20,
      props: { ...inputElement.props, labelPosition: 'left' }
    },
    {
      ...createFormElement('dropdown', 4, 8, 'dropdown-norm'),
      h: 20,
      props: {
        ...createFormElement('dropdown', 4, 8, 'dropdown-norm-props').props,
        labelPosition: 'right'
      }
    },
    {
      ...createFormElement('separator', 4, 20, 'separator-norm'),
      w: 20,
      h: 8,
      props: { orientation: 'horizontal' }
    },
    {
      id: 'sep-vertical-norm',
      kind: 'separator',
      x: 20,
      y: 20,
      w: 8,
      h: 20,
      props: { orientation: 'vertical' }
    }
  ]
})
assert.equal(fixedLeftHeightLayout.elements[0].h, FORM_FIELD_ROW_FIXED_HEIGHT)
assert.equal(fixedLeftHeightLayout.elements[1].h, FORM_FIELD_ROW_FIXED_HEIGHT)
assert.equal(fixedLeftHeightLayout.elements[2].h, 1)
assert.equal(fixedLeftHeightLayout.elements[3].w, 1)

const rotationPage = { width: 100, height: 120 }
const rotatableLabel = { ...labelElement, x: 20, y: 30, w: 24, h: 8 }
const rotated90 = applyLabelRotation(rotatableLabel, 90, rotationPage)
assert.deepEqual(
  { x: rotated90.x, y: rotated90.y, w: rotated90.w, h: rotated90.h },
  { x: 28, y: 22, w: 8, h: 24 }
)
assert.equal(rotated90.props.rotation, 90)
const rotated270 = applyLabelRotation(rotated90, 270, rotationPage)
assert.deepEqual(
  { x: rotated270.x, y: rotated270.y, w: rotated270.w, h: rotated270.h },
  { x: 28, y: 22, w: 8, h: 24 }
)
assert.equal(rotated270.props.rotation, 270)
const rotatedBack = applyLabelRotation(rotated270, 0, rotationPage)
assert.deepEqual(
  { x: rotatedBack.x, y: rotatedBack.y, w: rotatedBack.w, h: rotatedBack.h },
  { x: 20, y: 30, w: 24, h: 8 }
)
const rotated180 = applyLabelRotation(rotatableLabel, 180, rotationPage)
assert.deepEqual(
  { x: rotated180.x, y: rotated180.y, w: rotated180.w, h: rotated180.h },
  { x: 20, y: 30, w: 24, h: 8 }
)

const validationTable = {
  ...formLayoutObject,
  columns: [
    ...formLayoutObject.columns,
    {
      name: 'email',
      type: 'TEXT',
      logicalType: 'text' as const,
      notNull: true,
      defaultValue: null,
      primaryKey: false,
      primaryKeyOrder: 0,
      autoIncrement: false,
      unique: false
    },
    {
      name: 'avatar',
      type: 'BLOB',
      logicalType: 'blob' as const,
      notNull: false,
      defaultValue: null,
      primaryKey: false,
      primaryKeyOrder: 0,
      autoIncrement: false,
      unique: false
    }
  ]
}
assert.equal(isRequiredColumn(validationTable.columns[1]), false)
assert.equal(isRequiredColumn(validationTable.columns[2]), true)
assert.equal(isRequiredColumn({ ...validationTable.columns[2], defaultValue: "'x'" }), false)

const emptyValidation = validateDatabaseForm(
  { object: 'people', layout: createEmptyFormLayout() },
  validationTable
)
assert.equal(emptyValidation.errors.length, 1)
assert.match(emptyValidation.errors[0].message, /Required column "email"/)
assert.equal(emptyValidation.warnings.length, 0)

const missingBindingValidation = validateDatabaseForm(
  {
    object: 'people',
    layout: {
      ...createEmptyFormLayout(),
      elements: [{ ...inputElement, props: { ...inputElement.props, column: null } }]
    }
  },
  validationTable
)
assert.ok(missingBindingValidation.errors.some((issue) => /must be bound/.test(issue.message)))

const boundEmailLayout = {
  ...createEmptyFormLayout(),
  elements: [
    {
      ...inputElement,
      props: { ...inputElement.props, column: 'email', label: 'Email' }
    }
  ]
}
const noSaveValidation = validateDatabaseForm(
  { object: 'people', layout: boundEmailLayout },
  validationTable
)
assert.equal(noSaveValidation.errors.length, 0)
assert.equal(noSaveValidation.warnings.length, 0)

const completeValidation = validateDatabaseForm(
  {
    object: 'people',
    layout: {
      ...boundEmailLayout,
      elements: [
        ...boundEmailLayout.elements,
        { ...buttonElement, props: { action: 'save', text: 'Save' } }
      ]
    }
  },
  validationTable
)
assert.equal(completeValidation.errors.length, 0)
assert.equal(completeValidation.warnings.length, 0)

const duplicateValidation = validateDatabaseForm(
  {
    object: 'people',
    layout: {
      ...boundEmailLayout,
      elements: [
        ...boundEmailLayout.elements,
        {
          ...inputElement,
          id: 'input-2',
          props: { ...inputElement.props, column: 'email' }
        }
      ]
    }
  },
  validationTable
)
assert.ok(duplicateValidation.errors.some((issue) => /more than one control/.test(issue.message)))

const blobValidation = validateDatabaseForm(
  {
    object: 'people',
    layout: {
      ...createEmptyFormLayout(),
      elements: [
        {
          ...inputElement,
          props: { ...inputElement.props, column: 'avatar' }
        }
      ]
    }
  },
  validationTable
)
assert.ok(blobValidation.errors.some((issue) => /does not support/.test(issue.message)))

const outOfBoundsValidation = validateDatabaseForm(
  {
    object: 'people',
    layout: {
      ...boundEmailLayout,
      elements: [{ ...boundEmailLayout.elements[0], x: 99, w: 35 }]
    }
  },
  validationTable
)
assert.ok(
  outOfBoundsValidation.errors.some((issue) => /must fit inside the page/.test(issue.message))
)

const fixedHeightValidation = validateDatabaseForm(
  {
    object: 'people',
    layout: {
      ...boundEmailLayout,
      elements: [{ ...boundEmailLayout.elements[0], h: 4 }]
    }
  },
  validationTable
)
assert.ok(
  fixedHeightValidation.errors.some((issue) => /must keep a fixed height/.test(issue.message))
)

const fixedWidthValidation = validateDatabaseForm(
  {
    object: 'people',
    layout: {
      ...boundEmailLayout,
      elements: [
        ...boundEmailLayout.elements,
        {
          ...createFormElement('separator', 4, 20, 'separator-invalid'),
          w: 3,
          props: { orientation: 'vertical' }
        }
      ]
    }
  },
  validationTable
)
assert.ok(
  fixedWidthValidation.errors.some((issue) => /must keep a fixed width/.test(issue.message))
)

// ---- extended form controls, options, dependencies, validation ----

function formColumn(
  name: string,
  logicalType: DatabaseColumn['logicalType'],
  overrides: Partial<DatabaseColumn> = {}
): DatabaseColumn {
  return {
    name,
    type: sqlTypeFor(logicalType),
    logicalType,
    notNull: false,
    defaultValue: null,
    primaryKey: false,
    primaryKeyOrder: 0,
    autoIncrement: false,
    unique: false,
    ...overrides
  }
}

function formTableWith(columns: DatabaseColumn[]): DatabaseObject {
  return { ...formLayoutObject, columns }
}

const textareaElement = createFormElement('textarea', 1, 2, 'textarea-1')
const checkboxElement = createFormElement('checkbox', 1, 10, 'checkbox-1')
const dropdownElement = createFormElement('dropdown', 1, 20, 'dropdown-1')
const segmentElement = createFormElement('segment', 1, 30, 'segment-1')
const calendarElement = createFormElement('calendar', 1, 40, 'calendar-1')
const separatorElement = createFormElement('separator', 1, 50, 'separator-1')
const frameElement = createFormElement('frame', 1, 60, 'frame-1')

assert.equal(textareaElement.kind, 'textarea')
assert.equal(textareaElement.props.placeholder, '')
assert.equal(checkboxElement.kind, 'checkbox')
assert.equal(checkboxElement.props.style, 'checkbox')
assert.equal(checkboxElement.props.labelPosition, 'left')
assert.equal(dropdownElement.kind, 'dropdown')
assert.equal(dropdownElement.props.options.kind, 'static')
assert.equal(segmentElement.kind, 'segment')
assert.equal(calendarElement.kind, 'calendar')
assert.equal(separatorElement.kind, 'separator')
assert.equal(separatorElement.props.orientation, 'horizontal')
assert.equal(frameElement.kind, 'frame')
assert.equal(frameElement.props.fill, 'slate-light')
assert.equal(frameElement.props.border, 'slate-dark')
assert.equal(createFormElement('button', 0, 0, 'button-2').props.action, 'next')

assert.equal(formElementFixedHeight('input'), FORM_INPUT_FIXED_HEIGHT)
assert.equal(
  formElementFixedHeight('input', { labelPosition: 'left' }),
  FORM_FIELD_ROW_FIXED_HEIGHT
)
assert.equal(
  formElementFixedHeight('input', { labelPosition: 'right' }),
  FORM_FIELD_ROW_FIXED_HEIGHT
)
assert.equal(formElementFixedHeight('textarea'), null)
assert.equal(formElementFixedHeight('checkbox'), null)
assert.equal(formElementFixedHeight('dropdown'), FORM_INPUT_FIXED_HEIGHT)
assert.equal(formElementFixedHeight('segment'), FORM_INPUT_FIXED_HEIGHT)
assert.equal(formElementFixedHeight('calendar'), FORM_INPUT_FIXED_HEIGHT)
assert.equal(
  formElementFixedHeight('dropdown', { labelPosition: 'left' }),
  FORM_FIELD_ROW_FIXED_HEIGHT
)
assert.equal(
  formElementFixedHeight('segment', { labelPosition: 'left' }),
  FORM_FIELD_ROW_FIXED_HEIGHT
)
assert.equal(
  formElementFixedHeight('calendar', { labelPosition: 'left' }),
  FORM_FIELD_ROW_FIXED_HEIGHT
)
assert.equal(formElementFixedHeight('separator', { orientation: 'horizontal' }), 1)
assert.equal(formElementFixedHeight('separator', { orientation: 'vertical' }), null)
assert.equal(formElementFixedWidth('separator', { orientation: 'horizontal' }), null)
assert.equal(formElementFixedWidth('separator', { orientation: 'vertical' }), 1)
assert.deepEqual(formElementMinSize(separatorElement), { w: 4, h: 1 })
assert.deepEqual(formElementMinSize({ ...separatorElement, props: { orientation: 'vertical' } }), {
  w: 1,
  h: 4
})
assert.deepEqual(formElementMinSize(dropdownElement), FORM_ELEMENT_MIN_SIZE.dropdown)

const labelMovedInput = applyFieldLabelPosition(
  { ...inputElement, x: 4, y: 118 },
  'left',
  rotationPage
)
assert.equal(labelMovedInput.h, FORM_FIELD_ROW_FIXED_HEIGHT)
assert.equal(labelMovedInput.y, 115)
assert.equal(labelMovedInput.props.labelPosition, 'left')
const labelMovedBack = applyFieldLabelPosition(labelMovedInput, 'top', rotationPage)
assert.equal(labelMovedBack.h, FORM_INPUT_FIXED_HEIGHT)
assert.equal(labelMovedBack.y, 112)
assert.equal(
  applyFieldLabelPosition(labelMovedInput, 'right', rotationPage).h,
  FORM_FIELD_ROW_FIXED_HEIGHT
)
assert.equal(
  applyFieldLabelPosition(checkboxElement, 'bottom', rotationPage).props.labelPosition,
  'bottom'
)

const wideSeparator = { ...separatorElement, x: 10, y: 20, w: 40, h: 8 }
const verticalSeparator = applySeparatorOrientation(wideSeparator, 'vertical', rotationPage)
assert.deepEqual(
  {
    x: verticalSeparator.x,
    y: verticalSeparator.y,
    w: verticalSeparator.w,
    h: verticalSeparator.h
  },
  { x: 30, y: 4, w: 1, h: 40 }
)
assert.equal(verticalSeparator.props.orientation, 'vertical')
const horizontalSeparator = applySeparatorOrientation(verticalSeparator, 'horizontal', rotationPage)
assert.deepEqual(
  {
    x: horizontalSeparator.x,
    y: horizontalSeparator.y,
    w: horizontalSeparator.w,
    h: horizontalSeparator.h
  },
  { x: 11, y: 24, w: 40, h: 1 }
)
assert.equal(horizontalSeparator.props.orientation, 'horizontal')

assert.equal(FORM_PALETTE_COLORS.length, 17)
assert.equal(isFormPaletteColor('none'), true)
assert.equal(isFormPaletteColor('red-light'), true)
assert.equal(isFormPaletteColor('red-medium'), false)
assert.equal(formPaletteCssVar('none'), 'transparent')
assert.equal(formPaletteCssVar('violet-dark'), 'var(--form-color-violet-dark)')

const normalizedExtraLayout = normalizeFormLayout({
  version: 1,
  page: { width: 100, height: 120 },
  elements: [
    {
      id: 'ta',
      kind: 'textarea',
      x: 1,
      y: 2,
      w: 20,
      h: 10,
      props: {
        column: 'notes',
        label: ' Notes ',
        labelPosition: 'left',
        align: 'right',
        placeholder: 'Type here'
      }
    },
    {
      id: 'cb',
      kind: 'checkbox',
      x: 1,
      y: 20,
      w: 20,
      h: 5,
      props: { column: 'active', style: 'switch', labelPosition: 'bottom' }
    },
    {
      id: 'dd',
      kind: 'dropdown',
      x: 1,
      y: 30,
      w: 35,
      h: 8,
      props: {
        column: 'name',
        options: {
          kind: 'sql',
          sql: 'select name from people where province_id = :province and id = :ident',
          params: [
            { name: 'province', column: 'name' },
            { name: 'gone', column: 'name' }
          ],
          options: 'not-an-array'
        }
      }
    },
    {
      id: 'sg',
      kind: 'segment',
      x: 1,
      y: 40,
      w: 35,
      h: 8,
      props: {
        column: 'name',
        options: {
          kind: 'bogus',
          options: [
            { value: 'A', label: 'Alpha' },
            { value: 2, label: 3 }
          ]
        }
      }
    },
    {
      id: 'cal',
      kind: 'calendar',
      x: 1,
      y: 50,
      w: 30,
      h: 8,
      props: { column: 'created', align: 'center' }
    },
    { id: 'sep', kind: 'separator', x: 1, y: 60, w: 1, h: 20, props: { orientation: 'vertical' } },
    {
      id: 'fr',
      kind: 'frame',
      x: 1,
      y: 70,
      w: 50,
      h: 30,
      props: { label: 'Group', fill: 'red-light', border: 'not-a-color' }
    },
    { id: 'btn', kind: 'button', x: 1, y: 100, w: 14, h: 5, props: { action: 'bogus', text: '' } }
  ]
})

const normalizedTa = normalizedExtraLayout.elements[0]
assert.equal(normalizedTa.kind === 'textarea' && normalizedTa.props.placeholder, 'Type here')
assert.equal(normalizedTa.kind === 'textarea' && normalizedTa.props.labelPosition, 'left')
assert.equal(normalizedTa.kind === 'textarea' && normalizedTa.props.align, 'right')
assert.equal(normalizedTa.h, 10)
const normalizedCb = normalizedExtraLayout.elements[1]
assert.equal(normalizedCb.kind === 'checkbox' && normalizedCb.props.style, 'switch')
assert.equal(normalizedCb.kind === 'checkbox' && normalizedCb.props.labelPosition, 'bottom')
const normalizedDd = normalizedExtraLayout.elements[2]
assert.equal(normalizedDd.kind === 'dropdown' && normalizedDd.props.options.kind, 'sql')
assert.deepEqual(normalizedDd.kind === 'dropdown' && normalizedDd.props.options.params, [
  { name: 'province', column: 'name' },
  { name: 'ident', column: null }
])
assert.deepEqual(normalizedDd.kind === 'dropdown' && normalizedDd.props.options.options, [])
const normalizedSg = normalizedExtraLayout.elements[3]
assert.equal(normalizedSg.kind === 'segment' && normalizedSg.props.options.kind, 'static')
assert.deepEqual(normalizedSg.kind === 'segment' && normalizedSg.props.options.options, [
  { value: 'A', label: 'Alpha' },
  { value: '2', label: '3' }
])
const normalizedCal = normalizedExtraLayout.elements[4]
assert.equal(normalizedCal.kind === 'calendar' && normalizedCal.props.column, 'created')
assert.equal(normalizedCal.kind === 'calendar' && normalizedCal.props.align, 'center')
const normalizedSep = normalizedExtraLayout.elements[5]
assert.equal(normalizedSep.kind === 'separator' && normalizedSep.props.orientation, 'vertical')
const normalizedFr = normalizedExtraLayout.elements[6]
assert.equal(normalizedFr.kind === 'frame' && normalizedFr.props.fill, 'red-light')
assert.equal(normalizedFr.kind === 'frame' && normalizedFr.props.border, 'slate-dark')
assert.equal(normalizedFr.kind === 'frame' && normalizedFr.props.label, 'Group')
const normalizedBtn = normalizedExtraLayout.elements[7]
assert.equal(normalizedBtn.kind === 'button' && normalizedBtn.props.action, 'next')
assert.equal(normalizedBtn.kind === 'button' && normalizedBtn.props.text, 'Next')

const textCol = formColumn('name', 'text')
const requiredTextCol = formColumn('required_name', 'text', { notNull: true })
const intCol = formColumn('age', 'integer')
const realCol = formColumn('score', 'real')
const boolCol = formColumn('active', 'boolean')
const boolRequiredCol = formColumn('approved', 'boolean', { notNull: true })
const longCol = formColumn('body', 'longtext')
const blobCol = formColumn('avatar', 'blob')
const dateCol = formColumn('due', 'date')
const datetimeCol = formColumn('seen', 'datetime')
const autoCol = formColumn('id', 'integer', {
  primaryKey: true,
  primaryKeyOrder: 1,
  autoIncrement: true,
  notNull: true
})

assert.deepEqual(parseFormOptionValue(textCol, ' hello '), { ok: true, value: ' hello ' })
assert.deepEqual(parseFormOptionValue(longCol, 'long'), { ok: true, value: 'long' })
assert.deepEqual(parseFormOptionValue(blobCol, 'x'), { ok: false })
assert.deepEqual(parseFormOptionValue(intCol, ' 42 '), { ok: true, value: 42 })
assert.deepEqual(parseFormOptionValue(intCol, '4.2'), { ok: false })
assert.deepEqual(parseFormOptionValue(intCol, '999999999999999999999'), { ok: false })
assert.deepEqual(parseFormOptionValue(realCol, '1.5'), { ok: true, value: 1.5 })
assert.deepEqual(parseFormOptionValue(realCol, ''), { ok: false })
assert.deepEqual(parseFormOptionValue(boolCol, 'yes'), { ok: true, value: 1 })
assert.deepEqual(parseFormOptionValue(boolCol, 'no'), { ok: true, value: 0 })
assert.deepEqual(parseFormOptionValue(boolCol, 'true'), { ok: true, value: 1 })
assert.deepEqual(parseFormOptionValue(boolCol, 'false'), { ok: true, value: 0 })
assert.deepEqual(parseFormOptionValue(boolCol, 'maybe'), { ok: false })

assert.equal(formOptionKey(null), '')
assert.equal(formOptionKey(0), '0')
assert.equal(formOptionKey(1), '1')
assert.equal(formSqlParamFromValue(null, '5'), '5')
assert.equal(formSqlParamFromValue(textCol, ''), null)
assert.equal(formSqlParamFromValue(textCol, 'abc'), 'abc')
assert.equal(formSqlParamFromValue(intCol, ' 42 '), 42)
assert.equal(formSqlParamFromValue(intCol, ''), null)
assert.equal(formSqlParamFromValue(intCol, 'abc'), 'abc')
assert.equal(formSqlParamFromValue(realCol, '2.5'), 2.5)
assert.equal(formSqlParamFromValue(realCol, 'bad'), 'bad')
assert.equal(formSqlParamFromValue(boolCol, '1'), 1)
assert.equal(formSqlParamFromValue(boolCol, '0'), 0)

const staticNullable = formStaticOptionsForColumn(textCol, {
  kind: 'static',
  options: [
    { value: 'a', label: 'A' },
    { value: 'a', label: 'Duplicate' },
    { value: '', label: 'Empty' }
  ],
  sql: '',
  params: []
})
assert.deepEqual(
  staticNullable.map((option) => ({
    key: option.key,
    value: option.value,
    label: option.label,
    isNull: option.isNull
  })),
  [
    { key: '', value: null, label: 'None', isNull: true },
    { key: 'a', value: 'a', label: 'A', isNull: false }
  ]
)
const staticRequired = formStaticOptionsForColumn(requiredTextCol, {
  kind: 'static',
  options: [{ value: 'a', label: 'A' }],
  sql: '',
  params: []
})
assert.deepEqual(
  staticRequired.map((option) => option.key),
  ['a']
)
const staticInteger = formStaticOptionsForColumn(intCol, {
  kind: 'static',
  options: [
    { value: '7', label: 'Seven' },
    { value: 'x', label: 'Bad' },
    { value: '7', label: 'Again' }
  ],
  sql: '',
  params: []
})
assert.deepEqual(
  staticInteger.map((option) => option.key),
  ['', '7']
)
const yesNoNullable = formStaticOptionsForColumn(boolCol, {
  kind: 'yesNo',
  options: [],
  sql: '',
  params: []
})
assert.deepEqual(
  yesNoNullable.map((option) => [option.key, option.value, option.label, option.isNull]),
  [
    ['', null, 'None', true],
    ['1', 1, 'Yes', false],
    ['0', 0, 'No', false]
  ]
)
const yesNoRequired = formStaticOptionsForColumn(boolRequiredCol, {
  kind: 'yesNo',
  options: [],
  sql: '',
  params: []
})
assert.deepEqual(
  yesNoRequired.map((option) => option.key),
  ['1', '0']
)
assert.deepEqual(
  formStaticOptionsForColumn(textCol, { kind: 'yesNo', options: [], sql: '', params: [] }),
  []
)

const sqlFilteredNullable = formSqlOptionsForColumn(textCol, [
  { key: 'a', value: 'a', label: 'A', isNull: false },
  { key: 'a', value: 'a', label: 'Duplicate', isNull: false },
  { key: '', value: null, label: '', isNull: true }
])
assert.deepEqual(
  sqlFilteredNullable.map((option) => [option.key, option.label, option.isNull]),
  [
    ['a', 'A', false],
    ['', 'None', true]
  ]
)
const sqlFilteredRequired = formSqlOptionsForColumn(requiredTextCol, [
  { key: 'a', value: 'a', label: 'A', isNull: false },
  { key: '', value: null, label: '', isNull: true }
])
assert.deepEqual(
  sqlFilteredRequired.map((option) => option.key),
  ['a']
)

const oneColRuntime = runtimeOptionsFromQueryResult({
  columns: ['name'],
  rows: [['Alpha'], [null], [2]],
  truncated: false
})
assert.deepEqual(
  oneColRuntime.map((option) => [option.key, option.value, option.label, option.isNull]),
  [
    ['Alpha', 'Alpha', 'Alpha', false],
    ['', null, 'None', true],
    ['2', 2, '2', false]
  ]
)
const twoColRuntime = runtimeOptionsFromQueryResult({
  columns: ['label', 'value'],
  rows: [
    ['Alpha', 1],
    ['Beta', null],
    [null, 0],
    [{ binary: true }, 5]
  ],
  truncated: false
})
assert.deepEqual(
  twoColRuntime.map((option) => [option.key, option.value, option.label, option.isNull]),
  [
    ['1', 1, 'Alpha', false],
    ['', null, 'Beta', true],
    ['0', 0, '', false],
    ['5', 5, '[binary]', false]
  ]
)
const knownOptions = [{ key: 'a', value: 'a', label: 'A', isNull: false }]
assert.equal(withUnknownFormOption(knownOptions, 'a'), knownOptions)
assert.equal(withUnknownFormOption(knownOptions, ''), knownOptions)
const unknownOptions = withUnknownFormOption(knownOptions, 'z')
assert.equal(unknownOptions.length, 2)
assert.deepEqual(
  { ...unknownOptions[1], unknown: undefined },
  { key: 'z', value: 'z', label: 'z (not in list)', isNull: false, unknown: undefined }
)
assert.equal(unknownOptions[1].unknown, true)

const parsedPlaceholders = parseSqlPlaceholders(
  'SELECT \':literal\', "quoted", -- :comment\n :first, ::ignored, :first, :second_2 /* :block */ FROM t WHERE x = :first'
)
assert.deepEqual(parsedPlaceholders.names, ['first', 'second_2'])
assert.equal(parsedPlaceholders.hasUnsupported, false)
const unsupportedPlaceholders = parseSqlPlaceholders('SELECT :ok, ?, :1, @foo, $bar')
assert.deepEqual(unsupportedPlaceholders.names, ['ok'])
assert.equal(unsupportedPlaceholders.hasUnsupported, true)
assert.deepEqual(
  reconcileSqlParams('select * from t where a=:a and b=:b', [
    { name: 'a', column: 'colA' },
    { name: 'c', column: 'colC' }
  ]),
  [
    { name: 'a', column: 'colA' },
    { name: 'b', column: null }
  ]
)
assert.equal(sqlPlaceholderNameForColumn('full name', []), 'full_name')
assert.equal(sqlPlaceholderNameForColumn('1st', []), 'p_1st')
assert.equal(sqlPlaceholderNameForColumn('   ', []), 'param')
assert.equal(sqlPlaceholderNameForColumn('name', ['name', 'Name_2']), 'name_3')
assert.equal(sqlPlaceholderNameForColumn('a-b', []), 'a_b')

const depLayout = normalizeFormLayout({
  version: 1,
  page: { width: 100, height: 120 },
  elements: [
    {
      ...inputElement,
      id: 'province-input',
      props: { ...inputElement.props, column: 'province', label: 'Province' }
    },
    {
      ...dropdownElement,
      id: 'district-select',
      y: 20,
      props: {
        ...dropdownElement.props,
        column: 'district',
        label: 'District',
        options: {
          kind: 'sql',
          sql: 'select id, name from district where province_id = :province_id',
          params: [{ name: 'province_id', column: 'province' }]
        }
      }
    },
    {
      ...dropdownElement,
      id: 'city-select',
      y: 30,
      props: {
        ...dropdownElement.props,
        column: 'city',
        label: 'City',
        options: {
          kind: 'sql',
          sql: 'select id, name from city where district_id = :district_id',
          params: [{ name: 'district_id', column: 'district' }]
        }
      }
    }
  ]
})
const depTargets = formOptionQueryTargets(depLayout)
assert.equal(depTargets.length, 2)
assert.deepEqual(
  depTargets.map((target) => [target.elementId, target.column]),
  [
    ['district-select', 'district'],
    ['city-select', 'city']
  ]
)
const depGraph = buildFormDependencyGraph(depLayout)
assert.deepEqual(depGraph.order, ['district', 'city'])
assert.deepEqual(depGraph.direct, { province: ['district'], district: ['city'] })
assert.deepEqual(depGraph.sourcesByTarget, { district: ['province'], city: ['district'] })
assert.deepEqual(formDownstreamTargets(depGraph, 'province'), ['district', 'city'])
assert.deepEqual(formDownstreamTargets(depGraph, 'district'), ['city'])
assert.deepEqual(formDownstreamTargets(depGraph, 'city'), [])
assert.deepEqual(detectFormDependencyCycles(depGraph), [])

const cycleLayout = normalizeFormLayout({
  version: 1,
  page: { width: 100, height: 120 },
  elements: [
    {
      ...dropdownElement,
      id: 'cycle-a',
      props: {
        ...dropdownElement.props,
        column: 'a',
        options: {
          kind: 'sql',
          sql: 'select :b as value',
          params: [{ name: 'b', column: 'b' }]
        }
      }
    },
    {
      ...dropdownElement,
      id: 'cycle-b',
      y: 20,
      props: {
        ...dropdownElement.props,
        column: 'b',
        options: {
          kind: 'sql',
          sql: 'select :a as value',
          params: [{ name: 'a', column: 'a' }]
        }
      }
    }
  ]
})
const cycleGraph = buildFormDependencyGraph(cycleLayout)
assert.equal(detectFormDependencyCycles(cycleGraph).length, 1)
const cycleValidation = validateDatabaseForm(
  { object: 'people', layout: cycleLayout },
  formTableWith([formColumn('a', 'text'), formColumn('b', 'text')])
)
assert.ok(cycleValidation.errors.some((issue) => /Dependency cycle/.test(issue.message)))

assert.equal(controlSupportsColumn('input', textCol), true)
assert.equal(controlSupportsColumn('input', intCol), true)
assert.equal(controlSupportsColumn('input', realCol), true)
assert.equal(controlSupportsColumn('input', boolCol), false)
assert.equal(controlSupportsColumn('input', dateCol), false)
assert.equal(controlSupportsColumn('input', blobCol), false)
assert.equal(controlSupportsColumn('input', autoCol), false)
assert.equal(controlSupportsColumn('textarea', longCol), true)
assert.equal(controlSupportsColumn('textarea', textCol), false)
assert.equal(controlSupportsColumn('checkbox', boolCol), true)
assert.equal(controlSupportsColumn('checkbox', textCol), false)
assert.equal(controlSupportsColumn('dropdown', longCol), true)
assert.equal(controlSupportsColumn('dropdown', boolCol), true)
assert.equal(controlSupportsColumn('dropdown', dateCol), false)
assert.equal(controlSupportsColumn('segment', intCol), true)
assert.equal(controlSupportsColumn('segment', blobCol), false)
assert.equal(controlSupportsColumn('calendar', dateCol), true)
assert.equal(controlSupportsColumn('calendar', datetimeCol), true)
assert.equal(controlSupportsColumn('calendar', textCol), false)

const labelOnlyCoverage = validateDatabaseForm(
  {
    object: 'people',
    layout: {
      ...createEmptyFormLayout(),
      elements: [
        {
          ...labelElement,
          id: 'required-label',
          props: { ...labelElement.props, column: 'required_name', text: 'Required' }
        },
        { ...buttonElement, id: 'save-button', props: { action: 'save', text: 'Save' } }
      ]
    }
  },
  formTableWith([
    formColumn('id', 'integer', {
      primaryKey: true,
      primaryKeyOrder: 1,
      autoIncrement: true,
      notNull: true
    }),
    requiredTextCol
  ])
)
assert.equal(labelOnlyCoverage.errors.length, 1)
assert.match(
  labelOnlyCoverage.errors[0].message,
  /Required column "required_name" needs an editable control/
)

const autoBindingValidation = validateDatabaseForm(
  {
    object: 'people',
    layout: {
      ...createEmptyFormLayout(),
      elements: [{ ...inputElement, props: { ...inputElement.props, column: 'id' } }]
    }
  },
  formTableWith([
    formColumn('id', 'integer', {
      primaryKey: true,
      primaryKeyOrder: 1,
      autoIncrement: true,
      notNull: true
    })
  ])
)
assert.ok(autoBindingValidation.errors.some((issue) => /does not support/.test(issue.message)))

const missingColumnValidation = validateDatabaseForm(
  {
    object: 'people',
    layout: {
      ...createEmptyFormLayout(),
      elements: [
        { ...inputElement, id: 'missing-input', props: { ...inputElement.props, column: 'ghost' } },
        {
          ...labelElement,
          id: 'missing-label',
          y: 20,
          props: { ...labelElement.props, column: 'ghost_label', text: 'Ghost' }
        },
        {
          ...labelElement,
          id: 'blob-label',
          y: 30,
          props: { ...labelElement.props, column: 'avatar', text: 'Avatar' }
        }
      ]
    }
  },
  formTableWith([blobCol])
)
assert.ok(
  missingColumnValidation.errors.some((issue) => /missing column "ghost"/.test(issue.message))
)
assert.ok(
  missingColumnValidation.errors.some((issue) => /missing column "ghost_label"/.test(issue.message))
)
assert.ok(
  missingColumnValidation.errors.some((issue) => /cannot display binary/.test(issue.message))
)

const unknownActionValidation = validateDatabaseForm(
  {
    object: 'people',
    layout: {
      ...createEmptyFormLayout(),
      elements: [
        {
          ...buttonElement,
          props: { ...buttonElement.props, action: 'bogus' as typeof buttonElement.props.action }
        }
      ]
    }
  },
  formTableWith([])
)
assert.ok(unknownActionValidation.errors.some((issue) => /unknown action/.test(issue.message)))

const missingTableValidation = validateDatabaseForm(
  { object: 'gone', layout: createEmptyFormLayout() },
  null
)
assert.ok(
  missingTableValidation.errors.some((issue) => /Table "gone" no longer exists/.test(issue.message))
)

const changedColumnTypeValidation = validateDatabaseForm(
  { object: 'people', layout: boundEmailLayout },
  formTableWith([formColumn('email', 'boolean')])
)
assert.ok(
  changedColumnTypeValidation.errors.some((issue) =>
    /does not support .* column "email"/.test(issue.message)
  )
)

function singleOptionLayout(props: Record<string, unknown>, column = 'a'): FormLayout {
  return normalizeFormLayout({
    version: 1,
    page: { width: 100, height: 120 },
    elements: [
      {
        id: 'option-control',
        kind: 'dropdown',
        x: 0,
        y: 0,
        w: 35,
        h: 8,
        props: { column, label: 'Option', ...props }
      }
    ]
  })
}
const optionColumns = [
  formColumn('a', 'text'),
  formColumn('b', 'integer'),
  formColumn('unused', 'text')
]
const optionTable = formTableWith(optionColumns)
const optionErrorsFor = (layout: FormLayout): string[] =>
  validateDatabaseForm({ object: 'people', layout }, optionTable).errors.map(
    (issue) => issue.message
  )

assert.ok(
  optionErrorsFor(singleOptionLayout({ options: { kind: 'static', options: [] } })).some(
    (message) => /at least one option/.test(message)
  )
)
assert.ok(
  optionErrorsFor(
    singleOptionLayout({ options: { kind: 'static', options: [{ value: '', label: 'Empty' }] } })
  ).some((message) => /needs a value/.test(message))
)
assert.ok(
  optionErrorsFor(
    singleOptionLayout(
      {
        options: {
          kind: 'static',
          options: [
            { value: '1', label: 'One' },
            { value: ' 1 ', label: 'Again' }
          ]
        }
      },
      'b'
    )
  ).some((message) => /must be unique/.test(message))
)
assert.ok(
  optionErrorsFor(
    singleOptionLayout(
      { options: { kind: 'static', options: [{ value: 'x', label: 'Bad' }] } },
      'b'
    )
  ).some((message) => /not valid for INTEGER/.test(message))
)
assert.ok(
  optionErrorsFor(singleOptionLayout({ options: { kind: 'yesNo' } })).some((message) =>
    /need a Yes\/No column/.test(message)
  )
)
assert.ok(
  optionErrorsFor(singleOptionLayout({ options: { kind: 'sql', sql: '' } })).some((message) =>
    /need a query/.test(message)
  )
)
assert.ok(
  optionErrorsFor(
    singleOptionLayout({ options: { kind: 'sql', sql: 'select 1; delete from lookup' } })
  ).some((message) => /one SQL statement/.test(message))
)
assert.ok(
  optionErrorsFor(singleOptionLayout({ options: { kind: 'sql', sql: 'delete from lookup' } })).some(
    (message) => /single SELECT or WITH/.test(message)
  )
)
assert.ok(
  optionErrorsFor(
    singleOptionLayout({ options: { kind: 'sql', sql: 'select * from lookup where a = ?' } })
  ).some((message) => /named placeholders/.test(message))
)
assert.ok(
  optionErrorsFor(
    singleOptionLayout({
      options: { kind: 'sql', sql: 'select * from lookup where a = :missing', params: [] }
    })
  ).some((message) => /needs a source column/.test(message))
)
assert.ok(
  optionErrorsFor(
    singleOptionLayout({
      options: {
        kind: 'sql',
        sql: 'select * from lookup where a = :missing',
        params: [{ name: 'missing', column: 'ghost' }]
      }
    })
  ).some((message) => /missing column "ghost"/.test(message))
)
assert.ok(
  optionErrorsFor(
    singleOptionLayout({
      options: {
        kind: 'sql',
        sql: 'select * from lookup where a = :source',
        params: [{ name: 'source', column: 'unused' }]
      }
    })
  ).some((message) => /must use a column that is on the form/.test(message))
)

// ---- form frames as containers ----

const newFrameElement = createFormElement('frame', 0, 0, 'new-frame')
assert.equal(newFrameElement.kind, 'frame')
assert.deepEqual(newFrameElement.kind === 'frame' ? newFrameElement.children : null, [])

const legacyFrameLayout = normalizeFormLayout({
  version: FORM_LAYOUT_VERSION,
  page: { width: 100, height: 120 },
  elements: [
    {
      id: 'legacy-frame',
      kind: 'frame',
      x: 1,
      y: 2,
      w: 30,
      h: 20,
      props: { label: 'Legacy' }
    }
  ]
})
const normalizedLegacyFrame = legacyFrameLayout.elements[0]
assert.equal(normalizedLegacyFrame.kind, 'frame')
assert.deepEqual(normalizedLegacyFrame.kind === 'frame' ? normalizedLegacyFrame.children : null, [])

assert.throws(
  () =>
    normalizeFormLayout({
      version: FORM_LAYOUT_VERSION,
      page: { width: 100, height: 120 },
      elements: [
        {
          id: 'outer-frame',
          kind: 'frame',
          x: 1,
          y: 1,
          w: 60,
          h: 60,
          props: { label: 'Outer' },
          children: [
            {
              id: 'inner-frame',
              kind: 'frame',
              x: 1,
              y: 1,
              w: 20,
              h: 20,
              props: { label: 'Inner' },
              children: []
            }
          ]
        }
      ]
    }),
  /Frames cannot be nested/
)

assert.throws(
  () =>
    normalizeFormLayout({
      version: FORM_LAYOUT_VERSION,
      page: { width: 100, height: 120 },
      elements: [
        labelElement,
        {
          id: 'duplicate-frame',
          kind: 'frame',
          x: 10,
          y: 10,
          w: 40,
          h: 30,
          props: { label: 'Dup' },
          children: [{ ...labelElement, id: labelElement.id, x: 1, y: 1 }]
        }
      ]
    }),
  /Duplicate form element id/
)

const framedLayout = normalizeFormLayout({
  version: FORM_LAYOUT_VERSION,
  page: { width: 100, height: 120 },
  elements: [
    {
      id: 'tree-frame',
      kind: 'frame',
      x: 10,
      y: 20,
      w: 50,
      h: 40,
      props: { label: 'Group', fill: 'blue-light', border: 'slate-dark' },
      children: [
        {
          id: 'tree-child-input',
          kind: 'input',
          x: 2,
          y: 3,
          w: 35,
          h: 8,
          props: { column: 'email', label: 'Email' }
        },
        {
          id: 'tree-child-label',
          kind: 'label',
          x: 1,
          y: 1,
          w: 25,
          h: 4,
          props: { text: 'Hello' }
        }
      ]
    },
    {
      id: 'tree-root',
      kind: 'label',
      x: 70,
      y: 5,
      w: 20,
      h: 4,
      props: { text: 'Root' }
    }
  ]
})
assert.deepEqual(parseStoredFormLayout(serializeFormLayout(framedLayout)), framedLayout)

const framedLocations = formElementLocations(framedLayout)
assert.deepEqual(
  framedLocations.map((location) => location.element.id),
  ['tree-frame', 'tree-child-input', 'tree-child-label', 'tree-root']
)
assert.deepEqual(
  allFormElements(framedLayout).map((element) => element.id),
  ['tree-frame', 'tree-child-input', 'tree-child-label', 'tree-root']
)
const framedInputLocation = findFormElementLocation(framedLayout, 'tree-child-input')
assert.ok(framedInputLocation)
assert.equal(framedInputLocation.parentId, 'tree-frame')
assert.equal(framedInputLocation.absoluteX, 12)
assert.equal(framedInputLocation.absoluteY, 23)
assert.equal(framedInputLocation.index, 0)
const framedRootLocation = findFormElementLocation(framedLayout, 'tree-root')
assert.ok(framedRootLocation)
assert.equal(framedRootLocation.parentId, null)
assert.equal(framedRootLocation.absoluteX, 70)
assert.equal(framedRootLocation.absoluteY, 5)

const updatedFramedLayout = updateFormElement(framedLayout, 'tree-child-input', (element) => ({
  ...element,
  x: 4
}))
const updatedFramedLocation = findFormElementLocation(updatedFramedLayout, 'tree-child-input')
assert.ok(updatedFramedLocation)
assert.equal(updatedFramedLocation.element.x, 4)
assert.equal(updatedFramedLocation.absoluteX, 14)
const originalFramedInput = findFormElementLocation(framedLayout, 'tree-child-input')
assert.equal(originalFramedInput?.element.x, 2)
assert.equal(
  updateFormElement(framedLayout, 'missing', (element) => element),
  framedLayout
)

const insertedChild = createFormElement('button', 0, 30, 'inserted-child')
const insertedFrameLayout = insertFormElement(framedLayout, 'tree-frame', insertedChild)
const insertedFrame = insertedFrameLayout.elements[0]
assert.ok(insertedFrame.kind === 'frame')
assert.deepEqual(
  insertedFrame.children.map((child) => child.id),
  ['tree-child-input', 'tree-child-label', 'inserted-child']
)
const nestedInsertLayout = insertFormElement(framedLayout, 'tree-frame', newFrameElement)
assert.equal(nestedInsertLayout, framedLayout)

const removedChildResult = removeFormElement(framedLayout, 'tree-child-label')
assert.equal(removedChildResult.removed?.id, 'tree-child-label')
const removedChildFrame = removedChildResult.layout.elements[0]
assert.ok(removedChildFrame.kind === 'frame')
assert.deepEqual(
  removedChildFrame.children.map((child) => child.id),
  ['tree-child-input']
)
const removedFrameResult = removeFormElement(framedLayout, 'tree-frame')
assert.equal(removedFrameResult.removed?.kind, 'frame')
assert.deepEqual(
  allFormElements(removedFrameResult.layout).map((element) => element.id),
  ['tree-root']
)
assert.equal(removeFormElement(framedLayout, 'missing').layout, framedLayout)

const reorderedFrameChild = reorderFormElement(framedLayout, 'tree-child-input', 'forward')
const reorderedFrame = reorderedFrameChild.elements[0]
assert.ok(reorderedFrame.kind === 'frame')
assert.deepEqual(
  reorderedFrame.children.map((child) => child.id),
  ['tree-child-label', 'tree-child-input']
)
assert.deepEqual(
  reorderedFrameChild.elements.map((element) => element.id),
  ['tree-frame', 'tree-root']
)
const reorderedRootFrame = reorderFormElement(framedLayout, 'tree-frame', 'forward')
assert.deepEqual(
  reorderedRootFrame.elements.map((element) => element.id),
  ['tree-root', 'tree-frame']
)
const reorderedRootFrameItem = reorderedRootFrame.elements[1]
assert.ok(reorderedRootFrameItem.kind === 'frame')
assert.deepEqual(
  reorderedRootFrameItem.children.map((child) => child.id),
  ['tree-child-input', 'tree-child-label']
)

const clampedChildLayout = setFormElementPosition(
  framedLayout,
  'tree-child-input',
  'tree-frame',
  100,
  100
)
const clampedChildLocation = findFormElementLocation(clampedChildLayout, 'tree-child-input')
assert.ok(clampedChildLocation)
assert.equal(clampedChildLocation.element.x, 15)
assert.equal(clampedChildLocation.element.y, 32)
assert.equal(clampedChildLocation.parentId, 'tree-frame')
assert.equal(setFormElementPosition(framedLayout, 'tree-frame', null, 10, 20), framedLayout)
const movedChildToPage = setFormElementPosition(framedLayout, 'tree-child-input', null, 5, 6)
const movedChildToPageLocation = findFormElementLocation(movedChildToPage, 'tree-child-input')
assert.ok(movedChildToPageLocation)
assert.equal(movedChildToPageLocation.parentId, null)
assert.equal(movedChildToPageLocation.element.x, 5)
assert.equal(movedChildToPageLocation.element.y, 6)

const reparentedChildToPage = reparentFormElement(framedLayout, 'tree-child-input', null)
const reparentedChildToPageLocation = findFormElementLocation(
  reparentedChildToPage,
  'tree-child-input'
)
assert.ok(reparentedChildToPageLocation)
assert.equal(reparentedChildToPageLocation.parentId, null)
assert.equal(reparentedChildToPageLocation.element.x, 12)
assert.equal(reparentedChildToPageLocation.element.y, 23)
assert.deepEqual(reparentFormElement(framedLayout, 'tree-child-input', null), reparentedChildToPage)

const reparentedRootToFrame = reparentFormElement(framedLayout, 'tree-root', 'tree-frame')
const reparentedRootToFrameLocation = findFormElementLocation(reparentedRootToFrame, 'tree-root')
assert.ok(reparentedRootToFrameLocation)
assert.equal(reparentedRootToFrameLocation.parentId, 'tree-frame')
assert.equal(reparentedRootToFrameLocation.element.x, 30)
assert.equal(reparentedRootToFrameLocation.element.y, 0)

const twoFramesLayout = normalizeFormLayout({
  version: FORM_LAYOUT_VERSION,
  page: { width: 100, height: 120 },
  elements: [
    {
      id: 'first-frame',
      kind: 'frame',
      x: 0,
      y: 0,
      w: 40,
      h: 40,
      props: { label: 'First' },
      children: []
    },
    {
      id: 'second-frame',
      kind: 'frame',
      x: 50,
      y: 0,
      w: 40,
      h: 40,
      props: { label: 'Second' },
      children: [
        {
          id: 'second-frame-child',
          kind: 'label',
          x: 1,
          y: 1,
          w: 10,
          h: 4,
          props: { text: 'Child' }
        }
      ]
    }
  ]
})
assert.equal(
  setFormElementPosition(twoFramesLayout, 'first-frame', 'second-frame', 0, 0),
  twoFramesLayout
)
assert.equal(
  reorderFormElementRelative(twoFramesLayout, 'first-frame', 'second-frame-child', true),
  twoFramesLayout
)
assert.equal(reparentFormElement(twoFramesLayout, 'first-frame', 'second-frame'), twoFramesLayout)

const reorderedRelativeOut = reorderFormElementRelative(
  framedLayout,
  'tree-child-input',
  'tree-root',
  true
)
assert.deepEqual(
  reorderedRelativeOut.elements.map((element) => element.id),
  ['tree-frame', 'tree-child-input', 'tree-root']
)
const movedOutLocation = findFormElementLocation(reorderedRelativeOut, 'tree-child-input')
assert.ok(movedOutLocation)
assert.equal(movedOutLocation.parentId, null)
assert.equal(movedOutLocation.element.x, 12)
assert.equal(movedOutLocation.element.y, 23)

const reorderedRelativeIn = reorderFormElementRelative(
  framedLayout,
  'tree-root',
  'tree-child-input',
  true
)
const movedInLocation = findFormElementLocation(reorderedRelativeIn, 'tree-root')
assert.ok(movedInLocation)
assert.equal(movedInLocation.parentId, 'tree-frame')
assert.equal(movedInLocation.index, 0)
assert.equal(movedInLocation.element.x, 30)
assert.equal(movedInLocation.element.y, 0)

const duplicateFrameSource = normalizeFormLayout({
  version: FORM_LAYOUT_VERSION,
  page: { width: 100, height: 120 },
  elements: [
    {
      id: 'dup-frame',
      kind: 'frame',
      x: 10,
      y: 10,
      w: 50,
      h: 40,
      props: { label: 'Group' },
      children: [
        {
          id: 'dup-frame-input',
          kind: 'input',
          x: 2,
          y: 2,
          w: 35,
          h: 8,
          props: { column: 'email', label: 'email' }
        },
        {
          id: 'dup-frame-label',
          kind: 'label',
          x: 1,
          y: 20,
          w: 25,
          h: 4,
          props: { text: 'Static' }
        }
      ]
    }
  ]
})
let duplicatedChildSeq = 0
const duplicatedFrame = duplicateFormElement(
  duplicateFrameSource,
  'dup-frame',
  'dup-frame-2',
  () => `dup-child-${++duplicatedChildSeq}`
)
assert.ok(duplicatedFrame)
assert.deepEqual(
  duplicatedFrame.layout.elements.map((element) => element.id),
  ['dup-frame', 'dup-frame-2']
)
assert.equal(duplicatedFrame.element.x, 11)
assert.equal(duplicatedFrame.element.y, 11)
assert.ok(duplicatedFrame.element.kind === 'frame')
assert.deepEqual(
  duplicatedFrame.element.children.map((child) => child.id),
  ['dup-child-1', 'dup-child-2']
)
const duplicatedChildInput = duplicatedFrame.element.children[0]
assert.equal(duplicatedChildInput.kind === 'input' ? duplicatedChildInput.props.column : 'x', null)
assert.equal(duplicatedChildInput.kind === 'input' ? duplicatedChildInput.props.label : 'x', '')
const duplicateSourceFrame = duplicateFrameSource.elements[0]
assert.ok(duplicateSourceFrame.kind === 'frame')
assert.equal(duplicateSourceFrame.children[0].id, 'dup-frame-input')

const validFramedLayout = normalizeFormLayout({
  version: FORM_LAYOUT_VERSION,
  page: { width: 100, height: 120 },
  elements: [
    {
      id: 'valid-frame',
      kind: 'frame',
      x: 10,
      y: 10,
      w: 50,
      h: 40,
      props: { label: 'Contact' },
      children: [
        {
          id: 'framed-email',
          kind: 'input',
          x: 0,
          y: 0,
          w: 35,
          h: 8,
          props: { column: 'email', label: 'Email' }
        }
      ]
    }
  ]
})
const validFramedValidation = validateDatabaseForm(
  { object: 'people', layout: validFramedLayout },
  validationTable
)
assert.equal(validFramedValidation.errors.length, 0)

const outOfFrameLayout = normalizeFormLayout({
  version: FORM_LAYOUT_VERSION,
  page: { width: 100, height: 120 },
  elements: [
    {
      id: 'valid-frame',
      kind: 'frame',
      x: 10,
      y: 10,
      w: 50,
      h: 40,
      props: { label: 'Contact' },
      children: [
        {
          id: 'framed-email',
          kind: 'input',
          x: 20,
          y: 0,
          w: 35,
          h: 8,
          props: { column: 'email', label: 'Email' }
        }
      ]
    }
  ]
})
const outOfFrameValidation = validateDatabaseForm(
  { object: 'people', layout: outOfFrameLayout },
  validationTable
)
assert.ok(
  outOfFrameValidation.errors.some((issue) => /must fit inside its frame/.test(issue.message))
)

const duplicateFramedColumnLayout = normalizeFormLayout({
  version: FORM_LAYOUT_VERSION,
  page: { width: 100, height: 120 },
  elements: [
    {
      id: 'framed-email-root',
      kind: 'input',
      x: 0,
      y: 60,
      w: 35,
      h: 8,
      props: { column: 'email', label: 'Root Email' }
    },
    {
      id: 'valid-frame',
      kind: 'frame',
      x: 10,
      y: 10,
      w: 50,
      h: 40,
      props: { label: 'Contact' },
      children: [
        {
          id: 'framed-email-child',
          kind: 'input',
          x: 0,
          y: 0,
          w: 35,
          h: 8,
          props: { column: 'email', label: 'Child Email' }
        }
      ]
    }
  ]
})
const duplicateFramedColumnValidation = validateDatabaseForm(
  { object: 'people', layout: duplicateFramedColumnLayout },
  validationTable
)
assert.ok(
  duplicateFramedColumnValidation.errors.some((issue) =>
    /more than one control/.test(issue.message)
  )
)

const framedMissingBinding = normalizeFormLayout({
  version: FORM_LAYOUT_VERSION,
  page: { width: 100, height: 120 },
  elements: [
    {
      id: 'missing-bind-frame',
      kind: 'frame',
      x: 10,
      y: 10,
      w: 50,
      h: 40,
      props: { label: 'Contact' },
      children: [
        {
          id: 'missing-bind-child',
          kind: 'input',
          x: 0,
          y: 0,
          w: 35,
          h: 8,
          props: { column: null, label: 'Unbound' }
        }
      ]
    }
  ]
})
assert.ok(
  validateDatabaseForm(
    { object: 'people', layout: framedMissingBinding },
    validationTable
  ).errors.some((issue) => /must be bound to a column/.test(issue.message))
)

const framedOptionsLayout = normalizeFormLayout({
  version: FORM_LAYOUT_VERSION,
  page: { width: 100, height: 120 },
  elements: [
    {
      id: 'framed-source',
      kind: 'input',
      x: 0,
      y: 0,
      w: 35,
      h: 8,
      props: { column: 'name', label: 'Name' }
    },
    {
      id: 'framed-options-frame',
      kind: 'frame',
      x: 5,
      y: 15,
      w: 80,
      h: 60,
      props: { label: 'Options' },
      children: [
        {
          id: 'framed-options-dropdown',
          kind: 'dropdown',
          x: 0,
          y: 0,
          w: 35,
          h: 8,
          props: {
            column: 'email',
            label: 'Email options',
            options: {
              kind: 'sql',
              sql: 'SELECT name FROM people WHERE name = :source',
              params: [{ name: 'source', column: 'name' }]
            }
          }
        }
      ]
    }
  ]
})
const framedOptionTargets = formOptionQueryTargets(framedOptionsLayout)
assert.deepEqual(
  framedOptionTargets.map((target) => target.elementId),
  ['framed-options-dropdown']
)
assert.deepEqual(framedOptionTargets[0].params, [{ name: 'source', column: 'name' }])
const framedDependencyGraph = buildFormDependencyGraph(framedOptionsLayout)
assert.deepEqual(framedDependencyGraph.direct.name, ['email'])
assert.deepEqual(formDownstreamTargets(framedDependencyGraph, 'name'), ['email'])
const framedOptionsValidation = validateDatabaseForm(
  { object: 'people', layout: framedOptionsLayout },
  validationTable
)
assert.equal(framedOptionsValidation.errors.length, 0)

const framedTabLayout = normalizeFormLayout({
  version: FORM_LAYOUT_VERSION,
  page: { width: 100, height: 120 },
  elements: [
    {
      id: 'tab-frame',
      kind: 'frame',
      x: 10,
      y: 10,
      w: 50,
      h: 30,
      props: { label: 'Tab' },
      children: [
        {
          id: 'tab-frame-child',
          kind: 'input',
          x: 0,
          y: 0,
          w: 35,
          h: 8,
          props: { column: 'name', label: 'Child' }
        }
      ]
    },
    {
      id: 'tab-root-input',
      kind: 'input',
      x: 2,
      y: 10,
      w: 35,
      h: 8,
      props: { column: 'email', label: 'Root' }
    }
  ]
})
assert.deepEqual(
  formTabOrder(framedTabLayout).map((element) => element.id),
  ['tab-root-input', 'tab-frame-child']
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

{
  const mem = new DatabaseSync(':memory:')
  mem.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)')
  mem.exec("INSERT INTO t (v) VALUES ('ok')")
  mem.exec('CREATE TABLE _ptnotes_internal (id INTEGER)')
  mem.exec('INSERT INTO _ptnotes_internal (id) VALUES (1)')
  installReadOnlyAuthorizer(mem)
  assert.equal((mem.prepare('SELECT v FROM t').get() as { v: string }).v, 'ok')
  assert.throws(() => mem.exec("INSERT INTO t (v) VALUES ('no')"))
  assert.throws(() => mem.exec("UPDATE t SET v = 'no'"))
  assert.throws(() => mem.exec('DELETE FROM t'))
  assert.throws(() => mem.exec('CREATE TABLE other (id INTEGER)'))
  assert.throws(() => mem.exec('PRAGMA writable_schema = ON'))
  assert.throws(() => mem.exec("ATTACH DATABASE '/tmp/ptnotes-should-not-exist.db' AS x"))
  assert.throws(() => mem.prepare('SELECT * FROM _ptnotes_internal').all())
  assert.throws(() => mem.prepare("SELECT load_extension('nope')").all())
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
  assert.deepEqual(manualRows.rowKeys, [[7]])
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
  assert.deepEqual(all.rowKeys, [[1], [2]])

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

  // Update rows through their primary key / rowid.
  assert.equal(
    await store.updateRow(project, created.id, {
      object: 'contacts',
      key: [1],
      values: { 'full name': 'Ada Byron' }
    }),
    1
  )
  const updated = await store.query(project, created.id, { object: 'contacts', search: 'Byron' })
  assert.equal(updated.total, 1)
  assert.equal(updated.rows[0][1], 'Ada Byron')
  await assert.rejects(
    () =>
      store.updateRow(project, created.id, {
        object: 'contacts',
        key: [2],
        values: { email: 'ada@example.com' }
      }),
    /"email" must be unique\./
  )
  await assert.rejects(
    () =>
      store.updateRow(project, created.id, {
        object: 'contacts',
        key: [2],
        values: { 'full name': null }
      }),
    /"full name" is required\./
  )
  assert.equal(
    await store.updateRow(project, created.id, {
      object: 'contacts',
      key: [999],
      values: { 'full name': 'Nobody' }
    }),
    0
  )

  // Tables without a primary key use the hidden rowid for update/delete.
  const rowidSchema = await store.createTable(project, created.id, {
    name: 'notes_no_pk',
    columns: [
      { name: 'title', type: 'text' },
      { name: 'body', type: 'longtext' }
    ]
  })
  assert.ok(findDatabaseObject(rowidSchema, 'notes_no_pk'))
  await store.insertRow(project, created.id, {
    object: 'notes_no_pk',
    values: { title: 'First', body: 'one' }
  })
  await store.insertRow(project, created.id, {
    object: 'notes_no_pk',
    values: { title: 'Second', body: 'two' }
  })
  const rowidRows = await store.query(project, created.id, { object: 'notes_no_pk' })
  assert.equal(rowidRows.total, 2)
  assert.equal(rowidRows.rowKeys.length, 2)
  assert.equal(rowidRows.rowKeys[0].length, 1)
  assert.equal(
    await store.updateRow(project, created.id, {
      object: 'notes_no_pk',
      key: rowidRows.rowKeys[0],
      values: { title: 'First (edited)' }
    }),
    1
  )
  assert.equal(
    await store.deleteRow(project, created.id, {
      object: 'notes_no_pk',
      key: rowidRows.rowKeys[1]
    }),
    1
  )
  const afterRowidEdit = await store.query(project, created.id, { object: 'notes_no_pk' })
  assert.equal(afterRowidEdit.total, 1)
  assert.equal(afterRowidEdit.rows[0][0], 'First (edited)')

  // Altering a table rebuilds it, copies data, and stores a backup first.
  const altered = await store.alterTable(project, created.id, {
    object: 'contacts',
    name: 'people',
    columns: [
      {
        name: 'id',
        type: 'integer',
        primaryKey: true,
        notNull: true,
        autoIncrement: true,
        sourceName: 'id'
      },
      { name: 'display_name', type: 'text', notNull: true, sourceName: 'full name' },
      { name: 'email', type: 'text', unique: true, sourceName: 'email' },
      { name: 'active', type: 'boolean', defaultValue: '1', sourceName: 'active' },
      { name: 'notes', type: 'text', defaultValue: 'n/a' }
    ]
  })
  const people = findDatabaseObject(altered, 'people')
  assert.ok(people)
  assert.equal(findDatabaseObject(altered, 'contacts'), undefined)
  assert.deepEqual(
    people.columns.map((c) => c.name),
    ['id', 'display_name', 'email', 'active', 'notes']
  )
  assert.equal(people.columns[0].autoIncrement, true)
  assert.equal(people.columns[2].unique, true)
  const peopleRows = await store.query(project, created.id, { object: 'people' })
  assert.equal(peopleRows.total, 2)
  assert.equal(peopleRows.rows[0][1], 'Ada Byron')
  assert.equal(peopleRows.rows[0][4], 'n/a')
  assert.equal(peopleRows.rows[1][1], 'Grace Hopper')

  await assert.rejects(
    () =>
      store.alterTable(project, created.id, {
        object: 'people',
        name: 'people',
        columns: [
          {
            name: 'id',
            type: 'integer',
            primaryKey: true,
            notNull: true,
            autoIncrement: true,
            sourceName: 'id'
          },
          { name: 'display_name', type: 'text', notNull: true, sourceName: 'display_name' },
          { name: 'required_new', type: 'text', notNull: true }
        ]
      }),
    /required and needs a default value/
  )
  await assert.rejects(
    () =>
      store.alterTable(project, created.id, {
        object: 'people',
        name: 'manual_ids',
        columns: [
          { name: 'id', type: 'integer', primaryKey: true, notNull: true, sourceName: 'id' }
        ]
      }),
    /already exists/
  )

  // Unchecking auto-increment during an edit turns the column into a manual key.
  const autoSchema = await store.createTable(project, created.id, {
    name: 'auto_test',
    columns: [
      { name: 'id', type: 'integer', primaryKey: true, autoIncrement: true },
      { name: 'label', type: 'text' }
    ]
  })
  assert.equal(findDatabaseObject(autoSchema, 'auto_test')?.columns[0].autoIncrement, true)
  await store.insertRow(project, created.id, {
    object: 'auto_test',
    values: { label: 'Generated' }
  })
  const manualized = await store.alterTable(project, created.id, {
    object: 'auto_test',
    name: 'auto_test',
    columns: [
      { name: 'id', type: 'integer', primaryKey: true, notNull: true, sourceName: 'id' },
      { name: 'label', type: 'text', sourceName: 'label' }
    ]
  })
  const manualizedTable = findDatabaseObject(manualized, 'auto_test')
  assert.ok(manualizedTable)
  assert.equal(manualizedTable.columns[0].autoIncrement, false)
  assert.equal(manualizedTable.columns[0].logicalType, 'integer')
  const manualizedRows = await store.query(project, created.id, { object: 'auto_test' })
  assert.equal(manualizedRows.rows[0][0], 1)
  assert.equal(manualizedRows.rows[0][1], 'Generated')
  await assert.rejects(
    () =>
      store.insertRow(project, created.id, {
        object: 'auto_test',
        values: { label: 'Missing id' }
      }),
    /"id" is required\./
  )

  // Defaults display unquoted, re-save without quoting twice, and apply on insert.
  const defaultsSchema = await store.createTable(project, created.id, {
    name: 'defaults_test',
    columns: [
      { name: 'id', type: 'integer', primaryKey: true, autoIncrement: true },
      { name: 'note', type: 'text', defaultValue: "N/A's" },
      { name: 'flag', type: 'boolean', defaultValue: 'y' }
    ]
  })
  const defaultsTable = findDatabaseObject(defaultsSchema, 'defaults_test')
  assert.ok(defaultsTable)
  assert.equal(defaultValueForEditor('text', defaultsTable.columns[1].defaultValue), "N/A's")
  assert.equal(defaultValueForEditor('boolean', defaultsTable.columns[2].defaultValue), '1')
  await store.insertRow(project, created.id, { object: 'defaults_test', values: {} })
  const defaultRow = await store.query(project, created.id, { object: 'defaults_test' })
  assert.equal(defaultRow.rows[0][1], "N/A's")
  assert.equal(defaultRow.rows[0][2], 1)
  const resavedDefaults = await store.alterTable(project, created.id, {
    object: 'defaults_test',
    name: 'defaults_test',
    columns: defaultsTable.columns.map((col) => ({
      name: col.name,
      type: col.logicalType,
      defaultValue: defaultValueForEditor(col.logicalType, col.defaultValue) || null,
      primaryKey: col.primaryKey,
      notNull: col.notNull,
      unique: col.unique,
      autoIncrement: col.autoIncrement,
      sourceName: col.name
    }))
  })
  const resavedDefaultTable = findDatabaseObject(resavedDefaults, 'defaults_test')
  assert.ok(resavedDefaultTable)
  assert.equal(resavedDefaultTable.columns[1].defaultValue, "'N/A''s'")
  assert.equal(resavedDefaultTable.columns[2].defaultValue, '1')
  await store.insertRow(project, created.id, { object: 'defaults_test', values: {} })
  const defaultRows = await store.query(project, created.id, { object: 'defaults_test' })
  assert.equal(defaultRows.total, 2)
  assert.equal(defaultRows.rows[1][1], "N/A's")
  assert.equal(defaultRows.rows[1][2], 1)
  await store.deleteTable(project, created.id, 'defaults_test')

  // A view (created outside the API) is listed read-only and rejects writes.
  const dbPath = store.dbPath(project, created.id)
  const raw = new DatabaseSync(dbPath)
  raw.exec('CREATE VIEW active_contacts AS SELECT id, display_name FROM people WHERE active = 1')
  raw.close()
  const withView = await store.schema(project, created.id)
  const viewObj = findDatabaseObject(withView, 'active_contacts')
  assert.ok(viewObj)
  assert.equal(viewObj.kind, 'view')
  assert.equal(viewObj.editable, false)
  const viewRows = await store.query(project, created.id, { object: 'active_contacts' })
  assert.equal(viewRows.total, 1)
  assert.equal(viewRows.rows[0][1], 'Ada Byron')
  assert.deepEqual(viewRows.rowKeys, [[]])
  await assert.rejects(
    () =>
      store.insertRow(project, created.id, {
        object: 'active_contacts',
        values: { id: 1 }
      }),
    /read-only/
  )
  await assert.rejects(
    () =>
      store.alterTable(project, created.id, {
        object: 'active_contacts',
        name: 'edited_view',
        columns: [{ name: 'id', type: 'integer', sourceName: 'id' }]
      }),
    /Views cannot be edited/
  )

  // SQL console: reads return rows, writes report changes and save a backup.
  const sqlSelect = await store.runSql(
    project,
    created.id,
    "SELECT id, display_name, x'00ff' AS payload FROM people ORDER BY id;"
  )
  assert.deepEqual(sqlSelect.columns, ['id', 'display_name', 'payload'])
  assert.equal(sqlSelect.hasWrite, false)
  assert.equal(sqlSelect.changes, 0)
  assert.equal(sqlSelect.truncated, false)
  assert.deepEqual(sqlSelect.rows[0], [1, 'Ada Byron', { blobSize: 2 }])
  assert.deepEqual(sqlSelect.rows[1], [2, 'Grace Hopper', { blobSize: 2 }])

  const sqlUpdate = await store.runSql(
    project,
    created.id,
    "UPDATE people SET notes = 'from sql' WHERE id = 1"
  )
  assert.equal(sqlUpdate.hasWrite, true)
  assert.equal(sqlUpdate.changes, 1)
  assert.deepEqual(sqlUpdate.columns, [])
  const sqlUpdatedRow = await store.query(project, created.id, { object: 'people' })
  assert.equal(sqlUpdatedRow.rows[0][4], 'from sql')

  const sqlCreate = await store.runSql(
    project,
    created.id,
    'CREATE TABLE sql_made (id INTEGER PRIMARY KEY, label TEXT)'
  )
  assert.equal(sqlCreate.hasWrite, true)
  const sqlInsert = await store.runSql(
    project,
    created.id,
    "INSERT INTO sql_made (label) VALUES ('first'), ('second')"
  )
  assert.equal(sqlInsert.changes, 2)
  const sqlMadeRows = await store.runSql(
    project,
    created.id,
    'SELECT label FROM sql_made ORDER BY id'
  )
  assert.deepEqual(sqlMadeRows.rows, [['first'], ['second']])
  const sqlDrop = await store.runSql(project, created.id, 'DROP TABLE sql_made')
  assert.equal(sqlDrop.hasWrite, true)
  assert.equal(findDatabaseObject(await store.schema(project, created.id), 'sql_made'), undefined)

  await assert.rejects(
    () => store.runSql(project, created.id, 'SELECT 1; SELECT 2'),
    /one SQL statement at a time/
  )
  await assert.rejects(
    () => store.runSql(project, created.id, 'ATTACH DATABASE "/tmp/ptnotes-nope.db" AS x'),
    /not authorized/
  )
  await assert.rejects(
    () => store.runSql(project, created.id, 'PRAGMA writable_schema = ON'),
    /not authorized/
  )
  await assert.rejects(
    () => store.runSql(project, created.id, 'CREATE TABLE _ptnotes_forms (id TEXT)'),
    /not authorized/
  )

  // Saved queries live in the same database file, hidden from the schema list.
  assert.deepEqual(await store.listQueries(project, created.id), [])
  const savedQueries = await store.saveQuery(project, created.id, {
    name: 'Active people',
    sql: 'SELECT * FROM people WHERE active = 1;'
  })
  assert.equal(savedQueries.length, 1)
  assert.equal(savedQueries[0].name, 'Active people')
  assert.equal(savedQueries[0].sql, 'SELECT * FROM people WHERE active = 1')
  await assert.rejects(
    () =>
      store.saveQuery(project, created.id, {
        name: 'active people',
        sql: 'SELECT 1'
      }),
    /already exists/
  )
  const updatedQueries = await store.saveQuery(project, created.id, {
    id: savedQueries[0].id,
    name: 'Active people',
    sql: 'SELECT id FROM people'
  })
  assert.equal(updatedQueries.length, 1)
  assert.equal(updatedQueries[0].sql, 'SELECT id FROM people')
  const twoQueries = await store.saveQuery(project, created.id, {
    name: 'Second query',
    sql: 'SELECT 1'
  })
  assert.deepEqual(
    twoQueries.map((q) => q.name),
    ['Active people', 'Second query']
  )
  assert.deepEqual(
    (await store.listQueries(project, created.id)).map((q) => q.name),
    ['Active people', 'Second query']
  )
  const hiddenSchema = await store.schema(project, created.id)
  assert.equal(findDatabaseObject(hiddenSchema, '_ptnotes_queries'), undefined)
  const remainingQueries = await store.deleteQuery(project, created.id, savedQueries[0].id)
  assert.deepEqual(
    remainingQueries.map((q) => q.name),
    ['Second query']
  )

  // Views can be created, edited, queried read-only, and deleted.
  const viewSchema = await store.saveView(project, created.id, {
    name: 'active_view',
    select: 'SELECT id, display_name FROM people WHERE active = 1;'
  })
  const savedView = findDatabaseObject(viewSchema, 'active_view')
  assert.ok(savedView)
  assert.equal(savedView.kind, 'view')
  assert.equal(savedView.editable, false)
  assert.deepEqual(
    savedView.columns.map((c) => c.name),
    ['id', 'display_name']
  )
  assert.match(savedView.sql ?? '', /^CREATE VIEW "active_view" AS/)
  const savedViewRows = await store.query(project, created.id, { object: 'active_view' })
  assert.equal(savedViewRows.total, 1)
  assert.equal(savedViewRows.rows[0][1], 'Ada Byron')
  assert.deepEqual(savedViewRows.rowKeys, [[]])
  await assert.rejects(
    () =>
      store.saveView(project, created.id, {
        name: 'people',
        select: 'SELECT 1'
      }),
    /already exists/
  )
  await assert.rejects(
    () =>
      store.saveView(project, created.id, {
        name: 'bad_view',
        select: 'DELETE FROM people'
      }),
    /needs a SELECT/
  )
  const editedViewSchema = await store.saveView(project, created.id, {
    object: 'active_view',
    name: 'active_people_view',
    select: 'SELECT id, email FROM people WHERE active = 1'
  })
  assert.equal(findDatabaseObject(editedViewSchema, 'active_view'), undefined)
  const editedView = findDatabaseObject(editedViewSchema, 'active_people_view')
  assert.ok(editedView)
  assert.deepEqual(
    editedView.columns.map((c) => c.name),
    ['id', 'email']
  )
  const afterDeleteView = await store.deleteView(project, created.id, 'active_people_view')
  assert.equal(findDatabaseObject(afterDeleteView, 'active_people_view'), undefined)
  await assert.rejects(() => store.deleteView(project, created.id, 'people'), /Only views/)

  // Editing a table keeps dependent views working, including table renames.
  await store.createTable(project, created.id, {
    name: 'view_base',
    columns: [
      { name: 'id', type: 'integer', primaryKey: true, autoIncrement: true },
      { name: 'name', type: 'text' }
    ]
  })
  await store.insertRow(project, created.id, {
    object: 'view_base',
    values: { name: 'Base row' }
  })
  await store.saveView(project, created.id, {
    name: 'view_base_view',
    select: 'SELECT id, name FROM view_base'
  })
  await store.alterTable(project, created.id, {
    object: 'view_base',
    name: 'view_base',
    columns: [
      {
        name: 'id',
        type: 'integer',
        primaryKey: true,
        notNull: true,
        autoIncrement: true,
        sourceName: 'id'
      },
      { name: 'name', type: 'text', sourceName: 'name' },
      { name: 'extra', type: 'text', defaultValue: 'x' }
    ]
  })
  const baseViewAfterAdd = await store.query(project, created.id, { object: 'view_base_view' })
  assert.equal(baseViewAfterAdd.total, 1)
  assert.equal(baseViewAfterAdd.rows[0][1], 'Base row')
  const renamedBaseSchema = await store.alterTable(project, created.id, {
    object: 'view_base',
    name: 'view_base_renamed',
    columns: [
      {
        name: 'id',
        type: 'integer',
        primaryKey: true,
        notNull: true,
        autoIncrement: true,
        sourceName: 'id'
      },
      { name: 'name', type: 'text', sourceName: 'name' },
      { name: 'extra', type: 'text', defaultValue: 'x', sourceName: 'extra' }
    ]
  })
  assert.ok(findDatabaseObject(renamedBaseSchema, 'view_base_renamed'))
  const baseViewAfterRename = await store.query(project, created.id, {
    object: 'view_base_view'
  })
  assert.equal(baseViewAfterRename.total, 1)
  assert.equal(baseViewAfterRename.rows[0][1], 'Base row')
  await store.deleteView(project, created.id, 'view_base_view')
  await store.deleteTable(project, created.id, 'view_base_renamed')

  // Forms are stored in the database file and follow table renames.
  assert.deepEqual(await store.listForms(project, created.id), [])
  await store.createTable(project, created.id, {
    name: 'form_target',
    columns: [
      { name: 'id', type: 'integer', primaryKey: true, autoIncrement: true },
      { name: 'title', type: 'text' },
      { name: 'active', type: 'boolean', defaultValue: '1' },
      { name: 'body', type: 'longtext' }
    ]
  })
  await store.insertRow(project, created.id, {
    object: 'form_target',
    values: { title: 'Alpha', active: true, body: 'Details' }
  })
  await store.saveView(project, created.id, {
    name: 'form_target_view',
    select: 'SELECT id, title FROM form_target'
  })
  const targetLayout = {
    ...createEmptyFormLayout(),
    elements: [
      {
        ...labelElement,
        id: 'target-title-label',
        props: { ...labelElement.props, text: 'Title' }
      },
      {
        ...inputElement,
        id: 'target-title-input',
        x: 16,
        y: 8,
        w: 40,
        h: 6,
        props: { ...inputElement.props, column: 'title', label: 'Title' }
      },
      {
        ...buttonElement,
        id: 'target-save',
        x: 16,
        y: 20,
        props: { ...buttonElement.props, action: 'save', text: 'Save' }
      }
    ]
  }
  const savedForms = await store.saveForm(project, created.id, {
    name: 'Target Details',
    object: 'form_target',
    layout: targetLayout
  })
  assert.equal(savedForms.length, 1)
  const targetForm = savedForms[0]
  assert.equal(targetForm.name, 'Target Details')
  assert.equal(targetForm.object, 'form_target')
  assert.deepEqual(targetForm.layout, normalizeFormLayout(targetLayout))
  await assert.rejects(
    () =>
      store.saveForm(project, created.id, {
        name: 'target details',
        object: 'form_target',
        layout: createEmptyFormLayout()
      }),
    /already exists/
  )
  await assert.rejects(
    () =>
      store.saveForm(project, created.id, {
        name: 'Bad Object',
        object: 'missing_table',
        layout: createEmptyFormLayout()
      }),
    /Table not found/
  )
  await assert.rejects(
    () =>
      store.saveForm(project, created.id, {
        name: 'View Form',
        object: 'form_target_view',
        layout: createEmptyFormLayout()
      }),
    /Table not found/
  )
  await assert.rejects(
    () =>
      store.saveForm(project, created.id, {
        id: targetForm.id,
        name: 'Target Form',
        object: 'form_target_view',
        layout: createEmptyFormLayout()
      }),
    /cannot be changed/
  )
  const editedLayout = {
    ...createEmptyFormLayout(),
    elements: [
      {
        ...inputElement,
        id: 'target-title-input',
        props: { ...inputElement.props, column: 'title', label: 'Name' }
      }
    ]
  }
  const editedForms = await store.saveForm(project, created.id, {
    id: targetForm.id,
    name: 'Target Form',
    object: 'form_target',
    layout: editedLayout
  })
  assert.equal(editedForms.length, 1)
  assert.equal(editedForms[0].id, targetForm.id)
  assert.equal(editedForms[0].name, 'Target Form')
  assert.deepEqual(editedForms[0].layout, normalizeFormLayout(editedLayout))
  assert.equal(editedForms[0].createdAt, targetForm.createdAt)
  assert.equal(editedForms[0].updatedAt >= targetForm.updatedAt, true)

  const renamedTargetForms = await store.renameForm(
    project,
    created.id,
    targetForm.id,
    '  Target Renamed  '
  )
  assert.equal(renamedTargetForms.length, 1)
  assert.equal(renamedTargetForms[0].id, targetForm.id)
  assert.equal(renamedTargetForms[0].name, 'Target Renamed')
  assert.equal(renamedTargetForms[0].object, 'form_target')
  assert.deepEqual(renamedTargetForms[0].layout, normalizeFormLayout(editedLayout))
  assert.equal(renamedTargetForms[0].createdAt, targetForm.createdAt)
  assert.equal(renamedTargetForms[0].updatedAt >= editedForms[0].updatedAt, true)

  const renamedFormSchema = await store.alterTable(project, created.id, {
    object: 'form_target',
    name: 'form_target_renamed',
    columns: [
      {
        name: 'id',
        type: 'integer',
        primaryKey: true,
        notNull: true,
        autoIncrement: true,
        sourceName: 'id'
      },
      { name: 'title', type: 'text', sourceName: 'title' },
      { name: 'active', type: 'boolean', defaultValue: '1', sourceName: 'active' },
      { name: 'body', type: 'longtext', sourceName: 'body' }
    ]
  })
  assert.ok(findDatabaseObject(renamedFormSchema, 'form_target_renamed'))
  const afterTableRenameForms = await store.listForms(project, created.id)
  assert.equal(
    afterTableRenameForms.find((f) => f.id === targetForm.id)?.object,
    'form_target_renamed'
  )

  const withTempForm = await store.saveForm(project, created.id, {
    name: 'Temp Form',
    object: 'form_target_renamed',
    layout: createEmptyFormLayout()
  })
  assert.equal(withTempForm.length, 2)
  const tempForm = withTempForm.find((f) => f.name === 'Temp Form')
  assert.ok(tempForm)
  await assert.rejects(
    () => store.renameForm(project, created.id, tempForm.id, 'target renamed'),
    /already exists/
  )
  await assert.rejects(
    () => store.renameForm(project, created.id, 'missing-form', 'Anything'),
    /Form not found/
  )
  await assert.rejects(
    () => store.renameForm(project, created.id, tempForm.id, '   '),
    /Form name is required/
  )
  const renamedTempForms = await store.renameForm(project, created.id, tempForm.id, 'Temp Renamed')
  assert.ok(renamedTempForms.some((f) => f.id === tempForm.id && f.name === 'Temp Renamed'))
  assert.equal((await store.deleteForm(project, created.id, tempForm.id)).length, 1)
  await store.deleteView(project, created.id, 'form_target_view')
  const afterViewDeleteForms = await store.listForms(project, created.id)
  assert.deepEqual(
    afterViewDeleteForms.map((f) => f.name),
    ['Target Renamed']
  )
  await store.deleteTable(project, created.id, 'form_target_renamed')
  assert.deepEqual(await store.listForms(project, created.id), [])
  await assert.rejects(
    () => store.runSql(project, created.id, 'SELECT * FROM _ptnotes_forms_v1'),
    /prohibited|not authorized/
  )

  // Deleting a row by primary key removes only that row.
  assert.equal(await store.deleteRow(project, created.id, { object: 'people', key: [2] }), 1)
  const peopleAfterDelete = await store.query(project, created.id, { object: 'people' })
  assert.equal(peopleAfterDelete.total, 1)
  assert.equal(peopleAfterDelete.rows[0][1], 'Ada Byron')

  // Deleting a table also creates a backup before dropping it.
  const afterDeleteTable = await store.deleteTable(project, created.id, 'auto_test')
  assert.equal(findDatabaseObject(afterDeleteTable, 'auto_test'), undefined)
  const backupDir = join(root, project, 'database', '.backups', created.id)
  const backups = await fs.readdir(backupDir)
  assert.ok(backups.filter((name) => name.endsWith('.db')).length >= 3)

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
  assert.equal(renamed[0].tableCount, 3)
  assert.equal(renamed[0].viewCount, 1)
  assert.equal(existsSync(join(root, project, 'database', '.backups', 'clients')), true)
  await assert.rejects(() => store.schema(project, created.id), /not found/)
  const empty = await store.deleteDatabase(project, 'clients')
  assert.deepEqual(empty, [])
  assert.equal((await store.listDatabases(project)).length, 0)
  assert.equal(existsSync(join(root, project, 'database', '.backups', 'clients')), false)

  // Backups: list, manual snapshot, restore (with reversible pre-restore capture), delete and cap.
  await store.createDatabase(project, 'Backups DB')
  const bk = 'backups-db'
  await store.createTable(project, bk, {
    name: 'items',
    columns: [
      { name: 'id', type: 'integer', primaryKey: true, autoIncrement: true },
      { name: 'title', type: 'text' }
    ]
  })
  await store.insertRow(project, bk, { object: 'items', values: { title: 'One' } })
  const manualBackups = await store.createBackup(project, bk)
  assert.equal(manualBackups[0].label, 'manual')
  assert.match(manualBackups[0].filename, /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-manual\.db$/)
  assert.ok(manualBackups[0].size > 0)
  const stamp = manualBackups[0].filename.slice(0, 24)
  assert.equal(
    manualBackups[0].createdAt,
    Date.parse(
      stamp.replace(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, '$1T$2:$3:$4.$5Z')
    )
  )

  await store.insertRow(project, bk, { object: 'items', values: { title: 'Temp' } })
  assert.equal((await store.query(project, bk, { object: 'items' })).total, 2)
  await store.restoreBackup(project, bk, manualBackups[0].filename)
  assert.equal((await store.query(project, bk, { object: 'items' })).total, 1)
  const afterRestore = await store.listBackups(project, bk)
  assert.equal(afterRestore[0].label, 'pre-restore')

  // Restoring the pre-restore capture brings the newer row back.
  await store.restoreBackup(project, bk, afterRestore[0].filename)
  assert.equal((await store.query(project, bk, { object: 'items' })).total, 2)

  await assert.rejects(
    () => store.deleteBackup(project, bk, '../evil.db'),
    /Invalid backup filename/
  )
  await assert.rejects(
    () => store.deleteBackup(project, bk, 'notes.txt'),
    /Invalid backup filename/
  )
  await assert.rejects(() => store.restoreBackup(project, bk, 'missing.db'), /Backup not found/)
  const fakeBackup = join(root, project, 'database', '.backups', bk, 'fake.db')
  await fs.writeFile(fakeBackup, 'not a sqlite file')
  await assert.rejects(
    () => store.restoreBackup(project, bk, 'fake.db'),
    /not a valid database backup/
  )
  await fs.rm(fakeBackup)

  const afterDeleteBackup = await store.deleteBackup(project, bk, manualBackups[0].filename)
  assert.ok(!afterDeleteBackup.some((b) => b.filename === manualBackups[0].filename))
  for (let i = 0; i < DATABASE_MAX_BACKUPS + 2; i++) {
    await new Promise((resolve) => setTimeout(resolve, 2))
    await store.createBackup(project, bk, `cap${i}`)
  }
  const cappedBackups = await store.listBackups(project, bk)
  assert.equal(cappedBackups.length, DATABASE_MAX_BACKUPS)
  assert.equal(cappedBackups[0].label, `cap${DATABASE_MAX_BACKUPS + 1}`)

  // BLOB previews: images get a data URL, text decodes, binary becomes a hex dump.
  await store.createTable(project, bk, {
    name: 'blobs',
    columns: [
      { name: 'id', type: 'integer', primaryKey: true, autoIncrement: true },
      { name: 'data', type: 'blob' },
      { name: 'label', type: 'text' }
    ]
  })
  const pngHex = '89504e470d0a1a0a0000000d49484452'
  const textHex = Buffer.from('hello world').toString('hex')
  const svgHex = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4"/></svg>'
  ).toString('hex')
  await store.runSql(project, bk, `INSERT INTO blobs (data) VALUES (x'${pngHex}')`)
  await store.runSql(project, bk, `INSERT INTO blobs (data) VALUES (x'${textHex}')`)
  await store.runSql(project, bk, `INSERT INTO blobs (data) VALUES (x'00010203ff')`)
  await store.runSql(project, bk, `INSERT INTO blobs (data) VALUES (zeroblob(300))`)
  await store.runSql(project, bk, `INSERT INTO blobs (data) VALUES (x'${svgHex}')`)
  await store.runSql(project, bk, `INSERT INTO blobs (data) VALUES (NULL)`)
  await store.runSql(
    project,
    bk,
    `INSERT INTO blobs (data) VALUES (CAST(replace(hex(zeroblob(40000)), '0', 'a') AS BLOB))`
  )
  const blobRows = await store.query(project, bk, { object: 'blobs' })
  assert.equal(blobRows.total, 7)
  assert.deepEqual(blobRows.rows[0][1], { blobSize: 16 })
  const readBlob = (index: number, column = 'data'): ReturnType<DatabaseStore['readBlob']> =>
    store.readBlob(project, bk, { object: 'blobs', column, key: blobRows.rowKeys[index] })

  const pngPreview = await readBlob(0)
  assert.equal(pngPreview.kind, 'image')
  assert.equal(pngPreview.mime, 'image/png')
  assert.equal(pngPreview.size, 16)
  assert.equal(pngPreview.truncated, false)
  assert.equal(
    pngPreview.dataUrl,
    `data:image/png;base64,${Buffer.from(pngHex, 'hex').toString('base64')}`
  )

  const textPreview = await readBlob(1)
  assert.equal(textPreview.kind, 'text')
  assert.equal(textPreview.mime, 'text/plain')
  assert.equal(textPreview.text, 'hello world')
  assert.equal(textPreview.truncated, false)

  const binaryPreview = await readBlob(2)
  assert.equal(binaryPreview.kind, 'binary')
  assert.equal(binaryPreview.mime, 'application/octet-stream')
  assert.match(binaryPreview.text ?? '', /^00000000 {2}00 01 02 03 ff/)
  assert.match(binaryPreview.text ?? '', /\.{5}$/)
  assert.equal(binaryPreview.truncated, false)

  const zeroPreview = await readBlob(3)
  assert.equal(zeroPreview.kind, 'binary')
  assert.equal(zeroPreview.size, 300)
  assert.equal(zeroPreview.truncated, true)
  assert.match(zeroPreview.text ?? '', /… 44 more bytes/)

  const svgPreview = await readBlob(4)
  assert.equal(svgPreview.kind, 'image')
  assert.equal(svgPreview.mime, 'image/svg+xml')
  assert.ok(svgPreview.dataUrl?.startsWith('data:image/svg+xml;base64,'))

  const bigTextPreview = await readBlob(6)
  assert.equal(bigTextPreview.kind, 'text')
  assert.equal(bigTextPreview.size, 80000)
  assert.equal(bigTextPreview.text?.length, 64 * 1024)
  assert.equal(bigTextPreview.truncated, true)

  await assert.rejects(() => readBlob(5), /not binary data/)
  await assert.rejects(() => readBlob(0, 'missing'), /Column not found/)
  await assert.rejects(
    () => store.readBlob(project, bk, { object: 'blobs', column: 'data', key: [99] }),
    /Row not found/
  )
  await assert.rejects(
    () => store.readBlob(project, bk, { object: 'missing', column: 'data', key: [1] }),
    /not found/
  )
  // Non-binary column values are rejected without leaking through the previewer.
  const labelKey = blobRows.rowKeys[1]
  await store.runSql(project, bk, "UPDATE blobs SET label = 'x' WHERE id = 2")
  await assert.rejects(
    () => store.readBlob(project, bk, { object: 'blobs', column: 'label', key: labelKey }),
    /not binary data/
  )

  // Invalid ids never escape the database folder.
  await assert.rejects(() => store.schema(project, '../evil'), /Invalid database id/)
  await assert.rejects(() => store.schema('../Demo Project', 'clients'), /Invalid project name/)
} finally {
  await fs.rm(root, { recursive: true, force: true })
}

// ---- database AI tools (database_schema / database_query / database_execute) ----

const toolRoot = await fs.mkdtemp(join(tmpdir(), 'ptnotes-db-tools-test-'))
try {
  const store = new DatabaseStore(() => toolRoot)
  const project = 'Tools Project'
  await fs.mkdir(join(toolRoot, project), { recursive: true })
  await store.createDatabase(project, 'Team DB')
  const calls: Array<Parameters<ToolContext['confirm']>[0]> = []
  let approve = true
  const ctx = {
    service: { root: toolRoot } as unknown as ToolContext['service'],
    activeProject: project,
    confirm: async (req) => {
      calls.push(req)
      return approve
    }
  } satisfies ToolContext

  const tool = (name: string): (typeof databaseTools)[number] => {
    const found = databaseTools.find((t) => t.definition.function.name === name)
    assert.ok(found, `tool ${name} exists`)
    return found
  }
  const run = async (
    name: string,
    args: Record<string, unknown>
  ): Promise<Record<string, unknown>> => {
    const raw = await tool(name).execute(args, ctx)
    return JSON.parse(raw) as Record<string, unknown>
  }

  assert.deepEqual(
    databaseTools.map((t) => t.definition.function.name),
    ['database_schema', 'database_query', 'database_execute']
  )

  // listing databases without a database argument
  let res = await run('database_schema', { database: '' })
  assert.equal(res.ok, true)
  const listed = res.databases as Array<{ id: string; tableCount: number }>
  assert.deepEqual(
    listed.map((d) => d.id),
    ['team-db']
  )
  assert.equal(listed[0].tableCount, 0)

  // execute: read-only SQL is rejected without asking for confirmation
  res = await run('database_execute', {
    database: 'team-db',
    sql: 'SELECT 1'
  })
  assert.equal(res.ok, false)
  assert.match(String(res.error), /database_query/)
  assert.equal(calls.length, 0, 'read-only execute does not prompt')

  // execute: cancelled write does not run
  approve = false
  res = await run('database_execute', {
    database: 'team-db',
    sql: 'CREATE TABLE "people" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT NOT NULL, "age" INTEGER)'
  })
  assert.equal(res.ok, false)
  assert.equal(res.cancelled, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].title, 'Confirm SQL Write')
  assert.equal(calls[0].confirmLabel, 'Run SQL')
  assert.match(calls[0].message, /team-db/)
  assert.match(calls[0].message, /Tools Project/)
  assert.match(calls[0].items[0], /CREATE TABLE "people"/)
  assert.equal((await store.listDatabases(project))[0].tableCount, 0)

  // execute: approved write is confirmed, backed up, and runs
  approve = true
  res = await run('database_execute', {
    database: 'Team DB',
    sql: 'CREATE TABLE "people" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT NOT NULL, "age" INTEGER)'
  })
  assert.equal(res.ok, true)
  assert.equal(res.database, 'team-db')
  assert.equal((await store.listDatabases(project))[0].tableCount, 1)
  const backups = await fs.readdir(join(toolRoot, project, 'database', '.backups', 'team-db'))
  assert.ok(backups.filter((name) => name.endsWith('.db')).length >= 1)

  // multi-statement SQL is rejected
  res = await run('database_execute', {
    database: 'team-db',
    sql: "INSERT INTO people (name) VALUES ('A'); INSERT INTO people (name) VALUES ('B')"
  })
  assert.equal(res.ok, false)
  assert.match(String(res.error), /one SQL statement/i)
  assert.equal(calls.length, 2, 'invalid multi-statement SQL never prompts')

  // writes through query are rejected without prompting
  res = await run('database_query', {
    database: 'team-db',
    sql: "INSERT INTO people (name) VALUES ('Bad')"
  })
  assert.equal(res.ok, false)
  assert.match(String(res.error), /database_execute/)
  assert.equal(calls.length, 2)

  // seed rows and read them through SQL + object queries
  await store.insertRow(project, 'team-db', { object: 'people', values: { name: 'Ada', age: 36 } })
  await store.insertRow(project, 'team-db', {
    object: 'people',
    values: { name: 'Grace', age: 44 }
  })
  await store.insertRow(project, 'team-db', {
    object: 'people',
    values: { name: 'Linus', age: 28 }
  })

  res = await run('database_query', {
    database: 'team-db',
    sql: 'SELECT name, age FROM people ORDER BY age'
  })
  assert.equal(res.ok, true)
  assert.equal(res.mode, 'sql')
  assert.deepEqual(res.columns, ['name', 'age'])
  assert.deepEqual(res.rows, [
    ['Linus', 28],
    ['Ada', 36],
    ['Grace', 44]
  ])
  assert.equal(res.rowCount, 3)
  assert.equal(res.truncated, false)

  res = await run('database_query', {
    database: 'team-db',
    object: 'people',
    filters: [{ column: 'age', op: 'gte', value: 30 }],
    sort: [{ column: 'name', direction: 'desc' }],
    limit: 1
  })
  assert.equal(res.ok, true)
  assert.equal(res.mode, 'object')
  assert.deepEqual(res.rows, [[2, 'Grace', 44]])
  assert.equal(res.total, 2)
  assert.equal(res.hasMore, true)
  assert.deepEqual(res.rowKeys, [[2]])

  res = await run('database_query', {
    database: 'team-db',
    sql: 'SELECT 1',
    object: 'people'
  })
  assert.equal(res.ok, false)
  assert.match(String(res.error), /either/)

  res = await run('database_query', { database: 'team-db' })
  assert.equal(res.ok, false)

  // schema tool returns tables, columns, saved queries and bound forms
  await store.saveQuery(project, 'team-db', { name: 'Adults', sql: 'SELECT * FROM people' })
  await store.saveForm(project, 'team-db', {
    name: 'Person Form',
    object: 'people',
    layout: {
      ...createEmptyFormLayout(),
      elements: [
        {
          id: 'person-frame',
          kind: 'frame',
          x: 0,
          y: 0,
          w: 60,
          h: 30,
          props: { label: 'Person', fill: 'blue-light', border: 'slate-dark' },
          children: [
            {
              id: 'person-name',
              kind: 'input',
              x: 2,
              y: 2,
              w: 35,
              h: 8,
              props: { column: 'name', label: 'Full name' }
            }
          ]
        }
      ]
    }
  })

  // internal tables stay unauthorized through both tools
  res = await run('database_query', {
    database: 'team-db',
    sql: 'SELECT * FROM _ptnotes_forms_v1'
  })
  assert.equal(res.ok, false)
  assert.match(String(res.error), /prohibited|not authorized/)
  res = await run('database_execute', {
    database: 'team-db',
    sql: 'DROP TABLE _ptnotes_forms_v1'
  })
  assert.equal(res.ok, false)
  assert.match(String(res.error), /prohibited|not authorized/)
  res = await run('database_schema', { database: 'Team DB' })
  assert.equal(res.ok, true)
  const dbInfo = res.database as Record<string, unknown>
  assert.equal(dbInfo.id, 'team-db')
  const tables = dbInfo.tables as Array<{
    name: string
    editable: boolean
    columns: Array<{ name: string; type: string; primaryKey: boolean; autoIncrement: boolean }>
  }>
  assert.equal(tables[0].name, 'people')
  assert.equal(tables[0].editable, true)
  assert.equal(tables[0].columns[0].name, 'id')
  assert.equal(tables[0].columns[0].primaryKey, true)
  assert.equal(tables[0].columns[0].autoIncrement, true)
  assert.equal(tables[0].columns[1].type, 'text')
  const savedQueries = dbInfo.savedQueries as Array<{ name: string }>
  assert.equal(savedQueries[0].name, 'Adults')
  const forms = dbInfo.forms as Array<{
    name: string
    object: string
    elements: Array<{ kind: string; children?: Array<{ kind: string }> }>
  }>
  assert.equal(forms[0].name, 'Person Form')
  assert.equal(forms[0].object, 'people')
  assert.equal(forms[0].elements[0].kind, 'frame')
  assert.equal(forms[0].elements[0].children?.[0].kind, 'input')

  res = await run('database_schema', { database: 'missing' })
  assert.equal(res.ok, false)
  assert.match(String(res.error), /not found/)

  // querying an unknown object/database returns friendly errors
  res = await run('database_query', { database: 'missing', sql: 'SELECT 1' })
  assert.equal(res.ok, false)
  assert.match(String(res.error), /not found/)
  res = await run('database_query', { database: 'team-db', object: 'nope' })
  assert.equal(res.ok, false)
  assert.match(String(res.error), /not found/i)
} finally {
  await fs.rm(toolRoot, { recursive: true, force: true })
}

// ---- form option query path ----

{
  const optionRoot = await fs.mkdtemp(join(tmpdir(), 'ptnotes-form-option-test-'))
  try {
    const store = new DatabaseStore(() => optionRoot)
    const project = 'Option Project'
    await fs.mkdir(join(optionRoot, project), { recursive: true })
    const db = await store.createDatabase(project, 'Options DB')
    const schema = await store.createTable(project, db.id, {
      name: 'lookup',
      columns: [
        { name: 'id', type: 'integer', primaryKey: true, autoIncrement: true },
        { name: 'province_id', type: 'integer' },
        { name: 'name', type: 'text' },
        { name: 'active', type: 'boolean' },
        { name: 'body', type: 'longtext' }
      ]
    })
    const lookup = findDatabaseObject(schema, 'lookup')
    assert.ok(lookup)
    assert.equal(lookup.columns[4].type, 'LONGTEXT')
    assert.equal(lookup.columns[4].logicalType, 'longtext')

    await store.insertRow(project, db.id, {
      object: 'lookup',
      values: { province_id: 1, name: 'Alpha', active: true, body: 'A long entry' }
    })
    await store.insertRow(project, db.id, {
      object: 'lookup',
      values: { province_id: 1, name: 'Beta', active: false, body: 'Another' }
    })
    await store.insertRow(project, db.id, {
      object: 'lookup',
      values: { province_id: 2, name: 'Gamma', active: true, body: 'Third' }
    })
    await store.insertRow(project, db.id, {
      object: 'lookup',
      values: { province_id: null, name: 'Delta', active: false, body: 'Null province' }
    })

    const oneCol = await store.runFormOptionQuery(project, db.id, {
      sql: 'SELECT name FROM lookup ORDER BY id',
      limit: 2
    })
    assert.deepEqual(oneCol.columns, ['name'])
    assert.deepEqual(oneCol.rows, [['Alpha'], ['Beta']])
    assert.equal(oneCol.truncated, true)

    const bound = await store.runFormOptionQuery(project, db.id, {
      sql: 'SELECT name, id FROM lookup WHERE province_id = :province_id ORDER BY id',
      params: { province_id: 2 }
    })
    assert.deepEqual(bound.columns, ['name', 'id'])
    assert.deepEqual(bound.rows, [['Gamma', 3]])
    assert.equal(bound.truncated, false)

    const nullParam = await store.runFormOptionQuery(project, db.id, {
      sql: 'SELECT name, id FROM lookup WHERE (:province_id IS NULL OR province_id = :province_id) ORDER BY id',
      params: { province_id: null }
    })
    assert.equal(nullParam.rows.length, 4)
    const omittedParam = await store.runFormOptionQuery(project, db.id, {
      sql: 'SELECT name, id FROM lookup WHERE (:province_id IS NULL OR province_id = :province_id) ORDER BY id'
    })
    assert.equal(omittedParam.rows.length, 4)

    const typed = await store.runFormOptionQuery(project, db.id, {
      sql: 'SELECT body, active FROM lookup WHERE id = :id',
      params: { id: 4 }
    })
    assert.deepEqual(typed.rows, [['Null province', 0]])
    const typedNull = await store.runFormOptionQuery(project, db.id, {
      sql: 'SELECT name, province_id FROM lookup WHERE id = :id',
      params: { id: 4 }
    })
    assert.deepEqual(typedNull.rows, [['Delta', null]])

    const prepared = await store.runFormOptionQuery(project, db.id, {
      sql: 'SELECT name, id FROM lookup WHERE province_id = :province_id',
      prepareOnly: true
    })
    assert.deepEqual(prepared.columns, ['name', 'id'])
    assert.deepEqual(prepared.rows, [])
    assert.equal(prepared.truncated, false)

    await assert.rejects(
      () => store.runFormOptionQuery(project, db.id, { sql: 'SELECT * FROM missing_table' }),
      /no such table/i
    )
    await assert.rejects(
      () =>
        store.runFormOptionQuery(project, db.id, {
          sql: 'SELECT name FROM lookup; DELETE FROM lookup'
        }),
      /one SQL statement/
    )
    await assert.rejects(
      () => store.runFormOptionQuery(project, db.id, { sql: 'DELETE FROM lookup' }),
      /SELECT or WITH/
    )
    await assert.rejects(
      () => store.runFormOptionQuery(project, db.id, { sql: 'PRAGMA table_info(lookup)' }),
      /SELECT or WITH/
    )
    await assert.rejects(
      () =>
        store.runFormOptionQuery(project, db.id, {
          sql: 'SELECT id, name, province_id FROM lookup'
        }),
      /one or two columns/
    )
    await assert.rejects(
      () =>
        store.runFormOptionQuery(project, db.id, {
          sql: 'SELECT name FROM lookup WHERE id = ?'
        }),
      /named placeholders/
    )
    await assert.rejects(
      () =>
        store.runFormOptionQuery(project, db.id, {
          sql: 'SELECT name FORM lookup'
        }),
      /syntax error/i
    )
    await assert.rejects(
      () =>
        store.runFormOptionQuery(project, db.id, {
          sql: 'WITH doomed AS (SELECT id FROM lookup) DELETE FROM lookup WHERE id IN (SELECT id FROM doomed) RETURNING name'
        }),
      /one or two columns|readonly|authorized|prohibited|single SELECT or WITH/i
    )
    const recursive = await store.runFormOptionQuery(project, db.id, {
      sql: 'WITH RECURSIVE cnt(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM cnt WHERE x < 3) SELECT x FROM cnt ORDER BY x'
    })
    assert.deepEqual(recursive.rows, [[1], [2], [3]])
    const afterDenied = await store.query(project, db.id, { object: 'lookup' })
    assert.equal(afterDenied.total, 4)
  } finally {
    await fs.rm(optionRoot, { recursive: true, force: true })
  }
}

console.log('database tests passed')
