import { nodePaths } from './paths'
import type { AppPaths, Host } from './types'

let current: Host | null = null

export function setHost(host: Host): void {
  current = host
}

export function getHost(): Host | null {
  return current
}

/** Host paths, falling back to Node defaults for headless tests. */
export function getHostPaths(): AppPaths {
  return current?.paths ?? nodePaths()
}
