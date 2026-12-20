import type {
  DatabaseCreateTableInput,
  DatabaseInsertRowInput,
  DatabaseQueryRequest
} from '@shared/database'

export type DatabaseOp =
  | { kind: 'init' }
  | { kind: 'meta' }
  | { kind: 'schema' }
  | { kind: 'query'; request: DatabaseQueryRequest }
  | { kind: 'createTable'; input: DatabaseCreateTableInput }
  | { kind: 'insertRow'; input: DatabaseInsertRowInput }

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
