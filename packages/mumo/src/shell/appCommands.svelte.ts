// The app's own commands: everything the menubar, the native menu and the
// keyboard can invoke, apart from what plugins add.
//
// Registration order is the order keys are tried in within a scope (see
// CommandRegistry.handleKey), so it is kept as it was when each key was a
// branch of the keydown handler.

import { ACTION_DEFS } from './keybindings.js'
import type { ActionId } from './keybindings.js'
import { setGlossesVisible, setRepresentationsVisible, setUttTiersVisible } from '@mumo/editor'
import type { AppCommand, CommandRegistry } from './commands.js'
import { isTokenLtId } from '@mumo/core'
import type { SnapMode } from '@mumo/timeline'
import type { Session } from '../session.svelte.js'
import { SNAP_MODES } from '../view.svelte.js'
import type { Controllers } from '../controllers.js'
import type * as Y from 'yjs'

export interface AppCommandDeps {
  readonly commands: CommandRegistry
  readonly undoManager: Y.UndoManager
}

export function registerAppCommands(session: Session, controllers: Controllers, app: AppCommandDeps): void {
  // ── Commands ───────────────────────────────────────────────────────────────
  // The app's own commands (the registry itself is made near the top).
  // Registration order is the order keys are tried in within a scope (see
  // CommandRegistry.handleKey), so it is kept as it was when each key was a
  // branch of the keydown handler.
  const _actionLabel = (id: ActionId): string => ACTION_DEFS.find(def => def.id === id)?.label ?? id
  function _toggleGuides() { session.view.showGuides = session.view.showLeftGuide || session.view.showSepGuide || session.view.showRightGuide }
  app.commands.registerAll([
    // File
    { id: 'file:newWindow', title: 'New', run: () => { if (session.desktop) void session.desktop.newWindow(); else window.open(location.href, '_blank') } },
    { id: 'file:new', title: 'New', run: () => { void controllers.docFile.newDoc() } },
    { id: 'file:open', title: 'Open…', run: () => { void controllers.docFile.openAny() } },
    { id: 'file:openMumo', title: 'Open .mumo…', run: () => { void controllers.docFile.loadMumo() } },
    { id: 'file:openMMEAF', title: 'Open MMEAF…', run: () => { void controllers.interchange.loadMMEAF() } },
    { id: 'file:openEAF', title: 'Open EAF…', run: () => { void controllers.interchange.loadEAF() } },
    { id: 'file:openJSON', title: 'Open JSON…', run: () => { void controllers.interchange.loadJSON() } },
    { id: 'media:loadMedia', title: 'Load media…', run: () => { session.view.linkedMediaOpen = true } },
    { id: 'media:linkMedia', title: 'Link media file…', run: () => { session.view.linkedMediaOpen = true } },
    { id: 'file:addArtifact', title: 'Add artifact…', run: () => { void controllers.artifactTools.addFile() } },
    {
      id: 'file:save', title: 'Save', binding: 'save',
      label: () => `Save${controllers.filecontroller.currentFilename ? ` (${controllers.filecontroller.currentFilename})` : ''}${controllers.unsaved.documentUnsaved ? ' •' : ''}`,
      run: () => { void controllers.unsaved.saveDocument() },
    },
    { id: 'file:saveAs', title: 'Save As…', run: () => { void controllers.docFile.saveMumoAs() } },
    { id: 'file:saveMMEAF', title: 'Save MMEAF', run: () => { controllers.interchange.saveMMEAF() } },
    { id: 'file:saveEAF', title: 'Save EAF', run: () => { controllers.interchange.saveEAF(false) } },
    { id: 'file:saveEAFWithTokens', title: 'With token tiers', run: () => { controllers.interchange.saveEAF(true) } },
    { id: 'file:saveJSON', title: 'Save JSON', run: () => { void controllers.interchange.saveJSON() } },
    { id: 'file:exportVTT', title: 'Export .vtt (subtitles)', run: () => { controllers.interchange.exportVTT() } },
    { id: 'file:exportTXT', title: 'Export .txt (transcript)', run: () => { controllers.interchange.exportTXT() } },
    { id: 'file:exportCSV', title: 'Export .csv (transcript + annotations)', run: () => { controllers.interchange.exportCSV() } },
    { id: 'file:exportBoxesCSV', title: 'Export .csv (video boxes)', run: () => { controllers.interchange.exportBoxesCSV() } },
    { id: 'file:openTemplate', title: 'Open template…', run: () => { void controllers.interchange.openTemplate() } },
    { id: 'file:saveTemplate', title: 'Save template', run: () => { controllers.interchange.saveTemplate() } },
    { id: 'file:saveETF', title: 'Save ETF', run: () => { controllers.interchange.saveETF() } },
    { id: 'file:saveMMETF', title: 'Save MMETF', run: () => { controllers.interchange.saveMMETF() } },
    { id: 'file:applyTemplate', title: 'Apply template…', run: () => { void controllers.interchange.applyTemplate() } },
    { id: 'file:setLanguage', title: 'Language…', label: () => `Language: ${session.documentLanguage}`, run: () => { void controllers.interchange.setLanguage() } },
    { id: 'tracks:importCOCO', title: 'Import COCO JSON…', run: () => { void controllers.videoTracks.importTracksCoco() } },
    { id: 'tracks:importMOT', title: 'Import MOT CSV…', run: () => { void controllers.videoTracks.importTracksMot() } },
    { id: 'plugins:manage', title: 'Plugins…', run: () => { controllers.userPlugins.dialogOpen = true } },
    { id: 'collaborate:start', title: 'Start collaboration…', enabled: () => controllers.collaboration.collabStatus === 'off', run: () => { controllers.collaboration.openDialog() } },
    { id: 'window:close-requested', title: 'Close window', run: () => { void controllers.docFile.requestClose() } },

    // Playback and audio mix
    { id: 'playback:speedUp', title: _actionLabel('speed_up'), binding: 'speed_up', alsoKey: e => e.ctrlKey && e.key === '+', run: () => { controllers.transport.stepSpeedUp() } },
    { id: 'playback:speedDown', title: _actionLabel('speed_down'), binding: 'speed_down', alsoKey: e => e.ctrlKey && e.key === '-', run: () => { controllers.transport.stepSpeedDown() } },
    { id: 'audio:soloNext', title: _actionLabel('solo_next_track'), binding: 'solo_next_track', keyExclusive: true, run: () => { controllers.transport.soloNextTrack() } },
    { id: 'audio:soloPrev', title: _actionLabel('solo_prev_track'), binding: 'solo_prev_track', keyExclusive: true, run: () => { controllers.transport.soloPrevTrack() } },
    { id: 'audio:unmuteAll', title: _actionLabel('unmute_all_tracks'), binding: 'unmute_all_tracks', keyExclusive: true, run: () => { controllers.transport.unmuteAllTracks() } },
    { id: 'playback:toggleGlobal', title: _actionLabel('play_pause_global'), binding: 'play_pause_global', keyExclusive: true, run: () => { controllers.transport.togglePlay() } },
    { id: 'playback:loopUtterance', title: _actionLabel('loop_play'), binding: 'loop_play', keyExclusive: true, run: () => { controllers.transport.toggleLoopPlay() } },
    {
      id: 'playback:stopLoop', title: _actionLabel('stop_loop_play'), binding: 'stop_loop_play', keyExclusive: true,
      run: () => { controllers.media.multiPlayer.pause(); session.loopRegion = null; session.timeline?.setLoopRegion(null); controllers.media.multiPlayer.setLoop(null) },
    },
    { id: 'playback:nextUtterance', title: _actionLabel('next_utterance'), binding: 'next_utterance', keyExclusive: true, run: () => { controllers.transport.playNextUtt() } },
    { id: 'playback:prevUtterance', title: _actionLabel('prev_utterance'), binding: 'prev_utterance', keyExclusive: true, run: () => { controllers.transport.playCurrentOrPrevUtt() } },

    // View
    { id: 'view:toggleTranscript', title: 'Transcript', binding: 'toggle_transcript', checked: () => session.view.showTranscript, run: () => { session.view.showTranscript = !session.view.showTranscript } },
    { id: 'view:toggleInspector', title: 'Tool panel', binding: 'toggle_inspector', checked: () => session.view.showInspector, run: () => { session.view.showInspector = !session.view.showInspector } },
    { id: 'view:toggleGlosses', title: 'Show glosses', binding: 'toggle_glosses', checked: () => session.view.showGlosses, run: () => { session.view.showGlosses = !session.view.showGlosses; setGlossesVisible(session.view.showGlosses) } },
    { id: 'view:toggleMentions', title: 'Show entity mentions', checked: () => session.view.showRepresentations, run: () => { session.view.showRepresentations = !session.view.showRepresentations; setRepresentationsVisible(session.view.showRepresentations) } },
    { id: 'view:toggleTextlets', title: 'Show textlet highlighting', checked: () => session.view.showTextlets, run: () => { session.view.showTextlets = !session.view.showTextlets } },
    { id: 'view:toggleUttTiers', title: 'Show utt. tier names', binding: 'toggle_utt_tiers', checked: () => session.view.showUttTierNames, run: () => { session.view.showUttTierNames = !session.view.showUttTierNames; setUttTiersVisible(session.view.showUttTierNames) } },
    {
      id: 'view:guidesAll', title: 'Show all', checked: () => session.view.showLeftGuide && session.view.showSepGuide && session.view.showRightGuide,
      run: () => {
        const allOn = session.view.showLeftGuide && session.view.showSepGuide && session.view.showRightGuide
        session.view.showLeftGuide = !allOn; session.view.showSepGuide = !allOn; session.view.showRightGuide = !allOn
        session.view.showGuides = !allOn
      },
    },
    { id: 'view:guideLeft', title: 'Left margin', checked: () => session.view.showLeftGuide, run: () => { session.view.showLeftGuide = !session.view.showLeftGuide; _toggleGuides() } },
    { id: 'view:guideSeparator', title: 'Column separator', checked: () => session.view.showSepGuide, run: () => { session.view.showSepGuide = !session.view.showSepGuide; _toggleGuides() } },
    { id: 'view:guideRight', title: 'Right margin', checked: () => session.view.showRightGuide, run: () => { session.view.showRightGuide = !session.view.showRightGuide; _toggleGuides() } },
    { id: 'view:showStartTime', title: 'Start time', checked: () => session.view.showStartTime, run: () => { session.view.showStartTime = !session.view.showStartTime } },
    { id: 'view:showEndTime', title: 'End time', checked: () => session.view.showEndTime, run: () => { session.view.showEndTime = !session.view.showEndTime } },
    ...[0, 1, 2, 3].map((n): AppCommand => ({
      id: `view:timeDecimals:${n}`, title: String(n), checked: () => session.view.timeDecimals === n,
      run: () => { session.view.timeDecimals = n; session.editor?.setTimeDecimals(n) },
    })),
    { id: 'view:toggleVideoInfo', title: 'Info', checked: () => session.view.showVideoInfo, run: () => { session.view.showVideoInfo = !session.view.showVideoInfo } },
    { id: 'view:trackViz', title: 'Video annotations…', run: () => { controllers.videoTracks.vizDialogOpen = true } },
    { id: 'view:collection', title: 'Collections', run: () => { if (session.desktop !== null) session.view.currentView = session.view.currentView === 'collection' ? 'editor' : 'collection' } },

    // Edit
    { id: 'edit:undo', title: 'Undo', run: () => { app.undoManager.undo() } },
    { id: 'edit:redo', title: 'Redo', run: () => { app.undoManager.redo() } },
    { id: 'edit:insertVisualization', title: 'Insert visualization', run: () => { controllers.images.insertVisualizationBlock() } },
    { id: 'edit:insertComment', title: 'Insert comment', run: () => { controllers.images.insertCommentBlock() } },
    { id: 'edit:participants', title: 'Participants…', run: () => { controllers.tierEditing.participantsDlgOpen = true } },
    { id: 'edit:tiers', title: 'Tiers…', run: () => { controllers.tierEditing.uttTiersDlgOpen = true } },
    { id: 'edit:preferences', title: 'Preferences…', run: () => { session.view.preferencesDlgOpen = true } },
    { id: 'edit:toggleSuggest', title: 'Track changes', checked: () => session.suggestMode, run: () => { session.suggestMode = !session.suggestMode } },

    // Selection — their keys wait until Escape has dismissed what it can.
    { id: 'selection:createTextlet', title: _actionLabel('create_textlet'), binding: 'create_textlet', keyScope: 'global-late', run: () => { controllers.annotationActions.createTextletFromSelection() } },
    { id: 'selection:linkEntity', title: 'Link Entity…', binding: 'link_entity', keyScope: 'global-late', run: () => { controllers.entityTools.openEntityPicker() } },

    // Tier and Type
    { id: 'tier:newTier', title: 'New annotation tier…', run: () => { controllers.tierEditing.addTier() } },
    {
      id: 'tier:segment', title: 'Segment tiers…',
      enabled: () => session.tiers.some(t => !t.parentTierId && !isTokenLtId(t.linguisticTypeId)),
      run: () => { controllers.tierEditing.openSegmentTierDlg() },
    },
    { id: 'type:lingTypes', title: 'Linguistic types…', run: () => { session.view.lingTypeDlgOpen = true } },
    { id: 'type:vocabs', title: 'Vocabularies…', run: () => { session.view.vocabDlgOpen = true } },
    { id: 'type:entities', title: 'Entities…', run: () => { controllers.entityTools.dialogFocusId = null; controllers.entityTools.dialogOpen = true } },
    { id: 'type:patternSchemas', title: 'Pattern schemas…', run: () => { session.view.patternSchemaDlgOpen = true } },
    { id: 'type:symbols', title: 'Transcription symbols…', run: () => { session.view.symbolDlgOpen = true } },
    { id: 'help:shortcuts', title: 'Keyboard shortcuts', run: () => { session.view.openMenu = 'help' } },

    // Transport keys that only apply outside text fields (a bare letter or
    // Space must still type). The first whose key matches runs.
    { id: 'video:toggleBoxDraw', title: _actionLabel('toggle_box_draw'), binding: 'toggle_box_draw', keyScope: 'outside-text', enabled: () => !!controllers.media.mediaState, checked: () => controllers.videoBoxes.drawMode, run: () => { controllers.videoBoxes.toggleDrawMode() } },
    { id: 'video:extendBox', title: _actionLabel('extend_box_here'), binding: 'extend_box_here', keyScope: 'outside-text', enabled: () => controllers.videoBoxes.canExtendHere(), run: () => { controllers.videoBoxes.extendHere() } },
    { id: 'video:removeBoxKeyframe', title: _actionLabel('remove_box_keyframe'), binding: 'remove_box_keyframe', keyScope: 'outside-text', enabled: () => controllers.videoBoxes.selectedBoxVisible(), run: () => { controllers.videoBoxes.removeKeyframeHere() } },
    { id: 'playback:toggle', title: _actionLabel('play_pause'), binding: 'play_pause', keyScope: 'outside-text', run: () => { controllers.transport.togglePlay() } },
    { id: 'playback:toggleLoop', title: _actionLabel('toggle_loop'), binding: 'toggle_loop', keyScope: 'outside-text', run: () => { controllers.transport.toggleLoop() } },
    {
      id: 'timeline:cycleSnap', title: _actionLabel('cycle_snap'), binding: 'cycle_snap', keyScope: 'outside-text',
      run: () => {
        const cycle: Array<'off' | SnapMode> = ['off', ...SNAP_MODES]
        const next = cycle[(cycle.indexOf(session.view.snapMode) + 1) % cycle.length]!
        session.view.snapMode = next
        session.view.snapChannelId = null
        session.timeline?.setSnapEnabled(next !== 'off')
        if (next !== 'off') session.timeline?.setSnapMode(next)
        session.timeline?.setSnapChannel(null)
      },
    },
    { id: 'playback:play', title: _actionLabel('play'), binding: 'play', keyScope: 'outside-text', run: () => { controllers.media.multiPlayer.play() } },
    { id: 'playback:pause', title: _actionLabel('pause'), binding: 'pause', keyScope: 'outside-text', run: () => { controllers.media.multiPlayer.pause() } },
    { id: 'playback:skipBack', title: _actionLabel('skip_back'), binding: 'skip_back', keyScope: 'outside-text', run: () => { controllers.media.multiPlayer.pause(); controllers.transport.skip(-2) } },
    { id: 'playback:stepForward1s', title: _actionLabel('step_forward_1s'), binding: 'step_forward_1s', keyScope: 'outside-text', run: () => { controllers.transport.skip(1) } },
    { id: 'playback:stepBack1s', title: _actionLabel('step_back_1s'), binding: 'step_back_1s', keyScope: 'outside-text', run: () => { controllers.transport.skip(-1) } },
    { id: 'playback:frameForward', title: _actionLabel('frame_forward'), binding: 'frame_forward', keyScope: 'outside-text', run: () => { controllers.transport.skip(1 / 30) } },
    { id: 'playback:frameBack', title: _actionLabel('frame_back'), binding: 'frame_back', keyScope: 'outside-text', run: () => { controllers.transport.skip(-1 / 30) } },
    { id: 'playback:goToStart', title: _actionLabel('go_to_start'), binding: 'go_to_start', keyScope: 'outside-text', run: () => { void controllers.media.multiPlayer.seek(0) } },
    { id: 'playback:goToEnd', title: _actionLabel('go_to_end'), binding: 'go_to_end', keyScope: 'outside-text', run: () => { void controllers.media.multiPlayer.seek(controllers.media.mediaState?.duration ?? 0) } },
  ])
  if (import.meta.env.DEV) {
    app.commands.registerAll([
      { id: 'debug:showFps', title: 'Show Timeline FPS', checked: () => session.view.showFps, run: () => { session.view.showFps = !session.view.showFps } },
      { id: 'debug:decodeTiming', title: 'Decode timing overlay', checked: () => session.view.showDecodeDebug, run: () => { session.view.showDecodeDebug = !session.view.showDecodeDebug } },
      { id: 'debug:debugTray', title: 'Debug tray', checked: () => session.view.showDebugTray, run: () => { session.view.showDebugTray = !session.view.showDebugTray } },
    ])
  }

}

/** Run what a menu row (in-app or native) asked for: a command's id, or
 *  one of the actions that carry an argument after a colon. */
export function runMenuAction(session: Session, controllers: Controllers, commands: CommandRegistry, action: string): void {
  if (commands.run(action)) return
  const { view, store } = session
  const { media, docFile } = controllers
  if (action.startsWith('seek-to-bookmark:')) {
    const bmId = action.slice('seek-to-bookmark:'.length)
    const bm = store.getBookmark(bmId)
    if (bm) { view.currentView = 'editor'; void media.multiPlayer.seek(bm.startSeconds) }
  } else if (action.startsWith('seek-to-time:')) {
    const t = Number(action.slice('seek-to-time:'.length))
    if (Number.isFinite(t)) { view.currentView = 'editor'; void media.multiPlayer.seek(t) }
  } else if (action.startsWith('open-file-at-bookmark:')) {
    // split on the LAST colon — the file path may contain a colon (Windows drive letter)
    const rest = action.slice('open-file-at-bookmark:'.length)
    const sep = rest.lastIndexOf(':')
    const filePath = sep > 0 ? rest.slice(0, sep) : rest
    const bmId = sep > 0 ? rest.slice(sep + 1) : ''
    if (filePath && bmId) void docFile.openMumoPath(filePath, bmId)
  } else if (action.startsWith('open-collection:')) {
    const id = Number(action.slice('open-collection:'.length))
    view.currentView = 'collection'
    if (Number.isFinite(id)) view.collectionFocusReq = { id, n: view.collectionFocusReq.n + 1 }
  } else if (action.startsWith('open-file-at-time:')) {
    // split on the LAST colon — the file path may itself contain colons
    const rest = action.slice('open-file-at-time:'.length)
    const sep = rest.lastIndexOf(':')
    const filePath = sep > 0 ? rest.slice(0, sep) : rest
    const t = sep > 0 ? Number(rest.slice(sep + 1)) : 0
    if (filePath) void docFile.openMumoPath(filePath, undefined, Number.isFinite(t) ? t : 0)
  }
}
