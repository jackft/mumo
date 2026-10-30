# @mumo/profiling

Playback bottleneck analysis harness for `@mumo/media-player`. It doesn't reimplement a
profiler — it wires together existing tools around the app's **real** playback code:

- **`PlayerController`** (the exact class the app uses) drives `VideoRenderer`/mediabunny for
  real, in a page served by Vite.
- **`DecodeDebugPlugin`** (already in `media-player`, previously used for the on-screen debug
  overlay) supplies frame-queue-depth, inter-frame-gap, and audio skip/lateness stats — nothing
  new was invented here, this harness just reads what the player already tracks.
- **A real Electron window** — by default the harness spawns the exact Electron binary
  `@mumo/desktop` ships and attaches to it over CDP, so playback runs through the same GPU/codec
  path the shipped app uses (see "Why Electron mode" below for why this matters).
- **Chrome's own tracing** (`browser.startTracing`/`stopTracing` via Playwright — the same
  mechanism behind Chrome DevTools' Performance panel) captures a full trace (GC, compositor,
  decoder calls) for deep-dive analysis in [Perfetto UI](https://ui.perfetto.dev).

## Usage

```sh
pnpm --filter @mumo/profiling profile                    # 20s run against a generated test clip
pnpm --filter @mumo/profiling profile -- --duration=30    # longer run
pnpm --filter @mumo/profiling profile -- --speed=2        # profile at 2x playback speed
pnpm --filter @mumo/profiling profile -- --src=myclip.mp4 # use your own file (must be placed in public/ first)
```

First run needs Chromium's binary once (used for `--mode=standalone`, and for `connectOverCDP`
itself in the default mode): `pnpm --filter @mumo/profiling exec playwright install chromium`.
`@mumo/desktop`'s own `electron` install is reused directly for the default mode — no separate
Electron download.

If no `--src` is given, it auto-generates `public/sample.mp4` via `fixtures/make-test-clip.sh`
(ffmpeg synthetic 1080p30 test pattern + tone, so the harness doesn't depend on user media).

Each run writes to `out/`:
- `profile-<ts>.json` — the full per-frame stats + summary (also printed to the console).
- `trace-<ts>.json` — a Chrome trace. Open it at https://ui.perfetto.dev and look at the
  `media` track for decoder calls and gaps on the main thread around rAF/`tick()` for jank.

## Reading the summary

- **queue starved %** — fraction of rendered frames where the decode queue was empty
  (`VideoRenderer.frameQueueDepth === 0`), i.e. decode isn't keeping ahead of playback. Some
  starvation is normal/healthy if decode is just barely keeping up in real time — what matters
  more is **inter-frame ms** staying near `1000/framerate`.
- **inter-frame ms** — wall-clock gap between consecutive rendered frames; at 30fps anything
  consistently above ~33ms means dropped/late frames.
- **audio skip/late** — from `VideoRenderer.getAudioDebugStats()`; skipped buffers or large
  "max late" values mean the audio scheduling loop couldn't keep up (usually downstream of the
  same CPU pressure that starves video).
- **long tasks** — standard [Long Tasks API](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongTaskTiming)
  entries (main-thread blocks ≥50ms): GC pauses, decode-adjacent JS work, etc.

## Why "electron" mode is the default

Earlier versions of this harness launched a standalone Playwright Chromium. That turned into a
rabbit hole across two different machines:

1. **Headless Chromium never does real GPU work**, no matter what flags you pass — confirmed via
   trace: no GPU process spawned, decoder fell back to software (`FFmpegVideoDecoder`).
2. Headed mode under Xvfb + `--use-angle=vulkan` *did* get a real GPU context (confirmed via
   `WEBGL_debug_renderer_info` reporting an actual NVIDIA/AMD GPU) and fixed audio sync
   completely — but video **render throughput** dropped to ~5fps, an apparent Vulkan-swapchain-
   under-Xvfb artifact unrelated to the app.
3. VA-API video decode specifically never engaged in *any* configuration tried, on either
   machine, despite real VA-API drivers being present on disk.

Each fix uncovered a new artifact of the synthetic browser/display setup, not of the app. Since
`@mumo/desktop` already is an Electron app with a real `BrowserWindow`, the fix was to stop
simulating a browser environment and just use the real one: `--mode=electron` spawns
`@mumo/desktop`'s actual Electron binary (`electron-shell/main.cjs`, a minimal main process that
loads the harness page into a real window with the same `webPreferences` as the production
window) and attaches Playwright to it over CDP.

Result: even in `--mode=electron`, VA-API hardware decode still didn't engage (still
`FFmpegVideoDecoder` in the trace) — but it didn't matter. A real window's compositor/render path
got playback to **~93% of real-time frame rate with perfect audio sync**, vs. the standalone
browser's ~0-45% with multi-second audio drift. The takeaway: the earlier catastrophic numbers
were an artifact of the *profiling tool's own* browser environment, not a real mediabunny/app
performance problem. If you want to double check VA-API status on your machine, look at the
trace's `media` category events for `Vaapi*` vs `Ffmpeg*`/`Dav1d*` decoder names.

`--mode=standalone` is kept around for comparison/debugging the above, but isn't recommended for
trustworthy numbers.
