// PluginHost — the app-side implementation of the @mumo/plugin-api contract.
//
// Framework-agnostic and headlessly testable: the host owns plugin lifecycle,
// scopes each plugin's config to its pluginData key, batches store-change
// notifications, and aggregates contributed surfaces (lanes, glosses, gutter
// chips, inspector panels, diagnostics, commands) for the app UI to render.
// App.svelte consumes the aggregates and re-renders on `onSurfacesChanged`.

import type { AnnotationStore, ID } from '@mumo/core'
import type {
  MumoPlugin, PluginContext, Unsub, TimeApi,
  StateLane, GlossChip, GutterChip, InspectorPanel, Command, Diagnostic,
} from '@mumo/plugin-api'

interface ActivePlugin {
  plugin: MumoPlugin
  unsubs: Unsub[]
  cleanup: (() => void) | undefined
  laneProviders: Array<() => StateLane[]>
  glossProviders: Array<(uttId: ID) => GlossChip[]>
  gutterProviders: Array<(uttId: ID) => GutterChip[]>
  panels: InspectorPanel[]
  commands: Command[]
  diagnostics: Diagnostic[]
}

/** Store events that should wake plugins and refresh surfaces. */
const WAKE_EVENTS = [
  'annotations:changed', 'entities:changed', 'tiers:changed',
  'relation:add', 'relation:remove', 'reset',
] as const

export class PluginHost {
  private store: AnnotationStore
  private timeApi: TimeApi
  private active = new Map<string, ActivePlugin>()
  private surfaceListeners: Array<() => void> = []
  private storeChangeListeners = new Map<string, Array<() => void>>()  // pluginId → cbs
  private configListeners = new Map<string, Array<() => void>>()       // pluginId → cbs
  private wakeQueued = false
  private storeHandlers: Array<[string, () => void]> = []

  constructor(store: AnnotationStore, timeApi: TimeApi) {
    this.store = store
    this.timeApi = timeApi
    const wake = () => this.queueWake()
    for (const ev of WAKE_EVENTS) {
      // TypedEmitter is typed per-event; the payloads are irrelevant here.
      ;(store as unknown as { on(e: string, cb: () => void): void }).on(ev, wake)
      this.storeHandlers.push([ev, wake])
    }
    store.on('plugin-data:changed', (pluginId: string) => {
      for (const cb of this.configListeners.get(pluginId) ?? []) cb()
      this.queueWake()
    })
  }

  /** Batch bursts of store events into one notification per microtask. */
  private queueWake(): void {
    if (this.wakeQueued) return
    this.wakeQueued = true
    queueMicrotask(() => {
      this.wakeQueued = false
      for (const cbs of this.storeChangeListeners.values()) for (const cb of cbs) cb()
      this.emitSurfacesChanged()
    })
  }

  private emitSurfacesChanged(): void {
    for (const cb of [...this.surfaceListeners]) cb()
  }

  // ── lifecycle ──────────────────────────────────────────────────────────────

  use(plugin: MumoPlugin): void {
    if (this.active.has(plugin.id)) throw new Error(`plugin already active: ${plugin.id}`)
    const entry: ActivePlugin = {
      plugin, unsubs: [], cleanup: undefined,
      laneProviders: [], glossProviders: [], gutterProviders: [],
      panels: [], commands: [], diagnostics: [],
    }
    this.active.set(plugin.id, entry)
    const ctx = this.buildContext(entry)
    const cleanup = plugin.activate(ctx)
    if (typeof cleanup === 'function') entry.cleanup = cleanup
    this.emitSurfacesChanged()
  }

  deactivate(pluginId: string): void {
    const entry = this.active.get(pluginId)
    if (!entry) return
    entry.cleanup?.()
    for (const u of entry.unsubs) u()
    this.active.delete(pluginId)
    this.storeChangeListeners.delete(pluginId)
    this.configListeners.delete(pluginId)
    this.emitSurfacesChanged()
  }

  destroy(): void {
    for (const id of [...this.active.keys()]) this.deactivate(id)
    for (const [ev, fn] of this.storeHandlers) {
      ;(this.store as unknown as { off(e: string, cb: () => void): void }).off(ev, fn)
    }
    this.surfaceListeners = []
  }

  activeIds(): string[] { return [...this.active.keys()] }

  // ── aggregated surfaces (consumed by the app UI) ───────────────────────────

  lanes(): StateLane[] {
    const out: StateLane[] = []
    for (const e of this.active.values()) for (const p of e.laneProviders) out.push(...p())
    return out
  }

  glossesFor(uttId: ID): GlossChip[] {
    const out: GlossChip[] = []
    for (const e of this.active.values()) for (const p of e.glossProviders) out.push(...p(uttId))
    return out
  }

  guttersFor(uttId: ID): GutterChip[] {
    const out: GutterChip[] = []
    for (const e of this.active.values()) for (const p of e.gutterProviders) out.push(...p(uttId))
    return out
  }

  panels(): InspectorPanel[] {
    return [...this.active.values()].flatMap(e => e.panels)
  }

  commands(): Command[] {
    return [...this.active.values()].flatMap(e => e.commands)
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
        registerGlossProvider: (p) => {
          entry.glossProviders.push(p)
          host.emitSurfacesChanged()
          return track(() => { remove(entry.glossProviders, p); host.emitSurfacesChanged() })
        },
        registerGutterProvider: (p) => {
          entry.gutterProviders.push(p)
          host.emitSurfacesChanged()
          return track(() => { remove(entry.gutterProviders, p); host.emitSurfacesChanged() })
        },
        registerInspectorPanel: (panel) => {
          entry.panels.push(panel)
          host.emitSurfacesChanged()
          return track(() => { remove(entry.panels, panel); host.emitSurfacesChanged() })
        },
        registerTermRenderer: (_render) => {
          // Term rendering surface lands with the first consumer (hover cards).
          return track(() => {})
        },
      },
      diagnostics: {
        set: (items) => { entry.diagnostics = items; host.emitSurfacesChanged() },
      },
      commands: {
        register: (cmd) => {
          entry.commands.push(cmd)
          host.emitSurfacesChanged()
          return track(() => { remove(entry.commands, cmd); host.emitSurfacesChanged() })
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
