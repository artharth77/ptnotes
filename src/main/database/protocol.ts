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

export type DatabaseOp =
  | { kind: 'init' }
  | { kind: 'meta' }
  | { kind: 'schema' }
  | { kind: 'query'; request: DatabaseQueryRequest }
  | { kind: 'createTable'; input: DatabaseCreateTableInput }
  | { kind: 'alterTable'; input: DatabaseAlterTableInput }
  | { kind: 'deleteTable'; name: string }
  | { kind: 'insertRow'; input: DatabaseInsertRowInput }
  | { kind: 'updateRow'; input: DatabaseUpdateRowInput }
  | { kind: 'deleteRow'; input: DatabaseDeleteRowInput }
  | { kind: 'sql'; sql: string }
  | { kind: 'queriesList' }
  | { kind: 'saveQuery'; input: DatabaseSaveQueryInput }
  | { kind: 'deleteQuery'; id: string }
  | { kind: 'saveView'; input: DatabaseSaveViewInput }
  | { kind: 'deleteView'; name: string }
  | { kind: 'readBlob'; input: DatabaseBlobReadInput }
  | { kind: 'formsList' }
  | { kind: 'saveForm'; input: DatabaseSaveFormInput }
  | { kind: 'renameForm'; id: string; name: string }
  | { kind: 'deleteForm'; id: string }
  | { kind: 'formOptionQuery'; input: DatabaseFormOptionQueryInput }

export interface DatabaseExecRequest {
  type: 'exec'
  reqId: number
  dbPath: string
  op: DatabaseOp
}

export interface DatabaseExecResult {
  type: 'result'
  reqId: number
  ok: boolean
  data?: unknown
  error?: string
}
