import { beforeEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { AnnotationStore, USER_ORIGIN, marksFreedByRemoving, writeAnnotationRemove } from '@mumo/core'
import type { Annotation } from '@mumo/core'
import { TEXTLET_TYPE, isSpareLinkTextlet, linkTextletFeatures } from '@mumo/core'
import { GROUNDING_ACT_TYPE, INTERPRETATION_TYPE, groundingActFields, groundingActOwner, groundingActReferences } from '../src/vocabulary.js'
import {
  addGroundingAct, placeGroundingAct, updateGroundingAct,
} from '../src/index.js'
import { writeApiFor } from '@mumo/plugin-host'

const LIVE = { suggest: false }
const SUGGEST = { suggest: true }

/** What a Logic writer is given: the store and the write API in this mode. */
const on = (store: AnnotationStore, mode: { suggest: boolean }) => ({ store, write: writeApiFor(store, () => mode) })

describe('grounding writes', () => {
  let store: AnnotationStore
  let undo: Y.UndoManager
  let A: string
  let B: string
  const acts = (): Annotation[] => store.allAnnotations().filter(ann => ann.type === GROUNDING_ACT_TYPE)
  const fields = (id: string) => groundingActFields(store.getAnnotation(id)!.features)
  /** Remove as the app does: live, the store takes what belongs to it and
   *  the marks that frees are returned; suggesting, it is one suggestion. */
  const removeWithDependents = (_store: AnnotationStore, mode: { suggest: boolean }, id: string): string[] => {
    if (mode.suggest) { writeAnnotationRemove(store, mode, id); return [] }
    const freed = marksFreedByRemoving(store, store.removedWith(id))
    store.removeAnnotation(id)
    return freed
  }

  beforeEach(() => {
    store = new AnnotationStore()
    // What the plugin tells the document when it is activated.
    store.addOwnerRule(groundingActOwner)
    store.addReferenceRule(groundingActReferences)
    A = store.addParticipant('A').id
    B = store.addParticipant('B').id
    store.addAnnotation(INTERPRETATION_TYPE, [{ type: 'mark', markId: 'm-x' }], { source: 'x = 1' }, 'x')
    store.addAnnotation(INTERPRETATION_TYPE, [], { source: 'y = 2' }, 'y')
    // Same tracking as the app (App.svelte's undoManager); captureTimeout 0
    // so every write below is its own undo step.
    undo = new Y.UndoManager(store.getYTypes(), { trackedOrigins: new Set<unknown>([USER_ORIGIN]), captureTimeout: 0 })
  })

  describe('live', () => {
    it('an act is ONE self-contained annotation — no side relations', () => {
      const id = addGroundingAct(on(store, LIVE), 'x', { participantId: A, evidenceIds: ['p1', 'p1', 'p2'], replaces: 'y' })
      expect(store.allRelations()).toEqual([])
      expect(fields(id)).toEqual({ target: 'x', participant: A, act: 'introduce', stance: 'holds', evidence: ['p1', 'p2'], said: null, replaces: 'y' })
    })

    it('an empty act is positive, untimed and unattributed; placing it sets when and who', () => {
      const id = addGroundingAct(on(store, LIVE), 'x', { participantId: null })
      expect(fields(id)).toEqual({ target: 'x', participant: null, act: 'introduce', stance: 'holds', evidence: [], said: null, replaces: null })
      expect(store.getAnnotation(id)!.anchors).toEqual([])
      // said: anchored, and the speaker fills in the missing participant
      placeGroundingAct(on(store, LIVE), id, { anchors: [{ type: 'mark', markId: 'm1' }], participantId: A })
      expect(store.getAnnotation(id)!.anchors).toEqual([{ type: 'mark', markId: 'm1' }])
      expect(fields(id).participant).toBe(A)
      // said at a textlet: the act points at it, and is not on the text itself
      const textlet = store.addAnnotation(TEXTLET_TYPE, [{ type: 'mark', markId: 'm2' }], linkTextletFeatures())
      placeGroundingAct(on(store, LIVE), id, { saidId: textlet.id, participantId: A })
      expect(fields(id).said).toBe(textlet.id)
      expect(store.getAnnotation(id)!.anchors).toEqual([])
      expect(store.allRelations()).toEqual([])
      // the textlet is kept for as long as the act is said there
      expect(isSpareLinkTextlet(store, textlet.id)).toBe(false)
      // done: cites actions instead; the participant follows the new moment
      placeGroundingAct(on(store, LIVE), id, { anchors: [], evidenceIds: ['p1', 'p2'], participantId: B })
      expect(store.getAnnotation(id)!.anchors).toEqual([])
      expect(fields(id).said).toBeNull()
      expect(isSpareLinkTextlet(store, textlet.id)).toBe(true)
      expect(fields(id)).toMatchObject({ participant: B, evidence: ['p1', 'p2'] })
      // a moment that cannot say who (and untimed) leaves the participant alone
      placeGroundingAct(on(store, LIVE), id, { anchors: [], participantId: null })
      expect(fields(id).participant).toBe(B)
      placeGroundingAct(on(store, LIVE), id, { anchors: [] })
      expect(store.getAnnotation(id)!.features).not.toHaveProperty('evidence')
      expect(store.getAnnotation(id)!.anchors).toEqual([])
    })

    it('placing a pending act folds into its one suggestion', () => {
      const id = addGroundingAct(on(store, SUGGEST), 'x', { participantId: null })
      placeGroundingAct(on(store, SUGGEST), id, { anchors: [{ type: 'time', start: 3, end: 3 }], participantId: A })
      expect(store.allSuggestions()).toHaveLength(1)
      store.acceptSuggestion(store.allSuggestions()[0]!.id)
      expect(store.getAnnotation(id)!.anchors).toEqual([{ type: 'time', start: 3, end: 3 }])
      expect(fields(id).participant).toBe(A)
    })

    it('the first act introduces, later ones acknowledge', () => {
      const first = addGroundingAct(on(store, LIVE), 'x', { participantId: A })
      const second = addGroundingAct(on(store, LIVE), 'x', { participantId: B })
      expect([fields(first).act, fields(second).act]).toEqual(['introduce', 'acknowledge'])
    })

    it('updates the act kind, participant and the replaces link', () => {
      const id = addGroundingAct(on(store, LIVE), 'x', { participantId: A })
      updateGroundingAct(on(store, LIVE), id, { act: 'acknowledge', participantId: B, replaces: 'y' })
      expect(fields(id)).toMatchObject({ act: 'acknowledge', stance: 'holds', participant: B, replaces: 'y' })
      // introduce keeps it; a kind that does not hold it drops it
      updateGroundingAct(on(store, LIVE), id, { act: 'introduce' })
      expect(fields(id)).toMatchObject({ act: 'introduce', replaces: 'y' })
      updateGroundingAct(on(store, LIVE), id, { act: 'trouble' })
      expect(fields(id)).toMatchObject({ act: 'trouble', stance: 'trouble', replaces: null })
      expect(store.getAnnotation(id)!.features).not.toHaveProperty('replaces')
      updateGroundingAct(on(store, LIVE), id, { act: 'acknowledge', replaces: 'y' })
      updateGroundingAct(on(store, LIVE), id, { replaces: null })
      expect(store.getAnnotation(id)!.features).not.toHaveProperty('replaces')
      // an act cannot abandon the proposition it is about
      updateGroundingAct(on(store, LIVE), id, { replaces: 'x' })
      expect(fields(id).replaces).toBeNull()
    })

    it('removing a proposition takes its acts, and frees exactly the marks nothing else uses', () => {
      const atCell = addGroundingAct(on(store, LIVE), 'x', { participantId: A, anchors: [{ type: 'mark', markId: 'm-x' }] })
      const own = addGroundingAct(on(store, LIVE), 'x', { participantId: B, anchors: [{ type: 'mark', markId: 'm-own' }] })
      const elsewhere = addGroundingAct(on(store, LIVE), 'y', { participantId: B, anchors: [{ type: 'mark', markId: 'm-own' }] })
      // the act said "right here" shares the proposition's mark
      expect(marksFreedByRemoving(store, [atCell])).toEqual([])
      expect(marksFreedByRemoving(store, ['x'])).toEqual([])
      expect(store.removedWith('x').sort()).toEqual(['x', atCell, own].sort())
      // m-x goes (cell + its act both leave); m-own stays (y's act still uses it)
      expect(removeWithDependents(store, LIVE, 'x')).toEqual(['m-x'])
      expect(acts().map(act => act.id)).toEqual([elsewhere])
      expect(removeWithDependents(store, LIVE, elsewhere)).toEqual(['m-own'])
    })
  })

  describe('undo / redo', () => {
    it('adding an act is one step', () => {
      const id = addGroundingAct(on(store, LIVE), 'x', { participantId: A, evidenceIds: ['p1'] })
      undo.undo()
      expect(store.getAnnotation(id)).toBeUndefined()
      undo.redo()
      expect(fields(id)).toMatchObject({ target: 'x', participant: A, evidence: ['p1'] })
    })

    it('an update undoes to the previous fields', () => {
      const id = addGroundingAct(on(store, LIVE), 'x', { participantId: A })
      updateGroundingAct(on(store, LIVE), id, { act: 'acknowledge', replaces: 'y' })
      undo.undo()
      expect(fields(id)).toMatchObject({ act: 'introduce', replaces: null })
      undo.redo()
      expect(fields(id)).toMatchObject({ act: 'acknowledge', replaces: 'y' })
    })

    it('deleting a proposition with its acts is one step, fully restored', () => {
      const a1 = addGroundingAct(on(store, LIVE), 'x', { participantId: A })
      const a2 = addGroundingAct(on(store, LIVE), 'x', { participantId: B, act: 'reject' })
      removeWithDependents(store, LIVE, 'x')
      expect(store.getAnnotation('x')).toBeUndefined()
      expect(acts()).toEqual([])
      undo.undo()
      expect(store.getAnnotation('x')?.features['source']).toBe('x = 1')
      expect([fields(a1).participant, fields(a2).stance]).toEqual([A, 'disputes'])
      undo.redo()
      expect(store.getAnnotation('x')).toBeUndefined()
      expect(acts()).toEqual([])
    })
  })

  describe('change tracking (suggest mode)', () => {
    it('an act said at a suggested textlet: accepting the act accepts the textlet first', () => {
      const write = on(store, SUGGEST).write
      const textletId = write.add(TEXTLET_TYPE, [{ type: 'mark', markId: 'm-said' }], linkTextletFeatures())
      const id = addGroundingAct(on(store, SUGGEST), 'x', { participantId: A, saidId: textletId })
      expect(store.getAnnotation(textletId)).toBeUndefined()
      const actSuggestion = store.allSuggestions().find(s => s.change.type === 'annotation:add' && s.change.annotation.id === id)!
      store.acceptSuggestion(actSuggestion.id)
      expect(fields(id).said).toBe(textletId)
      expect(store.getAnnotation(textletId)).toBeDefined()
      expect(store.allSuggestions()).toEqual([])
    })

    it('adding an act is exactly ONE suggestion and leaves the document untouched', () => {
      const id = addGroundingAct(on(store, SUGGEST), 'x', { participantId: A, evidenceIds: ['p1'], replaces: 'y' })
      expect(acts()).toEqual([])
      expect(store.allSuggestions()).toHaveLength(1)
      store.acceptSuggestion(store.allSuggestions()[0]!.id)
      expect(fields(id)).toEqual({ target: 'x', participant: A, act: 'introduce', stance: 'holds', evidence: ['p1'], said: null, replaces: 'y' })
      expect(store.allSuggestions()).toEqual([])
    })

    it('rejecting it leaves nothing behind', () => {
      addGroundingAct(on(store, SUGGEST), 'x', { participantId: A })
      store.rejectSuggestion(store.allSuggestions()[0]!.id)
      expect(acts()).toEqual([])
      expect(store.allSuggestions()).toEqual([])
    })

    it('edits to a pending act fold into its one suggestion', () => {
      const id = addGroundingAct(on(store, SUGGEST), 'x', { participantId: A })
      updateGroundingAct(on(store, SUGGEST), id, { act: 'acknowledge', replaces: 'y' })
      expect(store.allSuggestions()).toHaveLength(1)
      store.acceptSuggestion(store.allSuggestions()[0]!.id)
      expect(fields(id)).toMatchObject({ act: 'acknowledge', replaces: 'y' })
    })

    it('edits to a live act merge into one update suggestion; accept applies, including clears', () => {
      const id = addGroundingAct(on(store, LIVE), 'x', { participantId: A, replaces: 'y' })
      updateGroundingAct(on(store, SUGGEST), id, { act: 'reject' })
      updateGroundingAct(on(store, SUGGEST), id, { replaces: null })
      expect(store.allSuggestions()).toHaveLength(1)
      expect(fields(id)).toMatchObject({ act: 'introduce', replaces: 'y' })   // untouched until accepted
      store.acceptSuggestion(store.allSuggestions()[0]!.id)
      expect(fields(id)).toMatchObject({ act: 'reject', stance: 'disputes', replaces: null })
    })

    it('an act on a still-pending proposition: accepting the act accepts the proposition first', () => {
      store.addSuggestion({ type: 'annotation:add', annotation: { id: 'z', type: INTERPRETATION_TYPE, anchors: [], features: {} } }, 'user:local')
      const id = addGroundingAct(on(store, SUGGEST), 'z', { participantId: A })
      store.acceptSuggestion(store.allSuggestions().find(s => s.change.type === 'annotation:add' && s.change.annotation.id === id)!.id)
      expect(store.getAnnotation('z')).toBeDefined()
      expect(fields(id).target).toBe('z')
      expect(store.allSuggestions()).toEqual([])
    })

    it('rejecting a pending proposition rejects the pending acts about it', () => {
      const pending = store.addSuggestion({ type: 'annotation:add', annotation: { id: 'z', type: INTERPRETATION_TYPE, anchors: [], features: {} } }, 'user:local')
      addGroundingAct(on(store, SUGGEST), 'z', { participantId: A })
      addGroundingAct(on(store, SUGGEST), 'x', { participantId: B })     // unrelated — must survive
      store.rejectSuggestion(pending.id)
      const left = store.allSuggestions()
      expect(left).toHaveLength(1)
      expect(left[0]!.change).toMatchObject({ annotation: { features: { target: 'x' } } })
    })

    it('removing: a pending act is withdrawn; a live one gets one delete suggestion', () => {
      const pendingAct = addGroundingAct(on(store, SUGGEST), 'x', { participantId: A })
      expect(removeWithDependents(store, SUGGEST, pendingAct)).toEqual([])
      expect(store.allSuggestions()).toEqual([])

      const live = addGroundingAct(on(store, LIVE), 'x', { participantId: A })
      removeWithDependents(store, SUGGEST, live)
      removeWithDependents(store, SUGGEST, live)                      // idempotent
      expect(store.allSuggestions()).toHaveLength(1)
      expect(store.getAnnotation(live)).toBeDefined()
      store.acceptSuggestion(store.allSuggestions()[0]!.id)
      expect(store.getAnnotation(live)).toBeUndefined()
    })

    it('accepting a suggested proposition delete removes its acts too, and undoes as one step', () => {
      const a1 = addGroundingAct(on(store, LIVE), 'x', { participantId: A })
      removeWithDependents(store, SUGGEST, 'x')
      store.acceptSuggestion(store.allSuggestions().find(s => s.change.type === 'annotation:delete')!.id)
      expect(store.getAnnotation('x')).toBeUndefined()
      expect(store.getAnnotation(a1)).toBeUndefined()
      undo.undo()
      expect(store.getAnnotation('x')).toBeDefined()
      expect(fields(a1).target).toBe('x')
    })
  })
})
