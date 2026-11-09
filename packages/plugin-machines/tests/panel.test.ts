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
    expect(nowRows).toEqual([['lastKey', '7'], ['buf', ''], ['lastGrounded', '∅']])

    // transitions: all lanes merged, time-ordered, past/future marked
    const log = [...el.querySelectorAll('table.machines-log tr')]
    expect(log.map(r => r.className.trim())).toEqual(['past', 'future', 'future', 'future', 'future'])
    expect(log.map(r => (r.children[0] as HTMLElement).textContent))
      .toEqual(['1.0', '5.0', '5.0', '9.0', '48.0'])
  })

  it('transition rows seek on click', () => {
    const el = document.createElement('div')
    const seek = vi.fn()
    renderStatePanel(el, { lanes, atSeconds: 0, seek })
    const rows = [...el.querySelectorAll('table.machines-log tr.seekable')]
    expect(rows).toHaveLength(5)
    ;(rows[4] as HTMLElement).click()
    expect(seek).toHaveBeenCalledWith(48)
  })

  it('renders the keypad carriage from a machine view', () => {
    const views = { keypad: { kind: 'keypad' as const, broken: ['7'], pressVar: 'lastKey', bufVar: 'buf' } }
    const el = document.createElement('div')
    renderStatePanel(el, { lanes, atSeconds: 6, views })
    const keys = [...el.querySelectorAll('.machines-keypad .key')]
    expect(keys).toHaveLength(9)
    expect(keys.find(k => k.textContent === '7')!.className).toContain('broken')
    const boxes = [...el.querySelectorAll('.machines-keypad .box')].map(b => b.textContent)
    expect(boxes).toEqual(['4', '2', '', ''])                                      // buf@6s = "42"
    // grounding machine has no view → plain table only
    expect(el.querySelectorAll('.machines-keypad')).toHaveLength(1)
  })

  it('press highlight is a 200ms flash, not a persistent state', () => {
    const views = { keypad: { kind: 'keypad' as const, pressVar: 'lastKey', bufVar: 'buf' } }
    const pressedKeyAt = (t: number) => {
      const el = document.createElement('div')
      renderStatePanel(el, { lanes, atSeconds: t, views })
      return [...el.querySelectorAll('.machines-keypad .key.pressed')].map(k => k.textContent)
    }
    expect(pressedKeyAt(5.1)).toEqual(['4'])   // press at 5.0 → lit within the window
    expect(pressedKeyAt(5.19)).toEqual(['4'])  // still inside the 200ms window
    expect(pressedKeyAt(5.3)).toEqual([])      // flash over, key dark
    expect(pressedKeyAt(6)).toEqual([])        // even though lastKey is still "4" in the table
    expect(pressedKeyAt(0.5)).toEqual([])      // initial segment is not a press
  })

  it('backspace never appears in the boxes — it only empties them', () => {
    const views = { keypad: { kind: 'keypad' as const, bufVar: 'buf' } }
    const el = document.createElement('div')
    renderStatePanel(el, { lanes, atSeconds: 10, views })   // buf display = '⌫'
    const boxes = [...el.querySelectorAll('.machines-keypad .box')].map(b => b.textContent)
    expect(boxes).toEqual(['', '', '', ''])
  })

  it('shows an empty message when no machines exist', () => {
    const el = document.createElement('div')
    renderStatePanel(el, { lanes: [], atSeconds: 0 })
    expect(el.querySelector('.machines-empty')?.textContent).toMatch(/No machines/)
  })
})
