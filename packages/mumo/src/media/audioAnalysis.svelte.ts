// Audio analysis: what is computed from the sound and drawn with it.
//
//  · PITCH — one f0 track per audio channel, computed in a worker, drawn as
//    signal lanes and as the intonation contour over each utterance;
//  · VOICE ACTIVITY — where there is speech, per channel;
//  · the settings of both, and of the spectrogram, as chosen in the Audio
//    settings window and saved with the document.

import { SvelteSet } from 'svelte/reactivity'
import { AUDIO_MODELS, DEFAULT_PITCH_SETTINGS, smoothOctaves, DEFAULT_SPEC_SETTINGS, DEFAULT_VAD_SETTINGS } from '@mumo/media-player'
import type { PitchSettings, SpectrogramSettings, VadSettings, MultiMediaPlayer, MediaState } from '@mumo/media-player'
import type { PitchSettingsMeta, PitchConfigMeta } from '@mumo/serialization'
import { redrawAllProsody } from '@mumo/editor'
import type { Session } from '../session.svelte.js'

// Intonation contour data for a transcript block: the f0 samples of `channel` over [t0, t1] plus
// the channel's robust y-scale. Reuses the pitch-overlay build; cached by channel-key + track
// identity (a new track object on recompute invalidates automatically; cleared on filter change).
export type IntonationOverlay = { samples: Array<[number, number]>; yMin: number; yMax: number }

export interface AudioAnalysisDeps {
  /** Signal lanes changed: hand them to the timeline. */
  readonly flushSignals: () => void
  readonly multiPlayer: MultiMediaPlayer
  /** What the primary media file is and whether it has loaded. */
  readonly mediaState: MediaState | null
}

export function createAudioAnalysis(session: Session, app: AudioAnalysisDeps) {
  // Pitch is drawn over the waveform (not its own lane) and is off by default, toggled from the
  // timeline gear menu. Contours are held here keyed by waveform-signal id and attached to the
  // matching spectrogram channel while that channel's id is in `pitchChannels`.
  const pitchChannels = new SvelteSet<string>()  // spectrogram-signal ids with the pitch overlay on
  let pitchComputing = $state(false)     // a pitch pass is running (drives the progress bar)
  let pitchComputed  = $state(false)     // pitch has been computed for the current primary file
  let pitchProgress = $state<{ done: number; total: number } | null>(null)
  let _lastPitchFile: string | undefined // primary filename analyzer state is scoped to
  let pitchSettings = $state<PitchSettings>({ ...DEFAULT_PITCH_SETTINGS })
  // VAD (Silero) runs as a deferred pass after the spectrogram/waveform appear; enable-able.
  // Model-free builds (MUMO_AUDIO_MODELS=0) have no Silero, so VAD is off and hidden.
  let vadEnabled   = $state(AUDIO_MODELS)
  let vadComputed  = $state(false)
  let vadComputing = $state(false)
  let vadProgress = $state<{ done: number; total: number } | null>(null)
  // Raw per-channel pitch tracks keyed by waveform-signal id (kept so the confidence gate can be
  // re-applied instantly without re-detecting).
   
  const pitchTracks = new Map<string, { times: Float32Array; f0: Float32Array; confidence: Float32Array }>()
  // Per-channel pitch-settings overrides (empty today; the UI edits only the global `pitchSettings`,
  // but the format/round-trip already carry per-channel overrides so a noisier channel can be tuned
  // separately later). Keyed by `${mediaKey}:ch${idx}`; falls back to the global `pitchSettings`.
   
  const pitchChannelSettings = new Map<string, { mediaKey: string; channelIndex: number; settings: PitchSettings }>()
  // Pitch tracks loaded from a .mumo, awaiting their channel's waveform signal so they can be re-keyed
  // by the (new session) playerId. Keyed by `${mediaKey}:ch${idx}`. Consumed in onWaveform.
   
  const pendingLoadedPitch = new Map<string, { times: Float32Array; f0: Float32Array; confidence: Float32Array; enabled: boolean }>()

  // Stable identity for a media item across save/reload: the file path, else its filename. NOT a
  // content hash — that isn't reliably available (desktop reload uses an empty File over a path) —
  // and NOT the player id or array index (per-session / decode-order dependent).
  function _mediaKey(player: { track?: { path?: string | null } | null; state?: { filename?: string } | null } | undefined): string {
    return player?.track?.path ?? player?.state?.filename ?? ''
  }
  const pitchKey = (mediaKey: string, ch: number): string => `${mediaKey}:ch${ch}`

  function resolvePitchSettings(mediaKey: string, ch: number): PitchSettings {
    return pitchChannelSettings.get(pitchKey(mediaKey, ch))?.settings ?? pitchSettings
  }

  function metaToPitchSettings(m: PitchSettingsMeta): PitchSettings {
    return {
      // A doc saved with SwiftF0 falls back to YIN where the model isn't shipped.
      backend: m.backend === 'yin' || !AUDIO_MODELS ? 'yin' : 'swiftf0',
      minHz: m.minHz, maxHz: m.maxHz, threshold: m.threshold, confidenceThreshold: m.confidenceThreshold,
    }
  }

  // Pitch-generation metadata for `.mmeaf` (global defaults + any per-channel overrides).
  function buildPitchConfig(): PitchConfigMeta {
    const toMeta = (s: PitchSettings): PitchSettingsMeta => ({
      backend: s.backend, minHz: s.minHz, maxHz: s.maxHz, threshold: s.threshold, confidenceThreshold: s.confidenceThreshold,
    })
    const channels: NonNullable<PitchConfigMeta['channels']> = []
    for (const v of pitchChannelSettings.values()) {
      channels.push({ mediaKey: v.mediaKey, channelIndex: v.channelIndex, settings: toMeta(v.settings) })
    }
    return { defaults: toMeta(pitchSettings), ...(channels.length ? { channels } : {}) }
  }

  function _buildPitchOverlay(track: { times: Float32Array; f0: Float32Array; confidence: Float32Array }): { samples: Array<[number, number]>; yMin: number; yMax: number } | null {
    const { times, confidence } = track
    const thr = pitchSettings.confidenceThreshold
    const loHz = pitchSettings.minHz, hiHz = pitchSettings.maxHz
    // Octave-jump correction (post-processing) then linear frequency. Filter by confidence AND the
    // display frequency range; out-of-range / low-confidence frames become NaN gaps.
    const f0 = smoothOctaves(track.f0)
    const samples: Array<[number, number]> = new Array(f0.length)
    const vals: number[] = []
    for (let f = 0; f < f0.length; f++) {
      const hz = f0[f]!
      const voiced = hz >= loHz && hz <= hiHz && confidence[f]! >= thr
      if (voiced) { samples[f] = [times[f]!, hz]; vals.push(hz) }
      else samples[f] = [times[f]!, NaN]
    }
    if (vals.length === 0) return null  // nothing voiced/in-range
    // Scale to the robust bulk of the pitch (2nd–98th percentile) so residual octave errors don't
    // compress the range. Floor the span so near-constant pitch isn't magnified into noise.
    vals.sort((a, b) => a - b)
    const pct = (q: number) => vals[Math.min(vals.length - 1, Math.floor(q * (vals.length - 1)))]!
    let yMin = pct(0.02), yMax = pct(0.98)
    const MIN_SPAN = 30  // Hz
    if (yMax - yMin < MIN_SPAN) { const mid = (yMin + yMax) / 2; yMin = mid - MIN_SPAN / 2; yMax = mid + MIN_SPAN / 2 }
    const pad = (yMax - yMin) * 0.1
    return { samples, yMin: Math.max(0, yMin - pad), yMax: yMax + pad }
  }

  function syncPitchOverlay() {
    _intonationCache.clear()  // pitch filter/detect changed → intonation contours must rebuild
    session.mediaSignals = session.mediaSignals.map(s => {
      if (s.kind !== 'waveform') return s
      const track = pitchChannels.has(s.id) ? pitchTracks.get(s.id) : undefined
      const overlay = track ? _buildPitchOverlay(track) : null
      if (overlay) return { ...s, pitch: overlay }
      if (!s.pitch) return s
      const rest = { ...s }
      delete rest.pitch  // omit (not undefined) — exactOptionalPropertyTypes
      return rest
    })
    app.flushSignals()
    // Pitch data changed (compute, load-inject, or filter tweak) → refresh transcript intonation
    // contours, which read pitch via getIntonation but don't observe it. rAF-debounced per nodeview.
    redrawAllProsody()
  }
   
  const _intonationCache = new Map<string, { track: object; overlay: IntonationOverlay | null }>()
  // Audio channels available for intonation, derived from the waveform signals (id `…:waveform:chN`).
  function getAudioChannels(): Array<{ index: number; label: string }> {
     
    const seen = new Map<number, string>()
    for (const s of session.mediaSignals) {
      if (s.kind !== 'waveform') continue
      const m = /:waveform:ch(\d+)$/.exec(s.id)
      if (!m) continue
      const idx = parseInt(m[1]!, 10)
      if (!seen.has(idx)) seen.set(idx, s.label || `Ch ${idx}`)
    }
    return [...seen.entries()].map(([index, label]) => ({ index, label })).sort((a, b) => a.index - b.index)
  }

  // A participant's default audio channel (set in the participants dialog), or null if unset.
  function getParticipantChannel(participant: string): number | null {
    const p = session.participants.find(pp => pp.label === participant)
    return p?.channel ?? null
  }

  function getIntonation(channel: number, t0: number, t1: number): IntonationOverlay | null {
    let key: string | undefined
    let track: { times: Float32Array; f0: Float32Array; confidence: Float32Array } | undefined
    for (const [k, tr] of pitchTracks) {
      if (k.endsWith(`:waveform:ch${channel}`)) { key = k; track = tr; break }
    }
    if (!key || !track) return null
    let entry = _intonationCache.get(key)
    if (!entry || entry.track !== track) {
      entry = { track, overlay: _buildPitchOverlay(track) }
      _intonationCache.set(key, entry)
    }
    const ov = entry.overlay
    if (!ov) return null
    const samples = ov.samples.filter(([t]) => t >= t0 && t <= t1)
    if (samples.length === 0) return null
    return { samples, yMin: ov.yMin, yMax: ov.yMax }
  }

  // Pitch is computed lazily: only when the overlay is on and it isn't already computed/running,
  // and only once the audio has been analyzed (waveform present). Kicks off a pitch-only re-decode.
  function maybeComputePitch() {
    if (pitchChannels.size === 0 || pitchComputed || pitchComputing) return
    if (!session.mediaSignals.some(s => s.kind === 'waveform')) return
    pitchComputing = true
    pitchProgress = { done: 0, total: 0 }
    app.multiPlayer.computePitch()
  }

  // VAD runs as a deferred pass once audio is analyzed — only if enabled and not already done/running.
  function maybeComputeVad() {
    if (!AUDIO_MODELS || !vadEnabled || vadComputed || vadComputing) return
    if (!session.mediaSignals.some(s => s.kind === 'waveform')) return
    vadComputing = true
    vadProgress = { done: 0, total: 0 }
    app.multiPlayer.computeVad()
  }

  // Reset analyzer state when the primary file changes (drop stale tracks; recompute lazily).
  function resetPitchForFile(filename: string | undefined) {
    if (filename === _lastPitchFile) return
    _lastPitchFile = filename
    const pid = app.multiPlayer.primary?.id
    for (const k of [...pitchTracks.keys()]) if (!pid || k.startsWith(pid + ':')) pitchTracks.delete(k)
    pitchComputed = false; pitchComputing = false; pitchProgress = null
    vadComputed = false; vadComputing = false; vadProgress = null
  }
  // mediaSignals / hiddenSignalIds are declared above _afterStoreChange (TDZ).
  let spectrogramSettings = $state<SpectrogramSettings>({ ...DEFAULT_SPEC_SETTINGS })
  let vadSettings = $state<VadSettings>({ ...DEFAULT_VAD_SETTINGS })
  let spectrogramProgress = $state<{ done: number; total: number } | null>(null)

  function applySpectrogramSettings(newSettings: SpectrogramSettings): void {
    const old = spectrogramSettings
    // The stored ceiling from the last analysis (headroom above the displayed max). If the requested
    // view max still fits under it, the frequency window is a pure display crop — no re-decode.
    const storedCeiling = Math.max(
      old.maxFreqHz,
      ...session.mediaSignals.filter(s => s.kind === 'spectrogram').map(s => s.maxFreqHz ?? 0),
    )
    // Fields that require re-analysis (everything except display-only knobs).
    const analysisChanged =
      newSettings.windowLengthSec !== old.windowLengthSec ||
      newSettings.hopSec !== old.hopSec ||
      newSettings.window !== old.window ||
      newSettings.scale !== old.scale ||
      newSettings.melBands !== old.melBands ||
      newSettings.monoMix !== old.monoMix ||
      newSettings.preEmphasisDbPerOct !== old.preEmphasisDbPerOct ||
      newSettings.maxFreqHz > storedCeiling + 1   // view max exceeds what we stored → must recompute

    const monoChanged = newSettings.monoMix !== old.monoMix
    spectrogramSettings = newSettings
    session.mediaSignals = session.mediaSignals
      .filter(s => !monoChanged || !newSettings.monoMix || !s.id.match(/:(waveform|spectrogram):ch[1-9]/))
      .map(s => s.kind === 'spectrogram'
        ? { ...s, spectrogramDynamicRangeDb: newSettings.dynamicRangeDb, spectrogramGamma: newSettings.gamma, viewMinHz: newSettings.scale === 'mel' ? 0 : newSettings.viewMinHz, viewMaxHz: newSettings.maxFreqHz }
        : s)
    app.flushSignals()
    if (!app.mediaState) return
    if (!analysisChanged) return   // display-only (dyn range / gamma / frequency window) — instant, no re-decode
    for (const sig of session.mediaSignals) {
      if (sig.kind === 'spectrogram') session.timeline?.clearSpectrogramDetailTiles(sig.id)
    }
    spectrogramProgress = { done: 0, total: 0 }
    app.multiPlayer.setSpectrogramSettings(newSettings)
  }

  function applyVadSettings(newSettings: VadSettings): void {
    vadSettings = newSettings
    app.multiPlayer.setVadSettings(newSettings)  // re-segments cached probs instantly (no re-decode)
  }

  // Backend + YIN CMNDF threshold re-run pitch (a re-decode). The display filters (confidence gate
  // and frequency range) are render-only and re-apply instantly.
  function applyPitchDetect(partial: Partial<PitchSettings>): void {
    pitchSettings = { ...pitchSettings, ...partial }
    app.multiPlayer.setPitchSettings(pitchSettings)  // remember for the next compute
    if (pitchChannels.size > 0 || pitchComputed) {  // recompute only if pitch is actually in use
      pitchComputed = false; pitchComputing = true; pitchProgress = { done: 0, total: 0 }
      app.multiPlayer.computePitch()
    }
  }
  function applyPitchFilter(partial: Partial<PitchSettings>): void {
    pitchSettings = { ...pitchSettings, ...partial }
    app.multiPlayer.setPitchSettings(pitchSettings)  // keep players in sync (no recompute)
    syncPitchOverlay()
  }

  return {
    pitchChannels,
    get pitchComputing() { return pitchComputing },
    set pitchComputing(value) { pitchComputing = value },
    get pitchComputed() { return pitchComputed },
    set pitchComputed(value) { pitchComputed = value },
    get pitchProgress() { return pitchProgress },
    set pitchProgress(value) { pitchProgress = value },
    get pitchSettings() { return pitchSettings },
    set pitchSettings(value) { pitchSettings = value },
    get vadEnabled() { return vadEnabled },
    set vadEnabled(value) { vadEnabled = value },
    get vadComputed() { return vadComputed },
    set vadComputed(value) { vadComputed = value },
    get vadComputing() { return vadComputing },
    set vadComputing(value) { vadComputing = value },
    get vadProgress() { return vadProgress },
    set vadProgress(value) { vadProgress = value },
    pitchTracks,
    pitchChannelSettings,
    pendingLoadedPitch,
    _mediaKey,
    pitchKey,
    resolvePitchSettings,
    metaToPitchSettings,
    buildPitchConfig,
    syncPitchOverlay,
    getAudioChannels,
    getParticipantChannel,
    getIntonation,
    maybeComputePitch,
    maybeComputeVad,
    resetPitchForFile,
    get spectrogramSettings() { return spectrogramSettings },
    get vadSettings() { return vadSettings },
    get spectrogramProgress() { return spectrogramProgress },
    set spectrogramProgress(value) { spectrogramProgress = value },
    applySpectrogramSettings,
    applyVadSettings,
    applyPitchDetect,
    applyPitchFilter,
  }
}
