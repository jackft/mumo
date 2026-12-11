// What plugins are told about the document's linked media.
import { describe, it, expect } from 'vitest'
import { AnnotationStore } from '@mumo/core'
import type { LinkedMedia, PluginContext, TimeApi } from '@mumo/plugin-api'
import { PluginHost } from '../src/host.js'

const fakeTime: TimeApi = { now: () => 0, seek: () => {}, onTick: () => () => {} }
const video: LinkedMedia = {
  key: '/v/cam.mp4', name: 'cam.mp4', kind: 'video', offsetSeconds: 12,
  byteLength: () => Promise.resolve(4), bytes: (start, end) => Promise.resolve(new Uint8Array([1, 2, 3, 4]).slice(start, end).buffer),
}

describe('ctx.media', () => {
  it('lists the linked media and says when they change, until the plugin goes', () => {
    let items: LinkedMedia[] = []
    const listeners = new Set<() => void>()
    const host = new PluginHost(new AnnotationStore(), fakeTime, {
      media: { list: () => items, onChange: (cb) => { listeners.add(cb); return () => { listeners.delete(cb) } } },
    })
    let ctx!: PluginContext
    const seen: string[][] = []
    host.use({ id: 'p', apiVersion: 1, activate: (c) => { ctx = c; c.media.onChange(() => { seen.push(c.media.list().map(m => m.key)) }) } })
    expect(ctx.media.list()).toEqual([])

    items = [video]
    for (const cb of listeners) cb()
    expect(seen).toEqual([['/v/cam.mp4']])

    host.deactivate('p')
    expect(listeners.size).toBe(0)
  })

  it('is empty for a host with no media, and a listener that throws is contained', () => {
    const errors: string[] = []
    let fire = () => {}
    const host = new PluginHost(new AnnotationStore(), fakeTime, {
      media: { list: () => [video], onChange: (cb) => { fire = cb; return () => {} } },
      onPluginError: (_id, what) => { errors.push(what) },
    })
    host.use({ id: 'p', apiVersion: 1, activate: (c) => { c.media.onChange(() => { throw new Error('boom') }) } })
    expect(() => { fire() }).not.toThrow()
    expect(errors).toEqual(['media change listener'])

    let ctx!: PluginContext
    new PluginHost(new AnnotationStore(), fakeTime).use({ id: 'q', apiVersion: 1, activate: (c) => { ctx = c } })
    expect(ctx.media.list()).toEqual([])
  })
})
