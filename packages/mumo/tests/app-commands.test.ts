// The app's command table against its menus: a menu row names a command by
// id, so a typo or a removed command would leave a dead row.
import { describe, expect, it } from 'vitest'
import type * as Y from 'yjs'
import { registerAppCommands } from '../src/shell/appCommands.svelte.js'
import { CommandRegistry } from '../src/shell/commands.js'
import type { Controllers } from '../src/controllers.js'
import type { FileController } from '../src/document/fileController.js'
import { ACTION_DEFS } from '../src/shell/keybindings.js'
import { appMenus, type MenuEntry } from '../src/shell/menus.js'
import { inert, makeSession } from './helpers/session.js'

function registered() {
  const commands = new CommandRegistry()
  const session = makeSession()
  registerAppCommands(session, inert<Controllers>(), {
    commands,
    filecontroller: inert<FileController>(),
    undoManager: inert<Y.UndoManager>(),
    createTextletFromSelection: () => {},
    toggleLoop: () => {},
    snapModes: ['all'],
  })
  return { commands, session }
}

function commandIds(entries: MenuEntry[], out: string[] = []): string[] {
  for (const entry of entries) {
    if (entry.type === 'separator' || entry.type === 'label') continue
    if (entry.command) out.push(entry.command)
    for (const id of entry.tickedWhenAll ?? []) out.push(id)
    if (entry.submenu) commandIds(entry.submenu, out)
  }
  return out
}

describe('app commands', () => {
  it('every menu row runs a command that exists', () => {
    const { commands } = registered()
    for (const mac of [false, true]) {
      const menus = appMenus({ fileOpen: true, collab: true, dev: true, mac })
      const missing = menus.flatMap(menu => commandIds(menu.entries)).filter(id => !commands.get(id))
      expect(missing).toEqual([])
    }
  })

  it('every command bound to a key names a real key binding', () => {
    const { commands } = registered()
    const actions = new Set<string>(ACTION_DEFS.map(def => def.id))
    const menus = appMenus({ fileOpen: true, collab: true, dev: true, mac: false })
    for (const id of menus.flatMap(menu => commandIds(menu.entries))) {
      const binding = commands.get(id)?.binding
      if (binding) expect(actions.has(binding), `${id} → ${binding}`).toBe(true)
    }
  })

  it('a view toggle flips the view state it reports', () => {
    const { commands, session } = registered()
    const toggle = commands.get('view:toggleGlosses')
    expect(toggle?.checked?.()).toBe(false)
    commands.run('view:toggleGlosses')
    expect(session.view.showGlosses).toBe(true)
    expect(toggle?.checked?.()).toBe(true)
  })
})
