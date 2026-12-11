<script lang="ts">
  import type { AnnotationStore, PatternSchema, Pattern, ControlledVocabulary, Annotation, TokenStore, ParticipantJSON, Bookmark } from '@mumo/core'
  import type { ID } from '@mumo/core'
  import type { SlotFillMode } from '../annotation/patternTypes.js'
  import type { PMNode } from '@mumo/core'
  import PatternsPanel from './PatternsPanel.svelte'
  import TextletsPanel from './TextletsPanel.svelte'
  import TablePanel from './TablePanel.svelte'
  import SuggestionsPanel from './SuggestionsPanel.svelte'
  import BookmarksPanel from './BookmarksPanel.svelte'
  import ProblemsPanel from './ProblemsPanel.svelte'
  import type { TextletTimelineLinks } from '../transcript/transcriptLinks.svelte.js'
  import type { HostedToolPanel, PluginHost } from '@mumo/plugin-host'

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
    textletTimelineLinks,
    textletDisplay,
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
    pluginToolPanels = [],
    toolPanelRequest = null,
    textletRequest = null,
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
    /** Linking a textlet to an annotation on the timeline. */
    textletTimelineLinks?: TextletTimelineLinks
    /** Whether textlets are highlighted in the transcript, and the switch for it. */
    textletDisplay?: { readonly shown: boolean; toggle: () => void }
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
    /** Tabs contributed by plugins (already filtered to those on offer). */
    pluginToolPanels?: HostedToolPanel[]
    /** A plugin asked for one of its tabs to be opened; `n` makes each ask distinct. */
    toolPanelRequest?: { key: string; n: number } | null
    /** A textlet to show in the Textlets tab, opened on it. */
    textletRequest?: { id: string; n: number } | null
    onNavigateAnnotation: (id: ID, atSeconds?: number) => void
  } = $props()

  /** A tab is one of the app's own (by name) or a plugin's (by its key). */
  let activeTab = $state('patterns')

  // The Problems tab appears only while a plugin reports something.
  let hasProblems = $state(false)
  $effect(() => {
    if (!pluginHost) { hasProblems = false; return }
    const update = () => { hasProblems = pluginHost.allDiagnostics().some(group => group.items.length > 0) }
    update()
    return pluginHost.onSurfacesChanged(update)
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

  interface TabInfo { key: string; title: string; order: number; plugin?: HostedToolPanel }

  // Default order: the app's own tabs at fixed places, plugin tabs where
  // they ask to be (ToolPanel.order), ties in registration order.
  const defaultTabs = $derived<TabInfo[]>([
    { key: 'patterns', title: 'patterns', order: 10 },
    { key: 'textlets', title: 'textlets', order: 20 },
    { key: 'table', title: 'table', order: 30 },
    ...pluginToolPanels.map(panel => ({ key: panel.key, title: panel.title, order: panel.order, plugin: panel })),
    ...(suggestionCount > 0 ? [{ key: 'suggestions', title: 'suggestions', order: 80 }] : []),
    ...(hasProblems ? [{ key: 'problems', title: 'problems', order: 95 }] : []),
    // Last: bookmarks are about the recording as a whole, not the coding work.
    { key: 'bookmarks', title: 'bookmarks', order: 100 },
  ].sort((a, b) => a.order - b.order))

  // The user's own order (drag a tab to move it), remembered across
  // sessions. It lists every tab ever placed, shown or not, so a tab that
  // comes and goes with content returns to where it was put.
  const TAB_ORDER_KEY = 'mumolia:toolTabOrder'
  function readTabOrder(): string[] {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(TAB_ORDER_KEY) ?? '[]')
      return Array.isArray(stored) ? stored.filter((key): key is string => typeof key === 'string') : []
    } catch { return [] }
  }
  let tabOrder = $state.raw(readTabOrder())

  const tabs = $derived(orderTabs(defaultTabs, tabOrder))

  /** `available` in the user's order. A tab the user never placed goes
   *  right after its nearest default-order predecessor. */
  function orderTabs(available: TabInfo[], order: string[]): TabInfo[] {
    const byKey = new Map(available.map(tab => [tab.key, tab]))
    const out = order.flatMap(key => { const tab = byKey.get(key); return tab ? [tab] : [] })
    available.forEach((tab, index) => {
      if (out.includes(tab)) return
      let at = 0
      for (let before = index - 1; before >= 0; before--) {
        const found = out.indexOf(available[before]!)
        if (found !== -1) { at = found + 1; break }
      }
      out.splice(at, 0, tab)
    })
    return out
  }

  let draggedTab = $state<string | null>(null)
  let dropTarget = $state<string | null>(null)

  /** Put `moved` where `target` is (before it when dragging left, after it
   *  when dragging right), and remember the whole order. */
  function moveTab(moved: string, target: string): void {
    if (moved === target) return
    // Every known key: remembered ones first, then any shown but never placed.
    const shown = tabs.map(tab => tab.key)
    const known = [...tabOrder.filter(key => !shown.includes(key)), ...shown]
    const forward = shown.indexOf(moved) < shown.indexOf(target)
    const rest = known.filter(key => key !== moved)
    rest.splice(rest.indexOf(target) + (forward ? 1 : 0), 0, moved)
    tabOrder = rest
    try { localStorage.setItem(TAB_ORDER_KEY, JSON.stringify(rest)) } catch { /* order is then per-session */ }
  }

  // A tab that is no longer on offer cannot stay open.
  $effect(() => {
    if (!tabs.some(tab => tab.key === activeTab)) activeTab = tabs[0]?.key ?? 'patterns'
  })

  // A plugin asked for its tab: open it, as soon as it is on offer (a tab
  // that appears with its first content may arrive a moment after the ask).
  let handledRequest = 0
  $effect(() => {
    if (!toolPanelRequest || toolPanelRequest.n === handledRequest) return
    if (!tabs.some(tab => tab.key === toolPanelRequest.key)) return
    handledRequest = toolPanelRequest.n
    activeTab = toolPanelRequest.key
  })
  // A textlet was asked for: its tab (the panel there opens on it).
  let handledTextlet = 0
  $effect(() => {
    if (!textletRequest || textletRequest.n === handledTextlet) return
    handledTextlet = textletRequest.n
    activeTab = 'textlets'
  })

  const activePluginPanel = $derived(tabs.find(tab => tab.key === activeTab)?.plugin ?? null)

  /** Hand a plugin its element; undo whatever it built when the tab closes. */
  function mountPluginPanel(el: HTMLElement, panel: HostedToolPanel) {
    const unmount = panel.mount(el)
    return { destroy: unmount }
  }
</script>

<div class="panel">
  <div class="tab-bar">
    {#each tabs as tab (tab.key)}
      <button
        class="tab" class:active={activeTab === tab.key}
        class:dragging={draggedTab === tab.key} class:drop-target={dropTarget === tab.key && draggedTab !== tab.key}
        title="Drag to reorder"
        draggable="true"
        ondragstart={(e) => { draggedTab = tab.key; e.dataTransfer?.setData('text/plain', tab.key) }}
        ondragover={(e) => { if (draggedTab) { e.preventDefault(); dropTarget = tab.key } }}
        ondragleave={() => { if (dropTarget === tab.key) dropTarget = null }}
        ondrop={(e) => { e.preventDefault(); if (draggedTab) moveTab(draggedTab, tab.key); draggedTab = null; dropTarget = null }}
        ondragend={() => { draggedTab = null; dropTarget = null }}
        onclick={() => { activeTab = tab.key }}
      >{tab.title}</button>
    {/each}
  </div>

  <div class="panel-content" class:plugin-tab={activePluginPanel !== null}>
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
      <TextletsPanel {textletRequest} {store} {annotations} {patterns} {vocabs} {doc} {tokenStore} {suggestMode} {myAuthorId} onDelete={onDeleteTextlet} {...(textletTimelineLinks ? { timelineLinks: textletTimelineLinks } : {})} {...(textletDisplay ? { display: textletDisplay } : {})} onHoverMark={onHoverTextletMark} onScrollToMark={onScrollToTextletMark ?? (() => {})} />
    {:else if activeTab === 'table'}
      <TablePanel {store} {tokenStore} {doc} {...(onSeek ? { onSeek } : {})} />
    {:else if activeTab === 'suggestions'}
      <SuggestionsPanel {store} {doc} {patternSchemas} {patterns} {tokenStore}
        annotationLabel={(annotation) => pluginHost?.annotationLabel(annotation) ?? null}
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
    {:else if activeTab === 'problems' && pluginHost}
      <ProblemsPanel host={pluginHost} {onNavigateAnnotation} {...(onSeek ? { onSeek } : {})} />
    {:else if activePluginPanel}
      {#key activePluginPanel.key}
        <div class="plugin-panel" use:mountPluginPanel={activePluginPanel}></div>
      {/key}
    {/if}
  </div>
</div>

<style>
  .panel {
    width: 100%;
    flex-shrink: 0;
    border-left: none;
    background: var(--color-bg-3);
    display: flex;
    flex-direction: column;
    font-size: var(--font-sm);
    overflow: hidden;
  }

  .panel-content {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
  }
  /* A plugin's tab is one box the height of the panel: it scrolls when the
     plugin's content is taller, and a plugin that scrolls itself fills it. */
  .panel-content.plugin-tab { overflow: hidden; }
  .plugin-panel { flex: 1; min-height: 0; overflow-y: auto; }

  .tab-bar {
    display: flex;
    border-bottom: 1px solid var(--color-bg-5);
    background: var(--color-bg-4);
    flex-shrink: 0;
  }

  .tab {
    flex: 1;
    padding: 0.58rem 0.2rem;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    font-size: var(--font-2xs);
    font-weight: 500;
    text-transform: capitalize;
    color: var(--color-text-muted);
    cursor: pointer;
    letter-spacing: 0.03em;
  }
  .tab:hover { color: var(--color-text-2); background: var(--color-bg-2); }
  .tab.active { color: var(--color-primary); border-bottom-color: var(--color-primary); background: var(--color-bg-0); }
  .tab.dragging { opacity: 0.45; }
  .tab.drop-target { box-shadow: inset 2px 0 0 var(--color-primary); }


</style>
