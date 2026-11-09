// The machines "State" inspector panel: a live now-view pinned on top
// (optionally rendered through a machine's declarative view, e.g. the keypad
// carriage), then a scrollable chronological log of state transitions.
// Framework-agnostic DOM per the InspectorPanel contract; interaction goes
// through the seek callback (PluginContext.time.seek).

import type { StateLane } from '@mumo/plugin-api'

/** Declarative per-machine display. 'table' (default) renders var→value rows;
 *  'keypad' renders a keypad carriage: a 3×3 digit grid plus entry boxes. */
export type MachineView =
  | { kind: 'table' }
  | { kind: 'keypad'; broken?: string[]; pressVar?: string; bufVar?: string; boxCount?: number }

export interface StatePanelInput {
  lanes: StateLane[]
  atSeconds: number
  /** machineId → view (from the machines config). */
  views?: Record<string, MachineView>
  seek?: (t: number) => void
}

/** The segment label covering time t in a step function (last transition ≤ t). */
export function labelAt(segments: Array<{ start: number; label: string }>, t: number): string {
  let label = segments[0]?.label ?? ''
  for (const s of segments) { if (s.start <= t) label = s.label; else break }
  return label
}

const machineOf = (laneId: string) => laneId.includes('.') ? laneId.slice(0, laneId.indexOf('.')) : laneId
const varOf     = (laneId: string) => laneId.includes('.') ? laneId.slice(laneId.indexOf('.') + 1) : laneId

export function renderStatePanel(el: HTMLElement, input: StatePanelInput): void {
  const { lanes, atSeconds, views = {}, seek } = input
  const doc = el.ownerDocument
  el.replaceChildren()
  if (lanes.length === 0) {
    const p = doc.createElement('p')
    p.className = 'machines-empty'
    p.textContent = 'No machines configured in this document.'
    el.append(p)
    return
  }

  // ── now: current value of every variable, grouped by machine (pinned) ──
  const now = doc.createElement('div')
  now.className = 'machines-now'
  const byMachine = new Map<string, StateLane[]>()
  for (const lane of lanes)
    (byMachine.get(machineOf(lane.id)) ?? byMachine.set(machineOf(lane.id), []).get(machineOf(lane.id))!).push(lane)

  for (const [machine, group] of byMachine) {
    const h = doc.createElement('h4'); h.className = 'machines-head'; h.textContent = machine
    now.append(h)
    const view = views[machine]
    if (view?.kind === 'keypad') now.append(renderKeypadCarriage(doc, group, view, atSeconds))
    const table = doc.createElement('table'); table.className = 'machines-state'
    for (const lane of group) {
      const row = doc.createElement('tr')
      const k = doc.createElement('td'); k.className = 'k'; k.textContent = varOf(lane.id)
      const v = doc.createElement('td'); v.className = 'v'; v.textContent = labelAt(lane.segments, atSeconds)
      row.append(k, v); table.append(row)
    }
    now.append(table)
  }
  el.append(now)

  // ── transitions: one chronological log across all variables ──
  const transitions = lanes
    .flatMap(lane => lane.segments.slice(1).map(s =>
      ({ t: s.start, variable: lane.id, value: s.label, causeAnnId: s.causeAnnId })))
    .sort((a, b) => a.t - b.t)
  if (transitions.length === 0) return

  const h = doc.createElement('h4'); h.className = 'machines-head'
  h.textContent = `transitions (${transitions.length})`
  const log = doc.createElement('table'); log.className = 'machines-log'
  for (const tr of transitions) {
    const row = doc.createElement('tr')
    row.className = tr.t <= atSeconds ? 'past' : 'future'
    const t = doc.createElement('td'); t.className = 't'; t.textContent = tr.t.toFixed(1)
    const k = doc.createElement('td'); k.className = 'k'; k.textContent = tr.variable
    const v = doc.createElement('td'); v.className = 'v'; v.textContent = tr.value
    row.append(t, k, v)
    if (seek) {
      row.classList.add('seekable')
      row.addEventListener('click', () => seek(tr.t))
      if (tr.causeAnnId) row.title = `event ${tr.causeAnnId} — click to seek`
    }
    log.append(row)
  }
  el.append(h, log)
}

/** A key press is an instant, not a state: the key lights only this long
 *  after its press event, so scrubbing shows flashes, not a stuck key. */
const PRESS_FLASH_SECONDS = 0.2

/** The keypad carriage: 3×3 digit grid (broken keys struck, a just-pressed
 *  key briefly lit) above the entry boxes showing the buffer variable. */
function renderKeypadCarriage(doc: Document, lanes: StateLane[], view: Extract<MachineView, { kind: 'keypad' }>, atSeconds: number): HTMLElement {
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

  const carriage = doc.createElement('div')
  carriage.className = 'machines-keypad'
  carriage.style.cssText = 'display:flex; gap:14px; align-items:center; margin:6px 0;'

  const grid = doc.createElement('div')
  grid.className = 'grid'
  grid.style.cssText = 'display:grid; grid-template-columns:repeat(3, 26px); gap:4px;'
  for (let d = 1; d <= 9; d++) {
    const key = doc.createElement('div')
    key.className = 'key'
    key.style.cssText =
      'height:26px; border-radius:50%; border:1px solid var(--color-border, #bbb); ' +
      'display:flex; align-items:center; justify-content:center; font:600 12px ui-monospace, monospace;'
    if (broken.has(String(d))) {
      key.classList.add('broken')
      key.style.opacity = '.3'
      key.style.textDecoration = 'line-through'
    }
    if (pressed === String(d)) {
      key.classList.add('pressed')
      key.style.background = 'var(--color-accent, #56B4E9)'
      key.style.borderColor = 'var(--color-accent, #56B4E9)'
      key.style.color = '#fff'
    }
    key.textContent = String(d)
    grid.append(key)
  }

  const boxes = doc.createElement('div')
  boxes.className = 'boxes'
  boxes.style.cssText = 'display:flex; gap:5px;'
  for (let i = 0; i < (view.boxCount ?? 4); i++) {
    const box = doc.createElement('div')
    box.className = 'box' + (buf[i] ? ' on' : '')
    box.style.cssText =
      'width:24px; height:28px; border-radius:5px; border:1px solid var(--color-border, #bbb); ' +
      'display:flex; align-items:center; justify-content:center; font:700 14px ui-monospace, monospace;'
    if (buf[i]) box.style.background = 'var(--color-bg-menu-hover)'
    box.textContent = buf[i] ?? ''
    boxes.append(box)
  }
  carriage.append(grid, boxes)
  return carriage
}
