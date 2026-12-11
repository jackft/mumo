// Two people on one document: what one client creates automatically (the
// child annotation under a new parent) must not be created again by the other.
import { describe, it, expect } from 'vitest'
import * as Y from 'yjs'
import { docFromBlocks } from '@mumo/core'
import { createDocumentSync } from '../src/document/documentSync.svelte.js'
import { timeAnchor } from '../src/document/docOps.js'
import { makeSession, inert } from './helpers/session.js'
import type { EditorState } from 'prosemirror-state'

function client() {
  const session = makeSession()
  session.mirrorStore(() => {})
  const docSync = createDocumentSync(session, { isUndoRedo: () => false, checkGapWarnings() {}, pushTimelineData() {}, docFile: inert() })
  return { session, store: session.store, docSync }
}

/** Two clients whose documents follow each other, update by update. */
function pair() {
  const a = client()
  const b = client()
  a.session.ydoc.on('update', (update: Uint8Array, origin: unknown) => { if (origin !== 'peer') Y.applyUpdate(b.session.ydoc, update, 'peer') })
  b.session.ydoc.on('update', (update: Uint8Array, origin: unknown) => { if (origin !== 'peer') Y.applyUpdate(a.session.ydoc, update, 'peer') })
  return { a, b }
}

describe('automatic child annotations with two clients', () => {
  for (const constraint of ['symbolic_association', 'time_subdivision'] as const) {
    it(`a new parent gets one ${constraint} child, not one from each client`, () => {
      const { a, b } = pair()
      const root = a.store.addTier('root')
      const child = a.store.addTier('child', { parentTierId: root.id, constraint })
      const parent = a.store.addAnnotation('p', [timeAnchor(0, 10)], { tierId: root.id })
      expect(a.store.getOrderedAnnotations(child.id, parent.id)).toHaveLength(1)
      expect(b.store.getOrderedAnnotations(child.id, parent.id)).toHaveLength(1)
    })

    it(`a new ${constraint} tier fills each parent once`, () => {
      const { a, b } = pair()
      const root = a.store.addTier('root')
      const parent = a.store.addAnnotation('p', [timeAnchor(0, 10)], { tierId: root.id })
      const child = b.store.addTier('child', { parentTierId: root.id, constraint })
      expect(a.store.getOrderedAnnotations(child.id, parent.id)).toHaveLength(1)
      expect(b.store.getOrderedAnnotations(child.id, parent.id)).toHaveLength(1)
    })
  }

  it('says when a change being handled came from the other client', () => {
    const { a, b } = pair()
    const seen: boolean[] = []
    a.store.on('tier:add', () => seen.push(a.store.applyingRemote))
    b.store.on('tier:add', () => seen.push(b.store.applyingRemote))
    a.store.addTier('root')
    expect(seen).toEqual([false, true])
    expect(b.store.applyingRemote).toBe(false)
  })

  it('leaves the association for a new utterance to the client that added it', () => {
    const { a, b } = pair()
    const doc = docFromBlocks([{ type: 'utterance', participant: 'A', text: 'hello', startTimeSeconds: 0, endTimeSeconds: 1, id: 'utt' }])
    const tier = a.store.addTier('gloss', { constraint: 'symbolic_association', participant: 'A' })
    const state = { } as EditorState
    // The transcript change as it reaches the other client: inside the update.
    b.session.ydoc.once('beforeObserverCalls', () => b.docSync.handleDocChange(doc, state))
    a.store.addTier('unrelated')
    expect(b.store.getOrderedAnnotations(tier.id)).toHaveLength(0)
    // Made on this client, the same change is its own to complete.
    b.docSync.handleDocChange(doc, state)
    expect(b.store.getOrderedAnnotations(tier.id)).toHaveLength(1)
    expect(a.store.getOrderedAnnotations(tier.id)).toHaveLength(1)
  })
})
