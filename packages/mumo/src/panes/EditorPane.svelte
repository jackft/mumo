<script lang="ts">
  // The editor pane: the transcript editor with its toolbar, column headers,
  // gutter and overlays.
  import TranscriptToolbar from '../transcript/TranscriptToolbar.svelte'
  import { formatCombo } from '../shell/keybindings.js'
  import { TranscriptEditor, type FormattingState, TranscriptOverlay, type OverlapOverlayPlugin, type BlockHighlightOverlayPlugin, type TranscriptLinkEventDetail } from '@mumo/editor'
  import GutterOverlay from '../transcript/GutterOverlay.svelte'
  import SuggestionOverlay from '../transcript/SuggestionOverlay.svelte'
  import type { TermJSON } from '@mumo/core'
  import { unparseTerm } from '@mumo/symbolic-parser'
  import type * as Y from 'yjs'
  import { getSession } from '../session.svelte.js'
  import { textletHighlightCss } from '../transcript/textletHighlight.js'
  import { getControllers } from '../controllers.js'
  import { createTextletMenus } from '../transcript/textletMenus.svelte.js'

  const { undoManager, overlapOverlayPlugin, blockHighlightPlugin, overlayPlugins }: {
    undoManager: Y.UndoManager
    overlapOverlayPlugin: OverlapOverlayPlugin
    blockHighlightPlugin: BlockHighlightOverlayPlugin
    overlayPlugins: (OverlapOverlayPlugin | BlockHighlightOverlayPlugin)[]
  } = $props()
  const session = getSession()
  const { view, yXmlFragment, store, tokenStore, timeKeeper, pluginHost, imageRegistry } = session
  const { setTranscriptFont, setEditorMode } = session
  const { patternTools, images, media, timelineEditing, audio, entityTools, plugins, collaboration, suggestionSync, docSync, transcriptLinks, annotationActions } = getControllers()
  const { handleDocChange } = docSync

  /** A linked annotation above the text was clicked (select it and go to
   *  its time) or right-clicked (its menu): see the editor's TranscriptLinkLayer. */
  function handleTranscriptLinkEvent(e: Event) {
    const { id, markId, action, clientX, clientY } = (e as CustomEvent<TranscriptLinkEventDetail>).detail
    if (action === 'menu') { transcriptLinks.menu = { x: clientX, y: clientY, id, markId }; return }
    if (transcriptLinks.isCode(id)) return
    session.selectedId = id
    const time = transcriptLinks.timeOf(id)
    if (time) timelineEditing.handleSeek(time.start)
  }
  $effect(() => {
    const el = editorPaneEl
    if (!el) return
    el.addEventListener('mumo:transcript-link', handleTranscriptLinkEvent)
    return () => { el.removeEventListener('mumo:transcript-link', handleTranscriptLinkEvent) }
  })

  // Textlets are highlighted as each asks, or not at all when hidden (see
  // textletHighlight.ts): the choice reaches the transcript as a stylesheet.
  $effect(() => {
    const style = document.createElement('style')
    document.head.appendChild(style)
    $effect(() => { style.textContent = textletHighlightCss(session.annotations, session.view.showTextlets) })
    return () => { style.remove() }
  })

  /** The right-click menus for selected text and for a textlet. */
  const textletMenus = createTextletMenus(session, { transcriptLinks, entityTools, annotationActions, patternTools, plugins })

  function handleEditorContextMenu(e: MouseEvent) {
    // A linked annotation above the text has its own menu.
    if (e.target instanceof Element && e.target.closest('.utt-tlink')) return
    e.preventDefault()
    const hit = session.editor?.blockTypeAtCoords(e.clientX, e.clientY)
    const estW = 200, estH = 80
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth  - estW - 8))
    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - estH - 8))
    // "Link Entity…" appears when there's a selection, or the click landed on an
    // existing textlet — same availability rule as the popup itself will apply.
    const range = session.editor?.getSelectionRange() ?? null
    const pos = range ? null : session.editor?.posAtCoords(e.clientX, e.clientY) ?? null
    const canLinkEntity = range !== null || (pos !== null && entityTools.existingTextletId(pos, pos) !== null)
    view.editorCtxMenu = {
      open: true, x, y,
      ...(hit?.pos !== undefined ? { blockPos: hit.pos } : {}),
      ...(hit?.type !== undefined ? { blockType: hit.type } : {}),
      ...(canLinkEntity ? { linkEntity: { clientX: e.clientX, clientY: e.clientY } } : {}),
    }
  }

  let editorPaneEl    = $state<HTMLElement | null>(null)
  let transcriptFontSizePx = $state(16)
  let boldActive = $state(false)
  let italicActive = $state(false)
  let strikeActive = $state(false)
  let underlineActive = $state(false)
  let currentFont = $state('')
  let gutterWidth     = $state(80)
  /** Editor hook: a mention badge's hover tooltip for a term-valued prop
   *  (e.g. rule-broken7's own `.term`) — real JS source, same inlined form
   *  a notebook cell's own source shows (a bare rule isn't itself
   *  evaluable — it's a closure, not a closed term, until applied). */
  function renderTermPreview(term: TermJSON): string {
    const nameById = new Map(store.allEntities().map(e => [e.id, e.name]))
    const propsById = new Map(store.allEntities().map(e => [e.id, e.props]))
    return unparseTerm(term, { nameById, propsById })
  }
</script>

{#if view.showTranscript}
<div
  class="editor-pane"
  class:slot-fill-active={session.slotFillMode !== null || session.pluginPick !== null}
  role="region"
  aria-label="Editor"
  bind:this={editorPaneEl}
  onmousemove={patternTools.handleEditorMouseMove}
  onmouseleave={() => patternTools.setRowHighlight(null)}
  oncontextmenu={handleEditorContextMenu}
>
  <div class="editor-col-headers" class:hide-times={!view.showStartTime && !view.showEndTime} class:hide-start={!view.showStartTime} class:hide-end={!view.showEndTime} class:show-tier={view.showUttTierNames}>
    <span class="ech ech-linenum" aria-hidden="true">#</span>
    <span class="ech ech-time ech-time-start" aria-hidden="true">start</span>
    <span class="ech ech-time ech-time-end" aria-hidden="true">end</span>
    <span class="ech ech-tier" aria-hidden="true">tier</span>
    <span class="ech ech-participant" aria-hidden="true">participant</span>
    <div class="ech ech-content">
      <TranscriptToolbar
        getView={() => session.editor?.getView()}
        onInsertVisualization={images.insertVisualizationBlock}
        editable={view.editorMode === 'edit'}
        fontSizePx={transcriptFontSizePx}
        onFontSizeChange={(px) => { transcriptFontSizePx = px }}
        {boldActive}
        {italicActive}
        {strikeActive}
        {underlineActive}
        {currentFont}
        defaultFont={session.transcriptFont}
        onDefaultFontChange={setTranscriptFont}
        {...(view.defaultFonts.length > 0 ? { defaultFonts: view.defaultFonts } : {})}
        {...(view.systemFonts.length  > 0 ? { systemFonts:  view.systemFonts  } : {})}
        {...(session.symbolDefs.length > 0 ? { symbolDefs: session.symbolDefs } : {})}
      />
    </div>
    <div class="ech-mode-group">
      {#if session.loopRegion && media.isPlaying}
        <span class="ech-loop-tip">{formatCombo(view.keyBindings.loop_play)} to stop loop</span>
      {/if}
      <div class="ech-mode-switch" class:ech-mode-jiggle={view.modeJiggle} onanimationend={() => { view.modeJiggle = false }} title="Esc → CODE  •  e → EDIT">
        <span class="ech-mode-label">text mode:</span>
        <div class="ech-mode-buttons" class:ech-mode-flash={view.modeFlash} onanimationend={() => { view.modeFlash = false }}>
          <button
            class="ech-mode-opt" class:ech-mode-active={view.editorMode === 'annotate'}
            onclick={() => setEditorMode('annotate')}
          >code</button>
          <button
            class="ech-mode-opt" class:ech-mode-active={view.editorMode === 'edit'}
            onclick={() => setEditorMode('edit')}
          ><u>e</u>dit</button>
        </div>
      </div>
    </div>
  </div>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="editor-scroll" bind:this={view.editorScrollEl} onmousedown={(e) => { patternTools.paneDownAt = { x: e.clientX, y: e.clientY } }} onmouseup={patternTools.handleEditorPaneMouseUp} style="font-size:{transcriptFontSizePx}px; padding-right:{gutterWidth}px">
    <TranscriptEditor
      bind:this={() => session.editor, (editor) => { session.editor = editor }}
      {yXmlFragment}
      {undoManager}
      {store}
      {tokenStore}
      {timeKeeper}
      onDocChange={handleDocChange}
      onSeek={timelineEditing.handleSeek}
      showTimes={view.showStartTime || view.showEndTime}
      showStart={view.showStartTime}
      showEnd={view.showEndTime}
      editable={view.editorMode === 'edit'}
      getTokenTime={(id) => { const t = store.getTokenTime(id); return (t?.start != null && t?.end != null) ? { start: t.start, end: t.end } : undefined }}
      getIntonation={audio.getIntonation}
      getAudioChannels={audio.getAudioChannels}
      getParticipantChannel={audio.getParticipantChannel}
      resolveMention={(markId) => { const m = entityTools.mentionForMark(markId); return m ? { entity: m.entity } : null }}
      renderEntityWidget={(entity, el) => pluginHost.renderEntity(entity, el)}
      selectionMenuItems={textletMenus.selectionItems}
      {renderTermPreview}
      resolveTranscriptLinks={transcriptLinks.resolve}
      markMenuItems={textletMenus.markItems}
      onEscapeKey={() => setEditorMode('annotate')}
      tokenClickMode={!!session.slotFillMode || session.pluginPick !== null}
      ontokenhover={patternTools.handleTokenHover}
      ontokenclick={patternTools.handleTokenClick}
      awareness={collaboration._awareness ?? undefined}
      onOverlapChange={() => { overlapOverlayPlugin.redraw() }}
      invalidGapIds={() => session.invalidGapIds}
      {imageRegistry}
      onImageActivate={images.onImageActivate}
      onImageLoad={() => { overlapOverlayPlugin.redraw() }}
      onVizContextMenu={images.onVizContextMenu}
      transcriptFont={session.transcriptFont}
      onUpdate={(fmt: FormattingState) => {
        blockHighlightPlugin.redraw()
        boldActive      = fmt.bold
        italicActive    = fmt.italic
        strikeActive    = fmt.strike
        underlineActive = fmt.underline
        currentFont     = fmt.fontFamily
      }}
      getSymbolDefs={() => store.getSymbolDefs()}
      onActiveUtteranceChange={(id) => { session.timeline?.setSelectedId(id) }}
      onUndoRedo={suggestionSync.syncFromDoc}
      suggestMode={session.suggestMode}
      onSuggestEdit={suggestionSync.handleEdit}
      onSuggestRemove={suggestionSync.handleRemove}
      onSuggestParticipant={(uttId, participant) =>
        store.addSuggestion({ type: 'utt:set-participant', uttId, participant }, 'user:local')}
      showGuides={view.showGuides}
      showLeftGuide={view.showLeftGuide}
      showSepGuide={view.showSepGuide}
      showRightGuide={view.showRightGuide}
      showTierColumn={view.showUttTierNames}
      onTierColW={(w) => { editorPaneEl?.style.setProperty('--tier-col-w', w) }}
    />
    <GutterOverlay
      bind:this={() => session.gutter, (gutter) => { session.gutter = gutter }}
      {store}
      patterns={session.patterns}
      patternSchemas={session.patternSchemas}
      doc={session.currentDoc}
      editorPane={view.editorScrollEl}
      {tokenStore}
      selectedPatternId={patternTools.selectedPatternId}
      slotFillMode={session.slotFillMode}
      peerPatternSelections={collaboration.peerPatternSelections}
      onSelectPattern={(id) => {
        patternTools.selectedPatternId = id
        patternTools.broadcastFrameId(id)
        patternTools.updateSlotRefStyles(id)
      }}
      annotations={session.annotations}
      onWidthChange={(w) => { gutterWidth = w }}
      onFillWithPattern={patternTools.handleFillWithPattern}
      onHoverPattern={patternTools.handleHoverFrame}
      onHoverNoteItem={patternTools.handleHoverNoteItem}
    />
    <TranscriptOverlay
      getView={() => session.editor?.getView()}
      editorPane={view.editorScrollEl}
      plugins={overlayPlugins}
    />
  </div>
  <SuggestionOverlay {store} editorContainer={view.editorScrollEl ?? undefined} />
</div>
{/if}

<style>
  .editor-pane {
    flex: 1;
    overflow: hidden;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--color-bg-0);
  }
  .editor-col-headers {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.35rem 80px 0.25rem 0.25rem;
    border-bottom: 1px solid var(--color-border-strong);
    background: var(--color-bg-1);
  }
  .editor-col-headers.hide-times  .ech-time       { display: none; }
  .editor-col-headers.hide-start  .ech-time-start { display: none; }
  .editor-col-headers.hide-end    .ech-time-end   { display: none; }
  .ech {
    font-size: 0.65em;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--color-text-light);
    user-select: none;
    white-space: nowrap;
  }
  .ech-linenum { flex-shrink: 0; width: 2rem; text-align: right; }
  .ech-time    { flex-shrink: 0; width: 6.5rem; }
  .ech-tier    { flex-shrink: 0; width: var(--tier-col-w, 3rem); text-align: center; display: none; }
  .editor-col-headers.show-tier .ech-tier { display: inline-block; }
  .ech-participant { flex-shrink: 0; width: 4rem; text-align: right; }
  .ech-content { flex: 1; display: flex; align-items: center; overflow: visible; padding-left: 5rem; }
  .ech-mode-group {
    margin-left: auto;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .ech-loop-tip {
    font-size: var(--font-2xs);
    font-weight: bold;
    color: var(--color-status-warn);
    white-space: nowrap;
  }
  .ech-mode-switch {
    flex-shrink: 0;
    display: flex;
    align-items: center;
  }
  .ech-mode-buttons {
    display: flex;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-xs);
    overflow: hidden;
  }
  .ech-mode-opt {
    padding: 0 0.45rem;
    border: none;
    border-radius: 0;
    background: transparent;
    font-size: 0.62em;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--color-text-placeholder);
    cursor: pointer;
    font-family: inherit;
    user-select: none;
    line-height: 1.7;
  }
  .ech-mode-label {
    padding: 0 0.3rem 0 0.45rem;
    font-size: 0.62em;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--color-text-muted);
    user-select: none;
    display: flex;
    align-items: center;
  }
  .ech-mode-opt + .ech-mode-opt { border-left: 1px solid var(--color-border); }
  .ech-mode-opt:hover:not(.ech-mode-active) { color: var(--color-text-3); background: var(--color-bg-3); }
  .ech-mode-opt.ech-mode-active { background: var(--color-bg-4); color: var(--color-text-1); cursor: default; box-shadow: inset 0 1px 3px rgba(0,0,0,0.18); }
  .ech-mode-jiggle { animation: ech-jiggle 0.35s ease; }
  .ech-mode-flash { animation: ech-flash-red 0.5s ease; }
  .editor-scroll {
    flex: 1;
    overflow-y: auto;
    scrollbar-gutter: stable;
    position: relative;
    padding: 0.25rem 0 1.5rem 0.25rem;
    background: var(--color-bg-0);
    color: var(--color-text-1);
  }
  .slot-fill-active :global(.utt-linenum) {
    cursor: pointer;
    color: var(--color-text-light);
  }
  .slot-fill-active :global(.utt-content) {
    cursor: pointer;
  }

  @keyframes ech-jiggle {
    0%   { transform: translateX(0); }
    20%  { transform: translateX(-5px); }
    40%  { transform: translateX(5px); }
    60%  { transform: translateX(-3px); }
    80%  { transform: translateX(3px); }
    100% { transform: translateX(0); }
  }
  @keyframes ech-flash-red {
    0%   { border-color: var(--color-border); background: transparent; }
    20%  { border-color: var(--color-danger); background: rgba(192,57,43,0.12); }
    65%  { border-color: var(--color-danger); background: rgba(192,57,43,0.12); }
    100% { border-color: var(--color-border); background: transparent; }
  }
</style>
