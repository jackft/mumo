// EvalEnv construction — the standard ways to build the environment terms
// evaluate against. Lives here (not in a plugin) because ANY consumer of the
// calculus needs it: the machines plugin, the app's notebook, a future
// plugin, a test. A plugin should never have to depend on another plugin
// just to evaluate a term.

import type { AnnotationStore, ID } from '@mumo/core'
import type { StateLane, StateSegment } from '@mumo/plugin-api'
import type { EvalEnv } from './evaluator.js'

/** The document's entities as the calculus's constant environment (§3.1/§5.4):
 *  every entity is nameable by `entityIdByName`, its `props` readable via
 *  `propsById` — renaming an entity in the manager re-resolves everywhere,
 *  no separate sync step. */
export function buildEvalEnv(store: AnnotationStore): EvalEnv {
  const entities = store.allEntities()
  const entityIdsByType = new Map<string, ID[]>()
  for (const e of entities) {
    const bucket = entityIdsByType.get(e.type) ?? entityIdsByType.set(e.type, []).get(e.type)!
    bucket.push(e.id)
  }
  return {
    entityIdByName: new Map(entities.map(e => [e.name, e.id])),
    propsById: new Map(entities.map(e => [e.id, e.props ?? {}])),
    entityIdsByType,
  }
}

/** The step-function lookup behind `state "machine.var"` (symbolic-state.md
 *  §5.4, evaluator.ts's `state` builtin): the value in force at `atSeconds`
 *  is the last segment whose `start` is `<= atSeconds`. Reads `segment.value`
 *  (the raw value lane producers attach) rather than `label` — `label` is
 *  already display-stringified (entity ids -> names, lists -> joined text),
 *  which would silently break `nth`/`last` over a real list. Falls back to
 *  `label` for a lane that never populated `value` (e.g. one built by hand),
 *  so this still does something sensible for display-only lanes instead of
 *  returning undefined. */
function segmentValueAt(segments: StateSegment[], atSeconds: number): unknown {
  let v: unknown = segments[0] ? (segments[0].value ?? segments[0].label) : undefined
  for (const s of segments) {
    if (s.start <= atSeconds) v = s.value ?? s.label
    else break
  }
  return v
}

/** Builds the `stateAt` an EvalEnv needs for time-indexed terms, from a
 *  document's actual computed lanes (the same `StateLane[]` the State panel
 *  and timeline already render) — not a hand-rolled history. */
export function stateAtFromLanes(lanes: StateLane[]): (laneId: string, atSeconds: number) => unknown {
  const byId = new Map(lanes.map(l => [l.id, l]))
  return (laneId, atSeconds) => {
    const lane = byId.get(laneId)
    return lane ? segmentValueAt(lane.segments, atSeconds) : undefined
  }
}

/** The env for evaluating a term "as of" one moment (a mention's anchor
 *  time, say) against a document's real machine state — `buildEvalEnv`'s
 *  entity environment plus `atSeconds`/`stateAt` wired to real lanes. The
 *  same base `env`, called at different `atSeconds`, is exactly how "the
 *  same expression denotes different things at different moments" (§5.4)
 *  works: evaluate the SAME term against different envAt results. */
export function envAt(env: EvalEnv, atSeconds: number, lanes: StateLane[]): EvalEnv {
  return { ...env, atSeconds, stateAt: stateAtFromLanes(lanes) }
}
