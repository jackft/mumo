// A small embedded CodeMirror editor for authoring/editing a calculus term
// in place of the single-line `contentEditable` span — multi-line, with
// real JS syntax highlighting. The surface syntax IS JavaScript
// (js-expr-parser.ts, @mumo/symbolic) now, so @codemirror/lang-javascript's
// own grammar covers highlighting/bracket-matching/indentation directly —
// no host callback needed here, unlike the calculus's own custom grammar
// this replaced (the editor package stays just as host-agnostic, it simply
// no longer needs calculus-specific help to highlight its own syntax).

import { EditorState } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { bracketMatching, syntaxHighlighting, HighlightStyle } from '@codemirror/language'
import { javascript } from '@codemirror/lang-javascript'
import { tags } from '@lezer/highlight'

const highlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.bool, tags.null], class: 'cm-calc-keyword' },
  { tag: [tags.variableName, tags.propertyName], class: 'cm-calc-variable' },
  { tag: tags.number, class: 'cm-calc-number' },
  { tag: [tags.string, tags.special(tags.string)], class: 'cm-calc-string' },
  { tag: [tags.operator, tags.arithmeticOperator, tags.logicOperator, tags.compareOperator, tags.definitionOperator], class: 'cm-calc-operator' },
  { tag: [tags.bracket, tags.squareBracket, tags.paren], class: 'cm-calc-bracket' },
  { tag: [tags.punctuation, tags.separator], class: 'cm-calc-punctuation' },
])

export interface CalculusEditorOptions {
  parent: HTMLElement
  doc: string
  /** Ctrl/Cmd-Enter — multi-line means plain Enter has to mean "newline",
   *  not "commit", unlike the old single-line box. */
  onCommit: () => void
  onCancel: () => void
  onBlur: () => void
}

export function createCalculusEditorView(opts: CalculusEditorOptions): EditorView {
  const extensions: Extension[] = [
    history(),
    keymap.of([
      { key: 'Mod-Enter', run: () => { opts.onCommit(); return true } },
      { key: 'Escape', run: () => { opts.onCancel(); return true } },
      ...defaultKeymap,
      ...historyKeymap,
    ]),
    javascript(),
    syntaxHighlighting(highlightStyle),
    bracketMatching(),
    EditorView.lineWrapping,
    EditorView.theme({
      '&': { fontFamily: 'var(--font-logic, "CMU Typewriter Text", ui-monospace, monospace)', fontSize: '10.5px' },
      '&.cm-focused': { outline: 'none' },
      '.cm-content': { padding: '2px 4px', minWidth: '40px' },
      '.cm-scroller': { overflow: 'visible', fontFamily: 'inherit' },
      '.cm-line': { padding: '0' },
    }),
    EditorView.domEventHandlers({
      blur: () => { opts.onBlur(); return false },
      keydown: (e) => { e.stopPropagation(); return false },
    }),
  ]

  const state = EditorState.create({ doc: opts.doc, extensions })
  return new EditorView({ state, parent: opts.parent })
}

/** Select the entire document — the "select-all on entering edit mode"
 *  behavior the old contentEditable box had, re-typing replaces everything. */
export function selectAll(view: EditorView): void {
  view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } })
}
