// The command registry: one place that knows what "save" does, whichever of
// the menubar, the native menu or a key asked for it.
import { describe, expect, it } from 'vitest'
import { CommandRegistry } from '../src/shell/commands.js'
import { defaultBindings } from '../src/shell/keybindings.js'
import { appMenus, withPluginCommands, type MenuEntry } from '../src/shell/menus.js'

/** As much of a KeyboardEvent as key handling reads. */
function key(key: string, mods: { ctrl?: boolean; alt?: boolean; shift?: boolean } = {}) {
  const event = {
    key, ctrlKey: !!mods.ctrl, altKey: !!mods.alt, shiftKey: !!mods.shift, metaKey: false,
    defaultPrevented: false,
    preventDefault() { event.defaultPrevented = true },
  }
  return event as unknown as KeyboardEvent
}

describe('CommandRegistry', () => {
  it('runs a command by id and reports whether there was one', () => {
    const registry = new CommandRegistry()
    const ran: string[] = []
    registry.register({ id: 'file:save', title: 'Save', run: () => ran.push('save') })
    expect(registry.run('file:save')).toBe(true)
    expect(registry.run('file:nope')).toBe(false)
    expect(ran).toEqual(['save'])
  })

  it('does not run a disabled command', () => {
    const registry = new CommandRegistry()
    let on = false
    let ran = 0
    registry.register({ id: 'collaborate:start', title: 'Collaborate', enabled: () => on, run: () => { ran++ } })
    expect(registry.run('collaborate:start')).toBe(false)
    on = true
    expect(registry.run('collaborate:start')).toBe(true)
    expect(ran).toBe(1)
  })

  it('refuses a second command with the same id, and forgets one that is unregistered', () => {
    const registry = new CommandRegistry()
    const unregister = registry.register({ id: 'a', title: 'A', run: () => {} })
    expect(() => registry.register({ id: 'a', title: 'A again', run: () => {} })).toThrow(/already registered/)
    unregister()
    expect(registry.get('a')).toBeUndefined()
    registry.register({ id: 'a', title: 'A again', run: () => {} })
    expect(registry.get('a')?.title).toBe('A again')
  })

  it('unregistering an old registration leaves its replacement alone', () => {
    const registry = new CommandRegistry()
    const first = registry.register({ id: 'a', title: 'first', run: () => {} })
    first()
    registry.register({ id: 'a', title: 'second', run: () => {} })
    first()
    expect(registry.get('a')?.title).toBe('second')
  })

  it('gives a key to the command bound to it, in the scope asked for', () => {
    const registry = new CommandRegistry()
    const ran: string[] = []
    registry.registerAll([
      { id: 'file:save', title: 'Save', binding: 'save', run: () => ran.push('save') },
      { id: 'playback:toggle', title: 'Play', binding: 'play_pause', keyScope: 'outside-text', run: () => ran.push('play') },
    ])
    const bindings = defaultBindings()
    const save = key('s', { ctrl: true })
    expect(registry.handleKey(save, 'global', bindings)).toBe(true)
    expect(save.defaultPrevented).toBe(true)
    // Space is bound, but not in the global scope: typing a space must type.
    const space = key(' ')
    expect(registry.handleKey(space, 'global', bindings)).toBe(false)
    expect(space.defaultPrevented).toBe(false)
    expect(registry.handleKey(space, 'outside-text', bindings)).toBe(true)
    expect(ran).toEqual(['save', 'play'])
  })

  it('follows the user\'s bindings, not the defaults', () => {
    const registry = new CommandRegistry()
    let ran = 0
    registry.register({ id: 'file:save', title: 'Save', binding: 'save', run: () => { ran++ } })
    const bindings = { ...defaultBindings(), save: 'ctrl+shift+s' }
    expect(registry.handleKey(key('s', { ctrl: true }), 'global', bindings)).toBe(false)
    expect(registry.handleKey(key('S', { ctrl: true, shift: true }), 'global', bindings)).toBe(true)
    expect(ran).toBe(1)
  })

  it('an unbound action (empty combo) matches no key', () => {
    const registry = new CommandRegistry()
    let ran = 0
    registry.register({ id: 'view:toggleInspector', title: 'Tool panel', binding: 'toggle_inspector', run: () => { ran++ } })
    // A lone modifier normalizes to '' — which is also what "unbound" is.
    expect(registry.handleKey(key('Control', { ctrl: true }), 'global', defaultBindings())).toBe(false)
    expect(ran).toBe(0)
  })

  it('a fixed alias key runs the command too', () => {
    const registry = new CommandRegistry()
    let ran = 0
    registry.register({ id: 'playback:speedUp', title: 'Speed up', binding: 'speed_up', alsoKey: e => e.ctrlKey && e.key === '+', run: () => { ran++ } })
    expect(registry.handleKey(key('+', { ctrl: true, shift: true }), 'global', defaultBindings())).toBe(true)
    expect(ran).toBe(1)
  })

  it('every matching command runs, in registration order, until an exclusive one', () => {
    const registry = new CommandRegistry()
    const ran: string[] = []
    const bindings = { ...defaultBindings(), save: 'x', speed_up: 'x', play_pause_global: 'x', toggle_inspector: 'x' }
    registry.registerAll([
      { id: 'a', title: 'a', binding: 'save', run: () => ran.push('a') },
      { id: 'b', title: 'b', binding: 'speed_up', run: () => ran.push('b') },
      { id: 'c', title: 'c', binding: 'play_pause_global', keyExclusive: true, run: () => ran.push('c') },
      { id: 'd', title: 'd', binding: 'toggle_inspector', run: () => ran.push('d') },
    ])
    expect(registry.handleKey(key('x'), 'global', bindings)).toBe('exclusive')
    expect(ran).toEqual(['a', 'b', 'c'])
  })

  it('with firstOnly, only the first matching command runs', () => {
    const registry = new CommandRegistry()
    const ran: string[] = []
    const bindings = { ...defaultBindings(), play: 'x', pause: 'x' }
    registry.registerAll([
      { id: 'a', title: 'a', binding: 'play', keyScope: 'outside-text', run: () => ran.push('a') },
      { id: 'b', title: 'b', binding: 'pause', keyScope: 'outside-text', run: () => ran.push('b') },
    ])
    expect(registry.handleKey(key('x'), 'outside-text', bindings, { firstOnly: true })).toBe(true)
    expect(ran).toEqual(['a'])
  })

  it('a disabled command ignores its key and leaves the key alone', () => {
    const registry = new CommandRegistry()
    registry.register({ id: 'file:save', title: 'Save', binding: 'save', enabled: () => false, run: () => { throw new Error('ran') } })
    const event = key('s', { ctrl: true })
    expect(registry.handleKey(event, 'global', defaultBindings())).toBe(false)
    expect(event.defaultPrevented).toBe(false)
  })
})

describe('appMenus', () => {
  const commandsIn = (entries: MenuEntry[]): string[] => entries.flatMap(entry =>
    entry.type === 'separator' || entry.type === 'label' ? [] : [
      ...(entry.command ? [entry.command] : []),
      ...(entry.tickedWhenAll ?? []),
      ...commandsIn(entry.submenu ?? []),
    ])

  it('leaves out what the embedding page turned off', () => {
    const all = appMenus({ fileOpen: true, collab: true, dev: true, mac: false })
    const bare = appMenus({ fileOpen: false, collab: false, dev: false, mac: false })
    const fileOf = (menus: typeof all) => commandsIn(menus.find(menu => menu.id === 'file')!.entries)
    expect(fileOf(all)).toEqual(expect.arrayContaining(['file:open', 'file:openTemplate', 'tracks:importCOCO', 'collaborate:start']))
    for (const gone of ['file:open', 'file:openTemplate', 'tracks:importCOCO', 'collaborate:start']) expect(fileOf(bare)).not.toContain(gone)
    expect(all.map(menu => menu.id)).toContain('debug')
    expect(bare.map(menu => menu.id)).not.toContain('debug')
  })

  it('never puts two separators together or one at an edge', () => {
    for (const fileOpen of [true, false]) for (const collab of [true, false]) {
      const check = (entries: MenuEntry[], where: string): void => {
        entries.forEach((entry, i) => {
          if (entry.type === 'separator') {
            expect(i, `${where}: separator first`).toBeGreaterThan(0)
            expect(i, `${where}: separator last`).toBeLessThan(entries.length - 1)
            expect(entries[i + 1]?.type, `${where}: doubled separator`).not.toBe('separator')
          } else if (entry.type !== 'label' && entry.submenu) check(entry.submenu, `${where} ▸ ${entry.label ?? entry.command}`)
        })
      }
      for (const menu of appMenus({ fileOpen, collab, dev: true, mac: false })) check(menu.entries, menu.title)
    }
  })

  it('lists a plugin\'s command at the end of the menu it names, and nowhere otherwise', () => {
    const menus = appMenus({ fileOpen: true, collab: true, dev: false, mac: false })
    const merged = withPluginCommands(menus, [
      { id: 'stamp', menu: 'selection' },
      { id: 'hotkey-only' },
      { id: 'lost', menu: 'no-such-menu' },
      { id: 'sneaky', menu: 'help' },
    ])
    const selection = merged.find(menu => menu.id === 'selection')!.entries
    expect(selection.slice(-2)).toEqual([{ type: 'separator' }, { command: 'plugin:stamp' }])
    const everything = merged.flatMap(menu => commandsIn(menu.entries))
    expect(everything.filter(id => id.startsWith('plugin:'))).toEqual(['plugin:stamp'])
    // Menus no plugin added to are the very same objects: nothing re-renders.
    expect(merged.find(menu => menu.id === 'file')).toBe(menus.find(menu => menu.id === 'file'))
  })

  it('keeps the menu open after a plugin\'s on/off command, as for the app\'s own', () => {
    const menus = appMenus({ fileOpen: true, collab: true, dev: false, mac: false })
    const merged = withPluginCommands(menus, [
      { id: 'toggle', menu: 'view', checked: () => true },
      { id: 'act', menu: 'view' },
    ])
    const view = merged.find(menu => menu.id === 'view')!.entries
    expect(view.slice(-2)).toEqual([{ command: 'plugin:toggle', keepOpen: true }, { command: 'plugin:act' }])
  })
})
