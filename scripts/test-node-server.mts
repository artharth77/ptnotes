/**
 * Node web-server smoke test: boots the shared core + HTTP server with the
 * plain-Node host (no Electron), invokes RPC over HTTP, then shuts down.
 * Run: tsx --tsconfig tsconfig.node.json scripts/test-node-server.mts
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initCore } from '../src/main/core'
import { createNodeHost } from '../src/main/host/nodeHost'
import { setHost } from '../src/main/host'
import { setPlatform, webPlatform } from '../src/main/platform'
import { startWebServer } from '../src/main/rpc/httpServer'

const root = await mkdtemp(join(tmpdir(), 'ptnotes-node-server-'))
const userData = join(root, 'data')
const documents = join(root, 'documents')
try {
  setPlatform(webPlatform)
  await mkdir(userData, { recursive: true })
  setHost(createNodeHost({ userData, documents, downloads: join(root, 'downloads'), temp: root }))
  const core = await initCore({ docPath: join(root, 'notes') })
  const server = await startWebServer({
    host: '127.0.0.1',
    port: 0,
    token: 'test-token',
    getRootDir: () => core.service.root,
    rendererDir: join(root, 'renderer')
  })
  try {
    const base = `http://127.0.0.1:${server.port}`
    const login = await fetch(`${base}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'test-token' })
    })
    assert.equal(login.status, 200)
    const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? ''
    assert.ok(cookie.startsWith('ptnotes_session='), 'session cookie issued')

    const res = await fetch(`${base}/api/invoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ channel: 'projects:list', args: [] })
    })
    const body = (await res.json()) as { ok?: boolean; result?: unknown }
    assert.equal(res.status, 200)
    assert.equal(body.ok, true)
    assert.deepEqual(body.result, [])

    const about = await fetch(`${base}/api/invoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ channel: 'settings:getAbout', args: [] })
    })
    const aboutBody = (await about.json()) as { ok?: boolean; result?: { name?: string } }
    assert.equal(aboutBody.result?.name, 'PTNotes')
  } finally {
    await server.close()
    await core.stop()
  }
} finally {
  await rm(root, { recursive: true, force: true })
}

console.log('node web-server smoke test passed')
