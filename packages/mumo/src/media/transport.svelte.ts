// Transport: the playback commands behind the keyboard and the Media menu —
// play/pause, skip, play the next or previous utterance, loop, speed, and
// soloing one linked track.

import type { MultiMediaPlayer } from '@mumo/media-player'
import type { Session } from '../session.svelte.js'

export interface TransportDeps {
  readonly multiPlayer: MultiMediaPlayer
}

export function createTransport(session: Session, app: TransportDeps) {
  /** Playback rate, 1 = normal. */
  let mediaSpeed = $state(1)
  const { multiPlayer } = app

  let _soloPlayerIdx = $state<number | null>(null)

  const SPEED_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 5]

  function togglePlay() { multiPlayer.togglePlay() }
  function skip(sec: number) { multiPlayer.skip(sec) }

  function _timedUtts() {
    return session.timelineData.bars
      .filter(b => b.type === 'utterance' && b.start != null && b.end != null && !b.placeholder)
      .sort((a, b) => a.start - b.start)
  }

  function _uttIdxAtPlayhead(utts: typeof session.timelineData.bars) {
    let idx = utts.findIndex(b => session.playhead >= b.start && session.playhead < b.end)
    if (idx < 0) idx = utts.findLastIndex(b => b.start <= session.playhead)
    return idx
  }

  function _armAndPlay(bar: (typeof session.timelineData.bars)[number]) {
    session.loopRegion = { start: bar.start, end: bar.end }
    session.timeline?.setLoopRegion(session.loopRegion)
    multiPlayer.setLoop(session.loopRegion)
    multiPlayer.seek(bar.start)
    multiPlayer.play()
    session.editor?.focusBlock(bar.nodeId)
  }

  function toggleLoopPlay(): boolean {
    if (session.loopRegion) {
      multiPlayer.pause()
      session.loopRegion = null
      session.timeline?.setLoopRegion(null)
      multiPlayer.setLoop(null)
      return true
    }
    // prefer cursor-based utt (works in edit mode), fall back to playhead
    const cursorUtt = session.editor?.getUttAtCursor()
    if (cursorUtt) {
      session.loopRegion = { start: cursorUtt.start, end: cursorUtt.end }
      session.timeline?.setLoopRegion(session.loopRegion)
      multiPlayer.setLoop(session.loopRegion)
      multiPlayer.seek(cursorUtt.start)
      multiPlayer.play()
      return true
    }
    const utts = _timedUtts()
    const idx = _uttIdxAtPlayhead(utts)
    if (idx < 0) return false
    _armAndPlay(utts[idx]!)
    return true
  }

  /** Loop the timeline's selection, or else the selected bar; or stop looping. */
  function toggleLoop() {
    if (session.loopRegion) {
      session.loopRegion = null
      session.timeline?.setLoopRegion(null)
      multiPlayer.setLoop(null)
      return
    }
    // Prefer active timeline drag selection, then selected bar
    if (session.timelineSelection) {
      session.loopRegion = { ...session.timelineSelection }
    } else if (session.selectedId) {
      const bar = session.timelineData.bars.find(b => b.nodeId === session.selectedId)
      if (bar && bar.start != null && bar.end != null) {
        session.loopRegion = { start: bar.start, end: bar.end }
      }
    }
    session.timeline?.setLoopRegion(session.loopRegion)
    multiPlayer.setLoop(session.loopRegion)
    if (session.loopRegion) {
      multiPlayer.seek(session.loopRegion.start)
      multiPlayer.play()
    }
  }

  function playNextUtt(): boolean {
    const utts = _timedUtts()
    if (utts.length === 0) return false
    const idx = _uttIdxAtPlayhead(utts)
    const target = utts[idx + 1] ?? utts[utts.length - 1]!
    _armAndPlay(target)
    return true
  }

  // Single press: restart current utterance. If already near the start (<0.5s in), go to previous.
  function playCurrentOrPrevUtt(): boolean {
    const utts = _timedUtts()
    if (utts.length === 0) return false
    const idx = _uttIdxAtPlayhead(utts)
    if (idx < 0) { _armAndPlay(utts[0]!); return true }
    const cur = utts[idx]!
    const target = (session.playhead - cur.start < 0.5 && idx > 0) ? utts[idx - 1]! : cur
    _armAndPlay(target)
    return true
  }
  function setSpeed(s: number) { mediaSpeed = s; multiPlayer.setSpeed(s) }
  function stepSpeedUp()   { const i = SPEED_STEPS.findIndex(s => s > mediaSpeed); if (i >= 0) setSpeed(SPEED_STEPS[i]!) }
  function stepSpeedDown() { const arr = [...SPEED_STEPS].reverse(); const s = arr.find(s => s < mediaSpeed); if (s) setSpeed(s) }

  function _applySolo(idx: number | null) {
    _soloPlayerIdx = idx
    const players = multiPlayer.players
    if (idx === null) {
      multiPlayer.setAllMuted(false)
    } else {
      for (let i = 0; i < players.length; i++) multiPlayer.setPlayerMuted(players[i]!.id, i !== idx)
    }
  }
  function soloNextTrack() {
    const n = multiPlayer.players.length
    if (n === 0) return
    _applySolo(_soloPlayerIdx === null ? 0 : (_soloPlayerIdx + 1) % n)
  }
  function soloPrevTrack() {
    const n = multiPlayer.players.length
    if (n === 0) return
    _applySolo(_soloPlayerIdx === null ? n - 1 : (_soloPlayerIdx - 1 + n) % n)
  }
  function unmuteAllTracks() { _applySolo(null) }

  return {
    get mediaSpeed() { return mediaSpeed },
    set mediaSpeed(value) { mediaSpeed = value },
    togglePlay,
    skip,
    toggleLoopPlay,
    toggleLoop,
    playNextUtt,
    playCurrentOrPrevUtt,
    stepSpeedUp,
    stepSpeedDown,
    soloNextTrack,
    soloPrevTrack,
    unmuteAllTracks,
  }
}
