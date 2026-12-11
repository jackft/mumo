import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import wasm from 'vite-plugin-wasm'
import { visualizer } from 'rollup-plugin-visualizer'
import { audioModelsPlugin } from './audio-models.config'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const libavoidWasmPath = resolve(dirname(require.resolve('libavoid-js')), 'libavoid.wasm')

function normalizeBasePath(value: string | undefined): string {
  if (!value) return './'
  if (value === './' || value === '') return './'
  return value.endsWith('/') ? value : `${value}/`
}

export default defineConfig(({ command }) => ({
  base: command === 'build' ? normalizeBasePath(process.env['MUMO_BASE_PATH']) : '/',
  resolve: {
    // libavoid ships the binary beside its JS entry but intentionally does
    // not expose deep imports. Alias the asset before package resolution so
    // Vite can emit it as a separate WASM file.
    alias: { 'virtual:libavoid-wasm-url': `${libavoidWasmPath}?url` },
  },
  plugins: [
    process.env['ANALYZE'] && visualizer({ open: true, gzipSize: true, brotliSize: true }),
    audioModelsPlugin(),
    svelte({
    onwarn(warning, defaultHandler) {
      // currentDoc is intentionally non-reactive (plain assignment for perf)
      if (warning.code === 'non_reactive_update' && warning.message?.includes('currentDoc')) return
      defaultHandler(warning)
    },
  }), wasm()],
  worker: {
    format: 'es',
    plugins: () => [wasm()],
    rollupOptions: {
      output: { format: 'es' },
    },
  },
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('prosemirror')) return 'vendor-pm'
          if (id.includes('/yjs/') || id.includes('y-websocket') || id.includes('y-protocols') || id.includes('lib0')) return 'vendor-yjs'
          if (id.includes('/d3') || id.includes('/d3-') || id.includes('internmap') || id.includes('delaunator') || id.includes('robust-predicates')) return 'vendor-d3'
          if (id.includes('tabulator')) return 'vendor-tabulator'
        },
      },
    },
  },
  optimizeDeps: {
    exclude: ['@ricky0123/vad-web', 'onnxruntime-web'],
  },
}))
