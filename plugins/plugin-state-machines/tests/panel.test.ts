import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderStatePanel, renderStateMachineDisplay, renderEntityButtonWidget, labelAt } from '../src/index.js'
import type { StateLane } from '@mumo/plugin-api'
import type { StateMachineView } from '../src/index.js'

const lanes: StateLane[] = [
  { id: 'keypad.lastKey', label: 'keypad.lastKey', segments: [
    { start: 0, end: 1, label: '·' },
    { start: 1, end: 5, label: '7', causeAnnId: 'p1' },
    { start: 5, end: 9, label: '4', causeAnnId: 'p2' },
  ]},
  { id: 'keypad.buf', label: 'keypad.buf', segments: [
    { start: 0, end: 5, label: '' }, { start: 5, end: 9, label: '42' },
    { start: 9, end: 12, label: '⌫' },
  ]},
  { id: 'grounding.lastGrounded', label: 'grounding.lastGrounded', segments: [
    { start: 0, end: 48, label: '∅' }, { start: 48, end: 99, label: 'broken-7' },
  ]},
]

describe('labelAt', () => {
  it('returns the value of the segment covering t', () => {
    expect(labelAt(lanes[0]!.segments, 0.5)).toBe('·')
    expect(labelAt(lanes[0]!.segments, 3)).toBe('7')
    expect(labelAt(lanes[0]!.segments, 100)).toBe('4')
  })
})

describe('renderStatePanel', () => {
  it('pins a live now-view grouped by machine, then a chronological transition log', () => {
    const el = document.createElement('div')
    renderStatePanel(el, { lanes, atSeconds: 3 })

    const now = el.querySelector('.machines-now')!
    expect([...now.querySelectorAll('h4')].map(h => h.textContent)).toEqual(['keypad', 'grounding'])
    const nowRows = [...now.querySelectorAll('table.machines-state tr')]
      .map(r => [...r.children].map(c => c.textContent))
    // an empty value reads as an explicit dash, not a blank cell
    expect(nowRows).toEqual([['lastKey', '7'], ['buf', '—'], ['lastGrounded', '∅']])

    // the keypad burst (1s–9s, gaps ≤5s) collapses into ONE episode row with
    // its raw transitions as hidden detail rows; the isolated grounding
    // transition stays a plain row. past/future tracks the playhead.
    // the t=1 transition is the latest at/before the playhead (3s): it and
    // its episode carry the timeline-yellow 'current' marker
    const log = [...el.querySelectorAll('table.machines-log tr')]
    expect(log.map(r => r.className.trim())).toEqual([
      'episode past current disclosable', 'past detail current', 'future detail', 'future detail', 'future detail', 'future',
    ])
    expect((log[0]!.children[0] as HTMLElement).textContent).toContain('0:01.0–0:09.0')
    // detail rows are collapsed until the episode is disclosed
    expect(log.slice(1, 5).map(r => (r as HTMLElement).style.display)).toEqual(['none', 'none', 'none', 'none'])
    // stopwatch m:ss.d times on raw rows, matching the Logic panel
    expect(log.slice(1).map(r => (r.children[0] as HTMLElement).textContent))
      .toEqual(['0:01.0', '0:05.0', '0:05.0', '0:09.0', '0:48.0'])
  })

  it('clicking the episode row toggles its raw rows and survives re-renders', () => {
    const el = document.createElement('div')
    renderStatePanel(el, { lanes, atSeconds: 3 })
    const episode = el.querySelector('tr.episode') as HTMLElement
    episode.click()
    expect([...el.querySelectorAll('tr.detail')].map(r => (r as HTMLElement).style.display))
      .toEqual(['', '', '', ''])
    // the next playhead tick re-renders; the episode must stay open
    renderStatePanel(el, { lanes, atSeconds: 4 })
    expect([...el.querySelectorAll('tr.detail')].map(r => (r as HTMLElement).style.display))
      .toEqual(['', '', '', ''])
    // restore module-level state for later tests
    ;(el.querySelector('tr.episode') as HTMLElement).click()
  })

  it('timestamps seek; the episode row itself only expands', () => {
    const el = document.createElement('div')
    const seek = vi.fn()
    renderStatePanel(el, { lanes, atSeconds: 0, seek })
    // raw + plain rows stay seekable by row click; the episode row is not
    const rows = [...el.querySelectorAll('table.machines-log tr.seekable')]
    expect(rows).toHaveLength(5)
    ;(rows[4] as HTMLElement).click()                 // grounding plain row
    expect(seek).toHaveBeenCalledWith(48)
    // every row's timestamp is a seek button, including the episode's range
    const times = [...el.querySelectorAll('button.log-time')]
    expect(times).toHaveLength(6)
    ;(times[0] as HTMLElement).click()
    expect(seek).toHaveBeenCalledWith(1)
    seek.mockClear()
    const episode = el.querySelector('tr.episode') as HTMLElement
    episode.click()
    expect(seek).not.toHaveBeenCalled()               // expanded, not sought
    episode.click()                                   // re-collapse (module state)
  })

  it('an episode summarizes the actor gesture and the machine outcome', () => {
    const burst: StateLane[] = [
      { id: 'keypad.lastKey', label: 'keypad.lastKey', segments: [
        { start: 0, end: 10, label: '·' },
        { start: 10, end: 11, label: '8', causeAnnId: 'k1' },
        { start: 11, end: 12, label: '4', causeAnnId: 'k2' },
        { start: 12, end: 13, label: '2', causeAnnId: 'k3' },
        { start: 13, end: 99, label: '3', causeAnnId: 'k4' },
      ]},
      { id: 'keypad.buf', label: 'keypad.buf', segments: [
        { start: 0, end: 10, label: '' },
        { start: 10, end: 11, label: '8', causeAnnId: 'd1' },
        { start: 11, end: 12, label: '84', causeAnnId: 'd2' },
        { start: 12, end: 13, label: '842', causeAnnId: 'd3' },
        { start: 13, end: 14, label: '8423', causeAnnId: 'd4' },
        { start: 14, end: 99, label: '', causeAnnId: 'd5' },
      ]},
    ]
    const digits = ['8', '4', '2', '3']
    const eventByAnnId = new Map([
      ...digits.map((digit, i) => [`k${i + 1}`, { predicate: 'press', args: { button: digit } }] as const),
      ...['8', '84', '842', '8423', ''].map((text, i) => [`d${i + 1}`, { predicate: 'display', args: { text } }] as const),
    ])
    const actorByAnnId = new Map(digits.map((_, i) => [`k${i + 1}`, 'ACT']))
    const el = document.createElement('div')
    renderStatePanel(el, { lanes: burst, atSeconds: 0, eventByAnnId, actorByAnnId })
    const episode = el.querySelector('tr.episode')!
    // gesture: the actor's own acts, in order, one predicate collapsed
    expect(episode.querySelector('td.who')!.textContent).toBe('ACT')
    expect(episode.querySelector('td.k')!.textContent).toBe('press 8 4 2 3')
    // outcome: the machine's consequence — final blank reports the peak
    expect(episode.querySelector('td.v')!.textContent).toBe('buf 8423 → cleared')
    expect([...el.querySelectorAll('h4.machines-head')].at(-1)!.textContent)
      .toContain('1 episodes · 9 transitions')
  })

  it('the "current state" section collapses via its toggle (and stays collapsed across re-renders)', () => {
    const el = document.createElement('div')
    renderStatePanel(el, { lanes, atSeconds: 3 })
    const toggle = el.querySelector('.machines-section-toggle') as HTMLElement
    const now = el.querySelector('.machines-now') as HTMLElement
    expect(now.style.display).toBe('')
    toggle.click()
    expect(now.style.display).toBe('none')
    // a re-render (every playhead tick) respects the collapsed state
    renderStatePanel(el, { lanes, atSeconds: 4 })
    expect((el.querySelector('.machines-now') as HTMLElement).style.display).toBe('none')
    // restore (module-level state must not leak into later tests)
    ;(el.querySelector('.machines-section-toggle') as HTMLElement).click()
    renderStatePanel(el, { lanes, atSeconds: 4 })
    expect((el.querySelector('.machines-now') as HTMLElement).style.display).toBe('')
  })

  it('shows WHO caused each transition when actorByAnnId is supplied', () => {
    const actorByAnnId = new Map([['p1', 'ACT'], ['p2', 'DIR']])
    const el = document.createElement('div')
    renderStatePanel(el, { lanes, atSeconds: 10, actorByAnnId })
    const whoCells = [...el.querySelectorAll('table.machines-log td.who')].map(c => c.textContent)
    // p1 (lastKey→7 @1), p2 (lastKey→4 @5); other transitions have no cause ann → blank
    expect(whoCells).toContain('ACT')
    expect(whoCells).toContain('DIR')
  })

  it('groups changes from one causal event and shows its predicate arguments', () => {
    const grouped: StateLane[] = [
      { id: 'door.state', label: 'door.state', segments: [
        { start: 0, end: 1, label: 'closed' },
        { start: 1, end: 5, label: 'open', causeAnnId: 'event-1' },
      ] },
      { id: 'door.actor', label: 'door.actor', segments: [
        { start: 0, end: 1, label: '' },
        { start: 1, end: 5, label: 'person-a', causeAnnId: 'event-1' },
      ] },
    ]
    const el = document.createElement('div')
    renderStatePanel(el, {
      lanes: grouped, atSeconds: 2,
      eventByAnnId: new Map([['event-1', { predicate: 'open', args: { who: 'person-a' } }]]),
      entityNameById: new Map([['person-a', 'Alice']]),
    })
    const rows = el.querySelectorAll('table.machines-log tr')
    expect(rows).toHaveLength(1)
    // readable event text: predicate + resolved arg VALUES; the full
    // key=value dump lives in the row tooltip
    expect(rows[0]?.textContent).toContain('open Alice')
    expect(rows[0]?.textContent).not.toContain('who=')
    expect(rows[0]?.textContent).toContain('state → open, actor → person-a')
  })

  it('shows an empty message when no machines exist', () => {
    const el = document.createElement('div')
    renderStatePanel(el, { lanes: [], atSeconds: 0 })
    expect(el.querySelector('.machines-empty')?.textContent).toMatch(/No StateMachines/)
  })

  it('never renders a machine view (keypad carriage) — that is the display panel\'s job', () => {
    const el = document.createElement('div')
    renderStatePanel(el, { lanes, atSeconds: 6 })
    expect(el.querySelectorAll('.machines-keypad')).toHaveLength(0)
  })
})


describe('renderStateMachineDisplay', () => {
  afterEach(() => {
    // click-to-inspect popups attach to document.body, outside the detached
    // test container — clean up so one test's popup can't leak into the next.
    document.querySelectorAll('.machines-keypad-inspector').forEach(el => el.remove())
  })

  it('renders the keypad carriage from a machine view', () => {
    const views = { keypad: { kind: 'keypad' as const, broken: ['7'], pressVar: 'lastKey', bufVar: 'buf' } }
    const el = document.createElement('div')
    renderStateMachineDisplay(el, { lanes, atSeconds: 6, views })
    const keys = [...el.querySelectorAll('.machines-keypad .key')]
    expect(keys).toHaveLength(9)
    expect(keys.find(k => k.textContent === '7')!.className).toContain('broken')
    const boxes = [...el.querySelectorAll('.machines-keypad .box')].map(b => b.textContent)
    expect(boxes).toEqual(['4', '2', '', ''])                                      // buf@6s = "42"
    // grounding machine has no view → nothing for it here
    expect(el.querySelectorAll('.machines-keypad')).toHaveLength(1)
  })

  it('renders ONLY the realistic keypad carriage — no flat logical schematic', () => {
    const views = { keypad: { kind: 'keypad' as const, broken: ['7'], pressVar: 'lastKey', bufVar: 'buf' } }
    const el = document.createElement('div')
    renderStateMachineDisplay(el, { lanes, atSeconds: 6, views })
    expect(el.querySelectorAll('.machines-keypad')).toHaveLength(1)
    expect(el.querySelectorAll('.machines-keypad-logical')).toHaveLength(0)
  })

  it('press highlight is a 200ms flash, not a persistent state', () => {
    const views = { keypad: { kind: 'keypad' as const, pressVar: 'lastKey', bufVar: 'buf' } }
    const pressedKeyAt = (t: number) => {
      const el = document.createElement('div')
      renderStateMachineDisplay(el, { lanes, atSeconds: t, views })
      return [...el.querySelectorAll('.machines-keypad .key.pressed')].map(k => k.textContent)
    }
    expect(pressedKeyAt(5.1)).toEqual(['4'])   // press at 5.0 → lit within the window
    expect(pressedKeyAt(5.19)).toEqual(['4'])  // still inside the 200ms window
    expect(pressedKeyAt(5.3)).toEqual([])      // flash over, key dark
    expect(pressedKeyAt(6)).toEqual([])        // even though lastKey is still "4" in the table
    expect(pressedKeyAt(0.5)).toEqual([])      // initial segment is not a press
  })

  it('a backspace press lights the backspace key, same as a digit press', () => {
    const bsLanes: StateLane[] = [
      { id: 'keypad.lastKey', label: 'keypad.lastKey', segments: [
        { start: 0, end: 5, label: '7' }, { start: 5, end: 9, label: '⌫', causeAnnId: 'p1' },
      ]},
      { id: 'keypad.buf', label: 'keypad.buf', segments: [{ start: 0, end: 9, label: '' }] },
    ]
    const views = { keypad: { kind: 'keypad' as const, pressVar: 'lastKey', bufVar: 'buf' } }
    const el = document.createElement('div')
    renderStateMachineDisplay(el, { lanes: bsLanes, atSeconds: 5.1, views })
    const backspace = el.querySelector('.machines-keypad .backspace')!
    expect(backspace.className).toContain('pressed')
    // no digit key should also be marked pressed
    expect(el.querySelectorAll('.machines-keypad .key.pressed')).toHaveLength(0)
  })

  it('backspace never appears in the boxes — it only empties them', () => {
    const views = { keypad: { kind: 'keypad' as const, bufVar: 'buf' } }
    const el = document.createElement('div')
    renderStateMachineDisplay(el, { lanes, atSeconds: 10, views })   // buf display = '⌫'
    const boxes = [...el.querySelectorAll('.machines-keypad .box')].map(b => b.textContent)
    expect(boxes).toEqual(['', '', '', ''])
  })

  it('renders nothing for a document with no declared views', () => {
    const el = document.createElement('div')
    renderStateMachineDisplay(el, { lanes, atSeconds: 6 })
    expect(el.children).toHaveLength(0)
  })
})

describe('click-to-inspect', () => {
  afterEach(() => {
    document.querySelectorAll('.machines-keypad-inspector').forEach(el => el.remove())
  })

  it('clicking a key (in either view) shows its properties in a popup; clicking elsewhere closes it', () => {
    const views = { keypad: { kind: 'keypad' as const, broken: ['7'], pressVar: 'lastKey', bufVar: 'buf' } }
    const el = document.createElement('div')
    renderStateMachineDisplay(el, { lanes, atSeconds: 6, views })
    const key7 = [...el.querySelectorAll('.machines-keypad .key')].find(k => k.textContent === '7')!

    expect(document.querySelector('.machines-keypad-inspector')).toBeNull()
    key7.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const popup = document.querySelector('.machines-keypad-inspector')
    expect(popup).not.toBeNull()
    expect(popup!.textContent).toContain('Key 7')
    expect(popup!.textContent).toContain('broken: true')

    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(document.querySelector('.machines-keypad-inspector')).toBeNull()
  })

  it('clicking a different key swaps the popup rather than stacking a second one', () => {
    const views = { keypad: { kind: 'keypad' as const, pressVar: 'lastKey', bufVar: 'buf' } }
    const el = document.createElement('div')
    renderStateMachineDisplay(el, { lanes, atSeconds: 6, views })
    const keys = [...el.querySelectorAll('.machines-keypad .key')]
    const key3 = keys.find(k => k.textContent === '3')!
    const key5 = keys.find(k => k.textContent === '5')!

    key3.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    key5.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const popups = document.querySelectorAll('.machines-keypad-inspector')
    expect(popups).toHaveLength(1)
    expect(popups[0]!.textContent).toContain('Key 5')
  })

  it('clicking the panel background (not a key) shows machine-level properties', () => {
    const views = { keypad: { kind: 'keypad' as const, pressVar: 'lastKey', bufVar: 'buf' } }
    const el = document.createElement('div')
    renderStateMachineDisplay(el, { lanes, atSeconds: 6, views })
    const carriage = el.querySelector('.machines-keypad')!
    carriage.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const popup = document.querySelector('.machines-keypad-inspector')
    expect(popup).not.toBeNull()
    expect(popup!.textContent).toContain('Keypad')
    expect(popup!.textContent).toContain('buffer: 42')
  })
})

describe('uniform button color (matches the real device — no per-button colors)', () => {
  it('every key shares the same buttonColor, broken or not', () => {
    const views = { keypad: { kind: 'keypad' as const, broken: ['7'], buttonColor: '#f0f0f0' } }
    const el = document.createElement('div')
    renderStateMachineDisplay(el, { lanes, atSeconds: 0, views })
    const colors = new Set(
      [...el.querySelectorAll('.machines-keypad .key')].map(k => (k as HTMLElement).style.backgroundColor),
    )
    expect(colors.size).toBe(1)
    expect([...colors][0]).toBe('rgb(240, 240, 240)')
  })
})

describe('multi-select', () => {
  afterEach(() => {
    document.querySelectorAll('.machines-keypad-inspector').forEach(el => el.remove())
  })

  function ctrlClick(el: Element) {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true, cancelable: true }))
  }

  it('Ctrl+click toggles a key into the selection and shows a toolbar with a count — plain click still opens the inspector', () => {
    const views = { keypad: { kind: 'keypad' as const } }
    const el = document.createElement('div')
    renderStateMachineDisplay(el, { lanes, atSeconds: 0, views })
    const toolbar = el.querySelector('.machines-keypad .selection-toolbar') as HTMLElement
    expect(toolbar.style.display).toBe('none')

    const key3 = [...el.querySelectorAll('.machines-keypad .key')].find(k => k.textContent === '3')!
    ctrlClick(key3)
    expect(toolbar.style.display).toBe('flex')
    expect(toolbar.textContent).toContain('1 selected')
    expect(document.querySelector('.machines-keypad-inspector')).toBeNull()  // ctrl+click must NOT open the popup

    key3.dispatchEvent(new MouseEvent('click', { bubbles: true }))  // plain click still inspects
    expect(document.querySelector('.machines-keypad-inspector')).not.toBeNull()

    ctrlClick(key3)  // deselect — selection is module-level and must not leak into other tests
  })

  it('the selection persists across re-renders (module-level), and Ctrl+click again deselects', () => {
    // Selection lives in module state, not the DOM — so the NEXT render
    // (the real app re-renders on every atSeconds tick) still reflects it.
    const views = { keypad: { kind: 'keypad' as const } }
    const el = document.createElement('div')
    renderStateMachineDisplay(el, { lanes, atSeconds: 0, views })
    const key5r = [...el.querySelectorAll('.machines-keypad .key')].find(k => k.textContent === '5')!
    ctrlClick(key5r)
    expect((el.querySelector('.machines-keypad .selection-toolbar') as HTMLElement).textContent).toContain('1 selected')

    renderStateMachineDisplay(el, { lanes, atSeconds: 0, views })  // next tick's redraw
    expect((el.querySelector('.machines-keypad .selection-toolbar') as HTMLElement).textContent).toContain('1 selected')

    const key5r2 = [...el.querySelectorAll('.machines-keypad .key')].find(k => k.textContent === '5')!
    ctrlClick(key5r2)
    expect((el.querySelector('.machines-keypad .selection-toolbar') as HTMLElement).style.display).toBe('none')
  })

  it('Copy writes the selected keys\' properties to the clipboard as JSON', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    const views = { keypad: { kind: 'keypad' as const, broken: ['7'] } }
    const el = document.createElement('div')
    renderStateMachineDisplay(el, { lanes, atSeconds: 0, views })
    const key7 = [...el.querySelectorAll('.machines-keypad .key')].find(k => k.textContent === '7')!
    ctrlClick(key7)
    ;(el.querySelector('.machines-keypad .selection-toolbar button') as HTMLElement).click()
    expect(writeText).toHaveBeenCalledTimes(1)
    const payload = JSON.parse(writeText.mock.calls[0]![0] as string)
    // toMatchObject, not toEqual: pinning the default styling constants
    // (color/shape) here would break on any palette tweak with no value.
    expect(payload).toHaveLength(1)
    expect(payload[0]).toMatchObject({ key: 'keypad:7', digit: '7', broken: 'true' })

    ctrlClick(key7)  // deselect — selection is module-level and must not leak into other tests
  })
})

describe('renderEntityButtonWidget', () => {
  const view: StateMachineView = { kind: 'keypad', buttonColor: '#f0f0f0', round: true }

  it('renders a mini key for a button entity with a digit prop', () => {
    const el = renderEntityButtonWidget(document, { type: 'button', props: { digit: 7, broken: false } }, view)!
    expect(el).not.toBeNull()
    expect(el.textContent).toBe('7')
    expect(el.classList.contains('broken')).toBe(false)
  })

  it('dims and titles a broken button', () => {
    const el = renderEntityButtonWidget(document, { type: 'button', props: { digit: 7, broken: true } }, view)!
    expect(el.classList.contains('broken')).toBe(true)
    expect(el.title).toBe('broken')
    expect(el.style.opacity).toBe('0.4')
  })

  it('uses a square border-radius when the view is not round', () => {
    const squareView: StateMachineView = { kind: 'keypad', round: false }
    const el = renderEntityButtonWidget(document, { type: 'button', props: { digit: 3 } }, squareView)!
    expect(el.style.borderRadius).toBe('3px')
  })

  it('returns null for a non-button entity type', () => {
    expect(renderEntityButtonWidget(document, { type: 'rule', props: {} }, view)).toBeNull()
  })

  it('returns null for a button entity with no digit prop', () => {
    expect(renderEntityButtonWidget(document, { type: 'button', props: {} }, view)).toBeNull()
  })
})
