/**
 * Profile document LOAD time in the real browser app.
 *
 * Starts the packages/mumo vite dev server, opens the app in Chromium, drives
 * File→Open with a .mumo file through the real file-picker path, and records a
 * JS CPU profile around the load. Prints wall-clock checkpoints and the top
 * functions by self time.
 *
 *   pnpm --filter @mumo/profiling exec tsx src/load-profile.ts ../../providence/Naima/020100.mumo
 */
import { chromium } from 'playwright'
import { spawn } from 'child_process'
import { resolve } from 'path'
import { existsSync } from 'fs'

const fileArg = process.argv[2] ?? '../../providence/Naima/020100.mumo'
const mumoPath = resolve(process.cwd(), fileArg)
if (!existsSync(mumoPath)) { console.error('file not found:', mumoPath); process.exit(1) }

const APP_DIR = resolve(import.meta.dirname, '../../mumo')
const PORT = 5199

function startVite(): Promise<() => void> {
  // MUMO_PROFILE_PROD=1 serves the production build (vite preview) instead of the dev server.
  const prod = process.env['MUMO_PROFILE_PROD'] === '1'
  return new Promise((resolveStart, reject) => {
    const proc = spawn('npx', [...(prod ? ['vite', 'preview'] : ['vite']), '--port', String(PORT), '--strictPort'], {
      cwd: APP_DIR, stdio: ['ignore', 'pipe', 'pipe'],
    })
    let ready = false
    proc.stdout.on('data', (d: Buffer) => {
      if (!ready && d.toString().includes('Local:')) { ready = true; resolveStart(() => proc.kill()) }
    })
    proc.stderr.on('data', (d: Buffer) => { process.stderr.write(d) })
    proc.on('exit', code => { if (!ready) reject(new Error(`vite exited ${code}`)) })
    setTimeout(() => { if (!ready) reject(new Error('vite timeout')) }, 30000)
  })
}

interface ProfileNode {
  id: number
  callFrame: { functionName: string; url: string; lineNumber: number }
  hitCount?: number
  children?: number[]
}

function summarizeProfile(profile: { nodes: ProfileNode[]; samples?: number[]; timeDeltas?: number[] }) {
  // self time per node from samples
  const selfMicros = new Map<number, number>()
  const samples = profile.samples ?? []
  const deltas = profile.timeDeltas ?? []
  for (let i = 0; i < samples.length; i++) {
    const id = samples[i]!
    selfMicros.set(id, (selfMicros.get(id) ?? 0) + (deltas[i] ?? 0))
  }
  const byFunc = new Map<string, number>()
  const nodeById = new Map(profile.nodes.map(n => [n.id, n]))
  for (const [id, micros] of selfMicros) {
    const n = nodeById.get(id)
    if (!n) continue
    const url = n.callFrame.url.replace(/^.*\/node_modules\//, 'nm:').replace(/^https?:\/\/[^/]+/, '')
    const key = `${n.callFrame.functionName || '(anonymous)'}  ${url}:${n.callFrame.lineNumber}`
    byFunc.set(key, (byFunc.get(key) ?? 0) + micros)
  }
  return [...byFunc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30)
}

/** Attribute every sample to its nearest ancestor frame in app code (packages/ or /src/),
 *  so framework/runtime self time rolls up to the app function that caused it. */
function summarizeByAppFrame(profile: { nodes: ProfileNode[]; samples?: number[]; timeDeltas?: number[] }) {
  const nodeById = new Map(profile.nodes.map(n => [n.id, n]))
  const parentOf = new Map<number, number>()
  for (const n of profile.nodes) for (const c of n.children ?? []) parentOf.set(c, n.id)

  const isApp = (n: ProfileNode) => /\/packages\/|\/src\//.test(n.callFrame.url) && !n.callFrame.url.includes('node_modules')

  const cache = new Map<number, string>()
  const appAncestorKey = (id: number): string => {
    if (cache.has(id)) return cache.get(id)!
    let cur: number | undefined = id
    let key = '(no app frame — framework/GC/idle)'
    while (cur !== undefined) {
      const n = nodeById.get(cur)
      if (n && isApp(n)) {
        const url = n.callFrame.url.replace(/^https?:\/\/[^/]+/, '').replace(/^.*\/packages\//, 'packages/')
        key = `${n.callFrame.functionName || '(anonymous)'}  ${url}:${n.callFrame.lineNumber}`
        break
      }
      cur = parentOf.get(cur)
    }
    cache.set(id, key)
    return key
  }

  const byFrame = new Map<string, number>()
  const samples = profile.samples ?? []
  const deltas = profile.timeDeltas ?? []
  for (let i = 0; i < samples.length; i++) {
    const key = appAncestorKey(samples[i]!)
    byFrame.set(key, (byFrame.get(key) ?? 0) + (deltas[i] ?? 0))
  }
  return [...byFrame.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)
}

async function main() {
  const trace = process.env['MUMO_PROFILE_TRACE'] === '1'
  const stopVite = await startVite()
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    const client = await page.context().newCDPSession(page)

    await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(1000)

    // Arm the file chooser before clicking File → Open
    const chooserPromise = page.waitForEvent('filechooser')

    if (trace) {
      await browser.startTracing(page, {
        categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink', 'v8'],
      })
    }
    await client.send('Profiler.enable')
    await client.send('Profiler.start')

    const t0 = Date.now()
    // open the File menu, then the "Open…" item
    await page.getByText('File', { exact: true }).first().click()
    await page.getByText(/^Open/).first().click()
    const chooser = await chooserPromise
    await chooser.setFiles(mumoPath)

    // Wait until the transcript has rendered the full doc (last utterance present)
    await page.waitForFunction(() => document.querySelectorAll('.ProseMirror [data-id]').length > 1400, null, { timeout: 120000 })
    const tRendered = Date.now()

    // settle: let any post-load effects run
    await page.waitForTimeout(3000)
    const { profile } = await client.send('Profiler.stop') as { profile: { nodes: ProfileNode[]; samples?: number[]; timeDeltas?: number[] } }
    if (trace) {
      const buf = await browser.stopTracing()
      const events = (JSON.parse(buf.toString()) as { traceEvents?: Array<{ name: string; dur?: number; ph: string }> }).traceEvents ?? []
      const byName = new Map<string, number>()
      for (const e of events) {
        if (e.ph !== 'X' || !e.dur) continue
        byName.set(e.name, (byName.get(e.name) ?? 0) + e.dur)
      }
      console.log('\nTrace event durations (top 20, complete events only):')
      for (const [name, dur] of [...byName.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
        console.log(`  ${(dur / 1000).toFixed(0).padStart(6)} ms  ${name}`)
      }
    }

    console.log(`\nfile chosen → transcript rendered: ${tRendered - t0} ms`)
    const blocks = await page.evaluate(() => document.querySelectorAll('.ProseMirror [data-id]').length)
    console.log(`rendered blocks: ${blocks}`)
    const prof = await page.evaluate(() => (window as unknown as { __prof?: Record<string, number> }).__prof)
    console.log('instrumentation counters:', prof)

    console.log('\nTop functions by self time:')
    for (const [key, micros] of summarizeProfile(profile)) {
      console.log(`  ${(micros / 1000).toFixed(0).padStart(6)} ms  ${key}`)
    }

    console.log('\nTime attributed to nearest app-code frame (incl. framework work it caused):')
    for (const [key, micros] of summarizeByAppFrame(profile)) {
      console.log(`  ${(micros / 1000).toFixed(0).padStart(6)} ms  ${key}`)
    }
  } finally {
    await browser.close()
    stopVite()
  }
}

main().catch((e: unknown) => { console.error(e); process.exit(1) })
