// Runtime-loadable user plugins (docs/design/symbolic-state.md §4.1's
// 2026-11-11 callout; implementation of symbolic-state-implementation.md
// §A3b's deferred path). A user plugin is ONE ES module file whose default
// export is a factory `(mumo) => MumoPlugin` — NO imports allowed in the
// module (bare specifiers can't resolve at runtime; everything a plugin
// needs arrives through the frozen `mumo` runtime object below and through
// `activate(ctx)`).
//
// Trust model (v1, deliberate): plugins are full-trust local code the user
// explicitly added — via the Plugins… dialog (machine level) or a TRUSTED
// project directory's mumo.plugins.json (environment level). A DOCUMENT can
// only declare plugin IDS it needs (capabilities) — never code paths/URLs —
// so a shared/collaborative file can never cause code execution. Loader
// discipline backing that rule: nothing in this module ever imports
// document/store-derived text; sources come only from user-picked files or
// prefs-registered paths.
//
// Headless and testable like host.ts: the actual dynamic-import mechanism
// is INJECTED (`importModule`), so tests drive a fake importer against the
// real PluginHost, and App wires the real platform importers (web: blob
// URL; desktop: the plugin:// privileged scheme — empirically verified to
// support ESM dynamic import under the renderer CSP, 2026-11-11 spike).

import type { MumoPlugin } from '@mumo/plugin-api'
import {
  parseExpr, parseCell, unparseTerm,
  evalTerm, evalWithScope, applyValue, evalCells,
  buildEvalEnv, stateAtFromLanes, envAt,
  valuesEqual, isTagged, isClosure, recordGet, SymbolicRuntimeError,
  T, isTerm, termFreeNames,
  INTERPRETATION_TYPE, REL_REALIZES, REL_PERFORMED_BY, REL_EXPRESSED_BY,
  REL_SUPPORTED_BY, REL_CHALLENGED_BY, REL_AVAILABLE_TO,
  FEATURE_TERM, FEATURE_SOURCE, FEATURE_NAME, FEATURE_EPISTEMIC_STATUS,
  PROP_TERM,
} from '@mumo/symbolic'
import { MENTION_TYPE, REL_MENTIONS } from '@mumo/core'

/** The `mumo` argument passed to every user plugin's factory — the app's
 *  blessed runtime surface. Selected term-calculus functions + core helpers
 *  and constants; NOT exposed (deliberately): StateMachines' own helpers
 *  (a plugin's internals aren't app API — the ~20-line event-collection
 *  convention is inlined in docs/plugins/example-plugin.js instead) and
 *  cross-plugin lane access (a plugin reading pluginHost.lanes() from
 *  inside its own lane provider would recurse; revisit if a real need
 *  appears). */
export function buildPluginRuntime() {
  return Object.freeze({
    version: 1,
    // term calculus (@mumo/symbolic)
    parseExpr, parseCell, unparseTerm,
    evalTerm, evalWithScope, applyValue, evalCells,
    buildEvalEnv, stateAtFromLanes, envAt,
    valuesEqual, isTagged, isClosure, recordGet, SymbolicRuntimeError,
    T, isTerm, termFreeNames,
    INTERPRETATION_TYPE, REL_REALIZES, REL_PERFORMED_BY, REL_EXPRESSED_BY,
    REL_SUPPORTED_BY, REL_CHALLENGED_BY, REL_AVAILABLE_TO,
    FEATURE_TERM, FEATURE_SOURCE, FEATURE_NAME, FEATURE_EPISTEMIC_STATUS,
    PROP_TERM,
    MENTION_TYPE, REL_MENTIONS,
  })
}

export type MumoPluginRuntime = ReturnType<typeof buildPluginRuntime>

/** One registered plugin. Machine-level entries persist in app prefs
 *  (desktop prefs.json / web localStorage 'mumolia:prefs'); web entries'
 *  SOURCE text lives in its own localStorage key (see App.svelte) — never
 *  inside the shared prefs blob. Environment-level entries are derived from
 *  a trusted directory's mumo.plugins.json on document open and are not
 *  persisted here at all. */
export interface UserPluginEntry {
  /** Stable registry key (crypto.randomUUID() at Add time) — needed because
   *  the plugin's self-reported id isn't known until first successful load. */
  key: string
  /** Display name until the plugin loads (then the plugin's own name wins). */
  name: string
  /** Desktop: absolute file path (also the plugin:// allowlist member). */
  path?: string
  enabled: boolean
}

export interface UserPluginStatus {
  key: string
  entry: UserPluginEntry
  origin: 'machine' | 'env'
  state: 'loaded' | 'error' | 'disabled'
  /** The plugin's self-reported id/name once it has loaded at least once. */
  pluginId?: string
  pluginName?: string
  error?: string
}

/** Validates a dynamically-imported module as a user plugin and
 *  instantiates it. Every failure is a plain Error with a message meant for
 *  the Plugins dialog, not just a console. */
export function validateUserPlugin(mod: unknown, runtime: MumoPluginRuntime): MumoPlugin {
  const factory = (mod as { default?: unknown } | null)?.default
  if (typeof factory !== 'function') {
    throw new Error("a plugin module must `export default` a factory function `(mumo) => ({ id, activate })`")
  }
  let plugin: unknown
  try {
    plugin = factory(runtime)
  } catch (e) {
    throw new Error(`the plugin factory threw: ${(e as Error).message}`)
  }
  const p = plugin as Partial<MumoPlugin> | null
  if (!p || typeof p !== 'object' || typeof p.id !== 'string' || p.id.length === 0) {
    throw new Error("the factory must return an object with a non-empty string `id`")
  }
  if (typeof p.activate !== 'function') {
    throw new Error(`plugin '${p.id}' has no activate(ctx) function`)
  }
  return p as MumoPlugin
}

/** Imports plugin SOURCE TEXT as an ES module via a blob URL — the web
 *  path (the web build has no CSP). A bare `import` inside the source fails
 *  module resolution here, which is the contract failing FAST with a clear
 *  error (surfaced in the dialog) rather than a silent misload. */
export async function importFromSource(source: string): Promise<unknown> {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
  try {
    return await import(/* @vite-ignore */ url)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** The plugin:// URL for a registered absolute path — same per-segment
 *  encoding as electron-platform.ts's mediaUrlForFile, plus a cache-busting
 *  query so Reload actually re-fetches (ESM caches by exact URL). */
export function pluginUrlForPath(path: string, bust: number): string {
  const encoded = path.split('/').map(encodeURIComponent).join('/')
  return `plugin://localhost${encoded.startsWith('/') ? '' : '/'}${encoded}?v=${bust}`
}

/** The slice of PluginHost the manager needs — structural, so tests can
 *  pass the real host and nothing else is coupled. */
export interface PluginHostLike {
  use(plugin: MumoPlugin): void
  deactivate(pluginId: string): void
  activeIds(): string[]
}

export interface UserPluginManagerOpts {
  host: PluginHostLike
  runtime: MumoPluginRuntime
  /** Platform-split dynamic import: desktop imports plugin://path?v=bust,
   *  web reads the stored source and blob-imports it. */
  importModule(entry: UserPluginEntry, bust: number): Promise<unknown>
  /** Persist the machine-level registry (entries only — never source). */
  persist(entries: UserPluginEntry[]): void | Promise<void>
  onStatusChange(statuses: UserPluginStatus[]): void
}

/** Owns the registry + load state for user plugins, at both configuration
 *  levels that carry CODE: machine (persistent registry) and environment
 *  (per-document trusted-directory manifests, via syncEnv). The PROJECT
 *  level (a document declaring plugin ids it needs) never reaches this
 *  class — it's a warning computed in App.svelte from pluginData keys. */
export class UserPluginManager {
  private opts: UserPluginManagerOpts
  private machine: UserPluginEntry[] = []
  private env: UserPluginEntry[] = []
  private statusByKey = new Map<string, UserPluginStatus>()
  private bustByKey = new Map<string, number>()

  constructor(opts: UserPluginManagerOpts) {
    this.opts = opts
  }

  statuses(): UserPluginStatus[] {
    return [...this.statusByKey.values()]
  }

  machineEntries(): UserPluginEntry[] { return [...this.machine] }

  /** Load the persisted machine-level registry (app startup, after prefs
   *  are read). Each entry is independent — one failure never blocks the
   *  rest, and nothing here throws. */
  async loadAll(entries: UserPluginEntry[]): Promise<void> {
    this.machine = [...entries]
    for (const entry of this.machine) {
      if (entry.enabled) await this._load(entry, 'machine')
      else this._setStatus(entry, 'machine', { state: 'disabled' })
    }
  }

  /** Register + load a newly picked plugin (already persisted-ready entry;
   *  caller builds it with a fresh key and, on web, has stored the source). */
  async add(entry: UserPluginEntry): Promise<UserPluginStatus> {
    this.machine.push(entry)
    // Persist BEFORE importing: on desktop the plugin:// allowlist is fed
    // from the persisted registry, so the path must land first.
    await this.opts.persist(this.machine)
    return await this._load(entry, 'machine')
  }

  async reload(key: string): Promise<void> {
    const found = this._find(key)
    if (!found) return
    this._deactivate(key)
    this.bustByKey.set(key, (this.bustByKey.get(key) ?? 0) + 1)
    await this._load(found.entry, found.origin)
  }

  async setEnabled(key: string, enabled: boolean): Promise<void> {
    const entry = this.machine.find(e => e.key === key)
    if (!entry || entry.enabled === enabled) return
    entry.enabled = enabled
    await this.opts.persist(this.machine)
    if (enabled) {
      await this._load(entry, 'machine')
    } else {
      this._deactivate(key)
      this._setStatus(entry, 'machine', { state: 'disabled' })
    }
  }

  async remove(key: string): Promise<void> {
    const idx = this.machine.findIndex(e => e.key === key)
    if (idx === -1) return
    this._deactivate(key)
    this.machine.splice(idx, 1)
    this.statusByKey.delete(key)
    await this.opts.persist(this.machine)
    this._emit()
  }

  /** Environment level: reconcile the loaded env plugins against the
   *  (already trust-approved) manifest entries of the current document's
   *  directory. Called on every document open — machine-level plugins are
   *  untouched; env plugins not in the new set unload, new ones load.
   *  Env entries use their path as the key (stable per file). */
  async syncEnv(entries: UserPluginEntry[]): Promise<void> {
    const nextKeys = new Set(entries.map(e => e.key))
    for (const old of this.env) {
      if (!nextKeys.has(old.key)) {
        this._deactivate(old.key)
        this.statusByKey.delete(old.key)
      }
    }
    const prevKeys = new Set(this.env.map(e => e.key))
    this.env = [...entries]
    this._emit()
    for (const entry of this.env) {
      if (!prevKeys.has(entry.key)) await this._load(entry, 'env')
    }
  }

  private _find(key: string): { entry: UserPluginEntry; origin: 'machine' | 'env' } | undefined {
    const m = this.machine.find(e => e.key === key)
    if (m) return { entry: m, origin: 'machine' }
    const e = this.env.find(x => x.key === key)
    if (e) return { entry: e, origin: 'env' }
    return undefined
  }

  private _deactivate(key: string): void {
    const pluginId = this.statusByKey.get(key)?.pluginId
    if (pluginId) this.opts.host.deactivate(pluginId)
  }

  private async _load(entry: UserPluginEntry, origin: 'machine' | 'env'): Promise<UserPluginStatus> {
    try {
      const mod = await this.opts.importModule(entry, this.bustByKey.get(entry.key) ?? 0)
      const plugin = validateUserPlugin(mod, this.opts.runtime)
      // use() throws synchronously on a duplicate id (e.g. colliding with
      // the built-in 'machines' or another user plugin)…
      this.opts.host.use(plugin)
      // …but it SWALLOWS an activate() throw (crash containment: it logs
      // and fully self-deactivates) — so "did it actually activate" is an
      // explicit post-check, not an exception.
      if (!this.opts.host.activeIds().includes(plugin.id)) {
        return this._setStatus(entry, origin, {
          state: 'error', pluginId: plugin.id,
          error: `plugin '${plugin.id}' threw during activate (see console)`,
        })
      }
      return this._setStatus(entry, origin, { state: 'loaded', pluginId: plugin.id, pluginName: plugin.name ?? plugin.id })
    } catch (e) {
      return this._setStatus(entry, origin, { state: 'error', error: (e as Error).message })
    }
  }

  private _setStatus(entry: UserPluginEntry, origin: 'machine' | 'env', patch: Partial<UserPluginStatus>): UserPluginStatus {
    const prev = this.statusByKey.get(entry.key)
    const status: UserPluginStatus = {
      key: entry.key, entry, origin,
      state: 'error',
      ...(prev?.pluginId !== undefined ? { pluginId: prev.pluginId, pluginName: prev.pluginName } : {}),
      ...patch,
    } as UserPluginStatus
    this.statusByKey.set(entry.key, status)
    this._emit()
    return status
  }

  private _emit(): void {
    this.opts.onStatusChange(this.statuses())
  }
}
