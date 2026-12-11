<script lang="ts">
  // The composition root: makes the session and every feature controller,
  // says how they depend on each other, and lays out the window. What each
  // feature does lives in its controller or its pane, not here.
  import { onMount, untrack } from 'svelte'
  import * as Y from 'yjs'
  import { OverlapOverlayPlugin, BlockHighlightOverlayPlugin, ySyncPluginKey } from '@mumo/editor'
  import { schema, USER_ORIGIN, OrientationStore } from '@mumo/core'
  import type { DocumentJSON } from '@mumo/core'
  import { parseXML } from '@mumo/serialization'
  import appIconUrl from './assets/mumo.svg'
  import { WebPlatformIO } from './platform.js'
  import type { PlatformIO } from './platform.js'
  import type { FontEntry } from '@mumo/media-player'
  import { installPluginModules } from '@mumo/plugin-host'
  import { stateMachinesPlugin } from '@mumo/plugin-state-machines'
  import { gpsPlugin } from '@mumo/plugin-gps'
  import { logicPlugin } from '@mumo/plugin-logic/ui'
  import { TrackOverlayPlugin, OrientationPlugin, LinkedMediaDlg } from '@mumo/media-player'

  import type { EmbedConfig } from './embed.js'
  import { formatCombo } from './shell/keybindings.js'
  import { CommandRegistry } from './shell/commands.js'
  import { appMenus, withPluginCommands } from './shell/menus.js'
  import { loadAppPrefs, saveAppPrefs, viewPrefsOf } from './shell/appPrefs.js'
  import { installDialogDrag } from './ui/dialogDrag.js'
  import { scrollToMark } from './ui/dom.js'
  import MenuBar from './shell/MenuBar.svelte'
  import StatusBar from './shell/StatusBar.svelte'
  import ImageMenus from './media/ImageMenus.svelte'
  import CollectionView from './collection/CollectionView.svelte'
  import DebugTray from './debug/DebugTray.svelte'
  // The panes come before the theme's stylesheets: what they import brings
  // its own global CSS (the table styles), which the theme must follow.
  import MediaPane from './panes/MediaPane.svelte'
  import InspectorPane from './panes/InspectorPane.svelte'
  import TimelinePane from './panes/TimelinePane.svelte'
  import EditorPane from './panes/EditorPane.svelte'
  import AppDialogs from './shell/AppDialogs.svelte'
  import './css/cmu-typewriter.css'
  import '@mumo/theme/base.css'
  import '@mumo/theme/dialogs.css'
  import '@mumo/theme/components.css'
  import SlotHoverMenu from './annotation/SlotHoverMenu.svelte'
  import SnapMenu from './timeline/SnapMenu.svelte'
  import TimelineGearMenu from './timeline/TimelineGearMenu.svelte'
  import TimelineSuggestionCard from './timeline/TimelineSuggestionCard.svelte'
  import TierDialogs from './timeline/TierDialogs.svelte'
  import AudioSettingsWindow from './media/AudioSettingsWindow.svelte'
  import { Session, setSession } from './session.svelte.js'
  import { SNAP_MODES } from './view.svelte.js'
  import { setControllers, type Controllers } from './controllers.js'
  import { createPluginHost } from './plugins/pluginHost.svelte.js'
  import { createPluginSurfaces } from './plugins/pluginSurfaces.svelte.js'
  import { createUserPlugins } from './plugins/userPlugins.svelte.js'
  import { createWarnings } from './shell/warnings.svelte.js'
  import { createTimelineData } from './timeline/timelineData.svelte.js'
  import { createDocumentSync } from './document/documentSync.svelte.js'
  import { createDerivedState } from './derivedState.svelte.js'
  import { createSuggestionSync } from './transcript/suggestionSync.svelte.js'
  import { createAnnotationActions } from './annotation/annotationActions.svelte.js'
  import { createTranscriptLinks } from './transcript/transcriptLinks.svelte.js'
  import { watchLinkTextlets } from './transcript/textlets.svelte.js'
  import { createImageTools } from './media/imageTools.svelte.js'
  import { createEntityTools } from './annotation/entityTools.svelte.js'
  import { createPatternTools } from './annotation/patternTools.svelte.js'
  import { createArtifacts } from './artifacts/artifacts.svelte.js'
  import { createAudioAnalysis } from './media/audioAnalysis.svelte.js'
  import { createMediaSession } from './media/mediaSession.svelte.js'
  import { createTransport } from './media/transport.svelte.js'
  import { createVideoTracks } from './media/videoTracks.svelte.js'
  import { createVideoBoxes } from './media/videoBoxes.svelte.js'
  import { createTierEditing } from './timeline/tierEditing.svelte.js'
  import { createTimelineEditing } from './timeline/timelineEditing.svelte.js'
  import { createBarMenu } from './timeline/barMenu.svelte.js'
  import { createInterchange } from './document/interchange.svelte.js'
  import { createDocumentFile } from './document/documentFile.svelte.js'
  import { createFileController } from './document/fileSetup.svelte.js'
  import { createCollaboration, readCollabConfig } from './collab/collaboration.svelte.js'
  import { createUnsavedWork } from './document/unsavedWork.svelte.js'
  import { createTheme } from './shell/theme.svelte.js'
  import { registerAppCommands, runMenuAction } from './shell/appCommands.svelte.js'
  import { createKeyboard } from './shell/keyboard.svelte.js'

  // Embed config (library API)
  const { embedConfig = undefined, platform = new WebPlatformIO() }: { embedConfig?: EmbedConfig; platform?: PlatformIO } = $props()

  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)

  const _showMenuBar    = $derived(embedConfig?.features?.menuBar    !== false)
  const _showFileOpen   = $derived(embedConfig?.features?.fileOpen   !== false)
  const _appIconUrl     = $derived(embedConfig?.appIconUrl ?? appIconUrl)

  // ── The session ────────────────────────────────────────────────────────────
  // The open document and everything shared about it (see session.svelte.ts).
  const session = new Session({
    get platform() { return platform },
    get embedConfig() { return embedConfig },
  }, (session) => createPluginHost(session, {
    // Controllers made further down: all are only called once a plugin
    // acts, by which time they exist.
    seek: (t) => { timelineEditing.handleSeek(t) },
    navigateToAnnotation: (id, atSeconds) => { annotationActions.navigateTo(id, atSeconds) },
    scrollToMark,
    highlightMark: (markId) => { patternTools.setHoveredMarkId(markId) },
  }))
  setSession(session)
  const { ydoc, yXmlFragment, store, trackStore, tokenStore, desktop, artifactRegistry, initialDoc, pluginHost, view } = session
  const isElectron = desktop !== null

  // Collaborative editing — read once at mount (intentional snapshot of initial props)
  const collabConfig = readCollabConfig(untrack(() => embedConfig))

  // ── Video overlays ─────────────────────────────────────────────────────────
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
  // tool-panel tabs, display panels, diagnostics). Lanes merge into the
  // timeline in timelineData; everything re-renders via one onSurfacesChanged signal.
  /** Everything the menubar, the native menu and the keyboard can invoke
   *  (the app's own commands are registered at the end of this script).
   *  Made this early because plugins' commands go in it as they activate. */
  const commands = new CommandRegistry()

  const warnings = createWarnings(session)

  const timelineData = createTimelineData(session, {
    flushSignals: () => { media.flushSignals() },
  })

  const plugins = createPluginSurfaces(session, {
    pushTimelineData: timelineData.push,
    registry: commands,
  })
  // Built-in plugins. State machines are inert until their config appears
  // in pluginData; Logic shows its tabs once a document has propositions
  // (or View ▸ Logic is on).
  pluginHost.use(stateMachinesPlugin())
  pluginHost.use(gpsPlugin())
  // (The Logic plugin is activated further down, once the state it reads
  // at activation exists.)
  // Plugins the embedding page brings (e.g. a state machine defined in
  // code): activated once, when the app mounts.
  // svelte-ignore state_referenced_locally
  for (const plugin of embedConfig?.documentPlugins ?? []) pluginHost.use(plugin)

  // ── The document, undo, and what follows from changes ──────────────────────
  if (!collabConfig.hasRoomUrl) session.seedDocument(untrack(() => embedConfig?.doc))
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

  const overlapOverlayPlugin    = new OverlapOverlayPlugin()
  const blockHighlightPlugin    = new BlockHighlightOverlayPlugin()
  const overlayPlugins = [overlapOverlayPlugin, blockHighlightPlugin]

  const appTheme = createTheme()
  // The window's own title bar buttons follow the app theme, not just the OS.
  $effect(() => { void desktop?.setTitleBarTheme(appTheme.resolved) })

  const unsaved = createUnsavedWork(session, {
    derivedOrigin: DERIVED_ORIGIN,
    get docFile() { return docFile },
    get filecontroller() { return filecontroller },
    hasRoomUrl: collabConfig.hasRoomUrl,
    reportUnmetPlugins: warnings.reportUnmetPlugins,
  })

  const collaboration = createCollaboration(session, collabConfig)

  const patternTools = createPatternTools(session, {
    blockHighlightPlugin,
    collab: collaboration.manager,
  })

  const audio = createAudioAnalysis(session, {
    flushSignals: () => { media.flushSignals() },
    get multiPlayer() { return media.multiPlayer },
    get mediaState() { return media.mediaState },
  })

  const docSync = createDocumentSync(session, {
    isUndoRedo: _isUndoRedo,
    checkGapWarnings: warnings.checkGaps,
    pushTimelineData: timelineData.push,
    get docFile() { return docFile },
  })

  const derivedState = createDerivedState(session, {
    derivedOrigin: DERIVED_ORIGIN,
    recomputeWarnings: warnings.recompute,
    timelineData,
    patternTools,
    videoTracks,
  })

  const entityTools = createEntityTools(session, {
    get artifactAnchorRefs() { return artifactTools.anchorRefs },
  })

  const artifactTools = createArtifacts(session)

  // The Logic plugin: propositions, grounding acts, common ground. It reads
  // the editor as it activates, so it goes here, once that exists.
  pluginHost.use(logicPlugin({
    onManageEntities: (entityId) => { entityTools.dialogFocusId = entityId; entityTools.dialogOpen = true },
  }))

  const suggestionSync = createSuggestionSync(session, {
    derivedOrigin: DERIVED_ORIGIN,
    isUndoRedo: _isUndoRedo,
    syncTimeKeeperFromDoc: docSync.syncTimeKeeperFromDoc,
    recomputeWarnings: warnings.recompute,
  })

  // Sync initial state (seed runs before subscriptions)
  derivedState.syncStore()

  // ── Media ──────────────────────────────────────────────────────────────────
  const interchange = createInterchange(session, {
    getDoc: () => session.documentJSON(),
    get filecontroller() { return filecontroller },
    get multiPlayer() { return media.multiPlayer },
    applyNewDoc: (doc, tokens) => { docFile.applyNewDoc(doc, tokens) },
  })

  const media = createMediaSession(session, {
    interchange,
    audio,
    get motionSignals() { return timelineData.motionSignals },
    videoTracks,
  })
  // initial value only, by design: later changes call setPreservePitch via prefs handlers
  if (!untrack(() => view.mediaPreservePitch)) media.multiPlayer.setPreservePitch(false)

  const transport = createTransport(session, {
    multiPlayer: media.multiPlayer,
  })

  // ── Tiers and the timeline ─────────────────────────────────────────────────
  const tierEditing = createTierEditing(session, {
    pushTimelineData: timelineData.push,
    checkGapWarnings: warnings.checkGaps,
    autoPopulateChildTiers: docSync.autoPopulateChildTiers,
  })
  tierEditing.migrateLegacyTokenParents()

  const timelineEditing = createTimelineEditing(session, {
    setTimecode: media.setTimecode,
    multiPlayer: media.multiPlayer,
    patternTools,
    collab: collaboration.manager,
    videoTracks,
    syncTimeKeeperFromDoc: docSync.syncTimeKeeperFromDoc,
    recomputeWarnings: warnings.recompute,
    pushTimelineData: timelineData.push,
    tierEditing,
  })

  // Hand-drawn boxes on any video, stored as tier annotations (videoBoxes.svelte.ts).
  const videoBoxes = createVideoBoxes(session, {
    get players() { return media.players },
    selectAnnotation: timelineEditing.handleSelectBar,
    editLabel: timelineEditing.handleBarDblClick,
    linkEntity: entityTools.openEntityPickerForAnnotation,
    entityVersion: () => entityTools.mentionCounts,
  })

  const barMenu = createBarMenu(session, {
    pushTimelineData: timelineData.push,
    handleCommitBars: timelineEditing.handleCommitBars,
    entityTools,
  })

  // ── Files ──────────────────────────────────────────────────────────────────
  const docFile = createDocumentFile(session, {
    media,
    artifactTools,
    settleUnsavedWork: unsaved.settleUnsavedWork,
    get filecontroller() { return filecontroller },
    interchange,
    syncTimeKeeperFromDoc: docSync.syncTimeKeeperFromDoc,
    recomputeWarnings: warnings.recompute,
    undoManager,
    documentIsClean: unsaved.documentIsClean,
    videoTracks,
    audio,
    get recoveryWriter() { return unsaved.recoveryWriter },
    get recoveryId() { return unsaved.recoveryId },
    reportUnmetPlugins: warnings.reportUnmetPlugins,
    get unsavedWork() { return unsaved.tracker },
  })

  const userPlugins = createUserPlugins(session, {
    onStatusChange: warnings.recompute,
  })

  const filecontroller = createFileController(session, {
    settleUnsavedWork: unsaved.settleUnsavedWork,
    docFile,
    interchange,
    userPlugins,
    audio,
    reportUnmetPlugins: warnings.reportUnmetPlugins,
  })

  // Populate timeKeeper from the initial doc.
  docSync.syncTimeKeeperFromDoc(initialDoc)

  const images = createImageTools(session, {
    multiPlayer: media.multiPlayer,
  })

  const annotationActions = createAnnotationActions(session, {
    artifactTools,
    seek: timelineEditing.handleSeek,
  })

  const transcriptLinks = createTranscriptLinks(session)
  // Textlets made only for a link go with their last link.
  watchLinkTextlets(session)

  // ── For the components, the menus and the keyboard ─────────────────────────
  const controllers: Controllers = {
    videoTracks, videoBoxes, plugins, appTheme, unsaved, collaboration, patternTools, audio, entityTools, artifactTools,
    suggestionSync, interchange, media, transport, tierEditing, timelineEditing, barMenu, docFile, userPlugins,
    images, warnings, timelineData, docSync, derivedState, annotationActions, transcriptLinks, filecontroller,
  }
  setControllers(controllers)

  registerAppCommands(session, controllers, { commands, undoManager })
  const menus = $derived(withPluginCommands(
    appMenus({ fileOpen: _showFileOpen, collab: collabConfig.capability !== 'none', dev: import.meta.env.DEV, mac: isMac }),
    plugins.commands,
  ))

  const keyboard = createKeyboard(session, controllers, { undoManager, commands })

  // What the View menu shows is remembered on this machine: saved whenever
  // it changes, once the remembered choices have been read.
  let prefsLoaded = $state(false)
  $effect(() => {
    const prefs = viewPrefsOf(session.view)
    if (prefsLoaded) void saveAppPrefs(desktop, { view: prefs })
  })

  // ── Starting up ────────────────────────────────────────────────────────────
  onMount(async () => {
    await loadAppPrefs(session, userPlugins)
    prefsLoaded = true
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
      view.defaultFonts = fonts.defaults
      view.systemFonts  = fonts.system
    }

    // Must run here (after children mount), not only while this script runs: that
    // earlier call pre-populates activeIds before TranscriptEditor registers its
    // onActiveChange listener, so subsequent seeks see changed=false and never
    // highlight. Calling it again here — after the listener is registered — clears
    // activeIds and fires a fresh diff.
    // See time-keeper.test.ts "clearRegistrations resets active set" for the invariant.
    docSync.syncTimeKeeperFromDoc(session.currentDoc)
    timelineData.push()
    session.timeline?.initialRenderBars()
    session.timeline?.setSnapEnabled(view.snapMode !== 'off')
    if (view.snapMode !== 'off') session.timeline?.setSnapMode(view.snapMode)
    session.timeline?.setSnapChannel(view.snapChannelId)
    session.timeline?.setAnnotationSnapMode(view.annotationSnapMode)
    warnings.recompute(initialDoc)
    const _peerBars = collaboration.manager.peerBarSelections()
    if (_peerBars.length) session.timeline?.setPeerBarSelections(_peerBars)

    videoTracks.attachOverlays()

    if (embedConfig?.mediaUrl) {
      await loadMediaUrl(embedConfig.mediaUrl)
    } else if (embedConfig?.onLoad) {
      const result = await embedConfig.onLoad()
      artifactRegistry.clear()
      for (const artifact of result.artifactFiles ?? []) {
        artifactRegistry.set(artifact.id, { filename: artifact.filename, data: artifact.data })
      }
      loadDoc(result.doc)
      if ((result.doc.artifacts?.length ?? 0) > 0) artifactTools.revealArtifacts()
      if (result.mediaUrl) await loadMediaUrl(result.mediaUrl)
    }

    session.loaded = true
    embedConfig?.onReady?.(store, tokenStore, (from, to) => session.editor?.addAnnotationMarkForWordIds(from, to) ?? null)
    suggestionSync.syncFromDoc()
    void unsaved.offerRecovery()
  })

  onMount(() => {
    function handleMenuAction(e: Event) {
      runMenuAction(session, controllers, commands, (e as CustomEvent<string>).detail)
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

  onMount(installDialogDrag)

  // ── Library imperative API ─────────────────────────────────────────────────

  /** Offer to import an EAF document (library API). */
  export function openEAF(xml: string): void {
    const eaf = parseXML(xml)
    interchange.eafImportDlg = { open: true, eaf, eafFilePath: null }
  }

  /** Replace the current document (library API). */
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
    timelineData.setSignalOverlayTiers(signalId, tierIds)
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
    return session.documentJSON()
  }
</script>

<!-- Editor pane context menu -->
<TierDialogs {tierEditing} {audio} participantInUse={derivedState.participantInUse} />

<AppDialogs />

<svelte:window onkeydown={keyboard.handleKeydown} />

<SlotHoverMenu {patternTools} />

{#if view.openMenu}
  <button class="mb-backdrop" onclick={() => view.openMenu = null} aria-label="Close menu"></button>
{/if}

{#if isElectron}
<CollectionView
  focusRequest={view.collectionFocusReq}
  bind:activeCollectionId={view.activeCollectionId}
  onActiveCollectionChange={(name) => { view.activeCollectionName = name }}
  onOpenAtTime={(filePath, timeS) => {
    if (desktop) void desktop.collectionOpenAtTime(filePath, timeS)
    else void docFile.openMumoPath(filePath, undefined, timeS)
  }}
  onOpenBookmark={(filePath, bmId) => {
    if (desktop) void desktop.collectionOpenBookmark(filePath, bmId)
    else void docFile.openMumoPath(filePath, bmId)
  }}
  onClose={() => { view.currentView = 'editor' }}
  visible={view.currentView === 'collection'}
  appIconUrl={_appIconUrl}
/>
{/if}

<div class="app" style="display: {view.currentView === 'editor' ? '' : 'none'}">
  {#if true}<!-- editor always mounted -->
  {#if _showMenuBar}
  <MenuBar
    {menus}
    {commands}
    bind:openMenu={view.openMenu}
    appIconUrl={_appIconUrl}
    inspectorWidth={view.showInspector ? view.inspectorW : 0}
    onShowCollections={isElectron ? () => { view.currentView = 'collection' } : undefined}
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
    <MediaPane />

    <LinkedMediaDlg
      open={view.linkedMediaOpen}
      entries={media.mediaEntries}
      onClose={() => view.linkedMediaOpen = false}
      onLink={() => void media.linkMediaFile()}
      onLoad={media.locateLinkedMedia}
      onRemove={media.removeLinkedMedia}
      onOffsetChange={media.setLinkedMediaOffset}
    />
    <EditorPane {undoManager} {overlapOverlayPlugin} {blockHighlightPlugin} {overlayPlugins} />

    <TimelineSuggestionCard />

    <InspectorPane />
  </div>

  <TimelinePane {blockHighlightPlugin} {trackOverlay} />

  <StatusBar
    snapLabel={view.snapChannelId !== null ? (session.mediaSignals.find(s => s.id === view.snapChannelId)?.label ?? view.snapChannelId) : `snap:${view.snapMode}`}
    snapOff={view.snapChannelId === null && view.snapMode === 'off'}
    annotationSnapMode={view.annotationSnapMode}
    fill={patternTools.statusFill}
    selectionActive={view.timelineSelectionActive}
    selection={session.timelineSelection}
    progress={[
      { label: 'Computing spectrogram…', progress: audio.spectrogramProgress },
      { label: 'Computing pitch…', progress: audio.pitchProgress },
      { label: 'Voice activity detection (VAD)…', progress: audio.vadProgress },
    ]}
    fps={view.showFps ? view.timelineFps : null}
    loopStopHint={session.loopRegion && media.isPlaying ? `${formatCombo(view.keyBindings.loop_play)} to stop loop` : null}
    hz={view.timelineHz}
    pxPerSec={view.timelinePxPerSec}
    warnings={warnings.fileWarnings}
  />

  <AudioSettingsWindow bind:open={view.audioSettingsOpen} {audio} onvadoff={() => { session.mergedVadSegments = []; session.timeline?.setVadSegments([]) }} />

  {#if import.meta.env.DEV && view.showDebugTray}
    <DebugTray multiPlayer={media.multiPlayer} onClose={() => view.showDebugTray = false} />
  {/if}
  {/if}<!-- end editor always-mounted block -->
</div>

<SnapMenu modes={SNAP_MODES} bind:pos={view.snapMenuPos} bind:menuEl={view.snapMenuEl} bind:snapMode={view.snapMode} bind:snapChannelId={view.snapChannelId} bind:annotationSnapMode={view.annotationSnapMode} oncancelclose={view.cancelSnapMenuClose} onscheduleclose={view.scheduleSnapMenuClose} />

<TimelineGearMenu bind:open={view.timelineGearMenuOpen} bind:pos={view.timelineGearMenuPos} bind:menuEl={view.timelineGearMenuEl} bind:hiddenSignalIds={view.hiddenSignalIds} bind:hiddenLaneIds={view.hiddenLaneIds} multiPlayer={media.multiPlayer} {audio} laneMenuDepth={timelineData.laneMenuDepth} isLaneHidden={timelineData.isLaneHidden} onsignalschange={media.flushSignals} onaudiosettings={() => { view.audioSettingsOpen = true }} />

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

  .main-area {
    display: flex;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
</style>
