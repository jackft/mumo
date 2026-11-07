<script lang="ts">
  import { onMount, onDestroy } from 'svelte'
  import { SvelteMap, SvelteSet } from 'svelte/reactivity'
  import type { AnnotationStore, Pattern, PatternSchema, TokenStore, Annotation } from '@mumo/core'
  import type { ID } from '@mumo/core'
  import type { SlotFillMode } from './patternTypes.js'
  import type { PMNode } from '@mumo/core'

  const {
    store,
    patterns,
    patternSchemas,
    annotations = [],
    doc,
    editorPane,
    tokenStore,
    selectedPatternId,
    slotFillMode = null,
    peerPatternSelections = [],
    onSelectPattern,
    onFillWithPattern,
    onWidthChange,
    onHoverPattern,
    onHoverNoteItem,
  }: {
    store: AnnotationStore
    patterns: Pattern[]
    patternSchemas: PatternSchema[]
    annotations?: Annotation[]
    doc: PMNode
    editorPane: HTMLElement | null
    tokenStore: TokenStore
    selectedPatternId: ID | null
    slotFillMode?: SlotFillMode | null
    peerPatternSelections?: { patternId: string; color: string }[]
    onSelectPattern: (id: ID) => void
    onFillWithPattern?: (id: ID) => void
    onWidthChange?: (w: number) => void
    onHoverPattern?: (patternId: ID | null) => void
    onHoverNoteItem?: (type: 'pattern' | 'textlet', sourceId: string | null) => void
  } = $props()

  const COLUMN_WIDTH = 20   // the bracket; position marks sit inside it
  const COLUMN_GAP   = 3
  const GUTTER_PAD   = 10
  const MIN_GUTTER   = 80

  // Internal type during column assignment (before right is computed)
  type RawItem = {
    patternId: ID
    label: string
    top: number
    height: number
    complete: boolean
    color: number | undefined
    col: number
  }

  interface Stripe {
    patternId: ID
    label: string
    top: number
    height: number
    complete: boolean
    right: number  // pre-computed CSS right value (px from container right edge)
    color: number | undefined
  }

  interface NoteItem {
    text: string
    label: string     // pattern schema name, or 'Textlet'
    type: 'pattern' | 'textlet'
    sourceId: string  // patternId or markId
  }

  interface LineNote {
    top: number
    notes: NoteItem[]
  }

  const NOTE_ICON_W  = 8
  const NOTE_COL_W   = 16  // reserved column width (icon + badge overflow)
  const NOTE_COL_GAP = 6   // gap between bracket columns and note column

  // Per-turn position mark: a main glyph (e.g. "F" from the role vocab abbrev) with an
  // optional subscript phase (e.g. "b"/"ins" — the sequence-expansion this turn is in).
  // Rendered inside its own pattern's bracket column, so marks indent with nesting depth.
  interface RoleLabel {
    top: number     // vertical center of the member utterance row
    right: number   // this turn's pattern bracket column
    main: string    // main glyph(s)
    sub: string     // subscript (may be '')
    color: string
  }

  let stripes    = $state<Stripe[]>([])
  let lineNotes  = $state<LineNote[]>([])
  let roleLabels = $state<RoleLabel[]>([])

  // A position mark for a turn, split for display: the leading uppercase run is the main
  // glyph and the trailing lowercase is a subscript, e.g. "Fb" → F·b, "Fpursuit" → F·pursuit.
  function splitCode(code: string): { main: string; sub: string } {
    const m = /^[A-Z]+/.exec(code)
    const lead = m ? m[0] : ''
    return { main: lead || code, sub: lead ? code.slice(lead.length) : '' }
  }

  // Position marks for a pattern's DIRECT utterance members: the abbrev of each turn's
  // categorical metric value (opt-in per vocabulary — see VocabEntry.abbrev).
  function directMemberMains(pattern: Pattern): { uttId: string; main: string; sub: string }[] {
    const schema = patternSchemas.find(s => s.id === pattern.schemaId)
    if (!schema) return []
    const out: { uttId: string; main: string; sub: string }[] = []
    for (const slot of pattern.slots) {
      const ann = store.getAnnotation(slot.annotationId)
      if (!ann) continue
      const uttId = (ann.features.utteranceId ?? ann.features.blockNodeId) as string | undefined
      if (!uttId) continue  // pattern-ref fills belong to the child's column
      const slotSchema = schema.slots.find(ss => ss.id === slot.schemaSlotId)
      if (!slotSchema) continue
      const glyphs: string[] = []
      for (const mv of slot.metrics) {
        const metricSchema = slotSchema.metrics.find(m => m.id === mv.schemaId)
        if (metricSchema?.type !== 'categorical' || !metricSchema.vocabularyId) continue
        const vocab = store.getVocabulary(metricSchema.vocabularyId)
        const entry = vocab?.entries.find(e => e.value === mv.value)
        if (entry?.abbrev) glyphs.push(entry.abbrev)
      }
      if (glyphs.length) { const { main, sub } = splitCode(glyphs.join('')); out.push({ uttId, main, sub }) }
    }
    return out
  }

  // Position helpers

  function relTop(el: HTMLElement): number {
    if (!editorPane) return 0
    return el.getBoundingClientRect().top
      - editorPane.getBoundingClientRect().top
      + editorPane.scrollTop
  }

  function relBottom(el: HTMLElement): number {
    if (!editorPane) return 0
    return el.getBoundingClientRect().bottom
      - editorPane.getBoundingClientRect().top
      + editorPane.scrollTop
  }

  // Utterance lookup

  function uttIdForMark(markId: string): string | null {
    let found: string | null = null
    ;(_liveDoc ?? doc).forEach((node: PMNode) => {
      if (found || node.type?.name !== 'utterance') return
      let hit = false
      node.forEach((inline: PMNode) => {
        if (hit) return
        if (inline.isText) {
          if (inline.marks?.some(m => m.type.name === 'annotation' && m.attrs.id === markId)) hit = true
          return
        }
        inline.forEach?.((t: PMNode) => {
          if (t.marks?.some(m => m.type.name === 'annotation' && m.attrs.id === markId)) hit = true
        })
      })
      if (hit) found = node.attrs.id as string
    })
    return found
  }

  function uttIdForToken(tokenId: string, features?: Record<string, unknown>): string | null {
    return tokenStore.getToken(tokenId)?.uttId ?? (features?.uttId as string | undefined) ?? null
  }

  function uttIdsForPattern(pattern: Pattern, visited: Set<string> = new Set()): Set<string> {
    const ids = new SvelteSet<string>()
    if (visited.has(pattern.id)) return ids
    visited.add(pattern.id)
    for (const slot of pattern.slots) {
      const ann = store.getAnnotation(slot.annotationId)
      if (!ann) continue
      const uttId = ann.features.utteranceId as string | undefined
      if (uttId) { ids.add(uttId); continue }
      const markAnchor = ann.anchors.find(a => a.type === 'mark')
      if (markAnchor?.type === 'mark') {
        const id = uttIdForMark(markAnchor.markId)
        if (id) ids.add(id)
        continue
      }
      const tokenId = ann.features.tokenId as string | undefined
      if (tokenId) {
        const id = uttIdForToken(tokenId, ann.features)
        if (id) ids.add(id)
        continue
      }
      const refPatternId = ann.features.patternId as string | undefined
      if (refPatternId) {
        const refFrame = patterns.find(f => f.id === refPatternId)
        if (refFrame) for (const id of uttIdsForPattern(refFrame, visited)) ids.add(id)
      }
    }
    return ids
  }

  // Column assignment (greedy interval scheduling)

  function assignColumns(items: Omit<RawItem, 'col'>[]): RawItem[] {
    const getBottom = (item: Omit<RawItem, 'col'>) => item.top + item.height
    // Containment depth: how many other items geometrically contain this item.
    // More contained → lower col → closer to text (left in gutter).
    const depths = items.map((item, _, arr) =>
      arr.filter(other => other !== item &&
        other.top <= item.top && getBottom(other) >= getBottom(item)
      ).length
    )
    const indexed = items.map((item, i) => ({ item, depth: depths[i]! }))
    indexed.sort((a, b) => b.depth - a.depth || a.item.top - b.item.top)
    const colEnds: number[] = []
    return indexed.map(({ item }) => {
      let col = colEnds.findIndex(end => end + 4 <= item.top)
      if (col === -1) { col = colEnds.length; colEnds.push(0) }
      colEnds[col] = item.top + item.height
      return { ...item, col }
    })
  }

  // Stripe computation

  function computeStripes() {
    if (!editorPane) { stripes = []; lineNotes = []; roleLabels = []; return }
    const raw: Omit<RawItem, 'col'>[] = []

    function midOf(uttId: string): number | null {
      const el = editorPane!.querySelector(`[data-id="${CSS.escape(uttId)}"]`) as HTMLElement | null
      if (!el) return null
      return (relTop(el) + relBottom(el)) / 2
    }
    function boxOf(uttId: string): { top: number; bottom: number } | null {
      const el = editorPane!.querySelector(`[data-id="${CSS.escape(uttId)}"]`) as HTMLElement | null
      if (!el) return null
      return { top: relTop(el), bottom: relBottom(el) }
    }

    // Nested patterns are labeled by WHERE they hang: the parent slot's label/name
    // (e.g. pre/ins/post) plus any set categorical metric on the referencing fill
    // (resolved to its vocab abbrev, e.g. "repair"). Roots keep the schema name.
    // All data-driven — slot names and vocabularies come from the schema.
    const refLabelOf = new Map<ID, string>()
    for (const q of patterns) {
      const qSchema = patternSchemas.find(s => s.id === q.schemaId)
      if (!qSchema) continue
      for (const slot of q.slots) {
        const childId = store.getAnnotation(slot.annotationId)?.features.patternId as string | undefined
        if (!childId) continue
        const ss = qSchema.slots.find(x => x.id === slot.schemaSlotId)
        if (!ss) continue
        const parts: string[] = [(ss.label ?? ss.name ?? '').trim()].filter(Boolean)
        for (const mv of slot.metrics) {
          const metricSchema = ss.metrics.find(m => m.id === mv.schemaId)
          if (metricSchema?.type !== 'categorical' || mv.value == null || mv.value === '') continue
          const vocab = metricSchema.vocabularyId ? store.getVocabulary(metricSchema.vocabularyId) : undefined
          const entry = vocab?.entries.find(en => en.value === mv.value)
          parts.push(entry?.abbrev ?? String(mv.value))
        }
        if (parts.length) refLabelOf.set(childId, parts.join(' '))
      }
    }

    // Per-pattern direct-member position marks with resolved vertical position.
    const labelsByPattern = new Map<ID, { top: number; main: string; sub: string }[]>()

    for (const pattern of patterns) {
      const schema = patternSchemas.find(s => s.id === pattern.schemaId)
      if (!schema) continue

      const uttIds = uttIdsForPattern(pattern)
      if (uttIds.size === 0) continue

      // Bracket spans from the top of the first member turn to the bottom of the last.
      const tops: number[] = []
      const bottoms: number[] = []
      for (const uttId of uttIds) {
        const b = boxOf(uttId)
        if (b) { tops.push(b.top); bottoms.push(b.bottom) }
      }
      if (tops.length === 0) continue

      const top    = Math.min(...tops)
      const bottom = Math.max(...bottoms)
      const height = Math.max(bottom - top, 2)

      const complete = schema.slots
        .filter(s => s.required)
        .every(s => pattern.slots.some(fi => fi.schemaSlotId === s.id))

      raw.push({ patternId: pattern.id, label: refLabelOf.get(pattern.id) ?? schema.name, top, height, complete, color: schema.color })

      // The mark comes straight from the turn's position code (abbrev), split into a
      // main glyph + subscript. No structural phase derivation.
      const labels = directMemberMains(pattern)
        .map(m => { const t = midOf(m.uttId); return t !== null ? { top: t, main: m.main, sub: m.sub } : null })
        .filter((l): l is { top: number; main: string; sub: string } => l !== null)
      if (labels.length) labelsByPattern.set(pattern.id, labels)
    }

    const withCols = assignColumns(raw)
    const maxCol   = withCols.reduce((m, s) => Math.max(m, s.col), -1)

    // Columns pack tightly; nested sequences step out by one column each. Position marks
    // render inside their own column (no separate lane), so columns stay narrow.
    const hasNotes = patterns.some(f => Object.values(f.notes ?? {}).some(a => a.length > 0)) ||
                     annotations.some(a => Object.values((a.features.notes as Record<string, {text:string}[]> | undefined) ?? {}).some(e => e.length > 0))
    const pitch = COLUMN_WIDTH + COLUMN_GAP
    const numCols = maxCol + 1
    const bracketsTotal = numCols > 0 ? numCols * COLUMN_WIDTH + (numCols - 1) * COLUMN_GAP : 0
    const noteExtra = hasNotes ? NOTE_COL_GAP + NOTE_COL_W : 0
    const gw = Math.max(MIN_GUTTER, 2 * GUTTER_PAD + bracketsTotal + noteExtra)

    // col 0 is closest to the text; higher columns step toward the scrollbar.
    const bracketRight = (col: number) => gw - GUTTER_PAD - COLUMN_WIDTH - col * pitch

    stripes = withCols.map(item => ({
      patternId: item.patternId,
      label:     item.label,
      top:       item.top,
      height:    item.height,
      complete:  item.complete,
      right:     bracketRight(item.col),
      color:     item.color,
    }))

    // Position marks — right edge pinned just text-ward of the spine name, so a wide mark
    // (e.g. Fpost) grows LEFT into the bracket mouth rather than overlapping the name.
    const SPINE_CLEAR = 7
    const rl: RoleLabel[] = []
    for (const item of withCols) {
      const pls = labelsByPattern.get(item.patternId)
      if (!pls) continue
      const right = bracketRight(item.col) + SPINE_CLEAR
      const color = item.color !== undefined ? '#' + item.color.toString(16).padStart(6, '0') : 'black'
      for (const l of pls) rl.push({ top: l.top, right, main: l.main, sub: l.sub, color })
    }
    roleLabels = rl

    // Aggregate notes by utterance line
    const byUtt = new SvelteMap<string, { top: number; notes: NoteItem[] }>()

    function addNote(uttId: string, mid: number, item: NoteItem) {
      const entry = byUtt.get(uttId)
      if (entry) { entry.notes.push(item) }
      else        { byUtt.set(uttId, { top: mid, notes: [item] }) }
    }

    // Pattern notes: tied to the topmost utterance of the pattern
    for (const pattern of patterns) {
      const patternNotes = pattern.notes ?? {}
      if (!Object.values(patternNotes).some(a => a.length > 0)) continue
      const noteText = Object.entries(patternNotes)
        .flatMap(([a, entries]) => entries.map(e => `${a}: ${e.text}`))
        .join('\n')
      const schema = patternSchemas.find(s => s.id === pattern.schemaId)
      const uttIds = uttIdsForPattern(pattern)
      let topUttId = ''
      let minMid = Infinity
      for (const uttId of uttIds) {
        const el = editorPane.querySelector(`[data-id="${CSS.escape(uttId)}"]`) as HTMLElement | null
        if (!el) continue
        const mid = (relTop(el) + relBottom(el)) / 2
        if (mid < minMid) { minMid = mid; topUttId = uttId }
      }
      if (topUttId) addNote(topUttId, minMid, { text: noteText, label: schema?.name ?? 'Pattern', type: 'pattern', sourceId: pattern.id })
    }

    // Textlet notes: tied to the utterance containing the mark
    for (const ann of annotations) {
      const annNotes = (ann.features.notes as Record<string, { text: string; createdAt: number }[]> | undefined) ?? {}
      const noteText = Object.entries(annNotes)
        .flatMap(([a, entries]) => entries.map(e => `${a}: ${e.text}`))
        .join('\n')
      if (!noteText) continue
      const markAnchor = ann.anchors.find(a => a.type === 'mark')
      if (!markAnchor || markAnchor.type !== 'mark') continue
      const uttId = uttIdForMark(markAnchor.markId)
      if (!uttId) continue
      const el = editorPane.querySelector(`[data-id="${CSS.escape(uttId)}"]`) as HTMLElement | null
      if (!el) continue
      addNote(uttId, (relTop(el) + relBottom(el)) / 2, { text: noteText, label: 'Textlet', type: 'textlet', sourceId: markAnchor.markId })
    }

    lineNotes = Array.from(byUtt.values())
    onWidthChange?.(gw)
  }

  // Setup

  let _ro: ResizeObserver | null = null
  // Holds the doc passed to the most recent refresh() call, so computeStripes
  // always uses the live document rather than the potentially-stale doc prop
  // (currentDoc in App.svelte is non-reactive and may lag behind in collab).
  let _liveDoc: PMNode | null = null

  export function refresh(liveDoc?: PMNode) {
    if (liveDoc) _liveDoc = liveDoc
    requestAnimationFrame(computeStripes)
  }

  onMount(() => {
    if (editorPane) {
      _ro = new ResizeObserver(() => requestAnimationFrame(computeStripes))
      _ro.observe(editorPane)
      editorPane.addEventListener('scroll', computeStripes)
    }
    requestAnimationFrame(computeStripes)
  })

  onDestroy(() => {
    _ro?.disconnect()
    editorPane?.removeEventListener('scroll', computeStripes)
  })

  const patternFillMode = $derived(slotFillMode != null)

  let notePopup            = $state<{ notes: NoteItem[]; x: number; y: number } | null>(null)
  let expandedNoteIndices  = $state<Set<number>>(new Set())

  function openNotePopup(e: MouseEvent, notes: NoteItem[]) {
    e.stopPropagation()
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    notePopup = { notes, x: rect.left, y: rect.bottom + 6 }
    expandedNoteIndices = new Set()
  }

  function closeNotePopup() {
    notePopup = null
    onHoverNoteItem?.('pattern', null)
  }

  function toggleExpanded(i: number) {
    const next = new SvelteSet(expandedNoteIndices)
    if (next.has(i)) next.delete(i); else next.add(i)
    expandedNoteIndices = next
  }
</script>

{#each stripes as stripe (stripe.patternId)}
  {@const selected = selectedPatternId === stripe.patternId}
  {@const peerSels = (peerPatternSelections ?? []).filter(p => p.patternId === stripe.patternId)}
  {@const borderColor = stripe.color !== undefined ? '#' + stripe.color.toString(16).padStart(6, '0') : 'black'}
  <button
    class="bracket"
    class:selected
    class:complete={stripe.complete}
    class:pattern-fill-target={patternFillMode && stripe.patternId !== slotFillMode?.patternId}
    style="top:{stripe.top}px; height:{stripe.height}px; right:{stripe.right}px; width:{COLUMN_WIDTH}px; border-color:{borderColor}"
    title="{stripe.label}{stripe.complete ? '' : ' (incomplete)'}"
    onmouseenter={() => onHoverPattern?.(stripe.patternId)}
    onmouseleave={() => onHoverPattern?.(null)}
    onclick={() => {
      if (slotFillMode != null && stripe.patternId !== slotFillMode.patternId) {
        onFillWithPattern?.(stripe.patternId)
      } else {
        onSelectPattern(stripe.patternId)
      }
    }}
  >
    {#each peerSels as ps, i (ps.color)}
      <span class="peer-dot" style="background:{ps.color}; top:{4 + i * 9}px"></span>
    {/each}
  </button>
{/each}

<!-- Schema name written along the bracket spine, breaking the line (…—Sequence—…) -->
{#each stripes as stripe (stripe.patternId)}
  {@const nameColor = stripe.color !== undefined ? '#' + stripe.color.toString(16).padStart(6, '0') : 'black'}
  <span class="spine-name-wrap" style="top:{stripe.top}px; height:{stripe.height}px; right:{stripe.right - 4}px">
    <span class="spine-name" style="color:{nameColor}">{stripe.label}</span>
  </span>
{/each}

{#each roleLabels as r (r.top + ':' + r.right)}
  <span class="role-label" style="top:{r.top}px; right:{r.right}px; color:{r.color}"
  >{r.main}{#if r.sub}<sub>{r.sub}</sub>{/if}</span>
{/each}

{#each lineNotes as ln (ln.top)}
  <button
    class="line-note"
    style="top:{ln.top - 5}px; right:{GUTTER_PAD}px"
    aria-label="View note{ln.notes.length > 1 ? 's' : ''}"
    onclick={(e) => openNotePopup(e, ln.notes)}
  >
    <svg viewBox="0 0 8 10" width="{NOTE_ICON_W}" height="10" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M0.5,0.5 H5 L7.5,3 V9.5 H0.5 Z"/>
      <polyline points="5,0.5 5,3 7.5,3"/>
      <line x1="1.5" y1="5" x2="6" y2="5"/>
      <line x1="1.5" y1="6.5" x2="6" y2="6.5"/>
      <line x1="1.5" y1="8.5" x2="4.5" y2="8.5"/>
    </svg>
    {#if ln.notes.length > 1}
      <span class="note-count">{ln.notes.length}</span>
    {/if}
  </button>
{/each}

{#if notePopup}
  <button class="note-popup-backdrop" onclick={closeNotePopup} aria-label="Close note"></button>
  <div class="note-popup" style="left:{notePopup.x}px; top:{notePopup.y}px">
    <div class="note-popup-header">
      <span class="note-popup-title">Note{notePopup.notes.length > 1 ? 's' : ''}</span>
      <button class="note-popup-close" onclick={closeNotePopup} aria-label="Close">×</button>
    </div>
    {#each notePopup.notes as item, i (item.sourceId)}
      {#if notePopup.notes.length === 1}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="note-popup-single"
          onmouseenter={() => onHoverNoteItem?.(item.type, item.sourceId)}
          onmouseleave={() => onHoverNoteItem?.(item.type, null)}
        >
          <div class="note-popup-label">{item.label}</div>
          <p class="note-popup-text">{item.text}</p>
        </div>
      {:else}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="note-popup-item"
          class:note-popup-item--sep={i > 0}
          onmouseenter={() => onHoverNoteItem?.(item.type, item.sourceId)}
          onmouseleave={() => onHoverNoteItem?.(item.type, null)}
        >
          <button class="note-popup-toggle" onclick={() => toggleExpanded(i)}>
            <span class="note-popup-arrow">{expandedNoteIndices.has(i) ? '▾' : '▸'}</span>
            <span class="note-popup-label">{item.label}</span>
          </button>
          {#if expandedNoteIndices.has(i)}
            <p class="note-popup-text">{item.text}</p>
          {/if}
        </div>
      {/if}
    {/each}
  </div>
{/if}

<style>
  /* ] bracket: right bar + top/bottom caps, rounded right corners */
  .bracket {
    position: absolute;
    border-left: none;
    border-right: 1.5px solid black;
    border-top: 1.5px solid black;
    border-bottom: 1.5px solid black;
    border-radius: 0 var(--radius-sm, 4px) var(--radius-sm, 4px) 0;
    opacity: 0.18;
    cursor: pointer;
    transition: opacity 0.12s;
    z-index: 4;
    overflow: visible;
    display: flex;
    align-items: center;
    background: none; padding: 0; font: inherit; color: inherit;
    justify-content: center;
  }

  .bracket.complete { opacity: 0.45; }
  .bracket.selected { opacity: 1 !important; }
  .bracket:hover    { opacity: 1 !important; }

  .bracket.pattern-fill-target { opacity: 0.35; border-color: #2e7d32 !important; }
  .bracket.pattern-fill-target:hover { opacity: 1 !important; background: #e8f5e9; }

  /* Per-turn position mark (e.g. F with subscript "b" → Fb), centered on the member
     utterance row, in the text-ward part of its bracket column (clear of the spine name). */
  .role-label {
    position: absolute;
    transform: translateY(-50%);
    text-align: center;
    box-sizing: border-box;
    font-size: 9px;
    font-weight: 700;
    line-height: 1;
    pointer-events: none;
    z-index: 6;  /* above the spine name, so a mark is never hidden by it */
    white-space: nowrap;
  }
  .role-label sub {
    font-size: 6px;
    font-weight: 600;
  }

  /* Schema name written along the bracket spine. The wrapper is full bracket height and
     vertically centers the name; the name's background breaks the spine line around it. */
  .spine-name-wrap {
    position: absolute;
    width: 9px;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    z-index: 5;  /* above the bracket bar (z 4), below the marks (z 6) */
  }
  .spine-name {
    writing-mode: vertical-rl;
    font-size: 8px;
    font-weight: 700;
    letter-spacing: 0.02em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-height: 100%;
    padding: 1px 0;
    background: var(--color-bg-0, #fff);
  }

  .line-note {
    position: absolute;
    color: #aaa;
    cursor: pointer;
    z-index: 6;
    display: flex;
    align-items: center;
    background: none;
    border: none;
    padding: 0;
    transition: color 0.1s;
  }
  .line-note:hover { color: var(--color-text-1, #333); }

  .note-count {
    position: absolute;
    top: -4px;
    right: -5px;
    font-size: 8px;
    font-weight: 700;
    line-height: 1;
    background: #888;
    color: #fff;
    border-radius: var(--radius-md, 6px);
    padding: 0 2px;
    min-width: 10px;
    text-align: center;
  }

  .peer-dot {
    position: absolute;
    left: 2px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    pointer-events: none;
    opacity: 0.85;
  }

  .note-popup-backdrop {
    position: fixed;
    inset: 0;
    z-index: var(--z-overlay-panel, 1000);
    background: transparent;
    border: none;
    padding: 0;
    cursor: default;
  }

  .note-popup {
    position: fixed;
    z-index: calc(var(--z-overlay-panel, 1000) + 1);
    background: var(--color-bg-0, #fff);
    border: 1px solid var(--color-border, #ccc);
    border-radius: 5px;
    box-shadow: 0 3px 10px rgba(0,0,0,0.14);
    font-size: 0.8rem;
    max-width: 280px;
    min-width: 180px;
    word-break: break-word;
    color: var(--color-text-1, #222);
    overflow: hidden;
  }

  .note-popup-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.3rem 0.5rem 0.3rem 0.65rem;
    border-bottom: 1px solid var(--color-border-strong, #eee);
    background: var(--color-bg-1, #f8f8f8);
  }

  .note-popup-title {
    font-size: 0.7rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--color-text-light, #888);
  }

  .note-popup-close {
    background: none;
    border: none;
    padding: 0 2px;
    font-size: 1rem;
    line-height: 1;
    color: var(--color-text-placeholder, #aaa);
    cursor: pointer;
    border-radius: var(--radius-xs, 3px);
  }
  .note-popup-close:hover { color: var(--color-text-1, #333); background: var(--color-bg-2, #eee); }

  .note-popup-single {
    padding: 0.1rem 0;
  }
  .note-popup-single:hover { background: var(--color-bg-2, #f5f5f5); }

  .note-popup-item {
    padding: 0.3rem 0.65rem 0.3rem 0;
  }
  .note-popup-item--sep {
    border-top: 1px solid var(--color-border-strong, #eee);
  }

  .note-popup-toggle {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    width: 100%;
    background: none;
    border: none;
    padding: 0.1rem 0.65rem;
    cursor: pointer;
    font: inherit;
    text-align: left;
    border-radius: var(--radius-xs, 3px);
  }
  .note-popup-toggle:hover { background: var(--color-bg-2, #f5f5f5); }

  .note-popup-arrow {
    font-size: 0.65rem;
    color: var(--color-text-light, #888);
    flex-shrink: 0;
  }

  .note-popup-label {
    font-size: 0.68rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--color-text-3, #666);
    padding: 0.3rem 0.65rem 0.1rem;
    display: block;
  }

  .note-popup-text {
    margin: 0;
    line-height: 1.45;
    white-space: pre-wrap;
    padding: 0.1rem 0.65rem 0.4rem;
  }
</style>
