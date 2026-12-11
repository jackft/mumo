// The mumo plugin contract (design: docs/design/symbolic-state.md §4) — the
// host↔plugin seam ONLY: lifecycle, context, and contributed UI surfaces
// (timeline lanes, inspector/display panels, entity renderers, diagnostics,
// commands). Term evaluation lives in @mumo/symbolic-parser (EvalEnv et al.), not
// here — a plugin that never evaluates terms never sees them.
//
// Ground rules:
//  · Plugins READ the document freely (`ctx.store`, which has no way to
//    change it) and WRITE only core-typed data (annotations, relations,
//    entities) through `ctx.write`, plus their own blob through
//    `ctx.config`. Going through `ctx.write` is what keeps a plugin's
//    changes inside change tracking, ownership and undo. Plugins are still
//    full-trust code — this guards against mistakes, it is not a sandbox.
//  · Derived state is never persisted — plugins recompute it from the
//    document, deterministically, so collaborators always agree.
//  · A document whose plugins are absent must open fully; everything a plugin
//    stores degrades to visible, editable plain annotations and strings.

import type { AnchorJSON, AnnotationFeatures, AnnotationJSON, AnnotationSection, EntityJSON, EntityPatch, EventSchema, ID, PMNode, StoreReader } from '@mumo/core'

// ── Plugin shape ─────────────────────────────────────────────────────────────

/** The version of this contract. Bumped whenever a change here can break
 *  a plugin written against the previous one (a member removed or given a
 *  different meaning); additions do not bump it. A plugin declares the
 *  version it was written for, and the host refuses any other — so an old
 *  plugin fails at load with a message, not later in some callback. */
export const PLUGIN_API_VERSION = 1

export interface MumoPlugin {
  /** Unique id; also the plugin's key in the document's pluginData map. */
  id: string
  /** The PLUGIN_API_VERSION this plugin was written for. */
  apiVersion: number
  /** Human-readable name for the plugins UI. */
  name?: string
  /** This plugin's own version, as dotted numbers ("1.2.0"). A document
   *  the plugin writes to records it, so that opening the document without
   *  the plugin — or with an older one — says so instead of failing
   *  silently. Raise it whenever older code would misread your data. */
  version?: string
  /** Called when the plugin is activated for a document. Register surfaces
   *  via ctx; return a cleanup function (or use the Unsubs you collected). */
  activate(ctx: PluginContext): void | (() => void)
}

export type Unsub = () => void

// ── Context handed to activate() ────────────────────────────────────────────

export interface PluginContext {
  /** The document, read-only: every query the store has, and its events.
   *  To change the document use `write` (and `config` for your own data). */
  store: StoreReader
  /** Batched post-transaction change notification (any collection —
   *  INCLUDING this plugin's own config blob, so a plugin recomputing
   *  everything on any change needs only this one subscription;
   *  `config.onChange` exists for reacting to config changes ONLY). */
  onStoreChange(cb: () => void): Unsub
  /** The transcript itself changed (text, utterance order, marks) — which
   *  no store collection records. Batched like onStoreChange; `doc` is the
   *  latest document. Surfaces refresh afterwards. */
  onDocumentChange(cb: (doc: PMNode) => void): Unsub
  /** Something a plugin can read has changed — the store, the transcript,
   *  or what other plugins show (their lanes) — delivered ONCE per batch of
   *  changes, after `onStoreChange` and `onDocumentChange`. The one
   *  subscription for a plugin that recomputes everything it shows.
   *  Updating your own surfaces from here (`ui.refresh`, `diagnostics.set`)
   *  is safe: it does not notify plugins again. */
  onChange(cb: () => void): Unsub
  /** Every change a plugin makes to the document. While the document is
   *  in suggest mode (change tracking) these become pending suggestions
   *  for review instead of edits. */
  write: WriteApi
  /** How this plugin's annotations are written in the document file. */
  files: FilesApi
  /** Services plugins offer one another, by name. */
  services: ServicesApi
  /** Playhead / media time. */
  time: TimeApi
  /** The media files linked to the document. */
  media: MediaApi
  /** The transcript: read it, ask the user to point at part of it, and
   *  mark spans of it. */
  transcript: TranscriptApi
  /** This plugin's config blob (its pluginData key), typed by the caller. */
  config: ConfigApi
  /** UI surfaces. All return an Unsub; surfaces vanish on deactivate. */
  ui: UiApi
  /** Replace this plugin's diagnostics list (shown in the diagnostics strip). */
  diagnostics: { set(items: Diagnostic[]): void }
  /** Commands (hotkey-bindable actions, e.g. event stamping). */
  commands: { register(cmd: Command): Unsub }
}

export interface WriteApi {
  /** Add an annotation (or suggest adding it). Returns its id either way.
   *  On a tier, the tier's rules hold: annotations do not overlap (an instant
   *  counts — not inside a span, not two at one time) and a child stays
   *  inside its parent. A span is fitted into the room there is; with no
   *  place for it, this throws a ConstraintError. A suggested one that has
   *  no place when accepted is not added. */
  add(type: string, anchors: AnchorJSON[], features?: AnnotationFeatures): ID
  /** Patch an annotation; `undefined` feature values clear them. */
  update(id: ID, patch: { features?: Record<string, unknown>; anchors?: AnchorJSON[] }): void
  /** Remove an annotation with everything that belongs to it (see
   *  `registerOwner`), and take out the transcript marks that leaves
   *  unused. While suggesting it is ONE suggested removal; what belongs to
   *  it goes when a reviewer accepts. */
  remove(id: ID): void
  /** Relate two annotations or entities (or suggest it). Either end may
   *  itself still be a suggestion. The same edge is never added twice. */
  addRelation(type: string, source: ID, target: ID): void
  /** Remove a relation (or suggest removing it). */
  removeRelation(relationId: ID): void
  /** Add an entity (or suggest adding it). Returns its id either way. */
  addEntity(type: string, name: string, props?: Record<string, unknown>): ID
  /** Patch an entity: each field given replaces that field whole. */
  updateEntity(id: ID, patch: EntityPatch): void
  /** Remove an entity (or suggest removing it). */
  removeEntity(id: ID): void
  /** Make several writes one step: one undo, one change notification. */
  transact(writes: () => void): void
  /** Whether writes are currently suggestions (change tracking is on):
   *  for a plugin that words its interface differently while suggesting. */
  suggesting(): boolean
  /** Say that an annotation of yours BELONGS TO another and cannot exist
   *  without it — e.g. "a grounding act belongs to its proposition".
   *  Return the owner's id, or null. From this one statement the document
   *  keeps itself consistent, whoever makes the change:
   *   - removing the owner removes what belongs to it, in one undo step;
   *   - accepting a suggested annotation whose owner is still only
   *     suggested accepts the owner first;
   *   - rejecting a suggested owner rejects what belongs to it.
   *  The annotation may be live or only suggested: read what you are
   *  given, not the store. Ownership chains. */
  registerOwner(rule: (annotation: AnnotationJSON) => ID | null): Unsub
  /** Say that an annotation of yours REFERS TO others without belonging to
   *  them — e.g. "a grounding act refers to the textlet it was said at".
   *  Return the ids it holds in its features (relations and pattern slots
   *  are known already), or none. From this:
   *   - what is referred to counts as in use: a textlet made for a link
   *     stays while something refers to it and goes when nothing does, and
   *     its menu lists what refers to it;
   *   - accepting a suggested annotation that refers to a still-suggested
   *     one accepts that one first.
   *  As with `registerOwner`, read what you are given, not the store. */
  registerReference(rule: (annotation: AnnotationJSON) => readonly ID[]): Unsub
}

// ── Files ───────────────────────────────────────────────────────────────────

export interface FilesApi {
  /** Give your annotations elements of their own in the saved document
   *  instead of the generic annotation-with-features form — worth it when
   *  the file should be readable by people or by other programs. The
   *  section is a description (see AnnotationSection); the app writes and
   *  reads it. Without the plugin the file is still written whole, in the
   *  generic form. */
  registerAnnotationSection(section: AnnotationSection): Unsub
}

// ── Transcript ──────────────────────────────────────────────────────────────

/** What the user pointed at while a pick was armed. Positions (`from`,
 *  `to`) are document positions in `transcript.doc()`. */
export type TranscriptPick =
  /** A drag-selected span of text. */
  | { kind: 'text'; from: number; to: number; utteranceId: ID | null }
  /** A click on an existing marked span (a textlet). */
  | { kind: 'mark'; markId: ID; utteranceId: ID | null }
  /** A click on one word. */
  | { kind: 'token'; tokenId: ID; utteranceId: ID; from: number; to: number }
  /** A click on an utterance's line number: the whole utterance. */
  | { kind: 'utterance'; utteranceId: ID; from: number; to: number }
  /** Existing annotations: bars clicked or drag-selected on the timeline. */
  | { kind: 'annotations'; ids: ID[] }
  /** A region of an artifact (an image, a document page): one clicked, or
   *  one just drawn — it is an annotation either way. */
  | { kind: 'artifact'; annotationId: ID }

export interface PickRequest {
  /** Shown to the user while armed, e.g. "supporting evidence for p1". */
  prompt: string
  /** The kinds of pick this request can use (default: all). Pointing at
   *  anything else leaves the pick armed and does what it normally does. */
  accepts?: readonly TranscriptPick['kind'][]
  /** Called once with what the user pointed at; the pick is then disarmed.
   *  Arm again for another. */
  onPick(pick: TranscriptPick): void
  /** Called when the pick ends without a result: the user pressed Escape,
   *  or another pick replaced it. Not called after onPick or after the
   *  Unsub returned by requestPick. */
  onCancel?(): void
}

/** An entry in the menu shown for a transcript selection. */
export interface SelectionMenuItem {
  id: string
  title: string
  /** Run with the selected range (document positions, like a text pick).
   *  Nothing has been written: `transcript.linkTextlet(from, to)` gives the
   *  textlet to link to it. */
  run(selection: { from: number; to: number; utteranceId: ID | null }): void
}

export interface TranscriptApi {
  /** The current transcript document, or null before the editor is up. */
  doc(): PMNode | null
  /** Arm a one-shot pick: the next thing the user points at — text, a
   *  word, an utterance, timeline bars, an artifact region — goes to
   *  `onPick` instead of doing what it normally does. One pick is armed at
   *  a time across all plugins; arming replaces any other. The returned
   *  Unsub disarms it silently. */
  requestPick(request: PickRequest): Unsub
  /** The textlet a link to this stretch of text goes through — what to
   *  point a relation at when linking something to transcript text. It is
   *  the textlet that already marks exactly that text, or a new one made for
   *  the link (suggested, while suggesting), which goes again with its last
   *  link unless the user has given it something of its own. One stretch of
   *  text is then one textlet, whatever links to it. Null when the range
   *  holds no words. */
  linkTextlet(from: number, to: number): ID | null
  /** The same for a span that is already marked: the textlet on the mark,
   *  or a new one made for the link. */
  linkTextletOnMark(markId: ID): ID | null
  /** The words a text anchor covers — a mark, a word range, a token or a
   *  whole utterance — and the utterance they are in. Null for any other
   *  anchor, or one that no longer resolves. */
  textAt(anchor: AnchorJSON): { utteranceId: ID; text: string } | null
  /** The participant label of an utterance. */
  speakerOf(utteranceId: ID): string | null
  /** Bring an annotation into view: seek to its time, scroll to its span,
   *  open its artifact. `atSeconds` overrides the annotation's own time. */
  reveal(target: { annotationId?: ID; markId?: ID; atSeconds?: number }): void
  /** Highlight a marked span (null clears) — for hover feedback. */
  highlightMark(markId: ID | null): void
}

export interface ServicesApi {
  /** Offer a service to other plugins. One provider per name (a second
   *  `provide` replaces the first); withdrawn on deactivate. */
  provide(name: string, service: unknown): Unsub
  /** Use another plugin's service. `cb` runs now if the service is provided
   *  and again whenever it (re)appears, so activation order does not matter.
   *  Whatever `cb` returns is called when the service is withdrawn or this
   *  plugin deactivates — the place to undo what was done with it. */
  use<T>(name: string, cb: (service: T) => void | Unsub): Unsub
}

export interface TimeApi {
  now(): number
  /** Media/document duration, when known. */
  duration?(): number
  onDurationChange?(cb: (seconds: number) => void): Unsub
  seek(seconds: number): void
  onTick(cb: (seconds: number) => void): Unsub
}

/** A media file linked to the document and loaded in the player. */
export interface LinkedMedia {
  /** What identifies the file in the document: its path, else its name.
   *  The same key a `video-region` anchor names its video by. */
  key: string
  /** The file's name, without folders. */
  name: string
  kind: 'video' | 'audio'
  /** Where the file's own time 0 falls on the document's timeline. */
  offsetSeconds: number
  /** The file's size in bytes. */
  byteLength(): Promise<number>
  /** Bytes `start` (inclusive) to `end` (exclusive) of the file — for
   *  reading what the player does not show (a telemetry track, metadata)
   *  without loading a multi-gigabyte recording into memory. */
  bytes(start: number, end: number): Promise<ArrayBuffer>
}

export interface MediaApi {
  /** The loaded media, the primary one first. */
  list(): LinkedMedia[]
  /** A file was linked, removed, or moved on the timeline. */
  onChange(cb: () => void): Unsub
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

export interface DisplayPanel {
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
  /** Where the panel is shown. `'artifacts'` (the default): in the media
   *  pane's Artifacts tab, beside the task's documents. `'media'`: as a
   *  tile beside the videos, like one more camera — for what is watched
   *  WITH the video (a map of where the camera is). With no video loaded
   *  it falls back to the Artifacts tab. */
  placement?: 'artifacts' | 'media'
  /** The panel handles the pointer and the wheel itself (a map that pans
   *  and zooms), and fills its tile. Without it a `'media'` tile is given
   *  the app's own ctrl+scroll zoom and scroll panning. */
  interactive?: boolean
}

/** A tab of its own in the tool panel, beside Patterns, Textlets, etc. */
export interface ToolPanel {
  id: string
  title: string
  /** Where the tab sits by default: lower is further left. Built-in tabs
   *  use 0–99; plugin tabs default to 100. The user can drag tabs into any
   *  order, and that choice then wins. */
  order?: number
  /** Whether the tab is offered right now (default: always). Re-read on
   *  every store change and `ui.refresh()`. */
  when?(): boolean
  /** Build the panel into `el`, a box the height of the tab that scrolls
   *  when its content is taller. Called when the tab is opened; whatever it
   *  returns is called when the tab is closed or the plugin deactivates. */
  mount(el: HTMLElement): void | Unsub
}

/** The app menus a command can be listed in. `debug` is the Debug menu,
 *  which exists in development builds only. */
export type CommandMenu = 'file' | 'edit' | 'selection' | 'view' | 'tier' | 'type' | 'debug'

export interface Command {
  id: string
  title: string
  /** Suggested default hotkey (user-remappable by the host). */
  hotkey?: string
  /** List the command in this app menu, after the app's own entries.
   *  Without it the command is reachable by its hotkey only. */
  menu?: CommandMenu
  /** Whether the command can run now (default: always). While false it is
   *  greyed in its menu and its hotkey does nothing. */
  enabled?(): boolean
  /** For a command that switches something on and off: whether it is on.
   *  Its menu entry then shows a tick. */
  checked?(): boolean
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
  /** A playhead-synced display panel, shown in the media pane's Artifacts
   *  tab — for WATCHING state (a diagram, a reconstructed device), beside
   *  the task's artifact documents — or, with `placement: 'media'`, as a
   *  tile beside the videos. The app redraws it as the playhead moves. For a panel in the tool panel, see `registerToolPanel` (and
   *  `playheadToolPanel` for one that just redraws with the playhead). */
  registerDisplayPanel(panel: DisplayPanel): Unsub
  /** Renderer for an entity wherever it's visualized inline (e.g. the
   *  transcript's entity-viz badges). Write into `el` and return true if
   *  this entity is one the plugin knows how to draw (a tracked
   *  object icon, ...); return false/leave `el` empty to decline, so
   *  the host can fall back to a generic text badge. Tried in registration
   *  order; the first renderer to return true wins. */
  registerEntityRenderer(render: (entity: EntityJSON, el: HTMLElement) => boolean): Unsub
  /** Say what events mean: given an annotation, the schema of the event it
   *  is (its predicate, the entity arguments and literal values it is
   *  expected to carry), or null when this plugin has nothing to say about
   *  it. The event dialog asks; the first provider to answer wins. */
  registerEventSchemaProvider(provide: (annotation: AnnotationJSON) => EventSchema | null): Unsub
  /** A tab of its own in the tool panel. */
  registerToolPanel(panel: ToolPanel): Unsub
  /** Open one of this plugin's tool-panel tabs. */
  showToolPanel(panelId: string): void
  /** An entry in the menu shown for a transcript selection. */
  registerSelectionMenuItem(item: SelectionMenuItem): Unsub
  /** Name an annotation of a type this plugin owns, for wherever the app
   *  lists annotations it does not itself understand — the Suggestions
   *  panel above all (e.g. "proposition p1", "Ana acknowledges p1").
   *  Return null for annotations that are not this plugin's. */
  registerAnnotationLabel(describe: (annotation: AnnotationJSON) => string | null): Unsub
  /** Every active plugin's state lanes, as the timeline shows them (see
   *  `stateAtFromLanes` for reading a lane's value at a time). `onChange`
   *  says when to read them again. */
  lanes(): StateLane[]
  /** Tell the host this plugin's contributed surfaces changed OUTSIDE a
   *  store/config event — e.g. async work (a fetch, a worker) finished and
   *  the lanes a registered provider returns are now different. Store and
   *  config changes already refresh surfaces automatically; this is only
   *  for changes the host can't see coming. */
  refresh(): void
}

// ── Helpers over the contract's own types ───────────────────────────────────

/** A tool-panel tab that simply shows "how things stand at the playhead":
 *  give it a `render(el, atSeconds)` and it is redrawn when the tab opens,
 *  as the playhead moves, and when anything it could show changes. The simplest way
 *  to get a tab:
 *
 *      ctx.ui.registerToolPanel(playheadToolPanel(ctx, {
 *        id: 'counts', title: 'Counts',
 *        render(el, atSeconds) { el.textContent = `at ${atSeconds}s: …` },
 *      }))
 */
export function playheadToolPanel(
  ctx: Pick<PluginContext, 'time' | 'onChange'>,
  panel: Omit<ToolPanel, 'mount'> & { render(el: HTMLElement, atSeconds: number): void },
): ToolPanel {
  return {
    ...panel,
    mount(el) {
      let drawnAt = Number.NaN
      const draw = (): void => { drawnAt = ctx.time.now(); panel.render(el, drawnAt) }
      // A tick does not always mean the playhead moved (a seek to where it
      // already is); redrawing then would only disturb the panel.
      const offTick = ctx.time.onTick((seconds) => { if (seconds !== drawnAt) draw() })
      const offChange = ctx.onChange(draw)
      draw()
      return () => { offTick(); offChange() }
    },
  }
}

/** The step-function lookup behind `state "machine.var"` (evaluator's `state`
 *  builtin): the value in force at `atSeconds` is the last segment whose
 *  `start` is `<= atSeconds`. Reads `segment.value` (the raw value lane
 *  producers attach) rather than `label` — `label` is already
 *  display-stringified (entity ids -> names, lists -> joined text), which
 *  would silently break `nth`/`last` over a real list. Falls back to `label`
 *  for a lane that never populated `value` (e.g. one built by hand). */
function segmentValueAt(segments: StateSegment[], atSeconds: number): unknown {
  let v: unknown = segments[0] ? (segments[0].value ?? segments[0].label) : undefined
  for (const s of segments) {
    if (s.start <= atSeconds) v = s.value ?? s.label
    else break
  }
  return v
}

/** Builds the `stateAt` an EvalEnv needs for time-indexed terms, from a
 *  document's actual computed lanes — not a hand-rolled history. */
export function stateAtFromLanes(lanes: StateLane[]): (laneId: string, atSeconds: number) => unknown {
  const byId = new Map(lanes.map(l => [l.id, l]))
  return (laneId, atSeconds) => {
    const lane = byId.get(laneId)
    return lane ? segmentValueAt(lane.segments, atSeconds) : undefined
  }
}
