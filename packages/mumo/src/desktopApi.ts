// The desktop bridge: everything the Electron shell offers the app, in one
// type. The preload script implements it (`window.electronAPI`), the main
// process's IPC handlers answer it, and the app reads it through
// desktopApi() — so a call whose arguments or result drift from the other
// side fails to compile instead of failing at run time.
//
// The web build has no bridge: desktopApi() returns null there.

import type { SystemFonts } from '@mumo/media-player'
import type {
  AnnotationSearchResult, CollectionDef, ParticipantFacets, CollectionItem, CollectionQuery, CollectionSearchResult,
  CompositeAnnQuery, CompositeUttQuery, FolderDocument, MetricFacet, PatternSearchResult, SavedQuery,
  SequenceQuery, SequenceSearchResult, TierOverlapQuery, TierOverlapSearchResult, UtteranceSearchResult,
} from './collection/collectionTypes.js'

/** One thing put into a curated collection. */
export interface NewCollectionItem {
  kind: string
  docPath: string
  refId?: string | null
  startS?: number | null
  endS?: number | null
  label?: string | null
  note?: string | null
}

/** What a recovery copy is a copy of (see recovery.ts). */
export interface RecoveryInfo {
  /** The window (session) that wrote it. */
  id: string
  /** The document's file name and path when it had them. */
  filename: string | null
  filePath: string | null
  /** When the copy was written (ms since epoch). */
  writtenAt: number
}

export interface CollectionSyncResult {
  scanned: number
  updated: number
  removed: number
}

export interface DesktopAPI {
  // Files
  openTextFile(extensions: string[], label?: string): Promise<{ text: string; path: string; name: string } | null>
  openBinaryFile(extensions: string[], label?: string): Promise<{ path: string; name: string } | null>
  readFileAsBytes(path: string): Promise<Uint8Array>
  fileExists(path: string): Promise<boolean>
  showSaveDialog(defaultName: string): Promise<string | null>
  saveFile(filePath: string, data: Uint8Array): Promise<void>
  listSystemFonts(): Promise<SystemFonts>
  // Preferences (one JSON object per machine)
  readPrefs(): Promise<Record<string, unknown>>
  writePrefs(prefs: unknown): Promise<void>
  // Unsaved work
  /** Tell the shell whether this window has unsaved changes. While it has,
   *  closing the window sends the menu action 'window:close-requested'
   *  instead of closing it. */
  setUnsaved(unsaved: boolean): Promise<void>
  /** Close this window now, unsaved changes or not. */
  closeWindow(): Promise<void>
  /** Recovery copies (see recovery.ts). */
  recoveryWrite(info: RecoveryInfo, bytes: Uint8Array): Promise<void>
  recoveryClear(id: string): Promise<void>
  recoveryOrphans(): Promise<RecoveryInfo[]>
  recoveryTake(id: string): Promise<Uint8Array | null>
  // Windows and menus
  newWindow(): Promise<void>
  /** Colour the window's title bar buttons to match the app theme (Windows, Linux). */
  setTitleBarTheme(theme: 'light' | 'dark'): Promise<void>
  onMenuAction(callback: (action: string) => void): void
  // User plugins
  /** The plugins a folder's mumo.plugins.json lists (nothing is trusted
   *  yet). `hash` identifies the file's content ('' when unreadable), so a
   *  plugin that changes after it was trusted can be noticed. */
  pluginsScanEnv(dirPath: string): Promise<Array<{ name: string; path: string; hash: string }>>
  /** Allow these plugin files to be loaded (after the user trusted the folder). */
  pluginsAllowEnv(paths: string[]): Promise<void>
  /** Tell the shell which modules plugins may import, and their export
   *  names — it serves the plugin files and so rewrites their imports. */
  pluginsSetModules(exportNames: Record<string, string[]>): Promise<void>
  // Collection: watched folders and the search index over them
  collectionGetFolders(): Promise<string[]>
  collectionAddFolder(): Promise<string | null>
  collectionRemoveFolder(path: string): Promise<void>
  collectionSync(folders?: string[]): Promise<CollectionSyncResult>
  collectionGetFolderDocuments(): Promise<FolderDocument[]>
  collectionSearch(q: CollectionQuery): Promise<CollectionSearchResult>
  collectionSearchUtterances(q: CollectionQuery): Promise<UtteranceSearchResult>
  collectionSearchUtterancesComposite(q: CompositeUttQuery): Promise<UtteranceSearchResult>
  collectionSearchSequences(q: SequenceQuery): Promise<SequenceSearchResult>
  collectionSearchPatterns(q: CollectionQuery): Promise<PatternSearchResult>
  collectionSearchAnnotations(q: CollectionQuery): Promise<AnnotationSearchResult>
  collectionSearchAnnotationsComposite(q: CompositeAnnQuery): Promise<AnnotationSearchResult>
  collectionSearchTierOverlaps(q: TierOverlapQuery): Promise<TierOverlapSearchResult>
  collectionGetTierNames(): Promise<string[]>
  collectionGetParticipants(): Promise<string[]>
  collectionGetSpeakers(): Promise<string[]>
  collectionGetParticipantFacets(): Promise<ParticipantFacets>
  collectionGetSchemaNames(): Promise<string[]>
  collectionGetCodes(): Promise<string[]>
  collectionGetMetricFacets(schemaName: string): Promise<MetricFacet[]>
  collectionGetSlotNames(schemaName?: string): Promise<string[]>
  // Saved queries
  collectionSavedQueriesList(): Promise<SavedQuery[]>
  collectionSavedQueriesSave(name: string, queryJson: string): Promise<void>
  collectionSavedQueriesDelete(id: number): Promise<void>
  // Curated collections
  collectionSetsList(): Promise<CollectionDef[]>
  collectionSetsCreate(name: string): Promise<number>
  collectionSetsDelete(id: number): Promise<void>
  collectionSetsAddItem(collectionId: number, item: NewCollectionItem): Promise<void>
  collectionSetsItems(collectionId: number): Promise<CollectionItem[]>
  collectionSetsRemoveItem(itemId: number): Promise<void>
  // Opening documents from results
  /** False when the link names nothing this machine has indexed. */
  collectionOpenPermalink(link: string): Promise<boolean>
  collectionOpenBookmark(filePath: string, bookmarkId: string): Promise<void>
  collectionOpenAtTime(filePath: string, timeSeconds: number): Promise<void>
}

/** Every member except the one event subscription is a request the main
 *  process answers. */
export type DesktopRequest = Exclude<keyof DesktopAPI, 'onMenuAction'>

/** The IPC channel each request travels on — the one table both the preload
 *  script (which sends) and the main process (which answers) are built from. */
export const DESKTOP_CHANNELS = {
  openTextFile: 'open-text-file',
  openBinaryFile: 'open-binary-file',
  readFileAsBytes: 'read-file-bytes',
  fileExists: 'file-exists',
  showSaveDialog: 'show-save-dialog',
  saveFile: 'save-file',
  listSystemFonts: 'list-system-fonts',
  readPrefs: 'read-prefs',
  writePrefs: 'write-prefs',
  setTitleBarTheme: 'set-title-bar-theme',
  pluginsScanEnv: 'plugins:scan-env',
  pluginsAllowEnv: 'plugins:allow-env',
  pluginsSetModules: 'plugins:set-modules',
  newWindow: 'new-window',
  setUnsaved: 'window:set-unsaved',
  closeWindow: 'window:close',
  recoveryWrite: 'recovery:write',
  recoveryClear: 'recovery:clear',
  recoveryOrphans: 'recovery:orphans',
  recoveryTake: 'recovery:take',
  collectionGetFolders: 'collection:get-folders',
  collectionAddFolder: 'collection:add-folder',
  collectionRemoveFolder: 'collection:remove-folder',
  collectionSync: 'collection:sync',
  collectionSearch: 'collection:search',
  collectionSearchUtterances: 'collection:search-utterances',
  collectionSearchPatterns: 'collection:search-patterns',
  collectionSearchSequences: 'collection:search-sequences',
  collectionSearchUtterancesComposite: 'collection:search-utterances-composite',
  collectionSearchAnnotations: 'collection:search-annotations',
  collectionSearchTierOverlaps: 'collection:search-tier-overlaps',
  collectionGetTierNames: 'collection:get-tier-names',
  collectionSearchAnnotationsComposite: 'collection:search-annotations-composite',
  collectionSetsList: 'collection:sets-list',
  collectionSetsCreate: 'collection:sets-create',
  collectionSetsDelete: 'collection:sets-delete',
  collectionSetsAddItem: 'collection:sets-add-item',
  collectionSetsItems: 'collection:sets-items',
  collectionSetsRemoveItem: 'collection:sets-remove-item',
  collectionOpenPermalink: 'collection:open-permalink',
  collectionGetMetricFacets: 'collection:get-metric-facets',
  collectionGetSlotNames: 'collection:get-slot-names',
  collectionSavedQueriesList: 'collection:saved-queries-list',
  collectionSavedQueriesSave: 'collection:saved-queries-save',
  collectionSavedQueriesDelete: 'collection:saved-queries-delete',
  collectionGetFolderDocuments: 'collection:get-folder-documents',
  collectionGetParticipants: 'collection:get-participants',
  collectionGetSpeakers: 'collection:get-speakers',
  collectionGetParticipantFacets: 'collection:get-participant-facets',
  collectionGetSchemaNames: 'collection:get-schema-names',
  collectionGetCodes: 'collection:get-codes',
  collectionOpenBookmark: 'collection:open-bookmark',
  collectionOpenAtTime: 'collection:open-at-time',
} as const satisfies Record<DesktopRequest, string>

/** Channel on which the shell pushes menu actions to a window. */
export const MENU_ACTION_CHANNEL = 'menu-action'

/** The desktop bridge, or null in the web build. */
export function desktopApi(): DesktopAPI | null {
  if (typeof window === 'undefined') return null
  return (window as unknown as { electronAPI?: DesktopAPI }).electronAPI ?? null
}
