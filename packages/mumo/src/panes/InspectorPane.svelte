<script lang="ts">
  // The inspector: the tool panel beside the transcript, and the handle that
  // resizes it.
  import Panel from '../toolpanel/Panel.svelte'
  import { scrollToMark, trackHandleDrag } from '../ui/dom.js'
  import { getSession } from '../session.svelte.js'
  import { getControllers } from '../controllers.js'

  const session = getSession()
  const { view, store, tokenStore, pluginHost, desktop } = session
  const embedConfig = $derived(session.embedConfig)
  const { patternTools, plugins, timelineEditing, annotationActions, filecontroller, transcriptLinks, media, artifactTools } = getControllers()

  /** Whether textlets are highlighted in the transcript, for the Textlets panel's switch. */
  const textletDisplay = {
    get shown() { return session.view.showTextlets },
    toggle() { session.view.showTextlets = !session.view.showTextlets },
  }

  const _showInspector  = $derived(embedConfig?.features?.inspector  !== false)
  // With the transcript hidden, the room it leaves goes to the media pane
  // (same condition as MediaPane's own); this panel fills it only when
  // there is no media pane to take it.
  const _mediaPaneShown = $derived(embedConfig?.features?.mediaPlayer !== false && (!!media.mediaState || artifactTools.all.length > 0))
  const _fillsRow = $derived(!view.showTranscript && !_mediaPaneShown)
  function startInspectorResize(e: PointerEvent) {
    const startX = e.clientX; const startW = view.inspectorW
    function onMove(ev: PointerEvent) { view.inspectorW = Math.max(160, startW - (ev.clientX - startX)) }
    trackHandleDrag(e, onMove)
  }

  const isElectron = desktop !== null
</script>

{#if _showInspector}
{#if !_fillsRow}
<div class="inspector-resize-handle"
  class:inspector-collapsed={!view.showInspector}
  role="separator"
  aria-orientation="vertical"
  onpointerdown={view.showInspector ? startInspectorResize : null}
  ondblclick={() => view.showInspector = !view.showInspector}
></div>
{/if}
{#if view.showInspector}
<div class="inspector-outer" style="{_fillsRow ? 'flex:1' : `width:${view.inspectorW}px`}">
  <Panel
    {store}
    {tokenStore}
    patternSchemas={session.patternSchemas}
    patterns={session.patterns}
    vocabs={session.vocabs}
    participants={session.participants}
    annotations={session.annotations}
    doc={session.timelineDoc}
    slotFillMode={session.slotFillMode}
    selectedPatternId={patternTools.selectedPatternId}
    editorMode={view.editorMode}
    suggestMode={session.suggestMode}
    bookmarks={session.bookmarks}
    playhead={session.playhead}
    tlSelection={session.timelineSelection}
    myAuthorId={view.myAuthorId}
    {pluginHost}
    pluginToolPanels={plugins.toolPanels}
    toolPanelRequest={plugins.toolPanelRequest}
    textletRequest={view.textletRequest}
    onNavigateAnnotation={annotationActions.navigateTo}
    onSelectPattern={(id) => { patternTools.selectedPatternId = id; patternTools.broadcastFrameId(id); patternTools.updateSlotRefStyles(id) }}
    onRequestSlotFill={patternTools.handleRequestSlotFill}
    onCancelSlotFill={patternTools.handleCancelSlotFill}
    onFillWithPattern={patternTools.handleFillWithPattern}
    onCreateNestedPattern={patternTools.handleCreateNestedPattern}
    onPromoteToSubsequence={patternTools.handlePromoteToSubsequence}
    lastFilledInstanceId={patternTools.lastFilledInstance?.patternId === patternTools.selectedPatternId ? patternTools.lastFilledInstance.instanceId : null}
    onDeleteTextlet={patternTools.handleDeleteTextlet}
    textletTimelineLinks={transcriptLinks}
    textletDisplay={textletDisplay}
    onHoverTextletMark={(id) => patternTools.setHoveredMarkId(id)}
    onScrollToTextletMark={scrollToMark}
    onHoverSlot={patternTools.handleHoverSlot}
    onHoverPattern={patternTools.handleHoverFrame}
    onSeek={timelineEditing.handleSeek}
    onCreateBookmark={(start, end, label, note, code) => store.addBookmark(label, start, end, { note, code })}
    onUpdateBookmark={(id, patch) => store.updateBookmark(id, patch)}
    onDeleteBookmark={(id) => store.removeBookmark(id)}
    {...(isElectron && view.activeCollectionId !== null ? {
      activeCollectionName: view.activeCollectionName,
      onAddToCollection: (bm: import('@mumo/core').Bookmark) => {
        if (desktop && view.activeCollectionId !== null) {
          void desktop.collectionSetsAddItem(view.activeCollectionId, {
            kind: 'bookmark',
            docPath: filecontroller.currentFilename ?? '',
            refId: bm.id,
            startS: bm.startSeconds,
            endS: bm.endSeconds,
            label: bm.label,
          })
        }
      },
    } : {})}
  />
</div>
{/if}
{/if}

<style>
.inspector-resize-handle {
    flex-shrink: 0;
    width: 5px;
    cursor: col-resize;
    background: var(--color-bg-5);
    border-left: 1px solid var(--color-border-strong);
    box-shadow: -2px 0 4px rgba(0,0,0,0.10);
    transition: background 0.15s;
    position: relative;
  }
  .inspector-resize-handle:hover {
    background: var(--color-primary);
  }
  .inspector-collapsed {
    width: 10px;
    cursor: e-resize;
    border-left: 2px solid var(--color-border);
    background: var(--color-bg-3);
  }
  .inspector-collapsed:hover {
    background: var(--color-border-strong);
    border-left-color: var(--color-primary);
  }
  .inspector-outer {
    flex-shrink: 0;
    overflow: hidden;
    display: flex;
    background: var(--color-bg-3);
    box-shadow: inset 4px 0 8px -4px rgba(0,0,0,0.10);
  }
</style>
