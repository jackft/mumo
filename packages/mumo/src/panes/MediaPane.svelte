<script lang="ts">
  import { trackHandleDrag } from '../ui/dom.js'
  // The media pane: the video tiles, or the document's artifacts and the
  // display panels plugins put beside them.
  import ArtifactViewer from '../artifacts/ArtifactViewer.svelte'
  import { VideoTileLayout } from '@mumo/media-player'
  import { getSession } from '../session.svelte.js'
  import { getControllers } from '../controllers.js'

  const session = getSession()
  const { view, artifactRegistry, pluginHost, store } = session
  const embedConfig = $derived(session.embedConfig)
  const { media, artifactTools, plugins, entityTools, transport, videoTracks, videoBoxes } = getControllers()

  const _showMediaPane  = $derived(embedConfig?.features?.mediaPlayer !== false)
  // A panel placed beside the videos is a tile there; with no video it
  // joins the others in the Artifacts tab.
  const _artifactPanels = $derived(plugins.displayPanels.filter(panel => panel.placement !== 'media' || !media.mediaState))
  // The tabs are there only when there is a choice: videos AND something to
  // show as an artifact. Artifacts are added from the File menu.
  const _hasArtifacts = $derived(artifactTools.all.length > 0 || _artifactPanels.length > 0)
  const _mode = $derived(!media.mediaState ? 'artifacts' : !_hasArtifacts ? 'media' : artifactTools.mediaPaneMode)
  const TABS = [['media', 'Media'], ['artifacts', 'Artifacts']] as const
  // Showing both at once is a layout choice, made in the player bar.
  const _layoutToggles = $derived([
    // Edit brings out the tools for working on the video itself.
    ...(_mode !== 'artifacts' ? [{
      label: 'Edit',
      title: 'Show the tools for drawing on the video',
      active: videoBoxes.toolsShown,
      toggle: () => { videoBoxes.toolsShown = !videoBoxes.toolsShown },
    }] : []),
    ...(_hasArtifacts ? [{
      label: 'Artifacts beside',
      title: 'Show the artifacts beside the video',
      active: _mode === 'both',
      toggle: () => { artifactTools.mediaPaneMode = _mode === 'both' ? 'media' : 'both' },
    }] : []),
  ])
  const _showTools = $derived(videoBoxes.toolsShown && _mode !== 'artifacts')
  function startMediaPaneResize(e: PointerEvent) {
    const startX = e.clientX; const startW = view.mediaPaneW
    function onMove(ev: PointerEvent) { view.mediaPaneW = Math.max(120, startW + (ev.clientX - startX)) }
    trackHandleDrag(e, onMove)
  }
</script>

{#if _showMediaPane && (media.mediaState || artifactTools.all.length > 0)}
  <div class="media-pane" class:media-pane-wide={!view.showTranscript} style={view.showTranscript ? `width:${view.mediaPaneW}px` : ''}>
    <div class="media-pane-inner">
      {#if media.mediaState && _hasArtifacts}
        <div class="media-source-tabs" role="tablist">
          {#each TABS as [mode, label] (mode)}
            {@const shown = _mode === mode || _mode === 'both'}
            <button role="tab" aria-selected={shown} class:active={shown} onclick={() => artifactTools.mediaPaneMode = mode}>{label}</button>
          {/each}
        </div>
      {/if}
      <div class="media-pane-body" class:media-pane-split={_mode === 'both'}>
      {#if _mode !== 'media'}
        <div class="media-pane-artifacts">
        <!-- Plugins' display panels live with the
             artifacts: they ARE a task artifact's reconstructed state,
             not a video tile. -->
        {#if _artifactPanels.length > 0}
          <div class="artifact-displays">
            {#each _artifactPanels as panel (panel.id)}
              <div class="artifact-display" use:plugins.mountArtifactDisplay={panel.id}></div>
            {/each}
          </div>
        {/if}
        <ArtifactViewer
          artifacts={artifactTools.all}
          anchors={artifactTools.anchorRefs}
          bind:activeId={artifactTools.activeId}
          focusRequest={artifactTools.focusRequest}
          getBytes={(id) => artifactRegistry.get(id)?.data}
          onadd={() => void artifactTools.addFile()}
          onremove={artifactTools.removeFile}
          oncreate={artifactTools.createAnchor}
          onupdate={artifactTools.updateAnchor}
          ondelete={artifactTools.deleteAnchor}
          grounding={session.pluginPick?.accepts('artifact') ? { prompt: session.pluginPick.prompt } : null}
          onselectannotation={(annotationId) => { pluginHost.deliverPick({ kind: 'artifact', annotationId }) }}
          entityLinks={entityTools.artifactEntityLinks}
          onlinkentity={entityTools.openEntityPickerForAnnotation}
          onunlinkentity={(annotationId, entityId) => store.unlinkEntity(annotationId, entityId)}
        />
        </div>
      {/if}
      <!-- Playback stays in reach on the Artifacts tab: its controls remain
           under the artifacts while the video tiles give up the pane. -->
      {#if media.mediaState}
        <VideoTileLayout controlsOnly={_mode === 'artifacts'} multiPlayer={media.multiPlayer} showVideoInfo={view.showVideoInfo} showDecodeDebug={view.showDecodeDebug} bind:speed={transport.mediaSpeed} playhead={session.playhead} displayPanels={plugins.mediaDisplayPanels} layoutToggles={_layoutToggles}>
          {#snippet tileTools()}
            {#if _showTools}
              <!-- The tool strip: one tool is in hand at a time, as in a drawing program. -->
              <div class="media-tools" role="toolbar" aria-label="Video tools" aria-orientation="vertical">
                <button class:active={!videoBoxes.drawMode} aria-pressed={!videoBoxes.drawMode} aria-label="Select tool" title="Select: click a box to select it, then move or resize it" onclick={() => { videoBoxes.drawMode = false }}>
                  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3 1.5v12l3.2-3 2 4.2 1.9-.9-2-4.1 4.4-.3z" fill="currentColor"/></svg>
                </button>
                <button class:active={videoBoxes.drawMode} aria-pressed={videoBoxes.drawMode} aria-label="Box tool" title="Box: drag on the video to draw a box at this frame. With a box selected, drawing continues it to this frame; Shift+drag starts a separate box." onclick={() => { videoBoxes.drawMode = true }}>
                  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="9" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>
                </button>
              </div>
            {/if}
          {/snippet}
        </VideoTileLayout>
      {/if}
      </div>
    </div>
    {#if _mode !== 'artifacts' && videoTracks.hasVizTracks}
      <label class="viz-toggle-overlay" title="Toggle track visualizations">
        <input type="checkbox" checked={videoTracks.vizEnabled} onchange={videoTracks.toggleTrackViz} />
        viz
      </label>
    {/if}
    {#if _mode !== 'artifacts' && videoTracks.focusedTrack}
      <label class="viz-toggle-overlay orient-toggle-overlay" title="Toggle the body-orientation gizmo for the focused track">
        <input type="checkbox" checked={videoTracks.orientEnabled} onchange={videoTracks.toggleOrient} />
        orient
      </label>
    {/if}
    {#if view.showTranscript}
      <div class="media-pane-resize" role="separator" aria-orientation="vertical" onpointerdown={startMediaPaneResize}></div>
    {/if}
  </div>
{/if}

<style>
  .media-pane {
    flex-shrink: 0;
    display: flex;
    flex-direction: row;
    background: #111;
    overflow: hidden;
    position: relative;
  }
  /* With the transcript hidden the media take the room it leaves. */
  .media-pane-wide { flex: 1; min-width: 0; }
  .media-pane-inner {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
  }
  /* Plugins' display panels above the artifact documents —
     same dark surface as the artifact viewer so they read as one section. */
  .artifact-displays {
    flex-shrink: 0; max-height: 45%; overflow: auto;
    display: flex; flex-direction: column; align-items: center;
    background: #111; border-bottom: 1px solid #333; padding: 4px 8px;
  }
  .media-pane-body { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; }
  .media-pane-artifacts { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; }
  .media-pane-artifacts > :global(.artifact-viewer) { flex: 1; min-height: 0; }
  /* Side by side: the videos (with the playback controls) on the left,
     the artifacts on the right. */
  .media-pane-split { flex-direction: row; }
  .media-pane-split > :global(.vtl) { order: -1; }
  .media-tools {
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 4px 3px;
    background: var(--color-bg-4);
    border-right: 1px solid var(--color-bg-5);
  }
  .media-tools button {
    width: 26px;
    height: 26px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--color-text-muted);
    cursor: pointer;
  }
  .media-tools button:hover { color: var(--color-text-2); background: var(--color-bg-2); }
  .media-tools button.active { color: var(--color-primary); background: var(--color-bg-0); border-color: var(--color-primary); }
  .media-pane-split > .media-pane-artifacts { border-left: 1px solid var(--color-border-strong); }
  /* The same tabs as the tool panel's. */
  .media-source-tabs {
    flex-shrink: 0;
    display: flex;
    border-bottom: 1px solid var(--color-bg-5);
    background: var(--color-bg-4);
  }
  .media-source-tabs button {
    flex: 1;
    padding: 0.58rem 0.2rem;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    font-size: var(--font-2xs);
    font-weight: 500;
    color: var(--color-text-muted);
    cursor: pointer;
    letter-spacing: 0.03em;
  }
  .media-source-tabs button:hover { color: var(--color-text-2); background: var(--color-bg-2); }
  .media-source-tabs button.active { color: var(--color-primary); border-bottom-color: var(--color-primary); background: var(--color-bg-0); }
  .viz-toggle-overlay {
    position: absolute;
    bottom: 6px;
    right: 8px;
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: var(--font-2xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: rgba(255,255,255,0.75);
    background: rgba(0,0,0,0.45);
    padding: 2px 6px 2px 4px;
    border-radius: var(--radius-xs);
    cursor: pointer;
    user-select: none;
    z-index: 10;
  }
  .orient-toggle-overlay { bottom: 28px; }
  .viz-toggle-overlay:hover { color: #fff; background: rgba(0,0,0,0.65); }
  .media-pane-resize {
    flex-shrink: 0;
    width: 5px;
    cursor: col-resize;
    background: var(--color-bg-5);
    border-right: 1px solid var(--color-border);
    box-shadow: 2px 0 4px rgba(0,0,0,0.10);
    transition: background 0.15s;
  }
  .media-pane-resize:hover { background: var(--color-primary); }
</style>
