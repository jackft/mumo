<script lang="ts">
  // The timeline pane: the timeline itself, its toolbar (timecode, snapping,
  // zoom readouts, loop) and the handle that resizes the pane.
  import { Timeline } from '@mumo/timeline'
  import { showCopied } from '../ui/copyToast.js'
  import magnetIconUrl from '../assets/magnet.svg'
  import type { BlockHighlightOverlayPlugin } from '@mumo/editor'
  import type { TrackOverlayPlugin } from '@mumo/media-player'
  import { getSession } from '../session.svelte.js'
  import { formatTimecodeFull, trackHandleDrag } from '../ui/dom.js'
  import { getControllers } from '../controllers.js'

  const { blockHighlightPlugin, trackOverlay }: {
    blockHighlightPlugin: BlockHighlightOverlayPlugin
    trackOverlay: TrackOverlayPlugin
  } = $props()
  const session = getSession()
  const { view, timeKeeper, trackStore } = session
  const embedConfig = $derived(session.embedConfig)
  const { appTheme, media, timelineEditing, patternTools, videoTracks, tierEditing, barMenu, transport } = getControllers()

  // Selecting an annotation selects the tier it is on.
  $effect(() => {
    const tierId = session.selectedId ? session.store.getAnnotation(session.selectedId)?.features.tierId : undefined
    if (tierId) session.selectedLaneId = `ann:${tierId}`
  })

  const _showTimeline   = $derived(embedConfig?.features?.timeline   !== false)
  function startTimelineResize(e: PointerEvent) {
    const startY = e.clientY; const startH = view.timelinePaneH
    function onMove(ev: PointerEvent) {
      const max = view.timelineContentH > 0 ? view.timelineContentH : 700
      view.timelinePaneH = Math.max(60, Math.min(max, startH - (ev.clientY - startY)))
      view.timelinePinned = view.timelinePaneH >= max
    }
    trackHandleDrag(e, onMove)
  }
  const _snapPlugins    = $derived(embedConfig?.snapPlugins)
  function _onTimelineContentHeight(h: number) {
    view.timelineContentH = h
    if (h > 0 && (view.timelinePinned || view.timelinePaneH > h)) {
      view.timelinePaneH = h
    }
  }
</script>

{#if _showTimeline}
<div class="timeline-resize-handle" role="separator" aria-orientation="horizontal" onpointerdown={startTimelineResize}></div>
<div class="timeline-pane" style="height:{view.timelinePaneH}px" class:slot-fill-active={session.slotFillMode !== null || session.pluginPick !== null}>
  <Timeline
    bind:this={session.timeline}
    {timeKeeper}
    theme={appTheme.resolved}
    isPlaying={media.isPlaying}
    onSeek={timelineEditing.handleSeek}
    onSelectBar={timelineEditing.handleSelectBar}
    onSelection={timelineEditing.handleSelection}
    onSelectionChange={(sel) => {
      session.timelineSelection = sel
      if (sel) {
        blockHighlightPlugin.setHighlightIds(patternTools.blockIdsForTimeRange(sel.start, sel.end))
        if (videoTracks.focusedTrack) {
          const ts = trackStore.getTrackSet(videoTracks.focusedTrack.trackSetId)
          if (ts) {
            trackOverlay.setTimeRange(
              Math.floor(sel.start * ts.frameRate),
              Math.ceil(sel.end   * ts.frameRate),
            )
          }
        }
      } else {
        blockHighlightPlugin.setHighlightIds([])
        trackOverlay.clearTimeRange()
      }
      // Live preview of what a relation-fill/acknowledge drag
      // would cite if Enter is pressed right now — cleared the instant
      // the drag ends, changes lane, or a fill isn't armed.
      const armed = session.pluginPick !== null
      session.timeline?.setStagedNodeIds(
        armed && sel?.laneId?.startsWith('ann:')
          ? new Set(timelineEditing.actionIdsInTierRange(sel.laneId.slice('ann:'.length), sel.start, sel.end))
          : new Set(),
      )
    }}
    onLaneClick={(laneId) => { session.selectedLaneId = laneId; videoTracks.handleLaneClick(laneId) }}
    selectedLaneId={session.selectedLaneId}
    onLaneContextMenu={tierEditing.handleLaneContextMenu}
    onRenameLane={tierEditing.handleRenameLane}
    onBarDblClick={timelineEditing.handleBarDblClick}
    onBarSuggestionHover={view.hoverTimelineSuggestion}
    onCommitBars={timelineEditing.handleCommitBars}
    onNudgeEdge={timelineEditing.handleNudgeEdge}
    onBarContextMenu={barMenu.openAt}
    onBarCtrlClick={(barId, t) => barMenu.splitAnnotation(barId, t)}
    onSelectionActive={(v) => view.timelineSelectionActive = v}
    onContentHeight={_onTimelineContentHeight}
    {...(view.showFps ? { onFps: (fps: number) => { view.timelineFps = fps } } : {})}
    onViewChange={(pps) => { view.timelinePxPerSec = pps }}
    onHzChange={(hz) => { view.timelineHz = hz }}
    {...(_snapPlugins !== undefined ? { snapPlugins: _snapPlugins } : {})}
  >
    {#snippet mediaContent()}
      <div class="tl-panel-tools">
        <div class="tl-timecode-full">
          <span bind:this={view.timecodeTimeEl} class="tl-timecode-frame tl-timecode-copyable"
            role="button" tabindex="0"
            title="Double-click to copy"
            ondblclick={() => { if (view.timecodeTimeEl?.textContent) { void navigator.clipboard.writeText(view.timecodeTimeEl.textContent); showCopied(view.timecodeTimeEl) } }}
          >{formatTimecodeFull(0)}</span
          ><span class="tl-timecode-sep">&ensp;</span
          ><span bind:this={view.timecodeFrameNumEl} class="tl-timecode-frame tl-timecode-copyable"
            role="button" tabindex="0"
            title="Double-click to copy"
            ondblclick={() => { if (view.timecodeFrameNumEl?.textContent) { void navigator.clipboard.writeText(view.timecodeFrameNumEl.textContent); showCopied(view.timecodeFrameNumEl) } }}
          >f0</span>
        </div>
        <div class="tl-tool-row">
          <div class="tl-snap-wrap"
            role="presentation"
            onmouseenter={(e) => { if (view.snapMode !== 'off') view.openSnapMenu(e.currentTarget as HTMLElement) }}
            onmouseleave={view.scheduleSnapMenuClose}>
            <button class="tl-tool-btn" class:active={view.snapMode !== 'off'}
              onclick={(e) => {
                view.snapMenuPos = null
                const next = view.snapMode === 'off' ? 'all' : 'off'
                view.snapMode = next
                view.snapChannelId = null
                session.timeline?.setSnapEnabled(next !== 'off')
                session.timeline?.setSnapChannel(null)
                if (next !== 'off') view.openSnapMenu(e.currentTarget as HTMLElement)
              }}
              title="Snap to audio onsets (S) — hover for mode"><img src={magnetIconUrl} width="16" height="16" alt="Snap" aria-hidden="true" draggable="false"></button>
          </div>
          <button class="tl-tool-btn" class:active={!!session.loopRegion} onclick={transport.toggleLoop} title="Loop selection or bar (\)">⟳</button>
          <button class="tl-tool-btn" title="Display settings"
            onclick={(e) => {
              if (view.timelineGearMenuOpen) { view.timelineGearMenuOpen = false; view.timelineGearMenuPos = null; return }
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
              view.timelineGearMenuPos = { x: r.right + 4, y: r.top }
              view.timelineGearMenuOpen = true
              requestAnimationFrame(() => {
                if (!view.timelineGearMenuEl || !view.timelineGearMenuPos) return
                const over = view.timelineGearMenuPos.y + view.timelineGearMenuEl.offsetHeight - (window.innerHeight - 8)
                if (over > 0) view.timelineGearMenuPos = { ...view.timelineGearMenuPos, y: view.timelineGearMenuPos.y - over }
              })
            }}>⚙</button>
          <button class="tl-tool-btn" onclick={tierEditing.addTier} title="New annotation tier">+</button>
        </div>
      </div>
    {/snippet}
  </Timeline>
</div>
{/if}

<style>
  .timeline-resize-handle {
    flex-shrink: 0;
    height: 5px;
    cursor: row-resize;
    background: var(--color-bg-5);
    border-top: 1px solid var(--color-border-strong);
    box-shadow: 0 2px 4px rgba(0,0,0,0.10);
    transition: background 0.15s;
  }
  .timeline-resize-handle:hover {
    background: var(--color-primary);
  }
  .timeline-pane {
    flex-shrink: 0;
    overflow-y: auto;
    overflow-x: hidden;
    background: var(--color-timeline-bg);
    box-shadow: inset 0 4px 8px -4px rgba(0,0,0,0.12);
  }
  .tl-timecode-full {
    padding: 1px 2px 2px;
  }
  .tl-timecode-frame {
    font-family: monospace;
    font-size: var(--font-2xs);
    font-weight: 600;
    color: var(--color-text-2);
    letter-spacing: 0.03em;
    user-select: text;
    cursor: text;
    white-space: nowrap;
  }
  .tl-timecode-copyable {
    cursor: copy;
    border-radius: var(--radius-2xs);
  }
  .tl-timecode-copyable:hover {
    background: rgba(0, 0, 0, 0.06);
  }
  .tl-panel-tools {
    display: flex;
    flex-direction: column;
    justify-content: center;
    height: 100%;
    padding: 2px 4px;
  }
  .tl-snap-wrap { display: inline-flex; align-items: center; }
  .tl-tool-row {
    display: flex;
    align-items: center;
    gap: 1px;
  }
  .tl-tool-btn {
    background: none;
    border: 1px solid transparent;
    border-radius: var(--radius-xs);
    padding: 2px 5px;
    cursor: pointer;
    font-size: var(--font-sm);
    color: var(--color-text-2);
    line-height: 1;
  }
  .tl-tool-btn:hover:not(:disabled) { background: var(--color-bg-4); border-color: var(--color-border); }
  .tl-tool-btn.active { background: var(--color-active-light); border-color: var(--color-active); color: var(--color-active-dark); }
  .tl-tool-btn.active:hover:not(:disabled) { background: var(--color-active-light); border-color: var(--color-active); color: var(--color-active-dark); }
  .tl-tool-btn:disabled { opacity: 0.35; cursor: default; }
  .slot-fill-active :global(.utt-linenum) {
    cursor: pointer;
    color: var(--color-text-light);
  }
  .slot-fill-active :global(.utt-content) {
    cursor: pointer;
  }
  .timeline-pane.slot-fill-active :global(canvas),
  .timeline-pane.slot-fill-active :global(.tl-lane-label) {
    cursor: crosshair;
  }
</style>
