// Build-time switch for the ONNX audio models (Silero VAD, SwiftF0 pitch) and the onnxruntime wasm
// they run on (~42 MB in public/, plus ort's own ~30 MB wasm bundled into assets/).
//
//   pnpm build:web                       → with models (default)
//   MUMO_AUDIO_MODELS=0 pnpm build:web   → without: VAD hidden, pitch uses YIN (Rust/WASM)
//
// The define makes `AUDIO_MODELS` in @mumo/media-player a literal, so ort's import becomes dead
// code; the plugin also drops the model files Vite copied from public/.

import type { Plugin } from 'vite'
import { rmSync } from 'node:fs'
import { resolve } from 'node:path'

export const AUDIO_MODEL_FILES = [
  'silero_vad_legacy.onnx',
  'swift-f0.onnx',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.jsep.wasm',
  'ort-wasm-simd-threaded.jsep.mjs',
]

export function audioModelsEnabled(): boolean {
  const v = process.env['MUMO_AUDIO_MODELS']?.trim().toLowerCase()
  return !(v === '0' || v === 'false' || v === 'off' || v === 'no')
}

export function audioModelsPlugin(): Plugin {
  const enabled = audioModelsEnabled()
  let outDir = ''
  return {
    name: 'mumo-audio-models',
    config: () => ({ define: { __MUMO_AUDIO_MODELS__: JSON.stringify(enabled) } }),
    configResolved(cfg) { outDir = resolve(cfg.root, cfg.build.outDir) },
    closeBundle() {
      if (enabled || !outDir) return
      for (const f of AUDIO_MODEL_FILES) rmSync(resolve(outDir, f), { force: true })
    },
  }
}
