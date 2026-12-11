// The transcript's right-click menus for text.
//
// Everything that links to transcript text goes through the textlet over it
// (see core's textlet.ts), so both menus are about a textlet: with text
// selected, the one a click would make — on its own, or as the text end of
// a link — and, on text that is already a textlet, what is on it and what
// more can be done with it.

import { GROUNDING_ACT_TYPE, getMarkRawText, groundingActFields, REL_ALIGNED_WITH, REL_MENTIONS, textletOnMark, writeRelationRemove } from '@mumo/core'
import type { Annotation, ID } from '@mumo/core'
import type { MarkMenuEntry, SelectionMenuEntry } from '@mumo/editor'
import { askConfirm } from '../shell/ask.svelte.js'
import type { Controllers } from '../controllers.js'
import { formatCombo } from '../shell/keybindings.js'
import type { Session } from '../session.svelte.js'

type Deps = Pick<Controllers, 'transcriptLinks' | 'entityTools' | 'annotationActions' | 'patternTools' | 'plugins'>

export function createTextletMenus(session: Session, app: Deps) {
  const { store, view, pluginHost } = session
  const { transcriptLinks, entityTools, annotationActions, patternTools, plugins } = app

  /** With text selected: make a textlet of it, or link it to something
   *  (which makes the textlet too). Plugins' entries follow. */
  const selectionItems = $derived.by((): SelectionMenuEntry[] => {
    const target = transcriptLinks.selectedLinkable
    return [
      { id: 'textlet:create', title: 'Create textlet', detail: formatCombo(view.keyBindings.create_textlet), run: () => { annotationActions.createTextletFromSelection() } },
      { id: 'textlet:linkEntity', title: 'Link to entity…', detail: formatCombo(view.keyBindings.link_entity), run: () => { entityTools.openEntityPicker() } },
      ...(target ? [{ id: 'textlet:linkSelected', title: `Link to ${target.label}`, run: () => { transcriptLinks.linkToSelection(target.id) } }] : []),
      { id: 'textlet:linkTimeline', title: 'Link to timeline annotation…', run: (selection: { from: number; to: number }) => { transcriptLinks.openPalette(selection, 'tier') } },
      { id: 'textlet:addCode', title: 'Add code…', run: (selection: { from: number; to: number }) => { transcriptLinks.openPalette(selection, 'code') } },
      ...plugins.selectionMenuItems,
    ]
  })

  /** What an annotation is called in a menu. */
  function nameOf(ann: Annotation): string {
    return pluginHost.annotationLabel(ann) ?? (ann.type || 'annotation')
  }

  /** What is on a textlet, one entry each: the entities it mentions and the
   *  timeline annotations it is aligned with (a click unlinks), whatever
   *  else is linked to it, its codes (a click takes one off), and — to see, not to change here — the grounding
   *  acts said there and the patterns it fills a slot of. */
  function attached(textlet: Annotation): MarkMenuEntry[] {
    const mode = { suggest: session.suggestMode }
    const entries: MarkMenuEntry[] = []
    const timeline = new Set<ID>()
    for (const link of transcriptLinks.alignmentsFrom(textlet.id)) {
      timeline.add(link.relationId)
      entries.push({ title: link.label, detail: 'unlink', run: () => { transcriptLinks.removeAlignment(link.relationId) } })
    }
    for (const relation of store.relationsFor(textlet.id)) {
      if (timeline.has(relation.id) || relation.type === REL_ALIGNED_WITH) continue
      const otherId = relation.source === textlet.id ? relation.target : relation.source
      const entity = store.getEntity(otherId)
      const other = store.getAnnotation(otherId)
      const name = entity?.name ?? (other ? nameOf(other) : null)
      if (name === null) continue
      const title = relation.type === REL_MENTIONS ? name : `${name} · ${relation.type.replace(/-/g, ' ')}`
      entries.push({ title, detail: 'unlink', run: () => { writeRelationRemove(store, mode, relation.id) } })
    }
    for (const { code, from } of transcriptLinks.codesOn(textlet.id)) {
      entries.push({ title: from ? `${code.value} · ${from}` : code.value, detail: 'remove code', run: () => { transcriptLinks.takeCodeOff(textlet.id, code) } })
    }
    for (const act of store.allAnnotations()) {
      if (act.type === GROUNDING_ACT_TYPE && groundingActFields(act.features).said === textlet.id) entries.push({ title: nameOf(act), detail: 'said here' })
    }
    for (const pattern of store.allPatterns()) {
      if (!pattern.slots.some(slot => slot.annotationId === textlet.id)) continue
      entries.push({ title: store.getPatternSchema(pattern.schemaId)?.name ?? 'pattern', detail: 'pattern slot' })
    }
    return entries
  }

  async function deleteTextlet(textlet: Annotation, markId: ID, inUse: boolean): Promise<void> {
    if (session.suggestMode) { store.addSuggestion({ type: 'textlet:delete', textletId: textlet.id }, 'user:local'); return }
    if (inUse && !await askConfirm('This textlet has links. Delete it, and its links with it?', { confirmLabel: 'Delete', danger: true })) return
    patternTools.handleDeleteTextlet(textlet.id, markId)
  }

  /** On text that is already a textlet (nothing selected): its words, what
   *  is on it, what more can be linked to it, and deleting it. */
  function markItems(markIds: string[], at: { clientX: number; clientY: number }): MarkMenuEntry[] {
    const markId = markIds.find(id => textletOnMark(store, id) !== undefined)
    const textlet = markId ? textletOnMark(store, markId) : undefined
    const doc = session.editor?.liveDoc()
    if (!markId || !textlet || !doc) return []
    const on = attached(textlet)
    const range = transcriptLinks.rangeOfMark(markId)
    const target = transcriptLinks.selectedLinkable
    const linkedToTarget = target !== null && transcriptLinks.alignmentsFrom(textlet.id).some(link => link.annotationId === target.id)
    return [
      { kind: 'header', title: `“${getMarkRawText(doc, markId)}”` },
      ...on,
      ...(on.length > 0 ? [{ kind: 'separator' as const, title: '' }] : []),
      { title: 'Link to entity…', run: () => { entityTools.openEntityPickerForAnnotation(textlet.id, at.clientX, at.clientY) } },
      ...(target && !linkedToTarget ? [{ title: `Link to ${target.label}`, run: () => { transcriptLinks.linkTextletToSelected(textlet.id) } }] : []),
      // Adding over the text needs to know where it is: a textlet that runs
      // across utterances has no one place.
      ...(range ? [
        { title: 'Link to timeline annotation…', run: () => { transcriptLinks.openPalette(range, 'tier') } },
        { title: 'Add code…', run: () => { transcriptLinks.openPalette(range, 'code') } },
        ...plugins.selectionMenuItems.map(item => ({ title: item.title, run: () => { item.run(range) } })),
      ] : []),
      { kind: 'separator', title: '' },
      { title: 'Delete textlet', run: () => { void deleteTextlet(textlet, markId, on.length > 0) } },
    ]
  }

  return {
    get selectionItems() { return selectionItems },
    markItems,
  }
}
