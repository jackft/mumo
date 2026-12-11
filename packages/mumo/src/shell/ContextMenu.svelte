<script lang="ts">
  // A right-click menu: a short list of commands at a point on screen, closed
  // by clicking anywhere else. Its children are plain <button>s, <hr>s and
  // `.ctx-label` headings.
  import type { Snippet } from 'svelte'
  import { clampToViewport } from '../ui/domActions.js'

  const { x, y, onclose, clamp = true, children }: {
    x: number
    y: number
    onclose: () => void
    /** Nudge the menu back inside the window when it would overflow. */
    clamp?: boolean
    children: Snippet
  } = $props()

  function place(node: HTMLElement) {
    return clamp ? clampToViewport(node) : undefined
  }
</script>

<button class="ctx-backdrop" onclick={onclose} oncontextmenu={(e) => e.preventDefault()} aria-label="Close menu"></button>
<div class="ctx-menu" role="menu" tabindex="-1" oncontextmenu={(e) => e.preventDefault()} use:place style="left:{x}px; top:{y}px">
  {@render children()}
</div>

<style>
  .ctx-backdrop {
    position: fixed; inset: 0; z-index: 100;
    background: transparent; border: none; padding: 0; cursor: default;
  }

  .ctx-menu {
    position: fixed;
    z-index: 101;
    background: var(--color-bg-0);
    border: 1px solid var(--color-border-strong);
    box-shadow: var(--shadow-menu);
    min-width: 160px;
    padding: 4px 0;
    display: flex;
    flex-direction: column;
  }

  .ctx-menu :global(.ctx-label) {
    padding: 0.3rem 0.9rem 0.1rem;
    font-size: var(--font-xs);
    color: var(--color-text-placeholder);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    user-select: none;
  }

  .ctx-menu :global(button) {
    border: none;
    border-radius: 0;
    background: none;
    padding: 0.4rem 0.9rem;
    text-align: left;
    font-size: var(--font-md);
    width: 100%;
  }

  .ctx-menu :global(button:hover) { background: var(--color-bg-menu-hover); }
  .ctx-menu :global(hr) { border: none; border-top: 1px solid var(--color-divider); margin: 4px 0; }
</style>
