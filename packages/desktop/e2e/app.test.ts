// The path a user actually takes, in the real desktop app: start it, type a
// line, save it to disk, quit, start again, open the file, see the line.
// Everything in between is real — main process, preload bridge, IPC, the
// file on disk — except the native file pickers, which are answered here.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const DESKTOP = join(dirname(fileURLToPath(import.meta.url)), '..')
const electronBinary = createRequire(join(DESKTOP, 'package.json'))('electron') as unknown as string

const LINE = 'the quick brown fox saved this line'

let scratch: string
let savedFile: string
const problems: string[] = []

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    executablePath: electronBinary,
    args: [DESKTOP, '--no-sandbox', `--user-data-dir=${join(scratch, 'user-data')}`],
  })
  // Answer the native pickers: both always choose the test's file.
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath })
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [filePath] })
  }, savedFile)
  const page = await app.firstWindow()
  page.on('pageerror', error => problems.push(`page error: ${error.message}`))
  page.on('console', message => { if (message.type() === 'error') problems.push(`console error: ${message.text()}`) })
  await page.waitForSelector('.ProseMirror')
  return { app, page }
}

/** Die without any chance to clean up. `app.process()` is not enough: on
 *  Windows Playwright launches through a shell, so that is cmd.exe, and
 *  killing it leaves the app running with the single-instance lock. */
async function crash(app: ElectronApplication): Promise<void> {
  const pid = await app.evaluate(() => process.pid)
  const gone = app.waitForEvent('close')
  if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(pid), '/t', '/f'])
  else process.kill(pid, 'SIGKILL')
  await gone
}

/** What File ▸ Save / Open do: the menu sends the window an action. */
async function menuAction(app: ElectronApplication, action: string): Promise<void> {
  await app.evaluate(({ BrowserWindow }, name) => {
    BrowserWindow.getAllWindows()[0]!.webContents.send('menu-action', name)
  }, action)
}

describe('desktop app', () => {
  beforeAll(() => {
    if (!existsSync(join(DESKTOP, 'out', 'main', 'index.js'))) throw new Error('desktop app is not built — run `pnpm --filter @mumo/desktop build` first')
    scratch = mkdtempSync(join(tmpdir(), 'mumo-e2e-'))
    savedFile = join(scratch, 'saved.mumo')
  })
  // Windows can hold files for a moment after a process exits.
  afterAll(() => { rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })

  it('saves a typed line to disk and shows it again after a restart', async () => {
    const first = await launch()
    await first.page.locator('.utt-content').first().click()
    await first.page.keyboard.type(LINE)
    await expect.poll(() => first.page.locator('.utt-content').first().innerText()).toContain(LINE)
    await menuAction(first.app, 'file:save')
    await expect.poll(() => existsSync(savedFile), { timeout: 30_000 }).toBe(true)
    await first.app.close()

    const second = await launch()
    expect(await second.page.locator('.utt-content').first().innerText()).not.toContain(LINE)
    await menuAction(second.app, 'file:open')
    await expect.poll(() => second.page.locator('.utt-content').first().innerText(), { timeout: 30_000 }).toContain(LINE)
    await second.app.close()

    expect(problems).toEqual([])
  })

  it('does not lose unsaved work: asks before closing, and offers it back after a crash', async () => {
    const UNSAVED = 'this line was never saved'
    const dialogText = (page: Page) => page.locator('.ask-dlg').innerText()
    const requestClose = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.close() })
    const windowCount = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)

    const first = await launch()
    await first.page.locator('.utt-content').first().click()
    await first.page.keyboard.type(UNSAVED)
    await expect.poll(() => first.page.locator('.utt-content').first().innerText()).toContain(UNSAVED)

    // Closing the window asks first, and Cancel keeps it open.
    await requestClose(first.app)
    await expect.poll(() => dialogText(first.page)).toContain('unsaved changes')
    await first.page.locator('.ask-dlg button', { hasText: 'Cancel' }).click()
    expect(await windowCount(first.app)).toBe(1)

    // The recovery copy is written a little after the edit; then the app dies.
    const recoveryDir = join(scratch, 'user-data', 'recovery')
    await expect.poll(() => existsSync(recoveryDir) && readdirSync(recoveryDir).some(name => name.endsWith('.mumo')), { timeout: 40_000 }).toBe(true)
    await crash(first.app)

    const second = await launch()
    await expect.poll(() => dialogText(second.page), { timeout: 30_000 }).toContain('Recover them?')
    await second.page.locator('.ask-dlg button', { hasText: 'Recover' }).click()
    await expect.poll(() => second.page.locator('.utt-content').first().innerText(), { timeout: 30_000 }).toContain(UNSAVED)

    // Recovered work is still unsaved: closing asks again, and "Don't save" closes.
    await requestClose(second.app)
    await expect.poll(() => dialogText(second.page)).toContain('unsaved changes')
    // The window closes. On macOS the app itself stays running with no
    // windows, so quit it explicitly; elsewhere it has already gone.
    const windowClosed = second.page.waitForEvent('close')
    await second.page.locator('.ask-dlg button', { hasText: 'Don’t save' }).click()
    await windowClosed
    await second.app.close().catch(() => { /* already quit with its last window */ })
    expect(readdirSync(recoveryDir)).toEqual([])

    expect(problems).toEqual([])
  }, 120_000)

  it('asks before loading a folder\'s plugins, shows the files, and asks again only when they change', async () => {
    const pluginFile = join(scratch, 'counter.js')
    const pluginSource = (label: string) => `export default { id: 'e2e-counter', apiVersion: 1, version: '1.0.0', activate() { /* ${label} */ } }\n`
    writeFileSync(join(scratch, 'mumo.plugins.json'), JSON.stringify({ plugins: [{ name: 'Counter', file: './counter.js' }] }))
    writeFileSync(pluginFile, pluginSource('first'))
    const dialogText = (page: Page) => page.locator('.ask-dlg').innerText()
    /** Open the saved document (it lives in the folder with the plugin). */
    const openDocument = async () => {
      const run = await launch()
      await menuAction(run.app, 'file:open')
      await expect.poll(() => run.page.locator('.utt-content').first().innerText(), { timeout: 30_000 }).toContain(LINE)
      return run
    }

    const first = await openDocument()
    await expect.poll(() => dialogText(first.page), { timeout: 15_000 }).toContain('Load plugins from this folder?')
    expect(await dialogText(first.page)).toContain(pluginFile)
    await first.page.locator('.ask-dlg button', { hasText: 'Load plugins' }).click()
    await first.page.waitForTimeout(500)
    await first.app.close()

    // Same files: the answer stands, nothing is asked.
    const second = await openDocument()
    await second.page.waitForTimeout(1500)
    expect(await second.page.locator('.ask-dlg').count()).toBe(0)
    await second.app.close()

    // The code changed: trust was for the code that was shown.
    writeFileSync(pluginFile, pluginSource('edited'))
    const third = await openDocument()
    await expect.poll(() => dialogText(third.page), { timeout: 15_000 }).toContain('have changed since you chose to load them')
    await third.page.locator('.ask-dlg button', { hasText: 'Don’t load' }).click()
    await third.app.close()

    expect(problems).toEqual([])
  }, 120_000)
})
