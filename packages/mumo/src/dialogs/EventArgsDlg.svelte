<script lang="ts">
  // Multi-slot editor for one event annotation's arguments: every declared
  // slot gets its own row with an inline entity picker, all visible and
  // editable at once — filling several arguments (or an n-ary predicate)
  // never requires closing and reopening a dialog per argument. A slot is
  // named and optionally typed/required (PredicateSlot) — the same shape as
  // mumo's Pattern slots, just anchored to an entity type instead of an
  // annotation kind. "+ add argument" covers undeclared / ad hoc roles.
  // Each row applies immediately on pick/clear.
  import type { EntityJSON } from '@mumo/core'
  import type { EventArgumentSlot as PredicateSlot } from '@mumo/core'
  import EntityInlinePicker from './EntityInlinePicker.svelte'

  const {
    predicateName, slots, current, entities, values = {}, valueSlots = [],
    onset, onsetvalue = () => false, oncreate, onclose,
  }: {
    predicateName: string | null
    /** Declared slots (from the predicate's schema), in order. */
    slots: PredicateSlot[]
    /** Currently linked entity per role — includes any role already linked
     *  even if it isn't a declared slot (e.g. authored before a schema
     *  existed, or added ad hoc this session). */
    current: Record<string, EntityJSON | null>
    entities: EntityJSON[]
    /** Literal values the event carries (press → button: "7") — what a
     *  StateMachine transition reads. */
    values?: Record<string, string | number | boolean>
    /** Values the document's machines expect for this predicate. */
    valueSlots?: Array<{ name: string; type: 'string' | 'number' | 'boolean' }>
    /** Set (or clear, with '') a value from typed text; false = rejected. */
    onsetvalue?: (key: string, text: string) => boolean
    onset: (role: string, entityId: string | null) => void
    oncreate: (type: string, name: string, role: string) => void
    onclose: () => void
  } = $props()

  // Extra (undeclared) roles already linked, shown alongside the declared
  // slots so nothing existing is hidden by adding a schema later. Rendered
  // as untyped, non-required slots.
  const declaredNames = $derived(new Set(slots.map(s => s.name)));
  const extraSlots = $derived(
    Object.keys(current).filter(r => !declaredNames.has(r)).map((name): PredicateSlot => ({ name })),
  )
  let addedSlots = $state<PredicateSlot[]>([])
  const allSlots = $derived([
    ...slots, ...extraSlots,
    ...addedSlots.filter(s => !declaredNames.has(s.name) && !extraSlots.some(e => e.name === s.name)),
  ])

  // Value rows: every value the machines expect, then whatever else the
  // event already carries. Committed on Enter/blur; a rejected edit (wrong
  // type for the variable it feeds) marks the row instead of saving.
  const valueRows = $derived([
    ...valueSlots.map(slot => ({ name: slot.name, type: slot.type as string | null })),
    ...Object.keys(values).filter(key => !valueSlots.some(slot => slot.name === key)).map(name => ({ name, type: null })),
  ])
  let rejectedValue = $state<string | null>(null)
  function commitValue(name: string, input: HTMLInputElement) {
    if (input.value === String(values[name] ?? '')) { rejectedValue = rejectedValue === name ? null : rejectedValue; return }
    rejectedValue = onsetvalue(name, input.value) ? null : name
  }
  let newValueName = $state('')
  let newValueText = $state('')
  function addValue() {
    const name = newValueName.trim()
    if (!name || !newValueText.trim()) return
    if (onsetvalue(name, newValueText)) { newValueName = ''; newValueText = '' }
  }

  let newRoleName = $state('')
  function addSlot() {
    const name = newRoleName.trim()
    if (!name || allSlots.some(s => s.name === name)) return
    addedSlots = [...addedSlots, { name }]
    newRoleName = ''
  }
</script>

<button class="dlg-backdrop" onclick={onclose} oncontextmenu={(e) => e.preventDefault()} aria-label="Close dialog"></button>
<div class="dlg event-args" role="dialog" aria-modal="true" aria-labelledby="ea-title" tabindex="-1" oncontextmenu={(e) => e.preventDefault()}>
  <h3 id="ea-title">{predicateName ? `${predicateName}: arguments` : 'Event arguments'}</h3>

  <h4>Values</h4>
  <div class="rows">
    {#each valueRows as row (row.name)}
      <div class="row">
        <span class="role" title={row.type ? `expected by a StateMachine (${row.type})` : ''}>
          {row.name}{#if row.type}<span class="kind">{row.type}</span>{/if}
        </span>
        <input
          class="value" class:rejected={rejectedValue === row.name}
          value={String(values[row.name] ?? '')}
          placeholder={row.type ? `${row.type}…` : ''}
          onkeydown={(e) => { if (e.key === 'Enter') commitValue(row.name, e.currentTarget) }}
          onblur={(e) => commitValue(row.name, e.currentTarget)}
        />
      </div>
    {/each}
    <div class="row">
      <input class="role-input" bind:value={newValueName} placeholder="name" />
      <input
        class="value" bind:value={newValueText} placeholder="value"
        onkeydown={(e) => { if (e.key === 'Enter') addValue() }}
      />
      <button onclick={addValue} disabled={!newValueName.trim() || !newValueText.trim()}>+ Add</button>
    </div>
  </div>

  <h4>Entities</h4>

  <div class="rows">
    {#each allSlots as slot (slot.name)}
      <div class="row">
        <span class="role" class:missing={slot.required && !current[slot.name]} title={slot.entityType ?? ''}>
          {slot.name}{#if slot.required}<span class="req">*</span>{/if}
          {#if slot.entityType}<span class="kind">{slot.entityType}</span>{/if}
        </span>
        <EntityInlinePicker
          {entities}
          value={current[slot.name] ?? null}
          {...(slot.entityType !== undefined ? { preferredType: slot.entityType } : {})}
          onpick={(id) => onset(slot.name, id)}
          oncreate={(type, name) => oncreate(type, name, slot.name)}
          onclear={() => onset(slot.name, null)}
        />
      </div>
    {:else}
      <p class="none">No entity arguments yet — use “add argument” below.</p>
    {/each}
  </div>

  <div class="add-role">
    <input
      bind:value={newRoleName} placeholder="New argument name…"
      onkeydown={(e) => { if (e.key === 'Enter') addSlot() }}
    />
    <button onclick={addSlot} disabled={!newRoleName.trim()}>+ Add argument</button>
  </div>

  <button class="done" onclick={onclose}>Done</button>
</div>

<style>
  .event-args { width: 420px; max-width: 90vw; }
  .rows { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; }
  .row { display: flex; align-items: center; gap: 8px; }
  .role {
    flex: none; width: 110px; font: 12px ui-monospace, monospace; color: var(--color-text-muted);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .role.missing { color: var(--color-warn-text); }
  .role .req { color: var(--color-warn-text); margin-left: 2px; }
  .role .kind { display: block; font-size: 9.5px; color: var(--color-text-muted); opacity: .8; }
  h4 { margin: 10px 0 6px; font-size: var(--font-2xs); font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--color-text-muted); }
  .value { flex: 1; min-width: 0; }
  .value.rejected { outline: 1px solid var(--color-danger); }
  .role-input { flex: none; width: 110px; font: 12px ui-monospace, monospace; }
  .none { color: var(--color-text-muted); font-size: var(--font-sm); }
  .add-role { display: flex; gap: 6px; padding-top: 8px; border-top: 1px solid var(--color-border); }
  .add-role input { flex: 1; min-width: 0; }
  .done { margin-top: 10px; width: 100%; }
</style>
