<script lang="ts">
  import { getSession } from '../session.svelte.js'
  // While a slot is waiting to be filled: the small menu above the pointer
  // listing what under it can fill the slot.
  import { HOVER_UNDERLINE_CSS } from '../ui/hoverCss.js'
  import type { createPatternTools } from './patternTools.svelte.js'

  const { patternTools }: {
    patternTools: ReturnType<typeof createPatternTools>
  } = $props()
  const session = getSession()
  const slotFillMode = $derived(session.slotFillMode)
</script>

{#if patternTools.hoverMenu && slotFillMode}
  <div
    class="hover-menu"
    role="group"
    style="left:{patternTools.hoverMenu.x}px; top:{patternTools.hoverMenu.y}px; transform:translateX(-50%) translateY(-100%)"
    onmouseenter={patternTools.cancelHoverClose}
    onmouseleave={patternTools.scheduleHoverClose}
  >
    {#each patternTools.hoverMenu.items as item (item.id)}
      {@const elAnnId = item.el?.dataset.annId}
      <button
        onmouseenter={() => {
          if (elAnnId) patternTools.injectHighlight(`.ann-span[data-ann-id="${CSS.escape(elAnnId)}"] { ${HOVER_UNDERLINE_CSS} }`)
          // token items: decoration already highlights; no extra CSS needed
        }}
        onmouseleave={() => patternTools.clearHighlight()}
        onclick={() => { patternTools.clearHighlight(); patternTools.fillSlotFromHoverItem(item) }}
      >{item.label}</button>
    {/each}
  </div>
{/if}

<style>
  .hover-menu {
    position: fixed;
    z-index: 500;
    background: var(--color-bg-0);
    border: 1px solid var(--color-border);
    box-shadow: var(--shadow-menu-sm);
    padding: 3px 0;
    min-width: 160px;
    display: flex;
    flex-direction: column;
    pointer-events: all;
  }
  .hover-menu::after {
    content: '';
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    height: 12px;
  }
  .hover-menu button {
    border: none;
    border-radius: 0;
    background: none;
    padding: 0.35rem 0.25rem;
    text-align: left;
    font-size: var(--font-sm);
    width: 100%;
    white-space: nowrap;
  }
  .hover-menu button:hover { background: var(--color-primary-light); }
</style>
