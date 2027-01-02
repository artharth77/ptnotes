import { app, screen, utilityProcess } from 'electron'
import type { Host } from './types'

/** Electron main-process host: native app paths and utility-process isolation. */
export function createElectronHost(): Host {
  return {
    paths: {
      userData: app.getPath('userData'),
      documents: app.getPath('documents'),
      downloads: app.getPath('downloads'),
      temp: app.getPath('temp'),
      appRoot: app.getAppPath(),
      appName: app.getName(),
      version: app.getVersion()
    },
    spawnWorker(scriptPath, serviceName) {
      const child = utilityProcess.fork(scriptPath, [], { serviceName })
      return {
        postMessage(message) {
          child.postMessage(message)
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
    },
    displayWorkArea() {
      try {
        const { width, height } = screen.getPrimaryDisplay().workAreaSize
        return { width, height }
      } catch {
        return null
      }
    }
  }
}
