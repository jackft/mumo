<script lang="ts">
  // The accept/reject card for a suggestion hovered on the timeline.
  import { getSession } from '../session.svelte.js'

  const { view, store } = getSession()
</script>

{#if view.timelineSuggestionCard !== null}
  {@const card = view.timelineSuggestionCard}
  {@const tlSugNote = store.getSuggestion(view.timelineSuggestionCard.suggestionId)?.note}
  <div
    class="tl-sug-card"
    style="left:{card.x - 16}px; top:{card.y}px; transform: translateY(calc(-100% - 8px))"
    role="menu"
    tabindex="-1"
    onmouseenter={view.cancelSuggestionCardHide}
    onmouseleave={view.scheduleSuggestionCardHide}
    onfocus={() => {}}
  >
    <div class="tl-sug-row">
      <button class="sug-btn sug-x" title="Reject"
        onclick={() => { store.rejectSuggestion(card.suggestionId); view.timelineSuggestionCard = null }}>✗</button>
      <button class="sug-btn sug-check" title="Accept"
        onclick={() => { store.acceptSuggestion(card.suggestionId); view.timelineSuggestionCard = null }}>✓</button>
      {#if tlSugNote}<span class="sug-comment">{tlSugNote}</span>{/if}
    </div>
  </div>
{/if}

<style>
  .tl-sug-card {
    position: fixed;
    z-index: 500;
    background: var(--color-bg-0);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-menu-sm, 0 2px 8px rgba(0,0,0,0.15));
    padding: 3px 0;
    pointer-events: all;
    white-space: nowrap;
  }
  .tl-sug-row {
    display: flex;
    align-items: center;
    padding: 0.2rem 0.25rem;
    gap: 0.18rem;
  }
  .sug-comment {
    font-size: var(--font-sm);
    color: var(--color-text-1);
    padding: 0 0.25rem;
    max-width: 240px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
