// Compiles @mumo/symbolic source into a CompiledMachine (the RuleEvaluator
// seam, @mumo/plugin-api). Same fold semantics as plugin-machines' v0 table
// engine (first matching rule wins; unmatched events are a no-op) — this is
// the DSL-backed sibling for machines whose transitions need expressions
// (buffers, arithmetic, guards over computed values) rather than just
// categorical equality.

import type { ID } from '@mumo/core'
import type { CompiledMachine, Diagnostic, EvalEnv, RuleEvaluator } from '@mumo/plugin-api'
import { parseMachineSource } from './parser.js'
import { evalTerm, evalWithScope, SymbolicRuntimeError, type Scope, type Value } from './evaluator.js'

function resolveEventArgValue(raw: unknown, env: EvalEnv): Value {
  if (typeof raw === 'string') {
    const id = env.entityIdByName.get(raw)
    if (id !== undefined) return id
  }
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') return raw
  if (Array.isArray(raw)) return raw.map(v => resolveEventArgValue(v, env))
  throw new SymbolicRuntimeError(`unusable event argument value: ${JSON.stringify(raw)}`)
}

/** Applies one rule's assignments (read the pre-assignment scope in
 *  parallel, same as the v0 table engine's `TableRule.set`) against `vars`,
 *  collecting per-assignment errors as diagnostics rather than aborting. */
function applyAssigns(
  assigns: Array<{ var: string; expr: Parameters<typeof evalWithScope>[0] }>,
  vars: string[], scope: Scope, state: Record<string, unknown>, env: EvalEnv, label: string,
): { state: Record<string, unknown>; diagnostics: Diagnostic[] } {
  const next = { ...state }
  const diagnostics: Diagnostic[] = []
  for (const assign of assigns) {
    if (!vars.includes(assign.var)) {
      diagnostics.push({ severity: 'error', message: `${label}: assigns unknown variable '${assign.var}'` })
      continue
    }
    try {
      next[assign.var] = evalWithScope(assign.expr, env, scope)
    } catch (e) {
      diagnostics.push({ severity: 'warning', message: `${label}: '${assign.var}': ${(e as Error).message}` })
    }
  }
  return { state: next, diagnostics }
}

export function compileMachine(source: string, env: EvalEnv): CompiledMachine | Diagnostic[] {
  const { source: machineSource, diagnostics } = parseMachineSource(source, env)
  if (diagnostics.length > 0) return diagnostics

  const vars = Object.keys(machineSource.vars)
  const initial: Record<string, Value> = {}
  for (const v of vars) {
    try {
      initial[v] = evalTerm(machineSource.vars[v]!, env) as Value
    } catch (e) {
      return [{ severity: 'error', message: `symbolic: init '${v}': ${(e as Error).message}` }]
    }
  }

  return {
    vars,
    initial,
    step(state, event) {
      const stepDiags: Diagnostic[] = []
      const warn = (message: string) =>
        stepDiags.push({ severity: 'warning', atSeconds: event.t, annId: event.annId, message: `${event.name}: ${message}` })

      // First rule whose event+params structurally match AND whose guard
      // holds wins — a guard failure tries the NEXT candidate, it doesn't
      // stop the search (same meaning as a table engine's first-matching
      // row, where the "match" already includes the guard).
      for (const rule of machineSource.rules) {
        if (rule.event !== event.name || !rule.params.every(p => p in event.args)) continue

        const scope: Scope = new Map()
        for (const v of vars) scope.set(v, state[v] as Value)
        let bindFailed = false
        for (const p of rule.params) {
          try {
            scope.set(p, resolveEventArgValue(event.args[p], env))
          } catch (e) {
            warn((e as Error).message)
            bindFailed = true
          }
        }
        if (bindFailed) continue

        if (rule.when) {
          let guardOk: boolean
          try {
            guardOk = Boolean(evalWithScope(rule.when, env, scope))
          } catch (e) {
            warn(`guard error: ${(e as Error).message}`)
            continue
          }
          if (!guardOk) continue
        }

        const applied = applyAssigns(rule.assigns, vars, scope, state, env, event.name)
        stepDiags.push(...applied.diagnostics.map(d => ({ ...d, atSeconds: event.t, annId: event.annId })))
        return { state: applied.state, diagnostics: stepDiags }
      }
      return { state, diagnostics: stepDiags }
    },
    afterRules: machineSource.after.map(rule => ({
      delaySeconds: rule.delaySeconds,
      apply(state: Record<string, unknown>) {
        const label = `after ${rule.delaySeconds}s`
        const scope: Scope = new Map()
        for (const v of vars) scope.set(v, state[v] as Value)
        if (rule.when) {
          let guardOk: boolean
          try {
            guardOk = Boolean(evalWithScope(rule.when, env, scope))
          } catch (e) {
            return { fires: false, state, diagnostics: [{ severity: 'warning' as const, message: `${label}: guard error: ${(e as Error).message}` }] }
          }
          if (!guardOk) return { fires: false, state, diagnostics: [] }
        }
        const applied = applyAssigns(rule.assigns, vars, scope, state, env, label)
        return { fires: true, state: applied.state, diagnostics: applied.diagnostics }
      },
    })),
  }
}

export const symbolicEvaluator: RuleEvaluator = { compileMachine, evalTerm }

export type { ID }
