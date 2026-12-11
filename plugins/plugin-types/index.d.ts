// GENERATED FILE — do not edit. Regenerate with `pnpm gen:plugin-types`.
//
// Types for the modules mumo offers to plugins. They are ambient: once this
// file is part of your project (see the package README), imports of
// '@mumo/plugin-api', '@mumo/core' and '@mumo/symbolic-parser' are typed.
//
// What is safe to rely on is '@mumo/plugin-api', versioned by
// PLUGIN_API_VERSION. '@mumo/core' and '@mumo/symbolic-parser' are the app's
// internals and can change between releases.

declare module '@mumo/core' {
  import { Node as Node$1, Schema } from 'prosemirror-model';
  import { Plugin as Plugin$1, PluginKey } from 'prosemirror-state';
  import * as Y from 'yjs';

  export class AnnotationStore extends TypedEmitter<StoreEvents> {
  	readonly ydoc: Y.Doc;
  	private yAnnotations;
  	private yRelations;
  	private yTiers;
  	private yVocabularies;
  	private yLinguisticTypes;
  	private yPatternSchemas;
  	private yPatterns;
  	private yPatternSlots;
  	private yPatternNotes;
  	private yPatternGroups;
  	private ySuggestions;
  	private ownerRules;
  	private yBookmarks;
  	private yTokenTimes;
  	private yAnnotationLists;
  	private yParticipants;
  	private yEntities;
  	private yArtifacts;
  	private yPluginData;
  	private yConfig;
  	private timeIndex;
  	private _childrenIndex;
  	private _tokenChildrenIndex;
  	private _annsByTier;
  	private _tierChildrenIndex;
  	private _relationsByEndpoint;
  	private _annsByMark;
  	private _slotsByPattern;
  	private _notesByPattern;
  	private _entitiesByType;
  	/** Optional: inject track presence bounds for annotation time validation. */
  	trackPresenceProvider: ((trackSetId: ID, trackId: ID) => {
  		startSeconds: number;
  		endSeconds: number;
  	} | null) | null;
  	constructor(ydoc?: Y.Doc);
  	/** Returns all Y types owned by this store (for UndoManager scope). */
  	getYTypes(): Y.AbstractType<any>[];
  	private _listKey;
  	private _getList;
  	/** Must be called inside a Yjs transaction. */
  	private _getOrCreateList;
  	private _rebuildIndexes;
  	private _addToEntityIndex;
  	private _removeFromEntityIndex;
  	private _addToRelationIndex;
  	private _removeFromRelationIndex;
  	private _addToMarkIndex;
  	private _removeFromMarkIndex;
  	private _addToSlotIndex;
  	private _removeFromSlotIndex;
  	private _addToNotesIndex;
  	private _removeFromNotesIndex;
  	private _addToChildIndex;
  	private _removeFromChildIndex;
  	private _addToTierIndex;
  	private _removeFromTierIndex;
  	private _addToTierChildrenIndex;
  	private _removeFromTierChildrenIndex;
  	/** Untyped emit escape hatch for the generic observer helper. */
  	private _emitAny;
  	private _observeSimple;
  	private _setupObservers;
  	addAnnotation(type: string, anchors: AnchorJSON[], features?: AnnotationFeatures, id?: ID, insertAfter?: ID | null, skipValidation?: boolean): Annotation;
  	/** Resolve a tier's constraint via its linguistic type. O(1). */
  	resolveTierConstraint(tierId: ID | undefined): TierConstraint | undefined;
  	/** Return annotations in a tier's ordered list for a given parent (or root-level if parentAnnId is undefined). */
  	getOrderedAnnotations(tierId: ID, parentAnnId?: ID): Annotation[];
  	/** Put the annotations of a tier under one parent in the given order. Any
  	 *  the list holds that `ids` leaves out follow, in the order they had. */
  	setAnnotationOrder(tierId: ID, parentAnnId: ID | undefined, ids: ID[]): void;
  	private _findSiblingOverlap;
  	/** Validate proposed time bounds for an annotation against the rules of its
  	 *  tier: annotations on a tier never overlap, and one that has a parent
  	 *  stays inside it. O(annotations on the tier). */
  	validateAnnotationTimes(annId: ID, newStart: number, newEnd: number): ConstraintViolation | null;
  	/** The rules for a span on a tier, for an annotation that is there
  	 *  (`annId`) or about to be (null). */
  	private _validateSpan;
  	/**
  	 * Where a new annotation with these anchors and features can go, by the
  	 * rules every tier keeps: inside its parent, clear of the others on its
  	 * tier, one association per parent. A span is fitted — clipped to its
  	 * parent, then to the room around its middle; an instant either has its
  	 * place or not. Returns the anchors to add it with, or what stands in the
  	 * way. Anything not on a tier is unaffected.
  	 */
  	placeAnnotation(anchors: AnchorJSON[], features?: AnnotationFeatures): AnchorJSON[] | ConstraintViolation;
  	private _clipToParentBounds;
  	updateAnnotation(id: ID, patch: Partial<Pick<Annotation, "type" | "anchors" | "features">>, origin?: symbol, skipValidation?: boolean): ConstraintViolation | null;
  	removeAnnotation(id: ID): void;
  	/** Say which annotation another belongs to (see OwnerRule). Returns a
  	 *  function that withdraws the rule. */
  	addOwnerRule(rule: OwnerRule): () => void;
  	/** The annotation `annotation` belongs to, or null — whether it is live
  	 *  or still only suggested. */
  	ownerOf(annotation: AnnotationJSON): ID | null;
  	/** Everything that goes when `id` is removed, `id` first: its children
  	 *  on dependent tiers and whatever belongs to any of them, all the way
  	 *  down. Just `[id]` when it is not a live annotation. */
  	removedWith(id: ID): ID[];
  	/** Live grounding acts whose target is one of `targetIds`. */
  	groundingActsAbout(targetIds: ReadonlySet<ID>): Annotation[];
  	private _removeSingle;
  	getAnnotation(id: ID): Annotation | undefined;
  	allAnnotations(): Annotation[];
  	/** Return all annotations whose time anchor overlaps [start, end] (seconds). O(log n + k). */
  	annotationsInRange(start: number, end: number): Annotation[];
  	/** Return all annotations whose time anchor contains the given time point. O(log n + k). */
  	annotationsAtTime(t: number): Annotation[];
  	/** Return all annotations that have a mark anchor with the given mark ID. O(k). */
  	byMarkId(markId: ID): Annotation[];
  	/** Direct children of an annotation or token (parentAnnId === id, or tokenNodeId === id). O(k). */
  	childrenOf(id: ID): Annotation[];
  	/** Parent annotation, or undefined if none. O(1). */
  	parentOf(id: ID): Annotation | undefined;
  	private _applyingRemote;
  	/** Whether the change now being reported came from another client. What
  	 *  follows from a change — a child annotation under a new parent, times
  	 *  settled after an edit — is written by the client that made the change
  	 *  and arrives with it; a client that repeats it for a change it only
  	 *  received writes it twice. */
  	get applyingRemote(): boolean;
  	/** Batch multiple store mutations into a single Yjs transaction (observers fire once). */
  	transact(fn: () => void): void;
  	setTokenTime(id: ID, start: number | null, end: number | null, origin?: symbol): void;
  	getTokenTime(id: ID): {
  		start: number | null;
  		end: number | null;
  	} | undefined;
  	removeTokenTime(id: ID, origin?: symbol): void;
  	/** Bulk-load token times from a serialized map. Uses LOAD_ORIGIN (not tracked by undo). */
  	loadTokenTimes(times: Record<ID, {
  		start: number | null;
  		end: number | null;
  	}>): void;
  	private _ensureDefaultLt;
  	addTier(name: string, opts?: {
  		parentTierId?: ID;
  		linguisticTypeId?: ID;
  		constraint?: TierConstraint;
  		participant?: string;
  		annotator?: string;
  		defaultLocale?: string;
  		trackRef?: {
  			trackSetId: ID;
  			trackId: ID;
  		};
  		inlineGloss?: boolean;
  		isUttTier?: boolean;
  		videoKey?: string;
  	}, id?: ID): TierDef;
  	updateTier(id: ID, patch: Partial<Pick<TierDef, "name" | "linguisticTypeId" | "inlineGloss" | "isUttTier">> & {
  		parentTierId?: ID | undefined;
  		participant?: string | undefined;
  		trackRef?: {
  			trackSetId: ID;
  			trackId: ID;
  		} | undefined;
  		videoKey?: string | undefined;
  	}): void;
  	removeTier(id: ID): void;
  	removeTierCascade(tierId: ID): void;
  	getTier(id: ID): TierDef | undefined;
  	allTiers(): TierDef[];
  	/** Return tiers in depth-first order: parents before their children. */
  	allTiersOrdered(): TierDef[];
  	/** Return the immediate children of a tier (or all root tiers if parentId is undefined). */
  	tierChildrenOf(parentId?: ID): TierDef[];
  	addParticipant(label: string, opts?: Partial<Omit<ParticipantJSON, "id" | "label">>, id?: ID): ParticipantJSON;
  	updateParticipant(id: ID, patch: Partial<Omit<ParticipantJSON, "id">>): void;
  	removeParticipant(id: ID): void;
  	/** Set (or clear, with null) a participant's default audio channel. */
  	setParticipantChannel(id: ID, channel: number | null): void;
  	getParticipant(id: ID): ParticipantJSON | undefined;
  	allParticipants(): ParticipantJSON[];
  	addEntity(type: string, name: string, opts?: Partial<Omit<EntityJSON, "id" | "type" | "name">>, id?: ID): EntityJSON;
  	updateEntity(id: ID, patch: Partial<Omit<EntityJSON, "id">>): void;
  	/** Remove an entity and any relations that reference it (e.g. its mentions). */
  	removeEntity(id: ID): void;
  	getEntity(id: ID): EntityJSON | undefined;
  	allEntities(): EntityJSON[];
  	entitiesByType(type: string): EntityJSON[];
  	/** Entity referenced by a mention annotation (via a 'mentions' relation), if any. */
  	entityFor(annId: ID): EntityJSON | undefined;
  	/** Annotation IDs that mention the given entity (via 'mentions' relations). */
  	mentionsOf(entityId: ID): ID[];
  	/** Every entity referenced by a mention annotation — entityFor's plural form,
  	 *  for annotations that mention more than one entity. */
  	entitiesFor(annId: ID): EntityJSON[];
  	/** Remove the 'mentions' relation (if any) linking an annotation to one specific entity. */
  	unlinkEntity(annId: ID, entityId: ID): void;
  	addArtifact(name: string, mimeType: string, source?: ArtifactJSON["source"], id?: ID): ArtifactJSON;
  	updateArtifact(id: ID, patch: Partial<Omit<ArtifactJSON, "id">>): void;
  	/** Remove an artifact, relations to it, and anchors that would otherwise dangle. */
  	removeArtifact(id: ID): void;
  	getArtifact(id: ID): ArtifactJSON | undefined;
  	allArtifacts(): ArtifactJSON[];
  	getPluginData(pluginId: string): unknown;
  	setPluginData(pluginId: string, value: unknown): void;
  	allPluginData(): Record<string, unknown>;
  	/** Must be called inside a transaction. */
  	private _setPluginDataValue;
  	addRelation(type: string, source: ID, target: ID, id?: ID): Relation;
  	removeRelation(id: ID): void;
  	getRelation(id: ID): Relation | undefined;
  	allRelations(): Relation[];
  	/** Relations that have the given ID as source or target. O(k). */
  	relationsFor(id: ID): Relation[];
  	/** Directed relation inventory for deletion previews and schema-specific projections. */
  	relationsFrom(id: ID): Relation[];
  	/** Directed incoming links; unlike embedded JSON pointers, these are fully inspectable. */
  	relationsTo(id: ID): Relation[];
  	addVocabulary(name: string, entries?: VocabEntry[], id?: ID): ControlledVocabulary;
  	updateVocabulary(id: ID, patch: Partial<Pick<ControlledVocabulary, "name" | "entries" | "display">>): void;
  	removeVocabulary(id: ID): void;
  	getVocabulary(id: ID): ControlledVocabulary | undefined;
  	allVocabularies(): ControlledVocabulary[];
  	addLinguisticType(name: string, opts?: {
  		constraint?: TierConstraint;
  		vocabularyId?: ID;
  	}, id?: ID): LinguisticType;
  	updateLinguisticType(id: ID, patch: Partial<Pick<LinguisticType, "name" | "constraint">> & {
  		vocabularyId?: ID | undefined;
  	}): void;
  	removeLinguisticType(id: ID): void;
  	getLinguisticType(id: ID): LinguisticType | undefined;
  	allLinguisticTypes(): LinguisticType[];
  	addPatternSchema(schema: Omit<PatternSchema, "id">, id?: ID): PatternSchema;
  	updatePatternSchema(id: ID, patch: Partial<Omit<PatternSchema, "id">>): void;
  	removePatternSchema(id: ID): void;
  	getPatternSchema(id: ID): PatternSchema | undefined;
  	allPatternSchemas(): PatternSchema[];
  	private _slotKey;
  	private _noteKey;
  	private _assemble;
  	/** Assemble a Pattern using the in-memory indexes (fast path for reads). */
  	private _assemblePattern;
  	private _assemblePatternFromY;
  	/** Slot entries for a pattern read directly from Yjs. Safe inside transactions. */
  	private _ySlotEntries;
  	private _migratePatternMeta;
  	/** Delete all per-key slot/note entries for the given pattern IDs. In-transaction. */
  	private _deletePatternKeys;
  	addPattern(schemaId: ID, slots?: SlotInstance[], opts?: {
  		notes?: Record<string, NoteEntry[]>;
  	}, id?: ID): Pattern;
  	updatePattern(id: ID, patch: {
  		slots?: SlotInstance[];
  		notes?: Record<string, NoteEntry[]>;
  	}): void;
  	fillPatternSlot(patternId: ID, slot: SlotInstance): void;
  	/** Set one metric value on the slot instance for the given schema slot. */
  	setPatternSlotMetric(patternId: ID, slotSchemaId: ID, metricId: ID, value: string | boolean | number | null): void;
  	addPatternNote(id: ID, authorId: string, text: string): void;
  	updatePatternNote(id: ID, authorId: string, index: number, text: string): void;
  	deletePatternNote(id: ID, authorId: string, index: number): void;
  	removePattern(id: ID): void;
  	getPattern(id: ID): Pattern | undefined;
  	allPatterns(): Pattern[];
  	patternsForSchema(schemaId: ID): Pattern[];
  	addPatternGroup(type: PatternGroupType, opts?: {
  		label?: string;
  		patternIds?: ID[];
  		root?: PatternGroupNode;
  	}, id?: ID): PatternGroup;
  	updatePatternGroup(id: ID, patch: Partial<Omit<PatternGroup, "id">>): void;
  	clearPatternGroupRoot(id: ID): void;
  	removePatternGroup(id: ID): void;
  	getPatternGroup(id: ID): PatternGroup | undefined;
  	allPatternGroups(): PatternGroup[];
  	addBookmark(label: string, startSeconds: number, endSeconds: number, opts?: {
  		note?: string | undefined;
  		code?: string | undefined;
  	}, id?: ID): Bookmark;
  	updateBookmark(id: ID, patch: Partial<Pick<Bookmark, "label" | "startSeconds" | "endSeconds" | "note" | "code">>): void;
  	removeBookmark(id: ID): void;
  	getBookmark(id: ID): Bookmark | undefined;
  	allBookmarks(): Bookmark[];
  	getTokenizerConfig(): TokenizeOpts;
  	setTokenizerConfig(opts: TokenizeOpts): void;
  	getSymbolDefs(): SymbolDef[];
  	setSymbolDefs(defs: SymbolDef[]): void;
  	/** CSS font-family string for the transcript. Empty string means use the built-in default. */
  	getTranscriptFont(): string;
  	setTranscriptFont(family: string): void;
  	toJSON(): {
  		annotations: AnnotationJSON[];
  		relations: Relation[];
  		tiers: TierDefJSON[];
  		vocabularies: VocabularyJSON[];
  		linguisticTypes: LinguisticTypeJSON[];
  		patternSchemas: PatternSchemaJSON[];
  		patterns: PatternJSON[];
  		bookmarks: Bookmark[];
  		participants: ParticipantJSON[];
  		entities: EntityJSON[];
  		artifacts: ArtifactJSON[];
  		pluginData: Record<string, unknown>;
  		tokenTimes: Record<ID, {
  			start: number | null;
  			end: number | null;
  		}>;
  		tokenizerConfig?: TokenizeOpts;
  	};
  	loadJSON(data: {
  		annotations: AnnotationJSON[];
  		relations?: Relation[];
  		tiers?: TierDefJSON[];
  		vocabularies?: VocabularyJSON[];
  		linguisticTypes?: LinguisticTypeJSON[];
  		patternSchemas?: PatternSchemaJSON[];
  		patterns?: PatternJSON[];
  		bookmarks?: Bookmark[];
  		participants?: ParticipantJSON[];
  		entities?: EntityJSON[];
  		artifacts?: ArtifactJSON[];
  		pluginData?: Record<string, unknown>;
  		tokenTimes?: Record<ID, {
  			start: number | null;
  			end: number | null;
  		}>;
  		tokenizerConfig?: TokenizeOpts;
  		symbolDefs?: SymbolDef[];
  		transcriptFont?: string;
  	}): void;
  	addSuggestion(change: SuggestedChange, authorId: string, note?: string, id?: ID): Suggestion;
  	/** Update the `change` field of an existing suggestion in-place (e.g. while accumulating keystrokes). */
  	updateSuggestionChange(id: ID, change: SuggestedChange): boolean;
  	/** Accept: apply the change to the live store and remove the suggestion atomically. */
  	acceptSuggestion(id: ID): void;
  	/** Reject: discard the suggestion without touching the live store. */
  	rejectSuggestion(id: ID): void;
  	getSuggestion(id: ID): Suggestion | undefined;
  	allSuggestions(): Suggestion[];
  	getSuggestionsByAuthor(authorId: string): Suggestion[];
  	/** All pending suggestions that reference a given pattern ID. */
  	suggestionsForPattern(patternId: ID): Suggestion[];
  }
  export class AnnotationView {
  	private readonly _ann;
  	private readonly _ctx;
  	constructor(_ann: Annotation, _ctx: MumoContext);
  	get id(): ID;
  	get type(): string;
  	get features(): Record<string, unknown>;
  	get anchors(): AnchorJSON[];
  	/** The raw Annotation object. */
  	get annotation(): Annotation;
  	/** Resolved time. Symbolic annotations walk the parent chain to find a time anchor. */
  	get time(): {
  		start: number;
  		end: number;
  	} | null;
  	/** Patterns that have a slot pointing to this annotation. */
  	get patterns(): PatternView[];
  	/** The utterance this annotation falls within. */
  	get utterance(): UtteranceAttrs | null;
  	/** Direct child annotations. */
  	get children(): AnnotationView[];
  	/** Parent annotation, or null for root-level annotations. */
  	get parent(): AnnotationView | null;
  	/** The tier this annotation belongs to. */
  	get tier(): TierDef | null;
  	/** The constraint of this annotation's tier (via its LinguisticType). */
  	get constraint(): TierConstraint | null;
  }
  /** Thrown when an annotation cannot be added because a rule of its tier
   *  leaves no place for it (see AnnotationStore.placeAnnotation). */
  export class ConstraintError extends Error {
  	readonly violation: ConstraintViolation;
  	constructor(violation: ConstraintViolation);
  }
  export class MumoContext {
  	private readonly _doc;
  	readonly _store: AnnotationStore;
  	readonly _tokenStore?: TokenStore | undefined;
  	/** Utterance attrs by node ID, computed once - _doc is an immutable snapshot. */
  	private readonly _uttById;
  	/** Utterances in document order (for time-overlap scans). */
  	private readonly _utts;
  	constructor(_doc: PMNode, _store: AnnotationStore, _tokenStore?: TokenStore | undefined);
  	token(id: ID): TokenView | null;
  	allTokens(): TokenView[];
  	annotation(id: ID): AnnotationView | null;
  	allAnnotations(): AnnotationView[];
  	pattern(id: ID): PatternView | null;
  	allPatterns(): PatternView[];
  	/** Annotations whose time anchor overlaps [start, end] (seconds). */
  	annotationsOverlapping(start: number, end: number): AnnotationView[];
  	/** Patterns with at least one slot overlapping [start, end], optionally filtered by schema name. */
  	patternsOverlapping(start: number, end: number, schemaName?: string): PatternView[];
  	/**
  	 * Annotations overlapping the utterance's time span plus their ref/symbolic children.
  	 * Optionally filtered by tier name.
  	 */
  	annotationsForUtterance(uttId: ID, tierName?: string): AnnotationView[];
  	/** Symbolic annotations anchored to this token (POS tags, glosses, etc.). */
  	annotationsForToken(tokenId: ID): AnnotationView[];
  	/** All patterns that have a slot pointing to the given annotation ID. */
  	patternsForAnnotation(annId: ID): PatternView[];
  	/** Patterns with a fill anchored (directly) to the given utterance. */
  	patternsForUtterance(uttId: ID): PatternView[];
  	/**
  	 * The full nested trees containing the given utterance: for each pattern that
  	 * holds the turn (at any depth), walk to the nest's root and build its tree.
  	 */
  	sequenceTreeFor(uttId: ID): SequenceTreeNode[];
  	/** The nested tree rooted at the given pattern. */
  	sequenceTree(patternId: ID): SequenceTreeNode | null;
  	/**
  	 * Flattened member turns of a pattern, chronological, with their role metric,
  	 * nesting depth, and slot-name path from the root.
  	 */
  	allTurnsOf(patternId: ID, opts?: {
  		recursive?: boolean;
  	}): SequenceTurn[];
  	/** All non-ref fills (across every pattern) whose named metric equals the given value
  	 *  (e.g. turnsWithMetric('position', 'Fb')). Metric names come from the schema — no
  	 *  special-cased names here. */
  	turnsWithMetric(metricName: string, value: string): SequenceTurn[];
  	/** Nested patterns referenced by fills whose named metric equals the given value
  	 *  (e.g. nestedWithMetric('type', 'repair') → all repair expansions). */
  	nestedWithMetric(metricName: string, value: string): PatternView[];
  	/** @internal */
  	private _buildSequenceTree;
  	/** @internal Resolve which utterance a given annotation belongs to. */
  	_utteranceForAnnotation(ann: Annotation): UtteranceAttrs | null;
  	/** @internal Find the first utterance whose time span overlaps [start, end]. */
  	_uttByTime(start: number, end: number): UtteranceAttrs | null;
  	/** @internal */
  	_uttAttrs(uttId: ID): UtteranceAttrs | null;
  	/** @internal Walk parent chain to resolve a concrete time span. */
  	_resolveAnnotationTime(ann: Annotation, visited: Set<ID>): {
  		start: number;
  		end: number;
  	} | null;
  }
  export class OrientationStore {
  	private readonly ydoc;
  	private readonly y;
  	constructor(ydoc: Y.Doc, mapName?: string);
  	/** Y types owned by this store - pass to Y.UndoManager if undo is desired (correct on its own; no snapshot workaround needed, see header comment). */
  	getYTypes(): Y.AbstractType<any>[];
  	private key;
  	get(trackSetId: string, trackId: string): TrackOrientations;
  	/** Set (or replace, if one already exists at this exact frame) a keyframe, keeping the list sorted. */
  	setKeyframe(trackSetId: string, trackId: string, levelId: string, frame: number, deg: number): void;
  	removeKeyframe(trackSetId: string, trackId: string, levelId: string, frame: number): void;
  	/** Deep clone for undo snapshotting. */
  	snapshot(trackSetId: string, trackId: string): TrackOrientations;
  	restore(trackSetId: string, trackId: string, snap: TrackOrientations): void;
  	clear(trackSetId: string, trackId: string): void;
  	onChange(cb: () => void): () => void;
  }
  export class PatternView {
  	private readonly _frame;
  	private readonly _ctx;
  	constructor(_frame: Pattern, _ctx: MumoContext);
  	get id(): ID;
  	get notes(): Record<string, NoteEntry[]> | undefined;
  	/** The raw Pattern object. */
  	get pattern(): Pattern;
  	/** The PatternSchema this pattern was created from. */
  	get schema(): PatternSchema | null;
  	/** SlotViews for all slots in this pattern. */
  	get slots(): SlotView[];
  	/** Bounding time box spanning all slot times in this pattern, including nested
  	 *  pattern-ref fills (recursive, cycle-guarded). */
  	get time(): {
  		start: number;
  		end: number;
  	} | null;
  	/** @internal Recursive time rollup sharing one visited set across the nest. */
  	_timeRec(visited: Set<ID>): {
  		start: number;
  		end: number;
  	} | null;
  	/** Nested patterns referenced by pattern-anchored fills, optionally only those in the named slot. */
  	nested(slotName?: string): PatternView[];
  	/** The pattern (and the fill) that references this pattern, or null for roots. */
  	parent(): {
  		pattern: PatternView;
  		slot: SlotView;
  	} | null;
  	/** Walk parent() links to the top-level pattern of this nest (cycle-guarded). */
  	root(): PatternView;
  	/** EAF-tier annotations overlapping any slot in this pattern, optionally filtered by tier name. */
  	annotationsOverlapping(tierName?: string): AnnotationView[];
  	/** Get a slot by schema name, label, or 0-based index. */
  	slot(nameOrIndex: string | number): SlotView | null;
  }
  export class SlotView {
  	private readonly _slot;
  	private readonly _frameSchema;
  	private readonly _ctx;
  	constructor(_slot: SlotInstance, _frameSchema: PatternSchema | null, _ctx: MumoContext);
  	get id(): ID;
  	get schemaSlotId(): ID;
  	get metrics(): MetricValue[];
  	/** The raw SlotInstance. */
  	get instance(): SlotInstance;
  	/** SlotSchema definition for this slot. */
  	get schema(): SlotSchema | null;
  	/** The annotation this slot points to. */
  	get annotation(): AnnotationView | null;
  	/** Resolved time span of this slot's annotation. Pattern-ref fills resolve to the
  	 *  nested pattern's bounding time box. */
  	get time(): {
  		start: number;
  		end: number;
  	} | null;
  	/** The nested pattern this slot references, for pattern-anchored fills; null otherwise. */
  	get refPattern(): PatternView | null;
  	/** Metric value by metric *name* (resolved through the slot's schema). */
  	metric(name: string): string | number | boolean | null;
  	/** The utterance this slot is anchored to. */
  	get utterance(): UtteranceAttrs | null;
  	/**
  	 * EAF annotations for this slot via its utterance, falling back to time-overlap.
  	 * Optionally filtered by tier name.
  	 */
  	annotationsOverlapping(tierName?: string): AnnotationView[];
  }
  /** Time-keyed interval tree - insert/search/remove by [start, end] in seconds. */
  export class TimeIntervalTree<T> {
  	private tree;
  	/** Instants (end === start) are indexed too: a zero-duration event is
  	 *  found by any range that contains its time. */
  	insert(start: number, end: number, value: T): void;
  	search(start: number, end: number): T[];
  	remove(start: number, end: number, value: T): boolean;
  	clear(): void;
  }
  export class TimeKeeper {
  	private tree;
  	private registered;
  	private currentTime;
  	private activeIds;
  	private seekListeners;
  	private activeChangeListeners;
  	register(id: string, start: number, end: number): void;
  	unregister(id: string): void;
  	clearRegistrations(): void;
  	seek(t: number): void;
  	getTime(): number;
  	onSeek(fn: SeekCallback): () => void;
  	onActiveChange(fn: ActiveChangeCallback): () => void;
  }
  export class TokenStore {
  	private _byBlock;
  	private _byId;
  	private _deletedPool;
  	private static readonly _DELETED_POOL_MAX;
  	get isEmpty(): boolean;
  	/** Replace store contents with pre-parsed token records (preserves IDs). */
  	loadTokens(tokens: TokenRecord[]): void;
  	/** Rebuild tokens for a single block node. O(words in that block). */
  	rebuildBlockNode(node: Node$1): RebuildResult;
  	/**
  	 * Re-derive tokens from the current PM doc's plain text.
  	 * Existing tokens for each block are used as an ID pool keyed by "kind:text" -
  	 * stable IDs are reused for tokens whose kind+text still appear.
  	 */
  	buildFromDoc(doc: Node$1): RebuildResult;
  	/** Tokens for a given utterance or event block, in document order. */
  	getUttTokens(blockId: ID): TokenRecord[];
  	getToken(id: ID): TokenRecord | undefined;
  	/** All tokens across all blocks, in insertion order. */
  	allTokens(): TokenRecord[];
  	private _tokensForNode;
  }
  export class TokenView {
  	private readonly _record;
  	private readonly _ctx;
  	constructor(_record: TokenRecord, _ctx: MumoContext);
  	get id(): ID;
  	get text(): string;
  	get kind(): TokenRecord["kind"];
  	/** The raw TokenRecord. */
  	get record(): TokenRecord;
  	/** Attrs of the containing utterance, or null if the block is not in the doc. */
  	get utterance(): UtteranceAttrs | null;
  	/** 0-based index among non-ws tokens in this utterance. */
  	get index(): number;
  	/** Symbolic annotations anchored to this token (POS tags, glosses, etc.). */
  	get tierAnnotations(): AnnotationView[];
  	/** Stored time. Either side may be null (open boundary). */
  	get time(): {
  		start: number | null;
  		end: number | null;
  	} | null;
  	/** Token time clamped to utterance bounds. Open boundaries filled from utterance edges. */
  	get boundedTime(): {
  		start: number;
  		end: number;
  	} | null;
  }
  export class TrackSetStore extends TypedEmitter<TrackStoreEvents> {
  	readonly ydoc: Y.Doc;
  	private yTrackSets;
  	private yCoordinateFrames;
  	/** Detection buffers keyed by `"${trackSetId}/${trackId}"`. */
  	private readonly _buffers;
  	constructor(ydoc?: Y.Doc);
  	/** Y types owned by this store - pass to UndoManager if undo is desired. */
  	getYTypes(): Y.AbstractType<any>[];
  	private _key;
  	private _setupObservers;
  	addTrackSet(name: string, videoRef: string, frameRate: number, id?: ID): TrackSet;
  	/**
  	 * Add a track to an existing TrackSet and allocate its detection buffer.
  	 * Detection data must be loaded separately via setDetection() or loadBuffer().
  	 */
  	addTrack(trackSetId: ID, track: Omit<Track, "id">, id?: ID): Track | null;
  	/**
  	 * Remove a single track from its TrackSet and free its detection buffer.
  	 *
  	 * NOT undo-safe by itself: detection buffers live outside Yjs (see the
  	 * Float32Array comment above), so a `Y.UndoManager` scoped to
  	 * `getYTypes()` will restore the track's metadata on undo but NOT its
  	 * buffer — the resurrected track exists with every frame reading as "no
  	 * detection". Callers that need undo here must snapshot `getBuffer()`
  	 * themselves before calling this and restore it with `loadBuffer()` after
  	 * an undo (see experiments/tracking-fixer's trackStore.svelte.ts for the
  	 * pattern: explicit before/after snapshots around every mutation, rather
  	 * than relying on Y.UndoManager for buffer-affecting ops).
  	 */
  	removeTrack(trackSetId: ID, trackId: ID): void;
  	/**
  	 * Reallocate a track's detection buffer to a new [frameStart, frameStart+frameCount-1]
  	 * range, preserving any detections that fall within both the old and new range.
  	 * Used to grow a track as frames are merged in, or shrink it as they're moved out.
  	 *
  	 * Same undo caveat as removeTrack(): the new buffer replaces the old one
  	 * outright, so undoing the Yjs metadata change does not bring the old
  	 * buffer back — snapshot it first if the caller needs real undo.
  	 */
  	resizeTrack(trackSetId: ID, trackId: ID, frameStart: number, frameCount: number): void;
  	/** Patch a track's metadata (e.g. rename). Does not touch its detection buffer. */
  	updateTrack(trackSetId: ID, trackId: ID, patch: Partial<Pick<Track, "name">>): void;
  	removeTrackSet(id: ID): void;
  	getTrackSet(id: ID): TrackSet | undefined;
  	allTrackSets(): TrackSet[];
  	getTrack(trackSetId: ID, trackId: ID): Track | undefined;
  	/**
  	 * Load a pre-built Float32Array for a track (called by the sidecar deserializer).
  	 * The array must be laid out as frameCount * stride floats with NaN = missing.
  	 */
  	loadBuffer(trackSetId: ID, trackId: ID, data: Float32Array): void;
  	/** Raw Float32Array for sidecar serialization. Do not mutate. */
  	getBuffer(trackSetId: ID, trackId: ID): Float32Array | undefined;
  	getDetectionAt(trackSetId: ID, trackId: ID, frame: number): TrackDetection | null;
  	/** Write a single frame's detection. values must match the track's stride length. */
  	setDetection(trackSetId: ID, trackId: ID, frame: number, values: ArrayLike<number>): void;
  	/** Erase a single frame's detection. */
  	clearDetection(trackSetId: ID, trackId: ID, frame: number): void;
  	/** Raw stride-length values for a frame (for copying into another track's buffer). */
  	getRawFrame(trackSetId: ID, trackId: ID, frame: number): Float32Array | null;
  	/** Tight [lo, hi] over the track's remaining detections, or null if it has none left. */
  	remainingExtent(trackSetId: ID, trackId: ID): {
  		lo: number;
  		hi: number;
  	} | null;
  	/**
  	 * Trajectory anchor positions over a frame range (inclusive).
  	 * Omit frameStart/frameEnd to get the full track extent.
  	 * Used by the canvas overlay and map panel for rendering.
  	 */
  	trajectory(trackSetId: ID, trackId: ID, frameStart?: number, frameEnd?: number): TrajectoryPoint[];
  	/** Presence time range for timeline bar rendering. */
  	presenceRange(trackSetId: ID, trackId: ID): {
  		startSeconds: number;
  		endSeconds: number;
  	} | null;
  	addCoordinateFrame(frame: Omit<CoordinateFrame, "id">, id?: ID): CoordinateFrame;
  	updateCoordinateFrame(id: ID, patch: Partial<Omit<CoordinateFrame, "id">>): void;
  	removeCoordinateFrame(id: ID): void;
  	getCoordinateFrame(id: ID): CoordinateFrame | undefined;
  	allCoordinateFrames(): CoordinateFrame[];
  	toJSON(): {
  		trackSets: TrackSetJSON[];
  		coordinateFrames: CoordinateFrameJSON[];
  	};
  	loadJSON(data: {
  		trackSets?: TrackSetJSON[];
  		coordinateFrames?: CoordinateFrameJSON[];
  	}): void;
  }
  export class TypedEmitter<Events extends Record<string, unknown[]>> {
  	private listeners;
  	on<K extends keyof Events>(event: K, fn: (...args: Events[K]) => void): void;
  	off<K extends keyof Events>(event: K, fn: (...args: Events[K]) => void): void;
  	emit<K extends keyof Events>(event: K, ...args: Events[K]): void;
  }
  /** `arg:` relations attach named arguments to an event annotation — one wire
   * convention used by the state-machines plugin (event args like
   * `arg:button`). */
  export const ARG_RELATION_PREFIX = "arg:";
  /** COCO 17-point person skeleton (center-normalized video coordinates). */
  export const COCO_KEYPOINT_SCHEMA: KeypointSchemaJSON;
  export const DEFAULT_GROUNDING_POLICY: GroundingPolicy;
  export const DEFAULT_LINK_DISPLAY: LinkDisplay;
  export const DEFAULT_LT_ID = "default-lt";
  export const DEFAULT_ORIENTATION_LEVELS: readonly OrientationLevel[];
  export const DEFAULT_PUNCT_CHARS = ".,!?\u2026";
  /** Yjs transaction origin used for live drag ticks (not tracked by UndoManager). */
  export const DRAG_ORIGIN: unique symbol;
  export const FEATURE_ACT = "act";
  export const FEATURE_EPISTEMIC_STATUS = "epistemicStatus";
  export const FEATURE_EVIDENCE = "evidence";
  /** Plain-language name for a proposition (optional; the notebook `name` is
   * an identifier, this is prose). */
  export const FEATURE_LABEL = "label";
  /** Feature set on a textlet that was made as the text end of a link. */
  export const FEATURE_MADE_FOR_LINK = "madeForLink";
  export const FEATURE_NAME = "name";
  export const FEATURE_PARTICIPANT = "participant";
  export const FEATURE_REPLACES = "replaces";
  export const FEATURE_SAID = "said";
  export const FEATURE_SOURCE = "source";
  /** Older documents' holds/disputes field; read (as acknowledge/reject), never written. */
  export const FEATURE_STANCE = "stance";
  export const FEATURE_TARGET = "target";
  export const FEATURE_TERM = "term";
  export const GROUNDING_ACT_KINDS: readonly [
  	"introduce",
  	"acknowledge",
  	"trouble",
  	"reject"
  ];
  /** Grounding act — the ONE stored shape for common-ground evidence: an
   * ordinary event annotation recording that a participant, at a moment, did
   * one of Traum's grounding acts (Traum 1994, as renamed for analysts) about
   * a proposition (an interpretation cell):
   *
   *   introduce    puts the proposition forward (Traum: initiate)
   *   acknowledge  shows it was understood / taken up
   *   trouble      signals trouble with it (Traum: request repair) — it is
   *                not grounded for them until they acknowledge it later
   *   reject       understood it and does not accept it (disagreement — the
   *                layer above grounding in Traum's model)
   *
   * An introduction or acknowledgement may also REPLACE another proposition
   * (Traum's repair by the other party: a new unit superseding the old one,
   * which is then dropped for that participant) — `replaces` names it.
   *
   * An act is ONE self-contained annotation — everything about it lives in
   * its own features and anchors, never in side relations — so it is atomic
   * under collaboration, change tracking (one suggestion), and undo:
   *
   *   features.target       the proposition it is about (annotation id)
   *   features.participant  who (participant id)
   *   features.act          the act kind above (absent: an older document —
   *                         read from features.stance, see below)
   *   features.evidence     action annotation ids: what was DONE (optional)
   *   features.said         where it was SAID: the id of the textlet over the
   *                         words (see textlet.ts), or of a record of the
   *                         utterance or the word when it is said of one of
   *                         those as a whole
   *   features.replaces     on introduce/acknowledge: the proposition it supersedes
   *   anchors               a time of its own, if it has one (older documents:
   *                         also where it was said, as a mark / utterance)
   *
   * Ids in features may dangle after a deletion; readers ignore the dangling
   * ones. Everything else — said vs. done, who derived the proposition,
   * per-participant knowledge, common ground, latency — is DERIVED, never
   * stored. */
  export const GROUNDING_ACT_TYPE = "grounding-act";
  export const GROUNDING_POLICY_KEY = "mumo:groundingPolicy";
  export const INTERPRETATION_TYPE = "interpretation";
  /** Two keyframes closer than this (seconds) are the same keyframe: editing
   *  at a time already holding one replaces it rather than adding a sliver. */
  export const KEYFRAME_EPSILON_SEC = 0.001;
  /** Yjs transaction origin used for file loads (not tracked by UndoManager). */
  export const LOAD_ORIGIN: unique symbol;
  /** Author recorded on suggestions made in this session. */
  export const LOCAL_SUGGESTION_AUTHOR = "user:local";
  /** Annotation type for a reference to an entity that is not in transcript
   *  text (a time, a track). In the transcript a mention is a textlet with a
   *  `mentions` relation (see textlet.ts). */
  export const MENTION_TYPE = "mention";
  /** The smallest box side (normalized) a drawn or resized box may have. */
  export const MIN_BOX_SIZE = 0.005;
  /**
   * Which plugins a document depends on, kept IN the document.
   *
   * A plugin's annotations are plain data, but what they mean — which belongs
   * to which, how they are labelled — is the plugin's code. Someone who opens
   * the document without that plugin (a collaborator, a script) sees untyped
   * bags of features and can leave them inconsistent without knowing. So the
   * document records, for each plugin that has written to it, the plugin's
   * version and the types it wrote; a reader can then say "this document uses
   * argmap 1.2.0, which is not loaded" instead of staying silent.
   *
   * Stored as ordinary plugin data under PLUGIN_USES_KEY, so it travels with
   * everything else: files, collaboration, undo, and Python.
   */
  export const PLUGIN_USES_KEY = "mumo:plugins";
  export const PROP_TERM = "term";
  /** Relation type linking a textlet (source) to the timed annotation
   *  (target) its text is aligned with. */
  export const REL_ALIGNED_WITH = "aligned-with";
  export const REL_CHALLENGED_BY = "challenged-by";
  /** Relation type linking a mention annotation to its entity. */
  export const REL_MENTIONS = "mentions";
  /** Who performed an ACTION annotation (overrides its tier's participant). */
  export const REL_PERFORMED_BY = "performed-by";
  export const REL_REALIZES = "realizes";
  export const REL_SUPPORTED_BY = "supported-by";
  export const REL_USES_PREFIX = "uses:";
  /** An EVENT is a time-anchored annotation read as "this happened": its
   * predicate is its type (or a `predicate` feature), its literal values are
   * its other features, and its entity arguments are `arg:<name>` relations.
   * These features are bookkeeping, never event values. */
  export const RESERVED_EVENT_FEATURE_KEYS: ReadonlySet<string>;
  /**
   * The document store's read side: every query, and subscribing to its
   * events, with nothing that changes the document.
   *
   * This is what a plugin is handed. A plugin's writes go through the write
   * API it is given instead, which is what keeps them inside Track changes,
   * ownership and undo — a plugin holding the store itself could step around
   * all three without noticing.
   */
  export const STORE_READS: readonly [
  	"getAnnotation",
  	"allAnnotations",
  	"annotationsInRange",
  	"annotationsAtTime",
  	"byMarkId",
  	"childrenOf",
  	"parentOf",
  	"ownerOf",
  	"removedWith",
  	"groundingActsAbout",
  	"getOrderedAnnotations",
  	"resolveTierConstraint",
  	"validateAnnotationTimes",
  	"getTokenTime",
  	"getTier",
  	"allTiers",
  	"allTiersOrdered",
  	"tierChildrenOf",
  	"getParticipant",
  	"allParticipants",
  	"getVocabulary",
  	"allVocabularies",
  	"getLinguisticType",
  	"allLinguisticTypes",
  	"getEntity",
  	"allEntities",
  	"entitiesByType",
  	"entityFor",
  	"mentionsOf",
  	"entitiesFor",
  	"getRelation",
  	"allRelations",
  	"relationsFor",
  	"relationsFrom",
  	"relationsTo",
  	"getArtifact",
  	"allArtifacts",
  	"getPatternSchema",
  	"allPatternSchemas",
  	"getPattern",
  	"allPatterns",
  	"patternsForSchema",
  	"getPatternGroup",
  	"allPatternGroups",
  	"getBookmark",
  	"allBookmarks",
  	"getSuggestion",
  	"allSuggestions",
  	"getSuggestionsByAuthor",
  	"suggestionsForPattern",
  	"getPluginData",
  	"allPluginData",
  	"getTokenizerConfig",
  	"getSymbolDefs",
  	"getTranscriptFont",
  	"toJSON",
  	"on",
  	"off"
  ];
  /** The ANALYST's evidence for/against a proposition (artifact excerpts,
   * transcript quotes, observed actions). Not participant stances — those are
   * grounding acts. */
  export const SYMBOLIC_PROVENANCE_RELATIONS: readonly [
  	"supported-by",
  	"challenged-by"
  ];
  export const T: {
  	sym: (name: string) => TermJSON;
  	ref: (slot: string) => TermJSON;
  	/** @deprecated Only for importing old embedded-id terms. */
  	legacyRef: (entityId: ID) => TermJSON;
  	lit: (value: string | number | boolean) => TermJSON;
  	vari: (name: string) => TermJSON;
  	app: (fn: TermJSON, ...args: TermJSON[]) => TermJSON;
  	lam: (params: string[], body: TermJSON) => TermJSON;
  	list: (...items: TermJSON[]) => TermJSON;
  };
  /** Annotation type of a textlet. (Textlets made before this was settled have
   *  the empty type; both are textlets.) */
  export const TEXTLET_TYPE = "textlet";
  export const TOKEN_LT_ID = "lt-token";
  export const TOKEN_LT_II_ID = "lt-token-ii";
  /** Yjs transaction origin used for user-initiated mutations (tracked by UndoManager). */
  export const USER_ORIGIN: unique symbol;
  export const argRelationName: (relationType: string) => string | null;
  export const argRelationType: (name: string) => string;
  export const controllerKey: PluginKey<ControllerMeta>;
  export const schema: Schema<"text" | "utterance" | "doc" | "visualization" | "comment" | "overlap_bracket" | "anchor" | "image" | "inline_ann", "suggestion_insert" | "annotation" | "strike" | "suggestion_delete" | "bold" | "italic" | "underline" | "font">;
  /** The timed annotations a textlet's text is aligned with. */
  export function alignedAnnotations(store: RelationReader, textletId: ID): AnnotationJSON[];
  /** The links that align transcript text with a timed annotation. */
  export function alignmentsOf(store: Pick<RelationReader, "relationsTo">, annotationId: ID): RelationJSON[];
  /**
   * Angle at `frame`: holds the nearest keyframe's value outside the keyframed
   * range, circularly interpolates between the two bracketing keyframes
   * inside it. Returns null only when the level has no keyframes at all.
   */
  export function angleAt(keyframes: OrientationKeyframe[], frame: number): number | null;
  /** [dx, dy] unit vector for a compass bearing (0=up/-y, 90=right/+x), screen-pixel convention. */
  export function angleToDir(deg: number): [
  	number,
  	number
  ];
  /**
   * Apply an accepted suggestion's change. Called inside an existing Yjs transaction
   * so all writes land in the caller's transaction. Uses slot-granular writes so
   * concurrent accepts merge cleanly.
   */
  export function applySuggestedChange(store: AnnotationStore, change: SuggestedChange): void;
  /** Text content of a block node, excluding suggestion_insert runs. */
  export function baseTextContent(node: PMNode): string;
  /** The box at time `t` (interpolated), or null when there are no keyframes. */
  export function boxAt(keyframes: readonly VideoBoxKeyframeJSON[], t: number): ArtifactRectangleJSON | null;
  /** Returns the main part (no scheme). Prefix with `mumo://` or a web origin. */
  export function buildPermalink(target: PermalinkTarget): string;
  /** Build a map of tier ID => depth (0 = root). */
  export function buildTierDepths(tiers: TierDef[]): Map<string, number>;
  /** Keyframes travel with their annotation: when new anchors MOVE the time span
   *  (both edges by the same amount) and leave a box's keyframes as they were,
   *  the keyframes shift by that amount too. A resize (one edge, or a changed
   *  length) trims or extends the span around keyframes that stay put, and a
   *  caller that passes new keyframes itself is left alone. */
  export function carryKeyframes(before: readonly AnchorJSON[], after: AnchorJSON[]): AnchorJSON[];
  /** Keep a box inside [0,1]² with at least MIN_BOX_SIZE per side. */
  export function clampBox(b: ArtifactRectangleJSON): ArtifactRectangleJSON;
  /**
   * Pass yjsSyncKey (the y-prosemirror ySyncPluginKey) so Yjs-sourced transactions
   * (undo, redo, remote) always do a full rebuild. Without it, undo in a different block
   * leaves stale tokens and _syncSymbolicAnnotations recreates removed annotations.
   */
  export function createControllerPlugin(tokenStore: TokenStore, yjsSyncKey?: PluginKey, skipRebuild?: () => boolean): Plugin$1<ControllerMeta>;
  /** Build a minimal document with one empty utterance from scratch. */
  export function createEmptyDoc(): Node$1;
  /**
   * Keeps utterance-mirror annotations in sync with PM utterance nodes.
   * One annotation per utterance, same ID as the node, in an isUttTier for the participant.
   * Child tiers reference these via parentAnnId instead of the old blockNodeId.
   */
  export function createUttSyncPlugin(store: AnnotationStore, yjsSyncKey?: PluginKey): Plugin$1;
  export function deriveOrientationGuess(det: KeypointDetection, levels?: readonly OrientationLevel[]): Record<string, number>;
  /** The sentence(s) to show a user for unmet dependencies; '' when all are met. */
  export function describeUnmetPluginUses({ missing, outdated }: UnmetPluginUses): string;
  /** Inverse of angleToDir: bearing of the vector from (0,0) to (dx,dy). */
  export function dirToAngle(dx: number, dy: number): number;
  /** @deprecated Use docFromUtterances instead. */
  export function docFromBlocks(blocks: Array<{
  	type?: string;
  } & UttSpec>): Node$1;
  /** Build a document from a list of plain-text utterances, sorted by start time. */
  export function docFromUtterances(utterances: UttSpec[]): Node$1;
  /** Document key for a file path: basename without the .mumo extension. */
  export function docKeyForPath(path: string): string;
  /** Entities as a reviewer would see them AFTER pending suggestions land:
   *  pending adds included, pending updates applied, pending deletes gone.
   *  Read-side only. */
  export function entitiesWithPending(store: StoreReader): EntityJSON[];
  export function entityColor(entity: EntityJSON): number;
  /** An entity's display color as a CSS hex string — the one place this
   *  conversion happens; every dialog/panel showing an entity's color swatch
   *  should call this instead of re-deriving it. */
  export function entityColorHex(entity: EntityJSON): string;
  /** Raw text covered by an annotation mark — no decoration, no fallback
   *  placeholder, excluding not-yet-accepted suggestion_insert runs (same
   *  skip baseTextContent/getMarkText already apply). The shared primitive
   *  both this file's own getMarkText (below, decorated for display) and any
   *  caller wanting a plain snippet of what a mark actually covers should use. */
  export function getMarkRawText(doc: PMNode, markId: ID): string;
  export function getMarkText(doc: PMNode, markId: ID): string;
  export function getTokenText(tokenId: ID, tokenStore: TokenStore, doc: PMNode, features?: Record<string, unknown>): string;
  export function getUttLabel(doc: PMNode, uttId: ID): string;
  export function getWordRangeText(doc: PMNode, fromWordId: ID, toWordId: ID, tokenStore?: TokenStore): string;
  export function groundingActFields(features: Record<string, unknown>): GroundingActFields;
  export function hasLegacyEntityReferences(term: TermJSON): boolean;
  export function importCoco(store: TrackSetStore, opts: CocoImportOpts): TrackSet;
  export function importMot(store: TrackSetStore, opts: MotImportOpts): TrackSet;
  /**
   * Parse MOT CSV and add tracks+detections into an EXISTING TrackSet (unlike
   * importMot(), which always creates a fresh one) — e.g. seeding a session's
   * already-curated 'clean' TrackSet from a prior human-reviewed MOT export,
   * alongside a separately-imported 'raw' set. Returns the number of tracks added.
   */
  export function importMotInto(store: TrackSetStore, trackSetId: ID, opts: MotImportIntoOpts): number;
  /** Is this annotation referenced by anything besides itself — a pattern
   *  slot, a relation (mentions/realizes/etc., either endpoint), another
   *  annotation's parentAnnId (ELAN-style child tiers), or a grounding act
   *  said there? Callers use this
   *  before deleting an annotation that's been displaced from whatever used
   *  to point at it (e.g. a pattern slot refilled with something else) — an
   *  annotation can be legitimately shared (the same textlet filling two
   *  slots, or picked from a tier), so it's only safe to delete once NOTHING
   *  else still depends on it. This covers every CORE reference shape; an
   *  app layer with its own feature-key conventions (e.g. the notebook's
   *  insertNear ordering chain) must OR in its own check — core doesn't know
   *  app-private keys. */
  export function isAnnotationReferenced(store: AnnotationStore, annId: ID): boolean;
  /** Whether a textlet was made for a link and has nothing of its own: it is
   *  there only as long as something links to it. */
  export function isBareLinkTextlet(ann: Pick<Annotation, "type" | "anchors" | "features">): boolean;
  export function isEpistemicStatus(x: unknown): x is EpistemicStatus;
  export function isGroundingActKind(x: unknown): x is GroundingActKind;
  export function isGroundingPolicy(x: unknown): x is GroundingPolicy;
  /** Whether some grounding act was said at this annotation. */
  export function isSaidAt(store: Pick<StoreReader, "allAnnotations">, id: ID): boolean;
  /** Whether a textlet should go now that a link to it has gone: it was made
   *  for a link, has nothing of its own, and nothing links to it any more (no
   *  relation either way, no pattern slot, no grounding act said there). A
   *  textlet the user made, or one with a note or a code, always stays. */
  export function isSpareLinkTextlet(store: Pick<StoreReader, "getAnnotation" | "allAnnotations" | "relationsFor" | "allPatterns">, textletId: ID): boolean;
  export function isSymbolicProvenanceRelation(x: unknown): x is SymbolicProvenanceRelation;
  export function isTerm(x: unknown): x is TermJSON;
  export function isTextlet(ann: Pick<Annotation, "type" | "anchors">): boolean;
  /** Returns true for any linguisticTypeId that marks a tier as the PM token layer. */
  export function isTokenLtId(id: string): boolean;
  export function keyframeAt(keyframes: readonly VideoBoxKeyframeJSON[], t: number): VideoBoxKeyframeJSON | undefined;
  /** Shortest-path circular interpolation between two bearings. */
  export function lerpAngleDeg(a: number, b: number, t: number): number;
  /** How a vocabulary's values are drawn; the default without one. */
  export function linkDisplayOf(vocab: VocabLike | undefined): LinkDisplay;
  /** The features of a new textlet made as the text end of a link. */
  export function linkTextletFeatures(features?: AnnotationFeatures): AnnotationFeatures;
  /** The mark anchor of an annotation's anchors, if it has one — the
   *  `anchors.find(a => a.type === 'mark')` typed-narrowing predicate repeated
   *  at every call site that needs "is this annotation grounded to a
   *  transcript span, and if so which mark." */
  export function markAnchorOf(anchors: AnchorJSON[]): {
  	type: "mark";
  	markId: ID;
  } | undefined;
  /** Transcript marks that would be left with NO user once `ids` are removed
   *  — the marks the caller must take out of the transcript. Marks are shared
   *  (an act said "right here" shares its proposition's mark), so a mark is
   *  freed only when every annotation on it is going. */
  export function marksFreedByRemoving(store: StoreReader, ids: readonly ID[]): ID[];
  /** Time-averaged area of a box over [start, end], as a fraction of the frame
   *  (a rough "how close to the camera" figure for exports). */
  export function meanBoxArea(keyframes: readonly VideoBoxKeyframeJSON[], start: number, end: number, samples?: number): number;
  export function newId(): ID;
  export function normalizeDeg(d: number): number;
  /** Return tiers in depth-first order: parents before their children. */
  export function orderTiersDepthFirst(tiers: TierDef[]): TierDef[];
  export function parseGapDuration(text: string): number | null;
  /** Parse mumo://, https://host/prefix/, or bare main part. Returns null if unparseable. */
  export function parsePermalink(input: string): PermalinkTarget | null;
  export function patternDocPos(pattern: Pattern, doc: PMNode, store: AnnotationStore, tokenStore?: TokenStore): number;
  export function patternLabel(pattern: Pattern, patterns: Pattern[], patternSchemas: PatternSchema[]): string;
  export function patternLineNums(pattern: Pattern, doc: PMNode, store: AnnotationStore, tokenStore?: TokenStore): {
  	first: number;
  	last: number;
  } | null;
  /** The pending add (annotation:add or textlet:add) carrying this id. */
  export function pendingAddSuggestion(store: StoreReader, id: ID): Suggestion | undefined;
  /** The pending entity:add carrying this id. */
  export function pendingEntityAdd(store: StoreReader, id: ID): Suggestion | undefined;
  /** The recorded uses, decoded defensively (documents are user data). */
  export function pluginUses(store: StoreReader): Record<string, PluginUse>;
  /** A read-only view of `store`: the STORE_READS methods and nothing else.
   *  Reaching for anything more fails loudly, naming what to use instead. */
  export function readOnlyStore(store: AnnotationStore): StoreReader;
  /** Note that plugin `pluginId` (at `version`) wrote to the document, and
   *  optionally a type it wrote. Changes nothing when already recorded; the
   *  version only ever moves forward. */
  export function recordPluginUse(store: AnnotationStore, pluginId: string, version: string, type?: string): void;
  /** Relations as a reviewer would see them AFTER pending suggestions land —
   *  pending deletes hidden, pending adds visible. Read-side only. */
  export function relationsWithPending(store: StoreReader): RelationJSON[];
  /** Keyframes without the one at `t`. Never removes the last keyframe (a box
   *  with no keyframes has no geometry); returns the input unchanged instead. */
  export function removeKeyframe(keyframes: readonly VideoBoxKeyframeJSON[], t: number): VideoBoxKeyframeJSON[];
  /** Keyframes with a keyframe at `t` set to `box` (replacing one within
   *  KEYFRAME_EPSILON_SEC), sorted. The box is clamped into the frame. */
  export function setKeyframe(keyframes: readonly VideoBoxKeyframeJSON[], t: number, box: ArtifactRectangleJSON): VideoBoxKeyframeJSON[];
  export function sortPatternsByDocPos(ids: ID[], patterns: Pattern[], doc: PMNode, store: AnnotationStore): ID[];
  export function stanceOfAct(kind: GroundingActKind | null): GroundingStance;
  /** Feature/anchor patch as a suggestion (see the shape rule above). */
  export function suggestAnnotationPatch(store: AnnotationStore, id: ID, patch: AnnotationPatch): void;
  /** One relation edge as a suggestion — deduplicated against live edges and
   *  pending adds alike; re-adding an edge whose deletion is pending just
   *  withdraws the deletion. */
  export function suggestRelationAdd(store: AnnotationStore, type: string, source: ID, target: ID): void;
  /** The picture for a value in a vocabulary: that of the first entry with
   *  the value (ignoring case and surrounding space); '' when there is none. */
  export function symbolForValue(vocab: VocabLike | undefined, value: string): string;
  export function termFreeNames(term: TermJSON, out?: Set<string>): Set<string>;
  export function termReferenceSlots(term: TermJSON, out?: Set<string>): Set<string>;
  /** Whether a textlet has been given anything of its own: codes, notes, a
   *  highlight, or any other feature. */
  export function textletHasContent(ann: Pick<Annotation, "features">): boolean;
  /** The textlet on a mark, if there is one. */
  export function textletOnMark(store: Pick<StoreReader, "byMarkId">, markId: ID): Annotation | undefined;
  export function timeSpanOf(ann: Pick<AnnotationJSON, "anchors">): {
  	start: number;
  	end: number;
  } | undefined;
  export function tokenizeString(raw: string, opts?: TokenizeOpts): TokenFragment[];
  /** Which of the document's plugin dependencies the running app does not
   *  meet. `loaded` maps each loaded plugin's id to its version. A recorded
   *  use only counts while the document still holds data from that plugin:
   *  something of one of its types (live or suggested), or its own blob. A
   *  blob with no record (a hand-made document) counts as a use of that
   *  plugin at an unknown version; keys under `mumo:` are the app's own. */
  export function unmetPluginUses(store: StoreReader, loaded: Readonly<Record<string, string>>): UnmetPluginUses;
  export function usesRelationSlot(type: string): string | null;
  /** The relation is the durable pointer; the term only names its local slot. */
  export function usesRelationType(slot: string): string;
  /** Resolve which utterance an annotation belongs to, across all historical
   *  field spellings — the ONE way to answer "which utterance is this
   *  annotation about"; readers must never check an individual spelling
   *  directly or EAF-imported docs (blockNodeId) silently fall through.
   *  New writes always use `features.utteranceId`; the rest are legacy. */
  export function utteranceRefOf(ann: Annotation): ID | undefined;
  /** The annotation's box on video `mediaKey` (or its first box, when no key is given). */
  export function videoRegionOf(ann: Pick<AnnotationJSON, "anchors">, mediaKey?: string): VideoRegionAnchor | undefined;
  /** An annotation's boxes: at most one per video (mediaKey). */
  export function videoRegionsOf(ann: Pick<AnnotationJSON, "anchors">): VideoRegionAnchor[];
  /** The annotation's anchors with its box on `region.mediaKey` replaced by `region` (or added). */
  export function withVideoRegion(anchors: readonly AnchorJSON[], region: VideoRegionAnchor): AnchorJSON[];
  /** The annotation's anchors without its box on video `mediaKey`. */
  export function withoutVideoRegion(anchors: readonly AnchorJSON[], mediaKey: string): AnchorJSON[];
  /** Add an annotation — or, in suggest mode, suggest adding it. Returns its
   *  id either way, so follow-up writes can address it while it is pending. */
  export function writeAnnotationAdd(store: AnnotationStore, mode: WriteMode, type: string, anchors: AnchorJSON[], features?: AnnotationFeatures, id?: ID): ID;
  /** Remove an annotation. In suggest mode a still-pending one is withdrawn
   *  (its add is rejected) and a live one gets a delete suggestion, once. */
  export function writeAnnotationRemove(store: AnnotationStore, mode: WriteMode, id: ID): void;
  /** Patch an annotation — or suggest the patch. */
  export function writeAnnotationUpdate(store: AnnotationStore, mode: WriteMode, id: ID, patch: AnnotationPatch): void;
  /** Add an entity — or, in suggest mode, suggest adding it. The entity is
   *  returned either way, so follow-up writes can address it while pending. */
  export function writeEntityAdd(store: AnnotationStore, mode: WriteMode, type: string, name: string, opts?: Partial<Omit<EntityJSON, "id" | "type" | "name">>, id?: ID): EntityJSON;
  /** Remove an entity. In suggest mode a still-pending one is withdrawn and a
   *  live one gets a delete suggestion, once. */
  export function writeEntityRemove(store: AnnotationStore, mode: WriteMode, id: ID): void;
  /** Patch an entity (whole fields, like updateEntity) — or suggest the patch. */
  export function writeEntityUpdate(store: AnnotationStore, mode: WriteMode, id: ID, patch: EntityPatch): void;
  /** The mode a write touching `ids` must use: suggesting if the document
   *  is, or if any of them is still only suggested (see the note above). */
  export function writeModeFor(store: StoreReader, mode: WriteMode, ...ids: ID[]): WriteMode;
  /** Add a relation — or suggest it. Either endpoint may itself be pending.
   *  An edge that is already there is not added again. */
  export function writeRelationAdd(store: AnnotationStore, mode: WriteMode, type: string, source: ID, target: ID): void;
  /** Remove a relation. In suggest mode a still-pending one is withdrawn and
   *  a live one gets a delete suggestion, once. */
  export function writeRelationRemove(store: AnnotationStore, mode: WriteMode, relationId: ID): void;
  export interface Annotation {
  	id: ID;
  	type: string;
  	anchors: AnchorJSON[];
  	features: AnnotationFeatures;
  }
  export interface AnnotationFeatures {
  	/** Tier this annotation belongs to (drives ordered lists + tier index). */
  	tierId?: ID;
  	/** Parent annotation for ELAN-style child tiers (drives children index). */
  	parentAnnId?: ID;
  	/** Parent token for token-subtier annotations (drives token-children index). */
  	tokenNodeId?: ID;
  	/** Utterance reference used by symbolic utterance-level annotations. */
  	utteranceId?: ID;
  	/** Legacy spelling of utteranceId (written by EAF import); prefer utteranceId. */
  	blockNodeId?: ID;
  	[key: string]: unknown;
  }
  export interface AnnotationJSON {
  	id: ID;
  	type: string;
  	anchors: AnchorJSON[];
  	features: AnnotationFeatures;
  }
  export interface AnnotationMarkAttrs {
  	id: ID;
  }
  export interface AnnotationPatch {
  	/** `undefined` feature values mean "clear". */
  	features?: Record<string, unknown>;
  	anchors?: Annotation["anchors"];
  }
  /** A source material shown in the Media pane. Core owns its stable identity
   *  and location metadata, but never stores the underlying binary bytes. */
  export interface ArtifactJSON {
  	id: ID;
  	name: string;
  	mimeType: string;
  	source: ArtifactSourceJSON;
  }
  /** Artifact coordinates are normalized to the rendered page/image (0–1), so
   *  anchors are independent of display size, zoom, and pixel density. */
  export interface ArtifactRectangleJSON {
  	x: number;
  	y: number;
  	width: number;
  	height: number;
  }
  export interface BBoxDetection {
  	type: "bbox";
  	frame: number;
  	/** Center-normalized [0, 1] coordinates. */
  	cx: number;
  	cy: number;
  	w: number;
  	h: number;
  	conf: number;
  }
  export interface Bookmark {
  	id: ID;
  	label: string;
  	startSeconds: number;
  	endSeconds: number;
  	note?: string | undefined;
  	code?: string | undefined;
  	createdAt?: number;
  }
  export interface BookmarkJSON {
  	id: ID;
  	label: string;
  	startSeconds: number;
  	endSeconds: number;
  	note?: string;
  	code?: string;
  	createdAt?: number;
  }
  export interface CocoImportOpts {
  	/** Parsed COCO JSON object or a raw JSON string. */
  	data: string | object;
  	/** Name for the resulting TrackSet (shown in the tier list). */
  	name: string;
  	/** Filename of the associated video within the .mumo archive. */
  	videoRef: string;
  	/** Frame rate in Hz. */
  	frameRate: number;
  	/**
  	 * Video pixel dimensions, needed to normalize coordinates.
  	 * Falls back to the `width`/`height` fields of the first COCO image if omitted.
  	 */
  	videoWidth?: number;
  	videoHeight?: number;
  }
  export interface ConstraintViolation {
  	kind: "out_of_parent" | "sibling_overlap" | "symbolic_no_time" | "one_per_parent";
  	message: string;
  }
  export interface ControlledVocabulary {
  	id: ID;
  	name: string;
  	entries: VocabEntry[];
  	extRefUrl?: string;
  	/** How its values are drawn where they are shown over transcript text. */
  	display?: LinkDisplay;
  }
  export interface ControllerMeta {
  	newIds: ReadonlySet<ID>;
  	shrunkBlocks: ReadonlySet<ID>;
  	removedIds: ReadonlySet<ID>;
  	/** Utterances the change removed from the document. */
  	removedBlocks?: ReadonlySet<ID>;
  }
  export interface CoordinateFrame {
  	id: ID;
  	name: string;
  	svgFile: string;
  	unit: string;
  	bounds: {
  		xMin: number;
  		xMax: number;
  		yMin: number;
  		yMax: number;
  	};
  	svgToWorld: {
  		translateX: number;
  		translateY: number;
  		scaleX: number;
  		scaleY: number;
  	};
  }
  export interface CoordinateFrameJSON {
  	id: ID;
  	name: string;
  	/** Filename of the SVG map within the .mumo sidecar. */
  	svgFile: string;
  	/** Human-readable unit label, e.g. 'meters'. */
  	unit: string;
  	/** World-space bounding box of the map. */
  	bounds: {
  		xMin: number;
  		xMax: number;
  		yMin: number;
  		yMax: number;
  	};
  	/**
  	 * Affine transform from SVG user-units to world coordinates:
  	 *   worldX = svgX * scaleX + translateX
  	 *   worldY = svgY * scaleY + translateY
  	 */
  	svgToWorld: {
  		translateX: number;
  		translateY: number;
  		scaleX: number;
  		scaleY: number;
  	};
  }
  export interface DocumentJSON {
  	version: 1;
  	doc: unknown;
  	annotations: AnnotationJSON[];
  	/** Cross-annotation / entity relations (e.g. 'mentions'). */
  	relations?: RelationJSON[];
  	tiers: TierDefJSON[];
  	vocabularies: VocabularyJSON[];
  	linguisticTypes: LinguisticTypeJSON[];
  	patternSchemas: PatternSchemaJSON[];
  	patterns: PatternJSON[];
  	bookmarks?: BookmarkJSON[];
  	participants?: ParticipantJSON[];
  	trackSets?: TrackSetJSON[];
  	coordinateFrames?: CoordinateFrameJSON[];
  	/** First-class referents (people, objects, propositions, rules, …). */
  	entities?: EntityJSON[];
  	/** Inspectable source materials (images, PDFs, …). File bytes are stored
  	 *  outside the collaborative document, e.g. in the surrounding .mumo archive. */
  	artifacts?: ArtifactJSON[];
  	/** Opaque, namespaced config blobs owned by plugins (pluginId → JSON).
  	 *  Core stores/syncs/serializes these without interpreting them. */
  	pluginData?: Record<string, unknown>;
  }
  /** An entry in the document's entity registry. Domain-specific properties are
   * opaque JSON interpreted by plugins; core does not inspect them. */
  export interface EntityJSON {
  	id: ID;
  	/** Free kind tag (e.g. "person", "button", "rule", "proposition"); may be
  	 *  constrained to a vocabulary in the UI, but core does not enforce it. */
  	type: string;
  	name: string;
  	/** Free-form typed properties; opaque to core. */
  	props: Record<string, unknown>;
  	/** Optional material anchor: bind the entity to a CV track (a video region). */
  	trackRef?: {
  		trackSetId: ID;
  		trackId: ID;
  	};
  	color?: number;
  }
  /** One named entity argument an event of some predicate is expected to
   * carry (`arg:<name>`), optionally restricted to an entity type. */
  export interface EventArgumentSlot extends NamedRequiredSlot {
  	entityType?: string;
  }
  /** What an event of one predicate is expected to carry — offered by
   * whatever knows (a state machine IS an event vocabulary), used by the
   * event dialog. */
  export interface EventSchema {
  	/** The predicate's name. */
  	name: string;
  	/** Entity arguments. */
  	slots: EventArgumentSlot[];
  	/** Literal values, with the type each is read as. */
  	values: Array<{
  		name: string;
  		type: "string" | "number" | "boolean";
  	}>;
  }
  /** A grounding act's stored fields, decoded defensively (documents are
   * user data: wrong types read as absent). The ONE decoder every reader
   * shares. `act` null = a positive act whose kind (introduce vs.
   * acknowledge) is left to its order — older documents. */
  export interface GroundingActFields {
  	target: ID | null;
  	participant: ID | null;
  	act: GroundingActKind | null;
  	stance: GroundingStance;
  	evidence: ID[];
  	/** What it was said at: a textlet, or a record of an utterance or a word. */
  	said: ID | null;
  	replaces: ID | null;
  }
  /** Document-stored common-ground MEASURE parameters (v1: quorum only).
   * Stored under GROUNDING_POLICY_KEY in pluginData (round-trips via the
   * .mumo store-extra sidecar) because it changes derived readings — it
   * belongs with the data, citable in a methods section. The evidence
   * TAXONOMY is not configurable; only the aggregation lens is. */
  export interface GroundingPolicy {
  	/** Participants with standing positive evidence required for an
  	 *  interpretation to count as common ground. 'all' = every document
  	 *  participant (never fewer than 2 — solo common ground is meaningless). */
  	quorum: number | "all";
  }
  export interface KeypointDetection {
  	type: "keypoint";
  	frame: number;
  	keypoints: Array<{
  		id: string;
  		x: number;
  		y: number;
  		conf: number;
  	}>;
  }
  export interface KeypointSchemaJSON {
  	ids: string[];
  	edges: [
  		string,
  		string
  	][];
  	/** ID of the keypoint to use as the 2D trajectory anchor point. Defaults to ids[0]. */
  	trajectoryKeypoint?: string;
  }
  export interface LinguisticType {
  	id: ID;
  	name: string;
  	constraint?: TierConstraint;
  	vocabularyId?: ID;
  }
  export interface LinguisticTypeJSON {
  	id: ID;
  	name: string;
  	constraint?: "time_subdivision" | "included_in" | "symbolic_association" | "symbolic_subdivision";
  	vocabularyId?: ID;
  }
  /** How a vocabulary's values are drawn where they are shown over transcript text. */
  export interface LinkDisplay {
  	/** Which side of the text. */
  	placement: "above" | "below";
  	marking: LinkMarking;
  }
  export interface MetricSchema {
  	id: ID;
  	name: string;
  	type: MetricType;
  	vocabularyId?: ID;
  	required?: boolean;
  }
  export interface MetricSchemaJSON {
  	id: ID;
  	name: string;
  	type: MetricType;
  	vocabularyId?: ID;
  	required?: boolean;
  }
  export interface MetricValue {
  	schemaId: ID;
  	value: string | boolean | number | null;
  }
  export interface MetricValueJSON {
  	schemaId: ID;
  	value: string | boolean | number | null;
  }
  export interface MotImportIntoOpts {
  	/** Raw MOT CSV string (may include comment lines starting with '#'). */
  	csv: string;
  	/** Video pixel width for coordinate normalization. */
  	videoWidth: number;
  	/** Video pixel height for coordinate normalization. */
  	videoHeight: number;
  	/** Overrides the default `track-${id}` naming. */
  	nameFor?: (id: string) => string;
  }
  export interface MotImportOpts {
  	/** Raw MOT CSV string (may include comment lines starting with '#'). */
  	csv: string;
  	/** Name for the resulting TrackSet. */
  	name: string;
  	/** Filename of the associated video within the .mumo archive. */
  	videoRef: string;
  	/** Frame rate in Hz. */
  	frameRate: number;
  	/** Video pixel width for coordinate normalization. */
  	videoWidth: number;
  	/** Video pixel height for coordinate normalization. */
  	videoHeight: number;
  	/** Overrides the default `track-${id}` naming. */
  	nameFor?: (id: string) => string;
  }
  /** Minimal reusable shape for a named slot that may be required. */
  export interface NamedRequiredSlot {
  	name: string;
  	required?: boolean;
  }
  export interface NoteEntry {
  	text: string;
  	createdAt: number;
  }
  export interface OrientationKeyframe {
  	frame: number;
  	/** Degrees, 0 = up, increasing clockwise (compass-bearing convention). */
  	deg: number;
  }
  /**
   * One orientation "level" to annotate (e.g. head, hips, shoulders — or
   * whatever a caller needs). Not a hardcoded enum: callers pass whichever
   * levels they want (see DEFAULT_ORIENTATION_LEVELS for a sensible default)
   * to deriveOrientationGuess() and to whatever renders/iterates the result;
   * OrientationStore itself is level-set-agnostic (just a string-keyed store).
   */
  export interface OrientationLevel {
  	id: string;
  	label: string;
  	/** [leftKeypointId, rightKeypointId] for guess derivation; omit if this level has no automatic guess. */
  	keypointPair?: readonly [
  		string,
  		string
  	];
  	/** Display color (0xRRGGBB); renderers may fall back to a palette-by-position if omitted. */
  	color?: number;
  }
  export interface ParticipantJSON {
  	id: ID;
  	label: string;
  	attrs?: Record<string, string>;
  	/** Default audio channel index for this speaker (e.g. intonation contour source). */
  	channel?: number;
  }
  export interface Pattern {
  	id: ID;
  	schemaId: ID;
  	slots: SlotInstance[];
  	notes?: Record<string, NoteEntry[]>;
  }
  export interface PatternGroup {
  	id: ID;
  	type: PatternGroupType;
  	label?: string;
  	patternIds?: ID[];
  	root?: PatternGroupNode;
  }
  export interface PatternGroupJSON {
  	id: ID;
  	type: PatternGroupType;
  	label?: string;
  	patternIds?: ID[];
  	root?: PatternGroupNodeJSON;
  }
  export interface PatternGroupNode {
  	patternId: ID;
  	children?: PatternGroupNode[];
  }
  export interface PatternGroupNodeJSON {
  	patternId: ID;
  	children?: PatternGroupNodeJSON[];
  }
  export interface PatternJSON {
  	id: ID;
  	schemaId: ID;
  	slots: SlotInstanceJSON[];
  	notes?: Record<string, NoteEntry[]>;
  }
  export interface PatternSchema {
  	id: ID;
  	name: string;
  	description?: string;
  	color?: number;
  	slots: SlotSchema[];
  	hotkey?: string;
  }
  export interface PatternSchemaJSON {
  	id: ID;
  	name: string;
  	description?: string;
  	color?: number;
  	slots: SlotSchemaJSON[];
  	hotkey?: string;
  }
  export interface PluginUse {
  	/** The version of the plugin that last wrote ('' when it declares none). */
  	version: string;
  	/** The annotation, relation and entity types it has written. */
  	types: string[];
  }
  export interface PointDetection {
  	type: "point";
  	frame: number;
  	/** Normalized [0, 1] or world-unit coordinates depending on CoordinateSpace. */
  	x: number;
  	y: number;
  	conf: number;
  }
  export interface RebuildResult {
  	newIds: ReadonlySet<ID>;
  	shrunkBlocks: ReadonlySet<ID>;
  	removedIds: ReadonlySet<ID>;
  	/** Utterances that are no longer in the document (full rebuilds only). */
  	removedBlocks?: ReadonlySet<ID>;
  }
  export interface Relation {
  	id: ID;
  	type: string;
  	source: ID;
  	target: ID;
  }
  /** A typed, directed edge between two document records. */
  export interface RelationJSON {
  	id: ID;
  	type: string;
  	source: ID;
  	target: ID;
  }
  /** One node of a recursive sequence nest: this pattern's own turns plus its expansions. */
  export interface SequenceTreeNode {
  	pattern: PatternView;
  	/** Non-pattern fills (the turns of this pair), time-sorted. */
  	turns: SlotView[];
  	/** Pattern-ref fills, grouped with the slot they occupy (pre/insert/post/...). */
  	expansions: {
  		slotName: string;
  		fill: SlotView;
  		node: SequenceTreeNode;
  	}[];
  }
  /** A flattened member turn of a sequence nest. */
  export interface SequenceTurn {
  	slot: SlotView;
  	pattern: PatternView;
  	depth: number;
  	/** Slot-name path from the root pattern down to this turn's pattern. */
  	path: string[];
  	time: {
  		start: number;
  		end: number;
  	} | null;
  }
  export interface SlotInstance {
  	id: ID;
  	schemaSlotId: ID;
  	annotationId: ID;
  	metrics: MetricValue[];
  }
  export interface SlotInstanceJSON {
  	id: ID;
  	schemaSlotId: ID;
  	annotationId: ID;
  	metrics: MetricValueJSON[];
  }
  export interface SlotSchema {
  	id: ID;
  	name: string;
  	label?: string;
  	variadic?: boolean;
  	style?: SlotTextStyle;
  	anchorKind: "textlet" | "utterance" | "tier" | "pattern" | "any";
  	tierId?: ID;
  	required?: boolean;
  	metrics: MetricSchema[];
  }
  export interface SlotSchemaJSON extends NamedRequiredSlot {
  	id: ID;
  	label?: string;
  	anchorKind: "textlet" | "utterance" | "tier" | "pattern" | "any";
  	tierId?: ID;
  	variadic?: boolean;
  	style?: SlotTextStyle;
  	metrics: MetricSchemaJSON[];
  }
  export interface SlotTextStyle {
  	textColor?: string;
  	backgroundColor?: string;
  	borderColor?: string;
  	bold?: boolean;
  	italic?: boolean;
  	underline?: boolean;
  	strikethrough?: boolean;
  }
  export interface Suggestion {
  	id: ID;
  	authorId: string;
  	createdAt: number;
  	change: SuggestedChange;
  	note?: string;
  }
  export interface SymbolDef {
  	unicode: string;
  	shortcut?: string;
  	description?: string;
  }
  export interface TextletCode {
  	value: string;
  	vocabEntryId?: string;
  	vocabId?: string;
  }
  export interface TierDef {
  	id: ID;
  	name: string;
  	parentTierId?: ID;
  	linguisticTypeId: ID;
  	participant?: string;
  	annotator?: string;
  	defaultLocale?: string;
  	/** If true, this tier mirrors PM utterance nodes - one annotation per utterance, same ID. */
  	isUttTier?: boolean;
  	/** If true, utterance-level SA annotations on this tier are shown inline in the transcript editor. */
  	inlineGloss?: boolean;
  	/** If set, tier lane renders as a track visualization backed by this track. */
  	trackRef?: {
  		trackSetId: ID;
  		trackId: ID;
  	};
  	/** If set, the tier is tied to one video (a video-region mediaKey): its boxes are drawn there only. */
  	videoKey?: string;
  }
  export interface TierDefJSON {
  	id: ID;
  	name: string;
  	parentTierId?: ID;
  	linguisticTypeId?: ID;
  	participant?: string;
  	annotator?: string;
  	defaultLocale?: string;
  	/** If true, utterance-level SA annotations on this tier are shown inline in the transcript editor. */
  	inlineGloss?: boolean;
  	/** If set, tier lane renders as a track visualization backed by this track. */
  	trackRef?: {
  		trackSetId: ID;
  		trackId: ID;
  	};
  	/** If set, the tier is tied to one video (a video-region mediaKey): its boxes are drawn there only. */
  	videoKey?: string;
  	/** If true, this tier mirrors PM utterance/block nodes for one participant. */
  	isUttTier?: boolean;
  }
  export interface TokenFragment {
  	kind: TokenKind;
  	text: string;
  }
  export interface TokenRecord {
  	id: ID;
  	uttId: ID;
  	kind: "word" | "ws" | "punct" | "action" | "gap";
  	text: string;
  	startOffset: number;
  	endOffset: number;
  }
  export interface TokenizeOpts {
  	/** Characters to split as individual punct tokens. Defaults to DEFAULT_PUNCT_CHARS. */
  	punctuationChars?: string;
  }
  export interface Track {
  	id: ID;
  	name: string;
  	type: TrackType;
  	coordinateSpace: CoordinateSpace;
  	frameStart: number;
  	frameCount: number;
  	keypointSchema?: KeypointSchemaJSON;
  	coordinateFrameId?: ID;
  }
  export interface TrackJSON {
  	id: ID;
  	name: string;
  	type: TrackType;
  	coordinateSpace: CoordinateSpace;
  	/** First frame index (0-based) with detection data. */
  	frameStart: number;
  	/** Number of frames in the detection buffer (frameEnd = frameStart + frameCount - 1). */
  	frameCount: number;
  	/** Required when type === 'keypoint'. */
  	keypointSchema?: KeypointSchemaJSON;
  	/** Which CoordinateFrame this track lives in. Required when coordinateSpace === 'world'. */
  	coordinateFrameId?: ID;
  }
  export interface TrackSet {
  	id: ID;
  	name: string;
  	videoRef: string;
  	frameRate: number;
  	tracks: Track[];
  }
  export interface TrackSetJSON {
  	id: ID;
  	name: string;
  	/** Filename of the associated video (relative to the .mumo archive). */
  	videoRef: string;
  	frameRate: number;
  	tracks: TrackJSON[];
  }
  /** Normalized 2D position used for trajectory rendering on video/map canvas. */
  export interface TrajectoryPoint {
  	frame: number;
  	x: number;
  	y: number;
  }
  export interface UnmetPluginUses {
  	/** Plugins the document has data from that are not loaded. */
  	missing: Array<{
  		id: string;
  		version: string;
  	}>;
  	/** Loaded, but older than the version that wrote the document. */
  	outdated: Array<{
  		id: string;
  		needs: string;
  		has: string;
  	}>;
  }
  export interface UtteranceAttrs {
  	id: ID;
  	participant: string;
  	startTimeSeconds: number | null;
  	endTimeSeconds: number | null;
  }
  /** A box at a moment: `t` in document seconds, rectangle normalized to the
   *  video frame (0–1). Between keyframes the box is linearly interpolated;
   *  before the first / after the last it holds that keyframe. */
  export interface VideoBoxKeyframeJSON extends ArtifactRectangleJSON {
  	t: number;
  }
  export interface VocabEntry {
  	id: ID;
  	value: string;
  	description?: string;
  	langRef?: string;
  	/** Optional short glyph (1–2 chars) shown in the gutter for pattern members. */
  	abbrev?: string;
  	/** Optional picture for the value (`data:image/…`), drawn where the value
  	 *  is shown over transcript text. */
  	symbol?: string;
  }
  export interface VocabEntryJSON {
  	id: ID;
  	value: string;
  	description?: string;
  	langRef?: string;
  	/** Optional short glyph (1–2 chars) shown in the gutter next to pattern members
  	 *  whose slot carries a categorical metric set to this entry (e.g. fpp → "F"). */
  	abbrev?: string;
  	/** Optional picture for the value (`data:image/…`): where this value is
  	 *  shown over transcript text, it is drawn as this picture. */
  	symbol?: string;
  }
  export interface VocabularyJSON {
  	id: ID;
  	name: string;
  	entries: VocabEntryJSON[];
  	display?: LinkDisplay;
  	extRefUrl?: string;
  }
  export interface WriteMode {
  	/** True = record the change as a pending suggestion instead of applying it. */
  	suggest: boolean;
  }
  export type AnchorJSON = {
  	type: "mark";
  	markId: ID;
  } | {
  	type: "word-range";
  	fromWordId: ID;
  	toWordId: ID;
  } | {
  	type: "time";
  	start: number;
  	end: number;
  } | {
  	type: "utterance";
  	uttId: ID;
  } | {
  	type: "token";
  	tokenId: ID;
  	startOffset?: number;
  	endOffset?: number;
  } | {
  	type: "block";
  	blockId: ID;
  } | {
  	type: "artifact";
  	artifactId: ID;
  	/** Zero-based PDF page index; absent for ordinary images. */
  	pageIndex?: number;
  	/** Absent means the whole artifact, or the whole page when pageIndex is set. */
  	selector?: ArtifactSelectorJSON;
  } | {
  	type: "track-segment";
  	trackSetId: ID;
  	trackId: ID;
  	frameStart: number;
  	frameEnd: number;
  	/** Optional keypoint IDs when the annotation refers to specific body parts. */
  	keypointIds?: string[];
  } | {
  	/** A hand-drawn box on a video, keyframed over time. Paired with a `time`
  	 *  anchor (the annotation's span on its tier); at most one per video
  	 *  (mediaKey) per annotation. See video-region.ts. */
  	type: "video-region";
  	/** Which video: the media file's path, else its filename. */
  	mediaKey: string;
  	/** Sorted by `t`, at least one. */
  	keyframes: VideoBoxKeyframeJSON[];
  };
  export type ArtifactGeometryJSON = ({
  	type: "rectangle";
  } & ArtifactRectangleJSON) | {
  	type: "polygon";
  	points: [
  		number,
  		number
  	][];
  };
  export type ArtifactSelectorJSON = {
  	type: "region";
  	geometry: ArtifactGeometryJSON;
  } | {
  	type: "text";
  	/** Exact selected text, retained as a human-readable and recovery quote. */
  	exact: string;
  	/** Offsets into PDF.js's normalized page text. */
  	start: number;
  	end: number;
  	/** Selection boxes in normalized page coordinates. */
  	regions: ArtifactRectangleJSON[];
  };
  export type ArtifactSourceJSON = {
  	type: "embedded";
  } | {
  	type: "linked";
  	uri: string;
  	hash?: string;
  };
  export type CoordinateSpace = "video" | "world";
  export type EntityPatch = Partial<Omit<EntityJSON, "id">>;
  export type EpistemicStatus = "unspecified" | "observed" | "inferred";
  export type GroundingActKind = typeof GROUNDING_ACT_KINDS[number];
  /** What an act says about its participant's position: holds it (introduce,
   * acknowledge), disputes it (reject), or is in trouble with it. */
  export type GroundingStance = "holds" | "disputes" | "trouble";
  export type ID = string;
  export type ImageProvenance = {
  	kind: "screenshot";
  	mediaPath: string;
  	mediaTimeMs: number;
  } | {
  	kind: "upload";
  	filename: string;
  } | {
  	kind: "spectrogram-clip";
  	startSeconds: number;
  	endSeconds: number;
  };
  /** How the stretch of text something is shown over is marked: a faint brace
   *  over (or under) it, or not at all. */
  export type LinkMarking = "brace" | "none";
  export type MetricType = "categorical" | "text" | "boolean" | "participant";
  /** Says which annotation another BELONGS TO — cannot exist without — or
   *  null. One statement, three consequences, all enforced here:
   *   - removing the owner removes what belongs to it, in the same undo step;
   *   - accepting a suggested annotation whose owner is still only suggested
   *     accepts the owner first;
   *   - rejecting a suggested owner rejects what was suggested to belong to it.
   *  The annotation may be live or only suggested, so a rule reads what it is
   *  given, not the store. The built-in rule: a grounding act belongs to the
   *  proposition it is about. Plugins add their own (`ctx.write.registerOwner`). */
  export type OwnerRule = (annotation: AnnotationJSON) => ID | null | undefined;
  /** Minimal structural interface for a ProseMirror document node. */
  export type PMNode = {
  	isText: boolean;
  	text: string | undefined;
  	textContent: string;
  	type?: {
  		name: string;
  	};
  	nodeSize?: number;
  	marks?: readonly PMNodeMark[];
  	attrs: Record<string, unknown>;
  	descendants?: (fn: (node: PMNode, pos: number) => boolean | undefined) => void;
  	forEach(fn: (node: PMNode, offset: number) => void): void;
  };
  export type PatternGroupType = "set" | "tree";
  export type PermalinkRefType = "utt" | "ann" | "pat" | "bm";
  export type PermalinkTarget = {
  	kind: "doc";
  	docKey: string;
  	ref?: {
  		type: PermalinkRefType;
  		id: string;
  	};
  	t?: number;
  } | {
  	kind: "collection";
  	id?: number;
  };
  export type StoreReader = Pick<AnnotationStore, typeof STORE_READS[number]>;
  export type SuggestedChange = {
  	type: "textlet:add";
  	annotation: Annotation;
  } | {
  	type: "textlet:delete";
  	textletId: ID;
  } | {
  	type: "textlet:add-code";
  	textletId: ID;
  	code: TextletCode;
  } | {
  	type: "textlet:remove-code";
  	textletId: ID;
  	code: TextletCode;
  } | {
  	type: "pattern:add";
  	patternId: ID;
  	schemaId: ID;
  	note?: string;
  } | {
  	type: "pattern:delete";
  	patternId: ID;
  } | {
  	type: "pattern:fill-slot";
  	patternId: ID;
  	slot: SlotInstance;
  	pendingAnnotation?: Annotation;
  } | {
  	type: "pattern:fill-metric";
  	patternId: ID;
  	slotSchemaId: ID;
  	metricId: ID;
  	value: string | boolean | number | null;
  } | {
  	type: "annotation:add";
  	annotation: Annotation;
  } | {
  	type: "annotation:delete";
  	annotationId: ID;
  } | {
  	type: "annotation:update";
  	annotationId: ID;
  	patch: Partial<Omit<Annotation, "id">>;
  }
  /** First-class symbolic edges (provenance, arg:*, uses:*) as reviewable
   *  changes — a relation suggestion may point at an annotation that itself
   *  only exists as a pending annotation:add; accepting it cascades. */
   | {
  	type: "relation:add";
  	relation: Relation;
  } | {
  	type: "relation:delete";
  	relationId: ID;
  }
  /** Entities — things in the world, whose props hold their true values —
   *  as reviewable changes. An update's patch replaces whole fields (a
   *  `props` patch is the entity's complete new props), like updateEntity. */
   | {
  	type: "entity:add";
  	entity: EntityJSON;
  } | {
  	type: "entity:update";
  	entityId: ID;
  	patch: Partial<Omit<EntityJSON, "id">>;
  } | {
  	type: "entity:delete";
  	entityId: ID;
  } | {
  	type: "pm:replace";
  	uttId: ID;
  	fromOffset: number;
  	toOffset: number;
  	replacement: string;
  } | {
  	type: "utt:set-participant";
  	uttId: ID;
  	participant: string;
  } | {
  	type: "utt:set-time";
  	uttId: ID;
  	startTime: number;
  	endTime: number;
  };
  export type SymbolicProvenanceRelation = typeof SYMBOLIC_PROVENANCE_RELATIONS[number];
  /** Symbolic expressions are plain JSON terms stored as annotation features. */
  export type TermJSON = {
  	kind: "sym";
  	name: string;
  } | {
  	kind: "ref";
  	slot: string;
  }
  /** @deprecated Read-only compatibility for documents written before
   * entity references moved into `uses:<slot>` relations. */
   | {
  	kind: "ref";
  	entityId: ID;
  } | {
  	kind: "lit";
  	value: string | number | boolean;
  } | {
  	kind: "var";
  	name: string;
  } | {
  	kind: "app";
  	fn: TermJSON;
  	args: TermJSON[];
  } | {
  	kind: "lam";
  	params: string[];
  	body: TermJSON;
  } | {
  	kind: "list";
  	items: TermJSON[];
  };
  export type TierConstraint = "time_subdivision" | "included_in" | "symbolic_association" | "symbolic_subdivision";
  export type TokenKind = "word" | "ws" | "punct" | "action" | "gap";
  export type TrackDetection = BBoxDetection | PointDetection | KeypointDetection;
  /** Keyframe list per level id. Unknown/absent level ids simply read as an empty list. */
  export type TrackOrientations = Record<string, OrientationKeyframe[]>;
  export type TrackType = "bbox" | "point" | "keypoint";
  export type VideoRegionAnchor = Extract<AnchorJSON, {
  	type: "video-region";
  }>;
  interface RelationReader {
  	relationsFrom(id: ID): RelationJSON[];
  	relationsTo(id: ID): RelationJSON[];
  	getAnnotation(id: ID): AnnotationJSON | undefined;
  }
  interface VocabLike {
  	entries: Array<{
  		id: ID;
  		value: string;
  		symbol?: string;
  	}>;
  	display?: LinkDisplay;
  }
  type ActiveChangeCallback = (added: string[], removed: string[]) => void;
  type PMNodeMark = {
  	type: {
  		name: string;
  	};
  	attrs: Record<string, unknown>;
  };
  type SeekCallback = (t: number) => void;
  type StoreEvents = {
  	"annotation:add": [
  		annotation: Annotation
  	];
  	"annotation:update": [
  		annotation: Annotation
  	];
  	"annotation:remove": [
  		id: ID
  	];
  	"annotations:changed": [
  	];
  	"relation:add": [
  		relation: Relation
  	];
  	"relation:remove": [
  		id: ID
  	];
  	"tier:add": [
  		tier: TierDef
  	];
  	"tier:update": [
  		tier: TierDef
  	];
  	"tier:remove": [
  		id: ID
  	];
  	"tiers:changed": [
  	];
  	"vocabulary:add": [
  		vocab: ControlledVocabulary
  	];
  	"vocabulary:update": [
  		vocab: ControlledVocabulary
  	];
  	"vocabulary:remove": [
  		id: ID
  	];
  	"linguistic-type:add": [
  		lt: LinguisticType
  	];
  	"linguistic-type:update": [
  		lt: LinguisticType
  	];
  	"linguistic-type:remove": [
  		id: ID
  	];
  	"pattern-schema:add": [
  		schema: PatternSchema
  	];
  	"pattern-schema:update": [
  		schema: PatternSchema
  	];
  	"pattern-schema:remove": [
  		id: ID
  	];
  	"pattern:add": [
  		pattern: Pattern
  	];
  	"pattern:update": [
  		pattern: Pattern
  	];
  	"pattern:remove": [
  		id: ID
  	];
  	"pattern-group:add": [
  		group: PatternGroup
  	];
  	"pattern-group:update": [
  		group: PatternGroup
  	];
  	"pattern-group:remove": [
  		id: ID
  	];
  	"suggestion:add": [
  		suggestion: Suggestion
  	];
  	"suggestion:pre-accept": [
  		suggestion: Suggestion
  	];
  	"suggestion:pre-reject": [
  		suggestion: Suggestion
  	];
  	"suggestion:remove": [
  		id: ID
  	];
  	"suggestions:changed": [
  	];
  	"bookmark:add": [
  		c: Bookmark
  	];
  	"bookmark:update": [
  		c: Bookmark
  	];
  	"bookmark:remove": [
  		id: ID
  	];
  	"bookmarks:changed": [
  	];
  	"participant:changed": [
  	];
  	"entity:add": [
  		entity: EntityJSON
  	];
  	"entity:update": [
  		entity: EntityJSON
  	];
  	"entity:remove": [
  		id: ID
  	];
  	"entities:changed": [
  	];
  	"artifact:add": [
  		artifact: ArtifactJSON
  	];
  	"artifact:update": [
  		artifact: ArtifactJSON
  	];
  	"artifact:remove": [
  		id: ID
  	];
  	"artifacts:changed": [
  	];
  	"plugin-data:changed": [
  		pluginId: string
  	];
  	"doc:change": [
  		doc: PMNode
  	];
  	"token-times:changed": [
  		ids: Set<ID>
  	];
  	"reset": [
  	];
  };
  type TrackStoreEvents = {
  	"track-set:add": [
  		set: TrackSet
  	];
  	"track-set:update": [
  		set: TrackSet
  	];
  	"track-set:remove": [
  		id: ID
  	];
  	/** Fired after detection buffer for a track is loaded from sidecar. */
  	"track-set:data-loaded": [
  		trackSetId: ID,
  		trackId: ID
  	];
  	"coordinate-frame:add": [
  		frame: CoordinateFrame
  	];
  	"coordinate-frame:update": [
  		frame: CoordinateFrame
  	];
  	"coordinate-frame:remove": [
  		id: ID
  	];
  	"reset": [
  	];
  };
  type UttSpec = {
  	participant: string;
  	text: string;
  	id?: ID;
  	startTimeSeconds?: number;
  	endTimeSeconds?: number;
  };
}

declare module '@mumo/symbolic-parser' {
  import { ID, StoreReader, TermJSON } from '@mumo/core';

  export class SymbolicRuntimeError extends Error {
  }
  /** Applies a function value to arguments. A closure takes exactly its own
   *  param count per step; surplus arguments auto-curry (re-applied to
   *  whatever the first application returns) so `subst 7 8 code` works whether
   *  `subst` is one 3-param lambda or three chained 1-param lambdas — the
   *  source's curried style (`λa. λb. λc. ...`) is a style choice, not a
   *  different calling convention. */
  export function applyValue(fnVal: Value, argVals: Value[], env: EvalEnv): Value;
  /** The document's entities as the calculus's constant environment (§3.1/§5.4):
   *  every entity is nameable by `entityIdByName`, its `props` readable via
   *  `propsById` — renaming an entity in the manager re-resolves everywhere,
   *  no separate sync step. */
  export function buildEvalEnv(store: StoreReader): EvalEnv;
  export function emptyCellResolution(): CellResolution;
  /** Evaluate all cells by dependency, independent of the input array order. */
  export function evalCells(cells: Cell[], baseEnv: EvalEnv, contextByCellId?: ReadonlyMap<string, CellEvaluationContext>): CellResolution;
  /** Evaluate a closed term (no free variables outside its own `lam` bindings)
   *  against the document environment — stored terms (sense terms,
   *  interpretation terms, rule transforms) are always closed, so an empty
   *  initial scope is correct. */
  export function evalTerm(term: TermJSON, env: EvalEnv): unknown;
  export function evalWithScope(term: TermJSON, env: EvalEnv, scope: Scope): Value;
  export function isBuiltin(name: string): boolean;
  export function isClosure(v: Value): v is ClosureValue;
  export function isTagged(v: Value): v is TaggedValue;
  /** Parse one pure notebook expression, optionally named.
   *
   * Accepted forms:
   *   expression
   *   name = expression
   *   const name = expression
   *
   * Comments may occur anywhere Acorn accepts them. Multiple statements,
   * mutation, `let`, and `var` are deliberately rejected: cell ordering has no
   * execution meaning and every name has one document-wide definition. */
  export function parseCell(source: string, env: EvalEnv): ParsedCell;
  /** Parses `source` as a single JS expression and compiles it to TermJSON —
   *  same contract as the old lambda-calculus parseExpr (term + diagnostics,
   *  never throws). Acorn reports only the first syntax error it hits (unlike
   *  the hand-rolled parser this replaces, which collects several) — acceptable
   *  since the editor re-parses on every keystroke, so later errors surface as
   *  earlier ones are fixed. */
  export function parseExpr(source: string, env: EvalEnv): {
  	term: TermJSON;
  	references: EntityReference[];
  	diagnostics: Diagnostic[];
  };
  /** Reads a record value (a plain list of `[key, value]` pairs — the
   *  runtime shape a `{...}` literal produces; records
   *  get no dedicated Value variant, just this convention) at `key`.
   *  Returns the open-tag `undefined` sentinel — the SAME sentinel any
   *  unresolved bare name already evaluates to (`case 'sym'` below) — when
   *  the key isn't present, so `broken[9] === undefined` needs no new
   *  syntax to test. */
  export function recordGet(record: Value, key: Value): Value;
  /** Renders a term as JS source text. Accepts either a bare `nameById` map
   *  (resolves entity refs to names, same as before) or a fuller
   *  `UnparseContext` that also inlines term-valued prop field-accesses. */
  export function unparseTerm(term: TermJSON, ctx?: Map<ID, string> | UnparseContext): string;
  export function valuesEqual(a: Value, b: Value): boolean;
  export interface Cell {
  	id: string;
  	name: string | null;
  	term: TermJSON;
  }
  export interface CellDiagnostic {
  	severity: "error" | "warning";
  	code: CellDiagnosticCode;
  	message: string;
  	cellId: string;
  	relatedCellIds?: string[];
  }
  export interface CellEvalResult {
  	cellId: string;
  	name: string | null;
  	dependencies: string[];
  	dependencyCellIds: string[];
  	value?: Value;
  	error?: string;
  }
  /** Evaluation inputs are deliberately separate from the stored expression.
   * They describe the context in which the host is asking for a value, not the
   * meaning or provenance of the cell itself. */
  export interface CellEvaluationContext {
  	atSeconds?: number;
  	entityRefBySlot?: ReadonlyMap<string, string>;
  }
  export interface CellResolution {
  	byCellId: Map<string, CellEvalResult>;
  	definitionByName: Map<string, string>;
  	dependenciesByCellId: Map<string, string[]>;
  	diagnostics: CellDiagnostic[];
  }
  export interface ClosureValue {
  	params: string[];
  	body: TermJSON;
  	closure: Scope;
  }
  export interface EntityReference {
  	/** Human-readable, expression-local name stored in the term and relation type. */
  	slot: string;
  	/** Resolved document record. Stored only in the relation target. */
  	entityId: string;
  }
  /** The environment a term evaluates against — owned by the evaluator (this
   *  package), not the plugin contract: a plugin that never evaluates terms
   *  never sees this type. The two required fields are the document's entity
   *  environment (buildEvalEnv, env.ts); each optional field unlocks one
   *  capability and its absence disables exactly one builtin, documented per
   *  field. */
  export interface EvalEnv {
  	/** The document symbol table: entity name → entity id (constants). */
  	entityIdByName: Map<string, ID>;
  	/** Per-expression durable links, decoded from the source cell's
  	 * `uses:<slot>` relations. When supplied, ref slots must resolve here. */
  	entityRefBySlot?: ReadonlyMap<string, ID>;
  	/** Entity props by id (record fields in expressions, e.g. b.digit). */
  	propsById: Map<ID, Record<string, unknown>>;
  	/** Entity ids grouped by their `type` tag — the "every entity of type X,
  	 *  automatically" collection (symbolic-state.md §5.4's `buttons : Set<Button>`).
  	 *  Optional: callers that don't need typed collections (e.g. a test's
  	 *  hand-built env) can omit it; `ofType` is simply unavailable there. */
  	entityIdsByType?: Map<string, ID[]>;
  	/** The moment a term is being evaluated "as of" — what makes a
  	 *  time-indexed reference (`state "keypad.buf"`) denote the right thing at
  	 *  the right time (same term, evaluated against envs with different
  	 *  `atSeconds`, denotes differently — symbolic-state.md §5.4's "referring
  	 *  expressions are state-indexed descriptions"). Omit for a plain
  	 *  (time-independent) evaluation; `state` is unavailable without it. */
  	atSeconds?: number;
  	/** Reads a named lane's value (its step-function label) as of a given
  	 *  time — e.g. `("keypad.buf", 12.4)`. The lane-id format and history are
  	 *  owned by whatever supplies this env (a plugin, over its own
  	 *  `StateLane[]`); the calculus only ever calls it with `atSeconds`. */
  	stateAt?: (laneId: string, atSeconds: number) => unknown;
  	/** Resolves a document-wide notebook definition to its already-computed
  	 * value. The notebook owns dependency ordering; the evaluator remains a
  	 * pure term evaluator and does not recursively chase notebook terms. */
  	resolveValue?: (name: string) => Value | undefined;
  }
  export interface ParsedCell {
  	/** Optional document-wide definition name. A cell is otherwise anonymous. */
  	name: string | null;
  	/** Exactly one expression. Null only when parsing failed. */
  	term: TermJSON | null;
  	/** Entity links to persist as `uses:<slot>` relations for this cell. */
  	references: EntityReference[];
  	diagnostics: Diagnostic[];
  }
  export interface TaggedValue {
  	tag: string;
  	args: Value[];
  }
  export type CellDiagnosticCode = "duplicate-definition" | "reserved-definition" | "ambiguous-dependency" | "cycle" | "dependency-failed" | "evaluation-error";
  export type Scope = Map<string, Value>;
  export type Value = string | number | boolean | Value[] | TaggedValue | ClosureValue;
  interface Diagnostic {
  	severity: "error" | "warning" | "info";
  	message: string;
  	atSeconds?: number;
  	annId?: string;
  }
  interface UnparseContext {
  	nameById?: Map<ID, string> | undefined;
  	propsById?: Map<ID, Record<string, unknown>> | undefined;
  	/** Resolves relation-backed local ref slots when rendering or inlining. */
  	entityIdBySlot?: ReadonlyMap<string, ID> | undefined;
  	/** Inlining a reference to itself (a cyclic rule) would recurse forever —
  	 *  tracked internally, never set by a caller. */
  	_inlining?: Set<ID> | undefined;
  }
}

declare module '@mumo/plugin-api' {
  import { AnchorJSON, AnnotationFeatures, AnnotationJSON, EntityJSON, EntityPatch, EventSchema, ID, PMNode, StoreReader } from '@mumo/core';

  /** The version of this contract. Bumped whenever a change here can break
   *  a plugin written against the previous one (a member removed or given a
   *  different meaning); additions do not bump it. A plugin declares the
   *  version it was written for, and the host refuses any other — so an old
   *  plugin fails at load with a message, not later in some callback. */
  export const PLUGIN_API_VERSION = 3;
  /** A tool-panel tab that simply shows "how things stand at the playhead":
   *  give it a `render(el, atSeconds)` and it is redrawn when the tab opens,
   *  as the playhead moves, and when anything it could show changes. The simplest way
   *  to get a tab:
   *
   *      ctx.ui.registerToolPanel(playheadToolPanel(ctx, {
   *        id: 'counts', title: 'Counts',
   *        render(el, atSeconds) { el.textContent = `at ${atSeconds}s: …` },
   *      }))
   */
  export function playheadToolPanel(ctx: Pick<PluginContext, "time" | "onChange">, panel: Omit<ToolPanel, "mount"> & {
  	render(el: HTMLElement, atSeconds: number): void;
  }): ToolPanel;
  /** Builds the `stateAt` an EvalEnv needs for time-indexed terms, from a
   *  document's actual computed lanes — not a hand-rolled history. */
  export function stateAtFromLanes(lanes: StateLane[]): (laneId: string, atSeconds: number) => unknown;
  export interface Command {
  	id: string;
  	title: string;
  	/** Suggested default hotkey (user-remappable by the host). */
  	hotkey?: string;
  	/** List the command in this app menu, after the app's own entries.
  	 *  Without it the command is reachable by its hotkey only. */
  	menu?: CommandMenu;
  	/** Whether the command can run now (default: always). While false it is
  	 *  greyed in its menu and its hotkey does nothing. */
  	enabled?(): boolean;
  	/** For a command that switches something on and off: whether it is on.
  	 *  Its menu entry then shows a tick. */
  	checked?(): boolean;
  	run(): void;
  }
  export interface ConfigApi {
  	get<T>(): T | undefined;
  	/** One transaction; collaborators see the whole new blob atomically. */
  	set<T>(value: T): void;
  	onChange(cb: () => void): Unsub;
  }
  export interface Diagnostic {
  	severity: "error" | "warning" | "info";
  	message: string;
  	/** Jump target: a time and/or an annotation. */
  	atSeconds?: number;
  	annId?: ID;
  }
  export interface DisplayPanel {
  	id: string;
  	title: string;
  	/** Render current content for the playhead time; host decides framework.
  	 *  v1 contract is plain DOM: write into `el`. */
  	render(el: HTMLElement, atSeconds: number): void;
  	/** Declarative presence: the panel is shown only while this returns true
  	 *  (re-evaluated on every surfaces refresh). Lets a plugin register its
  	 *  panels ONCE in activate() — "exists only while the config defines
  	 *  machines" is a `when`, not hand-rolled register/unregister toggling.
  	 *  Omitted = always present. */
  	when?(): boolean;
  	/** Where the panel is shown. `'artifacts'` (the default): in the media
  	 *  pane's Artifacts tab, beside the task's documents. `'media'`: as a
  	 *  tile beside the videos, like one more camera — for what is watched
  	 *  WITH the video (a map of where the camera is). With no video loaded
  	 *  it falls back to the Artifacts tab. */
  	placement?: "artifacts" | "media";
  	/** The panel handles the pointer and the wheel itself (a map that pans
  	 *  and zooms), and fills its tile. Without it a `'media'` tile is given
  	 *  the app's own ctrl+scroll zoom and scroll panning. */
  	interactive?: boolean;
  }
  /** A media file linked to the document and loaded in the player. */
  export interface LinkedMedia {
  	/** What identifies the file in the document: its path, else its name.
  	 *  The same key a `video-region` anchor names its video by. */
  	key: string;
  	/** The file's name, without folders. */
  	name: string;
  	kind: "video" | "audio";
  	/** Where the file's own time 0 falls on the document's timeline. */
  	offsetSeconds: number;
  	/** The file's size in bytes. */
  	byteLength(): Promise<number>;
  	/** Bytes `start` (inclusive) to `end` (exclusive) of the file — for
  	 *  reading what the player does not show (a telemetry track, metadata)
  	 *  without loading a multi-gigabyte recording into memory. */
  	bytes(start: number, end: number): Promise<ArrayBuffer>;
  }
  export interface MediaApi {
  	/** The loaded media, the primary one first. */
  	list(): LinkedMedia[];
  	/** A file was linked, removed, or moved on the timeline. */
  	onChange(cb: () => void): Unsub;
  }
  export interface MumoPlugin {
  	/** Unique id; also the plugin's key in the document's pluginData map. */
  	id: string;
  	/** The PLUGIN_API_VERSION this plugin was written for. */
  	apiVersion: number;
  	/** Human-readable name for the plugins UI. */
  	name?: string;
  	/** This plugin's own version, as dotted numbers ("1.2.0"). A document
  	 *  the plugin writes to records it, so that opening the document without
  	 *  the plugin — or with an older one — says so instead of failing
  	 *  silently. Raise it whenever older code would misread your data. */
  	version?: string;
  	/** Called when the plugin is activated for a document. Register surfaces
  	 *  via ctx; return a cleanup function (or use the Unsubs you collected). */
  	activate(ctx: PluginContext): void | (() => void);
  }
  export interface PickRequest {
  	/** Shown to the user while armed, e.g. "supporting evidence for p1". */
  	prompt: string;
  	/** The kinds of pick this request can use (default: all). Pointing at
  	 *  anything else leaves the pick armed and does what it normally does. */
  	accepts?: readonly TranscriptPick["kind"][];
  	/** Called once with what the user pointed at; the pick is then disarmed.
  	 *  Arm again for another. */
  	onPick(pick: TranscriptPick): void;
  	/** Called when the pick ends without a result: the user pressed Escape,
  	 *  or another pick replaced it. Not called after onPick or after the
  	 *  Unsub returned by requestPick. */
  	onCancel?(): void;
  }
  export interface PluginContext {
  	/** The document, read-only: every query the store has, and its events.
  	 *  To change the document use `write` (and `config` for your own data). */
  	store: StoreReader;
  	/** Batched post-transaction change notification (any collection —
  	 *  INCLUDING this plugin's own config blob, so a plugin recomputing
  	 *  everything on any change needs only this one subscription;
  	 *  `config.onChange` exists for reacting to config changes ONLY). */
  	onStoreChange(cb: () => void): Unsub;
  	/** The transcript itself changed (text, utterance order, marks) — which
  	 *  no store collection records. Batched like onStoreChange; `doc` is the
  	 *  latest document. Surfaces refresh afterwards. */
  	onDocumentChange(cb: (doc: PMNode) => void): Unsub;
  	/** Something a plugin can read has changed — the store, the transcript,
  	 *  or what other plugins show (their lanes) — delivered ONCE per batch of
  	 *  changes, after `onStoreChange` and `onDocumentChange`. The one
  	 *  subscription for a plugin that recomputes everything it shows.
  	 *  Updating your own surfaces from here (`ui.refresh`, `diagnostics.set`)
  	 *  is safe: it does not notify plugins again. */
  	onChange(cb: () => void): Unsub;
  	/** Every change a plugin makes to the document. While the document is
  	 *  in suggest mode (change tracking) these become pending suggestions
  	 *  for review instead of edits. */
  	write: WriteApi;
  	/** Services plugins offer one another, by name. */
  	services: ServicesApi;
  	/** Playhead / media time. */
  	time: TimeApi;
  	/** The media files linked to the document. */
  	media: MediaApi;
  	/** The transcript: read it, ask the user to point at part of it, and
  	 *  mark spans of it. */
  	transcript: TranscriptApi;
  	/** This plugin's config blob (its pluginData key), typed by the caller. */
  	config: ConfigApi;
  	/** UI surfaces. All return an Unsub; surfaces vanish on deactivate. */
  	ui: UiApi;
  	/** Replace this plugin's diagnostics list (shown in the diagnostics strip). */
  	diagnostics: {
  		set(items: Diagnostic[]): void;
  	};
  	/** Commands (hotkey-bindable actions, e.g. event stamping). */
  	commands: {
  		register(cmd: Command): Unsub;
  	};
  }
  /** An entry in the menu shown for a transcript selection. */
  export interface SelectionMenuItem {
  	id: string;
  	title: string;
  	/** Run with the selected range (document positions, like a text pick).
  	 *  Nothing has been written: `transcript.linkTextlet(from, to)` gives the
  	 *  textlet to link to it. */
  	run(selection: {
  		from: number;
  		to: number;
  		utteranceId: ID | null;
  	}): void;
  }
  export interface ServicesApi {
  	/** Offer a service to other plugins. One provider per name (a second
  	 *  `provide` replaces the first); withdrawn on deactivate. */
  	provide(name: string, service: unknown): Unsub;
  	/** Use another plugin's service. `cb` runs now if the service is provided
  	 *  and again whenever it (re)appears, so activation order does not matter.
  	 *  Whatever `cb` returns is called when the service is withdrawn or this
  	 *  plugin deactivates — the place to undo what was done with it. */
  	use<T>(name: string, cb: (service: T) => void | Unsub): Unsub;
  }
  export interface StateLane {
  	id: string;
  	label: string;
  	segments: StateSegment[];
  }
  /** A contiguous step-function segment on a state lane. */
  export interface StateSegment {
  	start: number;
  	end: number;
  	label: string;
  	color?: number;
  	/** Annotation id of the event that produced this segment (provenance). */
  	causeAnnId?: ID;
  	/** The raw (pre-display-stringified) value this segment holds, when the
  	 *  producer has one — `label` renders entity ids as names and lists as
  	 *  joined strings for humans, which loses structure a calculus term needs
  	 *  back (e.g. `nth`/`last` over an actual list). Optional: a lane built by
  	 *  hand, or one that never needs calculus access, can omit it and `label`
  	 *  stays the only source of truth for display. */
  	value?: unknown;
  }
  export interface TimeApi {
  	now(): number;
  	/** Media/document duration, when known. */
  	duration?(): number;
  	onDurationChange?(cb: (seconds: number) => void): Unsub;
  	seek(seconds: number): void;
  	onTick(cb: (seconds: number) => void): Unsub;
  }
  /** A tab of its own in the tool panel, beside Patterns, Textlets, etc. */
  export interface ToolPanel {
  	id: string;
  	title: string;
  	/** Where the tab sits by default: lower is further left. Built-in tabs
  	 *  use 0–99; plugin tabs default to 100. The user can drag tabs into any
  	 *  order, and that choice then wins. */
  	order?: number;
  	/** Whether the tab is offered right now (default: always). Re-read on
  	 *  every store change and `ui.refresh()`. */
  	when?(): boolean;
  	/** Build the panel into `el`, a box the height of the tab that scrolls
  	 *  when its content is taller. Called when the tab is opened; whatever it
  	 *  returns is called when the tab is closed or the plugin deactivates. */
  	mount(el: HTMLElement): void | Unsub;
  }
  export interface TranscriptApi {
  	/** The current transcript document, or null before the editor is up. */
  	doc(): PMNode | null;
  	/** Arm a one-shot pick: the next thing the user points at — text, a
  	 *  word, an utterance, timeline bars, an artifact region — goes to
  	 *  `onPick` instead of doing what it normally does. One pick is armed at
  	 *  a time across all plugins; arming replaces any other. The returned
  	 *  Unsub disarms it silently. */
  	requestPick(request: PickRequest): Unsub;
  	/** The textlet a link to this stretch of text goes through — what to
  	 *  point a relation at when linking something to transcript text. It is
  	 *  the textlet that already marks exactly that text, or a new one made for
  	 *  the link (suggested, while suggesting), which goes again with its last
  	 *  link unless the user has given it something of its own. One stretch of
  	 *  text is then one textlet, whatever links to it. Null when the range
  	 *  holds no words. */
  	linkTextlet(from: number, to: number): ID | null;
  	/** The same for a span that is already marked: the textlet on the mark,
  	 *  or a new one made for the link. */
  	linkTextletOnMark(markId: ID): ID | null;
  	/** The words a text anchor covers — a mark, a word range, a token or a
  	 *  whole utterance — and the utterance they are in. Null for any other
  	 *  anchor, or one that no longer resolves. */
  	textAt(anchor: AnchorJSON): {
  		utteranceId: ID;
  		text: string;
  	} | null;
  	/** The participant label of an utterance. */
  	speakerOf(utteranceId: ID): string | null;
  	/** Bring an annotation into view: seek to its time, scroll to its span,
  	 *  open its artifact. `atSeconds` overrides the annotation's own time. */
  	reveal(target: {
  		annotationId?: ID;
  		markId?: ID;
  		atSeconds?: number;
  	}): void;
  	/** Highlight a marked span (null clears) — for hover feedback. */
  	highlightMark(markId: ID | null): void;
  }
  export interface UiApi {
  	/** Contribute timeline lanes; called again whenever the provider signals
  	 *  change (host re-pulls on store/config changes). */
  	registerLaneProvider(provide: () => StateLane[]): Unsub;
  	/** A playhead-synced display panel, shown in the media pane's Artifacts
  	 *  tab — for WATCHING state (a diagram, a reconstructed device), beside
  	 *  the task's artifact documents — or, with `placement: 'media'`, as a
  	 *  tile beside the videos. The app redraws it as the playhead moves. For a panel in the tool panel, see `registerToolPanel` (and
  	 *  `playheadToolPanel` for one that just redraws with the playhead). */
  	registerDisplayPanel(panel: DisplayPanel): Unsub;
  	/** Renderer for an entity wherever it's visualized inline (e.g. the
  	 *  transcript's entity-viz badges). Write into `el` and return true if
  	 *  this entity is one the plugin knows how to draw (a keypad button, a
  	 *  tracked object icon, ...); return false/leave `el` empty to decline, so
  	 *  the host can fall back to a generic text badge. Tried in registration
  	 *  order; the first renderer to return true wins. */
  	registerEntityRenderer(render: (entity: EntityJSON, el: HTMLElement) => boolean): Unsub;
  	/** Say what events mean: given an annotation, the schema of the event it
  	 *  is (its predicate, the entity arguments and literal values it is
  	 *  expected to carry), or null when this plugin has nothing to say about
  	 *  it. The event dialog asks; the first provider to answer wins. */
  	registerEventSchemaProvider(provide: (annotation: AnnotationJSON) => EventSchema | null): Unsub;
  	/** A tab of its own in the tool panel. */
  	registerToolPanel(panel: ToolPanel): Unsub;
  	/** Open one of this plugin's tool-panel tabs. */
  	showToolPanel(panelId: string): void;
  	/** An entry in the menu shown for a transcript selection. */
  	registerSelectionMenuItem(item: SelectionMenuItem): Unsub;
  	/** Name an annotation of a type this plugin owns, for wherever the app
  	 *  lists annotations it does not itself understand — the Suggestions
  	 *  panel above all (e.g. "proposition p1", "Ana acknowledges p1").
  	 *  Return null for annotations that are not this plugin's. */
  	registerAnnotationLabel(describe: (annotation: AnnotationJSON) => string | null): Unsub;
  	/** Every active plugin's state lanes, as the timeline shows them (see
  	 *  `stateAtFromLanes` for reading a lane's value at a time). `onChange`
  	 *  says when to read them again. */
  	lanes(): StateLane[];
  	/** Tell the host this plugin's contributed surfaces changed OUTSIDE a
  	 *  store/config event — e.g. async work (a fetch, a worker) finished and
  	 *  the lanes a registered provider returns are now different. Store and
  	 *  config changes already refresh surfaces automatically; this is only
  	 *  for changes the host can't see coming. */
  	refresh(): void;
  }
  export interface WriteApi {
  	/** Add an annotation (or suggest adding it). Returns its id either way.
  	 *  On a tier, the tier's rules hold: annotations do not overlap (an instant
  	 *  counts — not inside a span, not two at one time) and a child stays
  	 *  inside its parent. A span is fitted into the room there is; with no
  	 *  place for it, this throws a ConstraintError. A suggested one that has
  	 *  no place when accepted is not added. */
  	add(type: string, anchors: AnchorJSON[], features?: AnnotationFeatures): ID;
  	/** Patch an annotation; `undefined` feature values clear them. */
  	update(id: ID, patch: {
  		features?: Record<string, unknown>;
  		anchors?: AnchorJSON[];
  	}): void;
  	/** Remove an annotation with everything that belongs to it (see
  	 *  `registerOwner`), and take out the transcript marks that leaves
  	 *  unused. While suggesting it is ONE suggested removal; what belongs to
  	 *  it goes when a reviewer accepts. */
  	remove(id: ID): void;
  	/** Relate two annotations or entities (or suggest it). Either end may
  	 *  itself still be a suggestion. The same edge is never added twice. */
  	addRelation(type: string, source: ID, target: ID): void;
  	/** Remove a relation (or suggest removing it). */
  	removeRelation(relationId: ID): void;
  	/** Add an entity (or suggest adding it). Returns its id either way. */
  	addEntity(type: string, name: string, props?: Record<string, unknown>): ID;
  	/** Patch an entity: each field given replaces that field whole. */
  	updateEntity(id: ID, patch: EntityPatch): void;
  	/** Remove an entity (or suggest removing it). */
  	removeEntity(id: ID): void;
  	/** Make several writes one step: one undo, one change notification. */
  	transact(writes: () => void): void;
  	/** Whether writes are currently suggestions (change tracking is on):
  	 *  for a plugin that words its interface differently while suggesting. */
  	suggesting(): boolean;
  	/** Say that an annotation of yours BELONGS TO another and cannot exist
  	 *  without it — e.g. "a grounding act belongs to its proposition".
  	 *  Return the owner's id, or null. From this one statement the document
  	 *  keeps itself consistent, whoever makes the change:
  	 *   - removing the owner removes what belongs to it, in one undo step;
  	 *   - accepting a suggested annotation whose owner is still only
  	 *     suggested accepts the owner first;
  	 *   - rejecting a suggested owner rejects what belongs to it.
  	 *  The annotation may be live or only suggested: read what you are
  	 *  given, not the store. Ownership chains. */
  	registerOwner(rule: (annotation: AnnotationJSON) => ID | null): Unsub;
  }
  /** The app menus a command can be listed in. `debug` is the Debug menu,
   *  which exists in development builds only. */
  export type CommandMenu = "file" | "edit" | "selection" | "view" | "tier" | "type" | "debug";
  /** What the user pointed at while a pick was armed. Positions (`from`,
   *  `to`) are document positions in `transcript.doc()`. */
  export type TranscriptPick = 
  /** A drag-selected span of text. */
  {
  	kind: "text";
  	from: number;
  	to: number;
  	utteranceId: ID | null;
  }
  /** A click on an existing marked span (a textlet). */
   | {
  	kind: "mark";
  	markId: ID;
  	utteranceId: ID | null;
  }
  /** A click on one word. */
   | {
  	kind: "token";
  	tokenId: ID;
  	utteranceId: ID;
  	from: number;
  	to: number;
  }
  /** A click on an utterance's line number: the whole utterance. */
   | {
  	kind: "utterance";
  	utteranceId: ID;
  	from: number;
  	to: number;
  }
  /** Existing annotations: bars clicked or drag-selected on the timeline. */
   | {
  	kind: "annotations";
  	ids: ID[];
  }
  /** A region of an artifact (an image, a document page): one clicked, or
   *  one just drawn — it is an annotation either way. */
   | {
  	kind: "artifact";
  	annotationId: ID;
  };
  export type Unsub = () => void;
}
