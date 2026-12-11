"""The collection database written from Python is the one the desktop app
writes: same schema file, and — for the shared fixture documents — the same
rows (tests/data/collection_index.json is produced by the app's indexer;
packages/desktop/tests-electron/collection-parity.test.ts)."""
import json
import sqlite3
from pathlib import Path

import pytest

from mumo.collection import index_document, open_collection_db, rebuild_search, schema_version

REPO = Path(__file__).resolve().parents[2]
READINGS = json.loads((Path(__file__).parent / 'data' / 'collection_index.json').read_text())


def _rows(con, sql, *params):
    cur = con.execute(sql, params)
    names = [d[0] for d in cur.description]
    return [{name: (round(value, 3) if isinstance(value, float) else value) for name, value in zip(names, row)}
            for row in cur.fetchall()]


def _plain(value):
    """1.0 and 1 are the same reading (JSON has one number type)."""
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_plain(v) for v in value]
    return value


def canonical_document(con: sqlite3.Connection, doc_id: int) -> dict:
    """Port of canonicalIndex in the app's parity test."""
    participants = [{
        'label': p['label'],
        'attrs': {a['key']: a['value'] for a in _rows(con, 'SELECT key, value FROM participant_attrs WHERE participant_id = ? ORDER BY key', p['id'])},
    } for p in _rows(con, 'SELECT id, label FROM participants WHERE document_id = ? ORDER BY label, id', doc_id)]
    patterns = []
    for pattern in _rows(con, 'SELECT rowid, pattern_id, schema_name, start_s, end_s, speakers, summary FROM patterns WHERE document_id = ? ORDER BY pattern_id', doc_id):
        rowid = pattern.pop('rowid')
        slots = []
        for slot in _rows(con, 'SELECT id, slot_name, value_text FROM pattern_slots WHERE pattern_rowid = ? ORDER BY id', rowid):
            slot_id = slot.pop('id')
            slot['utterances'] = [u['utterance_pm_id'] for u in _rows(con, 'SELECT utterance_pm_id FROM pattern_slot_utterances WHERE slot_id = ? ORDER BY utterance_pm_id', slot_id)]
            slots.append(slot)
        patterns.append({
            **pattern, 'slots': slots,
            'metrics': _rows(con, 'SELECT slot_name, metric_name, value FROM pattern_metrics WHERE pattern_rowid = ? ORDER BY id', rowid),
            'speaker_list': [s['speaker'] for s in _rows(con, 'SELECT speaker FROM pattern_speakers WHERE pattern_rowid = ? ORDER BY speaker', rowid)],
        })
    return _plain({
        'participants': participants,
        'utterances': _rows(con, 'SELECT utterance_id, pos, speaker, start_s, end_s, text FROM utterances WHERE document_id = ? ORDER BY pos', doc_id),
        'tokens': _rows(con, 'SELECT token_id, utterance_pm_id, pos, kind, text, start_s, end_s FROM tokens WHERE document_id = ? ORDER BY utterance_pm_id, pos', doc_id),
        'pattern_schemas': [s['name'] for s in _rows(con, 'SELECT name FROM pattern_schemas WHERE document_id = ? ORDER BY name', doc_id)],
        'patterns': patterns,
        'tier_annotations': _rows(con, 'SELECT ann_id, tier_name, pos, participant, value, start_s, end_s, utterance_pm_id FROM tier_annotations WHERE document_id = ? ORDER BY tier_name, pos, ann_id', doc_id),
        'bookmarks': _rows(con, 'SELECT bookmark_id, label, start_s, end_s, created_at, note, code, transcript_excerpt FROM bookmarks WHERE document_id = ? ORDER BY bookmark_id', doc_id),
    })


def test_schema_version_is_the_apps():
    assert schema_version() == READINGS['schema_version']


@pytest.mark.parametrize('title', sorted(READINGS['fixtures']))
@pytest.mark.parametrize('table', ['participants', 'utterances', 'tokens', 'pattern_schemas', 'patterns', 'tier_annotations', 'bookmarks'])
def test_indexes_each_fixture_as_the_app_does(title, table):
    con = open_collection_db(':memory:')
    doc_id = index_document(con, str(REPO / READINGS['fixtures'][title]), title=title)
    mine = canonical_document(con, doc_id)[table]
    theirs = _plain(READINGS['documents'][title][table])
    assert len(mine) == len(theirs)
    for index, (a, b) in enumerate(zip(mine, theirs)):
        assert a == b, f'{title}.{table}[{index}]'
