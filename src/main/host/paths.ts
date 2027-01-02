import { existsSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { AppPaths } from './types'

/** CLI paths may be written with a leading `~`. */
export function expandHome(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/')) return join(homedir(), path.slice(2))
  return resolve(path)
}

function defaultUserDataDir(appName: string): string {
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', appName)
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
    return join(appData, appName)
  }
  const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return join(configHome, appName)
}

/** Walk up from `startDir` to the package root containing package.json. */
export function findAppRoot(startDir: string = __dirname): string {
  let dir = resolve(startDir)
  for (;;) {
    if (existsSync(join(dir, 'package.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return process.cwd()
    dir = parent
  }
}

export function readPackageVersion(appRoot: string): string {
  try {
    const pkg = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')) as {
      version?: string
    }
    return pkg.version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
}

/** Node defaults matching Electron's `app.getPath(...)` under the `PTNotes` app name. */
export function nodePaths(overrides: Partial<AppPaths> = {}): AppPaths {
  const appName = overrides.appName ?? 'PTNotes'
  const appRoot = overrides.appRoot ?? findAppRoot(__dirname)
  return {
    userData: overrides.userData ?? defaultUserDataDir(appName),
    documents: overrides.documents ?? join(homedir(), 'Documents'),
    downloads: overrides.downloads ?? join(homedir(), 'Downloads'),
    temp: overrides.temp ?? tmpdir(),
    appRoot,
    appName,
    version: overrides.version ?? readPackageVersion(appRoot)
  }
}
