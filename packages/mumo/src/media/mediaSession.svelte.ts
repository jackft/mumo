// The media session: the player for the recording and the files linked to
// it.
//
// One MultiMediaPlayer plays the primary file and any linked ones in sync.
// What it reports — time, loading, waveforms, spectrograms, detected speech,
// pitch — is passed on from here to the timeline, the transcript, the audio
// analysis and plugins. Also here: choosing and linking media files, and
// the list of files saved with the document.

import { MultiMediaPlayer } from '@mumo/media-player'
import type { MediaState, MediaPlayer } from '@mumo/media-player'
import { SvelteMap } from 'svelte/reactivity'
import type { SignalChannel } from '@mumo/timeline'
import { untrack } from 'svelte'
import type { createInterchange } from '../document/interchange.svelte.js'
import type { createAudioAnalysis } from './audioAnalysis.svelte.js'
import type { createVideoTracks } from './videoTracks.svelte.js'
import type { Session } from '../session.svelte.js'
import { formatTimecodeFull } from '../ui/dom.js'

export interface MediaSessionDeps {
  readonly interchange: ReturnType<typeof createInterchange>
  readonly audio: ReturnType<typeof createAudioAnalysis>
  /** Signal rows that come from the document, not the audio (see timelineData). */
  readonly motionSignals: SignalChannel[]
  readonly videoTracks: ReturnType<typeof createVideoTracks>
}

const MEDIA_EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac']

export function createMediaSession(session: Session, app: MediaSessionDeps) {
  /** Media is playing. */
  let isPlaying = $state(false)
  // Media

  let mediaState           = $state<MediaState | null>(null)
  let primaryFrameRate     = $state(30)
  let linkedPlayers    = $state<readonly MediaPlayer[]>([])
  let failedMedia      = $state<Array<{ mediaUrl: string; name: string; offsetSec: number }>>([])

  const mediaEntries = $derived((() => {
    type E = import('@mumo/media-player').MediaEntry
    const loaded: E[] = linkedPlayers.map(p => ({
      kind: 'loaded' as const,
      id: p.id,
      name: p.state?.filename ?? '(loading…)',
      offsetSec: p.track?.offsetSec ?? 0,
    }))

    const missing: E[] = failedMedia.map(m => ({
      kind: 'missing' as const,
      id: m.mediaUrl,
      name: m.name,
      offsetSec: m.offsetSec,
    }))

    if (!app.interchange.eafPassthrough) return [...loaded, ...missing]

    const loadedPaths  = new Set(linkedPlayers.map(p => p.track?.path).filter(Boolean) as string[])
    const loadedHashes = new Set(linkedPlayers.map(p => p.track?.mediaHash).filter(Boolean) as string[])
    const storedHashByIndex = new SvelteMap<number, string>()
    for (const prop of app.interchange.eafPassthrough.properties) {
      const m = prop.name.match(/^mumo:mediaHash:(\d+)$/)
      if (m) storedHashByIndex.set(parseInt(m[1]!), prop.value)
    }
    const loadedPlayerIds = new Set(linkedPlayers.map(p => p.id))
    const unloaded: E[] = app.interchange.eafPassthrough.media
      .filter((desc, i) => {
        const assignedId = app.interchange.eafSlotAssignments.get(desc.mediaUrl)
        if (assignedId && loadedPlayerIds.has(assignedId)) return false
        if (loadedPaths.has(desc.mediaUrl)) return false
        const h = storedHashByIndex.get(i)
        if (h && loadedHashes.has(h)) return false
        return true
      })
      .map(desc => ({
        kind: 'unloaded' as const,
        id: desc.mediaUrl,
        name: desc.mediaUrl.split(/[/\\]/).pop() ?? desc.mediaUrl,
        offsetSec: (desc.timeOrigin ?? 0) / 1000,
      }))

    return [...loaded, ...unloaded, ...missing]
  })())
  let _knownPlayerIds  = new Set<string>()

  function sortSignals(a: SignalChannel, b: SignalChannel): number {
    const pidA = a.id.split(':')[0]!
    const pidB = b.id.split(':')[0]!
    // Primary player first
    const primaryId = multiPlayer.primary?.id ?? ''
    const aP = pidA === primaryId ? 0 : 1
    const bP = pidB === primaryId ? 0 : 1
    if (aP !== bP) return aP - bP
    if (pidA !== pidB) return pidA < pidB ? -1 : 1
    if (a.kind !== b.kind) return a.kind === 'waveform' ? -1 : 1
    const chA = parseInt(a.id.match(/ch(\d+)/)?.[1] ?? '0')
    const chB = parseInt(b.id.match(/ch(\d+)/)?.[1] ?? '0')
    return chA - chB
  }

  function flushSignals() {
    const hidden = session.view.hiddenSignalIds
    // Pitch is stored on the waveform channel but drawn on the same channel's spectrogram (in its
    // Hz scale, over F0). Falls back to the waveform lane when that spectrogram is absent or hidden.
    const specFor = (waveId: string) => waveId.replace(':waveform:', ':spectrogram:')
    const visibleSpecs = new Set(session.mediaSignals.filter(s => s.kind === 'spectrogram' && !hidden.has(s.id)).map(s => s.id))
    const pitchBySpec = new Map<string, NonNullable<SignalChannel['pitch']>>()
    for (const s of session.mediaSignals) {
      if (s.kind === 'waveform' && s.pitch && visibleSpecs.has(specFor(s.id))) pitchBySpec.set(specFor(s.id), s.pitch)
    }
    const out: SignalChannel[] = []
    for (const s of session.mediaSignals) {
      if (s.kind === 'spectrogram') {
        if (hidden.has(s.id)) continue
        const pitch = pitchBySpec.get(s.id)
        out.push(pitch ? { ...s, pitch } : s)
      } else if (s.kind === 'waveform' && s.pitch && pitchBySpec.has(specFor(s.id))) {
        // Pitch moved to the spectrogram — the waveform lane shows bars only (or nothing if hidden).
        if (hidden.has(s.id)) continue
        const rest = { ...s }
        delete rest.pitch
        out.push(rest)
      } else if (!hidden.has(s.id)) {
        out.push(s)
      } else if (s.kind === 'waveform' && app.audio.pitchChannels.has(s.id) && !visibleSpecs.has(specFor(s.id))) {
        // A hidden waveform whose pitch is on (and has no spectrogram to sit on) is still shown,
        // bars suppressed (pitch only).
        out.push({ ...s, pitchOnly: true })
      }
    }
    session.timeline?.setSignals([...out, ...app.motionSignals])
  }

  /** Show this time in the transport's timecode readout. */
  function setTimecode(t: number) {
    session.playhead = t
    const { view } = session
    // deliberate imperative writes: updates at media frame rate, bypassing reactivity
    if (view.timecodeTimeEl) view.timecodeTimeEl.textContent = formatTimecodeFull(t)
    if (view.timecodeFrameNumEl) view.timecodeFrameNumEl.textContent = `f${Math.floor(t * primaryFrameRate)}`
  }

  const customSignalHandlers = new Map<string, (data: unknown) => void>()

  const multiPlayer = new MultiMediaPlayer(
    {
      onPrimaryStateChange(state) {
        // Clear only the primary player's signals; secondary signals survive primary reload
        const pid = multiPlayer.primary?.id
        if (pid) session.mediaSignals = session.mediaSignals.filter(s => !s.id.startsWith(pid + ':'))
        app.audio.resetPitchForFile(state?.filename)  // drop stale pitch on file change (recomputes lazily)
        mediaState = state
        session.pluginClock.setDuration(state?.duration ?? 0)
        session.pluginMedia.setPlayers(multiPlayer.players)
        if (state) {
          session.timeline?.setMediaDuration(state.duration)
          const info = multiPlayer.primary?.getVideoInfo()
          if (info) primaryFrameRate = info.framerate
        }
        multiPlayer.setLoop(session.loopRegion)
        // Sync overlay so tracks for the newly loaded video become visible
        app.videoTracks.syncTrackOverlay()
      },
      onPlayersChange(players) {
        linkedPlayers = players
        session.pluginMedia.setPlayers(players)
        // Only remove signals for players that were present before and are now gone.
        // Don't prune signals for players whose analysis completed before they were
        // added to the list (possible during concurrent session restore loads).
        const currIds = new Set(players.map(p => p.id))
        const removedIds = new Set([..._knownPlayerIds].filter(id => !currIds.has(id)))
        _knownPlayerIds = currIds
        if (removedIds.size > 0) {
          session.mediaSignals = session.mediaSignals.filter(s => !removedIds.has(s.id.split(':')[0]!))
          flushSignals()
        }
      },
      onPrimaryPlayheadChange(t) { setTimecode(t); session.timeKeeper.seek(t); session.pluginClock.tick(t) },
      onPrimaryPlayingChange(playing) { isPlaying = playing },
      onWaveform(playerId, ch, bins) {
        const player = multiPlayer.players.find(p => p.id === playerId)
        const isPrimary = playerId === multiPlayer.primary?.id
        const n = player?.state?.channelCount ?? 1
        const chLabel = app.audio.spectrogramSettings.monoMix || n === 1 ? 'wav mono' : ch === 0 ? 'wav L' : ch === 1 ? 'wav R' : `wav ch${ch}`
        const label = isPrimary ? chLabel : `${player?.state?.filename ?? ''} ${chLabel}`
        const id = `${playerId}:waveform:ch${ch}`
        const timeOffset = player?.track?.offsetSec ?? 0
        session.mediaSignals = [
          ...session.mediaSignals.filter(s => s.id !== id),
          { id, label, kind: 'waveform' as const, waveformBins: bins, height: 20, timeOffset },
        ].sort(sortSignals)
        flushSignals()
        // Restore persisted pitch for this channel (from a loaded .mumo) instead of recomputing.
        // Keyed by media identity (path/filename), so it survives the player's new session id.
        const mediaKey = app.audio._mediaKey(player)
        if (mediaKey) {
          const pending = app.audio.pendingLoadedPitch.get(app.audio.pitchKey(mediaKey, ch))
          if (pending) {
            app.audio.pitchTracks.set(id, { times: pending.times, f0: pending.f0, confidence: pending.confidence })
            if (pending.enabled) app.audio.pitchChannels.add(id)  // restore the waveform overlay toggle
            app.audio.pendingLoadedPitch.delete(app.audio.pitchKey(mediaKey, ch))
            app.audio.pitchComputed = true  // suppresses _maybeComputePitch below (no redundant re-detect)
          }
        }
        // Audio analyzed → run the deferred analyzers (VAD if enabled, pitch for any enabled channel).
        app.audio.maybeComputeVad()
        app.audio.maybeComputePitch()
        app.audio.syncPitchOverlay()
      },
      onSpectrogramOverview(playerId, ch, tile) {
        const player = multiPlayer.players.find(p => p.id === playerId)
        const isPrimary = playerId === multiPlayer.primary?.id
        const n = player?.state?.channelCount ?? 1
        const chLabel = app.audio.spectrogramSettings.monoMix || n === 1 ? 'mono' : ch === 0 ? 'L' : ch === 1 ? 'R' : `ch${ch}`
        const label = isPrimary ? `spec ${chLabel}` : `${player?.state?.filename ?? ''} spec ${chLabel}`
        const id = `${playerId}:spectrogram:ch${ch}`
        const timeOffset = player?.track?.offsetSec ?? 0
        // maxFreqHz = the tile's true stored ceiling (analysis stores headroom above the view); the
        // displayed window is [viewMinHz, maxFreqHz(view)] cropped at render.
        const storedCeiling = tile.maxFreqHz ?? app.audio.spectrogramSettings.maxFreqHz
        // Live frequency crop only applies to linear scale (mel rows are non-uniform in Hz).
        const viewMinHz = app.audio.spectrogramSettings.scale === 'mel' ? 0 : app.audio.spectrogramSettings.viewMinHz
        if (!session.mediaSignals.find(s => s.id === id)) {
          session.mediaSignals = [
            ...session.mediaSignals,
            { id, label, kind: 'spectrogram' as const, imageTimeStart: tile.timeStart, imageTimeEnd: tile.timeEnd, height: 40, maxFreqHz: storedCeiling, viewMinHz, viewMaxHz: app.audio.spectrogramSettings.maxFreqHz, spectrogramDynamicRangeDb: app.audio.spectrogramSettings.dynamicRangeDb, spectrogramGamma: app.audio.spectrogramSettings.gamma, timeOffset },
          ].sort(sortSignals)
        } else {
          session.mediaSignals = session.mediaSignals.map(s => s.id === id ? { ...s, label, maxFreqHz: storedCeiling, viewMinHz, viewMaxHz: app.audio.spectrogramSettings.maxFreqHz, spectrogramDynamicRangeDb: app.audio.spectrogramSettings.dynamicRangeDb, spectrogramGamma: app.audio.spectrogramSettings.gamma } : s)
        }
        flushSignals()
        session.timeline?.setSpectrogramOverview(id, tile)
      },
      onSpectrogramTile(playerId, ch, tile) {
        session.timeline?.addSpectrogramTile(`${playerId}:spectrogram:ch${ch}`, tile)
      },
      onOnsets(playerId, ch, timestamps, strengths, bandTimestamps, bandStrengths) {
        const waveId = `${playerId}:waveform:ch${ch}`
        const specId = `${playerId}:spectrogram:ch${ch}`
        session.mediaSignals = session.mediaSignals.map(s =>
          (s.id === waveId || s.id === specId)
            ? { ...s, onsets: timestamps, onsetStrengths: strengths, bandOnsets: bandTimestamps, bandOnsetStrengths: bandStrengths }
            : s
        )
        flushSignals()
      },
      onVad(segments) { session.timeline?.setVadSegments(segments); session.mergedVadSegments = segments; app.audio.vadComputed = true; app.audio.vadComputing = false; app.audio.vadProgress = null },
      onVadProgress(done, total) {
        // Final progress clears the running flag even if VAD is disabled (model/WASM unavailable).
        if (done >= total && total > 0) { app.audio.vadProgress = null; app.audio.vadComputing = false }
        else app.audio.vadProgress = { done, total }
      },
      onPitch(playerId, ch, track) {
        // Pitch overlays the matching waveform channel. Keep the raw track; the confidence gate is
        // applied when building the overlay (see _buildPitchOverlay).
        app.audio.pitchTracks.set(`${playerId}:waveform:ch${ch}`, { times: track.times, f0: track.f0, confidence: track.confidence })
        app.audio.pitchComputed = true; app.audio.pitchComputing = false; app.audio.pitchProgress = null
        app.audio.syncPitchOverlay()
      },
      onPitchProgress(done, total) {
        // The final progress (done≥total) marks the pass complete — clear the running flag even if
        // no track arrives (pitch disabled: WASM/model unavailable), so it isn't stuck.
        if (done >= total && total > 0) { app.audio.pitchProgress = null; app.audio.pitchComputing = false }
        else app.audio.pitchProgress = { done, total }
      },
      onProgress(done, total) {
        app.audio.spectrogramProgress = (done >= total && total > 0) ? null : { done, total }
      },
      onError(message) { console.error('Media worker error:', message) },
      onCustom(pluginId, data) {
        const handler = customSignalHandlers.get(pluginId)
        if (handler) handler(data)
        else console.debug('[custom signal]', pluginId, data)
      },
    },
    untrack(() => session.platform),
    untrack(() => session.embedConfig?.workerUrl),
  )

  async function loadMediaFile(file: File, path: string | null = null) {
    await multiPlayer.loadPrimary(file, path)
  }

  async function _openMediaPicker() {
    const result = await session.platform.openBinaryFile(MEDIA_EXTENSIONS, 'Media files')
    if (result) await loadMediaFile(result.file, result.path)
  }

  async function linkMediaFile(offsetSec = 0) {
    const result = await session.platform.openBinaryFile(MEDIA_EXTENSIONS, 'Media files')
    if (result) await multiPlayer.addTrack(result.file, result.path, offsetSec)
  }

  // ── The linked-media dialog ───────────────────────────────────────────
  // Its rows are players that are loaded, files the document names that
  // are not loaded yet, and files that could not be found.

  /** Choose the file for a row that has none loaded. */
  async function locateLinkedMedia(url: string) {
    const failed = failedMedia.find(m => m.mediaUrl === url)
    if (failed) {
      const result = await session.platform.openBinaryFile(MEDIA_EXTENSIONS, `Locate ${failed.name}`)
      if (!result) return
      await multiPlayer.addTrack(result.file, result.path, failed.offsetSec)
      failedMedia = failedMedia.filter(m => m.mediaUrl !== url)
      return
    }
    const stored = app.interchange.eafPassthrough?.media.find(d => d.mediaUrl === url)
    const offsetSec = (stored?.timeOrigin ?? 0) / 1000
    const result = await session.platform.openBinaryFile(MEDIA_EXTENSIONS, 'Media files')
    if (!result) return
    const player = await multiPlayer.addTrack(result.file, result.path, offsetSec)
    app.interchange.eafSlotAssignments = new SvelteMap(app.interchange.eafSlotAssignments).set(url, player.id)
  }

  function removeLinkedMedia(id: string) {
    const { interchange } = app
    if (multiPlayer.players.some(p => p.id === id)) {
      multiPlayer.removeTrack(id)
      const updated = new SvelteMap(interchange.eafSlotAssignments)
      for (const [url, pid] of updated) if (pid === id) updated.delete(url)
      interchange.eafSlotAssignments = updated
    } else if (failedMedia.some(m => m.mediaUrl === id)) {
      failedMedia = failedMedia.filter(m => m.mediaUrl !== id)
    } else if (interchange.eafPassthrough) {
      interchange.eafPassthrough = { ...interchange.eafPassthrough, media: interchange.eafPassthrough.media.filter(d => d.mediaUrl !== id) }
    }
  }

  function setLinkedMediaOffset(id: string, offsetSec: number) {
    const { interchange } = app
    if (multiPlayer.players.some(p => p.id === id)) {
      multiPlayer.updateTrackOffset(id, offsetSec)
      session.pluginMedia.setPlayers(multiPlayer.players)
      session.mediaSignals = session.mediaSignals.map(s =>
        s.id.startsWith(id + ':') ? { ...s, timeOffset: offsetSec } : s
      )
      flushSignals()
    } else if (interchange.eafPassthrough) {
      interchange.eafPassthrough = {
        ...interchange.eafPassthrough,
        media: interchange.eafPassthrough.media.map(d =>
          d.mediaUrl === id ? { ...d, timeOrigin: Math.round(offsetSec * 1000) } : d
        ),
      }
    }
  }

  // While playing, keep the utterance being spoken in view in the transcript.
  session.timeKeeper.onActiveChange((added) => {
    if (!isPlaying || added.length === 0) return
    const scrollEl = session.view.editorScrollEl
    if (!scrollEl) return
    const el = scrollEl.querySelector<HTMLElement>(`[data-id="${added[0]!}"]`)
    if (!el) return
    const elRect = el.getBoundingClientRect()
    const containerRect = scrollEl.getBoundingClientRect()
    const elTopInView = elRect.top - containerRect.top
    const elBottomInView = elRect.bottom - containerRect.top
    if (elBottomInView > scrollEl.clientHeight || elTopInView < 0) {
      scrollEl.scrollTo({ top: scrollEl.scrollTop + elTopInView - 40, behavior: 'smooth' })
    }
  })

  return {
    get isPlaying() { return isPlaying },
    set isPlaying(value) { isPlaying = value },
    get mediaState() { return mediaState },
    /** Every loaded media player (primary first), reassigned whenever one is added or removed. */
    get players() { return linkedPlayers },
    get primaryFrameRate() { return primaryFrameRate },
    get failedMedia() { return failedMedia },
    set failedMedia(value) { failedMedia = value },
    get mediaEntries() { return mediaEntries },
    flushSignals,
    multiPlayer,
    linkMediaFile,
    setTimecode,
    locateLinkedMedia,
    removeLinkedMedia,
    setLinkedMediaOffset,
  }
}
