// A Session with nothing around it — no platform, no embedding page, a
// plugin host with a clock that never moves — for testing controllers.
import { PluginHost } from '@mumo/plugin-host'
import { Session } from '../../src/session.svelte.js'
import type { PlatformIO } from '../../src/platform.js'

export function makeSession(): Session {
  return new Session(
    { platform: {} as PlatformIO, embedConfig: undefined },
    (session) => new PluginHost(session.store, {
      now: () => 0, duration: () => 0, seek: () => {},
      onDurationChange: () => () => {}, onTick: () => () => {},
    }),
  )
}

/** Stands in for an object a test never looks inside: any property is
 *  another one, and calling it does nothing. */
export function inert<T>(): T {
  const target = function () {} as unknown as object
  const proxy: unknown = new Proxy(target, { get: (_t, key) => (key === 'then' ? undefined : proxy), apply: () => proxy })
  return proxy as T
}
