const { chownSync, mkdirSync, statSync } = require('node:fs')
const { spawn } = require('node:child_process')

const TARGET_UID = 1000
const TARGET_GID = 1000
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0

if (isRoot) {
  const dirs = new Set(
    [process.env.PTNOTES_DATA_PATH || '/data/config', process.env.PTNOTES_DOC_PATH || '/data/notes'].filter(
      Boolean
    )
  )
  for (const dir of dirs) {
    try {
      mkdirSync(dir, { recursive: true })
      const info = statSync(dir)
      if (info.uid !== TARGET_UID || info.gid !== TARGET_GID) {
        chownSync(dir, TARGET_UID, TARGET_GID)
      }
    } catch (err) {
      console.error(`[entrypoint] Could not prepare ${dir}: ${err instanceof Error ? err.message : err}`)
    }
  }
}

const [command = 'node', ...args] = process.argv.slice(2)
const child = spawn(command, args, {
  stdio: 'inherit',
  ...(isRoot
    ? {
        uid: TARGET_UID,
        gid: TARGET_GID,
        env: { ...process.env, HOME: process.env.HOME === '/root' ? '/home/node' : process.env.HOME }
      }
    : {})
})

child.on('error', (err) => {
  console.error(`[entrypoint] Failed to start ${command}: ${err.message}`)
  process.exit(1)
})

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    if (!child.killed) child.kill(signal)
  })
}

child.on('exit', (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0))
})
