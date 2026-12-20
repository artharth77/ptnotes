import { rpc, type InvokeCtx } from '../rpc/registry'
import type { DatabaseStore } from '../database/store'
import type {
  DatabaseCreateTableInput,
  DatabaseInsertRowInput,
  DatabaseQueryRequest
} from '@shared/database'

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
    'database:insertRow',
    async (_e: InvokeCtx, project: string, id: string, input: DatabaseInsertRowInput) =>
      store.insertRow(project, id, input)
  )
}
