import { describe, expect, it } from 'vitest'
import { eventKey, formatCombo, normalizeKeyEvent } from '../src/shell/keybindings.js'

const press = (init: Partial<KeyboardEvent>): KeyboardEvent =>
  ({ key: '', code: '', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...init }) as KeyboardEvent

describe('Alt shortcuts on a Mac', () => {
  it('reads the key by where it is, since Option changes what it types', () => {
    // Option+A types "å"; Option+E starts an accent ("Dead").
    expect(normalizeKeyEvent(press({ key: 'å', code: 'KeyA', altKey: true }), true)).toBe('alt+a')
    expect(normalizeKeyEvent(press({ key: 'Dead', code: 'KeyE', altKey: true }), true)).toBe('alt+e')
    expect(normalizeKeyEvent(press({ key: 'Å', code: 'KeyA', altKey: true, shiftKey: true }), true)).toBe('alt+shift+a')
    expect(normalizeKeyEvent(press({ key: '÷', code: 'Slash', altKey: true }), true)).toBe('alt+/')
    expect(normalizeKeyEvent(press({ key: '¡', code: 'Digit1', altKey: true }), true)).toBe('alt+1')
  })

  it('leaves keys that Option does not change, and presses without Option, as they are', () => {
    expect(normalizeKeyEvent(press({ key: 'ArrowRight', code: 'ArrowRight', altKey: true }), true)).toBe('alt+arrowright')
    expect(normalizeKeyEvent(press({ key: 'a', code: 'KeyA' }), true)).toBe('a')
    expect(normalizeKeyEvent(press({ key: 'Alt', code: 'AltLeft', altKey: true }), true)).toBe('')
    // A keyboard layout's own letters are kept: the physical key only matters with Option.
    expect(eventKey(press({ key: 'q', code: 'KeyA' }), true)).toBe('q')
  })

  it('elsewhere reads the key as typed', () => {
    expect(normalizeKeyEvent(press({ key: 'a', code: 'KeyA', altKey: true }), false)).toBe('alt+a')
    expect(normalizeKeyEvent(press({ key: 'q', code: 'KeyA', altKey: true }), false)).toBe('alt+q')
  })

  it('is written with the Mac signs there, and spelled out elsewhere', () => {
    expect(formatCombo('alt+a', true)).toBe('⌥A')
    expect(formatCombo('alt+shift+enter', true)).toBe('⌥⇧Enter')
    expect(formatCombo('ctrl+shift+ ', true)).toBe('⌃⇧Space')
    expect(formatCombo('alt+arrowright', true)).toBe('⌥→')
    expect(formatCombo('alt+a', false)).toBe('Alt+A')
    expect(formatCombo('', true)).toBe('—')
  })
})
