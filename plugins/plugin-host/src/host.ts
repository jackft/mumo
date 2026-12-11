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

import type { AnnotationJSON, AnnotationSection, AnnotationStore, EntityJSON, EventSchema, ID, OwnerRule, PMNode, ReferenceRule, UnmetPluginUses, WriteMode } from '@mumo/core'
import { marksFreedByRemoving, readOnlyStore, recordPluginUse, unmetPluginUses, writeAnnotationAdd, writeAnnotationRemove, writeAnnotationUpdate, writeEntityAdd, writeEntityRemove, writeEntityUpdate, writeModeFor, writeRelationAdd, writeRelationRemove } from '@mumo/core'
import type {
  MumoPlugin, PluginContext, Unsub, TimeApi, WriteApi, MediaApi,
  StateLane, DisplayPanel, Command, Diagnostic,
  TranscriptPick, PickRequest, SelectionMenuItem, ToolPanel, TranscriptApi,
} from '@mumo/plugin-api'
import { PLUGIN_API_VERSION } from '@mumo/plugin-api'

type EntityRenderer = (entity: EntityJSON, el: HTMLElement) => boolean
type EventSchemaProvider = (annotation: AnnotationJSON) => EventSchema | null

type AnnotationLabel = (annotation: AnnotationJSON) => string | null

/** The app's side of the transcript API: everything but arming picks, which
 *  the host arbitrates itself (one armed at a time, across plugins) — and
 *  taking a mark out of the transcript, which the host does when a plugin's
 *  removal leaves a mark with nothing on it. */
export type TranscriptHost = Omit<TranscriptApi, 'requestPick'> & { removeMark(markId: ID): void }

/** What a host without a transcript (tests, headless use) offers plugins. */
const NO_TRANSCRIPT: TranscriptHost = {
  doc: () => null,
  linkTextlet: () => null,
  linkTextletOnMark: () => null,
  textAt: () => null,
  removeMark: () => {},
  speakerOf: () => null,
  reveal: () => {},
  highlightMark: () => {},
}

/** A tool-panel tab as the app renders it. */
export interface HostedToolPanel {
  /** Unique across plugins: `<pluginId>:<panel.id>`. */
  key: string
  pluginId: string
  title: string
  order: number
  mount(el: HTMLElement): Unsub
}

/** What a host without media (tests, headless use) offers plugins. */
const NO_MEDIA: MediaApi = { list: () => [], onChange: () => () => {} }

export interface PluginHostOptions {
  /** The document's linked media, for `ctx.media`. Omitted = none. */
  media?: MediaApi
  /** The app's transcript, for `ctx.transcript`. Omitted = none (headless). */
  transcript?: TranscriptHost
  /** The document's editing mode, read at each write: in suggest mode
   *  (change tracking) plugin writes become pending suggestions. Omitted =
   *  always live. */
  writeMode?: () => WriteMode
  /** Told about every error thrown by plugin code (which the host contains
   *  rather than propagates). Default: log it to the console. */
  onPluginError?: (pluginId: string, what: string, error: unknown) => void
}

/** The contract's WriteApi over a store: annotation writes that respect the
 *  editing mode `mode()` reports at the moment of each write. */
export function writeApiFor(
  store: AnnotationStore,
  mode: () => WriteMode = () => ({ suggest: false }),
  hooks: { removeMark(markId: ID): void; addOwnerRule(rule: OwnerRule): Unsub; addReferenceRule(rule: ReferenceRule): Unsub } = {
    removeMark: () => {}, addOwnerRule: rule => store.addOwnerRule(rule), addReferenceRule: rule => store.addReferenceRule(rule),
  },
): WriteApi {
  return {
    add: (type, anchors, features) => {
      // What belongs to a still-suggested annotation is itself a suggestion,
      // whatever the mode: it cannot exist before its owner does.
      const owner = store.ownerOf({ id: '', type, anchors, features: features ?? {} })
      return writeAnnotationAdd(store, owner ? writeModeFor(store, mode(), owner) : mode(), type, anchors, features)
    },
    update: (id, patch) => { writeAnnotationUpdate(store, mode(), id, patch) },
    remove: (id) => {
      // Suggesting (or `id` is itself only suggested): one suggestion; the
      // store takes what belongs to it, and the marks go, when it is accepted.
      if (writeModeFor(store, mode(), id).suggest) { writeAnnotationRemove(store, mode(), id); return }
      const freedMarks = marksFreedByRemoving(store, store.removedWith(id))
      store.transact(() => {
        store.removeAnnotation(id)
        for (const markId of freedMarks) hooks.removeMark(markId)
      })
    },
    addRelation: (type, source, target) => { writeRelationAdd(store, mode(), type, source, target) },
    removeRelation: (relationId) => { writeRelationRemove(store, mode(), relationId) },
    addEntity: (type, name, props) => writeEntityAdd(store, mode(), type, name, props ? { props } : {}).id,
    updateEntity: (id, patch) => { writeEntityUpdate(store, writeModeFor(store, mode(), id), id, patch) },
    removeEntity: (id) => { writeEntityRemove(store, writeModeFor(store, mode(), id), id) },
    transact: (writes) => { store.transact(writes) },
    suggesting: () => mode().suggest,
    registerOwner: rule => hooks.addOwnerRule(rule),
    registerReference: rule => hooks.addReferenceRule(rule),
  }
}

/** A service one plugin uses from another, with what to undo when it goes. */
interface ServiceUse {
  pluginId: string
  name: string
  cb: (service: unknown) => void | Unsub
  release: Unsub | undefined
}

interface ActivePlugin {
  plugin: MumoPlugin
  unsubs: Unsub[]
  cleanup: (() => void) | undefined
  laneProviders: Array<() => StateLane[]>
  displayPanels: DisplayPanel[]
  commands: Command[]
  diagnostics: Diagnostic[]
  entityRenderers: EntityRenderer[]
  eventSchemaProviders: EventSchemaProvider[]
  toolPanels: ToolPanel[]
  selectionMenuItems: SelectionMenuItem[]
  annotationLabels: AnnotationLabel[]
  changeListeners: Array<() => void>
}

/** Store events that should wake plugins and refresh surfaces. */
const WAKE_EVENTS = [
  'annotations:changed', 'entities:changed', 'tiers:changed',
  'relation:add', 'relation:remove', 'reset',
  'suggestions:changed', 'participant:changed', 'artifacts:changed',
] as const

export class PluginHost {
  private store: AnnotationStore
  private timeApi: TimeApi
  private active = new Map<string, ActivePlugin>()
  private surfaceListeners: Array<() => void> = []
  private storeChangeListeners = new Map<string, Array<() => void>>()  // pluginId → cbs
  private configListeners = new Map<string, Array<() => void>>()       // pluginId → cbs
  private pendingConfigIds = new Set<string>()
  private documentListeners = new Map<string, Array<(doc: PMNode) => void>>()  // pluginId → cbs
  private pendingDocument: PMNode | null = null
  private services = new Map<string, { pluginId: string; service: unknown }>()
  private sections: AnnotationSection[] = []
  private serviceUses: ServiceUse[] = []
  private writeMode: () => WriteMode
  private transcript: TranscriptHost
  private media: MediaApi
  private pick: { pluginId: string; request: PickRequest } | null = null
  private showToolPanelListeners: Array<(key: string) => void> = []
  private reportError: (pluginId: string, what: string, error: unknown) => void
  private storeDirty = false
  private wakeQueued = false
  private surfaceEmitQueued = false
  private pluginsNeedNotice = false
  private notifyingPlugins = false
  private storeHandlers: Array<[string, (...args: never[]) => void]> = []

  /** Run a plugin-authored callback; a throw is contained to that one
   *  contribution (reported, `fallback` returned) instead of propagating
   *  into whatever app surface happened to invoke it. */
  private guard = <T>(pluginId: string, what: string, fn: () => T, fallback: T): T => {
    try {
      return fn()
    } catch (err) {
      this.reportError(pluginId, what, err)
      return fallback
    }
  }

  constructor(store: AnnotationStore, timeApi: TimeApi, options: PluginHostOptions = {}) {
    this.reportError = options.onPluginError
      ?? ((pluginId, what, err) => { console.error(`[plugin:${pluginId}] ${what} threw:`, err) })
    this.store = store
    this.timeApi = timeApi
    this.writeMode = options.writeMode ?? (() => ({ suggest: false }))
    this.transcript = options.transcript ?? NO_TRANSCRIPT
    this.media = options.media ?? NO_MEDIA
    const wake = () => { this.storeDirty = true; this.queueWake() }
    for (const ev of WAKE_EVENTS) {
      // TypedEmitter is typed per-event; the payloads are irrelevant here.
      ;(store as unknown as { on(e: string, cb: () => void): void }).on(ev, wake)
      this.storeHandlers.push([ev, wake])
    }
    // Config changes join the same microtask batch as store changes (not a
    // synchronous callback inside the store event — a plugin writing config
    // from its own onChange would otherwise re-enter the event emitter).
    const onConfig = (pluginId: string) => { this.pendingConfigIds.add(pluginId); wake() }
    store.on('plugin-data:changed', onConfig)
    this.storeHandlers.push(['plugin-data:changed', onConfig])
    // Transcript edits arrive per keystroke; listeners see the latest
    // document once per batch.
    const onDocument = (doc: PMNode) => { this.pendingDocument = doc; this.queueWake() }
    store.on('doc:change', onDocument)
    this.storeHandlers.push(['doc:change', onDocument])
  }

  /** Batch bursts of store events into one notification per microtask.
   *  Order per wake: config listeners (for plugins whose blob changed),
   *  then document listeners (if the transcript changed), then
   *  store-change listeners, then one surfaces refresh. */
  private queueWake(): void {
    if (this.wakeQueued) return
    this.wakeQueued = true
    queueMicrotask(() => {
      this.wakeQueued = false
      const configIds = [...this.pendingConfigIds]
      this.pendingConfigIds.clear()
      for (const id of configIds) {
        for (const cb of this.configListeners.get(id) ?? []) this.guard(id, 'config.onChange listener', cb, undefined)
      }
      const doc = this.pendingDocument
      this.pendingDocument = null
      if (doc !== null) {
        for (const [id, cbs] of this.documentListeners) {
          for (const cb of cbs) this.guard(id, 'onDocumentChange listener', () => { cb(doc) }, undefined)
        }
      }
      // A transcript edit alone wakes no store listener.
      const storeChanged = this.storeDirty
      this.storeDirty = false
      if (storeChanged) {
        for (const [id, cbs] of this.storeChangeListeners) {
          for (const cb of cbs) this.guard(id, 'onStoreChange listener', cb, undefined)
        }
      }
      this.emitSurfacesChanged()
    })
  }

  /** Coalesced like queueWake: a recompute that registers surfaces and sets
   *  diagnostics triggers ONE app re-render, not one per call. */
  private emitSurfacesChanged(): void {
    // A change a plugin makes to its own surfaces while being told about a
    // change is not news for the plugins — telling them again would never end.
    // (The app is redrawn right after the plugins are told, so nothing
    // more needs queueing.)
    if (this.notifyingPlugins) return
    this.pluginsNeedNotice = true
    if (this.surfaceEmitQueued) return
    this.surfaceEmitQueued = true
    queueMicrotask(() => {
      this.surfaceEmitQueued = false
      const tellPlugins = this.pluginsNeedNotice
      this.pluginsNeedNotice = false
      if (tellPlugins) {
        this.notifyingPlugins = true
        try {
          for (const [id, e] of this.active) {
            for (const cb of [...e.changeListeners]) this.guard(id, 'onChange listener', cb, undefined)
          }
        } finally { this.notifyingPlugins = false }
      }
      for (const cb of [...this.surfaceListeners]) cb()
    })
  }

  // ── lifecycle ──────────────────────────────────────────────────────────────

  use(plugin: MumoPlugin): void {
    if (this.active.has(plugin.id)) throw new Error(`plugin already active: ${plugin.id}`)
    const mismatch = apiVersionMismatch(plugin)
    if (mismatch) throw new Error(mismatch)
    const entry: ActivePlugin = {
      plugin, unsubs: [], cleanup: undefined,
      laneProviders: [], displayPanels: [],
      commands: [], diagnostics: [], entityRenderers: [], eventSchemaProviders: [],
      toolPanels: [], selectionMenuItems: [], annotationLabels: [], changeListeners: [],
    }
    this.active.set(plugin.id, entry)
    const ctx = this.buildContext(entry)
    try {
      const cleanup = plugin.activate(ctx)
      if (typeof cleanup === 'function') entry.cleanup = cleanup
    } catch (err) {
      // A plugin that can't even activate shouldn't leave half its surfaces
      // registered — tear it down fully and keep the app alive.
      this.reportError(plugin.id, 'activate', err)
      this.deactivate(plugin.id)
      return
    }
    this.emitSurfacesChanged()
  }

  deactivate(pluginId: string): void {
    const entry = this.active.get(pluginId)
    if (!entry) return
    if (this.pick?.pluginId === pluginId) { this.pick = null }
    if (entry.cleanup) this.guard(pluginId, 'cleanup', entry.cleanup, undefined)
    for (const u of entry.unsubs) u()
    this.active.delete(pluginId)
    this.storeChangeListeners.delete(pluginId)
    this.configListeners.delete(pluginId)
    this.documentListeners.delete(pluginId)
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

  /** The file sections the active plugins have described for their
   *  annotations: what to hand the serializer when saving or opening. */
  annotationSections(): AnnotationSection[] {
    return [...this.sections]
  }

  /** The plugins the document has data from that are not loaded here, or
   *  are loaded in an older version than the one that wrote it. */
  unmetPluginUses(): UnmetPluginUses {
    return unmetPluginUses(this.store, Object.fromEntries([...this.active].map(([id, entry]) => [id, entry.plugin.version ?? ''])))
  }

  // ── aggregated surfaces (consumed by the app UI) ───────────────────────────

  lanes(): StateLane[] {
    const out: StateLane[] = []
    for (const [id, e] of this.active) {
      for (const p of e.laneProviders) out.push(...this.guard(id, 'lane provider', p, []))
    }
    return out
  }

  /** Panels whose `when` (if any) currently holds — re-evaluated on every
   *  pull, so conditional presence is declarative plugin-side (register
   *  once, no unregister/re-register toggling). */
  private visiblePanels(pick: (e: ActivePlugin) => DisplayPanel[]): DisplayPanel[] {
    const out: DisplayPanel[] = []
    for (const [id, e] of this.active) {
      for (const p of pick(e)) {
        if (this.guard(id, `panel '${p.id}' when()`, () => p.when?.() ?? true, false)) out.push(p)
      }
    }
    return out
  }

  displayPanels(): DisplayPanel[] { return this.visiblePanels(e => e.displayPanels) }

  /** Plugin tabs for the tool panel, those whose `when` holds, in default
   *  order (the app applies the user's own ordering on top). */
  toolPanels(): HostedToolPanel[] {
    const out: HostedToolPanel[] = []
    for (const [pluginId, e] of this.active) {
      for (const panel of e.toolPanels) {
        if (!this.guard(pluginId, `tool panel '${panel.id}' when()`, () => panel.when?.() ?? true, false)) continue
        out.push({
          key: `${pluginId}:${panel.id}`, pluginId, title: panel.title, order: panel.order ?? 100,
          mount: (el) => this.guard(pluginId, `tool panel '${panel.id}' mount`, () => {
            const unmount = panel.mount(el)
            return () => { if (unmount) this.guard(pluginId, `tool panel '${panel.id}' unmount`, unmount, undefined) }
          }, () => {}),
        })
      }
    }
    return out.sort((a, b) => a.order - b.order)
  }

  /** Told when a plugin asks for one of its tabs to be opened. */
  onShowToolPanel(cb: (key: string) => void): Unsub {
    this.showToolPanelListeners.push(cb)
    return () => { remove(this.showToolPanelListeners, cb) }
  }

  // ── picks: one armed at a time ─────────────────────────────────────────────

  /** The pick a plugin is waiting on, if any — the app shows `prompt` and
   *  routes the user's next pointing gesture to `deliverPick`. */
  armedPick(): { pluginId: string; prompt: string; accepts(kind: TranscriptPick['kind']): boolean } | null {
    const armed = this.pick
    if (!armed) return null
    return {
      pluginId: armed.pluginId, prompt: armed.request.prompt,
      accepts: kind => armed.request.accepts?.includes(kind) ?? true,
    }
  }

  /** Hand the armed pick what the user pointed at. False when none is
   *  armed, or the armed one cannot use this kind of pick (the gesture then
   *  means what it normally means, and the pick stays armed). */
  deliverPick(pick: TranscriptPick): boolean {
    const armed = this.pick
    if (!armed) return false
    if (armed.request.accepts && !armed.request.accepts.includes(pick.kind)) return false
    this.pick = null
    this.guard(armed.pluginId, 'pick', () => { armed.request.onPick(pick) }, undefined)
    this.emitSurfacesChanged()
    return true
  }

  /** The user backed out (Escape). */
  cancelPick(): void {
    const armed = this.pick
    if (!armed) return
    this.pick = null
    this.guard(armed.pluginId, 'pick cancel', () => { armed.request.onCancel?.() }, undefined)
    this.emitSurfacesChanged()
  }

  /** Entries plugins add to the menu for a transcript selection. */
  selectionMenuItems(): SelectionMenuItem[] {
    const out: SelectionMenuItem[] = []
    for (const [pluginId, e] of this.active) {
      for (const item of e.selectionMenuItems) {
        out.push({ ...item, run: selection => this.guard(pluginId, `menu item '${item.id}'`, () => { item.run(selection) }, undefined) })
      }
    }
    return out
  }

  /** A plugin's name for an annotation of a type it owns, if any claims it. */
  annotationLabel(annotation: AnnotationJSON): string | null {
    for (const [pluginId, e] of this.active) {
      for (const describe of e.annotationLabels) {
        const label = this.guard(pluginId, 'annotation label', () => describe(annotation), null)
        if (label !== null) return label
      }
    }
    return null
  }

  commands(): Command[] {
    return [...this.active.values()].flatMap(e => e.commands)
  }

  /** Try every registered entity renderer, in registration order, until one
   *  claims the entity (returns true). Returns false if none did — callers
   *  fall back to a generic representation. */
  renderEntity(entity: EntityJSON, el: HTMLElement): boolean {
    for (const [id, e] of this.active) {
      for (const render of e.entityRenderers) {
        if (this.guard(id, 'entity renderer', () => render(entity, el), false)) return true
      }
    }
    return false
  }

  /** What event this annotation is, according to the first plugin that
   *  knows; null when none does. */
  eventSchemaFor(annotation: AnnotationJSON): EventSchema | null {
    for (const [id, e] of this.active) {
      for (const provide of e.eventSchemaProviders) {
        const schema = this.guard(id, 'event schema provider', () => provide(annotation), null)
        if (schema) return schema
      }
    }
    return null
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

  // ── services ───────────────────────────────────────────────────────────────

  /** Hand a use its service (if provided), keeping what it returns to undo. */
  private bindService(use: ServiceUse): void {
    const provided = this.services.get(use.name)
    if (!provided || use.release !== undefined) return
    const release = this.guard(use.pluginId, `service '${use.name}' use`, () => use.cb(provided.service), undefined)
    use.release = typeof release === 'function' ? release : () => {}
  }

  private releaseService(use: ServiceUse): void {
    const release = use.release
    use.release = undefined
    if (release) this.guard(use.pluginId, `service '${use.name}' release`, release, undefined)
  }

  // ── per-plugin context ─────────────────────────────────────────────────────

  private buildContext(entry: ActivePlugin): PluginContext {
    const { store } = this
    const pluginId = entry.plugin.id
    const track = (u: Unsub): Unsub => { entry.unsubs.push(u); return u }

    /** A panel whose render is crash-contained — registered once, so the
     *  wrapping cost is paid at registration, not per render call. */
    const guardedPanel = (panel: DisplayPanel): DisplayPanel => ({
      ...panel,
      render: (el, atSeconds) => this.guard(pluginId, `panel '${panel.id}' render`, () => panel.render(el, atSeconds), undefined),
    })

    const write = writeApiFor(store, this.writeMode, {
      removeMark: markId => { this.transcript.removeMark(markId) },
      // A rule that throws must not break every removal in the document.
      addOwnerRule: rule => track(store.addOwnerRule(annotation => this.guard(pluginId, 'owner rule', () => rule(annotation), null))),
      addReferenceRule: rule => track(store.addReferenceRule(annotation => this.guard(pluginId, 'reference rule', () => rule(annotation), null))),
    })
    /** Do a write and, in the same step, note in the document that this
     *  plugin wrote to it (see core's plugin-uses.ts). */
    const recording = <T,>(type: string | undefined, doWrite: () => T): T => {
      let result!: T
      store.transact(() => {
        result = doWrite()
        recordPluginUse(store, pluginId, entry.plugin.version ?? '', type)
      })
      return result
    }

    return {
      store: readOnlyStore(store),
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
      onChange: (cb) => {
        entry.changeListeners.push(cb)
        return track(() => { remove(entry.changeListeners, cb) })
      },
      onDocumentChange: (cb) => {
        const cbs = this.documentListeners.get(pluginId) ?? []
        cbs.push(cb)
        this.documentListeners.set(pluginId, cbs)
        return track(() => { remove(this.documentListeners.get(pluginId) ?? [], cb) })
      },
      write: {
        ...write,
        add: (type, anchors, features) => recording(type, () => write.add(type, anchors, features)),
        addRelation: (type, source, target) => { recording(type, () => { write.addRelation(type, source, target) }) },
        addEntity: (type, name, props) => recording(type, () => write.addEntity(type, name, props)),
      },
      files: {
        registerAnnotationSection: (section) => {
          this.sections.push(section)
          return track(() => { remove(this.sections, section) })
        },
      },
      services: {
        provide: (name, service) => {
          const provided = { pluginId, service }
          for (const use of this.serviceUses) if (use.name === name) this.releaseService(use)
          this.services.set(name, provided)
          for (const use of this.serviceUses) if (use.name === name) this.bindService(use)
          return track(() => {
            if (this.services.get(name) !== provided) return
            for (const use of this.serviceUses) if (use.name === name) this.releaseService(use)
            this.services.delete(name)
          })
        },
        use: <T,>(name: string, cb: (service: T) => void | Unsub) => {
          const use: ServiceUse = { pluginId, name, cb: cb as ServiceUse['cb'], release: undefined }
          this.serviceUses.push(use)
          this.bindService(use)
          return track(() => { this.releaseService(use); remove(this.serviceUses, use) })
        },
      },
      time: this.timeApi,
      media: {
        list: () => this.media.list(),
        onChange: cb => track(this.media.onChange(() => { this.guard(pluginId, 'media change listener', cb, undefined) })),
      },
      transcript: {
        ...this.transcript,
        requestPick: (request) => {
          const previous = this.pick
          const armed = { pluginId, request }
          this.pick = armed
          if (previous) this.guard(previous.pluginId, 'pick cancel', () => { previous.request.onCancel?.() }, undefined)
          this.emitSurfacesChanged()
          return track(() => {
            if (this.pick !== armed) return
            this.pick = null
            this.emitSurfacesChanged()
          })
        },
      },
      config: {
        get: <T,>() => store.getPluginData(pluginId) as T | undefined,
        set: <T,>(value: T) => { recording(undefined, () => { store.setPluginData(pluginId, value) }) },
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
          this.emitSurfacesChanged()
          return track(() => { remove(entry.laneProviders, p); this.emitSurfacesChanged() })
        },
        registerDisplayPanel: (panel) => {
          const wrapped = guardedPanel(panel)
          entry.displayPanels.push(wrapped)
          this.emitSurfacesChanged()
          return track(() => { remove(entry.displayPanels, wrapped); this.emitSurfacesChanged() })
        },
        registerEntityRenderer: (render) => {
          entry.entityRenderers.push(render)
          this.emitSurfacesChanged()
          return track(() => { remove(entry.entityRenderers, render); this.emitSurfacesChanged() })
        },
        registerEventSchemaProvider: (provide) => {
          entry.eventSchemaProviders.push(provide)
          return track(() => { remove(entry.eventSchemaProviders, provide) })
        },
        registerToolPanel: (panel) => {
          entry.toolPanels.push(panel)
          this.emitSurfacesChanged()
          return track(() => { remove(entry.toolPanels, panel); this.emitSurfacesChanged() })
        },
        showToolPanel: (panelId) => {
          for (const cb of this.showToolPanelListeners) cb(`${pluginId}:${panelId}`)
          this.emitSurfacesChanged()
        },
        registerSelectionMenuItem: (item) => {
          entry.selectionMenuItems.push(item)
          this.emitSurfacesChanged()
          return track(() => { remove(entry.selectionMenuItems, item); this.emitSurfacesChanged() })
        },
        registerAnnotationLabel: (describe) => {
          entry.annotationLabels.push(describe)
          this.emitSurfacesChanged()
          return track(() => { remove(entry.annotationLabels, describe); this.emitSurfacesChanged() })
        },
        lanes: () => this.lanes(),
        refresh: () => { this.emitSurfacesChanged() },
      },
      diagnostics: {
        set: (items) => { entry.diagnostics = items; this.emitSurfacesChanged() },
      },
      commands: {
        register: (cmd) => {
          // A command whose `enabled` throws is treated as unavailable; one
          // whose `checked` throws as off.
          const wrapped: Command = {
            ...cmd,
            run: () => this.guard(pluginId, `command '${cmd.id}'`, () => cmd.run(), undefined),
            ...(cmd.enabled ? { enabled: () => this.guard(pluginId, `command '${cmd.id}' enabled()`, () => cmd.enabled?.() ?? true, false) } : {}),
            ...(cmd.checked ? { checked: () => this.guard(pluginId, `command '${cmd.id}' checked()`, () => cmd.checked?.() ?? false, false) } : {}),
          }
          entry.commands.push(wrapped)
          this.emitSurfacesChanged()
          return track(() => { remove(entry.commands, wrapped); this.emitSurfacesChanged() })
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

/** Why this plugin cannot run against this app's plugin contract, or null. */
export function apiVersionMismatch(plugin: { id: string; apiVersion?: unknown }): string | null {
  if (plugin.apiVersion === PLUGIN_API_VERSION) return null
  if (typeof plugin.apiVersion !== 'number') {
    return `plugin '${plugin.id}' does not declare an apiVersion — add \`apiVersion: ${PLUGIN_API_VERSION}\` beside its id`
  }
  return `plugin '${plugin.id}' was written for plugin API version ${plugin.apiVersion}; this app provides version ${PLUGIN_API_VERSION}`
}
