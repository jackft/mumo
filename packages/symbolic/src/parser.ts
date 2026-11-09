// Parses @mumo/symbolic source into TermJSON expressions and a small
// top-level machine structure (docs/design/symbolic-state.md §4.2). Resolves
// identifiers at parse time against: enclosing lambda/event-arg bindings and
// declared state variables (-> `var`), `let` bindings (inlined by reuse of
// the already-resolved term), the document's entities (-> `ref`), and the
// built-in prelude (-> `sym`) — in that priority order. An unresolvable name
// is a diagnostic, not a thrown error, so a source file can report every
// problem it has instead of just the first.

import type { TermJSON } from '@mumo/core'
import type { Diagnostic, EvalEnv } from '@mumo/plugin-api'
import { T } from '@mumo/core'
import { tokenize, type Token, type TokKind } from './lexer.js'

export interface Assign { var: string; expr: TermJSON }
export interface OnRule { event: string; params: string[]; when?: TermJSON; assigns: Assign[] }
/** A delayed transition: fires once a real event's time plus `delaySeconds`
 *  is reached with no intervening event, if `when` (evaluated against state
 *  only — no event-arg scope) holds. The debounce/timeout half of a
 *  machine's behavior, the thing `on` alone can't express since `on` only
 *  ever reacts to an actual annotation. */
export interface AfterRule { delaySeconds: number; when?: TermJSON; assigns: Assign[] }
export interface MachineSource {
  /** State variable name -> initial-value expression (evaluated once, closed). */
  vars: Record<string, TermJSON>
  rules: OnRule[]
  after: AfterRule[]
}

const ATOM_START: TokKind[] = ['num', 'str', 'ident', 'lparen', 'lbracket']

class Parser {
  private toks: Token[]
  private pos = 0
  private lets = new Map<string, TermJSON>()
  private scopes: Set<string>[] = [new Set()] // [0] = state vars, mutated as `init` is parsed
  diagnostics: Diagnostic[] = []

  constructor(source: string, private env: EvalEnv) {
    this.toks = tokenize(source)
  }

  private peek(o = 0): Token { return this.toks[this.pos + o]! }
  private at(kind: TokKind, text?: string): boolean {
    const t = this.peek()
    return t.kind === kind && (text === undefined || t.text === text)
  }
  // Never advances past 'eof' — it's the sentinel every lookahead relies on.
  private advance(): Token { return this.at('eof') ? this.peek() : this.toks[this.pos++]! }
  private expect(kind: TokKind, text?: string): Token {
    if (!this.at(kind, text)) {
      this.error(`expected ${text ?? kind}, got '${this.peek().text || this.peek().kind}'`)
      return this.advance()
    }
    return this.advance()
  }
  private error(message: string): void {
    this.diagnostics.push({ severity: 'error', message: `symbolic: ${message} (line ${this.peek().line})` })
  }
  private skipNewlines(): void { while (this.at('newline')) this.advance() }

  private declareStateVar(name: string): void { this.scopes[0]!.add(name) }
  private pushScope(names: string[]): void { this.scopes.push(new Set(names)) }
  private popScope(): void { this.scopes.pop() }

  // Resolution order: enclosing binder (lambda param / event-arg / state var)
  // > `let` binding (inlined) > document entity (by name) > open vocabulary.
  // The last case never errors: an unrecognized name becomes `sym(name)`, a
  // prelude/predicate constant (built-in, or an undeclared proposition name
  // like `broken` — "undeclared predicates stay fully unconstrained" is the
  // same policy §4.2's validatePredicates already applies to events).
  private resolveIdent(name: string): TermJSON {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      if (this.scopes[i]!.has(name)) return T.vari(name)
    }
    const let_ = this.lets.get(name)
    if (let_) return let_
    const entityId = this.env.entityIdByName.get(name)
    if (entityId !== undefined) return T.ref(entityId)
    return T.sym(name)
  }

  // ── expressions (precedence climbing) ──────────────────────────────────

  parseExpr(): TermJSON { return this.parseOr() }

  private binL(next: () => TermJSON, ops: string[]): TermJSON {
    let left = next()
    while (this.at('op') && ops.includes(this.peek().text)) {
      const op = this.advance().text
      left = T.app(T.sym(op), left, next())
    }
    return left
  }

  private parseOr(): TermJSON { return this.binL(() => this.parseAnd(), ['||']) }
  private parseAnd(): TermJSON { return this.binL(() => this.parseEq(), ['&&']) }
  private parseEq(): TermJSON { return this.binL(() => this.parseRel(), ['==', '!=']) }
  private parseRel(): TermJSON { return this.binL(() => this.parseConcat(), ['<', '>', '<=', '>=']) }
  private parseConcat(): TermJSON { return this.binL(() => this.parseAdd(), ['++']) }
  private parseAdd(): TermJSON { return this.binL(() => this.parseMul(), ['+', '-']) }
  private parseMul(): TermJSON { return this.binL(() => this.parseUnary(), ['*', '/']) }

  private parseUnary(): TermJSON {
    if (this.at('op', '!')) { this.advance(); return T.app(T.sym('!'), this.parseUnary()) }
    if (this.at('op', '-')) { this.advance(); return T.app(T.sym('neg'), this.parseUnary()) }
    return this.parseApp()
  }

  private parseApp(): TermJSON {
    const fn = this.parsePostfix()
    const args: TermJSON[] = []
    while (ATOM_START.includes(this.peek().kind) || this.at('kw', 'true') || this.at('kw', 'false')) {
      args.push(this.parsePostfix())
    }
    return args.length > 0 ? T.app(fn, ...args) : fn
  }

  private parsePostfix(): TermJSON {
    let t = this.parsePrimary()
    while (this.at('dot')) {
      this.advance()
      const key = this.expect('ident').text
      t = T.app(T.sym('field'), t, T.lit(key))
    }
    return t
  }

  private parsePrimary(): TermJSON {
    const tok = this.peek()
    if (tok.kind === 'num') { this.advance(); return T.lit(Number(tok.text)) }
    if (tok.kind === 'str') { this.advance(); return T.lit(tok.text) }
    if (this.at('kw', 'true')) { this.advance(); return T.lit(true) }
    if (this.at('kw', 'false')) { this.advance(); return T.lit(false) }
    if (this.at('kw', 'if')) {
      this.advance()
      const cond = this.parseExpr()
      this.expect('kw', 'then')
      const then_ = this.parseExpr()
      this.expect('kw', 'else')
      const else_ = this.parseExpr()
      return T.app(T.sym('if'), cond, then_, else_)
    }
    if (tok.kind === 'lambda') {
      this.advance()
      const params: string[] = [this.expect('ident').text]
      while (this.at('comma') || this.peek().kind === 'ident') {
        if (this.at('comma')) this.advance()
        if (this.peek().kind !== 'ident') break
        params.push(this.advance().text)
      }
      this.expect('dot')
      this.pushScope(params)
      const body = this.parseExpr()
      this.popScope()
      return T.lam(params, body)
    }
    if (tok.kind === 'ident') { this.advance(); return this.resolveIdent(tok.text) }
    if (tok.kind === 'lparen') {
      this.advance()
      const e = this.parseExpr()
      this.expect('rparen')
      return e
    }
    if (tok.kind === 'lbracket') {
      this.advance()
      const items: TermJSON[] = []
      if (!this.at('rbracket')) {
        items.push(this.parseExpr())
        while (this.at('comma')) { this.advance(); items.push(this.parseExpr()) }
      }
      this.expect('rbracket')
      return T.list(...items)
    }
    this.error(`unexpected token '${tok.text || tok.kind}'`)
    this.advance()
    return T.lit(false)
  }

  // ── top-level machine source ────────────────────────────────────────────

  parseProgram(): MachineSource {
    const vars: Record<string, TermJSON> = {}
    const rules: OnRule[] = []
    const after: AfterRule[] = []
    this.skipNewlines()
    while (!this.at('eof')) {
      if (this.at('kw', 'let')) {
        this.advance()
        const name = this.expect('ident').text
        this.expect('op', '=')
        this.lets.set(name, this.parseExpr())
      } else if (this.at('kw', 'init')) {
        this.advance()
        const name = this.expect('ident').text
        this.expect('op', '=')
        vars[name] = this.parseExpr()
        this.declareStateVar(name)
      } else if (this.at('kw', 'on')) {
        rules.push(this.parseOnRule())
      } else if (this.at('kw', 'after')) {
        after.push(this.parseAfterRule())
      } else {
        this.error(`expected 'let', 'init', 'on', or 'after', got '${this.peek().text || this.peek().kind}'`)
        this.advance()
      }
      if (!this.at('eof') && !this.at('newline')) {
        this.error(`expected end of statement, got '${this.peek().text || this.peek().kind}'`)
      }
      this.skipNewlines()
    }
    return { vars, rules, after }
  }

  private parseOnRule(): OnRule {
    this.advance() // 'on'
    const event = this.expect('ident').text
    // Params are optional — `on clear => ...` needs no parens at all.
    const params: string[] = []
    if (this.at('lparen')) {
      this.advance()
      if (!this.at('rparen')) {
        params.push(this.expect('ident').text)
        while (this.at('comma')) { this.advance(); params.push(this.expect('ident').text) }
      }
      this.expect('rparen')
    }
    this.pushScope(params)
    const { when, assigns } = this.parseGuardedAssigns()
    this.popScope()
    return { event, params, ...(when ? { when } : {}), assigns }
  }

  private parseAfterRule(): AfterRule {
    this.advance() // 'after'
    const delaySeconds = Number(this.expect('num').text)
    const { when, assigns } = this.parseGuardedAssigns()
    return { delaySeconds, ...(when ? { when } : {}), assigns }
  }

  // Shared by `on` and `after`: an optional `when` guard, `=>`, then one or
  // more `;`-separated assignments. A rule body commonly doesn't fit on the
  // `=> `/`when` line — allow one wrap after `=>` and after each `;` without
  // ending the statement, the same way a line ending in a binary operator
  // would (just spelled explicitly, since newline-as-terminator is otherwise
  // unconditional at depth 0).
  private parseGuardedAssigns(): { when?: TermJSON; assigns: Assign[] } {
    let when: TermJSON | undefined
    if (this.at('kw', 'when')) { this.advance(); when = this.parseExpr() }
    this.expect('arrow')
    this.skipNewlines()
    const assigns: Assign[] = [this.parseAssign()]
    while (this.at('semicolon')) { this.advance(); this.skipNewlines(); assigns.push(this.parseAssign()) }
    return { ...(when ? { when } : {}), assigns }
  }

  private parseAssign(): Assign {
    const name = this.expect('ident').text
    this.expect('assign')
    return { var: name, expr: this.parseExpr() }
  }
}

export function parseExpr(source: string, env: EvalEnv): { term: TermJSON; diagnostics: Diagnostic[] } {
  // Leading blank lines would otherwise surface as a stray top-level newline
  // token before the first atom (newlines are statement terminators, but a
  // single expression has no statements to terminate).
  const p = new Parser(source.trimStart(), env)
  const term = p.parseExpr()
  return { term, diagnostics: p.diagnostics }
}

export function parseMachineSource(source: string, env: EvalEnv): { source: MachineSource; diagnostics: Diagnostic[] } {
  const p = new Parser(source, env)
  const src = p.parseProgram()
  return { source: src, diagnostics: p.diagnostics }
}
