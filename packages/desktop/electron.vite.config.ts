import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import wasm from 'vite-plugin-wasm'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'

// process.cwd() is the package root (packages/electron-mumo) when pnpm
// executes any script, so two levels up reaches the workspace root where all
// node_modules (including pnpm's virtual store) live.
const workspaceRoot = resolve(process.cwd(), '../..')

// The app's graph router loads libavoid's WASM by URL (see the same alias in
// packages/mumo/vite.config.ts). libavoid-js is the app's dependency, so it
// is resolved from there.
const appRequire = createRequire(resolve(process.cwd(), '../mumo/package.json'))
const libavoidWasmPath = resolve(dirname(appRequire.resolve('libavoid-js')), 'libavoid.wasm')

export default defineConfig({
  main: {
    // Only production dependencies are externalized — that is better-sqlite3,
    // the one native module. Workspace packages are devDependencies and get
    // bundled into the main process output along with their ESM-only deps.
    plugins: [externalizeDepsPlugin()],
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
  },
  renderer: {
    resolve: {
      alias: { 'virtual:libavoid-wasm-url': `${libavoidWasmPath}?url` },
    },
    plugins: [svelte(), wasm()],
    worker: { format: 'es', plugins: () => [wasm()] },
    publicDir: resolve(process.cwd(), '../mumo/public'),
    optimizeDeps: {
      exclude: ['@ricky0123/vad-web', 'onnxruntime-web'],
    },
    server: {
      port: 5192,
      strictPort: true,
      fs: {
        allow: [workspaceRoot],
      },
    },
  },
})
