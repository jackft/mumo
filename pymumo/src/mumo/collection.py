"""The collection database, from Python.

One SQLite file holds a search index over .mumo documents plus the user's
saved queries and curated collections. Its schema is ``collection_schema.sql``
— the SAME file the desktop app builds its database from — so a database
written here opens in the app and the app's ``collection.db`` opens here.

What gets indexed for a document is a port of the desktop indexer
(``packages/desktop/src/main/collection-sync.ts``); the two are held to the
same result by a shared fixture (``tests/data/collection_index.json``). When
the indexing rules change, change both and regenerate it.

    con = open_collection_db('corpus.db')
    index_document(con, 'session1.mumo')
    index_document(con, 'session2.mumo')
    rebuild_search(con)
    con.execute("SELECT text FROM utterances WHERE speaker = 'A'")
"""
from __future__ import annotations

import os
import re
import sqlite3
import time
from importlib import resources
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .doc import MumoDoc


# --- schema -------------------------------------------------------------------

def schema_sql() -> str:
    return resources.files(__package__).joinpath('collection_schema.sql').read_text(encoding='utf-8')


def _header(sql: str, name: str) -> str:
    match = re.search(rf'^-- {re.escape(name)}: (.+)$', sql, re.M)
    if not match:
        raise ValueError(f'collection schema: missing "{name}" header')
    return match.group(1).strip()


def schema_version() -> int:
    return int(_header(schema_sql(), 'schema-version'))


def _regexp(pattern: str, value: str | None) -> int:
    return 1 if value is not None and re.search(pattern, value, re.I) else 0


def open_collection_db(path: str) -> sqlite3.Connection:
    """Open (creating or migrating as needed) a collection database.

    As in the app: when the indexed tables' shape is older than this
    schema they are dropped, to be rebuilt by indexing again; saved queries,
    curated collections and watched folders are kept.
    """
    sql = schema_sql()
    version = int(_header(sql, 'schema-version'))
    con = sqlite3.connect(path)
    con.execute('PRAGMA foreign_keys = ON')
    # `value REGEXP ?` as the app defines it (case-insensitive). Patterns are
    # Python regular expressions here and JavaScript ones in the app.
    con.create_function('regexp', 2, _regexp, deterministic=True)
    con.execute('CREATE TABLE IF NOT EXISTS _schema_version (version INTEGER NOT NULL)')
    current = con.execute('SELECT MAX(version) FROM _schema_version').fetchone()[0] or 0
    if current != version:
        for table in _header(sql, 'indexed-tables').split():
            con.execute(f'DROP TABLE IF EXISTS {table}')
        con.execute('DELETE FROM _schema_version')
        con.execute('INSERT INTO _schema_version (version) VALUES (?)', (version,))
    con.executescript(sql)
    con.commit()
    return con


def rebuild_search(con: sqlite3.Connection) -> None:
    """Rebuild the full-text indexes. Call once after indexing documents."""
    for table in ('bookmarks_fts', 'utterances_fts', 'patterns_fts', 'tier_annotations_fts'):
        con.execute(f"INSERT INTO {table}({table}) VALUES('rebuild')")
    con.commit()


# --- reading a document the way the app's parser presents it -------------------

def _utterance_annotations(doc: 'MumoDoc') -> dict[str, tuple[str, str]]:
    """Utterance id → (tier name, EAF annotation id) for the EAF annotation
    that carries it: by the file's id map, else — as the app falls back —
    by the tier's participant and the start time, taken in order."""
    eaf_to_mumo = {eaf: mumo for mumo, eaf in doc._raw['_id_map'].items()}
    out: dict[str, tuple[str, str]] = {}
    waiting: dict[tuple[str, int], list[str]] = {}
    for utt in sorted(doc._raw['utterances'], key=lambda u: u['order']):
        if utt['start_ms'] is not None:
            waiting.setdefault((utt.get('participant') or '', utt['start_ms']), []).append(utt['id'])
    for tier_name, (aligned, _ref, attrs, _ord) in doc.tiers.items():
        participant = tier_name[len('utterance:'):] if tier_name.startswith('utterance:') else (attrs.get('PARTICIPANT') or 'unknown')
        for eaf_id, (bts, _ets, _value, _svg) in aligned.items():
            mumo_id = eaf_to_mumo.get(eaf_id)
            if mumo_id in doc._utt_by_id:
                out[mumo_id] = (tier_name, eaf_id)
                continue
            if mumo_id is not None or tier_name.startswith('tokens:'):
                continue
            start_ms = doc.timeslots.get(bts)
            candidates = waiting.get((participant, start_ms), []) if start_ms is not None else []
            while candidates and candidates[0] in out:
                candidates.pop(0)
            if candidates:
                out[candidates.pop(0)] = (tier_name, eaf_id)
    return out


def _utterances_in_document_order(doc: 'MumoDoc', carried: dict[str, tuple[str, str]]) -> list[dict]:
    """Utterances as the app orders them on load: by start time — unless the
    document has untimed utterances or visualization blocks, when the stored
    order is used (there being nothing else to place those by)."""
    utts = doc._raw['utterances']
    timed = [u for u in utts if u['start_ms'] is not None]
    if len(timed) == len(utts) and not doc._raw['has_visualizations']:
        # A stable sort over the order the app's parser builds blocks in:
        # tier by tier, each tier's annotations in file order.
        by_annotation = {eaf_id: uid for uid, (_tier, eaf_id) in carried.items()}
        built: list[dict] = []
        for _tier, (aligned, _ref, _attrs, _ord) in doc.tiers.items():
            for eaf_id in aligned:
                if eaf_id in by_annotation:
                    built.append(doc._utt_by_id[by_annotation[eaf_id]])
        seen = {u['id'] for u in built}
        built += [u for u in utts if u['id'] not in seen]
        return sorted(built, key=lambda u: u['start_ms'])
    return sorted(utts, key=lambda u: u['order'])


def _speaker(utt: dict) -> str:
    participant = utt.get('participant') or ''
    if participant and participant != 'unknown':
        return participant
    return re.sub(r'^(?:speaker|utt):', '', utt.get('tier') or '')


def _annotations(doc: 'MumoDoc', utt_ids: set[str], token_ids: set[str], transcript_tiers: set[str]) -> list[dict]:
    """Every annotation the indexer can meet, shaped as the app's parser
    yields them: {id, type, anchors, features}. Dependent tiers come from the
    EAF tiers (an annotation's value is its type)."""
    out: list[dict] = []
    for tid, tl in doc._raw['textlets'].items():
        anchors = list(tl.get('anchors', []))
        if tl.get('mark_id'):
            anchors.insert(0, {'type': 'mark', 'mark_id': tl['mark_id']})
        out.append({'id': tid, 'type': tl['type'], 'anchors': anchors, 'features': tl['features']})
    for aid, ann in doc._raw['annotations'].items():
        out.append({'id': aid, 'type': ann['type'], 'anchors': list(ann.get('anchors', [])), 'features': ann['features']})

    eaf_to_mumo = {eaf: mumo for mumo, eaf in doc._raw['_id_map'].items()}
    for tier_name, (aligned, ref, _attrs, _ord) in doc.tiers.items():
        if tier_name in transcript_tiers:
            continue                                   # utterances, indexed as such
        if any(eaf_to_mumo.get(eaf_id) in token_ids for eaf_id in list(aligned) + list(ref)) or tier_name.startswith('tokens:'):
            continue                                   # a word tier: its annotations ARE the tokens
        for eaf_id, (bts, ets, value, _svg) in aligned.items():
            start_ms, end_ms = doc.timeslots.get(bts), doc.timeslots.get(ets)
            anchors = [] if start_ms is None or end_ms is None else [{'type': 'time', 'start_ms': start_ms, 'end_ms': end_ms}]
            out.append({'id': eaf_to_mumo.get(eaf_id, eaf_id), 'type': value or '', 'anchors': anchors,
                        'features': {'tierId': tier_name}})
        for eaf_id, (parent_eaf, value, _prev, _svg) in ref.items():
            parent = eaf_to_mumo.get(parent_eaf, parent_eaf)
            features = {'tierId': tier_name}
            if parent in utt_ids:
                features['blockNodeId'] = parent
            elif parent in token_ids:
                features['tokenNodeId'] = parent
            else:
                features['parentAnnId'] = parent
            out.append({'id': eaf_to_mumo.get(eaf_id, eaf_id), 'type': value or '', 'anchors': [], 'features': features})
    return out


class _Resolver:
    """An annotation's place in the transcript: time span, speaker, text and
    the utterances it touches. Port of makeAnnotationResolver."""

    def __init__(self, doc: 'MumoDoc', annotations: list[dict], utt_info: dict[str, dict], raw_text: dict[str, str]) -> None:
        self.ann_by_id = {a['id']: a for a in annotations}
        self.utt_info = utt_info
        self.raw_text = raw_text
        self.marks = doc._raw['marks']
        self.tokens = doc._raw['tokens']
        self.token_by_id = {t['id']: t for t in self.tokens}
        self.token_index = {t['id']: i for i, t in enumerate(self.tokens)}
        self.token_times = doc._raw['token_times']
        self.timed_utts = [(uid, u['start_s'], u['end_s']) for uid, u in utt_info.items()
                           if u['start_s'] is not None and u['end_s'] is not None]

    def resolve(self, ann_id: str, seen: set[str] | None = None) -> dict:
        out = {'start_s': None, 'end_s': None, 'speaker': None, 'text': '', 'utt_ids': []}
        seen = set() if seen is None else seen
        if ann_id in seen:
            return out
        seen.add(ann_id)
        ann = self.ann_by_id.get(ann_id)
        if ann is None:
            return out

        def add_utt(utt_id: str) -> None:
            if utt_id not in out['utt_ids']:
                out['utt_ids'].append(utt_id)

        def merge_time(s, e) -> None:
            if s is not None:
                out['start_s'] = s if out['start_s'] is None else min(out['start_s'], s)
            if e is not None:
                out['end_s'] = e if out['end_s'] is None else max(out['end_s'], e)

        def use_utt(utt_id: str, whole_text: bool) -> None:
            u = self.utt_info.get(utt_id)
            if u is None:
                return
            add_utt(utt_id)
            if out['speaker'] is None and u['speaker']:
                out['speaker'] = u['speaker']
            merge_time(u['start_s'], u['end_s'])
            if whole_text and not out['text']:
                out['text'] = u['text']

        def utt_fallback_time(utt_id: str | None, s, e) -> None:
            u = self.utt_info.get(utt_id) if utt_id else None
            if u is not None:
                add_utt(utt_id)
                if out['speaker'] is None and u['speaker']:
                    out['speaker'] = u['speaker']
            merge_time(s if s is not None else (u['start_s'] if u else None),
                       e if e is not None else (u['end_s'] if u else None))

        def token_time(token_id: str):
            times = self.token_times.get(token_id)
            return (times[0], times[1]) if times else (None, None)

        for anchor in ann['anchors']:
            kind = anchor.get('type')
            if kind == 'time':
                start, end = anchor['start_ms'] / 1000.0, anchor['end_ms'] / 1000.0
                merge_time(start, end)
                for uid, us, ue in self.timed_utts:
                    if ue >= start and us <= end:
                        add_utt(uid)
            elif kind == 'utterance':
                use_utt(anchor.get('utt_id', ''), True)
            elif kind == 'block':
                use_utt(anchor.get('block_id', ''), True)
            elif kind == 'token':
                tok = self.token_by_id.get(anchor.get('token_id', ''))
                if tok and not out['text']:
                    out['text'] = tok['text']
                s, e = token_time(anchor.get('token_id', ''))
                utt_fallback_time(tok['utt_id'] if tok else None, s, e)
            elif kind == 'word_range':
                a, b = self.token_index.get(anchor.get('from_word_id', '')), self.token_index.get(anchor.get('to_word_id', ''))
                if a is not None and b is not None and not out['text']:
                    span = self.tokens[min(a, b):max(a, b) + 1]
                    out['text'] = ' '.join(t['text'] for t in span if t['kind'] != 'ws')
                first = self.token_by_id.get(anchor.get('from_word_id', ''))
                utt_fallback_time(first['utt_id'] if first else None,
                                  token_time(anchor.get('from_word_id', ''))[0], token_time(anchor.get('to_word_id', ''))[1])
            elif kind == 'mark':
                mark = self.marks.get(anchor.get('mark_id', ''))
                if mark:
                    if not out['text']:
                        out['text'] = self.raw_text.get(mark['block_id'], '')[mark['start']:mark['end']]
                    use_utt(mark['block_id'], False)

        features = ann['features']
        if not ann['anchors'] and isinstance(features.get('blockNodeId'), str):
            use_utt(features['blockNodeId'], False)
        elif not ann['anchors'] and isinstance(features.get('tokenNodeId'), str):
            tok = self.token_by_id.get(features['tokenNodeId'])
            s, e = token_time(features['tokenNodeId'])
            utt_fallback_time(tok['utt_id'] if tok else None, s, e)

        if out['start_s'] is None and not out['utt_ids'] and isinstance(features.get('parentAnnId'), str):
            parent = self.resolve(features['parentAnnId'], seen)
            out['start_s'], out['end_s'] = parent['start_s'], parent['end_s']
            if out['speaker'] is None:
                out['speaker'] = parent['speaker']
            for uid in parent['utt_ids']:
                add_utt(uid)

        if not out['text']:
            out['text'] = ann['type']
        return out


# --- indexing -----------------------------------------------------------------

_PER_DOCUMENT = ('document_metadata', 'participants', 'utterances', 'tokens', 'pattern_schemas',
                 'patterns', 'tier_annotations', 'bookmarks')


def index_document(con: sqlite3.Connection, source: 'str | MumoDoc', path: str | None = None,
                   title: str | None = None) -> int:
    """Index one document, replacing whatever was indexed for its path.

    ``source`` is a .mumo / .mmeaf path, or a loaded MumoDoc (then ``path``
    says where it lives). Returns the document's row id. Search tables are
    not refreshed here — call ``rebuild_search`` when done.
    """
    from .doc import MumoDoc
    if isinstance(source, str):
        path = path or source
        doc = MumoDoc.from_mumo(source) if source.endswith('.mumo') else MumoDoc(source)
    else:
        doc = source
        path = path or doc._mmeaf_path
    path = os.path.abspath(path)
    title = title or os.path.splitext(os.path.basename(path))[0]
    folder = os.path.dirname(path)
    try:
        # milliseconds, fractional — the value Node reports as mtimeMs, so the
        # app sees a document indexed here as up to date
        mtime = os.stat(path).st_mtime_ns / 1e6
    except OSError:
        mtime = 0
    raw = doc._raw

    with con:
        con.execute('INSERT OR IGNORE INTO watched_folders (path) VALUES (?)', (folder,))
        folder_id = con.execute('SELECT id FROM watched_folders WHERE path = ?', (folder,)).fetchone()[0]
        con.execute(
            'INSERT INTO documents (folder_id, path, title, mtime, indexed_at) VALUES (?, ?, ?, ?, ?) '
            'ON CONFLICT(path) DO UPDATE SET folder_id = excluded.folder_id, title = excluded.title, '
            'mtime = excluded.mtime, indexed_at = excluded.indexed_at',
            (folder_id, path, title, mtime, int(time.time() * 1000)))
        doc_id = con.execute('SELECT id FROM documents WHERE path = ?', (path,)).fetchone()[0]
        for table in _PER_DOCUMENT:
            con.execute(f'DELETE FROM {table} WHERE document_id = ?', (doc_id,))

        for participant in raw['participants'].values():
            pid = con.execute('INSERT INTO participants (document_id, label) VALUES (?, ?)',
                              (doc_id, participant['label'])).lastrowid
            for key, value in participant.get('attrs', {}).items():
                con.execute('INSERT INTO participant_attrs (participant_id, key, value) VALUES (?, ?, ?)', (pid, key, value))

        # Utterances. Text: the EAF annotation's for a timed one, the stored
        # text for an untimed one, else its tokens.
        carried = _utterance_annotations(doc)
        eaf_text = {uid: doc.tiers[tier][0][eaf_id][2] or '' for uid, (tier, eaf_id) in carried.items()}
        raw_text: dict[str, str] = {}
        utt_info: dict[str, dict] = {}
        for pos, utt in enumerate(_utterances_in_document_order(doc, carried)):
            uid = utt['id']
            text = eaf_text.get(uid)
            if text is None:
                text = utt.get('text')
            if text is None:
                text = ''.join(t['text'] for t in doc._tokens_by_utt.get(uid, []))
            raw_text[uid] = text
            start_s = utt['start_ms'] / 1000.0 if utt['start_ms'] is not None else None
            end_s = utt['end_ms'] / 1000.0 if utt['end_ms'] is not None else None
            info = {'speaker': _speaker(utt), 'start_s': start_s, 'end_s': end_s, 'text': re.sub(r'\s+', ' ', text).strip()}
            utt_info[uid] = info
            con.execute('INSERT INTO utterances (document_id, utterance_id, pos, speaker, start_s, end_s, text) '
                        'VALUES (?, ?, ?, ?, ?, ?, ?)', (doc_id, uid, pos, info['speaker'], start_s, end_s, info['text']))

        token_pos: dict[str, int] = {}
        for tok in raw['tokens']:
            pos = token_pos.get(tok['utt_id'], 0)
            token_pos[tok['utt_id']] = pos + 1
            start_s, end_s = raw['token_times'].get(tok['id'], (None, None))
            con.execute('INSERT INTO tokens (document_id, token_id, utterance_pm_id, pos, kind, text, start_s, end_s) '
                        'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                        (doc_id, tok['id'], tok['utt_id'], pos, tok['kind'], tok['text'], start_s, end_s))

        for name in dict.fromkeys(schema['name'] for schema in raw['pattern_schemas'].values()):
            con.execute('INSERT INTO pattern_schemas (document_id, name) VALUES (?, ?)', (doc_id, name))

        annotations = _annotations(doc, set(utt_info), {t['id'] for t in raw['tokens']}, {tier for tier, _eaf in carried.values()})
        resolver = _Resolver(doc, annotations, utt_info, raw_text)
        _index_patterns(con, doc_id, raw, resolver)
        _index_tier_annotations(con, doc_id, doc, annotations, resolver)

        timed = [u for u in utt_info.values() if u['start_s'] is not None and u['end_s'] is not None]
        for bm in raw['bookmarks']:
            excerpt = ' '.join(u['text'] for u in timed if u['end_s'] >= bm['start_s'] and u['start_s'] <= bm['end_s'])
            con.execute('INSERT INTO bookmarks (bookmark_id, document_id, label, start_s, end_s, created_at, note, code, transcript_excerpt) '
                        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                        (bm['id'], doc_id, bm['label'], bm['start_s'], bm['end_s'], bm['created_at'],
                         bm['note'], bm['code'], excerpt or None))
    return doc_id


def _metric_text(value: str | None) -> str | None:
    """A stored metric value as the app prints it: it reads the value as a
    boolean or number when it is one, then prints that."""
    if value is None:
        return None
    if value in ('true', 'false'):
        return value
    try:
        number = float(value)
    except ValueError:
        return value
    if value.strip() == '' or number != number or number in (float('inf'), float('-inf')):
        return value
    return str(int(number)) if number.is_integer() else repr(number)


def _index_patterns(con: sqlite3.Connection, doc_id: int, raw: dict, resolver: _Resolver) -> None:
    for pattern in raw['patterns'].values():
        schema = raw['pattern_schemas'].get(pattern['schema_id'])
        if schema is None:
            continue
        slot_schema = {s['id']: s for s in schema['slots']}
        start_s = end_s = None
        speakers: dict[str, None] = {}
        slot_rows, metric_rows, summary = [], [], []
        for slot in pattern['slots']:
            ss = slot_schema.get(slot['schema_slot_id'])
            slot_name = (ss['label'] if ss['label'] is not None else ss['name']) if ss else 'slot'
            resolved = resolver.resolve(slot['annotation_id'])
            if resolved['start_s'] is not None:
                start_s = resolved['start_s'] if start_s is None else min(start_s, resolved['start_s'])
            if resolved['end_s'] is not None:
                end_s = resolved['end_s'] if end_s is None else max(end_s, resolved['end_s'])
            if resolved['speaker']:
                speakers[resolved['speaker']] = None
            slot_rows.append((slot_name, resolved['text'] or None, resolved['utt_ids']))
            if resolved['text']:
                summary.append(f"{slot_name}: {resolved['text']}")
            for mv in slot.get('metrics', []):
                metric = next((m for m in (ss['metrics'] if ss else []) if m['id'] == mv.get('schema_id')), None)
                metric_name = metric['name'] if metric else 'metric'
                value = _metric_text(mv.get('value'))
                metric_rows.append((slot_name, metric_name, value))
                if value:
                    summary.append(f'{metric_name}={value}')
        rowid = con.execute(
            'INSERT INTO patterns (pattern_id, document_id, schema_name, start_s, end_s, speakers, summary) VALUES (?, ?, ?, ?, ?, ?, ?)',
            (pattern['id'], doc_id, schema['name'], start_s, end_s,
             ', '.join(speakers) if speakers else None, ' · '.join(summary) or None)).lastrowid
        for slot_name, value_text, utt_ids in slot_rows:
            slot_id = con.execute('INSERT INTO pattern_slots (pattern_rowid, slot_name, value_text) VALUES (?, ?, ?)',
                                  (rowid, slot_name, value_text)).lastrowid
            for uid in utt_ids:
                con.execute('INSERT INTO pattern_slot_utterances (slot_id, pattern_rowid, document_id, utterance_pm_id) VALUES (?, ?, ?, ?)',
                            (slot_id, rowid, doc_id, uid))
        for slot_name, metric_name, value in metric_rows:
            con.execute('INSERT INTO pattern_metrics (pattern_rowid, slot_name, metric_name, value) VALUES (?, ?, ?, ?)',
                        (rowid, slot_name, metric_name, value))
        for speaker in speakers:
            con.execute('INSERT INTO pattern_speakers (pattern_rowid, speaker) VALUES (?, ?)', (rowid, speaker))


def _index_tier_annotations(con: sqlite3.Connection, doc_id: int, doc: 'MumoDoc', annotations: list[dict], resolver: _Resolver) -> None:
    by_tier: dict[str, list[dict]] = {}
    for order, ann in enumerate(annotations):
        tier_name = ann['features'].get('tierId')
        if not isinstance(tier_name, str) or not tier_name:
            continue
        resolved = resolver.resolve(ann['id'])
        tier_attrs = doc.tiers[tier_name][2] if tier_name in doc.tiers else {}
        by_tier.setdefault(tier_name, []).append({
            'ann_id': ann['id'], 'value': ann['type'], 'order': order,
            'participant': tier_attrs.get('PARTICIPANT') or resolved['speaker'] or None,
            'start_s': resolved['start_s'], 'end_s': resolved['end_s'],
            'utt_id': resolved['utt_ids'][0] if resolved['utt_ids'] else None,
        })
    for tier_name, rows in by_tier.items():
        # by start time; untimed ones keep their order, at the end
        rows.sort(key=lambda r: (0, r['start_s'], 0) if r['start_s'] is not None else (1, 0, r['order']))
        for pos, r in enumerate(rows):
            con.execute('INSERT INTO tier_annotations (document_id, ann_id, tier_name, pos, participant, value, start_s, end_s, utterance_pm_id) '
                        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                        (doc_id, r['ann_id'], tier_name, pos, r['participant'], r['value'], r['start_s'], r['end_s'], r['utt_id']))


def export_to_sqlite(doc: 'str | MumoDoc', db_path: str, path: str | None = None, title: str | None = None) -> None:
    """Index one document into the collection database at ``db_path``
    (created if absent), and refresh its search tables. Indexing the same
    path again replaces what was there."""
    con = open_collection_db(db_path)
    try:
        index_document(con, doc, path=path, title=title)
        rebuild_search(con)
    finally:
        con.close()
