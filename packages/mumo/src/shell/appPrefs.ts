// Preferences that belong to the app on this machine, not to a document:
// key bindings, the user's name, registered plugins, and what the View menu
// shows. On desktop they live
// in the shell's prefs file; in a browser, in localStorage.

import type { UserPluginEntry } from '@mumo/plugin-host'
import { setRepresentationsVisible } from '@mumo/editor'
import type { DesktopAPI } from '../desktopApi.js'
import { defaultBindings, mergeBindings } from './keybindings.js'
import type { KeyBindings } from './keybindings.js'
import type { Session } from '../session.svelte.js'
import type { createUserPlugins } from '../plugins/userPlugins.svelte.js'

/** The View menu's switches that are the user's taste, and so are
 *  remembered. (Glosses and utterance tier names are not: they come on by
 *  themselves when a document has something to show there.) */
const VIEW_FLAGS = ['showStartTime', 'showEndTime', 'showRepresentations', 'showTextlets', 'showLeftGuide', 'showSepGuide', 'showRightGuide'] as const
export type ViewPrefs = Partial<Record<typeof VIEW_FLAGS[number], boolean>>

/** What the View menu shows now, for remembering. */
export function viewPrefsOf(view: Session['view']): ViewPrefs {
  const prefs: ViewPrefs = {}
  for (const flag of VIEW_FLAGS) prefs[flag] = view[flag]
  return prefs
}

/** Put remembered View menu choices into effect. */
function applyViewPrefs(view: Session['view'], stored: unknown): void {
  if (typeof stored !== 'object' || stored === null) return
  const prefs = stored as Record<string, unknown>
  for (const flag of VIEW_FLAGS) {
    const value = prefs[flag]
    if (typeof value === 'boolean') view[flag] = value
  }
  view.showGuides = view.showLeftGuide || view.showSepGuide || view.showRightGuide
  setRepresentationsVisible(view.showRepresentations)
}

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
  view?: ViewPrefs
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

/** Read what is stored and put it into effect: key bindings, the user's
 *  registered plugins and, on desktop, the user's name and pitch setting. */
export async function loadAppPrefs(session: Session, userPlugins: ReturnType<typeof createUserPlugins>): Promise<void> {
  const { desktop, view } = session
  try {
    const stored = await readAppPrefs(desktop)
    if (stored.keyBindings && typeof stored.keyBindings === 'object') {
      view.keyBindings = mergeBindings(defaultBindings(), stored.keyBindings)
    }
    userPlugins.loadPrefs(stored)
    applyViewPrefs(view, stored.view)
    if (desktop) {
      // Persist userName / preservePitch to/from prefs.json in Electron
      if (typeof stored.userName === 'string') {
        localStorage.setItem('mumolia:userName', stored.userName)
        view.myAuthorId = stored.userName
      } else if (view.myAuthorId !== 'Anonymous') {
        void saveAppPrefs(desktop, { userName: view.myAuthorId })
      }
      if (typeof stored.preservePitch === 'boolean') {
        view.mediaPreservePitch = stored.preservePitch
      }
    }
  } catch { /* unreadable preferences: start with the defaults */ }
}
