"""Parse the mm:mumo_data block from an MMEAF file."""
from __future__ import annotations
import json
from xml.etree import ElementTree as ET

MM_NS = 'https://mumo.io/ns/mmeaf/1'

# The newest mm:mumo_data format this reader understands. The rule and the
# history live in packages/serialization/src/format-version.ts; keep the two
# in step (a raise there needs the matching step in _upgrade here).
FORMAT_VERSION = 1


# The sections of mm:mumo_data, as the app's writer lists them
# (tests/data/mm_sections.json). Every one is either read below or named
# here as deliberately not read; tests/test_sections.py fails when the app
# gains a section that is in neither. (Sections that plugins describe for
# their own annotations are not in that list: see register_annotation_section.)
READ_SECTIONS = frozenset({
    'id_map', 'transcript_structure', 'marks', 'textlets', 'annotations', 'ann_features',
    'entities', 'relations', 'participants', 'pattern_schemas', 'patterns',
    'bookmarks', 'plugin_data',
})
UNREAD_SECTIONS = {
    'suggestions': 'pending changes are not part of the document until accepted',
    'artifacts': 'source materials (images, PDFs); their bytes live in the .mumo archive',
    'images': 'pictures placed in the transcript; display only',
    'font_config': 'display only',
    'symbol_defs': 'transcription symbol palette; editing aid',
    'pitch_config': 'how pitch tracks were computed; the tracks are in the archive',
    'tier_extensions': 'which tier follows a video track or holds the utterances; pympi reads the tiers themselves',
    'vocab_meta': 'per-entry extras such as abbreviation glyphs; pympi reads the vocabularies themselves',
}


class NewerFormatError(ValueError):
    """The file was written by a newer mumo than this pymumo."""

    def __init__(self, file_version: int, supported: int = FORMAT_VERSION):
        super().__init__(
            f'This file was saved by a newer version of mumo (format {file_version}; '
            f'this pymumo reads up to {supported}). Update pymumo to open it.')
        self.file_version = file_version
        self.supported = supported
_MM   = f'{{{MM_NS}}}'


def _q(local: str) -> str:
    return f'{_MM}{local}'


def _ms_to_sec(val: str | None) -> float | None:
    if val is None:
        return None
    try:
        return int(val) / 1000.0
    except (ValueError, TypeError):
        return None


def parse_mumo_data(file_path: str) -> dict:
    tree = ET.parse(file_path)
    root = tree.getroot()

    mm_el = root.find(_q('mumo_data'))
    if mm_el is None:
        return _empty()

    result = _empty()
    result['format_version'] = _upgrade(mm_el)
    _parse_id_map(mm_el, result)
    _parse_transcript_structure(mm_el, result)
    _populate_ann_refs(result)
    _parse_marks(mm_el, result)
    _parse_textlets(mm_el, result)
    _parse_annotations(mm_el, result)
    _parse_ann_features(mm_el, result)
    _parse_annotation_sections(mm_el, result)
    _parse_entities(mm_el, result)
    _parse_relations(mm_el, result)
    _parse_participants(mm_el, result)
    _parse_pattern_schemas(mm_el, result)
    _parse_patterns(mm_el, result)
    _parse_bookmarks(mm_el, result)
    _parse_plugin_data(mm_el, result)
    return result


def _feature_value(f_el: ET.Element):
    """Decode one mm:feature respecting @value_type (the emitter writes
    'number' / 'boolean' / 'json'; plain strings carry no value_type)."""
    raw = f_el.text or ''
    vtype = f_el.get('value_type')
    if vtype == 'number':
        try:
            num = float(raw)
            return int(num) if num.is_integer() else num
        except ValueError:
            return raw
    if vtype == 'boolean':
        return raw == 'true'
    if vtype == 'json':
        try:
            return json.loads(raw)
        except ValueError:
            return raw
    return raw


def _features_of(el: ET.Element) -> dict:
    return {f.get('name', ''): _feature_value(f) for f in el.findall(_q('feature'))}


def _anchors_of(el: ET.Element) -> list[dict]:
    """mm:anchor children (non-mark anchors: utterance/token/time/...)."""
    anchors = []
    for a_el in el.findall(_q('anchor')):
        anchor = {'type': a_el.get('type', '')}
        for attr, key in (('utt_id', 'utt_id'), ('token_id', 'token_id'), ('mark_id', 'mark_id'),
                          ('artifact_id', 'artifact_id'), ('block_id', 'block_id'),
                          ('from_word_id', 'from_word_id'), ('to_word_id', 'to_word_id')):
            v = a_el.get(attr)
            if v is not None:
                anchor[key] = v
        for attr in ('start_ms', 'end_ms'):
            v = a_el.get(attr)
            if v is not None:
                anchor[attr] = int(v)
        anchors.append(anchor)
    return anchors


def _upgrade(mm_el: ET.Element) -> int:
    """Bring mm:mumo_data up to FORMAT_VERSION in place; returns the version
    the file was written in. Raises NewerFormatError for a newer file."""
    try:
        version = max(1, int(mm_el.get('format_version', '1')))
    except ValueError:
        version = 1
    if version > FORMAT_VERSION:
        raise NewerFormatError(version)
    return version


def _empty() -> dict:
    return {
        'format_version': None,  # None = a plain EAF, no mumo data
        'utterances': [], 'tokens': [], 'token_times': {},
        'utt_ann_ref': {}, 'tok_ann_ref': {},
        'overlap_marks': {},  # block_id → list[{group_id, kind, char_offset}]
        'marks': {}, 'textlets': {}, 'annotations': {},
        'entities': {}, 'relations': {}, 'participants': {},
        'pattern_schemas': {}, 'patterns': {},
        'bookmarks': [], 'has_visualizations': False,
        'plugin_data': {}, 'ann_features': {},
        '_id_map': {},
    }


# -- id_map ------------------------------------------------------------------

def _parse_id_map(mm_el: ET.Element, result: dict) -> None:
    """Build mumo-id → EAF-annotation-id reverse map from mm:id_map."""
    id_map_el = mm_el.find(_q('id_map'))
    if id_map_el is None:
        return
    # result['_id_map'] is populated here and consumed when filling utt_ann_ref /
    # tok_ann_ref after transcript_structure is parsed.
    for entry in id_map_el.findall(_q('id')):
        mumo_id = entry.get('id', '')
        eaf_id  = entry.get('eaf', '')
        if mumo_id and eaf_id:
            result['_id_map'][mumo_id] = eaf_id


# -- transcript_structure -----------------------------------------------------

def _populate_ann_refs(result: dict) -> None:
    """Cross-reference id_map entries against parsed utterance/token IDs."""
    id_map = result['_id_map']
    utt_ids = {u['id'] for u in result['utterances']}
    tok_ids = {t['id'] for t in result['tokens']}
    for mumo_id, eaf_id in id_map.items():
        if mumo_id in utt_ids:
            result['utt_ann_ref'][mumo_id] = eaf_id
        elif mumo_id in tok_ids:
            result['tok_ann_ref'][mumo_id] = eaf_id


def _parse_transcript_structure(mm_el: ET.Element, result: dict) -> None:
    ts_el = mm_el.find(_q('transcript_structure'))
    if ts_el is None:
        return
    result['has_visualizations'] = ts_el.find(_q('visualization')) is not None
    for order, utt_el in enumerate(ts_el.findall(_q('utt'))):
        _parse_utt(utt_el, order, result)


def _parse_utt(utt_el: ET.Element, default_order: int, result: dict) -> None:
    block_id        = utt_el.get('block_id', '')
    participant     = utt_el.get('participant', '')
    start_ms        = utt_el.get('start_ms')
    end_ms          = utt_el.get('end_ms')
    order           = int(utt_el.get('order', str(default_order)))
    ann_ref         = utt_el.get('annotation_ref')
    continuation_of = utt_el.get('continuation_of')

    result['utterances'].append({
        'id':              block_id,
        'participant':     participant,
        'start_ms':        int(start_ms) if start_ms is not None else None,
        'end_ms':          int(end_ms)   if end_ms   is not None else None,
        'order':           order,
        'continuation_of': continuation_of,
        'tier':            utt_el.get('tier', ''),
        # an untimed utterance has no EAF annotation: its text is kept here
        'text':            utt_el.get('text'),
    })
    if ann_ref:
        result['utt_ann_ref'][block_id] = ann_ref

    for mark_el in utt_el.findall(_q('inline_mark')):
        if mark_el.get('type') == 'overlap_bracket':
            result['overlap_marks'].setdefault(block_id, []).append({
                'group_id':    mark_el.get('group_id', ''),
                'kind':        mark_el.get('kind', ''),
                'char_offset': int(mark_el.get('char_offset', '0')),
            })

    offset = 0
    for tok_el in utt_el.findall(_q('t')):
        kind    = tok_el.get('type', 'word')
        tok_id  = tok_el.get('id', '')
        text    = tok_el.text or ''
        t_s     = tok_el.get('start_ms')
        t_e     = tok_el.get('end_ms')
        tok_ref = tok_el.get('annotation_ref')

        result['tokens'].append({
            'id': tok_id, 'utt_id': block_id, 'kind': kind, 'text': text,
            'start_offset': offset, 'end_offset': offset + len(text),
        })
        if t_s is not None or t_e is not None:
            result['token_times'][tok_id] = (_ms_to_sec(t_s), _ms_to_sec(t_e))
        if tok_ref:
            result['tok_ann_ref'][tok_id] = tok_ref

        offset += len(text)


# -- marks --------------------------------------------------------------------

def _parse_marks(mm_el: ET.Element, result: dict) -> None:
    marks_el = mm_el.find(_q('marks'))
    if marks_el is None:
        return
    for m_el in marks_el.findall(_q('mark')):
        mid = m_el.get('id', '')
        result['marks'][mid] = {
            'id':       mid,
            'block_id': m_el.get('block_id', ''),
            'start':    int(m_el.get('start', '0')),
            'end':      int(m_el.get('end',   '0')),
        }


# -- textlets -----------------------------------------------------------------

def _parse_textlets(mm_el: ET.Element, result: dict) -> None:
    textlets_el = mm_el.find(_q('textlets'))
    if textlets_el is None:
        return
    for t_el in textlets_el.findall(_q('textlet')):
        tid = t_el.get('id', '')
        result['textlets'][tid] = {
            'id':       tid,
            'mark_id':  t_el.get('mark_id', ''),
            'type':     t_el.get('type', ''),
            'features': _features_of(t_el),
            'anchors':  _anchors_of(t_el),
        }


# -- annotations --------------------------------------------------------------

def _parse_annotations(mm_el: ET.Element, result: dict) -> None:
    anns_el = mm_el.find(_q('annotations'))
    if anns_el is None:
        return
    for a_el in anns_el.findall(_q('annotation')):
        aid = a_el.get('id', '')
        features = _features_of(a_el)
        # A tier annotation EAF could not hold (a gloss on an utterance with
        # no times yet) names its tier here instead.
        if a_el.get('tier'):
            features['tierId'] = a_el.get('tier')
        result['annotations'][aid] = {
            'id':       aid,
            'type':     a_el.get('type', ''),
            'features': features,
            'anchors':  _anchors_of(a_el),
        }


def _parse_ann_features(mm_el: ET.Element, result: dict) -> None:
    """mm:ann_features: the extra features (and artifact anchors) of
    annotations that live on EAF tiers, keyed by mumo annotation id. EAF
    itself holds only their tier, time and value."""
    container = mm_el.find(_q('ann_features'))
    if container is None:
        return
    for el in container.findall(_q('ann_feature')):
        ann_id = el.get('ann_id')
        if ann_id:
            result['ann_features'][ann_id] = {'features': _features_of(el), 'anchors': _anchors_of(el)}


# -- annotation sections ------------------------------------------------------
#
# Annotation types that have elements of their own in the file instead of the
# generic mm:annotation / mm:feature form. The app is told about them by its
# plugins (AnnotationSection in packages/core/src/annotation-section.ts);
# here whoever reads those annotations registers the same description
# (symbolic.py does, for mm:logic). A section nobody registered is not read.

_ANNOTATION_SECTIONS: list[dict] = []


def register_annotation_section(section: dict) -> None:
    """Describe a section: ``{'name': 'logic', 'elements': [{'type', 'group',
    'tag', 'attributes', 'text', 'json', 'refs'}, …]}``. Each of the last
    four maps a feature name to the attribute / child element it is written
    under, as in the app."""
    if not any(known['name'] == section['name'] for known in _ANNOTATION_SECTIONS):
        _ANNOTATION_SECTIONS.append(section)


def _parse_annotation_sections(mm_el: ET.Element, result: dict) -> None:
    """Decode every registered section into ordinary annotation records (a
    type and a feature dict), filed under 'textlets' when mark-anchored and
    'annotations' otherwise — so every reader downstream is unaware of which
    shape the file used."""
    for section in _ANNOTATION_SECTIONS:
        section_el = mm_el.find(_q(section['name']))
        if section_el is None:
            continue
        for element in section['elements']:
            for el in section_el.findall(f"{_q(element['group'])}/{_q(element['tag'])}"):
                features = {}
                for feature, attr in element.get('attributes', {}).items():
                    value = el.get(attr)
                    if value is not None:
                        features[feature] = value
                for feature, child in element.get('refs', {}).items():
                    refs = [e.get('ref') for e in el.findall(_q(child)) if e.get('ref') is not None]
                    if refs:
                        features[feature] = refs
                for feature, child in element.get('text', {}).items():
                    child_el = el.find(_q(child))
                    if child_el is not None:
                        features[feature] = child_el.text or ''
                for feature, child in element.get('json', {}).items():
                    child_el = el.find(_q(child))
                    if child_el is not None:
                        try:
                            features[feature] = json.loads(child_el.text or '')
                        except ValueError:
                            pass
                features.update(_features_of(el))  # open fields win, as in the app
                anchors = _anchors_of(el)
                rec = {'id': el.get('id', ''), 'type': element['type'], 'features': features}
                mark = next((a for a in anchors if a.get('type') == 'mark'), None)
                if mark is not None:
                    rec['mark_id'] = mark.get('mark_id', '')
                    rec['anchors'] = [a for a in anchors if a is not mark]
                    result['textlets'][rec['id']] = rec
                else:
                    rec['anchors'] = anchors
                    result['annotations'][rec['id']] = rec


# -- entities / relations / participants (first-class symbolic data) ----------

def _parse_entities(mm_el: ET.Element, result: dict) -> None:
    ents_el = mm_el.find(_q('entities'))
    if ents_el is None:
        return
    for e_el in ents_el.findall(_q('entity')):
        eid = e_el.get('id', '')
        result['entities'][eid] = {
            'id':    eid,
            'type':  e_el.get('type', ''),
            'name':  e_el.get('name', ''),
            'props': _features_of(e_el),
        }


def _parse_relations(mm_el: ET.Element, result: dict) -> None:
    rels_el = mm_el.find(_q('relations'))
    if rels_el is None:
        return
    for r_el in rels_el.findall(_q('relation')):
        rid = r_el.get('id', '')
        result['relations'][rid] = {
            'id':     rid,
            'type':   r_el.get('type', ''),
            'source': r_el.get('source', ''),
            'target': r_el.get('target', ''),
        }


def _parse_participants(mm_el: ET.Element, result: dict) -> None:
    parts_el = mm_el.find(_q('participants'))
    if parts_el is None:
        return
    for p_el in parts_el.findall(_q('participant')):
        pid = p_el.get('id', '')
        attrs = {a.get('name', ''): a.text or '' for a in p_el.findall(_q('attr'))}
        result['participants'][pid] = {
            'id':    pid,
            'label': p_el.get('label', ''),
            'attrs': attrs,
        }


# -- pattern_schemas ----------------------------------------------------------

def _parse_pattern_schemas(mm_el: ET.Element, result: dict) -> None:
    schemas_el = mm_el.find(_q('pattern_schemas'))
    if schemas_el is None:
        return
    for s_el in schemas_el.findall(_q('pattern_schema')):
        sid   = s_el.get('id', '')
        slots = []
        for slot_el in s_el.findall(_q('slot')):
            metrics = []
            for m_el in slot_el.findall(_q('metric')):
                metrics.append({
                    'id':            m_el.get('id', ''),
                    'name':          m_el.get('name', ''),
                    'type':          m_el.get('type', 'text'),
                    'vocabulary_id': m_el.get('vocabulary_id'),
                })
            slots.append({
                'id':          slot_el.get('id', ''),
                'name':        slot_el.get('name', ''),
                'label':       slot_el.get('label'),
                'anchor_kind': slot_el.get('anchor_kind', 'textlet'),
                'required':    slot_el.get('required') == 'true',
                'variadic':    slot_el.get('variadic') == 'true',
                'metrics':     metrics,
            })
        color_str = s_el.get('color')
        result['pattern_schemas'][sid] = {
            'id':          sid,
            'name':        s_el.get('name', ''),
            'description': s_el.get('description'),
            'color':       int(color_str) if color_str else None,
            'hotkey':      s_el.get('hotkey'),
            'slots':       slots,
        }


# -- patterns -----------------------------------------------------------------

def _parse_patterns(mm_el: ET.Element, result: dict) -> None:
    patterns_el = mm_el.find(_q('patterns'))
    if patterns_el is None:
        return
    for p_el in patterns_el.findall(_q('pattern')):
        pid   = p_el.get('id', '')
        slots = []
        for si_el in p_el.findall(_q('slot_instance')):
            metrics = []
            for mv_el in si_el.findall(_q('metric_value')):
                metrics.append({
                    'schema_id': mv_el.get('schema_id', ''),
                    'value':     mv_el.get('value'),
                })
            slots.append({
                'id':             si_el.get('id', ''),
                'schema_slot_id': si_el.get('schema_slot_id', ''),
                'annotation_id':  si_el.get('annotation_id', ''),
                'metrics':        metrics,
            })
        result['patterns'][pid] = {
            'id':        pid,
            'schema_id': p_el.get('schema_id', ''),
            'note':      p_el.get('note'),
            'slots':     slots,
        }


# -- bookmarks ----------------------------------------------------------------

def _parse_bookmarks(mm_el: ET.Element, result: dict) -> None:
    bms_el = mm_el.find(_q('bookmarks'))
    if bms_el is None:
        return
    for b_el in bms_el.findall(_q('bookmark')):
        created = b_el.get('created_at')
        result['bookmarks'].append({
            'id':         b_el.get('id', ''),
            'label':      b_el.get('label', ''),
            'start_s':    int(b_el.get('start_ms', '0')) / 1000.0,
            'end_s':      int(b_el.get('end_ms', '0')) / 1000.0,
            'created_at': int(created) if created is not None else None,
            'note':       b_el.get('note'),
            'code':       b_el.get('code'),
        })


def _parse_plugin_data(mm_el: ET.Element, result: dict) -> None:
    """mm:plugin_data: each plugin's own document data, one JSON blob per
    plugin id. Opaque here — only the plugin knows its shape."""
    container = mm_el.find(_q('plugin_data'))
    if container is None:
        return
    for el in container.findall(_q('plugin')):
        plugin_id = el.get('id')
        if not plugin_id:
            continue
        try:
            result['plugin_data'][plugin_id] = json.loads(el.text or '')
        except ValueError:
            pass

