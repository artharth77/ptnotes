import {
  app,
  shell,
  BrowserWindow,
  Menu,
  protocol,
  utilityProcess,
  type WebContents,
  type UtilityProcess
} from 'electron'
import { join, extname } from 'path'
import { promises as fs } from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import icon512 from '../../resources/icon512.png?asset'
import splashUrl from '../../resources/splash.html?asset'
import type { WindowState } from '@shared/types'
import { parseCliArgs, cliUsage, type CliOptions } from '@shared/cliArgs'
import { rpc } from './rpc/registry'
import { bindRegistryToIpc } from './rpc/ipcAdapter'
import { registerClipboardIpc } from './ipc/clipboard'
import { setBroadcastSink } from './rpc/bus'
import { setPlatform } from './platform'
import { desktopPlatform } from './platformDesktop'
import { setHost } from './host'
import { WindowStateStore } from './windowState'
import { createElectronHost } from './host/electronHost'
import { expandHome } from './host/paths'
import { initCore, type Core } from './core'

app.setName('PTNotes')

let cli: CliOptions
try {
  cli = parseCliArgs(process.argv)
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err))
  console.error('')
  console.error(cliUsage())
  process.exit(1)
}
if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(cliUsage())
  process.exit(0)
}

/** `ptnotes web …` → the standalone Node web server, forked in a utility process. */
const webMode = cli.mode === 'web'

if (cli.dataPath) app.setPath('userData', expandHome(cli.dataPath))

setPlatform(desktopPlatform)

let coreRef: Core | null = null
let webChild: UtilityProcess | null = null

/** Fan events out to every window (web mode runs its own HTTP/SSE server). */
function desktopBroadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload)
    if (channel === 'jobs:event') {
      const evt = payload as { type?: string }
      if (evt.type === 'notify' && !win.isFocused()) win.flashFrame(true)
    }
  }
}

// Custom protocol for serving local images in chat (must be before app.ready)
if (!webMode) {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'ptfile',
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
    }
  ])
}

let mainWindow: BrowserWindow | null = null
let splashWindow: BrowserWindow | null = null
let plannerEditActive = false
let pdfViewerOpen = false

// Send-only channels: renderer → main (no reply). They live on the shared
// registry so the web transport can drive the same flags client-side.
rpc.on('planner:set-edit-active', (_ctx, active: boolean) => {
  plannerEditActive = !!active
})

rpc.on('pdf-viewer:set-open', (_ctx, open: boolean) => {
  pdfViewerOpen = !!open
})
let windowStateStore: WindowStateStore

/**
 * Chromium's PDF plugin runs in an out-of-process iframe that consumes
 * keyboard input, so the renderer's window keydown listener never sees Escape
 * once the preview iframe has focus. The renderer flags the viewer as open via
 * `pdf-viewer:set-open`; Escape intercepted here (main frame + OOPIF guests)
 * is forwarded to the page, which closes the viewer.
 */
function interceptPdfViewerEscape(webContents: WebContents): void {
  webContents.on('before-input-event', (event, input) => {
    if (!pdfViewerOpen || input.type !== 'keyDown' || input.key !== 'Escape') return
    if (input.control || input.meta || input.alt) return
    event.preventDefault()
    mainWindow?.webContents.send('pdf-viewer:escape')
  })
}

if (!webMode) {
  app.on('web-contents-created', (_event, webContents) => {
    // OOPIF guests (the PDF preview iframe) need their own interception;
    // 'iframe' is a runtime type Electron's typings don't declare yet
    const type = webContents.getType() as string
    if (type === 'iframe') interceptPdfViewerEscape(webContents)
  })
}

function buildAppMenu(): Menu {
  const isMac = process.platform === 'darwin'
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' } as Electron.MenuItemConstructorOptions] : []),
    {
      label: 'File',
      submenu: [
        isMac
          ? { role: 'close' }
          : ({ role: 'quit', label: 'Quit PTNotes' } as Electron.MenuItemConstructorOptions)
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        ...(isMac
          ? ([
              { role: 'pasteAndMatchStyle' },
              { role: 'delete' }
            ] as Electron.MenuItemConstructorOptions[])
          : ([{ role: 'delete' }, { type: 'separator' }] as Electron.MenuItemConstructorOptions[])),
        {
          label: 'Select All',
          accelerator: 'CmdOrCtrl+A',
          click: (_item, win) => {
            const target = win as Electron.BrowserWindow | undefined
            target?.webContents.send('global:select-all')
          }
        }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' },
    { role: 'help' }
  ]
  return Menu.buildFromTemplate(template)
}

function openExternalSafely(url: string): void {
  try {
    const parsed = new URL(url)
    if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) return
    shell.openExternal(url).catch((err) => console.error('openExternal failed:', err))
  } catch {
    // Invalid URL or missing protocol, ignore
  }
}

function createSplashWindow(): void {
  splashWindow = new BrowserWindow({
    width: 420,
    height: 260,
    center: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    show: false,
    backgroundColor: '#131418',
    skipTaskbar: true,
    title: 'PTNotes',
    webPreferences: {
      sandbox: true
    }
  })

  splashWindow.once('ready-to-show', () => {
    splashWindow?.show()
  })
  splashWindow.on('closed', () => {
    splashWindow = null
  })

  void splashWindow.loadFile(splashUrl, { query: { icon } })
}

function closeSplashWindow(): void {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.destroy()
  }
  splashWindow = null
}

function createWindow(windowState: WindowState): void {
  const state = windowState.isMaximized
    ? { width: windowState.width, height: windowState.height }
    : {
        x: windowState.x,
        y: windowState.y,
        width: windowState.width,
        height: windowState.height
      }

  mainWindow = new BrowserWindow({
    ...state,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#131418',
    autoHideMenuBar: true,
    title: 'PTNotes',
    ...(process.platform === 'linux' || process.platform === 'win32' ? { icon: icon512 } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      plugins: true
    }
  })

  const saveWindowState = (): void => {
    if (!mainWindow) return
    if (mainWindow.isDestroyed()) return
    const bounds = mainWindow.getNormalBounds()
    void windowStateStore.save({
      ...bounds,
      isMaximized: mainWindow.isMaximized()
    })
  }

  mainWindow.once('ready-to-show', () => {
    if (windowState.isMaximized) mainWindow?.maximize()
    mainWindow?.show()
    closeSplashWindow()
  })
  mainWindow.webContents.once('did-finish-load', () => {
    /* noop */
  })
  mainWindow.webContents.on('did-fail-load', () => {
    closeSplashWindow()
  })
  ;(mainWindow.webContents as unknown as { on: (ev: string, cb: () => void) => void }).on(
    'render-process-gone',
    () => {
      closeSplashWindow()
    }
  )

  mainWindow.on('close', saveWindowState)
  mainWindow.on('focus', () => {
    mainWindow?.flashFrame(false)
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    openExternalSafely(details.url)
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    const allowed = devUrl ? url.startsWith(devUrl) : url.startsWith('file://')
    if (!allowed) {
      event.preventDefault()
      openExternalSafely(url)
    }
  })

  mainWindow.webContents.on('before-input-event', (event, input) => {
    const key = input.key.toLowerCase()
    const mod = input.meta || input.control
    const shift = !!input.shift && !input.alt
    const isGlobalFind = mod && shift && key === 'f'
    if (isGlobalFind) {
      event.preventDefault()
      mainWindow?.webContents.send('global:open-find')
      return
    }
    if (!plannerEditActive) return
    const isUndo = mod && !input.alt && !input.shift && key === 'z'
    const isRedo =
      (mod && !input.alt && input.shift && key === 'z') ||
      (key === 'y' && input.control && !input.meta && !input.alt && !input.shift)
    if (isUndo) {
      event.preventDefault()
      mainWindow?.webContents.send('planner:undo-redo', { redo: false })
    } else if (isRedo) {
      event.preventDefault()
      mainWindow?.webContents.send('planner:undo-redo', { redo: true })
    }
  })

  interceptPdfViewerEscape(mainWindow.webContents)

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function startWebSubcommand(): void {
  const script = join(__dirname, 'server.js')
  const child = utilityProcess.fork(script, process.argv.slice(1), {
    serviceName: 'ptnotes-web-server',
    stdio: 'inherit'
  })
  webChild = child
  child.on('exit', (code) => {
    webChild = null
    app.exit(code ?? 0)
  })
}

app.whenReady().then(async () => {
  if (webMode) {
    if (process.platform === 'darwin' && app.dock) app.dock.hide()
    startWebSubcommand()
    return
  }

  electronApp.setAppUserModelId('com.ptnotes.app')

  createSplashWindow()

  // Handle ptfile:// protocol — serves local files for chat images and PDF preview
  const IMAGE_MIME: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.ico': 'image/x-icon',
    '.pdf': 'application/pdf'
  }
  protocol.handle('ptfile', async (request) => {
    const rawPath = new URL(request.url).pathname
    let filePath: string
    try {
      filePath = decodeURIComponent(rawPath)
    } catch {
      filePath = rawPath
    }
    if (/^\/[a-zA-Z]:\//.test(filePath)) filePath = filePath.replace(/^\//g, '')
    try {
      const data = await fs.readFile(filePath)
      const mime = IMAGE_MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
      return new Response(data, { headers: { 'Content-Type': mime } })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })

  Menu.setApplicationMenu(buildAppMenu())

  if (process.platform === 'darwin' && !app.isPackaged && app.dock) {
    app.dock.setIcon(icon)
  }

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  setBroadcastSink(desktopBroadcast)
  setHost(createElectronHost())

  coreRef = await initCore({ docPath: cli.docPath })
  registerClipboardIpc()

  bindRegistryToIpc()

  windowStateStore = new WindowStateStore()
  const windowState = await windowStateStore.load()
  createWindow(windowState)

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow({ width: 1280, height: 820 })
  })
})

app.on('window-all-closed', () => {
  if (webMode) return
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

if (webMode) {
  // Headless: keep running until the forked web server exits.
  const shutdown = (): void => {
    if (webChild) webChild.kill()
    else app.quit()
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  process.on('SIGHUP', shutdown)
}

app.on('will-quit', () => {
  void coreRef?.stop()
  if (webChild) {
    webChild.kill()
    webChild = null
  }
})
