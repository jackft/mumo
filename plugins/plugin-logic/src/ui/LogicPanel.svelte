<script lang="ts">
  // Every interpretation in the document, in time order (symbolic-state.md
  // §5.3/§5.4's notebook cells). Named cells form a reactive dependency
  // graph independent of their visual order or anchor time. This is the one
  // place a cell's code actually gets written/changed — the transcript has
  // no interpretation display at all, only the optional anchor mark
  // (RepresentationLayer renders mentions only). Every row has its own
  // persistent, always-mounted CodeMirror view (no click-to-activate):
  // moving focus to another cell autosaves the one you left, same as a
  // real notebook. A cell can exist before it's anchored to a transcript
  // span at all (unanchored cells sort last) — "Anchor…" arms
  // anchoring, then the very next transcript selection attaches to it
  // directly (mouseup, no menu click — same idiom as pattern slot-filling).
  // ("Grounding" is reserved for the common-ground vocabulary: grounding
  // acts, ratification, the CG measure — never transcript attachment.)
  import type { ID } from '@mumo/core'
  import type { EpistemicStatus, GroundingActKind, SymbolicProvenanceRelation } from '@mumo/core'
  import { createCalculusEditorView, selectAll } from '@mumo/editor'
  import type { CellFillMode } from '../types.js'
  import type { LogicAct, LogicActions, LogicRow, LogicRelationRef, LogicRelationTarget } from '../index.js'
  import ComputationGraphView from './ComputationGraph.svelte'
  import { formatLogicTime } from '../index.js'
  import { SvelteMap, SvelteSet } from 'svelte/reactivity'

  const {
    rows, actions, dependencies, relationTargets,
    cellFillMode = null, autoFocusCellId = null, policyNote = null,
  }: {
    rows: LogicRow[]
    /** What "in common ground" means for this document, in words. */
    policyNote?: { text: string; warning: string | null } | null
    actions: LogicActions
    dependencies: ReadonlyMap<string, readonly string[]>
    relationTargets: LogicRelationTarget[]
    cellFillMode?: CellFillMode | null
    autoFocusCellId?: ID | null
  } = $props()

  let panelEl = $state<HTMLDivElement | null>(null)
  const errorsById = new SvelteMap<ID, string>()
  const cmViewsById = new SvelteMap<ID, ReturnType<typeof createCalculusEditorView>>()
  let viewMode = $state<'notebook' | 'graph'>('notebook')
  const VIEW_MODES = ['notebook', 'graph'] as const

  // The ANALYST's evidence about the proposition — distinct from the
  // participants' grounding acts. Filled the same arm-then-click way a
  // pattern slot is: "+ add" arms cellFillMode, then one transcript
  // selection/token/utterance, artifact region, or click on another
  // proposition fulfills it and disarms.
  /** Traum's grounding acts (Traum 1994), named for analysts. An
   *  introduction or acknowledgement may also replace another proposition
   *  (Traum's repair by the other party), so those two come in a plain and
   *  a "replacing…" form; the second asks which proposition. */
  const ACT_CHOICES: Array<{ value: string; label: string }> = [
    { value: 'introduce', label: 'introduce' },
    { value: 'introduce+replace', label: 'introduce, replacing…' },
    { value: 'acknowledge', label: 'acknowledge' },
    { value: 'acknowledge+replace', label: 'acknowledge, replacing…' },
    { value: 'trouble', label: 'signal trouble' },
    { value: 'reject', label: 'reject' },
  ]
  const ACT_LABEL: Record<GroundingActKind, string> = { introduce: 'introduce', acknowledge: 'acknowledge', trouble: 'signal trouble', reject: 'reject' }
  const ACT_HELP = [
    'introduce — puts the proposition forward (Traum: initiate)',
    'acknowledge — shows it was understood and taken up',
    '…, replacing — also supersedes another proposition, which is dropped for them (Traum: repair)',
    'signal trouble — "wait, which seven?": not grounded for them until they acknowledge it later (Traum: request repair)',
    'reject — understood it and does not accept it',
  ].join('\n')
  /** Acts switched to a "replacing…" choice whose proposition is not picked yet. */
  const replacingActIds = new SvelteSet<ID>()

  function setActChoice(act: LogicAct, value: string): void {
    const [kind, replace] = value.split('+') as [GroundingActKind, string | undefined]
    if (replace) {
      replacingActIds.add(act.annId)
      actions.updateAct(act.annId, { act: kind })
    } else {
      replacingActIds.delete(act.annId)
      actions.updateAct(act.annId, { act: kind, replaces: null })
    }
  }

  /** Analyst evidence as ONE list in time order, each item knowing whether
   *  it is for or against. */
  function supportingEvidence(row: LogicRow): Array<{ type: 'supported-by' | 'challenged-by'; relation: LogicRelationRef }> {
    return (['supported-by', 'challenged-by'] as const)
      .flatMap(type => row.relations[type].map(relation => ({ type, relation })))
      .sort((left, right) => (left.relation.atSeconds ?? Infinity) - (right.relation.atSeconds ?? Infinity)
        || left.relation.id.localeCompare(right.relation.id))
  }

  // A freshly-created OR just-anchored cell grabs focus the moment this
  // fires. Anchoring in particular moves a cell to its real chronological
  // position — often far from where it was sitting (last, unanchored) —
  // so without an explicit scrollIntoView (not just relying on focus's
  // own scroll behavior, which isn't reliable across this panel's own
  // nested scroll container) it can silently vanish from view even
  // though the anchoring itself succeeded.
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
    const error = actions.commit(id, view.state.doc.toString())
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
      // Layered Esc while focus is inside the cell editor (CodeMirror
      // swallows the keydown, so the window handler never sees it): an
      // armed fill cancels FIRST (Esc is its cancel everywhere) — and only a
      // second Esc reverts in-progress typing.
      onCancel: () => {
        if (cellFillMode) { actions.cancelFill(); return }
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: currentRow.source } })
      },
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
    if (row?.markId && row.atSeconds !== null) actions.scrollToAnchor(row.markId, row.atSeconds)
    else if (row?.atSeconds !== null && row?.atSeconds !== undefined) actions.seek(row.atSeconds)
  }

  function navigateRowTime(event: MouseEvent, row: LogicRow): void {
    event.preventDefault()
    // A drag across the timestamp is a copy/select action, not a seek.
    if (window.getSelection()?.toString()) return
    if (row.atSeconds === null) return
    if (row.markId) actions.scrollToAnchor(row.markId, row.atSeconds)
    else actions.seek(row.atSeconds)
  }

  function moveViewTab(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const step = event.key === 'ArrowRight' ? 1 : -1
    const index = (VIEW_MODES.indexOf(viewMode) + step + VIEW_MODES.length) % VIEW_MODES.length
    viewMode = VIEW_MODES[index]!
    const tabs = (event.currentTarget as HTMLElement).parentElement
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    tabs?.[index]?.focus()
  }


  /** Clicking a cell's head while a relation-fill is armed on a DIFFERENT
   *  cell links this cell in as evidence — same idiom as clicking another
   *  pattern's gutter bracket to fill a pattern-anchored slot. Clicks on
   *  the head's own buttons/links (timestamp, re-anchor, delete) are left
   *  alone. */
  function handleCellHeadClick(event: MouseEvent, id: ID): void {
    if ((event.target as HTMLElement).closest('button, a, select, label')) return
    if (cellFillMode?.kind !== 'relation' || cellFillMode.cellId === id) return
    actions.fillRelationWithCell(id)
  }

  /** Rolling up a section disarms a fill armed inside it — its controls
   *  would otherwise be hidden while the mode stays live. */
  function handleProvenanceToggle(event: Event & { currentTarget: HTMLDetailsElement }, rowId: ID): void {
    if (event.currentTarget.open) return
    if (cellFillMode?.kind === 'relation' && cellFillMode.cellId === rowId) actions.cancelFill()
  }

  function handleGroundingToggle(event: Event & { currentTarget: HTMLDetailsElement }, rowId: ID): void {
    if (event.currentTarget.open) return
    if (cellFillMode?.kind === 'act' && cellFillMode.cellId === rowId) actions.cancelFill()
  }

  /** Acknowledging actions grouped by tier and time-ordered within each —
   *  several actions from the SAME lane (e.g. button-presses) read as one
   *  sequence ("7 → 4 → 2 → 3"), not an unordered pile. */
  function actionSequences(actions: LogicRelationRef[]): Array<{ tierId: string; tierName: string; actions: LogicRelationRef[] }> {
    const byTier = new Map<string, { tierId: string; tierName: string; actions: LogicRelationRef[] }>()
    for (const action of actions) {
      const tierId = action.tierId ?? ''
      const seq = byTier.get(tierId) ?? { tierId, tierName: action.tierName ?? 'other', actions: [] }
      seq.actions.push(action)
      byTier.set(tierId, seq)
    }
    for (const seq of byTier.values()) seq.actions.sort((a, b) => (a.atSeconds ?? Infinity) - (b.atSeconds ?? Infinity))
    return [...byTier.values()].sort((a, b) => a.tierName.localeCompare(b.tierName))
  }


  /** One-line digests for the COLLAPSED sections. */
  function analysisDigest(row: LogicRow): string {
    const parts: string[] = []
    if (row.relations['supported-by'].length > 0) parts.push(`${row.relations['supported-by'].length} supporting`)
    if (row.relations['challenged-by'].length > 0) parts.push(`${row.relations['challenged-by'].length} contradicting`)
    return parts.join(' · ')
  }

  function groundingDigest(row: LogicRow): string {
    const counts = new Map<string, number>()
    for (const act of row.acts) {
      const key = act.replacedBy ? 'replaced' : ACT_LABEL[act.act]
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return [...counts].map(([key, count]) => `${count} ${key}`).join(' · ')
  }

  /** What an act consisted of, as plain text (tooltips, titles). */
  function actSummary(act: LogicAct): string {
    const how = { introduce: 'introduced', acknowledge: 'acknowledged', trouble: 'signalled trouble', reject: 'rejected' }[act.act]
    return `${how}${act.mode === 'done' ? ' by doing' : ''}${act.atSeconds === null ? '' : ` ${formatLogicTime(act.atSeconds)}`}`
  }

  /** Acts in time order with untimed ones LAST — so a new, empty piece of
   *  evidence appears right above the button that made it. (The model
   *  itself treats untimed as "before everything".) */
  function displayActs(row: LogicRow): LogicAct[] {
    return [...row.acts.filter(act => act.atSeconds !== null), ...row.acts.filter(act => act.atSeconds === null)]
  }

  /** Jump to where an act happened: its transcript span, else its time
   *  (the first cited action), else nowhere (untimed). */
  function navigateAct(act: LogicAct): void {
    if (act.markId && act.atSeconds !== null) actions.scrollToAnchor(act.markId, act.atSeconds)
    else if (act.evidenceActions[0]) actions.navigateAnnotation(act.evidenceActions[0].targetId, act.atSeconds ?? undefined)
    else if (act.atSeconds !== null) actions.seek(act.atSeconds)
  }

  /** Click-to-inspect for any cited annotation/cell (evidence, acknowledging
   *  actions) — same generic jump App.svelte's actions.navigateAnnotation already
   *  does for the Transformations graph (seeks time, scrolls to the
   *  transcript mark, or opens the artifact pane, whichever the target
   *  actually has). Clicks on the row's own remove (×) button don't navigate. */
  function navigateRelation(event: MouseEvent, relation: LogicRelationRef): void {
    if ((event.target as HTMLElement).closest('button')) return
    actions.navigateAnnotation(relation.targetId, relation.atSeconds)
  }

</script>

<div class="logic-panel" class:graph-mode={viewMode === 'graph'} bind:this={panelEl}>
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

  {#if policyNote && rows.some(row => row.acts.length > 0)}
    <p class="logic-policy">
      {policyNote.text}
      {#if policyNote.warning}<span class="logic-policy-warning">{policyNote.warning}</span>{/if}
    </p>
  {/if}

  {#if viewMode === 'graph'}
    <ComputationGraphView {dependencies} {rows} onSelectCell={selectGraphCell} onNavigateTime={actions.seek} onNavigateAnnotation={actions.navigateAnnotation} />
  {:else}
    {#if rows.length === 0}
      <p class="empty">No interpretations in this document yet.</p>
    {/if}
    {#each rows as row (row.id)}
      {@render cell(row)}
    {/each}
    <button class="add-btn add-cell" onclick={actions.addCell}>+ Add proposition</button>
  {/if}
</div>

{#snippet cell(row: LogicRow)}
  {@const isFillTarget = cellFillMode?.kind === 'relation' && cellFillMode.cellId !== row.id}
  <div
    class="cell"
    class:fill-target={isFillTarget}
    class:suggested={row.pending}
    data-cell-id={row.id}
    role="group"
    onmouseenter={() => row.markId && actions.hoverMark(row.markId)}
    onmouseleave={() => actions.hoverMark(null)}
  >
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div class="cell-head" onclick={(event) => handleCellHeadClick(event, row.id)}>
      {#if row.pending}
        <span class="suggested-badge" title="This cell is a pending suggestion — it becomes real when accepted in the Suggestions panel">suggested</span>
      {/if}
      <!-- A proposition has no anchor of its own: it sits where its first
           grounding block is. -->
      {#if row.atSeconds !== null}
        <a class="t" href={`#time-${row.atSeconds}`} title="When it was first grounded — select this timecode, or click to navigate" onclick={(event) => navigateRowTime(event, row)}>{formatLogicTime(row.atSeconds)}</a>
      {:else}
        <span class="unanchored">no grounding yet</span>
      {/if}
      <!-- What kind of claim this is. Always visible: it decides who is
           credited with deriving the proposition (its presenter, when it was
           inferred). -->
      <label class="status-row" title="What kind of claim this is">
        <select class:unset={row.epistemicStatus === 'unspecified'} value={row.epistemicStatus} onchange={(event) => actions.setEpistemicStatus(row.id, event.currentTarget.value as EpistemicStatus)} title="Observed: read off the world. Inferred: worked out (right or wrong — the grounding shows which). The presenter of an inferred proposition is credited with deriving it.">
          <!-- Unset reads as a grey prompt, not as a value. -->
          {#if row.epistemicStatus === 'unspecified'}<option value="unspecified" disabled>status…</option>{/if}
          <option value="observed">observed</option>
          <option value="inferred">inferred</option>
        </select>
      </label>
      <button class="icon-btn danger" title="Delete this proposition and its grounding" onclick={() => actions.deleteCell(row.id)}>×</button>
    </div>

    <!-- A notebook name (`x = …`) already names the proposition; the prose
         label is offered where there is none, and kept wherever one is set. -->
    {#if row.label !== null || row.name === null}
    <input
      class="label-input" type="text" value={row.label ?? ''}
      placeholder="Name this proposition…" aria-label="Proposition name"
      onchange={(event) => actions.setLabel(row.id, event.currentTarget.value)}
      onkeydown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
    />
    {/if}
    <div class="input" use:editorMount={row}></div>
    {#if errorsById.get(row.id)}<div class="edit-error">{errorsById.get(row.id)}</div>{/if}

    <!-- The result of every cell, marked like a prompt: "> value". -->
    {#if row.output}
      <div class="out-line" class:error={row.output.error !== undefined}><span class="out-mark" aria-label="output">&gt;</span>{row.output.error ?? row.output.value}</div>
    {/if}
    {@render grounding(row)}
    {@render provenance(row)}
    {#each row.diagnostics as diagnostic (`${diagnostic.code}:${diagnostic.message}`)}
      <div class="diagnostic" class:error={diagnostic.severity === 'error'}>⚠ {diagnostic.message}</div>
    {/each}
  </div>
{/snippet}

{#snippet quotedOrLabel(ref: LogicRelationRef)}
  {#if ref.quotedText}
    <span class="quote-speaker">{ref.speakerLabel}</span><span class="slot-text">"{ref.quotedText}"</span>
  {:else}
    <span class="slot-text">{ref.label}</span>
  {/if}
{/snippet}

{#snippet grounding(row: LogicRow)}
  <!-- THE grounding annotation surface: one row per act — who, when, what
       they said or did, and whether it holds (✓) or disputes (✗) the
       proposition. Presentation/acceptance and common ground are derived
       from this list; nothing else is entered. -->
  {@const armedActId = cellFillMode?.kind === 'act' && cellFillMode.cellId === row.id ? cellFillMode.actId : null}
  <details class="fold" open ontoggle={(event) => handleGroundingToggle(event, row.id)}>
  <summary>Grounding{#if groundingDigest(row)}<span class="prov-digest">{groundingDigest(row)}</span>{/if}</summary>
  <div class="acts">
    {#each displayActs(row) as act (`${act.annId}:${act.replacedBy ? 'dropped' : 'own'}`)}
      <!-- One act, laid out like a pattern slot: who/when, then what was
           said or done on its own line, then labelled fields. -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div class="act" class:suggested={act.pending} title={`${act.participantLabel ?? 'unattributed'} ${actSummary(act)} — click to jump`} onclick={(event) => { if (!(event.target as HTMLElement).closest('button, select')) navigateAct(act) }}>
        <!-- One wrapping row, as in Patterns: "[ACT] "the words"" (or what
             was done), then the anchor button and the grounding act; only
             the × stays put at the right. The time is not repeated — the act
             sorts by it and clicking jumps to it. -->
        <div class="act-head">
          <div class="act-body">
            <span class="act-what">
              <!-- The anchor says who: the speaker, or the cited actions' actor.
                   A choice is offered only when it cannot (untimed, unowned or
                   mixed actions) or when the stored participant disagrees. -->
              {#if act.replacedBy || act.participantFromAnchor}
                <span class="act-who">[{act.participantLabel ?? 'unattributed'}]</span>
              {:else}
                <select class="act-who-select" class:unset={!act.participantId} value={act.participantId ?? ''} aria-label="Participant" onchange={(event) => { if (event.currentTarget.value) actions.updateAct(act.annId, { participantId: event.currentTarget.value }) }}>
                  {#if !act.participantId}<option value="">participant</option>{/if}
                  {#each relationTargets.filter(target => target.kind === 'participant') as target (target.id)}
                    <option value={target.id}>{target.label}</option>
                  {/each}
                </select>
              {/if}
              {#if act.evidenceActions.length > 0}
                {#each actionSequences(act.evidenceActions) as seq (seq.tierId)}
                  <span class="seq-tier">{seq.tierName}</span>
                  {#each seq.actions as action, i (action.id)}{#if i > 0}<span class="seq-arrow">→</span>{/if}<span class="seq-item">{action.label}</span>{/each}
                {/each}
              {:else if act.quotedText ?? act.utteranceText}
                <span class="slot-text">"{act.quotedText ?? act.utteranceText}"</span>
              {:else}
                <span class="act-untimed">untimed</span>
              {/if}
            </span>
            {#if act.replacedBy}
              <!-- The other half of a repair: derived from the act on the
                   proposition that superseded this one. -->
              <span class="act-field">
                <span class="act-dropped">replaced by</span>
                <button class="act-link" title="Go to the proposition that replaced this one" onclick={() => selectGraphCell(act.replacedBy!.cellId)}>{act.replacedBy.label}</button>
              </span>
            {:else}
              {#if armedActId === act.annId}
                <button class="slot-btn active" onclick={actions.cancelFill}>cancel</button>
              {:else}
                <button class="slot-btn fill" title="Say when this happened: click a word or an existing textlet, select a span, click a line number for the whole utterance — or click/drag-select action bars for what was done" onclick={() => actions.armAct(row.id, act.annId)}>{act.atSeconds === null ? 'Anchor…' : 'Re-anchor…'}</button>
              {/if}
              <!-- Which of Traum's grounding acts this is (renamed for
                   analysts). An introduction or acknowledgement may also
                   replace another proposition: that asks which one. -->
              {@const replacing = act.replaces !== undefined || replacingActIds.has(act.annId)}
              <label class="act-field" title={ACT_HELP}>
                <span class="field-label">grounding act</span>
                <select
                  class="act-kind" class:neg={act.stance !== 'holds'}
                  value={replacing ? `${act.act}+replace` : act.act}
                  onchange={(event) => setActChoice(act, event.currentTarget.value)}
                >
                  {#each ACT_CHOICES as choice (choice.value)}
                    <option value={choice.value}>{choice.label}</option>
                  {/each}
                </select>
              </label>
              {#if replacing}
                <select
                  class="act-replaces" class:unset={!act.replaces} value={act.replaces?.cellId ?? ''} aria-label="Proposition it replaces"
                  onchange={(event) => { if (event.currentTarget.value) { replacingActIds.delete(act.annId); actions.updateAct(act.annId, { replaces: event.currentTarget.value }) } }}
                >
                  {#if !act.replaces}<option value="" disabled>which proposition…</option>{/if}
                  {#each rows.filter(other => other.id !== row.id) as other (other.id)}
                    <option value={other.id}>{other.label ?? other.name ?? 'unnamed'}</option>
                  {/each}
                </select>
              {/if}
            {/if}
          </div>
          <button
            class="icon-btn danger"
            title={act.replacedBy ? 'Unlink: this act no longer drops this proposition' : 'Remove this act'}
            onclick={() => act.replacedBy ? actions.updateAct(act.annId, { replaces: null }) : actions.removeAct(act.annId)}
          >×</button>
        </div>
        {#if armedActId === act.annId}
          <div class="act-armed-hint">click a word, a textlet, an utterance, or action bars…</div>
        {/if}
      </div>
    {/each}
    <div class="act-add">
      <button class="slot-btn fill" title="Add an empty grounding act about this proposition, then set its participant, when it happened and its stance" onclick={() => actions.addAct(row.id)}>+ add</button>
    </div>
  </div>
  </details>
{/snippet}

{#snippet provenance(row: LogicRow)}
  <!-- Where the proposition comes from: its SOURCES in the world (artifact
       excerpts, tool states) that support or contradict it. Cited by the
       analyst; separate from the participants' grounding above. -->
  <details class="fold relations" ontoggle={(event) => handleProvenanceToggle(event, row.id)}>
    <summary>Provenance{#if analysisDigest(row)}<span class="prov-digest">{analysisDigest(row)}</span>{/if}</summary>
    <div class="prov-rows">
      <!-- ONE list of sources; each carries its own supports/contradicts
           label (the Patterns panel's metric idiom). -->
      {#if supportingEvidence(row).length > 0}
        <div class="variadic-list">
          {#each supportingEvidence(row) as item (item.relation.id)}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <div class="variadic-row navigable" title="Click to inspect" onclick={(event) => navigateRelation(event, item.relation)}>
              {@render quotedOrLabel(item.relation)}
              <select
                class="evidence-kind" class:neg={item.type === 'challenged-by'} value={item.type} aria-label="Supports or contradicts"
                title="Whether this source supports the proposition or contradicts it"
                onchange={(event) => actions.setRelationType(item.relation.id, event.currentTarget.value as SymbolicProvenanceRelation)}
              >
                <option value="supported-by">supports</option>
                <option value="challenged-by">contradicts</option>
              </select>
              <button class="icon-btn danger" onclick={() => actions.removeRelation(item.relation.id)} title="Remove">×</button>
            </div>
          {/each}
        </div>
      {/if}
      <div class="prov-row">
        {#if cellFillMode?.kind === 'relation' && cellFillMode.cellId === row.id}
          <button class="slot-btn active" onclick={actions.cancelFill}>cancel</button>
        {:else}
          <button class="slot-btn fill" title="Cite a source: select an artifact region or text, a tool-state bar, transcript text, or another proposition. It is added as supporting; change it to contradicts on its row." onclick={() => actions.armRelationFill(row.id, 'supported-by')}>+ add</button>
        {/if}
      </div>
    </div>
  </details>
{/snippet}

<style>
  /* Plain-language proposition name — reads as a title, edits in place. */
  .label-input {
    display: block; width: 100%; box-sizing: border-box; margin: 0 0 4px;
    border: none; border-bottom: 1px solid transparent; background: none; padding: 1px 0;
    font: 600 0.92rem var(--font-ui, inherit); color: var(--color-text-1);
  }
  .label-input::placeholder { font-weight: 400; color: var(--color-text-muted); }
  .label-input:hover { border-bottom-color: var(--color-border); }
  .label-input:focus { outline: none; border-bottom-color: var(--color-primary); }

  /* Grounding acts — Patterns' variadic-row grammar: plain values, a small
   * ×, row-hover highlight; only the ✓/✗ carries color. */
  /* Acts follow the Patterns panel's slot idiom and sizes: a head line, the
   * quoted text on its own line, then labelled fields. */
  .acts { margin: 6px 0 0; font-size: var(--font-base); display: flex; flex-direction: column; gap: 3px; }
  .act {
    display: flex; flex-direction: column; gap: 0.15rem; padding: 0.2rem 0.3rem;
    cursor: pointer;
  }
  /* Blocks are indented under their proposition and share one faint tint;
   * the gap between them shows where one ends and the next begins. */
  .acts, .relations .variadic-list, .relations .prov-row { margin-left: 12px; }
  .act, .variadic-row { background: color-mix(in srgb, var(--color-primary) 6%, transparent); }
  .act:hover, .variadic-row:hover { background: color-mix(in srgb, var(--color-primary) 15%, transparent); }
  .act.suggested { opacity: 0.75; border-left: 2px dashed var(--color-accent); }
  .act-head { display: flex; align-items: flex-start; gap: 0.5rem; }
  .act-body { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.3rem 0.6rem; }
  .act-head > .icon-btn { flex: none; }
  /* ONE remove button everywhere in this panel — the Patterns panel's ×. */
  .logic-panel .icon-btn { flex: none; padding: 0 0.2rem; font-size: var(--font-base); }
  .cell-head .icon-btn { margin-left: auto; }
  /* …and in one column: rows share the act block's right inset. */
  .cell-head { padding-right: 0.3rem; }
  /* "[ACT]" reads as part of the quote, exactly as in Patterns' slot values. */
  .act-who { color: var(--color-quote); font-family: var(--font-dialogue); font-style: italic; margin-right: 0.35em; }
  .act-who-select { margin-right: 0.35em; }
  .act-untimed { color: var(--color-text-muted); font-style: italic; }
  .act-who-select { font-size: var(--font-md); font-weight: 600; padding: 0 0.2rem; max-width: 6rem; }
  .act-who-select.unset { font-weight: 400; color: var(--color-text-muted); }
  .act-head .slot-btn { padding: 0 0.4rem; line-height: 1.4; }
  .act-what { flex: 1 1 12rem; min-width: 0; font-size: var(--font-base); overflow-wrap: anywhere; }
  .act-field { display: inline-flex; align-items: center; gap: 0.4rem; min-width: 0; }
  .field-label { color: var(--color-text-3); }
  .status-row { display: inline-flex; align-items: center; font-size: var(--font-md); }
  .status-row select.unset { color: var(--color-text-muted); font-style: italic; }
  .status-row select.unset option { color: var(--color-text-1); font-style: normal; }
  .status-row select { font-size: var(--font-md); padding: 0.05rem 0.3rem; }
  .act-field select { font-size: var(--font-md); padding: 0.05rem 0.3rem; max-width: 10rem; }
  .act-field select.act-kind { max-width: none; }
  .act-kind.neg { color: var(--color-danger); }
  .act-replaces.unset { color: var(--color-text-muted); font-style: italic; }
  .act-dropped { color: var(--color-danger); }
  .act-link {
    border: none; background: none; padding: 0; cursor: pointer; max-width: 11rem;
    font: inherit; color: var(--color-primary-dark);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .act-link:hover { text-decoration: underline; }
  .act-add { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; padding: 3px 2px 0; }
  .act-armed-hint { color: var(--color-active-dark); }
  .logic-panel { box-sizing: border-box; padding: 8px 10px; font-size: var(--font-base); height: 100%; min-height: 0; }
  .logic-panel:not(.graph-mode) { overflow-y: auto; }
  .logic-panel.graph-mode { display: flex; flex-direction: column; overflow: hidden; }
  /* What "in common ground" means here: a quiet caption, loud only when the
     policy cannot be met. */
  .logic-policy {
    margin: 0 0 8px; font-size: var(--font-sm); line-height: 1.35; color: var(--color-text-muted);
  }
  .logic-policy-warning { display: block; margin-top: 2px; color: var(--color-danger); }

  /* Secondary tab tier — same visual grammar as Panel.svelte's .tab bar. */
  .logic-subtabs {
    position: sticky; top: -8px; z-index: 20;
    display: flex; flex-shrink: 0; margin: -8px -10px 8px;
    background: var(--color-bg-4);
    border-bottom: 1px solid var(--color-bg-5);
  }
  .logic-subtabs button {
    flex: 1; padding: 0.42rem 0.5rem; border: 0; border-bottom: 2px solid transparent;
    border-radius: 0; background: transparent; color: var(--color-text-muted);
    font-size: var(--font-base); font-weight: 500; letter-spacing: 0.02em; cursor: pointer;
  }
  .logic-subtabs button:hover { color: var(--color-text-2); background: var(--color-bg-2); }
  .logic-subtabs button.active {
    color: var(--color-primary); border-bottom-color: var(--color-primary);
    background: var(--color-bg-0); font-weight: 600;
  }
  .empty { color: var(--color-text-muted); font-size: var(--font-md); line-height: 1.5; }

  /* Filled-green global .add-btn (same as PatternsPanel's "+ Pattern"). */
  .add-cell { margin-top: 8px; font-size: var(--font-sm); }

  .cell {
    padding: 8px 4px; border-bottom: 1px solid var(--color-border);
  }
  /* Highlighted as a valid evidence target while a relation-fill is armed
   * on another cell — same idiom as PatternsPanel's .pattern-fill-target. */
  .cell.fill-target .cell-head { cursor: crosshair; }
  .cell.fill-target .cell-head:hover { background: var(--color-active-light); }
  /* Ghost: a cell that exists only as a pending suggestion. */
  .cell.suggested {
    border-left: 2px dashed var(--color-accent);
    padding-left: 6px;
    opacity: 0.82;
  }
  .suggested-badge {
    font-size: var(--font-xs); text-transform: uppercase; letter-spacing: 0.04em;
    color: var(--color-accent);
    border: 1px dashed var(--color-accent);
    border-radius: 3px; padding: 0 4px;
    flex-shrink: 0;
  }

  .cell-head {
    display: flex; gap: 8px; align-items: baseline; margin-bottom: 4px;
    font-size: var(--font-md); letter-spacing: .02em; color: var(--color-text-2);
  }
  .cell-head .unanchored { font-style: italic; }
  .cell-head .t {
    font-family: var(--font-logic); text-transform: none; letter-spacing: 0;
    background: none; border: none; padding: 0; cursor: pointer; color: var(--color-text-2); font-size: inherit;
  }
  /* Still text-selectable (it doubles as a copyable timecode) but a pointer
   * cursor hints it's also clickable-to-navigate. */
  .cell-head .t { user-select: text; cursor: pointer; text-decoration: none; }
  .cell-head .t:focus-visible { outline: 1px solid var(--color-primary); outline-offset: 2px; }
  .cell-head .t:hover { color: var(--color-primary); text-decoration: underline; }
  /* 0.78rem, not --font-xs — matches PatternsPanel's .variadic-list/
   * .slot-value text size, so Provenance doesn't read smaller than the
   * equivalent slot-fill UI. */
  .relations { margin: 5px 0 0; font-size: var(--font-base); color: var(--color-text-muted); }
  /* Section heading, same visual grammar as base.css's .section-label. */
  .fold { margin-top: 5px; }
  .fold > summary {
    cursor: pointer; font-size: var(--font-xs); font-weight: 600; text-transform: uppercase;
    letter-spacing: 0.06em; color: var(--color-text-muted);
  }
  .fold > summary:hover { color: var(--color-text-2); }
  .prov-digest {
    margin-left: 8px; font-size: var(--font-base); font-weight: 400; text-transform: none; letter-spacing: 0;
    color: var(--color-text-muted);
  }
  .fold[open] > summary .prov-digest { display: none; }

  /* Labeled field rows — PatternsPanel's .metric-row idiom: a muted label
   * column so every field stays identifiable once it holds a value, control
   * and in-row suggestions to its right. */
  .prov-rows { display: flex; flex-direction: column; gap: 4px; padding: 6px 0 2px; }
  .prov-row { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
  .prov-row .slot-btn { font-size: var(--font-base); }

  /* Evidence values (supported-by/challenged-by) — same look as a variadic
   * pattern slot (PatternsPanel.svelte): one row per value with a trailing ×,
   * indented to the content column so the label grid stays scannable. */
  /* Mirrors PatternsPanel's .slot-btn sizing/colors exactly. */
  /* Quoted transcript text — same hardcoded color/font as PatternsPanel's
   * .slot-text (and TextletsPanel's equivalent), so a quote reads the same
   * whether it's cited as a filled slot, a textlet, or provenance evidence. */
  .slot-text { color: var(--color-quote); font-family: var(--font-dialogue); font-style: italic; }
  .quote-speaker { color: var(--color-text-muted); font-size: var(--font-base); flex-shrink: 0; }
  .variadic-list { display: flex; flex-direction: column; gap: 3px; font-size: var(--font-base); }
  .evidence-kind { flex: none; font-size: var(--font-base); padding: 0.05rem 0.3rem; }
  .evidence-kind.neg { color: var(--color-danger); }
  .variadic-row { display: flex; align-items: center; gap: 5px; padding: 1px 0.3rem 1px 2px; }
  .variadic-row .slot-text { flex: 1; }

  /* Every cited annotation/cell (evidence rows, the ack quote, acknowledging
   * actions) is click-to-inspect (see navigateRelation/navigateAcknowledgment)
   * — a pointer cursor + the same hover tint as PatternsPanel's clickable
   * slot fills signals that without adding a visible "inspect" button to
   * every row. */
  .navigable { cursor: pointer; }

  /* The quoted utterance that grounded an acknowledgment (set via "ground…"),
   * same indent/font as the evidence rows above so it reads as part of the
   * same "acknowledged by" field. */
  .seq-tier { color: var(--color-text-muted); flex-shrink: 0; }
  .seq-arrow { color: var(--color-text-muted); }
  .seq-item { color: var(--color-primary-dark); font-family: var(--font-dialogue); font-style: italic; border-radius: var(--radius-xs); }

  /* Input — the cell's source, re-parseable (const/let kept). Always a
     real, persistently-mounted CodeMirror view (@mumo/editor's
     calculus-editor, the same one the old inline chip used). */
  .input {
    font-family: var(--font-logic); font-size: var(--font-base); line-height: 1.5;
    padding: 0; border-radius: var(--radius-2xs); border: 1px solid var(--color-border-strong);
    background: var(--color-bg-0);
  }
  .input:hover, .input:has(:global(.cm-focused)) { border-color: var(--color-primary); }
  .edit-error { color: var(--color-danger); font-size: var(--font-sm); padding: 2px 6px; }

  /* Output — its own line under the input, marked with a ">" prompt. */
  .out-line {
    margin-top: 4px; padding: 0 4px;
    font-family: var(--font-logic); font-size: var(--font-base); line-height: 1.5;
    white-space: pre-wrap; word-break: break-word;
  }
  .out-mark { color: var(--color-text-muted); margin-right: 0.5em; user-select: none; }
  .out-line.error { color: var(--color-danger); }
  .diagnostic {
    margin-top: 4px; padding: 3px 5px; font-size: var(--font-sm);
    color: color-mix(in srgb, var(--color-status-warn) 65%, var(--color-text-1));
    background: color-mix(in srgb, var(--color-status-warn) 12%, transparent);
  }
  .diagnostic.error { color: var(--color-danger); background: color-mix(in srgb, var(--color-danger) 8%, transparent); }

  /* Token highlight classes — calculus-editor.ts's HighlightStyle maps
     @codemirror/lang-javascript's real JS grammar onto these; this is the
     only place in the app a calculus term is actually edited now, so this
     is where the highlight colors live (not @mumo/editor, which no longer
     mounts CodeMirror anywhere). */
  :global(.cm-calc-keyword) { color: var(--color-syntax-keyword); font-weight: 600; }
  :global(.cm-calc-variable) { color: var(--color-text-1); }
  :global(.cm-calc-number) { color: var(--color-syntax-number); }
  :global(.cm-calc-string) { color: var(--color-syntax-string); }
  :global(.cm-calc-operator) { color: var(--color-syntax-operator); }
  :global(.cm-calc-bracket) { color: var(--color-text-2); }
  :global(.cm-calc-punctuation) { color: var(--color-text-2); }
  .slot-btn { font-size: var(--font-sm); }
</style>
