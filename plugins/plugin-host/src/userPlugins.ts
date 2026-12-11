// Runtime-loadable user plugins (docs/design/symbolic-state.md §4.1's
// 2026-11-11 callout; implementation of symbolic-state-implementation.md
// §A3b's deferred path). A user plugin is ONE ES module file whose default
// export is a MumoPlugin (or a function returning one). It may import the
// modules the app offers — see pluginModules() below — and nothing else:
// anything more is bundled into the file (pluginModules.ts explains how the
// offered imports reach the app's own module instances).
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
import * as pluginApi from '@mumo/plugin-api'
import * as core from '@mumo/core'
import * as symbolic from '@mumo/symbolic-parser'
import { apiVersionMismatch } from './host.js'
import { exportNamesOf, moduleShimSource, PLUGIN_MODULES_GLOBAL, rewritePluginImports } from './pluginModules.js'

/** The modules a user plugin may import, by specifier — the app's own
 *  instances. Whole packages, not a hand-picked list: a plugin is full-trust
 *  code holding the document store already. What is safe to RELY on is the
 *  plugin contract (@mumo/plugin-api, versioned by PLUGIN_API_VERSION); the
 *  rest is the app's internals and can change. */
export function pluginModules(): Record<string, object> {
  return { '@mumo/plugin-api': pluginApi, '@mumo/core': core, '@mumo/symbolic-parser': symbolic }
}

/** Publish the offered modules where the shims find them; returns each
 *  module's export names (what the desktop main process needs to write the
 *  shims it serves). Idempotent. */
export function installPluginModules(modules: Record<string, object> = pluginModules()): Record<string, string[]> {
  ;(globalThis as Record<string, unknown>)[PLUGIN_MODULES_GLOBAL] = modules
  return Object.fromEntries(Object.entries(modules).map(([specifier, moduleObject]) => [specifier, exportNamesOf(moduleObject)]))
}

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

/** Validates a dynamically-imported module as a user plugin. Every failure
 *  is a plain Error with a message meant for the Plugins dialog, not just a
 *  console. */
export function validateUserPlugin(mod: unknown): MumoPlugin {
  const exported = (mod as { default?: unknown } | null)?.default
  let plugin: unknown = exported
  if (typeof exported === 'function') {
    try {
      plugin = (exported as () => unknown)()
    } catch (e) {
      throw new Error(`the plugin's default export threw: ${(e as Error).message}`)
    }
  } else if (exported === null || typeof exported !== 'object') {
    throw new Error("a plugin module must `export default` a plugin `{ id, apiVersion, activate }` (or a function returning one)")
  }
  const p = plugin as Partial<MumoPlugin> | null
  if (!p || typeof p !== 'object' || typeof p.id !== 'string' || p.id.length === 0) {
    throw new Error("a plugin needs a non-empty string `id`")
  }
  if (typeof p.activate !== 'function') {
    throw new Error(`plugin '${p.id}' has no activate(ctx) function`)
  }
  const mismatch = apiVersionMismatch(p as { id: string; apiVersion?: unknown })
  if (mismatch) throw new Error(mismatch)
  return p as MumoPlugin
}

const shimUrls = new Map<string, string>()

/** Imports plugin SOURCE TEXT as an ES module via a blob URL — the web
 *  path (the web build has no CSP). Its imports of offered modules are
 *  pointed at blob-URL shims; any other import is an error with a clear
 *  message (surfaced in the dialog). */
export async function importFromSource(source: string, modules: Record<string, object> = pluginModules()): Promise<unknown> {
  installPluginModules(modules)
  const urlFor = (specifier: string): string | null => {
    const moduleObject = modules[specifier]
    if (!moduleObject) return null
    let url = shimUrls.get(specifier)
    if (!url) {
      url = URL.createObjectURL(new Blob([moduleShimSource(specifier, exportNamesOf(moduleObject))], { type: 'text/javascript' }))
      shimUrls.set(specifier, url)   // kept for the session: later plugins reuse it
    }
    return url
  }
  const rewritten = rewritePluginImports(source, urlFor, Object.keys(modules))
  const url = URL.createObjectURL(new Blob([rewritten], { type: 'text/javascript' }))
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
      const plugin = validateUserPlugin(mod)
      // use() throws synchronously on a duplicate id (e.g. colliding with
      // the built-in 'state-machines' or another user plugin)…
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
    }
    this.statusByKey.set(entry.key, status)
    this._emit()
    return status
  }

  private _emit(): void {
    this.opts.onStatusChange(this.statuses())
  }
}
