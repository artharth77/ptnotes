import { join } from 'path'
import { utilityProcess, type UtilityProcess } from 'electron'
import { executeDatabaseOp } from './executor'
import type { DatabaseExecRequest, DatabaseExecResult, DatabaseOp } from './protocol'

/**
 * Isolates project-database SQL in an Electron utility process so a long query
 * or a crash cannot freeze the main process. Falls back to in-process
 * execution when no utility process is available (plain-Node tests).
 */

const DEFAULT_TIMEOUT_MS = 30_000

interface PendingRequest {
  resolve: (data: unknown) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

let worker: UtilityProcess | null = null
let nextReqId = 1
const pending = new Map<number, PendingRequest>()

function hasUtilityProcess(): boolean {
  try {
    return typeof utilityProcess?.fork === 'function'
  } catch {
    return false
  }
}

function workerScriptPath(): string {
  return process.env.PTNOTES_DATABASE_WORKER || join(__dirname, 'database-worker.js')
}

function spawnWorker(): void {
  const child = utilityProcess.fork(workerScriptPath(), [], {
    serviceName: 'ptnotes-database'
  })
  worker = child
  child.on('message', (msg: unknown) => {
    const reply = msg as DatabaseExecResult | undefined
    if (!reply || reply.type !== 'result' || reply.reqId === undefined) return
    const req = pending.get(reply.reqId)
    if (!req) return
    pending.delete(reply.reqId)
    clearTimeout(req.timer)
    if (reply.ok) req.resolve(reply.data)
    else req.reject(new Error(reply.error || 'Database operation failed.'))
  })
  child.on('exit', (code) => {
    if (worker !== child) return
    worker = null
    for (const [, req] of pending) {
      clearTimeout(req.timer)
      req.reject(new Error(`Database worker exited unexpectedly (code ${code}). Please retry.`))
    }
    pending.clear()
  })
}

function runViaWorker(dbPath: string, op: DatabaseOp, timeoutMs: number): Promise<unknown> {
  if (!worker) spawnWorker()
  const reqId = nextReqId++
  return new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => {
      const req = pending.get(reqId)
      if (!req) return
      pending.delete(reqId)
      clearTimeout(req.timer)
      reject(new Error('Database operation timed out and was cancelled.'))
      const dead = worker
      worker = null
      for (const [otherId, other] of pending) {
        clearTimeout(other.timer)
        other.reject(new Error('Database worker was restarted after a timeout. Please retry.'))
        pending.delete(otherId)
      }
      dead?.kill()
    }, timeoutMs)
    pending.set(reqId, { resolve, reject, timer })
    worker!.postMessage({
      type: 'exec',
      reqId,
      dbPath,
      op
    } satisfies DatabaseExecRequest)
  })
}

export async function runDatabaseOp(
  dbPath: string,
  op: DatabaseOp,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<unknown> {
  if (!hasUtilityProcess()) return executeDatabaseOp(dbPath, op)
  return runViaWorker(dbPath, op, timeoutMs)
}

/** Kill the database worker (called on app quit). */
export function shutdownDatabaseRunner(): void {
  for (const [, req] of pending) {
    clearTimeout(req.timer)
    req.reject(new Error('Database worker shut down.'))
  }
  pending.clear()
  if (worker) {
    worker.kill()
    worker = null
  }
}
