import { defineConfig } from 'vitest/config'

// The collection database uses better-sqlite3, a native module built for
// Electron's Node ABI — plain Node cannot load it. These tests therefore run
// under Electron itself (`pnpm test` here sets ELECTRON_RUN_AS_NODE), apart
// from the workspace's main vitest run.
export default defineConfig({
  test: {
    include: ['tests-electron/**/*.test.ts'],
    pool: 'forks',
  },
})
