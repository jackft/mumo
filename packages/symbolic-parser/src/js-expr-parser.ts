// Parses a single JS expression (Acorn → ESTree) into TermJSON — the
// surface syntax for authoring/editing an interpretation term (symbol-state.md
// §5.3/§5.4). This is deliberately separate from the lambda-calculus-flavored
// symbolic surface syntax. StateMachines deliberately use their own small,
// structured transition representation rather than another expression DSL.
//
// Allow-listed ESTree node kinds only (Acorn parses full JS; most of it has
// no meaning here — loops, general assignment, statements, block-bodied
// functions — so anything outside the list below is a diagnostic, not
// silently accepted). Bare identifiers are notebook names, builtins, or open
// vocabulary symbols. Document entities are referenced explicitly with
// `entity("name")`; strings always remain strings.

import * as acorn from 'acorn'
import type { Node as AcornNode } from 'acorn'
/** Structurally compatible with plugin-api's Diagnostic — defined locally so
 * the engine depends on core alone. */
export interface Diagnostic {
  severity: 'error' | 'warning' | 'info'
  message: string
  atSeconds?: number
  annId?: string
}
import type { EvalEnv } from './evaluator.js'
import type { TermJSON } from '@mumo/core'
import { T } from '@mumo/core'

export interface EntityReference {
  /** Human-readable, expression-local name stored in the term and relation type. */
  slot: string
  /** Resolved document record. Stored only in the relation target. */
  entityId: string
}

const ECMA_VERSION = 2022 as const

// JS spellings with no direct @mumo/symbolic-parser operator equivalent, or where
// JS's own loose-equality footgun shouldn't carry over — reject, point the
// author at the supported spelling instead of silently reinterpreting.
const BINARY_OP_MAP: Record<string, string> = {
  '===': '==', '!==': '!=',
  '<': '<', '>': '>', '<=': '<=', '>=': '>=',
  '+': '+', '-': '-', '*': '*', '/': '/',
}
const LOGICAL_OP_MAP: Record<string, string> = { '&&': '&&', '||': '||' }
const UNARY_OP_MAP: Record<string, string> = { '-': 'neg', '!': '!' }

class Compiler {
  diagnostics: Diagnostic[] = []
  references: EntityReference[] = []
  private scopes: Set<string>[] = []

  constructor(private env: EvalEnv) {}

  private error(node: AcornNode, message: string): TermJSON {
    const line = (node.loc?.start.line) ?? 1
    this.diagnostics.push({ severity: 'error', message: `symbolic: ${message} (line ${line})` })
    return T.lit(false)
  }

  private resolveName(name: string): TermJSON {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      if (this.scopes[i]!.has(name)) return T.vari(name)
    }
    return T.sym(name)
  }

  compile(node: acorn.Expression | acorn.Super | acorn.PrivateIdentifier): TermJSON {
    switch (node.type) {
      case 'Literal': return this.compileLiteral(node)
      case 'Identifier': return this.resolveName(node.name)
      case 'ArrayExpression': return this.compileArray(node)
      case 'ArrowFunctionExpression': return this.compileArrow(node)
      case 'ConditionalExpression':
        return T.app(T.sym('if'), this.compile(node.test), this.compile(node.consequent), this.compile(node.alternate))
      case 'BinaryExpression': return this.compileBinary(node)
      case 'LogicalExpression': return this.compileLogical(node)
      case 'UnaryExpression': return this.compileUnary(node)
      case 'MemberExpression': return this.compileMember(node)
      case 'CallExpression': return this.compileCall(node)
      case 'ObjectExpression': return this.compileObject(node)
      default:
        return this.error(node, `unsupported syntax '${node.type}'`)
    }
  }

  private compileLiteral(node: acorn.Literal): TermJSON {
    const v = node.value
    if (typeof v === 'string') return T.lit(v)
    if (typeof v === 'number' || typeof v === 'boolean') return T.lit(v)
    return this.error(node, `literal of this kind isn't supported here (only string/number/boolean)`)
  }

  private compileArray(node: acorn.ArrayExpression): TermJSON {
    const items = node.elements.map(el => {
      if (el === null) return this.error(node, 'array elements cannot be omitted (no holes)')
      if (el.type === 'SpreadElement') return this.error(el, 'spread is not supported in a list literal')
      return this.compile(el)
    })
    return T.list(...items)
  }

  private compileArrow(node: acorn.ArrowFunctionExpression): TermJSON {
    if (node.body.type === 'BlockStatement') {
      return this.error(node, 'an arrow function here must be a single expression, not a { ... } block')
    }
    const params: string[] = []
    for (const p of node.params) {
      if (p.type !== 'Identifier') { this.error(p, 'function parameters must be plain names (no destructuring/defaults)'); continue }
      params.push(p.name)
    }
    this.scopes.push(new Set(params))
    const body = this.compile(node.body)
    this.scopes.pop()
    return T.lam(params, body)
  }

  private compileBinary(node: acorn.BinaryExpression): TermJSON {
    const op = BINARY_OP_MAP[node.operator]
    if (!op) {
      const hint = node.operator === '==' ? ` — use '===' instead` : node.operator === '!=' ? ` — use '!==' instead` : ''
        return this.error(node, `operator '${node.operator}' isn't supported${hint}`)
    }
    if (node.left.type === 'PrivateIdentifier') return this.error(node, 'private identifiers are not supported')
    return T.app(T.sym(op), this.compile(node.left), this.compile(node.right))
  }

  private compileLogical(node: acorn.LogicalExpression): TermJSON {
    const op = LOGICAL_OP_MAP[node.operator]
    if (!op) return this.error(node, `operator '${node.operator}' isn't supported`)
    return T.app(T.sym(op), this.compile(node.left), this.compile(node.right))
  }

  private compileUnary(node: acorn.UnaryExpression): TermJSON {
    const op = UNARY_OP_MAP[node.operator]
    if (!op) return this.error(node, `unary '${node.operator}' isn't supported`)
    return T.app(T.sym(op), this.compile(node.argument))
  }

  private compileMember(node: acorn.MemberExpression): TermJSON {
    if (node.object.type === 'Super') return this.error(node, "'super' is not supported")
    // Computed access (`record[key]`) reads a record value; the object and
    // key are both ordinary pure expressions.
    if (node.computed) {
      if (node.property.type === 'PrivateIdentifier') return this.error(node, 'private identifiers are not supported')
      return T.app(T.sym('at'), this.compile(node.object), this.compile(node.property))
    }
    if (node.property.type !== 'Identifier') {
      return this.error(node, "use '.name' field access, not brackets")
    }
    return T.app(T.sym('field'), this.compile(node.object), T.lit(node.property.name))
  }

  /** A record literal (`{7: false, 8: true}`) compiles to a plain list of
   *  [key, value] pairs — no new TermJSON kind, just a convention `at`
   *  (evaluator.ts) understands. Allow-listed shapes only: plain
   *  `key: value` entries, no spread/shorthand/methods/computed keys. */
  private compileObject(node: acorn.ObjectExpression): TermJSON {
    const pairs = node.properties.map(prop => {
      if (prop.type === 'SpreadElement') return this.error(prop, 'spread is not supported in a record literal')
      if (prop.method || prop.kind !== 'init') return this.error(prop, 'only plain `key: value` entries are supported in a record literal')
      if (prop.shorthand) return this.error(prop, 'shorthand properties are not supported — write the value explicitly')
      if (prop.computed) return this.error(prop, 'computed keys are not supported in a record literal')
      const keyTerm = this.compileKey(prop.key)
      const valueTerm = this.compile(prop.value)
      return T.list(keyTerm, valueTerm)
    })
    return T.list(...pairs)
  }

  private compileKey(key: acorn.Expression | acorn.PrivateIdentifier): TermJSON {
    if (key.type === 'Identifier') return T.lit(key.name)
    if (key.type === 'Literal' && (typeof key.value === 'string' || typeof key.value === 'number')) return T.lit(key.value)
    return this.error(key, 'record keys must be a plain name, string, or number')
  }

  private compileCall(node: acorn.CallExpression): TermJSON {
    if (node.callee.type === 'Super') return this.error(node, "'super' is not supported")
    if (node.callee.type === 'Identifier' && (node.callee.name === 'entity' || node.callee.name === 'symbol')) {
      if (node.arguments.length !== 1 || node.arguments[0]?.type !== 'Literal' || typeof node.arguments[0].value !== 'string') {
        return this.error(node, `${node.callee.name}(...) expects one literal string`)
      }
      const name = node.arguments[0].value
      if (node.callee.name === 'symbol') return T.sym(name)
      const entityId = this.env.entityIdByName.get(name)
      if (entityId === undefined) return this.error(node, `no entity named '${name}'`)
      if (!this.references.some(ref => ref.slot === name && ref.entityId === entityId)) {
        this.references.push({ slot: name, entityId })
      }
      return T.ref(name)
    }
    const args = node.arguments.map(a => {
      if (a.type === 'SpreadElement') return this.error(a, 'spread is not supported in a call')
      return this.compile(a)
    })
    return T.app(this.compile(node.callee), ...args)
  }
}

export interface ParsedCell {
  /** Optional document-wide definition name. A cell is otherwise anonymous. */
  name: string | null
  /** Exactly one expression. Null only when parsing failed. */
  term: TermJSON | null
  /** Entity links to persist as `uses:<slot>` relations for this cell. */
  references: EntityReference[]
  diagnostics: Diagnostic[]
}

/** Parse one pure notebook expression, optionally named.
 *
 * Accepted forms:
 *   expression
 *   name = expression
 *   const name = expression
 *
 * Comments may occur anywhere Acorn accepts them. Multiple statements,
 * mutation, `let`, and `var` are deliberately rejected: cell ordering has no
 * execution meaning and every name has one document-wide definition. */
export function parseCell(source: string, env: EvalEnv): ParsedCell {
  const trimmed = source.trim()
  if (trimmed === '') {
    return { name: null, term: null, references: [], diagnostics: [{ severity: 'error', message: 'symbolic: empty expression' }] }
  }

  let program: acorn.Program
  try {
    program = acorn.parse(source, { ecmaVersion: ECMA_VERSION, sourceType: 'script', locations: true })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return { name: null, term: null, references: [], diagnostics: [{ severity: 'error', message: `symbolic: ${message}` }] }
  }
  if (program.body.length === 0) {
    return { name: null, term: null, references: [], diagnostics: [{ severity: 'error', message: 'symbolic: empty expression' }] }
  }

  const diagnostics: Diagnostic[] = []
  const topError = (node: AcornNode, message: string): void => {
    const line = node.loc?.start.line ?? 1
    diagnostics.push({ severity: 'error', message: `symbolic: ${message} (line ${line})` })
  }

  if (program.body.length !== 1) {
    for (const stmt of program.body.slice(1)) topError(stmt, 'a cell contains exactly one expression')
    return { name: null, term: null, references: [], diagnostics }
  }

  const stmt = program.body[0]!
  let name: string | null = null
  let expression: acorn.Expression | null = null

  if (stmt.type === 'VariableDeclaration') {
    if (stmt.kind !== 'const') topError(stmt, "named cells use 'const' (or 'name = expression'); mutation with let/var is not supported")
    if (stmt.declarations.length !== 1) topError(stmt, 'a cell defines at most one name')
    const decl = stmt.declarations[0]
    if (decl) {
      if (decl.id.type !== 'Identifier') topError(decl, 'a definition name must be a plain identifier')
      else name = decl.id.name
      if (!decl.init) topError(decl, 'a named cell needs an expression')
      else expression = decl.init
    }
  } else if (stmt.type === 'ExpressionStatement') {
    const expr = stmt.expression
    if (expr.type === 'AssignmentExpression') {
      if (expr.operator !== '=' || expr.left.type !== 'Identifier') {
        topError(expr, "only a pure top-level definition like 'name = expression' is supported; indexed and compound assignment are mutation")
      } else {
        name = expr.left.name
        expression = expr.right
      }
    } else {
      expression = expr
    }
  } else {
    topError(stmt, `unsupported statement '${stmt.type}' — a cell contains one pure expression`)
  }

  if (!expression || diagnostics.some(d => d.severity === 'error')) return { name, term: null, references: [], diagnostics }
  const compiler = new Compiler(env)
  const term = compiler.compile(expression)
  diagnostics.push(...compiler.diagnostics)
  return { name, term, references: compiler.references, diagnostics }
}

/** Parses `source` as a single JS expression and compiles it to TermJSON —
 *  same contract as the old lambda-calculus parseExpr (term + diagnostics,
 *  never throws). Acorn reports only the first syntax error it hits (unlike
 *  the hand-rolled parser this replaces, which collects several) — acceptable
 *  since the editor re-parses on every keystroke, so later errors surface as
 *  earlier ones are fixed. */
export function parseExpr(source: string, env: EvalEnv): { term: TermJSON; references: EntityReference[]; diagnostics: Diagnostic[] } {
  const trimmed = source.trim()
  if (trimmed === '') {
    return { term: T.lit(false), references: [], diagnostics: [{ severity: 'error', message: 'symbolic: empty expression' }] }
  }

  let node: acorn.Expression
  try {
    node = acorn.parseExpressionAt(trimmed, 0, { ecmaVersion: ECMA_VERSION, sourceType: 'script', locations: true })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return { term: T.lit(false), references: [], diagnostics: [{ severity: 'error', message: `symbolic: ${message}` }] }
  }

  // parseExpressionAt stops at the first complete expression and silently
  // ignores anything after it — check the whole source was consumed, with
  // one optional trailing ';' tolerated (a habit, not a statement here).
  let rest = trimmed.slice(node.end).trim()
  if (rest === ';') rest = ''
  if (rest !== '') {
    return {
      term: T.lit(false),
      references: [],
      diagnostics: [{ severity: 'error', message: `symbolic: unexpected trailing input '${rest}'` }],
    }
  }

  const compiler = new Compiler(env)
  const term = compiler.compile(node)
  return { term, references: compiler.references, diagnostics: compiler.diagnostics }
}
