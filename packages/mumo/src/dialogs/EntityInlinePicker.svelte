<script lang="ts">
  // Compact, inline entity field: shows the linked entity as a chip, or a
  // search-as-you-type box to pick/create one. Used as one row of a
  // multi-slot editor (EventArgsDlg) — deliberately has no modal of its own,
  // so filling several slots never requires closing and reopening anything.
  import { untrack } from 'svelte'
  import type { EntityJSON } from '@mumo/core'
  import { entityColor } from '../plugins/mentionStyles.js'

  const { entities, value, placeholder = 'Find or name an entity…', preferredType, onpick, oncreate, onclear }: {
    entities: EntityJSON[]
    value: EntityJSON | null
    placeholder?: string
    /** The slot's declared entity type, if any — biases the default
     *  (empty-query) suggestion list and the "create" type field. Typing a
     *  query still searches every entity, so a different type is never
     *  blocked, only not the first thing shown. */
    preferredType?: string
    onpick: (entityId: string) => void
    oncreate: (type: string, name: string) => void
    onclear: () => void
  } = $props()

  // Each transition (pick/create) sets `editing` explicitly below, so this
  // only needs the value as of first mount — untrack tells the linter
  // that's deliberate, not a missed-reactivity bug.
  let editing = $state(untrack(() => value === null))
  // If `value` ever becomes null while this row stays mounted — a manual
  // clear, a collaborator unlinking the same role, or the linked entity
  // itself being deleted elsewhere — the row must fall back to an editable
  // field, not go blank. This is the one place that invariant is enforced,
  // for every path to null, not just the local "clear" click.
  $effect(() => { if (value === null) editing = true })
  let query = $state('')
  // The row's preferredType never changes after mount (it comes from the
  // static slot declaration), so this is a deliberate one-time read.
  let newType = $state(untrack(() => preferredType ?? 'entity'))

  const filtered = $derived.by(() => {
    const q = query.trim().toLowerCase()
    const list = q
      ? entities.filter(e => e.name.toLowerCase().includes(q) || e.type.toLowerCase().includes(q))
      : preferredType
        ? entities.filter(e => e.type === preferredType)
        : entities
    return [...list].sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)).slice(0, 8)
  })
  const canCreate = $derived(query.trim().length > 0 && !entities.some(e => e.name === query.trim()))

  function pick(e: EntityJSON) { onpick(e.id); editing = false; query = '' }
  function create() {
    if (!canCreate) return
    oncreate(newType.trim() || 'entity', query.trim())
    editing = false; query = ''
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); if (filtered.length > 0) pick(filtered[0]!); else create() }
    else if (e.key === 'Escape') { if (value) { editing = false; query = '' } }
  }
  const hex = (e: EntityJSON) => '#' + entityColor(e).toString(16).padStart(6, '0')
</script>

{#if editing}
  <div class="inline-search">
    <!-- svelte-ignore a11y_autofocus -->
    <input bind:value={query} autofocus {placeholder} onkeydown={onkeydown} />
    {#if query.trim() || preferredType}
      <div class="dropdown">
        {#if !query.trim() && preferredType}
          <div class="dropdown-hint">suggested: {preferredType}</div>
        {/if}
        {#each filtered as e (e.id)}
          <button class="opt" onclick={() => pick(e)}>
            <span class="swatch" style="background:{hex(e)}"></span>
            <span class="name">{e.name}</span>
            <span class="type">{e.type}</span>
          </button>
        {/each}
        {#if canCreate}
          <div class="opt create">
            <input class="type-in" bind:value={newType} title="Entity type" />
            <button onclick={create}>Create “{query.trim()}”</button>
          </div>
        {/if}
        {#if filtered.length === 0 && !canCreate}
          <p class="none">{query.trim() ? 'No matches.' : `No ${preferredType} entities yet — type to search all, or create one.`}</p>
        {/if}
      </div>
    {/if}
    {#if value}
      <button class="cancel" onclick={() => { editing = false; query = '' }}>Cancel</button>
    {/if}
  </div>
{:else if value}
  <button class="chip" onclick={() => editing = true} title="Click to change">
    <span class="swatch" style="background:{hex(value)}"></span>
    <span class="name">{value.name}</span>
  </button>
  <button class="clear" onclick={onclear} title="Unlink">✕</button>
{/if}

<style>
  .inline-search { position: relative; flex: 1; min-width: 0; display: flex; gap: 4px; align-items: center; }
  .inline-search input { flex: 1; min-width: 0; }
  .dropdown {
    position: absolute; top: 100%; left: 0; z-index: 10; margin-top: 2px;
    background: var(--color-bg-0); border: 1px solid var(--color-border-strong);
    box-shadow: var(--shadow-menu); min-width: 220px; max-height: 220px; overflow-y: auto;
  }
  .opt {
    display: flex; align-items: center; gap: 8px; width: 100%; text-align: left;
    background: none; border: none; padding: 4px 8px; font: inherit; color: inherit; cursor: pointer;
  }
  .opt:hover { background: var(--color-bg-menu-hover); }
  .dropdown-hint { padding: 3px 8px; font-size: 10px; color: var(--color-text-muted); font-style: italic; }
  .opt.create { display: flex; gap: 6px; cursor: default; }
  .opt.create:hover { background: none; }
  .swatch { flex: none; width: 9px; height: 9px; }
  .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .type { flex: none; font-size: 10.5px; color: var(--color-text-muted); }
  .type-in { flex: none; width: 80px; }
  .none { color: var(--color-text-muted); font-size: 12px; padding: 4px 8px; margin: 0; }
  .cancel { flex: none; background: none; border: none; color: var(--color-text-muted); cursor: pointer; font-size: 11px; }
  .chip {
    display: inline-flex; align-items: center; gap: 6px; flex: 1; min-width: 0;
    background: var(--color-bg-menu-hover); border: 1px solid var(--color-border);
    padding: 2px 8px; font: inherit; color: inherit; cursor: pointer; text-align: left;
  }
  .chip .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .clear { flex: none; background: none; border: none; color: var(--color-text-muted); cursor: pointer; padding: 0 4px; }
  .clear:hover { color: #c0392b; }
</style>
