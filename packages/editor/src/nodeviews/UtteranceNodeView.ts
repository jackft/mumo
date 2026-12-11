/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument */
import type { Node } from 'prosemirror-model'
import type { EditorView, NodeView, ViewMutationRecord } from 'prosemirror-view'
import { TextSelection } from 'prosemirror-state'
import { formatTime, getCurrentDecimals, registerTimeView, unregisterTimeView } from '../format.js'
import { startTimeEdit } from '../time-edit.js'
import { startFieldEdit } from '../field-editor.js'
import { registerGlossView, unregisterGlossView, getGlossEntryFor, isGlossesVisible } from '../gloss.js'
import type { GlossEntry } from '../gloss.js'
import { registerUttTierView, unregisterUttTierView, isUttTiersVisible } from '../utt-tier.js'
import { registerProsodyView, unregisterProsodyView } from '../prosody.js'
import { ProsodyLayer } from './ProsodyLayer.js'
import type { GetIntonation, GetTokenTime } from './ProsodyLayer.js'
import { registerRepresentationView, unregisterRepresentationView } from '../representation.js'
import { RepresentationLayer } from './RepresentationLayer.js'
import type { ResolveMention, RenderEntityWidget, RenderTermPreview } from './RepresentationLayer.js'
import { TranscriptLinkLayer } from './TranscriptLinkLayer.js'
import type { ResolveTranscriptLinks } from './TranscriptLinkLayer.js'
import type { TokenStore } from '@mumo/core'

/** An entry in the menu for a selected span of text. */
export interface SelectionMenuEntry {
  id: string
  title: string
  /** Shown at the right of the entry: its keyboard shortcut. */
  detail?: string
  /** Run with the selected range (document positions). Nothing is written. */
  run(selection: { from: number; to: number; utteranceId: string | null }): void
}

/** An entry in the menu for text that is already marked (a textlet),
 *  offered on a right-click on it when no text is selected. A `header` is a
 *  caption, a `separator` a rule; anything else is something to click. */
export interface MarkMenuEntry {
  kind?: 'header' | 'separator'
  title: string
  /** Shown at the right of the entry: what clicking it does, or a shortcut. */
  detail?: string
  /** Shown greyed, with `hint` on hover saying what it needs. */
  disabled?: boolean
  hint?: string
  run?(): void
}
/** The entries for a right-click at this point, on text under these marks
 *  (innermost first). */
export type GetMarkMenuItems = (markIds: string[], at: { clientX: number; clientY: number }) => MarkMenuEntry[]

/** A menu entry's row: its title, and what is shown at its right. */
function menuRow(title: string, detail?: string): HTMLButtonElement {
  const button = document.createElement('button')
  button.className = 'utt-ctx-item'
  const label = document.createElement('span')
  label.textContent = title
  button.appendChild(label)
  if (detail) {
    button.classList.add('utt-ctx-row')
    const right = document.createElement('span')
    right.className = 'utt-ctx-detail'
    right.textContent = detail
    button.appendChild(right)
  }
  return button
}

// Module-level singleton so at most one context menu is open at a time.
let _activeContextMenu: HTMLElement | null = null
function _closeActiveContextMenu() {
  _activeContextMenu?.remove()
  _activeContextMenu = null
}

export class UtteranceNodeView implements NodeView {
  dom: HTMLElement
  contentDOM: HTMLElement
  private lineNumEl: HTMLSpanElement
  private lineNumRightEl: HTMLSpanElement
  startTimeEl: HTMLSpanElement
  endTimeEl: HTMLSpanElement
  private participantEl: HTMLSpanElement
  private tierEl: HTMLSpanElement
  private glossEl: HTMLElement
  view: EditorView
  node: Node
  getPos: () => number | undefined

  private onSeek: ((t: number) => void) | undefined
  private tokenStore: TokenStore | undefined
  private getTokenTime: GetTokenTime | undefined
  private getIntonation: GetIntonation | undefined
  private getAudioChannels: (() => Array<{ index: number; label: string }>) | undefined
  private getParticipantChannel: ((participant: string) => number | null) | undefined
  private resolveMention: ResolveMention | undefined
  private renderEntityWidget: RenderEntityWidget | undefined
  private getSelectionMenuItems: (() => SelectionMenuEntry[]) | undefined
  private renderTermPreview: RenderTermPreview | undefined
  private _prosody: ProsodyLayer | null = null
  private _representation: RepresentationLayer | null = null
  private _transcriptLinks: TranscriptLinkLayer | null = null
  private resolveTranscriptLinks: ResolveTranscriptLinks | undefined
  private getMarkMenuItems: GetMarkMenuItems | undefined

  _decimals: number
  _editingWhichTime: 'start' | 'end' | null = null
  private _participantEditing = false
  private _sepEl: HTMLSpanElement

  private _glossOnSave: ((text: string) => void) | null = null
  private _hasGlossAnnotation = false
  private _glossEditing = false
  private _glossOriginalText = ''

  constructor(
    node: Node,
    view: EditorView,
    getPos: () => number | undefined,
    onSeek?: ((t: number) => void),
    tokenStore?: TokenStore,
    getTokenTime?: GetTokenTime,
    getIntonation?: GetIntonation,
    getAudioChannels?: () => Array<{ index: number; label: string }>,
    getParticipantChannel?: (participant: string) => number | null,
    resolveMention?: ResolveMention,
    renderEntityWidget?: RenderEntityWidget,
    getSelectionMenuItems?: () => SelectionMenuEntry[],
    renderTermPreview?: RenderTermPreview,
    resolveTranscriptLinks?: ResolveTranscriptLinks,
    getMarkMenuItems?: GetMarkMenuItems,
  ) {
    this.node = node
    this.view = view
    this.getPos = getPos
    this.onSeek = onSeek
    this.tokenStore = tokenStore
    this.getTokenTime = getTokenTime
    this.getIntonation = getIntonation
    this.getAudioChannels = getAudioChannels
    this.getParticipantChannel = getParticipantChannel
    this.getSelectionMenuItems = getSelectionMenuItems
    this.resolveMention = resolveMention
    this.renderEntityWidget = renderEntityWidget
    this.renderTermPreview = renderTermPreview
    this.resolveTranscriptLinks = resolveTranscriptLinks
    this.getMarkMenuItems = getMarkMenuItems
    this._decimals = getCurrentDecimals()
    registerTimeView(this)

    this.dom = document.createElement('div')
    this.dom.className = 'utt-row'
    this.dom.setAttribute('data-id', node.attrs.id)
    ;(this.dom as unknown as { __nodeView: UtteranceNodeView }).__nodeView = this

    this.lineNumEl = document.createElement('span')
    this.lineNumEl.className = 'utt-linenum'
    this.lineNumEl.contentEditable = 'false'

    if (node.attrs.continuationOfId) this.dom.setAttribute('data-continuation', 'true')

    this.lineNumRightEl = document.createElement('span')
    this.lineNumRightEl.className = 'utt-linenum utt-linenum-right'
    this.lineNumRightEl.contentEditable = 'false'

    this.startTimeEl = document.createElement('span')
    this.startTimeEl.className = 'utt-time utt-time-start'
    this.startTimeEl.contentEditable = 'false'
    this.startTimeEl.textContent = formatTime(this._displayTime(node, 'start'))

    this.endTimeEl = document.createElement('span')
    this.endTimeEl.className = 'utt-time utt-time-end'
    this.endTimeEl.contentEditable = 'false'
    this.endTimeEl.textContent = formatTime(this._displayTime(node, 'end'))

    this.participantEl = document.createElement('span')
    this.participantEl.className = 'utt-participant'
    this.participantEl.contentEditable = 'false'
    this.participantEl.textContent = node.attrs.participant || '—'
    this.participantEl.title = 'Click to edit participant (Shift+Tab); ↑/↓ while editing moves to the next speaker'

    this._sepEl = document.createElement('span')
    this._sepEl.className = 'utt-participant-sep'
    this._sepEl.contentEditable = 'false'
    this._refreshSepEl(node.attrs.continuationOfId as string | null)
    this.participantEl.appendChild(this._sepEl)

    this.tierEl = document.createElement('span')
    this.tierEl.className = 'utt-tier'
    this.tierEl.contentEditable = 'false'
    this.tierEl.textContent = node.attrs.tier || ''
    this.tierEl.title = 'Click to edit utterance tier name'
    this.tierEl.style.display = isUttTiersVisible() ? '' : 'none'

    this.contentDOM = document.createElement('div')
    this.contentDOM.className = 'utt-content'

    this.glossEl = document.createElement('div')
    this.glossEl.className = 'utt-gloss'
    this.glossEl.contentEditable = 'false'
    this.glossEl.style.display = 'none'

    this.dom.appendChild(this.lineNumEl)
    this.dom.appendChild(this.startTimeEl)
    this.dom.appendChild(this.endTimeEl)
    this.dom.appendChild(this.tierEl)
    this.dom.appendChild(this.participantEl)
    this.dom.appendChild(this.contentDOM)
    this.dom.appendChild(this.lineNumRightEl)
    this.dom.appendChild(this.glossEl)

    registerGlossView(node.attrs.id as string, this)
    this.applyGloss(getGlossEntryFor(node.attrs.id as string))
    registerUttTierView(node.attrs.id as string, this)

    this.startTimeEl.addEventListener('click', () => {
      const t = this._displayTime(this.node, 'start')
      if (t !== null) this.onSeek?.(t)
      else this._startTimeEdit('start')
    })

    this.endTimeEl.addEventListener('click', () => {
      const t = this._displayTime(this.node, 'end')
      if (t !== null) this.onSeek?.(t)
      else this._startTimeEdit('end')
    })

    this.participantEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return
      e.stopPropagation()
      this.startEdit()
    })
    // While a speaker is being edited, ↑/↓ go on to the speaker of the row
    // above/below: what was typed is kept, and that one opens for editing.
    this.participantEl.addEventListener('keydown', (e) => {
      if (!this._participantEditing || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.altKey || e.ctrlKey || e.metaKey) return
      e.preventDefault()
      e.stopPropagation()
      const all = Array.from(this.view.dom.querySelectorAll<HTMLElement>('.utt-participant'))
      const next = all[all.indexOf(this.participantEl) + (e.key === 'ArrowUp' ? -1 : 1)]
      if (!next) return
      this.participantEl.blur()  // commits this one
      if (!next.isConnected) return
      const row = next.closest<HTMLElement>('.utt-row')
      const nodeView = (row as unknown as { __nodeView?: { startEdit(): void } } | null)?.__nodeView
      nodeView?.startEdit()
      next.scrollIntoView({ block: 'nearest' })
    })

    // Right-click's own mousedown default action collapses whatever text
    // selection is active (confirmed empirically — it is NOT preserved the
    // way a left-click outside a selection would be), which would otherwise
    // destroy the span a selection-menu entry needs before 'contextmenu'
    // (fired after mousedown+mouseup) even runs. Suppress that default.
    this.dom.addEventListener('mousedown', (e) => {
      if (e.button === 2) e.preventDefault()
    })

    this.dom.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      e.stopPropagation()
      this._showMoveMenu(e.clientX, e.clientY, e.target)
    })

    this.tierEl.addEventListener('mousedown', (e) => {
      e.stopPropagation()
      this._startTierEdit()
    })

    this.glossEl.addEventListener('mousedown', (e) => {
      e.stopPropagation()
      if (this._hasGlossAnnotation) this._startGlossEdit()
    })

    this.glossEl.addEventListener('blur', () => { this._commitGlossEdit(); })

    this.glossEl.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        this._commitGlossEdit()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        this._cancelGlossEdit()
      }
    })

    this._syncProsody()
    registerProsodyView(this)

    this._representation = new RepresentationLayer(
      this.dom, this.contentDOM,
      this.resolveMention, this.renderEntityWidget,
      this.renderTermPreview,
    )
    if (this.resolveTranscriptLinks) this._transcriptLinks = new TranscriptLinkLayer(this.dom, this.contentDOM, this.resolveTranscriptLinks)
    registerRepresentationView(this)
    this._scheduleRepresentationDraw()
  }

  // Intonation contour (prosody layer)

  /** Host hook (see prosody.ts): redraw the contour when the underlying pitch data changed. */
  redrawProsody(): void {
    if (this._prosody) this._scheduleProsodyDraw()
  }

  /** Create/destroy the contour layer to match the node's `intonation` attr, then redraw. */
  private _syncProsody(): void {
    const on = this.node.attrs.intonation === true
    if (on && !this._prosody) {
      this._prosody = new ProsodyLayer(
        this.dom, this.contentDOM, this.view, this.getPos,
        () => this.node, this.tokenStore, this.getTokenTime, this.getIntonation,
        this.getParticipantChannel,
      )
    } else if (!on && this._prosody) {
      this._prosody.destroy()
      this._prosody = null
    }
    if (this._prosody) this._scheduleProsodyDraw()
  }

  private _prosodyRaf = 0
  private _scheduleProsodyDraw(): void {
    if (this._prosodyRaf) cancelAnimationFrame(this._prosodyRaf)
    this._prosodyRaf = requestAnimationFrame(() => {
      this._prosodyRaf = 0
      this._prosody?.draw()
    })
  }

  // Representational line (every entity mention with a grounded/conceptual
  // referent, and every interpretation term, attested in this utterance —
  // symbolic-state.md §5.3/§5.4/§5.5: both are calculus content anchored to
  // a span, one mechanism, not two). Visibility is a personal display
  // preference controlled by the transcript's single entity-mentions toggle;
  // it is deliberately not collaborative annotation data.

  /** Host hook (see representation.ts): redraw when mention/interpretation
   *  data changed out-of-band — a relation added/removed, an entity's props
   *  edited, an annotation added/removed — this node's own attrs didn't
   *  necessarily change, so `update()` alone wouldn't catch it. */
  redrawRepresentations(): void {
    if (this._representation) this._scheduleRepresentationDraw()
  }

  /** Host hook (see representation.ts): the global show/hide toggle. */
  setRepresentationVisible(visible: boolean): void {
    this._representation?.setRepresentationVisible(visible)
  }

  private _representationRaf = 0
  private _scheduleRepresentationDraw(): void {
    if (this._representationRaf) cancelAnimationFrame(this._representationRaf)
    this._representationRaf = requestAnimationFrame(() => {
      this._representationRaf = 0
      this._representation?.draw()
      this._transcriptLinks?.draw()  // after the mentions: it sits above them
    })
  }

  private _refreshSepEl(continuationOfId: string | null): void {
    if (continuationOfId) {
      this._sepEl.className = 'utt-participant-sep utt-continuation-mark'
      this._sepEl.textContent = '⤤'
    } else {
      this._sepEl.className = 'utt-participant-sep'
      this._sepEl.textContent = ':'
    }
  }

  // Gloss editing

  applyGloss(entry: GlossEntry): void {
    this._glossOnSave = entry.onSave
    if (this._glossEditing) return  // don't disrupt in-progress edit
    this._hasGlossAnnotation = entry.text !== null
    this.glossEl.textContent = entry.text ?? ''
    this._refreshGlossDisplay()
  }

  setGlossVisible(_v: boolean): void {
    this._refreshGlossDisplay()
  }

  setTierVisible(visible: boolean): void {
    this.tierEl.style.display = visible ? '' : 'none'
  }

  private _refreshGlossDisplay(): void {
    this.glossEl.style.display = (isGlossesVisible() && this._hasGlossAnnotation) ? '' : 'none'
  }

  private _startGlossEdit(): void {
    if (this._glossEditing) return
    this._glossEditing = true
    this._glossOriginalText = this.glossEl.textContent
    this.glossEl.contentEditable = 'true'
    this.view.dom.contentEditable = 'false'
    this.glossEl.focus()
  }

  private _commitGlossEdit(): void {
    if (!this._glossEditing) return
    this._glossEditing = false
    this.glossEl.contentEditable = 'false'
    this.view.dom.contentEditable = 'true'
    const newText = this.glossEl.textContent.trim()
    this.glossEl.textContent = newText
    this._glossOnSave?.(newText)
    this.view.focus()
  }

  private _cancelGlossEdit(): void {
    if (!this._glossEditing) return
    this._glossEditing = false
    this.glossEl.contentEditable = 'false'
    this.view.dom.contentEditable = 'true'
    this.glossEl.textContent = this._glossOriginalText
    this.view.focus()
  }

  // Tier editing (per-utterance)

  private _startTierEdit(): void {
    const original = this.node.attrs.tier as string
    startFieldEdit(this.tierEl, this.view,
      (text, returnFocus) => {
        const pos = this.getPos()
        if (pos !== undefined && text !== original) {
          let tr = this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, tier: text })
          if (returnFocus) tr = tr.setSelection(TextSelection.create(tr.doc, pos + 1))
          this.view.dispatch(tr)
        }
      },
      () => { this.tierEl.textContent = original || '' },
    )
  }

  // Participant editing

  startEdit(): void {
    if (this._participantEditing) return
    this._participantEditing = true
    const original = this.node.attrs.participant as string
    this._sepEl.remove()
    startFieldEdit(this.participantEl, this.view,
      (rawText, returnFocus) => {
        this._participantEditing = false
        const newParticipant = rawText === '—' ? '' : rawText
        this.participantEl.textContent = newParticipant || '—'
        this.participantEl.appendChild(this._sepEl)
        const pos = this.getPos()
        if (pos === undefined) return
        if (newParticipant !== original) {
          if (this.participantConflicts(newParticipant, pos)) {
            this.participantEl.textContent = original || '—'
            this.participantEl.appendChild(this._sepEl)
            this.participantEl.classList.add('utt-participant--conflict')
            setTimeout(() => { this.participantEl.classList.remove('utt-participant--conflict') }, 700)
            return
          }
          const currentTier = (this.node.attrs.tier as string | null) ?? ''
          const tierIsAuto = currentTier === '' || currentTier === 'utterance'
          const newTier = tierIsAuto ? 'utterance' : currentTier
          let tr = this.view.state.tr
            .setNodeMarkup(pos, undefined, { ...this.node.attrs, participant: newParticipant, tier: newTier })
            .setMeta('participantChange', { uttId: this.node.attrs.id as string, participant: newParticipant, originalParticipant: original, tier: newTier })
          if (returnFocus) tr = tr.setSelection(TextSelection.create(tr.doc, pos + 1))
          this.view.dispatch(tr)
        } else if (returnFocus) {
          // No change — just place cursor at start of utterance content
          const tr = this.view.state.tr.setSelection(TextSelection.create(this.view.state.doc, pos + 1))
          this.view.dispatch(tr)
        }
      },
      () => {
        this._participantEditing = false
        this.participantEl.textContent = original || '—'
        this.participantEl.appendChild(this._sepEl)
      },
    )
    // Select all for easy replacement
    const range = document.createRange()
    range.selectNodeContents(this.participantEl)
    const sel = window.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(range)
  }

  private participantConflicts(newParticipant: string, selfPos: number): boolean {
    if (!newParticipant) return false
    const s1: number | null = this.node.attrs.startTimeSeconds
    if (s1 === null) return false
    const e1: number = this.node.attrs.endTimeSeconds ?? s1 + 1

    let conflict = false
    this.view.state.doc.forEach((node, offset) => {
      if (conflict || offset === selfPos) return
      if (node.type.name !== 'utterance') return
      if (node.attrs.participant !== newParticipant) return
      const s2: number | null = node.attrs.startTimeSeconds
      if (s2 === null) return
      const e2: number = node.attrs.endTimeSeconds ?? s2 + 1
      if (s1 < e2 && e1 > s2) conflict = true
    })
    return conflict
  }

  // Move-to-tier context menu

  /** Whether a mark in this utterance covers exactly the text from `from`
   *  to `to` (document positions). */
  private _markCovers(markId: string, from: number, to: number): boolean {
    const pos = this.getPos()
    if (pos === undefined) return false
    const covered: number[] = []
    this.node.forEach((child, offset) => {
      if (child.marks.some(mark => mark.type.name === 'annotation' && mark.attrs['id'] === markId)) covered.push(pos + 1 + offset, pos + 1 + offset + child.nodeSize)
    })
    return covered.length > 0 && covered[0] === from && covered[covered.length - 1] === to
  }

  private _showMoveMenu(x: number, y: number, target: EventTarget | null = null): void {
    _closeActiveContextMenu()

    const currentParticipant = this.node.attrs.participant as string | null

    // Collect unique participants from the document, preserving document order.
    const seen = new Set<string>()
    const others: string[] = []
    this.view.state.doc.forEach(n => {
      if (n.type.name !== 'utterance') return
      const p = n.attrs.participant as string | null
      if (p && p !== currentParticipant && !seen.has(p)) {
        seen.add(p)
        others.push(p)
      }
    })

    const menu = document.createElement('div')
    menu.className = 'utt-ctx-menu'
    menu.style.cssText = `position:fixed;left:${x}px;top:${y}px;z-index:var(--z-context-menu)`

    // What the host offers for the text: on text that is already marked, what
    // is on that textlet and what can be done with it; with other text
    // selected, what can be made of the selection. A selection that is just
    // a textlet's own words (as it is right after making one) is that
    // textlet, not text to make another of.
    const markIds: string[] = []
    for (let el = target instanceof Element ? target : null; el && el !== this.contentDOM && this.contentDOM.contains(el); el = el.parentElement) {
      const markId = el instanceof HTMLElement && el.classList.contains('ann-span') ? el.dataset['annId'] : undefined
      if (markId && !markIds.includes(markId)) markIds.push(markId)
    }
    const selection = this.view.state.selection
    const selectedMarkId = selection.empty ? undefined : markIds.find(markId => this._markCovers(markId, selection.from, selection.to))
    const onTextlet = markIds.length > 0 && (selection.empty || selectedMarkId !== undefined)
    const selectionItems = selection.empty || onTextlet ? [] : (this.getSelectionMenuItems?.() ?? [])
    for (const item of selectionItems) {
      const button = menuRow(item.title, item.detail)
      button.addEventListener('mousedown', (e) => {
        e.preventDefault()
        _closeActiveContextMenu()
        const { from, to } = this.view.state.selection
        if (from !== to) item.run({ from, to, utteranceId: (this.node.attrs['id'] as string | undefined) ?? null })
      })
      menu.appendChild(button)
    }

    const markItems = onTextlet
      ? (this.getMarkMenuItems?.(selectedMarkId ? [selectedMarkId] : markIds, { clientX: x, clientY: y }) ?? [])
      : []
    for (const item of markItems) {
      if (item.kind === 'separator') {
        const separator = document.createElement('div')
        separator.className = 'utt-ctx-sep'
        menu.appendChild(separator)
        continue
      }
      if (item.kind === 'header') {
        const caption = document.createElement('div')
        caption.className = 'utt-ctx-header utt-ctx-quote'
        caption.textContent = item.title
        menu.appendChild(caption)
        continue
      }
      const button = menuRow(item.title, item.detail)
      if (item.hint) button.title = item.hint
      if (item.disabled || !item.run) button.disabled = true
      button.addEventListener('mousedown', (e) => {
        e.preventDefault()
        if (item.disabled || !item.run) return
        _closeActiveContextMenu()
        item.run()
      })
      menu.appendChild(button)
    }
    if (selectionItems.length > 0 || markItems.length > 0) {
      const separator = document.createElement('div')
      separator.className = 'utt-ctx-sep'
      menu.appendChild(separator)
    }

    const header = document.createElement('div')
    header.className = 'utt-ctx-header'
    header.textContent = 'Move to tier'
    menu.appendChild(header)

    if (others.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'utt-ctx-empty'
      empty.textContent = 'No other tiers'
      menu.appendChild(empty)
    } else {
      for (const p of others) {
        const btn = document.createElement('button')
        btn.className = 'utt-ctx-item'
        btn.textContent = p
        btn.addEventListener('mousedown', (e) => {
          e.preventDefault()
          _closeActiveContextMenu()
          this._moveToParticipant(p)
        })
        menu.appendChild(btn)
      }
    }

    const sep = document.createElement('div')
    sep.className = 'utt-ctx-sep'
    menu.appendChild(sep)

    const newBtn = document.createElement('button')
    newBtn.className = 'utt-ctx-item utt-ctx-new'
    newBtn.textContent = 'New tier…'
    newBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      _closeActiveContextMenu()
      this.startEdit()
    })
    menu.appendChild(newBtn)

    const sep2 = document.createElement('div')
    sep2.className = 'utt-ctx-sep'
    menu.appendChild(sep2)

    const intonOn = this.node.attrs.intonation === true
    const intonBtn = document.createElement('button')
    intonBtn.className = 'utt-ctx-item utt-ctx-check'
    intonBtn.innerHTML = `<span class="utt-ctx-box${intonOn ? ' on' : ''}"></span>Intonation`
    intonBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      _closeActiveContextMenu()
      this._setIntonation(!intonOn)
    })
    menu.appendChild(intonBtn)

    // Intonation channel picker, as a hover submenu (only when there's a choice of channels).
    const channels = this.getAudioChannels?.() ?? []
    if (channels.length > 1) {
      const override = this.node.attrs.intonationChannel as number | null  // null = use participant default

      const chItem = document.createElement('button')
      chItem.className = 'utt-ctx-item utt-ctx-submenu-parent'
      chItem.innerHTML = `Channel<span class="utt-ctx-arrow">›</span>`

      const submenu = document.createElement('div')
      submenu.className = 'utt-ctx-menu utt-ctx-submenu'
      submenu.style.cssText = 'position:fixed;z-index:calc(var(--z-context-menu) + 1);display:none'

      // Options: "Participant default" (clears the override) + one per channel.
      const participant = (this.node.attrs.participant as string | null) ?? ''
      const defCh = this.getParticipantChannel?.(participant) ?? null
      const defLabel = defCh != null
        ? (channels.find(c => c.index === defCh)?.label ?? `Ch ${defCh}`)
        : 'none set'
      const options: Array<{ value: number | null; label: string }> = [
        { value: null, label: `Participant default (${defLabel})` },
        ...channels.map(c => ({ value: c.index, label: c.label })),
      ]
      for (const { value, label } of options) {
        const chBtn = document.createElement('button')
        chBtn.className = 'utt-ctx-item utt-ctx-check'
        const checked = value === override
        chBtn.innerHTML = `<span class="utt-ctx-radio${checked ? ' on' : ''}"></span>${label}`
        chBtn.addEventListener('mousedown', (e) => {
          e.preventDefault()
          _closeActiveContextMenu()
          this._setIntonationChannel(value)
        })
        submenu.appendChild(chBtn)
      }

      let hideT = 0
      const showSub = () => {
        clearTimeout(hideT)
        const r = chItem.getBoundingClientRect()
        submenu.style.display = ''
        submenu.style.left = `${r.right - 2}px`
        submenu.style.top = `${r.top}px`
        requestAnimationFrame(() => {
          const sr = submenu.getBoundingClientRect()
          if (sr.right > window.innerWidth)  submenu.style.left = `${r.left - sr.width + 2}px`
          if (sr.bottom > window.innerHeight) submenu.style.top  = `${Math.max(0, window.innerHeight - sr.height)}px`
        })
      }
      const hideSub = () => { hideT = window.setTimeout(() => { submenu.style.display = 'none' }, 140) }
      chItem.addEventListener('mouseenter', showSub)
      chItem.addEventListener('mouseleave', hideSub)
      submenu.addEventListener('mouseenter', () => { clearTimeout(hideT) })
      submenu.addEventListener('mouseleave', hideSub)

      menu.appendChild(chItem)
      menu.appendChild(submenu)  // child of menu so the outside-click guard treats it as inside
    }

    document.body.appendChild(menu)
    _activeContextMenu = menu

    // Clamp to viewport after render
    requestAnimationFrame(() => {
      const rect = menu.getBoundingClientRect()
      if (rect.right > window.innerWidth)  menu.style.left = `${x - rect.width}px`
      if (rect.bottom > window.innerHeight) menu.style.top  = `${y - rect.height}px`
    })

    const onMousedown = (e: MouseEvent) => {
      if (!menu.contains(e.target as Element)) {
        _closeActiveContextMenu()
        document.removeEventListener('mousedown', onMousedown, true)
      }
    }
    document.addEventListener('mousedown', onMousedown, true)
  }

  private _setIntonation(on: boolean): void {
    const pos = this.getPos()
    if (pos === undefined) return
    this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, intonation: on }))
  }

  /** Pick the audio channel for this block's contour (null = participant default). Also turns it on. */
  private _setIntonationChannel(index: number | null): void {
    const pos = this.getPos()
    if (pos === undefined) return
    this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined,
      { ...this.node.attrs, intonation: true, intonationChannel: index }))
  }

  private _moveToParticipant(newParticipant: string): void {
    const pos = this.getPos()
    if (pos === undefined) return
    const original = this.node.attrs.participant as string

    if (this.participantConflicts(newParticipant, pos)) {
      this.participantEl.classList.add('utt-participant--conflict')
      setTimeout(() => { this.participantEl.classList.remove('utt-participant--conflict') }, 700)
      return
    }

    const currentTier = (this.node.attrs.tier as string | null) ?? ''
    const tierIsAuto = currentTier === '' || currentTier === 'utterance'
    const newTier = tierIsAuto ? 'utterance' : currentTier

    const tr = this.view.state.tr
      .setNodeMarkup(pos, undefined, { ...this.node.attrs, participant: newParticipant, tier: newTier })
      .setMeta('participantChange', { uttId: this.node.attrs.id as string, participant: newParticipant, originalParticipant: original, tier: newTier })
    this.view.dispatch(tr)
  }

  // PM NodeView interface

  stopEvent(event: Event): boolean {
    return (
      event.target === this.participantEl ||
      event.target === this._sepEl ||
      event.target === this.tierEl ||
      event.target === this.startTimeEl ||
      event.target === this.endTimeEl ||
      event.target === this.glossEl ||
      (this._transcriptLinks?.contains(event.target) ?? false)
    )
  }

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    if (this._prosody?.contains(mutation.target)) return true
    if (this._representation?.contains(mutation.target)) return true
    if (this._transcriptLinks?.contains(mutation.target) || this._transcriptLinks?.isOwnMutation(mutation)) return true
    // Defense-in-depth against external code toggling classes/attributes directly
    // on our wrapper DOM. ProseMirror's DOMObserver watches attributes and, unless
    // told otherwise, treats an attribute change on a nodeview wrapper as an edit,
    // redrawing the whole node and wiping a just-placed caret. The continuation
    // chain-hover plugin used to do exactly this on every mouseover, which made
    // continuation blocks unclickable in Electron (it has since been removed). Real
    // content edits happen inside contentDOM, never on the wrapper, so it's always
    // safe to ignore attribute mutations on this.dom.
    if (mutation.type === 'attributes' && mutation.target === this.dom) return true
    return (
      this._participantEditing ||
      this.tierEl.contentEditable === 'true' ||
      this._editingWhichTime !== null ||
      this._glossEditing
    )
  }

  refresh(decimals: number): void {
    this._decimals = decimals
    if (this._editingWhichTime !== 'start')
      this.startTimeEl.textContent = formatTime(this.node.attrs.startTimeSeconds, decimals)
    if (this._editingWhichTime !== 'end')
      this.endTimeEl.textContent   = formatTime(this.node.attrs.endTimeSeconds,   decimals)
  }

  destroy(): void {
    unregisterTimeView(this)
    unregisterGlossView(this.node.attrs.id as string, this)
    unregisterUttTierView(this.node.attrs.id as string, this)
    unregisterProsodyView(this)
    if (this._prosodyRaf) cancelAnimationFrame(this._prosodyRaf)
    this._prosody?.destroy()
    this._prosody = null
    unregisterRepresentationView(this)
    if (this._representationRaf) cancelAnimationFrame(this._representationRaf)
    this._representation?.destroy()
    this._representation = null
    this._transcriptLinks?.destroy()
    this._transcriptLinks = null
    if (_activeContextMenu) _closeActiveContextMenu()
  }

  update(node: Node): boolean {
    if (node.type !== this.node.type) return false
    const prevId = this.node.attrs.id as string
    this.node = node
    const newId = node.attrs.id as string
    if (newId !== prevId) {
      unregisterGlossView(prevId, this)
      registerGlossView(newId, this)
      unregisterUttTierView(prevId, this)
      registerUttTierView(newId, this)
    }
    if (this.participantEl.contentEditable !== 'true') {
      this.participantEl.textContent = node.attrs.participant || '—'
      this.participantEl.appendChild(this._sepEl)
    }
    this._refreshSepEl(node.attrs.continuationOfId as string | null)
    if (this.tierEl.contentEditable !== 'true') {
      this.tierEl.textContent = node.attrs.tier || ''
    }
    if (this._editingWhichTime !== 'start')
      this.startTimeEl.textContent = formatTime(this._displayTime(node, 'start'), this._decimals)
    if (this._editingWhichTime !== 'end')
      this.endTimeEl.textContent   = formatTime(this._displayTime(node, 'end'),   this._decimals)
    this.dom.setAttribute('data-id', node.attrs.id)
    if (node.attrs.continuationOfId) {
      this.dom.setAttribute('data-continuation', 'true')
    } else {
      this.dom.removeAttribute('data-continuation')
    }
    this._syncProsody()
    this._scheduleRepresentationDraw()
    return true
  }

  private _displayTime(node: Node, which: 'start' | 'end'): number | null {
    const headId = node.attrs.continuationOfId as string | null
    if (!headId) return which === 'start' ? (node.attrs.startTimeSeconds as number | null) : (node.attrs.endTimeSeconds as number | null)
    let result: number | null = null
    this.view.state.doc.forEach(block => {
      if (block.attrs.id === headId)
        result = which === 'start' ? block.attrs.startTimeSeconds : block.attrs.endTimeSeconds
    })
    return result
  }

  private _startTimeEdit(which: 'start' | 'end'): void {
    startTimeEdit(this, which)
  }
}
