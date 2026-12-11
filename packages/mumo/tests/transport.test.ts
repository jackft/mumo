// The transport: playback speed, and playing the transcript one utterance
// at a time.
import { describe, expect, it } from 'vitest'
import type { MultiMediaPlayer } from '@mumo/media-player'
import type { BarItem } from '@mumo/timeline'
import { createTransport } from '../src/media/transport.svelte.js'
import { makeSession } from './helpers/session.js'

/** A player that only records what it was asked to do. */
function fakePlayer() {
  const calls: string[] = []
  const player = {
    players: [],
    setSpeed: (s: number) => calls.push(`speed ${s}`),
    setLoop: (r: { start: number; end: number } | null) => calls.push(r ? `loop ${r.start}-${r.end}` : 'loop off'),
    seek: (t: number) => calls.push(`seek ${t}`),
    play: () => calls.push('play'),
    pause: () => calls.push('pause'),
    togglePlay: () => calls.push('toggle'),
    skip: (s: number) => calls.push(`skip ${s}`),
  }
  return { calls, player: player as unknown as MultiMediaPlayer }
}

function utterance(id: string, start: number, end: number): BarItem {
  return { id, nodeId: id, type: 'utterance', start, end, laneId: 'A', label: id } as unknown as BarItem
}

function setup(bars: BarItem[] = []) {
  const session = makeSession()
  session.timelineData = { lanes: [], bars }
  const { calls, player } = fakePlayer()
  return { session, calls, transport: createTransport(session, { multiPlayer: player }) }
}

describe('transport speed', () => {
  it('steps up and down through the fixed speeds', () => {
    const { transport, calls } = setup()
    transport.stepSpeedUp()
    expect(transport.mediaSpeed).toBe(1.25)
    transport.stepSpeedDown(); transport.stepSpeedDown()
    expect(transport.mediaSpeed).toBe(0.75)
    expect(calls).toEqual(['speed 1.25', 'speed 1', 'speed 0.75'])
  })

  it('stops at the fastest and the slowest', () => {
    const { transport } = setup()
    for (let i = 0; i < 20; i++) transport.stepSpeedUp()
    expect(transport.mediaSpeed).toBe(5)
    for (let i = 0; i < 20; i++) transport.stepSpeedDown()
    expect(transport.mediaSpeed).toBe(0.5)
  })
})

describe('transport utterance playback', () => {
  const bars = [utterance('u1', 0, 2), utterance('u2', 3, 5), utterance('u3', 6, 8)]

  it('does nothing when no utterance has a time', () => {
    const { transport, calls } = setup()
    expect(transport.playNextUtt()).toBe(false)
    expect(transport.playCurrentOrPrevUtt()).toBe(false)
    expect(calls).toEqual([])
  })

  it('plays the utterance after the one under the playhead, looped', () => {
    const { transport, session, calls } = setup(bars)
    session.playhead = 1
    expect(transport.playNextUtt()).toBe(true)
    expect(session.loopRegion).toEqual({ start: 3, end: 5 })
    expect(calls).toEqual(['loop 3-5', 'seek 3', 'play'])
  })

  it('stays on the last utterance at the end', () => {
    const { transport, session } = setup(bars)
    session.playhead = 7
    transport.playNextUtt()
    expect(session.loopRegion).toEqual({ start: 6, end: 8 })
  })

  it('restarts the current utterance, or goes to the previous one when already at its start', () => {
    const { transport, session } = setup(bars)
    session.playhead = 4.5
    transport.playCurrentOrPrevUtt()
    expect(session.loopRegion).toEqual({ start: 3, end: 5 })
    session.playhead = 3.2
    transport.playCurrentOrPrevUtt()
    expect(session.loopRegion).toEqual({ start: 0, end: 2 })
  })

  it('toggleLoopPlay starts a loop on the utterance under the playhead, then stops it', () => {
    const { transport, session, calls } = setup(bars)
    session.playhead = 6.5
    expect(transport.toggleLoopPlay()).toBe(true)
    expect(session.loopRegion).toEqual({ start: 6, end: 8 })
    expect(transport.toggleLoopPlay()).toBe(true)
    expect(session.loopRegion).toBeNull()
    expect(calls.slice(-2)).toEqual(['pause', 'loop off'])
  })
})
