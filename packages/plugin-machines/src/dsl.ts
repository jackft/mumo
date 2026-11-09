// Bridges a DSL-sourced machine (@mumo/symbolic) into the same MachineRun
// shape the v0 table engine (engine.ts) produces, so the State panel and
// diagnostics strip render either kind identically. engine.ts stays
// untouched — this is a second, independent fold over the same event
// stream, for machines whose transitions need expressions (buffers,
// arithmetic, guards over computed values) a table of equality guards can't
// express.

import type { AnnotationStore, ID } from '@mumo/core'
import type { Diagnostic, EvalEnv, StateSegment } from '@mumo/plugin-api'
import { compileMachine, valuesEqual, type Value } from '@mumo/symbolic'
import type { MachineEvent, MachineRun } from './engine.js'
import { applyAssertionSet, type StateAssertion } from './assertions.js'

export interface DslMachineConfig {
  name: string
  /** @mumo/symbolic source: `let`/`init`/`on event(params) when guard => var := expr`. */
  source: string
  /** Variables shown as timeline lanes (default: every variable `source` declares). */
  lanes?: string[]
}

export function isDslMachine(m: unknown): m is DslMachineConfig {
  return typeof m === 'object' && m !== null && 'source' in m
}

/** The document's entities as the DSL's constant environment (§3.1/§5.4):
 *  every entity is nameable by `entityIdByName`, its `props` readable via
 *  `propsById` — renaming an entity in the manager re-resolves everywhere,
 *  no separate sync step. */
export function buildEvalEnv(store: AnnotationStore): EvalEnv {
  const entities = store.allEntities()
  return {
    entityIdByName: new Map(entities.map(e => [e.name, e.id])),
    propsById: new Map(entities.map(e => [e.id, e.props ?? {}])),
  }
}

/** Segment labels are for humans: an entity-id value (the DSL's internal
 *  representation, §3.1/§5.4) renders as the entity's name, same as every
 *  other entity-valued thing in the app — the mention chips, the picker,
 *  the event-arg rows. Recurses into lists so e.g. a code-of-buttons buffer
 *  shows button names, not a list of ids. */
function displayValue(v: unknown, idToName: Map<ID, string>): string {
  if (typeof v === 'string' && idToName.has(v as ID)) return idToName.get(v as ID)!
  if (Array.isArray(v)) return v.map(x => displayValue(x, idToName)).join(',')
  return String(v)
}

export function runDslMachine(
  config: DslMachineConfig, events: MachineEvent[], endTime: number, env: EvalEnv, assertions: StateAssertion[] = [],
): MachineRun {
  const compiled = compileMachine(config.source, env)
  if (Array.isArray(compiled)) {
    return { segments: new Map(), diagnostics: compiled.map(d => ({ ...d, message: `${config.name}: ${d.message}` })) }
  }
  const idToName = new Map(Array.from(env.entityIdByName, ([name, id]) => [id, name]))

  const diagnostics: Diagnostic[] = []
  let state: Record<string, unknown> = { ...compiled.initial }
  const trans = new Map<string, Array<{ t: number; value: unknown; causeAnnId?: ID }>>(
    compiled.vars.map(v => [v, [{ t: 0, value: state[v] }]]),
  )
  const recordTransitions = (at: number, prev: Record<string, unknown>, next: Record<string, unknown>, causeAnnId?: ID) => {
    for (const v of compiled.vars) {
      if (!valuesEqual(prev[v] as Value, next[v] as Value)) {
        trans.get(v)!.push({ t: at, value: next[v], ...(causeAnnId !== undefined ? { causeAnnId } : {}) })
      }
    }
  }

  const afterRules = compiled.afterRules ?? []
  let lastT = 0
  // Checked once per gap — from the last real event (or t=0) up to
  // `gapEndT`, the time of the NEXT real event, or `endTime` for the final
  // gap. First declared rule whose delay fits inside the gap AND whose
  // guard holds (against state as of the start of the gap) wins; firing
  // doesn't re-check for a second rule in the same gap — a real event or
  // the next gap is what re-arms the check. No wall clock: `lastT` and
  // `gapEndT` both come from the event list, so this stays deterministic.
  const checkAfter = (gapEndT: number) => {
    for (const rule of afterRules) {
      if (lastT + rule.delaySeconds > gapEndT) continue
      const result = rule.apply(state)
      diagnostics.push(...result.diagnostics.map(d => ({ ...d, atSeconds: lastT + rule.delaySeconds })))
      if (!result.fires) continue
      const firedAt = lastT + rule.delaySeconds
      recordTransitions(firedAt, state, result.state)
      state = result.state
      lastT = firedAt
      return
    }
  }

  // A state-assertion is a hard override, interleaved into the same
  // chronological sequence as real events (not a separate pass) — so a
  // later event's `step` genuinely continues from the asserted value, and
  // an `after` gap check correctly treats "an assertion happened" the same
  // as "a real event happened" for resetting the idle clock.
  type Item =
    | { t: number; annId: ID; kind: 'event'; ev: MachineEvent }
    | { t: number; annId: ID; kind: 'assert'; a: StateAssertion }
  const items: Item[] = [
    ...events.map((ev): Item => ({ t: ev.t, annId: ev.annId, kind: 'event', ev })),
    ...assertions.map((a): Item => ({ t: a.t, annId: a.annId, kind: 'assert', a })),
  ]
  const sorted = items.sort((x, y) => x.t - y.t || (x.annId < y.annId ? -1 : x.annId > y.annId ? 1 : 0))
  for (const item of sorted) {
    checkAfter(item.t)
    if (item.kind === 'assert') {
      const applied = applyAssertionSet(state, item.a.set, compiled.vars, config.name)
      diagnostics.push(...applied.diagnostics.map(d => ({ ...d, atSeconds: item.t, annId: item.annId })))
      recordTransitions(item.t, state, applied.state, item.annId)
      state = applied.state
      lastT = item.t
      continue
    }
    const ev = item.ev
    const result = compiled.step(state, ev)
    diagnostics.push(...result.diagnostics)
    recordTransitions(ev.t, state, result.state, ev.annId)
    state = result.state
    lastT = ev.t
  }
  checkAfter(endTime)

  const segments = new Map<string, StateSegment[]>()
  for (const v of compiled.vars) {
    const list = trans.get(v)!
    segments.set(v, list.map((x, i) => ({
      start: x.t,
      end: list[i + 1]?.t ?? endTime,
      label: displayValue(x.value, idToName),
      ...(x.causeAnnId !== undefined ? { causeAnnId: x.causeAnnId } : {}),
    })))
  }
  return { segments, diagnostics }
}
