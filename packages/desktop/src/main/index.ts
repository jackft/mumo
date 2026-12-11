import { app, BrowserWindow, ipcMain, dialog, protocol, Menu, nativeTheme } from 'electron'
import { execFile as _execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import type { MenuItemConstructorOptions } from 'electron'
import { NATIVE_MENU_TEMPLATE } from '@mumo/mumo/nativeMenu'
import type { NativeMenuItem } from '@mumo/mumo/nativeMenu'
import { promises as fsPromises, constants as fsConstants, createWriteStream, createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { join, extname, basename, resolve, dirname } from 'node:path'

// Crash logging
// Write to a log file before app is fully ready (userData not available yet),
// then re-open at the proper path once app is ready.
let logPath = join(process.env['HOME'] ?? '.', 'mumo-crash.log')
let logStream = createWriteStream(logPath, { flags: 'a' })

function log(...args: unknown[]): void {
  const line = `[${new Date().toISOString()}] ${args.map(a => (a instanceof Error ? a.stack ?? a.message : String(a))).join(' ')}\n`
  process.stderr.write(line)
  logStream.write(line)
}

process.on('uncaughtException', (err) => { log('uncaughtException', err); app.exit(1) })
process.on('unhandledRejection', (reason) => { log('unhandledRejection', reason instanceof Error ? reason : String(reason)) })
import { initDb, getDb, addFolder, removeFolder, getFolders, getFolderDocuments, search, searchUtterances, searchUtterancesComposite, searchUtteranceSequences, searchPatterns, searchAnnotations, searchAnnotationsComposite, searchTierOverlaps, createCollection, listCollections, deleteCollection, addCollectionItem, listCollectionItems, removeCollectionItem, getAllParticipantLabels, getAllSpeakers, getParticipantFacets, getAllSchemaNames, getAllTierNames, getAllCodeValues, getMetricFacets, getSlotNames, upsertSavedQuery, listSavedQueries, deleteSavedQuery } from './collection-db.js'
import type { CollectionQuery, CompositeUttQuery, CompositeAnnQuery, SequenceQuery, TierOverlapQuery } from '@mumo/mumo/collectionTypes'
import { DESKTOP_CHANNELS, MENU_ACTION_CHANNEL } from '@mumo/mumo/desktopApi'
import type { DesktopAPI, DesktopRequest, NewCollectionItem, RecoveryInfo } from '@mumo/mumo/desktopApi'
import { resolvePermalinkDoc, resolvePermalinkTime } from './collection-db.js'
import { parsePermalink } from '@mumo/core'
import { failingModuleSource, moduleShimSource, rewritePluginImports } from '@mumo/plugin-host/modules'
import { syncFolders } from './collection-sync.js'

// registerSchemesAsPrivileged may only be called ONCE — a second call
// replaces the first, so every privileged scheme must live in this array.
protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: true } },
  // User plugins (ES modules dynamically import()ed by the renderer).
  // `standard` is required for module-script loading (Chromium refuses ESM
  // from non-standard schemes); `corsEnabled` + the handler's ACAO header
  // because module scripts fetch in CORS mode and the production page
  // origin is file:// (serialized Origin: null). Deliberately NOT
  // bypassCSP: the renderer CSP instead names `plugin:` in script-src only,
  // so the capability stays visible in the policy and scoped to scripts.
  // Empirically verified (2026-11-11 spike): dynamic import works under
  // the production CSP with exactly this privilege set.
  { scheme: 'plugin', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
])

function getIconPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'icon.png')
    : join(__dirname, '../../resources/icon.png')
}


/** Title bar overlay colours — the theme's menubar background and text
 *  (--color-menubar-bg / --color-text-1 in packages/theme/src/tokens.css). */
const TITLE_BAR = {
  light: { color: '#ffffff', symbolColor: '#222222' },
  dark: { color: '#323233', symbolColor: '#cccccc' },
} as const
let titleBarTheme: 'light' | 'dark' = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'

function createWindow(): BrowserWindow {
  const isMac = process.platform === 'darwin'
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    icon: getIconPath(),
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    // On every platform the overlay tells the page where the window's own
    // buttons are (the CSS titlebar-area-* variables), so the menu bar can
    // keep clear of them: the traffic lights on the left on macOS, the
    // caption buttons on the right elsewhere. Its colours apply off macOS.
    titleBarOverlay: isMac ? { height: 38 } : { ...TITLE_BAR[titleBarTheme], height: 38 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Electron's default since v20, stated so it cannot lapse silently:
      // the renderer (which runs user plugins) gets no Node or OS access
      // except through the preload bridge.
      sandbox: true,
    },
  })
  if (!isMac) win.setMenuBarVisibility(false)
  guardUnsavedWork(win)

  if (process.env['ELECTRON_RENDERER_URL']) {
    // [PERF] temporary: mirror renderer [PERF] logs to the terminal for easy copy/paste
    win.webContents.on('console-message', (_e, _level, message) => {
      if (message.startsWith('[PERF')) console.log(message)
    })
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
    win.webContents.openDevTools()
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return win
}

function buildMenuItems(items: NativeMenuItem[]): MenuItemConstructorOptions[] {
  return items.map(item => {
    if (item.type === 'separator') return { type: 'separator' }
    const opts: MenuItemConstructorOptions = {}
    if (item.label)       opts.label       = item.label
    if (item.accelerator) opts.accelerator = item.accelerator
    if (item.enabled === false) opts.enabled = false
    if (item.role)  opts.role = item.role as Exclude<MenuItemConstructorOptions['role'], undefined>
    if (item.action === 'file:new') {
      opts.click = () => createWindow()
    } else if (item.action) {
      const action = item.action
      opts.click = () => BrowserWindow.getFocusedWindow()?.webContents.send('menu-action', action)
    }
    if (item.submenu) opts.submenu = buildMenuItems(item.submenu)
    return opts
  })
}

function setupApplicationMenu(): void {
  const template: MenuItemConstructorOptions[] = []

  if (process.platform === 'darwin') {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    })
  }

  template.push(...buildMenuItems(NATIVE_MENU_TEMPLATE))

  if (process.platform === 'darwin') {
    template.push({
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }],
    })
  }

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

app.whenReady().then(() => {
  // Move log to proper userData path now that app is ready
  const properLogPath = join(app.getPath('userData'), 'mumo.log')
  if (properLogPath !== logPath) {
    logStream.end()
    logPath = properLogPath
    logStream = createWriteStream(logPath, { flags: 'a' })
  }

  protocol.handle('media', handleMediaRequest)
  protocol.handle('plugin', handlePluginRequest)
  // Seed the plugin allowlist from the persisted registry — plugins the
  // user added in earlier sessions load again without any prompt.
  void fsPromises.readFile(join(app.getPath('userData'), 'prefs.json'), 'utf-8')
    .then(text => { refreshPluginAllowlist(JSON.parse(text)); })
    .catch(() => { /* no prefs yet — allowlist stays empty */ })
  setupApplicationMenu()

  try {
    initDb()
  } catch (err) {
    log('initDb failed', err)
    dialog.showErrorBox('mumo startup error', `Database init failed:\n${err instanceof Error ? err.message : String(err)}\n\nLog: ${logPath}`)
    app.exit(1)
    return
  }

  createWindow()

  // permalink passed on first launch (Linux/Windows put it in argv)
  const link = process.argv.find(a => a.startsWith('mumo://'))
  if (link) handlePermalink(link)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
}).catch((err: unknown) => {
  log('app.whenReady failed', err)
  app.exit(1)
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

async function handleMediaRequest(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const rawPath = decodeURIComponent(url.pathname)
  // On Windows, url.pathname is /C:/Users/... — strip the leading slash from drive-letter paths.
  const filePath = /^\/[A-Za-z]:/.test(rawPath) ? rawPath.slice(1) : rawPath

  let fileSize: number
  try {
    const stat = await fsPromises.stat(filePath)
    fileSize = stat.size
  } catch {
    return new Response('Not found', { status: 404 })
  }

  const mime = mimeFor(filePath)
  const rangeHeader = request.headers.get('range')

  // Stream the file rather than buffering it: media players send open-ended range
  // requests (bytes=N-) and read lazily, so buffering materializes entire multi-GB
  // files in main-process memory — several concurrent readers per file OOM-kills the app.
  const streamBody = (start: number, end: number): BodyInit | null => {
    if (end < start) return null
    return Readable.toWeb(createReadStream(filePath, { start, end })) as ReadableStream
  }

  if (rangeHeader) {
    const range = parseRange(rangeHeader, fileSize)
    if (!range) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${fileSize}` },
      })
    }
    const [start, end] = range
    return new Response(streamBody(start, end), {
      status: 206,
      headers: {
        'Content-Type': mime,
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
      },
    })
  }

  return new Response(streamBody(0, fileSize - 1), {
    status: 200,
    headers: {
      'Content-Type': mime,
      'Content-Length': String(fileSize),
      'Accept-Ranges': 'bytes',
    },
  })
}

// --- User plugins (plugin:// scheme) ---
//
// The containment story for runtime-loaded plugin code: the renderer CSP
// names `plugin:` in script-src, and THIS handler only ever serves files on
// the allowlist below — i.e. files the user explicitly registered (Plugins…
// dialog → prefs.json) or explicitly trusted via a project directory's
// mumo.plugins.json (plugins:allow-env, granted per-directory in the
// renderer). Anything else is a 403, so "a URL with the right scheme" is
// never sufficient to execute code.
const registeredPluginPaths = new Set<string>()

/** Re-derive the persistent half of the allowlist from a prefs object —
 *  called at startup and synchronously inside write-prefs, so there is no
 *  window where a just-registered plugin's import races the prefs write. */
function refreshPluginAllowlist(prefs: unknown): void {
  const entries = (prefs as { plugins?: Array<{ path?: string }> } | null)?.plugins
  if (!Array.isArray(entries)) return
  for (const e of entries) {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- parsed prefs JSON: an entry may not match its type
    if (typeof e?.path === 'string') registeredPluginPaths.add(resolve(e.path))
  }
}

/** Answer one DesktopAPI request. Arguments and result are checked against
 *  the interface the renderer calls through, so a handler that drifts from
 *  it does not compile. */
function handle<K extends DesktopRequest>(
  method: K,
  fn: (...args: Parameters<DesktopAPI[K]>) => ReturnType<DesktopAPI[K]> | Awaited<ReturnType<DesktopAPI[K]>>,
): void {
  ipcMain.handle(DESKTOP_CHANNELS[method], (_event, ...args: unknown[]) => fn(...(args as Parameters<DesktopAPI[K]>)))
}

/** The modules plugins may import and their export names, as the renderer
 *  reported them (plugins:set-modules). A plugin's `import … from
 *  '@mumo/core'` is rewritten to plugin://runtime/<specifier>, which serves
 *  a shim re-exporting the renderer's own module — see
 *  @mumo/plugin-host's pluginModules.ts. */
let pluginModuleExports: Record<string, string[]> = {}
const RUNTIME_HOST = 'runtime'
const runtimeUrlFor = (specifier: string): string => `plugin://${RUNTIME_HOST}/${encodeURIComponent(specifier)}`

function scriptResponse(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      // Strict MIME checking applies to module scripts; ACAO * because
      // module fetches are CORS-mode and the file:// page's serialized
      // Origin is null. no-store so Reload (?v= bust) always re-reads.
      'Content-Type': 'text/javascript; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    },
  })
}

async function handlePluginRequest(request: Request): Promise<Response> {
  const url = new URL(request.url)
  if (url.hostname === RUNTIME_HOST) {
    const specifier = decodeURIComponent(url.pathname.slice(1))
    const names = pluginModuleExports[specifier]
    return names ? scriptResponse(moduleShimSource(specifier, names)) : new Response('no such plugin module', { status: 404 })
  }
  const rawPath = decodeURIComponent(url.pathname)
  const filePath = /^\/[A-Za-z]:/.test(rawPath) ? rawPath.slice(1) : rawPath
  if (!registeredPluginPaths.has(resolve(filePath))) {
    return new Response('plugin path not registered', { status: 403 })
  }
  try {
    const source = await fsPromises.readFile(filePath, 'utf-8')
    const offered = Object.keys(pluginModuleExports)
    try {
      return scriptResponse(rewritePluginImports(source, specifier => specifier in pluginModuleExports ? runtimeUrlFor(specifier) : null, offered))
    } catch (err) {
      // An import the plugin cannot have: answer with a module that throws
      // the explanation, so it reaches the Plugins dialog through import().
      return scriptResponse(failingModuleSource((err as Error).message))
    }
  } catch {
    return new Response('Not found', { status: 404 })
  }
}

/** Environment level: read a project directory's mumo.plugins.json (next to
 *  the opened document). Scanning does NOT allowlist anything — the renderer
 *  asks the user to trust the directory first, then calls plugins:allow-env. */
handle('pluginsScanEnv', async (dirPath: string) => {
  try {
    const manifestPath = join(dirPath, 'mumo.plugins.json')
    const text = await fsPromises.readFile(manifestPath, 'utf-8')
    const manifest = JSON.parse(text) as { plugins?: Array<{ name?: string; file?: string }> }
    if (!Array.isArray(manifest.plugins)) return []
    const listed = manifest.plugins
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- parsed manifest JSON: an entry may not match its type
      .filter(p => typeof p?.file === 'string')
      .map(p => ({ name: p.name ?? basename(p.file!), path: resolve(dirPath, p.file!) }))
    return await Promise.all(listed.map(async plugin => ({
      ...plugin,
      hash: await fsPromises.readFile(plugin.path).then(content => createHash('sha256').update(content).digest('hex'), () => ''),
    })))
  } catch { return [] }
})

handle('pluginsAllowEnv', (paths: string[]) => {
  for (const p of paths) {
    if (typeof p === 'string') registeredPluginPaths.add(resolve(p))
  }
})

handle('pluginsSetModules', (exportNames: Record<string, string[]>) => {
  pluginModuleExports = Object.fromEntries(Object.entries(exportNames)
    .filter(([, names]) => Array.isArray(names))
    .map(([specifier, names]) => [specifier, names.filter(name => typeof name === 'string')]))
})

handle('newWindow', () => { createWindow() })

handle('openTextFile', async (extensions: string[], label?: string) => {
  const { filePaths } = await dialog.showOpenDialog({
    filters: [
      { name: label ?? 'Files', extensions },
      { name: 'All Files', extensions: ['*'] },
    ],
    properties: ['openFile'],
  })
  if (!filePaths[0]) return null
  const text = await fsPromises.readFile(filePaths[0], 'utf-8')
  return { text, path: filePaths[0], name: basename(filePaths[0]) }
})

handle('openBinaryFile', async (extensions: string[], label?: string) => {
  const { filePaths } = await dialog.showOpenDialog({
    filters: [
      { name: label ?? 'Files', extensions },
      { name: 'All Files', extensions: ['*'] },
    ],
    properties: ['openFile'],
  })
  if (!filePaths[0]) return null
  return { path: filePaths[0], name: basename(filePaths[0]) }
})

handle('readFileAsBytes', async (filePath: string) => {
  return fsPromises.readFile(filePath)
})

handle('fileExists', async (filePath: string) => {
  try {
    await fsPromises.access(filePath, fsConstants.F_OK)
    return true
  } catch {
    return false
  }
})

handle('showSaveDialog', async (defaultName: string) => {
  const { filePath } = await dialog.showSaveDialog({
    defaultPath: defaultName,
    filters: [{ name: 'mumo files', extensions: ['mumo'] }],
  })
  return filePath || null
})

/** Write a file so that it is either the old content or the new, never a
 *  half-written mix: a crash or a full disk mid-save must not destroy the
 *  document that was there. */
async function writeFileAtomic(filePath: string, data: Uint8Array): Promise<void> {
  const partial = join(dirname(filePath), `.${basename(filePath)}.${process.pid}.partial`)
  try {
    await fsPromises.writeFile(partial, Buffer.from(data))
    await fsPromises.rename(partial, filePath)
  } catch (err) {
    await fsPromises.rm(partial, { force: true })
    throw err
  }
}

handle('saveFile', async (filePath: string, data: Uint8Array) => {
  await writeFileAtomic(filePath, data)
})

// -- Unsaved work ------------------------------------------------------------

/** Windows (by webContents id) whose document has unsaved changes. */
const unsavedWindows = new Set<number>()

/** A window with unsaved changes does not close: its page is asked first
 *  (Save / Don't save / Cancel) and closes the window itself when done. */
function guardUnsavedWork(win: BrowserWindow): void {
  const id = win.webContents.id
  win.on('close', event => {
    if (!unsavedWindows.has(id)) return
    event.preventDefault()
    win.webContents.send(MENU_ACTION_CHANNEL, 'window:close-requested')
  })
  win.on('closed', () => { unsavedWindows.delete(id) })
}

ipcMain.handle(DESKTOP_CHANNELS.setUnsaved, (event, unsaved: boolean) => {
  if (unsaved) unsavedWindows.add(event.sender.id)
  else unsavedWindows.delete(event.sender.id)
})

ipcMain.handle(DESKTOP_CHANNELS.closeWindow, event => {
  unsavedWindows.delete(event.sender.id)
  BrowserWindow.fromWebContents(event.sender)?.close()
})

// Recovery copies: <userData>/recovery/<id>.mumo with <id>.json beside it.
// A copy written by a window of THIS run belongs to that window; anything
// else found in the folder was left by a run that ended badly.
const recoveryDir = (): string => join(app.getPath('userData'), 'recovery')
const ownedRecoveryIds = new Set<string>()
const RECOVERY_ID = /^[0-9a-f-]{36}$/i
function recoveryPath(id: string, ext: 'mumo' | 'json'): string {
  if (!RECOVERY_ID.test(id)) throw new Error('bad recovery id')
  return join(recoveryDir(), `${id}.${ext}`)
}

handle('recoveryWrite', async (info: RecoveryInfo, bytes: Uint8Array) => {
  await fsPromises.mkdir(recoveryDir(), { recursive: true })
  ownedRecoveryIds.add(info.id)
  await writeFileAtomic(recoveryPath(info.id, 'mumo'), bytes)
  await writeFileAtomic(recoveryPath(info.id, 'json'), Buffer.from(JSON.stringify(info)))
})

handle('recoveryClear', async (id: string) => {
  await fsPromises.rm(recoveryPath(id, 'json'), { force: true })
  await fsPromises.rm(recoveryPath(id, 'mumo'), { force: true })
})

handle('recoveryOrphans', async () => {
  let names: string[]
  try { names = await fsPromises.readdir(recoveryDir()) } catch { return [] }
  const found: RecoveryInfo[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const id = name.slice(0, -'.json'.length)
    if (!RECOVERY_ID.test(id) || ownedRecoveryIds.has(id)) continue
    try {
      const info = JSON.parse(await fsPromises.readFile(join(recoveryDir(), name), 'utf-8')) as Partial<RecoveryInfo>
      found.push({
        id,
        filename: typeof info.filename === 'string' ? info.filename : null,
        filePath: typeof info.filePath === 'string' ? info.filePath : null,
        writtenAt: typeof info.writtenAt === 'number' ? info.writtenAt : 0,
      })
    } catch { /* an unreadable description: not offered */ }
  }
  return found.sort((a, b) => b.writtenAt - a.writtenAt)
})

handle('recoveryTake', async (id: string) => {
  // Removing the description first is the claim: whichever window removes
  // it gets the copy, and a second window asking finds nothing.
  try { await fsPromises.unlink(recoveryPath(id, 'json')) } catch { return null }
  try {
    return await fsPromises.readFile(recoveryPath(id, 'mumo'))
  } catch {
    return null
  } finally {
    await fsPromises.rm(recoveryPath(id, 'mumo'), { force: true })
  }
})

function mimeFor(filePath: string): string {
  const ext = extname(filePath).toLowerCase().slice(1)
  const map: Record<string, string> = {
    mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm',
    mov: 'video/quicktime', mkv: 'video/x-matroska', ogv: 'video/ogg',
    mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4',
    aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac',
  }
  return map[ext] ?? 'application/octet-stream'
}

function parseRange(header: string, fileSize: number): [number, number] | null {
  const m = header.match(/^bytes=(\d*)-(\d*)$/)
  if (!m) return null
  const start = m[1] ? parseInt(m[1]) : 0
  const end = m[2] ? Math.min(parseInt(m[2]), fileSize - 1) : fileSize - 1
  if (start > end || start >= fileSize) return null
  return [start, end]
}

// --- System font listing ---

interface FontEntry { label: string; value: string }
interface SystemFonts { defaults: FontEntry[]; system: string[] }

const execFile = promisify(_execFile)

const FALLBACK_DEFAULTS: FontEntry[] = [
  { label: 'CMU Serif',       value: '"CMU Serif", "Computer Modern", Georgia, serif' },
  { label: 'Times New Roman', value: '"Times New Roman", Times, serif' },
  { label: 'Arial',           value: 'Arial, Helvetica, sans-serif' },
  { label: 'Courier New',     value: '"Courier New", Courier, monospace' },
]

async function readDefaultFonts(): Promise<FontEntry[]> {
  const configPath = resolve(app.getPath('userData'), 'font-defaults.json')
  try {
    const text = await fsPromises.readFile(configPath, 'utf-8')
    const parsed: unknown = JSON.parse(text)
    if (Array.isArray(parsed) && parsed.length > 0) return parsed as FontEntry[]
  } catch {
    // write the default file so the user can find and edit it
    await fsPromises.writeFile(configPath, JSON.stringify(FALLBACK_DEFAULTS, null, 2), 'utf-8').catch(() => {})
  }
  return FALLBACK_DEFAULTS
}

async function listFontFamiliesUnix(): Promise<string[]> {
  const { stdout } = await execFile('fc-list', ['--format=%{family[0]}\n'])
  const families = new Set<string>()
  for (const line of stdout.split('\n')) {
    const name = line.trim()
    if (name) families.add(name)
  }
  return [...families].sort((a, b) => a.localeCompare(b))
}

async function listFontFamiliesWindows(): Promise<string[]> {
  const fontsDir = resolve(process.env['WINDIR'] ?? 'C:\\Windows', 'Fonts')
  const entries = await fsPromises.readdir(fontsDir)
  const families = new Set<string>()
  for (const entry of entries) {
    const ext = extname(entry).toLowerCase()
    if (ext === '.ttf' || ext === '.otf') {
      families.add(basename(entry, ext).replace(/[-_]/g, ' '))
    }
  }
  return [...families].sort((a, b) => a.localeCompare(b))
}

async function listSystemFonts(): Promise<SystemFonts> {
  const [defaults, system] = await Promise.all([
    readDefaultFonts(),
    process.platform === 'win32' ? listFontFamiliesWindows() : listFontFamiliesUnix(),
  ])
  return { defaults, system }
}

handle('listSystemFonts', () => listSystemFonts())

// --- User preferences (persistent across sessions) ---

handle('readPrefs', async () => {
  try {
    const text = await fsPromises.readFile(join(app.getPath('userData'), 'prefs.json'), 'utf-8')
    const prefs: unknown = JSON.parse(text)
    return prefs !== null && typeof prefs === 'object' && !Array.isArray(prefs) ? prefs as Record<string, unknown> : {}
  } catch { return {} }
})

handle('setTitleBarTheme', (theme) => {
  titleBarTheme = theme === 'dark' ? 'dark' : 'light'
  if (process.platform === 'darwin') return
  for (const win of BrowserWindow.getAllWindows()) win.setTitleBarOverlay(TITLE_BAR[titleBarTheme])
})

handle('writePrefs', async (prefs: unknown) => {
  // Allowlist first (synchronous, in-memory) so a just-registered plugin's
  // import can never race the disk write.
  refreshPluginAllowlist(prefs)
  await fsPromises.writeFile(join(app.getPath('userData'), 'prefs.json'), JSON.stringify(prefs, null, 2), 'utf-8')
})

// --- Collection ---

handle('collectionGetFolders', () => getFolders(getDb()))

handle('collectionAddFolder', async () => {
  const { filePaths } = await dialog.showOpenDialog({ properties: ['openDirectory'] })
  if (!filePaths[0]) return null
  addFolder(getDb(), filePaths[0])
  return filePaths[0]
})

handle('collectionRemoveFolder', (path: string) => {
  removeFolder(getDb(), path)
})

handle('collectionSync', async (folders?: string[]) => {
  return syncFolders(getDb(), folders)
})

handle('collectionSearch', (q: CollectionQuery) => {
  return search(getDb(), q)
})

handle('collectionSearchUtterances', (q: CollectionQuery) => {
  return searchUtterances(getDb(), q)
})

handle('collectionSearchPatterns', (q: CollectionQuery) => {
  return searchPatterns(getDb(), q)
})

handle('collectionSearchSequences', (q: SequenceQuery) => {
  return searchUtteranceSequences(getDb(), q)
})

handle('collectionSearchUtterancesComposite', (q: CompositeUttQuery) => {
  return searchUtterancesComposite(getDb(), q)
})

handle('collectionSearchAnnotations', (q: CollectionQuery) => {
  return searchAnnotations(getDb(), q)
})

handle('collectionSearchTierOverlaps', (q: TierOverlapQuery) => {
  return searchTierOverlaps(getDb(), q)
})

handle('collectionGetTierNames', () => getAllTierNames(getDb()))

handle('collectionGetMetricFacets', (schemaName: string) => getMetricFacets(getDb(), schemaName))
handle('collectionGetSlotNames', (schemaName?: string) => getSlotNames(getDb(), schemaName))

handle('collectionSavedQueriesList', () => listSavedQueries(getDb()))
handle('collectionSavedQueriesSave', (name: string, queryJson: string) => { upsertSavedQuery(getDb(), name, queryJson) })
handle('collectionSavedQueriesDelete', (id: number) => { deleteSavedQuery(getDb(), id) })

handle('collectionGetFolderDocuments', () => getFolderDocuments(getDb()))
handle('collectionGetParticipants', () => getAllParticipantLabels(getDb()))
handle('collectionGetSpeakers', () => getAllSpeakers(getDb()))
handle('collectionGetParticipantFacets', () => getParticipantFacets(getDb()))
handle('collectionGetSchemaNames', () => getAllSchemaNames(getDb()))
handle('collectionGetCodes', () => getAllCodeValues(getDb()))

handle('collectionOpenBookmark', (filePath: string, bmId: string) => {
  // Focus existing window with this file, or open a new one
  const allWindows = BrowserWindow.getAllWindows()
  for (const win of allWindows) {
    if ((win as BrowserWindow & { _mumoFilePath?: string })._mumoFilePath === filePath) {
      win.focus()
      win.webContents.send('menu-action', `seek-to-bookmark:${bmId}`)
      return
    }
  }
  const win = createWindow()
  win.webContents.once('did-finish-load', () => {
    win.webContents.send('menu-action', `open-file-at-bookmark:${filePath}:${bmId}`)
  })
})

function openDocAtTime(filePath: string, timeS: number): void {
  const t = Number.isFinite(timeS) ? timeS : 0
  const allWindows = BrowserWindow.getAllWindows()
  for (const win of allWindows) {
    if ((win as BrowserWindow & { _mumoFilePath?: string })._mumoFilePath === filePath) {
      win.focus()
      win.webContents.send('menu-action', `seek-to-time:${t}`)
      return
    }
  }
  const win = createWindow()
  win.webContents.once('did-finish-load', () => {
    win.webContents.send('menu-action', `open-file-at-time:${filePath}:${t}`)
  })
}

handle('collectionOpenAtTime', (filePath: string, timeS: number) => {
  openDocAtTime(filePath, timeS)
})

handle('collectionSearchAnnotationsComposite', (q: CompositeAnnQuery) => {
  return searchAnnotationsComposite(getDb(), q)
})

// Curated collections
handle('collectionSetsList', () => listCollections(getDb()))
handle('collectionSetsCreate', (name: string) => createCollection(getDb(), name))
handle('collectionSetsDelete', (id: number) => { deleteCollection(getDb(), id) })
handle('collectionSetsAddItem', (collectionId: number, item: NewCollectionItem) => {
  addCollectionItem(getDb(), collectionId, item)
})
handle('collectionSetsItems', (collectionId: number) => listCollectionItems(getDb(), collectionId))
handle('collectionSetsRemoveItem', (itemId: number) => { removeCollectionItem(getDb(), itemId) })

handle('collectionOpenPermalink', (link: string) => handlePermalink(link))

// Permalinks
// Scheme-agnostic main part (see @mumo/core permalink.ts):
//   doc/<docKey>[/utt|ann|pat|bm/<id>][?t=<seconds>]   → open/focus doc at time
//   collection[/<id>]                                   → open the collection view
// Accepted as mumo://…, https://host/prefix/…, or bare.

function handlePermalink(url: string): boolean {
  const target = parsePermalink(url)
  if (!target) return false
  if (target.kind === 'collection') {
    const win = BrowserWindow.getAllWindows()[0] ?? createWindow()
    win.focus()
    win.webContents.send('menu-action', target.id != null ? `open-collection:${target.id}` : 'view:collection')
    return true
  }
  const db = getDb()
  const docPath = resolvePermalinkDoc(db, target.docKey)
  if (!docPath) return false
  const refT = target.ref ? resolvePermalinkTime(db, docPath, target.ref) : null
  openDocAtTime(docPath, refT ?? target.t ?? 0)
  return true
}

if (process.defaultApp) {
  // dev: registration needs the explicit electron binary + entry args
  if (process.argv[1]) app.setAsDefaultProtocolClient('mumo', process.execPath, [resolve(process.argv[1])])
} else {
  app.setAsDefaultProtocolClient('mumo')
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', (_e, argv) => {
    const link = argv.find(a => a.startsWith('mumo://'))
    if (link) handlePermalink(link)
    else BrowserWindow.getAllWindows()[0]?.focus()
  })
  app.on('open-url', (e, url) => { e.preventDefault(); handlePermalink(url) })
}
