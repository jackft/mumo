// Is a linked annotation's time plausible for the text it is linked to?
import { describe, it, expect } from 'vitest'
import { schema } from '@mumo/core'
import { alignmentProblem, markExtents, timeOfMark, timeOfStretch } from '../src/timeline/alignmentCheck.js'

const mark = (id: string) => [{ type: 'annotation', attrs: { id } }]
const doc = schema.nodeFromJSON({
  type: 'doc',
  content: [
    { type: 'utterance', attrs: { id: 'u1', participant: 'A', startTimeSeconds: 10, endTimeSeconds: 14 },
      content: [{ type: 'text', text: 'hello ' }, { type: 'text', text: 'there', marks: mark('m1') }, { type: 'text', text: ' you', marks: mark('m2') }] },
    { type: 'utterance', attrs: { id: 'u2', participant: 'B', startTimeSeconds: null, endTimeSeconds: null },
      content: [{ type: 'text', text: 'untimed', marks: mark('m3') }] },
  ],
})
const words = [
  { id: 'w1', kind: 'word', startOffset: 0, endOffset: 5 },
  { id: 'w2', kind: 'word', startOffset: 6, endOffset: 11 },
  { id: 'w3', kind: 'word', startOffset: 12, endOffset: 15 },
]
const tokenStore = { getUttTokens: (uttId: string) => (uttId === 'u1' ? words : []) } as never
const timed = { getTokenTime: (id: string) => ({ w1: { start: 10, end: 11 }, w2: { start: 11, end: 12 }, w3: { start: 13, end: 14 } })[id] } as never
const untimed = { getTokenTime: () => undefined } as never

describe('the time of linked text', () => {
  it('finds where each mark sits in its utterance', () => {
    const extents = markExtents(doc)
    expect(extents.get('m1')!.map(({ from, to }) => [from, to])).toEqual([[6, 11]])
    expect(extents.get('m2')!.map(({ from, to }) => [from, to])).toEqual([[11, 15]])
  })

  it('is the words\' own time when they have one', () => {
    expect(timeOfMark(markExtents(doc), 'm1', timed, tokenStore)).toEqual({ start: 11, end: 12, level: 'word' })
    expect(timeOfMark(markExtents(doc), 'm2', timed, tokenStore)).toEqual({ start: 13, end: 14, level: 'word' })
  })

  it('is the whole utterance when the words are not timed', () => {
    expect(timeOfMark(markExtents(doc), 'm1', untimed, tokenStore)).toEqual({ start: 10, end: 14, level: 'utterance' })
    expect(timeOfStretch(doc.child(0), 0, 11, { getTokenTime: (id: string) => (id === 'w1' ? { start: 10, end: 11 } : undefined) } as never, tokenStore)).toEqual({ start: 10, end: 14, level: 'utterance' })
  })

  it('is unknown in an untimed utterance, or for a mark that is gone', () => {
    expect(timeOfMark(markExtents(doc), 'm3', timed, tokenStore)).toBeNull()
    expect(timeOfMark(markExtents(doc), 'gone', timed, tokenStore)).toBeNull()
  })
})

describe('a link is implausible', () => {
  const word = { start: 11, end: 12, level: 'word' as const }
  const utterance = { start: 10, end: 14, level: 'utterance' as const }
  it('only when the annotation does not touch the text\'s time at all', () => {
    expect(alignmentProblem({ start: 11.5, end: 13 }, word)).toBeNull()
    expect(alignmentProblem({ start: 9, end: 11 }, word)).toBeNull()
    expect(alignmentProblem({ start: 12.03, end: 12.03 }, word)).toBeNull()
    expect(alignmentProblem({ start: 12.5, end: 13 }, utterance)).toBeNull()
  })
  it('saying how far off it is, and against what', () => {
    expect(alignmentProblem({ start: 12.5, end: 13 }, word)).toBe('starts 0.5 s after the words it is linked to end')
    expect(alignmentProblem({ start: 2, end: 3 }, word)).toBe('ends 8.0 s before the words it is linked to start')
    expect(alignmentProblem({ start: 40, end: 41 }, utterance)).toBe('starts 26 s after the utterance it is linked to ends')
    expect(alignmentProblem({ start: 2, end: 3 }, utterance)).toBe('ends 7.0 s before the utterance it is linked to starts')
  })
})
