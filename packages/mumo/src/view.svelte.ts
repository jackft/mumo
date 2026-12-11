// What the app's window is showing: which panes and columns are visible,
// how big they are, which menus and dialogs are open, and the user's
// preferences for all of that.
//
// None of this is part of the document. It lives in one place so that the
// menus, the keyboard shortcuts, the preferences file and the panes
// themselves all read and write the same state. A Session has one
// (`session.view`).

import type { FontEntry } from '@mumo/media-player'
import type { SnapMode } from '@mumo/timeline'
import { defaultBindings } from './shell/keybindings.js'
import type { KeyBindings } from './shell/keybindings.js'

type Point = { x: number; y: number }

/** The snap modes offered, in menu order. */
export const SNAP_MODES: SnapMode[] = ['all', 'vad', 'waveform', 'spectrogram']

/** The card for a suggestion hovered on the timeline; null = none. */
export type TimelineSuggestionCard = { suggestionId: string; x: number; y: number } | null

/** The transcript's right-click menu. */
export interface EditorCtxMenu {
  open: boolean; x: number; y: number
  blockPos?: number
  blockType?: 'utterance'
  linkEntity?: { clientX: number; clientY: number }
}

/** The name the user's suggestions and comments are signed with. */
export function getMyAuthorId(): string {
  let name = localStorage.getItem('mumolia:userName') ?? ''
  if (!name) { name = 'Anonymous'; localStorage.setItem('mumolia:userName', name) }
  return name
}

export class ViewState {
  // ── The window ────────────────────────────────────────────────────────
  /** The editor, or the desktop app's collections browser. */
  currentView = $state<'editor' | 'collection'>('editor')
  /** The menubar menu that is open, if any. */
  openMenu = $state<string | null>(null)
  keyBindings = $state<KeyBindings>(defaultBindings())
  myAuthorId = $state(getMyAuthorId())
  showDebugTray = $state(false)

  // ── Collections (desktop) ─────────────────────────────────────────────
  collectionFocusReq = $state<{ id: number | null; n: number }>({ id: null, n: 0 })
  activeCollectionId = $state<number | null>(null)
  activeCollectionName = $state<string | null>(null)

  // ── Pane sizes and visibility ─────────────────────────────────────────
  mediaPaneW = $state(240)
  inspectorW = $state(420)
  timelinePaneH = $state(220)
  timelineContentH = $state(80)
  timelinePinned = $state(true)
  showTranscript = $state(true)
  showInspector = $state(true)

  // ── The transcript ────────────────────────────────────────────────────
  /** Editing text, or annotating it (text is read-only). */
  editorMode = $state<'edit' | 'annotate'>('edit')
  /** Brief cues that typing did nothing because the mode is annotate. */
  modeJiggle = $state(false)
  modeFlash = $state(false)
  editorScrollEl = $state<HTMLElement | null>(null)
  editorCtxMenu = $state<EditorCtxMenu>({ open: false, x: 0, y: 0 })
  showStartTime = $state(true)
  showEndTime = $state(false)
  showGlosses = $state(false)
  showRepresentations = $state(true)
  /** Textlets are highlighted in the transcript. */
  showTextlets = $state(true)
  showUttTierNames = $state(false)
  showGuides = $state(false)
  showLeftGuide = $state(false)
  showSepGuide = $state(false)
  showRightGuide = $state(false)
  /** Decimal places shown for times. */
  timeDecimals = $state(1)
  defaultFonts = $state<FontEntry[]>([])
  systemFonts = $state<string[]>([])

  // ── Media ─────────────────────────────────────────────────────────────
  mediaPreservePitch = $state(localStorage.getItem('mumolia:preservePitch') !== 'false')
  showVideoInfo = $state(false)
  showDecodeDebug = $state(false)
  linkedMediaOpen = $state(false)
  audioSettingsOpen = $state(false)

  // ── The timeline ──────────────────────────────────────────────────────
  timecodeTimeEl = $state<HTMLSpanElement | undefined>(undefined)
  timecodeFrameNumEl = $state<HTMLSpanElement | undefined>(undefined)
  showFps = $state(false)
  timelineFps = $state(0)
  timelinePxPerSec = $state(0)
  timelineHz = $state<number | null>(null)
  timelineSelectionActive = $state(false)
  timelineSuggestionCard = $state<TimelineSuggestionCard>(null)
  hiddenSignalIds = $state<Set<string>>(new Set())
  hiddenLaneIds = $state<Set<string>>(new Set())
  timelineGearMenuOpen = $state(false)
  timelineGearMenuPos = $state<Point | null>(null)
  timelineGearMenuEl = $state<HTMLDivElement | null>(null)
  snapMode = $state<'off' | SnapMode>('all')
  snapChannelId = $state<string | null>(null)
  annotationSnapMode = $state<'all' | 'same-lane' | 'none'>('all')
  snapMenuPos = $state<Point | null>(null)
  snapMenuEl = $state<HTMLDivElement | null>(null)

  // ── Dialogs ───────────────────────────────────────────────────────────
  patternSchemaDlgOpen = $state(false)
  vocabDlgOpen = $state(false)
  lingTypeDlgOpen = $state(false)
  symbolDlgOpen = $state(false)
  preferencesDlgOpen = $state(false)

  // ── Menus that open on hover and close a moment after the pointer leaves ──
  #snapMenuCloseTimer: ReturnType<typeof setTimeout> | null = null
  #suggestionCardTimer: ReturnType<typeof setTimeout> | null = null

  /** Open the snap menu beside `el`, kept inside the window. */
  openSnapMenu = (el: HTMLElement): void => {
    this.cancelSnapMenuClose()
    const r = el.getBoundingClientRect()
    this.snapMenuPos = { x: r.right + 4, y: r.top }
    requestAnimationFrame(() => {
      if (!this.snapMenuEl || !this.snapMenuPos) return
      const over = this.snapMenuPos.y + this.snapMenuEl.offsetHeight - (window.innerHeight - 8)
      if (over > 0) this.snapMenuPos = { ...this.snapMenuPos, y: this.snapMenuPos.y - over }
    })
  }
  scheduleSnapMenuClose = (): void => {
    this.#snapMenuCloseTimer = setTimeout(() => { this.snapMenuPos = null; this.#snapMenuCloseTimer = null }, 150)
  }
  cancelSnapMenuClose = (): void => {
    if (this.#snapMenuCloseTimer) { clearTimeout(this.#snapMenuCloseTimer); this.#snapMenuCloseTimer = null }
  }

  /** The pointer is over a suggestion's bar on the timeline (null = it left). */
  hoverTimelineSuggestion = (suggestionId: string | null, clientX: number, clientY: number): void => {
    if (suggestionId === null) { this.scheduleSuggestionCardHide(); return }
    this.cancelSuggestionCardHide()
    if (this.timelineSuggestionCard?.suggestionId !== suggestionId) {
      this.timelineSuggestionCard = { suggestionId, x: clientX, y: clientY }
    }
  }
  scheduleSuggestionCardHide = (): void => {
    if (this.#suggestionCardTimer) clearTimeout(this.#suggestionCardTimer)
    this.#suggestionCardTimer = setTimeout(() => { this.timelineSuggestionCard = null }, 400)
  }
  cancelSuggestionCardHide = (): void => {
    if (this.#suggestionCardTimer) { clearTimeout(this.#suggestionCardTimer); this.#suggestionCardTimer = null }
  }

  closeEditorCtxMenu = (): void => { this.editorCtxMenu = { ...this.editorCtxMenu, open: false } }

  /** A textlet to show in the Textlets panel, opened on it; `n` makes each
   *  ask distinct. */
  textletRequest = $state<{ id: string; n: number } | null>(null)
  /** Open the inspector's Textlets panel on a textlet (live, or still only
   *  suggested), ready for a code or a note. */
  revealTextlet = (id: string): void => {
    this.showInspector = true
    this.textletRequest = { id, n: (this.textletRequest?.n ?? 0) + 1 }
  }
}
