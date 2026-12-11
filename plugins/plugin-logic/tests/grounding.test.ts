import { describe, expect, it } from 'vitest'
import { classifyGroundingActs, commonGroundStateAt, groundingMeasures, presenterIds, ratifierStatusAt, resolvedQuorum, type MeasuredActLike } from '../src/index.js'

const act = (participantLabel: string, stance: 'holds' | 'disputes' | 'trouble', atSeconds: number | null, mode: MeasuredActLike['mode'] = 'said'): MeasuredActLike =>
  ({ participantLabel, stance, atSeconds, mode })
const byParticipant = (acts: MeasuredActLike[]) =>
  [...new Set(acts.map(a => a.participantLabel))].map(label => ({ evidence: acts.filter(a => a.participantLabel === label) }))

describe('grounding rules', () => {
  it('a participant\'s latest act decides; a tie favours the dispute; untimed counts as before everything', () => {
    expect(ratifierStatusAt([], 10)).toBeNull()
    expect(ratifierStatusAt([act('A', 'holds', 5)], 4)).toBeNull()
    expect(ratifierStatusAt([act('A', 'holds', 5), act('A', 'disputes', 8)], 9)).toBe('challenged')
    expect(ratifierStatusAt([act('A', 'disputes', 8), act('A', 'holds', 9)], 9)).toBe('known')
    expect(ratifierStatusAt([act('A', 'disputes', 8), act('A', 'holds', 8)], 9)).toBe('challenged')
    expect(ratifierStatusAt([act('A', 'holds', null)], -100)).toBe('known')
    expect(ratifierStatusAt([act('A', 'disputes', null), act('A', 'holds', 0)], 0)).toBe('known')
  })

  it('state: none → partial → cg, contested while someone still holds it, dropped when nobody does', () => {
    const acts = [act('A', 'holds', 1), act('B', 'holds', 3), act('B', 'disputes', 6), act('A', 'disputes', 9)]
    const ratifiers = byParticipant(acts)
    expect([0, 1, 3, 6, 9].map(t => commonGroundStateAt(ratifiers, 2, t))).toEqual(['none', 'partial', 'cg', 'contested', 'dropped'])
    expect(commonGroundStateAt(ratifiers, 3, 3)).toBe('partial')
  })

  it('signalling trouble leaves it ungrounded until that participant acknowledges it (Traum: request repair)', () => {
    const acts = [act('A', 'holds', 1), act('B', 'holds', 2), act('B', 'trouble', 4), act('B', 'holds', 6)]
    const ratifiers = byParticipant(acts)
    expect([2, 4, 6].map(t => commonGroundStateAt(ratifiers, 2, t))).toEqual(['cg', 'trouble', 'cg'])
    expect(groundingMeasures(acts, ratifiers, 2)).toMatchObject({ troubleCount: 1, troubleAt: 4, troubleSeconds: 2 })
    expect(ratifierStatusAt(acts.filter(a => a.participantLabel === 'B'), 4)).toBe('trouble')
    // same instant: "okay… wait, which seven?" is trouble; a rejection outranks it
    expect(ratifierStatusAt([act('B', 'holds', 4), act('B', 'trouble', 4)], 4)).toBe('trouble')
    expect(ratifierStatusAt([act('B', 'reject' as never, 4), act('B', 'trouble', 4)].map(a => ({ ...a, stance: a.stance === ('reject' as never) ? 'disputes' as const : a.stance })), 4)).toBe('challenged')
  })

  it('an explicit introduce act names the introducer, even if someone acknowledged earlier', () => {
    const acts = [
      { stance: 'holds' as const, act: 'acknowledge' as const, atSeconds: 1, participantId: 'b' },
      { stance: 'holds' as const, act: 'introduce' as const, atSeconds: 3, participantId: 'a' },
    ]
    expect([...presenterIds(acts)]).toEqual(['a'])
    expect([...presenterIds(acts.map(a => ({ ...a, act: null })))]).toEqual(['b'])   // unkinded: by order
  })

  it('quorum: a number is itself; "all" is every participant, never fewer than two', () => {
    expect(resolvedQuorum({ quorum: 2 }, 5)).toBe(2)
    expect(resolvedQuorum({ quorum: 'all' }, 3)).toBe(3)
    expect(resolvedQuorum({ quorum: 'all' }, 1)).toBe(2)
  })

  it('measures: introduction, latency, uptake mode, dispute and repair', () => {
    const acts = [act('A', 'holds', 10), act('B', 'holds', 14, 'done'), act('B', 'disputes', 20), act('B', 'holds', 26)]
    expect(groundingMeasures(acts, byParticipant(acts), 2)).toEqual({
      introducedBy: ['A'], introducedAt: 10, groundedAt: 14, latencySeconds: 4, uptakeMode: 'done',
      disputedAt: 20, repairedAt: 26, droppedAt: null, replacedBy: null, replacedAt: null, troubleCount: 0, troubleAt: null, troubleSeconds: 0,
    })
    const replaced = [act('A', 'holds', 1), { ...act('A', 'disputes', 7), replacedBy: { label: 'newer' } }]
    expect(groundingMeasures(replaced, byParticipant(replaced), 2)).toMatchObject({ groundedAt: null, droppedAt: 7, replacedBy: 'newer', replacedAt: 7 })
  })

  it('classifies acts: presenter, acceptors, who worked it out', () => {
    const acts = [
      { stance: 'holds' as const, act: 'introduce' as const, atSeconds: 1, participantId: 'a' },
      { stance: 'holds' as const, act: 'acknowledge' as const, atSeconds: 2, participantId: 'b' },
      { stance: 'trouble' as const, act: 'trouble' as const, atSeconds: 3, participantId: 'b' },
      // the presenter acknowledging the other's repair is not presenting again
      { stance: 'holds' as const, act: 'acknowledge' as const, atSeconds: 4, participantId: 'a' },
      { stance: 'disputes' as const, act: 'reject' as const, atSeconds: 5, participantId: 'b' },
    ]
    expect(classifyGroundingActs(acts, true)).toEqual([
      { act: 'introduce', phase: 'presents', computed: true },
      { act: 'acknowledge', phase: 'accepts', computed: false },
      { act: 'trouble', phase: 'trouble', computed: false },
      { act: 'acknowledge', phase: 'accepts', computed: false },
      { act: 'reject', phase: 'disputes', computed: false },
    ])
    expect(classifyGroundingActs(acts, false).some(result => result.computed)).toBe(false)
  })

  it('classifies unkinded acts by order, and an untimed act introduces nothing', () => {
    const unkinded = [
      { stance: 'holds' as const, act: null, atSeconds: null, participantId: 'c' },
      { stance: 'holds' as const, act: null, atSeconds: 1, participantId: 'a' },
      { stance: 'holds' as const, act: null, atSeconds: 2, participantId: 'b' },
      { stance: 'holds' as const, act: null, atSeconds: 3, participantId: null },
    ]
    expect(classifyGroundingActs(unkinded, true)).toEqual([
      { act: 'acknowledge', phase: 'accepts', computed: false },
      { act: 'introduce', phase: 'presents', computed: true },
      { act: 'acknowledge', phase: 'accepts', computed: false },
      { act: 'acknowledge', phase: 'accepts', computed: false },
    ])
    // a replacing act, seen from the proposition it abandons, is a rejection
    const abandoned = [{ stance: 'disputes' as const, act: 'introduce' as const, atSeconds: 4, participantId: 'a', replacedBy: { label: 'newer' } }]
    expect(classifyGroundingActs(abandoned, false)).toEqual([{ act: 'reject', phase: 'disputes', computed: false }])
  })

  it('a replacement is dated by its first timed replacing act; an untimed one still names it', () => {
    const untimedFirst = [
      { ...act('A', 'disputes', 0), atSeconds: null, mode: 'untimed' as const, replacedBy: { label: 'newer' } },
      { ...act('B', 'disputes', 7), replacedBy: { label: 'newer' } },
    ]
    expect(groundingMeasures(untimedFirst, byParticipant(untimedFirst), 2)).toMatchObject({ replacedBy: 'newer', replacedAt: 7 })
    expect(groundingMeasures(untimedFirst.slice(0, 1), byParticipant(untimedFirst.slice(0, 1)), 2)).toMatchObject({ replacedBy: 'newer', replacedAt: null })
  })
})
