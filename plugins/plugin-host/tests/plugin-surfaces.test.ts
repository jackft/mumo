// The parts of the contract a feature-sized plugin needs: tabs of its own,
// asking the user to point at something, entries in the selection menu,
// saying what a removal takes with it, and naming its annotations.
import { describe, it, expect } from 'vitest'
import { AnnotationStore, describeUnmetPluginUses, isSpareLinkTextlet, linkTextletFeatures, pluginUses } from '@mumo/core'
import type { MumoPlugin, PluginContext, TimeApi, TranscriptPick } from '@mumo/plugin-api'
import { PluginHost } from '../src/host.js'
import type { TranscriptHost } from '../src/host.js'

const flush = () => new Promise<void>(r => queueMicrotask(() => { r() }))
const fakeTime: TimeApi = { now: () => 0, seek: () => {}, onTick: () => () => {} }

function hostWith(activate: (ctx: PluginContext) => void, options: { suggest?: boolean; transcript?: Partial<TranscriptHost> } = {}) {
  const store = new AnnotationStore()
  const removedMarks: string[] = []
  const host = new PluginHost(store, fakeTime, {
    writeMode: () => ({ suggest: options.suggest ?? false }),
    transcript: {
      doc: () => null, linkTextlet: () => null, linkTextletOnMark: () => null, textAt: () => null, removeMark: (markId) => { removedMarks.push(markId) },
      speakerOf: () => null, reveal: () => {}, highlightMark: () => {},
      ...options.transcript,
    },
  })
  const plugin: MumoPlugin = { id: 'p', apiVersion: 1, activate }
  host.use(plugin)
  return { store, host, removedMarks }
}

describe('tool panels', () => {
  it('lists the tabs on offer in default order, and mounts and unmounts them', () => {
    let offered = false
    const log: string[] = []
    const { host } = hostWith(ctx => {
      ctx.ui.registerToolPanel({ id: 'late', title: 'Late', order: 70, mount: () => {} })
      ctx.ui.registerToolPanel({ id: 'early', title: 'Early', order: 20, mount: () => { log.push('mount'); return () => { log.push('unmount') } } })
      ctx.ui.registerToolPanel({ id: 'hidden', title: 'Hidden', when: () => offered, mount: () => {} })
    })
    expect(host.toolPanels().map(p => [p.key, p.title, p.order])).toEqual([
      ['p:early', 'Early', 20],
      ['p:late', 'Late', 70],
    ])
    offered = true
    expect(host.toolPanels().map(p => p.key)).toEqual(['p:early', 'p:late', 'p:hidden'])   // unordered tabs default to 100

    const unmount = host.toolPanels()[0]!.mount({} as HTMLElement)
    unmount()
    expect(log).toEqual(['mount', 'unmount'])
  })

  it('tells the app which tab a plugin wants opened', () => {
    let ctx!: PluginContext
    const { host } = hostWith(c => { ctx = c })
    const asked: string[] = []
    host.onShowToolPanel(key => asked.push(key))
    ctx.ui.showToolPanel('logic')
    expect(asked).toEqual(['p:logic'])
  })

  it('contains a panel that throws while mounting', () => {
    const errors: string[] = []
    const store = new AnnotationStore()
    const host = new PluginHost(store, fakeTime, { onPluginError: (_id, what) => errors.push(what) })
    host.use({ id: 'p', apiVersion: 1, activate(ctx) { ctx.ui.registerToolPanel({ id: 'bad', title: 'Bad', mount() { throw new Error('no') } }) } })
    expect(() => { host.toolPanels()[0]!.mount({} as HTMLElement)() }).not.toThrow()
    expect(errors).toEqual(["tool panel 'bad' mount"])
  })
})

describe('picks', () => {
  const text: TranscriptPick = { kind: 'text', from: 3, to: 9, utteranceId: 'u1' }

  it('hands the armed plugin what the user pointed at, once', () => {
    let ctx!: PluginContext
    const { host } = hostWith(c => { ctx = c })
    const got: TranscriptPick[] = []
    expect(host.deliverPick(text)).toBe(false)                    // nothing armed
    ctx.transcript.requestPick({ prompt: 'evidence for p1', onPick: pick => got.push(pick) })
    expect(host.armedPick()?.prompt).toBe('evidence for p1')
    expect(host.deliverPick(text)).toBe(true)
    expect(got).toEqual([text])
    expect(host.armedPick()).toBeNull()                           // one-shot
    expect(host.deliverPick(text)).toBe(false)
  })

  it('leaves a pick armed when it cannot use what was pointed at', () => {
    let ctx!: PluginContext
    const { host } = hostWith(c => { ctx = c })
    const got: TranscriptPick[] = []
    ctx.transcript.requestPick({ prompt: 'where', accepts: ['text', 'token'], onPick: pick => got.push(pick) })
    expect(host.armedPick()!.accepts('artifact')).toBe(false)
    expect(host.deliverPick({ kind: 'artifact', annotationId: 'a1' })).toBe(false)
    expect(host.armedPick()).not.toBeNull()
    expect(host.deliverPick(text)).toBe(true)
    expect(got).toEqual([text])
  })

  it('cancels on Escape or when another pick replaces it, but not when the plugin disarms', () => {
    let ctx!: PluginContext
    const { host } = hostWith(c => { ctx = c })
    const cancelled: string[] = []
    ctx.transcript.requestPick({ prompt: 'a', onPick: () => {}, onCancel: () => cancelled.push('a') })
    ctx.transcript.requestPick({ prompt: 'b', onPick: () => {}, onCancel: () => cancelled.push('b') })
    expect(cancelled).toEqual(['a'])                               // replaced
    host.cancelPick()
    expect(cancelled).toEqual(['a', 'b'])                          // Escape
    const disarm = ctx.transcript.requestPick({ prompt: 'c', onPick: () => {}, onCancel: () => cancelled.push('c') })
    disarm()
    expect(host.armedPick()).toBeNull()
    expect(cancelled).toEqual(['a', 'b'])                          // silent
  })

  it('drops a plugin\'s armed pick when the plugin goes', () => {
    let ctx!: PluginContext
    const { host } = hostWith(c => { ctx = c })
    ctx.transcript.requestPick({ prompt: 'a', onPick: () => {} })
    host.deactivate('p')
    expect(host.armedPick()).toBeNull()
  })
})

describe('references: annotations that point at another', () => {
  // A "quote" refers to the textlet it quotes, without belonging to it.
  const quoteRefers = (c: PluginContext) => c.write.registerReference(annotation => {
    const quotes = annotation.features['quotes']
    return annotation.type === 'quote' && typeof quotes === 'string' ? [quotes] : []
  })

  it('what is referred to is in use while the reference lasts', () => {
    const { store } = hostWith(quoteRefers)
    const textlet = store.addAnnotation('textlet', [{ type: 'mark', markId: 'm-1' }], linkTextletFeatures())
    expect(isSpareLinkTextlet(store, textlet.id)).toBe(true)
    const quote = store.addAnnotation('quote', [], { quotes: textlet.id })
    expect(store.referencesOf(quote)).toEqual([textlet.id])
    expect(store.referrersOf(textlet.id).map(ann => ann.id)).toEqual([quote.id])
    expect(isSpareLinkTextlet(store, textlet.id)).toBe(false)
    store.removeAnnotation(quote.id)
    expect(isSpareLinkTextlet(store, textlet.id)).toBe(true)
  })

  it('accepting a suggested annotation accepts the suggested one it refers to first', () => {
    const { store } = hostWith(quoteRefers)
    const textlet = store.addSuggestion({ type: 'textlet:add', annotation: { id: 't-1', type: 'textlet', anchors: [{ type: 'word-range', fromWordId: 'w1', toWordId: 'w2' }], features: {} } }, 'user:local')
    const quote = store.addSuggestion({ type: 'annotation:add', annotation: { id: 'q-1', type: 'quote', anchors: [], features: { quotes: 't-1' } } }, 'user:local')
    store.acceptSuggestion(quote.id)
    expect(store.getAnnotation('q-1')).toBeDefined()
    expect(store.getAnnotation('t-1')).toBeDefined()
    expect(store.allSuggestions().some(s => s.id === textlet.id)).toBe(false)
  })

  it('the rule goes with its plugin, and one that throws breaks nothing', () => {
    const errors: string[] = []
    const store = new AnnotationStore()
    const host = new PluginHost(store, fakeTime, { onPluginError: (_id, what) => errors.push(what) })
    host.use({ id: 'bad', apiVersion: 1, activate: c => { c.write.registerReference(() => { throw new Error('boom') }) } })
    host.use({ id: 'good', apiVersion: 1, activate: quoteRefers })
    const textlet = store.addAnnotation('textlet', [], {})
    store.addAnnotation('quote', [], { quotes: textlet.id })
    expect(store.referrersOf(textlet.id)).toHaveLength(1)
    expect(errors).toContain('reference rule')
    host.deactivate('good')
    expect(store.referrersOf(textlet.id)).toEqual([])
  })
})

describe('file sections: annotations with elements of their own', () => {
  it('offers the sections its active plugins described, for as long as they are active', () => {
    const section = { name: 'quotes', elements: [{ type: 'quote', group: 'list', tag: 'quote', attributes: { quotes: 'of' } }] }
    const { host } = hostWith(c => { c.files.registerAnnotationSection(section) })
    expect(host.annotationSections()).toEqual([section])
    host.deactivate('p')
    expect(host.annotationSections()).toEqual([])
  })
})

describe('ownership: annotations that belong to another', () => {
  // A "note" belongs to the claim it is about; a "reply" to its note.
  const aboutOwner = (c: PluginContext) => c.write.registerOwner(annotation => {
    const about = annotation.features['about']
    return typeof about === 'string' ? about : null
  })

  it('remove takes what belongs to it, all the way down, and the marks that leaves unused', () => {
    let ctx!: PluginContext
    const { store, removedMarks } = hostWith(c => { ctx = c; aboutOwner(c) })
    const claim = store.addAnnotation('claim', [{ type: 'mark', markId: 'm-claim' }], {})
    const note = store.addAnnotation('note', [{ type: 'mark', markId: 'm-shared' }], { about: claim.id })
    const reply = store.addAnnotation('reply', [], { about: note.id })
    const bystander = store.addAnnotation('textlet', [{ type: 'mark', markId: 'm-shared' }], {})

    expect(store.removedWith(claim.id)).toEqual([claim.id, note.id, reply.id])
    ctx.write.remove(claim.id)
    expect(store.allAnnotations().map(a => a.id)).toEqual([bystander.id])
    expect(removedMarks).toEqual(['m-claim'])                      // m-shared is still used
  })

  it('holds for a removal made by anyone, not only through the plugin', () => {
    const { store } = hostWith(aboutOwner)
    const claim = store.addAnnotation('claim', [], {})
    store.addAnnotation('note', [], { about: claim.id })
    store.removeAnnotation(claim.id)
    expect(store.allAnnotations()).toEqual([])
  })

  it('in suggest mode is one suggested removal; accepting it takes what belongs to it', () => {
    let ctx!: PluginContext
    const { store, removedMarks } = hostWith(c => { ctx = c; aboutOwner(c) }, { suggest: true })
    const claim = store.addAnnotation('claim', [{ type: 'mark', markId: 'm1' }], {})
    store.addAnnotation('note', [], { about: claim.id })
    ctx.write.remove(claim.id)
    ctx.write.remove(claim.id)                                     // asking twice changes nothing
    expect(store.allAnnotations()).toHaveLength(2)
    expect(store.allSuggestions().map(s => s.change.type)).toEqual(['annotation:delete'])
    expect(removedMarks).toEqual([])
    store.acceptSuggestion(store.allSuggestions()[0]!.id)
    expect(store.allAnnotations()).toEqual([])
  })

  it('accepting a suggested note accepts its suggested claim first; rejecting the claim rejects the note', () => {
    let ctx!: PluginContext
    const { store } = hostWith(c => { ctx = c; aboutOwner(c) }, { suggest: true })
    const pendingOf = (id: string) => store.allSuggestions().find(s => s.change.type === 'annotation:add' && s.change.annotation.id === id)!
    const claim = ctx.write.add('claim', [], {})
    const note = ctx.write.add('note', [], { about: claim })
    store.acceptSuggestion(pendingOf(note).id)
    expect(store.allAnnotations().map(a => a.id).sort()).toEqual([claim, note].sort())
    expect(store.allSuggestions()).toEqual([])

    const claim2 = ctx.write.add('claim', [], {})
    ctx.write.add('note', [], { about: claim2 })
    ctx.write.add('note', [], { about: claim })                    // belongs to the live claim: stays
    store.rejectSuggestion(pendingOf(claim2).id)
    expect(store.allSuggestions().map(s => s.change.type === 'annotation:add' && s.change.annotation.features['about'])).toEqual([claim])
  })

  it('a rule that throws breaks nothing, and the rule goes with its plugin', () => {
    const errors: string[] = []
    const store = new AnnotationStore()
    const host = new PluginHost(store, fakeTime, { onPluginError: (_id, what) => errors.push(what) })
    host.use({ id: 'bad', apiVersion: 1, activate: c => { c.write.registerOwner(() => { throw new Error('boom') }) } })
    host.use({ id: 'good', apiVersion: 1, activate: aboutOwner })
    const claim = store.addAnnotation('claim', [], {})
    const note = store.addAnnotation('note', [], { about: claim.id })
    expect(store.removedWith(claim.id)).toEqual([claim.id, note.id])
    expect(errors).toContain('owner rule')
    host.deactivate('good')
    expect(store.removedWith(claim.id)).toEqual([claim.id])
  })
})

describe('relation writes', () => {
  it('adds an edge once and removes it', () => {
    let write!: PluginContext['write']
    const { store } = hostWith(ctx => { write = ctx.write })
    const a = write.add('claim', [], {})
    const b = write.add('claim', [], {})
    write.addRelation('supports', a, b)
    write.addRelation('supports', a, b)
    expect(store.allRelations().map(r => [r.type, r.source, r.target])).toEqual([['supports', a, b]])
    write.removeRelation(store.allRelations()[0]!.id)
    expect(store.allRelations()).toEqual([])
  })

  it('in suggest mode proposes the edge, even between things that are themselves pending', () => {
    let write!: PluginContext['write']
    const { store } = hostWith(ctx => { write = ctx.write }, { suggest: true })
    const a = write.add('claim', [], {})
    const b = write.add('claim', [], {})
    write.addRelation('supports', a, b)
    write.addRelation('supports', a, b)
    expect(store.allRelations()).toEqual([])
    const pending = store.allSuggestions().filter(s => s.change.type === 'relation:add')
    expect(pending).toHaveLength(1)
    // Taking back a pending edge withdraws its suggestion.
    const change = pending[0]!.change
    if (change.type === 'relation:add') write.removeRelation(change.relation.id)
    expect(store.allSuggestions().filter(s => s.change.type === 'relation:add')).toEqual([])
    // Accepting everything makes both claims and (re-added) edge real.
    write.addRelation('supports', a, b)
    for (const s of store.allSuggestions()) if (store.getSuggestion(s.id)) store.acceptSuggestion(s.id)
    expect(store.allAnnotations()).toHaveLength(2)
    expect(store.allRelations().map(r => [r.type, r.source, r.target])).toEqual([['supports', a, b]])
  })
})

describe('menu entries, labels and lanes', () => {
  it('offers selection-menu entries and names a plugin\'s annotations', () => {
    const ran: Array<[number, number]> = []
    const { store, host } = hostWith(ctx => {
      ctx.ui.registerSelectionMenuItem({ id: 'claim', title: 'Add claim…', run: ({ from, to }) => ran.push([from, to]) })
      ctx.ui.registerAnnotationLabel(annotation => (annotation.type === 'claim' ? 'claim c1' : null))
    })
    const items = host.selectionMenuItems()
    expect(items.map(item => item.title)).toEqual(['Add claim…'])
    items[0]!.run({ from: 4, to: 9, utteranceId: 'u1' })
    expect(ran).toEqual([[4, 9]])
    expect(host.annotationLabel(store.addAnnotation('claim', [], {}))).toBe('claim c1')
    expect(host.annotationLabel(store.addAnnotation('textlet', [], {}))).toBeNull()
  })

  it('tells a plugin once per batch of changes, and lets it read everyone\'s lanes', async () => {
    let changes = 0
    let ctx!: PluginContext
    const { store, host } = hostWith(c => { ctx = c; c.onChange(() => { changes++ }) })
    await flush(); await flush()
    changes = 0
    // Three store writes and a new plugin's lanes, all in one turn: one notice.
    store.addAnnotation('a', [], {}); store.addAnnotation('b', [], {}); store.addAnnotation('c', [], {})
    host.use({ id: 'other', apiVersion: 1, activate(c) { c.ui.registerLaneProvider(() => [{ id: 'other:x', label: 'x', segments: [] }]) } })
    await flush(); await flush()
    expect(changes).toBe(1)
    expect(ctx.ui.lanes().map(lane => lane.id)).toEqual(['other:x'])
  })

  it('does not tell plugins again about what they change while being told', async () => {
    let changes = 0
    let appRedraws = 0
    const { store, host } = hostWith(c => {
      // The worst case: every notice makes the plugin refresh its surfaces.
      c.onChange(() => { changes++; c.ui.refresh(); c.diagnostics.set([{ severity: 'info', message: String(changes) }]) })
    })
    host.onSurfacesChanged(() => { appRedraws++ })
    await flush(); await flush()
    changes = 0; appRedraws = 0
    store.addAnnotation('a', [], {})
    for (let turn = 0; turn < 8; turn++) await flush()
    expect(changes).toBe(1)
    expect(appRedraws).toBe(1)                                    // and the app redraws once, with the result
  })
})

describe('the store a plugin is given is read-only', () => {
  it('reads everything, and sees changes as they happen', () => {
    let ctx!: PluginContext
    const { store } = hostWith(c => { ctx = c })
    const claim = store.addAnnotation('claim', [], { text: 'a' })
    expect(ctx.store.getAnnotation(claim.id)?.features['text']).toBe('a')
    expect(ctx.store.allAnnotations().map(a => a.id)).toEqual([claim.id])
    expect(ctx.store.allSuggestions()).toEqual([])
  })

  it('has no way to change the document, and says what to use instead', () => {
    let ctx!: PluginContext
    const { store } = hostWith(c => { ctx = c })
    // A plugin written in plain JavaScript is not stopped by the types.
    const untyped = ctx.store as unknown as Record<string, (...args: unknown[]) => unknown>
    for (const write of ['addAnnotation', 'updateAnnotation', 'removeAnnotation', 'addRelation', 'addEntity', 'setPluginData', 'loadJSON', 'transact', 'acceptSuggestion']) {
      expect(() => untyped[write]!('claim', [], {}), write).toThrow(/read-only.*ctx\.write/)
    }
    expect(() => (ctx.store as unknown as { ydoc: unknown }).ydoc).toThrow(/read-only/)
    expect(store.allAnnotations()).toEqual([])
  })

  it('so every plugin write is tracked: with change tracking on, nothing lands in the document', () => {
    let ctx!: PluginContext
    const { store } = hostWith(c => { ctx = c }, { suggest: true })
    ctx.write.transact(() => {
      const claim = ctx.write.add('claim', [], { text: 'a' })
      const scheme = ctx.write.addEntity('scheme', 'from authority', { strength: 2 })
      ctx.write.addRelation('instantiates', claim, scheme)
    })
    expect(store.allAnnotations()).toEqual([])
    expect(store.allEntities()).toEqual([])
    expect(store.allRelations()).toEqual([])
    expect(store.allSuggestions().map(s => s.change.type).sort()).toEqual(['annotation:add', 'entity:add', 'relation:add'])
  })
})

describe('entity writes and batching', () => {
  it('adds, patches and removes an entity live', () => {
    let ctx!: PluginContext
    const { store } = hostWith(c => { ctx = c })
    const id = ctx.write.addEntity('scheme', 'from authority', { strength: 2 })
    expect(store.getEntity(id)).toMatchObject({ type: 'scheme', name: 'from authority', props: { strength: 2 } })
    ctx.write.updateEntity(id, { name: 'from expertise' })
    expect(store.getEntity(id)?.name).toBe('from expertise')
    ctx.write.removeEntity(id)
    expect(store.getEntity(id)).toBeUndefined()
  })

  it('with change tracking off, edits to a still-suggested entity stay inside its suggestion', () => {
    let ctx!: PluginContext
    let suggest = true
    const store = new AnnotationStore()
    const host = new PluginHost(store, fakeTime, { writeMode: () => ({ suggest }) })
    host.use({ id: 't', apiVersion: 1, activate(c) { ctx = c } })
    const id = ctx.write.addEntity('scheme', 'from authority')
    suggest = false
    ctx.write.updateEntity(id, { name: 'from expertise' })
    expect(store.allEntities()).toEqual([])
    const [pending] = store.allSuggestions()
    expect(pending?.change.type === 'entity:add' && pending.change.entity.name).toBe('from expertise')
    ctx.write.removeEntity(id)
    expect(store.allSuggestions()).toEqual([])
  })

  it('transact makes several writes one step (one transaction: one undo, one notification)', () => {
    let ctx!: PluginContext
    const { store } = hostWith(c => { ctx = c })
    let transactions = 0
    store.ydoc.on('afterTransaction', () => { transactions++ })
    ctx.write.transact(() => {
      const a = ctx.write.add('claim', [], {})
      const b = ctx.write.add('claim', [], {})
      ctx.write.addRelation('rebuts', a, b)
    })
    expect(store.allAnnotations()).toHaveLength(2)
    expect(store.allRelations()).toHaveLength(1)
    expect(transactions).toBe(1)
  })
})

describe('what belongs to a suggested annotation is suggested too', () => {
  it('with change tracking off, adding to a still-suggested owner is a suggestion', () => {
    let ctx!: PluginContext
    let suggest = true
    const store = new AnnotationStore()
    const host = new PluginHost(store, fakeTime, { writeMode: () => ({ suggest }) })
    host.use({ id: 't', apiVersion: 1, activate(c) {
      ctx = c
      c.write.registerOwner(annotation => typeof annotation.features['about'] === 'string' ? annotation.features['about'] : null)
    } })
    const claim = ctx.write.add('claim', [], {})
    suggest = false
    ctx.write.add('note', [], { about: claim })
    expect(store.allAnnotations()).toEqual([])
    expect(store.allSuggestions()).toHaveLength(2)
    // …and a note about a live claim is live.
    const live = ctx.write.add('claim', [], {})
    ctx.write.add('note', [], { about: live })
    expect(store.allAnnotations().map(a => a.type).sort()).toEqual(['claim', 'note'])
  })
})

describe('a document records the plugins that wrote to it', () => {
  const argmap = (version: string, activate: (ctx: PluginContext) => void): MumoPlugin => ({ id: 'argmap', apiVersion: 1, version, activate })
  const hostFor = (store: AnnotationStore, ...plugins: MumoPlugin[]) => {
    const host = new PluginHost(store, fakeTime)
    for (const plugin of plugins) host.use(plugin)
    return host
  }

  it('notes the plugin, its version and each type it writes; reading alone notes nothing', () => {
    const store = new AnnotationStore()
    let ctx!: PluginContext
    hostFor(store, argmap('1.2.0', c => { ctx = c }))
    ctx.store.allAnnotations()
    expect(pluginUses(store)).toEqual({})
    const claim = ctx.write.add('argmap.claim', [], {})
    const scheme = ctx.write.addEntity('argmap.scheme', 'from authority')
    ctx.write.addRelation('argmap.instantiates', claim, scheme)
    ctx.write.add('argmap.claim', [], {})
    expect(pluginUses(store)).toEqual({ argmap: { version: '1.2.0', types: ['argmap.claim', 'argmap.instantiates', 'argmap.scheme'] } })
  })

  it('a write and its note are one step: undoing the write leaves no note behind', () => {
    const store = new AnnotationStore()
    let ctx!: PluginContext
    hostFor(store, argmap('1.2.0', c => { ctx = c }))
    let transactions = 0
    store.ydoc.on('afterTransaction', () => { transactions++ })
    ctx.write.add('argmap.claim', [], {})
    expect(transactions).toBe(1)
  })

  it('saving settings counts as writing', () => {
    const store = new AnnotationStore()
    let ctx!: PluginContext
    hostFor(store, argmap('1.2.0', c => { ctx = c }))
    ctx.config.set({ layout: 'tree' })
    expect(pluginUses(store)['argmap']).toEqual({ version: '1.2.0', types: [] })
  })

  it('the next app says what it is missing: the plugin, or a new enough version of it', () => {
    const written = new AnnotationStore()
    let ctx!: PluginContext
    hostFor(written, argmap('1.2.0', c => { ctx = c }))
    ctx.write.add('argmap.claim', [], {})
    const file = written.toJSON()

    const open = (...plugins: MumoPlugin[]) => {
      const store = new AnnotationStore()
      store.loadJSON(file)
      return { store, host: hostFor(store, ...plugins) }
    }
    expect(open().host.unmetPluginUses()).toEqual({ missing: [{ id: 'argmap', version: '1.2.0' }], outdated: [] })
    expect(open(argmap('1.1.9', () => {})).host.unmetPluginUses()).toEqual({ missing: [], outdated: [{ id: 'argmap', needs: '1.2.0', has: '1.1.9' }] })
    expect(open(argmap('1.2.0', () => {})).host.unmetPluginUses()).toEqual({ missing: [], outdated: [] })
    expect(open(argmap('1.10.0', () => {})).host.unmetPluginUses()).toEqual({ missing: [], outdated: [] })
    expect(describeUnmetPluginUses(open().host.unmetPluginUses())).toContain('argmap 1.2.0')

    // Once the plugin's data is gone the document no longer depends on it.
    const emptied = open()
    for (const annotation of emptied.store.allAnnotations()) emptied.store.removeAnnotation(annotation.id)
    expect(emptied.host.unmetPluginUses()).toEqual({ missing: [], outdated: [] })
  })

  it('settings with no record (a hand-made document) still count as using that plugin', () => {
    const store = new AnnotationStore()
    store.setPluginData('argmap', { layout: 'tree' })
    store.setPluginData('mumo:groundingPolicy', { quorum: 2 })   // the app's own: not a plugin
    expect(hostFor(store).unmetPluginUses()).toEqual({ missing: [{ id: 'argmap', version: '' }], outdated: [] })
    expect(hostFor(store, argmap('0.1.0', () => {})).unmetPluginUses()).toEqual({ missing: [], outdated: [] })
  })

  it('an older plugin writing to a newer document does not lower the recorded version', () => {
    const store = new AnnotationStore()
    let newer!: PluginContext
    hostFor(store, argmap('2.0.0', c => { newer = c }))
    newer.write.add('argmap.claim', [], {})
    const reopened = new AnnotationStore()
    reopened.loadJSON(store.toJSON())
    let older!: PluginContext
    hostFor(reopened, argmap('1.0.0', c => { older = c }))
    older.write.add('argmap.note', [], {})
    expect(pluginUses(reopened)['argmap']).toEqual({ version: '2.0.0', types: ['argmap.claim', 'argmap.note'] })
  })
})
