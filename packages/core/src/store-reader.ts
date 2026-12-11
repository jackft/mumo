import type { AnnotationStore } from './store.js'

/**
 * The document store's read side: every query, and subscribing to its
 * events, with nothing that changes the document.
 *
 * This is what a plugin is handed. A plugin's writes go through the write
 * API it is given instead, which is what keeps them inside Track changes,
 * ownership and undo — a plugin holding the store itself could step around
 * all three without noticing.
 */
export const STORE_READS = [
  // annotations
  'getAnnotation', 'allAnnotations', 'annotationsInRange', 'annotationsAtTime', 'byMarkId',
  'childrenOf', 'parentOf', 'ownerOf', 'removedWith', 'referencesOf', 'referrersOf',
  'getOrderedAnnotations', 'resolveTierConstraint', 'validateAnnotationTimes', 'getTokenTime',
  // tiers, participants, vocabularies
  'getTier', 'allTiers', 'allTiersOrdered', 'tierChildrenOf',
  'getParticipant', 'allParticipants',
  'getVocabulary', 'allVocabularies', 'getLinguisticType', 'allLinguisticTypes',
  // entities, relations, artifacts
  'getEntity', 'allEntities', 'entitiesByType', 'entityFor', 'mentionsOf', 'entitiesFor',
  'getRelation', 'allRelations', 'relationsFor', 'relationsFrom', 'relationsTo',
  'getArtifact', 'allArtifacts',
  // patterns, bookmarks
  'getPatternSchema', 'allPatternSchemas', 'getPattern', 'allPatterns', 'patternsForSchema',
  'getPatternGroup', 'allPatternGroups', 'getBookmark', 'allBookmarks',
  // suggestions
  'getSuggestion', 'allSuggestions', 'getSuggestionsByAuthor', 'suggestionsForPattern',
  // document settings and plugin data
  'getPluginData', 'allPluginData', 'getTokenizerConfig', 'getSymbolDefs', 'getTranscriptFont',
  'toJSON',
  // events
  'on', 'off',
] as const satisfies ReadonlyArray<keyof AnnotationStore>

export type StoreReader = Pick<AnnotationStore, typeof STORE_READS[number]>

/** A read-only view of `store`: the STORE_READS methods and nothing else.
 *  Reaching for anything more fails loudly, naming what to use instead. */
export function readOnlyStore(store: AnnotationStore): StoreReader {
  const reads = new Map<PropertyKey, unknown>(STORE_READS.map(name => [name, store[name].bind(store)]))
  return new Proxy({}, {
    get(_target, name) {
      if (reads.has(name)) return reads.get(name)
      // Not a method call at all (await, console.log, framework probes).
      if (typeof name === 'symbol' || name === 'then' || name === 'toString') return undefined
      throw new Error(`The store a plugin is given is read-only: '${name}' is not available. Change the document through the write API (ctx.write).`)
    },
    has: (_target, name) => reads.has(name),
    set() { throw new Error('The store a plugin is given is read-only.') },
  }) as StoreReader
}
