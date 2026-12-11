<script lang="ts">
  import { askConfirm } from '../shell/ask.svelte.js'
  // Entity manager: define and edit the document's symbol table in a Tabulator
  // grid (the ParticipantsDlg idiom). Rows are entities; name/type/color edit
  // inline; props appear as dynamic columns. Scalar props (string/number/
  // boolean) edit as text and are re-parsed on save; structured props (e.g. a
  // proposition's term) render read-only as JSON — they belong to term-aware
  // editors, not a grid cell.
  import { onMount, untrack } from 'svelte'
  import { TabulatorFull as Tabulator } from 'tabulator-tables'
  import type { CellComponent, ColumnComponent, ColumnDefinition } from 'tabulator-tables'
  import 'tabulator-tables/dist/css/tabulator_simple.min.css'
  import type { EntityJSON } from '@mumo/core'
  import { entityColorHex } from '@mumo/core'

  type Row = Record<string, unknown>

  const { entities, mentionCounts, focusEntityId, isPending, suggesting = false, onadd, onupdate, onremove, onclose }: {
    entities: EntityJSON[]
    mentionCounts: Map<string, number>
    focusEntityId?: string | null
    /** Whether an entity exists only as a suggestion awaiting review. */
    isPending?: (id: string) => boolean
    /** Track changes is on: edits here become suggestions. */
    suggesting?: boolean
    onadd:    (type: string, name: string) => EntityJSON
    onupdate: (id: string, patch: Partial<Omit<EntityJSON, 'id'>>) => void
    onremove: (id: string) => void
    onclose:  () => void
  } = $props()

  // Data helpers

  const isScalar = (v: unknown) => ['string', 'number', 'boolean'].includes(typeof v)
  const parseScalar = (s: string): unknown => {
    const t = s.trim()
    if (t === 'true') return true
    if (t === 'false') return false
    if (t !== '' && !Number.isNaN(Number(t))) return Number(t)
    return t
  }

  function toRow(e: EntityJSON): Row {
    const row: Row = {
      _id: e.id, name: e.name, type: e.type,
      color: e.color !== undefined ? '#' + e.color.toString(16).padStart(6, '0') : '',
      _mentions: mentionCounts.get(e.id) ?? 0,
    }
    for (const [k, v] of Object.entries(e.props ?? {}))
      row[`prop_${k}`] = isScalar(v) ? String(v) : JSON.stringify(v)
    return row
  }

  function rowToPatch(row: Row): Partial<Omit<EntityJSON, 'id'>> {
    const entity = entities.find(e => e.id === row['_id'])
    const props: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(row)) {
      if (!k.startsWith('prop_')) continue
      const key = k.slice(5)
      const prev = entity?.props?.[key]
      if (prev !== undefined && !isScalar(prev)) { props[key] = prev; continue }  // structured: keep as-is
      const s = String(v ?? '').trim()
      if (s !== '') props[key] = parseScalar(s)
    }
    const colorStr = String(row['color'] ?? '').trim().replace(/^#/, '')
    const color = /^[0-9a-fA-F]{6}$/.test(colorStr) ? parseInt(colorStr, 16) : undefined
    return {
      name: String(row['name'] ?? '').trim(),
      type: String(row['type'] ?? '').trim() || 'entity',
      props,
      ...(color !== undefined ? { color } : {}),
    }
  }

  // Column management (props as dynamic columns, like participant attrs)

  let propKeys = $state<string[]>(
    untrack(() => [...new Set(entities.flatMap(e => Object.keys(e.props ?? {})))])
  )

  function placeholderFormatter(text: string) {
    return (cell: CellComponent) => {
      const v = String(cell.getValue() ?? '').trim()
      if (v) return v
      const span = document.createElement('span')
      span.className = 'cell-placeholder'
      span.textContent = text
      return span
    }
  }

  function makePropCol(key: string): ColumnDefinition {
    return {
      title: key,
      field: `prop_${key}`,
      // structured values stay read-only; scalars edit inline
      editor: (cell, onRendered, success, cancel) => {
        const entity = entities.find(e => e.id === (cell.getRow().getData() as Row)['_id'])
        const prev = entity?.props?.[key]
        if (prev !== undefined && !isScalar(prev)) { cancel(undefined); return document.createElement('span') }
        const input = document.createElement('input')
        input.value = String(cell.getValue() ?? '')
        input.style.width = '100%'
        onRendered(() => input.focus())
        input.onblur = () => success(input.value)
        input.onkeydown = (e) => { if (e.key === 'Enter') success(input.value); if (e.key === 'Escape') cancel(undefined) }
        return input
      },
      formatter: placeholderFormatter('(no value)'),
      headerSort: false,
      headerClick: (_e: unknown, col: ColumnComponent) => col.getElement().querySelector('input')?.focus(),
    }
  }

  function buildColumns(): ColumnDefinition[] {
    const onCellEdited = (cell: CellComponent) => {
      const data = cell.getRow().getData() as Row
      onupdate(data['_id'] as string, rowToPatch(data))
    }
    return [
      {
        title: '', field: 'color', width: 46, headerSort: false, editor: 'input', cellEdited: onCellEdited,
        formatter: (cell: CellComponent) => {
          const row = cell.getRow().getData() as Row
          const entity = entities.find(e => e.id === row['_id'])
          const sw = document.createElement('span')
          sw.className = 'ent-swatch'
          sw.title = String(cell.getValue() || 'auto — click to set #rrggbb')
          sw.style.background = String(cell.getValue() || (entity ? entityColorHex(entity) : '#888'))
          return sw
        },
      },
      { title: 'Name', field: 'name', editor: 'input', headerSort: false, cssClass: 'col-required', cellEdited: onCellEdited },
      { title: 'Type', field: 'type', editor: 'input', headerSort: false, width: 110, cellEdited: onCellEdited },
      ...propKeys.map(k => ({ ...makePropCol(k), cellEdited: onCellEdited })),
      { title: 'Mentions', field: '_mentions', headerSort: false, width: 76, hozAlign: 'right' },
      {
        title: '', field: '_del', headerSort: false, width: 42, hozAlign: 'center', frozen: true,
        formatter: (cell: CellComponent) => {
          const btn = document.createElement('button')
          btn.className = 'tab-del-btn'
          btn.innerHTML = '<svg width="13" height="14" viewBox="0 0 13 14" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M1 3h11M4.5 3V2a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1M5.5 6.5v4M7.5 6.5v4M2 3l.7 8.1A1 1 0 0 0 3.7 12h5.6a1 1 0 0 0 1-.9L11 3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>'
          btn.onclick = async () => {
            const data = cell.getRow().getData() as Row
            const n = Number(data['_mentions'] ?? 0)
            if (n > 0 && !await askConfirm(`Delete entity “${String(data['name'])}” and unlink its ${n} mention${n === 1 ? '' : 's'}?`, { confirmLabel: 'Delete', danger: true })) return
            cell.getRow().delete()
            onremove(data['_id'] as string)
          }
          return btn
        },
      },
    ]
  }

  // Tabulator init

  let tableEl: HTMLDivElement | null = $state(null)
  let tab: InstanceType<typeof Tabulator> | null = null

  function scrollToAndFlash(id: string) {
    tab?.scrollToRow(id, 'center', true)
      .then(() => {
        const el = tab?.getRow(id)?.getElement()
        if (!el) return
        el.classList.add('row-flash')
        setTimeout(() => el.classList.remove('row-flash'), 1200)
      })
      .catch(() => {})  // row no longer exists — nothing to focus
  }

  onMount(() => {
    if (!tableEl) return
    tab = new Tabulator(tableEl, {
      index: '_id',
      data: entities.map(toRow),
      columns: buildColumns(),
      layout: 'fitColumns',
      maxHeight: '40vh',
      headerSort: false,
      rowFormatter: (row) => {
        row.getElement().classList.toggle('tabulator-row-even', (row.getPosition() as number) % 2 === 0)
        row.getElement().classList.toggle('ent-pending', isPending?.(String((row.getData() as Row)['_id'])) ?? false)
      },
    })
    if (focusEntityId) tab.on('tableBuilt', () => scrollToAndFlash(focusEntityId))
    return () => { tab?.destroy(); tab = null }
  })

  // Prop columns add/remove

  let showPropInput = $state(false)
  let newPropKey    = $state('')

  function confirmAddProp() {
    const key = newPropKey.trim()
    if (!key || propKeys.includes(key)) return
    const onCellEdited = (cell: CellComponent) => {
      const data = cell.getRow().getData() as Row
      onupdate(data['_id'] as string, rowToPatch(data))
    }
    tab?.addColumn({ ...makePropCol(key), cellEdited: onCellEdited }, true, '_mentions')
    propKeys = [...propKeys, key]
    newPropKey = ''
    showPropInput = false
  }

  function deletePropColumn(key: string) {
    tab?.deleteColumn(`prop_${key}`)
    propKeys = propKeys.filter(k => k !== key)
    for (const e of entities) {
      if (e.props && key in e.props) {
        const next = { ...e.props }
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        delete next[key]
        onupdate(e.id, { props: next })
      }
    }
  }

  // Add entity

  let showAddForm = $state(false)
  let addName = $state('')
  let addType = $state('entity')

  function confirmAdd() {
    const name = addName.trim()
    if (!name) return
    const ent = onadd(addType.trim() || 'entity', name)
    tab?.addRow(toRow(ent))
    addName = ''
    showAddForm = false
  }
</script>

<button class="dlg-backdrop" onclick={onclose} oncontextmenu={(e) => e.preventDefault()} aria-label="Close dialog"></button>
<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlg-title" tabindex="-1" oncontextmenu={(e) => e.preventDefault()}>
  <div class="dlg-header">
    <h3 id="dlg-title">Entities</h3>
    <button class="close-btn" onclick={onclose} aria-label="Close">✕</button>
  </div>

  <div class="dlg-body">
    <div class="table-wrap">
      <div class="table-border" bind:this={tableEl}></div>
    </div>

    {#if suggesting}
      <p class="pending-note">Track changes is on: edits here are suggestions. Entities marked with a green edge are not in the document until accepted.</p>
    {/if}

    <div class="attr-bar">
      <span class="attr-bar-label">Property columns</span>
      {#each propKeys as key (key)}
        <span class="attr-chip">
          {key}
          <button class="icon-btn danger" onclick={() => deletePropColumn(key)} title="Remove property from all entities">×</button>
        </span>
      {/each}
      {#if showPropInput}
        <input
          class="attr-key-input"
          bind:value={newPropKey}
          placeholder="Property name"
          onkeydown={(e) => { if (e.key === 'Enter') confirmAddProp(); if (e.key === 'Escape') { showPropInput = false; newPropKey = '' } }}
        />
        <button onclick={confirmAddProp} disabled={!newPropKey.trim()}>Add</button>
        <button onclick={() => { showPropInput = false; newPropKey = '' }}>Cancel</button>
      {:else}
        <button class="add-btn" onclick={() => showPropInput = true}>+ Add property</button>
      {/if}
    </div>

    {#if showAddForm}
      <div class="add-form-panel">
        <h4 class="add-form-title">Add entity</h4>
        <label class="field-label">
          Name <span class="req">*</span>
          <!-- svelte-ignore a11y_autofocus -->
          <input class="field-input" bind:value={addName} placeholder="e.g. button-7" autofocus
            onkeydown={(e) => { if (e.key === 'Enter') confirmAdd() }} />
        </label>
        <label class="field-label">
          Type
          <input class="field-input" bind:value={addType} placeholder="e.g. button" />
        </label>
        <div class="add-form-actions">
          <button onclick={() => showAddForm = false}>Cancel</button>
          <button class="primary" onclick={confirmAdd} disabled={!addName.trim()}>Add</button>
        </div>
      </div>
    {:else}
      <button class="add-btn" onclick={() => showAddForm = true}>+ Add entity</button>
    {/if}
  </div>
</div>

<style>
  :global(.ent-swatch) {
    display: inline-block; width: 14px; height: 14px; vertical-align: middle;
    border: 1px solid var(--color-border);
  }
  :global(.ent-pending) { box-shadow: inset 3px 0 0 var(--color-success); }
  :global(.ent-pending .col-required) { font-style: italic; }
  .pending-note { margin: 6px 0 0; font-size: var(--font-xs); color: var(--color-text-muted); }
  :global(.row-flash) { animation: ent-row-flash 1.2s ease; }
  @keyframes ent-row-flash {
    0% { background-color: var(--color-primary-light); }
    100% { background-color: transparent; }
  }
</style>
