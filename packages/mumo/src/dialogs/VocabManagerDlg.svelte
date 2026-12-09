<script lang="ts">
  import type { AnnotationStore, ControlledVocabulary } from '@mumo/core'
  import { newId } from '@mumo/core'

  const { store, vocabs, onclose }: {
    store: AnnotationStore
    vocabs: ControlledVocabulary[]
    onclose: () => void
  } = $props()

  let selectedId = $state('')
  let newName = $state('')
  let newEntryValue = $state('')
  let newEntryDesc = $state('')
  let newEntryAbbrev = $state('')

  function create() {
    if (!newName.trim()) return
    const v = store.addVocabulary(newName.trim())
    newName = ''
    selectedId = v.id
  }

  function del(id: string) {
    store.removeVocabulary(id)
    if (selectedId === id) selectedId = ''
  }

  function addEntry() {
    const v = store.getVocabulary(selectedId)
    if (!v || !newEntryValue.trim()) return
    const entry = {
      id: newId(),
      value: newEntryValue.trim(),
      ...(newEntryDesc.trim() ? { description: newEntryDesc.trim() } : {}),
      ...(newEntryAbbrev.trim() ? { abbrev: newEntryAbbrev.trim() } : {}),
    }
    store.updateVocabulary(v.id, { entries: [...v.entries, entry] })
    newEntryValue = ''
    newEntryDesc = ''
    newEntryAbbrev = ''
  }

  function removeEntry(vocabId: string, entryId: string) {
    const v = store.getVocabulary(vocabId)
    if (!v) return
    store.updateVocabulary(v.id, { entries: v.entries.filter(e => e.id !== entryId) })
  }
</script>

<button class="dlg-backdrop" onclick={onclose} aria-label="Close dialog"></button>
<div class="dlg vocab-dlg" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
  <h3 id="dlg-title">Vocabularies</h3>
  <div class="vocab-panels">
    <div class="vocab-list-panel">
      {#each vocabs as v (v.id)}
        <div class="vocab-row" class:selected={selectedId === v.id}>
          <button class="vocab-select" onclick={() => selectedId = v.id}>
            <span class="vocab-name">{v.name}</span>
            <span class="vocab-count">{v.entries.length}</span>
          </button>
          <button class="icon-btn danger" title="Delete vocabulary" onclick={() => del(v.id)}>×</button>
        </div>
      {/each}
      <div class="vocab-new-row">
        <input bind:value={newName} placeholder="New vocabulary…"
               onkeydown={(e) => e.key === 'Enter' && create()} />
        <button class="add-btn" onclick={create} disabled={!newName.trim()}>Add</button>
      </div>
    </div>
    <div class="vocab-entries-panel">
      {#if selectedId}
        {@const vocab = vocabs.find(v => v.id === selectedId)}
        {#if vocab}
          <div class="entries-header">{vocab.name}</div>
          {#each vocab.entries as entry (entry.id)}
            <div class="entry-row">
              <span class="entry-value">{entry.value}</span>
              {#if entry.abbrev}<span class="entry-abbrev" title="Gutter glyph">{entry.abbrev}</span>{/if}
              {#if entry.description}<span class="entry-desc">{entry.description}</span>{/if}
              <button class="icon-btn danger" title="Remove entry" onclick={() => removeEntry(vocab.id, entry.id)}>×</button>
            </div>
          {/each}
          <div class="entry-new-row">
            <input bind:value={newEntryValue} placeholder="Value"
                   onkeydown={(e) => e.key === 'Enter' && addEntry()} />
            <input class="abbrev-input" bind:value={newEntryAbbrev} placeholder="Glyph" maxlength="2"
                   title="Short gutter glyph (optional)"
                   onkeydown={(e) => e.key === 'Enter' && addEntry()} />
            <input bind:value={newEntryDesc} placeholder="Description (optional)"
                   onkeydown={(e) => e.key === 'Enter' && addEntry()} />
            <button class="add-btn" onclick={addEntry} disabled={!newEntryValue.trim()}>Add</button>
          </div>
        {/if}
      {:else}
        <span class="entries-placeholder">Select a vocabulary to edit its entries.</span>
      {/if}
    </div>
  </div>
  <div class="dlg-actions">
    <button class="primary" onclick={onclose}>Done</button>
  </div>
</div>

<style>
  .dlg { min-width: 380px; }
  .vocab-dlg { min-width: 580px; }

  .vocab-panels {
    display: grid;
    grid-template-columns: 200px 1fr;
    gap: 0.25rem;
    min-height: 240px;
  }

  .vocab-list-panel {
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
  }

  .vocab-row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: var(--font-md);
  }
  .vocab-row:hover { background: var(--color-bg-2); }
  .vocab-row.selected { background: var(--color-primary-light); }
  .vocab-select {
    flex: 1; display: flex; align-items: center; gap: 0.4rem;
    background: none; border: none; padding: 0.35rem 0.6rem; cursor: pointer;
    font: inherit; color: inherit; text-align: left; min-width: 0;
  }
  .vocab-name { flex: 1; }
  .vocab-count { font-size: var(--font-xs); color: var(--color-text-placeholder); }

  .vocab-new-row {
    display: flex;
    gap: 0.3rem;
    padding: 0.4rem 0.5rem;
    border-top: 1px solid var(--color-divider);
    margin-top: auto;
  }
  .vocab-new-row input { flex: 1; min-width: 0; padding: 0.3rem 0.4rem; border: 1px solid var(--color-border); border-radius: var(--radius-xs); font-size: var(--font-sm); font-family: inherit; }
  .vocab-new-row button { padding: 0.3rem 0.6rem; font-size: var(--font-sm); }

  .vocab-entries-panel {
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    padding: 0.5rem;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    overflow-y: auto;
  }

  .entries-header { font-weight: 600; font-size: var(--font-md); margin-bottom: 0.25rem; }
  .entries-placeholder { font-size: var(--font-sm); color: var(--color-text-placeholder); margin: auto; text-align: center; }

  .entry-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.25rem 0.3rem;
    font-size: var(--font-md);
    border-radius: var(--radius-xs);
  }
  .entry-row:hover { background: var(--color-bg-2); }
  .entry-value { font-weight: 500; min-width: 80px; }
  .entry-desc  { flex: 1; color: var(--color-text-light); font-size: var(--font-sm); }
  .entry-abbrev {
    font-weight: 700;
    font-size: var(--font-xs);
    min-width: 1.2rem;
    text-align: center;
    color: var(--color-text-2);
    border: 1px solid var(--color-bg-5);
    border-radius: 3px;
    padding: 0 0.2rem;
  }
  .abbrev-input { max-width: 3.5rem; text-align: center; }

  .entry-new-row {
    display: flex;
    gap: 0.3rem;
    padding: 0.3rem 0;
    margin-top: auto;
    border-top: 1px solid var(--color-divider);
    padding-top: 0.5rem;
  }
  .entry-new-row input { flex: 1; min-width: 0; padding: 0.3rem 0.4rem; border: 1px solid var(--color-border); border-radius: var(--radius-xs); font-size: var(--font-sm); font-family: inherit; }
  .entry-new-row button { padding: 0.3rem 0.6rem; font-size: var(--font-sm); }

</style>
