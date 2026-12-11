// The plugin host for a session, and the clock plugins watch.
//
// The host is what plugins talk to: it gives them the document's data, the
// media time, and a way into the transcript (read text, get the textlet to
// link to, reveal something). This builds one for a session; what it needs from the
// rest of the app — seeking, scrolling the transcript — is passed in.

import { PluginHost } from '@mumo/plugin-host'
import { baseTextContent, getMarkRawText } from '@mumo/core'
import { linkTextlet, linkTextletOnMark } from '../transcript/textlets.svelte.js'
import type { ID } from '@mumo/core'
import type { LinkedMedia, MediaApi } from '@mumo/plugin-api'
import type { MediaPlayer } from '@mumo/media-player'
import { fileName, mediaKeyOf } from '../media/videoBoxes.svelte.js'
import type { Session } from '../session.svelte.js'

/** Media time as plugins see it. The media session drives it; plugins
 *  subscribe through the host as they activate, which can be before any
 *  media exists. */
export class PluginClock {
  /** The media's length in seconds, 0 until it is known. */
  duration = 0
  readonly tickListeners = new Set<(t: number) => void>()
  readonly durationListeners = new Set<(seconds: number) => void>()

  /** The playhead moved. */
  tick(t: number): void { for (const listener of this.tickListeners) listener(t) }
  /** The media's length became known or changed. */
  setDuration(seconds: number): void {
    this.duration = seconds
    for (const listener of this.durationListeners) listener(seconds)
  }
}

/** The linked media as plugins see them. The media session keeps it
 *  current; plugins read it through the host. */
export class PluginMedia implements MediaApi {
  #items: LinkedMedia[] = []
  readonly #listeners = new Set<() => void>()

  list(): LinkedMedia[] { return this.#items }
  onChange(cb: () => void): () => void {
    this.#listeners.add(cb)
    return () => { this.#listeners.delete(cb) }
  }
  /** The players that are loaded now, the primary first. */
  setPlayers(players: readonly MediaPlayer[]): void {
    this.#items = players.filter(p => p.track && p.state).map(linkedMediaOf)
    for (const listener of this.#listeners) listener()
  }
}

/** A player's file as a plugin reads it. A file the user picked is read in
 *  place; one the app only has an address for (the desktop app, a hosted
 *  recording) is fetched a range at a time. */
function linkedMediaOf(player: MediaPlayer): LinkedMedia {
  const track = player.track!
  const key = mediaKeyOf(player)
  const local = track.file.size > 0 ? track.file : null
  let remoteSize: Promise<number> | null = null
  /** What a ranged request answers with; a server that ignores the range
   *  answers with the whole file, which is cut down here. */
  async function fetchRange(start: number, end: number): Promise<{ data: ArrayBuffer; total: number }> {
    const res = await fetch(track.mediaUrl, { headers: { Range: `bytes=${start}-${end - 1}` } })
    if (!res.ok) throw new Error(`could not read ${fileName(key)}: HTTP ${res.status}`)
    const body = await res.arrayBuffer()
    if (res.status !== 206) return { data: body.slice(start, end), total: body.byteLength }
    const total = Number(/\/(\d+)\s*$/.exec(res.headers.get('Content-Range') ?? '')?.[1])
    return { data: body, total: Number.isFinite(total) ? total : start + body.byteLength }
  }
  return {
    key,
    name: fileName(key),
    kind: player.state?.kind === 'audio' ? 'audio' : 'video',
    offsetSeconds: track.offsetSec,
    byteLength: () => local ? Promise.resolve(local.size) : (remoteSize ??= fetchRange(0, 1).then(r => r.total)),
    bytes: async (start, end) => local ? local.slice(start, end).arrayBuffer() : (await fetchRange(start, end)).data,
  }
}

export interface PluginHostDeps {
  /** Move the playhead. */
  readonly seek: (seconds: number) => void
  /** Show an annotation wherever it is anchored. */
  readonly navigateToAnnotation: (id: ID, atSeconds?: number) => void
  /** Bring a mark into view in the transcript. */
  readonly scrollToMark: (markId: string) => void
  /** Highlight a mark in the transcript, or none. */
  readonly highlightMark: (markId: string | null) => void
}

export function createPluginHost(session: Session, app: PluginHostDeps): PluginHost {
  const clock = session.pluginClock
  return new PluginHost(session.store, {
    now: () => session.timeKeeper.getTime(),
    duration: () => clock.duration,
    onDurationChange: (cb) => { clock.durationListeners.add(cb); return () => { clock.durationListeners.delete(cb) } },
    seek: (t) => { app.seek(t) },
    onTick: (cb) => { clock.tickListeners.add(cb); return () => { clock.tickListeners.delete(cb) } },
  }, {
    media: session.pluginMedia,
    // Plugin writes are tracked changes while the document is in suggest mode.
    writeMode: () => ({ suggest: session.suggestMode }),
    transcript: {
      doc: () => session.editor?.liveDoc() ?? null,
      linkTextlet: (from, to) => linkTextlet(session, { from, to }),
      linkTextletOnMark: (markId) => linkTextletOnMark(session, markId),
      textAt: (anchor) => {
        const doc = session.editor?.liveDoc() ?? session.currentDoc
        if (anchor.type === 'mark') {
          let found: { utteranceId: ID; text: string } | null = null
          doc.forEach(utterance => {
            const utteranceId = utterance.attrs['id'] as ID | undefined
            if (found || !utteranceId) return
            utterance.forEach(child => {
              if (!found && child.marks.some(mark => mark.type.name === 'annotation' && mark.attrs['id'] === anchor.markId)) {
                found = { utteranceId, text: getMarkRawText(doc, anchor.markId) }
              }
            })
          })
          return found
        }
        // Where in which utterance the anchor's words are.
        const first = anchor.type === 'word-range' ? session.tokenStore.getToken(anchor.fromWordId) : anchor.type === 'token' ? session.tokenStore.getToken(anchor.tokenId) : undefined
        const last = anchor.type === 'word-range' ? session.tokenStore.getToken(anchor.toWordId) : first
        const utteranceId = anchor.type === 'utterance' ? anchor.uttId : first?.uttId
        if (!utteranceId || (anchor.type !== 'utterance' && (!first || !last || first.uttId !== last.uttId))) return null
        let text: string | null = null
        doc.forEach(utterance => {
          if (utterance.attrs['id'] !== utteranceId) return
          const whole = baseTextContent(utterance)
          text = first && last ? whole.slice(first.startOffset, last.endOffset) : whole
        })
        return text === null ? null : { utteranceId, text }
      },
      removeMark: (markId) => { session.editor?.removeAnnotationMark(markId) },
      speakerOf: (utteranceId) => {
        let speaker: string | null = null
        ;(session.editor?.liveDoc() ?? session.currentDoc).forEach(utterance => {
          if (utterance.attrs['id'] === utteranceId) speaker = (utterance.attrs['participant'] as string | undefined) ?? null
        })
        return speaker
      },
      reveal: ({ annotationId, markId, atSeconds }) => {
        if (annotationId) { app.navigateToAnnotation(annotationId, atSeconds); return }
        if (atSeconds !== undefined) app.seek(atSeconds)
        if (markId) app.scrollToMark(markId)
      },
      highlightMark: (markId) => { app.highlightMark(markId) },
    },
  })
}
