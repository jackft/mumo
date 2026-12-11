// PM-free entry point. No runtime dep on prosemirror-model/state.
// Standalone consumers (scripts, servers) can use stores/tokenizer/query without the editor stack.
// The full @mumo/core entry re-exports everything here plus the PM schema and plugins.

export { importCoco, importMot, importMotInto } from './importers/index.js'
export type { CocoImportOpts, MotImportOpts, MotImportIntoOpts } from './importers/index.js'
export { TrackSetStore } from './track-store.js'
export type {
  TrackSet, Track, CoordinateFrame,
  BBoxDetection, PointDetection, KeypointDetection, TrackDetection,
  TrajectoryPoint,
} from './track-store.js'
export {
  OrientationStore, DEFAULT_ORIENTATION_LEVELS,
  angleAt, deriveOrientationGuess, lerpAngleDeg, angleToDir, dirToAngle, normalizeDeg,
} from './orientation-store.js'
export type { OrientationLevel, TrackOrientations, OrientationKeyframe } from './orientation-store.js'
export { COCO_KEYPOINT_SCHEMA } from './track-types.js'
export {
  KEYFRAME_EPSILON_SEC, MIN_BOX_SIZE,
  videoRegionOf, videoRegionsOf, withVideoRegion, withoutVideoRegion, timeSpanOf, carryKeyframes, meanBoxArea, boxAt, setKeyframe, removeKeyframe, keyframeAt, clampBox,
} from './video-region.js'
export type { VideoRegionAnchor } from './video-region.js'
export type {
  TrackType, CoordinateSpace, KeypointSchemaJSON,
  TrackSetJSON, TrackJSON, CoordinateFrameJSON,
} from './track-types.js'
export { newId } from './id.js'
export { tokenizeString, parseGapDuration, DEFAULT_PUNCT_CHARS } from './tokenize.js'
export type { TokenFragment, TokenKind, TokenizeOpts } from './tokenize.js'
export { TokenStore } from './token-store.js'
export type { RebuildResult } from './token-store.js'
export { AnnotationStore, ConstraintError, USER_ORIGIN, LOAD_ORIGIN, DRAG_ORIGIN, DEFAULT_LT_ID, TOKEN_LT_ID, TOKEN_LT_II_ID, isTokenLtId } from './store.js'
export type {
  Annotation, Relation,
  TierDef, TierConstraint,
  ControlledVocabulary, VocabEntry, TextletCode,
  LinguisticType,
  MetricType, MetricSchema, SlotSchema, PatternSchema,
  MetricValue, SlotInstance, Pattern,
  PatternGroupType, PatternGroupNode, PatternGroup,
  ConstraintViolation,
  SuggestedChange, Suggestion, OwnerRule, ReferenceRule,
  Bookmark,
} from './store.js'
export { applySuggestedChange } from './suggestions.js'
export {
  LOCAL_SUGGESTION_AUTHOR, pendingAddSuggestion, suggestAnnotationPatch,
  writeAnnotationAdd, writeAnnotationRemove, writeAnnotationUpdate,
  entitiesWithPending, pendingEntityAdd, writeEntityAdd, writeEntityRemove, writeEntityUpdate,
  relationsWithPending, suggestRelationAdd, writeRelationAdd, writeRelationRemove, writeModeFor, marksFreedByRemoving,
} from './suggested-writes.js'
export type { AnnotationPatch, EntityPatch, WriteMode } from './suggested-writes.js'
export { STORE_READS, readOnlyStore } from './store-reader.js'
export { PLUGIN_USES_KEY, describeUnmetPluginUses, pluginUses, recordPluginUse, unmetPluginUses } from './plugin-uses.js'
export type { PluginUse, UnmetPluginUses } from './plugin-uses.js'
export { REL_ALIGNED_WITH, alignedAnnotations, alignmentsOf, symbolForValue, DEFAULT_LINK_DISPLAY, linkDisplayOf } from './transcript-link.js'
export { TEXTLET_TYPE, FEATURE_MADE_FOR_LINK, linkTextletFeatures, isTextlet, textletOnMark, textletHasContent, isBareLinkTextlet, isSpareLinkTextlet } from './textlet.js'
export type { AnnotationElement, AnnotationSection } from './annotation-section.js'
export type { StoreReader } from './store-reader.js'
export { TypedEmitter } from './events.js'
export { TimeIntervalTree } from './interval-tree.js'
export { TimeKeeper } from './time-keeper.js'
export type { SlotTextStyle } from './types.js'
export type * from './types.js'
export { MENTION_TYPE, REL_MENTIONS, entityColor, entityColorHex } from './mentions.js'
export { baseTextContent, patternLabel, getMarkText, getMarkRawText, markAnchorOf, getWordRangeText, getTokenText, getUttLabel, patternDocPos, patternLineNums, sortPatternsByDocPos } from './utils.js'
export type { PMNode } from './utils.js'
export { MumoContext, TokenView, AnnotationView, SlotView, PatternView, utteranceRefOf, isAnnotationReferenced } from './query.js'
export type { SequenceTreeNode, SequenceTurn } from './query.js'
export { orderTiersDepthFirst, buildTierDepths } from './tier-utils.js'
export { buildPermalink, parsePermalink, docKeyForPath } from './permalink.js'
export type { PermalinkTarget, PermalinkRefType } from './permalink.js'
