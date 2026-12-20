import type {
  DatabaseAlterTableInput,
  DatabaseCreateTableInput,
  DatabaseDeleteRowInput,
  DatabaseInsertRowInput,
  DatabaseQueryRequest,
  DatabaseUpdateRowInput
} from '@shared/database'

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
