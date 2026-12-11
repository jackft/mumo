<script lang="ts">
  import { getSession } from '../session.svelte.js'
  // What entities show outside the panels: the popup that links a selection
  // to an entity, the Entities and Event dialogs, and the card shown when
  // hovering a mention.
  import { pendingEntityAdd, writeEntityAdd, writeEntityUpdate } from '@mumo/core'
  import EntityInlinePicker from '../dialogs/EntityInlinePicker.svelte'
  import EventArgsDlg from '../dialogs/EventArgsDlg.svelte'
  import EntitiesDlg from '../dialogs/EntitiesDlg.svelte'
  import type { createEntityTools } from './entityTools.svelte.js'

  const { entityTools }: {
    entityTools: ReturnType<typeof createEntityTools>
  } = $props()
  const session = getSession()
  const { store } = session
  const suggestMode = $derived(session.suggestMode)
</script>

{#if entityTools.linkPopup}
  <button class="dlg-backdrop entity-link-backdrop" onclick={() => entityTools.linkPopup = null} aria-label="Close"></button>
  <div
    class="entity-link-popup placement-{entityTools.linkPopup.placement}"
    role="group"
    style="left:{entityTools.linkPopup.x}px; top:{entityTools.linkPopup.y}px"
  >
    <EntityInlinePicker
      entities={entityTools.entities}
      value={null}
      placeholder="Link to entity…"
      onpick={(id) => entityTools.linkRangeToEntity(id)}
      oncreate={(type, name) => entityTools.createEntityAndLink(type, name)}
      onclear={() => entityTools.linkPopup = null}
    />
  </div>
{/if}

{#if entityTools.eventArgsDlgOpen}
  <EventArgsDlg
    predicateName={entityTools.eventArgsPredicate}
    slots={entityTools.eventArgsSlots}
    current={entityTools.eventArgsCurrent}
    values={entityTools.eventValues}
    valueSlots={entityTools.eventValueSlots}
    onsetvalue={entityTools.setEventValue}
    entities={suggestMode ? entityTools.withSuggestions : entityTools.entities}
    onset={(role, entityId) => entityTools.setEventArg(role, entityId)}
    oncreate={(type, name, role) => entityTools.createEntityAndSetEventArg(type, name, role)}
    onclose={entityTools.closeEventArgs}
  />
{/if}

{#if entityTools.dialogOpen}
  <EntitiesDlg
    entities={suggestMode ? entityTools.withSuggestions : entityTools.entities}
    mentionCounts={entityTools.mentionCounts}
    focusEntityId={entityTools.dialogFocusId}
    suggesting={suggestMode}
    isPending={(id) => pendingEntityAdd(store, id) !== undefined}
    onadd={(type, name) => writeEntityAdd(store, { suggest: suggestMode }, type, name)}
    onupdate={(id, patch) => { writeEntityUpdate(store, { suggest: suggestMode }, id, patch) }}
    onremove={entityTools.removeEntitySafely}
    onclose={() => { entityTools.dialogOpen = false; entityTools.dialogFocusId = null }}
  />
{/if}

{#if entityTools.mentionHover}
  <div
    class="mention-hover placement-{entityTools.mentionHover.placement}"
    role="group"
    style="left:{entityTools.mentionHover.x}px; top:{entityTools.mentionHover.y}px"
    onmouseenter={entityTools.cancelMentionHoverClose}
    onmouseleave={entityTools.scheduleMentionHoverClose}
  >
    <button class="mh-open" onclick={() => entityTools.openEntityFromMention(entityTools.mentionHover!.entity)}>
      <span class="mh-type">{entityTools.mentionHover.entity.type}</span>
      <b>{entityTools.mentionHover.entity.name}</b>
    </button>
    <span class="mh-count">{entityTools.mentionHover.count} mention{entityTools.mentionHover.count === 1 ? '' : 's'}</span>
    {#if Object.keys(entityTools.mentionHover.entity.props).length}
      <code class="mh-props">{JSON.stringify(entityTools.mentionHover.entity.props)}</code>
    {/if}
  </div>
{/if}

<style>
  /* ── Mention hover card ── */
  .mention-hover {
    position: fixed; z-index: 1000;
    display: flex; flex-direction: column; gap: 1px; max-width: 260px;
    background: var(--color-bg-0);
    border: 1px solid var(--color-border);
    box-shadow: var(--shadow-menu-sm);
    padding: 4px 8px; font-size: var(--font-xs);
    transform: translateX(-50%);
  }
  .mention-hover.placement-above { transform: translateX(-50%) translateY(-100%); }
  .mention-hover .mh-open {
    all: unset; cursor: pointer; display: flex; flex-direction: column; gap: 1px; box-sizing: border-box; width: 100%;
  }
  .mention-hover .mh-open:hover .mh-type,
  .mention-hover .mh-open:hover b { color: var(--color-primary); }
  .mention-hover .mh-type { font-size: var(--font-2xs); font-weight: 700; text-transform: uppercase; letter-spacing: .07em; color: var(--color-text-muted); }
  .mention-hover .mh-count { color: var(--color-text-muted); font-size: var(--font-2xs); }
  .mention-hover .mh-props { font-size: var(--font-2xs); color: var(--color-text-muted); word-break: break-all; }
  /* ── Entity-link popup (Alt+E / "Link Entity…") — anchored to the selection, same
     above/below flip as the mention hover card, not a modal. ── */
  .entity-link-backdrop {
    position: fixed; inset: 0; z-index: 999; background: transparent; border: none; padding: 0; cursor: default;
  }
  .entity-link-popup {
    position: fixed; z-index: 1000; min-width: 220px;
    background: var(--color-bg-0);
    border: 1px solid var(--color-border);
    box-shadow: var(--shadow-menu-sm);
    padding: 6px 8px;
    transform: translateX(-50%);
  }
  .entity-link-popup.placement-above { transform: translateX(-50%) translateY(-100%); }
</style>
