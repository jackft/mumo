<script lang="ts">
  import NestedPattern from './NestedPattern.svelte'
  import type { AnnotationStore, PatternSchema, Pattern, SlotInstance, ControlledVocabulary, ParticipantJSON } from '@mumo/core'
  import type { ID } from '@mumo/core'
  import type { SlotFillMode } from '../patternTypes.js'

  const {
    store,
    patternSchemas,
    patterns,
    vocabs,
    participants,
    patternId,
    depth = 1,
    visited = [],
    slotFillMode,
    suggestMode = false,
    annDisplayText,
    patternLabelFor,
    instStartTime,
    onSelectPattern,
    onRequestSlotFill,
    onCancelSlotFill,
    onCreateNestedPattern,
  }: {
    store: AnnotationStore
    patternSchemas: PatternSchema[]
    patterns: Pattern[]
    vocabs: ControlledVocabulary[]
    participants: ParticipantJSON[]
    patternId: ID
    depth?: number
    visited?: ID[]
    slotFillMode: SlotFillMode | null
    suggestMode?: boolean
    annDisplayText: (annotationId: ID) => string
    patternLabelFor: (p: Pattern) => string
    instStartTime: (inst: SlotInstance) => number
    onSelectPattern?: (id: ID | null) => void
    onRequestSlotFill: (patternId: ID, slotSchemaId: ID, anchorKind: 'textlet' | 'utterance' | 'tier' | 'pattern' | 'any', tierId?: ID) => void
    onCancelSlotFill: () => void
    onCreateNestedPattern?: (schemaId: ID) => void
  } = $props()

  const pattern = $derived(patterns.find(p => p.id === patternId) ?? null)
  const schema  = $derived(pattern ? (patternSchemas.find(s => s.id === pattern.schemaId) ?? null) : null)

  function instances(slotSchemaId: ID): SlotInstance[] {
    return (pattern?.slots.filter(s => s.schemaSlotId === slotSchemaId) ?? [])
      .sort((a, b) => instStartTime(a) - instStartTime(b))
  }

  function refIdOf(inst: SlotInstance): ID | null {
    return (store.getAnnotation(inst.annotationId)?.features.patternId as ID | undefined) ?? null
  }

  function isFilling(slotSchemaId: ID): boolean {
    return slotFillMode?.patternId === patternId && slotFillMode?.slotSchemaId === slotSchemaId
  }

  function removeInstance(instanceId: ID) {
    if (!pattern || suggestMode) return
    store.updatePattern(pattern.id, { slots: pattern.slots.filter(s => s.id !== instanceId) })
  }

  function metricValue(inst: SlotInstance, metricSchemaId: ID): string | boolean | number | null {
    return inst.metrics.find(m => m.schemaId === metricSchemaId)?.value ?? null
  }

  function setMetric(instanceId: ID, metricSchemaId: ID, value: string | boolean | null) {
    if (!pattern || suggestMode) return
    const newSlots = pattern.slots.map(s => {
      if (s.id !== instanceId) return s
      return {
        ...s,
        metrics: [
          ...s.metrics.filter(m => m.schemaId !== metricSchemaId),
          ...(value !== null ? [{ schemaId: metricSchemaId, value }] : []),
        ],
      }
    })
    store.updatePattern(pattern.id, { slots: newSlots })
  }

  let collapsed = $state<Set<ID>>(new Set())
  function toggle(id: ID) {
    const next = new Set(collapsed)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    collapsed = next
  }

  const cycle = $derived(visited.includes(patternId))
</script>

{#snippet metricInputs(slotSchema: PatternSchema['slots'][number], inst: SlotInstance)}
  {#if slotSchema.metrics.length > 0}
    <div class="metrics">
      {#each slotSchema.metrics as metricSchema (metricSchema.id)}
        <div class="metric-row">
          <span class="metric-label">{metricSchema.name}</span>
          {#if metricSchema.type === 'boolean'}
            <input type="checkbox"
              checked={metricValue(inst, metricSchema.id) === true}
              onchange={(e) => setMetric(inst.id, metricSchema.id, (e.currentTarget as HTMLInputElement).checked)}
            />
          {:else if metricSchema.type === 'categorical' && metricSchema.vocabularyId}
            {@const vocab = vocabs.find(v => v.id === metricSchema.vocabularyId)}
            <select
              value={metricValue(inst, metricSchema.id) as string ?? ''}
              onchange={(e) => setMetric(inst.id, metricSchema.id, (e.currentTarget as HTMLSelectElement).value || null)}
            >
              <option value="">—</option>
              {#each vocab?.entries ?? [] as entry (entry.id)}
                <option value={entry.value}>{entry.value}{entry.description ? ` — ${entry.description}` : ''}</option>
              {/each}
            </select>
          {:else if metricSchema.type === 'participant'}
            <select
              value={metricValue(inst, metricSchema.id) as string ?? ''}
              onchange={(e) => setMetric(inst.id, metricSchema.id, (e.currentTarget as HTMLSelectElement).value || null)}
            >
              <option value="">—</option>
              {#each participants as p (p.id)}
                <option value={p.id}>{p.label}</option>
              {/each}
            </select>
          {:else}
            <input type="text"
              value={metricValue(inst, metricSchema.id) as string ?? ''}
              oninput={(e) => setMetric(inst.id, metricSchema.id, (e.currentTarget as HTMLInputElement).value || null)}
            />
          {/if}
        </div>
      {/each}
    </div>
  {/if}
{/snippet}

{#if pattern && schema && !cycle && depth <= 8}
  <div class="nested-pattern">
    {#each schema.slots as slotSchema (slotSchema.id)}
      {@const insts = instances(slotSchema.id)}
      {@const filling = isFilling(slotSchema.id)}
      <div class="slot-block" class:filling>
        <div class="slot-header">
          <div class="slot-btns">
            {#if filling}
              <button class="slot-btn active" onclick={() => onCancelSlotFill()}>cancel</button>
              {#if (slotSchema.anchorKind === 'pattern' || slotSchema.anchorKind === 'any') && onCreateNestedPattern && !suggestMode}
                <button class="slot-btn" onclick={() => onCreateNestedPattern(schema.id)}>new {schema.name} here</button>
              {/if}
            {:else if slotSchema.variadic}
              <button class="slot-btn" onclick={() => onRequestSlotFill(pattern.id, slotSchema.id, slotSchema.anchorKind, slotSchema.tierId)}>+ add</button>
            {:else}
              <button class="slot-btn" onclick={() => onRequestSlotFill(pattern.id, slotSchema.id, slotSchema.anchorKind, slotSchema.tierId)}>fill</button>
              {#if insts.length > 0}
                <button class="slot-btn" onclick={() => removeInstance(insts[0]!.id)}>unfill</button>
              {/if}
            {/if}
          </div>
          <span class="slot-label">{slotSchema.label ?? slotSchema.name}</span>
          <span class="slot-kind">{slotSchema.anchorKind}</span>
        </div>
        {#if insts.length === 0}
          <div class="slot-empty">{slotSchema.required ? '— required —' : '— empty —'}</div>
        {:else}
          {#each insts as inst (inst.id)}
            {@const refId = refIdOf(inst)}
            {@const ref = refId ? (patterns.find(p => p.id === refId) ?? null) : null}
            {#if ref}
              <div class="value-row">
                <button class="caret-btn" onclick={() => toggle(ref.id)}>{collapsed.has(ref.id) ? '▸' : '▾'}</button>
                <span class="slot-text ref">⧉ {patternLabelFor(ref)}</span>
                <button class="goto-btn" title="Select" onclick={() => onSelectPattern?.(ref.id)}>→</button>
                <button class="icon-btn danger" onclick={() => removeInstance(inst.id)} title="Remove">×</button>
              </div>
              {@render metricInputs(slotSchema, inst)}
              {#if !collapsed.has(ref.id)}
                <NestedPattern
                  {store} {patternSchemas} {patterns} {vocabs} {participants}
                  patternId={ref.id}
                  depth={depth + 1}
                  visited={[...visited, patternId]}
                  {slotFillMode} {suggestMode}
                  {annDisplayText} {patternLabelFor} {instStartTime}
                  {onRequestSlotFill} {onCancelSlotFill}
                  {...(onSelectPattern ? { onSelectPattern } : {})}
                  {...(onCreateNestedPattern ? { onCreateNestedPattern } : {})}
                />
              {/if}
            {:else}
              <div class="value-row">
                <span class="slot-text">{annDisplayText(inst.annotationId)}</span>
                <button class="icon-btn danger" onclick={() => removeInstance(inst.id)} title="Remove">×</button>
              </div>
              {@render metricInputs(slotSchema, inst)}
            {/if}
          {/each}
        {/if}
      </div>
    {/each}
  </div>
{/if}

<style>
  .nested-pattern {
    margin-left: 0.55rem;
    border-left: 2px solid var(--color-bg-5, #ddd);
    padding-left: 0.45rem;
    margin-bottom: 0.2rem;
  }

  .slot-block { padding: 0.1rem 0; }
  .slot-block.filling { background: var(--color-bg-2, #f5f5f5); }

  .slot-header {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 1.3rem;
  }
  .slot-label { font-weight: 500; font-size: 0.76rem; }
  .slot-kind  { font-size: 0.68rem; color: var(--color-text-faint, #aaa); }

  .slot-btns { display: flex; gap: 0.2rem; }
  .slot-btn {
    font-size: 0.68rem;
    padding: 0 0.35rem;
    border: 1px solid var(--color-bg-5, #ddd);
    border-radius: 3px;
    background: var(--color-bg-2, #f5f5f5);
    color: var(--color-text-2, #555);
    cursor: pointer;
  }
  .slot-btn:hover { background: var(--color-bg-4, #e8e8e8); }
  .slot-btn.active { border-color: var(--color-primary); color: var(--color-primary); }

  .slot-empty { font-size: 0.74rem; color: var(--color-text-faint, #aaa); padding: 0.05rem 0 0.05rem 0.2rem; }

  .value-row {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    font-size: 0.78rem;
    min-height: 1.25rem;
    padding-left: 0.2rem;
  }
  .value-row .slot-text {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .slot-text.ref { font-style: italic; }

  .caret-btn, .goto-btn, .icon-btn {
    border: none;
    background: none;
    padding: 0 0.15rem;
    font-size: 0.72rem;
    color: var(--color-text-muted, #888);
    cursor: pointer;
    flex-shrink: 0;
  }
  .icon-btn.danger:hover { color: var(--color-danger, #c33); }

  .metrics { padding: 0 0 0.15rem 1.1rem; display: flex; flex-wrap: wrap; gap: 0.1rem 0.6rem; }
  .metric-row { display: flex; align-items: center; gap: 0.3rem; }
  .metric-row .metric-label { font-size: 0.68rem; color: var(--color-text-muted, #888); }
  .metric-row select, .metric-row input[type="text"] { font-size: 0.72rem; max-width: 9rem; }
</style>
