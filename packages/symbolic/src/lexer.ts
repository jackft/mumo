// Tokenizer for the @mumo/symbolic surface syntax (docs/design/symbolic-state.md
// §4.2/§5.4): a small, pure expression language plus a line-oriented rule DSL.
//
// Newline is only a statement terminator at paren/bracket depth 0 — exactly
// like Python's implicit line joining — so multi-line expressions inside
// `( )` / `[ ]` need no escape, but top-level statements don't need a `;`.

export type TokKind =
  | 'num' | 'str' | 'ident' | 'kw'
  | 'lparen' | 'rparen' | 'lbracket' | 'rbracket' | 'comma' | 'dot'
  | 'lambda' | 'arrow' | 'assign' | 'semicolon' | 'newline' | 'op' | 'eof'

export interface Token {
  kind: TokKind
  text: string
  pos: number
  line: number
}

const KEYWORDS = new Set(['let', 'init', 'on', 'after', 'when', 'if', 'then', 'else', 'true', 'false'])

// Longest-match-first so e.g. '<=' isn't tokenized as '<' then '='.
const OPERATORS = [
  '=>', ':=', '==', '!=', '<=', '>=', '&&', '||', '++',
  '+', '-', '*', '/', '<', '>', '!', '\\', '=',
]

export function tokenize(source: string): Token[] {
  const toks: Token[] = []
  let i = 0, line = 1, depth = 0
  const n = source.length

  while (i < n) {
    const c = source[i]!

    if (c === '-' && source[i + 1] === '-') { // line comment
      while (i < n && source[i] !== '\n') i++
      continue
    }
    if (c === '\n') {
      if (depth === 0) toks.push({ kind: 'newline', text: '\n', pos: i, line })
      line++; i++
      continue
    }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue }

    if (c === '(' || c === '[') { depth++; toks.push({ kind: c === '(' ? 'lparen' : 'lbracket', text: c, pos: i, line }); i++; continue }
    if (c === ')' || c === ']') { depth = Math.max(0, depth - 1); toks.push({ kind: c === ')' ? 'rparen' : 'rbracket', text: c, pos: i, line }); i++; continue }
    if (c === ',') { toks.push({ kind: 'comma', text: c, pos: i, line }); i++; continue }
    if (c === ';') { toks.push({ kind: 'semicolon', text: c, pos: i, line }); i++; continue }
    if (c === 'λ') { toks.push({ kind: 'lambda', text: c, pos: i, line }); i++; continue }

    if (/[0-9]/.test(c)) {
      let j = i + 1
      while (j < n && /[0-9.]/.test(source[j]!)) j++
      toks.push({ kind: 'num', text: source.slice(i, j), pos: i, line })
      i = j
      continue
    }
    if (c === '"' || c === "'") {
      let j = i + 1
      while (j < n && source[j] !== c) j++
      toks.push({ kind: 'str', text: source.slice(i + 1, j), pos: i, line })
      i = j + 1
      continue
    }
    if (/[a-zA-Z_]/.test(c)) {
      let j = i + 1
      while (j < n && /[a-zA-Z0-9_]/.test(source[j]!)) j++
      const text = source.slice(i, j)
      toks.push({ kind: KEYWORDS.has(text) ? 'kw' : 'ident', text, pos: i, line })
      i = j
      continue
    }
    if (c === '.') { toks.push({ kind: 'dot', text: c, pos: i, line }); i++; continue }

    const op = OPERATORS.find(o => source.startsWith(o, i))
    if (op) {
      i += op.length
      if (op === '=>') toks.push({ kind: 'arrow', text: op, pos: i, line })
      else if (op === ':=') toks.push({ kind: 'assign', text: op, pos: i, line })
      else if (op === '\\') toks.push({ kind: 'lambda', text: op, pos: i, line })
      else toks.push({ kind: 'op', text: op, pos: i, line })
      continue
    }

    throw new Error(`symbolic: unexpected character '${c}' at line ${line}`)
  }
  toks.push({ kind: 'eof', text: '', pos: n, line })
  return toks
}
