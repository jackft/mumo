// Preferences that belong to the app on this machine, not to a document:
// key bindings, the user's name, registered plugins. On desktop they live
// in the shell's prefs file; in a browser, in localStorage.

import type { UserPluginEntry } from '@mumo/plugin-host'
import type { DesktopAPI } from './desktopApi.js'
import type { KeyBindings } from './keybindings.js'

/** The user's answer for a folder whose plugins were offered, with the
 *  plugin files as they were then (path → content hash): trust is given to
 *  the code that was shown, not to whatever the folder holds later. */
export type PluginDirTrust = { decision: 'always' | 'never'; files: Record<string, string> }

export interface AppPrefsPatch {
  keyBindings?: Partial<KeyBindings>
  userName?: string
  preservePitch?: boolean
  plugins?: UserPluginEntry[]
  trustedPluginDirs?: Record<string, PluginDirTrust>
}

const WEB_KEY = 'mumolia:prefs'

/** Everything stored, unvalidated: each owner reads its own part. */
export async function readAppPrefs(desktop: DesktopAPI | null): Promise<Record<string, unknown>> {
  if (desktop) return desktop.readPrefs()
  const stored = localStorage.getItem(WEB_KEY)
  return stored ? JSON.parse(stored) as Record<string, unknown> : {}
}

/** Merge `patch` into what is stored. Never throws: a preference that could
 *  not be saved is not worth interrupting the user for. */
export async function saveAppPrefs(desktop: DesktopAPI | null, patch: AppPrefsPatch): Promise<void> {
  try {
    if (desktop) {
      const current = await desktop.readPrefs().catch(() => ({}))
      await desktop.writePrefs({ ...current, ...patch })
    } else {
      const stored = localStorage.getItem(WEB_KEY)
      const current: Record<string, unknown> = stored ? JSON.parse(stored) as Record<string, unknown> : {}
      localStorage.setItem(WEB_KEY, JSON.stringify({ ...current, ...patch }))
    }
  } catch { /* see above */ }
}
