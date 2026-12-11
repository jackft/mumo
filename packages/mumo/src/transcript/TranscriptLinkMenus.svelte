<script lang="ts">
  // Menus for what is shown over transcript text (linked timeline
  // annotations, and codes with a picture): the palette for adding one over
  // the selected text, and the menu for one that is there.
  import ContextMenu from '../shell/ContextMenu.svelte'
  import { clampToViewport } from '../ui/domActions.js'
  import { getSession } from '../session.svelte.js'
  import { getControllers } from '../controllers.js'
  import type { VocabEntry } from '@mumo/core'
  import { NEW_TIER, OPEN_CODES } from './transcriptLinks.svelte.js'

  const session = getSession()
  const { transcriptLinks, timelineEditing } = getControllers()

  /** The palette's typed value, for values that have no symbol. */
  let typed = $state('')
  /** In an annotation's menu: the values are showing, to pick another. */
  let changing = $state(false)
  /** In an annotation's menu: how its tier is drawn is showing. */
  let displaying = $state(false)
  function closeMenu() { transcriptLinks.menu = null; changing = false; displaying = false; typed = '' }

  const PLACEMENTS = [['above', 'Above the text'], ['below', 'Below the text']] as const
  const MARKINGS = [['brace', 'Brace'], ['none', 'Nothing']] as const
  function add(value: string) { transcriptLinks.addFromPalette(value); if (!transcriptLinks.palette) typed = '' }
</script>

{#snippet entryGrid(entries: VocabEntry[], onpick: (value: string) => void)}
  {#if entries.length > 0}
    <div class="tl-grid">
      {#each entries as entry (entry.id)}
        <button class="tl-symbol" class:tl-word={!entry.symbol} title={entry.description ? `${entry.value}: ${entry.description}` : entry.value} onclick={() => { onpick(entry.value) }}>
          {#if entry.symbol}<img src={entry.symbol} alt={entry.value} />{:else}{entry.value}{/if}
        </button>
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet valueField(onpick: (value: string) => void, label = 'Value', placeholder = 'type a value, Enter', known: string[] = [])}
  <form class="tl-row" onsubmit={(e) => { e.preventDefault(); if (typed.trim()) onpick(typed) }}>
    <span>{label}</span>
    <!-- svelte-ignore a11y_autofocus -->
    <input type="text" {placeholder} bind:value={typed} autofocus list={known.length > 0 ? 'tl-known-values' : undefined} autocomplete="off" />
    <!-- Values already in use complete what is typed, so the same one is
         written the same way. -->
    {#if known.length > 0}
      <datalist id="tl-known-values">{#each known as value (value)}<option {value}></option>{/each}</datalist>
    {/if}
  </form>
{/snippet}

{#if transcriptLinks.palette}
  {@const at = transcriptLinks.palette}
  <button class="tl-backdrop" onclick={() => { transcriptLinks.palette = null }} oncontextmenu={(e) => { e.preventDefault() }} aria-label="Close menu"></button>
  <div class="tl-menu" role="menu" tabindex="-1" use:clampToViewport style="left:{at.x}px; top:{at.y}px">
    {#if at.kind === 'code'}
      <!-- A code is open-ended (typed freely) or controlled (one of a
           vocabulary's entries): which, is chosen here. -->
      <span class="tl-label">Add code</span>
      <label class="tl-row">
        <span>From</span>
        <select bind:value={transcriptLinks.codeSource}>
          <option value={OPEN_CODES}>Open-ended (type any)</option>
          {#if session.vocabs.length > 0}
            <optgroup label="Vocabulary (pick an entry)">
              {#each session.vocabs as vocab (vocab.id)}<option value={vocab.id}>{vocab.name}</option>{/each}
            </optgroup>
          {/if}
        </select>
      </label>
      {#if transcriptLinks.codeSource === OPEN_CODES}
        {@render valueField(add, 'Code', 'type a code, Enter', transcriptLinks.openCodes)}
      {:else}
        {@render entryGrid(transcriptLinks.paletteEntries, add)}
        {#if transcriptLinks.paletteEntries.length === 0}<span class="tl-empty">This vocabulary has no entries yet.</span>{/if}
      {/if}
    {:else}
      <span class="tl-label">Link to timeline annotation</span>
      <label class="tl-row">
        <span>On</span>
        <select bind:value={transcriptLinks.tierChoice}>
          {#each transcriptLinks.tiers as tier (tier.id)}<option value={tier.id}>{tier.name}</option>{/each}
          <option value={NEW_TIER}>New tier…</option>
        </select>
      </label>
      {#if transcriptLinks.tierChoice === NEW_TIER}
        <label class="tl-row">
          <span>Name</span>
          <input type="text" placeholder="e.g. gaze A" bind:value={transcriptLinks.newTierName} />
        </label>
      {/if}
      {@render entryGrid(transcriptLinks.paletteEntries, add)}
      {@render valueField(add)}
    {/if}
    <hr />
    <button class="tl-item" onclick={() => { transcriptLinks.palette = null; session.view.vocabDlgOpen = true }}>Vocabularies…</button>
  </div>
{/if}

{#if transcriptLinks.menu}
  {@const at = transcriptLinks.menu}
  {@const time = transcriptLinks.timeOf(at.id)}
  <ContextMenu x={at.x} y={at.y} onclose={closeMenu}>
    {#if changing}
      <span class="ctx-label">Change value</span>
      {@render entryGrid(transcriptLinks.entriesFor(at.id), (value) => { transcriptLinks.setValue(at.id, value); closeMenu() })}
      {@render valueField((value) => { transcriptLinks.setValue(at.id, value.trim()); closeMenu() })}
    {:else if displaying}
      {@const display = transcriptLinks.displayOf(at.id)}
      <span class="ctx-label">Draw this vocabulary</span>
      {#each PLACEMENTS as [placement, title] (placement)}
        <button class="tl-check" role="menuitemradio" aria-checked={display.placement === placement} onclick={() => { transcriptLinks.setDisplay(at.id, { placement }) }}>{title}</button>
      {/each}
      <hr />
      <span class="ctx-label">Mark its text with</span>
      {#each MARKINGS as [marking, title] (marking)}
        <button class="tl-check" role="menuitemradio" aria-checked={display.marking === marking} onclick={() => { transcriptLinks.setDisplay(at.id, { marking }) }}>{title}</button>
      {/each}
    {:else if transcriptLinks.isCode(at.id)}
      <button onclick={() => { displaying = true }}>Display…</button>
      <hr />
      <button onclick={() => { transcriptLinks.removeCode(at.id); closeMenu() }}>Remove code</button>
    {:else}
      {@const fixed = transcriptLinks.displayOf(at.id).fixed}
      {#if time}
        <button onclick={() => { timelineEditing.handleSeek(time.start); session.selectedId = at.id; closeMenu() }}>Go to its time</button>
      {/if}
      <button onclick={() => { changing = true }}>Change value…</button>
      <button disabled={fixed} title={fixed ? 'Give this tier\'s type a vocabulary (Type → Linguistic types…) to choose how it is drawn' : ''} onclick={() => { displaying = true }}>Display…</button>
      <hr />
      <button onclick={() => { transcriptLinks.unlink(at.id, at.markId); closeMenu() }}>Unlink from transcript</button>
      <button onclick={() => { transcriptLinks.remove(at.id); closeMenu() }}>Delete annotation</button>
    {/if}
  </ContextMenu>
{/if}

<style>
  .tl-backdrop {
    position: fixed; inset: 0; z-index: 100;
    background: transparent; border: none; padding: 0; cursor: default;
  }
  .tl-menu {
    position: fixed;
    z-index: 101;
    background: var(--color-bg-0);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-menu);
    box-shadow: var(--shadow-menu);
    min-width: 200px;
    max-width: 280px;
    padding: 4px 0;
    display: flex;
    flex-direction: column;
  }
  .tl-label {
    padding: 0.3rem 0.9rem 0.3rem;
    font-size: var(--font-xs);
    color: var(--color-text-placeholder);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    user-select: none;
  }
  .tl-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, 40px);
    gap: 4px;
    padding: 6px 0.9rem;
    min-width: 172px;
    max-height: 220px;
    overflow-y: auto;
  }
  /* Beats ContextMenu's row styling when the grid is shown inside one. */
  .tl-grid :global(button.tl-symbol), .tl-symbol {
    width: 40px; height: 40px; padding: 4px;
    display: flex; align-items: center; justify-content: center;
    border: 1px solid var(--color-border); border-radius: 0;
    background: var(--color-bg-0);
  }
  .tl-grid :global(button.tl-symbol:hover), .tl-symbol:hover { border-color: var(--color-primary); background: var(--color-bg-menu-hover); }
  .tl-symbol img { max-width: 100%; max-height: 100%; pointer-events: none; }
  /* An entry with no picture: its value, as wide as it needs. */
  .tl-grid :global(button.tl-word), .tl-word {
    width: auto; min-width: 40px; grid-column: span 2; padding: 4px 6px;
    font-size: var(--font-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .tl-empty { padding: 4px 0.9rem; font-size: var(--font-sm); color: var(--color-text-placeholder); }
  .tl-row {
    display: flex; align-items: center; gap: 0.5rem;
    padding: 2px 0.9rem 4px;
    font-size: var(--font-sm); color: var(--color-text-muted);
  }
  .tl-row span { width: 2.6rem; flex-shrink: 0; }
  .tl-row input, .tl-row select { flex: 1; min-width: 0; font-size: var(--font-sm); padding: 2px 4px; }
  .tl-menu hr { border: none; border-top: 1px solid var(--color-divider); margin: 4px 0; }
  .tl-item {
    border: none; border-radius: 0; background: none;
    padding: 0.4rem 0.9rem; text-align: left; font-size: var(--font-md); width: 100%;
  }
  .tl-item:hover { background: var(--color-bg-menu-hover); }
  /* A choice among several: the one in force is ticked. */
  .tl-check::before { content: '✓'; display: inline-block; width: 1.2em; visibility: hidden; }
  .tl-check[aria-checked='true']::before { visibility: visible; }
</style>
