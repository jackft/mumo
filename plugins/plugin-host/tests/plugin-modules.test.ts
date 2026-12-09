// The import rewriting that lets a single-file plugin `import` the app's
// own modules, and the test harness plugin authors use.
import { describe, it, expect } from 'vitest'
import type { MumoPlugin } from '@mumo/plugin-api'
import { exportNamesOf, moduleShimSource, PLUGIN_MODULES_GLOBAL, rewritePluginImports } from '../src/pluginModules.js'
import { installPluginModules, pluginModules } from '../src/userPlugins.js'
import { createPluginTestHost } from '../src/testing.js'

const OFFERED = ['@mumo/core', '@mumo/plugin-api']
const urlFor = (specifier: string) => OFFERED.includes(specifier) ? `shim:${specifier}` : null

describe('rewritePluginImports', () => {
  it('points every form of import of an offered module at its shim', () => {
    const source = [
      `import { newId } from '@mumo/core'`,
      `import * as api from "@mumo/plugin-api"`,
      `export { timeAnchor } from '@mumo/core'`,
      `import '@mumo/core'`,
      `const later = await import('@mumo/core')`,
    ].join('\n')
    expect(rewritePluginImports(source, urlFor, OFFERED)).toBe([
      `import { newId } from 'shim:@mumo/core'`,
      `import * as api from "shim:@mumo/plugin-api"`,
      `export { timeAnchor } from 'shim:@mumo/core'`,
      `import 'shim:@mumo/core'`,
      `const later = await import('shim:@mumo/core')`,
    ].join('\n'))
  })

  it('leaves code that merely mentions the words alone', () => {
    const source = `const from = 'a'; const label = "import this"; obj.import(x)`
    expect(rewritePluginImports(source, urlFor, OFFERED)).toBe(source)
  })

  it('says what a plugin can import when it asks for something else', () => {
    expect(() => rewritePluginImports(`import _ from 'lodash'`, urlFor, OFFERED))
      .toThrow(/cannot import 'lodash': plugins can import @mumo\/core, @mumo\/plugin-api/)
    expect(() => rewritePluginImports(`import { helper } from './helper.js'`, urlFor, OFFERED))
      .toThrow(/a plugin is one file — bundle it/)
  })

  it('leaves full URLs alone', () => {
    const source = `import x from 'https://example.test/x.js'`
    expect(rewritePluginImports(source, urlFor, OFFERED)).toBe(source)
  })
})

describe('module shims', () => {
  it('re-export the live module the app published', () => {
    const names = installPluginModules(pluginModules())
    expect(names['@mumo/plugin-api']).toContain('PLUGIN_API_VERSION')
    expect(names['@mumo/core']).toContain('AnnotationStore')
    const published = (globalThis as Record<string, unknown>)[PLUGIN_MODULES_GLOBAL] as Record<string, object>
    expect(published['@mumo/core']).toBe(pluginModules()['@mumo/core'])
    const shim = moduleShimSource('@mumo/core', ['newId', 'not-an-identifier'])
    expect(shim).toContain('export const newId = m.newId')
    expect(shim).not.toContain('not-an-identifier')
    expect(exportNamesOf({ b: 1, a: 2, default: 3, 'x-y': 4 })).toEqual(['a', 'b'])
  })
})

describe('createPluginTestHost', () => {
  /** Counts 'press' annotations into a lane; a command records one at the playhead. */
  const counter: MumoPlugin = {
    id: 'counter', apiVersion: 3,
    activate(ctx) {
      let count = 0
      ctx.onStoreChange(() => { count = ctx.store.allAnnotations().filter(a => a.type === 'press').length })
      ctx.ui.registerLaneProvider(() => [{ id: 'count', label: 'presses', segments: [{ start: 0, end: 1, label: String(count) }] }])
      ctx.commands.register({ id: 'press', title: 'Press', run: () => { ctx.write.add('press', [{ type: 'time', start: ctx.time.now(), end: ctx.time.now() }]) } })
    },
  }

  it('runs a plugin against a real store, with a clock and write mode the test controls', async () => {
    const t = createPluginTestHost([counter])
    t.setTime(3)
    t.runCommand('press')
    await t.settle()
    expect(t.lanes()[0]!.segments[0]!.label).toBe('1')
    expect(t.store.allAnnotations()[0]!.anchors).toEqual([{ type: 'time', start: 3, end: 3 }])

    t.setSuggest(true)
    t.runCommand('press')
    await t.settle()
    expect(t.store.allAnnotations()).toHaveLength(1)                       // only suggested
    expect(t.store.allSuggestions().map(s => s.change.type)).toEqual(['annotation:add'])

    expect(() => { t.runCommand('nope') }).toThrow(/no command 'nope' \(registered: press\)/)
    t.destroy()
    expect(t.lanes()).toEqual([])
  })

  it('passes on a command\'s menu, availability and tick; one that throws counts as unavailable and off', () => {
    let on = false
    const plugin: MumoPlugin = {
      id: 'toggles', apiVersion: 3,
      activate(ctx) {
        ctx.commands.register({ id: 'overlay', title: 'Overlay', menu: 'view', checked: () => on, enabled: () => true, run: () => { on = !on } })
        ctx.commands.register({ id: 'plain', title: 'Plain', run: () => {} })
        ctx.commands.register({
          id: 'faulty', title: 'Faulty',
          enabled: () => { throw new Error('bad enabled') },
          checked: () => { throw new Error('bad checked') },
          run: () => {},
        })
      },
    }
    const t = createPluginTestHost([plugin], { tolerateErrors: true })
    const [overlay, plain, faulty] = t.host.commands()
    expect(overlay!.menu).toBe('view')
    expect(overlay!.checked!()).toBe(false)
    overlay!.run()
    expect(overlay!.checked!()).toBe(true)
    expect(overlay!.enabled!()).toBe(true)
    // Not declared stays not declared: the app reads that as "always available, no tick".
    expect(plain!.enabled).toBeUndefined()
    expect(plain!.checked).toBeUndefined()
    expect(faulty!.enabled!()).toBe(false)
    expect(faulty!.checked!()).toBe(false)
    expect(t.errors).toHaveLength(2)
    t.destroy()
  })

  it('surfaces errors the host contains, so a broken plugin fails its test', async () => {
    const broken: MumoPlugin = {
      id: 'broken', apiVersion: 3,
      activate(ctx) {
        ctx.onStoreChange(() => { throw new Error('bad recompute') })
        ctx.commands.register({ id: 'boom', title: 'Boom', run: () => { throw new Error('bad command') } })
      },
    }
    const t = createPluginTestHost([broken])
    expect(() => { t.runCommand('boom') }).toThrow(/plugin 'broken' command 'boom' threw: bad command/)
    t.store.addAnnotation('press', [])
    await expect(t.settle()).rejects.toThrow(/bad recompute/)

    const tolerant = createPluginTestHost([broken], { tolerateErrors: true })
    tolerant.runCommand('boom')
    expect(tolerant.errors).toHaveLength(1)
    expect(() => createPluginTestHost([{ id: 'dead', apiVersion: 3, activate() { throw new Error('no start') } }]))
      .toThrow(/plugin 'dead' activate threw: no start/)
  })
})
