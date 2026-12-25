import { rpc, type InvokeCtx } from '../rpc/registry'
import type { DatabaseStore } from '../database/store'
import type {
  DatabaseAlterTableInput,
  DatabaseBlobReadInput,
  DatabaseCreateTableInput,
  DatabaseDeleteRowInput,
  DatabaseInsertRowInput,
  DatabaseQueryRequest,
  DatabaseSaveQueryInput,
  DatabaseSaveViewInput,
  DatabaseUpdateRowInput
} from '@shared/database'
import type { DatabaseFormOptionQueryInput, DatabaseSaveFormInput } from '@shared/databaseForms'

export function registerDatabaseIpc(store: DatabaseStore): void {
  rpc.handle('database:list', async (_e: InvokeCtx, project: string) =>
    store.listDatabases(project)
  )
  rpc.handle('database:create', async (_e: InvokeCtx, project: string, name: string) =>
    store.createDatabase(project, name)
  )
  rpc.handle(
    'database:rename',
    async (_e: InvokeCtx, project: string, id: string, newName: string) =>
      store.renameDatabase(project, id, newName)
  )
  rpc.handle('database:delete', async (_e: InvokeCtx, project: string, id: string) =>
    store.deleteDatabase(project, id)
  )
  rpc.handle('database:schema', async (_e: InvokeCtx, project: string, id: string) =>
    store.schema(project, id)
  )
  rpc.handle(
    'database:query',
    async (_e: InvokeCtx, project: string, id: string, request: DatabaseQueryRequest) =>
      store.query(project, id, request)
  )
  rpc.handle(
    'database:createTable',
    async (_e: InvokeCtx, project: string, id: string, input: DatabaseCreateTableInput) =>
      store.createTable(project, id, input)
  )
  rpc.handle(
    'database:alterTable',
    async (_e: InvokeCtx, project: string, id: string, input: DatabaseAlterTableInput) =>
      store.alterTable(project, id, input)
  )
  rpc.handle(
    'database:deleteTable',
    async (_e: InvokeCtx, project: string, id: string, name: string) =>
      store.deleteTable(project, id, name)
  )
  rpc.handle(
    'database:insertRow',
    async (_e: InvokeCtx, project: string, id: string, input: DatabaseInsertRowInput) =>
      store.insertRow(project, id, input)
  )
  rpc.handle(
    'database:updateRow',
    async (_e: InvokeCtx, project: string, id: string, input: DatabaseUpdateRowInput) =>
      store.updateRow(project, id, input)
  )
  rpc.handle(
    'database:deleteRow',
    async (_e: InvokeCtx, project: string, id: string, input: DatabaseDeleteRowInput) =>
      store.deleteRow(project, id, input)
  )
  rpc.handle('database:runSql', async (_e: InvokeCtx, project: string, id: string, sql: string) =>
    store.runSql(project, id, sql)
  )
  rpc.handle('database:listBackups', async (_e: InvokeCtx, project: string, id: string) =>
    store.listBackups(project, id)
  )
  rpc.handle(
    'database:createBackup',
    async (_e: InvokeCtx, project: string, id: string, label?: string) =>
      store.createBackup(project, id, label)
  )
  rpc.handle(
    'database:deleteBackup',
    async (_e: InvokeCtx, project: string, id: string, filename: string) =>
      store.deleteBackup(project, id, filename)
  )
  rpc.handle(
    'database:restoreBackup',
    async (_e: InvokeCtx, project: string, id: string, filename: string) =>
      store.restoreBackup(project, id, filename)
  )
  rpc.handle(
    'database:readBlob',
    async (_e: InvokeCtx, project: string, id: string, input: DatabaseBlobReadInput) =>
      store.readBlob(project, id, input)
  )
  rpc.handle('database:listQueries', async (_e: InvokeCtx, project: string, id: string) =>
    store.listQueries(project, id)
  )
  rpc.handle(
    'database:saveQuery',
    async (_e: InvokeCtx, project: string, id: string, input: DatabaseSaveQueryInput) =>
      store.saveQuery(project, id, input)
  )
  rpc.handle(
    'database:deleteQuery',
    async (_e: InvokeCtx, project: string, id: string, queryId: string) =>
      store.deleteQuery(project, id, queryId)
  )
  rpc.handle(
    'database:saveView',
    async (_e: InvokeCtx, project: string, id: string, input: DatabaseSaveViewInput) =>
      store.saveView(project, id, input)
  )
  rpc.handle(
    'database:deleteView',
    async (_e: InvokeCtx, project: string, id: string, name: string) =>
      store.deleteView(project, id, name)
  )
  rpc.handle('database:listForms', async (_e: InvokeCtx, project: string, id: string) =>
    store.listForms(project, id)
  )
  rpc.handle(
    'database:saveForm',
    async (_e: InvokeCtx, project: string, id: string, input: DatabaseSaveFormInput) =>
      store.saveForm(project, id, input)
  )
  rpc.handle(
    'database:renameForm',
    async (_e: InvokeCtx, project: string, id: string, formId: string, name: string) =>
      store.renameForm(project, id, formId, name)
  )
  rpc.handle(
    'database:deleteForm',
    async (_e: InvokeCtx, project: string, id: string, formId: string) =>
      store.deleteForm(project, id, formId)
  )
  rpc.handle(
    'database:runFormOptionQuery',
    async (_e: InvokeCtx, project: string, id: string, input: DatabaseFormOptionQueryInput) =>
      store.runFormOptionQuery(project, id, input)
  )
}
