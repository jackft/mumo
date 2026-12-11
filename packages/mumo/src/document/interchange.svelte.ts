// Interchange: reading and writing the formats other tools use.
//
//  · ELAN — .eaf and .etf (templates), with what mumo cannot represent kept
//    aside so a round trip loses nothing;
//  · mumo's own XML — .mmeaf / .mmetf;
//  · plain exports — JSON, WebVTT, text, CSV;
//  · templates — a document's tiers and types without its content.
//
// The .mumo file itself is not here: see the document file controller.

import { eafTomumo, buildTemplateMerge, parseMMETF, parseETF } from '@mumo/serialization'
import type { EAFDocument } from '@mumo/serialization'
import { askText, notify } from '../shell/ask.svelte.js'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { schema } from '@mumo/core'
import type { DocumentJSON, TokenRecord } from '@mumo/core'
import { isDesktop } from '@mumo/media-player'
import type { MultiMediaPlayer } from '@mumo/media-player'
import type { FileController } from './fileController.js'
import type { Node } from 'prosemirror-model'
import type { Session } from '../session.svelte.js'

export type EafPassthrough = {
  media: import('@mumo/serialization').EAFMediaDescriptor[]
  properties: Array<{ name: string; value: string }>
}

export interface EafImportState {
  open: boolean
  eaf: EAFDocument | null
  eafFilePath: string | null
}

export interface InterchangeDeps {
  /** The whole document as plain JSON. */
  readonly getDoc: () => DocumentJSON
  readonly filecontroller: FileController
  readonly multiPlayer: MultiMediaPlayer
  /** Replace the open document with this one. */
  readonly applyNewDoc: (doc: Node, tokens?: TokenRecord[]) => void
}

export function createInterchange(session: Session, app: InterchangeDeps) {
  let eafPassthrough     = $state<EafPassthrough | null>(null)
  // Maps desc.mediaUrl → player.id for files loaded via the Load button (works without path matching)
  let eafSlotAssignments = $state(new Map<string, string>())
  let eafImportDlg = $state<EafImportState>({ open: false, eaf: null, eafFilePath: null })

  async function saveJSON() {
    const data = app.getDoc()
    if (session.embedConfig?.onSave) {
      await session.embedConfig.onSave(data)
    } else {
      app.filecontroller.downloadExport('json', { docJSON: data.doc as object, store: session.store })
    }
  }

  function exportVTT() {
    app.filecontroller.downloadExport('vtt', { docJSON: (session.editor?.liveDoc() ?? session.currentDoc).toJSON(), store: session.store })
  }
  function exportTXT() {
    app.filecontroller.downloadExport('txt', { docJSON: (session.editor?.liveDoc() ?? session.currentDoc).toJSON(), store: session.store })
  }
  function exportCSV() {
    app.filecontroller.downloadExport('csv', { docJSON: (session.editor?.liveDoc() ?? session.currentDoc).toJSON(), store: session.store })
  }

  function exportBoxesCSV() {
    app.filecontroller.downloadExport('boxes-csv', { docJSON: (session.editor?.liveDoc() ?? session.currentDoc).toJSON(), store: session.store })
  }

  async function setLanguage() {
    const next = await askText('Document language (BCP47 tag, e.g. en, en-US, fr):', session.documentLanguage)
    if (next !== null && next.trim()) session.documentLanguage = next.trim()
  }

  function trackToMediaUrl(track: import('@mumo/media-player').MediaTrack): string {
    return track.path ?? track.mediaUrl
  }

  function normalizeMimeType(raw: string): string {
    if (raw === 'audio/wav' || raw === 'audio/vnd.wave' || raw === 'audio/wave') return 'audio/x-wav'
    return raw
  }

  function _trackDescriptor(t: import('@mumo/media-player').MediaTrack, fallbackDesc?: import('@mumo/serialization').EAFMediaDescriptor) {
    const computedUrl = trackToMediaUrl(t)
    // In the browser track.path is null, so trackToMediaUrl returns the blob URL.
    // Prefer the stored descriptor URL (a real file:// path) over an ephemeral blob.
    const mediaUrl = computedUrl.startsWith('blob:') && fallbackDesc?.mediaUrl && !fallbackDesc.mediaUrl.startsWith('blob:')
      ? fallbackDesc.mediaUrl
      : computedUrl
    return {
      mediaUrl,
      ...(t.file.type ? { mimeType: normalizeMimeType(t.file.type) } : fallbackDesc?.mimeType ? { mimeType: fallbackDesc.mimeType } : {}),
      ...(t.mediaHash ? { mediaHash: t.mediaHash } : {}),
      ...(t.offsetSec ? { timeOriginMs: Math.round(t.offsetSec * 1000) } : fallbackDesc?.timeOrigin !== undefined ? { timeOriginMs: fallbackDesc.timeOrigin } : {}),
    }
  }

  function buildTrackOpts(players: readonly import('@mumo/media-player').MediaPlayer[]) {
    const passthrough = eafPassthrough
    const storedDescs = passthrough?.media ?? []

    // Build lookup maps for matching loaded players to stored descriptors
    const playerByPath = new SvelteMap<string, import('@mumo/media-player').MediaPlayer>()
    const playerByHash = new SvelteMap<string, import('@mumo/media-player').MediaPlayer>()
    for (const p of players) {
      if (p.track?.path) playerByPath.set(p.track.path, p)
      if (p.track?.mediaHash) playerByHash.set(p.track.mediaHash, p)
    }
    // Parse stored hashes from passthrough properties for hash-based matching
    const storedHashByIndex = new SvelteMap<number, string>()
    for (const prop of passthrough?.properties ?? []) {
      const m = prop.name.match(/^mumo:mediaHash:(\d+)$/)
      if (m) storedHashByIndex.set(parseInt(m[1]!), prop.value)
    }

    const coveredPlayers = new SvelteSet<import('@mumo/media-player').MediaPlayer>()
    type Desc = { mediaUrl: string; mimeType?: string; mediaHash?: string; timeOriginMs?: number }
    const descriptors: Desc[] = []

    for (let i = 0; i < storedDescs.length; i++) {
      const desc = storedDescs[i]!
      // Match by explicit slot assignment, then path, then hash
      const assignedId = eafSlotAssignments.get(desc.mediaUrl)
      let player = (assignedId ? players.find(p => p.id === assignedId) : undefined)
        ?? playerByPath.get(desc.mediaUrl)
      if (!player) {
        const h = storedHashByIndex.get(i)
        if (h) player = playerByHash.get(h)
      }
      if (player) {
        coveredPlayers.add(player)
        descriptors.push(_trackDescriptor(player.track!, desc))
      } else {
        // File not loaded this session — preserve stored descriptor as-is
        descriptors.push({
          mediaUrl: desc.mediaUrl,
          ...(desc.mimeType ? { mimeType: desc.mimeType } : {}),
          ...(desc.timeOrigin !== undefined ? { timeOriginMs: desc.timeOrigin } : {}),
        })
      }
    }

    // Append any players not covered by stored descriptors (includes all players when no passthrough)
    for (const p of players) {
      if (coveredPlayers.has(p)) continue
      const t = p.track
      if (!t) continue
      const url = trackToMediaUrl(t)
      if (!url) continue
      descriptors.push(_trackDescriptor(t))
    }

    const [primary, ...additional] = descriptors
    const passthroughProps = (passthrough?.properties ?? []).filter(p => !p.name.startsWith('mumo:mediaHash:'))
    return {
      ...(primary?.mediaUrl ? { mediaUrl: primary.mediaUrl } : {}),
      ...(primary?.mimeType ? { mimeType: primary.mimeType } : {}),
      ...(primary?.mediaHash ? { mediaHash: primary.mediaHash } : {}),
      ...(primary?.timeOriginMs !== undefined ? { timeOriginMs: primary.timeOriginMs } : {}),
      ...(additional.length ? { additionalMedia: additional } : {}),
      ...(passthroughProps.length ? { headerProperties: passthroughProps } : {}),
    } satisfies import('./formats.js').ExportOpts
  }

  function saveEAF(includeTokenTiers: boolean) {
    const opts: import('./formats.js').ExportOpts = {
      language: session.documentLanguage,
      ...buildTrackOpts(app.multiPlayer.players),
      includeTokenTiers,
    }
    app.filecontroller.downloadExport('eaf', { docJSON: (session.editor?.liveDoc() ?? session.currentDoc).toJSON(), store: session.store, tokenStore: session.tokenStore, opts })
  }

  function loadEAF() { void app.filecontroller.openFile(['eaf', 'etf']) }

  async function commitEafImport(opts: {
    transcriptTierIds: Set<string>
    glossTierIds: Set<string>
    tokenTiers: import('@mumo/serialization').TokenTierEntry[]
    updatedProjectConfig?: import('@mumo/serialization').TokenizationOpts
  }) {
    const { eaf } = eafImportDlg
    if (!eaf) return
    if (opts.updatedProjectConfig) session.store.setTokenizerConfig({ punctuationChars: opts.updatedProjectConfig.punctuationChars })
    try {
      const result = eafTomumo(eaf, {
        transcriptTierIds: [...opts.transcriptTierIds],
        glossTierIds: [...opts.glossTierIds],
        ...(opts.tokenTiers.length > 0 ? { tokenTiers: opts.tokenTiers } : {}),
      })
      const newDoc = schema.nodeFromJSON(result.doc)
      session.store.loadJSON({ annotations: result.annotations, tiers: result.tiers, vocabularies: result.vocabularies, linguisticTypes: result.linguisticTypes, participants: result.participants })
      session.store.loadTokenTimes(result.tokenTimes ?? {})
      app.applyNewDoc(newDoc, result.tokens)
      app.filecontroller.currentFormat = 'eaf'
      eafPassthrough = { media: eaf.media, properties: eaf.properties }
    } catch (err) {
      console.error('Failed to import EAF:', err)
      void notify('Could not import EAF.')
    }
    eafImportDlg = { ...eafImportDlg, open: false }

    if (eaf.languages.length > 0) session.documentLanguage = eaf.languages[0]!.langId

    if (eaf.media.length > 0) session.view.linkedMediaOpen = true
  }

  function loadMMEAF() { void app.filecontroller.openFile(['mmeaf', 'mmetf']) }

  function saveMMEAF() {
    const opts = buildTrackOpts(app.multiPlayer.players)
    app.filecontroller.downloadExport('mmeaf', { docJSON: (session.editor?.liveDoc() ?? session.currentDoc).toJSON(), store: session.store, tokenStore: session.tokenStore, opts })
  }

  function saveETF() {
    app.filecontroller.downloadExport('etf', { docJSON: {}, store: session.store })
  }

  function saveMMETF() {
    app.filecontroller.downloadExport('mmetf', { docJSON: {}, store: session.store })
  }

  function participantsFromDoc(): string[] {
    const seen = new SvelteSet<string>()
    for (const tier of session.store.allTiers()) {
      if (tier.participant) seen.add(tier.participant)
    }
    return [...seen].sort()
  }

  function loadJSON() { void app.filecontroller.openFile(['json']) }
  function openTemplate() { void app.filecontroller.openTemplate() }

  function saveTemplate() {
    if (app.filecontroller.currentFormat === 'eaf') saveETF()
    else saveMMETF()
  }

  let applyTemplateDlgOpen = $state(false)
  let applyTemplateDlgData = $state<ReturnType<typeof buildTemplateMerge> | null>(null)

  async function applyTemplate() {
    const file = await session.platform.openBinaryFile(['mmetf', 'etf'], 'Template files')
    if (!file) return
    const text = file.path && isDesktop(session.platform)
      ? new TextDecoder().decode(await session.platform.readFileAsBytes(file.path))
      : await file.file.text()
    const ext = (file.path ?? file.file.name).split('.').pop()?.toLowerCase()
    let tmpl: Parameters<typeof buildTemplateMerge>[0]
    try {
      tmpl = ext === 'mmetf' ? parseMMETF(text, { annotationSections: session.pluginHost.annotationSections() }) : parseETF(text)
    } catch {
      void notify('Could not parse template file.')
      return
    }
    applyTemplateDlgData = buildTemplateMerge(tmpl, session.store)
    applyTemplateDlgOpen = true
  }

  return {
    get eafPassthrough() { return eafPassthrough },
    set eafPassthrough(value) { eafPassthrough = value },
    get eafSlotAssignments() { return eafSlotAssignments },
    set eafSlotAssignments(value) { eafSlotAssignments = value },
    get eafImportDlg() { return eafImportDlg },
    set eafImportDlg(value) { eafImportDlg = value },
    saveJSON,
    exportVTT,
    exportTXT,
    exportCSV,
    exportBoxesCSV,
    setLanguage,
    trackToMediaUrl,
    normalizeMimeType,
    saveEAF,
    loadEAF,
    commitEafImport,
    loadMMEAF,
    saveMMEAF,
    saveETF,
    saveMMETF,
    participantsFromDoc,
    loadJSON,
    openTemplate,
    saveTemplate,
    get applyTemplateDlgOpen() { return applyTemplateDlgOpen },
    set applyTemplateDlgOpen(value) { applyTemplateDlgOpen = value },
    get applyTemplateDlgData() { return applyTemplateDlgData },
    applyTemplate,
  }
}
