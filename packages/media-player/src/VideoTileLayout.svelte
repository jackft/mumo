<script lang="ts">
  import { onMount, onDestroy, untrack } from 'svelte'
  import type { Snippet } from 'svelte'
  import { SvelteMap } from 'svelte/reactivity'
  import type { MultiMediaPlayer } from './MultiMediaPlayer.js'
  import type { MediaPlayer } from './MediaPlayer.js'
  import type { MediaState } from './types.js'
  import type { VideoRenderer } from './VideoRenderer.js'
  import { zoomAt, clampPan, type ZoomState } from './zoomMath.js'
  import MediaPlayerView from './MediaPlayerView.svelte'

  // Display tiles (a plugin's state viz) can be LARGER than the tile on a
  // small screen — so they allow zooming OUT below 1 to shrink oversized
  // content to fit, unlike video (whose canvas is already fit-scaled, so
  // below-1 would just show letterbox).
  const DISPLAY_ZOOM_LIMITS = { min: 0.2, max: 20 }
  const PAN_THRESHOLD_PX = 4
  const ZOOM_TOOLTIP = 'ctrl+scroll to zoom at cursor · ctrl+drag to pan'

  // Structurally identical to @mumo/plugin-api's DisplayPanel — media-player
  // stays independent of the plugin system; this is just the render contract,
  // so a plugin's "display panel" (e.g. derived-state views) can be passed in
  // and tiled/focused exactly like a second camera, not bolted on separately.
  export interface DisplayPanel {
    id: string
    title: string
    render(el: HTMLElement, atSeconds: number): void
    /** The panel pans and zooms itself (a map): it fills its tile and gets
     *  the pointer and the wheel untouched. */
    interactive?: boolean
  }

  type Tile =
    | { kind: 'media'; id: string; player: MediaPlayer }
    | { kind: 'display'; id: string; panel: DisplayPanel }

  let {
    multiPlayer,
    showVideoInfo   = false,
    showDecodeDebug = false,
    speed           = $bindable(1),
    displayPanels   = [],
    playhead        = 0,
    controlsOnly    = false,
    layoutToggles   = [],
    tileTools,
  }: {
    /** Something the host stands down the left side of the tiles (a tool
     *  strip): beside the tiles only, not the playback controls under them. */
    tileTools?: Snippet
    /** Switches the host adds to the end of the bar, for how the pane
     *  around the tiles is laid out (e.g. something shown beside them). */
    layoutToggles?: Array<{ label: string; title: string; active: boolean; toggle(): void }>
    /** Show the playback controls without the tiles — for when something
     *  else (the artifacts) has the pane and playback goes on beneath it. */
    controlsOnly?: boolean
    multiPlayer: MultiMediaPlayer
    showVideoInfo?: boolean
    showDecodeDebug?: boolean
    speed?: number
    displayPanels?: DisplayPanel[]
    playhead?: number
  } = $props()

  let players = $state<readonly MediaPlayer[]>(untrack(() => multiPlayer.players))
  let playerStates = $state<Map<string, MediaState | null>>(untrack(() => new Map(multiPlayer.players.map(p => [p.id, p.state]))))
  let playing = $state(false)
  let volume = $state(1)
  let mixOpen   = $state(false)
  let focusedId = $state<string | null>(null)

  const unsubState   = new SvelteMap<string, () => void>()
  const unsubPlaying = new SvelteMap<string, () => void>()
  let unsubPlayers: (() => void) | null = null

  function subscribeToPlayer(p: MediaPlayer) {
    unsubState.get(p.id)?.()
    unsubPlaying.get(p.id)?.()
    playerStates = new SvelteMap(playerStates).set(p.id, p.state)
    unsubState.set(p.id, p.onStateUpdate(s => {
      playerStates = new SvelteMap(playerStates).set(p.id, s)
    }))
    if (p === multiPlayer.primary) {
      playing = !p.paused
      unsubPlaying.set(p.id, p.onPlayingUpdate(pl => { playing = pl }))
    }
  }

  function unsubscribePlayer(id: string) {
    unsubState.get(id)?.(); unsubState.delete(id)
    unsubPlaying.get(id)?.(); unsubPlaying.delete(id)
    playerStates = new Map([...playerStates].filter(([k]) => k !== id))
  }

  onMount(() => {
    for (const p of multiPlayer.players) subscribeToPlayer(p)
    unsubPlayers = multiPlayer.onPlayersChange(ps => {
      players = ps
      const ids = new Set(ps.map(p => p.id))
      for (const id of [...unsubState.keys()]) { if (!ids.has(id)) unsubscribePlayer(id) }
      for (const p of ps) { if (!unsubState.has(p.id)) subscribeToPlayer(p) }
      if (focusedId && !ids.has(focusedId)) focusedId = null
    })
  })

  onDestroy(() => {
    for (const unsub of unsubState.values()) unsub()
    for (const unsub of unsubPlaying.values()) unsub()
    unsubPlayers?.()
  })

  function setVolume(v: number) { volume = v; multiPlayer.setVolume(v) }
  function setSpeed(s: number)  { speed  = s; multiPlayer.setSpeed(s) }

  function snapVol(e: Event, playerId: string): void {
    const input = e.currentTarget as HTMLInputElement
    let v = parseFloat(input.value)
    if (Math.abs(v - 1) < 0.05) { v = 1; input.value = '1' }
    multiPlayer.setPlayerVolume(playerId, v)
  }

  function toggleChannel(playerId: string, state: MediaState, ch: number): void {
    const n = state.channelCount
    const current: number[] = state.activeChannel === 'mix'
      ? Array.from({ length: n }, (_, i) => i)
      : [...state.activeChannel]
    const idx = current.indexOf(ch)
    if (idx >= 0) current.splice(idx, 1)
    else current.push(ch)
    const next: readonly number[] | 'mix' = current.length === n
      ? 'mix'
      : current.sort((a, b) => a - b)
    multiPlayer.setPlayerActiveChannel(playerId, next)
  }

  function fmtDur(s: number): string {
    const h  = Math.floor(s / 3600)
    const m  = Math.floor((s % 3600) / 60)
    const ss = (s % 60).toFixed(3).padStart(6, '0')
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
  }

  function allTiles(): Tile[] {
    const videoTiles: Tile[] = players
      .filter(p => playerStates.get(p.id)?.kind !== 'audio')
      .map(p => ({ kind: 'media' as const, id: p.id, player: p }))
    const dispTiles: Tile[] = displayPanels.map(panel => ({ kind: 'display' as const, id: `display:${panel.id}`, panel }))
    return [...videoTiles, ...dispTiles]
  }

  function visibleTiles(): Tile[] {
    const tiles = allTiles()
    if (focusedId) return tiles.filter(t => t.id === focusedId)
    return tiles
  }

  // Display panels render imperatively into their mount point,
  // through the playhead/render(el, atSeconds) contract.
  const displayMounts = new Map<string, HTMLElement>()
  $effect(() => {
    const t = playhead
    for (const panel of displayPanels) {
      const el = displayMounts.get(panel.id)
      if (el) panel.render(el, t)
    }
  })
  function mountDisplay(el: HTMLElement, panelId: string) {
    displayMounts.set(panelId, el)
    const panel = displayPanels.find(p => p.id === panelId)
    if (panel) panel.render(el, playhead)
    return { destroy() { displayMounts.delete(panelId) } }
  }

  // Zoom/pan — display tiles own their own {zoom,panX,panY} (CSS transform on
  // the panel's content box); video tiles don't — VideoRenderer already owns
  // zoom/pan on its PixiJS stage, this just mirrors its `zoom` getter into a
  // badge (see trackVideoZoom below), matching the SAME ctrl+wheel/ctrl+drag
  // feel and [1,20] clamp via the shared zoomMath so both surfaces behave
  // identically even though the application mechanism (CSS transform vs.
  // Pixi stage transform) differs.
  const displayZoomById = new SvelteMap<string, ZoomState>()
  const videoZoomById   = new SvelteMap<string, number>()

  function displayZoomFor(tileId: string): ZoomState {
    return displayZoomById.get(tileId) ?? { zoom: 1, panX: 0, panY: 0 }
  }

  function resetDisplayZoom(tileId: string): void {
    displayZoomById.set(tileId, { zoom: 1, panX: 0, panY: 0 })
  }

  function resetVideoZoom(tile: Extract<Tile, { kind: 'media' }>): void {
    tile.player._getVideoRenderer()?.resetView()
    videoZoomById.set(tile.id, 1)
  }

  /** The viewport's content box can overflow it even at zoom 1 (unlike
   *  video, whose canvas is always fit-scaled to exactly match its
   *  viewport) — so clamping needs the content's own natural, unscaled
   *  size, not the viewport's. `transform` doesn't affect layout geometry,
   *  so `offsetWidth`/`offsetHeight` on the (single) content child still
   *  reports that natural size regardless of current zoom. */
  function contentSizeOf(viewportEl: HTMLElement): { w: number; h: number } {
    const content = viewportEl.firstElementChild as HTMLElement | null
    return { w: content?.offsetWidth ?? viewportEl.clientWidth, h: content?.offsetHeight ?? viewportEl.clientHeight }
  }

  function clampedPan(state: ZoomState, viewportEl: HTMLElement): ZoomState {
    const { w, h } = contentSizeOf(viewportEl)
    return { ...state, ...clampPan(state, w, h, viewportEl.clientWidth, viewportEl.clientHeight) }
  }

  /** ctrl+wheel zooms at the cursor; plain scroll pans up/down and
   *  shift+scroll pans left/right — unconditionally, not just once zoomed
   *  in, since the content here can overflow its tile even at zoom 1
   *  (unlike video's own scroll-to-pan convention, which only kicks in
   *  once zoomed because its content exactly fills the viewport at zoom
   *  1). `e.preventDefault()` only fires when panning/zooming actually
   *  changes something, so wheel still bubbles normally once a pan hits
   *  its clamp or there's nothing to pan. ctrl+drag also pans; pointer
   *  capture doesn't engage on pointerdown — only once movement exceeds a
   *  small threshold — so a zero-movement ctrl+click (e.g. a display
   *  panel's own multi-select toggle) still reaches
   *  the content underneath untouched; only a genuine drag pans. */
  function zoomPanViewport(el: HTMLElement, tileId: string) {
    let dragStart: { x: number; y: number; originPanX: number; originPanY: number } | null = null
    let dragging = false
    let pointerId = -1

    const onWheel = (e: WheelEvent) => {
      const state = displayZoomFor(tileId)
      if (e.ctrlKey) {
        // ALWAYS consume ctrl+wheel over the viewport, even when our own
        // zoom is already clamped and doesn't change — otherwise the event
        // falls through to the browser's native ctrl+scroll PAGE zoom.
        e.preventDefault()
        const rect = el.getBoundingClientRect()
        const next = clampedPan(zoomAt(state, e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.15 : 1 / 1.15, DISPLAY_ZOOM_LIMITS), el)
        if (next.zoom !== state.zoom || next.panX !== state.panX || next.panY !== state.panY) displayZoomById.set(tileId, next)
        return
      }
      // Plain / shift scroll pans — but only consume the event if we moved,
      // so a no-op scroll still scrolls the page normally.
      const next = clampedPan(e.shiftKey ? { ...state, panX: state.panX - e.deltaY } : { ...state, panY: state.panY - e.deltaY }, el)
      if (next.panX === state.panX && next.panY === state.panY) return
      e.preventDefault()
      displayZoomById.set(tileId, next)
    }

    const onPointerDown = (e: PointerEvent) => {
      if (!e.ctrlKey || e.button !== 0) return
      const state = displayZoomFor(tileId)
      dragStart = { x: e.clientX, y: e.clientY, originPanX: state.panX, originPanY: state.panY }
      pointerId = e.pointerId
    }

    const onPointerMove = (e: PointerEvent) => {
      if (!dragStart) return
      if (!dragging) {
        if (Math.hypot(e.clientX - dragStart.x, e.clientY - dragStart.y) < PAN_THRESHOLD_PX) return
        dragging = true
        el.setPointerCapture(pointerId)
      }
      e.preventDefault()
      const state = displayZoomFor(tileId)
      const next = { ...state, panX: dragStart.originPanX + (e.clientX - dragStart.x), panY: dragStart.originPanY + (e.clientY - dragStart.y) }
      displayZoomById.set(tileId, clampedPan(next, el))
    }

    const onPointerUp = () => {
      if (dragging) { try { el.releasePointerCapture(pointerId) } catch { /* ignore */ } }
      dragStart = null
      dragging = false
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('pointerdown', onPointerDown)
    el.addEventListener('pointermove', onPointerMove)
    el.addEventListener('pointerup', onPointerUp)

    return {
      destroy() {
        el.removeEventListener('wheel', onWheel)
        el.removeEventListener('pointerdown', onPointerDown)
        el.removeEventListener('pointermove', onPointerMove)
        el.removeEventListener('pointerup', onPointerUp)
        displayZoomById.delete(tileId)
      },
    }
  }

  /** Mirrors VideoRenderer's own `zoom` into videoZoomById for the badge —
   *  the renderer isn't attached (MediaPlayerView's onMount) until after
   *  this action runs, hence the short rAF retry; refreshed on every wheel
   *  tick (queued a task after the renderer's own handler already mutated
   *  `zoom` synchronously) and on every player state update (duration/kind
   *  changes on load, which also calls the renderer's own resetView()). */
  function trackVideoZoom(_el: HTMLElement, tile: Extract<Tile, { kind: 'media' }>) {
    let renderer: VideoRenderer | null = null
    let raf = 0
    const refresh = () => { if (renderer) videoZoomById.set(tile.id, renderer.zoom) }
    const onWheel = () => queueMicrotask(refresh)
    const tryAttach = () => {
      renderer = tile.player._getVideoRenderer()
      if (!renderer) { raf = requestAnimationFrame(tryAttach); return }
      refresh()
      renderer.canvas.addEventListener('wheel', onWheel, { passive: true })
    }
    tryAttach()
    const unsubState = tile.player.onStateUpdate(refresh)

    return {
      destroy() {
        cancelAnimationFrame(raf)
        renderer?.canvas.removeEventListener('wheel', onWheel)
        unsubState()
        videoZoomById.delete(tile.id)
      },
    }
  }

  function gridCols(n: number): number {
    return n <= 1 ? 1 : Math.ceil(Math.sqrt(n))
  }

  function itemSpan(index: number, total: number, cols: number): number {
    const lastRowStart = Math.floor((total - 1) / cols) * cols
    if (index < lastRowStart) return 1
    const lastRowCount = total - lastRowStart
    if (lastRowCount === 1) return cols
    return 1
  }
</script>

{#if players.length > 0 || displayPanels.length > 0}
  {@const tiles = allTiles()}
  {@const vt = visibleTiles()}
  {@const cols = focusedId ? 1 : gridCols(vt.length)}
  <div class="vtl" class:vtl-controls-only={controlsOnly}>
    {#if !controlsOnly}
    <div class="vtl-stage">
    {@render tileTools?.()}
    <div class="vtl-tiles"
         class:vtl-grid={!focusedId && vt.length > 1}
         style:--cols={cols}>
      {#each vt as tile, i (tile.id)}
        <div class="vtl-cell" style:grid-column="span {itemSpan(i, vt.length, cols)}">
          {#if tile.kind === 'media'}
            {@const videoZoom = videoZoomById.get(tile.id) ?? 1}
            <div class="vtl-media-wrap" use:trackVideoZoom={tile}>
              <MediaPlayerView player={tile.player} {showVideoInfo} {showDecodeDebug} />
              {#if showVideoInfo}
                {@const vi = tile.player.getVideoInfo()}
                {@const st = playerStates.get(tile.player.id)}
                {#if vi && st}
                  <div class="vtl-info-bar">
                    <span>{vi.videoWidth}×{vi.videoHeight}</span>
                    <span>{vi.framerate.toFixed(2)} fps</span>
                    <span>{fmtDur(st.duration)}</span>
                    <span>{st.sampleRate} Hz</span>
                  </div>
                {/if}
              {/if}
              {#if videoZoom !== 1}
                <button class="vtl-zoom-badge" title={ZOOM_TOOLTIP} onclick={() => resetVideoZoom(tile)}>
                  {Math.round(videoZoom * 100)}%
                </button>
              {/if}
            </div>
          {:else}
            {@const displayZoom = displayZoomFor(tile.id)}
            <div class="vtl-display">
              <span class="vtl-display-label">{tile.panel.title}</span>
              {#if tile.panel.interactive}
                <div class="vtl-display-fill" use:mountDisplay={tile.panel.id}></div>
              {:else}
              <div class="vtl-display-viewport" use:zoomPanViewport={tile.id}>
                <div class="vtl-display-body" use:mountDisplay={tile.panel.id}
                     style:transform="translate({displayZoom.panX}px, {displayZoom.panY}px) scale({displayZoom.zoom})"
                ></div>
              </div>
              {/if}
              {#if displayZoom.zoom !== 1 && !tile.panel.interactive}
                <button class="vtl-zoom-badge" title={ZOOM_TOOLTIP} onclick={() => resetDisplayZoom(tile.id)}>
                  {Math.round(displayZoom.zoom * 100)}%
                </button>
              {/if}
            </div>
          {/if}
        </div>
      {/each}
    </div>
    </div>
    {/if}

    <div class="mpv-controls">
      <!-- Core transport (ELAN-style) -->
      <button class="mc-btn" title="Go to beginning" onclick={() => multiPlayer.seek(0)}>⏮</button>
      <button class="mc-btn" title="Step back 1 s (J)" onclick={() => multiPlayer.skip(-1)}>◀</button>
      <button class="mc-btn mc-play" title="Play / pause (Space)" onclick={() => multiPlayer.togglePlay()}>
        {playing ? '⏸' : '▶'}
      </button>
      <button class="mc-btn" title="Step forward 1 s (L)" onclick={() => multiPlayer.skip(1)}>▶</button>

      <div class="mc-sep"></div>

      <!-- Volume -->
      <div class="mc-vol-wrap">
        <button class="mc-btn" title="Volume">🔊</button>
        <div class="mc-popup mc-vol-popup">
          <input class="mc-vol-slider" type="range" min="0" max="1" step="0.05" aria-label="Volume"
            value={volume}
            oninput={(e) => setVolume(parseFloat((e.currentTarget as HTMLInputElement).value))}
          />
        </div>
      </div>

      <!-- Speed -->
      <select class="mc-speed" title="Playback speed (Ctrl+= faster · Ctrl+- slower)" value={speed}
        onchange={(e) => setSpeed(parseFloat((e.currentTarget as HTMLSelectElement).value))}>
        <option value={0.33}>0.33×</option>
        <option value={0.5}>0.5×</option>
        <option value={0.75}>0.75×</option>
        <option value={1}>1×</option>
        <option value={1.25}>1.25×</option>
        <option value={1.5}>1.5×</option>
        <option value={2}>2×</option>
        <option value={3}>3×</option>
        <option value={5}>5×</option>
      </select>

      <div class="mc-sep"></div>

      <!-- Unified mixer panel -->
      {#if players.length > 0}
        {@const someMuted = players.some(p => playerStates.get(p.id)?.muted === true)}
        <div class="mc-mix-wrap">
          <button class="mc-btn mc-mix-btn" title="Audio mix" onclick={() => mixOpen = !mixOpen}>
            Mix ▾
          </button>
          {#if mixOpen}
            <div class="mc-popup mc-mix-panel" role="menu" tabindex="0" onmouseleave={() => mixOpen = false}>
              <datalist id="mc-vol-snap"><option value="1"></option></datalist>
              <label class="mc-mix-row mc-mix-all">
                <input type="checkbox" checked={!someMuted}
                  onchange={() => multiPlayer.setAllMuted(!someMuted)} />
                <span>All</span>
              </label>
              {#each players as player, pi (player.id)}
                {@const state = playerStates.get(player.id)}
                {#if state}
                  {@const fname = state.filename?.replace(/\.[^.]+$/, '') ?? ''}
                  {@const vol = state.volume ?? 1}
                  <div class="mc-mix-sep"></div>
                  <label class="mc-mix-row mc-mix-file">
                    <input type="checkbox" checked={!state.muted}
                      onchange={() => multiPlayer.setPlayerMuted(player.id, !state.muted)} />
                    <span class="mc-mix-fname" title={fname}>{fname || `Track ${pi + 1}`}</span>
                  </label>
                  <div class="mc-mix-vol">
                    <input class="mc-mix-vol-slider" type="range" min="0" max="2" step="0.01"
                      list="mc-vol-snap" value={vol}
                      oninput={(e) => snapVol(e, player.id)} />
                    <span class="mc-mix-vol-pct">{Math.round(vol * 100)}%</span>
                  </div>
                  {#if state.channelCount > 1}
                    <div class="mc-mix-channels">
                      {#each Array.from({ length: state.channelCount }, (_, i) => i) as ch (ch)}
                        {@const checked = state.activeChannel === 'mix' || (state.activeChannel as number[]).includes(ch)}
                        <label class="mc-mix-ch">
                          <input type="checkbox" checked={checked}
                            onchange={() => toggleChannel(player.id, state, ch)} />
                          {ch === 0 ? 'L' : ch === 1 ? 'R' : `Ch${ch + 1}`}
                        </label>
                      {/each}
                    </div>
                  {/if}
                {/if}
              {/each}
            </div>
          {/if}
        </div>
      {/if}

      <!-- Focus/tile toggle (only when multiple tiles — video or display) -->
      {#if tiles.length > 1 && !controlsOnly}
        <div class="mc-sep"></div>
        {#if focusedId}
          <button class="mc-btn" title="Show all views tiled" onclick={() => focusedId = null}>⊞</button>
        {/if}
        {#each tiles as tile, i (tile.id)}
          <button class="mc-btn" class:mc-active={focusedId === tile.id}
            title={tile.kind === 'media'
              ? `Focus: ${playerStates.get(tile.player.id)?.filename ?? ''}`
              : `Focus: ${tile.panel.title}`}
            onclick={() => focusedId = tile.id}>
            {tile.kind === 'media' ? `V${i + 1}` : tile.panel.title}
          </button>
        {/each}
      {/if}
      {#if layoutToggles.length > 0}
        <div class="mc-sep"></div>
        {#each layoutToggles as item (item.label)}
          <button class="mc-btn" class:mc-active={item.active} aria-pressed={item.active} title={item.title} onclick={item.toggle}>{item.label}</button>
        {/each}
      {/if}
    </div>
  </div>
{/if}

<style>
  .vtl { display: flex; flex-direction: column; min-width: 0; flex: 1; min-height: 0; }
  .vtl.vtl-controls-only { flex: none; }
  .vtl-stage { flex: 1; min-height: 0; display: flex; flex-direction: row; }
  .vtl-tiles { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; }
  .vtl-grid {
    display: grid;
    grid-template-columns: repeat(var(--cols, 2), 1fr);
    gap: 2px;
  }
  .vtl-cell { display: flex; flex-direction: column; min-height: 0; min-width: 0; flex: 1; }
  .mpv-controls {
    position: relative;
    display: flex; align-items: center; gap: 3px; flex-wrap: wrap;
    padding: 4px 6px;
    background: var(--color-bg-2);
    border-top: 1px solid var(--color-border);
    color: var(--color-text-1);
  }
  .mc-sep { width: 1px; height: 14px; background: var(--color-border); margin: 0 2px; flex-shrink: 0; }
  .mc-btn {
    background: none;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-xs);
    padding: 2px 6px; cursor: pointer; font-size: var(--font-xs);
    color: var(--color-text-1); opacity: 0.8;
    white-space: nowrap;
  }
  .mc-btn:hover { opacity: 1; background: var(--color-bg-menu-hover); }
  .mc-active { opacity: 1; background: var(--color-bg-menu-hover); font-weight: 600; }
  .mc-play { min-width: 28px; }
  .mc-speed {
    font-size: var(--font-xs);
    background: var(--color-bg-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-xs); padding: 2px 4px;
    color: var(--color-text-1);
  }
  .mc-vol-wrap { position: relative; }
  .mc-popup {
    position: absolute; bottom: 100%; left: 0;
    background: var(--color-bg-1);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-menu); z-index: var(--z-dropdown);
    box-shadow: 0 -2px 8px rgba(0,0,0,0.15);
  }
  .mc-vol-popup { display: none; padding: 8px 6px 6px; align-items: center; justify-content: center; }
  .mc-vol-wrap:hover .mc-vol-popup { display: flex; }
  .mc-vol-slider {
    writing-mode: vertical-lr;
    direction: rtl;
    height: 80px;
    width: auto;
    cursor: grab;
  }
  /* Mixer panel */
  .mc-mix-wrap { position: relative; }
  .mc-mix-btn { min-width: 48px; }
  .mc-mix-panel { padding: 6px 10px 8px; min-width: 180px; max-width: 260px; }
  .mc-mix-sep { height: 1px; background: var(--color-border); margin: 5px 0; }
  .mc-mix-row { display: flex; align-items: center; gap: 6px; font-size: var(--font-xs); cursor: pointer; color: var(--color-text-1); }
  .mc-mix-row:hover { background: var(--color-bg-menu-hover); }
  .mc-mix-all { font-weight: 600; margin-bottom: 2px; }
  .mc-mix-file { font-weight: 500; }
  .mc-mix-fname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 170px; }
  .mc-mix-vol { display: flex; align-items: center; gap: 6px; padding: 3px 0 1px 18px; }
  .mc-mix-vol-slider { flex: 1; accent-color: var(--color-primary); cursor: pointer; }
  .mc-mix-vol-pct { font-size: var(--font-2xs); color: var(--color-text-3); min-width: 32px; text-align: right; flex-shrink: 0; }
  .mc-mix-channels { display: flex; flex-wrap: wrap; gap: 4px 10px; padding: 3px 0 2px 18px; }
  .mc-mix-ch { display: flex; align-items: center; gap: 4px; font-size: var(--font-2xs); cursor: pointer; color: var(--color-text-1); }

  .vtl-info-bar {
    display: flex; gap: 10px; flex-wrap: wrap;
    font-size: var(--font-2xs); font-family: monospace;
    color: var(--color-text-light);
    padding: 2px 6px;
    background: var(--color-bg-2);
    border-top: 1px solid var(--color-border);
    flex-shrink: 0;
  }

  .vtl-media-wrap {
    position: relative;
    flex: 1; min-height: 0; min-width: 0;
    display: flex; flex-direction: column;
  }

  .vtl-display {
    position: relative;
    flex: 1; min-height: 0; min-width: 0;
    display: flex;
    background: var(--color-bg-0);
    color: var(--color-text-1);
  }
  .vtl-display-label {
    position: absolute; top: 4px; right: 8px;
    font-size: 9.5px; text-transform: uppercase; letter-spacing: .06em;
    color: var(--color-text-muted); pointer-events: none;
  }
  /* The viewport clips the zoomed/panned content (.vtl-display-body) — same
     fixed-size-window-over-transformed-content idiom as VideoRenderer's
     canvas, just via CSS transform instead of a Pixi stage transform. */
  /* Content aligns to the TOP-LEFT, not centered: the pan model has
     transform-origin 0 0 and a pan range of [negative, 0], so at the
     default pan (0,0) the content's top-left sits at the viewport's
     top-left. Centering would push an oversized panel's top up out of
     view with no way to pan back to it (pan clamps at 0 = still centered) —
     the "can't scroll up to the top on a short window" bug. */
  .vtl-display-viewport {
    flex: 1; min-height: 0; min-width: 0;
    display: flex; align-items: flex-start; justify-content: flex-start;
    overflow: hidden;
  }
  /* A panel that pans and zooms itself: the whole tile is its own. */
  .vtl-display-fill { flex: 1; min-height: 0; position: relative; isolation: isolate; }
  .vtl-display-body {
    padding: 10px 12px;
    display: flex; align-items: flex-start; justify-content: flex-start;
    transform-origin: 0 0;
  }

  /* Zoom-% indicator — shown only while zoomed, click resets. Same corner on
     both tile kinds. */
  .vtl-zoom-badge {
    position: absolute; bottom: 6px; left: 6px; z-index: 2;
    font-size: var(--font-2xs); font-family: ui-monospace, monospace;
    padding: 1px 6px; border-radius: var(--radius-xs);
    border: 1px solid var(--color-border);
    background: var(--color-bg-0, rgba(255,255,255,.85));
    color: var(--color-text-1);
    cursor: pointer; opacity: 0.85;
  }
  .vtl-zoom-badge:hover { opacity: 1; background: var(--color-bg-menu-hover); }
</style>
