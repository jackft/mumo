// Mention authoring + rendering, headless: the store-level authoring flow
// (mark annotation + mentions relation) and the pure style/chain helpers that
// drive the tinted spans in the transcript.
import { describe, it, expect } from 'vitest'
import { AnnotationStore, MENTION_TYPE, REL_MENTIONS } from '@mumo/core'
import { collectMentions, mentionStylesCSS, chainSelector } from '../src/transcript/mentionStyles.js'
import { entityColor } from '@mumo/core'

function author(store: AnnotationStore, markId: string, entityId: string): string {
  const annId = `ann-${markId}`
  store.transact(() => {
    store.addAnnotation(MENTION_TYPE, [{ type: 'mark', markId }], {}, annId)
    store.addRelation(REL_MENTIONS, annId, entityId)
  })
  return annId
}

describe('mentions', () => {
  it('collects mark-anchored mentions with their entities', () => {
    const store = new AnnotationStore()
    const b7 = store.addEntity('button', 'button-7', { color: 0xD55E00 })
    author(store, 'm1', b7.id)
    author(store, 'm2', b7.id)
    store.addAnnotation(MENTION_TYPE, [{ type: 'time', start: 1, end: 2 }], {}, 'not-marked') // no mark anchor
    store.addAnnotation(MENTION_TYPE, [{ type: 'mark', markId: 'm3' }], {}, 'unlinked')       // no relation

    const mentions = collectMentions(store)
    expect(mentions.map(m => m.markId).sort()).toEqual(['m1', 'm2'])
    expect(mentions[0]!.entity.name).toBe('button-7')
  })

  it('mention-ness is relation-driven, not type-gated: any annotation type with a mark anchor + resolving relation counts', () => {
    const store = new AnnotationStore()
    const b7 = store.addEntity('button', 'button-7')
    // a textlet-coded span, NOT MENTION_TYPE — still gets coreference rendering
    // once it carries a `mentions` relation, same as a dedicated mention would.
    store.transact(() => {
      store.addAnnotation('repair-trouble', [{ type: 'mark', markId: 'm1' }], {}, 'ann-m1')
      store.addRelation(REL_MENTIONS, 'ann-m1', b7.id)
    })
    const mentions = collectMentions(store)
    expect(mentions).toHaveLength(1)
    expect(mentions[0]).toMatchObject({ annId: 'ann-m1', markId: 'm1', entity: { name: 'button-7' } })
  })

  it('styles every mention span with its entity color; explicit color wins', () => {
    const store = new AnnotationStore()
    const b7 = store.addEntity('button', 'button-7', { color: 0xD55E00 })
    const rule = store.addEntity('rule', 'rule-round')  // no color → palette hash
    author(store, 'm1', b7.id)
    author(store, 'm2', rule.id)

    const css = mentionStylesCSS(collectMentions(store))
    expect(css).toContain('.ann-span[data-ann-id="m1"]')
    expect(css).toContain('#d55e00')
    expect(entityColor(rule)).toBeGreaterThan(0)       // deterministic hash color
    expect(css).toContain('.ann-span[data-ann-id="m2"]')
  })

  it('chainSelector covers exactly the entity’s mentions', () => {
    const store = new AnnotationStore()
    const a = store.addEntity('button', 'a')
    const b = store.addEntity('button', 'b')
    author(store, 'm1', a.id)
    author(store, 'm2', a.id)
    author(store, 'm3', b.id)
    const mentions = collectMentions(store)
    expect(chainSelector(mentions, a.id)).toBe('.ann-span[data-ann-id="m1"], .ann-span[data-ann-id="m2"]')
  })

  it('deleting the entity or the annotation dissolves the mention cleanly', () => {
    const store = new AnnotationStore()
    const a = store.addEntity('button', 'a')
    author(store, 'm1', a.id)
    author(store, 'm2', a.id)

    store.removeAnnotation('ann-m1')                   // annotation gone → relation cascades
    expect(collectMentions(store).map(m => m.markId)).toEqual(['m2'])

    store.removeEntity(a.id)                           // entity gone → remaining mention unlinks
    expect(collectMentions(store)).toEqual([])
    expect(store.relationsFor('ann-m2')).toEqual([])
  })
})
