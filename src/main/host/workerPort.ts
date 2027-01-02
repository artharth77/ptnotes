/**
 * Message port for isolated worker scripts: Electron utility processes expose
 * `process.parentPort`, plain Node forked children expose `process.send`.
 */
export interface WorkerPort {
  onMessage(listener: (message: unknown) => void): void
  postMessage(message: unknown): void
}

interface ElectronParentPort {
  on(event: 'message', listener: (event: { data: unknown }) => void): void
  postMessage(message: unknown): void
}

export function workerPort(): WorkerPort | null {
  const parentPort = (process as unknown as { parentPort?: ElectronParentPort }).parentPort
  if (parentPort) {
    return {
      onMessage(listener) {
        parentPort.on('message', (event) => listener(event.data))
      },
      postMessage(message) {
        parentPort.postMessage(message)
      }
    }
  }
  if (typeof process.send === 'function') {
    const send = process.send.bind(process)
    return {
      onMessage(listener) {
        process.on('message', (message) => listener(message))
      },
      postMessage(message) {
        send(message)
      }
    }
  }
  return null
}
