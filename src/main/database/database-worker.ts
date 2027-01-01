import { executeDatabaseOp } from './executor'
import { workerPort } from '../host/workerPort'
import type { DatabaseExecRequest, DatabaseExecResult } from './protocol'

/**
 * Electron utility-process entry for project SQLite operations. Every request
 * opens the database, configures it (DELETE journal, foreign keys, busy
 * timeout), installs the SQL authorizer, runs, and closes it again.
 */

const port = workerPort()

if (port) {
  port.onMessage((message) => {
    const msg = message as DatabaseExecRequest | undefined
    if (!msg || typeof msg !== 'object' || msg.type !== 'exec') return
    let reply: DatabaseExecResult
    try {
      const data = executeDatabaseOp(msg.dbPath, msg.op)
      reply = { type: 'result', reqId: msg.reqId, ok: true, data }
    } catch (err) {
      reply = {
        type: 'result',
        reqId: msg.reqId,
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      }
    }
    port.postMessage(reply)
  })
}
