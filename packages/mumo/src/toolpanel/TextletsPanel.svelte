<script lang="ts">
  import { askConfirm } from '../shell/ask.svelte.js'
  import { highlightOf, TEXTLET_HIGHLIGHTS } from '../transcript/textletHighlight.js'
  import { onMount, tick } from 'svelte'
  import { SvelteMap } from 'svelte/reactivity'
  import type { AnnotationStore, Annotation, Pattern, ControlledVocabulary, TextletCode, Suggestion, TokenStore, NoteEntry, EntityJSON } from '@mumo/core'
  import { alignedAnnotations, entitiesWithPending, getMarkText, getWordRangeText, REL_MENTIONS, relationsWithPending, writeEntityAdd, writeRelationAdd, writeRelationRemove } from '@mumo/core'
  import type { PMNode } from '@mumo/core'
  import { entityColorHex } from '@mumo/core'
  import EntityInlinePicker from '../dialogs/EntityInlinePicker.svelte'
  import type { TextletTimelineLinks } from '../transcript/transcriptLinks.svelte.js'

  const { store, annotations, patterns, vocabs, doc, tokenStore, onDelete, onHoverMark, onScrollToMark, suggestMode = false, myAuthorId = 'Anonymous', timelineLinks, display, textletRequest = null }: {
    /** A textlet to open the panel on (live, or still only suggested). */
    textletRequest?: { id: string; n: number } | null
    /** Whether textlets are highlighted in the transcript, and the switch for it. */
    display?: { readonly shown: boolean; toggle: () => void }
    store: AnnotationStore
    annotations: Annotation[]
    patterns: Pattern[]
    vocabs: ControlledVocabulary[]
    doc: PMNode
    tokenStore: TokenStore
    onDelete: (annId: string, markId: string) => void
    onHoverMark: (markId: string | null) => void
    onScrollToMark: (markId: string) => void
    suggestMode?: boolean
    myAuthorId?: string
    /** Linking a textlet to an annotation on the timeline. */
    timelineLinks?: TextletTimelineLinks
  } = $props()

  // Entities linked to textlets — kept fresh via the store's own events, same idiom
  // as the suggestions subscription below, since relation/entity changes don't
  // otherwise touch the `annotations` prop this component already reacts to.
  let _entities = $state<EntityJSON[]>([])
  let _relVersion = $state(0)
  // In Track changes the panel shows what a reviewer would see once pending
  // changes land, so a link just suggested is visible straight away.
  const mode = $derived({ suggest: suggestMode })
  const visibleEntities = () => suggestMode ? entitiesWithPending(store) : store.allEntities()
  onMount(() => {
    const bump = () => { _entities = visibleEntities(); _relVersion++ }
    bump()
    store.on('entities:changed', bump)
    store.on('relation:add', bump)
    store.on('relation:remove', bump)
    store.on('suggestions:changed', bump)
    return () => {
      store.off('entities:changed', bump)
      store.off('relation:add', bump)
      store.off('relation:remove', bump)
      store.off('suggestions:changed', bump)
    }
  })
  $effect(() => { void suggestMode; _entities = visibleEntities() })
  function mentionRelations(annId: string) {
    const relations = suggestMode ? relationsWithPending(store) : store.relationsFor(annId)
    return relations.filter(r => r.type === REL_MENTIONS && r.source === annId)
  }
  function entitiesForTextlet(annId: string): EntityJSON[] {
    void _relVersion  // reactivity dependency
    const byId = new Map(_entities.map(entity => [entity.id, entity]))
    return mentionRelations(annId).flatMap(r => byId.get(r.target) ?? [])
  }
  /** The timed annotations a textlet's text is aligned with, as "tier: value". */
  function alignedLabels(annId: string): string[] {
    void _relVersion  // reactivity dependency
    return alignedAnnotations(store, annId).map(ann => {
      const tier = ann.features.tierId ? store.getTier(ann.features.tierId)?.name : undefined
      const value = ann.type || '(no value)'
      return tier ? `${tier}: ${value}` : value
    })
  }
  function timelineLinksOf(annId: string) {
    void _relVersion  // reactivity dependency
    return timelineLinks?.alignmentsFrom(annId) ?? []
  }
  function linkEntity(t: Annotation, entityId: string) {
    if (mentionRelations(t.id).some(r => r.target === entityId)) return
    writeRelationAdd(store, mode, REL_MENTIONS, t.id, entityId)
  }
  function createAndLinkEntity(t: Annotation, type: string, name: string) {
    store.transact(() => {
      const ent = writeEntityAdd(store, mode, type, name)
      linkEntity(t, ent.id)
    })
  }
  function unlinkEntity(t: Annotation, entityId: string) {
    for (const r of mentionRelations(t.id)) if (r.target === entityId) writeRelationRemove(store, mode, r.id)
  }

  let _suggestions = $state<Suggestion[]>([])
  onMount(() => {
    _suggestions = store.allSuggestions()
    const update = () => { _suggestions = store.allSuggestions() }
    store.on('suggestions:changed', update)
    return () => store.off('suggestions:changed', update)
  })

  /** Where each mark first appears in the transcript, counting from its
   *  start: the order the textlets are listed in. */
  const markOrder = $derived.by(() => {
    const order = new Map<string, number>()
    doc.forEach(block => block.descendants?.((node) => {
      for (const mark of node.marks ?? []) {
        if (mark.type.name !== 'annotation') continue
        const id = mark.attrs['id'] as string
        if (!order.has(id)) order.set(id, order.size)
      }
      return true
    }))
    return order
  })

  /** The textlets, in the order their text comes in the transcript (so in
   *  time order); any whose text cannot be found come last. */
  const textlets = $derived.by(() => {
    const place = (a: Annotation) => {
      const mark = a.anchors.find(x => x.type === 'mark')
      return (mark ? markOrder.get(mark.markId) : undefined) ?? Number.MAX_SAFE_INTEGER
    }
    return annotations
      .filter(a => a.anchors.some(x => x.type === 'mark'))
      .map((a, index) => ({ a, at: place(a), index }))
      .sort((x, y) => x.at - y.at || x.index - y.index)
      .map(entry => entry.a)
  })

  let expandedId       = $state<string | null>(null)
  /** The expanded textlet's Style section is unfolded. */
  let styleOpen        = $state(false)
  let expandedGhostId  = $state<string | null>(null)
  let codeInput        = $state('')
  let ghostCodeInputs  = $state<Map<string, string>>(new Map())
  let notePopup   = $state<{ text: string; x: number; y: number } | null>(null)
  let sugNotePopup = $state<{ text: string; author: string; x: number; y: number } | null>(null)

  function markTruncated(el: HTMLElement) {
    const update = () => el.classList.toggle('truncated', el.scrollWidth > el.clientWidth)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return { destroy() { ro.disconnect() } }
  }

  function openNotePopup(e: MouseEvent, text: string) {
    e.stopPropagation()
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    notePopup = { text, x: rect.left, y: rect.bottom + 6 }
  }

  function openSugNotePopup(e: MouseEvent, sug: Suggestion) {
    if (!sug.note) return
    const el = e.currentTarget as HTMLElement
    if (el.scrollWidth <= el.clientWidth) return
    e.stopPropagation()
    const rect = el.getBoundingClientRect()
    sugNotePopup = { text: sug.note, author: formatAuthor(sug.authorId), x: rect.left, y: rect.bottom + 6 }
  }

  function formatAuthor(authorId: string): string {
    return authorId.replace(/^(?:ai:|user:)/, '')
  }
  function formatTimestamp(ms: number): string {
    const d = new Date(ms)
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  }

  function deleteSugs(textletId: string): Suggestion[] {
    return _suggestions.filter(s => s.change.type === 'textlet:delete' && s.change.textletId === textletId)
  }
  function addCodeSugs(textletId: string): Suggestion[] {
    return _suggestions.filter(s => s.change.type === 'textlet:add-code' && s.change.textletId === textletId)
  }
  function removeCodeSugs(textletId: string): Suggestion[] {
    return _suggestions.filter(s => s.change.type === 'textlet:remove-code' && s.change.textletId === textletId)
  }
  const addSugs = $derived(_suggestions.filter(s => s.change.type === 'textlet:add'))

  // Asked to show a textlet (one just made, say): open it, bring it into
  // view, and put the cursor where a code is typed. It may arrive a moment
  // after the ask, so wait until it is listed.
  let handledRequest = 0
  $effect(() => {
    const request = textletRequest
    if (!request || request.n === handledRequest) return
    const ghost = addSugs.find(s => s.change.type === 'textlet:add' && s.change.annotation.id === request.id)
    if (!ghost && !textlets.some(t => t.id === request.id)) return
    handledRequest = request.n
    if (ghost) expandedGhostId = ghost.id
    else { expandedId = request.id; codeInput = '' }
    void tick().then(() => {
      const row = document.querySelector<HTMLElement>(`.textlet-item[data-textlet-id="${CSS.escape(request.id)}"]`)
      row?.scrollIntoView({ block: 'nearest' })
      row?.querySelector<HTMLInputElement>('.code-input')?.focus()
    })
  })

  function toggle(id: string) {
    expandedId = expandedId === id ? null : id
    codeInput = ''
  }

  function referencingFrames(annId: string): Pattern[] {
    return patterns.filter(f => f.slots.some(s => s.annotationId === annId))
  }

  async function deleteTextlet(t: Annotation) {
    if (suggestMode) {
      store.addSuggestion({ type: 'textlet:delete', textletId: t.id }, 'user:local')
      return
    }
    const refs = referencingFrames(t.id)
    if (refs.length > 0) {
      const names = refs.map(f => {
        const schema = store.getPatternSchema(f.schemaId)
        return schema?.name ?? f.id.slice(0, 6)
      }).join(', ')
      if (!await askConfirm(`This textlet is referenced by: ${names}.\nDelete anyway?`, { confirmLabel: 'Delete', danger: true })) return
    }
    const markAnchor = t.anchors.find(a => a.type === 'mark')
    if (markAnchor && markAnchor.type === 'mark') {
      onDelete(t.id, markAnchor.markId)
    }
  }

  function setFeature(t: Annotation, key: string, value: unknown) {
    store.updateAnnotation(t.id, { features: { [key]: value } })
  }

  function clearFeature(t: Annotation, key: string) {
    store.updateAnnotation(t.id, { features: { [key]: undefined } })
  }

  function editableNoteAuthors(): string[] {
    return Array.from(new Set([myAuthorId, 'Anonymous']))
  }

  function textletNotes(t: Annotation): Record<string, NoteEntry[]> {
    return (t.features.notes as Record<string, NoteEntry[]> | undefined) ?? {}
  }

  function hasAnyNotes(t: Annotation): boolean {
    return Object.values(textletNotes(t)).some(a => a.length > 0)
  }

  function notesSummaryText(t: Annotation): string {
    const notes = textletNotes(t)
    const editable = editableNoteAuthors()
    for (const a of editable) {
      const entries = notes[a]
      if (entries?.length) return entries[entries.length - 1]!.text
    }
    const first = Object.values(notes)[0]
    return first?.[0]?.text ?? ''
  }

  function addTextletNote(t: Annotation) {
    const existing = textletNotes(t)
    const entries = [...(existing[myAuthorId] ?? []), { text: '', createdAt: Date.now() }]
    setFeature(t, 'notes', { ...existing, [myAuthorId]: entries })
  }

  function updateTextletNote(t: Annotation, authorId: string, index: number, text: string) {
    const existing = textletNotes(t)
    const entries: NoteEntry[] = [...(existing[authorId] ?? [])]
    if (index < 0 || index >= entries.length) return
    entries[index] = { createdAt: entries[index]!.createdAt, text }
    setFeature(t, 'notes', { ...existing, [authorId]: entries })
  }

  function deleteTextletNote(t: Annotation, authorId: string, index: number) {
    const existing = textletNotes(t)
    const entries = (existing[authorId] ?? []).filter((_, i) => i !== index)
    const { [authorId]: _removed, ...rest } = existing
    const updated = entries.length ? { ...rest, [authorId]: entries } : rest
    if (Object.keys(updated).length) setFeature(t, 'notes', updated)
    else clearFeature(t, 'notes')
  }

  function fmtNoteDate(ts: number): string {
    const d = new Date(ts)
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  }

  function codes(t: Annotation): TextletCode[] {
    const raw = t.features.codes as (string | TextletCode)[] | undefined
    if (!raw) return []
    return raw.map(c => typeof c === 'string' ? { value: c } : c)
  }

  function addCode(t: Annotation, value: string, vocabEntryId?: string, vocabId?: string) {
    const v = value.trim()
    if (!v) return
    const ann = store.getAnnotation(t.id)
    if (!ann) return
    const existing = codes(ann)
    const isDuplicate = vocabEntryId
      ? existing.some(c => c.vocabEntryId === vocabEntryId)
      : existing.some(c => !c.vocabEntryId && c.value === v)
    if (isDuplicate) return
    const newCode: TextletCode = vocabEntryId
      ? { value: v, vocabEntryId, ...(vocabId ? { vocabId } : {}) }
      : { value: v }
    if (suggestMode) {
      store.addSuggestion({ type: 'textlet:add-code', textletId: t.id, code: newCode }, 'user:local')
    } else {
      setFeature(t, 'codes', [...existing, newCode])
    }
    codeInput = ''
  }

  function removeCode(t: Annotation, code: TextletCode) {
    if (suggestMode) {
      store.addSuggestion({ type: 'textlet:remove-code', textletId: t.id, code }, 'user:local')
      return
    }
    const ann = store.getAnnotation(t.id)
    if (!ann) return
    const next = codes(ann).filter(c =>
      code.vocabEntryId ? c.vocabEntryId !== code.vocabEntryId : (c.vocabEntryId == null && c.value !== code.value)
    )
    if (next.length > 0) setFeature(t, 'codes', next)
    else clearFeature(t, 'codes')
  }

  // Ghost textlet helpers (editing the pending textlet:add suggestion in-place)

  function ghostCodes(sug: Suggestion): TextletCode[] {
    if (sug.change.type !== 'textlet:add') return []
    const raw = sug.change.annotation.features.codes as (string | TextletCode)[] | undefined
    if (!raw) return []
    return raw.map(c => typeof c === 'string' ? { value: c } : c)
  }

  function ghostNote(sug: Suggestion): string {
    if (sug.change.type !== 'textlet:add') return ''
    return (sug.change.annotation.features.note as string | undefined) ?? ''
  }

  function ghostUpdateAnn(sug: Suggestion, patch: Partial<{ type: string; features: Record<string, unknown> }>) {
    if (sug.change.type !== 'textlet:add') return
    const ann = sug.change.annotation
    store.updateSuggestionChange(sug.id, {
      type: 'textlet:add',
      annotation: { ...ann, ...patch, features: { ...ann.features, ...patch.features } },
    })
  }

  function ghostAddCode(sug: Suggestion, value: string, vocabEntryId?: string, vocabId?: string) {
    const v = value.trim()
    if (!v) return
    const existing = ghostCodes(sug)
    const isDup = vocabEntryId
      ? existing.some(c => c.vocabEntryId === vocabEntryId)
      : existing.some(c => !c.vocabEntryId && c.value === v)
    if (isDup) return
    const newCode: TextletCode = vocabEntryId
      ? { value: v, vocabEntryId, ...(vocabId ? { vocabId } : {}) }
      : { value: v }
    ghostUpdateAnn(sug, { features: { codes: [...existing, newCode] } })
    ghostCodeInputs.set(sug.id, '')
    ghostCodeInputs = new SvelteMap(ghostCodeInputs)
  }

  function ghostRemoveCode(sug: Suggestion, code: TextletCode) {
    const next = ghostCodes(sug).filter(c =>
      code.vocabEntryId ? c.vocabEntryId !== code.vocabEntryId : (c.vocabEntryId == null && c.value !== code.value)
    )
    ghostUpdateAnn(sug, { features: { codes: next.length ? next : undefined } })
  }

  function ghostSetNote(sug: Suggestion, note: string) {
    ghostUpdateAnn(sug, { features: { note: note || undefined } })
  }
</script>

{#if addSugs.length > 0}
  <div class="textlet-list">
    {#each addSugs as sug (sug.id)}
      {#if sug.change.type === 'textlet:add'}
        {@const a = sug.change.annotation}
        {@const anchor = a.anchors.find(x => x.type === 'word-range')}
        {@const previewText = anchor?.type === 'word-range'
          ? getWordRangeText(doc, anchor.fromWordId, anchor.toWordId, tokenStore)
          : '—'}
        {@const gcodes = ghostCodes(sug)}
        {@const gnote  = ghostNote(sug)}
        {@const gexpanded = expandedGhostId === sug.id}
        {@const gcodeInput = ghostCodeInputs.get(sug.id) ?? ''}
        <div class="textlet-item ghost-item" class:expanded={gexpanded} data-textlet-id={a.id}>
          <div class="textlet-row">
            <button class="textlet-select ghost-label"
              onclick={() => { expandedGhostId = gexpanded ? null : sug.id }}
            >
              <span class="textlet-text">{previewText}</span>
              {#if gcodes.length > 0}
                <span class="code-count" title={gcodes.map(c => c.value).join(', ')}>{gcodes.length} code{gcodes.length > 1 ? 's' : ''}</span>
              {/if}
            </button>
            <button class="sug-btn sug-check" title="Accept" onclick={() => store.acceptSuggestion(sug.id)}>✓</button>
            <button class="sug-btn sug-x"    title="Reject" onclick={() => store.rejectSuggestion(sug.id)}>✗</button>
          </div>
          {#if gexpanded}
            <div class="textlet-body">
              <div class="body-section">
                <span class="section-label">Note</span>
                <textarea
                  value={gnote}
                  placeholder="(write a note)"
                  rows="2"
                  oninput={(e) => ghostSetNote(sug, (e.currentTarget as HTMLTextAreaElement).value)}
                ></textarea>
              </div>
              <div class="body-section">
                <span class="section-label">Codes</span>
                {#if gcodes.length > 0}
                  <div class="codes-row">
                    {#each gcodes as code (code.vocabEntryId ?? code.value)}
                      <span class="code-tag" class:vocab-linked={!!code.vocabEntryId}>
                        {code.value}
                        <button class="code-remove" onclick={() => ghostRemoveCode(sug, code)} title="Remove">×</button>
                      </span>
                    {/each}
                  </div>
                {/if}
                <div class="code-add-row">
                  <input
                    class="code-input"
                    value={gcodeInput}
                    placeholder="New code…"
                    oninput={(e) => { ghostCodeInputs.set(sug.id, (e.currentTarget as HTMLInputElement).value); ghostCodeInputs = new SvelteMap(ghostCodeInputs) }}
                    onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); ghostAddCode(sug, gcodeInput) } }}
                  />
                  <button class="add-btn" onclick={() => ghostAddCode(sug, gcodeInput)} disabled={!gcodeInput.trim()}>+ Code</button>
                </div>
                {#if vocabs.length > 0}
                  <div class="vocab-row">
                    <select onchange={(e) => {
                      const sel = e.currentTarget as HTMLSelectElement
                      const entryId = sel.value
                      if (!entryId) return
                      const vocab = vocabs.find(v => v.entries.some(e => e.id === entryId))
                      const entry = vocab?.entries.find(e => e.id === entryId)
                      if (entry && vocab) ghostAddCode(sug, entry.value, entry.id, vocab.id)
                      sel.value = ''
                    }}>
                      <option value="">from vocab…</option>
                      {#each vocabs as vocab (vocab.id)}
                        <optgroup label={vocab.name}>
                          {#each vocab.entries as entry (entry.id)}
                            <option value={entry.id}>{entry.value}{entry.description ? ` — ${entry.description}` : ''}</option>
                          {/each}
                        </optgroup>
                      {/each}
                    </select>
                  </div>
                {/if}
              </div>
            </div>
          {/if}
        </div>
      {/if}
    {/each}
  </div>
{/if}

{#if display && textlets.length > 0}
  <label class="display-toggle" title="Show or hide the highlighting of textlets in the transcript (also in the View menu)">
    <input type="checkbox" checked={display.shown} onchange={() => { display.toggle() }} />
    Highlight in transcript
  </label>
{/if}

{#if textlets.length === 0 && addSugs.length === 0}
  <div class="empty-state">No textlets yet.<br/>Select text and use + annotate.</div>
{:else if textlets.length > 0}
  <div class="textlet-list">
    {#each textlets as t (t.id)}
      {@const markAnchor = t.anchors.find(a => a.type === 'mark')}
      {@const text = markAnchor && markAnchor.type === 'mark' ? getMarkText(doc, markAnchor.markId) : '—'}
      {@const expanded = expandedId === t.id}
      {@const comment = hasAnyNotes(t) ? notesSummaryText(t) : undefined}
      {@const tcodes = codes(t)}
      {@const tEntities = entitiesForTextlet(t.id)}
      {@const dSugs = deleteSugs(t.id)}
      {@const acSugs = addCodeSugs(t.id)}
      {@const rcSugs = removeCodeSugs(t.id)}

      <div class="textlet-item" class:expanded data-textlet-id={t.id}>
        <!-- Summary row -->
        <div class="textlet-row">
          <button class="textlet-select"
            onclick={() => { toggle(t.id); if (markAnchor && markAnchor.type === 'mark') onScrollToMark(markAnchor.markId) }}
            onmouseenter={() => markAnchor && markAnchor.type === 'mark' && onHoverMark(markAnchor.markId)}
            onmouseleave={() => onHoverMark(null)}
          >
            <span class="textlet-text">{text}</span>
            {#each tEntities as ent (ent.id)}
              <span class="entity-chip" style="--chip-color: {entityColorHex(ent)}" title="{ent.type}: {ent.name}">{ent.name}</span>
            {/each}
            {#each alignedLabels(t.id) as label (label)}
              <span class="aligned-with" title="Aligned with the timeline annotation {label}">⇄ {label}</span>
            {/each}
            {#if tcodes.length > 0}
              <span class="code-count" title={tcodes.map(c => c.value).join(', ')}>{tcodes.length} code{tcodes.length > 1 ? 's' : ''}</span>
            {/if}
          </button>
          {#if comment}
            <button class="icon-btn" aria-label="View note" onclick={(e) => openNotePopup(e, comment)}>
              <svg viewBox="0 0 8 10" width="11" height="14" fill="none" stroke="currentColor" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M0.5,0.5 H5 L7.5,3 V9.5 H0.5 Z"/>
                <polyline points="5,0.5 5,3 7.5,3"/>
                <line x1="1.5" y1="5" x2="6" y2="5"/>
                <line x1="1.5" y1="6.5" x2="6" y2="6.5"/>
                <line x1="1.5" y1="8.5" x2="4.5" y2="8.5"/>
              </svg>
            </button>
          {/if}
          <button class="icon-btn danger" onclick={() => deleteTextlet(t)} title="Delete">
            <svg width="11" height="12" viewBox="0 0 13 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M1 3h11M4.5 3V2a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1M5.5 6.5v4M7.5 6.5v4M2 3l.7 8.1A1 1 0 0 0 3.7 12h5.6a1 1 0 0 0 1-.9L11 3"/>
            </svg>
          </button>
        </div>

        <!-- Code suggestion box -->
        {#if acSugs.length > 0 || rcSugs.length > 0}
          <div class="sug-box">
            <div class="sug-box-label">Codes</div>
            {#each acSugs as sug (sug.id)}
              {#if sug.change.type === 'textlet:add-code'}
                <div class="sug-row">
                  <div class="sug-row-author">
                    <span>{formatAuthor(sug.authorId)}</span>
                    <span class="sug-timestamp">{formatTimestamp(sug.createdAt)}</span>
                  </div>
                  <div class="sug-row-main">
                    <span class="sug-arrow">+</span>
                    <span class="sug-val">{sug.change.code.value}</span>
                    <button class="sug-btn sug-check" onclick={() => store.acceptSuggestion(sug.id)}>✓</button>
                    <button class="sug-btn sug-x" onclick={() => store.rejectSuggestion(sug.id)}>✗</button>
                  </div>
                  {#if sug.note}<button class="sug-note-btn" use:markTruncated onclick={(e) => openSugNotePopup(e, sug)}>{sug.note}</button>{/if}
                </div>
              {/if}
            {/each}
            {#each rcSugs as sug (sug.id)}
              {#if sug.change.type === 'textlet:remove-code'}
                <div class="sug-row">
                  <div class="sug-row-author">
                    <span>{formatAuthor(sug.authorId)}</span>
                    <span class="sug-timestamp">{formatTimestamp(sug.createdAt)}</span>
                  </div>
                  <div class="sug-row-main">
                    <span class="sug-arrow sug-trash" aria-label="remove">
                      <svg width="11" height="12" viewBox="0 0 13 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M1 3h11M4.5 3V2a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1M5.5 6.5v4M7.5 6.5v4M2 3l.7 8.1A1 1 0 0 0 3.7 12h5.6a1 1 0 0 0 1-.9L11 3"/>
                      </svg>
                    </span>
                    <span class="sug-val">{sug.change.code.value}</span>
                    <button class="sug-btn sug-check" onclick={() => store.acceptSuggestion(sug.id)}>✓</button>
                    <button class="sug-btn sug-x" onclick={() => store.rejectSuggestion(sug.id)}>✗</button>
                  </div>
                  {#if sug.note}<button class="sug-note-btn" use:markTruncated onclick={(e) => openSugNotePopup(e, sug)}>{sug.note}</button>{/if}
                </div>
              {/if}
            {/each}
          </div>
        {/if}

        <!-- Delete suggestion box -->
        {#if dSugs.length > 0}
          <div class="sug-box sug-box-delete">
            {#each dSugs as sug (sug.id)}
              <div class="sug-row">
                <div class="sug-row-author">
                  <span>{formatAuthor(sug.authorId)}</span>
                  <span class="sug-timestamp">{formatTimestamp(sug.createdAt)}</span>
                </div>
                <div class="sug-row-main">
                  <span class="sug-arrow sug-trash" aria-label="delete">
                    <svg viewBox="0 0 10 12" width="9" height="11" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <polyline points="1,3 9,3"/>
                      <path d="M2,3 L2.5,11 H7.5 L8,3"/>
                      <path d="M4,3 V1.5 H6 V3"/>
                      <line x1="4" y1="5" x2="4" y2="9"/>
                      <line x1="6" y1="5" x2="6" y2="9"/>
                    </svg>
                  </span>
                  <span class="sug-val">delete textlet</span>
                  <button class="sug-btn sug-check" onclick={() => store.acceptSuggestion(sug.id)}>✓</button>
                  <button class="sug-btn sug-x" onclick={() => store.rejectSuggestion(sug.id)}>✗</button>
                </div>
                {#if sug.note}<button class="sug-note-btn" use:markTruncated onclick={(e) => openSugNotePopup(e, sug)}>{sug.note}</button>{/if}
              </div>
            {/each}
          </div>
        {/if}

        {#if expanded}
          <div class="textlet-body">
            <!-- Notes -->
            <div class="body-section">
              <div class="note-header">
                <span class="section-label">Notes</span>
                {#if !suggestMode}
                  <button class="note-add-btn" onclick={() => addTextletNote(t)}>+ Note</button>
                {/if}
              </div>
              {#each editableNoteAuthors().filter(a => (textletNotes(t)[a] ?? []).length > 0 || a === myAuthorId) as author (author)}
                {#each (textletNotes(t)[author] ?? []) as entry, i (entry.createdAt)}
                  <div class="note-entry">
                    <div class="note-entry-meta">
                      {#if author !== myAuthorId}<span class="note-entry-author">{author}</span>{/if}
                      <span class="note-entry-date">{fmtNoteDate(entry.createdAt)}</span>
                      {#if !suggestMode}
                        <button class="note-delete-btn" onclick={() => deleteTextletNote(t, author, i)}>×</button>
                      {/if}
                    </div>
                    <textarea
                      class="note-entry-text"
                      value={entry.text}
                      placeholder="(write a note)"
                      rows="2"
                      disabled={suggestMode}
                      oninput={(e) => updateTextletNote(t, author, i, (e.currentTarget as HTMLTextAreaElement).value)}
                    ></textarea>
                  </div>
                {/each}
              {/each}
              {#if editableNoteAuthors().every(a => (textletNotes(t)[a] ?? []).length === 0) && !suggestMode}
                <p class="note-empty">No notes yet.</p>
              {/if}
              {#each Object.entries(textletNotes(t)).filter(([a]) => !editableNoteAuthors().includes(a)) as [author, entries] (author)}
                {#each entries as entry (entry.createdAt)}
                  <div class="note-other">
                    <div class="note-other-meta">
                      <span class="note-other-author">{author}</span>
                      <span class="note-other-date">{fmtNoteDate(entry.createdAt)}</span>
                    </div>
                    <span class="note-other-text">{entry.text}</span>
                  </div>
                {/each}
              {/each}
            </div>

            <!-- Style: folded away until asked for -->
            <div class="body-section">
              <button class="section-label style-toggle" aria-expanded={styleOpen} onclick={() => { styleOpen = !styleOpen }}>
                <span class="style-chevron" class:open={styleOpen}>▸</span> Style
              </button>
              {#if styleOpen}
              <div class="highlight-row" title="How this textlet is highlighted in the transcript">
                {#each TEXTLET_HIGHLIGHTS as h (h.id)}
                  <button class="highlight-swatch" class:chosen={highlightOf(t) === h.id} title={h.label} aria-label={h.label} aria-pressed={highlightOf(t) === h.id}
                    onclick={() => { if (h.id === TEXTLET_HIGHLIGHTS[0].id) clearFeature(t, 'highlight'); else setFeature(t, 'highlight', h.id) }}>
                    <span style={h.css}>{h.id === 'none' ? '∅' : 'a'}</span>
                  </button>
                {/each}
              </div>
              {/if}
            </div>

            <!-- Entities -->
            <div class="body-section">
              <span class="section-label">Entities</span>
              {#if tEntities.length > 0}
                <div class="codes-row">
                  {#each tEntities as ent (ent.id)}
                    <span class="code-tag entity-tag" style="--chip-color: {entityColorHex(ent)}">
                      {ent.type}: {ent.name}
                      <button class="code-remove" onclick={() => unlinkEntity(t, ent.id)} title="Unlink">×</button>
                    </span>
                  {/each}
                </div>
              {/if}
              <EntityInlinePicker
                entities={_entities}
                value={null}
                placeholder="Link entity…"
                onpick={(id) => linkEntity(t, id)}
                oncreate={(type, name) => createAndLinkEntity(t, type, name)}
                onclear={() => {}}
              />
            </div>

            <!-- Timeline annotations this text is aligned with -->
            {#if timelineLinks}
              {@const links = timelineLinksOf(t.id)}
              {@const target = timelineLinks.selectedLinkable}
              <div class="body-section">
                <span class="section-label">Timeline</span>
                {#if links.length > 0}
                  <div class="codes-row">
                    {#each links as link (link.relationId)}
                      <span class="code-tag">
                        {link.label}
                        <button class="code-remove" onclick={() => timelineLinks.removeAlignment(link.relationId)} title="Unlink">×</button>
                      </span>
                    {/each}
                  </div>
                {/if}
                {#if !target}
                  <span class="timeline-link-hint">Select an annotation on the timeline to link it here.</span>
                {:else if !links.some(link => link.annotationId === target.id)}
                  <button class="timeline-link-btn" onclick={() => timelineLinks.linkTextletToSelected(t.id)}>Link to {target.label}</button>
                {/if}
              </div>
            {/if}

            <!-- Codes -->
            <div class="body-section">
              <span class="section-label">Codes</span>
              {#if tcodes.length > 0}
                <div class="codes-row">
                  {#each tcodes as code (code.vocabEntryId ?? code.value)}
                    <span class="code-tag" class:vocab-linked={!!code.vocabEntryId}>
                      {code.value}
                      <button class="code-remove" onclick={() => removeCode(t, code)} title="Remove">×</button>
                    </span>
                  {/each}
                </div>
              {/if}
              <div class="code-add-row">
                <input
                  class="code-input"
                  bind:value={codeInput}
                  placeholder="New code…"
                  onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCode(t, codeInput) } }}
                />
                <button class="add-btn" onclick={() => addCode(t, codeInput)} disabled={!codeInput.trim()}>+ Code</button>
              </div>
              {#if vocabs.length > 0}
                <div class="vocab-row">
                  <select onchange={(e) => {
                    const sel = e.currentTarget as HTMLSelectElement
                    const entryId = sel.value
                    if (!entryId) return
                    const vocab = vocabs.find(v => v.entries.some(e => e.id === entryId))
                    const entry = vocab?.entries.find(e => e.id === entryId)
                    if (entry && vocab) addCode(t, entry.value, entry.id, vocab.id)
                    sel.value = ''
                  }}>
                    <option value="">from vocab…</option>
                    {#each vocabs as vocab (vocab.id)}
                      <optgroup label={vocab.name}>
                        {#each vocab.entries as entry (entry.id)}
                          <option value={entry.id}>{entry.value}{entry.description ? ` — ${entry.description}` : ''}</option>
                        {/each}
                      </optgroup>
                    {/each}
                  </select>
                </div>
              {/if}
            </div>
          </div>
        {/if}
      </div>
    {/each}
  </div>
{/if}

{#if notePopup}
  <button class="note-popup-backdrop" onclick={() => notePopup = null} aria-label="Close note"></button>
  <div class="note-popup" style="left:{notePopup.x}px; top:{notePopup.y}px">{notePopup.text}</div>
{/if}

{#if sugNotePopup}
  <button class="note-popup-backdrop" onclick={() => sugNotePopup = null} aria-label="Close note"></button>
  <div class="note-popup sug-note-popup" style="left:{sugNotePopup.x}px; top:{sugNotePopup.y}px">
    <div class="note-popup-author">{sugNotePopup.author}</div>
    <div>{sugNotePopup.text}</div>
  </div>
{/if}

<style>
  .empty-state {
    padding: 1.5rem 1rem;
    font-size: var(--font-sm);
    color: var(--color-text-faint);
    text-align: center;
    line-height: 1.5;
  }

  .textlet-list {
    display: flex;
    flex-direction: column;
    border-bottom: 1px solid var(--color-border);
  }

  .textlet-item {
    display: flex;
    flex-direction: column;
    border-bottom: 1px solid var(--color-border-strong);
  }
  .textlet-item:last-child { border-bottom: none; }

  .textlet-row {
    display: flex;
    align-items: baseline;
    font-size: var(--font-sm);
  }
  .textlet-row:hover { background: var(--color-bg-2); }
  .textlet-item.expanded > .textlet-row { background: var(--color-active-light); }

  .textlet-select {
    flex: 1; display: flex; align-items: baseline; gap: 0.5rem;
    padding: 0.32rem 0.75rem; background: none; border: none;
    cursor: pointer; font: inherit; color: inherit; text-align: left; min-width: 0;
  }

  /* Same hardcoded color/font as PatternsPanel's .slot-text and
   * LogicPanel's quoted-evidence text — a quote should look the same
   * wherever it's cited from. */
  .textlet-text {
    flex: 1;
    color: var(--color-quote);
    font-family: 'CMU Serif', 'Computer Modern', Georgia, serif;
    font-style: italic;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .code-count {
    font-size: var(--font-xs);
    color: var(--color-primary-dark);
    background: var(--color-primary-light);
    border: 1px solid var(--color-primary-border);
    border-radius: var(--radius-xs);
    padding: 0 5px;
    flex-shrink: 0;
  }

  .timeline-link-hint { font-size: var(--font-xs); color: var(--color-text-muted); }
  .timeline-link-btn { font-size: var(--font-xs); align-self: flex-start; padding: 1px 6px; }
  .aligned-with {
    font-size: var(--font-xs);
    color: var(--color-text-muted);
    flex-shrink: 0;
    max-width: 130px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .entity-chip {
    font-size: var(--font-xs);
    color: var(--color-text-1);
    background: color-mix(in srgb, var(--chip-color) 22%, var(--color-bg-0));
    border: 1px solid color-mix(in srgb, var(--chip-color) 55%, var(--color-border));
    border-radius: var(--radius-xs);
    padding: 0 5px;
    flex-shrink: 0;
    max-width: 90px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .code-tag.entity-tag {
    background: color-mix(in srgb, var(--chip-color) 22%, var(--color-bg-0));
    color: var(--color-text-1);
    border-color: color-mix(in srgb, var(--chip-color) 55%, var(--color-border));
  }
  .code-tag.entity-tag .code-remove { color: var(--color-text-1); }
  .code-tag.entity-tag .code-remove:hover { color: var(--color-danger); }

  .note-popup {
    min-width: 0;
    overflow: visible;
    position: fixed;
    z-index: calc(var(--z-overlay-panel) + 1);
    background: var(--color-bg-0);
    border: 1px solid var(--color-border);
    border-radius: 5px;
    padding: 0.5rem 0.65rem;
    box-shadow: 0 3px 10px rgba(0,0,0,0.14);
    font-size: var(--font-sm);
    max-width: 260px;
    white-space: pre-wrap;
    word-break: break-word;
    color: var(--color-text-1);
    pointer-events: none;
  }

  /* ── Expanded body ───────────────────────────────────────────── */

  .textlet-body {
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    padding: 0.55rem 0.75rem 0.7rem;
  }

  .display-toggle { display: flex; align-items: center; gap: 0.35rem; padding: 0.3rem 0.6rem; font-size: var(--font-sm); color: var(--color-text-muted); border-bottom: 1px solid var(--color-divider); }
  .style-toggle { display: flex; align-items: center; gap: 0.25rem; border: none; background: none; padding: 0; cursor: pointer; align-self: flex-start; }
  .style-toggle:hover { color: var(--color-text-1); }
  .style-chevron { display: inline-block; transition: transform 0.1s; }
  .style-chevron.open { transform: rotate(90deg); }
  .highlight-row { display: flex; gap: 3px; }
  .highlight-swatch { padding: 1px; border: 1px solid var(--color-border); border-radius: 0; background: var(--color-bg-0); line-height: 1; }
  .highlight-swatch span { display: block; width: 1.3rem; padding: 2px 0; text-align: center; font-size: var(--font-sm); }
  .highlight-swatch:hover { border-color: var(--color-text-muted); }
  .highlight-swatch.chosen { border-color: var(--color-primary); outline: 1px solid var(--color-primary); }
  .body-section {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }

  .section-label {
    font-size: var(--font-2xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--color-text-muted);
  }

  .textlet-body textarea {
    resize: vertical;
    font-size: var(--font-sm);
    min-height: 44px;
  }

  /* ── Codes ───────────────────────────────────────────────────── */

  .codes-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
    margin-bottom: 0.15rem;
  }

  .code-tag {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    background: var(--color-primary-light);
    color: var(--color-primary-dark);
    border: 1px solid var(--color-primary-border);
    border-radius: var(--radius-xs);
    padding: 1px 6px 1px 8px;
    font-size: var(--font-xs);
    font-weight: 500;
  }

  .code-tag.vocab-linked {
    background: var(--color-active-light);
    color: var(--color-active-dark);
    border-color: var(--color-active-border);
  }
  .code-tag.vocab-linked .code-remove { color: var(--color-active-dark); }
  .code-tag.vocab-linked .code-remove:hover { color: var(--color-danger); }

  .code-remove {
    background: none;
    border: none;
    padding: 0 1px;
    cursor: pointer;
    font-size: var(--font-sm);
    color: var(--color-primary-dark);
    line-height: 1;
    opacity: 0.6;
  }
  .code-remove:hover { opacity: 1; color: var(--color-danger); }

  .code-add-row {
    display: flex;
    gap: 0.3rem;
  }
  .code-input { flex: 1; min-width: 0; font-size: var(--font-sm); }

  .vocab-row { margin-top: 0.15rem; }
  .vocab-row select { width: 100%; font-size: var(--font-sm); }

  /* ── Suggestion boxes ────────────────────────────────────────── */

  .sug-box {
    border-top: 1px solid var(--color-warn-border);
    border-bottom: 1px solid var(--color-warn-border);
    background: var(--color-warn-bg);
    padding: 0.18rem 0.75rem;
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
  }
  .sug-box-label {
    font-size: var(--font-2xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--color-warn-text);
    padding-top: 0.1rem;
  }
  .sug-row { display: flex; flex-direction: column; gap: 0.08rem; padding-top: 0.12rem; border-top: 1px solid var(--color-warn-light); }
  .sug-row:first-of-type { border-top: none; }
  .sug-trash { display: flex; align-items: center; }

  .note-popup-author { font-size: var(--font-xs); font-weight: 600; color: var(--color-text-3); margin-bottom: 0.2rem; }

  .ghost-item { opacity: 0.85; }
  .ghost-label {
    flex: 1; display: flex; align-items: baseline; gap: 0.5rem;
    padding: 0.32rem 0.75rem; background: none; border: none;
    cursor: pointer; font: inherit; color: inherit; text-align: left; min-width: 0;
  }
  .ghost-label .textlet-text { font-style: italic; color: var(--color-text-muted); }
  .ghost-item.expanded > .textlet-row { background: var(--color-active-light); }

  /* compact accept/reject on the textlet row */
  .textlet-row .sug-btn { margin-right: 0.35rem; line-height: 1.4; }

</style>
