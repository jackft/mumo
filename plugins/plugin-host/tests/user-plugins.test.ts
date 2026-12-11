// UserPluginManager against the REAL PluginHost + AnnotationStore (same
// harness as plugin-host.test.ts) with an injected fake importer — the only
// piece faked is the dynamic-import mechanism itself (blob/plugin:// URLs
// don't exist under vitest; the real importers are two-liners wired in
// App.svelte and the plugin:// path was verified by the electron spike).
import { readFileSync } from 'node:fs'
import { describe, it, expect, vi } from 'vitest'
import { AnnotationStore } from '@mumo/core'
import type { TimeApi } from '@mumo/plugin-api'
import { PluginHost } from '../src/host.js'
import {
  UserPluginManager, installPluginModules, validateUserPlugin, pluginUrlForPath,
  type UserPluginEntry, type UserPluginStatus,
} from '../src/userPlugins.js'
import { moduleShimSource, rewritePluginImports } from '../src/pluginModules.js'

const fakeTime: TimeApi = { now: () => 0, seek: () => {}, onTick: () => () => {} }

const entry = (key: string, over: Partial<UserPluginEntry> = {}): UserPluginEntry =>
  ({ key, name: key, enabled: true, ...over })

/** A "module" the fake importer returns — the same shape a real ESM import yields. */
const moduleOf = (factory: unknown) => ({ default: factory })

function makeManager(modules: Record<string, unknown>) {
  const store = new AnnotationStore()
  const host = new PluginHost(store, fakeTime)
  let statuses: UserPluginStatus[] = []
  const persist = vi.fn()
  const importModule = vi.fn(async (e: UserPluginEntry, _bust: number) => {
    const mod = modules[e.key]
    if (mod instanceof Error) throw mod
    return mod
  })
  const manager = new UserPluginManager({
    host, importModule, persist,
    onStatusChange: (s) => { statuses = s },
  })
  return { manager, host, store, persist, importModule, statuses: () => statuses }
}

/** A minimal well-formed plugin factory contributing one lane. */
const goodFactory = (id: string) => () => {
  return {
    id, apiVersion: 3,
    activate(ctx: { ui: { registerLaneProvider(p: () => unknown[]): () => void } }) {
      ctx.ui.registerLaneProvider(() => [{ id: `${id}:lane`, label: id, segments: [] }])
    },
  }
}

describe('validateUserPlugin', () => {
  it('rejects a module with no usable default export, with a dialog-ready message', () => {
    expect(() => validateUserPlugin({})).toThrow(/export default.*plugin/)
    expect(() => validateUserPlugin({ default: 42 })).toThrow(/export default.*plugin/)
  })

  it('accepts a plugin object as well as a function returning one', () => {
    const plugin = { id: 'direct', apiVersion: 3, activate() {} }
    expect(validateUserPlugin({ default: plugin })).toBe(plugin)
    expect(validateUserPlugin({ default: () => plugin })).toBe(plugin)
  })

  it('surfaces a throwing default export', () => {
    expect(() => validateUserPlugin(moduleOf(() => { throw new Error('boom') })))
      .toThrow(/default export threw: boom/)
  })

  it('refuses a plugin written for another version of the contract, or none', () => {
    expect(() => validateUserPlugin({ default: { id: 'old', activate() {} } })).toThrow(/does not declare an apiVersion/)
    expect(() => validateUserPlugin({ default: { id: 'old', apiVersion: 0, activate() {} } }))
      .toThrow(/written for plugin API version 0; this app provides version 3/)
  })

  it('rejects a factory returning the wrong shape', () => {
    expect(() => validateUserPlugin(moduleOf(() => null))).toThrow(/non-empty string `id`/)
    expect(() => validateUserPlugin(moduleOf(() => ({ id: '' })))).toThrow(/non-empty string `id`/)
    expect(() => validateUserPlugin(moduleOf(() => ({ id: 'x' })))).toThrow(/no activate/)
    expect(() => validateUserPlugin({ default: { id: '' } })).toThrow(/non-empty string `id`/)
  })
})

describe('UserPluginManager', () => {
  it('loads enabled entries, skips disabled ones (status: disabled)', async () => {
    const { manager, host, statuses } = makeManager({
      a: moduleOf(goodFactory('plugin-a')),
      b: moduleOf(goodFactory('plugin-b')),
    })
    await manager.loadAll([entry('a'), entry('b', { enabled: false })])
    expect(host.activeIds()).toEqual(['plugin-a'])
    expect(host.lanes().map(l => l.id)).toEqual(['plugin-a:lane'])
    expect(statuses().find(s => s.key === 'a')?.state).toBe('loaded')
    expect(statuses().find(s => s.key === 'b')?.state).toBe('disabled')
  })

  it('an import failure is an error status, never a throw out of loadAll', async () => {
    const { manager, host, statuses } = makeManager({
      bad: new Error('ENOENT: no such file'),
      good: moduleOf(goodFactory('good')),
    })
    await manager.loadAll([entry('bad'), entry('good')])
    expect(statuses().find(s => s.key === 'bad')).toMatchObject({ state: 'error', error: expect.stringContaining('ENOENT') })
    expect(host.activeIds()).toEqual(['good'])
  })

  it('a duplicate id (e.g. vs an already-active plugin) is an error status; the first stays healthy', async () => {
    const { manager, host, statuses } = makeManager({
      first: moduleOf(goodFactory('same-id')),
      second: moduleOf(goodFactory('same-id')),
    })
    await manager.loadAll([entry('first'), entry('second')])
    expect(statuses().find(s => s.key === 'second')).toMatchObject({ state: 'error', error: expect.stringContaining('already active') })
    expect(host.activeIds()).toEqual(['same-id'])
    expect(host.lanes()).toHaveLength(1)
  })

  it('a plugin whose activate throws gets an error status and leaves no surfaces (host auto-deactivates)', async () => {
    const { manager, host, statuses } = makeManager({
      t: moduleOf(() => ({
        id: 'thrower', apiVersion: 3,
        activate(ctx: { ui: { registerLaneProvider(p: () => unknown[]): () => void } }) {
          ctx.ui.registerLaneProvider(() => [{ id: 'thrower:lane', label: 'x', segments: [] }])
          throw new Error('activation failure')
        },
      })),
    })
    await manager.loadAll([entry('t')])
    expect(statuses().find(s => s.key === 't')).toMatchObject({ state: 'error', error: expect.stringContaining('activate') })
    expect(host.activeIds()).toEqual([])
    expect(host.lanes()).toHaveLength(0)
  })

  it('add persists BEFORE importing (desktop allowlist ordering)', async () => {
    const order: string[] = []
    const store = new AnnotationStore()
    const host = new PluginHost(store, fakeTime)
    const manager = new UserPluginManager({
      host,
      importModule: async () => { order.push('import'); return moduleOf(goodFactory('p')) },
      persist: () => { order.push('persist') },
      onStatusChange: () => {},
    })
    await manager.add(entry('p'))
    expect(order).toEqual(['persist', 'import'])
    expect(host.activeIds()).toEqual(['p'])
  })

  it('reload deactivates, bumps the bust counter, and swaps in the re-imported implementation', async () => {
    let version = 1
    const busts: number[] = []
    const store = new AnnotationStore()
    const host = new PluginHost(store, fakeTime)
    const manager = new UserPluginManager({
      host,
      importModule: async (_e, bust) => { busts.push(bust); return moduleOf(goodFactory(`p-v${version}`)) },
      persist: () => {},
      onStatusChange: () => {},
    })
    await manager.loadAll([entry('p')])
    expect(host.activeIds()).toEqual(['p-v1'])
    version = 2
    await manager.reload('p')
    expect(host.activeIds()).toEqual(['p-v2'])  // old deactivated, new active
    expect(busts).toEqual([0, 1])               // cache-bust advanced
  })

  it('setEnabled(false) deactivates and persists; re-enabling reloads', async () => {
    const { manager, host, persist } = makeManager({ p: moduleOf(goodFactory('p')) })
    await manager.loadAll([entry('p')])
    await manager.setEnabled('p', false)
    expect(host.activeIds()).toEqual([])
    expect(persist).toHaveBeenCalled()
    await manager.setEnabled('p', true)
    expect(host.activeIds()).toEqual(['p'])
  })

  it('remove deactivates, drops the entry + status, and persists', async () => {
    const { manager, host, statuses } = makeManager({ p: moduleOf(goodFactory('p')) })
    await manager.loadAll([entry('p')])
    await manager.remove('p')
    expect(host.activeIds()).toEqual([])
    expect(statuses()).toHaveLength(0)
    expect(manager.machineEntries()).toHaveLength(0)
  })

  it('syncEnv loads a trusted directory\'s plugins and swaps them on document switch; machine plugins untouched', async () => {
    const { manager, host } = makeManager({
      m: moduleOf(goodFactory('machine-plugin')),
      '/projA/plugins/a.js': moduleOf(goodFactory('env-a')),
      '/projB/plugins/b.js': moduleOf(goodFactory('env-b')),
    })
    await manager.loadAll([entry('m')])
    await manager.syncEnv([entry('/projA/plugins/a.js', { path: '/projA/plugins/a.js' })])
    expect(host.activeIds().sort()).toEqual(['env-a', 'machine-plugin'])
    // switch to a document in a different project directory
    await manager.syncEnv([entry('/projB/plugins/b.js', { path: '/projB/plugins/b.js' })])
    expect(host.activeIds().sort()).toEqual(['env-b', 'machine-plugin'])
    // and to a document with no env plugins at all
    await manager.syncEnv([])
    expect(host.activeIds()).toEqual(['machine-plugin'])
  })

  it('an env plugin colliding with an active id gets an error status without disturbing the original', async () => {
    const { manager, host, statuses } = makeManager({
      m: moduleOf(goodFactory('shared-id')),
      '/proj/x.js': moduleOf(goodFactory('shared-id')),
    })
    await manager.loadAll([entry('m')])
    await manager.syncEnv([entry('/proj/x.js', { path: '/proj/x.js' })])
    expect(statuses().find(s => s.key === '/proj/x.js')?.state).toBe('error')
    expect(host.activeIds()).toEqual(['shared-id'])
  })
})

describe('pluginUrlForPath', () => {
  it('encodes per segment and carries the cache-bust', () => {
    expect(pluginUrlForPath('/home/j/my plugins/gaze.js', 3))
      .toBe('plugin://localhost/home/j/my%20plugins/gaze.js?v=3')
  })
})

describe('the shipped example plugin (plugins/examples/example-plugin.js)', () => {
  it('loads end-to-end through a REAL import + the manager, and contributes its surfaces', async () => {
    // The same steps the app takes, with data: URLs standing in for the
    // browser's blob: URLs (Node's native loader imports those): publish
    // the offered modules, point the file's imports at shims, import it.
    const offered = installPluginModules()
    const dataUrl = (source: string) => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
    const source = readFileSync(`${process.cwd()}/plugins/examples/example-plugin.js`, 'utf8')
    const examplePath = dataUrl(rewritePluginImports(source,
      specifier => offered[specifier] ? dataUrl(moduleShimSource(specifier, offered[specifier])) : null, Object.keys(offered)))
    const store = new AnnotationStore()
    store.addAnnotation('press', [{ type: 'time', start: 1, end: 1 }], {}, 'p1')
    store.addAnnotation('press', [{ type: 'time', start: 5, end: 5 }], {}, 'p2')
    const host = new PluginHost(store, fakeTime)
    let statuses: UserPluginStatus[] = []
    const manager = new UserPluginManager({
      host,
      importModule: () => import(/* @vite-ignore */ examplePath),
      persist: () => {},
      onStatusChange: (s) => { statuses = s },
    })
    await manager.loadAll([entry('example', { path: '/anywhere/example-plugin.js' })])
    expect(statuses[0]?.error).toBeUndefined()
    expect(statuses[0]).toMatchObject({ state: 'loaded', pluginId: 'example-word-count' })
    expect(host.activeIds()).toEqual(['example-word-count'])
    const lane = host.lanes().find(l => l.id === 'example:count')!
    expect(lane.segments.map(s => s.label)).toEqual(['1', '2'])
    // Its tab is on offer (`when` holds: 2 annotations) and draws at the playhead.
    const tab = host.toolPanels().find(p => p.key === 'example-word-count:example-word-count-panel')!
    const el = document.createElement('div')
    const unmount = tab.mount(el)
    expect(el.textContent).toContain('2 time-anchored annotation(s)')
    unmount()
    expect(host.commands().map(c => c.id)).toContain('example-word-count:log')
  })
})
