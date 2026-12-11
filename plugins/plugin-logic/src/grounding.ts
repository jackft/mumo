// Grounding: the rules that turn grounding acts into "who holds what, when"
// and "what is in common ground". Pure functions over minimal act shapes —
// no document, no UI — so every view in the app shares ONE implementation. pymumo/src/mumo/symbolic.py mirrors these rules and is
// held to them by a shared snapshot (pymumo/tests/data/grounding_edges.json).
//
// Nothing here is persisted: the document stores the acts; every reading is
// derived.

import type { GroundingActKind, GroundingPolicy, GroundingStance } from './vocabulary.js'

/** The least an act must say to be reasoned about. */
export interface GroundingActLike {
  stance: GroundingStance
  /** The stored act kind; null = an older, unkinded positive act. */
  act?: GroundingActKind | null
  /** When it happened; null = untimed (counts as "before everything"). */
  atSeconds: number | null
}

/** Where one participant stands on a proposition: holds it (known), rejects
 * it (challenged), is in trouble with it, or has no act yet (null). */
export type RatifierStatus = 'known' | 'challenged' | 'trouble'

/** One participant's status toward a proposition given only their acts up
 * to `atSeconds` (Infinity = end state). Their LATEST act decides; at the
 * same instant a rejection outranks trouble, which outranks holding it (a
 * participant who says "okay… wait, which seven?" is in trouble). Every act
 * carries its own time, so nothing here depends on where the proposition
 * itself is anchored. */
export function ratifierStatusAt(acts: readonly GroundingActLike[], atSeconds: number): RatifierStatus | null {
  const rank = { holds: 0, trouble: 1, disputes: 2 } as const
  let latest: GroundingActLike | null = null
  for (const act of acts) {
    if (act.atSeconds !== null && act.atSeconds > atSeconds) continue
    if (latest === null) { latest = act; continue }
    const t = act.atSeconds ?? -Infinity
    const lt = latest.atSeconds ?? -Infinity
    if (t > lt || (t === lt && rank[act.stance] >= rank[latest.stance])) latest = act
  }
  if (latest === null) return null
  return latest.stance === 'disputes' ? 'challenged' : latest.stance === 'trouble' ? 'trouble' : 'known'
}

/** none — nobody holds it; partial — held, short of the quorum; cg — in
 * common ground; trouble — someone has signalled trouble that is not yet
 * resolved (Traum: repair requested — ungrounded until repaired);
 * contested — some hold it, some reject it; dropped — everyone who took a
 * position now rejects it. */
export type CommonGroundState = 'none' | 'partial' | 'cg' | 'trouble' | 'contested' | 'dropped'

/** A participant's acts about one proposition. */
export interface RatifierLike { evidence: readonly GroundingActLike[] }

/** The proposition's common-ground state at a moment — the one rule every
 * badge, view and measure shares. */
export function commonGroundStateAt(ratifiers: readonly RatifierLike[], quorumRequired: number, atSeconds: number): CommonGroundState {
  let known = 0
  let disputed = false
  let trouble = false
  for (const ratifier of ratifiers) {
    const status = ratifierStatusAt(ratifier.evidence, atSeconds)
    if (status === 'known') known++
    else if (status === 'challenged') disputed = true
    else if (status === 'trouble') trouble = true
  }
  // Disagreement needs someone still holding it; when every stance is a
  // rejection the proposition has simply been abandoned.
  if (disputed) return known > 0 ? 'contested' : 'dropped'
  if (trouble) return 'trouble'
  if (known >= quorumRequired) return 'cg'
  return known > 0 ? 'partial' : 'none'
}

/** The concrete participant count a policy's quorum resolves to ('all' →
 * every document participant, floor 2). */
export function resolvedQuorum(policy: GroundingPolicy, participantCount: number): number {
  return policy.quorum === 'all' ? Math.max(2, participantCount) : policy.quorum
}

/** What the measures additionally need to know about an act. */
export interface MeasuredActLike extends GroundingActLike {
  participantLabel: string | null
  mode: 'said' | 'done' | 'untimed'
  /** Set when this is a replacing act seen from the ABANDONED proposition. */
  replacedBy?: { label: string }
}

/** How a proposition travelled into (or failed to reach) common ground. */
export interface GroundingMeasures {
  /** Participant label(s) of the earliest timed holds-act. */
  introducedBy: string[]
  introducedAt: number | null
  /** First moment the common-ground measure held. */
  groundedAt: number | null
  /** groundedAt − introducedAt. */
  latencySeconds: number | null
  /** How the act that completed the quorum was made. */
  uptakeMode: 'said' | 'done' | null
  /** First moment participants DISAGREED (one holds, another disputes), and
   *  when they agreed on it again. */
  disputedAt: number | null
  repairedAt: number | null
  /** First moment nobody held it any more (every stance a dispute). */
  droppedAt: number | null
  /** The proposition that superseded it, and when the first replacing act
   *  happened (a replacement repair). */
  replacedBy: string | null
  replacedAt: number | null
  /** Requests for repair: how many acts signalled trouble, when the first
   *  one did, and for how long in total some participant stood in trouble
   *  (from each such moment to the next act that ends it). */
  troubleCount: number
  troubleAt: number | null
  troubleSeconds: number
}

/** Who introduced the proposition and when, when it first reached common
 * ground (and by saying or doing), and whether a dispute stood along the
 * way. `acts` are all acts about it in time order (untimed first). State
 * only changes at act times, so probing those is exhaustive. */
export function groundingMeasures(acts: readonly MeasuredActLike[], ratifiers: readonly RatifierLike[], quorumRequired: number): GroundingMeasures {
  const timed = acts.filter((act): act is MeasuredActLike & { atSeconds: number } => act.atSeconds !== null)
  const introducing = introducingActs(acts, act => act.participantLabel !== null)
  const introducedAt = introducing[0]?.atSeconds ?? null
  const introducedBy = [...new Set(introducing.map(act => act.participantLabel!))].sort()
  let groundedAt: number | null = null
  let disputedAt: number | null = null
  let repairedAt: number | null = null
  let droppedAt: number | null = null
  for (const t of [...new Set(timed.map(act => act.atSeconds))]) {
    const state = commonGroundStateAt(ratifiers, quorumRequired, t)
    if (state === 'cg' && groundedAt === null) groundedAt = t
    if (state === 'contested' && disputedAt === null) disputedAt = t
    if ((state === 'cg' || state === 'partial') && disputedAt !== null && repairedAt === null) repairedAt = t
    if (state === 'dropped' && droppedAt === null) droppedAt = t
  }
  // Trouble is per participant: a dispute by someone else does not end it.
  const times = [...new Set(timed.map(act => act.atSeconds))].sort((left, right) => left - right)
  let troubleAt: number | null = null
  let troubleSeconds = 0
  times.forEach((t, index) => {
    if (!ratifiers.some(ratifier => ratifierStatusAt(ratifier.evidence, t) === 'trouble')) return
    troubleAt ??= t
    const next = times[index + 1]
    if (next !== undefined) troubleSeconds += next - t
  })
  // A replacement is dated by its first timed replacing act; an untimed
  // one still names what replaced it.
  const replacing = timed.find(act => act.replacedBy !== undefined) ?? acts.find(act => act.replacedBy !== undefined)
  const completing = groundedAt === null ? undefined
    : timed.filter(act => act.atSeconds === groundedAt && act.stance === 'holds').at(-1)
  return {
    introducedBy, introducedAt, groundedAt,
    latencySeconds: groundedAt !== null && introducedAt !== null ? groundedAt - introducedAt : null,
    uptakeMode: completing && completing.mode !== 'untimed' ? completing.mode : null,
    disputedAt, repairedAt, droppedAt,
    replacedBy: replacing?.replacedBy?.label ?? null,
    replacedAt: replacing?.atSeconds ?? null,
    troubleCount: acts.filter(act => act.stance === 'trouble').length,
    troubleAt, troubleSeconds,
  }
}

/** The acts that INTRODUCED a proposition: its explicit, attributed
 * `introduce` acts — the earliest timed ones, or all of them when none has a
 * time (coded as introducing, just not dated yet). When none is marked, as
 * in older documents, its earliest timed positive acts. Everyone else's
 * positive act is an acknowledgement. */
export function introducingActs<T extends GroundingActLike>(acts: readonly T[], attributed: (act: T) => boolean): T[] {
  const earliest = (candidates: T[]): T[] => {
    const timed = candidates.filter(act => act.atSeconds !== null)
    if (timed.length === 0) return []
    const first = Math.min(...timed.map(act => act.atSeconds!))
    return timed.filter(act => act.atSeconds === first)
  }
  const explicit = acts.filter(act => act.act === 'introduce' && attributed(act))
  if (explicit.length > 0) {
    const timed = earliest(explicit)
    return timed.length > 0 ? timed : explicit
  }
  return earliest(acts.filter(act => act.stance === 'holds' && attributed(act)))
}

/** Who PRESENTED (introduced) a proposition, by participant id. */
export function presenterIds(acts: readonly (GroundingActLike & { participantId: string | null })[]): Set<string> {
  return new Set(introducingActs(acts, act => act.participantId !== null).map(act => act.participantId!))
}

/** What classifying needs of an act: `act` is the STORED kind (null = an
 *  older, unkinded positive act). */
export interface ClassifiableActLike extends GroundingActLike {
  participantId: string | null
  /** Set when this is a replacing act seen from the ABANDONED proposition. */
  replacedBy?: unknown
}

/** What an act's place among the proposition's other acts makes of it. */
export interface ActClassification {
  /** The stored kind, or for an unkinded positive act the one its order
   *  gives it. A replacing act seen from the abandoned proposition reads
   *  'reject'. */
  act: GroundingActKind
  /** presents — a positive act by whoever introduced the proposition;
   *  accepts — anyone else's positive act, and any explicit acknowledgement
   *  (the presenter acknowledging the other's repair is not presenting
   *  again); disputes; trouble. */
  phase: 'presents' | 'accepts' | 'disputes' | 'trouble'
  /** The act is the participant working the proposition out: a presenting
   *  act on a derived proposition. */
  computed: boolean
}

/** THE rule for what each act of one proposition is — who presented, who
 * accepted, who worked it out. One result per act, in the order given.
 * Everything that shows or measures phases goes through here (pymumo's
 * `_classify` is its port). */
export function classifyGroundingActs(acts: readonly ClassifiableActLike[], derived: boolean): ActClassification[] {
  const storedKind = (act: ClassifiableActLike): GroundingActKind | null => act.replacedBy !== undefined ? null : act.act ?? null
  const introducerIds = presenterIds(acts.map(act => ({ stance: act.stance, atSeconds: act.atSeconds, participantId: act.participantId, act: storedKind(act) })))
  return acts.map(act => {
    const stored = storedKind(act)
    const result: ActClassification = {
      act: act.replacedBy !== undefined ? 'reject' : stored ?? 'acknowledge',
      phase: act.stance === 'disputes' ? 'disputes' : act.stance === 'trouble' ? 'trouble' : 'presents',
      computed: false,
    }
    if (act.stance !== 'holds') return result
    const introducer = introducerIds.size === 0 || introducerIds.has(act.participantId ?? '')
    if (!introducer || stored === 'acknowledge') result.phase = 'accepts'
    else if (derived && act.participantId !== null) result.computed = true
    if (stored === null && act.replacedBy === undefined) result.act = introducer ? 'introduce' : 'acknowledge'
    return result
  })
}

/** Whether a proposition of this epistemic status was worked out by a
 *  participant at all: an inference is; something observed (read off the
 *  world) or unclassified is not. Who derived it is then its presenter —
 *  never a stored flag. */
export function isDerivedStatus(status: string): boolean {
  return status === 'inferred'
}
