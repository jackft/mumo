// Video tracks: boxes, keypoints and head orientation drawn over the video.
//
// Tracks are imported from detector output (COCO, MOT) and mapped to
// participants; each becomes a tier whose lane, when clicked, focuses the
// track in the video. Here: the import, which track is focused, what is
// drawn (the Video annotations dialog), and the orientation gizmo that
// follows the focused track.

import { DEFAULT_ORIENTATION_LEVELS, angleAt, importCoco, importMot } from '@mumo/core'
import type { ID, TrackSet, OrientationStore } from '@mumo/core'
import { SvelteMap } from 'svelte/reactivity'
import type { VizOptions, LevelState, TrackOverlayPlugin, OrientationPlugin, MultiMediaPlayer } from '@mumo/media-player'
import { notify } from './ask.svelte.js'
import type { Session } from './session.svelte.js'

export interface VideoTracksDeps {
  readonly orientationStore: OrientationStore
  readonly trackOverlay: TrackOverlayPlugin
  readonly orientationOverlay: OrientationPlugin
  readonly multiPlayer: MultiMediaPlayer
}

export function createVideoTracks(session: Session, app: VideoTracksDeps) {
  const { trackStore, store } = session
  const { orientationStore, trackOverlay, orientationOverlay } = app

  let focusedTrack   = $state<{ trackSetId: ID; trackId: ID } | null>(null)
  let orientEnabled    = $state(true)
  /** Bumped on every orientation keyframe change (store is plain Yjs, not itself reactive $state) so the gizmo-feeding $effect below re-reads it. */
  let _orientRev        = $state(0)
  orientationStore.onChange(() => { _orientRev++ })
  let vizDialogOpen  = $state(false)
  let trackHiddenIds   = $state(new Set<ID>())

  // After Timeline mounts, push initial data imperatively.
  // Must re-run docToTimeline here (not use cached timelineData) because
  // timelineData is computed before syncStore() populates the token store.
  // Track overlay: focus/unfocus a track tier by clicking its lane

  function handleLaneClick(laneId: string): void {
    if (!laneId.startsWith('ann:')) { _setFocusedTrack(null); return }
    const tierId = laneId.slice(4)
    const tier = session.tiers.find(t => t.id === tierId)
    _setFocusedTrack(tier?.trackRef ?? null)
  }

  function _setFocusedTrack(ref: { trackSetId: ID; trackId: ID } | null): void {
    focusedTrack = ref
    trackOverlay.setFocusedTrack(ref?.trackSetId ?? null, ref?.trackId ?? null)
  }

  function syncTrackOverlay(): void {
    const defaults = _trackImportDefaults()
    trackOverlay.setVideoRef(defaults.videoRef)
    const participantMap = new SvelteMap<string, string>()
    for (const t of session.tiers) {
      if (t.trackRef && t.participant) participantMap.set(t.trackRef.trackId, t.participant)
    }
    trackOverlay.setParticipantMap(participantMap)
    hasVizTracks = trackOverlay.getTrackEntries().length > 0
  }

  function _setTrackVisible(trackId: ID, visible: boolean): void {
    trackOverlay.setTrackVisible(trackId, visible)
    trackHiddenIds = new Set(trackOverlay.hiddenTrackIds)
  }

  let trackVizOptions = $state({ ...trackOverlay.vizOptions })
  let vizEnabled = $state(true)
  let hasVizTracks    = $state(false)

  function _setVizOptions(opts: Partial<VizOptions>): void {
    trackOverlay.setVizOptions(opts)
    trackVizOptions = { ...trackOverlay.vizOptions }
  }

  function toggleTrackViz(): void {
    vizEnabled = !vizEnabled
    trackOverlay.setEnabled(vizEnabled)
  }

  function toggleOrient(): void {
    orientEnabled = !orientEnabled
    orientationOverlay.setEnabled(orientEnabled)
  }

  // Orientation gizmo anchor + per-level readout for whichever track is
  // focused, recomputed on every playhead tick (reactive $state, updated at
  // media frame rate — see _setTimecode) or focus change. No keypoint-guess
  // wiring here (that's tracking-fixer-only for now — no "linked pose track"
  // concept exists in the main app yet).
  $effect(() => {
    void session.playhead; void focusedTrack; void orientEnabled; void _orientRev
    const ref = focusedTrack
    const ts = ref ? trackStore.getTrackSet(ref.trackSetId) : null
    if (!ref || !ts) { orientationOverlay.setData(null); return }
    const frame = Math.round(session.playhead * ts.frameRate)
    const det = trackStore.getDetectionAt(ref.trackSetId, ref.trackId, frame)
    const anchor: [number, number] | null =
      !det ? null :
      det.type === 'bbox' ? [det.cx, det.cy] :
      det.type === 'point' ? [det.x, det.y] :
      (det.keypoints[0] ? [det.keypoints[0].x, det.keypoints[0].y] : null)
    if (!anchor) { orientationOverlay.setData(null); return }
    const orientations = orientationStore.get(ref.trackSetId, ref.trackId)
    const levels: LevelState[] = DEFAULT_ORIENTATION_LEVELS.map((level) => {
      const kfs = orientations[level.id] ?? []
      return {
        id: level.id,
        deg: angleAt(kfs, frame),
        hasKeyframeHere: kfs.some((k) => k.frame === frame),
        guessDeg: null,
        ...(level.color !== undefined ? { color: level.color } : {}),
      }
    })
    orientationOverlay.setData({ anchor, levels })
  })

  let mappingDialogTrackSet = $state<TrackSet | null>(null)

  // --- Track importers ---

  function _trackImportDefaults(): { videoRef: string; frameRate: number; videoWidth: number; videoHeight: number } {
    const info  = app.multiPlayer.primary?.getVideoInfo()
    const state = app.multiPlayer.primary?.state
    const filename = state?.filename ?? (state as { path?: string } | null)?.path ?? 'video.mp4'
    const videoRef = filename.split(/[/\\]/).pop() ?? filename
    return {
      videoRef,
      frameRate:   info?.framerate   ?? 30,
      videoWidth:  info?.videoWidth  ?? 640,
      videoHeight: info?.videoHeight ?? 360,
    }
  }

  async function importTracksCoco() {
    const result = await session.platform.openTextFile(['json'], 'COCO JSON')
    if (!result) return
    try {
      const defaults = _trackImportDefaults()
      const name = result.name?.replace(/\.[^.]+$/, '') ?? 'tracks'
      const ts = importCoco(trackStore, { data: result.text, name, ...defaults })
      mappingDialogTrackSet = ts
    } catch (err) {
      console.error('COCO import failed:', err)
      void notify('Could not import COCO JSON — see console for details.')
    }
  }

  async function importTracksMot() {
    const result = await session.platform.openTextFile(['csv', 'txt'], 'MOT CSV')
    if (!result) return
    try {
      const defaults = _trackImportDefaults()
      const name = result.name?.replace(/\.[^.]+$/, '') ?? 'tracks'
      const ts = importMot(trackStore, { csv: result.text, name, ...defaults })
      mappingDialogTrackSet = ts
    } catch (err) {
      console.error('MOT import failed:', err)
      void notify('Could not import MOT CSV — see console for details.')
    }
  }

  function confirmTrackMapping(rows: { trackId: string; tierName: string; participant: string }[]) {
    const ts = mappingDialogTrackSet
    mappingDialogTrackSet = null
    if (!ts) return
    for (const row of rows) {
      store.addTier(row.tierName, {
        trackRef: { trackSetId: ts.id, trackId: row.trackId },
      })
    }
    syncTrackOverlay()
  }

  /** Put the track and orientation overlays on the primary video (the
   *  player queues them until it and its canvas exist) and wire what the
   *  user does on them back to playback, the timeline and the document. */
  function attachOverlays(): void {
    const { multiPlayer } = app
    const focusedTrackSet = () => focusedTrack ? trackStore.getTrackSet(focusedTrack.trackSetId) : null
    multiPlayer.addPrimaryPlugin(trackOverlay)
    trackOverlay.onSeekToFrame = (frame) => {
      const ts = focusedTrackSet()
      if (ts) multiPlayer.seek(frame / ts.frameRate)
    }
    trackOverlay.onScrubToFrame = (frame) => {
      const ts = focusedTrackSet()
      if (ts) multiPlayer.scrub(frame / ts.frameRate)
    }
    trackOverlay.onEndScrub = () => multiPlayer.endScrub()
    trackOverlay.onSelectRange = (lo, hi) => {
      const ts = focusedTrackSet()
      if (ts) session.timeline?.setSelection(lo / ts.frameRate, hi / ts.frameRate)
    }

    // Body-orientation gizmo overlay — same addPrimaryPlugin treatment as
    // trackOverlay (plugin-api has no video-canvas surface; see
    // orientation-store.ts). Scoped to whichever track is focused.
    multiPlayer.addPrimaryPlugin(orientationOverlay)
    orientationOverlay.onCommit = (levelId, deg) => {
      const ref = focusedTrack
      if (!ref) return
      const ts = trackStore.getTrackSet(ref.trackSetId)
      if (!ts) return
      const frame = Math.round(session.playhead * ts.frameRate)
      orientationStore.setKeyframe(ref.trackSetId, ref.trackId, levelId, frame, deg)
    }
  }

  return {
    attachOverlays,
    get focusedTrack() { return focusedTrack },
    get orientEnabled() { return orientEnabled },
    get vizDialogOpen() { return vizDialogOpen },
    set vizDialogOpen(value) { vizDialogOpen = value },
    get trackHiddenIds() { return trackHiddenIds },
    handleLaneClick,
    _setFocusedTrack,
    syncTrackOverlay,
    _setTrackVisible,
    get trackVizOptions() { return trackVizOptions },
    get vizEnabled() { return vizEnabled },
    get hasVizTracks() { return hasVizTracks },
    _setVizOptions,
    toggleTrackViz,
    toggleOrient,
    get mappingDialogTrackSet() { return mappingDialogTrackSet },
    set mappingDialogTrackSet(value) { mappingDialogTrackSet = value },
    importTracksCoco,
    importTracksMot,
    confirmTrackMapping,
  }
}
