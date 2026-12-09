import { describe, expect, it } from 'vitest'
import { parseCell, parseExpr } from '../src/js-expr-parser.js'
import type { EvalEnv } from '../src/evaluator.js'

const env = (): EvalEnv => ({ entityIdByName: new Map(), propsById: new Map() })

describe('JS expression surface', () => {
  it('keeps strings literal and uses an explicit entity lookup', () => {
    const e: EvalEnv = { entityIdByName: new Map([['button7', 'ent-7']]), propsById: new Map() }
    expect(parseExpr('"button7"', e).term).toEqual({ kind: 'lit', value: 'button7' })
    expect(parseExpr('button7', e).term).toEqual({ kind: 'sym', name: 'button7' })
    const parsed = parseExpr('entity("button7")', e)
    expect(parsed.term).toEqual({ kind: 'ref', slot: 'button7' })
    expect(parsed.references).toEqual([{ slot: 'button7', entityId: 'ent-7' }])
  })

  it('reports the original source line after leading comments', () => {
    expect(parseCell('// context\nwhile (true) {}', env()).diagnostics[0]?.message).toContain('line 2')
  })

  it('supports record literals and reads without supporting record mutation', () => {
    expect(parseExpr('{7: false, eight: true}', env()).term).toEqual({
      kind: 'list',
      items: [
        { kind: 'list', items: [{ kind: 'lit', value: 7 }, { kind: 'lit', value: false }] },
        { kind: 'list', items: [{ kind: 'lit', value: 'eight' }, { kind: 'lit', value: true }] },
      ],
    })
    expect(parseExpr('broken[7]', env()).term).toMatchObject({
      kind: 'app', fn: { kind: 'sym', name: 'at' },
    })
    expect(parseCell('broken[7] = true', env()).diagnostics[0]?.message).toMatch(/mutation/)
  })

  it('rejects impure or multi-statement cells', () => {
    expect(parseCell('x += 1', env()).diagnostics).not.toHaveLength(0)
    expect(parseCell('const x = 1; x + 1', env()).diagnostics).not.toHaveLength(0)
    expect(parseCell('while (true) {}', env()).diagnostics).not.toHaveLength(0)
  })
})
