"""MumoDoc: the main entry point for reading an MMEAF file."""
from __future__ import annotations
import pympi
from ._parse import parse_mumo_data
from .views import (
    Utterance, Token, Textlet, EafAnnotation,
    Pattern, PatternSchema, Slot,
    OverlapMark, OverlapGroup,
)


class MumoDoc(pympi.Elan.Eaf):
    """
    An MMEAF file loaded as a pympi.Elan.Eaf with the mm:mumo_data block
    parsed on top.

    EAF tiers/annotations are accessible via the standard pympi API.
    Mumo-specific data is accessible via the rich query properties below.
    """

    def __init__(self, file_path: str) -> None:
        super().__init__(file_path)
        self._mmeaf_path = file_path
        self._elan       = self           # alias so views can reach pympi internals
        self._raw        = parse_mumo_data(file_path)
        #: Each plugin's own document data by plugin id (mm:plugin_data) —
        #: e.g. the document's grounding policy. Opaque: its shape is the
        #: plugin's. from_mumo adds an older archive's sidecar.
        #: The format version the file was written in (None for a plain EAF).
        self.format_version: int | None = self._raw['format_version']
        self.plugin_data: dict = dict(self._raw['plugin_data'])


        # indexes
        self._utt_by_id:      dict[str, dict] = {u['id']: u for u in self._raw['utterances']}
        self._tokens_by_utt:  dict[str, list[dict]] = {}
        self._continuations:  dict[str, list[str]] = {}  # head_id → [continuation_ids]

        for tok in self._raw['tokens']:
            self._tokens_by_utt.setdefault(tok['utt_id'], []).append(tok)

        for utt in self._raw['utterances']:
            head = utt.get('continuation_of')
            if head:
                self._continuations.setdefault(head, []).append(utt['id'])

        # EAF time index
        self._aligned_time_entries: list[tuple[int, int, str]] = []
        for tier_name, (aligned, _ref, _attrs, _ord) in self.tiers.items():
            for ann_id, (bts, ets, _val, _) in aligned.items():
                s = self.timeslots.get(bts)
                e = self.timeslots.get(ets)
                if s is not None and e is not None:
                    self._aligned_time_entries.append((s, e, ann_id))

    # -----------------------------------------------------------------------
    # Primary collections
    # -----------------------------------------------------------------------


    @classmethod
    def from_mumo(cls, mumo_path: str) -> 'MumoDoc':
        """Load a packed .mumo container: extracts project.mmeaf (and, from
        an older archive, the store-extra.json sidecar that used to hold
        ``doc.plugin_data``)."""
        import json as _json
        import tempfile
        import zipfile
        from pathlib import Path as _Path
        with zipfile.ZipFile(mumo_path) as zf:
            names = set(zf.namelist())
            if 'project.mmeaf' not in names:
                raise ValueError(f'{mumo_path}: no project.mmeaf in container')
            tmpdir = tempfile.mkdtemp(prefix='pymumo_')
            mmeaf_path = _Path(tmpdir) / 'project.mmeaf'
            mmeaf_path.write_bytes(zf.read('project.mmeaf'))
            doc = cls(str(mmeaf_path))
            if 'store-extra.json' in names:
                try:
                    extra = _json.loads(zf.read('store-extra.json'))
                    doc.plugin_data.update(extra.get('pluginData', {}) or {})
                except ValueError:
                    pass
            return doc

    @property
    def utterances(self) -> list[Utterance]:
        """All utterance blocks, sorted by order."""
        return [Utterance(u, self)
                for u in sorted(self._raw['utterances'], key=lambda u: u['order'])]

    @property
    def textlets(self) -> list[Textlet]:
        return [Textlet(tl, self) for tl in self._raw['textlets'].values()]

    @property
    def eaf_annotations(self) -> list[EafAnnotation]:
        """All EAF-tier annotations."""
        return [EafAnnotation(aid, self) for aid in self._elan.annotations]

    @property
    def patterns(self) -> list[Pattern]:
        return [Pattern(p, self) for p in self._raw['patterns'].values()]

    @property
    def pattern_schemas(self) -> list[PatternSchema]:
        return [PatternSchema(s) for s in self._raw['pattern_schemas'].values()]

    @property
    def plugins_used(self) -> dict:
        """The plugins this document has data from: ``{plugin_id: {'version':
        '1.2.0', 'types': [...]}}`` — the plugin's version when it last wrote,
        and the annotation, relation and entity types it wrote. Recorded by
        the app (packages/core/src/plugin-uses.ts); empty for documents no
        plugin has written to since this was introduced."""
        raw = self.plugin_data.get('mumo:plugins')
        if not isinstance(raw, dict):
            return {}
        return {
            plugin_id: {
                'version': use.get('version') if isinstance(use.get('version'), str) else '',
                'types': [t for t in use.get('types', []) if isinstance(t, str)],
            }
            for plugin_id, use in raw.items() if isinstance(use, dict)
        }

    def all_annotations(self, ann_type: str | None = None) -> list[dict]:
        """Every annotation in the document, whatever made it — built-in
        tools or a plugin — as ``{id, type, features, anchors, tier, time}``.
        Optionally only those of one ``ann_type``.

        This is the generic view: a plugin's own annotation types appear
        here with all their features, with no support needed in this
        package. ``tier`` and ``time`` (start, end seconds) are set for
        annotations that sit on a timeline tier, where ``type`` is the
        annotation's value (its bar label). Utterances and tokens are not
        included; see ``utterances``."""
        from . import symbolic
        out: list[dict] = []
        for ann in symbolic._symbolic_annotations(self).values():
            out.append({'id': ann['id'], 'type': ann['type'], 'features': ann['features'],
                        'anchors': ann['anchors'], 'tier': None, 'time': None})
        mumo_id_of = {eaf_id: mumo_id for mumo_id, eaf_id in self._raw['_id_map'].items()}
        transcript = set(self._raw['utt_ann_ref'].values()) | set(self._raw['tok_ann_ref'].values())
        seen = {ann['id'] for ann in out}
        for eaf_id in self._elan.annotations:
            ann_id = mumo_id_of.get(eaf_id, eaf_id)
            if eaf_id in transcript or ann_id in seen:
                continue
            view = EafAnnotation(eaf_id, self)
            extra = self._raw['ann_features'].get(ann_id, {})
            out.append({'id': ann_id, 'type': view.value, 'features': dict(extra.get('features', {})),
                        'anchors': list(extra.get('anchors', [])), 'tier': view.tier_name, 'time': view.time})
        return [ann for ann in out if ann_type is None or ann['type'] == ann_type]

    # -- first-class symbolic layer (see mumo.symbolic) ----------------------

    def entities(self) -> list[dict]:
        from . import symbolic
        return symbolic.entities(self)

    def relations(self, rel_type: str | None = None) -> list[dict]:
        from . import symbolic
        return symbolic.relations(self, rel_type)

    def interpretations(self) -> list[dict]:
        from . import symbolic
        return symbolic.interpretations(self)

    def grounding_acts(self) -> list[dict]:
        """One row per grounding act (see mumo.symbolic.grounding_acts)."""
        from . import symbolic
        return symbolic.grounding_acts(self)

    def grounding_measures(self) -> list[dict]:
        """Per-proposition introduction / common-ground / latency measures."""
        from . import symbolic
        return symbolic.grounding_measures(self)

    @property
    def grounding_policy(self) -> dict:
        from . import symbolic
        return symbolic.grounding_policy(self)

    @property
    def overlap_groups(self) -> list[OverlapGroup]:
        groups: dict[str, list] = {}
        for utt in self.utterances:
            for mark in utt.overlap_marks:
                groups.setdefault(mark.group_id, []).append((utt, mark))
        return [OverlapGroup(gid, entries) for gid, entries in groups.items()]

    def overlap_group(self, group_id: str) -> OverlapGroup | None:
        entries = []
        for utt in self.utterances:
            for mark in utt.overlap_marks:
                if mark.group_id == group_id:
                    entries.append((utt, mark))
        return OverlapGroup(group_id, entries) if entries else None

    # -----------------------------------------------------------------------
    # Lookup by ID
    # -----------------------------------------------------------------------

    def __getitem__(self, obj_id: str) -> 'Utterance | Textlet | Pattern | EafAnnotation':
        if obj_id in self._utt_by_id:
            return Utterance(self._utt_by_id[obj_id], self)
        if obj_id in self._raw['textlets']:
            return Textlet(self._raw['textlets'][obj_id], self)
        if obj_id in self._raw['patterns']:
            return Pattern(self._raw['patterns'][obj_id], self)
        if obj_id in self._elan.annotations:
            return EafAnnotation(obj_id, self)
        raise KeyError(obj_id)

    def utterance(self, uid: str) -> Utterance | None:
        rec = self._utt_by_id.get(uid)
        return Utterance(rec, self) if rec else None

    def textlet(self, tid: str) -> Textlet | None:
        rec = self._raw['textlets'].get(tid)
        return Textlet(rec, self) if rec else None

    def pattern(self, pid: str) -> Pattern | None:
        rec = self._raw['patterns'].get(pid)
        return Pattern(rec, self) if rec else None

    def pattern_schema(self, name_or_id: str) -> PatternSchema | None:
        for rec in self._raw['pattern_schemas'].values():
            if rec['id'] == name_or_id or rec['name'] == name_or_id:
                return PatternSchema(rec)
        return None

    # -----------------------------------------------------------------------
    # EAF queries
    # -----------------------------------------------------------------------

    def eaf_tier(self, tier_name: str) -> list[EafAnnotation]:
        if tier_name not in self.tiers:
            return []
        aligned, ref, _, _ = self.tiers[tier_name]
        return [EafAnnotation(aid, self) for aid in (*aligned, *ref)]

    def annotations_overlapping(self, start_s: float, end_s: float,
                                 tier: str | None = None) -> list[EafAnnotation]:
        start_ms = start_s * 1000
        end_ms   = end_s   * 1000
        result = []
        for s, e, ann_id in self._aligned_time_entries:
            if s >= end_ms or e <= start_ms:
                continue
            if tier is None or self._elan.annotations.get(ann_id) == tier:
                result.append(EafAnnotation(ann_id, self))
        return result

    def patterns_overlapping(self, start_s: float, end_s: float,
                              schema: str | None = None) -> list[Pattern]:
        result = []
        for rec in self._raw['patterns'].values():
            if schema is not None:
                ps = self._raw['pattern_schemas'].get(rec['schema_id'])
                if ps is None or ps['name'] != schema:
                    continue
            pv = Pattern(rec, self)
            for sv in pv.slots:
                t = sv.time
                if t and t[0] < end_s and t[1] > start_s:
                    result.append(pv)
                    break
        return result

    # -----------------------------------------------------------------------
    # Internal helpers (used by view objects)
    # -----------------------------------------------------------------------

    def _utt_obj(self, uid: str) -> Utterance | None:
        rec = self._utt_by_id.get(uid)
        return Utterance(rec, self) if rec else None

    def _tokens_for(self, uid: str) -> list[dict]:
        return self._tokens_by_utt.get(uid, [])

    def _continuations_of(self, head_id: str) -> list[Utterance]:
        return [Utterance(self._utt_by_id[cid], self)
                for cid in self._continuations.get(head_id, [])
                if cid in self._utt_by_id]

    def _patterns_for_utt(self, utt_id: str) -> list[Pattern]:
        result = []
        for rec in self._raw['patterns'].values():
            for slot in rec['slots']:
                ann = self._raw['annotations'].get(slot.get('annotation_id', ''))
                if ann and ann['features'].get('utteranceId') == utt_id:
                    result.append(Pattern(rec, self))
                    break
        return result

    def _patterns_for_textlet(self, textlet_id: str) -> list[Pattern]:
        result = []
        for rec in self._raw['patterns'].values():
            for slot in rec['slots']:
                if slot.get('annotation_id') == textlet_id:
                    result.append(Pattern(rec, self))
                    break
        return result

    def _resolve_eaf_time(self, ann_id: str, visited: set) -> tuple[float, float] | None:
        if ann_id in visited:
            return None
        visited.add(ann_id)
        tier_name = self._elan.annotations.get(ann_id)
        if not tier_name:
            return None
        aligned, ref, _, _ = self.tiers[tier_name]
        if ann_id in aligned:
            bts, ets, _, _ = aligned[ann_id]
            s_ms = self.timeslots.get(bts)
            e_ms = self.timeslots.get(ets)
            if s_ms is not None and e_ms is not None:
                return (s_ms / 1000.0, e_ms / 1000.0)
        if ann_id in ref:
            parent_id = ref[ann_id][0]
            if parent_id:
                return self._resolve_eaf_time(parent_id, visited)
        return None
