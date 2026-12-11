import { describe, it, expect, vi } from 'vitest'
import { renderStatePanel, labelAt } from '../src/index.js'
import type { StateLane } from '@mumo/plugin-api'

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
})
