<script lang="ts">
  import { getSession } from '../session.svelte.js'
  // The snap menu: what the edge of a dragged bar sticks to — other bars,
  // detected speech, or one audio channel's waveform or spectrogram.
  import type { SnapMode } from '@mumo/timeline'

  let { pos = $bindable(), menuEl = $bindable(), snapMode = $bindable(), snapChannelId = $bindable(), annotationSnapMode = $bindable(), modes, oncancelclose, onscheduleclose }: {
    /** Where the menu is; null = closed. */
    pos: { x: number; y: number } | null
    menuEl: HTMLDivElement | null
    /** The snap modes offered, in menu order. */
    modes: SnapMode[]
    snapMode: 'off' | SnapMode
    /** The audio channel snapped to, when snapping follows one channel. */
    snapChannelId: string | null
    annotationSnapMode: 'all' | 'same-lane' | 'none'
    /** The pointer is over the menu: keep it open. */
    oncancelclose: () => void
    /** The pointer left the menu: close it shortly. */
    onscheduleclose: () => void
  } = $props()
  const session = getSession()
  const mediaSignals = $derived(session.mediaSignals)
  const timeline = $derived(session.timeline)
</script>

{#if pos}
  <div class="snap-menu"
    bind:this={menuEl}
    style="left:{pos.x}px; top:{pos.y}px"
    role="menu"
    tabindex="-1"
    onmouseenter={oncancelclose}
    onmouseleave={onscheduleclose}>
    <div class="snap-menu-header">Snap mode</div>
    {#each modes as mode (mode)}
      <button class="snap-menu-item" class:snap-menu-item-active={snapMode === mode && snapChannelId === null}
        role="menuitem"
        onclick={() => {
          snapMode = mode
          snapChannelId = null
          timeline?.setSnapEnabled(true)
          timeline?.setSnapMode(mode)
          timeline?.setSnapChannel(null)
          pos = null
        }}>
        {mode}
      </button>
    {/each}
    {#if mediaSignals.some(s => s.kind === 'waveform' || s.kind === 'spectrogram')}
      <div class="snap-menu-divider"></div>
      <div class="snap-menu-header">By channel</div>
      {#each mediaSignals.filter(s => s.kind === 'waveform' || s.kind === 'spectrogram') as sig (sig.id)}
        <button class="snap-menu-item" class:snap-menu-item-active={snapChannelId === sig.id}
          role="menuitem"
          onclick={() => {
            snapChannelId = sig.id
            snapMode = sig.kind as SnapMode
            timeline?.setSnapEnabled(true)
            timeline?.setSnapMode(sig.kind as SnapMode)
            timeline?.setSnapChannel(sig.id)
            pos = null
          }}>
          {sig.label}
        </button>
      {/each}
    {/if}
    <div class="snap-menu-divider"></div>
    <div class="snap-menu-header">Annotations</div>
    {#each (['all', 'same-lane', 'none'] as const) as annMode (annMode)}
      <button class="snap-menu-item" class:snap-menu-item-active={annotationSnapMode === annMode}
        role="menuitem"
        onclick={() => {
          annotationSnapMode = annMode
          timeline?.setAnnotationSnapMode(annMode)
          pos = null
        }}>
        {annMode}
      </button>
    {/each}
  </div>
{/if}

<style>
  .snap-menu {
    position: fixed;
    z-index: 300;
    background: var(--color-bg-0);
    border: 1px solid var(--color-border);
    box-shadow: var(--shadow-menu);
    padding: 4px 0;
    min-width: 120px;
  }
  .snap-menu-header {
    padding: 3px 10px 2px;
    font-size: var(--font-2xs);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.07em;
    color: var(--color-text-muted);
    user-select: none;
  }
  .snap-menu-item {
    display: block;
    width: 100%;
    background: none;
    border: none;
    text-align: left;
    padding: 4px 10px;
    font-size: var(--font-xs);
    cursor: pointer;
    color: inherit;
  }
  .snap-menu-item:hover { background: var(--color-bg-menu-hover); }
  .snap-menu-item-active { color: var(--color-active-dark); font-weight: 600; }
  .snap-menu-divider { border-top: 1px solid var(--color-border); margin: 3px 0; }
</style>
