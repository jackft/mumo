// Entities and the things that refer to them.
//
//  · MENTIONS — spans of transcript (or artifact regions) linked to an
//    entity. They are tinted through a generated stylesheet and show a
//    hover card;
//  · the LINK POPUP — pick or create the entity a selection refers to;
//  · EVENT ARGUMENTS — the entities and literal values an event annotation
//    carries, edited in the Event dialog.

import { entitiesWithPending, writeEntityRemove, newId, TEXTLET_TYPE, linkTextletFeatures, textletOnMark, suggestRelationAdd, REL_MENTIONS, writeEntityAdd, suggestAnnotationPatch } from '@mumo/core'
import { ensureLinkTextlet, textletOver } from '../transcript/textlets.svelte.js'
import type { EntityJSON, ID, EventArgumentSlot as PredicateSlot } from '@mumo/core'
import { collectMentions, mentionStylesCSS, chainSelector } from '../transcript/mentionStyles.js'
import type { Mention } from '../transcript/mentionStyles.js'
import { redrawAllRepresentations } from '@mumo/editor'
import { askConfirm } from '../shell/ask.svelte.js'
import { currentEventArgs, currentEventValues, parseEventValue, eventValuePatch, setEventArg as _setEventArg } from './eventArgs.js'
import type { EventValue } from './eventArgs.js'
import { onMount } from 'svelte'
import { HOVER_UNDERLINE_CSS } from '../ui/hoverCss.js'
import type { Session } from '../session.svelte.js'
import { getOrCreateStyle } from '../ui/dom.js'

export interface EntityToolsDeps {
  /** Annotations anchored in artifacts (documents, images). */
  readonly artifactAnchorRefs: ReadonlyArray<{ annotationId: string }>
}

export function createEntityTools(session: Session, app: EntityToolsDeps) {
  const { store } = session
  const { pluginHost } = session

  // ── Entities & mentions ─────────────────────────────────────────────────────
  // A mention in the transcript is a textlet linked to an entity; they
  // render as entity-tinted spans via a generated stylesheet (mentionStyles.ts).
  let entities = $state<EntityJSON[]>(store.allEntities())
  // The entities as a reviewer will see them once pending suggestions land
  // (what the Entities dialog edits while the document is in suggest mode).
  let withSuggestions = $state<EntityJSON[]>(entitiesWithPending(store))
  store.on('suggestions:changed', () => { withSuggestions = entitiesWithPending(store) })
  let dialogOpen = $state(false)
  let dialogFocusId = $state<string | null>(null)
  // Alt+E / "Link Entity…": a small popup anchored to the selection (same above/below
  // flip idiom as the mention hover card), not a modal — existingAnnId is set when the
  // selection already overlaps a textlet, so linking reuses it instead of stamping a
  // second, overlapping mark+annotation over the same text.
  let linkPopup = $state<{ x: number; y: number; placement: 'above' | 'below'; range: { from: number; to: number }; existingAnnId: ID | null } | null>(null)
  let _mentions: Mention[] = []
  let mentionCounts = $state(new Map<string, number>())
  let mentionHover = $state<{ x: number; y: number; placement: 'above' | 'below'; markId: string; entity: EntityJSON; count: number } | null>(null)
  let mentionHoverCloseTimer: ReturnType<typeof setTimeout> | null = null

  function _refreshMentions() {
    entities = store.allEntities()
    withSuggestions = entitiesWithPending(store)
    // Unintrusiveness: with zero entities there can be no mentions — skip
    // the full-annotation walk a plain transcription doc would otherwise
    // pay on every edit. The notebook refresh is NOT called here: store
    // changes already reach it once per burst via onSurfacesChanged (the
    // host's wake), with fresh plugin lanes — calling it here too ran the
    // whole evaluation twice per edit.
    _mentions = entities.length === 0 ? [] : collectMentions(store)
    const counts = new Map<string, number>()
    for (const m of _mentions) counts.set(m.entity.id, (counts.get(m.entity.id) ?? 0) + 1)
    mentionCounts = counts
    getOrCreateStyle('mumo-mentions').textContent = mentionStylesCSS(_mentions)
    redrawAllRepresentations()
  }

  async function removeEntitySafely(id: ID): Promise<void> {
    // In suggest mode nothing is removed yet: the deletion (or the
    // withdrawal of a still-pending entity) is for a reviewer to accept.
    if (session.suggestMode) { writeEntityRemove(store, { suggest: true }, id); return }
    const entity = store.getEntity(id)
    if (!entity) return
    const incoming = store.relationsTo(id)
    if (incoming.length > 0) {
      const byType: Record<string, number> = {}
      for (const relation of incoming) byType[relation.type] = (byType[relation.type] ?? 0) + 1
      const summary = Object.entries(byType).map(([type, count]) => `${type} (${count})`).join(', ')
      const ok = await askConfirm(`Delete “${entity.name}” and remove ${incoming.length} incoming link${incoming.length === 1 ? '' : 's'}?\n\n${summary}\n\nSymbolic cells using it will become unresolved.`, { confirmLabel: 'Delete', danger: true })
      if (!ok) return
    }
    store.removeEntity(id)
  }
  store.on('entities:changed', _refreshMentions)
  store.on('relation:add', _refreshMentions)
  store.on('relation:remove', _refreshMentions)
  store.on('annotations:changed', () => queueMicrotask(_refreshMentions))
  store.on('reset', _refreshMentions)

  /** The textlet a link from this text would go through, if it is there
   *  already: for a selection, the one that marks exactly that text; for a
   *  point, the one under it. */
  function existingTextletId(from: number, to: number): ID | null {
    if (to > from) return textletOver(session, { from, to })?.id ?? null
    for (const markId of session.editor?.markIdsInRange(from, to) ?? []) {
      const textlet = textletOnMark(store, markId)
      if (textlet) return textlet.id
    }
    return null
  }

  function _openEntityLinkPopupAt(
    anchorX: number, anchorTop: number, anchorBottom: number,
    range: { from: number; to: number } | null, existingAnnId: ID | null,
  ) {
    const popupHeightEstimate = 60
    const placement: 'above' | 'below' = anchorTop - popupHeightEstimate - 8 > 0 ? 'above' : 'below'
    linkPopup = {
      x: Math.min(Math.max(anchorX, 140), window.innerWidth - 140),
      y: placement === 'above' ? anchorTop - 6 : anchorBottom + 6,
      placement,
      range: range ?? { from: 0, to: 0 },  // unused when existingAnnId is set
      existingAnnId,
    }
  }

  /** Alt+E / "Link Entity…" from the selection — anchors the popup to the browser
   *  selection's own bounding rect. */
  function openEntityPicker() {
    const range = session.editor?.getSelectionRange() ?? null
    if (!range) return
    const sel = window.getSelection()
    const domRect = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).getBoundingClientRect() : null
    if (!domRect) return
    _openEntityLinkPopupAt(
      domRect.left + domRect.width / 2, domRect.top, domRect.bottom,
      range, existingTextletId(range.from, range.to),
    )
  }

  /** Right-click → "Link Entity…" — selection if there is one (native right-click
   *  behavior already collapses the selection to the click point otherwise), else
   *  the textlet directly under the click, if any. Anchored at the click point. */
  function openEntityPickerAtPoint(clientX: number, clientY: number) {
    const range = session.editor?.getSelectionRange() ?? null
    let existingAnnId: ID | null = null
    if (range) {
      existingAnnId = existingTextletId(range.from, range.to)
    } else {
      const pos = session.editor?.posAtCoords(clientX, clientY) ?? null
      if (pos === null) return
      existingAnnId = existingTextletId(pos, pos)
      if (existingAnnId === null) return  // no selection and not over a textlet — nothing to link
    }
    _openEntityLinkPopupAt(clientX, clientY, clientY, range, existingAnnId)
  }

  /** "Link entity" for an annotation that already exists off the transcript
   *  (an artifact region or text highlight): same popup, same `mentions`
   *  relation — only the anchor says which medium the reference is in. */
  function openEntityPickerForAnnotation(annotationId: ID, clientX: number, clientY: number) {
    _openEntityLinkPopupAt(clientX, clientY, clientY, null, annotationId)
  }

  /** Entities each artifact annotation refers to, for the viewer's labels. */
  const artifactEntityLinks = $derived.by(() => {
    void mentionCounts  // reassigned on every relation/entity change
    const links: Record<string, Array<{ id: string; name: string }>> = {}
    for (const ref of app.artifactAnchorRefs) {
      const linked = store.entitiesFor(ref.annotationId)
      if (linked.length > 0) links[ref.annotationId] = linked.map(entity => ({ id: entity.id, name: entity.name }))
    }
    return links
  })

  /** Link the selection — or the existing textlet it already overlaps — to an entity,
   *  as one undo step. */
  function linkRangeToEntity(entityId: ID) {
    const popup = linkPopup
    if (!popup) return
    if (popup.existingAnnId && store.entitiesFor(popup.existingAnnId).some(entity => entity.id === entityId)) {
      linkPopup = null
      return
    }
    if (session.suggestMode) {
      // Track changes: the textlet and its link are both pending. Only the
      // mark (where the textlet would sit) goes into the transcript now.
      let annId = popup.existingAnnId
      if (!annId) {
        const markId = newId()
        annId = newId()
        session.editor?.addAnnotationMarkToRange(markId, popup.range.from, popup.range.to, true)
        store.addSuggestion({ type: 'annotation:add', annotation: { id: annId, type: TEXTLET_TYPE, anchors: [{ type: 'mark', markId }], features: linkTextletFeatures() } }, 'user:local')
      }
      suggestRelationAdd(store, REL_MENTIONS, annId, entityId)
      linkPopup = null
      return
    }
    store.transact(() => {
      // The mention goes through the textlet over the text: the one already
      // there, or one made for it.
      const annId = popup.existingAnnId ?? ensureLinkTextlet(session, popup.range)?.id
      if (annId) store.addRelation(REL_MENTIONS, annId, entityId)
    })
    linkPopup = null
  }

  function createEntityAndLink(type: string, name: string) {
    // One transaction: entity + its link are one undo step, never a
    // half-created pair for a remote peer.
    // In suggest mode, linking an EXISTING textlet is a suggestion, so the
    // new entity is one too (accepting the link accepts the entity first).
    // A fresh selection is marked live, and its entity with it.
    const suggest = session.suggestMode && !!linkPopup?.existingAnnId
    store.transact(() => {
      const ent = writeEntityAdd(store, { suggest }, type, name)
      linkRangeToEntity(ent.id)
    })
  }

  // Event-argument linking: a multi-slot editor (EventArgsDlg) that lists
  // every declared argument role for the target annotation's event at once,
  // each with its own inline entity field — filling several arguments (or
  // an n-ary predicate) never requires closing and reopening a dialog per
  // argument. Opened from a bar's right-click menu (see barCtxLinkEntityArg
  // below); the target annotation already exists, so every action here is
  // just adding/removing an arg:<name> relation on it.
  let eventArgsDlgOpen = $state(false)
  let _eventArgsAnnId = $state<ID | null>(null)
  let eventArgsPredicate = $state<string | null>(null)
  let eventArgsSlots = $state<PredicateSlot[]>([])
  let eventArgsCurrent = $state<Record<string, EntityJSON | null>>({})
  let eventValues = $state<Record<string, EventValue>>({})
  let eventValueSlots = $state<Array<{ name: string; type: 'string' | 'number' | 'boolean' }>>([])

  function _refreshEventArgs() {
    const annId = _eventArgsAnnId
    if (!annId) return
    // What the event is expected to carry is whatever a plugin says it is.
    const annotation = store.getAnnotation(annId)
    const schema = annotation ? pluginHost.eventSchemaFor(annotation) : null
    eventArgsPredicate = schema?.name ?? null
    eventArgsSlots = schema?.slots ?? []
    eventArgsCurrent = currentEventArgs(store, annId, { suggest: session.suggestMode })
    eventValues = currentEventValues(store, annId)
    eventValueSlots = schema?.values ?? []
  }
  // Keep the dialog live if a collaborator links/unlinks an argument (or
  // renames an entity) on the same event while it's open locally — these
  // no-op (via the guard in _refreshEventArgs) whenever the dialog is
  // closed, matching how mention refresh is wired above.
  store.on('relation:add', _refreshEventArgs)
  store.on('relation:remove', _refreshEventArgs)
  store.on('entity:update', _refreshEventArgs)
  store.on('entities:changed', _refreshEventArgs)
  store.on('annotation:update', _refreshEventArgs)

  /** Set or clear (empty text) one literal value on the open event. The text
   *  is read as the type the consuming machine variable expects, else the
   *  type of the value it replaces, else plain text. False = not that type. */
  function setEventValue(key: string, text: string): boolean {
    const annId = _eventArgsAnnId
    if (!annId) return false
    const previous = eventValues[key]
    const type = eventValueSlots.find(slot => slot.name === key)?.type
      ?? (typeof previous === 'number' ? 'number' : typeof previous === 'boolean' ? 'boolean' : 'string')
    const value = parseEventValue(text, type)
    if (value === undefined && text.trim() !== '') return false
    const patch = eventValuePatch(key, value)
    if (!patch) return false
    if (value === previous) return true
    if (session.suggestMode) suggestAnnotationPatch(store, annId, patch)
    else store.updateAnnotation(annId, patch)
    _refreshEventArgs()
    return true
  }

  /** Open the Event dialog on one annotation. */
  function openEventArgs(annId: ID) {
    _eventArgsAnnId = annId
    _refreshEventArgs()
    eventArgsDlgOpen = true
  }
  function closeEventArgs() {
    eventArgsDlgOpen = false
    _eventArgsAnnId = null
  }

  function setEventArg(role: string, entityId: ID | null) {
    if (!_eventArgsAnnId) return
    _setEventArg(store, _eventArgsAnnId, role, entityId, { suggest: session.suggestMode })
    _refreshEventArgs()
  }

  function createEntityAndSetEventArg(type: string, name: string, role: string) {
    store.transact(() => {
      const ent = writeEntityAdd(store, { suggest: session.suggestMode }, type, name)
      setEventArg(role, ent.id)
    })
  }

  onMount(() => {
    _refreshMentions()
    document.addEventListener('mouseover', handleMentionOver)
    return () => document.removeEventListener('mouseover', handleMentionOver)
  })

  // Hover: card + whole-chain highlight for mention spans (delegated; ann-span
  // elements exist only inside the transcript editor).
  function mentionForMark(markId: string): Mention | null {
    return _mentions.find(m => m.markId === markId) ?? null
  }
  function _mentionForMarkEl(el: Element | null): Mention | null {
    const markId = el?.getAttribute('data-ann-id')
    return markId ? mentionForMark(markId) : null
  }
  function cancelMentionHoverClose() {
    if (mentionHoverCloseTimer !== null) { clearTimeout(mentionHoverCloseTimer); mentionHoverCloseTimer = null }
  }
  function scheduleMentionHoverClose() {
    cancelMentionHoverClose()
    mentionHoverCloseTimer = setTimeout(() => {
      mentionHover = null
      getOrCreateStyle('mumo-mention-hover').textContent = ''
    }, 250)
  }
  function openEntityFromMention(entity: EntityJSON) {
    cancelMentionHoverClose()
    mentionHover = null
    getOrCreateStyle('mumo-mention-hover').textContent = ''
    dialogFocusId = entity.id
    dialogOpen = true
  }
  function handleMentionOver(e: MouseEvent) {
    const target = e.target as Element
    // The card itself isn't a .ann-span, so moving across its own children (button, spans)
    // re-fires `mouseover` on each one — treat any of those as "still hovering", not a leave.
    if (target.closest?.('.mention-hover')) { cancelMentionHoverClose(); return }
    const span = target.closest?.('.ann-span') as HTMLElement | null
    const mention = _mentionForMarkEl(span)
    if (!mention) { scheduleMentionHoverClose(); return }
    cancelMentionHoverClose()
    if (mentionHover?.markId === mention.markId) return  // already anchored here — don't recompute/jitter
    const rect = span!.getBoundingClientRect()
    const cardHeightEstimate = 70  // enough for type+name+count; a props line adds more but this is just a floor
    const placement: 'above' | 'below' = rect.top - cardHeightEstimate - 8 > 0 ? 'above' : 'below'
    mentionHover = {
      x: Math.min(Math.max(rect.left + rect.width / 2, 140), window.innerWidth - 140),
      y: placement === 'above' ? rect.top - 6 : rect.bottom + 6,
      placement,
      markId: mention.markId,
      entity: mention.entity,
      count: mentionCounts.get(mention.entity.id) ?? 0,
    }
    const sel = chainSelector(_mentions, mention.entity.id)
    getOrCreateStyle('mumo-mention-hover').textContent =
      sel ? `${sel} { ${HOVER_UNDERLINE_CSS} }` : ''
  }

  return {
    get entities() { return entities },
    get withSuggestions() { return withSuggestions },
    get dialogOpen() { return dialogOpen },
    set dialogOpen(value) { dialogOpen = value },
    get dialogFocusId() { return dialogFocusId },
    set dialogFocusId(value) { dialogFocusId = value },
    get linkPopup() { return linkPopup },
    set linkPopup(value) { linkPopup = value },
    get mentionCounts() { return mentionCounts },
    get mentionHover() { return mentionHover },
    removeEntitySafely,
    existingTextletId,
    openEntityPicker,
    openEntityPickerAtPoint,
    openEntityPickerForAnnotation,
    get artifactEntityLinks() { return artifactEntityLinks },
    linkRangeToEntity,
    createEntityAndLink,
    get eventArgsDlgOpen() { return eventArgsDlgOpen },
    get eventArgsPredicate() { return eventArgsPredicate },
    get eventArgsSlots() { return eventArgsSlots },
    get eventArgsCurrent() { return eventArgsCurrent },
    get eventValues() { return eventValues },
    get eventValueSlots() { return eventValueSlots },
    setEventValue,
    openEventArgs,
    closeEventArgs,
    setEventArg,
    createEntityAndSetEventArg,
    mentionForMark,
    cancelMentionHoverClose,
    scheduleMentionHoverClose,
    openEntityFromMention,
  }
}
