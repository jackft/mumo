// A headless home for a plugin under test: the real PluginHost over a real
// AnnotationStore, with a clock the test controls. No app, no DOM needed
// (unless the plugin's own panels render — then run under jsdom).
//
//   const t = createPluginTestHost([myPlugin])
//   t.store.addAnnotation('press', [timeAnchor(1, 1)])
//   await t.settle()
//   expect(t.lanes()).toEqual([...])
//
// Everything a plugin does goes through the same host the app uses, so
// crash containment, batching and change tracking behave as they will live.

import { AnnotationStore } from '@mumo/core'
import type { PMNode, WriteMode } from '@mumo/core'
import type { Command, Diagnostic, DisplayPanel, MumoPlugin, StateLane, TimeApi } from '@mumo/plugin-api'
import { PluginHost } from './host.js'
import type { HostedToolPanel } from './host.js'

export interface PluginTestHostOptions {
  /** An existing store (e.g. one loaded from a fixture). Default: empty. */
  store?: AnnotationStore
  /** Start with change tracking on: `ctx.write` then only suggests. */
  suggest?: boolean
  /** Media duration reported to plugins. */
  duration?: number
  /** Leave contained plugin errors in `errors` instead of rethrowing them
   *  (for testing how a plugin fails). */
  tolerateErrors?: boolean
}

export interface PluginTestHost {
  host: PluginHost
  store: AnnotationStore
  /** Wait for the host's batched notifications (store, config, document
   *  changes are delivered once per microtask) to reach the plugins. */
  settle(): Promise<void>
  /** Move the playhead; plugins' onTick listeners hear it. */
  setTime(seconds: number): void
  /** Turn change tracking on or off. */
  setSuggest(suggest: boolean): void
  /** Tell plugins the transcript changed (the app does this on every edit). */
  changeDocument(doc: PMNode): void
  lanes(): StateLane[]
  /** Tool-panel tabs currently on offer; `mount(el)` one to exercise it. */
  toolPanels(): HostedToolPanel[]
  displayPanels(): DisplayPanel[]
  commands(): Command[]
  diagnostics(): Diagnostic[]
  /** Run a registered command by id; throws if there is none. */
  runCommand(id: string): void
  /** Errors thrown by plugin code. The host contains them (a broken plugin
   *  must not take the app down), so a test has to look: `settle()` and
   *  `runCommand()` throw the first new one unless `tolerateErrors` is set. */
  errors: Array<{ pluginId: string; what: string; error: unknown }>
  /** Seeks plugins asked for, in order. */
  seeks: number[]
  /** Deactivate every plugin and detach from the store. */
  destroy(): void
}

export function createPluginTestHost(plugins: readonly MumoPlugin[] = [], options: PluginTestHostOptions = {}): PluginTestHost {
  const store = options.store ?? new AnnotationStore()
  const mode: WriteMode = { suggest: options.suggest ?? false }
  let now = 0
  const tickListeners = new Set<(seconds: number) => void>()
  const seeks: number[] = []
  const time: TimeApi = {
    now: () => now,
    duration: () => options.duration ?? 0,
    seek: seconds => { seeks.push(seconds); now = seconds; for (const cb of [...tickListeners]) cb(seconds) },
    onTick: cb => { tickListeners.add(cb); return () => { tickListeners.delete(cb) } },
  }
  const errors: PluginTestHost['errors'] = []
  let reported = 0
  const rethrow = (): void => {
    if (options.tolerateErrors || reported >= errors.length) return
    const first = errors[reported]!
    reported = errors.length
    throw new Error(`plugin '${first.pluginId}' ${first.what} threw: ${first.error instanceof Error ? first.error.message : String(first.error)}`, { cause: first.error })
  }
  const host = new PluginHost(store, time, {
    writeMode: () => mode,
    onPluginError: (pluginId, what, error) => { errors.push({ pluginId, what, error }) },
  })
  for (const plugin of plugins) host.use(plugin)
  rethrow()
  return {
    host, store, seeks, errors,
    // Several turns: a plugin reacting to one batch may write, queueing another.
    settle: async () => { for (let turn = 0; turn < 4; turn++) await new Promise<void>(resolve => { queueMicrotask(resolve) }); rethrow() },
    setTime: seconds => { now = seconds; for (const cb of [...tickListeners]) cb(seconds) },
    setSuggest: suggest => { mode.suggest = suggest },
    changeDocument: doc => { store.emit('doc:change', doc) },
    lanes: () => host.lanes(),
    toolPanels: () => host.toolPanels(),
    displayPanels: () => host.displayPanels(),
    commands: () => host.commands(),
    diagnostics: () => host.allDiagnostics().flatMap(entry => entry.items),
    runCommand: id => {
      const command = host.commands().find(candidate => candidate.id === id)
      if (!command) throw new Error(`no command '${id}' (registered: ${host.commands().map(c => c.id).join(', ') || 'none'})`)
      command.run()
      rethrow()
    },
    destroy: () => { host.destroy() },
  }
}
