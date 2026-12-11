<script module lang="ts">
  /** Something about the open file the user should look at. */
  export interface FileWarning {
    kind: 'pattern' | 'utterance' | 'group' | 'gap' | 'plugin' | 'alignment'
    message: string
    id?: string
  }
</script>

<script lang="ts">
  // The strip along the bottom: what mode the pointer is in (snap, an armed
  // slot fill, a timeline selection), background audio analysis progress,
  // zoom, and the count of file issues — with the issues list it opens.
  import { showCopied } from '../ui/copyToast.js'

  let {
    snapLabel,
    snapOff,
    annotationSnapMode,
    fill,
    selectionActive,
    selection,
    progress,
    fps,
    loopStopHint,
    hz,
    pxPerSec,
    warnings,
  }: {
    /** `snap:<mode>`, or the name of the channel being snapped to. */
    snapLabel: string
    snapOff: boolean
    annotationSnapMode: 'all' | 'same-lane' | 'none'
    /** A pattern slot waiting to be filled, or null. */
    fill: { slotLabel: string; anchorKind: string; tierName: string | null; error: string | null } | null
    /** A timeline drag-selection is being made or held. */
    selectionActive: boolean
    selection: { start: number; end: number } | null
    /** Background passes; one with null progress is not running. A total
     *  of 0 means "running, length unknown". */
    progress: Array<{ label: string; progress: { done: number; total: number } | null }>
    /** Timeline frame rate, when it is being shown. */
    fps: number | null
    /** How to stop the loop that is playing, or null when none is. */
    loopStopHint: string | null
    /** Spectrogram frequency under the pointer. */
    hz: number | null
    pxPerSec: number
    warnings: FileWarning[]
  } = $props()

  let showWarnings = $state(false)
  const annSnapSuffix = $derived(annotationSnapMode === 'same-lane' ? '·same' : annotationSnapMode === 'none' ? '·∅' : '')
</script>

<footer class="status-bar">
  <span class="status-logo"><span class="sl-bracket">[</span><span class="sl-m">m</span><span class="sl-u sl-oblique">u</span><span class="sl-m sl-oblique">m</span><span class="sl-o sl-oblique">o</span><span class="sl-bracket">]</span></span>
  <span class="status-snap" class:status-snap-off={snapOff} class:status-snap-ann={annotationSnapMode !== 'all'}>{snapLabel}{annSnapSuffix}</span>
  {#if fill}
    <span class="status-item status-fill" class:status-fill-error={!!fill.error}>
      {#if fill.error}
        {fill.error}
      {:else}
        Filling <strong>{fill.slotLabel}</strong>
        ({fill.anchorKind}{fill.tierName ? ` · ${fill.tierName}` : ''})
        — hover token/textlet · click line number for utterance · click timeline bar · Esc to cancel
      {/if}
    </span>
  {:else if selectionActive}
    <span class="status-item status-selection">
      {#if selection}<span
          class="status-ms-copy"
          role="button" tabindex="0"
          title="Double-click to copy"
          ondblclick={(e) => { const v = e.currentTarget.textContent ?? ''; void navigator.clipboard.writeText(v); showCopied(e.currentTarget) }}
        >{((selection.end - selection.start) * 1000).toFixed(0)} ms</span> · {/if}Enter to create · Esc to cancel
    </span>
  {/if}
  {#each progress as pass (pass.label)}
    {#if pass.progress !== null}
      {@const pct = pass.progress.total > 0 ? Math.round(pass.progress.done / pass.progress.total * 100) : null}
      <span class="status-spec">
        <span class="status-spec-label">{pass.label}</span>
        <span class="status-spec-track">
          {#if pct !== null}
            <span class="status-spec-fill" style="width:{pct}%"></span>
          {:else}
            <span class="status-spec-indeterminate"></span>
          {/if}
        </span>
        {#if pct !== null}<span class="status-spec-pct">{pct}%</span>{/if}
      </span>
    {/if}
  {/each}
  {#if fps !== null}
    <span class="status-fps">{fps} fps</span>
  {/if}
  {#if loopStopHint}
    <span class="status-loop-tip">{loopStopHint}</span>
  {/if}
  <span class="status-right">
    {#if hz !== null}
      <span class="status-hz">{Math.round(hz)} Hz</span>
    {/if}
    <span class="status-zoom">{pxPerSec.toFixed(1)} px/s</span>
    <button
      class="status-warn-btn"
      class:status-warn-active={warnings.length > 0}
      onclick={() => showWarnings = !showWarnings}
      title="{warnings.length} issue{warnings.length !== 1 ? 's' : ''}"
    >⚠ {warnings.length}</button>
  </span>
</footer>

{#if showWarnings}
  <button class="warn-backdrop" onclick={() => showWarnings = false} aria-label="Close"></button>
  <div class="warn-panel">
    <div class="warn-panel-header">
      <span>File issues</span>
      <button class="warn-close" aria-label="Close" onclick={() => showWarnings = false}>✕</button>
    </div>
    {#if warnings.length === 0}
      <div class="empty-state">No issues found.</div>
    {:else}
      <ul class="warn-list">
        {#each warnings as w (w.id ?? (w.kind + ':' + w.message))}
          <li class="warn-item warn-kind-{w.kind}">
            <span class="warn-kind-badge">{w.kind}</span>
            <span class="warn-msg">{w.message}</span>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
{/if}

<style>
  .status-bar {
    flex-shrink: 0;
    height: 22px;
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0 0.25rem;
    background: #1e1e1e;
    color: #ccc;
    font-size: var(--font-xs);
    overflow: hidden;
    white-space: nowrap;
  }

  .status-logo { font-family: 'LMMonoLt10', monospace; font-weight: bold; font-size: 1rem; letter-spacing: 0.03em; }
  .sl-m { color: #ff0000; }
  .sl-u { color: #f2ad00; }
  .sl-o { color: #00a08a; }
  .sl-bracket { color: #888; }
  .sl-oblique { font-style: oblique; }
  .status-item { display: flex; align-items: center; gap: 0.3rem; }

  .status-fill { color: #e8c97a; }
  .status-fill strong { color: #ffd97d; font-weight: 600; }
  .status-fill-error { color: #ff8a8a; }

  .status-selection { color: #7ab8e8; }
  .status-loop-tip  { color: #e8c97a; font-size: var(--font-2xs); font-weight: bold; }
  .status-fps  { font-variant-numeric: tabular-nums; color: #888; font-size: var(--font-2xs); }
  .status-right { display: flex; align-items: center; gap: 0.5rem; margin-left: auto; }
  .status-hz    { font-variant-numeric: tabular-nums; color: #aaa; font-size: var(--font-2xs); }
  .status-zoom  { font-variant-numeric: tabular-nums; color: #888; font-size: var(--font-2xs); }

  .status-spec {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: var(--font-xs);
    color: #aaa;
  }
  .status-spec-label { white-space: nowrap; }
  .status-spec-pct { font-variant-numeric: tabular-nums; min-width: 2.5ch; text-align: right; }
  .status-spec-track {
    width: 100px;
    height: 5px;
    background: rgba(255,255,255,0.1);
    border-radius: var(--radius-xs);
    overflow: hidden;
    position: relative;
  }
  .status-spec-fill {
    display: block;
    height: 100%;
    background: var(--color-primary);
    border-radius: var(--radius-xs);
    transition: width 0.15s ease;
  }
  .status-spec-indeterminate {
    display: block;
    position: absolute;
    top: 0; bottom: 0;
    width: 40%;
    background: var(--color-primary);
    border-radius: var(--radius-xs);
    animation: spec-indeterminate 1.2s ease-in-out infinite;
  }
  @keyframes spec-indeterminate {
    0%   { left: -40% }
    100% { left: 100% }
  }

  .status-warn-btn {
    padding: 0 0.5rem;
    height: 100%;
    border: none;
    border-radius: 0;
    background: transparent;
    color: var(--color-text-3);
    font-size: var(--font-2xs);
    font-family: inherit;
    cursor: pointer;
    letter-spacing: 0.03em;
  }
  .status-warn-btn:hover { background: #333; }
  .status-warn-btn.status-warn-active { color: var(--color-status-warn); }

  .warn-backdrop {
    position: fixed; inset: 0; z-index: 399;
    background: transparent; border: none; padding: 0; cursor: default;
  }

  .warn-panel {
    position: fixed;
    bottom: 22px;
    right: 0;
    z-index: 400;
    width: 420px;
    max-height: 320px;
    background: var(--color-bg-0);
    border: 1px solid var(--color-border);
    border-bottom: none;
    border-radius: var(--radius-md) 6px 0 0;
    box-shadow: 0 -4px 16px rgba(0,0,0,0.12);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .warn-panel-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.35rem 0.75rem;
    background: var(--color-bg-2);
    border-bottom: 1px solid var(--color-border-strong);
    font-size: var(--font-xs);
    font-weight: 600;
    color: var(--color-text-2);
    flex-shrink: 0;
  }

  .warn-close {
    padding: 0 0.3rem;
    border: none;
    background: transparent;
    color: var(--color-text-placeholder);
    cursor: pointer;
    font-size: var(--font-sm);
    line-height: 1;
  }
  .warn-close:hover { color: var(--color-text-2); }

  .warn-list {
    list-style: none;
    margin: 0;
    padding: 0.3rem 0;
    overflow-y: auto;
  }

  .warn-item {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    padding: 0.3rem 0.75rem;
    font-size: var(--font-sm);
    border-bottom: 1px solid var(--color-bg-3);
    color: var(--color-text-1);
  }
  .warn-item:last-child { border-bottom: none; }

  .warn-kind-badge {
    flex-shrink: 0;
    font-size: var(--font-2xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    padding: 0.1rem 0.35rem;
    border-radius: var(--radius-xs);
    background: #f0e8d0;
    color: #a06000;
  }
  .warn-kind-pattern .warn-kind-badge { background: #e8eeff; color: #3060c0; }
  .warn-kind-utterance .warn-kind-badge { background: #eef8e8; color: #3a7020; }
  .warn-kind-plugin .warn-kind-badge { background: #fff3e0; color: #a05a00; }
  .warn-kind-group .warn-kind-badge { background: #f8e8f0; color: #902060; }
  .warn-kind-gap .warn-kind-badge { background: #fee2e2; color: #991b1b; }

  .warn-msg { flex: 1; line-height: 1.4; }

  .status-snap {
    font-variant-numeric: tabular-nums;
    font-size: var(--font-2xs);
    color: var(--color-active);
  }
  .status-snap-off { color: var(--color-text-faint); }
  .status-snap-ann { color: #e8c97a; }

  .status-ms-copy { cursor: copy; border-radius: var(--radius-2xs); }
  .status-ms-copy:hover { background: rgba(255, 255, 255, 0.12); }
</style>
