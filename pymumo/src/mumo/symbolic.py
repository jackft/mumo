"""The first-class symbolic/common-ground layer, for posthoc analysis.

Vocabulary mirrors the authoritative constants of the app's Logic plugin,
``plugins/plugin-logic/src/vocabulary.ts`` (mumo repo). Two kinds of record matter:

* a **proposition** — an interpretation cell (``interpretations``);
* a **grounding act** — a participant, at a moment, evidently HOLDS or
  DISPUTES a proposition (``grounding_acts``). This is the one stored shape
  for common-ground evidence, and the table is already tidy: one row per act.

Everything else is derived from the acts' order and anchors, by reference
ports of the app's rules (``ratifier_status_at``, ``common_ground_state_at``,
``grounding_measures``) so published numbers match what the app displayed.
Other lenses (dyadic, subgroup) are a groupby over the same rows.
"""
from __future__ import annotations
from typing import TYPE_CHECKING, Iterable

from ._parse import register_annotation_section

if TYPE_CHECKING:
    from .doc import MumoDoc

# --- vocabulary (keep in sync with plugins/plugin-logic/src/vocabulary.ts) --
INTERPRETATION_TYPE = 'interpretation'
GROUNDING_ACT_TYPE = 'grounding-act'
REL_REALIZES = 'realizes'
REL_PERFORMED_BY = 'performed-by'      # who performed an ACTION annotation
REL_SUPPORTED_BY = 'supported-by'      # analyst's evidence for a proposition
REL_CHALLENGED_BY = 'challenged-by'    # analyst's evidence against it
FEATURE_TERM = 'term'
FEATURE_SOURCE = 'source'
FEATURE_NAME = 'name'
FEATURE_LABEL = 'label'
FEATURE_EPISTEMIC_STATUS = 'epistemicStatus'
# A grounding act is ONE self-contained annotation; these are its fields.
FEATURE_TARGET = 'target'            # the proposition it is about
FEATURE_PARTICIPANT = 'participant'  # who
FEATURE_ACT = 'act'                  # introduce | acknowledge | trouble | reject
FEATURE_STANCE = 'stance'            # older files: 'holds' | 'disputes' (read only)
FEATURE_EVIDENCE = 'evidence'        # action annotation ids: what was DONE
FEATURE_SAID = 'said'                # what it was SAID at: a textlet, or an utterance / token record
FEATURE_REPLACES = 'replaces'        # replacement repair: proposition dropped
GROUNDING_POLICY_KEY = 'mumo:groundingPolicy'

# How propositions and acts are written in the file: the mm:logic section
# (keep in sync with plugins/plugin-logic/src/file-section.ts).
register_annotation_section({
    'name': 'logic',
    'elements': [
        {
            'type': INTERPRETATION_TYPE, 'group': 'propositions', 'tag': 'proposition',
            'attributes': {FEATURE_NAME: 'name', FEATURE_LABEL: 'label', FEATURE_EPISTEMIC_STATUS: 'status'},
            'text': {FEATURE_SOURCE: 'source'},
            'json': {FEATURE_TERM: 'term'},
        },
        {
            'type': GROUNDING_ACT_TYPE, 'group': 'acts', 'tag': 'act',
            'attributes': {FEATURE_TARGET: 'target', FEATURE_PARTICIPANT: 'participant', FEATURE_ACT: 'type',
                           FEATURE_STANCE: 'stance', FEATURE_REPLACES: 'replaces', FEATURE_SAID: 'said'},
            'refs': {FEATURE_EVIDENCE: 'evidence'},
        },
    ],
})

STANCES = ('holds', 'disputes', 'trouble')
ACT_KINDS = ('introduce', 'acknowledge', 'trouble', 'reject')


def _act_kind(features: dict) -> str | None:
    """The stored act kind; None = an older, unkinded positive act (its
    kind is then introduce/acknowledge by order). Port of core's
    groundingActFields."""
    kind = features.get(FEATURE_ACT)
    if kind in ACT_KINDS:
        return kind
    return 'reject' if features.get(FEATURE_STANCE) == 'disputes' else None


def _stance_of(kind: str | None) -> str:
    return 'disputes' if kind == 'reject' else 'trouble' if kind == 'trouble' else 'holds'


def _introducing(acts: list[dict], attributed) -> list[dict]:
    """Port of introducingActs: the explicit, attributed 'introduce' acts
    (the earliest timed ones, or all of them when none is timed), else the
    earliest timed positive acts."""
    def earliest(candidates):
        timed = [a for a in candidates if a['at_s'] is not None]
        if not timed:
            return []
        first = min(a['at_s'] for a in timed)
        return [a for a in timed if a['at_s'] == first]
    explicit = [a for a in acts if a.get('_stored') == 'introduce' and attributed(a)]
    if explicit:
        return earliest(explicit) or explicit
    return earliest([a for a in acts if a['stance'] == 'holds' and attributed(a)])


# --- low-level accessors ------------------------------------------------------

def _symbolic_annotations(doc: 'MumoDoc') -> dict[str, dict]:
    """All store annotations by id: mm:textlets (mark-anchored) merged with
    mm:annotations (anchorless / time-anchored)."""
    out: dict[str, dict] = {}
    for tid, tl in doc._raw['textlets'].items():
        out[tid] = {'id': tid, 'type': tl['type'], 'features': tl['features'],
                    'mark_id': tl['mark_id'] or None, 'anchors': tl.get('anchors', [])}
    for aid, ann in doc._raw['annotations'].items():
        out[aid] = {'id': aid, 'type': ann['type'], 'features': ann['features'],
                    'mark_id': None, 'anchors': ann.get('anchors', [])}
    return out


def relations(doc: 'MumoDoc', rel_type: str | None = None) -> list[dict]:
    """Relations as {id, type, source, target}; optionally filtered by type."""
    rels = list(doc._raw['relations'].values())
    return [r for r in rels if rel_type is None or r['type'] == rel_type]


def entities(doc: 'MumoDoc') -> list[dict]:
    return list(doc._raw['entities'].values())


def participants(doc: 'MumoDoc') -> list[dict]:
    return list(doc._raw['participants'].values())


def _anchor_context(doc: 'MumoDoc', ann: dict) -> dict:
    """Resolve an annotation's transcript context: {utt_id, participant,
    start_s} via its mark (mark→block→utterance) or an utterance/time anchor."""
    utt = None
    start_s = None
    if ann.get('mark_id'):
        mark = doc._raw['marks'].get(ann['mark_id'])
        if mark:
            utt = doc._utt_by_id.get(mark['block_id'])
    for anchor in ann.get('anchors', []):
        if anchor.get('type') == 'utterance' and utt is None:
            utt = doc._utt_by_id.get(anchor.get('utt_id', ''))
        if anchor.get('type') == 'time' and start_s is None:
            start_s = anchor.get('start_ms', 0) / 1000.0
    if utt is None and ann.get('type') in ('utterance', 'token'):
        # An utterance / token record names its utterance in a feature too.
        utt = doc._utt_by_id.get(ann.get('features', {}).get('utteranceId') or '')
    if utt is None and start_s is not None:
        # Time-anchored act: resolve to the CONTAINING utterance — the same
        # walk the app's annAnchoringByAnnId does for time anchors.
        ms = start_s * 1000.0
        for candidate in doc._raw['utterances']:
            s_ms, e_ms = candidate.get('start_ms'), candidate.get('end_ms')
            if s_ms is not None and e_ms is not None and s_ms <= ms <= e_ms:
                utt = candidate
                break
    if utt is not None and start_s is None and utt.get('start_ms') is not None:
        start_s = utt['start_ms'] / 1000.0
    return {
        'utt_id': utt['id'] if utt else None,
        'participant': utt['participant'] if utt else None,
        'start_s': start_s,
    }


def _propositions(doc: 'MumoDoc') -> list[dict]:
    """Propositions as stored, without transcript context."""
    out = []
    for ann in _symbolic_annotations(doc).values():
        if ann['type'] != INTERPRETATION_TYPE:
            continue
        f = ann['features']
        out.append({
            'id': ann['id'],
            'source': f.get(FEATURE_SOURCE, ''),
            'name': f.get(FEATURE_NAME) or None,
            'label': f.get(FEATURE_LABEL) or None,
            'epistemic_status': f.get(FEATURE_EPISTEMIC_STATUS, 'unspecified'),
            'term': f.get(FEATURE_TERM),
        })
    return out


def interpretations(doc: 'MumoDoc') -> list[dict]:
    """Propositions: {id, source, name, label, epistemic_status, term,
    utt_id, participant, start_s}.

    A proposition has no anchor of its own: ``utt_id`` / ``participant`` /
    ``start_s`` are those of its FIRST grounding act — its earliest timed
    introduction, else earliest timed positive act, else earliest timed act
    of any kind — exactly as the app places it. With no timed act they are None.
    ``participant`` is that act's participant label."""
    label_by_id = {p['id']: p['label'] for p in participants(doc)}
    first: dict[str, dict] = {}
    for act in _grounding_acts(doc):
        if act['at_s'] is None or act['replaced_by'] is not None:
            continue
        rank = 0 if act['act'] == 'introduce' and act['_explicit'] else 1 if act['stance'] == 'holds' else 2
        key = (rank, act['at_s'], act['act_id'])
        current = first.get(act['cell_id'])
        if current is None or key < current['_key']:
            first[act['cell_id']] = {**act, '_key': key}
    out = []
    for cell in _propositions(doc):
        act = first.get(cell['id'])
        out.append({
            **cell,
            'utt_id': act['utt_id'] if act else None,
            'participant': label_by_id.get(act['participant_id']) if act else None,
            'start_s': act['at_s'] if act else None,
        })
    out.sort(key=lambda c: (c['start_s'] is None, c['start_s'] or 0.0, c['id']))
    return out


def _eaf_time_of(doc: 'MumoDoc', mumo_ann_id: str) -> float | None:
    """Time of a NATIVE EAF tier annotation cited by its mumo id (actions
    like button presses), via mm:id_map → the EAF time graph."""
    eaf_id = doc._raw['_id_map'].get(mumo_ann_id)
    if not eaf_id:
        return None
    resolved = doc._resolve_eaf_time(eaf_id, set())
    return resolved[0] if resolved else None


# --- grounding acts ------------------------------------------------------------

def _grounding_acts(doc: 'MumoDoc') -> list[dict]:
    """The tidy evidence table — one row per grounding act:

    ``act_id, cell_id, participant_id, act`` are stored (``act``: introduce |
    acknowledge | trouble | reject — for an older unkinded act,
    introduce/acknowledge by order); ``stance`` ('holds' | 'disputes' |
    'trouble'), ``at_s`` (the act's own anchor, else its earliest cited
    action), ``mode`` ('said' | 'done' | 'untimed') and ``phase`` ('presents'
    | 'accepts' | 'disputes' | 'trouble') are derived exactly as the app
    derives them: whoever's explicit introduce act (else earliest timed
    positive act) comes first introduced the proposition; everyone else's
    positive act is an acceptance. ``computed``
    is derived too: True on the presenting acts of a proposition whose
    epistemic status is 'inferred' (it was worked out).

    Replacement repairs: an act with a ``replaces`` field has
    ``replaces`` = the proposition it drops, and ALSO appears as a second,
    derived row on that proposition (same ``act_id``, stance 'disputes',
    ``replaced_by`` = the proposition that superseded it)."""
    anns = _symbolic_annotations(doc)
    cells = _propositions(doc)
    cell_ids = {c['id'] for c in cells}
    status_by_cell = {c['id']: c['epistemic_status'] for c in cells}
    participant_ids = {p['id'] for p in participants(doc)}

    def _id(value) -> str | None:
        return value if isinstance(value, str) and value else None

    rows: list[dict] = []
    for ann in anns.values():
        if ann['type'] != GROUNDING_ACT_TYPE:
            continue
        f = ann['features']
        target = _id(f.get(FEATURE_TARGET))
        if target not in cell_ids:
            continue  # dangling: its proposition is gone
        # An act is where what it was said at is (the textlet over the words,
        # or an utterance / token record), as in the app's annAnchoringByAnnId.
        said = anns.get(_id(f.get(FEATURE_SAID)) or '')
        ctx = _anchor_context(doc, said if said is not None else ann)
        raw_evidence = f.get(FEATURE_EVIDENCE)
        # ids that no longer resolve are ignored, as in the app
        cited = sorted({e for e in raw_evidence if isinstance(e, str)
                        and (e in anns or e in doc._raw['_id_map'])}) \
            if isinstance(raw_evidence, list) else []
        cited_times = []
        for action_id in cited:
            t = _eaf_time_of(doc, action_id)
            if t is None and action_id in anns:
                t = _anchor_context(doc, anns[action_id])['start_s']
            if t is not None:
                cited_times.append(t)
        at_s = ctx['start_s'] if ctx['start_s'] is not None else (min(cited_times) if cited_times else None)
        kind = _act_kind(f)
        stance = _stance_of(kind)
        participant_id = _id(f.get(FEATURE_PARTICIPANT))
        replaces = _id(f.get(FEATURE_REPLACES))
        if replaces == target or replaces not in cell_ids or stance != 'holds':
            replaces = None
        row = {
            'act_id': ann['id'],
            'cell_id': target,
            # an act by a participant who no longer exists counts for no one
            'participant_id': participant_id if participant_id in participant_ids else None,
            'act': kind or 'acknowledge',
            'stance': stance,
            'computed': False,
            # said in an utterance without times is still said (at no known moment)
            'mode': 'done' if cited else ('said' if ctx['start_s'] is not None or ctx['utt_id'] else 'untimed'),
            'phase': {'disputes': 'disputes', 'trouble': 'trouble'}.get(stance, 'presents'),
            '_stored': kind,
            'at_s': at_s,
            'utt_id': ctx['utt_id'],
            'evidence': cited,
            'replaces': replaces,
            'replaced_by': None,
        }
        rows.append(row)
        if replaces is not None:
            rows.append({**row, 'cell_id': replaces, 'act': 'reject', '_stored': None, 'stance': 'disputes',
                         'phase': 'disputes', 'computed': False, 'replaces': None, 'replaced_by': target})

    rows.sort(key=lambda a: (a['cell_id'], a['at_s'] is not None, a['at_s'] or 0.0, a['act_id']))
    by_cell: dict[str, list[dict]] = {}
    for row in rows:
        by_cell.setdefault(row['cell_id'], []).append(row)
    for acts in by_cell.values():
        _classify(acts, status_by_cell.get(acts[0]['cell_id']) == 'inferred')
    for a in rows:
        a['_explicit'] = a.pop('_stored') is not None
    return rows


def _classify(acts: list[dict], derived: bool) -> None:
    """Port of classifyGroundingActs (plugins/plugin-logic/src/grounding.ts):
    what each act of ONE proposition is — sets ``act``, ``phase`` and
    ``computed`` in place. ``_stored`` is the stored kind (None = unkinded)."""
    introducers = {a['participant_id'] for a in _introducing(acts, lambda a: bool(a['participant_id']))}
    for a in acts:
        if a['stance'] != 'holds':
            continue
        introducer = not introducers or a['participant_id'] in introducers
        # an explicit acknowledgement is one whoever makes it
        if not introducer or a['_stored'] == 'acknowledge':
            a['phase'] = 'accepts'
        elif derived and a['participant_id']:
            a['computed'] = True
        if a['_stored'] is None and a['replaced_by'] is None:
            a['act'] = 'introduce' if introducer else 'acknowledge'


def grounding_acts(doc: 'MumoDoc') -> list[dict]:
    """The tidy evidence table — one row per grounding act (see
    _grounding_acts for the columns)."""
    return [{k: v for k, v in act.items() if k != '_explicit'} for act in _grounding_acts(doc)]


def ratifier_status_at(acts: Iterable[dict], at_s: float | None = None) -> str | None:
    """ONE participant's status toward ONE proposition given their acts up to
    ``at_s`` (None = end state). Reference port of the app's rule
    (ratifierStatusAt): their LATEST act decides; at the same instant a
    rejection outranks trouble, which outranks holding it. Untimed acts
    count as "before everything". Returns 'known', 'challenged', 'trouble',
    or None (no act yet)."""
    rank = {'holds': 0, 'trouble': 1, 'disputes': 2}
    latest = None
    for act in acts:
        if act['at_s'] is not None and at_s is not None and act['at_s'] > at_s:
            continue
        t = act['at_s'] if act['at_s'] is not None else float('-inf')
        if latest is None:
            latest = (t, act['stance'])
            continue
        if t > latest[0] or (t == latest[0] and rank[act['stance']] >= rank[latest[1]]):
            latest = (t, act['stance'])
    if latest is None:
        return None
    return {'disputes': 'challenged', 'trouble': 'trouble'}.get(latest[1], 'known')


def common_ground_state_at(cell_acts: Iterable[dict], quorum: int, at_s: float | None = None) -> str:
    """The proposition's state at a moment — 'none' | 'partial' | 'cg' |
    'trouble' | 'contested' | 'dropped' — from ALL its acts (port of
    commonGroundStateAt)."""
    by_participant: dict[str, list[dict]] = {}
    for act in cell_acts:
        if act['participant_id']:
            by_participant.setdefault(act['participant_id'], []).append(act)
    known = 0
    disputed = trouble = False
    for own in by_participant.values():
        status = ratifier_status_at(own, at_s)
        if status == 'known':
            known += 1
        elif status == 'challenged':
            disputed = True
        elif status == 'trouble':
            trouble = True
    if disputed:
        # disagreement needs someone still holding it; otherwise it was abandoned
        return 'contested' if known > 0 else 'dropped'
    if trouble:
        return 'trouble'
    if known >= quorum:
        return 'cg'
    return 'partial' if known > 0 else 'none'


def resolved_quorum(doc: 'MumoDoc') -> int:
    """The policy's quorum as a number ('all' = every participant, min 2)."""
    quorum = grounding_policy(doc)['quorum']
    return max(2, len(participants(doc))) if quorum == 'all' else quorum


def grounding_measures(doc: 'MumoDoc') -> list[dict]:
    """One row per proposition with at least one act — the measures the app's
    Common ground tab shows (port of groundingMeasures):

    ``introduced_by`` (labels), ``introduced_at``, ``grounded_at`` (first
    moment the policy's quorum held with no standing dispute), ``latency_s``,
    ``uptake_mode`` (how the act completing the quorum was made),
    ``disputed_at`` / ``repaired_at`` (participants disagreed / agreed
    again), ``dropped_at`` (nobody holds it any more), ``replaced_by`` /
    ``replaced_at`` (replacement repair), ``state`` and ``in_common_ground``
    (end state)."""
    quorum = resolved_quorum(doc)
    label_by_id = {p['id']: p['label'] for p in participants(doc)}
    cells = {c['id']: c for c in interpretations(doc)}
    by_cell: dict[str, list[dict]] = {}
    for act in _grounding_acts(doc):
        by_cell.setdefault(act['cell_id'], []).append(act)
    out = []
    for cell_id, acts in by_cell.items():
        timed = sorted((a for a in acts if a['at_s'] is not None), key=lambda a: (a['at_s'], a['act_id']))
        # as in the app, the measures read the CLASSIFIED kinds
        introducing = _introducing([{**a, '_stored': a['act'] if a['act'] == 'introduce' else None}
                                    for a in acts], lambda a: bool(a['participant_id']))
        introduced_at = introducing[0]['at_s'] if introducing else None
        introduced_by = sorted({label_by_id.get(a['participant_id'], a['participant_id']) for a in introducing})
        grounded_at = disputed_at = repaired_at = dropped_at = None
        for t in sorted({a['at_s'] for a in timed}):
            state = common_ground_state_at(acts, quorum, t)
            if state == 'cg' and grounded_at is None:
                grounded_at = t
            if state == 'contested' and disputed_at is None:
                disputed_at = t
            if state in ('cg', 'partial') and disputed_at is not None and repaired_at is None:
                repaired_at = t
            if state == 'dropped' and dropped_at is None:
                dropped_at = t
        # trouble is per participant: someone else's dispute does not end it
        times = sorted({a['at_s'] for a in timed})
        people = sorted({a['participant_id'] for a in acts if a['participant_id']})
        trouble_at, trouble_s = None, 0.0
        for index, t in enumerate(times):
            if not any(ratifier_status_at([a for a in acts if a['participant_id'] == person], t) == 'trouble'
                       for person in people):
                continue
            if trouble_at is None:
                trouble_at = t
            if index + 1 < len(times):
                trouble_s += times[index + 1] - t
        # dated by its first timed replacing act; an untimed one still names it
        replacing = [a for a in timed if a['replaced_by']] or [a for a in acts if a['replaced_by']]
        end_state = common_ground_state_at(acts, quorum)
        completing = [a for a in timed if a['at_s'] == grounded_at and a['stance'] == 'holds']
        cell = cells[cell_id]
        out.append({
            'cell_id': cell_id,
            'name': cell['name'],
            'label': cell['label'],
            'introduced_by': introduced_by,
            'introduced_at': introduced_at,
            'grounded_at': grounded_at,
            'latency_s': grounded_at - introduced_at
            if grounded_at is not None and introduced_at is not None else None,
            'uptake_mode': completing[-1]['mode'] if completing else None,
            'disputed_at': disputed_at,
            'repaired_at': repaired_at,
            'dropped_at': dropped_at,
            'replaced_by': (cells[replacing[0]['replaced_by']]['label'] or cells[replacing[0]['replaced_by']]['name']
                            or replacing[0]['replaced_by']) if replacing else None,
            'replaced_at': replacing[0]['at_s'] if replacing else None,
            'trouble_count': sum(1 for a in acts if a['stance'] == 'trouble'),
            'trouble_at': trouble_at,
            'trouble_s': trouble_s,
            'state': end_state,
            'in_common_ground': end_state == 'cg',
        })
    out.sort(key=lambda m: (m['introduced_at'] is None, m['introduced_at'] or 0.0, m['cell_id']))
    return out


def grounding_policy(doc: 'MumoDoc') -> dict:
    """The measure the app displayed: {'quorum': int | 'all'}; default
    {'quorum': 2} when the document stores none (policy lives in the .mumo
    sidecar — load via MumoDoc.from_mumo to pick it up)."""
    raw = (getattr(doc, 'plugin_data', None) or {}).get(GROUNDING_POLICY_KEY)
    if isinstance(raw, dict):
        quorum = raw.get('quorum')
        if quorum == 'all' or (isinstance(quorum, int) and quorum >= 2):
            return {'quorum': quorum}
    return {'quorum': 2}
