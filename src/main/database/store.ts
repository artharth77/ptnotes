import { existsSync, promises as fs } from 'fs'
import { join } from 'path'
import { slugify } from '@shared/slug'
import {
  DATABASE_MAX_BACKUPS,
  isPotentiallyWriteSql,
  normalizeSqlStatement,
  parseDatabaseBackupFilename,
  validateDatabaseBackupFilename,
  validateDatabaseId,
  validateProjectKey,
  type DatabaseAlterTableInput,
  type DatabaseBackup,
  type DatabaseBlobPreview,
  type DatabaseBlobReadInput,
  type DatabaseCreateTableInput,
  type DatabaseDeleteRowInput,
  type DatabaseInsertRowInput,
  type DatabaseMeta,
  type DatabaseQueryRequest,
  type DatabaseQueryResult,
  type DatabaseSavedQuery,
  type DatabaseSaveQueryInput,
  type DatabaseSaveViewInput,
  type DatabaseSchema,
  type DatabaseSqlResult,
  type DatabaseUpdateRowInput
} from '@shared/database'
import type {
  DatabaseForm,
  DatabaseFormOptionQueryInput,
  DatabaseFormOptionQueryResult,
  DatabaseSaveFormInput
} from '@shared/databaseForms'
import { runDatabaseOp } from './runner'

/**
 * Per-project SQLite database files under `<project>/database/<id>.db`.
 * Every SQL statement runs through the isolated database worker (or the
 * in-process fallback in plain-Node tests); the DB is opened and closed per
 * operation, with DELETE journal mode so no sidecar files remain.
 */
export class DatabaseStore {
  private getRoot: () => string

  constructor(getRoot: () => string) {
    this.getRoot = getRoot
  }

  setRootDir(root: string): void {
    this.getRoot = () => root
  }

  private dbDir(project: string): string {
    return join(this.getRoot(), validateProjectKey(project), 'database')
  }

  dbPath(project: string, id: string): string {
    return join(this.dbDir(project), `${validateDatabaseId(id)}.db`)
  }

  private backupsDir(project: string, id: string): string {
    return join(this.dbDir(project), '.backups', validateDatabaseId(id))
  }

  private async writeBackup(project: string, id: string, label: string): Promise<string> {
    const dbPath = await this.requireDb(project, id)
    const dir = this.backupsDir(project, id)
    await fs.mkdir(dir, { recursive: true })
    const safeLabel = slugify(label).slice(0, 40) || 'backup'
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    let filename = `${stamp}-${safeLabel}.db`
    let counter = 1
    while (existsSync(join(dir, filename))) {
      filename = `${stamp}-${safeLabel}-${counter++}.db`
    }
    const dest = join(dir, filename)
    await fs.copyFile(dbPath, dest)
    await this.pruneBackups(dir)
    return dest
  }

  private async pruneBackups(dir: string): Promise<void> {
    const entries = await fs.readdir(dir).catch(() => [])
    const backups = entries.filter((name) => name.toLowerCase().endsWith('.db')).sort()
    const excess = backups.length - DATABASE_MAX_BACKUPS
    if (excess <= 0) return
    for (const name of backups.slice(0, excess)) {
      await fs.rm(join(dir, name), { force: true }).catch(() => {})
    }
  }

  private async requireDb(project: string, id: string): Promise<string> {
    const path = this.dbPath(project, id)
    try {
      await fs.access(path)
    } catch {
      throw new Error(`Database not found: ${id}`)
    }
    return path
  }

  private async metaFor(project: string, id: string): Promise<DatabaseMeta> {
    const path = this.dbPath(project, id)
    const stat = await fs.stat(path)
    const counts = (await runDatabaseOp(path, { kind: 'meta' }).catch(() => ({
      tableCount: 0,
      viewCount: 0
    }))) as { tableCount?: number; viewCount?: number }
    return {
      id,
      name: id,
      size: stat.size,
      modifiedAt: stat.mtimeMs,
      tableCount: counts.tableCount ?? 0,
      viewCount: counts.viewCount ?? 0
    }
  }

  async listDatabases(project: string): Promise<DatabaseMeta[]> {
    const dir = this.dbDir(project)
    const entries = await fs
      .readdir(dir, { withFileTypes: true })
      .catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return []
        throw err
      })
    const ids: string[] = []
    for (const entry of entries) {
      if (!entry.isFile()) continue
      if (entry.name.startsWith('.')) continue
      if (!entry.name.toLowerCase().endsWith('.db')) continue
      try {
        ids.push(validateDatabaseId(entry.name.slice(0, -3)))
      } catch {
        // Ignore files whose names are not valid database ids.
      }
    }
    ids.sort((a, b) => a.localeCompare(b))
    return Promise.all(ids.map((id) => this.metaFor(project, id)))
  }

  async createDatabase(project: string, name: string): Promise<DatabaseMeta> {
    const trimmed = String(name ?? '').trim()
    if (!trimmed) throw new Error('Database name is required.')
    if (!slugify(trimmed)) throw new Error('Database name needs at least one letter or number.')
    const id = validateDatabaseId(slugify(trimmed))
    const dir = this.dbDir(project)
    await fs.mkdir(dir, { recursive: true })
    const path = join(dir, `${id}.db`)
    if (existsSync(path)) throw new Error(`A database named "${id}" already exists.`)
    await runDatabaseOp(path, { kind: 'init' })
    return this.metaFor(project, id)
  }

  async renameDatabase(project: string, id: string, newName: string): Promise<DatabaseMeta[]> {
    const oldId = validateDatabaseId(id)
    const oldPath = await this.requireDb(project, oldId)
    const trimmed = String(newName ?? '').trim()
    if (!trimmed) throw new Error('Database name is required.')
    if (!slugify(trimmed)) throw new Error('Database name needs at least one letter or number.')
    const newId = validateDatabaseId(slugify(trimmed))
    if (newId !== oldId) {
      const newPath = this.dbPath(project, newId)
      if (existsSync(newPath)) throw new Error(`A database named "${newId}" already exists.`)
      await fs.rename(oldPath, newPath)
      const oldBackups = this.backupsDir(project, oldId)
      const newBackups = this.backupsDir(project, newId)
      if (existsSync(oldBackups)) {
        await fs.rm(newBackups, { recursive: true, force: true }).catch(() => {})
        await fs.rename(oldBackups, newBackups).catch(() => {})
      }
    }
    return this.listDatabases(project)
  }

  async deleteDatabase(project: string, id: string): Promise<DatabaseMeta[]> {
    const clean = validateDatabaseId(id)
    const path = await this.requireDb(project, clean)
    await fs.rm(path, { force: true })
    for (const suffix of ['-journal', '-wal', '-shm']) {
      await fs.rm(`${path}${suffix}`, { force: true }).catch(() => {})
    }
    await fs.rm(this.backupsDir(project, clean), { recursive: true, force: true }).catch(() => {})
    return this.listDatabases(project)
  }

  async schema(project: string, id: string): Promise<DatabaseSchema> {
    const path = await this.requireDb(project, id)
    return (await runDatabaseOp(path, { kind: 'schema' })) as DatabaseSchema
  }

  async query(
    project: string,
    id: string,
    request: DatabaseQueryRequest
  ): Promise<DatabaseQueryResult> {
    const path = await this.requireDb(project, id)
    return (await runDatabaseOp(path, { kind: 'query', request })) as DatabaseQueryResult
  }

  async createTable(
    project: string,
    id: string,
    input: DatabaseCreateTableInput
  ): Promise<DatabaseSchema> {
    const path = await this.requireDb(project, id)
    return (await runDatabaseOp(path, { kind: 'createTable', input })) as DatabaseSchema
  }

  async alterTable(
    project: string,
    id: string,
    input: DatabaseAlterTableInput
  ): Promise<DatabaseSchema> {
    const clean = validateDatabaseId(id)
    await this.requireDb(project, clean)
    await this.writeBackup(project, clean, String(input.object ?? 'table'))
    const path = this.dbPath(project, clean)
    return (await runDatabaseOp(path, { kind: 'alterTable', input })) as DatabaseSchema
  }

  async deleteTable(project: string, id: string, name: string): Promise<DatabaseSchema> {
    const clean = validateDatabaseId(id)
    await this.requireDb(project, clean)
    await this.writeBackup(project, clean, `delete-${String(name ?? 'table')}`)
    const path = this.dbPath(project, clean)
    return (await runDatabaseOp(path, { kind: 'deleteTable', name })) as DatabaseSchema
  }

  async insertRow(project: string, id: string, input: DatabaseInsertRowInput): Promise<number> {
    const path = await this.requireDb(project, id)
    const result = (await runDatabaseOp(path, { kind: 'insertRow', input })) as {
      changes?: number
    }
    return result.changes ?? 0
  }

  async updateRow(project: string, id: string, input: DatabaseUpdateRowInput): Promise<number> {
    const path = await this.requireDb(project, id)
    const result = (await runDatabaseOp(path, { kind: 'updateRow', input })) as {
      changes?: number
    }
    return result.changes ?? 0
  }

  async deleteRow(project: string, id: string, input: DatabaseDeleteRowInput): Promise<number> {
    const path = await this.requireDb(project, id)
    const result = (await runDatabaseOp(path, { kind: 'deleteRow', input })) as {
      changes?: number
    }
    return result.changes ?? 0
  }

  async runSql(project: string, id: string, sql: string): Promise<DatabaseSqlResult> {
    const clean = validateDatabaseId(id)
    const path = await this.requireDb(project, clean)
    const statement = normalizeSqlStatement(sql)
    if (isPotentiallyWriteSql(statement)) {
      await this.writeBackup(project, clean, 'sql')
    }
    return (await runDatabaseOp(path, { kind: 'sql', sql: statement })) as DatabaseSqlResult
  }

  async listBackups(project: string, id: string): Promise<DatabaseBackup[]> {
    const clean = validateDatabaseId(id)
    await this.requireDb(project, clean)
    const dir = this.backupsDir(project, clean)
    const entries = await fs.readdir(dir).catch(() => [] as string[])
    const backups: DatabaseBackup[] = []
    for (const name of entries) {
      if (!name.toLowerCase().endsWith('.db')) continue
      const stat = await fs.stat(join(dir, name)).catch(() => null)
      if (!stat?.isFile()) continue
      const parsed = parseDatabaseBackupFilename(name)
      backups.push({
        filename: name,
        label: parsed.label,
        size: stat.size,
        createdAt: parsed.createdAt ?? stat.mtimeMs
      })
    }
    return backups.sort((a, b) => b.createdAt - a.createdAt || b.filename.localeCompare(a.filename))
  }

  async createBackup(project: string, id: string, label = 'manual'): Promise<DatabaseBackup[]> {
    const clean = validateDatabaseId(id)
    await this.writeBackup(project, clean, label)
    return this.listBackups(project, clean)
  }

  async deleteBackup(project: string, id: string, filename: string): Promise<DatabaseBackup[]> {
    const clean = validateDatabaseId(id)
    await this.requireDb(project, clean)
    const file = validateDatabaseBackupFilename(filename)
    await fs.rm(join(this.backupsDir(project, clean), file), { force: true })
    return this.listBackups(project, clean)
  }

  async restoreBackup(project: string, id: string, filename: string): Promise<DatabaseMeta[]> {
    const clean = validateDatabaseId(id)
    const dbPath = await this.requireDb(project, clean)
    const file = validateDatabaseBackupFilename(filename)
    const backupPath = join(this.backupsDir(project, clean), file)
    const handle = await fs.open(backupPath, 'r').catch(() => null)
    if (!handle) throw new Error(`Backup not found: ${filename}`)
    try {
      const header = Buffer.alloc(16)
      const { bytesRead } = await handle.read(header, 0, 16, 0)
      if (bytesRead < 16 || header.toString('utf8', 0, 15) !== 'SQLite format 3') {
        throw new Error('This file is not a valid database backup.')
      }
    } finally {
      await handle.close()
    }
    await this.writeBackup(project, clean, 'pre-restore')
    await fs.copyFile(backupPath, dbPath)
    for (const suffix of ['-journal', '-wal', '-shm']) {
      await fs.rm(`${dbPath}${suffix}`, { force: true }).catch(() => {})
    }
    return this.listDatabases(project)
  }

  async readBlob(
    project: string,
    id: string,
    input: DatabaseBlobReadInput
  ): Promise<DatabaseBlobPreview> {
    const path = await this.requireDb(project, id)
    return (await runDatabaseOp(path, { kind: 'readBlob', input })) as DatabaseBlobPreview
  }

  async listQueries(project: string, id: string): Promise<DatabaseSavedQuery[]> {
    const path = await this.requireDb(project, id)
    return (await runDatabaseOp(path, { kind: 'queriesList' })) as DatabaseSavedQuery[]
  }

  async saveQuery(
    project: string,
    id: string,
    input: DatabaseSaveQueryInput
  ): Promise<DatabaseSavedQuery[]> {
    const path = await this.requireDb(project, id)
    return (await runDatabaseOp(path, { kind: 'saveQuery', input })) as DatabaseSavedQuery[]
  }

  async deleteQuery(project: string, id: string, queryId: string): Promise<DatabaseSavedQuery[]> {
    const path = await this.requireDb(project, id)
    return (await runDatabaseOp(path, { kind: 'deleteQuery', id: queryId })) as DatabaseSavedQuery[]
  }

  async saveView(
    project: string,
    id: string,
    input: DatabaseSaveViewInput
  ): Promise<DatabaseSchema> {
    const clean = validateDatabaseId(id)
    await this.requireDb(project, clean)
    await this.writeBackup(project, clean, `view-${String(input.name ?? 'view')}`)
    const path = this.dbPath(project, clean)
    return (await runDatabaseOp(path, { kind: 'saveView', input })) as DatabaseSchema
  }

  async deleteView(project: string, id: string, name: string): Promise<DatabaseSchema> {
    const clean = validateDatabaseId(id)
    await this.requireDb(project, clean)
    await this.writeBackup(project, clean, `delete-view-${String(name ?? 'view')}`)
    const path = this.dbPath(project, clean)
    return (await runDatabaseOp(path, { kind: 'deleteView', name })) as DatabaseSchema
  }

  async listForms(project: string, id: string): Promise<DatabaseForm[]> {
    const path = await this.requireDb(project, id)
    return (await runDatabaseOp(path, { kind: 'formsList' })) as DatabaseForm[]
  }

  async saveForm(
    project: string,
    id: string,
    input: DatabaseSaveFormInput
  ): Promise<DatabaseForm[]> {
    const path = await this.requireDb(project, id)
    return (await runDatabaseOp(path, { kind: 'saveForm', input })) as DatabaseForm[]
  }

  async renameForm(
    project: string,
    id: string,
    formId: string,
    name: string
  ): Promise<DatabaseForm[]> {
    const path = await this.requireDb(project, id)
    return (await runDatabaseOp(path, { kind: 'renameForm', id: formId, name })) as DatabaseForm[]
  }

  async deleteForm(project: string, id: string, formId: string): Promise<DatabaseForm[]> {
    const path = await this.requireDb(project, id)
    return (await runDatabaseOp(path, { kind: 'deleteForm', id: formId })) as DatabaseForm[]
  }

  async runFormOptionQuery(
    project: string,
    id: string,
    input: DatabaseFormOptionQueryInput
  ): Promise<DatabaseFormOptionQueryResult> {
    const path = await this.requireDb(project, id)
    return (await runDatabaseOp(path, {
      kind: 'formOptionQuery',
      input
    })) as DatabaseFormOptionQueryResult
  }
}
