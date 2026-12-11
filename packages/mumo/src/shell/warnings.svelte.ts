// Problems with the open document, as listed in the status bar: pattern
// slots left unfilled, utterances without times, gaps longer than the
// space they sit in, timeline annotations linked to text spoken at another
// time, and plugins the document uses that are not loaded.

import type { Node } from 'prosemirror-model'
import { SvelteSet } from 'svelte/reactivity'
import { describeUnmetPluginUses, getMarkText, markAnchorOf, parseGapDuration, REL_ALIGNED_WITH } from '@mumo/core'
import { alignmentProblem, markExtents, timeOfMark } from '../timeline/alignmentCheck.js'
import { notify } from './ask.svelte.js'
import type { Session } from '../session.svelte.js'
import type { FileWarning } from './StatusBar.svelte'

export function createWarnings(session: Session) {
  const { store, tokenStore, pluginHost } = session

  let fileWarnings = $state<FileWarning[]>([])
  /** Plugins the open document expects that are not loaded. */
  let missingPluginIds = $state<string[]>([])

  function recompute(doc?: Node) {
    const d = doc ?? session.editor?.liveDoc() ?? session.currentDoc
    const warnings: FileWarning[] = []

    for (const pattern of store.allPatterns()) {
      const fSchema = store.allPatternSchemas().find(s => s.id === pattern.schemaId)
      if (!fSchema) continue
      const unfilled = fSchema.slots.filter(sl => sl.required && !pattern.slots.find(si => si.schemaSlotId === sl.id))
      if (unfilled.length > 0) {
        const slotNames = unfilled.map(sl => sl.label ?? sl.name).join(', ')
        warnings.push({ kind: 'pattern', message: `Pattern "${fSchema.name}" — required slot(s) unfilled: ${slotNames}`, id: pattern.id })
      }
      for (const si of pattern.slots) {
        if (!store.getAnnotation(si.annotationId)) {
          const slotSchema = fSchema.slots.find(s => s.id === si.schemaSlotId)
          warnings.push({ kind: 'pattern', message: `Pattern "${fSchema.name}" — slot "${slotSchema?.label ?? slotSchema?.name ?? '?'}" references a deleted annotation`, id: pattern.id })
        }
      }
    }

    d.forEach((block: Node) => {
      if (block.type.name !== 'utterance') return
      const label = `Utterance (${block.attrs.participant ?? '?'}): "${block.textContent?.slice(0, 30) ?? ''}…"`
      if (block.attrs.startTimeSeconds == null || block.attrs.endTimeSeconds == null) {
        warnings.push({ kind: 'utterance', message: `${label} — missing time alignment`, id: block.attrs.id })
      }
    })

    // Timeline annotations linked to text that is spoken at another time.
    const alignments = store.allRelations().filter(relation => relation.type === REL_ALIGNED_WITH)
    if (alignments.length > 0) {
      const extents = markExtents(d)
      for (const relation of alignments) {
        const mark = markAnchorOf(store.getAnnotation(relation.source)?.anchors ?? [])
        const ann = store.getAnnotation(relation.target)
        const time = ann?.anchors.find(anchor => anchor.type === 'time')
        const text = mark ? timeOfMark(extents, mark.markId, store, tokenStore) : null
        if (!mark || !ann || !time || !text) continue
        const problem = alignmentProblem(time, text)
        if (!problem) continue
        const tier = ann.features.tierId ? store.getTier(ann.features.tierId)?.name : undefined
        warnings.push({ kind: 'alignment', message: `${tier ? `${tier}: ` : ''}${ann.type || '(no value)'} ${problem} — ${getMarkText(d, mark.markId)}`, id: relation.id })
      }
    }

    // The plugins the document has data from (it records them as they write:
    // core's plugin-uses.ts) that are not loaded here, or are older here.
    // Deliberately capabilities-only: a document can make the app SAY a
    // plugin is missing, never make it LOAD code.
    const unmet = pluginHost.unmetPluginUses()
    missingPluginIds = unmet.missing.map(plugin => plugin.id)
    for (const { id, version } of unmet.missing) {
      warnings.push({ kind: 'plugin', message: `Document uses plugin '${id}'${version ? ` (${version})` : ''}, which is not loaded — add it via the Plugins… dialog` })
    }
    for (const { id, needs, has } of unmet.outdated) {
      warnings.push({ kind: 'plugin', message: `Document was written with plugin '${id}' ${needs}; the loaded one is ${has || 'unversioned'} — update it before editing its data` })
    }

    fileWarnings = warnings
  }

  // Links are relations, which nothing else here recomputes for.
  let relationsPending = false
  function afterRelationChange() {
    if (relationsPending) return
    relationsPending = true
    queueMicrotask(() => { relationsPending = false; recompute() })
  }
  store.on('relation:add', afterRelationChange)
  store.on('relation:remove', afterRelationChange)

  /** Re-check the gaps only (cheap enough to run as the user types). */
  function checkGaps(doc: Node) {
    const newInvalidIds = new SvelteSet<string>()
    const gapWarns: FileWarning[] = []
    doc.forEach((block: Node) => {
      if (block.type.name !== 'utterance') return
      const uttStart: number | null = block.attrs.startTimeSeconds
      const uttEnd: number | null = block.attrs.endTimeSeconds
      if (uttStart === null || uttEnd === null) return
      const uttDur = uttEnd - uttStart
      const tokens = tokenStore.getUttTokens(block.attrs.id as string)
      const isPromoted = tokens.some(t => (t.kind === 'word' || t.kind === 'gap') && store.getTokenTime(t.id) !== undefined)
      for (const tok of tokens) {
        if (tok.kind !== 'gap') continue
        // For both promoted and symbolic: warn when text duration exceeds available space
        const dur = parseGapDuration(tok.text)
        if (dur === null) continue
        const tokTime = store.getTokenTime(tok.id)
        const available = isPromoted && tokTime !== undefined && tokTime.start !== null
          ? uttEnd - tokTime.start
          : uttDur
        if (dur > available + 0.001) {
          newInvalidIds.add(tok.id)
          const preview = block.textContent.slice(0, 25)
          gapWarns.push({ kind: 'gap', message: `Gap ${tok.text} (${dur.toFixed(1)}s) longer than available space (${available.toFixed(1)}s) in "${preview}…"`, id: tok.id })
        }
      }
    })
    session.invalidGapIds = newInvalidIds
    fileWarnings = [...fileWarnings.filter((w: FileWarning) => w.kind !== 'gap'), ...gapWarns]
    session.editor?.refreshDecorations()
  }

  /** Once a document is on screen and its plugins are loaded: say which
   *  plugins it has data from that this app does not have (or has older). */
  function reportUnmetPlugins() {
    const message = describeUnmetPluginUses(pluginHost.unmetPluginUses())
    if (message) void notify(message, { title: 'Plugins this document uses' })
  }

  return {
    get fileWarnings() { return fileWarnings },
    get missingPluginIds() { return missingPluginIds },
    recompute,
    checkGaps,
    reportUnmetPlugins,
  }
}
