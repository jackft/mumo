// PluginHost lifecycle against the real AnnotationStore: a miniature
// state-machine plugin derives a lane from 'press' tier annotations, reads/
// writes its scoped config, surfaces diagnostics, and cleans up on deactivate.
import { describe, it, expect, beforeEach } from 'vitest'
import { AnnotationStore } from '@mumo/core'
import type { PMNode } from '@mumo/core'
import { T, isTerm } from '@mumo/core'
import type { MumoPlugin, PluginContext, StateLane, TimeApi } from '@mumo/plugin-api'
import { PluginHost } from '../src/host.js'

const flush = () => new Promise<void>(r => queueMicrotask(() => r()))

const fakeTime: TimeApi = { now: () => 0, seek: () => {}, onTick: () => () => {} }

function makePressPlugin(): MumoPlugin & { wakes: number } {
  const self = {
    id: 'mini-machine', apiVersion: 1,
    wakes: 0,
    activate(ctx: PluginContext) {
      const lane = (): StateLane[] => {
        // fold 'press' annotations into cumulative-count segments
        const presses = ctx.store.allAnnotations()
          .filter(a => a.type === 'press')
          .map(a => ({ t: (a.anchors[0] as { start: number }).start, id: a.id }))
          .sort((x, y) => x.t - y.t)
        const segments = presses.map((p, i) => ({
          start: p.t,
          end: presses[i + 1]?.t ?? p.t + 10,
          label: String(i + 1),
          causeAnnId: p.id,
        }))
        return [{ id: 'mini:count', label: 'press count', segments }]
      }
      ctx.ui.registerLaneProvider(lane)
      ctx.onStoreChange(() => { self.wakes++ })
      if (!ctx.config.get()) ctx.config.set({ version: 1, entry: '9534' })
      ctx.diagnostics.set([{ severity: 'info', message: 'ready' }])
    },
  }
  return self
}

describe('PluginHost', () => {
  let store: AnnotationStore
  let host: PluginHost
  beforeEach(() => {
    store = new AnnotationStore()
    host = new PluginHost(store, fakeTime)
  })

  it('activates a plugin, scopes its config to pluginData, surfaces diagnostics', () => {
    host.use(makePressPlugin())
    expect(host.activeIds()).toEqual(['mini-machine'])
    expect(store.getPluginData('mini-machine')).toEqual({ version: 1, entry: '9534' })
    expect(host.allDiagnostics()).toEqual([
      { pluginId: 'mini-machine', items: [{ severity: 'info', message: 'ready' }] },
    ])
  })

  it('derives lanes from event annotations and recomputes on store change', async () => {
    const plugin = makePressPlugin()
    host.use(plugin)
    expect(host.lanes()[0]!.segments).toHaveLength(0)

    store.addAnnotation('press', [{ type: 'time', start: 1, end: 1 }], {}, 'p1')
    store.addAnnotation('press', [{ type: 'time', start: 5, end: 5 }], {}, 'p2')
    await flush()

    expect(plugin.wakes).toBeGreaterThan(0)
    const lane = host.lanes()[0]!
    expect(lane.segments.map(s => s.label)).toEqual(['1', '2'])
    expect(lane.segments[0]).toMatchObject({ start: 1, end: 5, causeAnnId: 'p1' })
  })

  it('batches a burst of store events into one wake', async () => {
    const plugin = makePressPlugin()
    host.use(plugin)
    for (let i = 0; i < 20; i++)
      store.addAnnotation('press', [{ type: 'time', start: i, end: i }], {})
    await flush()
    expect(plugin.wakes).toBe(1)
  })

  it('notifies surface listeners (coalesced per burst) and stops after deactivate', async () => {
    host.use(makePressPlugin())
    await flush(); await flush()  // settle activation (registers + its config write)
    let surfaceChanges = 0
    host.onSurfacesChanged(() => surfaceChanges++)
    for (let i = 0; i < 20; i++)
      store.addAnnotation('press', [{ type: 'time', start: i, end: i }], {})
    await flush(); await flush()
    // One notification for the whole 20-write burst, not one per write.
    expect(surfaceChanges).toBe(1)
    expect(host.lanes()).toHaveLength(1)

    host.deactivate('mini-machine')
    expect(host.lanes()).toHaveLength(0)
    expect(host.allDiagnostics()).toHaveLength(0)

    const before = surfaceChanges
    store.addAnnotation('press', [{ type: 'time', start: 1, end: 1 }], {})
    await flush()
    // store still wakes the host loop, but no plugin surfaces exist to change
    expect(host.lanes()).toHaveLength(0)
    expect(surfaceChanges).toBeGreaterThanOrEqual(before) // no throw, no zombie providers
  })

  it('config.onChange fires when pluginData is written (e.g. by a collaborator)', async () => {
    let configChanges = 0
    host.use({
      id: 'watcher', apiVersion: 1,
      activate(ctx) { ctx.config.onChange(() => configChanges++) },
    })
    store.setPluginData('watcher', { v: 2 })
    await flush()
    expect(configChanges).toBe(1)
    // other plugins' keys do not cross-talk
    store.setPluginData('someone-else', { v: 1 })
    await flush()
    expect(configChanges).toBe(1)
  })

  it('a config write wakes onStoreChange too — one subscription covers everything', async () => {
    let wakes = 0
    host.use({ id: 'p', apiVersion: 1, activate(ctx) { ctx.onStoreChange(() => wakes++) } })
    store.setPluginData('p', { v: 1 })
    await flush()
    expect(wakes).toBe(1)
  })

  it("a panel's `when` gates its presence declaratively — no register/unregister toggling", () => {
    let on = false
    host.use({
      id: 'p', apiVersion: 1,
      activate(ctx) {
        ctx.ui.registerDisplayPanel({ id: 'x', title: 'X', when: () => on, render: () => {} })
      },
    })
    expect(host.displayPanels()).toHaveLength(0)
    on = true
    expect(host.displayPanels().map(p => p.id)).toEqual(['x'])
  })

  it('one throwing plugin is contained — other contributions still work', () => {
    host.use({
      id: 'bad', apiVersion: 1,
      activate(ctx) {
        ctx.ui.registerLaneProvider(() => { throw new Error('boom') })
        ctx.ui.registerDisplayPanel({ id: 'bad-panel', title: 'B', render: () => { throw new Error('boom') } })
      },
    })
    host.use(makePressPlugin())
    // the throwing lane provider is skipped, not fatal
    expect(host.lanes().map(l => l.id)).toEqual(['mini:count'])
    // the throwing panel render is contained
    const el = document.createElement('div')
    expect(() => host.displayPanels().find(p => p.id === 'bad-panel')!.render(el, 0)).not.toThrow()
  })

  it('a plugin whose activate throws is fully deactivated, not left half-registered', () => {
    host.use({
      id: 'half', apiVersion: 1,
      activate(ctx) {
        ctx.ui.registerLaneProvider(() => [{ id: 'half:lane', label: 'x', segments: [] }])
        throw new Error('activation failure')
      },
    })
    expect(host.activeIds()).toEqual([])
    expect(host.lanes()).toHaveLength(0)
  })

  it('destroy detaches ALL store listeners — including the config listener', async () => {
    let configChanges = 0
    host.use({ id: 'p', apiVersion: 1, activate(ctx) { ctx.config.onChange(() => configChanges++) } })
    host.destroy()
    store.setPluginData('p', { v: 1 })
    await flush()
    expect(configChanges).toBe(0)
  })
})

describe('terms (structured symbolic content)', () => {
  it('builds, validates, and stores a proposition term on an entity', () => {
    const store = new AnnotationStore()
    const pilot = store.addEntity('participant', 'pilot')
    // claim(pilot, altitude(3000))
    const term = T.app(T.sym('claim'), T.ref(pilot.id), T.app(T.sym('altitude'), T.lit(3000)))
    expect(isTerm(term)).toBe(true)
    store.addEntity('proposition', 'p1', { props: { term } })
    const reloaded = new AnnotationStore()
    reloaded.loadJSON(store.toJSON())
    const stored = reloaded.entitiesByType('proposition')[0]!.props['term']
    expect(isTerm(stored)).toBe(true)
    expect(stored).toEqual(term)
  })

  it('rejects malformed trees', () => {
    expect(isTerm({ kind: 'app', fn: { kind: 'sym' }, args: [] })).toBe(false)
    expect(isTerm({ kind: 'nope' })).toBe(false)
    expect(isTerm('subst 7 8')).toBe(false)
  })
})

import { matchesHotkey } from '../src/host.js'

describe('matchesHotkey', () => {
  const ev = (key: string, mods: Partial<Record<'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey', boolean>> = {}) =>
    ({ key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods })

  it('matches keys with exact modifiers', () => {
    expect(matchesHotkey(ev('r', { shiftKey: true }), 'shift+r')).toBe(true)
    expect(matchesHotkey(ev('R', { shiftKey: true }), 'shift+r')).toBe(true)
    expect(matchesHotkey(ev('k', { ctrlKey: true, altKey: true }), 'ctrl+alt+k')).toBe(true)
  })

  it('never lets a modified binding shadow plain typing (or vice versa)', () => {
    expect(matchesHotkey(ev('r'), 'shift+r')).toBe(false)              // plain r ≠ shift+r
    expect(matchesHotkey(ev('r', { shiftKey: true }), 'r')).toBe(false) // shift+r ≠ r
    expect(matchesHotkey(ev('r', { ctrlKey: true, shiftKey: true }), 'shift+r')).toBe(false)
  })
})

describe('PluginHost: the wider contract', () => {
  let store: AnnotationStore
  beforeEach(() => { store = new AnnotationStore() })
  const docOf = (label: string) => ({ label }) as unknown as PMNode

  it('onDocumentChange: one call per batch with the latest transcript, and no store wake', async () => {
    const host = new PluginHost(store, fakeTime)
    const seen: unknown[] = []
    let storeWakes = 0
    let surfaceRefreshes = 0
    host.use({ id: 'reader', apiVersion: 1, activate(ctx) {
      ctx.onDocumentChange(doc => { seen.push(doc) })
      ctx.onStoreChange(() => { storeWakes++ })
    } })
    await flush(); await flush()
    host.onSurfacesChanged(() => { surfaceRefreshes++ })
    store.emit('doc:change', docOf('one'))
    store.emit('doc:change', docOf('two'))
    await flush(); await flush()
    expect(seen).toEqual([{ label: 'two' }])
    expect(storeWakes).toBe(0)
    expect(surfaceRefreshes).toBe(1)
    host.deactivate('reader')
    store.emit('doc:change', docOf('three'))
    await flush()
    expect(seen).toHaveLength(1)
  })

  it('a throwing document listener is contained', async () => {
    const host = new PluginHost(store, fakeTime)
    const seen: unknown[] = []
    host.use({ id: 'bad', apiVersion: 1, activate(ctx) { ctx.onDocumentChange(() => { throw new Error('boom') }) } })
    host.use({ id: 'good', apiVersion: 1, activate(ctx) { ctx.onDocumentChange(doc => { seen.push(doc) }) } })
    const error = console.error
    console.error = () => {}
    store.emit('doc:change', docOf('x'))
    await flush()
    console.error = error
    expect(seen).toHaveLength(1)
  })

  it('services: use works whichever plugin activates first, and is undone when either side goes', () => {
    const host = new PluginHost(store, fakeTime)
    const log: string[] = []
    const user = (id: string): MumoPlugin => ({ id, apiVersion: 1, activate(ctx) {
      ctx.services.use<{ name: string }>('greeter', service => {
        log.push(`${id} got ${service.name}`)
        return () => { log.push(`${id} released ${service.name}`) }
      })
    } })
    const provider = (id: string, name: string): MumoPlugin => ({ id, apiVersion: 1, activate(ctx) { ctx.services.provide('greeter', { name }) } })

    host.use(user('early'))                       // before any provider: waits
    expect(log).toEqual([])
    host.use(provider('p1', 'first'))
    host.use(user('late'))
    expect(log).toEqual(['early got first', 'late got first'])

    host.deactivate('late')                       // the user goes
    expect(log.at(-1)).toBe('late released first')
    host.deactivate('p1')                         // the provider goes
    expect(log.at(-1)).toBe('early released first')
    host.use(provider('p2', 'second'))            // and comes back
    expect(log.at(-1)).toBe('early got second')
  })

  it('write: live by default; suggestions while the document is in suggest mode', () => {
    let suggest = false
    const host = new PluginHost(store, fakeTime, { writeMode: () => ({ suggest }) })
    let context!: PluginContext
    host.use({ id: 'writer', apiVersion: 1, activate(ctx) { context = ctx } })

    const live = context.write.add('press', [{ type: 'time', start: 1, end: 1 }], { button: '1' })
    expect(store.getAnnotation(live)).toMatchObject({ type: 'press', features: { button: '1' } })

    suggest = true
    const pending = context.write.add('press', [{ type: 'time', start: 2, end: 2 }])
    context.write.update(pending, { features: { button: '2' } })   // folds into the pending add
    context.write.update(live, { features: { button: '9' } })
    context.write.remove(live)
    context.write.remove(live)                                     // asked twice, suggested once
    expect(store.getAnnotation(pending)).toBeUndefined()
    expect(store.getAnnotation(live)?.features['button']).toBe('1')
    expect(store.allSuggestions().map(suggestion => suggestion.change)).toEqual([
      { type: 'annotation:add', annotation: { id: pending, type: 'press', anchors: [{ type: 'time', start: 2, end: 2 }], features: { button: '2' } } },
      { type: 'annotation:update', annotationId: live, patch: { features: { button: '9' } } },
      { type: 'annotation:delete', annotationId: live },
    ])
    context.write.remove(pending)                                  // withdraws the pending add
    expect(store.allSuggestions().some(suggestion => suggestion.change.type === 'annotation:add')).toBe(false)
  })

  it('eventSchemaFor: the first plugin that knows the event answers', () => {
    const host = new PluginHost(store, fakeTime)
    const press = store.addAnnotation('press', [{ type: 'time', start: 1, end: 1 }])
    const note = store.addAnnotation('note', [])
    expect(host.eventSchemaFor(press)).toBeNull()
    host.use({ id: 'knows-presses', apiVersion: 1, activate(ctx) {
      ctx.ui.registerEventSchemaProvider(annotation => annotation.type === 'press'
        ? { name: 'press', slots: [{ name: 'button', entityType: 'button' }], values: [] } : null)
    } })
    expect(host.eventSchemaFor(press)).toEqual({ name: 'press', slots: [{ name: 'button', entityType: 'button' }], values: [] })
    expect(host.eventSchemaFor(note)).toBeNull()
    host.deactivate('knows-presses')
    expect(host.eventSchemaFor(press)).toBeNull()
  })
})
