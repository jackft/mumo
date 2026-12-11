export type { SpectrogramSettings, MediaState, MediaTrack, WorkerRequest, WorkerResponse, VadSegment, VadSettings, PitchTrack, PitchSettings, PitchBackend, SpectrogramTile, WaveformBins, FrameStat } from './types.js'
export { SPEC_PRESETS, DEFAULT_SPEC_SETTINGS, PREVIEW_SPEC_SETTINGS, DEFAULT_VAD_SETTINGS, DEFAULT_PITCH_SETTINGS } from './types.js'
export { AUDIO_MODELS } from './audioModels.js'

export type { PlatformIO, DesktopPlatformIO, FontEntry, SystemFonts } from './platform.js'
export { guessMime, isDesktop } from './platform.js'

export type { SignalPlugin, SignalRun, StreamInit, AudioSegment, SignalPost } from './plugins/signal/SignalPlugin.js'
export type { VideoPlugin } from './plugins/video/VideoPlugin.js'

export { MediaPlayer } from './MediaPlayer.js'
export type { MediaPlayerCallbacks } from './MediaPlayer.js'

export { MultiMediaPlayer } from './MultiMediaPlayer.js'
export type { MultiMediaPlayerCallbacks } from './MultiMediaPlayer.js'

export type { SignalCallbacks } from './SignalBroker.js'

export { default as MediaPlayerView } from './MediaPlayerView.svelte'
export { default as VideoTileLayout } from './VideoTileLayout.svelte'
export { default as LinkedMediaDlg } from './LinkedMediaDlg.svelte'
export type { MediaEntry } from './linked-media-types.js'

export { VideoRenderer, SecondaryVideoOutput } from './VideoRenderer.js'
export { PlayerController } from './PlayerController.js'
export { FrameNumberPlugin } from './plugins/video/FrameNumberPlugin.js'
export { DecodeDebugPlugin } from './plugins/video/DecodeDebugPlugin.js'

export * as PIXI from 'pixi.js'

export { TrackOverlayPlugin, TRACK_COLORS } from './plugins/video/TrackOverlayPlugin.js'
export type { VizOptions } from './plugins/video/TrackOverlayPlugin.js'
export { VideoBoxPlugin } from './plugins/video/VideoBoxPlugin.js'
export type { VideoBox } from './plugins/video/VideoBoxPlugin.js'
export { OrientationPlugin } from './plugins/video/OrientationPlugin.js'
export type { LevelState, OrientationGizmoData } from './plugins/video/OrientationPlugin.js'
export { computeEnergyVad } from './plugins/signal/vad.js'
export { smoothOctaves } from './plugins/signal/praatPitch.js'
