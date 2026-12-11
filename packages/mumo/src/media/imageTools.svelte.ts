// Images in the transcript: visualization blocks (a screenshot of the video
// or a spectrogram of a stretch of audio) and comment blocks, and the two
// popup menus that fill them in.

import type { ImageProvenance } from '@mumo/core'
import type { MultiMediaPlayer } from '@mumo/media-player'
import type { Session } from '../session.svelte.js'

export interface ImageToolsDeps {
  readonly multiPlayer: MultiMediaPlayer
}

export function createImageTools(session: Session, app: ImageToolsDeps) {
  const { imageRegistry } = session
  const { multiPlayer } = app

  function computeInitialWidth(url: string): Promise<number> {
    return new Promise(resolve => {
      const img = new Image()
      img.onload = () => {
        const scale = Math.min(1, 150 / img.naturalWidth, 150 / img.naturalHeight)
        resolve(Math.max(1, Math.round(img.naturalWidth * scale)))
      }
      img.onerror = () => resolve(150)
      img.src = url
    })
  }

  function fillImageNode(id: string, url: string, width: number, provenance: ImageProvenance) {
    imageRegistry.set(id, url)
    session.editor?.updateImageNode(id, width, provenance)
  }

  let menu = $state<{ id: string; x: number; y: number } | null>(null)
  let cropBlob = $state<Blob | null>(null)
  let pendingCropId = ''

  function insertVisualizationBlock(type = 'screenshot') {
    session.editor?.insertVisualizationBlock(type)
  }

  function insertCommentBlock() {
    session.editor?.insertCommentBlock()
  }

  // Viz context menu
  let vizMenu = $state<{
    vizId: string; vizType: string
    startSeconds: number | null; endSeconds: number | null
    editStart: number | null; editEnd: number | null
    channelId: string
    x: number; y: number
  } | null>(null)

  function onVizContextMenu(
    vizId: string, vizType: string,
    startSeconds: number | null, endSeconds: number | null,
    x: number, y: number,
  ) {
    const defaultCh = session.mediaSignals.find(s => s.kind === 'spectrogram')
    const initStart = session.timelineSelection?.start ?? startSeconds
    const initEnd   = session.timelineSelection?.end   ?? endSeconds
    vizMenu = { vizId, vizType, startSeconds, endSeconds, editStart: initStart, editEnd: initEnd, channelId: defaultCh?.id ?? '', x, y }
  }

  function _insertImageIntoViz(vizId: string): string | null {
    return session.editor?.insertImageIntoViz(vizId) ?? null
  }

  async function generateSpectForViz(vizId: string, channelId: string, startSeconds: number, endSeconds: number) {
    const ch = session.mediaSignals.find(s => s.id === channelId)
    if (!ch) return
    const dataUrl = session.timeline?.cropSpectrogram(ch.id, startSeconds, endSeconds)
    if (!dataUrl) return
    const imageId = _insertImageIntoViz(vizId)
    if (!imageId) return
    const w = await computeInitialWidth(dataUrl)
    fillImageNode(imageId, dataUrl, w, { kind: 'spectrogram-clip', startSeconds, endSeconds })
  }

  function onImageActivate(id: string, x: number, y: number) {
    menu = { id, x, y }
  }

  function focusFirstMenuItem(node: HTMLElement) {
    const btn = node.querySelector<HTMLButtonElement>('button:not(:disabled)')
    btn?.focus()
  }

  function onMenuKeydown(e: KeyboardEvent) {
    const menuEl = e.currentTarget as HTMLElement
    const items = [...menuEl.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const idx = items.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(idx + 1) % items.length]?.focus() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(idx - 1 + items.length) % items.length]?.focus() }
    else if (e.key === 'Escape') { menu = null }
  }

  async function screenshotFull() {
    const id = menu!.id
    menu = null
    const player = multiPlayer.primary
    if (!player) return
    const blob = await player.captureFrame()
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const width = await computeInitialWidth(url)
    const mediaTimeMs = Math.round((multiPlayer.getPlaybackTime() - (player.track?.offsetSec ?? 0)) * 1000)
    const mediaPath = player.track?.path ?? player.state?.filename ?? ''
    fillImageNode(id, url, width, { kind: 'screenshot', mediaPath, mediaTimeMs })
  }

  async function screenshotCrop() {
    const id = menu!.id
    menu = null
    const player = multiPlayer.primary
    if (!player) return
    const blob = await player.captureFrame()
    if (!blob) return
    pendingCropId = id
    cropBlob = blob
  }

  async function onCropConfirm(croppedBlob: Blob) {
    const id = pendingCropId
    cropBlob = null
    pendingCropId = ''
    const url = URL.createObjectURL(croppedBlob)
    const width = await computeInitialWidth(url)
    const player = multiPlayer.primary
    const mediaTimeMs = player
      ? Math.round((multiPlayer.getPlaybackTime() - (player.track?.offsetSec ?? 0)) * 1000)
      : 0
    const mediaPath = player?.track?.path ?? player?.state?.filename ?? ''
    fillImageNode(id, url, width, { kind: 'screenshot', mediaPath, mediaTimeMs })
  }

  async function upload() {
    const id = menu!.id
    menu = null
    const result = await session.platform.openBinaryFile(['png', 'jpg', 'jpeg', 'gif', 'webp'])
    if (!result) return
    const url = URL.createObjectURL(result.file)
    const width = await computeInitialWidth(url)
    fillImageNode(id, url, width, { kind: 'upload', filename: result.file.name })
  }

  return {
    get menu() { return menu },
    set menu(value) { menu = value },
    get cropBlob() { return cropBlob },
    set cropBlob(value) { cropBlob = value },
    get pendingCropId() { return pendingCropId },
    set pendingCropId(value) { pendingCropId = value },
    insertVisualizationBlock,
    insertCommentBlock,
    get vizMenu() { return vizMenu },
    set vizMenu(value) { vizMenu = value },
    onVizContextMenu,
    generateSpectForViz,
    onImageActivate,
    focusFirstMenuItem,
    onMenuKeydown,
    screenshotFull,
    screenshotCrop,
    onCropConfirm,
    upload,
  }
}
