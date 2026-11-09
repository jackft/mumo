// The v0 state engine: fold a time-ordered event stream through categorical
// table rules into per-variable step functions.
//
// Scope (deliberate): variables hold scalar values; rules are
// event-match + equality guards + assignments (literal or copied event arg).
// This covers BORIS-style coding and categorical task FSMs. Expression rules
// (buffers, sets, arithmetic) arrive with @mumo/symbolic behind the same
// RuleEvaluator seam — this engine is that seam's first implementation.

import type { ID } from '@mumo/core'
import type { Diagnostic, StateSegment } from '@mumo/plugin-api'
import { applyAssertionSet, type StateAssertion } from './assertions.js'

export type Scalar = string | number | boolean

/** An assignment source: a literal, or `{ arg: "<name>" }` to copy an event argument. */
export type AssignSource = Scalar | { arg: string }

export interface TableRule {
  /** The event (predicate) name this rule fires on. */
  on: string
  /** Equality guards over state variables; all must hold. */
  when?: Record<string, Scalar>
  /** Assignments applied together (read pre-state, like the DSL's parallel :=). */
  set: Record<string, AssignSource>
}

export interface MachineConfig {
  name: string
  /** Initial variable values; the variable set is exactly these keys. */
  init: Record<string, Scalar>
  rules: TableRule[]
  /** Variables shown as timeline lanes (default: all). */
  lanes?: string[]
}

export interface MachineEvent {
  name: string
  args: Record<string, unknown>
  t: number
  annId: ID
}

export interface MachineRun {
  /** Per-variable step segments, keyed by variable name. */
  segments: Map<string, StateSegment[]>
  diagnostics: Diagnostic[]
}

/** Deterministic fold: events (and state-assertions, if any) sorted by
 *  (t, annId); first matching rule fires. An assertion is a hard override —
 *  it sets state directly (no rule matching) and whatever runs after it in
 *  the sorted sequence continues from that new baseline, same as any other
 *  state change. */
export function runMachine(config: MachineConfig, events: MachineEvent[], endTime: number, assertions: StateAssertion[] = []): MachineRun {
  const diagnostics: Diagnostic[] = []
  const state: Record<string, Scalar> = { ...config.init }
  const vars = Object.keys(config.init)
  // transition list per var: [(t, value, causeAnnId)]
  const trans = new Map<string, Array<{ t: number; value: Scalar; causeAnnId?: ID }>>(
    vars.map(v => [v, [{ t: 0, value: state[v]! }]]),
  )

  type Item =
    | { t: number; annId: ID; kind: 'event'; ev: MachineEvent }
    | { t: number; annId: ID; kind: 'assert'; a: StateAssertion }
  const items: Item[] = [
    ...events.map((ev): Item => ({ t: ev.t, annId: ev.annId, kind: 'event', ev })),
    ...assertions.map((a): Item => ({ t: a.t, annId: a.annId, kind: 'assert', a })),
  ]
  const sorted = items.sort((x, y) => x.t - y.t || (x.annId < y.annId ? -1 : x.annId > y.annId ? 1 : 0))

  for (const item of sorted) {
    if (item.kind === 'assert') {
      const pre = { ...state }
      const applied = applyAssertionSet(state, item.a.set, vars, config.name)
      diagnostics.push(...applied.diagnostics.map(d => ({ ...d, atSeconds: item.t, annId: item.annId })))
      Object.assign(state, applied.state)
      for (const v of vars) if (state[v] !== pre[v]) trans.get(v)!.push({ t: item.t, value: state[v]!, causeAnnId: item.annId })
      continue
    }
    const ev = item.ev
    const rule = config.rules.find(r =>
      r.on === ev.name &&
      Object.entries(r.when ?? {}).every(([v, val]) => state[v] === val))
    if (!rule) continue
    const pre = { ...state }
    for (const [v, src] of Object.entries(rule.set)) {
      if (!(v in state)) {
        diagnostics.push({ severity: 'error', message: `${config.name}: rule on '${ev.name}' assigns unknown variable '${v}'`, atSeconds: ev.t, annId: ev.annId })
        continue
      }
      const value = typeof src === 'object' && src !== null ? ev.args[src.arg] : src
      if (value === undefined || value === null || typeof value === 'object') {
        diagnostics.push({ severity: 'warning', message: `${config.name}: event '${ev.name}' at ${ev.t.toFixed(2)}s has no usable value for '${v}'`, atSeconds: ev.t, annId: ev.annId })
        continue
      }
      state[v] = value as Scalar
      if (state[v] !== pre[v]) trans.get(v)!.push({ t: ev.t, value: state[v]!, causeAnnId: ev.annId })
    }
  }

  const segments = new Map<string, StateSegment[]>()
  for (const v of vars) {
    const list = trans.get(v)!
    segments.set(v, list.map((x, i) => ({
      start: x.t,
      end: list[i + 1]?.t ?? endTime,
      label: String(x.value),
      ...(x.causeAnnId !== undefined ? { causeAnnId: x.causeAnnId } : {}),
    })))
  }
  return { segments, diagnostics }
}
