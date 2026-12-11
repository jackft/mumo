<script lang="ts">
  import type { AnnotationStore, ControlledVocabulary, LinkDisplay, VocabEntry } from '@mumo/core'
  import { linkDisplayOf, newId } from '@mumo/core'
  import { notify } from '../shell/ask.svelte.js'
  import { readSymbolFile, SYMBOL_EXTENSIONS } from '../media/symbolImage.js'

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

  // ── Pictures ──────────────────────────────────────────────────────────
  // An entry can have a picture: where its value is shown over transcript
  // text (a linked timeline annotation, or a code on a textlet) it is drawn
  // as the picture.

  const ACCEPT = SYMBOL_EXTENSIONS.map(ext => `.${ext}`).join(',')
  let fileInput = $state<HTMLInputElement | null>(null)
  /** The entry the file being chosen is the picture for. */
  let pictureFor = ''
  let dropping = $state(false)

  function setEntry(vocabId: string, entryId: string, change: (entry: VocabEntry) => VocabEntry) {
    const v = store.getVocabulary(vocabId)
    if (v) store.updateVocabulary(v.id, { entries: v.entries.map(e => e.id === entryId ? change(e) : e) })
  }

  /** Change an entry's value, and with it what already uses the value: the
   *  annotations with that value on tiers whose type has this vocabulary,
   *  and the textlet codes that are this entry. */
  function renameEntry(vocabId: string, entry: VocabEntry, raw: string) {
    const value = raw.trim()
    if (value === '' || value === entry.value) return
    const typeIds = new Set(store.allLinguisticTypes().filter(type => type.vocabularyId === vocabId).map(type => type.id))
    const tierIds = new Set(store.allTiersOrdered().filter(tier => typeIds.has(tier.linguisticTypeId)).map(tier => tier.id))
    store.transact(() => {
      setEntry(vocabId, entry.id, e => ({ ...e, value }))
      for (const ann of store.allAnnotations()) {
        if (typeof ann.features.tierId === 'string' && tierIds.has(ann.features.tierId) && ann.type === entry.value) {
          store.updateAnnotation(ann.id, { type: value })
        }
        const codes = ann.features['codes'] as Array<string | { value: string; vocabEntryId?: string }> | undefined
        if (Array.isArray(codes) && codes.some(code => typeof code === 'object' && code.vocabEntryId === entry.id)) {
          store.updateAnnotation(ann.id, { features: { codes: codes.map(code => typeof code === 'object' && code.vocabEntryId === entry.id ? { ...code, value } : code) } })
        }
      }
    })
  }

  /** Set or clear one of an entry's optional texts. */
  function setEntryText(vocabId: string, entryId: string, key: 'abbrev' | 'description', raw: string) {
    const text = raw.trim()
    setEntry(vocabId, entryId, (entry) => {
      const { [key]: _old, ...rest } = entry
      return text ? { ...rest, [key]: text } : rest
    })
  }

  function choosePicture(entryId: string) { pictureFor = entryId; fileInput?.click() }

  async function pictureChosen(e: Event) {
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''  // so choosing the same file again is still a change
    if (!file) return
    const read = await readSymbolFile(file)
    if ('refused' in read) { void notify(read.refused, { title: 'The picture was not added' }); return }
    setEntry(selectedId, pictureFor, entry => ({ ...entry, symbol: read.dataUrl }))
  }

  function clearPicture(entryId: string) {
    setEntry(selectedId, entryId, ({ symbol: _symbol, ...rest }) => rest)
  }

  /** Images dropped on a vocabulary: each becomes the picture of the entry
   *  named after its file, which is added if it is not there. */
  async function dropPictures(files: File[]) {
    const refused: string[] = []
    const read: Array<{ name: string; dataUrl: string }> = []
    for (const file of files) {
      const result = await readSymbolFile(file)
      if ('refused' in result) refused.push(result.refused); else read.push(result)
    }
    const v = store.getVocabulary(selectedId)
    if (v && read.length > 0) {
      const entries = [...v.entries]
      for (const { name, dataUrl } of read) {
        const at = entries.findIndex(e => e.value.trim().toLowerCase() === name.trim().toLowerCase())
        if (at >= 0) entries[at] = { ...entries[at]!, symbol: dataUrl }
        else entries.push({ id: newId(), value: name, symbol: dataUrl })
      }
      store.updateVocabulary(v.id, { entries })
    }
    if (refused.length > 0) void notify(refused.join('\n'), { title: 'Some images were not added' })
  }

  function setDisplay(vocab: ControlledVocabulary, patch: Partial<LinkDisplay>) {
    store.updateVocabulary(vocab.id, { display: { ...linkDisplayOf(vocab), ...patch } })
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
    <div
      class="vocab-entries-panel" class:dropping role="group" aria-label="Entries"
      ondragover={(e) => { if (selectedId) { e.preventDefault(); dropping = true } }}
      ondragleave={() => { dropping = false }}
      ondrop={(e) => { e.preventDefault(); dropping = false; if (selectedId && e.dataTransfer?.files.length) void dropPictures([...e.dataTransfer.files]) }}
    >
      {#if selectedId}
        {@const vocab = vocabs.find(v => v.id === selectedId)}
        {#if vocab}
          {@const display = linkDisplayOf(vocab)}
          <div class="entries-header">{vocab.name}</div>
          {#if vocab.entries.some(entry => entry.symbol)}
          <div class="display-row" title="How this vocabulary's values are drawn where they are shown over transcript text: timeline annotations linked to it, and codes with a picture">
            <span>In the transcript</span>
            <select aria-label="Side of the text" value={display.placement} onchange={(e) => { setDisplay(vocab, { placement: e.currentTarget.value as LinkDisplay['placement'] }) }}>
              <option value="above">above the text</option>
              <option value="below">below the text</option>
            </select>
            <select aria-label="How the text is marked" value={display.marking} onchange={(e) => { setDisplay(vocab, { marking: e.currentTarget.value as LinkDisplay['marking'] }) }}>
              <option value="brace">with a brace</option>
              <option value="none">unmarked</option>
            </select>
          </div>
          {/if}
          {#each vocab.entries as entry (entry.id)}
            <div class="entry-row">
              <button class="entry-picture" title={entry.symbol ? 'Change picture' : 'Add a picture for this value'} onclick={() => { choosePicture(entry.id) }}>
                {#if entry.symbol}
                  <img src={entry.symbol} alt="" />
                {:else}
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round">
                    <rect x="1.5" y="2.5" width="13" height="11" />
                    <circle cx="5.2" cy="6" r="1.2" />
                    <path d="M1.5 11.5 L6 8 L9 10.5 L11.5 8.5 L14.5 11" />
                  </svg>
                {/if}
              </button>
              <input class="entry-edit entry-value" aria-label="Value" title="Value (renaming it renames the annotations and codes that use it)" value={entry.value}
                     onchange={(e) => { renameEntry(vocab.id, entry, e.currentTarget.value); e.currentTarget.value = store.getVocabulary(vocab.id)?.entries.find(x => x.id === entry.id)?.value ?? entry.value }}
                     onkeydown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
              <input class="entry-edit abbrev-input" aria-label="Abbreviation" placeholder="Abbr." maxlength="2" title="Optional 1–2 letter abbreviation, shown in the gutter beside pattern members that carry this value" value={entry.abbrev ?? ''}
                     onchange={(e) => { setEntryText(vocab.id, entry.id, 'abbrev', e.currentTarget.value) }}
                     onkeydown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
              <input class="entry-edit entry-desc" aria-label="Description" placeholder="Description" value={entry.description ?? ''}
                     onchange={(e) => { setEntryText(vocab.id, entry.id, 'description', e.currentTarget.value) }}
                     onkeydown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
              {#if entry.symbol}<button class="link-btn" title="Remove this entry's picture" onclick={() => { clearPicture(entry.id) }}>no picture</button>{/if}
              <button class="icon-btn danger" title="Remove entry" onclick={() => removeEntry(vocab.id, entry.id)}>×</button>
            </div>
          {/each}
          <div class="entry-new-row">
            <input bind:value={newEntryValue} placeholder="Value"
                   onkeydown={(e) => e.key === 'Enter' && addEntry()} />
            <input class="abbrev-input" bind:value={newEntryAbbrev} placeholder="Abbr." maxlength="2"
                   title="Optional 1–2 letter abbreviation, shown in the gutter beside pattern members that carry this value"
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
  <input bind:this={fileInput} type="file" accept={ACCEPT} hidden onchange={pictureChosen} />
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
  /* Entries are edited in place: a field looks like text until hovered or focused. */
  .entry-edit {
    min-width: 0; padding: 0.15rem 0.3rem; font-family: inherit; font-size: inherit; color: inherit;
    border: 1px solid transparent; border-radius: var(--radius-xs); background: transparent;
  }
  .entry-edit:hover { border-color: var(--color-border); }
  .entry-edit:focus { border-color: var(--color-primary); background: var(--color-bg-0); outline: none; }
  input.entry-value { width: 9rem; flex-shrink: 0; }
  input.abbrev-input.entry-edit { width: 3rem; flex-shrink: 0; font-size: var(--font-xs); font-weight: 700; }
  .vocab-entries-panel.dropping { outline: 2px dashed var(--color-primary); outline-offset: -2px; }
  .display-row { display: flex; align-items: center; gap: 0.4rem; font-size: var(--font-sm); color: var(--color-text-muted); padding-bottom: 0.3rem; border-bottom: 1px solid var(--color-divider); }
  .display-row select { font-size: var(--font-sm); padding: 1px 2px; }
  .entry-picture {
    width: 26px; height: 26px; padding: 2px; flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
    border: 1px dashed var(--color-border-strong); border-radius: 0; background: var(--color-bg-0);
    color: var(--color-text-placeholder); font-size: var(--font-sm);
  }
  .entry-picture:has(img) { border-style: solid; border-color: var(--color-border); }
  .entry-picture:hover { border-color: var(--color-primary); }
  .entry-picture img { max-width: 100%; max-height: 100%; pointer-events: none; }
  .link-btn { border: none; background: none; padding: 0; flex-shrink: 0; font-size: var(--font-xs); color: var(--color-text-placeholder); cursor: pointer; text-decoration: underline; white-space: nowrap; }
  .link-btn:hover { color: var(--color-text-1); }
  .entry-desc  { flex: 1; color: var(--color-text-light); font-size: var(--font-sm); }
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
