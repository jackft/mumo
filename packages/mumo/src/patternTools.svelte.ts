// Patterns in the transcript: pointing at things and filling slots.
//
//  · HOVER — the underline that follows the pointer, the highlight a row in
//    the inspector casts on the transcript, and the small menu offering what
//    can fill a slot;
//  · SLOT STYLES — the generated stylesheets that tint filled slots;
//  · SLOT FILL — choosing the text, annotation or nested pattern that fills
//    a slot, by click or from the hover menu;
//  · creating patterns from a selection.

import { getMarkRawText, USER_ORIGIN, newId, isAnnotationReferenced, markAnchorOf } from '@mumo/core'
import type { TokenRecord, ID, Annotation, SlotInstance } from '@mumo/core'
import { HOVER_UNDERLINE_CSS } from './hoverCss.js'
import type { TokenRef, BlockHighlightOverlayPlugin } from '@mumo/editor'
import { SvelteSet } from 'svelte/reactivity'
import type { CollabManager } from './collab.js'
import type { PluginHost } from '@mumo/plugin-host'
import { resolveTokenRanges } from '@mumo/editor'

// Slot fill

interface HoverMenuItem {
  label: string
  kind: 'annotation' | 'token' | 'utterance'
  id: string
  el?: HTMLElement  // undefined for token items (no DOM span)
}

export interface HoverMenuState {
  x: number; y: number
  anchorKey: string
  items: HoverMenuItem[]
}
import { utteranceContentRange } from './docRanges.js'
import type { Session } from './session.svelte.js'

export interface PatternToolsDeps {
  readonly getOrCreateStyle: (id: string) => HTMLStyleElement
  /** Draws the block highlight behind the tokens a hovered pattern covers. */
  readonly blockHighlightPlugin: BlockHighlightOverlayPlugin
  readonly collab: CollabManager
  readonly pluginHost: PluginHost
}

export function createPatternTools(session: Session, app: PatternToolsDeps) {
  /** The pattern selected in the patterns panel. */
  let selectedPatternId = $state<ID | null>(null)
  const { store, tokenStore } = session
  const { getOrCreateStyle, blockHighlightPlugin, collab, pluginHost } = app

  // The tokens the block highlight covers; the overlay reads them when it draws.
  let currentTokenRefs: TokenRef[] = []
  blockHighlightPlugin.setRangeGetter(view => resolveTokenRanges(view, currentTokenRefs, tokenStore))
  let slotStylesQueued = false

  // Written synchronously by ontokenhover before the outer div's mousemove fires
  let _lastTokenHover: { id: string; text: string; x: number; y: number } | null = null

  function handleTokenHover(token: TokenRecord | null, x: number, y: number) {
    _lastTokenHover = token ? { id: token.id, text: token.text, x, y } : null
  }

  let hoverMenu     = $state<HoverMenuState | null>(null)
  let hoverCloseTimer: ReturnType<typeof setTimeout> | null = null

  function hoverCssForAnnotation(annId: string): string {
    const ann = store.getAnnotation(annId)
    if (!ann) return ''
    const uttId = ann.features.utteranceId as string | undefined
    if (uttId) return `[data-id="${CSS.escape(uttId)}"] .utt-content { ${HOVER_UNDERLINE_CSS} }`
    const markAnchor = ann.anchors.find(a => a.type === 'mark')
    if (markAnchor?.type === 'mark') return `.ann-span[data-ann-id="${CSS.escape(markAnchor.markId)}"] { ${HOVER_UNDERLINE_CSS} }`
    const tokenId = ann.features.tokenId as string | undefined
    if (tokenId) return `[data-id="${CSS.escape(tokenId)}"] { ${HOVER_UNDERLINE_CSS} }`
    return ''
  }

  function injectInspectorHover(css: string) {
    getOrCreateStyle('mumo-inspector-hover').textContent = css
  }

  function clearInspectorHover() {
    getOrCreateStyle('mumo-inspector-hover').textContent = ''
  }

  function handleHoverSlot(slotSchemaId: string | null) {
    clearInspectorHover()
    session.editor?.setSlotHighlightToken(null)
    if (!slotSchemaId || !selectedPatternId) return
    const pattern = session.patterns.find(f => f.id === selectedPatternId)
    const slot = pattern?.slots.find(s => s.schemaSlotId === slotSchemaId)
    if (!slot) return
    const ann = store.getAnnotation(slot.annotationId)
    if (!ann) return
    const tokenId = ann.features.tokenId as string | undefined
    if (tokenId) {
      session.editor?.setSlotHighlightToken({ id: tokenId })
      return
    }
    const css = hoverCssForAnnotation(slot.annotationId)
    if (css) injectInspectorHover(css)
  }

  function _timelineHighlightIds(): string[] {
    return session.timelineSelection ? blockIdsForTimeRange(session.timelineSelection.start, session.timelineSelection.end) : []
  }

  function _frameSlotContent(patternId: string): { sels: string[]; tokenRefs: TokenRef[] } {
    const pattern = session.patterns.find(f => f.id === patternId)
    if (!pattern) return { sels: [], tokenRefs: [] }
    const sels: string[] = []
    const tokenRefs: TokenRef[] = []
    for (const slot of pattern.slots) {
      const ann = store.getAnnotation(slot.annotationId)
      if (!ann) continue
      const uttId = ann.features.utteranceId as string | undefined
      if (uttId) { sels.push(`[data-id="${CSS.escape(uttId)}"] .utt-content`); continue }
      const markAnchor = ann.anchors.find(a => a.type === 'mark')
      if (markAnchor?.type === 'mark') { sels.push(`.ann-span[data-ann-id="${CSS.escape(markAnchor.markId)}"]`); continue }
      const tokenId = ann.features.tokenId as string | undefined
      if (tokenId) tokenRefs.push({ id: tokenId })
    }
    return { sels, tokenRefs }
  }

  function handleHoverFrame(patternId: string | null) {
    if (!patternId) {
      blockHighlightPlugin.setHighlightIds(_timelineHighlightIds())
      getOrCreateStyle('mumo-pattern-hover').textContent = ''
      session.editor?.setHoverTokenRefs([])
      return
    }
    blockHighlightPlugin.setHighlightIds(session.timelineSelection ? _blockIdsForFrame(patternId) : [])
    const { sels, tokenRefs } = _frameSlotContent(patternId)
    getOrCreateStyle('mumo-pattern-hover').textContent = sels.length
      ? `${sels.join(', ')} { ${HOVER_UNDERLINE_CSS} }`
      : ''
    session.editor?.setHoverTokenRefs(tokenRefs)
  }

  function handleHoverNoteItem(type: 'pattern' | 'textlet', sourceId: string | null) {
    if (!sourceId) {
      getOrCreateStyle('mumo-pattern-hover').textContent = ''
      getOrCreateStyle('mumo-hover-mark').textContent = ''
      session.editor?.setHoverTokenRefs([])
      return
    }
    if (type === 'pattern') {
      handleHoverFrame(sourceId)
    } else {
      setHoveredMarkId(sourceId)
    }
  }

  // Slot text styling

  function updateSlotStyles() {
    // Always defer: this dispatches a PM transaction, and store observers call it
    // mid-Yjs-transaction (undo, redo, remote sync) before ySyncPlugin has updated
    // the PM doc. Dispatching then makes y-prosemirror diff the stale PM doc against
    // the fragment and write the undone/pre-remote content straight back into Yjs.
    if (slotStylesQueued) return
    slotStylesQueued = true
    queueMicrotask(() => { slotStylesQueued = false; _updateSlotStylesNow() })
  }

  function _updateSlotStylesNow() {
    const rules: string[] = []
    const styledTokens: import('@mumo/editor').StyledTokenRef[] = []
    for (const pattern of session.patterns) {
      const schema = session.patternSchemas.find(s => s.id === pattern.schemaId)
      if (!schema) continue
      for (const inst of pattern.slots) {
        const slotSchema = schema.slots.find(s => s.id === inst.schemaSlotId)
        if (!slotSchema?.style) continue
        const ann = store.getAnnotation(inst.annotationId)
        if (!ann) continue
        const markAnchor = ann.anchors.find(a => a.type === 'mark')
        if (markAnchor?.type === 'mark') {
          const css = _slotStyleToCSS(slotSchema.style)
          if (css) rules.push(`.ann-span[data-ann-id="${CSS.escape(markAnchor.markId)}"] { ${css} }`)
          continue
        }
        const uttId = ann.features.utteranceId as string | undefined
        if (uttId) {
          const css = _slotStyleToCSS(slotSchema.style)
          if (css) rules.push(`[data-id="${CSS.escape(uttId)}"] .utt-content { ${css} }`)
          continue
        }
        const tokenId = ann.features.tokenId as string | undefined
        if (tokenId) styledTokens.push({ ref: { id: tokenId }, style: slotSchema.style })
      }
    }
    getOrCreateStyle('mumo-slot-styles').textContent = rules.join('\n')
    session.editor?.setStyledSlotTokens(styledTokens)
  }

  function _slotStyleToCSS(s: import('@mumo/core').SlotTextStyle): string {
    const parts: string[] = []
    if (s.textColor)       parts.push(`color:${s.textColor}`)
    if (s.backgroundColor) parts.push(`background-color:${s.backgroundColor}`)
    if (s.bold)            parts.push(`font-weight:bold`)
    if (s.italic)          parts.push(`font-style:italic`)
    const td: string[] = []
    if (s.underline)       td.push('underline')
    if (s.strikethrough)   td.push('line-through')
    if (td.length)         parts.push(`text-decoration:${td.join(' ')}`)
    if (s.borderColor)     parts.push(`outline:1px solid ${s.borderColor};border-radius: var(--radius-2xs)`)
    return parts.join(';')
  }

  // Slot reference boxes

  function updateSlotRefStyles(currentSelectedPatternId: ID | null) {
    if (!currentSelectedPatternId) {
      currentTokenRefs = []
      blockHighlightPlugin.setSelectionBoxes([])
      session.editor?.setSelectionMarkSpacers([])
      return
    }
    const selectedPattern = session.patterns.find(f => f.id === currentSelectedPatternId)
    if (!selectedPattern) {
      currentTokenRefs = []
      blockHighlightPlugin.setSelectionBoxes([])
      session.editor?.setSelectionMarkSpacers([])
      return
    }
    const selectors: string[] = []
    const tokenRefs: TokenRef[] = []
    const markIds: string[] = []
    for (const slot of selectedPattern.slots) {
      const ann = store.getAnnotation(slot.annotationId)
      if (!ann) continue
      const uttId = ann.features.utteranceId as string | undefined
      if (uttId) {
        selectors.push(`[data-id="${CSS.escape(uttId)}"] .utt-content`)
        continue
      }
      const markAnchor = ann.anchors.find(a => a.type === 'mark')
      if (markAnchor?.type === 'mark') {
        selectors.push(`.ann-span[data-ann-id="${CSS.escape(markAnchor.markId)}"]`)
        markIds.push(markAnchor.markId)
        continue
      }
      const tokenId = ann.features.tokenId as string | undefined
      if (tokenId) tokenRefs.push({ id: tokenId })
    }
    currentTokenRefs = tokenRefs
    blockHighlightPlugin.setSelectionBoxes(selectors)
    session.editor?.setSelectionMarkSpacers(markIds)
  }

  function injectHighlight(css: string) {
    getOrCreateStyle('mumo-slot-highlight').textContent = css
  }

  function clearHighlight() {
    getOrCreateStyle('mumo-slot-highlight').textContent = ''
  }

  function setRowHighlight(row: HTMLElement | null) {
    if (!row?.dataset.id) { clearHighlight(); return }
    const id = CSS.escape(row.dataset.id)
    injectHighlight(`[data-id="${id}"] .utt-content { ${HOVER_UNDERLINE_CSS} }`)
  }

  function cancelHoverClose() {
    if (hoverCloseTimer !== null) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null }
  }

  function scheduleHoverClose() {
    cancelHoverClose()
    hoverCloseTimer = setTimeout(() => { hoverMenu = null }, 250)
  }

  /** Extract text covered by an annotation mark from the PM doc. */
  function getMarkTextFromDoc(markId: string): string {
    return getMarkRawText(session.editor?.liveDoc() ?? session.currentDoc, markId)
  }

  function broadcastFrameId(id: ID | null) {
    collab.setLocalState('selectedPatternId', id)
  }

  function handleRequestSlotFill(patternId: ID, slotSchemaId: ID, anchorKind: 'textlet' | 'utterance' | 'tier' | 'pattern' | 'any', tierId?: ID) {
    pluginHost.cancelPick()
    session.slotFillMode = { patternId, slotSchemaId, anchorKind, ...(tierId !== undefined ? { tierId } : {}) }
    // Ensure the pattern that owns this slot is selected
    if (selectedPatternId !== patternId) {
      selectedPatternId = patternId
      updateSlotRefStyles(patternId)
    }
    broadcastFrameId(patternId)
    hoverMenu = null
    if (anchorKind !== 'pattern') session.editor?.focus()
  }

  function handleCancelSlotFill() {
    session.slotFillMode = null
    hoverMenu = null
    cancelHoverClose()
    setRowHighlight(null)
    clearHighlight()
  }

  function _blockIdForMark(markId: string): string | null {
    return document.querySelector(`.ann-span[data-ann-id="${CSS.escape(markId)}"]`)
      ?.closest('[data-id]')?.getAttribute('data-id') ?? null
  }

  function _blockIdsForFrame(patternId: string): string[] {
    const pattern = session.patterns.find(f => f.id === patternId)
    if (!pattern) return []
    const ids = new SvelteSet<string>()
    for (const slot of pattern.slots) {
      const ann = store.getAnnotation(slot.annotationId)
      if (!ann) continue
      const uttId = ann.features.utteranceId as string | undefined
      if (uttId) { ids.add(uttId); continue }
      const markAnchor = ann.anchors.find(a => a.type === 'mark')
      if (markAnchor?.type === 'mark') {
        const blockId = _blockIdForMark(markAnchor.markId)
        if (blockId) ids.add(blockId)
        continue
      }
      const tokenUttId = ann.features.uttId as string | undefined
      if (tokenUttId) ids.add(tokenUttId)
    }
    return [...ids]
  }

  function blockIdsForTimeRange(start: number, end: number): string[] {
    const ids: string[] = []
    session.currentDoc.forEach((node) => {
      const s = node.attrs.startTimeSeconds as number | null
      const e = node.attrs.endTimeSeconds as number | null
      if (s == null || e == null) return
      if (s < end && e > start) ids.push(node.attrs.id as string)
    })
    return ids
  }

  function setHoveredMarkId(markId: string | null) {
    getOrCreateStyle('mumo-hover-mark').textContent = markId
      ? `.ann-span[data-ann-id="${CSS.escape(markId)}"] { ${HOVER_UNDERLINE_CSS} }`
      : ''
    const blockId = markId ? _blockIdForMark(markId) : null
    blockHighlightPlugin.setHighlightIds(blockId && session.timelineSelection ? [blockId] : _timelineHighlightIds())
  }

  function handleDeleteTextlet(annId: string, markId: string) {
    store.ydoc.transact(() => {
      session.editor?.removeAnnotationMark(markId)
      store.removeAnnotation(annId)
    }, USER_ORIGIN)
  }

  /** Would nesting `refPatternId` inside `hostPatternId` create a reference cycle?
   *  True when the host is reachable from the ref by following pattern-ref fills. */
  function _wouldCreatePatternCycle(hostPatternId: ID, refPatternId: ID): boolean {
    if (hostPatternId === refPatternId) return true
    const visited = new Set<ID>()
    const stack: ID[] = [refPatternId]
    while (stack.length) {
      const id = stack.pop()!
      if (id === hostPatternId) return true
      if (visited.has(id)) continue
      visited.add(id)
      const p = store.getPattern(id)
      for (const slot of p?.slots ?? []) {
        const nested = store.getAnnotation(slot.annotationId)?.features.patternId as ID | undefined
        if (nested) stack.push(nested)
      }
    }
    return false
  }

  function handleFillWithPattern(refPatternId: ID) {
    if (!session.slotFillMode) return
    const { patternId, slotSchemaId } = session.slotFillMode
    if (_wouldCreatePatternCycle(patternId, refPatternId)) {
      rejectSlotFill('That would nest a pattern inside itself')
      return
    }
    fillSlotWithNewAnnotation(patternId, slotSchemaId, 'pattern', [], { patternId: refPatternId })
  }

  let _slotFillError = $state<string | null>(null)
  /** What the status bar says while a pattern slot is waiting to be filled. */
  const statusFill = $derived.by(() => {
    if (!session.slotFillMode) return null
    const fill = session.slotFillMode
    const schema = session.patternSchemas.find(s => session.patterns.find(f => f.id === fill.patternId)?.schemaId === s.id)
    const slot = schema?.slots.find(s => s.id === fill.slotSchemaId)
    return {
      slotLabel: slot?.label ?? slot?.name ?? '…',
      anchorKind: fill.anchorKind,
      tierName: fill.tierId ? (store.getTier(fill.tierId)?.name ?? fill.tierId) : null,
      error: _slotFillError,
    }
  })
  let _slotFillErrorTimer = 0

  function rejectSlotFill(msg: string) {
    clearTimeout(_slotFillErrorTimer)
    _slotFillError = msg
    _slotFillErrorTimer = window.setTimeout(() => { _slotFillError = null }, 2200)
  }

  function slotAccepts(anchorKind: 'textlet' | 'utterance' | 'tier' | 'pattern' | 'any', itemKind: 'textlet' | 'utterance' | 'pattern' | 'token' | 'tier'): boolean {
    if (anchorKind === 'any') return true
    if (anchorKind === 'textlet') return itemKind === 'textlet' || itemKind === 'token'
    if (anchorKind === 'tier') return itemKind === 'tier'
    return anchorKind === itemKind
  }

  function fillSlotWithNewAnnotation(patternId: ID, slotSchemaId: ID, type: string, anchors: Parameters<typeof store.addAnnotation>[1], features: Record<string, unknown>) {
    if (session.suggestMode) {
      const ann: Annotation = { id: newId(), type, anchors, features }
      // Build the slot the same way fillSlot does in suggest mode, but embed the annotation.
      const pattern = store.getPattern(patternId)
      const schemaId = pattern?.schemaId
        ?? (store.allSuggestions().find(s => s.change.type === 'pattern:add' && s.change.patternId === patternId)?.change as { schemaId: ID } | undefined)?.schemaId
      const patternSchema = schemaId ? store.getPatternSchema(schemaId) : undefined
      const isVariadic = patternSchema?.slots.find(s => s.id === slotSchemaId)?.variadic ?? false
      const existing = pattern?.slots.find(s => s.schemaSlotId === slotSchemaId)
      const slot: SlotInstance = isVariadic
        ? { id: newId(), schemaSlotId: slotSchemaId, annotationId: ann.id, metrics: [] }
        : { id: existing?.id ?? newId(), schemaSlotId: slotSchemaId, annotationId: ann.id, metrics: existing?.metrics ?? [] }
      store.addSuggestion({ type: 'pattern:fill-slot', patternId, slot, pendingAnnotation: ann }, 'user:local')
      session.slotFillMode = null; hoverMenu = null; setRowHighlight(null); clearHighlight()
      return
    }
    store.ydoc.transact(() => {
      const ann = store.addAnnotation(type, anchors, features)
      fillSlot(patternId, slotSchemaId, ann.id)
    }, USER_ORIGIN)
  }

  /** A displaced annotation (e.g. a pattern slot refilled with something
   *  else) is a true orphan only once nothing else still depends on it —
   *  then delete it, and its mark (unless some
   *  other still-live annotation shares that same mark, per store.byMarkId
   *  — marks aren't 1:1 with annotations). */
  function cleanupIfOrphaned(annId: ID): void {
    if (isAnnotationReferenced(store, annId)) return
    const ann = store.getAnnotation(annId)
    if (!ann) return
    const markAnchor = markAnchorOf(ann.anchors)
    store.transact(() => {
      store.removeAnnotation(annId)
      if (markAnchor && store.byMarkId(markAnchor.markId).length === 0) session.editor?.removeAnnotationMark(markAnchor.markId)
    })
  }

  function fillSlot(patternId: ID, slotSchemaId: ID, annotationId: ID) {
    const pattern = store.getPattern(patternId)

    if (session.suggestMode) {
      // Pattern may not exist yet (ghost pattern created via pattern:add suggestion).
      // Look up schema via the real pattern or from the pending pattern:add suggestion.
      const schemaId = pattern?.schemaId
        ?? (store.allSuggestions().find(s => s.change.type === 'pattern:add' && (s.change as { patternId: ID }).patternId === patternId)?.change as { schemaId: ID } | undefined)?.schemaId
      const schema = schemaId ? store.getPatternSchema(schemaId) : undefined
      const isVariadic = schema?.slots.find(s => s.id === slotSchemaId)?.variadic ?? false
      const existing = pattern?.slots.find(s => s.schemaSlotId === slotSchemaId)
      const slot: SlotInstance = isVariadic
        ? { id: newId(), schemaSlotId: slotSchemaId, annotationId, metrics: [] }
        : { id: existing?.id ?? newId(), schemaSlotId: slotSchemaId, annotationId, metrics: existing?.metrics ?? [] }
      store.addSuggestion({ type: 'pattern:fill-slot', patternId, slot }, 'user:local')
      session.slotFillMode = null
      hoverMenu = null
      setRowHighlight(null)
      clearHighlight()
      return
    }

    if (!pattern) return
    const schema = store.getPatternSchema(pattern.schemaId)
    const isVariadic = schema?.slots.find(s => s.id === slotSchemaId)?.variadic ?? false

    let displacedAnnotationId: ID | undefined
    {
      let newSlots: SlotInstance[]
      if (isVariadic) {
        const inst = { id: newId(), schemaSlotId: slotSchemaId, annotationId, metrics: [] }
        newSlots = [...pattern.slots, inst]
        lastFilledInstance = { patternId, instanceId: inst.id }
      } else {
        const existing = pattern.slots.find(s => s.schemaSlotId === slotSchemaId)
        const inst = { id: existing?.id ?? newId(), schemaSlotId: slotSchemaId, annotationId, metrics: existing?.metrics ?? [] }
        newSlots = [...pattern.slots.filter(s => s.schemaSlotId !== slotSchemaId), inst]
        lastFilledInstance = { patternId, instanceId: inst.id }
        // Refilling a non-variadic slot displaces whatever annotation it
        // used to point at — clean it up once it's a true orphan (checked
        // below, AFTER the pattern no longer references it).
        if (existing && existing.annotationId !== annotationId) displacedAnnotationId = existing.annotationId
      }
      // One transaction: the slot update and any displaced-orphan cleanup
      // are a single undo step, and remote peers never see the in-between.
      store.transact(() => {
        store.updatePattern(patternId, { slots: newSlots })
        if (displacedAnnotationId) cleanupIfOrphaned(displacedAnnotationId)
      })
    }
    // Variadic slots keep fill mode armed so the coder can click turn after turn;
    // Escape / the panel's cancel button disarms. Non-variadic slots disarm as before.
    if (!isVariadic) session.slotFillMode = null
    hoverMenu = null
    setRowHighlight(null)
    clearHighlight()
  }

  // The most recently filled slot instance — target for the panel's role hotkeys.
  let lastFilledInstance = $state<{ patternId: ID; instanceId: ID } | null>(null)

  // CA sequences: range-select → sequence, and promote-to-subsequence

  /** Utterance ids of blocks intersecting the current PM selection, in document order. */
  function _selectedUttIds(): ID[] {
    const view = session.editor?.getView()
    if (!view) return []
    const { from, to } = view.state.selection
    if (from === to) return []
    const ids: ID[] = []
    view.state.doc.forEach((node, offset) => {
      if (node.type.name !== 'utterance') return
      if (offset < to && offset + node.nodeSize > from) {
        const id = node.attrs['id'] as ID | null
        if (id) ids.push(id)
      }
    })
    return ids
  }

  /** Alt+S: create a pattern from the selected turns — uses the first schema with a
   *  variadic utterance slot (no built-in schema is assumed). The selection is the
   *  transcript text selection (edit mode) or the timeline drag range (annotate mode). */
  function createSequenceFromSelection() {
    let uttIds = _selectedUttIds()
    if (uttIds.length === 0 && session.timelineSelection) uttIds = blockIdsForTimeRange(session.timelineSelection.start, session.timelineSelection.end)
    if (uttIds.length === 0) return
    const schemaDef = store.allPatternSchemas().find(sc =>
      sc.slots.some(sl => sl.variadic && (sl.anchorKind === 'utterance' || sl.anchorKind === 'any')))
    const slotDef = schemaDef?.slots.find(sl => sl.variadic && (sl.anchorKind === 'utterance' || sl.anchorKind === 'any'))
    if (!schemaDef || !slotDef) return
    let newPatternId: ID | null = null
    store.ydoc.transact(() => {
      const p = store.addPattern(schemaDef.id)
      newPatternId = p.id
      const slots: SlotInstance[] = uttIds.map(uttId => {
        const ann = store.addAnnotation('utterance', [], { utteranceId: uttId })
        return { id: newId(), schemaSlotId: slotDef.id, annotationId: ann.id, metrics: [] }
      })
      store.updatePattern(p.id, { slots })
    }, USER_ORIGIN)
    if (newPatternId) {
      selectedPatternId = newPatternId
      broadcastFrameId(newPatternId)
      updateSlotRefStyles(newPatternId)
      const p = store.getPattern(newPatternId)
      const first = p?.slots[0]
      if (first) lastFilledInstance = { patternId: newPatternId, instanceId: first.id }
      session.showInspector = true
    }
  }

  /** Move the given fills into a new nested pattern of the same schema, referenced from
   *  the chosen pattern-anchor slot. Fills keep their own slot ids (same schema, so they
   *  stay valid). One transact = one undo step. */
  function handlePromoteToSubsequence(parentPatternId: ID, instanceIds: ID[], targetSlotId: ID) {
    const parent = store.getPattern(parentPatternId)
    if (!parent || instanceIds.length === 0) return
    let childId: ID | null = null
    store.ydoc.transact(() => {
      const child = store.addPattern(parent.schemaId)
      childId = child.id
      const moved = parent.slots.filter(s => instanceIds.includes(s.id))
      store.updatePattern(child.id, { slots: moved })
      const refAnn = store.addAnnotation('pattern', [], { patternId: child.id })
      store.updatePattern(parentPatternId, {
        slots: [
          ...parent.slots.filter(s => !instanceIds.includes(s.id)),
          { id: newId(), schemaSlotId: targetSlotId, annotationId: refAnn.id, metrics: [] },
        ],
      })
    }, USER_ORIGIN)
    if (childId) {
      selectedPatternId = childId
      broadcastFrameId(childId)
      updateSlotRefStyles(childId)
    }
  }

  // Create a new pattern and immediately fill the armed pattern-anchored slot with a
  // reference to it ("new Sequence here"), then select the child for coding.
  function handleCreateNestedPattern(schemaId: ID) {
    if (!session.slotFillMode) return
    const { patternId, slotSchemaId } = session.slotFillMode
    let childId: ID | null = null
    store.ydoc.transact(() => {
      const child = store.addPattern(schemaId)
      childId = child.id
      const ann = store.addAnnotation('pattern', [], { patternId: child.id })
      const pattern = store.getPattern(patternId)
      if (!pattern) return
      store.updatePattern(patternId, {
        slots: [...pattern.slots, { id: newId(), schemaSlotId: slotSchemaId, annotationId: ann.id, metrics: [] }],
      })
    }, USER_ORIGIN)
    session.slotFillMode = null
    if (childId) selectedPatternId = childId
  }

  function fillSlotFromHoverItem(item: HoverMenuItem) {
    if (!session.slotFillMode) return
    const { patternId, slotSchemaId, anchorKind } = session.slotFillMode
    if (item.kind === 'annotation') {
      if (!slotAccepts(anchorKind, 'textlet')) { rejectSlotFill(`This slot expects a ${anchorKind}`); return }
      fillSlot(patternId, slotSchemaId, item.id)
    } else if (item.kind === 'token') {
      if (!slotAccepts(anchorKind, 'token')) { rejectSlotFill(`This slot expects a ${anchorKind}`); return }
      fillSlotWithNewAnnotation(patternId, slotSchemaId, 'token', [], { tokenId: item.id })
    } else if (item.kind === 'utterance') {
      if (!slotAccepts(anchorKind, 'utterance')) { rejectSlotFill(`This slot expects a ${anchorKind}`); return }
      fillSlotWithNewAnnotation(patternId, slotSchemaId, 'utterance', [], { utteranceId: item.id })
    }
    cancelHoverClose()
  }

  function handleEditorMouseMove(e: MouseEvent) {
    if (!session.slotFillMode && !session.pluginPick) { if (hoverMenu) hoverMenu = null; setRowHighlight(null); return }
    const target = e.target as Element

    // Bold the whole utterance/event when hovering its line number
    const linenumEl = target.closest('.utt-linenum') as HTMLElement | null
    setRowHighlight(linenumEl ? linenumEl.closest('.utt-row') as HTMLElement | null : null)

    // Grounding mode only wants the row-bold affordance above — the rest of
    // this function (textlet/token hover menu) is pattern slot-fill-only.
    if (!session.slotFillMode) return

    const items: HoverMenuItem[] = []

    // Annotation mark spans (textlets) — data-ann-id holds the mark ID, not the annotation ID.
    // Overlapping textlets render as nested spans; walk up to collect all of them.
    const annEls: HTMLElement[] = []
    let _el: Element | null = target
    while (_el) {
      if (_el.classList.contains('ann-span') && (_el as HTMLElement).dataset.annId) {
        annEls.push(_el as HTMLElement)
      }
      _el = _el.parentElement
    }
    const firstAnnEl = annEls[0] ?? null
    for (const annEl of annEls) {
      const markId = annEl.dataset.annId!
      const anns = store.byMarkId(markId)
      if (anns.length > 0) {
        const text = getMarkTextFromDoc(markId)
        items.push({ label: `textlet: "${text.slice(0, 28) || markId.slice(0, 8)}"`, kind: 'annotation', id: anns[0]!.id, el: annEl })
      }
    }

    // Word tokens — detected via the token-hover plugin (posAtCoords + TokenStore offset scan)
    if (_lastTokenHover) {
      const label = _lastTokenHover.text ? `"${_lastTokenHover.text}"` : 'token'
      items.push({ label: `token: ${label}`, kind: 'token', id: _lastTokenHover.id })
    }

    if (items.length > 0) {
      cancelHoverClose()
      // Anchor to the textlet span element if present; otherwise use cursor position
      const anchorKey = firstAnnEl?.dataset.annId ?? _lastTokenHover?.id ?? ''
      if (hoverMenu?.anchorKey !== anchorKey) {
        let x: number, y: number
        if (firstAnnEl) {
          const rect = firstAnnEl.getBoundingClientRect()
          x = rect.left + rect.width / 2
          y = rect.top - 2
        } else {
          x = _lastTokenHover!.x
          y = _lastTokenHover!.y - 2  // y is already token top from coordsAtPos
        }
        hoverMenu = { x, y, anchorKey, items }
      }
    } else {
      scheduleHoverClose()
    }
  }

  function handleTokenClick(token: TokenRecord) {
    // A plugin is waiting for the user to point at something: a clicked
    // word is that exact span.
    if (session.pluginPick) {
      const base = utteranceContentRange(session.editor?.liveDoc() ?? session.currentDoc, token.uttId)?.from
      if (base !== undefined) {
        pluginHost.deliverPick({
          kind: 'token', tokenId: token.id, utteranceId: token.uttId,
          from: base + token.startOffset, to: base + token.endOffset,
        })
      }
      return
    }
    if (!session.slotFillMode) return
    if (!slotAccepts(session.slotFillMode.anchorKind, 'token')) {
      rejectSlotFill(`This slot expects a ${session.slotFillMode.anchorKind}`)
      return
    }
    const { patternId, slotSchemaId } = session.slotFillMode
    fillSlotWithNewAnnotation(patternId, slotSchemaId, 'token', [], { tokenId: token.id })
  }

  /** The existing textlet under a plain click (innermost when nested). */
  function clickedMarkId(e: MouseEvent): ID | null {
    const span = (e.target as Element).closest('.ann-span[data-ann-id]') as HTMLElement | null
    return span?.dataset.annId ?? null
  }

  /** Where the mouse went down in the transcript, to tell a click from a
   *  drag at mouse-up. */
  let paneDownAt: { x: number; y: number } | null = null

  function handleEditorPaneMouseUp(e: MouseEvent) {
    // A click is not a selection: on a quick click the editor can still be
    // holding the PREVIOUS selection at this point.
    const clicked = paneDownAt !== null && Math.hypot(e.clientX - paneDownAt.x, e.clientY - paneDownAt.y) < 4
    paneDownAt = null
    // A plugin is waiting for the user to point at something: what was
    // clicked or selected goes to it instead of meaning what it usually does.
    if (session.pluginPick) {
      const liveDoc = session.editor?.liveDoc() ?? session.currentDoc
      // The line number is the whole utterance.
      const linenumRow = (e.target as Element).closest('.utt-linenum')?.closest('.utt-row') as HTMLElement | null
      if (linenumRow?.dataset.id) {
        const whole = utteranceContentRange(liveDoc, linenumRow.dataset.id)
        if (whole) pluginHost.deliverPick({ kind: 'utterance', utteranceId: linenumRow.dataset.id, ...whole })
        return
      }
      // A drag is that exact span.
      const range = clicked ? null : session.editor?.getSelectionRange()
      if (range && range.from !== range.to) {
        const rpos = liveDoc.resolve(range.from)
        const utteranceId = rpos.depth >= 1 ? ((rpos.node(1).attrs['id'] as string | undefined) ?? null) : null
        pluginHost.deliverPick({ kind: 'text', from: range.from, to: range.to, utteranceId })
        return
      }
      // A plain click on an existing textlet is that textlet. (A plain click
      // on a bare word arrives through handleTokenClick.)
      const markId = clickedMarkId(e)
      if (markId) {
        const utteranceId = ((e.target as Element).closest('.utt-row') as HTMLElement | null)?.dataset.id ?? null
        pluginHost.deliverPick({ kind: 'mark', markId, utteranceId })
      }
      return
    }
    if (!session.slotFillMode) return
    const { patternId, slotSchemaId } = session.slotFillMode
    const target = e.target as Element
    if (target.closest('.bracket')) return  // gutter bracket click handled by its own onclick

    // Token click is handled by ontokenclick (plugin fires after mouseup)
    if (_lastTokenHover) return

    // Clicking the line number or the content area (not an annotation span) fills with the block ID
    if (target.closest('.utt-linenum') || (target.closest('.utt-content') && !target.closest('.ann-span'))) {
      const row = target.closest('.utt-row') as HTMLElement | null
      if (row?.dataset.id) {
        if (!slotAccepts(session.slotFillMode.anchorKind, 'utterance')) {
          rejectSlotFill(`This slot expects a ${session.slotFillMode.anchorKind}`)
          return
        }
        fillSlotWithNewAnnotation(patternId, slotSchemaId, 'utterance', [], { utteranceId: row.dataset.id })
      }
      return
    }

    // Span fill: drag selection across text
    const range = session.editor?.getSelectionRange()
    if (range) {
      const markId = newId()
      session.editor?.addAnnotationMarkToRange(markId, range.from, range.to)
      const liveDoc = session.editor?.liveDoc() ?? session.currentDoc
      const rpos = liveDoc.resolve(range.from)
      const uttId = rpos.depth >= 1 ? (rpos.node(1).attrs['id'] as string | undefined) : undefined
      fillSlotWithNewAnnotation(patternId, slotSchemaId, 'textlet', [{ type: 'mark', markId }], uttId ? { utteranceId: uttId } : {})
    }
  }

  return {
    get selectedPatternId() { return selectedPatternId },
    set selectedPatternId(value) { selectedPatternId = value },
    handleTokenHover,
    get hoverMenu() { return hoverMenu },
    handleHoverSlot,
    handleHoverFrame,
    handleHoverNoteItem,
    updateSlotStyles,
    updateSlotRefStyles,
    injectHighlight,
    clearHighlight,
    setRowHighlight,
    cancelHoverClose,
    scheduleHoverClose,
    broadcastFrameId,
    handleRequestSlotFill,
    handleCancelSlotFill,
    blockIdsForTimeRange,
    setHoveredMarkId,
    handleDeleteTextlet,
    handleFillWithPattern,
    get statusFill() { return statusFill },
    rejectSlotFill,
    slotAccepts,
    fillSlotWithNewAnnotation,
    fillSlot,
    get lastFilledInstance() { return lastFilledInstance },
    createSequenceFromSelection,
    handlePromoteToSubsequence,
    handleCreateNestedPattern,
    fillSlotFromHoverItem,
    handleEditorMouseMove,
    handleTokenClick,
    get paneDownAt() { return paneDownAt },
    set paneDownAt(value) { paneDownAt = value },
    handleEditorPaneMouseUp,
  }
}
