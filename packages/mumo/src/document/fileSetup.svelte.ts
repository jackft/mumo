// The file controller for this app: what happens when a file is opened,
// and the formats documents can be imported from and exported to.

import { schema } from '@mumo/core'
import { parseXML, emitEAF, emitETF, parseMMEAF, parseMMETF, emitMMEAF, emitMMETF, emitVTT, emitTXT, emitCSV, emitBoxesCSV, NewerFormatError } from '@mumo/serialization'
import { notify } from '../shell/ask.svelte.js'
import type { createAudioAnalysis } from '../media/audioAnalysis.svelte.js'
import type { createDocumentFile } from './documentFile.svelte.js'
import { FileController } from './fileController.js'
import type { ImportResult } from './formats.js'
import type { createInterchange } from './interchange.svelte.js'
import type { Session } from '../session.svelte.js'
import type { createUserPlugins } from '../plugins/userPlugins.svelte.js'

export interface FileSetupDeps {
  /** Ask what to do with unsaved changes; false = the user cancelled. */
  readonly settleUnsavedWork: (about: string) => Promise<boolean>
  readonly docFile: ReturnType<typeof createDocumentFile>
  readonly interchange: ReturnType<typeof createInterchange>
  readonly userPlugins: ReturnType<typeof createUserPlugins>
  readonly audio: ReturnType<typeof createAudioAnalysis>
  /** Tell the user which plugins the document wants that are not installed. */
  readonly reportUnmetPlugins: () => void
}

export function createFileController(session: Session, app: FileSetupDeps): FileController {
  const { store } = session
  const { docFile, interchange, userPlugins } = app
  const annotationSections = () => session.pluginHost.annotationSections()

  const filecontroller = new FileController(session.platform, {
    mayReplaceDocument: () => app.settleUnsavedWork('opening another document'),
    onImported(result: ImportResult, _filename: string, _formatId: string) {
      const newDoc = schema.nodeFromJSON(result.docJSON)
      store.loadJSON(result.storeData)
      if (result.tokenTimes) store.loadTokenTimes(result.tokenTimes)
      docFile.applyNewDoc(newDoc, result.tokens)
      for (const sug of result.suggestions ?? []) store.addSuggestion(sug.change, sug.authorId, sug.note, sug.id)
      if (result.transcriptFont) session.transcriptFont = store.getTranscriptFont()
      if (result.language) session.documentLanguage = result.language
      app.reportUnmetPlugins()
    },
    onEafText(text: string, filePath: string | null) {
      try {
        const eaf = parseXML(text)
        interchange.eafImportDlg = { open: true, eaf, eafFilePath: filePath }
      } catch (err) {
        console.error('Failed to load EAF:', err)
        void notify('Could not load file — invalid EAF format.')
      }
    },
    async onMumoBytes(bytes: Uint8Array, _filename: string, path?: string | null) {
      try {
        await docFile.loadMumoBytes(bytes, path ?? null)
        // Environment-level plugins: the opened document's own project
        // directory may provide plugins (mumo.plugins.json) — sync them
        // (with the per-directory trust gate) now that the doc is in.
        void userPlugins.syncEnvPlugins(path).finally(app.reportUnmetPlugins)
      } catch (err) {
        console.error('Failed to load .mumo:', err)
        void notify(err instanceof NewerFormatError ? err.message : 'Could not load file — invalid .mumo format.')
      }
    },
  })

  filecontroller
    .registerImporter({
      id: 'mmeaf', label: 'MMEAF', extensions: ['mmeaf'],
      import(text) {
        const p = parseMMEAF(text, { annotationSections: annotationSections() })
        return { docJSON: p.doc as object, storeData: { annotations: p.annotations, tiers: p.tiers, vocabularies: p.vocabularies, linguisticTypes: p.linguisticTypes, patternSchemas: p.patternSchemas, patterns: p.patterns, participants: p.participants, symbolDefs: p.symbolDefs, entities: p.entities, artifacts: p.artifacts, relations: p.relations, pluginData: p.pluginData }, tokens: p.tokens, tokenTimes: p.tokenTimes, transcriptFont: p.transcriptFont, suggestions: p.suggestions }
      },
    })
    .registerImporter({
      id: 'mmetf', label: 'MMEAF template', extensions: ['mmetf'], isTemplate: true,
      import(text) {
        const p = parseMMETF(text, { annotationSections: annotationSections() })
        return { docJSON: p.doc as object, storeData: { annotations: p.annotations, tiers: p.tiers, vocabularies: p.vocabularies, linguisticTypes: p.linguisticTypes, patternSchemas: p.patternSchemas, patterns: p.patterns, participants: p.participants, symbolDefs: p.symbolDefs, entities: p.entities, artifacts: p.artifacts, relations: p.relations, pluginData: p.pluginData }, tokens: p.tokens, tokenTimes: p.tokenTimes, transcriptFont: p.transcriptFont }
      },
    })
    .registerImporter({
      id: 'json', label: 'JSON', extensions: ['json'],
      import(text) {
        const data = JSON.parse(text) as { doc: object; [k: string]: unknown }
        const tokens = data.tokens as import('@mumo/core').TokenRecord[] | undefined
        return { docJSON: data.doc, storeData: data as never, ...(tokens !== undefined ? { tokens } : {}) }
      },
    })
    .registerExporter({
      id: 'mmeaf', label: 'MMEAF', extension: 'mmeaf',
      export({ docJSON, store: s, tokenStore: ts, opts }) {
        return emitMMEAF(docJSON as never, s, {
          annotationSections: annotationSections(),
          ...(opts?.language !== undefined ? { language: opts.language } : {}),
          ...(opts?.mediaUrl !== undefined ? { mediaUrl: opts.mediaUrl } : {}),
          ...(opts?.mimeType ? { mimeType: opts.mimeType } : {}),
          ...(opts?.mediaHash ? { mediaHash: opts.mediaHash } : {}),
          ...(opts?.timeOriginMs !== undefined ? { timeOrigin: opts.timeOriginMs } : {}),
          ...(ts ? { tokenStore: ts } : {}),
          ...(opts?.includeTokenTiers && ts ? { includeWords: true } : {}),
          ...(opts?.additionalMedia?.length ? { additionalMedia: opts.additionalMedia.map(m => ({
            mediaUrl: m.mediaUrl,
            ...(m.mimeType ? { mimeType: m.mimeType } : {}),
            ...(m.mediaHash ? { mediaHash: m.mediaHash } : {}),
            ...(m.timeOriginMs !== undefined ? { timeOrigin: m.timeOriginMs } : {}),
          })) } : {}),
          pitchConfig: app.audio.buildPitchConfig(),
        }, ts)
      },
    })
    .registerExporter({
      id: 'mmetf', label: 'MMEAF template', extension: 'mmetf', isTemplate: true,
      export({ store: s }) { return emitMMETF(s, { annotationSections: annotationSections() }) },
    })
    .registerExporter({
      id: 'eaf', label: 'EAF', extension: 'eaf',
      export({ docJSON, store: s, tokenStore: ts, opts }) {
        return emitEAF(docJSON as never, s, {
          ...(opts?.language !== undefined ? { language: opts.language } : {}),
          ...(opts?.mediaUrl !== undefined ? { mediaUrl: opts.mediaUrl } : {}),
          ...(opts?.mimeType ? { mimeType: opts.mimeType } : {}),
          ...(opts?.mediaHash ? { mediaHash: opts.mediaHash } : {}),
          ...(opts?.timeOriginMs !== undefined ? { timeOrigin: opts.timeOriginMs } : {}),
          ...(ts ? { tokenStore: ts } : {}),
          ...(opts?.includeTokenTiers && ts ? { includeWords: true } : {}),
          ...(opts?.additionalMedia?.length ? { additionalMedia: opts.additionalMedia.map(m => ({
            mediaUrl: m.mediaUrl,
            ...(m.mimeType ? { mimeType: m.mimeType } : {}),
            ...(m.mediaHash ? { mediaHash: m.mediaHash } : {}),
            ...(m.timeOriginMs !== undefined ? { timeOrigin: m.timeOriginMs } : {}),
          })) } : {}),
          ...(opts?.headerProperties?.length ? { headerProperties: opts.headerProperties } : {}),
        })
      },
    })
    .registerExporter({
      id: 'etf', label: 'EAF template', extension: 'etf', isTemplate: true,
      export({ store: s }) { return emitETF(s) },
    })
    .registerExporter({
      id: 'json', label: 'JSON', extension: 'json', mimeType: 'application/json',
      export({ docJSON, store: s }) {
        return JSON.stringify({ version: 1, doc: docJSON, ...s.toJSON() }, null, 2)
      },
    })
    .registerExporter({
      id: 'vtt', label: 'WebVTT', extension: 'vtt', mimeType: 'text/vtt',
      export({ docJSON }) { return emitVTT(docJSON as never) },
    })
    .registerExporter({
      id: 'txt', label: 'Plain text', extension: 'txt', mimeType: 'text/plain',
      export({ docJSON }) { return emitTXT(docJSON as never) },
    })
    .registerExporter({
      id: 'csv', label: 'CSV', extension: 'csv', mimeType: 'text/csv',
      export({ docJSON, store: s }) { return emitCSV(docJSON as never, s) },
    })
    .registerExporter({
      id: 'boxes-csv', label: 'CSV (video boxes)', extension: 'boxes.csv', mimeType: 'text/csv',
      export({ store: s }) { return emitBoxesCSV(s) },
    })

  return filecontroller
}
