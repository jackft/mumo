// Is a timeline annotation's time plausible for the transcript text it is
// linked to?
//
// The text has a time of its own, known more or less finely:
//   - word level: every word under the link has its own time, so the text
//     runs from the first word's start to the last word's end;
//   - utterance level: the words are not timed, so all that is known is
//     that the text falls somewhere inside its utterance;
//   - none: the utterance is not timed either, and nothing can be said.
// A link is implausible when the annotation's time does not touch that
// window at all. Nothing finer is claimed: gaze and gesture lead and lag
// the words they go with, and an annotation that merely overlaps the text
// is taken as meant.

import type { Node } from 'prosemirror-model'
import type { AnnotationStore, ID, TokenStore } from '@mumo/core'

export interface TextTime {
  start: number
  end: number
  /** How finely the text's time is known. */
  level: 'word' | 'utterance'
}

/** Slack (seconds) before a gap between annotation and text counts. */
export const ALIGNMENT_SLACK = 0.05

/** Where each annotation mark sits: the utterance it is in and the stretch
 *  of that utterance's content it covers (as content offsets). A mark that
 *  crosses utterances is listed once per utterance. */
export function markExtents(doc: Node): Map<ID, Array<{ utt: Node; from: number; to: number }>> {
  const extents = new Map<ID, Array<{ utt: Node; from: number; to: number }>>()
  doc.forEach((utt) => {
    if (utt.type.name !== 'utterance') return
    const inUtt = new Map<ID, { utt: Node; from: number; to: number }>()
    utt.forEach((child, offset) => {
      for (const mark of child.marks) {
        if (mark.type.name !== 'annotation') continue
        const id = mark.attrs['id'] as ID
        const extent = inUtt.get(id)
        if (extent) extent.to = offset + child.nodeSize
        else inUtt.set(id, { utt, from: offset, to: offset + child.nodeSize })
      }
    })
    for (const [id, extent] of inUtt) {
      const list = extents.get(id)
      if (list) list.push(extent); else extents.set(id, [extent])
    }
  })
  return extents
}

/** When a stretch of one utterance is spoken, as finely as is known. */
export function timeOfStretch(utt: Node, from: number, to: number, store: Pick<AnnotationStore, 'getTokenTime'>, tokenStore: Pick<TokenStore, 'getUttTokens'>): TextTime | null {
  const uttId = utt.attrs['id'] as string | undefined
  const words = (uttId ? tokenStore.getUttTokens(uttId) : []).filter(tok => tok.kind === 'word' && tok.endOffset > from && tok.startOffset < to)
  const times = words.map(tok => store.getTokenTime(tok.id))
  if (words.length > 0 && times.every(time => time?.start != null && time.end != null)) {
    return { start: Math.min(...times.map(time => time!.start!)), end: Math.max(...times.map(time => time!.end!)), level: 'word' }
  }
  const start = utt.attrs['startTimeSeconds'] as number | null
  const end = utt.attrs['endTimeSeconds'] as number | null
  return start != null && end != null ? { start, end, level: 'utterance' } : null
}

/** When the text under a mark is spoken; null when that is not known. */
export function timeOfMark(extents: ReturnType<typeof markExtents>, markId: ID, store: Pick<AnnotationStore, 'getTokenTime'>, tokenStore: Pick<TokenStore, 'getUttTokens'>): TextTime | null {
  let whole: TextTime | null = null
  for (const { utt, from, to } of extents.get(markId) ?? []) {
    const part = timeOfStretch(utt, from, to, store, tokenStore)
    if (!part) continue
    whole = whole
      ? { start: Math.min(whole.start, part.start), end: Math.max(whole.end, part.end), level: whole.level === 'word' && part.level === 'word' ? 'word' : 'utterance' }
      : part
  }
  return whole
}

/** What is wrong with linking an annotation at `time` to text spoken at
 *  `text`, in words; null when the link is plausible. */
export function alignmentProblem(time: { start: number; end: number }, text: TextTime): string | null {
  const where = text.level === 'word' ? 'the words it is linked to' : 'the utterance it is linked to'
  const seconds = (gap: number) => `${gap < 10 ? gap.toFixed(1) : gap.toFixed(0)} s`
  if (time.start > text.end + ALIGNMENT_SLACK) return `starts ${seconds(time.start - text.end)} after ${where} end${text.level === 'word' ? '' : 's'}`
  if (time.end < text.start - ALIGNMENT_SLACK) return `ends ${seconds(text.start - time.end)} before ${where} start${text.level === 'word' ? '' : 's'}`
  return null
}
