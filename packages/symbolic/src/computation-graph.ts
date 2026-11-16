import type { TermJSON } from './term.js'
import type { Cell, CellResolution } from './notebook.js'
import { isBuiltin } from './evaluator.js'

export type ExpressionNodeKind = 'cell' | 'operation' | 'input' | 'entity'

export interface ExpressionNode {
  id: string
  cellId: string
  kind: ExpressionNodeKind
  label: string
  /** Stable AST path within the cell; null for the cell output node. */
  path: string | null
}

export interface ExpressionEdge {
  id: string
  source: string
  target: string
  kind: 'data' | 'result'
  /** The document-wide name carried by a cross-cell edge. */
  name?: string
}

export interface ExpressionGraph {
  nodes: ExpressionNode[]
  edges: ExpressionEdge[]
}

function operationLabel(term: Extract<TermJSON, { kind: 'app' }>): string {
  return term.fn.kind === 'sym' ? term.fn.name : 'apply'
}

/**
 * Expand persisted cells into a derived, inspectable expression graph.
 * Operation IDs come from AST paths, so no per-operator records need to be
 * stored. This is intentionally a graph of authored structure, not an
 * execution trace: lazy branches and function bodies remain visible whether
 * or not a particular evaluation visits them.
 */
export function buildExpressionGraph(cells: Cell[], resolution: CellResolution): ExpressionGraph {
  const nodes: ExpressionNode[] = []
  const edges: ExpressionEdge[] = []
  const outputId = (cellId: string): string => `cell:${cellId}`
  const localId = (cellId: string, path: string): string => `term:${cellId}:${path}`

  for (const cell of cells) {
    nodes.push({
      id: outputId(cell.id), cellId: cell.id, kind: 'cell',
      label: cell.name ?? 'result', path: null,
    })
  }

  for (const cell of cells) {
    const addEdge = (source: string, target: string, kind: ExpressionEdge['kind'], name?: string): void => {
      edges.push({ id: `${source}->${target}:${kind}${name ? `:${name}` : ''}`, source, target, kind, ...(name ? { name } : {}) })
    }

    const walk = (term: TermJSON, path: string): string => {
      if (term.kind === 'sym') {
        const dependencyCellId = resolution.definitionByName.get(term.name)
        if (dependencyCellId) return outputId(dependencyCellId)
      }

      const id = localId(cell.id, path)
      const common = { id, cellId: cell.id, path }
      switch (term.kind) {
        case 'app': {
          nodes.push({ ...common, kind: 'operation', label: operationLabel(term) })
          if (!(term.fn.kind === 'sym' && (isBuiltin(term.fn.name) || !resolution.definitionByName.has(term.fn.name)))) {
            const fnId = walk(term.fn, `${path}.fn`)
            addEdge(fnId, id, 'data', term.fn.kind === 'sym' ? term.fn.name : undefined)
          }
          term.args.forEach((arg, index) => {
            const argId = walk(arg, `${path}.arg${index}`)
            const dependencyName = arg.kind === 'sym' && resolution.definitionByName.has(arg.name) ? arg.name : undefined
            addEdge(argId, id, 'data', dependencyName)
          })
          break
        }
        case 'list':
          nodes.push({ ...common, kind: 'operation', label: 'list' })
          term.items.forEach((item, index) => {
            addEdge(walk(item, `${path}.item${index}`), id, 'data')
          })
          break
        case 'lam':
          nodes.push({ ...common, kind: 'operation', label: `function (${term.params.join(', ')})` })
          addEdge(walk(term.body, `${path}.body`), id, 'data')
          break
        case 'ref':
          nodes.push({ ...common, kind: 'entity', label: `entity ${'slot' in term ? term.slot : term.entityId}` })
          break
        case 'lit':
          nodes.push({ ...common, kind: 'input', label: JSON.stringify(term.value) })
          break
        case 'var':
          nodes.push({ ...common, kind: 'input', label: term.name })
          break
        case 'sym':
          nodes.push({ ...common, kind: 'input', label: term.name })
          break
      }
      return id
    }

    const rootId = walk(cell.term, 'root')
    addEdge(rootId, outputId(cell.id), 'result')
  }

  return { nodes, edges }
}
