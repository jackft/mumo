// What is shown over transcript text (see core's transcript-link.ts):
// timeline annotations linked to it — a textlet over the text, and an
// `aligned-with` relation from it to the timed annotation — and codes on
// its textlets whose vocabulary entry has a picture.
//
// Here: linking an annotation to the selected text and unlinking it; adding
// a new annotation on a tier straight from selected text (with the time
// that text is spoken at), or a code with no time at all; and what the
// transcript editor draws beside a mark. Pictures and drawing style come
// from vocabularies: a tier's through its type, a code's own.

import { alignedAnnotations, alignmentsOf, isTokenLtId, linkDisplayOf, markAnchorOf, newId, REL_ALIGNED_WITH, symbolForValue, TEXTLET_TYPE, writeAnnotationAdd, writeRelationAdd, writeRelationRemove } from '@mumo/core'
import type { Annotation, ControlledVocabulary, ID, LinkDisplay, TextletCode, TierDef, VocabEntry } from '@mumo/core'
import { redrawAllRepresentations } from '@mumo/editor'
import type { ResolvedTranscriptLink } from '@mumo/editor'
import { alignmentProblem, markExtents, timeOfMark } from '../timeline/alignmentCheck.js'
import { notify } from '../shell/ask.svelte.js'
import type { Session } from '../session.svelte.js'
import { linkTextlet, releaseTextlet, textletOver } from './textlets.svelte.js'

/** The palette's choice of tier that means "make a new one". */
export const NEW_TIER = '__new__'
/** Where the palette's codes come from that means "anywhere": an
 *  open-ended code, typed freely. Any other is a vocabulary's id — a
 *  controlled code, picked from that vocabulary's entries. */
export const OPEN_CODES = ''

/** A textlet's codes, whichever way they were written down. */
function codesOf(ann: Pick<Annotation, 'features'>): TextletCode[] {
  const raw = ann.features['codes'] as unknown
  if (!Array.isArray(raw)) return []
  return raw.flatMap((code): TextletCode[] =>
    typeof code === 'string' ? [{ value: code }]
      : typeof code === 'object' && code !== null && typeof (code as TextletCode).value === 'string' ? [code as TextletCode] : [])
}

/** What a drawn code is known by (a drawn annotation is known by its id). */
function codeRefId(textletId: ID, entryId: ID): string { return `code:${textletId}:${entryId}` }
function parseCodeRef(id: string): { textletId: ID; entryId: ID } | null {
  const [kind, textletId, entryId] = id.split(':')
  return kind === 'code' && textletId && entryId ? { textletId, entryId } : null
}

/** A textlet's codes that come from a vocabulary. */
function vocabCodes(ann: Pick<Annotation, 'features'>): TextletCode[] {
  return codesOf(ann).filter(code => typeof code.vocabEntryId === 'string')
}

/** The tiers a linked annotation can be added to from the transcript:
 *  independent annotation tiers, whose annotations carry their own time
 *  (not the tiers that mirror the transcript's utterances and words). */
export function linkableTiers(tiers: TierDef[]): TierDef[] {
  return tiers.filter(tier => !tier.parentTierId && !tier.isUttTier && !tier.trackRef
    && !(tier.linguisticTypeId && isTokenLtId(tier.linguisticTypeId)))
}

type Range = { from: number; to: number }

/** What the Textlets panel needs to link a textlet to the timeline. */
export type TextletTimelineLinks = Pick<ReturnType<typeof createTranscriptLinks>, 'selectedLinkable' | 'linkTextletToSelected' | 'removeAlignment' | 'alignmentsFrom'>

export function createTranscriptLinks(session: Session) {
  const { store, tokenStore } = session

  /** The palette for adding something over a stretch of text: an annotation
   *  on a tier, or a code. */
  let palette = $state<{ x: number; y: number; range: Range; kind: 'tier' | 'code' } | null>(null)
  /** The menu for one linked annotation in the transcript. */
  let menu = $state<{ x: number; y: number; id: ID; markId: ID } | null>(null)
  /** The palette's tier: a tier id, or NEW_TIER with a name in newTierName. */
  let tierChoice = $state<string>(NEW_TIER)
  /** Where the palette's codes come from: OPEN_CODES, or a vocabulary's id. */
  let codeSource = $state<string>(OPEN_CODES)
  let newTierName = $state('')

  const tiers = $derived(linkableTiers(session.tiers))

  /** The vocabulary a tier's values come from (through its type), if it has
   *  one. Read from the session's lists, so what uses it follows changes. */
  function vocabOfTier(tierId: unknown): ControlledVocabulary | undefined {
    const typeId = session.tiers.find(tier => tier.id === tierId)?.linguisticTypeId
    const vocabId = session.lingTypes.find(type => type.id === typeId)?.vocabularyId
    return vocabId ? session.vocabs.find(vocab => vocab.id === vocabId) : undefined
  }

  /** The vocabulary and entry of a code, if both are still there. */
  function entryOfCode(code: TextletCode): { vocab: ControlledVocabulary; entry: VocabEntry } | undefined {
    for (const vocab of session.vocabs) {
      if (code.vocabId && vocab.id !== code.vocabId) continue
      const entry = vocab.entries.find(e => e.id === code.vocabEntryId)
      if (entry) return { vocab, entry }
    }
    return undefined
  }

  // The editor draws linked annotations but does not watch them: tell it
  // when annotations or links change. (A textlet that was only a link's
  // text end goes with its last link: see watchLinkTextlets.)
  let redrawPending = false
  function scheduleRedraw() {
    if (redrawPending) return
    redrawPending = true
    queueMicrotask(() => {
      redrawPending = false
      redrawAllRepresentations()
    })
  }
  store.on('relation:add', (relation) => { if (relation.type === REL_ALIGNED_WITH) scheduleRedraw() })
  store.on('relation:remove', scheduleRedraw)
  store.on('annotations:changed', scheduleRedraw)
  store.on('tiers:changed', () => { redrawAllRepresentations() })
  // Pictures and drawing style come from vocabularies, reached through types.
  for (const change of ['add', 'update', 'remove'] as const) {
    store.on(`vocabulary:${change}`, scheduleRedraw)
    store.on(`linguistic-type:${change}`, scheduleRedraw)
  }

  // ── Linking ───────────────────────────────────────────────────────────

  /** When a stretch of the transcript is spoken: from its words' own times
   *  where they have them, otherwise its share of the utterance's time.
   *  Null when the utterance has no time either. */
  function timeForRange(range: Range): { start: number; end: number } | null {
    const doc = session.editor?.getView()?.state.doc
    if (!doc) return null
    let found: { start: number; end: number } | null = null
    doc.forEach((utt, uttPos) => {
      if (found) return
      const base = uttPos + 1
      const size = utt.content.size
      if (range.from < base || range.from > base + size) return
      const uttStart = utt.attrs['startTimeSeconds'] as number | null
      const uttEnd = utt.attrs['endTimeSeconds'] as number | null
      const from = Math.max(0, range.from - base)
      const to = Math.min(size, range.to - base)
      let start: number | null = null
      let end: number | null = null
      const uttId = utt.attrs['id'] as string | undefined
      for (const tok of uttId ? tokenStore.getUttTokens(uttId) : []) {
        if (tok.kind !== 'word' || tok.endOffset <= from || tok.startOffset >= to) continue
        const time = store.getTokenTime(tok.id)
        if (time?.start != null && start === null) start = time.start
        if (time?.end != null) end = time.end
      }
      if (uttStart != null && uttEnd != null && size > 0) {
        const at = (offset: number) => uttStart + (uttEnd - uttStart) * offset / size
        start ??= at(from)
        end ??= at(to)
      }
      if (start !== null && end !== null && end > start) found = { start: +start.toFixed(3), end: +end.toFixed(3) }
    })
    return found
  }

  /** The text selected in the transcript, if any is. */
  function selectedRange(): Range | null {
    const selection = session.editor?.getView()?.state.selection
    return selection && selection.to > selection.from ? { from: selection.from, to: selection.to } : null
  }

  /** The editing mode: while suggesting, links are suggested, not made. */
  const mode = () => ({ suggest: session.suggestMode })

  /** Refuse, with the reason, something that cannot be suggested yet. */
  function refuseWhileSuggesting(what: string): boolean {
    if (!session.suggestMode) return false
    void notify(`${what} cannot be suggested yet: turn off suggesting first.`)
    return true
  }

  /** Whether an annotation is one that can be linked to the transcript: on
   *  a tier, with a time of its own. */
  function canLink(id: ID): boolean {
    const ann = store.getAnnotation(id)
    return !!ann?.features.tierId && ann.anchors.some(anchor => anchor.type === 'time')
  }

  function isLinked(id: ID): boolean {
    return alignmentsOf(store, id).length > 0
  }

  /** Align a stretch of text with an annotation, through the textlet over
   *  that text (the one there already, or one made for the link). While
   *  suggesting, the link is a suggestion, and so is a textlet made for it.
   *  Call inside a transaction. */
  function addAlignment(id: ID, range: Range): void {
    const source = linkTextlet(session, range)
    if (source) writeRelationAdd(store, mode(), REL_ALIGNED_WITH, source, id)
  }

  /** Link an annotation to a stretch of transcript text. Its time is left
   *  as it is; links it already has stay (one annotation can go with
   *  several stretches of text). */
  function link(id: ID, range: Range): void {
    if (!store.getAnnotation(id)) return
    // One transaction, so undo takes away the mark, the textlet and the link together.
    store.transact(() => { addAlignment(id, range) })
  }

  /** Link an annotation to the text selected in the transcript. */
  function linkToSelection(id: ID): void {
    const range = selectedRange()
    if (range) link(id, range)
  }

  /** Take an annotation's links away — all of them, or only the one to the
   *  text under `markId`. The annotation stays on its tier; a textlet that
   *  was only the link's text end goes too. */
  function unlink(id: ID, markId?: ID): void {
    const going = alignmentsOf(store, id).filter(relation => {
      if (markId === undefined) return true
      const textlet = store.getAnnotation(relation.source)
      return textlet !== undefined && markAnchorOf(textlet.anchors)?.markId === markId
    })
    if (going.length === 0) return
    store.transact(() => {
      for (const relation of going) writeRelationRemove(store, mode(), relation.id)
      for (const relation of going) releaseTextlet(session, relation.source)
    })
  }

  /** Delete a linked annotation altogether, and the textlets that were only
   *  its links' text ends. */
  function remove(id: ID): void {
    if (!store.getAnnotation(id)) return
    const textlets = alignmentsOf(store, id).map(relation => relation.source)
    store.transact(() => {
      store.removeAnnotation(id)  // its relations go with it
      for (const textletId of textlets) releaseTextlet(session, textletId)
    })
  }

  /** "tier: value", for naming an annotation in a menu. */
  function describe(ann: Annotation): string {
    const tier = ann.features.tierId ? store.getTier(ann.features.tierId)?.name : undefined
    const value = ann.type || '(no value)'
    return tier ? `${tier}: ${value}` : value
  }

  /** The annotation selected on the timeline, when it is one that can be
   *  linked to the transcript: what "link to the selected timeline
   *  annotation" would link to. */
  const selectedLinkable = $derived.by(() => {
    const ann = session.annotations.find(a => a.id === session.selectedId)
    if (!ann?.features.tierId || !ann.anchors.some(anchor => anchor.type === 'time')) return null
    return { id: ann.id, label: describe(ann) }
  })

  /** Align an existing textlet with the annotation selected on the timeline. */
  function linkTextletToSelected(textletId: ID): void {
    const target = selectedLinkable
    if (!target || !store.getAnnotation(textletId)) return
    writeRelationAdd(store, mode(), REL_ALIGNED_WITH, textletId, target.id)
  }

  /** Take one link away. A textlet that was only the link's text end goes too. */
  function removeAlignment(relationId: ID): void {
    const relation = store.getRelation(relationId)
    if (!relation || relation.type !== REL_ALIGNED_WITH) return
    store.transact(() => {
      writeRelationRemove(store, mode(), relationId)
      releaseTextlet(session, relation.source)
    })
  }

  /** A textlet's links to the timeline, for listing them. */
  function alignmentsFrom(textletId: ID): Array<{ relationId: ID; annotationId: ID; label: string }> {
    return store.relationsFrom(textletId).flatMap(relation => {
      const ann = relation.type === REL_ALIGNED_WITH ? store.getAnnotation(relation.target) : undefined
      return ann ? [{ relationId: relation.id, annotationId: ann.id, label: describe(ann) }] : []
    })
  }

  /** Where a mark's text is in the transcript, when it is all in one utterance. */
  function rangeOfMark(markId: ID): (Range & { utteranceId: ID | null }) | null {
    const doc = session.editor?.getView()?.state.doc
    const extents = doc ? markExtents(doc).get(markId) : undefined
    if (!doc || extents?.length !== 1) return null
    const extent = extents[0]!
    let found: (Range & { utteranceId: ID | null }) | null = null
    doc.forEach((utt, pos) => {
      if (utt === extent.utt) found = { from: pos + 1 + extent.from, to: pos + 1 + extent.to, utteranceId: (utt.attrs['id'] as ID | undefined) ?? null }
    })
    return found
  }

  function setValue(id: ID, value: string): void {
    if (store.getAnnotation(id)) store.updateAnnotation(id, { type: value })
  }

  // ── Adding from the transcript ────────────────────────────────────────

  /** Offer to add something over a stretch of text, just below where it
   *  starts: an annotation on a tier (timed by and linked to the text), or
   *  a code. */
  function openPalette(range: Range, kind: 'tier' | 'code' = 'tier'): void {
    const at = session.editor?.getView()?.coordsAtPos(range.from)
    if (!at) return
    if (tierChoice !== NEW_TIER && !tiers.some(tier => tier.id === tierChoice)) tierChoice = tiers[0]?.id ?? NEW_TIER
    if (tierChoice === NEW_TIER && tiers.length > 0 && newTierName.trim() === '') tierChoice = tiers[0]!.id
    if (!session.vocabs.some(vocab => vocab.id === codeSource)) codeSource = OPEN_CODES
    palette = { x: at.left, y: at.bottom + 4, range: { from: range.from, to: range.to }, kind }
  }

  /** What the palette offers to pick from: the entries of the vocabulary
   *  its codes come from, or of its tier's vocabulary. None for open-ended
   *  codes (see openCodes) and for a tier without a vocabulary. */
  const paletteEntries = $derived.by((): VocabEntry[] => {
    const vocab = palette?.kind === 'code' ? session.vocabs.find(v => v.id === codeSource) : vocabOfTier(tierChoice)
    return vocab?.entries ?? []
  })

  /** The open-ended codes already used in the document, most used first:
   *  they complete what is typed, so the same code is written the same way. */
  const openCodes = $derived.by((): string[] => {
    const counts = new Map<string, number>()
    for (const ann of session.annotations) {
      for (const code of codesOf(ann)) if (!code.vocabEntryId) counts.set(code.value, (counts.get(code.value) ?? 0) + 1)
    }
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value]) => value)
  })

  /** Put a code on a stretch of text: on the textlet that already marks
   *  exactly that text, or a new one. From a vocabulary the code is one of
   *  its entries; from none it is whatever was typed. */
  function addCode(range: Range, source: string, value: string): void {
    const label = value.trim()
    let code: TextletCode
    if (source === OPEN_CODES) {
      if (label === '') return
      code = { value: label }
    } else {
      const vocab = session.vocabs.find(v => v.id === source)
      const entry = vocab?.entries.find(e => e.value === label)
      if (!vocab || !entry) { void notify(`“${label}” is not in this vocabulary: pick one of its entries, or add an open-ended code.`); return }
      code = { value: entry.value, vocabEntryId: entry.id, vocabId: vocab.id }
    }
    const same = (other: TextletCode) => code.vocabEntryId ? other.vocabEntryId === code.vocabEntryId : !other.vocabEntryId && other.value === code.value
    const there = textletOver(session, range)
    if (there && codesOf(there).some(same)) return
    if (session.suggestMode) {
      // A code on a textlet can be suggested; a textlet made for it cannot yet.
      if (!there) { void notify('A code on text that is not a textlet yet cannot be suggested: make the textlet first, or turn off suggesting.'); return }
      store.addSuggestion({ type: 'textlet:add-code', textletId: there.id, code }, 'user:local')
      return
    }
    store.transact(() => {
      // A code is something of the textlet's own: it is made as a textlet
      // in its own right, and one made for a link is kept from then on.
      let textlet = there
      if (!textlet) {
        const markId = newId()
        session.editor?.addAnnotationMarkToRange(markId, range.from, range.to, true)
        textlet = store.addAnnotation(TEXTLET_TYPE, [{ type: 'mark', markId }])
      }
      store.updateAnnotation(textlet.id, { features: { codes: [...codesOf(textlet), code] } })
    })
  }

  /** A textlet's codes, each with where it comes from: its vocabulary's
   *  name, or nothing for an open-ended one. */
  function codesOn(textletId: ID): Array<{ code: TextletCode; from: string | null }> {
    const textlet = store.getAnnotation(textletId)
    return textlet ? codesOf(textlet).map(code => ({ code, from: code.vocabEntryId ? (entryOfCode(code)?.vocab.name ?? 'vocabulary') : null })) : []
  }

  /** Take a code off its textlet (suggested, while suggesting). The textlet stays. */
  function takeCodeOff(textletId: ID, code: TextletCode): void {
    const textlet = store.getAnnotation(textletId)
    if (!textlet) return
    if (session.suggestMode) { store.addSuggestion({ type: 'textlet:remove-code', textletId, code }, 'user:local'); return }
    const same = (other: TextletCode) => code.vocabEntryId ? other.vocabEntryId === code.vocabEntryId : !other.vocabEntryId && other.value === code.value
    const next = codesOf(textlet).filter(other => !same(other))
    store.updateAnnotation(textletId, { features: { codes: next.length > 0 ? next : undefined } })
  }

  /** Take a drawn code off its textlet. */
  function removeCode(id: string): void {
    const ref = parseCodeRef(id)
    const code = ref ? codesOn(ref.textletId).find(entry => entry.code.vocabEntryId === ref.entryId)?.code : undefined
    if (ref && code) takeCodeOff(ref.textletId, code)
  }

  /** Add what was picked in the palette over the stretch of text it was
   *  opened for: an annotation with this value on the palette's tier, timed
   *  by and linked to the text; or, when the palette is for codes, a code on
   *  the text. */
  function addFromPalette(value: string): void {
    const target = palette
    const label = value.trim()
    if (!target || label === '') return
    if (target.kind === 'code') { palette = null; addCode(target.range, codeSource, label); return }
    if (tierChoice === NEW_TIER && refuseWhileSuggesting('A new tier')) return
    const tierName = newTierName.trim()
    if (tierChoice === NEW_TIER && tierName === '') { void notify('Name the new tier first.'); return }
    if (tierChoice === NEW_TIER && session.tiers.some(tier => tier.name === tierName)) { void notify(`There is already a tier named “${tierName}”.`); return }
    const time = timeForRange(target.range)
    if (!time) {
      palette = null
      void notify('This text has no time yet, so an annotation on it would have nowhere to go on the timeline. Give the utterance a time first, or add a code instead (it needs no time).')
      return
    }
    palette = null
    // Annotations on a tier do not overlap: it takes the room there is at this time.
    const placed = tierChoice === NEW_TIER ? [{ type: 'time' as const, ...time }]
      : store.placeAnnotation([{ type: 'time', ...time }], { tierId: tierChoice })
    if (!Array.isArray(placed)) {
      void notify('That tier already has an annotation at this time. Choose another tier, or change the one that is there.')
      return
    }
    // One transaction, so undo takes away the tier (if new), the annotation
    // and its link together.
    store.transact(() => {
      const tierId = tierChoice === NEW_TIER ? addTierWithVocabulary(tierName) : tierChoice
      // While suggesting, the annotation is a suggestion, and its link with it.
      const annId = writeAnnotationAdd(store, mode(), label, placed, { tierId })
      addAlignment(annId, target.range)
      tierChoice = tierId
    })
    newTierName = ''
  }

  /** A new tier with a type and an (empty) vocabulary of its own, named
   *  after it: where its values get their pictures and drawing style. */
  function addTierWithVocabulary(name: string): ID {
    const vocab = store.addVocabulary(name)
    const type = store.addLinguisticType(name, { vocabularyId: vocab.id })
    return store.addTier(name, { linguisticTypeId: type.id }).id
  }

  // ── For the transcript and the menus ──────────────────────────────────

  /** The vocabulary behind something drawn in the transcript: a code's own,
   *  or that of a linked annotation's tier. */
  function vocabOf(id: string): ControlledVocabulary | undefined {
    const ref = parseCodeRef(id)
    if (!ref) return vocabOfTier(store.getAnnotation(id)?.features.tierId)
    return session.vocabs.find(vocab => vocab.entries.some(entry => entry.id === ref.entryId))
  }

  /** How it is drawn, and whether that can be changed (it can when there
   *  is a vocabulary to keep the choice on). */
  function displayOf(id: string): LinkDisplay & { fixed: boolean } {
    const vocab = vocabOf(id)
    return { ...linkDisplayOf(vocab), fixed: !vocab }
  }

  /** Change how everything from the same vocabulary is drawn. */
  function setDisplay(id: string, patch: Partial<LinkDisplay>): void {
    const vocab = vocabOf(id)
    if (vocab) store.updateVocabulary(vocab.id, { display: { ...linkDisplayOf(vocab), ...patch } })
  }

  /** The values to offer when changing a linked annotation's value. */
  function entriesFor(id: string): VocabEntry[] {
    return vocabOf(id)?.entries ?? []
  }

  /** What the transcript draws beside a mark (see the editor's
   *  TranscriptLinkLayer): the timeline annotations its text is linked to,
   *  then the codes on it that have a picture. */
  function resolve(markId: string): ResolvedTranscriptLink[] {
    const textlets = store.byMarkId(markId)
    const linked = [...new Set(textlets.flatMap(textlet => alignedAnnotations(store, textlet.id)))]
    const doc = linked.length > 0 ? session.editor?.liveDoc() : undefined
    const textTime = doc ? timeOfMark(markExtents(doc), markId, store, tokenStore) : null
    const drawn: ResolvedTranscriptLink[] = linked.map(ann => {
      const tierIndex = session.tiers.findIndex(tier => tier.id === ann.features.tierId)
      const tierName = session.tiers[tierIndex]?.name ?? ''
      const vocab = vocabOfTier(ann.features.tierId)
      const time = ann.anchors.find(a => a.type === 'time')
      const value = ann.type || '(no value)'
      const problem = time && textTime ? alignmentProblem(time, textTime) : null
      return {
        id: ann.id,
        ...(problem ? { warning: `This ${problem}.` } : {}),
        src: symbolForValue(vocab, ann.type),
        text: value,
        label: [tierName ? `${tierName}: ${value}` : value, time ? `${time.start.toFixed(2)}–${time.end.toFixed(2)} s` : 'no time'].join(' · '),
        row: Math.max(0, tierIndex),
        ...linkDisplayOf(vocab),
      }
    })
    for (const textlet of textlets) {
      for (const code of vocabCodes(textlet)) {
        const found = entryOfCode(code)
        const src = found?.entry.symbol?.startsWith('data:image/') ? found.entry.symbol : ''
        if (!found || !src) continue
        drawn.push({
          id: codeRefId(textlet.id, found.entry.id),
          src,
          text: found.entry.value,
          label: `${found.vocab.name}: ${found.entry.value} · code`,
          // After the tiers' rows, one per vocabulary.
          row: session.tiers.length + session.vocabs.indexOf(found.vocab),
          ...linkDisplayOf(found.vocab),
        })
      }
    }
    return drawn
  }

  /** When an annotation is, if it has a time. */
  function timeOf(id: ID): { start: number; end: number } | null {
    const time = store.getAnnotation(id)?.anchors.find(a => a.type === 'time')
    return time ? { start: time.start, end: time.end } : null
  }

  return {
    get tiers() { return tiers },
    get tierChoice() { return tierChoice },
    set tierChoice(value) { tierChoice = value },
    get newTierName() { return newTierName },
    set newTierName(value) { newTierName = value },
    get paletteEntries() { return paletteEntries },
    get codeSource() { return codeSource },
    set codeSource(value) { codeSource = value },
    get openCodes() { return openCodes },
    get palette() { return palette },
    set palette(value) { palette = value },
    get menu() { return menu },
    set menu(value) { menu = value },
    isCode: (id: string) => parseCodeRef(id) !== null,
    removeCode,
    codesOn,
    takeCodeOff,
    entriesFor,
    selectedRange,
    canLink,
    isLinked,
    link,
    linkToSelection,
    unlink,
    remove,
    setValue,
    openPalette,
    addFromPalette,
    get selectedLinkable() { return selectedLinkable },
    linkTextletToSelected,
    removeAlignment,
    alignmentsFrom,
    rangeOfMark,
    displayOf,
    setDisplay,
    resolve,
    timeOf,
  }
}
