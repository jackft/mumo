<script lang="ts">
  import type { AnnotationStore, PatternSchema, Pattern, ControlledVocabulary, Annotation, TokenStore, ParticipantJSON, Bookmark } from '@mumo/core'
  import type { ID } from '@mumo/core'
  import type { SlotFillMode } from '../patternTypes.js'
  import type { PMNode } from '@mumo/core'
  import PatternsPanel from './PatternsPanel.svelte'
  import TextletsPanel from './TextletsPanel.svelte'
  import TablePanel from './TablePanel.svelte'
  import SuggestionsPanel from './SuggestionsPanel.svelte'
  import BookmarksPanel from './BookmarksPanel.svelte'
  import StatePanel from './StatePanel.svelte'
  import LogicPanel from '../logic/LogicPanel.svelte'
  import type { PluginHost } from '@mumo/plugin-host'
  import type { LogicRow, LogicRelationTarget } from '../logic/types.js'
  import type { ComputationTime, EpistemicStatus, ExpressionGraph, SymbolicProvenanceRelation } from '@mumo/symbolic'

  const {
    store,
    tokenStore,
    patternSchemas,
    patterns,
    vocabs,
    participants = [],
    annotations,
    doc,
    slotFillMode,
    selectedPatternId = null,
    bookmarks = [],
    playhead = 0,
    tlSelection = null,
    myAuthorId = 'Anonymous',
    onSelectPattern,
    onRequestSlotFill,
    onCancelSlotFill,
    onFillWithPattern,
    onCreateNestedPattern,
    onPromoteToSubsequence,
    lastFilledInstanceId = null,
    onDeleteTextlet,
    onHoverTextletMark,
    onScrollToTextletMark,
    onHoverSlot,
    onHoverPattern,
    onSeek,
    onCreateBookmark,
    onUpdateBookmark,
    onDeleteBookmark,
    onAddToCollection,
    activeCollectionName = null,
    editorMode = 'annotate',
    suggestMode = false,
    pluginHost = null,
    logicRows = [],
    logicGraph = { nodes: [], edges: [] },
    logicRelationTargets = [],
    autoFocusCellId = null,
    pendingGroundAnnId = null,
    onCommitCell,
    onAddCell,
    onGroundCell,
    onCancelGround,
    onDeleteCell,
    onScrollToGrounding,
    onAcceptCellAttribution,
    onSetCellEpistemicStatus,
    onAddCellRelation,
    onAddAvailabilityEdge,
    onRemoveCellRelation,
    onGroundCellInArtifact,
    onSetCellComputationTime,
    onNavigateAnnotation,
  }: {
    store: AnnotationStore
    tokenStore: TokenStore
    patternSchemas: PatternSchema[]
    patterns: Pattern[]
    vocabs: ControlledVocabulary[]
    participants?: ParticipantJSON[]
    annotations: Annotation[]
    doc: PMNode
    slotFillMode: SlotFillMode | null
    selectedPatternId?: ID | null
    bookmarks?: Bookmark[]
    playhead?: number
    tlSelection?: { start: number; end: number } | null
    myAuthorId?: string
    onSelectPattern?: (id: ID | null) => void
    onRequestSlotFill: (patternId: ID, slotSchemaId: ID, anchorKind: 'textlet' | 'utterance' | 'tier' | 'pattern' | 'any', tierId?: ID) => void
    onCancelSlotFill: () => void
    onFillWithPattern?: (patternId: ID) => void
    onCreateNestedPattern?: (schemaId: ID) => void
    onPromoteToSubsequence?: (patternId: ID, instanceIds: ID[], targetSlotId: ID) => void
    lastFilledInstanceId?: ID | null
    onDeleteTextlet: (annId: string, markId: string) => void
    onHoverTextletMark: (markId: string | null) => void
    onScrollToTextletMark?: (markId: string) => void
    onHoverSlot?: (slotSchemaId: ID | null) => void
    onHoverPattern?: (patternId: ID | null) => void
    editorMode?: 'edit' | 'annotate'
    onSeek?: (time: number) => void
    onCreateBookmark?: (start: number, end: number, label: string, note?: string, code?: string) => void
    onUpdateBookmark?: (id: ID, patch: { label?: string; startSeconds?: number; endSeconds?: number; note?: string | undefined; code?: string | undefined }) => void
    onDeleteBookmark?: (id: ID) => void
    onAddToCollection?: (bm: Bookmark) => void
    activeCollectionName?: string | null
    suggestMode?: boolean
    pluginHost?: PluginHost | null
    logicRows?: LogicRow[]
    logicGraph?: ExpressionGraph
    logicRelationTargets?: LogicRelationTarget[]
    autoFocusCellId?: ID | null
    pendingGroundAnnId?: ID | null
    onCommitCell: (id: ID, source: string) => string | null
    onAddCell: () => void
    onGroundCell: (id: ID) => void
    onCancelGround: () => void
    onDeleteCell: (id: ID) => void
    onScrollToGrounding: (markId: string, atSeconds: number) => void
    onAcceptCellAttribution: (id: ID, type: 'performed-by' | 'expressed-by', targetId: ID) => void
    onSetCellEpistemicStatus: (id: ID, status: EpistemicStatus) => void
    onAddCellRelation: (source: ID, type: SymbolicProvenanceRelation, target: ID) => void
    onAddAvailabilityEdge: (source: ID, type: 'transmits-to' | 'available-to', target: ID) => void
    onRemoveCellRelation: (relationId: ID) => void
    onGroundCellInArtifact: (id: ID, type: 'supported-by' | 'challenged-by') => void
    onSetCellComputationTime: (id: ID, time: ComputationTime | null) => void
    onNavigateAnnotation: (id: ID, atSeconds?: number) => void
  } = $props()

  type Tab = 'patterns' | 'textlets' | 'table' | 'suggestions' | 'bookmarks' | 'state' | 'logic'
  let activeTab = $state<Tab>('patterns')

  // A brand-new, not-yet-authored cell ("Add representation…" from the
  // transcript) always wins focus — jump to the logic tab so its editor is
  // immediately visible, same as the old inline-chip flow used to open
  // straight into edit mode.
  $effect(() => {
    if (autoFocusCellId || pendingGroundAnnId) activeTab = 'logic'
  })

  // The 'state' tab appears only when a plugin contributes a panel or diagnostics.
  let hasPluginState = $state(false)
  $effect(() => {
    if (!pluginHost) { hasPluginState = false; return }
    const update = () => {
      hasPluginState = pluginHost.panels().length > 0 || pluginHost.allDiagnostics().length > 0
    }
    update()
    const unsub = pluginHost.onSurfacesChanged(update)
    return unsub
  })

  let suggestionCount = $state(0)
  $effect(() => {
    const update = () => {
      suggestionCount = store.allSuggestions().length
      if (suggestionCount === 0 && activeTab === 'suggestions') activeTab = 'patterns'
    }
    update()
    store.on('suggestions:changed', update)
    return () => store.off('suggestions:changed', update)
  })

  const tabs = $derived<Tab[]>([
    'patterns', 'textlets', 'table', 'bookmarks', 'logic',
    ...(suggestionCount > 0 ? ['suggestions' as const] : []),
    ...(hasPluginState ? ['state' as const] : []),
  ])
</script>

<div class="panel">
  <div class="tab-bar">
    {#each tabs as tab (tab)}
      <button class="tab" class:active={activeTab === tab} onclick={() => activeTab = tab}>{tab}</button>
    {/each}
  </div>

  <div class="panel-content" class:logic-active={activeTab === 'logic'}>
    {#if activeTab === 'patterns'}
      <PatternsPanel
        {store} {tokenStore} {patternSchemas} {patterns} {vocabs} {participants} {doc} {slotFillMode}
        {selectedPatternId} {editorMode} {suggestMode} {myAuthorId}
        onSelectPattern={onSelectPattern ?? (() => {})}
        {onRequestSlotFill} {onCancelSlotFill}
        {...(onFillWithPattern ? { onFillWithPattern } : {})}
        {...(onCreateNestedPattern ? { onCreateNestedPattern } : {})}
        {...(onPromoteToSubsequence ? { onPromoteToSubsequence } : {})}
        {lastFilledInstanceId}
        onHoverSlot={(id) => { onHoverSlot?.(id) }}
        onHoverPattern={(id) => { onHoverPattern?.(id) }}
      />
    {:else if activeTab === 'textlets'}
      <TextletsPanel {store} {annotations} {patterns} {vocabs} {doc} {tokenStore} {suggestMode} {myAuthorId} onDelete={onDeleteTextlet} onHoverMark={onHoverTextletMark} onScrollToMark={onScrollToTextletMark ?? (() => {})} />
    {:else if activeTab === 'table'}
      <TablePanel {store} {tokenStore} {doc} {...(onSeek ? { onSeek } : {})} />
    {:else if activeTab === 'suggestions'}
      <SuggestionsPanel {store} {doc} {patternSchemas} {patterns} {tokenStore}
        onSelectPattern={(id) => { activeTab = 'patterns'; onSelectPattern?.(id) }}
      />
    {:else if activeTab === 'bookmarks'}
      <BookmarksPanel
        {bookmarks} {playhead} {tlSelection}
        onCreateBookmark={onCreateBookmark ?? (() => {})}
        onUpdateBookmark={onUpdateBookmark ?? (() => {})}
        onDeleteBookmark={onDeleteBookmark ?? (() => {})}
        {...(onSeek ? { onSeek } : {})}
        {...(onAddToCollection ? { onAddToCollection, activeCollectionName } : {})}
      />
    {:else if activeTab === 'state' && pluginHost}
      <StatePanel host={pluginHost} {playhead} {onNavigateAnnotation} {...(onSeek ? { onSeek } : {})} />
    {:else if activeTab === 'logic'}
      <LogicPanel
        rows={logicRows} {autoFocusCellId} {pendingGroundAnnId}
        graph={logicGraph}
        relationTargets={logicRelationTargets}
        onCommit={onCommitCell} onAddCell={onAddCell}
        onGroundCell={onGroundCell} onCancelGround={onCancelGround} onDeleteCell={onDeleteCell}
        onScrollToGrounding={onScrollToGrounding}
        onSeekToTime={onSeek ?? (() => {})}
        {onNavigateAnnotation}
        onHoverMark={onHoverTextletMark}
        onAcceptAttribution={onAcceptCellAttribution}
        onSetEpistemicStatus={onSetCellEpistemicStatus}
        onAddRelation={onAddCellRelation}
        onRemoveRelation={onRemoveCellRelation}
        {onGroundCellInArtifact}
      />
    {/if}
  </div>
</div>

<style>
  .panel {
    width: 100%;
    flex-shrink: 0;
    border-left: none;
    background: var(--color-bg-3, #f0f0f0);
    display: flex;
    flex-direction: column;
    font-size: 0.83rem;
    overflow: hidden;
  }

  .panel-content {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
  }
  .panel-content.logic-active { overflow: hidden; }

  .tab-bar {
    display: flex;
    border-bottom: 1px solid var(--color-bg-5, #d8d8d8);
    background: var(--color-bg-4, #e8e8e8);
    flex-shrink: 0;
  }

  .tab {
    flex: 1;
    padding: 0.58rem 0.2rem;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    font-size: 0.7rem;
    font-weight: 500;
    text-transform: capitalize;
    color: var(--color-text-muted, #999);
    cursor: pointer;
    letter-spacing: 0.03em;
  }
  .tab:hover { color: var(--color-text-2, #555); background: var(--color-bg-2, #f5f5f5); }
  .tab.active { color: var(--color-primary); border-bottom-color: var(--color-primary); background: var(--color-bg-0, #fff); }


</style>
