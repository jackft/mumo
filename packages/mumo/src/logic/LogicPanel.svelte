<script lang="ts">
  // Every interpretation in the document, in time order (symbolic-state.md
  // §5.3/§5.4's notebook cells). Named cells form a reactive dependency
  // graph independent of their visual order or grounding time. This is the one
  // place a cell's code actually gets written/changed — the transcript has
  // no interpretation display at all, only the optional grounding mark
  // (RepresentationLayer renders mentions only). Every row has its own
  // persistent, always-mounted CodeMirror view (no click-to-activate):
  // moving focus to another cell autosaves the one you left, same as a
  // real notebook. A cell can exist before it's grounded to a transcript
  // span at all (unanchored cells sort last) — "Anchor…" arms
  // grounding, then the very next transcript selection attaches to it
  // directly (mouseup, no menu click — same idiom as pattern slot-filling).
  import type { ID } from '@mumo/core'
  import type { EpistemicStatus, ExpressionGraph, SymbolicProvenanceRelation } from '@mumo/symbolic'
  import { createCalculusEditorView, selectAll } from '@mumo/editor'
  import type { LogicRow, LogicRelationTarget } from './types.js'
  import ComputationGraphView from './ComputationGraph.svelte'
  import { formatLogicTime } from './time-format.js'
  import { SvelteMap } from 'svelte/reactivity'

  const {
    rows, onCommit, onAddCell, onGroundCell, onCancelGround, onDeleteCell,
    onScrollToGrounding, onSeekToTime, onNavigateAnnotation, onHoverMark, onAcceptAttribution, onSetEpistemicStatus,
    onAddRelation, onRemoveRelation, onGroundCellInArtifact, graph, relationTargets, pendingGroundAnnId = null, autoFocusCellId = null,
  }: {
    rows: LogicRow[]
    onCommit: (id: ID, source: string) => string | null
    onAddCell: () => void
    onGroundCell: (id: ID) => void
    onCancelGround: () => void
    onDeleteCell: (id: ID) => void
    onScrollToGrounding: (markId: string, atSeconds: number) => void
    onSeekToTime: (atSeconds: number) => void
    onNavigateAnnotation: (id: ID, atSeconds?: number) => void
    onHoverMark: (markId: string | null) => void
    onAcceptAttribution: (id: ID, type: 'performed-by' | 'expressed-by', targetId: ID) => void
    onSetEpistemicStatus: (id: ID, status: EpistemicStatus) => void
    onAddRelation: (source: ID, type: SymbolicProvenanceRelation, target: ID) => void
    onRemoveRelation: (relationId: ID) => void
    onGroundCellInArtifact: (id: ID, type: 'supported-by' | 'challenged-by') => void
    graph: ExpressionGraph
    relationTargets: LogicRelationTarget[]
    pendingGroundAnnId?: ID | null
    autoFocusCellId?: ID | null
  } = $props()

  const errorsById = new SvelteMap<ID, string>()
  const cmViewsById = new SvelteMap<ID, ReturnType<typeof createCalculusEditorView>>()
  let viewMode = $state<'notebook' | 'graph'>('notebook')

  const relationSpecs: Array<{ type: SymbolicProvenanceRelation; label: string; targets: 'actors' | 'evidence' }> = [
    { type: 'performed-by', label: 'performed by', targets: 'actors' },
    { type: 'expressed-by', label: 'expressed by', targets: 'actors' },
    { type: 'supported-by', label: 'supported by', targets: 'evidence' },
    { type: 'challenged-by', label: 'challenged by', targets: 'evidence' },
  ]

  // A freshly-created OR just-grounded cell grabs focus the moment this
  // fires. Grounding in particular moves a cell to its real chronological
  // position — often far from where it was sitting (last, unanchored) —
  // so without an explicit scrollIntoView (not just relying on focus's
  // own scroll behavior, which isn't reliable across this panel's own
  // nested scroll container) it can silently vanish from view even
  // though the grounding itself succeeded.
  $effect(() => {
    if (!autoFocusCellId) return
    const view = cmViewsById.get(autoFocusCellId)
    if (!view) return
    view.dom.closest('.cell')?.scrollIntoView({ block: 'center' })
    view.focus()
    selectAll(view)
  })

  function setError(id: ID, message: string | null): void {
    if (message) errorsById.set(id, message)
    else errorsById.delete(id)
  }

  function commitRow(id: ID, view: ReturnType<typeof createCalculusEditorView>): boolean {
    const error = onCommit(id, view.state.doc.toString())
    setError(id, error)
    if (error) view.focus()
    return error === null
  }

  /** Mounts a persistent CodeMirror editor for one row (Svelte's use:
   *  action — same imperative-mount idiom StatePanel.svelte already uses).
   *  `row` is only read at mount time — later reactive updates to the row
   *  (e.g. recomputed output after a DIFFERENT cell changes) must never
   *  clobber in-progress typing here, so this deliberately does not
   *  re-run on prop change (no `update()` returned). */
  function editorMount(el: HTMLElement, row: LogicRow) {
    let currentRow = row
    let lastSyncedSource = row.source
    const commitCurrent = (): void => {
      if (commitRow(currentRow.id, view)) lastSyncedSource = view.state.doc.toString()
    }
    const view = createCalculusEditorView({
      parent: el,
      doc: row.source,
      onCommit: commitCurrent,
      onCancel: () => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: currentRow.source } }),
      onBlur: commitCurrent,
    })
    cmViewsById.set(row.id, view)
    return {
      update(nextRow: LogicRow) {
        currentRow = nextRow
        const currentSource = view.state.doc.toString()
        // Apply undo/redo/remote updates unless they would overwrite active,
        // unsaved typing. Once that typing is committed, sources converge.
        if (currentSource === lastSyncedSource || !view.hasFocus) {
          if (currentSource !== nextRow.source) {
            view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: nextRow.source } })
          }
          lastSyncedSource = nextRow.source
        }
      },
      destroy() {
        cmViewsById.delete(row.id)
        view.destroy()
      },
    }
  }

  function selectGraphCell(id: ID): void {
    const row = rows.find(candidate => candidate.id === id)
    const view = cmViewsById.get(id)
    view?.dom.closest('.cell')?.scrollIntoView({ block: 'center' })
    if (row?.markId && row.atSeconds !== null) onScrollToGrounding(row.markId, row.atSeconds)
    else if (row?.atSeconds !== null && row?.atSeconds !== undefined) onSeekToTime(row.atSeconds)
  }

  function navigateRowTime(event: MouseEvent, row: LogicRow): void {
    event.preventDefault()
    // A drag across the timestamp is a copy/select action, not a seek.
    if (window.getSelection()?.toString()) return
    if (row.atSeconds === null) return
    if (row.markId) onScrollToGrounding(row.markId, row.atSeconds)
    else onSeekToTime(row.atSeconds)
  }

  function moveViewTab(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    viewMode = viewMode === 'notebook' ? 'graph' : 'notebook'
    const tabs = (event.currentTarget as HTMLElement).parentElement
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    tabs?.[viewMode === 'notebook' ? 0 : 1]?.focus()
  }

  function addSelectedRelation(source: ID, type: SymbolicProvenanceRelation, select: HTMLSelectElement): void {
    if (select.value) onAddRelation(source, type, select.value)
    select.value = ''
  }

</script>

<div class="logic-panel" class:graph-mode={viewMode === 'graph'}>
  <div class="logic-subtabs" role="tablist" aria-label="Logic views">
    <button
      type="button" role="tab" id="logic-notebook-tab"
      aria-selected={viewMode === 'notebook'} tabindex={viewMode === 'notebook' ? 0 : -1}
      class:active={viewMode === 'notebook'}
      onclick={() => viewMode = 'notebook'} onkeydown={moveViewTab}
    >Notebook</button>
    <button
      type="button" role="tab" id="logic-graph-tab"
      aria-selected={viewMode === 'graph'} tabindex={viewMode === 'graph' ? 0 : -1}
      class:active={viewMode === 'graph'}
      onclick={() => viewMode = 'graph'} onkeydown={moveViewTab}
    >Transformations</button>
  </div>

  {#if pendingGroundAnnId}
    <div class="ground-banner">
      Select text in the transcript to anchor this cell.
      <button class="cancel-ground" onclick={onCancelGround}>Cancel</button>
    </div>
  {/if}

  {#if viewMode === 'graph'}
    <ComputationGraphView {graph} {rows} onSelectCell={selectGraphCell} onNavigateTime={onSeekToTime} onNavigateAnnotation={onNavigateAnnotation} />
  {:else}
    {#if rows.length === 0}
      <p class="empty">No interpretations in this document yet.</p>
      <button class="add-cell" onclick={onAddCell}>+ Add cell</button>
    {/if}

    {#each rows as row (row.id)}
    <div
      class="cell"
      role="group"
      onmouseenter={() => row.markId && onHoverMark(row.markId)}
      onmouseleave={() => onHoverMark(null)}
    >
      <div class="cell-head">
        {#if row.atSeconds !== null}
          <span class="participant">{row.participant}</span>
          <a class="t" href={`#time-${row.atSeconds}`} title="Select this timecode, or click to navigate" onclick={(event) => navigateRowTime(event, row)}>{formatLogicTime(row.atSeconds)}</a>
          <button class="ground" onclick={() => onGroundCell(row.id)}>Re-anchor…</button>
        {:else}
          <span class="unanchored">unanchored</span>
          <button class="ground" onclick={() => onGroundCell(row.id)}>Anchor…</button>
        {/if}
        <button class="delete" title="Delete cell" onclick={() => onDeleteCell(row.id)}>×</button>
      </div>
      {#if row.anchoredText}
        <div class="anchored-text">"{row.anchoredText}"</div>
      {/if}

      <div class="input" use:editorMount={row}></div>
      {#if errorsById.get(row.id)}<div class="edit-error">{errorsById.get(row.id)}</div>{/if}

      <div class="output">
        {#if row.output}
          <div class="out-line" class:error={row.output.error !== undefined}>{row.name ? `${row.name} = ` : ''}{row.output.error ?? row.output.value}</div>
        {/if}
      </div>
      <details class="relations">
        <summary>Provenance</summary>
        <div class="metadata">
          <select value={row.epistemicStatus} onchange={(event) => onSetEpistemicStatus(row.id, event.currentTarget.value as EpistemicStatus)} aria-label="Epistemic status">
            <option value="unspecified">status unspecified</option>
            <option value="observed">observed</option>
            <option value="inferred">inferred</option>
            <option value="hypothesis">hypothesis</option>
          </select>
          {#if row.suggestedParticipantId && !row.relations['expressed-by'].some(relation => relation.targetId === row.suggestedParticipantId)}
            <button onclick={() => onAcceptAttribution(row.id, 'expressed-by', row.suggestedParticipantId!)}>+ expressed by {row.participant}</button>
          {/if}
          {#if row.suggestedParticipantId && !row.relations['performed-by'].some(relation => relation.targetId === row.suggestedParticipantId)}
            <button onclick={() => onAcceptAttribution(row.id, 'performed-by', row.suggestedParticipantId!)}>+ performed by {row.participant}</button>
          {/if}
          <button onclick={() => onGroundCellInArtifact(row.id, 'supported-by')}>+ artifact support…</button>
          <button onclick={() => onGroundCellInArtifact(row.id, 'challenged-by')}>+ artifact challenge…</button>
        </div>
        <div class="relation-list">
          {#each relationSpecs as spec (spec.type)}
            <div class="relation-editor">
              <span>{spec.label}</span>
              <div class="relation-values">
                {#each row.relations[spec.type] as relation (relation.id)}
                  <button class="relation-chip" title={`Remove ${spec.label} ${relation.label}`} onclick={() => onRemoveRelation(relation.id)}>
                    {relation.label} <span aria-hidden="true">×</span>
                  </button>
                {/each}
              </div>
              <select value="" aria-label={`Add ${spec.label}`} onchange={(event) => addSelectedRelation(row.id, spec.type, event.currentTarget)}>
                <option value="">add…</option>
                {#if spec.targets === 'actors'}
                  {#each relationTargets.filter(target => (target.kind === 'participant' || target.kind === 'entity' || target.kind === 'artifact') && !row.relations[spec.type].some(relation => relation.targetId === target.id)) as target (target.id)}
                    <option value={target.id}>{target.label} ({target.kind})</option>
                  {/each}
                {:else}
                  {#each relationTargets.filter(target => target.id !== row.id && !row.relations[spec.type].some(relation => relation.targetId === target.id)) as target (target.id)}
                    <option value={target.id}>{target.label} ({target.kind})</option>
                  {/each}
                {/if}
              </select>
            </div>
          {/each}
        </div>
      </details>
      {#each row.diagnostics as diagnostic (`${diagnostic.code}:${diagnostic.message}`)}
        <div class="diagnostic" class:error={diagnostic.severity === 'error'}>⚠ {diagnostic.message}</div>
      {/each}
    </div>
    {/each}
    {#if rows.length > 0}<button class="add-cell" onclick={onAddCell}>+ Add cell</button>{/if}
  {/if}
</div>

<style>
  .logic-panel { box-sizing: border-box; padding: 8px 10px; font-size: 13px; height: 100%; min-height: 0; }
  .logic-panel:not(.graph-mode) { overflow-y: auto; }
  .logic-panel.graph-mode { display: flex; flex-direction: column; overflow: hidden; }
  .logic-subtabs {
    position: sticky; top: -8px; z-index: 20;
    display: flex; flex-shrink: 0; margin: -8px -10px 8px;
    background: var(--color-bg-4, #e8e8e8);
    border-bottom: 1px solid var(--color-bg-5, #d8d8d8);
  }
  .logic-subtabs button {
    flex: 1; padding: 6px 8px 5px; border: 0; border-bottom: 2px solid transparent;
    border-radius: 0; background: transparent; color: var(--color-text-muted, #999);
    font-size: 11px; font-weight: 500; cursor: pointer;
  }
  .logic-subtabs button:hover { color: var(--color-text-2, #444); background: var(--color-bg-2, #f5f5f5); }
  .logic-subtabs button.active {
    color: var(--color-primary, #5BBCD6); border-bottom-color: var(--color-primary, #5BBCD6);
    background: var(--color-bg-0, #fff); font-weight: 600;
  }
  .empty { color: var(--color-text-muted); font-size: 12.5px; line-height: 1.5; }

  .add-cell {
    font-size: 11.5px; padding: 4px 8px; border-radius: 0;
    border: 1px solid var(--color-border-strong, #999); background: var(--color-bg-0, #fff); cursor: pointer;
  }
  .add-cell:hover { border-color: var(--color-primary, #5BBCD6); color: var(--color-primary, #5BBCD6); }

  .ground-banner {
    display: flex; align-items: center; gap: 8px; margin-bottom: 8px;
    padding: 6px 8px; font-size: 11.5px; border-radius: 0;
    background: var(--color-bg-4, #e8e8e8); border: 1px solid var(--color-border-strong, #999);
  }
  .cancel-ground {
    margin-left: auto; font-size: 11px; padding: 2px 6px; border-radius: 0;
    border: 1px solid var(--color-border-strong, #999); background: var(--color-bg-0, #fff); cursor: pointer;
  }

  .cell {
    padding: 8px 4px; border-bottom: 1px solid var(--color-border, rgba(128,128,128,.15));
  }

  .cell-head {
    display: flex; gap: 8px; align-items: baseline; margin-bottom: 4px;
    font-size: 10.5px; text-transform: uppercase; letter-spacing: .04em; color: var(--color-text-2, #444);
  }
  .cell-head .participant { font-weight: 700; }
  .cell-head .unanchored { font-style: italic; }
  .cell-head .t, .cell-head .ground, .cell-head .delete {
    font-family: var(--font-logic, 'CMU Typewriter Text', ui-monospace, monospace); text-transform: none; letter-spacing: 0;
    background: none; border: none; padding: 0; cursor: pointer; color: var(--color-text-2, #444); font-size: inherit;
  }
  .cell-head .t { user-select: text; cursor: text; text-decoration: none; }
  .cell-head .t:focus-visible { outline: 1px solid var(--color-primary, #5BBCD6); outline-offset: 2px; }
  .cell-head .t:hover, .cell-head .ground:hover { color: var(--color-primary, #5BBCD6); text-decoration: underline; }
  .cell-head .delete { margin-left: auto; font-size: 13px; }
  .cell-head .delete:hover { color: var(--color-danger, #c0392b); }
  /* A plain summary of WHAT this cell is grounded to — the actual
     transcript words under the mark, not a relation name. */
  .anchored-text {
    font: italic 500 12px/1.4 var(--font-dialogue, 'CMU Serif', Georgia, serif); color: var(--color-text-2, #444);
    margin-bottom: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .metadata { display: flex; flex-wrap: wrap; gap: 4px; margin: 3px 0 5px; }
  .metadata select, .metadata button { font-size: 10.5px; border: 1px solid var(--color-border, #ccc); background: var(--color-bg-0, #fff); }
  .metadata button { cursor: pointer; }
  .relations { margin: 5px 0 0; font-size: 10.5px; color: var(--color-text-muted); }
  .relations summary { cursor: pointer; }
  .relation-list { display: grid; gap: 5px; padding: 5px 0; }
  .relation-editor { display: grid; grid-template-columns: 82px minmax(0, 1fr) 90px; gap: 5px; align-items: start; }
  .relation-editor select { min-width: 0; font-size: 10.5px; }
  .relation-values { display: flex; flex-wrap: wrap; gap: 3px; }
  .relation-chip { border: 1px solid var(--color-border, #ccc); background: var(--color-bg-0, #fff); font-size: 10.5px; cursor: pointer; }

  /* Input — the cell's source, re-parseable (const/let kept). Always a
     real, persistently-mounted CodeMirror view (@mumo/editor's
     calculus-editor, the same one the old inline chip used). */
  .input {
    font-family: var(--font-logic, 'CMU Typewriter Text', ui-monospace, monospace); font-size: 11.5px; line-height: 1.5;
    padding: 0; border-radius: 0; border: 1px solid var(--color-border-strong, #999);
    background: var(--color-bg-0, #fff);
  }
  .input:hover, .input:has(:global(.cm-focused)) { border-color: var(--color-primary, #5BBCD6); }
  .edit-error { color: var(--color-danger, #c0392b); font-size: 11px; padding: 2px 6px; }

  /* Output — a separate block below the input (Jupyter's Out[] idiom),
     not inline with a "→" arrow: one line per named binding's value, plus
     the trailing result if the cell has one. */
  .output { margin-top: 4px; padding: 4px 6px; border-left: 2px solid var(--color-border, #ddd); }
  .out-line {
    font-family: var(--font-logic, 'CMU Typewriter Text', ui-monospace, monospace); font-size: 11.5px; line-height: 1.5;
    white-space: pre-wrap; word-break: break-word;
  }
  .out-line.error { color: var(--color-danger, #c0392b); }
  .diagnostic { margin-top: 4px; padding: 3px 5px; font-size: 10.5px; color: #8a5a00; background: color-mix(in srgb, #d99000 10%, transparent); }
  .diagnostic.error { color: var(--color-danger, #c0392b); background: color-mix(in srgb, #c0392b 8%, transparent); }

  /* Token highlight classes — calculus-editor.ts's HighlightStyle maps
     @codemirror/lang-javascript's real JS grammar onto these; this is the
     only place in the app a calculus term is actually edited now, so this
     is where the highlight colors live (not @mumo/editor, which no longer
     mounts CodeMirror anywhere). */
  :global(.cm-calc-keyword) { color: var(--color-syntax-keyword, #a626a4); font-weight: 600; }
  :global(.cm-calc-variable) { color: var(--color-text-1, #222); }
  :global(.cm-calc-number) { color: var(--color-syntax-number, #986801); }
  :global(.cm-calc-string) { color: var(--color-syntax-string, #50a14f); }
  :global(.cm-calc-operator) { color: var(--color-syntax-operator, #0184bc); }
  :global(.cm-calc-bracket) { color: var(--color-text-2, #666); }
  :global(.cm-calc-punctuation) { color: var(--color-text-2, #666); }
</style>
