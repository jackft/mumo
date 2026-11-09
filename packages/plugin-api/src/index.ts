// The mumo plugin contract (design: docs/design/symbolic-state.md §4).
//
// A plugin is user-level code that interprets the symbolic layer — entities
// (the document's symbol table), relations/events (predications), and terms
// (expressions) — and contributes derived views: timeline lanes, inspector
// panels, transcript glosses, gutter chips, diagnostics, commands.
//
// Ground rules the host enforces by API shape:
//  · Plugins READ the document freely and WRITE only core-typed data
//    (annotations, relations, entities) plus their own pluginData blob.
//  · Derived state is never persisted — plugins recompute it from the
//    document, deterministically, so collaborators always agree.
//  · A document whose plugins are absent must open fully; everything a plugin
//    stores degrades to visible, editable plain annotations and strings.

import type { AnnotationStore, ID, TermJSON } from '@mumo/core'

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
  /** Batched post-transaction change notification (any collection). */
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
}

export interface StateLane {
  id: string
  label: string
  segments: StateSegment[]
}

/** A chip rendered under an utterance (the gloss line). */
export interface GlossChip {
  text: string
  title?: string
  kind?: 'event' | 'assert' | 'diag'
}

/** A chip rendered in an utterance's gutter (e.g. common-ground diffs). */
export interface GutterChip {
  text: string
  title?: string
  color?: number
}

export interface InspectorPanel {
  id: string
  title: string
  /** Render current content for the playhead time; host decides framework.
   *  v1 contract is plain DOM: write into `el`. */
  render(el: HTMLElement, atSeconds: number): void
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
}

export interface UiApi {
  /** Contribute timeline lanes; called again whenever the provider signals
   *  change (host re-pulls on store/config changes). */
  registerLaneProvider(provide: () => StateLane[]): Unsub
  /** Per-utterance gloss chips (under the text). */
  registerGlossProvider(provide: (uttId: ID) => GlossChip[]): Unsub
  /** Per-utterance gutter chips. */
  registerGutterProvider(provide: (uttId: ID) => GutterChip[]): Unsub
  /** A playhead-synced inspector panel. */
  registerInspectorPanel(panel: InspectorPanel): Unsub
  /** Renderer for terms wherever they appear (hover cards, chips, tables). */
  registerTermRenderer(render: (term: TermJSON, el: HTMLElement) => void): Unsub
}

// ── Evaluator contract (implemented by @mumo/symbolic; consumed by plugins) ─

/** Compiles machine definitions / terms and evaluates them. Core knows
 *  nothing of this; it is the seam between stored terms and running state. */
export interface RuleEvaluator {
  compileMachine(source: string, env: EvalEnv): CompiledMachine | Diagnostic[]
  evalTerm(term: TermJSON, env: EvalEnv): unknown
}

export interface EvalEnv {
  /** The document symbol table: entity name → entity id (constants). */
  entityIdByName: Map<string, ID>
  /** Entity props by id (record fields in expressions, e.g. b.digit). */
  propsById: Map<ID, Record<string, unknown>>
}

export interface CompiledMachine {
  vars: string[]
  /** Each variable's value before any event has been folded in. */
  initial: Record<string, unknown>
  step(state: Record<string, unknown>, event: { name: string; args: Record<string, unknown>; t: number; annId: ID }):
    { state: Record<string, unknown>; diagnostics: Diagnostic[] }
  /** Delayed ("debounce"/timeout) transitions — the half of a machine's
   *  behavior `step` can't express, since `step` only ever reacts to an
   *  actual event. The fold loop calls `apply` for a rule once it has
   *  established (from the gap to the next real event, or to the end of the
   *  document) that `delaySeconds` of real time have passed with nothing
   *  else happening. No wall clock: entirely a function of the event list,
   *  so still deterministic. */
  afterRules?: Array<{
    delaySeconds: number
    apply(state: Record<string, unknown>): { fires: boolean; state: Record<string, unknown>; diagnostics: Diagnostic[] }
  }>
}
