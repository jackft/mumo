// state-assertion: an analyst manually pinning a machine variable to a value
// at a point in time — for a gap the coded events don't capture, or a
// disagreement with what the machine derives. A state-assertion is an
// ordinary annotation (type STATE_ASSERTION_TYPE, a time anchor) carrying
// `features.machine` (which machine it targets) and `features.set` (the
// var -> value overrides, same multi-variable idea as a TableRule's `set`
// block). It is a HARD override: once folded in, every subsequent event
// continues from the asserted value, exactly as if a collaborator had typed
// a correction mid-session — not a side-channel comparison that leaves
// derived state untouched.
//
// A value is either asserted directly (overwrite), or `{op:'insert', value}`
// to append to a list-valued variable without needing to know its current
// contents — the shape a `cg`/belief-set assertion naturally wants.

import type { AnchorJSON, AnnotationJSON, ID } from '@mumo/core'
import { STATE_ASSERTION_TYPE } from '@mumo/core'
import type { Diagnostic } from '@mumo/plugin-api'

export interface StateAssertion {
  t: number
  annId: ID
  set: Record<string, unknown>
}

function anchorTime(anchors: AnchorJSON[]): number | null {
  for (const a of anchors) if (a.type === 'time') return a.start
  return null
}

function isInsertOp(v: unknown): v is { op: 'insert'; value: unknown } {
  return typeof v === 'object' && v !== null && (v as { op?: unknown }).op === 'insert' && 'value' in v
}

/** state-assertion annotations targeting one machine, in document order
 *  (the fold sorts by (t, annId) itself, same as events). */
export function collectStateAssertions(anns: AnnotationJSON[], machineId: string): StateAssertion[] {
  const out: StateAssertion[] = []
  for (const ann of anns) {
    if (ann.type !== STATE_ASSERTION_TYPE) continue
    if (ann.features['machine'] !== machineId) continue
    const t = anchorTime(ann.anchors)
    if (t === null) continue
    const set = ann.features['set']
    if (typeof set !== 'object' || set === null) continue
    out.push({ t, annId: ann.id, set: set as Record<string, unknown> })
  }
  return out
}

/** Flags a state-assertion whose `features.machine` doesn't name any
 *  configured machine — the typo case `collectStateAssertions` silently
 *  can't catch on its own, since it only ever looks for assertions
 *  targeting one machine at a time. */
export function validateAssertionMachineIds(anns: AnnotationJSON[], knownMachineIds: Set<string>): Diagnostic[] {
  const diags: Diagnostic[] = []
  for (const ann of anns) {
    if (ann.type !== STATE_ASSERTION_TYPE) continue
    const m = ann.features['machine']
    if (typeof m === 'string' && knownMachineIds.has(m)) continue
    const t = anchorTime(ann.anchors)
    diags.push({
      severity: 'warning', annId: ann.id, ...(t !== null ? { atSeconds: t } : {}),
      message: `state-assertion references unknown machine '${String(m)}'`,
    })
  }
  return diags
}

/** Applies one assertion's `set` to `state`, honoring `{op:'insert'}` for
 *  list-valued variables and plain overwrite otherwise. Shared by both
 *  engines (engine.ts's Scalar-typed state, dsl.ts's Value-typed state) —
 *  generic in T so each gets back its own state shape with no cast at the
 *  call site. Unknown variables and a non-list insert target are
 *  diagnostics, not thrown errors — consistent with how an unmatched event
 *  or a bad assignment is handled everywhere else in both engines. */
export function applyAssertionSet<T extends Record<string, unknown>>(
  state: T, set: Record<string, unknown>, vars: string[], label: string,
): { state: T; diagnostics: Diagnostic[] } {
  const next: Record<string, unknown> = { ...state }
  const diagnostics: Diagnostic[] = []
  for (const [v, raw] of Object.entries(set)) {
    if (!vars.includes(v)) {
      diagnostics.push({ severity: 'error', message: `${label}: asserts unknown variable '${v}'` })
      continue
    }
    if (isInsertOp(raw)) {
      const current = next[v]
      if (!Array.isArray(current)) {
        diagnostics.push({ severity: 'warning', message: `${label}: insert into '${v}' failed — current value isn't a list` })
        continue
      }
      next[v] = [...current, raw.value]
    } else {
      next[v] = raw
    }
  }
  return { state: next as T, diagnostics }
}
