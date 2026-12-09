"""pymumo - Python library for reading and analysing MMEAF (mumo) files."""
from .doc import MumoDoc
from ._parse import FORMAT_VERSION, NewerFormatError
from .views import (
    Utterance, Token, Textlet, EafAnnotation,
    Pattern, PatternSchema, SlotSchema, MetricSchema,
    Slot, MetricValue,
    UtteranceAnchor, TextletAnchor, TimeAnchor,
    OverlapMark, OverlapGroup,
    # backward-compat aliases
    PatternView, FrameView, UtteranceView, TokenView, TextletView,
    SlotView, SpanAnchor,
)
from .collection import export_to_sqlite, index_document, open_collection_db, rebuild_search
from .dataframes import patterns_df, frames_df, annotations_df, grounding_acts_df, grounding_measures_df
from .symbolic import (
    INTERPRETATION_TYPE, GROUNDING_ACT_TYPE,
    REL_PERFORMED_BY, REL_SUPPORTED_BY, REL_CHALLENGED_BY, GROUNDING_POLICY_KEY,
    ratifier_status_at, common_ground_state_at,
)
from .analytics import Gap, gaps, pauses, overlaps_by_timing

__all__ = [
    'MumoDoc', 'FORMAT_VERSION', 'NewerFormatError',
    # core types
    'Utterance', 'Token', 'Textlet', 'EafAnnotation',
    'Pattern', 'PatternSchema', 'SlotSchema', 'MetricSchema',
    'Slot', 'MetricValue',
    'UtteranceAnchor', 'TextletAnchor', 'TimeAnchor',
    'OverlapMark', 'OverlapGroup',
    # backward-compat
    'PatternView', 'FrameView', 'UtteranceView', 'TokenView',
    'TextletView', 'SlotView', 'SpanAnchor',
    # utilities
    'export_to_sqlite', 'index_document', 'open_collection_db', 'rebuild_search',
    'patterns_df', 'frames_df', 'annotations_df',
    # analytics
    'Gap', 'gaps', 'pauses', 'overlaps_by_timing',
]
