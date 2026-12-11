// A small reactive notebook. Each cell contains exactly one pure expression
// and may define one document-wide name. Evaluation follows the dependency
// DAG, never visual order or grounding time. Time remains metadata for
// provenance diagnostics supplied by the host.

import type { TermJSON } from '@mumo/core'
import { termFreeNames } from '@mumo/core'
import type { EvalEnv, Value } from './evaluator.js'
import { evalWithScope, isBuiltin } from './evaluator.js'

export interface Cell {
  id: string
  name: string | null
  term: TermJSON
}

/** Evaluation inputs are deliberately separate from the stored expression.
 * They describe the context in which the host is asking for a value, not the
 * meaning or provenance of the cell itself. */
export interface CellEvaluationContext {
  atSeconds?: number
  entityRefBySlot?: ReadonlyMap<string, string>
}

export type CellDiagnosticCode =
  | 'duplicate-definition'
  | 'reserved-definition'
  | 'ambiguous-dependency'
  | 'cycle'
  | 'dependency-failed'
  | 'evaluation-error'

export interface CellDiagnostic {
  severity: 'error' | 'warning'
  code: CellDiagnosticCode
  message: string
  cellId: string
  relatedCellIds?: string[]
}

export interface CellEvalResult {
  cellId: string
  name: string | null
  dependencies: string[]
  dependencyCellIds: string[]
  value?: Value
  error?: string
}

export interface CellResolution {
  byCellId: Map<string, CellEvalResult>
  definitionByName: Map<string, string>
  dependenciesByCellId: Map<string, string[]>
  diagnostics: CellDiagnostic[]
}

function stronglyConnectedComponents(nodes: string[], edges: Map<string, string[]>): string[][] {
  let index = 0
  const stack: string[] = []
  const onStack = new Set<string>()
  const indices = new Map<string, number>()
  const low = new Map<string, number>()
  const result: string[][] = []

  const visit = (v: string): void => {
    indices.set(v, index)
    low.set(v, index)
    index++
    stack.push(v)
    onStack.add(v)

    for (const w of edges.get(v) ?? []) {
      if (!indices.has(w)) {
        visit(w)
        low.set(v, Math.min(low.get(v)!, low.get(w)!))
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, indices.get(w)!))
      }
    }

    if (low.get(v) === indices.get(v)) {
      const component: string[] = []
      let w: string
      do {
        w = stack.pop()!
        onStack.delete(w)
        component.push(w)
      } while (w !== v)
      result.push(component)
    }
  }

  for (const node of nodes) if (!indices.has(node)) visit(node)
  return result
}

export function emptyCellResolution(): CellResolution {
  return {
    byCellId: new Map(),
    definitionByName: new Map(),
    dependenciesByCellId: new Map(),
    diagnostics: [],
  }
}

/** Evaluate all cells by dependency, independent of the input array order. */
export function evalCells(
  cells: Cell[],
  baseEnv: EvalEnv,
  contextByCellId: ReadonlyMap<string, CellEvaluationContext> = new Map(),
): CellResolution {
  const resolution = emptyCellResolution()
  const byId = new Map(cells.map(cell => [cell.id, cell]))
  const definitions = new Map<string, Cell[]>()
  const invalidCells = new Map<string, string>()

  for (const cell of cells) {
    if (!cell.name) continue
    const group = definitions.get(cell.name) ?? []
    group.push(cell)
    definitions.set(cell.name, group)
  }

  for (const [name, group] of definitions) {
    if (group.length > 1) {
      const ids = group.map(cell => cell.id)
      for (const cell of group) resolution.diagnostics.push({
        severity: 'error', code: 'duplicate-definition', cellId: cell.id,
        relatedCellIds: ids.filter(id => id !== cell.id),
        message: `'${name}' is defined by more than one cell`,
      })
      for (const cell of group) invalidCells.set(cell.id, `'${name}' has duplicate definitions`)
      continue
    }
    const cell = group[0]!
    if (isBuiltin(name)) {
      resolution.diagnostics.push({
        severity: 'error', code: 'reserved-definition', cellId: cell.id,
        message: `'${name}' is a built-in operation and cannot be redefined`,
      })
      invalidCells.set(cell.id, `'${name}' is reserved`)
      continue
    }
    resolution.definitionByName.set(name, cell.id)
  }

  for (const cell of cells) {
    const dependencyNames = [...termFreeNames(cell.term)]
      .filter(name => resolution.definitionByName.has(name))
      .sort()
    const dependencyIds = dependencyNames.map(name => resolution.definitionByName.get(name)!)
    resolution.dependenciesByCellId.set(cell.id, dependencyIds)
    resolution.byCellId.set(cell.id, {
      cellId: cell.id,
      name: cell.name,
      dependencies: dependencyNames,
      dependencyCellIds: dependencyIds,
    })
  }

  const cycleCells = new Set<string>()
  for (const component of stronglyConnectedComponents(cells.map(cell => cell.id), resolution.dependenciesByCellId)) {
    const selfCycle = component.length === 1 && (resolution.dependenciesByCellId.get(component[0]!) ?? []).includes(component[0]!)
    if (component.length < 2 && !selfCycle) continue
    for (const cellId of component) {
      cycleCells.add(cellId)
      resolution.byCellId.get(cellId)!.error = 'cyclic notebook dependency'
      resolution.diagnostics.push({
        severity: 'error', code: 'cycle', cellId,
        relatedCellIds: component.filter(id => id !== cellId),
        message: `cyclic notebook dependency involving ${component.map(id => byId.get(id)?.name ?? id).join(', ')}`,
      })
    }
  }

  const values = new Map<string, Value>()
  const done = new Set<string>()
  const evaluating = new Set<string>()

  const evaluate = (cellId: string): void => {
    if (done.has(cellId) || cycleCells.has(cellId)) return
    if (evaluating.has(cellId)) return
    evaluating.add(cellId)
    const cell = byId.get(cellId)!
    const result = resolution.byCellId.get(cellId)!

    const invalid = invalidCells.get(cellId)
    if (invalid) {
      result.error = invalid
      evaluating.delete(cellId)
      done.add(cellId)
      return
    }

    const ambiguousName = [...termFreeNames(cell.term)].find(name => (definitions.get(name)?.length ?? 0) > 1)
    if (ambiguousName) {
      const relatedCellIds = definitions.get(ambiguousName)!.map(definition => definition.id)
      result.error = `dependency '${ambiguousName}' is ambiguous`
      resolution.diagnostics.push({
        severity: 'error', code: 'ambiguous-dependency', cellId,
        relatedCellIds, message: result.error,
      })
      evaluating.delete(cellId)
      done.add(cellId)
      return
    }

    for (const dependencyId of result.dependencyCellIds) evaluate(dependencyId)
    const failed = result.dependencyCellIds.find(id => {
      const dependency = resolution.byCellId.get(id)
      return cycleCells.has(id) || dependency?.error !== undefined || !done.has(id)
    })

    if (failed) {
      const dependency = byId.get(failed)
      result.error = `dependency '${dependency?.name ?? failed}' did not evaluate`
      resolution.diagnostics.push({
        severity: 'error', code: 'dependency-failed', cellId,
        relatedCellIds: [failed], message: result.error,
      })
    } else {
      try {
        const context = contextByCellId.get(cell.id)
        const env: EvalEnv = {
          ...baseEnv,
          ...(context?.atSeconds === undefined ? {} : { atSeconds: context.atSeconds }),
          ...(context?.entityRefBySlot === undefined ? {} : { entityRefBySlot: context.entityRefBySlot }),
          resolveValue: name => values.get(name),
        }
        result.value = evalWithScope(cell.term, env, new Map())
        if (cell.name && resolution.definitionByName.get(cell.name) === cell.id) {
          values.set(cell.name, result.value)
        }
      } catch (error) {
        result.error = error instanceof Error ? error.message : String(error)
        resolution.diagnostics.push({
          severity: 'error', code: 'evaluation-error', cellId, message: result.error,
        })
      }
    }

    evaluating.delete(cellId)
    done.add(cellId)
  }

  for (const cell of cells) evaluate(cell.id)
  return resolution
}
