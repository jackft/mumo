import { describe, expect, it } from 'vitest'
import { parseCell } from '../src/js-expr-parser.js'
import { buildExpressionGraph } from '../src/computation-graph.js'
import { evalCells } from '../src/notebook.js'
import type { Cell } from '../src/notebook.js'
import type { EvalEnv } from '../src/evaluator.js'

function env(entities: Record<string, string> = {}): EvalEnv {
  return { entityIdByName: new Map(Object.entries(entities)), propsById: new Map() }
}

function cell(id: string, source: string): Cell {
  const parsed = parseCell(source, env())
  expect(parsed.diagnostics).toEqual([])
  expect(parsed.term).not.toBeNull()
  return { id, name: parsed.name, term: parsed.term! }
}

describe('parseCell', () => {
  it('accepts one anonymous expression', () => {
    const parsed = parseCell('1 + 2 // a comment inside the cell', env())
    expect(parsed.diagnostics).toEqual([])
    expect(parsed.name).toBeNull()
    expect(parsed.term?.kind).toBe('app')
  })

  it('accepts Observable-style and const definitions', () => {
    expect(parseCell('answer = 40 + 2', env())).toMatchObject({ name: 'answer', diagnostics: [] })
    expect(parseCell('const answer = 40 + 2', env())).toMatchObject({ name: 'answer', diagnostics: [] })
  })

  it('rejects multiple expressions, mutable declarations, and indexed assignment', () => {
    expect(parseCell('const a = 1\nconst b = 2', env()).diagnostics).not.toHaveLength(0)
    expect(parseCell('let a = 1', env()).diagnostics).not.toHaveLength(0)
    expect(parseCell('broken[7] = true', env()).diagnostics[0]?.message).toMatch(/mutation/)
  })
})

describe('reactive notebook evaluation', () => {
  it('evaluates a forward reference by dependency, not position or time', () => {
    const use = cell('use', 'x + 1')
    const define = cell('define', 'x = 7')
    const resolution = evalCells([use, define], env())
    expect(resolution.byCellId.get('use')?.value).toBe(8)
    expect(resolution.dependenciesByCellId.get('use')).toEqual(['define'])
  })

  it('recomputes all dependents from the supplied cell snapshot', () => {
    const a = cell('a', 'x = 2')
    const b = cell('b', 'y = x + 1')
    const c = cell('c', 'y * 10')
    expect(evalCells([c, b, a], env()).byCellId.get('c')?.value).toBe(30)
    const changed = cell('a', 'x = 4')
    expect(evalCells([c, b, changed], env()).byCellId.get('c')?.value).toBe(50)
  })

  it('reports duplicate names instead of latest-definition-wins', () => {
    const resolution = evalCells([cell('a', 'x = 1'), cell('b', 'x = 2'), cell('c', 'x + 1')], env())
    expect(resolution.diagnostics.filter(d => d.code === 'duplicate-definition')).toHaveLength(2)
    expect(resolution.definitionByName.has('x')).toBe(false)
    expect(resolution.byCellId.get('c')?.error).toMatch(/ambiguous/)
  })

  it('reports cycles and blocks their dependents', () => {
    const resolution = evalCells([
      cell('a', 'a = b + 1'),
      cell('b', 'b = a + 1'),
      cell('c', 'a + 10'),
    ], env())
    expect(resolution.diagnostics.filter(d => d.code === 'cycle').map(d => d.cellId).sort()).toEqual(['a', 'b'])
    expect(resolution.byCellId.get('c')?.error).toMatch(/did not evaluate/)
  })

  it('keeps state(...) time-aware without making time an evaluation-order rule', () => {
    const e: EvalEnv = {
      ...env(),
      stateAt: (_lane, at) => at >= 10,
    }
    const before = cell('before', 'state("lane")')
    const after = cell('after', 'state("lane")')
    const ungrounded = cell('ungrounded', 'state("lane")')
    const resolution = evalCells([after, ungrounded, before], e, new Map([
      ['before', { atSeconds: 5 }],
      ['after', { atSeconds: 15 }],
    ]))
    expect(resolution.byCellId.get('before')?.value).toBe(false)
    expect(resolution.byCellId.get('after')?.value).toBe(true)
    expect(resolution.byCellId.get('ungrounded')?.error).toMatch(/no time context/)
  })
})

describe('expression graph', () => {
  it('expands one cell into operation nodes and connects upstream definitions', () => {
    const partial = cell('partial', 'partialCode = [7, 4, 2]')
    const final = cell('final', 'finalCode = concat(partialCode, [3 + 1])')
    const resolution = evalCells([final, partial], env())
    const graph = buildExpressionGraph([partial, final], resolution)

    const finalOps = graph.nodes.filter(node => node.cellId === 'final' && node.kind === 'operation')
    expect(finalOps.map(node => node.label)).toEqual(expect.arrayContaining(['concat', 'list', '+']))
    expect(graph.edges.some(edge => edge.source === 'cell:partial' && edge.name === 'partialCode')).toBe(true)
  })
})
