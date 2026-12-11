// The document file: opening and saving .mumo.
//
// A .mumo file is a zip: the transcript, the annotation store, images and
// artifacts, the video tracks, and the settings that belong to the document
// (audio analysis, fonts, linked media). Loading replaces everything the
// app holds about the open document; saving gathers it back up.
//
// Other formats (ELAN, JSON, …) are in interchange.svelte.ts.

import { createEmptyDoc, schema } from '@mumo/core'
import type { TokenRecord, ImageProvenance } from '@mumo/core'
import type { Node } from 'prosemirror-model'
import { unpackMumo, parseMMEAF, applyStoreExtra, relativeMediaUrl, emitMMEAF, packMumo } from '@mumo/serialization'
import type { EAFMediaDescriptor, MumoImageInput, MumoArtifactInput, MumoSpectrogramInput, MumoTrackBufferInput, MumoPitchInput } from '@mumo/serialization'
import { guessMime } from '../platform.js'
import { isDesktop } from '@mumo/media-player'
import { notify } from '../shell/ask.svelte.js'
import { SvelteSet } from 'svelte/reactivity'
import type { FileController } from './fileController.js'
import type { createInterchange } from './interchange.svelte.js'
import type * as Y from 'yjs'
import type { createVideoTracks } from '../media/videoTracks.svelte.js'
import type { createAudioAnalysis } from '../media/audioAnalysis.svelte.js'
import { MediaResolver } from '../media/media-resolver.js'
import type { RecoveryWriter } from './recovery.js'
import type { UnsavedWork } from './unsavedWork.js'
import type { Session } from '../session.svelte.js'
import type { createMediaSession } from '../media/mediaSession.svelte.js'
import type { createArtifacts } from '../artifacts/artifacts.svelte.js'

export interface DocumentFileDeps {
  readonly media: ReturnType<typeof createMediaSession>
  readonly artifactTools: ReturnType<typeof createArtifacts>
  /** Ask what to do with unsaved changes; false = the user cancelled. */
  readonly settleUnsavedWork: (about: string) => Promise<boolean>
  readonly filecontroller: FileController
  readonly interchange: ReturnType<typeof createInterchange>
  readonly syncTimeKeeperFromDoc: (doc: Node) => void
  /** Refresh the status bar's list of problems with the file. */
  readonly recomputeWarnings: (doc?: Node) => void
  readonly undoManager: Y.UndoManager
  /** Mark the document as having no unsaved changes. */
  readonly documentIsClean: () => void
  readonly videoTracks: ReturnType<typeof createVideoTracks>
  readonly audio: ReturnType<typeof createAudioAnalysis>
  readonly recoveryWriter: RecoveryWriter | null
  readonly recoveryId: `${string}-${string}-${string}-${string}-${string}`
  /** Tell the user which plugins the document wants that are not installed. */
  readonly reportUnmetPlugins: () => void
  /** Tracks whether the document has changes not yet on disk. */
  readonly unsavedWork: UnsavedWork
}

export function createDocumentFile(session: Session, app: DocumentFileDeps) {
  /** Finds a document's media files on this machine. */
  const mediaResolver = new MediaResolver()
  async function newDoc() {
    if (!await app.settleUnsavedWork('starting a new document')) return
    for (const p of app.media.multiPlayer.players.slice()) app.media.multiPlayer.removeTrack(p.id)
    for (const url of session.imageRegistry.values()) URL.revokeObjectURL(url)
    session.imageRegistry.clear()
    session.artifactRegistry.clear()
    session.store.loadJSON({ annotations: [] })
    session.transcriptFont = session.store.getTranscriptFont()
    app.filecontroller.currentFilename = null
    app.filecontroller.currentFormat = null
    app.interchange.eafPassthrough = null
    app.interchange.eafSlotAssignments = new Map()
    applyNewDoc(createEmptyDoc())
  }

  function applyNewDoc(doc: Node, tokens?: TokenRecord[]) {
    session.currentDoc = doc
    lastDocNodeCount = doc.childCount
    app.syncTimeKeeperFromDoc(doc)
    app.recomputeWarnings(doc)
    session.editor?.resetDoc(doc, tokens)
    app.undoManager.clear()
    app.documentIsClean()
  }

  let lastDocNodeCount = session.initialDoc.childCount

  /** Shared .mumo load: images, doc + store, tracks, linked media, spectrogram overviews. */
  async function loadMumoBytes(bytes: Uint8Array, filePath: string | null = null): Promise<void> {
    app.media.failedMedia = []
    for (const p of app.media.multiPlayer.players.slice(1)) app.media.multiPlayer.removeTrack(p.id)
    const unpacked = unpackMumo(bytes)
    for (const url of session.imageRegistry.values()) URL.revokeObjectURL(url)
    session.imageRegistry.clear()
    for (const [path, data] of unpacked.images) {
      const imgFilename = path.split('/').pop() ?? path
      const id = imgFilename.replace(/\.[^.]+$/, '')
      const fileExt = (imgFilename.split('.').pop() ?? 'png').toLowerCase()
      const mime = fileExt === 'jpg' || fileExt === 'jpeg' ? 'image/jpeg' : fileExt === 'webp' ? 'image/webp' : fileExt === 'gif' ? 'image/gif' : 'image/png'
      session.imageRegistry.set(id, URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type: mime })))
    }
    session.artifactRegistry.clear()
    for (const entry of unpacked.artifactEntries) {
      const data = unpacked.artifacts.get(entry.id)
      if (!data) continue
      const filename = entry.path.split('/').pop() ?? entry.id
      session.artifactRegistry.set(entry.id, { filename, data })
    }
    const parsed = parseMMEAF(unpacked.mmeaf, { annotationSections: session.pluginHost.annotationSections() })
    const newDoc = schema.nodeFromJSON(parsed.doc)
    session.store.loadJSON({
      annotations: parsed.annotations, tiers: parsed.tiers, vocabularies: parsed.vocabularies,
      linguisticTypes: parsed.linguisticTypes, patternSchemas: parsed.patternSchemas, patterns: parsed.patterns,
      participants: parsed.participants, symbolDefs: parsed.symbolDefs, transcriptFont: parsed.transcriptFont,
      bookmarks: parsed.bookmarks ?? [],
      entities: parsed.entities, artifacts: parsed.artifacts, relations: parsed.relations,
      pluginData: parsed.pluginData,
    })
    if (parsed.artifacts.length > 0) app.artifactTools.revealArtifacts()
    // Archives written before plugin data moved into the MMEAF keep it in a sidecar.
    applyStoreExtra(session.store, unpacked.storeExtra)
    session.store.loadTokenTimes(parsed.tokenTimes ?? {})
    applyNewDoc(newDoc, parsed.tokens)
    for (const sug of parsed.suggestions ?? []) session.store.addSuggestion(sug.change, sug.authorId, sug.note, sug.id)
    session.transcriptFont = session.store.getTranscriptFont()
    if (unpacked.trackSetsJSON) {
      session.trackStore.loadJSON(JSON.parse(unpacked.trackSetsJSON))
      for (const [key, buf] of unpacked.trackBuffers) {
        const slash = key.indexOf('/')
        const aligned = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
        session.trackStore.loadBuffer(key.slice(0, slash), key.slice(slash + 1), new Float32Array(aligned))
      }
      app.videoTracks.syncTrackOverlay()
    }
    // Restore persisted pitch. Settings first (so the confidence gate / range match how it was
    // computed); then stash the raw f0 tracks keyed by media identity — onWaveform injects each into
    // pitchTracks when that channel's waveform signal arrives, so nothing is re-detected.
    app.audio.pendingLoadedPitch.clear()
    app.audio.pitchChannelSettings.clear()
    if (parsed.pitchConfig) {
      app.audio.pitchSettings = app.audio.metaToPitchSettings(parsed.pitchConfig.defaults)
      app.media.multiPlayer.setPitchSettings(app.audio.pitchSettings)
      for (const c of parsed.pitchConfig.channels ?? []) {
        app.audio.pitchChannelSettings.set(app.audio.pitchKey(c.mediaKey, c.channelIndex), { mediaKey: c.mediaKey, channelIndex: c.channelIndex, settings: app.audio.metaToPitchSettings(c.settings) })
      }
    }
    for (const entry of unpacked.manifest.pitch ?? []) {
      const raw = unpacked.pitch.get(entry.path)
      if (!raw) continue
      const aligned = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
      const all = new Float32Array(aligned)
      const n = entry.numFrames
      if (all.length < n * 3) continue  // truncated / corrupt sidecar
      app.audio.pendingLoadedPitch.set(app.audio.pitchKey(entry.mediaKey, entry.channelIndex), {
        times: all.slice(0, n), f0: all.slice(n, n * 2), confidence: all.slice(n * 2, n * 3),
        enabled: entry.enabled === true,
      })
    }
    // Media descriptors from the MMEAF, or synthesized from the manifest's
    // mediaPaths for old .mumo files saved before MEDIA_DESCRIPTOR was embedded.
    const mediaDescs: EAFMediaDescriptor[] = parsed.media.length > 0
      ? parsed.media
      : (unpacked.manifest.mediaPaths ?? []).map(p => ({ mediaUrl: p, mimeType: guessMime(p.split(/[/\\]/).pop() ?? '') }))
    if (mediaDescs.length > 0) {
      // Resolve everything first (may prompt for moved files), then start the
      // loads with the primary first so it deterministically claims players[0].
      // Racing resolve+load let a secondary land at players[0] and be clobbered
      // by the primary's load, taking its offset with it.
      const resolved = await Promise.all(mediaDescs.map(async desc => {
        try { return await mediaResolver.resolve(desc, filePath, session.platform) } catch { return null }
      }))
      const loads: Promise<unknown>[] = []
      mediaDescs.forEach((desc, i) => {
        const result = resolved[i]
        const offsetSec = (desc.timeOrigin ?? 0) / 1000
        if (!result) {
          app.media.failedMedia = [...app.media.failedMedia, {
            mediaUrl: desc.mediaUrl,
            name: desc.mediaUrl.replace(/\\/g, '/').split('/').pop() ?? desc.mediaUrl,
            offsetSec,
          }]
          return
        }
        const load = i === 0
          ? (result.kind === 'url' ? app.media.multiPlayer.loadPrimaryUrl(result.url, offsetSec) : app.media.multiPlayer.loadPrimary(result.file, result.path, offsetSec))
          : (result.kind === 'url' ? app.media.multiPlayer.addTrackUrl(result.url, offsetSec) : app.media.multiPlayer.addTrack(result.file, result.path, offsetSec))
        loads.push(load.catch(() => { /* media file may have moved */ }))
      })
      await Promise.all(loads)
    }
    if (app.media.failedMedia.length > 0) session.view.linkedMediaOpen = true
    app.documentIsClean()
  }

  function loadMumo() { void app.filecontroller.openFile(['mumo']) }

  async function requestClose() {
    if (!await app.settleUnsavedWork('closing')) return
    await app.recoveryWriter?.discard(app.recoveryId)
    await session.desktop?.closeWindow()
  }

  async function openMumoPath(filePath: string, seekFragId?: string, seekTime?: number) {
    try {
      if (!isDesktop(session.platform)) return
      if (!await app.settleUnsavedWork('opening another document')) return
      const raw = await session.platform.readFileAsBytes(filePath)
      if (!raw) return
      const filename = filePath.split(/[/\\]/).pop() ?? filePath
      await loadMumoBytes(new Uint8Array(raw), filePath)
      app.reportUnmetPlugins()
      app.filecontroller.currentFilename = filename
      app.filecontroller.currentFilePath = filePath
      app.filecontroller.currentFormat   = 'mumo'
      session.view.currentView = 'editor'
      if (seekFragId) {
        const bm = session.store.getBookmark(seekFragId)
        if (bm) void app.media.multiPlayer.seek(bm.startSeconds)
      } else if (seekTime != null) {
        void app.media.multiPlayer.seek(seekTime)
      }
    } catch (err) {
      console.error('Failed to open mumo file:', err)
    }
  }

  async function saveMumoAs() {
    if (session.desktop) {
      const filePath = await session.desktop.showSaveDialog(app.filecontroller.currentFilename ?? 'transcript.mumo')
      if (!filePath) return
      app.filecontroller.currentFilePath = filePath
      app.filecontroller.currentFilename = filePath.split(/[/\\]/).pop() ?? filePath
    } else {
      const name = await app.filecontroller.promptSaveAs()
      if (!name) return
    }
    await saveMumo()
  }

  /** The save being written right now, if any (never rejects). */
  let saveInFlight: Promise<void> | null = null

  function saveMumo(): Promise<void> {
    const save = _writeMumo().finally(() => { if (saveInFlight === save) saveInFlight = null })
    saveInFlight = save
    return save
  }

  async function _writeMumo() {
    const revision = app.unsavedWork.revision()
    const packed = await buildMumoBytes(true)
    if (!packed) return
    if (session.desktop && app.filecontroller.currentFilePath) {
      try {
        await session.desktop.saveFile(app.filecontroller.currentFilePath, packed)
      } catch (err) {
        console.error('Failed to save:', err)
        void notify(`Failed to save file:\n${err instanceof Error ? err.message : String(err)}`)
        return
      }
    } else {
      const a = Object.assign(document.createElement('a'), {
        href: URL.createObjectURL(new Blob([(packed.buffer as ArrayBuffer).slice(packed.byteOffset, packed.byteOffset + packed.byteLength)], { type: 'application/zip' })),
        download: app.filecontroller.currentFilename ?? 'transcript.mumo',
      })
      a.click()
      URL.revokeObjectURL(a.href)
    }
    app.unsavedWork.markSaved(revision)
    if (!app.unsavedWork.dirty) void app.recoveryWriter?.discard(app.recoveryId)
  }

  /** The document as a .mumo archive, or null when it cannot be written
   *  whole (`reportProblems` tells the user why). */
  async function buildMumoBytes(reportProblems: boolean): Promise<Uint8Array | null> {
    const doc = session.editor?.liveDoc() ?? session.currentDoc

    const docJSON = doc.toJSON() as ReturnType<typeof doc.toJSON>
    const [primaryPlayer, ...secondaryPlayers] = app.media.multiPlayer.players
    const primaryTrack = primaryPlayer?.track
    // RELATIVE_MEDIA_URL makes the file portable: on another machine the absolute
    // path fails, but the cascade finds media kept in the same place relative to the .mumo.
    // For remote URLs (http/rtsp/…) path is null — store the URL directly; no relative path.
    const savePath = app.filecontroller.currentFilePath
    const relFor = (mediaPath: string) => (savePath ? relativeMediaUrl(mediaPath, savePath) : null)
    const additionalMedia = secondaryPlayers.flatMap(p => {
      const t = p.track
      if (!t) return []
      const url = app.interchange.trackToMediaUrl(t)
      if (!url) return []
      const rel = t.path ? relFor(t.path) : null
      return [{
        mediaUrl: url,
        ...(t.file.type ? { mimeType: app.interchange.normalizeMimeType(t.file.type) } : {}),
        ...(rel ? { relativeMediaUrl: rel } : {}),
        ...(t.offsetSec ? { timeOrigin: Math.round(t.offsetSec * 1000) } : {}),
      }]
    })
    const primaryUrl = primaryTrack ? app.interchange.trackToMediaUrl(primaryTrack) : null
    const primaryRel = primaryTrack?.path ? relFor(primaryTrack.path) : null
    const mmeaf = emitMMEAF(docJSON, session.store, {
      annotationSections: session.pluginHost.annotationSections(),
      ...(primaryUrl ? { mediaUrl: primaryUrl } : {}),
      ...(primaryTrack?.file.type ? { mimeType: app.interchange.normalizeMimeType(primaryTrack.file.type) } : {}),
      ...(primaryRel ? { relativeMediaUrl: primaryRel } : {}),
      ...(primaryTrack?.offsetSec ? { timeOrigin: Math.round(primaryTrack.offsetSec * 1000) } : {}),
      ...(additionalMedia.length ? { additionalMedia } : {}),
      pitchConfig: app.audio.buildPitchConfig(),
    }, session.tokenStore)

    const imageInputs: MumoImageInput[] = []
    const seen = new SvelteSet<string>()
    const pending: Promise<void>[] = []

    doc.descendants(node => {
      if (node.type !== schema.nodes['image']) return
      const id = node.attrs.id as string
      if (seen.has(id)) return
      seen.add(id)
      const url = session.imageRegistry.get(id)
      if (!url) return
      const prov = node.attrs.provenance as ImageProvenance | null
      pending.push(
        fetch(url).then(async r => {
          const buf = await r.arrayBuffer()
          const ct = r.headers.get('content-type') ?? 'image/png'
          const ext = ct.includes('jpeg') ? 'jpg' : ct.includes('webp') ? 'webp' : ct.includes('gif') ? 'gif' : 'png'
          imageInputs.push({
            filename: `${id}.${ext}`,
            data: new Uint8Array(buf) as Uint8Array<ArrayBuffer>,
            ...((node.attrs.label as string) ? { label: node.attrs.label as string } : {}),
            ...(prov?.kind === 'screenshot' ? { mediaTimeMs: prov.mediaTimeMs } : {}),
          })
        })
      )
    })

    await Promise.all(pending)

    const artifactInputs: MumoArtifactInput[] = []
    const missingArtifacts: string[] = []
    for (const artifact of session.store.allArtifacts()) {
      if (artifact.source.type !== 'embedded') continue
      const stored = session.artifactRegistry.get(artifact.id)
      if (stored) artifactInputs.push({ id: artifact.id, filename: stored.filename, data: stored.data })
      else missingArtifacts.push(artifact.name)
    }
    if (missingArtifacts.length > 0) {
      if (reportProblems) void notify(`Cannot save: embedded artifact data is missing for ${missingArtifacts.join(', ')}.`)
      return null
    }

    // Collect spectrogram params (no image data — recomputed on load)
    const spectrogramInputs: MumoSpectrogramInput[] = []
    const overviews = session.timeline?.getSpectrogramOverviews() ?? new Map()
    for (const [channelId, tile] of overviews.entries()) {
      const chMatch = channelId.match(/:spectrogram:ch(\d+)$/)
      const channelIndex = chMatch ? parseInt(chMatch[1]!) : 0
      const playerId = channelId.replace(/:spectrogram:ch\d+$/, '')
      const player = app.media.multiPlayer.players.find(p => p.id === playerId)
      spectrogramInputs.push({
        mediaPath: player?.track?.path ?? player?.state?.filename ?? '',
        mediaHash: player?.track?.mediaHash ?? '',
        params: {
          channelIndex,
          timeStart: tile.timeStart,
          timeEnd: tile.timeEnd,
          ...app.audio.spectrogramSettings,
        },
      })
    }

    const mediaPaths = app.media.multiPlayer.players.map(p => p.track?.path ?? '').filter(Boolean)

    // Collect track metadata + detection buffers
    const trackData = session.trackStore.toJSON()
    const trackSetsJSON = trackData.trackSets.length || trackData.coordinateFrames.length
      ? JSON.stringify(trackData)
      : undefined
    const trackBufferInputs: MumoTrackBufferInput[] = []
    for (const ts of session.trackStore.allTrackSets()) {
      for (const track of ts.tracks) {
        const f32 = session.trackStore.getBuffer(ts.id, track.id)
        if (!f32) continue
        trackBufferInputs.push({
          trackSetId: ts.id,
          trackId: track.id,
          data: new Uint8Array(f32.buffer.slice(f32.byteOffset, f32.byteOffset + f32.byteLength)),
        })
      }
    }

    // Collect computed pitch tracks (raw f0), keyed by media identity (path/filename) so they reload
    // without re-detecting. Persist every computed channel (nothing recomputes after reload).
    const pitchInputs: MumoPitchInput[] = []
    for (const [key, track] of app.audio.pitchTracks) {
      const m = /^(.*):waveform:ch(\d+)$/.exec(key)
      if (!m) continue
      const playerId = m[1]!, ch = Number(m[2])
      const mediaKey = app.audio._mediaKey(app.media.multiPlayer.players.find(p => p.id === playerId))
      if (!mediaKey) continue  // no stable key → skip (would be unrecoverable on reload)
      const numFrames = track.f0.length
      const buf = new Float32Array(numFrames * 3)
      buf.set(track.times, 0)
      buf.set(track.f0, numFrames)
      buf.set(track.confidence, numFrames * 2)
      pitchInputs.push({
        mediaKey, channelIndex: ch, numFrames,
        settings: { ...app.audio.resolvePitchSettings(mediaKey, ch) },
        ...(app.audio.pitchChannels.has(key) ? { enabled: true } : {}),
        data: new Uint8Array(buf.buffer),
      })
    }

    return packMumo({
      mmeaf, images: imageInputs, artifacts: artifactInputs, spectrograms: spectrogramInputs, mediaPaths,
      ...(trackSetsJSON !== undefined ? { trackSetsJSON } : {}),
      ...(trackBufferInputs.length ? { trackBuffers: trackBufferInputs } : {}),
      ...(pitchInputs.length ? { pitch: pitchInputs } : {}),
    })
  }

  function openAny() { void app.filecontroller.openFile(undefined, 'mumo files') }

  return {
    newDoc,
    applyNewDoc,
    get lastDocNodeCount() { return lastDocNodeCount },
    set lastDocNodeCount(value) { lastDocNodeCount = value },
    loadMumoBytes,
    loadMumo,
    requestClose,
    openMumoPath,
    saveMumoAs,
    get saveInFlight() { return saveInFlight },
    saveMumo,
    buildMumoBytes,
    openAny,
  }
}
