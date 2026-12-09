// Two surfaces, two audiences. renderStatePanel is the "State" INSPECTOR
// panel (tool panel) — managing/inspecting: a live var→value now-view plus a
// scrollable chronological transition log, seekable. renderStateMachineDisplay is
// the "Display" panel (media area, next to the video) — WATCHING: a
// machine's declarative view (e.g. the keypad carriage) beside its labeled
// schematic, which already shows the current state graphically — nothing
// else, no log; that stays in the tool panel. A machine with no declared
// view contributes nothing to the display panel.
// Framework-agnostic DOM per the InspectorPanel contract; interaction goes
// through the seek callback (PluginContext.time.seek).

import type { StateLane } from '@mumo/plugin-api'

/** Declarative per-machine display. 'table' (default) renders var→value rows;
 *  'keypad' renders a keypad carriage: a 3×3 digit grid plus entry boxes,
 *  styled after the real director/actor keypad task's device (push-button
 *  grid, LED entry strip) — round/buttonColor/panelColor/ledColor mirror
 *  that task's own per-session config, same field names, same defaults, and
 *  are uniform across all nine keys, exactly like the real device (it has no
 *  per-button color — confirmed against the actual PushButton/Keypad source). */
export type StateMachineView =
  | { kind: 'table' }
  | {
      kind: 'keypad'
      broken?: string[]
      pressVar?: string
      bufVar?: string
      boxCount?: number
      round?: boolean
      buttonColor?: string
      panelColor?: string
      ledColor?: string
    }

export interface StatePanelInput {
  lanes: StateLane[]
  atSeconds: number
  seek?: (t: number) => void
  /** Who caused each transition: event annotation id → participant. Lets the
   *  transition log show WHO did each event (the segment's causeAnnId keys
   *  into this). Omit for no actor column. */
  actorByAnnId?: Map<string, string>
  /** Event metadata lets one causal event own all of its variable changes. */
  eventByAnnId?: Map<string, { predicate: string; args: Record<string, unknown> }>
  entityNameById?: Map<string, string>
  /** Pin a variable to an observed value at the playhead (writes a state
   *  assertion). Makes the current-state values click-to-edit. */
  pin?: (machineId: string, variable: string, value: string | number | boolean, atSeconds: number) => void
  /** The actions each machine responds to (machineId → actions). With
   *  `record`, each becomes an input that stamps the event at the playhead. */
  actions?: Record<string, Array<{ predicate: string; args: Array<{ name: string; type: 'string' | 'number' | 'boolean' }> }>>
  record?: (machineId: string, predicate: string, values: Record<string, string | number | boolean>, atSeconds: number) => void
  /** Remove the annotation behind a log row (a pin, or an untiered event). */
  remove?: (annotationId: string) => void
  canRemove?: (annotationId: string) => boolean
}

// The record form outlives the per-tick re-render (it holds focus and
// half-typed values), so it reads the live playhead and callback from here.
const _recordLive = new WeakMap<Element, { atSeconds: number; record: NonNullable<StatePanelInput['record']> }>()

function buildRecordBox(doc: Document, actions: NonNullable<StatePanelInput['actions']>, signature: string): HTMLElement {
  const box = doc.createElement('div')
  box.className = 'machines-record'
  box.dataset['signature'] = signature
  const head = doc.createElement('h4'); head.className = 'machines-head'; head.textContent = 'record at playhead'
  box.append(head)
  for (const [machineId, machineActions] of Object.entries(actions)) {
    for (const action of machineActions) {
      const form = doc.createElement('form')
      form.className = 'machines-record-row'
      form.title = `${machineId}: record '${action.predicate}' at the playhead`
      const fields = action.args.map(arg => {
        const field = doc.createElement('input')
        field.placeholder = arg.name
        field.title = `${arg.name} (${arg.type})`
        field.addEventListener('keydown', keyEvent => keyEvent.stopPropagation())
        field.addEventListener('input', () => field.classList.remove('rejected'))
        return { arg, field }
      })
      const submit = doc.createElement('button')
      submit.type = 'submit'
      submit.textContent = `+ ${action.predicate}`
      form.append(submit, ...fields.map(entry => entry.field))
      form.addEventListener('submit', (submitEvent) => {
        submitEvent.preventDefault()
        const live = _recordLive.get(box)
        if (!live) return
        const values: Record<string, string | number | boolean> = {}
        let rejected = false
        for (const { arg, field } of fields) {
          const text = field.value.trim()
          const value = arg.type === 'number' ? (text === '' ? NaN : Number(text))
            : arg.type === 'boolean' ? (text === 'true' ? true : text === 'false' ? false : NaN)
            : text
          if (text === '' || (typeof value === 'number' && !Number.isFinite(value))) {
            field.classList.add('rejected'); rejected = true
          } else values[arg.name] = value
        }
        if (rejected) return
        live.record(machineId, action.predicate, values, live.atSeconds)
        for (const { field } of fields) field.value = ''
        fields[0]?.field.focus()
      })
      box.append(form)
    }
  }
  return box
}

// The open "pin a value" input. The panel re-renders every tick; while this
// input is on screen the render is skipped so typing isn't interrupted.
let _pinInput: HTMLInputElement | null = null

// Whether the "current state" section is collapsed — persists across the
// panel's per-tick re-renders (same module-singleton idiom as the keypad
// selection below). An analyst watching the transition log often doesn't
// want the now-view taking up half the panel.
let _nowHidden = false

/** m:ss.d display for log/now rows — raw seconds read as a stopwatch here,
 *  matching the Logic panel rather than engineering notation. */
function fmtTime(t: number): string {
  const m = Math.floor(t / 60)
  const s = t - m * 60
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`
}

/** The segment label covering time t in a step function (last transition ≤ t). */
export function labelAt(segments: Array<{ start: number; label: string }>, t: number): string {
  let label = segments[0]?.label ?? ''
  for (const s of segments) { if (s.start <= t) label = s.label; else break }
  return label
}

/** The raw value (not its label) covering time t. */
function segmentValue(lane: StateLane, t: number): unknown {
  let value: unknown = lane.segments[0]?.value
  for (const s of lane.segments) { if (s.start <= t) value = s.value ?? s.label; else break }
  return value
}

const machineOf = (laneId: string) => laneId.includes('.') ? laneId.slice(0, laneId.indexOf('.')) : laneId
const varOf     = (laneId: string) => laneId.includes('.') ? laneId.slice(laneId.indexOf('.') + 1) : laneId

export function renderStatePanel(el: HTMLElement, input: StatePanelInput): void {
  const { lanes, atSeconds, seek, actorByAnnId, eventByAnnId, entityNameById, pin, actions, record, remove, canRemove } = input
  const doc = el.ownerDocument
  if (_pinInput && el.contains(_pinInput)) return
  _pinInput = null
  // Everything is rebuilt each render EXCEPT the record form, which is kept
  // while the set of actions is unchanged.
  const recordable = record && actions && Object.values(actions).some(list => list.length > 0) && lanes.length > 0
  const signature = recordable ? JSON.stringify(actions) : ''
  let recordBox = recordable
    ? [...el.children].find((child): child is HTMLElement =>
      child instanceof doc.defaultView!.HTMLElement && child.classList.contains('machines-record') && child.dataset['signature'] === signature)
    : undefined
  for (const child of [...el.childNodes]) if (child !== recordBox) child.remove()
  if (recordable && !recordBox) { recordBox = buildRecordBox(doc, actions, signature); el.prepend(recordBox) }
  if (recordBox && record) _recordLive.set(recordBox, { atSeconds, record })
  if (lanes.length === 0) {
    const p = doc.createElement('p')
    p.className = 'machines-empty'
    p.textContent = 'No StateMachines configured in this document.'
    el.append(p)
    return
  }

  const byMachine = new Map<string, StateLane[]>()
  for (const lane of lanes)
    (byMachine.get(machineOf(lane.id)) ?? byMachine.set(machineOf(lane.id), []).get(machineOf(lane.id))!).push(lane)

  // ── current state: value of every variable now, grouped by machine.
  // Collapsible — a toggle header hides it (persisted across re-renders)
  // so the transition log can take the whole panel. ──
  const now = doc.createElement('div')
  now.className = 'machines-now'
  now.style.display = _nowHidden ? 'none' : ''
  const toggle = doc.createElement('button')
  toggle.className = 'machines-section-toggle'
  const setToggleLabel = () => { toggle.textContent = `${_nowHidden ? '▸' : '▾'} current state` }
  setToggleLabel()
  toggle.addEventListener('click', () => {
    _nowHidden = !_nowHidden
    now.style.display = _nowHidden ? 'none' : ''
    setToggleLabel()
  })

  for (const [machine, group] of byMachine) {
    const h = doc.createElement('h4'); h.className = 'machines-head'; h.textContent = machine
    now.append(h)
    const table = doc.createElement('table'); table.className = 'machines-state'
    for (const lane of group) {
      const row = doc.createElement('tr')
      const k = doc.createElement('td'); k.className = 'k'; k.textContent = varOf(lane.id)
      const v = doc.createElement('td'); v.className = 'v'
      const shown = labelAt(lane.segments, atSeconds)
      if (!pin) v.textContent = shown || '—'
      else {
        // Click the value to pin what you OBSERVE here — a state assertion
        // at the playhead, for state no coded event explains.
        const edit = doc.createElement('button')
        edit.className = 'machines-pin'
        edit.textContent = shown || '—'
        edit.title = `Pin ${varOf(lane.id)} at ${fmtTime(atSeconds)} — set the value you observe here`
        edit.addEventListener('click', () => {
          const field = doc.createElement('input')
          field.className = 'machines-pin-input'
          field.value = shown
          const initial = lane.segments[0]?.value
          // Removing the focused input fires blur, which calls close again.
          let closed = false
          const close = () => {
            if (closed) return
            closed = true
            _pinInput = null
            field.replaceWith(edit)
          }
          field.addEventListener('keydown', (keyEvent) => {
            keyEvent.stopPropagation()
            if (keyEvent.key === 'Escape') { close(); return }
            if (keyEvent.key !== 'Enter') return
            const text = field.value.trim()
            const value = typeof initial === 'number' ? Number(text)
              : typeof initial === 'boolean' ? (text === 'true' ? true : text === 'false' ? false : null)
              : text
            if (value === null || (typeof value === 'number' && (text === '' || !Number.isFinite(value)))) {
              field.classList.add('rejected')
              field.title = `expects a ${typeof initial}`
              return
            }
            close()
            if (value !== segmentValue(lane, atSeconds)) pin(machineOf(lane.id), varOf(lane.id), value, atSeconds)
          })
          field.addEventListener('blur', close)
          edit.replaceWith(field)
          _pinInput = field
          field.focus(); field.select()
        })
        v.append(edit)
      }
      row.append(k, v); table.append(row)
    }
    now.append(table)
  }
  el.append(toggle, now)

  // ── transition trace: group every variable change caused by the same
  // annotation into one readable event row. ──
  interface TraceGroup {
    t: number
    machine: string
    causeAnnId?: string
    changes: Array<{ variable: string; value: string }>
  }
  const groups = new Map<string, TraceGroup>()
  for (const lane of lanes) {
    for (const segment of lane.segments.slice(1)) {
      const machine = machineOf(lane.id)
      const key = segment.causeAnnId
        ? `${machine}\u0000${segment.start}\u0000${segment.causeAnnId}`
        : `${machine}\u0000${segment.start}\u0000${lane.id}`
      const group = groups.get(key) ?? {
        t: segment.start, machine,
        ...(segment.causeAnnId ? { causeAnnId: segment.causeAnnId } : {}),
        changes: [],
      }
      group.changes.push({ variable: varOf(lane.id), value: segment.label })
      groups.set(key, group)
    }
  }
  const transitions = [...groups.values()].sort((a, b) => a.t - b.t || a.machine.localeCompare(b.machine))
  if (transitions.length === 0) return

  const describe = (value: unknown): string => {
    if (typeof value === 'string') return entityNameById?.get(value) ?? value
    return JSON.stringify(value)
  }
  // Readable: "press 7", not "press(button=7, buttonEntity=button-7)" —
  // entity-resolved arg VALUES, deduped (an arg and its linked entity
  // usually display identically); the full key=value dump stays in the
  // row tooltip for inspection.
  const argValuesOf = (event: { predicate: string; args: Record<string, unknown> }): string[] =>
    [...new Set(Object.entries(event.args)
      // speaker is the actor column; `<x>Entity` is the linked-entity
      // twin of the literal arg `<x>` (e.g. button=7 + buttonEntity) —
      // showing both reads as noise ("press 7 button-7").
      .filter(([key]) => key !== 'speaker'
        && !(key.endsWith('Entity') && key.slice(0, -'Entity'.length) in event.args))
      .map(([, value]) => describe(value))
      .filter(value => value !== '' && value !== 'undefined'))]
  const describeTransition = (tr: TraceGroup) => {
    const who = tr.causeAnnId ? actorByAnnId?.get(tr.causeAnnId) : undefined
    const event = tr.causeAnnId ? eventByAnnId?.get(tr.causeAnnId) : undefined
    const eventText = event
      ? `${event.predicate}${argValuesOf(event).length > 0 ? ' ' + argValuesOf(event).join(' ') : ''}`
      : tr.causeAnnId ? 'pinned' : tr.machine
    const eventDetail = event
      ? `${event.predicate}(${Object.entries(event.args).map(([key, value]) => `${key}=${describe(value)}`).join(', ')})`
      : eventText
    return { who, event, eventText, eventDetail }
  }

  // ── episodes: a burst of same-machine transitions separated by ≤ GAP of
  // inactivity is ONE analytic unit (an entry attempt, an exchange), not N
  // debug rows. The log renders one summary row per episode, expandable to
  // its raw transitions; the actor's own acts form the gesture summary and
  // actor-less machine consequences fold into the outcome. ──
  const EPISODE_GAP_SECONDS = 5
  const episodes: TraceGroup[][] = []
  const lastByMachine = new Map<string, TraceGroup[]>()
  for (const tr of transitions) {
    const current = lastByMachine.get(tr.machine)
    if (current && tr.t - current[current.length - 1]!.t <= EPISODE_GAP_SECONDS) {
      current.push(tr)
    } else {
      const next = [tr]
      episodes.push(next)
      lastByMachine.set(tr.machine, next)
    }
  }
  episodes.sort((a, b) => a[0]!.t - b[0]!.t)

  const h = doc.createElement('h4'); h.className = 'machines-head'
  h.textContent = episodes.length === transitions.length
    ? `transitions (${transitions.length})`
    : `activity (${episodes.length} episodes · ${transitions.length} transitions)`
  const log = doc.createElement('table'); log.className = 'machines-log'

  // The timestamp is the seek affordance (styled like the timeline's
  // timecode); a plain-text cell when no seek callback is wired.
  const makeTimeCell = (label: string, to: number): HTMLTableCellElement => {
    const t = doc.createElement('td'); t.className = 't'
    if (!seek) { t.textContent = label; return t }
    const btn = doc.createElement('button')
    btn.className = 'log-time'
    btn.textContent = label
    btn.title = 'Seek'
    btn.addEventListener('click', (clickEvent) => { clickEvent.stopPropagation(); seek(to) })
    t.append(btn)
    return t
  }

  // The transition that PRODUCED the state showing in the now-view — the
  // latest one at or before the playhead. Marked with the timeline's
  // selection yellow; re-rendered every tick, so it tracks playback.
  const currentTransition = [...transitions].reverse().find(tr => tr.t <= atSeconds)

  const makeTransitionRow = (tr: TraceGroup, detail: boolean): HTMLTableRowElement => {
    const row = doc.createElement('tr')
    row.className = (tr.t <= atSeconds ? 'past' : 'future')
      + (detail ? ' detail' : '')
      + (currentTransition && tr.t === currentTransition.t ? ' current' : '')
    const { who, eventText, eventDetail } = describeTransition(tr)
    const t = makeTimeCell(fmtTime(tr.t), tr.t)
    const a = doc.createElement('td'); a.className = 'who'; a.textContent = who ?? ''
    const k = doc.createElement('td'); k.className = 'k'; k.textContent = eventText
    const v = doc.createElement('td'); v.className = 'v'
    v.textContent = tr.changes.map(change => `${change.variable} → ${change.value}`).join(', ')
    row.append(t, a, k, v)
    if (remove && tr.causeAnnId && (canRemove ? canRemove(tr.causeAnnId) : !eventByAnnId?.has(tr.causeAnnId))) {
      const causeId = tr.causeAnnId
      const removeButton = doc.createElement('button')
      removeButton.className = 'machines-unpin'
      removeButton.textContent = '×'
      removeButton.title = eventByAnnId?.has(causeId) ? 'Remove this event' : 'Remove this pin'
      removeButton.addEventListener('click', (clickEvent) => { clickEvent.stopPropagation(); remove(causeId) })
      v.append(' ', removeButton)
    }
    if (seek) {
      row.classList.add('seekable')
      row.addEventListener('click', () => seek(tr.t))
      row.title = `${who ? `${who} — ` : ''}${eventDetail} — click to seek`
    }
    return row
  }

  for (const episode of episodes) {
    if (episode.length === 1) { log.append(makeTransitionRow(episode[0]!, false)); continue }

    const first = episode[0]!, last = episode[episode.length - 1]!
    const described = episode.map(tr => ({ tr, ...describeTransition(tr) }))
    const anyActor = described.some(d => d.who)
    // The gesture: what the PARTICIPANT did (actor-caused events, in order).
    // Without actor attribution, every evented transition counts.
    const gestureItems = described.filter(d => d.event && (anyActor ? d.who : true))
    const gesturePredicates = [...new Set(gestureItems.map(d => d.event!.predicate))]
    const gestureText = gestureItems.length === 0
      ? first.machine
      : gesturePredicates.length === 1
        ? `${gesturePredicates[0]} ${gestureItems.flatMap(d => argValuesOf(d.event!)).join(' ')}`.trim()
        : gestureItems.map(d => d.eventText).join(' · ')
    // The outcome: where the machine's OWN variables landed — vars written
    // by the non-gesture transitions (all vars when nothing is excluded).
    // A variable that ends blank reports its peak and "cleared": for an
    // accumulator that reads "buf 8423 → cleared", i.e. what was entered.
    const gestureSet = new Set(gestureItems.map(d => d.tr))
    const outcomeChanges = described.filter(d => !gestureSet.has(d.tr)).flatMap(d => d.tr.changes)
    const changes = outcomeChanges.length > 0 ? outcomeChanges : episode.flatMap(tr => tr.changes)
    const byVariable = new Map<string, string[]>()
    for (const change of changes)
      (byVariable.get(change.variable) ?? byVariable.set(change.variable, []).get(change.variable)!).push(change.value)
    const outcomeText = [...byVariable.entries()].map(([variable, values]) => {
      const final = values[values.length - 1]!
      if (final.trim() !== '') return `${variable} ${final}`
      const peak = values.reduce((best, value) => value.length > best.length ? value : best, '')
      return peak.trim() === '' ? `${variable} cleared` : `${variable} ${peak} → cleared`
    }).join(', ')
    const actors = [...new Set(described.flatMap(d => d.who ? [d.who] : []))]

    const key = `${first.machine} ${first.t}`
    const row = doc.createElement('tr')
    row.className = `episode ${first.t <= atSeconds ? 'past' : 'future'}`
      + (currentTransition && episode.includes(currentTransition) ? ' current' : '')
    // No disclosure glyph: the ROW toggles its raw transitions, the
    // timestamp seeks — two affordances, zero icons.
    const t = makeTimeCell(`${fmtTime(first.t)}–${fmtTime(last.t)}`, first.t)
    const a = doc.createElement('td'); a.className = 'who'; a.textContent = actors.join(' ')
    const k = doc.createElement('td'); k.className = 'k'; k.textContent = gestureText
    const v = doc.createElement('td'); v.className = 'v'; v.textContent = outcomeText
    row.append(t, a, k, v)
    row.title = `${episode.length} transitions — click to expand${seek ? ', timestamp to seek' : ''}`
    log.append(row)

    const detailRows = episode.map(tr => makeTransitionRow(tr, true))
    for (const detailRow of detailRows) {
      detailRow.style.display = _expandedEpisodes.has(key) ? '' : 'none'
      log.append(detailRow)
    }
    row.classList.add('disclosable')
    row.addEventListener('click', () => {
      const open = !_expandedEpisodes.has(key)
      if (open) _expandedEpisodes.add(key); else _expandedEpisodes.delete(key)
      for (const detailRow of detailRows) detailRow.style.display = open ? '' : 'none'
    })
  }
  el.append(h, log)
}

// Which episodes are expanded to raw transitions — module-level so the
// per-tick re-render keeps them open (same idiom as _nowHidden above).
const _expandedEpisodes = new Set<string>()

export interface StateMachineDisplayInput {
  lanes: StateLane[]
  atSeconds: number
  /** machineId → view (from the machines config). Machines without a
   *  declared, non-table view contribute nothing here. */
  views?: Record<string, StateMachineView>
}

/** The display panel: the realistic keypad device (renderKeypadCarriage),
 *  one per machine that declares a keypad view — what the participant
 *  actually saw. Just the keypad, nothing else: the flat labeled schematic
 *  (config/ground-truth/common-ground) that used to sit beside it is
 *  gone from this tile — that information lives in the State panel's lanes
 *  (e.g. commonGround.cg) for anyone who wants it. */
export function renderStateMachineDisplay(el: HTMLElement, input: StateMachineDisplayInput): void {
  const { lanes, atSeconds, views = {} } = input
  const doc = el.ownerDocument
  el.replaceChildren()
  const byMachine = new Map<string, StateLane[]>()
  for (const lane of lanes)
    (byMachine.get(machineOf(lane.id)) ?? byMachine.set(machineOf(lane.id), []).get(machineOf(lane.id))!).push(lane)

  for (const [machine, group] of byMachine) {
    const view = views[machine]
    if (view?.kind !== 'keypad') continue
    el.append(renderKeypadCarriage(doc, machine, group, view, atSeconds))
  }
}

/** A key press is an instant, not a state: the key lights only this long
 *  after its press event, so scrubbing shows flashes, not a stuck key. */
const PRESS_FLASH_SECONDS = 0.2

interface KeypadState { broken: Set<string>; pressed: string; buf: string }

/** Shared by both the realistic and logical keypad renderers, so "which key
 *  is broken/pressed, what's in the buffer" is computed exactly once. */
function computeKeypadState(lanes: StateLane[], view: Extract<StateMachineView, { kind: 'keypad' }>, atSeconds: number): KeypadState {
  const broken = new Set(view.broken ?? [])
  const laneFor = (varName: string | undefined) =>
    varName !== undefined ? lanes.find(l => varOf(l.id) === varName) : undefined
  const valueOf = (varName: string | undefined): string => {
    const lane = laneFor(varName)
    return lane ? labelAt(lane.segments, atSeconds) : ''
  }
  // the press highlight needs the transition's time, not just its value
  const pressLane = laneFor(view.pressVar)
  let pressed = ''
  if (pressLane) {
    let current: { start: number; label: string } | undefined
    for (const s of pressLane.segments) { if (s.start <= atSeconds) current = s; else break }
    if (current && atSeconds - current.start <= PRESS_FLASH_SECONDS) pressed = current.label
  }
  // The boxes hold digits only: '⌫' (and any other marker the display var
  // carries) is an action on the buffer, not content of it.
  const buf = valueOf(view.bufVar).replace(/\D/g, '')
  return { broken, pressed, buf }
}

// Click-to-inspect: a single, self-contained property popup (no host API —
// built from the plugin's own DOM), one at a time, closed by the next click
// anywhere else. Same singleton-popup idiom as the editor's own context menu.
let _activeKeyPopup: HTMLElement | null = null
function _closeActiveKeyPopup(): void {
  _activeKeyPopup?.remove()
  _activeKeyPopup = null
}

function attachInspector(doc: Document, el: HTMLElement, title: string, props: Array<[string, string]>): void {
  el.style.cursor = 'pointer'
  el.addEventListener('click', (e) => {
    e.stopPropagation()
    _closeActiveKeyPopup()
    const rect = el.getBoundingClientRect()
    const popup = doc.createElement('div')
    popup.className = 'machines-keypad-inspector'
    popup.style.cssText =
      'position:fixed; z-index:9000; max-width:220px; ' +
      'background:var(--color-bg-0); color:var(--color-text-1); ' +
      'border:1px solid var(--color-border); box-shadow:0 2px 10px rgba(0,0,0,.18); ' +
      'padding:6px 9px; font-size:11.5px; font-family:ui-monospace,monospace;'
    const maxLeft = (doc.defaultView?.innerWidth ?? 9999) - 190
    popup.style.left = `${Math.max(4, Math.min(rect.left, maxLeft))}px`
    popup.style.top = `${rect.bottom + 6}px`
    const h = doc.createElement('div')
    h.style.cssText = 'font-weight:700; margin-bottom:3px; font-family:ui-sans-serif,sans-serif;'
    h.textContent = title
    popup.append(h)
    for (const [k, v] of props) {
      const row = doc.createElement('div')
      row.textContent = `${k}: ${v}`
      popup.append(row)
    }
    doc.body.append(popup)
    _activeKeyPopup = popup
    doc.addEventListener('click', _closeActiveKeyPopup, { once: true })
  })
}

// Multi-select: Ctrl/Cmd+click toggles a key into the selection instead of
// opening its inspector — a module-level Set (same persists-across-renders
// idiom as the popup singleton above), shared by both the realistic and
// logical views via the same "machine:label" key id, so selecting a key in
// one view is still selected if you switch to the other. A toolbar above
// the grid shows the count and a Copy action once anything is selected.
// NOTE: Copy currently puts a JSON summary on the clipboard — pending
// confirmation on whether/how this should instead create annotations
// directly (see conversation).
const _selectedKeys = new Map<string, Record<string, string>>()  // keyId → its properties, for Copy

/** Clears the module-level display state above (selection + open popup) —
 *  called from the plugin's deactivate cleanup so a stale selection from
 *  one document can never leak into the next one this plugin activates on. */
export function resetDisplayState(): void {
  _selectedKeys.clear()
  _closeActiveKeyPopup()
}

function attachSelectToggle(el: HTMLElement, keyId: string, props: Record<string, string>, onChange: () => void): void {
  el.addEventListener('click', (e) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.stopImmediatePropagation()
    e.preventDefault()
    if (_selectedKeys.has(keyId)) _selectedKeys.delete(keyId)
    else _selectedKeys.set(keyId, props)
    applySelectedStyle(el, _selectedKeys.has(keyId))
    onChange()
  }, true)  // capture: runs before attachInspector's bubble-phase click handler
  applySelectedStyle(el, _selectedKeys.has(keyId))
}

function applySelectedStyle(el: HTMLElement, selected: boolean): void {
  el.style.outline = selected ? '3px solid var(--color-primary)' : 'none'
  el.style.outlineOffset = '2px'
}

function buildSelectionToolbar(doc: Document): HTMLElement {
  const bar = doc.createElement('div')
  bar.className = 'selection-toolbar'
  bar.style.cssText =
    'display:none; align-items:center; gap:8px; font-size:11px; padding:3px 7px; align-self:stretch; ' +
    'background:var(--color-primary-light); border:1px solid var(--color-primary-border); border-radius:3px;'
  const count = doc.createElement('span')
  count.className = 'count'
  count.style.flex = '1'
  const copyBtn = doc.createElement('button')
  copyBtn.type = 'button'
  copyBtn.textContent = 'Copy'
  copyBtn.style.cssText = 'font-size:11px; padding:1px 9px; cursor:pointer;'
  copyBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    const payload = [..._selectedKeys.entries()].map(([keyId, props]) => ({ key: keyId, ...props }))
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- clipboard is absent in insecure contexts
    void doc.defaultView?.navigator.clipboard?.writeText(JSON.stringify(payload, null, 2))
  })
  bar.append(count, copyBtn)
  const refresh = () => {
    const n = _selectedKeys.size
    bar.style.display = n > 0 ? 'flex' : 'none'
    count.textContent = `${n} selected`
  }
  refresh()
  ;(bar as HTMLElement & { _refresh?: () => void })._refresh = refresh
  return bar
}

/** The keypad carriage: 3×3 digit grid (broken keys struck, a just-pressed
 *  key briefly lit) above the entry boxes showing the buffer variable. */
function renderKeypadCarriage(doc: Document, machine: string, lanes: StateLane[], view: Extract<StateMachineView, { kind: 'keypad' }>, atSeconds: number): HTMLElement {
  const { broken, pressed, buf } = computeKeypadState(lanes, view, atSeconds)

  // Exact port of the real keypad task device's own CSS — PushButton.svelte,
  // LED.svelte, Keypad.svelte, KeypadCodeEntry.svelte in ca-llm-web-v2 —
  // same colors, radii, spacing, and darkenColor() shading, kept entirely
  // in this plugin (no shared host CSS). The one deliberate deviation:
  // pseudo-element shadows (::before/::after) become an equivalent offset
  // box-shadow, since inline styles can't declare pseudo-elements; and a
  // broken key stays visually distinguishable here (dimmed) where the real
  // device shows nothing — invisible breakage is right for a participant,
  // wrong for an annotator reviewing the session.
  const round = view.round ?? true
  const buttonColor = view.buttonColor ?? '#c49d1d'
  const buttonTextColor = '#333'
  const panelColor = view.panelColor ?? '#f0f0f0'
  const ledColor = view.ledColor ?? '#ffd700'
  const borderRadius = round ? '64px' : '4px'
  const panelShadowColor = darkenColor(panelColor, 0.2)

  const carriage = doc.createElement('div')
  carriage.className = 'machines-keypad'
  carriage.style.cssText =
    `display:flex; flex-direction:column; align-items:center; gap:20px; margin:6px 0; ` +
    `padding:23px; background:${panelColor}; border-radius:20px; ` +
    `box-shadow:0 10px 0 ${panelShadowColor};`

  const boxes = doc.createElement('div')
  boxes.className = 'boxes'
  boxes.style.cssText = 'display:flex; gap:10px;'
  for (let i = 0; i < (view.boxCount ?? 4); i++) {
    const box = doc.createElement('div')
    const on = !!buf[i]
    box.className = 'box' + (on ? ' on' : '')
    box.style.cssText =
      `width:24px; height:24px; border-radius:50%; transition:background-color .5s ease, box-shadow .5s ease; ` +
      `background-color:${on ? ledColor : 'gray'}; ` +
      `display:flex; align-items:center; justify-content:center; font:700 11px ui-monospace, monospace; color:#3a2d00; ` +
      (on
        ? `box-shadow:0 0 10px ${ledColor}, 0 0 20px ${ledColor}, 0 0 30px ${ledColor};`
        : `box-shadow:0 0 6px rgba(0,0,0,.1);`)
    box.textContent = buf[i] ?? ''
    boxes.append(box)
  }

  function makeButton(label: string, className: string, isBroken: boolean, isPressed: boolean, color: string): HTMLElement {
    const btn = doc.createElement('div')
    btn.className = className
    btn.style.cssText =
      `font-size:1rem; padding:.6rem 1.2rem; border-radius:${borderRadius}; box-sizing:border-box; ` +
      `display:inline-flex; align-items:center; justify-content:center; ` +
      `color:${buttonTextColor}; background-color:${color}; ` +
      `box-shadow:0 ${isPressed ? '0' : '5'}px 0 ${darkenColor(color, 0.2)}; ` +
      `transform:translateY(${isPressed ? '5' : '0'}px); opacity:${isBroken ? '.35' : '1'};`
    if (isBroken) btn.classList.add('broken')
    if (isPressed) btn.classList.add('pressed')
    btn.textContent = label
    return btn
  }

  const toolbar = buildSelectionToolbar(doc)

  const grid = doc.createElement('div')
  grid.className = 'grid'
  grid.style.cssText = 'display:grid; grid-template-columns:repeat(3, 1fr); gap:20px;'
  for (let d = 1; d <= 9; d++) {
    const isBroken = broken.has(String(d))
    const key = makeButton(String(d), 'key', isBroken, pressed === String(d), buttonColor)
    const props = { digit: String(d), broken: String(isBroken), shape: round ? 'round' : 'square', color: buttonColor }
    attachInspector(doc, key, `Key ${d}`, Object.entries(props))
    attachSelectToggle(key, `${machine}:${d}`, props, () => (toolbar as HTMLElement & { _refresh?: () => void })._refresh?.())
    grid.append(key)
  }

  // Same PushButton component as a digit key in the real device — same
  // color/shape/press styling, just text '⌫' and full width.
  const backspace = makeButton('⌫', 'backspace', false, pressed === '⌫', buttonColor)
  backspace.style.width = '100%'
  attachInspector(doc, backspace, 'Backspace', [['action', 'clear last digit'], ['shape', round ? 'round' : 'square']])

  const keypadWrapper = doc.createElement('div')
  keypadWrapper.style.cssText = 'display:flex; flex-direction:column; gap:20px; align-self:stretch;'
  keypadWrapper.append(toolbar, grid, backspace)

  carriage.append(boxes, keypadWrapper)
  attachInspector(doc, carriage, 'Keypad', [
    ['buffer', buf || '(empty)'],
    ['lastKey', pressed || '—'],
    ['shape', round ? 'round' : 'square'],
    ['buttonColor', buttonColor],
    ['panelColor', panelColor],
    ['ledColor', ledColor],
    ['broken', [...broken].join(', ') || 'none'],
  ])
  return carriage
}

/** Inline entity-viz widget for a single button entity — a mini version of
 *  the realistic keypad key (same round/buttonColor/darkenColor styling as
 *  renderKeypadCarriage, sized to sit inline in a transcript badge). Returns
 *  null if the entity isn't a keypad button this view can draw (not type
 *  'button', or no numeric `digit` prop), so the caller can fall back to a
 *  generic text badge. */
export function renderEntityButtonWidget(
  doc: Document,
  entity: { type: string; props: Record<string, unknown> },
  view: Extract<StateMachineView, { kind: 'keypad' }>,
): HTMLElement | null {
  if (entity.type !== 'button') return null
  const digit = entity.props['digit']
  if (typeof digit !== 'string' && typeof digit !== 'number') return null
  const broken = entity.props['broken'] === true
  const round = view.round ?? true
  const buttonColor = view.buttonColor ?? '#c49d1d'
  const borderRadius = round ? '14px' : '3px'

  const btn = doc.createElement('div')
  btn.className = 'machines-entity-button' + (broken ? ' broken' : '')
  btn.style.cssText =
    `display:inline-flex; align-items:center; justify-content:center; width:16px; height:16px; ` +
    `font:700 10px ui-monospace, monospace; color:#333; border-radius:${borderRadius}; ` +
    `background-color:${buttonColor}; box-shadow:0 2px 0 ${darkenColor(buttonColor, 0.2)}; ` +
    `opacity:${broken ? '.4' : '1'};`
  btn.textContent = String(digit)
  if (broken) btn.title = 'broken'
  return btn
}

/** Exact port of the real keypad task's src/lib/util/colors.ts darkenColor —
 *  kept here so this plugin's rendering doesn't depend on that project. */
function darkenColor(color: string, percent: number): string {
  const num = parseInt(color.slice(1), 16)
  const amt = Math.round(2.55 * percent * 100)
  const R = (num >> 16) - amt
  const G = ((num >> 8) & 0x00ff) - amt
  const B = (num & 0x0000ff) - amt
  return '#' + (
    0x1000000 +
    (R < 255 ? (R < 1 ? 0 : R) : 255) * 0x10000 +
    (G < 255 ? (G < 1 ? 0 : G) : 255) * 0x100 +
    (B < 255 ? (B < 1 ? 0 : B) : 255)
  ).toString(16).slice(1)
}
