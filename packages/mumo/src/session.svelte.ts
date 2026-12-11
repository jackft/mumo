// The editing session: one open document and everything that is shared
// about it.
//
// A Session holds the document's data (the Yjs document, the annotation,
// token and track stores), the services every feature needs (the platform,
// the desktop bridge, the clock) and the state more than one feature reads
// or writes: the transcript and its editor, the timeline, what is selected,
// where the playhead is. App.svelte creates one and hands it to each
// feature's controller, so a controller's own dependency list only names
// what is particular to that feature.
//
// It deliberately holds no feature controllers: those are passed to each
// other explicitly, which keeps who-depends-on-whom visible.

import * as Y from 'yjs'
import type { Node } from 'prosemirror-model'
import { createContext } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'
import { AnnotationStore, TokenStore, TrackSetStore, TimeKeeper, createEmptyDoc, schema } from '@mumo/core'
import type {
  Annotation, Bookmark, ControlledVocabulary, DocumentJSON, LinguisticType, ParticipantJSON, Pattern, PatternSchema, SymbolDef, TierDef,
} from '@mumo/core'
import { initYXmlFragment } from '@mumo/editor'
import type { TranscriptEditor } from '@mumo/editor'
import type { Timeline, SignalChannel } from '@mumo/timeline'
import type { VadSegment } from '@mumo/media-player'
import type { PluginHost } from '@mumo/plugin-host'
import { desktopApi } from './desktopApi.js'
import { PluginClock, PluginMedia } from './plugins/pluginHost.svelte.js'
import { docToTimeline } from './timeline/docToTimeline.js'
import type { EmbedConfig } from './embed.js'
import type { SlotFillMode } from './annotation/patternTypes.js'
import type { PlatformIO } from './platform.js'
import { ViewState } from './view.svelte.js'

/** What the page hosting the app gives it (both can change while it runs). */
export interface SessionHost {
  readonly platform: PlatformIO
  readonly embedConfig: EmbedConfig | undefined
}

type TimeRange = { start: number; end: number }

export class Session {
  readonly #host: SessionHost

  // ── Services ──────────────────────────────────────────────────────────
  /** File and system access for where the app is running (browser, desktop, embed). */
  get platform(): PlatformIO { return this.#host.platform }
  /** How the hosting page configured the app, if it did. */
  get embedConfig(): EmbedConfig | undefined { return this.#host.embedConfig }
  /** The desktop shell's bridge; null in a browser. */
  readonly desktop = desktopApi()
  /** Media time, and which utterances are active at it. */
  readonly timeKeeper = new TimeKeeper()
  /** What plugins talk to. */
  readonly pluginHost: PluginHost
  /** Media time as plugins see it. */
  readonly pluginClock = new PluginClock()
  /** The linked media as plugins see them. */
  readonly pluginMedia = new PluginMedia()

  // ── The document's data ───────────────────────────────────────────────
  /** The shared document: the stores' collections and the transcript live in it. */
  readonly ydoc = new Y.Doc()
  /** The transcript inside the shared document. */
  readonly yXmlFragment = this.ydoc.getXmlFragment('prosemirror')
  readonly store = new AnnotationStore(this.ydoc)
  readonly trackStore = new TrackSetStore(this.ydoc)
  readonly tokenStore = new TokenStore()
  /** Images in the document: id → URL to show it with. */
  readonly imageRegistry = new SvelteMap<string, string>()
  /** Files attached to the document as task artifacts, by id. */
  readonly artifactRegistry = new Map<string, { filename: string; data: Uint8Array }>()
  /** The transcript the app started with. */
  readonly initialDoc: Node

  // ── The transcript and the timeline ───────────────────────────────────
  /** The transcript as of the editor's last change. */
  currentDoc: Node
  /** The transcript editor, once it has mounted. */
  editor: ReturnType<typeof TranscriptEditor> | undefined
  /** The timeline, once it has mounted. */
  timeline = $state<ReturnType<typeof Timeline> | undefined>(undefined)
  /** The transcript the timeline's bars were last built from. */
  timelineDoc = $state<Node>(undefined as unknown as Node)
  /** The timeline's lanes and bars. */
  timelineData = $state<ReturnType<typeof docToTimeline>>(undefined as unknown as ReturnType<typeof docToTimeline>)
  /** A bar is being dragged: timeline rebuilds wait until it is dropped. */
  isDragging = false
  /** The app has finished starting (the embedding page is told of changes from then on). */
  loaded = false
  transcriptFont = $state(this.store.getTranscriptFont())
  documentLanguage = $state<string>(typeof navigator !== 'undefined' ? navigator.language : 'und')

  // ── Reactive mirror of the annotation store ───────────────────────────
  tiers = $state<TierDef[]>([])
  annotations = $state<Annotation[]>([])
  vocabs = $state<ControlledVocabulary[]>([])
  lingTypes = $state<LinguisticType[]>([])
  patternSchemas = $state<PatternSchema[]>([])
  patterns = $state<Pattern[]>([])
  bookmarks = $state<Bookmark[]>([])
  participants = $state<ParticipantJSON[]>([])

  /** The symbols defined for this document's symbolic tiers. */
  symbolDefs = $state<SymbolDef[]>([])
  /** Utterances whose gap to the next one is not a valid duration. */
  invalidGapIds = new Set<string>()
  /** The gutter beside the transcript, once it has mounted. */
  gutter: { refresh(liveDoc?: Node): void } | undefined

  // ── Playback and selection ────────────────────────────────────────────
  playhead = $state(0)
  loopRegion = $state<TimeRange | null>(null)
  /** The time range selected on the timeline. */
  timelineSelection = $state<TimeRange | null>(null)
  /** The selected annotation or utterance. */
  selectedId = $state<string | null>(null)
  /** The selected timeline lane (`ann:<tierId>` for a tier): where things made elsewhere go, e.g. a box drawn on the video. */
  selectedLaneId = $state<string | null>(null)
  /** Edits are recorded as suggestions for review instead of applied. */
  suggestMode = $state(false)
  /** A pattern slot waiting for the user to point at what fills it. */
  slotFillMode = $state<SlotFillMode | null>(null)
  /** A plugin waiting for the user to point at something (see
   *  TranscriptApi.requestPick): while set, clicks and selections in the
   *  transcript, timeline and artifacts go to it. */
  pluginPick = $state.raw<ReturnType<PluginHost['armedPick']>>(null)
  /** Waveforms, pitch and the other signals drawn under the timeline. */
  mediaSignals = $state<SignalChannel[]>([])
  /** Where speech was detected, all channels merged. */
  mergedVadSegments = $state<VadSegment[]>([])

  // ── What the window is showing (not part of the document) ─────────────
  readonly view = new ViewState()

  /** `makePluginHost` builds the plugin host for this session (see
   *  pluginHost.svelte.ts); it is called last, when everything else here exists. */
  constructor(host: SessionHost, makePluginHost: (session: Session) => PluginHost) {
    this.#host = host
    const embedded = host.embedConfig?.doc
    this.initialDoc = embedded ? schema.nodeFromJSON(embedded.doc) : createEmptyDoc()
    this.currentDoc = this.initialDoc
    this.timelineDoc = this.initialDoc
    this.timelineData = this.#initialTimeline()
    this.pluginHost = makePluginHost(this)
  }

  /** Put the starting document into the shared one. Not done when joining a
   *  collaboration room, which brings its own. */
  seedDocument(json?: DocumentJSON): void {
    initYXmlFragment(this.ydoc, this.initialDoc)
    if (json) this.store.loadJSON(json)
    this.transcriptFont = this.store.getTranscriptFont()
    this.timelineData = this.#initialTimeline()
  }

  /** Re-read the whole mirror from the store (after a document loads). */
  syncFromStore(): void {
    const { store } = this
    this.tiers = store.allTiersOrdered()
    this.annotations = store.allAnnotations()
    this.vocabs = store.allVocabularies()
    this.lingTypes = store.allLinguisticTypes()
    this.patternSchemas = store.allPatternSchemas()
    this.patterns = store.allPatterns()
    this.bookmarks = store.allBookmarks()
    this.participants = store.allParticipants()
  }

  /** Keep the mirror in step with the store from now on. `changed` runs
   *  after each update, once the mirror shows it. */
  mirrorStore(changed: () => void): void {
    const { store } = this
    store.on('tiers:changed', () => { this.tiers = store.allTiersOrdered(); changed() })
    // One event arrives per annotation in a transaction. Reassigning the
    // array and telling the app each time makes loading a document
    // O(annotations × everything derived from them): do it once per burst.
    let annotationsPending = false
    store.on('annotations:changed', () => {
      if (annotationsPending) return
      annotationsPending = true
      queueMicrotask(() => { annotationsPending = false; this.annotations = store.allAnnotations(); changed() })
    })
    const vocabs = () => { this.vocabs = store.allVocabularies(); changed() }
    const lingTypes = () => { this.lingTypes = store.allLinguisticTypes(); changed() }
    const patternSchemas = () => { this.patternSchemas = store.allPatternSchemas(); changed() }
    const patterns = () => { this.patterns = store.allPatterns(); changed() }
    for (const change of ['add', 'update', 'remove'] as const) {
      store.on(`vocabulary:${change}`, vocabs)
      store.on(`linguistic-type:${change}`, lingTypes)
      store.on(`pattern-schema:${change}`, patternSchemas)
      store.on(`pattern:${change}`, patterns)
    }
    store.on('participant:changed', () => { this.participants = store.allParticipants(); changed() })
    store.on('bookmarks:changed', () => { this.bookmarks = store.allBookmarks() })
  }

  /** The whole document as plain JSON. */
  documentJSON(): DocumentJSON {
    return {
      version: 1,
      doc: (this.editor?.liveDoc() ?? this.currentDoc).toJSON(),
      ...this.store.toJSON(),
    } as DocumentJSON
  }

  setTranscriptFont = (family: string): void => {
    this.store.setTranscriptFont(family)
    this.transcriptFont = family
  }

  /** Switch between editing the text and annotating it. */
  setEditorMode = (mode: 'edit' | 'annotate'): void => {
    this.view.editorMode = mode
    if (mode === 'edit') this.editor?.focus()
  }

  #initialTimeline() {
    return docToTimeline(this.initialDoc, [], [], this.tokenStore, [], new Map(), this.store)
  }
}

/** The session of the app a component is part of. App.svelte sets it;
 *  components below it read shared state from it instead of taking it as
 *  props. Each mounted app has its own, so two on one page stay separate. */
export const [getSession, setSession] = createContext<Session>()
