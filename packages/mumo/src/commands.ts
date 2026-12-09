// The app's commands: everything the user can invoke by name — from the
// menubar, the desktop shell's native menu, or a key.
//
// A command says WHAT happens; the three triggers only say WHEN. Each used
// to carry its own copy of the behaviour (a menubar button, a `switch` on
// the native menu action, a branch of the window keydown handler), so a
// change to "save" had to be made three times. Now each trigger looks the
// command up here and runs it.
//
// Features register their own commands (`register` returns the way to take
// them out again); nothing in this file knows what any command does.

import type { ActionId, KeyBindings } from './keybindings.js'
import { normalizeKeyEvent } from './keybindings.js'

/** Where a command's key applies.
 *   · `global`       — anywhere, including while typing in the transcript;
 *   · `global-late`  — anywhere, but only once Escape has had its chance
 *                      to dismiss a menu or dialog;
 *   · `outside-text` — only when focus is not in a text field (so a bare
 *                      letter or Space can be a shortcut). */
export type KeyScope = 'global' | 'global-late' | 'outside-text'

export interface AppCommand {
  /** Stable id, `area:name` (e.g. `file:save`). The native menu sends these. */
  id: string
  /** What a menu shows. */
  title: string
  /** What a menu shows when that changes with the app's state (e.g. the
   *  name of the file Save will write). Default: `title`. */
  label?(): string
  run(): void
  /** The user-rebindable key action that invokes this command (see
   *  keybindings.ts); its current combo comes from the user's bindings. */
  binding?: ActionId
  /** Where `binding` applies. Default `global`. */
  keyScope?: KeyScope
  /** A key that invokes the command besides its binding (a fixed alias). */
  alsoKey?(e: KeyboardEvent): boolean
  /** Once this command has handled a key, no later command sees that key. */
  keyExclusive?: boolean
  /** Whether the command can run now. Default: always. A disabled command
   *  is greyed in menus and ignores its key. */
  enabled?(): boolean
  /** For a toggle: whether it is on (menus draw a check mark). */
  checked?(): boolean
}

export type Unregister = () => void

export class CommandRegistry {
  // Insertion order is the order keys are tried in (see `handleKey`).
  private readonly commands = new Map<string, AppCommand>()

  register(command: AppCommand): Unregister {
    if (this.commands.has(command.id)) throw new Error(`command '${command.id}' is already registered`)
    this.commands.set(command.id, command)
    return () => { if (this.commands.get(command.id) === command) this.commands.delete(command.id) }
  }

  registerAll(commands: readonly AppCommand[]): Unregister {
    const undo = commands.map(command => this.register(command))
    return () => { for (const unregister of undo) unregister() }
  }

  get(id: string): AppCommand | undefined {
    return this.commands.get(id)
  }

  /** Run a command by id. False when there is no such command or it is
   *  disabled. */
  run(id: string): boolean {
    const command = this.commands.get(id)
    if (!command || command.enabled?.() === false) return false
    command.run()
    return true
  }

  /** Give a key press to the commands of one scope, in registration order.
   *  Every command whose key matches runs (and the key's default action is
   *  prevented) until one that is `keyExclusive`. Returns `'exclusive'`
   *  when such a command ran — the caller should look no further — else
   *  whether any command ran at all. */
  handleKey(e: KeyboardEvent, scope: KeyScope, bindings: KeyBindings, opts: { firstOnly?: boolean } = {}): 'exclusive' | boolean {
    const combo = normalizeKeyEvent(e)
    let handled = false
    for (const command of this.commands.values()) {
      if ((command.keyScope ?? 'global') !== scope) continue
      const bound = command.binding !== undefined && !!combo && combo === bindings[command.binding]
      if (!bound && !command.alsoKey?.(e)) continue
      if (command.enabled?.() === false) continue
      e.preventDefault()
      command.run()
      handled = true
      if (command.keyExclusive) return 'exclusive'
      if (opts.firstOnly) return true
    }
    return handled
  }
}
