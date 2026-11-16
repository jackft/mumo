// The mumo plugin contract (design: docs/design/symbolic-state.md §4) — the
// host↔plugin seam ONLY: lifecycle, context, and contributed UI surfaces
// (timeline lanes, inspector/display panels, entity renderers, diagnostics,
// commands). Term evaluation lives in @mumo/symbolic (EvalEnv et al.), not
// here — a plugin that never evaluates terms never sees them.
//
// Ground rules the host enforces by API shape:
//  · Plugins READ the document freely and WRITE only core-typed data
//    (annotations, relations, entities) plus their own pluginData blob.
//  · Derived state is never persisted — plugins recompute it from the
//    document, deterministically, so collaborators always agree.
//  · A document whose plugins are absent must open fully; everything a plugin
//    stores degrades to visible, editable plain annotations and strings.

import type { AnnotationStore, EntityJSON, ID } from '@mumo/core'

// ── Plugin shape ─────────────────────────────────────────────────────────────

export interface MumoPlugin {
  /** Unique id; also the plugin's key in the document's pluginData map. */
  id: string
  /** Human-readable name for the plugins UI. */
  name?: string
  /** Called when the plugin is activated for a document. Register surfaces
   *  via ctx; return a cleanup function (or use the Unsubs you collected). */
  activate(ctx: PluginContext): void | (() => void)
}

export type Unsub = () => void

// ── Context handed to activate() ────────────────────────────────────────────

export interface PluginContext {
  /** The document store: full read access; writes are core-typed only. */
  store: AnnotationStore
  /** Batched post-transaction change notification (any collection —
   *  INCLUDING this plugin's own config blob, so a plugin recomputing
   *  everything on any change needs only this one subscription;
   *  `config.onChange` exists for reacting to config changes ONLY). */
  onStoreChange(cb: () => void): Unsub
  /** Playhead / media time. */
  time: TimeApi
  /** This plugin's config blob (its pluginData key), typed by the caller. */
  config: ConfigApi
  /** UI surfaces. All return an Unsub; surfaces vanish on deactivate. */
  ui: UiApi
  /** Replace this plugin's diagnostics list (shown in the diagnostics strip). */
  diagnostics: { set(items: Diagnostic[]): void }
  /** Commands (hotkey-bindable actions, e.g. event stamping). */
  commands: { register(cmd: Command): Unsub }
}

export interface TimeApi {
  now(): number
  /** Media/document duration, when known. */
  duration?(): number
  onDurationChange?(cb: (seconds: number) => void): Unsub
  seek(seconds: number): void
  onTick(cb: (seconds: number) => void): Unsub
}

export interface ConfigApi {
  get<T>(): T | undefined
  /** One transaction; collaborators see the whole new blob atomically. */
  set<T>(value: T): void
  onChange(cb: () => void): Unsub
}

// ── Surfaces ────────────────────────────────────────────────────────────────

/** A contiguous step-function segment on a state lane. */
export interface StateSegment {
  start: number
  end: number
  label: string
  color?: number
  /** Annotation id of the event that produced this segment (provenance). */
  causeAnnId?: ID
  /** The raw (pre-display-stringified) value this segment holds, when the
   *  producer has one — `label` renders entity ids as names and lists as
   *  joined strings for humans, which loses structure a calculus term needs
   *  back (e.g. `nth`/`last` over an actual list). Optional: a lane built by
   *  hand, or one that never needs calculus access, can omit it and `label`
   *  stays the only source of truth for display. */
  value?: unknown
}

export interface StateLane {
  id: string
  label: string
  segments: StateSegment[]
}

export interface InspectorPanel {
  id: string
  title: string
  /** Render current content for the playhead time; host decides framework.
   *  v1 contract is plain DOM: write into `el`. */
  render(el: HTMLElement, atSeconds: number): void
  /** Declarative presence: the panel is shown only while this returns true
   *  (re-evaluated on every surfaces refresh). Lets a plugin register its
   *  panels ONCE in activate() — "exists only while the config defines
   *  machines" is a `when`, not hand-rolled register/unregister toggling.
   *  Omitted = always present. */
  when?(): boolean
}

export interface Command {
  id: string
  title: string
  /** Suggested default hotkey (user-remappable by the host). */
  hotkey?: string
  run(): void
}

export interface Diagnostic {
  severity: 'error' | 'warning' | 'info'
  message: string
  /** Jump target: a time and/or an annotation. */
  atSeconds?: number
  annId?: ID
  /** Optional path into this plugin's collaborative config. Generic hosts may
   * focus a contributed authoring control with a matching data-config-path. */
  configPath?: string[]
}

export interface UiApi {
  /** Contribute timeline lanes; called again whenever the provider signals
   *  change (host re-pulls on store/config changes). */
  registerLaneProvider(provide: () => StateLane[]): Unsub
  /** A playhead-synced inspector panel, shown in the tool panel's State tab —
   *  for managing/inspecting state (values, transition log, diagnostics). */
  registerInspectorPanel(panel: InspectorPanel): Unsub
  /** A playhead-synced display panel, shown as its own tile next to the video
   *  — for WATCHING state (a diagram, a derived view), the way you'd watch a
   *  second camera monitor. Same contract as an inspector panel; different
   *  surface. A plugin registers whichever (or both) fit what it's showing. */
  registerDisplayPanel(panel: InspectorPanel): Unsub
  /** Renderer for an entity wherever it's visualized inline (e.g. the
   *  transcript's entity-viz badges). Write into `el` and return true if
   *  this entity is one the plugin knows how to draw (a keypad button, a
   *  tracked object icon, ...); return false/leave `el` empty to decline, so
   *  the host can fall back to a generic text badge. Tried in registration
   *  order; the first renderer to return true wins. */
  registerEntityRenderer(render: (entity: EntityJSON, el: HTMLElement) => boolean): Unsub
  /** Tell the host this plugin's contributed surfaces changed OUTSIDE a
   *  store/config event — e.g. async work (a fetch, a worker) finished and
   *  the lanes a registered provider returns are now different. Store and
   *  config changes already refresh surfaces automatically; this is only
   *  for changes the host can't see coming. */
  refresh(): void
}
