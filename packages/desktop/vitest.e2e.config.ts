import { defineConfig } from 'vitest/config'

// End-to-end: launches the BUILT desktop app (run `pnpm build` and
// `pnpm rebuild-native` first) and drives it through Playwright. Unlike
// tests-electron/, these run under plain Node — Playwright starts Electron
// itself. On Linux without a display, run under `xvfb-run -a`.
export default defineConfig({
  test: {
    include: ['e2e/**/*.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
})
