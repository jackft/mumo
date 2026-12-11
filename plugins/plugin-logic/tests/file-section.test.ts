// The mm:logic section of a document file, as the Logic plugin describes it
// (src/file-section.ts) and the serializer writes and reads it.

import { describe, expect, it } from 'vitest'
import { AnnotationStore, newId } from '@mumo/core'
import { emitMMEAF, parseMMEAF } from '@mumo/serialization'
import { logicFileSection } from '../src/file-section.js'

describe('mm:logic — propositions and acts have their own elements', () => {
  const opts = { annotationSections: [logicFileSection] }
  const doc = (): Parameters<typeof emitMMEAF>[0] => ({ type: 'doc', content: [{ type: 'utterance', attrs: { id: newId(), participant: 'A', startTimeSeconds: 0, endTimeSeconds: 1 }, content: [{ type: 'text', text: 'hi' }] }] })
  const proposition = { source: '// why\ncode = [9, 5, 3, 4]', name: 'code', term: { kind: 'list', items: [{ kind: 'lit', value: 9 }] }, epistemicStatus: 'inferred', label: 'the code' }
  const act = { target: 'cell-1', participant: 'p-1', stance: 'holds', evidence: ['press-1', 'press-2'], replaces: 'cell-0' }

  it('writes references as attributes, not features, and keeps them out of the generic sections', () => {
    const store = new AnnotationStore()
    store.addAnnotation('interpretation', [{ type: 'mark', markId: 'mark-1' }], proposition, 'cell-1')
    store.addAnnotation('grounding-act', [{ type: 'mark', markId: 'mark-1' }], act, 'act-1')
    store.addAnnotation('artifact-grounding', [{ type: 'time', start: 1, end: 2 }], {}, 'other-1')
    const xml = emitMMEAF(doc(), store, opts)
    expect(xml).toMatch(/<mm:proposition id="cell-1" name="code" label="the code" status="inferred">/)
    expect(xml).toMatch(/<mm:act id="act-1" target="cell-1" participant="p-1" stance="holds" replaces="cell-0">/)
    expect(xml).toContain('<mm:evidence ref="press-1">')
    expect(xml).toMatch(/<mm:anchor type="mark" mark_id="mark-1">/)
    expect(xml).not.toContain('type="interpretation"')
    expect(xml).not.toContain('type="grounding-act"')
    expect(xml).not.toMatch(/<mm:feature name="(target|participant|stance|replaces|evidence|source|term|name)"/)
    expect(xml).toContain('<mm:annotation id="other-1" type="artifact-grounding">')

    const parsed = parseMMEAF(xml, opts)
    expect(parsed.annotations.find(a => a.id === 'cell-1')).toEqual({ id: 'cell-1', type: 'interpretation', anchors: [{ type: 'mark', markId: 'mark-1' }], features: proposition })
    expect(parsed.annotations.find(a => a.id === 'act-1')).toEqual({ id: 'act-1', type: 'grounding-act', anchors: [{ type: 'mark', markId: 'mark-1' }], features: act })
  })

  it('writes the kind of act as the type attribute', () => {
    const store = new AnnotationStore()
    const features = { target: 'cell-1', participant: 'p-1', act: 'acknowledge' }
    store.addAnnotation('grounding-act', [], features, 'act-1')
    const xml = emitMMEAF(doc(), store, opts)
    expect(xml).toMatch(/<mm:act id="act-1" target="cell-1" participant="p-1" type="acknowledge">/)
    expect(parseMMEAF(xml, opts).annotations.find(a => a.id === 'act-1')?.features).toEqual(features)
  })

  it('writes where an act was said as the said attribute', () => {
    const store = new AnnotationStore()
    const features = { target: 'cell-1', participant: 'p-1', act: 'introduce', said: 'textlet-1' }
    store.addAnnotation('textlet', [{ type: 'mark', markId: 'mark-1' }], { madeForLink: true }, 'textlet-1')
    store.addAnnotation('grounding-act', [], features, 'act-1')
    const xml = emitMMEAF(doc(), store, opts)
    expect(xml).toMatch(/<mm:act id="act-1" target="cell-1" participant="p-1" type="introduce" said="textlet-1">/)
    const parsed = parseMMEAF(xml, opts)
    expect(parsed.annotations.find(a => a.id === 'act-1')).toEqual({ id: 'act-1', type: 'grounding-act', anchors: [], features })
    expect(parsed.annotations.find(a => a.id === 'textlet-1')?.features).toEqual({ madeForLink: true })
  })

  it('anything outside the described shape stays a feature and survives', () => {
    const store = new AnnotationStore()
    const odd = { target: 42, stance: 'holds', evidence: [], replaces: 'multi\nline', myPluginField: { a: 1 }, note: 'kept' }
    store.addAnnotation('grounding-act', [], odd, 'act-odd')
    store.addAnnotation('interpretation', [], { source: '', term: 'not-an-object', extra: 7 }, 'cell-odd')
    const xml = emitMMEAF(doc(), store, opts)
    expect(xml).toMatch(/<mm:act id="act-odd" stance="holds">/)
    expect(xml).toMatch(/<mm:feature name="myPluginField" value_type="json">/)
    const parsed = parseMMEAF(xml, opts)
    expect(parsed.annotations.find(a => a.id === 'act-odd')?.features).toEqual(odd)
    expect(parsed.annotations.find(a => a.id === 'cell-odd')?.features).toEqual({ source: '', term: 'not-an-object', extra: 7 })
  })

  it('a pending proposition or act uses the same element inside its suggestion', () => {
    const store = new AnnotationStore()
    const pendingAct = store.addSuggestion({ type: 'annotation:add', annotation: {
      id: 'act-p', type: 'grounding-act', features: act,
      anchors: [{ type: 'word-range', fromWordId: 'w1', toWordId: 'w3' }, { type: 'time', start: 2, end: 3 }],
    } }, 'user:local')
    const pendingCell = store.addSuggestion({ type: 'annotation:add', annotation: { id: 'cell-p', type: 'interpretation', anchors: [], features: proposition } }, 'user:local')
    const xml = emitMMEAF(doc(), store, opts)
    expect(xml).toMatch(/<mm:suggestion [^>]*type="add_annotation"[^>]*>\s*<mm:act id="act-p" target="cell-1"/)
    expect(xml).toMatch(/<mm:proposition id="cell-p" name="code"/)
    expect(xml).not.toContain('ann_type="grounding-act"')
    const parsed = parseMMEAF(xml, opts)
    expect(parsed.suggestions.find(s => s.id === pendingAct.id)?.change).toEqual(pendingAct.change)
    expect(parsed.suggestions.find(s => s.id === pendingCell.id)?.change).toEqual(pendingCell.change)
    expect(parsed.annotations.some(a => a.id === 'act-p' || a.id === 'cell-p')).toBe(false)
  })

  it('still reads files that carry them as mm:textlet / mm:annotation', () => {
    const store = new AnnotationStore()
    store.addAnnotation('artifact-grounding', [{ type: 'time', start: 1, end: 2 }], {}, 'other-1')
    const legacy = emitMMEAF(doc(), store, opts).replace('</mm:annotations>', `
      <mm:annotation id="act-old" type="grounding-act">
        <mm:anchor type="time" start_ms="3000" end_ms="4000"></mm:anchor>
        <mm:feature name="target">cell-1</mm:feature>
        <mm:feature name="stance">disputes</mm:feature>
        <mm:feature name="evidence" value_type="json">["press-1"]</mm:feature>
      </mm:annotation>
      <mm:annotation id="cell-old" type="interpretation">
        <mm:feature name="source">x = 1</mm:feature>
        <mm:feature name="name">x</mm:feature>
      </mm:annotation>
    </mm:annotations>`)
    expect(legacy).toContain('act-old')
    const parsed = parseMMEAF(legacy, opts)
    expect(parsed.annotations.find(a => a.id === 'act-old')).toEqual({
      id: 'act-old', type: 'grounding-act', anchors: [{ type: 'time', start: 3, end: 4 }],
      features: { target: 'cell-1', stance: 'disputes', evidence: ['press-1'] },
    })
    expect(parsed.annotations.find(a => a.id === 'cell-old')?.features).toEqual({ source: 'x = 1', name: 'x' })
    // …and re-saving moves them to mm:logic.
    const resaved = new AnnotationStore()
    for (const annotation of parsed.annotations) resaved.addAnnotation(annotation.type, annotation.anchors, annotation.features, annotation.id)
    expect(emitMMEAF(doc(), resaved, opts)).toMatch(/<mm:act id="act-old" target="cell-1" stance="disputes">/)
  })
})
