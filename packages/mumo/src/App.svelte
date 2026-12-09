<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { SvelteMap, SvelteSet } from 'svelte/reactivity'
  import * as Y from 'yjs'
  import { TranscriptEditor, TranscriptOverlay, OverlapOverlayPlugin, BlockHighlightOverlayPlugin, ySyncPluginKey, setAllGlosses, setGlossesVisible, setUttTiersVisible, redrawAllRepresentations, setRepresentationsVisible } from '@mumo/editor'
  import type { GlossEntry, FormattingState } from '@mumo/editor'
  import { Timeline } from '@mumo/timeline'
  import type { SnapMode } from '@mumo/timeline'
  import { schema, newId, USER_ORIGIN, describeUnmetPluginUses, parseGapDuration, TOKEN_LT_ID, isTokenLtId, controllerKey, markAnchorOf, getMarkRawText, baseTextContent, OrientationStore } from '@mumo/core'
  import type { DocumentJSON, ImageProvenance, PMNode, ControllerMeta, SymbolDef } from '@mumo/core'
  import { parseXML, emitEAF, emitETF, parseMMEAF, parseMMETF, emitMMEAF, emitMMETF, emitVTT, emitTXT, emitCSV, NewerFormatError } from '@mumo/serialization'
  import { MediaResolver } from './media-resolver.js'
  import appIconUrl from './assets/mumo.svg'
  import magnetIconUrl from './assets/magnet.svg'
  import { FileController } from './fileController.js'
  import { notify } from './ask.svelte.js'
  import AskDlg from './dialogs/AskDlg.svelte'
  import type { ImportResult } from './formats.js'
  import { WebPlatformIO } from './platform.js'
  import type { PlatformIO } from './platform.js'
  import type { FontEntry } from '@mumo/media-player'
  import type { TierDef, Annotation, TierConstraint, ParticipantJSON } from '@mumo/core'
  import type { ID } from '@mumo/core'
  import type { Node } from 'prosemirror-model'
  import type { EditorState } from 'prosemirror-state'
  import { docToTimeline } from './docToTimeline.js'
  import { PluginHost, matchesHotkey, pluginLanesToTimeline, installPluginModules } from '@mumo/plugin-host'
  import { stateMachinesPlugin } from '@mumo/plugin-state-machines'
  import PluginsDlg from './dialogs/PluginsDlg.svelte'
  import { marksFreedByRemoving } from '@mumo/core'
  import { unparseTerm } from '@mumo/symbolic-parser'
  import type { TermJSON } from '@mumo/core'
  import { logicPlugin } from '@mumo/plugin-logic/ui'
  import ArtifactViewer from './ArtifactViewer.svelte'
  import { TrackOverlayPlugin, OrientationPlugin } from '@mumo/media-player'
  
  import { applyInsertionHeuristic, healPromotedBlock, timeAnchor } from './docOps.js'

  import type { EmbedConfig } from './embed.js'
  import { ACTION_DEFS, defaultBindings, formatCombo, mergeBindings, normalizeKeyEvent } from './keybindings.js'
  import { CommandRegistry, type AppCommand } from './commands.js'
  import { appMenus, pluginCommandId, withPluginCommands } from './menus.js'
  import { readAppPrefs, saveAppPrefs, type AppPrefsPatch } from './appPrefs.js'
  import MenuBar from './MenuBar.svelte'
  import StatusBar, { type FileWarning } from './StatusBar.svelte'
  import { showCopied } from './copyToast.js'
  import ImageMenus from './ImageMenus.svelte'
  import { createUserPlugins } from './userPlugins.svelte.js'
  import type { ActionId, KeyBindings } from './keybindings.js'
  import CollectionView from './CollectionView.svelte'
  import Panel from './toolpanel/Panel.svelte'
  import GutterOverlay from './GutterOverlay.svelte'
  import SuggestionOverlay from './SuggestionOverlay.svelte'
  import DebugTray from './debug/DebugTray.svelte'
  import CollabDlg from './dialogs/CollabDlg.svelte'
  import InviteDlg from './dialogs/InviteDlg.svelte'
  import JoinIdentityDlg from './dialogs/JoinIdentityDlg.svelte'
  import PatternSchemaDlg from './dialogs/PatternSchemaDlg.svelte'
  import TranscriptToolbar from './TranscriptToolbar.svelte'
  import TrackMappingDlg from './dialogs/TrackMappingDlg.svelte'
  import TrackVizDlg from './dialogs/TrackVizDlg.svelte'
  import LingTypeManagerDlg from './dialogs/LingTypeManagerDlg.svelte'
  import VocabManagerDlg from './dialogs/VocabManagerDlg.svelte'
  import SymbolManagerDlg from './dialogs/SymbolManagerDlg.svelte'
  import PreferencesDlg from './dialogs/PreferencesDlg.svelte'
  import EditAnnPopover from './dialogs/EditAnnPopover.svelte'
  import EafImportDlg from './dialogs/EafImportDlg.svelte'
  import ApplyTemplateDlg from './dialogs/ApplyTemplateDlg.svelte'
  import { VideoTileLayout, LinkedMediaDlg } from '@mumo/media-player'
  import type { SignalChannel, TickMark, TierIntervalOverlay, ArcItem } from '@mumo/timeline'
  import './css/cmu-typewriter.css'
  import '@mumo/theme/base.css'
  import '@mumo/theme/dialogs.css'
  import '@mumo/theme/components.css'
  import { createImageTools } from './imageTools.svelte.js'
  import { createEntityTools } from './entityTools.svelte.js'
  import EntityPopups from './EntityPopups.svelte'
  import { createPatternTools } from './patternTools.svelte.js'
  import SlotHoverMenu from './SlotHoverMenu.svelte'
  import ContextMenu from './ContextMenu.svelte'
  import SnapMenu from './SnapMenu.svelte'
  import TimelineGearMenu from './TimelineGearMenu.svelte'
  import TierDialogs from './TierDialogs.svelte'
  import { createAudioAnalysis } from './audioAnalysis.svelte.js'
  import AudioSettingsWindow from './AudioSettingsWindow.svelte'
  import { createTransport } from './transport.svelte.js'
  import { createTierEditing } from './tierEditing.svelte.js'
  import { createBarMenu } from './barMenu.svelte.js'
  import { createInterchange } from './interchange.svelte.js'
  import { createVideoTracks } from './videoTracks.svelte.js'
  import { createDocumentFile } from './documentFile.svelte.js'
  import { createTimelineEditing } from './timelineEditing.svelte.js'
  import { createCollaboration } from './collaboration.svelte.js'
  import { createUnsavedWork } from './unsavedWork.svelte.js'
  import { createTheme, type Theme } from './theme.svelte.js'
  import { createArtifacts } from './artifacts.svelte.js'
  import { createMediaSession } from './mediaSession.svelte.js'
  import { Session, setSession } from './session.svelte.js'

  // Embed config (library API)
  const { embedConfig = undefined, platform = new WebPlatformIO() }: { embedConfig?: EmbedConfig; platform?: PlatformIO } = $props()

  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)

  const _showMenuBar    = $derived(embedConfig?.features?.menuBar    !== false)
  const _showMediaPane  = $derived(embedConfig?.features?.mediaPlayer !== false)
  const _showTimeline   = $derived(embedConfig?.features?.timeline   !== false)
  const _showInspector  = $derived(embedConfig?.features?.inspector  !== false)
  const _showFileOpen   = $derived(embedConfig?.features?.fileOpen   !== false)
  const _appIconUrl     = $derived(embedConfig?.appIconUrl ?? appIconUrl)
  const _snapPlugins    = $derived(embedConfig?.snapPlugins)
  let _appLoaded = false

  // The open document and everything shared about it (see session.svelte.ts).
  const session = new Session({
    get platform() { return platform },
    get embedConfig() { return embedConfig },
  })
  setSession(session)
  const { ydoc, yXmlFragment, store, trackStore, tokenStore, timeKeeper, desktop, imageRegistry, artifactRegistry, initialDoc } = session

  // Collaborative editing — read once at mount (intentional snapshot of initial props)
  const _collabCap       = untrack(() => embedConfig?.collab?.capability ?? 'both')
  const _collabAllowEmail = untrack(() => embedConfig?.collab?.allowEmail !== false)
  const COLLAB_SERVER = untrack(() => embedConfig?.collab?.serverUrl    ?? (import.meta as unknown as { env: Record<string, string> }).env['VITE_COLLAB_SERVER'] ?? 'ws://localhost:1234')
  // No built-in signalling server: which third party learns who joins which
  // session is the deployment's or the user's decision, never a default.
  const SIGNAL_SERVER = untrack(() => embedConfig?.collab?.signalingUrl ?? (import.meta as unknown as { env: Record<string, string> }).env['VITE_SIGNAL_SERVER'] ?? '')
  const _urlParams    = new URLSearchParams(location.search)
  const _hasRoomUrl   = _collabCap !== 'none' && !!_urlParams.get('room')

  store.trackPresenceProvider = (trackSetId, trackId) => trackStore.presenceRange(trackSetId, trackId)
  const trackOverlay = new TrackOverlayPlugin(trackStore)
  // Orientation keyframes are plain Yjs values (no parallel non-Yjs buffer,
  // unlike TrackSetStore's detections) — safe to fold straight into the
  // main undoManager below, unlike trackStore itself.
  const orientationStore = new OrientationStore(ydoc)
  const orientationOverlay = new OrientationPlugin()

  const videoTracks = createVideoTracks(session, {
    orientationStore,
    trackOverlay,
    orientationOverlay,
    get multiPlayer() { return media.multiPlayer },
  })

  // ── Plugins ────────────────────────────────────────────────────────────────
  // One host per document; plugins contribute derived surfaces (state lanes,
  // tool-panel tabs, display panels, diagnostics). Lanes merge into the timeline in
  // _pushTimelineData; everything re-renders via one onSurfacesChanged signal.
  // Deliberately constructed THIS early (not down by the other media/UI
  // state it's conceptually grouped with) because _recomputeWarnings reads
  // pluginHost.activeIds(), and syncStore() — called unconditionally a few
  // hundred lines down — invokes it synchronously during component
  // construction; handleSeek/_pushTimelineData/_refreshLogic/
  // redrawAllRepresentations are all hoisted `function` declarations (or,
  // for the last one, imported), so referencing them here before their
  // textual position is safe — only a `const`/`let` would TDZ.
  /** Everything the menubar, the native menu and the keyboard can invoke
   *  (the app's own commands are registered at the end of this script).
   *  Made this early because plugins' commands go in it as they activate. */
  const commands = new CommandRegistry()
  // The plugins' clock. These exist before the media session does because
  // plugins subscribe as they activate, which is earlier.
  const _pluginTickCbs = new Set<(t: number) => void>()
  let _pluginDuration = 0
  const _pluginDurationCbs = new Set<(seconds: number) => void>()
  const pluginHost = new PluginHost(store, {
    now: () => timeKeeper.getTime(),
    duration: () => _pluginDuration,
    onDurationChange: (cb) => { _pluginDurationCbs.add(cb); return () => { _pluginDurationCbs.delete(cb) } },
    seek: (t) => { timelineEditing.handleSeek(t) },
    onTick: (cb) => { _pluginTickCbs.add(cb); return () => { _pluginTickCbs.delete(cb) } },
  }, {
    // Plugin writes are tracked changes while the document is in suggest mode.
    writeMode: () => ({ suggest: session.suggestMode }),
    transcript: {
      doc: () => session.editor?.liveDoc() ?? null,
      anchorText: (from, to) => {
        // Suggesting: the transcript is not touched until a reviewer accepts.
        if (session.suggestMode) return wordRangeForSelection({ from, to })
        if (!session.editor) return null
        const markId = newId()
        // A mark is an annotation write, not a text edit: it must land in
        // read-only (annotate) mode too.
        session.editor.addAnnotationMarkToRange(markId, from, to, true)
        return { type: 'mark', markId }
      },
      textAt: (anchor) => {
        const doc = session.editor?.liveDoc() ?? session.currentDoc
        if (anchor.type === 'mark') {
          let found: { utteranceId: ID; text: string } | null = null
          doc.forEach(utterance => {
            const utteranceId = utterance.attrs['id'] as ID | undefined
            if (found || !utteranceId) return
            utterance.forEach(child => {
              if (!found && child.marks.some(mark => mark.type.name === 'annotation' && mark.attrs['id'] === anchor.markId)) {
                found = { utteranceId, text: getMarkRawText(doc, anchor.markId) }
              }
            })
          })
          return found
        }
        // Where in which utterance the anchor's words are.
        const first = anchor.type === 'word-range' ? tokenStore.getToken(anchor.fromWordId) : anchor.type === 'token' ? tokenStore.getToken(anchor.tokenId) : undefined
        const last = anchor.type === 'word-range' ? tokenStore.getToken(anchor.toWordId) : first
        const utteranceId = anchor.type === 'utterance' ? anchor.uttId : first?.uttId
        if (!utteranceId || (anchor.type !== 'utterance' && (!first || !last || first.uttId !== last.uttId))) return null
        let text: string | null = null
        doc.forEach(utterance => {
          if (utterance.attrs['id'] !== utteranceId) return
          const whole = baseTextContent(utterance)
          text = first && last ? whole.slice(first.startOffset, last.endOffset) : whole
        })
        return text === null ? null : { utteranceId, text }
      },
      removeMark: (markId) => { session.editor?.removeAnnotationMark(markId) },
      speakerOf: (utteranceId) => {
        let speaker: string | null = null
        ;(session.editor?.liveDoc() ?? session.currentDoc).forEach(utterance => {
          if (utterance.attrs['id'] === utteranceId) speaker = (utterance.attrs['participant'] as string | undefined) ?? null
        })
        return speaker
      },
      reveal: ({ annotationId, markId, atSeconds }) => {
        if (annotationId) { navigateToAnnotation(annotationId, atSeconds); return }
        if (atSeconds !== undefined) timelineEditing.handleSeek(atSeconds)
        if (markId) scrollToMark(markId)
      },
      highlightMark: (markId) => { patternTools.setHoveredMarkId(markId) },
    },
  })
  let _pluginLanesTimer: ReturnType<typeof setTimeout> | null = null
  // Display panels (e.g. a machine's keypad view) render in the media
  // pane's Artifacts tab — they reconstruct a task artifact's state, so
  // they live beside the artifact documents. The app redraws them
  // through render(el, atSeconds) as the playhead moves.
  let displayPanels = $state(pluginHost.displayPanels())
  const artifactDisplayMounts = new Map<string, HTMLElement>()
  $effect(() => {
    const t = session.playhead
    for (const panel of displayPanels) {
      const el = artifactDisplayMounts.get(panel.id)
      if (el) panel.render(el, t)
    }
  })
  function mountArtifactDisplay(el: HTMLElement, panelId: string) {
    artifactDisplayMounts.set(panelId, el)
    const panel = displayPanels.find(p => p.id === panelId)
    if (panel) panel.render(el, session.playhead)
    return { destroy() { artifactDisplayMounts.delete(panelId) } }
  }
  pluginHost.onSurfacesChanged(() => {
    if (_pluginLanesTimer !== null) clearTimeout(_pluginLanesTimer)
    _pluginLanesTimer = setTimeout(() => { _pluginLanesTimer = null; _pushTimelineData() }, 0)
    displayPanels = pluginHost.displayPanels()
    pluginToolPanels = pluginHost.toolPanels()
    selectionMenuItems = pluginHost.selectionMenuItems()
    session.pluginPick = pluginHost.armedPick()
    _syncPluginCommands()
    // One "point at something" mode at a time: a plugin's pick replaces an
    // armed pattern slot.
    if (session.pluginPick) session.slotFillMode = null
    redrawAllRepresentations()
  })
  /** Plugin tabs in the tool panel, and a plugin's request to open one. */
  let pluginToolPanels = $state.raw(pluginHost.toolPanels())
  let toolPanelRequest = $state<{ key: string; n: number } | null>(null)
  pluginHost.onShowToolPanel((key) => { toolPanelRequest = { key, n: (toolPanelRequest?.n ?? 0) + 1 } })
  /** Entries plugins add to the transcript's selection menu. */
  let selectionMenuItems = $state.raw(pluginHost.selectionMenuItems())
  /** Plugins' commands, kept among the app's so that menus can list them. */
  let pluginCommands = $state.raw(pluginHost.commands())
  let _unregisterPluginCommands: (() => void) | null = null
  function _syncPluginCommands() {
    _unregisterPluginCommands?.()
    pluginCommands = pluginHost.commands()
    // Two plugins may pick the same command id; the first keeps it.
    const seen = new Set<string>()
    const unique = pluginCommands.filter(command => !seen.has(command.id) && !!seen.add(command.id))
    _unregisterPluginCommands = commands.registerAll(unique.map((command): AppCommand => ({
      id: pluginCommandId(command.id),
      title: command.title,
      run: () => { command.run() },
      ...(command.enabled ? { enabled: () => command.enabled?.() ?? true } : {}),
      ...(command.checked ? { checked: () => command.checked?.() ?? false } : {}),
    })))
  }
  // Built-in plugins. State machines are inert until their config appears
  // in pluginData; Logic shows its tabs once a document has propositions
  // (or View ▸ Logic is on).
  pluginHost.use(stateMachinesPlugin())
  // (The Logic plugin is activated further down, once the state it reads
  // at activation exists.)
  // Plugins the embedding page brings (e.g. a state machine defined in
  // code): activated once, when the app mounts.
  // svelte-ignore state_referenced_locally
  for (const plugin of embedConfig?.documentPlugins ?? []) pluginHost.use(plugin)

  if (!_hasRoomUrl) session.seedDocument(untrack(() => embedConfig?.doc))
  // Origin for automatic derived-state writes (participant promotion, post-undo
  // suggestion cleanup). Deliberately NOT in trackedOrigins so these transactions
  // never create undo steps or clear the redo stack.
  const DERIVED_ORIGIN = Symbol('derived')

  const undoManager = new Y.UndoManager(
    [yXmlFragment, ...store.getYTypes(), ...orientationStore.getYTypes()],
    { trackedOrigins: new Set<unknown>([ySyncPluginKey, USER_ORIGIN]) },
  )

  // undoManager.undoing / undoManager.redoing remain true for the entire popStackItem call,
  // including all sub-transaction observer cleanups. This is more reliable than a per-transaction
  // flag that gets cleared in afterTransaction before sub-transaction cleanups run.
  const _isUndoRedo = () => undoManager.undoing || undoManager.redoing

  let underlineActive = $state(false)
  let boldActive = $state(false)
  let italicActive = $state(false)
  let strikeActive = $state(false)
  let currentFont = $state('')
  let _defaultFonts = $state<FontEntry[]>([])
  let _systemFonts  = $state<string[]>([])

  function getMyAuthorId(): string {
    let name = localStorage.getItem('mumolia:userName') ?? ''
    if (!name) { name = 'Anonymous'; localStorage.setItem('mumolia:userName', name) }
    return name
  }
  let myAuthorId = $state(getMyAuthorId())

  function setTranscriptFont(family: string) {
    store.setTranscriptFont(family)
    session.transcriptFont = family
  }
  /** Embedded artifact bytes, retained independently from the collaborative
   *  Core metadata so opening and re-saving a .mumo file is lossless. */
  // svelte-ignore non_reactive_update
  let gutterRef: { refresh(liveDoc?: Node): void } | undefined
  const overlapOverlayPlugin    = new OverlapOverlayPlugin()
  const blockHighlightPlugin    = new BlockHighlightOverlayPlugin()
  const overlayPlugins = [overlapOverlayPlugin, blockHighlightPlugin]
  let editorPaneEl    = $state<HTMLElement | null>(null)
  let editorScrollEl  = $state<HTMLElement | null>(null)
  let gutterWidth     = $state(80)
  let timelinePaneH       = $state(220)
  let timelineContentH    = $state(80)
  let collectionFocusReq       = $state<{ id: number | null; n: number }>({ id: null, n: 0 })
  let activeCollectionId       = $state<number | null>(null)
  let activeCollectionName     = $state<string | null>(null)
  let timelinePinned      = $state(true)
  let inspectorW          = $state(420)
  let showTranscript      = $state(true)
  let mediaPaneW          = $state(240)
  let tlSettingsOpen      = $state(false)
  let tlGearMenuPos       = $state<{ x: number; y: number } | null>(null)
  let _tlGearMenuEl = $state<HTMLDivElement | null>(null)
  let mediaPreservePitch  = $state(localStorage.getItem('mumolia:preservePitch') !== 'false')
  let keyBindings = $state<KeyBindings>(defaultBindings())

  const appTheme = createTheme()

  /** The desktop shell's bridge; null in the web build. */

  const unsaved = createUnsavedWork(session, {
    get derivedOrigin() { return DERIVED_ORIGIN },
    get docFile() { return docFile },
    get filecontroller() { return filecontroller },
    get hasRoomUrl() { return _hasRoomUrl },
    reportUnmetPlugins: _reportUnmetPlugins,
  })

  /** Once a document is on screen and its plugins are loaded: say which
   *  plugins it has data from that this app does not have (or has older). */
  function _reportUnmetPlugins() {
    const message = describeUnmetPluginUses(pluginHost.unmetPluginUses())
    if (message) void notify(message, { title: 'Plugins this document uses' })
  }
  // The window's own title bar buttons follow the app theme, not just the OS.
  $effect(() => { void desktop?.setTitleBarTheme(appTheme.resolved) })
  const isElectron = desktop !== null
  async function _loadAppPrefs(): Promise<void> {
    try {
      const stored = await readAppPrefs(desktop)
      if (stored.keyBindings && typeof stored.keyBindings === 'object') {
        keyBindings = mergeBindings(defaultBindings(), stored.keyBindings as Partial<Record<string, string>>)
      }
      userPlugins.loadPrefs(stored)
      if (desktop) {
        // Persist userName / preservePitch to/from prefs.json in Electron
        if (typeof stored.userName === 'string') {
          localStorage.setItem('mumolia:userName', stored.userName)
          myAuthorId = stored.userName
        } else if (myAuthorId !== 'Anonymous') {
          void _saveAppPrefs({ userName: myAuthorId })
        }
        if (typeof stored.preservePitch === 'boolean') {
          mediaPreservePitch = stored.preservePitch
        }
      }
    } catch {}
  }
  function _saveAppPrefs(patch: AppPrefsPatch): Promise<void> {
    return saveAppPrefs(desktop, patch)
  }

  function matchKey(e: KeyboardEvent, id: ActionId): boolean {
    const combo = normalizeKeyEvent(e)
    return !!combo && combo === keyBindings[id]
  }

  function startMediaPaneResize(e: PointerEvent) {
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const startX = e.clientX; const startW = mediaPaneW
    function onMove(ev: PointerEvent) { mediaPaneW = Math.max(120, startW + (ev.clientX - startX)) }
    function onUp() { el.removeEventListener('pointermove', onMove); el.removeEventListener('pointerup', onUp) }
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
  }

  function _onTimelineContentHeight(h: number) {
    timelineContentH = h
    if (h > 0 && (timelinePinned || timelinePaneH > h)) {
      timelinePaneH = h
    }
  }

  function startTimelineResize(e: PointerEvent) {
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const startY = e.clientY; const startH = timelinePaneH
    function onMove(ev: PointerEvent) {
      const max = timelineContentH > 0 ? timelineContentH : 700
      timelinePaneH = Math.max(60, Math.min(max, startH - (ev.clientY - startY)))
      timelinePinned = timelinePaneH >= max
    }
    function onUp() { el.removeEventListener('pointermove', onMove); el.removeEventListener('pointerup', onUp) }
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
  }

  function startInspectorResize(e: PointerEvent) {
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const startX = e.clientX; const startW = inspectorW
    function onMove(ev: PointerEvent) { inspectorW = Math.max(160, startW - (ev.clientX - startX)) }
    function onUp() { el.removeEventListener('pointermove', onMove); el.removeEventListener('pointerup', onUp) }
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
  }

  const collaboration = createCollaboration(session, {
    get collabServer() { return COLLAB_SERVER },
    get signalServer() { return SIGNAL_SERVER },
    get capability() { return _collabCap },
    get urlParams() { return _urlParams },
    get hasRoomUrl() { return _hasRoomUrl },
  })
  let timecodeTimeEl     = $state<HTMLSpanElement | undefined>(undefined)
  let timecodeFrameNumEl = $state<HTMLSpanElement | undefined>(undefined)

  function _formatTimecodeFull(t: number): string {
    const s = Math.max(0, t)
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const sec = Math.floor(s % 60)
    const ms = Math.floor((s % 1) * 1000)
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(3, '0')}`
  }

  function _setTimecode(t: number) {
    session.playhead = t
    // deliberate imperative writes: updates at media frame rate, bypassing reactivity
    // eslint-disable-next-line svelte/no-dom-manipulating
    if (timecodeTimeEl) timecodeTimeEl.textContent = _formatTimecodeFull(t)
    // eslint-disable-next-line svelte/no-dom-manipulating
    if (timecodeFrameNumEl) timecodeFrameNumEl.textContent = `f${Math.floor(t * media.primaryFrameRate)}`
  }

  $effect(() => {
    const ids = session.loopRegion ? patternTools.blockIdsForTimeRange(session.loopRegion.start, session.loopRegion.end) : []
    session.editor?.setLoopIds(ids)
  })
  let editorMode: 'edit' | 'annotate' = $state('edit')
  let _modeJiggle = $state(false)
  let _modeFlash  = $state(false)
  let _annotateTypeCount = 0
  function _jiggleModeSwitch() {
    _annotateTypeCount++
    if (_annotateTypeCount >= 5) {
      if (_modeJiggle) { _modeJiggle = false; requestAnimationFrame(() => { _modeJiggle = true }) }
      else _modeJiggle = true
      if (_modeFlash) { _modeFlash = false; requestAnimationFrame(() => { _modeFlash = true }) }
      else _modeFlash = true
      _annotateTypeCount = 0
    }
  }
  let showFps       = $state(false)
  let timelineFps   = $state(0)
  let tlPxPerSec    = $state(0)
  let tlHz          = $state<number | null>(null)
  let timelineSelectionActive = $state(false)

  // Timeline suggestion hover card
  type TlSugCard = { suggestionId: string; x: number; y: number } | null
  let _tlSugCard: TlSugCard = $state(null)
  let _tlSugHideTimer: ReturnType<typeof setTimeout> | null = null

  function _tlSugScheduleHide(): void {
    if (_tlSugHideTimer) clearTimeout(_tlSugHideTimer)
    _tlSugHideTimer = setTimeout(() => { _tlSugCard = null }, 400)
  }
  function _tlSugCancelHide(): void {
    if (_tlSugHideTimer) { clearTimeout(_tlSugHideTimer); _tlSugHideTimer = null }
  }

  function handleBarSuggestionHover(suggestionId: string | null, clientX: number, clientY: number): void {
    if (suggestionId === null) { _tlSugScheduleHide(); return }
    _tlSugCancelHide()
    if (_tlSugCard?.suggestionId !== suggestionId) {
      _tlSugCard = { suggestionId, x: clientX, y: clientY }
    }
  }
  let showStartTime = $state(true)
  let showEndTime   = $state(false)
  let showGlosses      = $state(false)
  let showRepresentations = $state(true)
  let showUttTierNames = $state(false)
  let _tierColAutoShown = false
  let showGuides      = $state(false)
  let showLeftGuide   = $state(false)
  let showSepGuide    = $state(false)
  let showRightGuide  = $state(false)
  let timeDecimals  = $state(1)
  let transcriptFontSizePx = $state(16)
  let showVideoInfo   = $state(false)
  let showDecodeDebug = $state(false)
  let showDebugTray    = $state(false)
  let participantInUse = $state<Set<string>>(new Set())
  let symbolDefs        = $state<SymbolDef[]>([])

  let fileWarnings = $state<FileWarning[]>([])
  /** Plugins the open document expects that are not loaded. */
  let missingPluginIds = $state<string[]>([])
  let invalidGapIds = new Set<string>()

  function _recomputeWarnings(doc?: Node) {
    const d = doc ?? session.editor?.liveDoc() ?? session.currentDoc
    const warnings: FileWarning[] = []

    for (const pattern of store.allPatterns()) {
      const fSchema = store.allPatternSchemas().find(s => s.id === pattern.schemaId)
      if (!fSchema) continue
      const unfilled = fSchema.slots.filter(sl => sl.required && !pattern.slots.find(si => si.schemaSlotId === sl.id))
      if (unfilled.length > 0) {
        const slotNames = unfilled.map(sl => sl.label ?? sl.name).join(', ')
        warnings.push({ kind: 'pattern', message: `Pattern "${fSchema.name}" — required slot(s) unfilled: ${slotNames}`, id: pattern.id })
      }
      for (const si of pattern.slots) {
        if (!store.getAnnotation(si.annotationId)) {
          const slotSchema = fSchema.slots.find(s => s.id === si.schemaSlotId)
          warnings.push({ kind: 'pattern', message: `Pattern "${fSchema.name}" — slot "${slotSchema?.label ?? slotSchema?.name ?? '?'}" references a deleted annotation`, id: pattern.id })
        }
      }
    }

    d.forEach((block: Node) => {
      if (block.type.name !== 'utterance') return
      const label = `Utterance (${block.attrs.participant ?? '?'}): "${block.textContent?.slice(0, 30) ?? ''}…"`
      if (block.attrs.startTimeSeconds == null || block.attrs.endTimeSeconds == null) {
        warnings.push({ kind: 'utterance', message: `${label} — missing time alignment`, id: block.attrs.id })
      }
    })

    // The plugins the document has data from (it records them as they write:
    // core's plugin-uses.ts) that are not loaded here, or are older here.
    // Deliberately capabilities-only: a document can make the app SAY a
    // plugin is missing, never make it LOAD code.
    const unmet = pluginHost.unmetPluginUses()
    missingPluginIds = unmet.missing.map(plugin => plugin.id)
    for (const { id, version } of unmet.missing) {
      warnings.push({ kind: 'plugin', message: `Document uses plugin '${id}'${version ? ` (${version})` : ''}, which is not loaded — add it via the Plugins… dialog` })
    }
    for (const { id, needs, has } of unmet.outdated) {
      warnings.push({ kind: 'plugin', message: `Document was written with plugin '${id}' ${needs}; the loaded one is ${has || 'unversioned'} — update it before editing its data` })
    }

    fileWarnings = warnings
  }

  function _checkGapWarnings(doc: Node) {
    const newInvalidIds = new SvelteSet<string>()
    const gapWarns: FileWarning[] = []
    doc.forEach((block: Node) => {
      if (block.type.name !== 'utterance') return
      const uttStart: number | null = block.attrs.startTimeSeconds
      const uttEnd: number | null = block.attrs.endTimeSeconds
      if (uttStart === null || uttEnd === null) return
      const uttDur = uttEnd - uttStart
      const tokens = tokenStore.getUttTokens(block.attrs.id as string)
      const isPromoted = tokens.some(t => (t.kind === 'word' || t.kind === 'gap') && store.getTokenTime(t.id) !== undefined)
      for (const tok of tokens) {
        if (tok.kind !== 'gap') continue
        // For both promoted and symbolic: warn when text duration exceeds available space
        const dur = parseGapDuration(tok.text)
        if (dur === null) continue
        const tokTime = store.getTokenTime(tok.id)
        const available = isPromoted && tokTime !== undefined && tokTime.start !== null
          ? uttEnd - tokTime.start
          : uttDur
        if (dur > available + 0.001) {
          newInvalidIds.add(tok.id)
          const preview = block.textContent.slice(0, 25)
          gapWarns.push({ kind: 'gap', message: `Gap ${tok.text} (${dur.toFixed(1)}s) longer than available space (${available.toFixed(1)}s) in "${preview}…"`, id: tok.id })
        }
      }
    })
    invalidGapIds = newInvalidIds
    fileWarnings = [...fileWarnings.filter((w: FileWarning) => w.kind !== 'gap'), ...gapWarns]
    session.editor?.refreshDecorations()
  }
  let _timelineTimer: ReturnType<typeof setTimeout> | null = null

  function _extractScreenshotTicks(doc: Node): TickMark[] {
    const ticks: TickMark[] = []
    doc.forEach(block => {
      if (block.type !== schema.nodes['visualization']) return
      const p       = (block.attrs.participant as string) || ''
      const vizType = (block.attrs.type as string) || 'visualization'
      const laneId = p ? `viz:spk:${p}:${vizType}` : `viz:${vizType}`

      // One tick per screenshot image, anchored to the video capture time (not the block time)
      block.descendants(n => {
        if (n.type !== schema.nodes['image']) return
        const prov = n.attrs.provenance as ImageProvenance | null
        if (!prov || prov.kind !== 'screenshot') return
        ticks.push({
          id: n.attrs.id as string,
          timeSeconds: prov.mediaTimeMs / 1000,
          laneId,
        })
      })
    })
    return ticks
  }

  /** The document plugins were last told about (documents are immutable,
   *  so a new one means a real change). */
  let _announcedDoc: Node | null = null
  function _pushTimelineData() {
    const trackPresence = new SvelteMap<string, { startSeconds: number; endSeconds: number }>()
    for (const tier of session.tiers) {
      if (!tier.trackRef) continue
      const range = trackStore.presenceRange(tier.trackRef.trackSetId, tier.trackRef.trackId)
      if (range) trackPresence.set(tier.id, range)
    }
    const data = docToTimeline(session.timelineDoc, session.tiers, session.annotations, tokenStore, session.lingTypes, trackPresence, store)
    session.timelineData = data
    const plugin = pluginLanesToTimeline(pluginHost.lanes())
    const arcs: ArcItem[] = store.allRelations().map(r => ({ id: r.id, sourceBarId: r.source, targetBarId: r.target, ...(r.type ? { label: r.type } : {}) }))
    session.timeline?.setData({
      lanes: [...data.lanes.filter(l => !isLaneHidden(l.id)), ...plugin.lanes.filter(l => !isLaneHidden(l.id))],
      bars:  [...data.bars, ...plugin.bars],
      ticks: _extractScreenshotTicks(session.timelineDoc),
      arcs,
    })
    motionSignals = _buildMotionSignals()
    media.flushSignals()
    // Tell plugins the transcript changed — only when it has. This function
    // also runs when plugins' own surfaces change; announcing a document
    // change then would wake them, which changes their surfaces, forever.
    if (session.timelineDoc !== _announcedDoc) {
      _announcedDoc = session.timelineDoc
      store.emit('doc:change', session.timelineDoc as PMNode)
    }
  }

  // vel-x/vel-y rows (SignalChannel, kind 'series') for any tier with a
  // linked track — own dedicated row per axis below that tier's lane,
  // rather than the old MotionCurve overlay drawn inside the lane itself
  // (removed; 'series' is the one general "quantitative value over time"
  // mechanism now, shared with tracking-fixer's identical use of it).
  const MOTION_SIGNAL_ROW_H = 26
  const MOTION_VX_COLOR = 0xE84040
  const MOTION_VY_COLOR = 0x40C040
  function _buildMotionSignals(): SignalChannel[] {
    const channels: SignalChannel[] = []
    for (const tier of session.tiers) {
      if (!tier.trackRef) continue
      const ts = trackStore.getTrackSet(tier.trackRef.trackSetId)
      if (!ts) continue
      const pts = trackStore.trajectory(tier.trackRef.trackSetId, tier.trackRef.trackId)
      if (pts.length < 2) continue
      const vx: Array<[number, number]> = []
      const vy: Array<[number, number]> = []
      for (let i = 1; i < pts.length; i++) {
        const t = pts[i]!.frame / ts.frameRate
        // Actual elapsed time between the two points, not a fixed 1/frameRate
        // step — trajectory() only returns frames with a real detection, so
        // consecutive points can be many frames apart across a gap.
        const dtActual = (pts[i]!.frame - pts[i - 1]!.frame) / ts.frameRate
        vx.push([t, (pts[i]!.x - pts[i - 1]!.x) / dtActual])
        vy.push([t, (pts[i]!.y - pts[i - 1]!.y) / dtActual])
      }
      channels.push({ id: `motion:${tier.id}:vx`, label: `${tier.name} vel-x`, kind: 'series', height: MOTION_SIGNAL_ROW_H, color: MOTION_VX_COLOR, samples: vx })
      channels.push({ id: `motion:${tier.id}:vy`, label: `${tier.name} vel-y`, kind: 'series', height: MOTION_SIGNAL_ROW_H, color: MOTION_VY_COLOR, samples: vy })
    }
    return channels
  }

  // Shared utilities

  function getOrCreateStyle(id: string): HTMLStyleElement {
    const existing = document.getElementById(id) as HTMLStyleElement | null
    if (existing) return existing
    const el = document.createElement('style')
    el.id = id
    document.head.appendChild(el)
    return el
  }

  function _promoteImpliedParticipants() {
    const stored = new SvelteSet(store.allParticipants().map(p => p.label))
    const inUse  = new SvelteSet<string>()
    const toAdd: Array<[string, Partial<Omit<ParticipantJSON, 'id' | 'label'>>]> = []

    const _doc = session.editor?.liveDoc() ?? session.currentDoc
    _doc.forEach((node: Node) => {
      const label = node.attrs.participant as string | undefined
      if (!label) return
      inUse.add(label)
      if (!stored.has(label)) {
        stored.add(label)
        toAdd.push([label, {}])
      }
    })

    for (const tier of session.tiers) {
      if (tier.participant) {
        inUse.add(tier.participant)
        if (!stored.has(tier.participant)) {
          stored.add(tier.participant)
          toAdd.push([tier.participant, {}])
        }
      }
    }

    participantInUse = inUse
    // Untracked origin: promotion is derived state. With USER_ORIGIN it becomes its own
    // undo step, and worse — after undoing a participant's creation this microtask
    // immediately re-adds it, clearing the redo stack and trapping undo in a loop.
    if (toAdd.length > 0) {
      ydoc.transact(() => {
        for (const [label, meta] of toAdd) store.addParticipant(label, meta)
      }, DERIVED_ORIGIN)
    }
  }

  const patternTools = createPatternTools(session, {
    getOrCreateStyle,
    blockHighlightPlugin,
    collab: collaboration.manager,
    pluginHost,
  })

  let _timelinePushPending = false
  let hiddenSignalIds = $state<Set<string>>(new Set())
  // vel-x/vel-y rows for tiers with a linked track — rebuilt by
  // _pushTimelineData() alongside the rest of the timeline data, merged into
  // the same setSignals() call _flushSignals() already makes for audio
  // waveform/spectrogram channels (setSignals replaces its whole array, so
  // these can't be pushed via their own separate call without clobbering
  // whichever of the two was set more recently).
  let motionSignals   = $state<SignalChannel[]>([])

  const audio = createAudioAnalysis(session, {
    flushSignals: () => { media.flushSignals() },
    get multiPlayer() { return media.multiPlayer },
    get mediaState() { return media.mediaState },
  })

  function _afterStoreChange() {
    _recomputeWarnings()
    if (!_timelinePushPending) {
      _timelinePushPending = true
      queueMicrotask(() => {
        _timelinePushPending = false
        _pushTimelineData()
        _resolveOverlayTiers()
        _promoteImpliedParticipants()
      })
    }
    patternTools.updateSlotStyles()
    gutterRef?.refresh(session.editor?.liveDoc() ?? session.currentDoc)
    _pushGlosses()
    if (_appLoaded && embedConfig?.onChange) embedConfig.onChange(getDoc())
  }

  function _tryAutoShowTierCol() {
    if (_tierColAutoShown) return
    const participantBlockCount = new Map<string, number>()
    for (const t of session.tiers) {
      if (!t.isUttTier || !t.participant) continue
      participantBlockCount.set(t.participant, (participantBlockCount.get(t.participant) ?? 0) + 1)
    }
    if ([...participantBlockCount.values()].some(n => n > 1)) {
      _tierColAutoShown = true
      showUttTierNames = true
      setUttTiersVisible(true)
    }
  }

  function syncStore() {
    session.tiers        = store.allTiersOrdered()
    session.annotations  = store.allAnnotations()
    session.vocabs       = store.allVocabularies()
    session.lingTypes    = store.allLinguisticTypes()
    session.patternSchemas = store.allPatternSchemas()
    session.patterns       = store.allPatterns()
    session.bookmarks        = store.allBookmarks()
    session.participants = store.allParticipants()
    symbolDefs   = store.getSymbolDefs()
    _afterStoreChange()
  }

  // Store events arrive once per annotation (e.g. the utt-mirror sync emits
  // annotation:add per block when a document loads — 1.4k+ events in one tick).
  // Rebuilding the gloss map and touching every registered NodeView per event is
  // O(events × utterances); coalesce to one rebuild per microtask like
  // _pushTimelineData does.
  let _glossPushPending = false
  function _pushGlosses(): void {
    if (_glossPushPending) return
    _glossPushPending = true
    queueMicrotask(() => { _glossPushPending = false; _pushGlossesNow() })
  }

  function _pushGlossesNow(): void {
    const glossTierIds = new SvelteSet<string>()
    for (const tier of store.allTiers()) {
      if (tier.inlineGloss && store.resolveTierConstraint(tier.id) === 'symbolic_association') glossTierIds.add(tier.id)
    }
    if (glossTierIds.size === 0) { setAllGlosses(new Map()); return }
    const map = new SvelteMap<string, GlossEntry>()
    for (const ann of store.allAnnotations()) {
      if (!glossTierIds.has(ann.features.tierId as string)) continue
      let uttId = ann.features.blockNodeId as string | undefined
      if (!uttId) {
        // New path: parentAnnId pointing directly to an isUttTier annotation (id = PM node id)
        const pid = ann.features.parentAnnId as string | undefined
        if (pid) {
          const parent = store.getAnnotation(pid)
          const parentTier = parent ? store.getTier(parent.features.tierId as string) : undefined
          if (parentTier?.isUttTier) uttId = pid
        }
      }
      if (!uttId) continue
      const annId = ann.id
      map.set(uttId, { text: ann.type ?? '', onSave: (t) => store.updateAnnotation(annId, { type: t }) })
    }
    setAllGlosses(map)
  }

  function _resolveOverlayTiers(): void {
    const needsUpdate = session.mediaSignals.some(s => s.overlayTierIds && s.overlayTierIds.length > 0)
    if (!needsUpdate) return
    session.mediaSignals = session.mediaSignals.map(s => {
      if (!s.overlayTierIds || s.overlayTierIds.length === 0) return s
      const overlayTiers: TierIntervalOverlay[] = s.overlayTierIds.flatMap(tierId => {
        const tierDef = store.getTier(tierId)
        if (!tierDef) return []
        const intervals = store.allAnnotations()
          .filter(ann => ann.features.tierId === tierId)
          .flatMap(ann => {
            const ta = ann.anchors.find(a => a.type === 'time')
            if (!ta || ta.type !== 'time') return []
            return [{ start: ta.start, end: ta.end, label: ann.type }]
          })
          .sort((a, b) => a.start - b.start)
        return [{ tierId, label: tierDef.name, intervals }]
      })
      return { ...s, overlayTiers }
    })
    media.flushSignals()
  }
  /** Resolve an annotation's effective time span, walking up the parent chain.
   *  Mirrors the resolution order in docToTimeline so App.svelte handlers stay in sync. */
  function resolveAnnTime(annId: string, depth = 0): { start: number; end: number } | null {
    if (depth > 10) return null  // guard against cycles
    const ann = store.getAnnotation(annId)
    if (!ann) return null
    // Stored time anchor — authoritative for time_subdivision / included_in
    const ta = ann.anchors.find(a => a.type === 'time')
    if (ta && ta.type === 'time') return { start: ta.start, end: ta.end }
    // Walk parentAnnId chain (symbolic_association / symbolic_subdivision)
    const parentAnnId = ann.features.parentAnnId as string | undefined
    if (parentAnnId) return resolveAnnTime(parentAnnId, depth + 1)
    // Utterance node
    const blockNodeId = ann.features.blockNodeId as string | undefined
    if (blockNodeId) {
      let found: { start: number; end: number } | null = null
      session.currentDoc.forEach((node: Node) => {
        if (node.attrs.id === blockNodeId && node.attrs.startTimeSeconds != null)
          found = { start: node.attrs.startTimeSeconds as number, end: node.attrs.endTimeSeconds as number }
      })
      if (found) return found
    }
    // Word/token node
    const tokenNodeId = ann.features.tokenNodeId as string | undefined
    if (tokenNodeId) {
      const tt = store.getTokenTime(tokenNodeId)
      if (tt && tt.start != null && tt.end != null) return { start: tt.start, end: tt.end }
    }
    return null
  }

  store.on('tier:add', (tier) => {
    _symbolicCoverage = null
    const tierConstraint = store.resolveTierConstraint(tier.id)
    if (tier.parentTierId && (tierConstraint === 'time_subdivision' || tierConstraint === 'symbolic_subdivision' || tierConstraint === 'symbolic_association')) {
      // Get ALL annotations in the parent tier regardless of their own parentAnnId level.
      // getOrderedAnnotations(tierId, undefined) only returns root-level anns and misses
      // annotations that are themselves children (parentAnnId set).
      const parentAnns = store.allAnnotations().filter(a => a.features.tierId === tier.parentTierId)
      if (parentAnns.length > 0) {
        store.transact(() => {
          for (const parentAnn of parentAnns) {
            if (store.getOrderedAnnotations(tier.id, parentAnn.id).length > 0) continue
            if (tierConstraint === 'symbolic_subdivision' || tierConstraint === 'symbolic_association') {
              store.addAnnotation('', [], { tierId: tier.id, parentAnnId: parentAnn.id })
            } else {
              const pt = resolveAnnTime(parentAnn.id)
              if (!pt) continue
              store.addAnnotation('', [timeAnchor(pt.start, pt.end)], { tierId: tier.id, parentAnnId: parentAnn.id })
            }
          }
        })
      }
    }
    // syncStore runs via tiers:changed below
  })
  store.on('tier:update',         () => { _symbolicCoverage = null; _pushGlosses() })
  store.on('tier:remove',         () => { _symbolicCoverage = null })
  store.on('tiers:changed',       () => { session.tiers = store.allTiersOrdered(); _afterStoreChange(); _tryAutoShowTierCol() })
  // Coalesce the per-key annotations:changed storm (one event per annotation in a
  // transact): reassigning the reactive `annotations` array and re-running
  // _afterStoreChange per event makes loads O(annotations × app-deriveds).
  let _annsChangedPending = false
  store.on('annotations:changed', () => {
    if (_annsChangedPending) return
    _annsChangedPending = true
    queueMicrotask(() => { _annsChangedPending = false; session.annotations = store.allAnnotations(); _afterStoreChange() })
  })
  store.on('suggestions:changed', _afterStoreChange)

  const entityTools = createEntityTools(session, {
    getOrCreateStyle,
    get artifactAnchorRefs() { return artifactTools.anchorRefs },
    pluginHost,
  })

  const artifactTools = createArtifacts(session, {
    pluginHost,
  })
  store.on('artifacts:changed', () => {
    artifactTools.all = store.allArtifacts()
    if (artifactTools.activeId && !artifactTools.all.some(a => a.id === artifactTools.activeId)) artifactTools.activeId = artifactTools.all[0]?.id ?? null
  })
  store.on('reset', () => {
    artifactTools.all = store.allArtifacts()
    artifactTools.activeId = artifactTools.all[0]?.id ?? null
  })

  // Representations are notebook cells containing one pure expression. They
  // may be grounded in exact transcript text, artifact evidence, both, or
  // remain explicitly unanchored. Authoring lives entirely in the Logic panel;
  // transcript marks are optional grounding, not a second symbolic model.

  // --- Suggest-mode diversion for the symbolic writers -------------------
  // The Logic plugin: propositions, grounding acts, common ground. It reads
  // the editor as it activates, so it goes here, once that exists.
  pluginHost.use(logicPlugin({
    onManageEntities: (entityId) => { entityTools.dialogFocusId = entityId; entityTools.dialogOpen = true },
  }))

  function navigateToAnnotation(id: ID, atSeconds?: number): void {
    const annotation = store.getAnnotation(id)
    const artifactAnchor = annotation?.anchors.find(anchor => anchor.type === 'artifact')
    if (artifactAnchor?.type === 'artifact') {
      artifactTools.activeId = artifactAnchor.artifactId
      artifactTools.mediaPaneMode = 'artifacts'
      artifactTools.focusRequest = { annotationId: id, requestId: (artifactTools.focusRequest?.requestId ?? 0) + 1 }
    }
    const mark = annotation ? markAnchorOf(annotation.anchors) : undefined
    const time = atSeconds ?? annotation?.anchors.find(anchor => anchor.type === 'time')?.start
    if (time !== undefined) timelineEditing.handleSeek(time)
    if (mark) scrollToMark(mark.markId)
  }

  /** Editor hook: a mention badge's hover tooltip for a term-valued prop
   *  (e.g. rule-broken7's own `.term`) — real JS source, same inlined form
   *  a notebook cell's own source shows (a bare rule isn't itself
   *  evaluable — it's a closure, not a closed term, until applied). */
  function renderTermPreview(term: TermJSON): string {
    const nameById = new Map(store.allEntities().map(e => [e.id, e.name]))
    const propsById = new Map(store.allEntities().map(e => [e.id, e.props]))
    return unparseTerm(term, { nameById, propsById })
  }

  /** Bring a mark-anchored annotation (textlet) into view in the transcript — from
   *  e.g. clicking its row in the Textlets panel — and briefly flash it. */
  function scrollToMark(markId: string) {
    const el = document.querySelector(`.ann-span[data-ann-id="${CSS.escape(markId)}"]`)
    if (!(el instanceof HTMLElement)) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.add('mark-flash')
    setTimeout(() => el.classList.remove('mark-flash'), 1200)
  }

  // Incremental coverage cache: tierId → Set of tokenIds that already have an annotation.
  // null = dirty, will be rebuilt on next access.
  let _symbolicCoverage: Map<string, Set<string>> | null = null

  function _getSymbolicCoverage(): Map<string, Set<string>> {
    if (_symbolicCoverage !== null) return _symbolicCoverage
    _symbolicCoverage = new SvelteMap()
    for (const ann of store.allAnnotations()) {
      const tierId  = ann.features.tierId as string | undefined
      const tokenId = (ann.features.tokenNodeId ?? ann.features.blockNodeId) as string | undefined
      if (!tierId || !tokenId) continue
      if (!_symbolicCoverage.has(tierId)) _symbolicCoverage.set(tierId, new Set())
      _symbolicCoverage.get(tierId)!.add(tokenId)
    }
    return _symbolicCoverage
  }

  store.on('annotation:add', (ann) => {
    if (_symbolicCoverage !== null) {
      const tierId  = ann.features.tierId as string | undefined
      const tokenId = (ann.features.tokenNodeId ?? ann.features.blockNodeId) as string | undefined
      if (tierId && tokenId) {
        if (!_symbolicCoverage.has(tierId)) _symbolicCoverage.set(tierId, new Set())
        _symbolicCoverage.get(tierId)!.add(tokenId)
      }
    }
    _pushGlosses()
    _autoPopulateChildTiers(ann)
  })

  // Any remove invalidates the cache (removes are rare — undo, tier delete).
  store.on('annotation:remove', () => { _symbolicCoverage = null })
  store.on('vocabulary:add',         () => { session.vocabs = store.allVocabularies(); _afterStoreChange() })
  store.on('vocabulary:update',      () => { session.vocabs = store.allVocabularies(); _afterStoreChange() })
  store.on('vocabulary:remove',      () => { session.vocabs = store.allVocabularies(); _afterStoreChange() })
  store.on('linguistic-type:add',    () => { session.lingTypes = store.allLinguisticTypes(); _afterStoreChange() })
  store.on('linguistic-type:update', () => { session.lingTypes = store.allLinguisticTypes(); _afterStoreChange() })
  store.on('linguistic-type:remove', () => { session.lingTypes = store.allLinguisticTypes(); _afterStoreChange() })
  store.on('pattern-schema:add',       () => { session.patternSchemas = store.allPatternSchemas(); _afterStoreChange() })
  store.on('pattern-schema:update',    () => { session.patternSchemas = store.allPatternSchemas(); _afterStoreChange() })
  store.on('pattern-schema:remove',    () => { session.patternSchemas = store.allPatternSchemas(); _afterStoreChange() })
  store.on('pattern:add',              () => { session.patterns = store.allPatterns(); _afterStoreChange() })
  store.on('pattern:update',           () => { session.patterns = store.allPatterns(); _afterStoreChange() })
  store.on('pattern:update',           () => { if (patternTools.selectedPatternId) patternTools.updateSlotRefStyles(patternTools.selectedPatternId) })
  store.on('pattern:remove',           () => { session.patterns = store.allPatterns(); _afterStoreChange() })
  store.on('participant:changed',    () => { session.participants = store.allParticipants(); _afterStoreChange() })
  store.on('bookmarks:changed',          () => { session.bookmarks = store.allBookmarks() })
  store.on('reset',                  syncStore)

  // After Yjs undo/redo, suggestion marks or utterances may be gone — clean up the store to match.
  function _syncSuggestionsFromDoc(): void {
    const docSugIds = new SvelteSet<string>()
    const docUttIds = new SvelteSet<string>()
    const doc = session.editor?.liveDoc()
    if (doc) {
      doc.descendants(node => {
        if (node.isText) {
          for (const m of node.marks) {
            if (m.type.name === 'suggestion_insert' || m.type.name === 'suggestion_delete')
              docSugIds.add(m.attrs.suggestionId as string)
          }
        }
        if (node.type?.name === 'utterance') docUttIds.add(node.attrs.id as string)
        return true
      })
    }
    // DERIVED_ORIGIN: this runs right after undo/redo — tracked rejections would push
    // a fresh undo item and clear the redo stack, breaking redo whenever an undo
    // orphans a suggestion.
    ydoc.transact(() => {
      for (const sug of store.allSuggestions()) {
        if (sug.change.type === 'pm:replace' && !docSugIds.has(sug.id))
          store.rejectSuggestion(sug.id)
        if ((sug.change.type === 'utt:set-time' || sug.change.type === 'utt:set-participant') && !docUttIds.has(sug.change.uttId))
          store.rejectSuggestion(sug.id)
      }
    }, DERIVED_ORIGIN)
  }

  // When an external pm:replace suggestion arrives, apply its marks to the PM doc.
  // Skip during undo/redo: the yXmlFragment undo/redo already restores the marks via
  // the ySyncPlugin, so calling applyReplaceSuggestion here would double-apply them.
  store.on('suggestion:add', (sug) => {
    if (_isUndoRedo()) return
    if (sug.change.type === 'pm:replace') {
      const c = sug.change as { type: 'pm:replace'; uttId: string; fromOffset: number; toOffset: number; replacement: string }
      session.editor?.applyReplaceSuggestion(sug.id, sug.authorId, c.uttId, c.fromOffset, c.toOffset, c.replacement)
    }
  })

  function _handleSuggestEdit(id: string, uttId: string, fromOffset: number, toOffset: number, replacement: string): void {
    const change = { type: 'pm:replace' as const, uttId, fromOffset, toOffset, replacement }
    if (!store.updateSuggestionChange(id, change))
      store.addSuggestion(change, 'user:local', undefined, id)
  }

  function _handleSuggestRemove(id: string): void {
    store.rejectSuggestion(id)
  }

  store.on('suggestion:pre-reject', (s) => {
    if (s.change.type === 'pm:replace') session.editor?.rejectReplaceSuggestion(s.id)
    // A pending add can carry an EAGERLY created mark (a suggested entity
    // mention marks its span up front); rejecting the add must reap that
    // mark or it haunts the transcript.
    if (s.change.type === 'textlet:add' || s.change.type === 'annotation:add') {
      for (const anchor of s.change.annotation.anchors) {
        if (anchor.type === 'mark' && store.byMarkId(anchor.markId).length === 0) {
          session.editor?.removeAnnotationMark(anchor.markId)
        }
      }
    }
  })

  /** Convert any pending word-range anchors in a list to real marks —
   *  shared by textlet:add, annotation:add, and annotation:update anchor
   *  patches at accept time (the ONLY moment a suggestion may touch the
   *  PM document). Returns null when nothing needed converting. */
  function marksForWordRanges(anchors: Annotation['anchors']): Annotation['anchors'] | null {
    let changed = false
    const out = anchors.map(anchor => {
      if (anchor.type !== 'word-range') return anchor
      const markId = session.editor?.addAnnotationMarkForWordIds(anchor.fromWordId, anchor.toWordId)
      if (!markId) return anchor
      changed = true
      return { type: 'mark' as const, markId }
    })
    return changed ? out : null
  }

  store.on('suggestion:pre-accept', (s) => {
    if (s.change.type === 'textlet:delete' || s.change.type === 'annotation:delete') {
      const annId = s.change.type === 'textlet:delete' ? s.change.textletId : s.change.annotationId
      // Marks are shared, and a proposition takes its grounding acts with
      // it: strip exactly the marks nothing else will still use.
      const going = store.removedWith(annId)
      for (const markId of marksFreedByRemoving(store, going)) session.editor?.removeAnnotationMark(markId)
    }
    if (s.change.type === 'textlet:add' || s.change.type === 'annotation:add') {
      const ann = s.change.annotation
      const converted = marksForWordRanges(ann.anchors)
      if (converted) {
        store.updateSuggestionChange(s.id, { type: s.change.type, annotation: { ...ann, anchors: converted } })
      }
    }
    if (s.change.type === 'annotation:update' && s.change.patch.anchors) {
      const converted = marksForWordRanges(s.change.patch.anchors)
      // A suggested re-anchor leaves the old mark behind: drop it if this
      // annotation was its only user — whether it moved to new text, to an
      // existing span, or off the transcript altogether.
      const next = converted ?? s.change.patch.anchors
      const oldMark = store.getAnnotation(s.change.annotationId)?.anchors.find(a => a.type === 'mark')
      if (oldMark?.type === 'mark' && !next.some(a => a.type === 'mark' && a.markId === oldMark.markId)
        && store.byMarkId(oldMark.markId).length <= 1) {
        session.editor?.removeAnnotationMark(oldMark.markId)
      }
      if (converted) {
        store.updateSuggestionChange(s.id, {
          type: 'annotation:update', annotationId: s.change.annotationId,
          patch: { ...s.change.patch, anchors: converted },
        })
      }
    }
    if (s.change.type === 'pm:replace') {
      session.editor?.acceptReplaceSuggestion(s.id)
    }
    if (s.change.type === 'utt:set-participant') {
      session.editor?.applyParticipantChange(s.change.uttId, s.change.participant)
    }
    if (s.change.type === 'utt:set-time') {
      const { uttId, startTime, endTime } = s.change
      ydoc.transact(() => {
        for (const child of yXmlFragment.toArray()) {
          if (child instanceof Y.XmlElement && child.getAttribute('id') === uttId) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            child.setAttribute('startTimeSeconds', startTime as any)
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            child.setAttribute('endTimeSeconds', endTime as any)
          }
        }
      }, USER_ORIGIN)
      session.editor?.reorderByTime(true)
      const doc = session.editor?.liveDoc()
      if (doc) {
        _syncTimeKeeperFromDoc(doc)
        _recomputeWarnings(doc)
        session.timelineDoc = doc
      }
    }
  })

  // Promote any new participant labels that appear in the PM doc via editing
  yXmlFragment.observe(() => queueMicrotask(_promoteImpliedParticipants))

  // Track data loaded from sidecar → re-render presence bars without full store sync.
  trackStore.on('track-set:add',         syncStore)
  trackStore.on('track-set:update',      syncStore)
  trackStore.on('track-set:remove',      () => { syncStore(); videoTracks.syncTrackOverlay() })
  trackStore.on('track-set:data-loaded', () => { queueMicrotask(() => _pushTimelineData()) })
  trackStore.on('reset',                 () => { syncStore(); videoTracks.syncTrackOverlay() })

  // Sync initial state (seed runs before subscriptions)
  syncStore()
  // Migrate any tiers that were saved with legacy pseudo-tier parents (__tok__Speaker).
  // Safe to run on every load — exits immediately if nothing needs migrating.
  for (const tier of store.allTiers()) {
    if (!tier.parentTierId?.startsWith('__tok__')) continue
    const participant = tier.parentTierId.slice('__tok__'.length)
    store.updateTier(tier.id, { parentTierId: ensureWordTier(participant).id })
  }

  onMount(async () => {
    await _loadAppPrefs()
    // User plugins: machine-level registry loads once per window (the host
    // is long-lived; document switches just recompute plugins). Each load
    // is independently guarded — a broken plugin is a status in the
    // Plugins… dialog, never a blocked app.
    // Desktop serves plugin files itself, so it must know what they may
    // import before the first one loads. (Web publishes on first import.)
    void (desktop ? desktop.pluginsSetModules(installPluginModules()) : Promise.resolve())
      .then(() => userPlugins.loadRegistered())
    if ('listSystemFonts' in platform && typeof (platform as { listSystemFonts?: unknown }).listSystemFonts === 'function') {
      const fonts = await (platform as { listSystemFonts(): Promise<{ defaults: FontEntry[]; system: string[] }> }).listSystemFonts()
      _defaultFonts = fonts.defaults
      _systemFonts  = fonts.system
    }

    // Must run here (after children mount) not at module-init time. The module-init call at
    // line ~2296 pre-populates activeIds before TranscriptEditor registers its onActiveChange
    // listener, so subsequent seeks see changed=false and never highlight. Calling it again
    // here — after the listener is registered — clears activeIds and fires a fresh diff.
    // See time-keeper.test.ts "clearRegistrations resets active set" for the invariant.
    _syncTimeKeeperFromDoc(session.currentDoc)
    _pushTimelineData()
    session.timeline?.initialRenderBars()
    session.timeline?.setSnapEnabled(snapMode !== 'off')
    if (snapMode !== 'off') session.timeline?.setSnapMode(snapMode)
    session.timeline?.setSnapChannel(snapChannelId)
    session.timeline?.setAnnotationSnapMode(annotationSnapMode)
    _recomputeWarnings(initialDoc)
    const _peerBars = collaboration.manager.peerBarSelections()
    if (_peerBars.length) session.timeline?.setPeerBarSelections(_peerBars)

    // Register track overlay — addPrimaryPlugin queues it until the primary player and its canvas exist.
    media.multiPlayer.addPrimaryPlugin(trackOverlay)
    trackOverlay.onSeekToFrame = (frame) => {
      const tsId = videoTracks.focusedTrack?.trackSetId
      const ts   = tsId ? trackStore.getTrackSet(tsId) : null
      if (ts) media.multiPlayer.seek(frame / ts.frameRate)
    }
    trackOverlay.onScrubToFrame = (frame) => {
      const tsId = videoTracks.focusedTrack?.trackSetId
      const ts   = tsId ? trackStore.getTrackSet(tsId) : null
      if (ts) media.multiPlayer.scrub(frame / ts.frameRate)
    }
    trackOverlay.onEndScrub = () => media.multiPlayer.endScrub()
    trackOverlay.onSelectRange = (lo, hi) => {
      const tsId = videoTracks.focusedTrack?.trackSetId
      const ts   = tsId ? trackStore.getTrackSet(tsId) : null
      if (ts) session.timeline?.setSelection(lo / ts.frameRate, hi / ts.frameRate)
    }

    // Body-orientation gizmo overlay — same addPrimaryPlugin treatment as
    // trackOverlay (plugin-api has no video-canvas surface; see
    // orientation-store.ts). Scoped to whichever track is focused.
    media.multiPlayer.addPrimaryPlugin(orientationOverlay)
    orientationOverlay.onCommit = (levelId, deg) => {
      const ref = videoTracks.focusedTrack
      if (!ref) return
      const ts = trackStore.getTrackSet(ref.trackSetId)
      if (!ts) return
      const frame = Math.round(session.playhead * ts.frameRate)
      orientationStore.setKeyframe(ref.trackSetId, ref.trackId, levelId, frame, deg)
    }

    if (embedConfig?.mediaUrl) {
      await loadMediaUrl(embedConfig.mediaUrl)
    } else if (embedConfig?.onLoad) {
      const result = await embedConfig.onLoad()
      artifactRegistry.clear()
      for (const artifact of result.artifactFiles ?? []) {
        artifactRegistry.set(artifact.id, { filename: artifact.filename, data: artifact.data })
      }
      loadDoc(result.doc)
      if ((result.doc.artifacts?.length ?? 0) > 0) artifactTools.mediaPaneMode = 'artifacts'
      if (result.mediaUrl) await loadMediaUrl(result.mediaUrl)
    }

    _appLoaded = true
    embedConfig?.onReady?.(store, tokenStore, (from, to) => session.editor?.addAnnotationMarkForWordIds(from, to) ?? null)
    _syncSuggestionsFromDoc()
    void unsaved.offerRecovery()
  })

  onMount(() => {
    function handleMenuAction(e: Event) {
      const action = (e as CustomEvent<string>).detail
      if (commands.run(action)) return
      // Actions that carry an argument after the colon.
      if (action.startsWith('seek-to-bookmark:')) {
        const bmId = action.slice('seek-to-bookmark:'.length)
        const bm = store.getBookmark(bmId)
        if (bm) { session.currentView = 'editor'; void media.multiPlayer.seek(bm.startSeconds) }
      } else if (action.startsWith('seek-to-time:')) {
        const t = Number(action.slice('seek-to-time:'.length))
        if (Number.isFinite(t)) { session.currentView = 'editor'; void media.multiPlayer.seek(t) }
      } else if (action.startsWith('open-file-at-bookmark:')) {
        // split on the LAST colon — the file path may contain a colon (Windows drive letter)
        const rest = action.slice('open-file-at-bookmark:'.length)
        const sep = rest.lastIndexOf(':')
        const filePath = sep > 0 ? rest.slice(0, sep) : rest
        const bmId = sep > 0 ? rest.slice(sep + 1) : ''
        if (filePath && bmId) void docFile.openMumoPath(filePath, bmId)
      } else if (action.startsWith('open-collection:')) {
        const id = Number(action.slice('open-collection:'.length))
        session.currentView = 'collection'
        if (Number.isFinite(id)) collectionFocusReq = { id, n: collectionFocusReq.n + 1 }
      } else if (action.startsWith('open-file-at-time:')) {
        // split on the LAST colon — the file path may itself contain colons
        const rest = action.slice('open-file-at-time:'.length)
        const sep = rest.lastIndexOf(':')
        const filePath = sep > 0 ? rest.slice(0, sep) : rest
        const t = sep > 0 ? Number(rest.slice(sep + 1)) : 0
        if (filePath) void docFile.openMumoPath(filePath, undefined, Number.isFinite(t) ? t : 0)
      }
    }
    document.addEventListener('mumo:menu-action', handleMenuAction)
    // In a browser the page itself can be closed or reloaded; the browser
    // shows its own "leave site?" prompt. (The desktop shell asks through
    // 'window:close-requested' instead.)
    function warnBeforeUnload(e: BeforeUnloadEvent) {
      if (unsaved.tracker.dirty) e.preventDefault()
    }
    if (unsaved.guardsUnsavedWork && !desktop) window.addEventListener('beforeunload', warnBeforeUnload)
    return () => {
      document.removeEventListener('mumo:menu-action', handleMenuAction)
      window.removeEventListener('beforeunload', warnBeforeUnload)
    }
  })

  // Make modal dialogs draggable by their title/header bar. One delegated handler
  // covers every registered dialog type via a (handle → panel) selector pair. Since the
  // dialogs are conditionally rendered ({#if …open}), each reopen remounts a fresh
  // element with no inline styles, so the position resets on its own.
  onMount(() => {
    // handle = the grabbable title bar; panel = the element that actually moves.
    const DRAG_TARGETS: { handle: string; panel: string }[] = [
      { handle: '.dlg-header, .dlg > h3', panel: '.dlg' },        // standard .dlg dialogs
      { handle: '.lmd-header',            panel: '.lmd-panel' },  // linked-media dialog
    ]
    function onDlgMouseDown(e: MouseEvent) {
      if (e.button !== 0) return
      const target = e.target as HTMLElement | null
      if (!target) return
      // Grab only the title bar; ignore interactive controls living in the header.
      if (target.closest('button, input, select, textarea, a')) return
      let panel: HTMLElement | null = null
      for (const { handle, panel: panelSel } of DRAG_TARGETS) {
        if (target.closest(handle)) { panel = target.closest(panelSel) as HTMLElement | null; break }
      }
      if (!panel) return
      e.preventDefault()
      const rect = panel.getBoundingClientRect()
      const startX = e.clientX, startY = e.clientY
      const origX = rect.left, origY = rect.top
      panel.style.left = `${origX}px`
      panel.style.top = `${origY}px`
      panel.style.transform = 'none'
      panel.style.margin = '0'
      const onMove = (ev: MouseEvent) => {
        panel.style.left = `${origX + (ev.clientX - startX)}px`
        panel.style.top = `${origY + (ev.clientY - startY)}px`
      }
      const onUp = () => {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
      }
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    }
    document.addEventListener('mousedown', onDlgMouseDown)
    return () => document.removeEventListener('mousedown', onDlgMouseDown)
  })

  // Recover from a "zombie" drag. The dialog-move drag above, and Tabulator's own
  // column-resize (packages/*/tabulator-tables — bound to document.body's mouseup),
  // both only end on a real `mouseup`. If the button is released outside the browser
  // viewport — easy to do dragging a wide table column or a dialog near the window
  // edge — no mouseup ever reaches the page, and the drag keeps tracking the cursor
  // forever until the user clicks again. Treat the pointer leaving the viewport, or
  // the window losing focus, as an implicit release: dispatch a synthetic mouseup on
  // document.body, which bubbles to both document (Tabulator's listener) and window
  // (the dialog-move listener above) exactly like a real one would.
  onMount(() => {
    function forceDragEnd(e: Event) {
      const point = e instanceof MouseEvent ? { clientX: e.clientX, clientY: e.clientY } : {}
      document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, ...point }))
    }
    // mouseleave (not mouseout+relatedTarget, which also fires crossing native
    // scrollbars — this dialog's table has one) only fires on a true exit of the
    // element it's bound to; binding it directly to <html> is the standard,
    // false-positive-resistant way to detect "the pointer left the page."
    document.documentElement.addEventListener('mouseleave', forceDragEnd)
    window.addEventListener('blur', forceDragEnd)
    return () => {
      document.documentElement.removeEventListener('mouseleave', forceDragEnd)
      window.removeEventListener('blur', forceDragEnd)
    }
  })

  // Library imperative API

  /** Replace the current document (library API). */
  export function openEAF(xml: string): void {
    const eaf = parseXML(xml)
    interchange.eafImportDlg = { open: true, eaf, eafFilePath: null }
  }

  export function loadDoc(data: DocumentJSON): void {
    const newDoc = schema.nodeFromJSON(data.doc)
    store.loadJSON(data)
    docFile.applyNewDoc(newDoc)
  }

  /**
   * Configure which annotation tiers to overlay on the given spectrogram channel.
   * signalId: e.g. "${playerId}:spectrogram:ch0"
   * tierIds: array of tier IDs from the annotation store (empty to clear)
   */
  export function setSignalOverlayTiers(signalId: string, tierIds: string[]): void {
    session.mediaSignals = session.mediaSignals.map(s =>
      s.id === signalId ? { ...s, overlayTierIds: tierIds } : s
    )
    _resolveOverlayTiers()
  }

  /** Load media from a URL for playback (library API — no audio analysis). */
  export function loadMediaUrl(url: string): Promise<void> {
    return media.multiPlayer.loadPrimaryUrl(url)
  }

  /** Update the local user identity shown in collab awareness (library API). */
  export function setUser(user: { name?: string; email?: string }): void {
    collaboration.manager.setUser(user)
  }

  /** Return the current document as a plain object (library API). */
  export function getDoc(): DocumentJSON {
    return {
      version: 1,
      doc: (session.editor?.liveDoc() ?? session.currentDoc).toJSON(),
      ...store.toJSON(),
    } as DocumentJSON
  }

  /** Resolve a tier's effective constraint, preferring its linguistic type if set. */
  function resolveTierConstraint(tier: TierDef): TierConstraint | undefined {
    return store.resolveTierConstraint(tier.id)
  }

  /** Find an existing LT with the given constraint, or create one. */
  function ensureLinguisticType(constraint: TierConstraint): string {
    const existing = session.lingTypes.find(lt => lt.constraint === constraint && !lt.vocabularyId)
    if (existing) return existing.id
    return store.addLinguisticType(constraint, { constraint }).id
  }

  function ensureWordTier(participant: string, blockLaneId?: string): TierDef {
    if (blockLaneId) {
      const tierName = `tokens:${blockLaneId}`
      return session.tiers.find(t => isTokenLtId(t.linguisticTypeId) && t.name === tierName)
        ?? store.addTier(tierName, { linguisticTypeId: TOKEN_LT_ID, participant })
    }
    return store.allTiers().find(t => isTokenLtId(t.linguisticTypeId) && t.participant === participant)
      ?? store.addTier(`tokens:${participant}`, { linguisticTypeId: TOKEN_LT_ID, participant })
  }

  /** Resolve a tier's effective vocabularyId via its linguistic type. */
  function resolveTierVocabulary(tier: TierDef): string | undefined {
    return store.getLinguisticType(tier.linguisticTypeId)?.vocabularyId
  }
  let specModalOpen = $state(false)
  let hiddenLaneIds    = $state<Set<string>>(new Set())

  const interchange = createInterchange(session, {
    getDoc,
    get filecontroller() { return filecontroller },
    get multiPlayer() { return media.multiPlayer },
    applyNewDoc: (doc, tokens) => { docFile.applyNewDoc(doc, tokens) },
  })

  const media = createMediaSession(session, {
    get pluginDuration() { return _pluginDuration },
    set pluginDuration(value) { _pluginDuration = value },
    pluginDurationCbs: _pluginDurationCbs,
    pluginTickCbs: _pluginTickCbs,
    get interchange() { return interchange },
    get hiddenSignalIds() { return hiddenSignalIds },
    get audio() { return audio },
    get motionSignals() { return motionSignals },
    get videoTracks() { return videoTracks },
    setTimecode: _setTimecode,
  })
  // initial value only, by design: later changes call setPreservePitch via prefs handlers
  if (!untrack(() => mediaPreservePitch)) media.multiPlayer.setPreservePitch(false)

  const transport = createTransport(session, {
    multiPlayer: media.multiPlayer,
  })

  function laneMenuDepth(laneId: string, depth?: number): number {
    if (session.timelineData.lanes.find(l => l.id === laneId)?.type === 'participant') return 0
    if (laneId.startsWith('tokens:')) return 1
    if (laneId.startsWith('ann:')) {
      const tier = session.tiers.find(t => t.id === laneId.slice(4))
      return 1 + (tier?.parentTierId ? laneMenuDepth(`ann:${tier.parentTierId}`) : 0)
    }
    return depth ?? 0
  }

  function isLaneHidden(laneId: string): boolean {
    if (hiddenLaneIds.has(laneId)) return true
    if (laneId.startsWith('tokens:')) {
      // Hidden if the corresponding utterance lane for the same participant is hidden
      const tokenLane = session.timelineData.lanes.find(l => l.id === laneId)
      if (tokenLane && session.timelineData.lanes.some(l => l.type === 'participant' && l.participant === tokenLane.participant && hiddenLaneIds.has(l.id))) return true
      return false
    }
    if (laneId.startsWith('ann:')) {
      const tier = session.tiers.find(t => t.id === laneId.slice(4))
      if (tier?.parentTierId && isLaneHidden(`ann:${tier.parentTierId}`)) return true
      if (tier?.participant) {
        // Hidden if any utterance lane for this participant is hidden
        if (session.timelineData.lanes.some(l => l.type === 'participant' && l.participant === tier.participant && hiddenLaneIds.has(l.id))) return true
      }
    }
    return false
  }

  let snapMode = $state<'off' | SnapMode>('all')
  let snapChannelId = $state<string | null>(null)
  let annotationSnapMode = $state<'all' | 'same-lane' | 'none'>('all')
  let snapMenuPos = $state<{ x: number; y: number } | null>(null)
  let _snapMenuEl = $state<HTMLDivElement | null>(null)
  let _snapMenuCloseTimer: ReturnType<typeof setTimeout> | null = null
  const SNAP_MODES: SnapMode[] = ['all', 'vad', 'waveform', 'spectrogram']

  function _openSnapMenu(el: HTMLElement) {
    if (_snapMenuCloseTimer) { clearTimeout(_snapMenuCloseTimer); _snapMenuCloseTimer = null }
    const r = el.getBoundingClientRect()
    snapMenuPos = { x: r.right + 4, y: r.top }
    requestAnimationFrame(() => {
      if (!_snapMenuEl || !snapMenuPos) return
      const over = snapMenuPos.y + _snapMenuEl.offsetHeight - (window.innerHeight - 8)
      if (over > 0) snapMenuPos = { ...snapMenuPos, y: snapMenuPos.y - over }
    })
  }
  function _scheduleSnapMenuClose() {
    _snapMenuCloseTimer = setTimeout(() => { snapMenuPos = null; _snapMenuCloseTimer = null }, 150)
  }
  function _cancelSnapMenuClose() {
    if (_snapMenuCloseTimer) { clearTimeout(_snapMenuCloseTimer); _snapMenuCloseTimer = null }
  }

  // Editor pane context menu
  interface EditorCtxMenu {
    open: boolean; x: number; y: number
    blockPos?: number
    blockType?: 'utterance'
    linkEntity?: { clientX: number; clientY: number }
  }
  let editorCtxMenu = $state<EditorCtxMenu>({ open: false, x: 0, y: 0 })

  function handleEditorContextMenu(e: MouseEvent) {
    e.preventDefault()
    const hit = session.editor?.blockTypeAtCoords(e.clientX, e.clientY)
    const estW = 200, estH = 80
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth  - estW - 8))
    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - estH - 8))
    // "Link Entity…" appears when there's a selection, or the click landed on an
    // existing textlet — same availability rule as the popup itself will apply.
    const range = session.editor?.getSelectionRange() ?? null
    const pos = range ? null : session.editor?.posAtCoords(e.clientX, e.clientY) ?? null
    const canLinkEntity = range !== null || (pos !== null && entityTools.existingTextletId(pos, pos) !== null)
    editorCtxMenu = {
      open: true, x, y,
      ...(hit?.pos !== undefined ? { blockPos: hit.pos } : {}),
      ...(hit?.type !== undefined ? { blockType: hit.type } : {}),
      ...(canLinkEntity ? { linkEntity: { clientX: e.clientX, clientY: e.clientY } } : {}),
    }
  }

  function closeEditorCtxMenu() { editorCtxMenu = { ...editorCtxMenu, open: false } }

  function setEditorMode(mode: 'edit' | 'annotate') {
    editorMode = mode
    if (mode === 'edit') session.editor?.focus()
  }

  function toggleLoop() {
    if (session.loopRegion) {
      session.loopRegion = null
      session.timeline?.setLoopRegion(null)
      media.multiPlayer.setLoop(null)
      return
    }
    // Prefer active timeline drag selection, then selected bar
    if (session.timelineSelection) {
      session.loopRegion = { ...session.timelineSelection }
    } else if (session.selectedId) {
      const bar = session.timelineData.bars.find(b => b.nodeId === session.selectedId)
      if (bar && bar.start != null && bar.end != null) {
        session.loopRegion = { start: bar.start, end: bar.end }
      }
    }
    session.timeline?.setLoopRegion(session.loopRegion)
    media.multiPlayer.setLoop(session.loopRegion)
    if (session.loopRegion) {
      media.multiPlayer.seek(session.loopRegion.start)
      media.multiPlayer.play()
    }
  }

  const tierEditing = createTierEditing(session, {
    pushTimelineData: _pushTimelineData,
    ensureWordTier,
    checkGapWarnings: _checkGapWarnings,
    resolveTierConstraint,
    autoPopulateChildTiers: _autoPopulateChildTiers,
    get showGlosses() { return showGlosses },
    set showGlosses(value) { showGlosses = value },
    ensureLinguisticType,
  })

let patternSchemaDlgOpen = $state(false)
  let vocabDlgOpen = $state(false)
  let lingTypeDlgOpen = $state(false)
  let symbolDlgOpen = $state(false)
  let preferencesDlgOpen = $state(false)

  const timelineEditing = createTimelineEditing(session, {
    setTimecode: _setTimecode,
    get multiPlayer() { return media.multiPlayer },
    resolveTierVocabulary,
    get patternTools() { return patternTools },
    get pluginHost() { return pluginHost },
    get collab() { return collaboration.manager },
    get videoTracks() { return videoTracks },
    syncTimeKeeperFromDoc: _syncTimeKeeperFromDoc,
    recomputeWarnings: _recomputeWarnings,
    pushTimelineData: _pushTimelineData,
    get tierEditing() { return tierEditing },
    resolveTierConstraint,
  })

  function closeAnyOpenDlg() {
    tierEditing.closeTierDialogs()
    if (interchange.eafImportDlg.open)     interchange.eafImportDlg     = { ...interchange.eafImportDlg,     open: false }
    patternSchemaDlgOpen     = false
    vocabDlgOpen           = false
    lingTypeDlgOpen        = false
    symbolDlgOpen          = false
    preferencesDlgOpen     = false
    videoTracks.mappingDialogTrackSet = null
    videoTracks.vizDialogOpen       = false
    tlSettingsOpen         = false
    tlGearMenuPos          = null
  }

  const _anyDlgOpen = () =>
    tierEditing.anyTierDialogOpen() || interchange.eafImportDlg.open ||
    patternSchemaDlgOpen || vocabDlgOpen || lingTypeDlgOpen || symbolDlgOpen || preferencesDlgOpen ||
    videoTracks.mappingDialogTrackSet !== null || videoTracks.vizDialogOpen || tlSettingsOpen

  // Auto-populate direct time_subdivision/symbolic_subdivision child tiers when a parent annotation is added.
  // Called from the annotation:add observer; safe to call recursively (each level
  // checks for existing children before adding).
  function _autoPopulateChildTiers(ann: Annotation): void {
    // annotation:add also fires when undo/redo restores an annotation. The stack item
    // restores whatever children existed; writing here would be captured onto the
    // wrong undo/redo stack mid-operation.
    if (_isUndoRedo()) return
    const tierId = ann.features.tierId as string | undefined
    if (!tierId) return
    const childTiers = store.allTiers().filter(t => {
      if (t.parentTierId !== tierId) return false
      const c = store.resolveTierConstraint(t.id)
      return c === 'time_subdivision' || c === 'symbolic_subdivision' || c === 'symbolic_association'
    })
    if (childTiers.length === 0) return
    store.transact(() => {
      for (const ct of childTiers) {
        if (store.getOrderedAnnotations(ct.id, ann.id).length > 0) continue
        const c = store.resolveTierConstraint(ct.id)
        if (c === 'symbolic_subdivision' || c === 'symbolic_association') {
          store.addAnnotation('', [], { tierId: ct.id, parentAnnId: ann.id })
        } else {
          const pt = resolveAnnTime(ann.id)
          if (!pt) continue
          store.addAnnotation('', [timeAnchor(pt.start, pt.end)], { tierId: ct.id, parentAnnId: ann.id })
        }
      }
    })
  }

  const barMenu = createBarMenu(session, {
    pushTimelineData: _pushTimelineData,
    handleCommitBars: timelineEditing.handleCommitBars,
    entityTools,
  })

  // Handlers

  function _syncTimeKeeperFromDoc(doc: Node) {
    timeKeeper.clearRegistrations()
    doc.forEach((node: Node) => {
      const s: number | null = node.attrs?.startTimeSeconds
      const e: number | null = node.attrs?.endTimeSeconds
      const id: string | null = node.attrs?.id
      if (s != null && e != null && id) timeKeeper.register(id, s, e)
    })
    timeKeeper.seek(timeKeeper.getTime())
  }

  const docFile = createDocumentFile(session, {
    media,
    artifactTools,
    settleUnsavedWork: unsaved.settleUnsavedWork,
    get filecontroller() { return filecontroller },
    get interchange() { return interchange },
    syncTimeKeeperFromDoc: _syncTimeKeeperFromDoc,
    recomputeWarnings: _recomputeWarnings,
    get undoManager() { return undoManager },
    documentIsClean: unsaved.documentIsClean,
    get videoTracks() { return videoTracks },
    get audio() { return audio },
    get mediaResolver() { return mediaResolver },
    get recoveryWriter() { return unsaved.recoveryWriter },
    get recoveryId() { return unsaved.recoveryId },
    reportUnmetPlugins: _reportUnmetPlugins,
    get unsavedWork() { return unsaved.tracker },
  })
  const mediaResolver = new MediaResolver()

  const filecontroller = new FileController(untrack(() => platform), {
    mayReplaceDocument: () => unsaved.settleUnsavedWork('opening another document'),
    onImported(result: ImportResult, _filename: string, _formatId: string) {
      const newDoc = schema.nodeFromJSON(result.docJSON)
      store.loadJSON(result.storeData)
      if (result.tokenTimes) store.loadTokenTimes(result.tokenTimes)
      docFile.applyNewDoc(newDoc, result.tokens)
      for (const sug of result.suggestions ?? []) store.addSuggestion(sug.change, sug.authorId, sug.note, sug.id)
      if (result.transcriptFont) session.transcriptFont = store.getTranscriptFont()
      if (result.language) session.documentLanguage = result.language
      _reportUnmetPlugins()
    },
    onEafText(text: string, filePath: string | null) {
      try {
        const eaf = parseXML(text)
        interchange.eafImportDlg = { open: true, eaf, eafFilePath: filePath }
      } catch (err) {
        console.error('Failed to load EAF:', err)
        void notify('Could not load file — invalid EAF format.')
      }
    },
    async onMumoBytes(bytes: Uint8Array, _filename: string, path?: string | null) {
      try {
        await docFile.loadMumoBytes(bytes, path ?? null)
        // Environment-level plugins: the opened document's own project
        // directory may provide plugins (mumo.plugins.json) — sync them
        // (with the per-directory trust gate) now that the doc is in.
        void userPlugins.syncEnvPlugins(path).finally(_reportUnmetPlugins)
      } catch (err) {
        console.error('Failed to load .mumo:', err)
        void notify(err instanceof NewerFormatError ? err.message : 'Could not load file — invalid .mumo format.')
      }
    },
  })

  filecontroller
    .registerImporter({
      id: 'mmeaf', label: 'MMEAF', extensions: ['mmeaf'],
      import(text) {
        const p = parseMMEAF(text)
        return { docJSON: p.doc as object, storeData: { annotations: p.annotations, tiers: p.tiers, vocabularies: p.vocabularies, linguisticTypes: p.linguisticTypes, patternSchemas: p.patternSchemas, patterns: p.patterns, participants: p.participants, symbolDefs: p.symbolDefs, entities: p.entities, artifacts: p.artifacts, relations: p.relations, pluginData: p.pluginData }, tokens: p.tokens, tokenTimes: p.tokenTimes, transcriptFont: p.transcriptFont, suggestions: p.suggestions }
      },
    })
    .registerImporter({
      id: 'mmetf', label: 'MMEAF template', extensions: ['mmetf'], isTemplate: true,
      import(text) {
        const p = parseMMETF(text)
        return { docJSON: p.doc as object, storeData: { annotations: p.annotations, tiers: p.tiers, vocabularies: p.vocabularies, linguisticTypes: p.linguisticTypes, patternSchemas: p.patternSchemas, patterns: p.patterns, participants: p.participants, symbolDefs: p.symbolDefs, entities: p.entities, artifacts: p.artifacts, relations: p.relations, pluginData: p.pluginData }, tokens: p.tokens, tokenTimes: p.tokenTimes, transcriptFont: p.transcriptFont }
      },
    })
    .registerImporter({
      id: 'json', label: 'JSON', extensions: ['json'],
      import(text) {
        const data = JSON.parse(text) as { doc: object; [k: string]: unknown }
        const tokens = data.tokens as import('@mumo/core').TokenRecord[] | undefined
        return { docJSON: data.doc, storeData: data as never, ...(tokens !== undefined ? { tokens } : {}) }
      },
    })
    .registerExporter({
      id: 'mmeaf', label: 'MMEAF', extension: 'mmeaf',
      export({ docJSON, store: s, tokenStore: ts, opts }) {
        return emitMMEAF(docJSON as never, s, {
          ...(opts?.language !== undefined ? { language: opts.language } : {}),
          ...(opts?.mediaUrl !== undefined ? { mediaUrl: opts.mediaUrl } : {}),
          ...(opts?.mimeType ? { mimeType: opts.mimeType } : {}),
          ...(opts?.mediaHash ? { mediaHash: opts.mediaHash } : {}),
          ...(opts?.timeOriginMs !== undefined ? { timeOrigin: opts.timeOriginMs } : {}),
          ...(ts ? { tokenStore: ts } : {}),
          ...(opts?.includeTokenTiers && ts ? { includeWords: true } : {}),
          ...(opts?.additionalMedia?.length ? { additionalMedia: opts.additionalMedia.map(m => ({
            mediaUrl: m.mediaUrl,
            ...(m.mimeType ? { mimeType: m.mimeType } : {}),
            ...(m.mediaHash ? { mediaHash: m.mediaHash } : {}),
            ...(m.timeOriginMs !== undefined ? { timeOrigin: m.timeOriginMs } : {}),
          })) } : {}),
          pitchConfig: audio.buildPitchConfig(),
        }, ts)
      },
    })
    .registerExporter({
      id: 'mmetf', label: 'MMEAF template', extension: 'mmetf', isTemplate: true,
      export({ store: s }) { return emitMMETF(s) },
    })
    .registerExporter({
      id: 'eaf', label: 'EAF', extension: 'eaf',
      export({ docJSON, store: s, tokenStore: ts, opts }) {
        return emitEAF(docJSON as never, s, {
          ...(opts?.language !== undefined ? { language: opts.language } : {}),
          ...(opts?.mediaUrl !== undefined ? { mediaUrl: opts.mediaUrl } : {}),
          ...(opts?.mimeType ? { mimeType: opts.mimeType } : {}),
          ...(opts?.mediaHash ? { mediaHash: opts.mediaHash } : {}),
          ...(opts?.timeOriginMs !== undefined ? { timeOrigin: opts.timeOriginMs } : {}),
          ...(ts ? { tokenStore: ts } : {}),
          ...(opts?.includeTokenTiers && ts ? { includeWords: true } : {}),
          ...(opts?.additionalMedia?.length ? { additionalMedia: opts.additionalMedia.map(m => ({
            mediaUrl: m.mediaUrl,
            ...(m.mimeType ? { mimeType: m.mimeType } : {}),
            ...(m.mediaHash ? { mediaHash: m.mediaHash } : {}),
            ...(m.timeOriginMs !== undefined ? { timeOrigin: m.timeOriginMs } : {}),
          })) } : {}),
          ...(opts?.headerProperties?.length ? { headerProperties: opts.headerProperties } : {}),
        })
      },
    })
    .registerExporter({
      id: 'etf', label: 'EAF template', extension: 'etf', isTemplate: true,
      export({ store: s }) { return emitETF(s) },
    })
    .registerExporter({
      id: 'json', label: 'JSON', extension: 'json', mimeType: 'application/json',
      export({ docJSON, store: s }) {
        return JSON.stringify({ version: 1, doc: docJSON, ...s.toJSON() }, null, 2)
      },
    })
    .registerExporter({
      id: 'vtt', label: 'WebVTT', extension: 'vtt', mimeType: 'text/vtt',
      export({ docJSON }) { return emitVTT(docJSON as never) },
    })
    .registerExporter({
      id: 'txt', label: 'Plain text', extension: 'txt', mimeType: 'text/plain',
      export({ docJSON }) { return emitTXT(docJSON as never) },
    })
    .registerExporter({
      id: 'csv', label: 'CSV', extension: 'csv', mimeType: 'text/csv',
      export({ docJSON, store: s }) { return emitCSV(docJSON as never, s) },
    })

  function _syncSymbolicAnnotations(doc: Node): void {
    if (_isUndoRedo()) return
    const symbolicTiers = store.allTiers().filter(tier =>
      !tier.parentTierId && store.resolveTierConstraint(tier.id) === 'symbolic_association' &&
      !!tier.participant
    )
    if (symbolicTiers.length === 0) return

    const coverage = _getSymbolicCoverage()

    store.transact(() => {
      for (const tier of symbolicTiers) {
        let covered = coverage.get(tier.id)
        if (!covered) { covered = new SvelteSet(); coverage.set(tier.id, covered) }

        const tierParticipant = tier.participant  // undefined for no-participant gloss tiers
        doc.forEach((block: Node) => {
          if (block.type.name !== 'utterance') return
          if (tierParticipant && block.attrs.participant !== tierParticipant) return
          const uttId = block.attrs.id as string
          if (!covered!.has(uttId)) {
            store.addAnnotation('', [], { tierId: tier.id, blockNodeId: uttId })
            covered!.add(uttId)
          }
        })
      }
    })
  }

  function _applyInsertionHeuristics(doc: Node, meta: ControllerMeta) {
    const { newIds, shrunkBlocks, removedIds } = meta
    if (newIds.size === 0 && shrunkBlocks.size === 0 && removedIds.size === 0) return
    const getTime = (id: string) => {
      const t = store.getTokenTime(id)
      if (t?.start == null || t?.end == null) return undefined
      return { start: t.start, end: t.end }
    }
    const setTime = (id: string, s: number, e: number) => store.setTokenTime(id, s, e)
    store.transact(() => {
      doc.forEach((block: Node) => {
        if (block.type.name !== 'utterance') return
        const blockId = block.attrs.id as string
        const tokens = tokenStore.getUttTokens(blockId)
        if (tokens.some(t => newIds.has(t.id)))
          applyInsertionHeuristic(tokens, store, newIds, block.attrs.startTimeSeconds, block.attrs.endTimeSeconds)
        if (shrunkBlocks.has(blockId)) {
          const parentStart: number | null = block.attrs.startTimeSeconds
          const parentEnd:   number | null = block.attrs.endTimeSeconds
          if (parentStart !== null && parentEnd !== null) {
            healPromotedBlock(tokens, parentStart, parentEnd, getTime, setTime)
            // After healing, ensure edge tokens are sentinels if the block retains any timing.
            // Handles the fragment where a sentinel edge token was deleted and its neighbor
            // has no stored time — promote it to a new sentinel so the block stays anchored.
            const nonWs = tokens.filter(t => t.kind !== 'ws')
            if (nonWs.length > 0 && nonWs.some(t => store.getTokenTime(t.id) !== undefined)) {
              const first = nonWs[0]!
              const last  = nonWs[nonWs.length - 1]!
              if (!store.getTokenTime(first.id)) setTime(first.id, parentStart, parentStart)
              if (!store.getTokenTime(last.id))  setTime(last.id, parentEnd, parentEnd)
            }
          }
        }
      })
      // Remove annotations whose parent token was deleted
      for (const tokenId of removedIds) {
        for (const ann of store.childrenOf(tokenId)) {
          store.removeAnnotation(ann.id)
        }
      }
    })
  }

  function handleDocChange(doc: Node, editorState: EditorState) {
    session.currentDoc = doc  // plain assignment — no Svelte reactivity
    // Update synchronously so syncStore()'s queueMicrotask(_pushTimelineData) sees
    // the correct doc when it fires after all Yjs observers complete (e.g. after undo).
    session.timelineDoc = doc
    gutterRef?.refresh(doc)
    // Symbolic annotation sync must be synchronous: runs in the same JS task as the
    // PM→Yjs transaction so the UndoManager groups them into one undo entry.
    _syncSymbolicAnnotations(doc)
    if (session.isDragging) {
      if (_timelineTimer !== null) { clearTimeout(_timelineTimer); _timelineTimer = null }
      return
    }
    // Run time heuristics synchronously so they group with the PM change in the same undo step.
    // Skip during undo/redo: the restored state is already correct; healing would overwrite it.
    if (!_isUndoRedo()) {
      const meta = controllerKey.getState(editorState) ?? { newIds: new Set(), shrunkBlocks: new Set(), removedIds: new Set() }
      _applyInsertionHeuristics(doc, meta)
    }
    // Debounce the heavier visual ops.
    const structuralChange = doc.childCount !== docFile.lastDocNodeCount
    if (_timelineTimer !== null) clearTimeout(_timelineTimer)
    _timelineTimer = setTimeout(() => {
      docFile.lastDocNodeCount = doc.childCount
      if (structuralChange) _syncTimeKeeperFromDoc(doc)
      _checkGapWarnings(doc)
      _pushTimelineData()
    }, 150)
  }

  const userPlugins = createUserPlugins(session, {
    pluginHost,
    savePrefs: _saveAppPrefs,
    onStatusChange: _recomputeWarnings,
  })

  // Populate timeKeeper from the initial doc.
  _syncTimeKeeperFromDoc(initialDoc)

  timeKeeper.onActiveChange((added) => {
    if (!media.isPlaying || added.length === 0) return
    const scrollEl = editorScrollEl
    if (!scrollEl) return
    const id = added[0]!
    const el = scrollEl.querySelector<HTMLElement>(`[data-id="${id}"]`)
    if (!el) return
    const elRect = el.getBoundingClientRect()
    const containerRect = scrollEl.getBoundingClientRect()
    const elTopInView = elRect.top - containerRect.top
    const elBottomInView = elRect.bottom - containerRect.top
    if (elBottomInView > scrollEl.clientHeight || elTopInView < 0) {
      scrollEl.scrollTo({ top: scrollEl.scrollTop + elTopInView - 40, behavior: 'smooth' })
    }
  })

  const images = createImageTools(session, {
    multiPlayer: media.multiPlayer,
  })

  /** A PM selection as a PENDING word-range anchor — pure data, no mark
   *  created yet; the suggestion:pre-accept hook converts it to a real mark
   *  only when the suggestion is accepted. A word range lives in ONE
   *  utterance: a selection that runs on into the next is cut at the end
   *  of the first it has words in. Null when it covers no word tokens. */
  function wordRangeForSelection(range: { from: number; to: number }): { type: 'word-range'; fromWordId: ID; toWordId: ID } | null {
    const v = session.editor?.getView()
    if (!v) return null
    let fromWordId: string | null = null
    let toWordId: string | null = null
    v.state.doc.forEach((utt, uttPos) => {
      const uttId = utt.attrs?.id as string | undefined
      if (!uttId || fromWordId) return
      const base = uttPos + 1
      const uttEnd = base + utt.content.size
      if (range.from > uttEnd || range.to < base) return
      for (const tok of tokenStore.getUttTokens(uttId)) {
        if (tok.kind !== 'word') continue
        const tokFrom = base + tok.startOffset
        const tokTo   = base + tok.endOffset
        if (tokFrom < range.to && tokTo > range.from) {
          if (!fromWordId) fromWordId = tok.id
          toWordId = tok.id
        }
      }
    })
    return fromWordId && toWordId ? { type: 'word-range', fromWordId, toWordId } : null
  }

  function createTextletFromSelection() {
    const range = session.editor?.getSelectionRange()
    if (!range) return
    if (session.suggestMode) {
      const wordRange = wordRangeForSelection(range)
      if (!wordRange) return
      const ann: Annotation = { id: newId(), type: '', anchors: [wordRange], features: {} }
      store.addSuggestion({ type: 'textlet:add', annotation: ann }, 'user:local')
      return
    }
    const markId = newId()
    // Wrap both in one Yjs transaction so undo is a single step.
    // The inner ydoc.transact inside dispatchTransaction collapses into the outer USER_ORIGIN one.
    store.transact(() => {
      session.editor?.addAnnotationMarkToRange(markId, range.from, range.to, true)
      store.addAnnotation('', [{ type: 'mark', markId }])
    })
  }

  // ── Commands ───────────────────────────────────────────────────────────────
  // The app's own commands (the registry itself is made near the top).
  // Registration order is the order keys are tried in within a scope (see
  // CommandRegistry.handleKey), so it is kept as it was when each key was a
  // branch of the keydown handler.
  const _actionLabel = (id: ActionId): string => ACTION_DEFS.find(def => def.id === id)?.label ?? id
  function _toggleGuides() { showGuides = showLeftGuide || showSepGuide || showRightGuide }
  commands.registerAll([
    // File
    { id: 'file:newWindow', title: 'New', run: () => { if (desktop) void desktop.newWindow(); else window.open(location.href, '_blank') } },
    { id: 'file:new', title: 'New', run: () => { void docFile.newDoc() } },
    { id: 'file:open', title: 'Open…', run: () => { void docFile.openAny() } },
    { id: 'file:openMumo', title: 'Open .mumo…', run: () => { void docFile.loadMumo() } },
    { id: 'file:openMMEAF', title: 'Open MMEAF…', run: () => { void interchange.loadMMEAF() } },
    { id: 'file:openEAF', title: 'Open EAF…', run: () => { void interchange.loadEAF() } },
    { id: 'file:openJSON', title: 'Open JSON…', run: () => { void interchange.loadJSON() } },
    { id: 'media:loadMedia', title: 'Load media…', run: () => { session.linkedMediaOpen = true } },
    { id: 'media:linkMedia', title: 'Link media file…', run: () => { session.linkedMediaOpen = true } },
    { id: 'file:addArtifact', title: 'Add artifact…', run: () => { void artifactTools.addFile() } },
    {
      id: 'file:save', title: 'Save', binding: 'save',
      label: () => `Save${filecontroller.currentFilename ? ` (${filecontroller.currentFilename})` : ''}${unsaved.documentUnsaved ? ' •' : ''}`,
      run: () => { void unsaved.saveDocument() },
    },
    { id: 'file:saveAs', title: 'Save As…', run: () => { void docFile.saveMumoAs() } },
    { id: 'file:saveMMEAF', title: 'Save MMEAF', run: () => { interchange.saveMMEAF() } },
    { id: 'file:saveEAF', title: 'Save EAF', run: () => { interchange.saveEAF(false) } },
    { id: 'file:saveEAFWithTokens', title: 'With token tiers', run: () => { interchange.saveEAF(true) } },
    { id: 'file:saveJSON', title: 'Save JSON', run: () => { void interchange.saveJSON() } },
    { id: 'file:exportVTT', title: 'Export .vtt (subtitles)', run: () => { interchange.exportVTT() } },
    { id: 'file:exportTXT', title: 'Export .txt (transcript)', run: () => { interchange.exportTXT() } },
    { id: 'file:exportCSV', title: 'Export .csv (transcript + annotations)', run: () => { interchange.exportCSV() } },
    { id: 'file:openTemplate', title: 'Open template…', run: () => { void interchange.openTemplate() } },
    { id: 'file:saveTemplate', title: 'Save template', run: () => { interchange.saveTemplate() } },
    { id: 'file:saveETF', title: 'Save ETF', run: () => { interchange.saveETF() } },
    { id: 'file:saveMMETF', title: 'Save MMETF', run: () => { interchange.saveMMETF() } },
    { id: 'file:applyTemplate', title: 'Apply template…', run: () => { void interchange.applyTemplate() } },
    { id: 'file:setLanguage', title: 'Language…', label: () => `Language: ${session.documentLanguage}`, run: () => { void interchange.setLanguage() } },
    { id: 'tracks:importCOCO', title: 'Import COCO JSON…', run: () => { void videoTracks.importTracksCoco() } },
    { id: 'tracks:importMOT', title: 'Import MOT CSV…', run: () => { void videoTracks.importTracksMot() } },
    { id: 'plugins:manage', title: 'Plugins…', run: () => { userPlugins.dialogOpen = true } },
    { id: 'collaborate:start', title: 'Start collaboration…', enabled: () => collaboration.collabStatus === 'off', run: () => { collaboration.openDialog() } },
    { id: 'window:close-requested', title: 'Close window', run: () => { void docFile.requestClose() } },

    // Playback and audio mix
    { id: 'playback:speedUp', title: _actionLabel('speed_up'), binding: 'speed_up', alsoKey: e => e.ctrlKey && e.key === '+', run: () => { transport.stepSpeedUp() } },
    { id: 'playback:speedDown', title: _actionLabel('speed_down'), binding: 'speed_down', alsoKey: e => e.ctrlKey && e.key === '-', run: () => { transport.stepSpeedDown() } },
    { id: 'audio:soloNext', title: _actionLabel('solo_next_track'), binding: 'solo_next_track', keyExclusive: true, run: () => { transport.soloNextTrack() } },
    { id: 'audio:soloPrev', title: _actionLabel('solo_prev_track'), binding: 'solo_prev_track', keyExclusive: true, run: () => { transport.soloPrevTrack() } },
    { id: 'audio:unmuteAll', title: _actionLabel('unmute_all_tracks'), binding: 'unmute_all_tracks', keyExclusive: true, run: () => { transport.unmuteAllTracks() } },
    { id: 'playback:toggleGlobal', title: _actionLabel('play_pause_global'), binding: 'play_pause_global', keyExclusive: true, run: () => { transport.togglePlay() } },
    { id: 'playback:loopUtterance', title: _actionLabel('loop_play'), binding: 'loop_play', keyExclusive: true, run: () => { transport.toggleLoopPlay() } },
    {
      id: 'playback:stopLoop', title: _actionLabel('stop_loop_play'), binding: 'stop_loop_play', keyExclusive: true,
      run: () => { media.multiPlayer.pause(); session.loopRegion = null; session.timeline?.setLoopRegion(null); media.multiPlayer.setLoop(null) },
    },
    { id: 'playback:nextUtterance', title: _actionLabel('next_utterance'), binding: 'next_utterance', keyExclusive: true, run: () => { transport.playNextUtt() } },
    { id: 'playback:prevUtterance', title: _actionLabel('prev_utterance'), binding: 'prev_utterance', keyExclusive: true, run: () => { transport.playCurrentOrPrevUtt() } },

    // View
    { id: 'view:toggleTranscript', title: 'Transcript', binding: 'toggle_transcript', checked: () => showTranscript, run: () => { showTranscript = !showTranscript } },
    { id: 'view:toggleInspector', title: 'Tool panel', binding: 'toggle_inspector', checked: () => session.showInspector, run: () => { session.showInspector = !session.showInspector } },
    { id: 'view:toggleGlosses', title: 'Show glosses', binding: 'toggle_glosses', checked: () => showGlosses, run: () => { showGlosses = !showGlosses; setGlossesVisible(showGlosses) } },
    { id: 'view:toggleMentions', title: 'Show entity mentions', checked: () => showRepresentations, run: () => { showRepresentations = !showRepresentations; setRepresentationsVisible(showRepresentations) } },
    { id: 'view:toggleUttTiers', title: 'Show utt. tier names', binding: 'toggle_utt_tiers', checked: () => showUttTierNames, run: () => { showUttTierNames = !showUttTierNames; setUttTiersVisible(showUttTierNames) } },
    {
      id: 'view:guidesAll', title: 'Show all', checked: () => showLeftGuide && showSepGuide && showRightGuide,
      run: () => {
        const allOn = showLeftGuide && showSepGuide && showRightGuide
        showLeftGuide = !allOn; showSepGuide = !allOn; showRightGuide = !allOn
        showGuides = !allOn
      },
    },
    { id: 'view:guideLeft', title: 'Left margin', checked: () => showLeftGuide, run: () => { showLeftGuide = !showLeftGuide; _toggleGuides() } },
    { id: 'view:guideSeparator', title: 'Column separator', checked: () => showSepGuide, run: () => { showSepGuide = !showSepGuide; _toggleGuides() } },
    { id: 'view:guideRight', title: 'Right margin', checked: () => showRightGuide, run: () => { showRightGuide = !showRightGuide; _toggleGuides() } },
    { id: 'view:showStartTime', title: 'Start time', checked: () => showStartTime, run: () => { showStartTime = !showStartTime } },
    { id: 'view:showEndTime', title: 'End time', checked: () => showEndTime, run: () => { showEndTime = !showEndTime } },
    ...[0, 1, 2, 3].map((n): AppCommand => ({
      id: `view:timeDecimals:${n}`, title: String(n), checked: () => timeDecimals === n,
      run: () => { timeDecimals = n; session.editor?.setTimeDecimals(n) },
    })),
    { id: 'view:toggleVideoInfo', title: 'Info', checked: () => showVideoInfo, run: () => { showVideoInfo = !showVideoInfo } },
    { id: 'view:trackViz', title: 'Video annotations…', run: () => { videoTracks.vizDialogOpen = true } },
    { id: 'view:collection', title: 'Collections', run: () => { if (isElectron) session.currentView = session.currentView === 'collection' ? 'editor' : 'collection' } },

    // Edit
    { id: 'edit:undo', title: 'Undo', run: () => { undoManager.undo() } },
    { id: 'edit:redo', title: 'Redo', run: () => { undoManager.redo() } },
    { id: 'edit:insertVisualization', title: 'Insert visualization', run: () => { images.insertVisualizationBlock() } },
    { id: 'edit:insertComment', title: 'Insert comment', run: () => { images.insertCommentBlock() } },
    { id: 'edit:participants', title: 'Participants…', run: () => { tierEditing.participantsDlgOpen = true } },
    { id: 'edit:tiers', title: 'Tiers…', run: () => { tierEditing.uttTiersDlgOpen = true } },
    { id: 'edit:preferences', title: 'Preferences…', run: () => { preferencesDlgOpen = true } },
    { id: 'edit:toggleSuggest', title: 'Track changes', checked: () => session.suggestMode, run: () => { session.suggestMode = !session.suggestMode } },

    // Selection — their keys wait until Escape has dismissed what it can.
    { id: 'selection:createTextlet', title: _actionLabel('create_textlet'), binding: 'create_textlet', keyScope: 'global-late', run: () => { createTextletFromSelection() } },
    { id: 'selection:linkEntity', title: 'Link Entity…', binding: 'link_entity', keyScope: 'global-late', run: () => { entityTools.openEntityPicker() } },

    // Tier and Type
    { id: 'tier:newTier', title: 'New annotation tier…', run: () => { tierEditing.addTier() } },
    {
      id: 'tier:segment', title: 'Segment tiers…',
      enabled: () => session.tiers.some(t => !t.parentTierId && !isTokenLtId(t.linguisticTypeId)),
      run: () => { tierEditing.openSegmentTierDlg() },
    },
    { id: 'type:lingTypes', title: 'Linguistic types…', run: () => { lingTypeDlgOpen = true } },
    { id: 'type:vocabs', title: 'Vocabularies…', run: () => { vocabDlgOpen = true } },
    { id: 'type:entities', title: 'Entities…', run: () => { entityTools.dialogFocusId = null; entityTools.dialogOpen = true } },
    { id: 'type:patternSchemas', title: 'Pattern schemas…', run: () => { patternSchemaDlgOpen = true } },
    { id: 'type:symbols', title: 'Transcription symbols…', run: () => { symbolDlgOpen = true } },
    { id: 'help:shortcuts', title: 'Keyboard shortcuts', run: () => { session.openMenu = 'help' } },

    // Transport keys that only apply outside text fields (a bare letter or
    // Space must still type). The first whose key matches runs.
    { id: 'playback:toggle', title: _actionLabel('play_pause'), binding: 'play_pause', keyScope: 'outside-text', run: () => { transport.togglePlay() } },
    { id: 'playback:toggleLoop', title: _actionLabel('toggle_loop'), binding: 'toggle_loop', keyScope: 'outside-text', run: () => { toggleLoop() } },
    {
      id: 'timeline:cycleSnap', title: _actionLabel('cycle_snap'), binding: 'cycle_snap', keyScope: 'outside-text',
      run: () => {
        const cycle: Array<'off' | SnapMode> = ['off', ...SNAP_MODES]
        const next = cycle[(cycle.indexOf(snapMode) + 1) % cycle.length]!
        snapMode = next
        snapChannelId = null
        session.timeline?.setSnapEnabled(next !== 'off')
        if (next !== 'off') session.timeline?.setSnapMode(next)
        session.timeline?.setSnapChannel(null)
      },
    },
    { id: 'playback:play', title: _actionLabel('play'), binding: 'play', keyScope: 'outside-text', run: () => { media.multiPlayer.play() } },
    { id: 'playback:pause', title: _actionLabel('pause'), binding: 'pause', keyScope: 'outside-text', run: () => { media.multiPlayer.pause() } },
    { id: 'playback:skipBack', title: _actionLabel('skip_back'), binding: 'skip_back', keyScope: 'outside-text', run: () => { media.multiPlayer.pause(); transport.skip(-2) } },
    { id: 'playback:stepForward1s', title: _actionLabel('step_forward_1s'), binding: 'step_forward_1s', keyScope: 'outside-text', run: () => { transport.skip(1) } },
    { id: 'playback:stepBack1s', title: _actionLabel('step_back_1s'), binding: 'step_back_1s', keyScope: 'outside-text', run: () => { transport.skip(-1) } },
    { id: 'playback:frameForward', title: _actionLabel('frame_forward'), binding: 'frame_forward', keyScope: 'outside-text', run: () => { transport.skip(1 / 30) } },
    { id: 'playback:frameBack', title: _actionLabel('frame_back'), binding: 'frame_back', keyScope: 'outside-text', run: () => { transport.skip(-1 / 30) } },
    { id: 'playback:goToStart', title: _actionLabel('go_to_start'), binding: 'go_to_start', keyScope: 'outside-text', run: () => { void media.multiPlayer.seek(0) } },
    { id: 'playback:goToEnd', title: _actionLabel('go_to_end'), binding: 'go_to_end', keyScope: 'outside-text', run: () => { void media.multiPlayer.seek(media.mediaState?.duration ?? 0) } },
  ])
  if (import.meta.env.DEV) {
    commands.registerAll([
      { id: 'debug:showFps', title: 'Show Timeline FPS', checked: () => showFps, run: () => { showFps = !showFps } },
      { id: 'debug:decodeTiming', title: 'Decode timing overlay', checked: () => showDecodeDebug, run: () => { showDecodeDebug = !showDecodeDebug } },
      { id: 'debug:debugTray', title: 'Debug tray', checked: () => showDebugTray, run: () => { showDebugTray = !showDebugTray } },
    ])
  }
  const menus = $derived(withPluginCommands(
    appMenus({ fileOpen: _showFileOpen, collab: _collabCap !== 'none', dev: import.meta.env.DEV, mac: isMac }),
    pluginCommands,
  ))
</script>

<!-- Editor pane context menu -->
<TierDialogs {tierEditing} {audio} {participantInUse} />

{#if editorCtxMenu.open}
  <ContextMenu x={editorCtxMenu.x} y={editorCtxMenu.y} onclose={closeEditorCtxMenu} clamp={false}>
    {#if editorCtxMenu.linkEntity}
      {@const le = editorCtxMenu.linkEntity}
      <button onclick={() => { closeEditorCtxMenu(); entityTools.openEntityPickerAtPoint(le.clientX, le.clientY) }}>Link Entity… <span class="mb-kbd">Alt+E</span></button>
      <hr />
    {/if}
    <button onclick={closeEditorCtxMenu}>Close</button>
  </ContextMenu>
{/if}

<!-- Context menu -->

{#if barMenu.menu.open}
  <ContextMenu x={barMenu.menu.x} y={barMenu.menu.y} onclose={barMenu.close}>
    {#if barMenu.menu.uttParticipant !== null}
      {@const others = session.participants.filter(p => p.label !== barMenu.menu.uttParticipant)}
      {#if others.length > 0}
        {#each others as p (p.label)}
          <button onclick={() => barMenu.moveToParticipant(p.label)}>Move to {p.label}</button>
        {/each}
        <hr />
      {/if}
    {/if}
    {#if barMenu.menu.constraint === 'symbolic_subdivision'}
      <button onclick={barMenu.divideHere}>Divide here</button>
    {/if}
    {#if barMenu.menu.splitTime !== null}
      <button onclick={barMenu.splitAtPlayhead}>Split at playhead</button>
    {/if}
    {#if barMenu.menu.constraint === 'time_subdivision' && !barMenu.menu.isEdgeBar}
      <button onclick={barMenu.unsetTime}>Unset time</button>
    {/if}
    {#if barMenu.menu.canMakeInstant}
      <button onclick={barMenu.makeInstant}>Make instant (zero duration)</button>
    {/if}
    {#if store.getAnnotation(barMenu.menu.barId)}
      <hr />
      <button onclick={barMenu.editEventArgs}>Event arguments…</button>
    {/if}
  </ContextMenu>
{/if}

{#if userPlugins.dialogOpen}
  <PluginsDlg
    statuses={userPlugins.statuses}
    missing={missingPluginIds}
    onadd={() => void userPlugins.addPlugin()}
    onreload={(key) => void userPlugins.reloadPlugin(key)}
    ontoggle={(key, enabled) => void userPlugins.manager.setEnabled(key, enabled)}
    onremove={(key) => void userPlugins.removePlugin(key)}
    onrevoketrust={(dir) => userPlugins.revokeDirTrust(dir)}
    onclose={() => { userPlugins.dialogOpen = false }}
  />
{/if}

<EntityPopups {entityTools} />

<AskDlg />

{#if lingTypeDlgOpen}
  <LingTypeManagerDlg
    {store}
    lingTypes={session.lingTypes}
    vocabs={session.vocabs}
    onclose={() => lingTypeDlgOpen = false}
  />
{/if}

{#if videoTracks.mappingDialogTrackSet}
  <TrackMappingDlg
    trackSet={videoTracks.mappingDialogTrackSet}
    participants={interchange.participantsFromDoc()}
    onconfirm={videoTracks.confirmTrackMapping}
    onclose={() => videoTracks.mappingDialogTrackSet = null}
  />
{/if}

{#if videoTracks.vizDialogOpen}
  <TrackVizDlg
    trackSets={trackStore.allTrackSets()}
    hiddenTrackIds={videoTracks.trackHiddenIds}
    vizOptions={videoTracks.trackVizOptions}
    trackParticipants={(() => {
      const m = new SvelteMap<string, string>()
      for (const t of session.tiers) {
        if (t.trackRef && t.participant) m.set(t.trackRef.trackId, t.participant)
      }
      return m
    })()}
    onsetvisible={videoTracks._setTrackVisible}
    onsetviz={videoTracks._setVizOptions}
    onclose={() => videoTracks.vizDialogOpen = false}
  />
{/if}

{#if patternSchemaDlgOpen}
  <PatternSchemaDlg
    {store}
    patternSchemas={session.patternSchemas}
    vocabs={session.vocabs}
    onClose={() => patternSchemaDlgOpen = false}
  />
{/if}

{#if vocabDlgOpen}
  <VocabManagerDlg
    {store}
    vocabs={session.vocabs}
    onclose={() => vocabDlgOpen = false}
  />
{/if}

{#if symbolDlgOpen}
  <SymbolManagerDlg
    defs={store.getSymbolDefs()}
    onconfirm={(defs) => { store.setSymbolDefs(defs); symbolDefs = defs; symbolDlgOpen = false }}
    onclose={() => symbolDlgOpen = false}
  />
{/if}

{#if collaboration.dialogOpen}
  <CollabDlg
    serverUrl={COLLAB_SERVER}
    signalingUrl={SIGNAL_SERVER}
    capability={_collabCap}
    allowEmail={_collabAllowEmail}
    prefillName={collaboration.embedUser?.name ?? ''}
    prefillEmail={collaboration.embedUser?.email ?? ''}
    onhost={collaboration.hostSession}
    onjoin={collaboration.joinSession}
    onclose={() => collaboration.dialogOpen = false}
  />
{/if}

{#if collaboration.inviteDialogOpen && collaboration.collabRoomId}
  <InviteDlg
    roomId={collaboration.collabRoomId}
    inviteUrl={location.href}
    onclose={() => collaboration.inviteDialogOpen = false}
  />
{/if}

{#if collaboration.joinIdentityDialogOpen}
  <JoinIdentityDlg
    allowEmail={_collabAllowEmail}
    onjoin={collaboration.onJoinIdentity}
  />
{/if}

{#if preferencesDlgOpen}
  <PreferencesDlg
    transcriptFont={session.transcriptFont}
    userName={myAuthorId}
    preservePitch={mediaPreservePitch}
    theme={appTheme.choice}
    {keyBindings}
    onconfirm={(prefs: { transcriptFont: string; userName: string; preservePitch: boolean; theme: Theme; keyBindings: KeyBindings }) => {
      setTranscriptFont(prefs.transcriptFont)
      const patch: AppPrefsPatch = {}
      if (prefs.userName !== undefined) {
        const name = prefs.userName.trim() || 'Anonymous'
        localStorage.setItem('mumolia:userName', name)
        myAuthorId = name
        patch.userName = name
      }
      if (prefs.preservePitch !== mediaPreservePitch) {
        mediaPreservePitch = prefs.preservePitch
        localStorage.setItem('mumolia:preservePitch', String(prefs.preservePitch))
        media.multiPlayer.setPreservePitch(prefs.preservePitch)
        patch.preservePitch = prefs.preservePitch
      }
      if (prefs.theme !== appTheme.choice) {
        appTheme.choice = prefs.theme
        localStorage.setItem('mumolia:theme', prefs.theme)
      }
      if (prefs.keyBindings) {
        keyBindings = prefs.keyBindings
        patch.keyBindings = prefs.keyBindings
      }
      if (Object.keys(patch).length) void _saveAppPrefs(patch)
      preferencesDlgOpen = false
    }}
    onclose={() => preferencesDlgOpen = false}
  />
{/if}

{#if timelineEditing.editAnnPopover.open}
  <EditAnnPopover
    x={timelineEditing.editAnnPopover.x}
    y={timelineEditing.editAnnPopover.y}
    currentValue={timelineEditing.editAnnPopover.value}
    vocabId={timelineEditing.editAnnPopover.vocabId}
    vocabs={session.vocabs}
    oncommit={timelineEditing.commitEditAnn}
    onclose={timelineEditing.closeEditAnn}
  />
{/if}

{#if interchange.applyTemplateDlgOpen && interchange.applyTemplateDlgData}
  <ApplyTemplateDlg
    conflicts={interchange.applyTemplateDlgData.conflicts}
    preview={interchange.applyTemplateDlgData.preview}
    onconfirm={() => interchange.applyTemplateDlgData!.applyFn(store)}
    onclose={() => { interchange.applyTemplateDlgOpen = false }}
  />
{/if}

{#if interchange.eafImportDlg.open && interchange.eafImportDlg.eaf}
  <EafImportDlg
    eaf={interchange.eafImportDlg.eaf}
    projectConfig={store.getTokenizerConfig()}
    onconfirm={interchange.commitEafImport}
    onclose={() => interchange.eafImportDlg = { ...interchange.eafImportDlg, open: false }}
  />
{/if}

<svelte:window onkeydown={(e) => {
  const _target      = e.target as HTMLElement
  const inPMEditor   = !!_target.closest?.('.ProseMirror')
  const inNativeInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(_target.tagName)

  // Undo/redo — not rebindable; always route to PM unless already inside PM or native input.
  // e.key is 'Z' when Shift is held, so compare lowercased or Ctrl+Shift+Z never matches.
  const _undoKey = e.key.toLowerCase()
  if ((e.ctrlKey || e.metaKey) && (_undoKey === 'z' || _undoKey === 'y') && !e.altKey) {
    if (!inNativeInput && !inPMEditor) {
      e.preventDefault()
      if (_undoKey === 'z' && !e.shiftKey) {
        undoManager.undo()
      } else {
        undoManager.redo()
      }
    }
  }
  if (commands.handleKey(e, 'global', keyBindings) === 'exclusive') return
  if (e.key === 'Escape') {
    // Layered Esc: one keypress dismisses exactly ONE thing, topmost first —
    // something that already handled this Esc (e.g. the transcript editor's
    // own exit-edit-mode keymap), then menus, then open dialogs/context
    // menus, then an armed fill mode. Never fall through.
    if (e.defaultPrevented) return
    if (session.openMenu) { session.openMenu = null; return }
    if (editorCtxMenu.open || tierEditing.ctxMenu.open || barMenu.menu.open || _anyDlgOpen()) {
      const focused = document.activeElement as HTMLElement | null
      if (focused && (focused.tagName === 'INPUT' || focused.tagName === 'TEXTAREA')) {
        focused.blur()
        return
      }
      closeEditorCtxMenu()
      tierEditing.closeCtxMenu()
      barMenu.close()
      closeAnyOpenDlg()
      return
    }
    if (session.slotFillMode) { patternTools.handleCancelSlotFill(); return }
    if (session.pluginPick) { pluginHost.cancelPick(); return }
    if (editorMode === 'edit' && (e.target as HTMLElement).isContentEditable) {
      setEditorMode('annotate')
    }
  }
  commands.handleKey(e, 'global-late', keyBindings)
  // Plugin commands (e.g. event stamping) — after built-ins so those win.
  if (!inNativeInput) {
    for (const cmd of pluginCommands) {
      if (cmd.hotkey && cmd.enabled?.() !== false && matchesHotkey(e, cmd.hotkey)) { e.preventDefault(); cmd.run(); break }
    }
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 's' && !inNativeInput) {
    e.preventDefault(); patternTools.createSequenceFromSelection()
  }
  const inText = _target.isContentEditable || inNativeInput
  if (matchKey(e, 'mode_edit') && editorMode === 'annotate' && (!inText || inPMEditor)) {
    e.preventDefault(); setEditorMode('edit')
  }
  if (matchKey(e, 'mode_annotate') && editorMode === 'edit' && (!inText || inPMEditor)) {
    e.preventDefault(); setEditorMode('annotate')
  }
  if (editorMode === 'annotate' && inPMEditor && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
    _jiggleModeSwitch()
  }
  if (!inText) {
    if (editorMode === 'annotate' && patternTools.selectedPatternId && !e.ctrlKey && !e.altKey && !e.metaKey
             && e.key >= '1' && e.key <= '9') {
      const slotIdx = parseInt(e.key) - 1
      const pattern = session.patterns.find(f => f.id === patternTools.selectedPatternId)
      const schema = pattern ? session.patternSchemas.find(s => s.id === pattern.schemaId) : null
      const slotSchema = schema?.slots[slotIdx]
      if (slotSchema) {
        e.preventDefault()
        patternTools.handleRequestSlotFill(patternTools.selectedPatternId, slotSchema.id, slotSchema.anchorKind, slotSchema.tierId)
      }
    }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && session.selectedId) {
      if (store.getAnnotation(session.selectedId)) {
        e.preventDefault()
        store.removeAnnotation(session.selectedId)
        session.selectedId = null
        session.timeline?.setSelectedId(null)
      }
    }
    else if (commands.handleKey(e, 'outside-text', keyBindings, { firstOnly: true })) { /* a transport key */ }
    else {
      const combo = normalizeKeyEvent(e)
      if (combo) {
        const match = store.allPatternSchemas().find(s => s.hotkey === combo)
        if (match) { e.preventDefault(); patternTools.selectedPatternId = store.addPattern(match.id).id; patternTools.updateSlotRefStyles(patternTools.selectedPatternId); patternTools.broadcastFrameId(patternTools.selectedPatternId) }
      }
    }
  }
}} />

<SlotHoverMenu {patternTools} />

{#if session.openMenu}
  <button class="mb-backdrop" onclick={() => session.openMenu = null} aria-label="Close menu"></button>
{/if}

{#if isElectron}
<CollectionView
  focusRequest={collectionFocusReq}
  bind:activeCollectionId
  onActiveCollectionChange={(name) => { activeCollectionName = name }}
  onOpenAtTime={(filePath, timeS) => {
    if (desktop) void desktop.collectionOpenAtTime(filePath, timeS)
    else void docFile.openMumoPath(filePath, undefined, timeS)
  }}
  onOpenBookmark={(filePath, bmId) => {
    if (desktop) void desktop.collectionOpenBookmark(filePath, bmId)
    else void docFile.openMumoPath(filePath, bmId)
  }}
  onClose={() => { session.currentView = 'editor' }}
  visible={session.currentView === 'collection'}
  appIconUrl={_appIconUrl}
/>
{/if}

<div class="app" style="display: {session.currentView === 'editor' ? '' : 'none'}">
  {#if true}<!-- editor always mounted -->
  {#if _showMenuBar}
  <MenuBar
    {menus}
    {commands}
    bind:openMenu={session.openMenu}
    appIconUrl={_appIconUrl}
    inspectorWidth={session.showInspector ? inspectorW : 0}
    onShowCollections={isElectron ? () => { session.currentView = 'collection' } : undefined}
    collab={collaboration.collabStatus === 'off' ? null : {
      status: collaboration.collabStatus,
      mode: collaboration.collabMode,
      roomId: collaboration.collabRoomId,
      onInvite: () => { collaboration.inviteDialogOpen = true },
      onStop: () => { collaboration.manager.stop() },
    }}
  />
  {/if}

  <div class="main-area">
    {#if _showMediaPane && (media.mediaState || artifactTools.all.length > 0)}
      <div class="media-pane" style="width:{mediaPaneW}px">
        <div class="media-pane-inner">
          <div class="media-source-tabs">
            {#if media.mediaState}<button class:active={artifactTools.mediaPaneMode === 'media'} onclick={() => artifactTools.mediaPaneMode = 'media'}>Media</button>{/if}
            <button class:active={artifactTools.mediaPaneMode === 'artifacts'} onclick={() => artifactTools.mediaPaneMode = 'artifacts'}>Artifacts</button>
          </div>
          {#if artifactTools.mediaPaneMode === 'artifacts' || !media.mediaState}
            <!-- Machine display views (the keypad carriage) live with the
                 artifacts: they ARE a task artifact's reconstructed state,
                 not a video tile. -->
            {#if displayPanels.length > 0}
              <div class="artifact-displays">
                {#each displayPanels as panel (panel.id)}
                  <div class="artifact-display" use:mountArtifactDisplay={panel.id}></div>
                {/each}
              </div>
            {/if}
            <ArtifactViewer
              artifacts={artifactTools.all}
              anchors={artifactTools.anchorRefs}
              bind:activeId={artifactTools.activeId}
              focusRequest={artifactTools.focusRequest}
              getBytes={(id) => artifactRegistry.get(id)?.data}
              onadd={() => void artifactTools.addFile()}
              onremove={artifactTools.removeFile}
              oncreate={artifactTools.createAnchor}
              onupdate={artifactTools.updateAnchor}
              ondelete={artifactTools.deleteAnchor}
              grounding={session.pluginPick?.accepts('artifact') ? { prompt: session.pluginPick.prompt } : null}
              onselectannotation={(annotationId) => { pluginHost.deliverPick({ kind: 'artifact', annotationId }) }}
              entityLinks={entityTools.artifactEntityLinks}
              onlinkentity={entityTools.openEntityPickerForAnnotation}
              onunlinkentity={(annotationId, entityId) => store.unlinkEntity(annotationId, entityId)}
            />
          {:else}
            <VideoTileLayout multiPlayer={media.multiPlayer} {showVideoInfo} {showDecodeDebug} bind:speed={transport.mediaSpeed} playhead={session.playhead} />
          {/if}
        </div>
        {#if artifactTools.mediaPaneMode === 'media' && videoTracks.hasVizTracks}
          <label class="viz-toggle-overlay" title="Toggle track visualizations">
            <input type="checkbox" checked={videoTracks.vizEnabled} onchange={videoTracks.toggleTrackViz} />
            viz
          </label>
        {/if}
        {#if artifactTools.mediaPaneMode === 'media' && videoTracks.focusedTrack}
          <label class="viz-toggle-overlay orient-toggle-overlay" title="Toggle the body-orientation gizmo for the focused track">
            <input type="checkbox" checked={videoTracks.orientEnabled} onchange={videoTracks.toggleOrient} />
            orient
          </label>
        {/if}
        <div class="media-pane-resize" role="separator" aria-orientation="vertical" onpointerdown={startMediaPaneResize}></div>
      </div>
    {/if}

    <LinkedMediaDlg
      open={session.linkedMediaOpen}
      entries={media.mediaEntries}
      onClose={() => session.linkedMediaOpen = false}
      onLink={() => void media.linkMediaFile()}
      onLoad={async (url) => {
        const failed = media.failedMedia.find(m => m.mediaUrl === url)
        if (failed) {
          const result = await platform.openBinaryFile(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'], `Locate ${failed.name}`)
          if (!result) return
          await media.multiPlayer.addTrack(result.file, result.path, failed.offsetSec)
          media.failedMedia = media.failedMedia.filter(m => m.mediaUrl !== url)
          return
        }
        const stored = interchange.eafPassthrough?.media.find(d => d.mediaUrl === url)
        const offsetSec = (stored?.timeOrigin ?? 0) / 1000
        const result = await platform.openBinaryFile(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'], 'Media files')
        if (!result) return
        const player = await media.multiPlayer.addTrack(result.file, result.path, offsetSec)
        interchange.eafSlotAssignments = new SvelteMap(interchange.eafSlotAssignments).set(url, player.id)
      }}
      onRemove={(id) => {
        if (media.multiPlayer.players.some(p => p.id === id)) {
          media.multiPlayer.removeTrack(id)
          const updated = new SvelteMap(interchange.eafSlotAssignments)
          for (const [url, pid] of updated) if (pid === id) updated.delete(url)
          interchange.eafSlotAssignments = updated
        } else if (media.failedMedia.some(m => m.mediaUrl === id)) {
          media.failedMedia = media.failedMedia.filter(m => m.mediaUrl !== id)
        } else if (interchange.eafPassthrough) {
          interchange.eafPassthrough = { ...interchange.eafPassthrough, media: interchange.eafPassthrough.media.filter(d => d.mediaUrl !== id) }
        }
      }}
      onOffsetChange={(id, offsetSec) => {
        if (media.multiPlayer.players.some(p => p.id === id)) {
          media.multiPlayer.updateTrackOffset(id, offsetSec)
          session.mediaSignals = session.mediaSignals.map(s =>
            s.id.startsWith(id + ':') ? { ...s, timeOffset: offsetSec } : s
          )
          media.flushSignals()
        } else if (interchange.eafPassthrough) {
          interchange.eafPassthrough = {
            ...interchange.eafPassthrough,
            media: interchange.eafPassthrough.media.map(d =>
              d.mediaUrl === id ? { ...d, timeOrigin: Math.round(offsetSec * 1000) } : d
            ),
          }
        }
      }}
    />
    {#if showTranscript}
    <div
      class="editor-pane"
      class:slot-fill-active={session.slotFillMode !== null || session.pluginPick !== null}
      role="region"
      aria-label="Editor"
      bind:this={editorPaneEl}
      onmousemove={patternTools.handleEditorMouseMove}
      onmouseleave={() => patternTools.setRowHighlight(null)}
      oncontextmenu={handleEditorContextMenu}
    >
      <div class="editor-col-headers" class:hide-times={!showStartTime && !showEndTime} class:hide-start={!showStartTime} class:hide-end={!showEndTime} class:show-tier={showUttTierNames}>
        <span class="ech ech-linenum" aria-hidden="true">#</span>
        <span class="ech ech-time ech-time-start" aria-hidden="true">start</span>
        <span class="ech ech-time ech-time-end" aria-hidden="true">end</span>
        <span class="ech ech-tier" aria-hidden="true">tier</span>
        <span class="ech ech-participant" aria-hidden="true">participant</span>
        <div class="ech ech-content">
          <TranscriptToolbar
            getView={() => session.editor?.getView()}
            onInsertVisualization={images.insertVisualizationBlock}
            editable={editorMode === 'edit'}
            fontSizePx={transcriptFontSizePx}
            onFontSizeChange={(px) => { transcriptFontSizePx = px }}
            {boldActive}
            {italicActive}
            {strikeActive}
            {underlineActive}
            {currentFont}
            defaultFont={session.transcriptFont}
            onDefaultFontChange={setTranscriptFont}
            {...(_defaultFonts.length > 0 ? { defaultFonts: _defaultFonts } : {})}
            {...(_systemFonts.length  > 0 ? { systemFonts:  _systemFonts  } : {})}
            {...(symbolDefs.length > 0 ? { symbolDefs } : {})}
          />
        </div>
        <div class="ech-mode-group">
          {#if session.loopRegion && media.isPlaying}
            <span class="ech-loop-tip">{formatCombo(keyBindings.loop_play)} to stop loop</span>
          {/if}
          <div class="ech-mode-switch" class:ech-mode-jiggle={_modeJiggle} onanimationend={() => { _modeJiggle = false }} title="Esc → CODE  •  e → EDIT">
            <span class="ech-mode-label">text mode:</span>
            <div class="ech-mode-buttons" class:ech-mode-flash={_modeFlash} onanimationend={() => { _modeFlash = false }}>
              <button
                class="ech-mode-opt" class:ech-mode-active={editorMode === 'annotate'}
                onclick={() => setEditorMode('annotate')}
              >code</button>
              <button
                class="ech-mode-opt" class:ech-mode-active={editorMode === 'edit'}
                onclick={() => setEditorMode('edit')}
              ><u>e</u>dit</button>
            </div>
          </div>
        </div>
      </div>
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="editor-scroll" bind:this={editorScrollEl} onmousedown={(e) => { patternTools.paneDownAt = { x: e.clientX, y: e.clientY } }} onmouseup={patternTools.handleEditorPaneMouseUp} style="font-size:{transcriptFontSizePx}px; padding-right:{gutterWidth}px">
        <TranscriptEditor
          bind:this={session.editor}
          {yXmlFragment}
          {undoManager}
          {store}
          {tokenStore}
          {timeKeeper}
          onDocChange={handleDocChange}
          onSeek={timelineEditing.handleSeek}
          showTimes={showStartTime || showEndTime}
          showStart={showStartTime}
          showEnd={showEndTime}
          editable={editorMode === 'edit'}
          getTokenTime={(id) => { const t = store.getTokenTime(id); return (t?.start != null && t?.end != null) ? { start: t.start, end: t.end } : undefined }}
          getIntonation={audio.getIntonation}
          getAudioChannels={audio.getAudioChannels}
          getParticipantChannel={audio.getParticipantChannel}
          onLinkEntity={entityTools.openEntityPickerAtPoint}
          resolveMention={(markId) => { const m = entityTools.mentionForMark(markId); return m ? { entity: m.entity } : null }}
          renderEntityWidget={(entity, el) => pluginHost.renderEntity(entity, el)}
          {selectionMenuItems}
          {renderTermPreview}
          onEscapeKey={() => setEditorMode('annotate')}
          tokenClickMode={!!session.slotFillMode || session.pluginPick !== null}
          ontokenhover={patternTools.handleTokenHover}
          ontokenclick={patternTools.handleTokenClick}
          awareness={collaboration._awareness ?? undefined}
          onOverlapChange={() => { overlapOverlayPlugin.redraw() }}
          invalidGapIds={() => invalidGapIds}
          {imageRegistry}
          onImageActivate={images.onImageActivate}
          onImageLoad={() => { overlapOverlayPlugin.redraw() }}
          onVizContextMenu={images.onVizContextMenu}
          transcriptFont={session.transcriptFont}
          onUpdate={(fmt: FormattingState) => {
            blockHighlightPlugin.redraw()
            boldActive      = fmt.bold
            italicActive    = fmt.italic
            strikeActive    = fmt.strike
            underlineActive = fmt.underline
            currentFont     = fmt.fontFamily
          }}
          getSymbolDefs={() => store.getSymbolDefs()}
          onActiveUtteranceChange={(id) => { session.timeline?.setSelectedId(id) }}
          onUndoRedo={_syncSuggestionsFromDoc}
          suggestMode={session.suggestMode}
          onSuggestEdit={_handleSuggestEdit}
          onSuggestRemove={_handleSuggestRemove}
          onSuggestParticipant={(uttId, participant) =>
            store.addSuggestion({ type: 'utt:set-participant', uttId, participant }, 'user:local')}
          {showGuides}
          {showLeftGuide}
          {showSepGuide}
          {showRightGuide}
          showTierColumn={showUttTierNames}
          onTierColW={(w) => { editorPaneEl?.style.setProperty('--tier-col-w', w) }}
        />
        <GutterOverlay
          bind:this={gutterRef}
          {store}
          patterns={session.patterns}
          patternSchemas={session.patternSchemas}
          doc={session.currentDoc}
          editorPane={editorScrollEl}
          {tokenStore}
          selectedPatternId={patternTools.selectedPatternId}
          slotFillMode={session.slotFillMode}
          peerPatternSelections={collaboration.peerPatternSelections}
          onSelectPattern={(id) => {
            patternTools.selectedPatternId = id
            patternTools.broadcastFrameId(id)
            patternTools.updateSlotRefStyles(id)
          }}
          annotations={session.annotations}
          onWidthChange={(w) => { gutterWidth = w }}
          onFillWithPattern={patternTools.handleFillWithPattern}
          onHoverPattern={patternTools.handleHoverFrame}
          onHoverNoteItem={patternTools.handleHoverNoteItem}
        />
        <TranscriptOverlay
          getView={() => session.editor?.getView()}
          editorPane={editorScrollEl}
          plugins={overlayPlugins}
        />
      </div>
      <SuggestionOverlay {store} editorContainer={editorScrollEl ?? undefined} />
    </div>
    {/if}

    {#if _tlSugCard !== null}
      {@const card = _tlSugCard}
      {@const tlSugNote = store.getSuggestion(_tlSugCard.suggestionId)?.note}
      <div
        class="tl-sug-card"
        style="left:{card.x - 16}px; top:{card.y}px; transform: translateY(calc(-100% - 8px))"
        role="menu"
        tabindex="-1"
        onmouseenter={_tlSugCancelHide}
        onmouseleave={_tlSugScheduleHide}
        onfocus={() => {}}
      >
        <div class="tl-sug-row">
          <button class="sug-btn sug-x" title="Reject"
            onclick={() => { store.rejectSuggestion(card.suggestionId); _tlSugCard = null }}>✗</button>
          <button class="sug-btn sug-check" title="Accept"
            onclick={() => { store.acceptSuggestion(card.suggestionId); _tlSugCard = null }}>✓</button>
          {#if tlSugNote}<span class="sug-comment">{tlSugNote}</span>{/if}
        </div>
      </div>
    {/if}

    {#if _showInspector}
    {#if showTranscript}
    <div class="inspector-resize-handle"
      class:inspector-collapsed={!session.showInspector}
      role="separator"
      aria-orientation="vertical"
      onpointerdown={session.showInspector ? startInspectorResize : null}
      ondblclick={() => session.showInspector = !session.showInspector}
    ></div>
    {/if}
    {#if session.showInspector}
    <div class="inspector-outer" style="{showTranscript ? `width:${inspectorW}px` : 'flex:1'}">
      <Panel
        {store}
        {tokenStore}
        patternSchemas={session.patternSchemas}
        patterns={session.patterns}
        vocabs={session.vocabs}
        participants={session.participants}
        annotations={session.annotations}
        doc={session.timelineDoc}
        slotFillMode={session.slotFillMode}
        selectedPatternId={patternTools.selectedPatternId}
        {editorMode}
        suggestMode={session.suggestMode}
        bookmarks={session.bookmarks}
        playhead={session.playhead}
        tlSelection={session.timelineSelection}
        {myAuthorId}
        {pluginHost}
        {pluginToolPanels}
        {toolPanelRequest}
        onNavigateAnnotation={navigateToAnnotation}
        onSelectPattern={(id) => { patternTools.selectedPatternId = id; patternTools.broadcastFrameId(id); patternTools.updateSlotRefStyles(id) }}
        onRequestSlotFill={patternTools.handleRequestSlotFill}
        onCancelSlotFill={patternTools.handleCancelSlotFill}
        onFillWithPattern={patternTools.handleFillWithPattern}
        onCreateNestedPattern={patternTools.handleCreateNestedPattern}
        onPromoteToSubsequence={patternTools.handlePromoteToSubsequence}
        lastFilledInstanceId={patternTools.lastFilledInstance?.patternId === patternTools.selectedPatternId ? patternTools.lastFilledInstance.instanceId : null}
        onDeleteTextlet={patternTools.handleDeleteTextlet}
        onHoverTextletMark={(id) => patternTools.setHoveredMarkId(id)}
        onScrollToTextletMark={scrollToMark}
        onHoverSlot={patternTools.handleHoverSlot}
        onHoverPattern={patternTools.handleHoverFrame}
        onSeek={timelineEditing.handleSeek}
        onCreateBookmark={(start, end, label, note, code) => store.addBookmark(label, start, end, { note, code })}
        onUpdateBookmark={(id, patch) => store.updateBookmark(id, patch)}
        onDeleteBookmark={(id) => store.removeBookmark(id)}
        {...(isElectron && activeCollectionId !== null ? {
          activeCollectionName,
          onAddToCollection: (bm: import('@mumo/core').Bookmark) => {
            if (desktop && activeCollectionId !== null) {
              void desktop.collectionSetsAddItem(activeCollectionId, {
                kind: 'bookmark',
                docPath: filecontroller.currentFilename ?? '',
                refId: bm.id,
                startS: bm.startSeconds,
                endS: bm.endSeconds,
                label: bm.label,
              })
            }
          },
        } : {})}
      />
    </div>
    {/if}
    {/if}
  </div>

  {#if _showTimeline}
  <div class="timeline-resize-handle" role="separator" aria-orientation="horizontal" onpointerdown={startTimelineResize}></div>
  <div class="timeline-pane" style="height:{timelinePaneH}px" class:slot-fill-active={session.slotFillMode !== null || session.pluginPick !== null}>
    <Timeline
      bind:this={session.timeline}
      {timeKeeper}
      theme={appTheme.resolved}
      isPlaying={media.isPlaying}
      onSeek={timelineEditing.handleSeek}
      onSelectBar={timelineEditing.handleSelectBar}
      onSelection={timelineEditing.handleSelection}
      onSelectionChange={(sel) => {
        session.timelineSelection = sel
        if (sel) {
          blockHighlightPlugin.setHighlightIds(patternTools.blockIdsForTimeRange(sel.start, sel.end))
          if (videoTracks.focusedTrack) {
            const ts = trackStore.getTrackSet(videoTracks.focusedTrack.trackSetId)
            if (ts) {
              trackOverlay.setTimeRange(
                Math.floor(sel.start * ts.frameRate),
                Math.ceil(sel.end   * ts.frameRate),
              )
            }
          }
        } else {
          blockHighlightPlugin.setHighlightIds([])
          trackOverlay.clearTimeRange()
        }
        // Live preview of what a relation-fill/acknowledge drag
        // would cite if Enter is pressed right now — cleared the instant
        // the drag ends, changes lane, or a fill isn't armed.
        const armed = session.pluginPick !== null
        session.timeline?.setStagedNodeIds(
          armed && sel?.laneId?.startsWith('ann:')
            ? new Set(timelineEditing.actionIdsInTierRange(sel.laneId.slice('ann:'.length), sel.start, sel.end))
            : new Set(),
        )
      }}
      onLaneClick={videoTracks.handleLaneClick}
      onLaneContextMenu={tierEditing.handleLaneContextMenu}
      onRenameLane={tierEditing.handleRenameLane}
      onBarDblClick={timelineEditing.handleBarDblClick}
      onBarSuggestionHover={handleBarSuggestionHover}
      onCommitBars={timelineEditing.handleCommitBars}
      onNudgeEdge={timelineEditing.handleNudgeEdge}
      onBarContextMenu={barMenu.openAt}
      onBarCtrlClick={(barId, t) => barMenu.splitAnnotation(barId, t)}
      onSelectionActive={(v) => timelineSelectionActive = v}
      onContentHeight={_onTimelineContentHeight}
      {...(showFps ? { onFps: (fps: number) => { timelineFps = fps } } : {})}
      onViewChange={(pps) => { tlPxPerSec = pps }}
      onHzChange={(hz) => { tlHz = hz }}
      {...(_snapPlugins !== undefined ? { snapPlugins: _snapPlugins } : {})}
    >
      {#snippet mediaContent()}
        <div class="tl-panel-tools">
          <div class="tl-timecode-full">
            <span bind:this={timecodeTimeEl} class="tl-timecode-frame tl-timecode-copyable"
              role="button" tabindex="0"
              title="Double-click to copy"
              ondblclick={() => { if (timecodeTimeEl?.textContent) { void navigator.clipboard.writeText(timecodeTimeEl.textContent); showCopied(timecodeTimeEl) } }}
            >{_formatTimecodeFull(0)}</span
            ><span class="tl-timecode-sep">&ensp;</span
            ><span bind:this={timecodeFrameNumEl} class="tl-timecode-frame tl-timecode-copyable"
              role="button" tabindex="0"
              title="Double-click to copy"
              ondblclick={() => { if (timecodeFrameNumEl?.textContent) { void navigator.clipboard.writeText(timecodeFrameNumEl.textContent); showCopied(timecodeFrameNumEl) } }}
            >f0</span>
          </div>
          <div class="tl-tool-row">
            <div class="tl-snap-wrap"
              role="presentation"
              onmouseenter={(e) => { if (snapMode !== 'off') _openSnapMenu(e.currentTarget as HTMLElement) }}
              onmouseleave={_scheduleSnapMenuClose}>
              <button class="tl-tool-btn" class:active={snapMode !== 'off'}
                onclick={(e) => {
                  snapMenuPos = null
                  const next = snapMode === 'off' ? 'all' : 'off'
                  snapMode = next
                  snapChannelId = null
                  session.timeline?.setSnapEnabled(next !== 'off')
                  session.timeline?.setSnapChannel(null)
                  if (next !== 'off') _openSnapMenu(e.currentTarget as HTMLElement)
                }}
                title="Snap to audio onsets (S) — hover for mode"><img src={magnetIconUrl} width="16" height="16" alt="Snap" aria-hidden="true" draggable="false"></button>
            </div>
            <button class="tl-tool-btn" class:active={!!session.loopRegion} onclick={toggleLoop} title="Loop selection or bar (\)">⟳</button>
            <button class="tl-tool-btn" title="Display settings"
              onclick={(e) => {
                if (tlSettingsOpen) { tlSettingsOpen = false; tlGearMenuPos = null; return }
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
                tlGearMenuPos = { x: r.right + 4, y: r.top }
                tlSettingsOpen = true
                requestAnimationFrame(() => {
                  if (!_tlGearMenuEl || !tlGearMenuPos) return
                  const over = tlGearMenuPos.y + _tlGearMenuEl.offsetHeight - (window.innerHeight - 8)
                  if (over > 0) tlGearMenuPos = { ...tlGearMenuPos, y: tlGearMenuPos.y - over }
                })
              }}>⚙</button>
            <button class="tl-tool-btn" onclick={tierEditing.addTier} title="New annotation tier">+</button>
          </div>
        </div>
      {/snippet}
    </Timeline>
  </div>
  {/if}

  <StatusBar
    snapLabel={snapChannelId !== null ? (session.mediaSignals.find(s => s.id === snapChannelId)?.label ?? snapChannelId) : `snap:${snapMode}`}
    snapOff={snapChannelId === null && snapMode === 'off'}
    {annotationSnapMode}
    fill={patternTools.statusFill}
    selectionActive={timelineSelectionActive}
    selection={session.timelineSelection}
    progress={[
      { label: 'Computing spectrogram…', progress: audio.spectrogramProgress },
      { label: 'Computing pitch…', progress: audio.pitchProgress },
      { label: 'Voice activity detection (VAD)…', progress: audio.vadProgress },
    ]}
    fps={showFps ? timelineFps : null}
    loopStopHint={session.loopRegion && media.isPlaying ? `${formatCombo(keyBindings.loop_play)} to stop loop` : null}
    hz={tlHz}
    pxPerSec={tlPxPerSec}
    warnings={fileWarnings}
  />

  <AudioSettingsWindow bind:open={specModalOpen} {audio} onvadoff={() => { session.mergedVadSegments = []; session.timeline?.setVadSegments([]) }} />

  {#if import.meta.env.DEV && showDebugTray}
    <DebugTray multiPlayer={media.multiPlayer} onClose={() => showDebugTray = false} />
  {/if}
  {/if}<!-- end editor always-mounted block -->
</div>

<SnapMenu modes={SNAP_MODES} bind:pos={snapMenuPos} bind:menuEl={_snapMenuEl} bind:snapMode bind:snapChannelId bind:annotationSnapMode oncancelclose={_cancelSnapMenuClose} onscheduleclose={_scheduleSnapMenuClose} />

<TimelineGearMenu bind:open={tlSettingsOpen} bind:pos={tlGearMenuPos} bind:menuEl={_tlGearMenuEl} bind:hiddenSignalIds bind:hiddenLaneIds multiPlayer={media.multiPlayer} {audio} {laneMenuDepth} {isLaneHidden} onsignalschange={media.flushSignals} onaudiosettings={() => { specModalOpen = true }} />

<ImageMenus {images} />

<style>
  :global(*, *::before, *::after) { box-sizing: border-box; margin: 0; padding: 0; }
  :global(body) { font-family: system-ui, sans-serif; background: var(--color-bg-1); color: var(--color-text-1); }
  .app {
    display: flex;
    flex-direction: column;
    height: 100vh;
    overflow: hidden;
  }

  .mb-backdrop {
    position: fixed; inset: 0; z-index: 299;
    background: transparent; border: none; padding: 0; cursor: default;
  }

  /* base button rules come from base.css */

  /* ── Media pane ────────────────────────────────────────────────────────── */
  .media-pane {
    flex-shrink: 0;
    display: flex;
    flex-direction: row;
    background: #111;
    overflow: hidden;
    position: relative;
  }

  .media-pane-inner {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
  }
  /* Machine display views (keypad carriage) above the artifact documents —
     same dark surface as the artifact viewer so they read as one section. */
  .artifact-displays {
    flex-shrink: 0; max-height: 45%; overflow: auto;
    display: flex; flex-direction: column; align-items: center;
    background: #111; border-bottom: 1px solid #333; padding: 4px 8px;
  }
  .media-pane-inner > :global(.artifact-viewer) { flex: 1; min-height: 0; }

  .media-source-tabs {
    flex-shrink: 0;
    display: flex;
    background: #090909;
    border-bottom: 1px solid #333;
  }
  .media-source-tabs button {
    flex: 1;
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: #aaa;
    padding: 4px 6px;
    font-size: var(--font-2xs);
  }
  .media-source-tabs button.active {
    color: #fff;
    border-bottom-color: var(--color-primary);
  }

  .viz-toggle-overlay {
    position: absolute;
    bottom: 6px;
    right: 8px;
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: var(--font-2xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: rgba(255,255,255,0.75);
    background: rgba(0,0,0,0.45);
    padding: 2px 6px 2px 4px;
    border-radius: var(--radius-xs);
    cursor: pointer;
    user-select: none;
    z-index: 10;
  }
  /* Stacks above .viz-toggle-overlay when both are visible (focused track + viz tracks present) rather than overlapping it. */
  .orient-toggle-overlay { bottom: 28px; }
  .viz-toggle-overlay:hover { color: #fff; background: rgba(0,0,0,0.65); }

  .media-pane-resize {
    flex-shrink: 0;
    width: 5px;
    cursor: col-resize;
    background: var(--color-bg-5);
    border-right: 1px solid var(--color-border);
    box-shadow: 2px 0 4px rgba(0,0,0,0.10);
    transition: background 0.15s;
  }
  .media-pane-resize:hover { background: var(--color-primary); }

  /* ── Main area ─────────────────────────────────────────────────────────── */
  .main-area {
    display: flex;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }

  .editor-pane {
    flex: 1;
    overflow: hidden;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--color-bg-0);
  }

  .editor-col-headers {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.35rem 80px 0.25rem 0.25rem;
    border-bottom: 1px solid var(--color-border-strong);
    background: var(--color-bg-1);
  }

  .editor-col-headers.hide-times  .ech-time       { display: none; }
  .editor-col-headers.hide-start  .ech-time-start { display: none; }
  .editor-col-headers.hide-end    .ech-time-end   { display: none; }

  .ech {
    font-size: 0.65em;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--color-text-light);
    user-select: none;
    white-space: nowrap;
  }
  .ech-linenum { flex-shrink: 0; width: 2rem; text-align: right; }
  .ech-time    { flex-shrink: 0; width: 6.5rem; }
  .ech-tier    { flex-shrink: 0; width: var(--tier-col-w, 3rem); text-align: center; display: none; }
  .editor-col-headers.show-tier .ech-tier { display: inline-block; }
  .ech-participant { flex-shrink: 0; width: 4rem; text-align: right; }
  .ech-content { flex: 1; display: flex; align-items: center; overflow: visible; padding-left: 5rem; }

  .ech-mode-group {
    margin-left: auto;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .ech-loop-tip {
    font-size: var(--font-2xs);
    font-weight: bold;
    color: var(--color-status-warn);
    white-space: nowrap;
  }
  .ech-mode-switch {
    flex-shrink: 0;
    display: flex;
    align-items: center;
  }
  .ech-mode-buttons {
    display: flex;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-xs);
    overflow: hidden;
  }

  .ech-mode-opt {
    padding: 0 0.45rem;
    border: none;
    border-radius: 0;
    background: transparent;
    font-size: 0.62em;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--color-text-placeholder);
    cursor: pointer;
    font-family: inherit;
    user-select: none;
    line-height: 1.7;
  }
  .ech-mode-label {
    padding: 0 0.3rem 0 0.45rem;
    font-size: 0.62em;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--color-text-muted);
    user-select: none;
    display: flex;
    align-items: center;
  }
  .ech-mode-opt + .ech-mode-opt { border-left: 1px solid var(--color-border); }
  .ech-mode-opt:hover:not(.ech-mode-active) { color: var(--color-text-3); background: var(--color-bg-3); }
  .ech-mode-opt.ech-mode-active { background: var(--color-bg-4); color: var(--color-text-1); cursor: default; box-shadow: inset 0 1px 3px rgba(0,0,0,0.18); }
  @keyframes ech-jiggle {
    0%   { transform: translateX(0); }
    20%  { transform: translateX(-5px); }
    40%  { transform: translateX(5px); }
    60%  { transform: translateX(-3px); }
    80%  { transform: translateX(3px); }
    100% { transform: translateX(0); }
  }
  .ech-mode-jiggle { animation: ech-jiggle 0.35s ease; }
  @keyframes ech-flash-red {
    0%   { border-color: var(--color-border); background: transparent; }
    20%  { border-color: var(--color-danger); background: rgba(192,57,43,0.12); }
    65%  { border-color: var(--color-danger); background: rgba(192,57,43,0.12); }
    100% { border-color: var(--color-border); background: transparent; }
  }
  .ech-mode-flash { animation: ech-flash-red 0.5s ease; }

  .editor-scroll {
    flex: 1;
    overflow-y: auto;
    scrollbar-gutter: stable;
    position: relative;
    padding: 0.25rem 0 1.5rem 0.25rem;
    background: var(--color-bg-0);
    color: var(--color-text-1);
  }

  .timeline-resize-handle {
    flex-shrink: 0;
    height: 5px;
    cursor: row-resize;
    background: var(--color-bg-5);
    border-top: 1px solid var(--color-border-strong);
    box-shadow: 0 2px 4px rgba(0,0,0,0.10);
    transition: background 0.15s;
  }

  .timeline-resize-handle:hover {
    background: var(--color-primary);
  }

  .timeline-pane {
    flex-shrink: 0;
    overflow-y: auto;
    overflow-x: hidden;
    background: var(--color-timeline-bg);
    box-shadow: inset 0 4px 8px -4px rgba(0,0,0,0.12);
  }

  .tl-timecode-full {
    padding: 1px 2px 2px;
  }

  .tl-timecode-frame {
    font-family: monospace;
    font-size: var(--font-2xs);
    font-weight: 600;
    color: var(--color-text-2);
    letter-spacing: 0.03em;
    user-select: text;
    cursor: text;
    white-space: nowrap;
  }

  .tl-timecode-copyable {
    cursor: copy;
    border-radius: var(--radius-2xs);
  }

  .tl-timecode-copyable:hover {
    background: rgba(0, 0, 0, 0.06);
  }

  /* ── Timeline panel tools ──────────────────────────────────────────────── */
  .tl-panel-tools {
    display: flex;
    flex-direction: column;
    justify-content: center;
    height: 100%;
    padding: 2px 4px;
  }

  .tl-snap-wrap { display: inline-flex; align-items: center; }

  .tl-tool-row {
    display: flex;
    align-items: center;
    gap: 1px;
  }

  .tl-tool-btn {
    background: none;
    border: 1px solid transparent;
    border-radius: var(--radius-xs);
    padding: 2px 5px;
    cursor: pointer;
    font-size: var(--font-sm);
    color: var(--color-text-2);
    line-height: 1;
  }
  .tl-tool-btn:hover:not(:disabled) { background: var(--color-bg-4); border-color: var(--color-border); }
  .tl-tool-btn.active { background: var(--color-active-light); border-color: var(--color-active); color: var(--color-active-dark); }
  .tl-tool-btn.active:hover:not(:disabled) { background: var(--color-active-light); border-color: var(--color-active); color: var(--color-active-dark); }
  .tl-tool-btn:disabled { opacity: 0.35; cursor: default; }

  /* toggle rows are <button>s carrying an .mb-check span (same as the top-bar menus) */

/* Spectrogram settings modal */

.inspector-resize-handle {
    flex-shrink: 0;
    width: 5px;
    cursor: col-resize;
    background: var(--color-bg-5);
    border-left: 1px solid var(--color-border-strong);
    box-shadow: -2px 0 4px rgba(0,0,0,0.10);
    transition: background 0.15s;
    position: relative;
  }

  .inspector-resize-handle:hover {
    background: var(--color-primary);
  }

  .inspector-collapsed {
    width: 10px;
    cursor: e-resize;
    border-left: 2px solid var(--color-border);
    background: var(--color-bg-3);
  }

  .inspector-collapsed:hover {
    background: var(--color-border-strong);
    border-left-color: var(--color-primary);
  }

  .inspector-outer {
    flex-shrink: 0;
    overflow: hidden;
    display: flex;
    background: var(--color-bg-3);
    box-shadow: inset 4px 0 8px -4px rgba(0,0,0,0.10);
  }

  /* ── Slot-fill mode visual feedback ───────────────────────────────────── */

  /* Pointer cursor on line numbers and content area when a slot is waiting to be filled */
  .slot-fill-active :global(.utt-linenum) {
    cursor: pointer;
    color: var(--color-text-light);
  }

  .slot-fill-active :global(.utt-content) {
    cursor: pointer;
  }

  .timeline-pane.slot-fill-active :global(canvas),
  .timeline-pane.slot-fill-active :global(.tl-lane-label) {
    cursor: crosshair;
  }

  /* Transparent bridge below popup fills the gap between popup bottom and the textlet/token */

  /* Timeline suggestion hover card */
  .tl-sug-card {
    position: fixed;
    z-index: 500;
    background: var(--color-bg-0);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-menu-sm, 0 2px 8px rgba(0,0,0,0.15));
    padding: 3px 0;
    pointer-events: all;
    white-space: nowrap;
  }
  .tl-sug-row {
    display: flex;
    align-items: center;
    padding: 0.2rem 0.25rem;
    gap: 0.18rem;
  }
  .sug-comment {
    font-size: var(--font-sm);
    color: var(--color-text-1);
    padding: 0 0.25rem;
    max-width: 240px;
    overflow: hidden;
    text-overflow: ellipsis;
  }

</style>
