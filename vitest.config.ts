import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Compiles .svelte and .svelte.ts so the app's controllers can be tested.
  plugins: [svelte()],
  test: {
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts', 'plugins/*/src/**/*.ts'],
      exclude: ['packages/mumo/src/**', 'packages/editor/src/**'],
      reporter: ['text', 'html'],
    },
    // jsdom provides DOMParser (eaf-parse tests) and DOM APIs (editor tests);
    // node-only suites (core, server) run fine under it too
    environment: 'jsdom',
    include: ['packages/*/tests/**/*.test.ts', 'plugins/*/tests/**/*.test.ts'],
    // Suppress Node.js ExperimentalWarning spam (localStorage, WebSocket, etc.)
    // (top-level since Vitest 4; formerly poolOptions.forks.execArgv)
    // --no-experimental-webstorage: Node 25+ defines its own localStorage global,
    // which is undefined without --localstorage-file and shadows jsdom's.
    execArgv: ['--no-warnings=ExperimentalWarning', '--no-experimental-webstorage'],
  },
})
