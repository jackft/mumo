"""export_to_sqlite writes the collection database (the app's own format).
What is indexed, row for row, is pinned in test_collection.py; here: the
database as a Python user meets it."""
import sqlite3
from pathlib import Path

from mumo import export_to_sqlite, index_document, open_collection_db, rebuild_search
from mumo.collection import schema_version

DATA = Path(__file__).parent / 'data'
SYNTHETIC = str(DATA / 'collection_fixture.mumo')


def test_export_creates_the_apps_tables(doc, tmp_path):
    db = str(tmp_path / 'test.db')
    export_to_sqlite(doc, db)
    con = sqlite3.connect(db)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')")}
    assert {'documents', 'participants', 'utterances', 'tokens', 'patterns', 'pattern_slots', 'pattern_metrics',
            'tier_annotations', 'bookmarks', 'utterances_fts', 'saved_queries', 'collections'} <= tables
    assert con.execute('SELECT version FROM _schema_version').fetchone()[0] == schema_version()
    con.close()


def test_export_counts_match_the_document(doc, tmp_path):
    db = str(tmp_path / 'test.db')
    export_to_sqlite(doc, db, title='My File')
    con = sqlite3.connect(db)
    assert con.execute('SELECT title FROM documents').fetchall() == [('My File',)]
    assert con.execute('SELECT COUNT(*) FROM utterances').fetchone()[0] == len(doc.utterances)
    assert con.execute('SELECT COUNT(*) FROM tokens').fetchone()[0] == len(doc._raw['tokens'])
    assert con.execute('SELECT COUNT(*) FROM patterns').fetchone()[0] == len(doc.patterns)
    con.close()


def test_export_is_idempotent_and_holds_several_documents(tmp_path):
    db = str(tmp_path / 'corpus.db')
    export_to_sqlite(SYNTHETIC, db)
    export_to_sqlite(SYNTHETIC, db)                                   # again: replaced, not duplicated
    export_to_sqlite(str(DATA / 'grounding_edges.mumo'), db)
    con = sqlite3.connect(db)
    assert sorted(r[0] for r in con.execute('SELECT title FROM documents')) == ['collection_fixture', 'grounding_edges']
    assert con.execute("SELECT COUNT(*) FROM utterances u JOIN documents d ON d.id = u.document_id "
                       "WHERE d.title = 'collection_fixture'").fetchone()[0] == 4
    con.close()


def test_token_positions_are_sequential_per_utterance(tmp_path):
    con = open_collection_db(str(tmp_path / 'test.db'))
    index_document(con, SYNTHETIC)
    positions = [r[0] for r in con.execute("SELECT pos FROM tokens WHERE utterance_pm_id = 'u1' ORDER BY pos")]
    assert positions == list(range(7))
    con.close()


def test_search_works_as_in_the_app(tmp_path):
    con = open_collection_db(str(tmp_path / 'test.db'))
    index_document(con, SYNTHETIC)
    rebuild_search(con)
    hits = con.execute("SELECT u.utterance_id FROM utterances_fts f JOIN utterances u ON u.id = f.rowid "
                       "WHERE utterances_fts MATCH 'seven' ORDER BY u.pos").fetchall()
    assert hits == [('u1',), ('u2',)]
    # the app's REGEXP (case-insensitive) is defined on connections opened here
    assert con.execute("SELECT utterance_id FROM utterances WHERE text REGEXP '^OKAY'").fetchall() == [('u2',)]
    assert con.execute("SELECT transcript_excerpt FROM bookmarks WHERE bookmark_id = 'bm-1'").fetchone()[0] == 'we press seven now okay seven'
    con.close()


def test_an_older_database_keeps_user_data_and_drops_the_index(tmp_path):
    path = str(tmp_path / 'test.db')
    con = open_collection_db(path)
    index_document(con, SYNTHETIC)
    con.execute("INSERT INTO saved_queries (name, query_json, created_at) VALUES ('kept', '{}', 0)")
    con.execute('UPDATE _schema_version SET version = version - 1')
    con.commit()
    con.close()
    con = open_collection_db(path)
    assert con.execute('SELECT name FROM saved_queries').fetchall() == [('kept',)]
    assert con.execute('SELECT COUNT(*) FROM utterances').fetchone()[0] == 0
    con.close()
