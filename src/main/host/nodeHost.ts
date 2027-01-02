import { fork } from 'node:child_process'
import { nodePaths } from './paths'
import type { AppPaths, Host, WorkerProcess } from './types'

/** Plain-Node host: OS path defaults and `child_process.fork` worker isolation. */
export function createNodeHost(overrides: Partial<AppPaths> = {}): Host {
  return {
    paths: nodePaths(overrides),
    spawnWorker(scriptPath, serviceName) {
      const env: NodeJS.ProcessEnv = { ...process.env }
      if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'
      try {
        const child = fork(scriptPath, [], {
          env,
          execPath: process.execPath,
          serialization: 'advanced',
          stdio: ['ignore', 'ignore', 'inherit', 'ipc']
        })
        const worker: WorkerProcess = {
          postMessage(message) {
            child.send(message as never)
          },
          onMessage(listener) {
            child.on('message', (msg) => listener(msg))
          },
          onExit(listener) {
            child.on('exit', (code) => listener(code))
          },
          kill() {
            child.kill()
          }
        }
        void serviceName
        return worker
      } catch (err) {
        console.error(`Failed to spawn worker ${scriptPath}:`, err)
        return null
      }
    },
    displayWorkArea() {
      return null
    }
  }
}
