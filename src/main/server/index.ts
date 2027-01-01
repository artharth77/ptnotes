import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { cliUsage, parseWebServerOptions, type WebCliOptions } from '@shared/cliArgs'
import { initCore } from '../core'
import { createNodeHost } from '../host/nodeHost'
import { setHost } from '../host'
import { expandHome } from '../host/paths'
import { setPlatform, webPlatform } from '../platform'
import { startWebServer, type WebServer } from '../rpc/httpServer'

const LOOPBACK_ONLY_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])

function resolveWebOptions(argv: readonly string[]): WebCliOptions {
  for (const token of argv.slice(1)) {
    if (token === '--help' || token === '-h') {
      console.log(cliUsage())
      process.exit(0)
    }
  }
  return parseWebServerOptions(argv, process.env)
}

async function main(): Promise<void> {
  let options: WebCliOptions
  try {
    options = resolveWebOptions(process.argv)
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err))
    console.error('')
    console.error(cliUsage())
    process.exit(1)
  }

  setPlatform(webPlatform)
  const host = createNodeHost(options.dataPath ? { userData: expandHome(options.dataPath) } : {})
  await fs.mkdir(host.paths.userData, { recursive: true })
  setHost(host)

  const core = await initCore({ docPath: options.docPath })
  const token = options.noAuth ? null : (options.token ?? randomBytes(16).toString('hex'))
  const webServer: WebServer = await startWebServer({
    host: options.host,
    port: options.port,
    token,
    getRootDir: () => core.service.root,
    rendererDir: join(__dirname, '../renderer'),
    devUrl: process.env['PTNOTES_RENDERER_URL'] || process.env['ELECTRON_RENDERER_URL']
  })

  const [primary, ...rest] = webServer.urls
  console.log('')
  console.log(`  PTNotes web UI: ${primary}/`)
  for (const url of rest) console.log(`                  ${url}/`)
  if (webServer.token) console.log(`  Access link:    ${primary}/?t=${webServer.token}`)
  if (!LOOPBACK_ONLY_HOSTS.has(options.host)) {
    console.log(
      webServer.token
        ? '  WARNING: reachable beyond loopback — anyone with the access code can use the app.'
        : '  WARNING: reachable beyond loopback with --no-auth — anyone can use the app.'
    )
  }
  console.log('')

  let shuttingDown = false
  const shutdown = (): void => {
    if (shuttingDown) return
    shuttingDown = true
    void webServer
      .close()
      .catch(() => undefined)
      .then(() => core.stop())
      .catch(() => undefined)
      .finally(() => process.exit(0))
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  process.on('SIGHUP', shutdown)
}

main().catch((err) => {
  console.error('PTNotes web server failed to start:', err)
  process.exit(1)
})
