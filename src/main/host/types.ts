/** Process-wide runtime services supplied by the host (Electron desktop or plain Node). */
export interface AppPaths {
  userData: string
  documents: string
  downloads: string
  temp: string
  appRoot: string
  appName: string
  version: string
}

/** One isolated worker process (Electron utility process or Node child process). */
export interface WorkerProcess {
  postMessage(message: unknown): void
  onMessage(listener: (message: unknown) => void): void
  onExit(listener: (code: number | null) => void): void
  kill(): void
}

export interface Host {
  paths: AppPaths
  /** Spawn an isolated Node worker running `scriptPath`. Returns null when unavailable. */
  spawnWorker(scriptPath: string, serviceName: string): WorkerProcess | null
  /** Primary display work area, when the host has a screen. */
  displayWorkArea(): { width: number; height: number } | null
}
