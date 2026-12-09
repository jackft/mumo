// User plugins: code the user adds at runtime, without rebuilding the app.
//
// Three levels of configuration:
//  · MACHINE — the registry kept in the app's preferences, managed in the
//    Plugins… dialog;
//  · ENVIRONMENT — a trusted project folder's mumo.plugins.json, synced
//    when a document is opened (desktop only);
//  · PROJECT — a document names the plugin IDS it needs. Those are only
//    ever reported as missing, never loaded on the document's say-so (see
//    the safety rule in @mumo/plugin-host's userPlugins.ts).

import { UserPluginManager, pluginUrlForPath, importFromSource } from '@mumo/plugin-host'
import type { UserPluginStatus, UserPluginEntry, PluginHost } from '@mumo/plugin-host'
import type { PluginDirTrust, AppPrefsPatch } from './appPrefs.js'
import { askConfirm } from './ask.svelte.js'
import type { Session } from './session.svelte.js'

export interface UserPluginsDeps {
  readonly pluginHost: PluginHost
  /** Write part of the app's preferences. */
  readonly savePrefs: (patch: AppPrefsPatch) => Promise<void>
  /** A plugin loaded, failed or was removed. */
  readonly onStatusChange: () => void
}

export function createUserPlugins(session: Session, app: UserPluginsDeps) {
  const { desktop } = session
  const { pluginHost } = app

  const PLUGIN_SRC_KEY = (key: string) => `mumolia:plugin-src:${key}`
  let dialogOpen = $state(false)
  let statuses = $state<UserPluginStatus[]>([])
  // The machine's registered plugins and the per-folder trust decisions, as
  // read from the app's preferences at startup.
  let _userPluginEntries: UserPluginEntry[] = []
  let _trustedPluginDirs: Record<string, PluginDirTrust> = {}
  /** Take the plugin registry and folder trust out of the stored
   *  preferences (ignoring anything malformed). */
  function loadPrefs(stored: Record<string, unknown>): void {
    if (Array.isArray(stored.plugins)) {
      _userPluginEntries = (stored.plugins as UserPluginEntry[]).filter(e => e && typeof e.key === 'string')
    }
    if (stored.trustedPluginDirs && typeof stored.trustedPluginDirs === 'object') {
      _trustedPluginDirs = Object.fromEntries(Object.entries(stored.trustedPluginDirs as Record<string, Partial<PluginDirTrust> | string>)
        .flatMap(([dir, trust]) => typeof trust === 'object' && (trust.decision === 'always' || trust.decision === 'never')
          ? [[dir, { decision: trust.decision, files: trust.files ?? {} }]] : []))
    }
  }
  /** Load every registered plugin (once, at startup, after the preferences
   *  have been read). */
  function loadRegistered(): Promise<void> {
    return manager.loadAll(_userPluginEntries)
  }
  const manager = new UserPluginManager({
    host: pluginHost,
    importModule: (entry, bust) => {
      // Desktop: the plugin:// privileged scheme (main process serves ONLY
      // registered/trusted paths). Web: the source text stored at Add time,
      // via a blob-URL import (the web build has no CSP).
      if (desktop !== null && entry.path) return import(/* @vite-ignore */ pluginUrlForPath(entry.path, bust))
      const src = localStorage.getItem(PLUGIN_SRC_KEY(entry.key))
      if (!src) return Promise.reject(new Error('stored plugin source missing — Remove the plugin and add it again'))
      return importFromSource(src)
    },
    persist: (entries) => app.savePrefs({ plugins: entries }),
    onStatusChange: (s) => { statuses = s; app.onStatusChange() },
  })

  async function addPlugin(): Promise<void> {
    const picked = await session.platform.openTextFile(['js', 'mjs'], 'mumo plugin')
    if (!picked) return
    const entry: UserPluginEntry = {
      key: crypto.randomUUID(), name: picked.name, enabled: true,
      ...(picked.path ? { path: picked.path } : {}),
    }
    // Web has no persistent path — the source itself is the registration,
    // in its own key so a large plugin never rides along in the prefs blob.
    if (!picked.path) localStorage.setItem(PLUGIN_SRC_KEY(entry.key), picked.text)
    await manager.add(entry)
  }

  async function reloadPlugin(key: string): Promise<void> {
    const entry = manager.machineEntries().find(e => e.key === key)
    if (entry && !entry.path) {
      // Web: no file handle to re-read — re-pick to pull in the edited file.
      const picked = await session.platform.openTextFile(['js', 'mjs'], 'mumo plugin')
      if (!picked) return
      localStorage.setItem(PLUGIN_SRC_KEY(key), picked.text)
    }
    await manager.reload(key)
  }

  async function removePlugin(key: string): Promise<void> {
    localStorage.removeItem(PLUGIN_SRC_KEY(key))
    await manager.remove(key)
  }

  /** ENVIRONMENT level: sync the current document's project-directory
   *  plugins (mumo.plugins.json next to the opened file). Desktop only —
   *  the web build has no directory context. Trust is per-directory,
   *  explicit, and remembered ('always'/'never' in prefs); only after trust
   *  are the manifest's files allowlisted in the main process and loaded. */
  async function syncEnvPlugins(docPath: string | null | undefined): Promise<void> {
    const api = desktop
    if (!api) return
    if (!docPath) { await manager.syncEnv([]); return }
    const sep = docPath.includes('\\') ? '\\' : '/'
    const dir = docPath.slice(0, docPath.lastIndexOf(sep))
    const found = await api.pluginsScanEnv(dir)
    if (found.length === 0) { await manager.syncEnv([]); return }
    const files = Object.fromEntries(found.map(f => [f.path, f.hash]))
    const trust = _trustedPluginDirs[dir]
    const sameFiles = trust !== undefined
      && Object.keys(files).length === Object.keys(trust.files).length
      && Object.entries(files).every(([path, hash]) => hash !== '' && trust.files[path] === hash)
    let decision = trust?.decision
    // Ask the first time, and again when the code is no longer the code
    // that was trusted. (A "don't load" stands whatever the files become.)
    if (trust === undefined || (trust.decision === 'always' && !sameFiles)) {
      const list = found.map(f => `• ${f.name}\n   ${f.path}`).join('\n')
      const ok = await askConfirm(
        (trust ? 'The plugins in this folder have changed since you chose to load them.\n\n' : '') +
        `The document's folder provides ${found.length === 1 ? 'a plugin' : `${found.length} plugins`}:\n\n${list}\n\n` +
        `Load ${found.length === 1 ? 'it' : 'them'}? A plugin is code: it runs with full access to the app and to every document you open. ` +
        `Only load plugins from people you trust. Your choice is remembered for this folder until the files change (see Plugins…).`,
        { title: trust ? 'Plugins changed — load them?' : 'Load plugins from this folder?', confirmLabel: 'Load plugins', cancelLabel: 'Don’t load' },
      )
      decision = ok ? 'always' : 'never'
      _trustedPluginDirs = { ..._trustedPluginDirs, [dir]: { decision, files } }
      void app.savePrefs({ trustedPluginDirs: _trustedPluginDirs })
    }
    if (decision !== 'always') { await manager.syncEnv([]); return }
    await api.pluginsAllowEnv(found.map(f => f.path))
    await manager.syncEnv(found.map(f => ({ key: f.path, name: f.name, path: f.path, enabled: true })))
  }

  /** "Revoke folder trust" in the Plugins dialog — forgets the decision and
   *  unloads that directory's plugins immediately. */
  function revokeDirTrust(dir: string): void {
    const { [dir]: _dropped, ...rest } = _trustedPluginDirs
    _trustedPluginDirs = rest
    void app.savePrefs({ trustedPluginDirs: _trustedPluginDirs })
    void manager.syncEnv([])
  }

  return {
    get dialogOpen() { return dialogOpen },
    set dialogOpen(value) { dialogOpen = value },
    get statuses() { return statuses },
    loadPrefs,
    loadRegistered,
    manager,
    addPlugin,
    reloadPlugin,
    removePlugin,
    syncEnvPlugins,
    revokeDirTrust,
  }
}
