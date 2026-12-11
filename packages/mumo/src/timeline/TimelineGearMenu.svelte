<script lang="ts">
  import { getSession } from '../session.svelte.js'
  // The timeline's gear menu: which audio lanes, pitch overlays and tiers the
  // timeline shows.
  import { SvelteMap, SvelteSet } from 'svelte/reactivity'
  import type { MultiMediaPlayer } from '@mumo/media-player'
  import type { createAudioAnalysis } from '../media/audioAnalysis.svelte.js'

  let { open = $bindable(), pos = $bindable(), menuEl = $bindable(), hiddenSignalIds = $bindable(), hiddenLaneIds = $bindable(), multiPlayer, audio, laneMenuDepth, isLaneHidden, onsignalschange, onaudiosettings }: {
    open: boolean
    pos: { x: number; y: number } | null
    menuEl: HTMLDivElement | null
    hiddenSignalIds: Set<string>
    hiddenLaneIds: Set<string>
    multiPlayer: MultiMediaPlayer
    audio: ReturnType<typeof createAudioAnalysis>
    /** How deep a lane sits under its parent tiers (for indenting). */
    laneMenuDepth: (laneId: string) => number
    /** Hidden itself, or under a hidden parent. */
    isLaneHidden: (laneId: string) => boolean
    /** An audio lane was shown or hidden. */
    onsignalschange: () => void
    /** "Audio processing…" was chosen. */
    onaudiosettings: () => void
  } = $props()
  const session = getSession()
  const mediaSignals = $derived(session.mediaSignals)
  const timelineData = $derived(session.timelineData)
  const timeline = $derived(session.timeline)
</script>

{#if open && pos}
  <button class="tl-gear-backdrop" onclick={() => { open = false; pos = null }} aria-label="Close"></button>
  <div class="tl-gear-menu"
    bind:this={menuEl}
    style="left:{pos.x}px; top:{pos.y}px"
    role="menu"
    tabindex="0"
    onmouseleave={() => { open = false; pos = null }}>

    {#if mediaSignals.length > 0}
      {@const primaryId = multiPlayer.primary?.id ?? ''}
      {@const sigGroups = (() => {
        const map = new SvelteMap<string, typeof mediaSignals>()
        for (const s of mediaSignals) {
          const pid = s.id.split(':')[0]!
          if (!map.has(pid)) map.set(pid, [])
          map.get(pid)!.push(s)
        }
        return [...map.entries()]
          .sort(([a], [b]) => a === primaryId ? -1 : b === primaryId ? 1 : 0)
          .map(([pid, sigs]) => {
            const player = multiPlayer.players.find(p => p.id === pid)
            const filename = player?.state?.filename
            const header = pid === primaryId ? (filename ?? 'Primary') : (filename ?? 'Linked')
            return { pid, header, sigs }
          })
      })()}
      <div class="tl-gear-section-header">Audio</div>
      {#each sigGroups as grp (grp.pid)}
        {#if sigGroups.length > 1}
          <div class="tl-gear-player-header">{grp.header}</div>
        {/if}
        {#each grp.sigs as sig (sig.id)}
          {@const parts = sig.id.split(':')}
          {@const chLabel = parts.length >= 3
            ? (parseInt(parts[2]!.replace('ch','')) === 0 ? 'L' : parseInt(parts[2]!.replace('ch','')) === 1 ? 'R' : parts[2]!)
            : ''}
          {@const shortLabel = parts.length >= 3 ? `${parts[1]} ${chLabel}` : sig.label}
          <button class="tl-gear-item" class:tl-gear-item-indent={sigGroups.length > 1}
            onclick={() => {
              const next = new SvelteSet(hiddenSignalIds)
              if (next.has(sig.id)) next.delete(sig.id)
              else next.add(sig.id)
              hiddenSignalIds = next
              onsignalschange()
            }}>
            <span class="mb-check" class:mb-checked={!hiddenSignalIds.has(sig.id)}></span>{shortLabel}
          </button>
        {/each}
      {/each}

      {#if mediaSignals.some(s => s.kind === 'waveform')}
        <div class="tl-gear-divider"></div>
        {#each sigGroups as grp (grp.pid)}
          {#each grp.sigs.filter(s => s.kind === 'waveform') as sig (sig.id)}
            {@const n = parseInt(sig.id.split(':')[2]!.replace('ch',''))}
            {@const chLabel = n === 0 ? 'L' : n === 1 ? 'R' : `ch${n}`}
            <button class="tl-gear-item" class:tl-gear-item-indent={sigGroups.length > 1}
              onclick={() => {
                if (audio.pitchChannels.has(sig.id)) audio.pitchChannels.delete(sig.id)
                else audio.pitchChannels.add(sig.id)
                audio.maybeComputePitch()
                audio.syncPitchOverlay()
              }}>
              <span class="mb-check" class:mb-checked={audio.pitchChannels.has(sig.id)}></span>{sigGroups.length > 1 ? `${grp.header} pitch ${chLabel}` : `pitch ${chLabel}`}
            </button>
          {/each}
        {/each}
      {/if}
    {/if}

    {#if mediaSignals.some(s => s.kind === 'spectrogram')}
      <div class="tl-gear-divider"></div>
      <button class="tl-gear-item tl-gear-preset-btn"
        onclick={() => { open = false; pos = null; onaudiosettings() }}>
        Audio processing…
      </button>
    {/if}

    {#if timelineData.lanes.length > 0}
      {#if mediaSignals.length > 0}<div class="tl-gear-divider"></div>{/if}
      <div class="tl-gear-section-header">Tiers</div>
      {#each timelineData.lanes as lane (lane.id)}
        {@const depth = laneMenuDepth(lane.id)}
        {@const selfHidden = hiddenLaneIds.has(lane.id)}
        {@const parentHidden = isLaneHidden(lane.id) && !selfHidden}
        <button class="tl-gear-item" class:tl-gear-item-dim={parentHidden} disabled={parentHidden} style="padding-left:{10 + depth * 12}px"
          onclick={() => {
            const next = new SvelteSet(hiddenLaneIds)
            if (next.has(lane.id)) next.delete(lane.id)
            else next.add(lane.id)
            hiddenLaneIds = next
            timeline?.setLanes(timelineData.lanes.filter(l => !isLaneHidden(l.id)))
          }}>
          <span class="mb-check" class:mb-checked={!selfHidden && !parentHidden}></span>{lane.label}
        </button>
      {/each}
    {/if}

    {#if mediaSignals.length === 0 && timelineData.lanes.length === 0}
      <div class="tl-gear-empty">No audio or tiers to show</div>
    {/if}
  </div>
{/if}

<style>
  .tl-gear-backdrop {
    position: fixed; inset: 0; z-index: 299;
    background: transparent; border: none; padding: 0; cursor: default;
  }
  .tl-gear-menu {
    position: fixed;
    z-index: 300;
    background: var(--color-bg-0);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-menu);
    box-shadow: var(--shadow-menu);
    padding: 6px 0;
    min-width: 140px;
  }
  .tl-gear-item {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 4px 10px;
    font-size: var(--font-xs);
    cursor: pointer;
    white-space: nowrap;
  }
  .tl-gear-item:hover { background: var(--color-bg-menu-hover); }
  button.tl-gear-item { border: none; background: none; width: 100%; text-align: left; color: var(--color-text-1); font: inherit; font-size: var(--font-xs); }
  .tl-gear-item .mb-check { margin-left: 0; }
  .tl-gear-item-dim { opacity: 0.45; cursor: default; }
  .tl-gear-item-dim:hover { background: transparent; }
  .tl-gear-item-indent { padding-left: 18px; }
  .tl-gear-player-header {
    padding: 4px 10px 1px;
    font-size: var(--font-2xs); font-weight: 600;
    color: var(--color-text-2);
    user-select: none;
  }
  .tl-gear-section-header {
    padding: 4px 10px 2px;
    font-size: var(--font-2xs);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.07em;
    color: var(--color-text-muted);
    user-select: none;
  }
  .tl-gear-divider {
    border-top: 1px solid var(--color-divider);
    margin: 4px 0;
  }
  .tl-gear-empty {
    padding: 6px 10px;
    font-size: var(--font-xs);
    color: var(--color-text-placeholder);
  }
  .tl-gear-preset-btn {
    background: none;
    border: none;
    text-align: left;
    width: 100%;
    color: inherit;
    font: inherit;
  }
</style>
