// Smoke test: start the app's dev server, open every page it serves in a
// real browser, and fail on any console error or uncaught exception. It
// catches what unit tests and the typechecker cannot — a page that does not
// boot (a missing alias, a bad import, a component that throws on mount).
//
//   pnpm --filter @mumo/profiling smoke

import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const PORT = 5197
const APP_DIR = resolve(import.meta.dirname, '../../mumo')

/** Each page, and text that must be on it once it has loaded. */
const PAGES: Array<{ path: string; expect: string }> = [
  { path: '/', expect: 'File' },
  { path: '/demo-symbol.html', expect: 'Logic' },
]

async function waitForServer(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      if ((await fetch(url)).ok) return
    } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error(`dev server did not start at ${url}`)
    await new Promise(r => setTimeout(r, 300))
  }
}

async function main(): Promise<void> {
  const server = spawn('pnpm', ['exec', 'vite', '--port', String(PORT), '--strictPort'], { cwd: APP_DIR, stdio: 'ignore', detached: true })
  const stopServer = (): void => { if (server.pid) { try { process.kill(-server.pid) } catch { /* already gone */ } } }
  const failures: string[] = []
  try {
    const base = `http://localhost:${PORT}`
    await waitForServer(base, 60_000)
    const browser = await chromium.launch()
    try {
      // Warm-up: on a cold cache the dev server finds dependencies while the
      // first page loads, re-optimizes, and answers the requests already in
      // flight with 504 (Outdated Optimize Dep). Load each page once, unjudged,
      // so the pass below sees a settled server.
      for (const { path } of PAGES) {
        const page = await browser.newPage()
        await page.goto(base + path, { waitUntil: 'networkidle' }).catch(() => { /* judged below */ })
        await page.waitForTimeout(2000)
        await page.close()
      }
      for (const { path, expect } of PAGES) {
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
        const errors: string[] = []
        page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
        page.on('pageerror', error => { errors.push(String(error)) })
        await page.goto(base + path)
        try {
          await page.getByText(expect, { exact: false }).first().waitFor({ timeout: 30_000 })
        } catch {
          errors.push(`never showed "${expect}"`)
        }
        await page.waitForTimeout(1500)   // let late effects (workers, plugins) report
        console.log(`${errors.length === 0 ? 'ok  ' : 'FAIL'} ${path}`)
        for (const error of errors) failures.push(`${path}: ${error}`)
        await page.close()
      }
    } finally {
      await browser.close()
    }
  } finally {
    stopServer()
  }
  if (failures.length > 0) {
    console.error(`\n${failures.length} problem(s):\n${failures.map(f => `  ${f}`).join('\n')}`)
    process.exit(1)
  }
}

main().catch((error: unknown) => { console.error(error); process.exit(1) })
