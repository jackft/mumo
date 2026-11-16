// PluginHost — the app-side implementation of the @mumo/plugin-api contract.
//
// Framework-agnostic and headlessly testable: the host owns plugin lifecycle,
// scopes each plugin's config to its pluginData key, batches store-change
// notifications, and aggregates contributed surfaces (lanes, inspector
// panels, diagnostics, commands) for the app UI to render. App.svelte
// consumes the aggregates and re-renders on `onSurfacesChanged`.
//
// Crash containment: every plugin-authored callback (activate, lane
// providers, panel render, entity renderers, commands, change listeners) is
// invoked through `guard`, so one plugin throwing logs an error and skips
// that one contribution instead of taking down the timeline, a panel, or a
// keystroke for the whole app.

import type { AnnotationStore, EntityJSON } from '@mumo/core'
import type {
  MumoPlugin, PluginContext, Unsub, TimeApi,
  StateLane, InspectorPanel, Command, Diagnostic,
} from '@mumo/plugin-api'

type EntityRenderer = (entity: EntityJSON, el: HTMLElement) => boolean

interface ActivePlugin {
  plugin: MumoPlugin
  unsubs: Unsub[]
  cleanup: (() => void) | undefined
  laneProviders: Array<() => StateLane[]>
  panels: InspectorPanel[]
  displayPanels: InspectorPanel[]
  commands: Command[]
  diagnostics: Diagnostic[]
  entityRenderers: EntityRenderer[]
}

/** Store events that should wake plugins and refresh surfaces. */
const WAKE_EVENTS = [
  'annotations:changed', 'entities:changed', 'tiers:changed',
  'relation:add', 'relation:remove', 'reset',
] as const

/** Run a plugin-authored callback; a throw is contained to that one
 *  contribution (logged, `fallback` returned) instead of propagating into
 *  whatever app surface happened to invoke it. */
function guard<T>(pluginId: string, what: string, fn: () => T, fallback: T): T {
  try {
    return fn()
  } catch (err) {
    console.error(`[plugin:${pluginId}] ${what} threw:`, err)
    return fallback
  }
}

export class PluginHost {
  private store: AnnotationStore
  private timeApi: TimeApi
  private active = new Map<string, ActivePlugin>()
  private surfaceListeners: Array<() => void> = []
  private storeChangeListeners = new Map<string, Array<() => void>>()  // pluginId → cbs
  private configListeners = new Map<string, Array<() => void>>()       // pluginId → cbs
  private pendingConfigIds = new Set<string>()
  private wakeQueued = false
  private surfaceEmitQueued = false
  private storeHandlers: Array<[string, (...args: never[]) => void]> = []

  constructor(store: AnnotationStore, timeApi: TimeApi) {
    this.store = store
    this.timeApi = timeApi
    const wake = () => this.queueWake()
    for (const ev of WAKE_EVENTS) {
      // TypedEmitter is typed per-event; the payloads are irrelevant here.
      ;(store as unknown as { on(e: string, cb: () => void): void }).on(ev, wake)
      this.storeHandlers.push([ev, wake])
    }
    // Config changes join the same microtask batch as store changes (not a
    // synchronous callback inside the store event — a plugin writing config
    // from its own onChange would otherwise re-enter the event emitter).
    const onConfig = (pluginId: string) => { this.pendingConfigIds.add(pluginId); this.queueWake() }
    store.on('plugin-data:changed', onConfig)
    this.storeHandlers.push(['plugin-data:changed', onConfig])
  }

  /** Batch bursts of store events into one notification per microtask.
   *  Order per wake: config listeners (for plugins whose blob changed),
   *  then store-change listeners, then one surfaces refresh. */
  private queueWake(): void {
    if (this.wakeQueued) return
    this.wakeQueued = true
    queueMicrotask(() => {
      this.wakeQueued = false
      const configIds = [...this.pendingConfigIds]
      this.pendingConfigIds.clear()
      for (const id of configIds) {
        for (const cb of this.configListeners.get(id) ?? []) guard(id, 'config.onChange listener', cb, undefined)
      }
      for (const [id, cbs] of this.storeChangeListeners) {
        for (const cb of cbs) guard(id, 'onStoreChange listener', cb, undefined)
      }
      this.emitSurfacesChanged()
    })
  }

  /** Coalesced like queueWake: a recompute that registers surfaces and sets
   *  diagnostics triggers ONE app re-render, not one per call. */
  private emitSurfacesChanged(): void {
    if (this.surfaceEmitQueued) return
    this.surfaceEmitQueued = true
    queueMicrotask(() => {
      this.surfaceEmitQueued = false
      for (const cb of [...this.surfaceListeners]) cb()
    })
  }

  // ── lifecycle ──────────────────────────────────────────────────────────────

  use(plugin: MumoPlugin): void {
    if (this.active.has(plugin.id)) throw new Error(`plugin already active: ${plugin.id}`)
    const entry: ActivePlugin = {
      plugin, unsubs: [], cleanup: undefined,
      laneProviders: [], panels: [], displayPanels: [],
      commands: [], diagnostics: [], entityRenderers: [],
    }
    this.active.set(plugin.id, entry)
    const ctx = this.buildContext(entry)
    try {
      const cleanup = plugin.activate(ctx)
      if (typeof cleanup === 'function') entry.cleanup = cleanup
    } catch (err) {
      // A plugin that can't even activate shouldn't leave half its surfaces
      // registered — tear it down fully and keep the app alive.
      console.error(`[plugin:${plugin.id}] activate threw — deactivating:`, err)
      this.deactivate(plugin.id)
      return
    }
    this.emitSurfacesChanged()
  }

  deactivate(pluginId: string): void {
    const entry = this.active.get(pluginId)
    if (!entry) return
    if (entry.cleanup) guard(pluginId, 'cleanup', entry.cleanup, undefined)
    for (const u of entry.unsubs) u()
    this.active.delete(pluginId)
    this.storeChangeListeners.delete(pluginId)
    this.configListeners.delete(pluginId)
    this.emitSurfacesChanged()
  }

  destroy(): void {
    for (const id of [...this.active.keys()]) this.deactivate(id)
    for (const [ev, fn] of this.storeHandlers) {
      ;(this.store as unknown as { off(e: string, cb: (...args: never[]) => void): void }).off(ev, fn)
    }
    this.storeHandlers = []
    this.surfaceListeners = []
  }

  activeIds(): string[] { return [...this.active.keys()] }

  // ── aggregated surfaces (consumed by the app UI) ───────────────────────────

  lanes(): StateLane[] {
    const out: StateLane[] = []
    for (const [id, e] of this.active) {
      for (const p of e.laneProviders) out.push(...guard(id, 'lane provider', p, []))
    }
    return out
  }

  /** Panels whose `when` (if any) currently holds — re-evaluated on every
   *  pull, so conditional presence is declarative plugin-side (register
   *  once, no unregister/re-register toggling). */
  private visiblePanels(pick: (e: ActivePlugin) => InspectorPanel[]): InspectorPanel[] {
    const out: InspectorPanel[] = []
    for (const [id, e] of this.active) {
      for (const p of pick(e)) {
        if (!p.when || guard(id, `panel '${p.id}' when()`, p.when, false)) out.push(p)
      }
    }
    return out
  }

  panels(): InspectorPanel[] { return this.visiblePanels(e => e.panels) }

  displayPanels(): InspectorPanel[] { return this.visiblePanels(e => e.displayPanels) }

  commands(): Command[] {
    return [...this.active.values()].flatMap(e => e.commands)
  }

  /** Try every registered entity renderer, in registration order, until one
   *  claims the entity (returns true). Returns false if none did — callers
   *  fall back to a generic representation. */
  renderEntity(entity: EntityJSON, el: HTMLElement): boolean {
    for (const [id, e] of this.active) {
      for (const render of e.entityRenderers) {
        if (guard(id, 'entity renderer', () => render(entity, el), false)) return true
      }
    }
    return false
  }

  allDiagnostics(): Array<{ pluginId: string; items: Diagnostic[] }> {
    return [...this.active.entries()]
      .filter(([, e]) => e.diagnostics.length)
      .map(([pluginId, e]) => ({ pluginId, items: e.diagnostics }))
  }

  /** The app subscribes once and re-renders plugin surfaces on every change. */
  onSurfacesChanged(cb: () => void): Unsub {
    this.surfaceListeners.push(cb)
    return () => {
      const i = this.surfaceListeners.indexOf(cb)
      if (i !== -1) this.surfaceListeners.splice(i, 1)
    }
  }

  // ── per-plugin context ─────────────────────────────────────────────────────

  private buildContext(entry: ActivePlugin): PluginContext {
    const { store } = this
    const pluginId = entry.plugin.id
    const track = (u: Unsub): Unsub => { entry.unsubs.push(u); return u }
    const host = this

    /** A panel whose render is crash-contained — registered once, so the
     *  wrapping cost is paid at registration, not per render call. */
    const guardedPanel = (panel: InspectorPanel): InspectorPanel => ({
      ...panel,
      render: (el, atSeconds) => guard(pluginId, `panel '${panel.id}' render`, () => panel.render(el, atSeconds), undefined),
    })

    return {
      store,
      onStoreChange: (cb) => {
        const cbs = this.storeChangeListeners.get(pluginId) ?? []
        cbs.push(cb)
        this.storeChangeListeners.set(pluginId, cbs)
        return track(() => {
          const arr = this.storeChangeListeners.get(pluginId)
          const i = arr?.indexOf(cb) ?? -1
          if (arr && i !== -1) arr.splice(i, 1)
        })
      },
      time: this.timeApi,
      config: {
        get: <T,>() => store.getPluginData(pluginId) as T | undefined,
        set: <T,>(value: T) => { store.setPluginData(pluginId, value) },
        onChange: (cb) => {
          const cbs = this.configListeners.get(pluginId) ?? []
          cbs.push(cb)
          this.configListeners.set(pluginId, cbs)
          return track(() => {
            const arr = this.configListeners.get(pluginId)
            const i = arr?.indexOf(cb) ?? -1
            if (arr && i !== -1) arr.splice(i, 1)
          })
        },
      },
      ui: {
        registerLaneProvider: (p) => {
          entry.laneProviders.push(p)
          host.emitSurfacesChanged()
          return track(() => { remove(entry.laneProviders, p); host.emitSurfacesChanged() })
        },
        registerInspectorPanel: (panel) => {
          const wrapped = guardedPanel(panel)
          entry.panels.push(wrapped)
          host.emitSurfacesChanged()
          return track(() => { remove(entry.panels, wrapped); host.emitSurfacesChanged() })
        },
        registerDisplayPanel: (panel) => {
          const wrapped = guardedPanel(panel)
          entry.displayPanels.push(wrapped)
          host.emitSurfacesChanged()
          return track(() => { remove(entry.displayPanels, wrapped); host.emitSurfacesChanged() })
        },
        registerEntityRenderer: (render) => {
          entry.entityRenderers.push(render)
          host.emitSurfacesChanged()
          return track(() => { remove(entry.entityRenderers, render); host.emitSurfacesChanged() })
        },
        refresh: () => host.emitSurfacesChanged(),
      },
      diagnostics: {
        set: (items) => { entry.diagnostics = items; host.emitSurfacesChanged() },
      },
      commands: {
        register: (cmd) => {
          const wrapped: Command = { ...cmd, run: () => guard(pluginId, `command '${cmd.id}'`, () => cmd.run(), undefined) }
          entry.commands.push(wrapped)
          host.emitSurfacesChanged()
          return track(() => { remove(entry.commands, wrapped); host.emitSurfacesChanged() })
        },
      },
    }
  }
}

function remove<T>(arr: T[], item: T): void {
  const i = arr.indexOf(item)
  if (i !== -1) arr.splice(i, 1)
}

/** Match a keyboard event against a plugin command hotkey like "shift+r" or
 *  "ctrl+alt+k". Modifiers must match exactly so plugin keys cannot shadow
 *  unmodified typing or the app's own single-letter bindings by accident. */
export function matchesHotkey(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>, hotkey: string): boolean {
  const parts = hotkey.toLowerCase().split('+').map(p => p.trim())
  const key = parts[parts.length - 1]!
  const mods = new Set(parts.slice(0, -1))
  return e.key.toLowerCase() === key &&
    e.ctrlKey === mods.has('ctrl') &&
    e.altKey === mods.has('alt') &&
    e.shiftKey === mods.has('shift') &&
    e.metaKey === (mods.has('meta') || mods.has('cmd'))
}
