// Whether this build ships the ONNX audio models (Silero VAD, SwiftF0 pitch) and the onnxruntime
// wasm. Set at build time by the host's Vite `define` (`MUMO_AUDIO_MODELS=0` → false); defaults to
// true when undefined (tests, desktop, any host that doesn't set it).
//
// Keep `loadOrt` the ONLY place that imports onnxruntime-web at runtime: when the define is the
// literal `false`, the import below is dead code and Rollup drops ort's JS chunk and its ~30 MB
// wasm from the bundle.

declare const __MUMO_AUDIO_MODELS__: boolean | undefined

export const AUDIO_MODELS: boolean = typeof __MUMO_AUDIO_MODELS__ === 'undefined' ? true : __MUMO_AUDIO_MODELS__

export async function loadOrt(): Promise<typeof import('onnxruntime-web')> {
  if (!AUDIO_MODELS) throw new Error('audio models are not included in this build')
  return import('onnxruntime-web')
}
