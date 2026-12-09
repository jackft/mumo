<script lang="ts">
  // Entities tab: for each entity, everything the document says about it in
  // time order — where it was SAID, where it is SHOWN on an artifact, the
  // EVENTS it took part in, and the PROPOSITIONS written about it. A derived
  // reading (entities/appearances.ts); editing entities stays in the
  // Entities dialog ("manage…").
  import type { ID } from '@mumo/core'
  import type { EntityAppearance, EntityView } from '../index.js'
  import { entityColorHex } from '@mumo/core'
  import { formatLogicTime } from '../index.js'

  const { views, playhead = 0, onNavigateAnnotation, onManage }: {
    views: EntityView[]
    playhead?: number
    onNavigateAnnotation: (id: ID, atSeconds?: number) => void
    onManage: (entityId: ID | null) => void
  } = $props()

  let query = $state('')
  let openIds = $state<Record<string, boolean>>({})

  const groups = $derived.by(() => {
    const needle = query.trim().toLowerCase()
    const byType = new Map<string, EntityView[]>()
    for (const view of views) {
      if (needle && !view.entity.name.toLowerCase().includes(needle) && !view.entity.type.toLowerCase().includes(needle)) continue
      const list = byType.get(view.entity.type)
      if (list) list.push(view)
      else byType.set(view.entity.type, [view])
    }
    return [...byType].sort(([left], [right]) => left.localeCompare(right))
  })

  const KIND_LABEL = { said: 'said', shown: 'shown', event: 'event', proposition: 'in', evidence: 'cited' } as const

  const propsText = (view: EntityView): string =>
    Object.entries(view.entity.props ?? {})
      .filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value))
      .map(([key, value]) => `${key} ${String(value)}`).join(' · ')

  /** A run of the same event by the same participant (press 7, press 7, …)
   *  reads as one row with a count; everything else is a row of its own. */
  interface Row { first: EntityAppearance; lastAtSeconds: number | null; count: number }
  const rowsOf = (view: EntityView): Row[] => {
    const rows: Row[] = []
    for (const appearance of view.appearances) {
      const previous = rows.at(-1)
      if (previous && appearance.kind === 'event' && previous.first.kind === 'event'
        && previous.first.text === appearance.text && previous.first.who === appearance.who) {
        previous.count++
        previous.lastAtSeconds = appearance.atSeconds
      } else rows.push({ first: appearance, lastAtSeconds: appearance.atSeconds, count: 1 })
    }
    return rows
  }

  /** The row in force at the playhead: the latest timed one starting at or before it. */
  const currentId = (rows: Row[]): ID | null =>
    rows.filter(row => row.first.atSeconds !== null && row.first.atSeconds <= playhead).at(-1)?.first.id ?? null
</script>

<div class="entities-panel">
  <div class="ep-toolbar">
    <input bind:value={query} placeholder="Filter entities…" aria-label="Filter entities" />
    <button class="ep-manage" title="Add, rename, recolour and delete entities" onclick={() => onManage(null)}>manage…</button>
  </div>

  {#each groups as [type, group] (type)}
    <h4 class="ep-type">{type}</h4>
    {#each group as view (view.entity.id)}
      {@const open = openIds[view.entity.id] ?? false}
      {@const rows = open ? rowsOf(view) : []}
      {@const current = currentId(rows)}
      <div class="ep-entity" class:open>
        <button class="ep-head" aria-expanded={open} onclick={() => { openIds[view.entity.id] = !open }}>
          <span class="ep-swatch" style="background:{entityColorHex(view.entity)}"></span>
          <span class="ep-name">{view.entity.name}</span>
          <span class="ep-props">{propsText(view)}</span>
          <span class="ep-count">{view.appearances.length}</span>
        </button>
        {#if open}
          {#if view.appearances.length === 0}
            <p class="ep-none">Nothing refers to this entity yet. Select transcript text or an artifact highlight and link it.</p>
          {:else}
            <table class="ep-rows">
              <tbody>
                {#each rows as row (row.first.id)}
                  {@const appearance = row.first}
                  <tr class:current={appearance.id === current}>
                    <td class="t">
                      {#if appearance.atSeconds !== null}
                        <button class="log-time" title="Go to this" onclick={() => onNavigateAnnotation(appearance.annotationId, appearance.atSeconds ?? undefined)}>{formatLogicTime(appearance.atSeconds)}</button>
                      {:else}
                        <button class="log-time untimed" title="Go to this" onclick={() => onNavigateAnnotation(appearance.annotationId)}>—</button>
                      {/if}
                    </td>
                    <td class="who">{appearance.who ?? ''}</td>
                    <td class="kind">{KIND_LABEL[appearance.kind]}</td>
                    <td class="text" title={appearance.kind === 'event' && appearance.detail ? `as ${appearance.detail}` : ''}>
                      {#if appearance.kind === 'said' || appearance.kind === 'shown'}“{appearance.text}”{:else}{appearance.text}{/if}
                      {#if row.count > 1}<span class="detail">×{row.count}{row.lastAtSeconds !== null ? ` until ${formatLogicTime(row.lastAtSeconds)}` : ''}</span>{/if}
                      {#if appearance.detail && appearance.kind !== 'event'}<span class="detail">{appearance.detail}</span>{/if}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          {/if}
          <button class="ep-edit" onclick={() => onManage(view.entity.id)}>edit…</button>
        {/if}
      </div>
    {/each}
  {:else}
    <p class="ep-none">{views.length === 0 ? 'No entities yet. Select transcript text and choose Link Entity… (Alt+E).' : 'No entity matches.'}</p>
  {/each}
</div>

<style>
  .entities-panel { box-sizing: border-box; padding: 8px 10px; font-size: var(--font-sm); height: 100%; overflow: auto; }
  .ep-toolbar { display: flex; gap: 6px; align-items: center; margin-bottom: 6px; }
  .ep-toolbar input { flex: 1; min-width: 0; font: inherit; font-size: var(--font-sm); padding: 0.1rem 0.35rem; }
  .ep-manage, .ep-edit {
    flex: none; border: none; background: none; padding: 0; cursor: pointer;
    font: inherit; font-size: var(--font-xs); color: var(--color-text-muted);
  }
  .ep-manage:hover, .ep-edit:hover { color: var(--color-primary); text-decoration: underline; }
  .ep-type {
    margin: 10px 0 2px; font-size: var(--font-2xs); font-weight: 600; text-transform: uppercase;
    letter-spacing: .04em; color: var(--color-text-muted);
  }
  .ep-entity { border-bottom: 1px solid var(--color-border); }
  .ep-head {
    display: flex; align-items: baseline; gap: 6px; width: 100%;
    border: none; background: none; padding: 3px 2px; cursor: pointer; font: inherit; text-align: left;
  }
  .ep-head:hover { background: var(--color-bg-2); }
  .ep-swatch { flex: none; width: 8px; height: 8px; border-radius: 2px; align-self: center; }
  .ep-name { flex: none; font-weight: 600; color: var(--color-text-1); }
  .ep-props { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--font-xs); color: var(--color-text-muted); }
  .ep-count { flex: none; font-size: var(--font-xs); font-variant-numeric: tabular-nums; color: var(--color-text-muted); }
  .ep-rows { width: 100%; border-collapse: collapse; margin: 2px 0 4px; font-size: var(--font-sm); }
  .ep-rows td { padding: 1px 6px 1px 2px; vertical-align: baseline; }
  .ep-rows td.t { width: 1%; white-space: nowrap; }
  .ep-rows td.who { width: 1%; white-space: nowrap; color: var(--color-text-2); }
  .ep-rows td.kind { width: 1%; white-space: nowrap; color: var(--color-text-muted); }
  .ep-rows td.text { color: var(--color-text-1); }
  .ep-rows .detail { margin-left: 6px; font-size: var(--font-2xs); color: var(--color-text-muted); }
  /* The appearance in force at the playhead — the timeline's selection yellow. */
  .ep-rows tr.current td { background: #FFD40055; }
  .log-time {
    background: none; border: none; padding: 0; cursor: pointer;
    font-family: var(--font-logic); font-size: inherit;
    font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: 0.03em;
    color: var(--color-text-2); white-space: nowrap;
  }
  .log-time:hover { color: var(--color-primary); text-decoration: underline; }
  .log-time.untimed { font-weight: 400; color: var(--color-text-muted); }
  .ep-edit { margin: 0 0 6px 2px; }
  .ep-none { color: var(--color-text-muted); font-size: var(--font-sm); margin: 4px 2px; }
</style>
