-- The collection database: one SQLite file holding a search index over
-- .mumo documents, plus the user's saved queries and curated collections.
--
-- THE schema, for both programs that write it: the desktop app
-- (packages/desktop/src/main/collection-db.ts indexes watched folders) and
-- pymumo (mumo.export_to_sqlite indexes documents from Python). A database
-- written by either opens in the other, and a query means the same thing
-- in both. Parity of what gets indexed is pinned by a shared fixture
-- (pymumo/tests/data/collection_index.json).
--
-- The indexed tables are a cache rebuilt from the documents: when their
-- shape changes, bump the version below and both programs drop and rebuild
-- them. watched_folders, saved_queries, collections and collection_items
-- are the user's own data and are never dropped.
--
-- schema-version: 7
-- indexed-tables: document_metadata participant_attrs participants tokens pattern_slot_utterances pattern_speakers pattern_metrics pattern_slots patterns patterns_fts pattern_schemas tier_annotations_fts tier_annotations utterances_fts utterances bookmarks_fts bookmarks documents

CREATE TABLE IF NOT EXISTS watched_folders (
  id    INTEGER PRIMARY KEY,
  path  TEXT UNIQUE NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  id          INTEGER PRIMARY KEY,
  folder_id   INTEGER NOT NULL REFERENCES watched_folders(id) ON DELETE CASCADE,
  path        TEXT UNIQUE NOT NULL,
  title       TEXT,
  mtime       INTEGER NOT NULL,
  indexed_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS document_metadata (
  id          INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  key         TEXT NOT NULL,
  value       TEXT
);

CREATE TABLE IF NOT EXISTS participants (
  id          INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  label       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS participant_attrs (
  id               INTEGER PRIMARY KEY,
  participant_id   INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  key              TEXT NOT NULL,
  value            TEXT
);

CREATE TABLE IF NOT EXISTS utterances (
  id           INTEGER PRIMARY KEY,
  document_id  INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  utterance_id TEXT NOT NULL,
  pos          INTEGER NOT NULL,
  speaker      TEXT,
  start_s      REAL,
  end_s        REAL,
  text         TEXT NOT NULL
);

-- Every token of every utterance, in order (words, whitespace,
-- punctuation, actions), with its time span when it has one.
CREATE TABLE IF NOT EXISTS tokens (
  id              INTEGER PRIMARY KEY,
  document_id     INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  token_id        TEXT NOT NULL,
  utterance_pm_id TEXT NOT NULL,
  pos             INTEGER NOT NULL,   -- order within the utterance
  kind            TEXT NOT NULL,      -- word | ws | punct | action | gap
  text            TEXT NOT NULL,
  start_s         REAL,
  end_s           REAL
);

CREATE TABLE IF NOT EXISTS pattern_schemas (
  id          INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  name        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bookmarks (
  rowid        INTEGER PRIMARY KEY,
  bookmark_id  TEXT UNIQUE NOT NULL,
  document_id  INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  label        TEXT NOT NULL,
  start_s      REAL NOT NULL,
  end_s        REAL NOT NULL,
  created_at   INTEGER,
  note         TEXT,
  code         TEXT,
  transcript_excerpt TEXT
);

CREATE VIRTUAL TABLE IF NOT EXISTS bookmarks_fts USING fts5(
  label,
  note,
  code,
  transcript_excerpt,
  content=bookmarks,
  content_rowid=rowid
);

CREATE VIRTUAL TABLE IF NOT EXISTS utterances_fts USING fts5(
  text,
  content=utterances,
  content_rowid=id
);

CREATE TABLE IF NOT EXISTS patterns (
  rowid       INTEGER PRIMARY KEY,
  pattern_id  TEXT NOT NULL,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  schema_name TEXT NOT NULL,
  start_s     REAL,
  end_s       REAL,
  speakers    TEXT,
  summary     TEXT
);

CREATE TABLE IF NOT EXISTS pattern_slots (
  id            INTEGER PRIMARY KEY,
  pattern_rowid INTEGER NOT NULL REFERENCES patterns(rowid) ON DELETE CASCADE,
  slot_name     TEXT NOT NULL,
  value_text    TEXT
);

CREATE TABLE IF NOT EXISTS pattern_metrics (
  id            INTEGER PRIMARY KEY,
  pattern_rowid INTEGER NOT NULL REFERENCES patterns(rowid) ON DELETE CASCADE,
  slot_name     TEXT NOT NULL,
  metric_name   TEXT NOT NULL,
  value         TEXT
);

CREATE TABLE IF NOT EXISTS pattern_slot_utterances (
  id              INTEGER PRIMARY KEY,
  slot_id         INTEGER NOT NULL REFERENCES pattern_slots(id) ON DELETE CASCADE,
  pattern_rowid   INTEGER NOT NULL REFERENCES patterns(rowid) ON DELETE CASCADE,
  document_id     INTEGER NOT NULL,
  utterance_pm_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_queries (
  id         INTEGER PRIMARY KEY,
  name       TEXT UNIQUE NOT NULL,
  query_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pattern_speakers (
  id            INTEGER PRIMARY KEY,
  pattern_rowid INTEGER NOT NULL REFERENCES patterns(rowid) ON DELETE CASCADE,
  speaker       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tier_annotations (
  id              INTEGER PRIMARY KEY,
  document_id     INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  ann_id          TEXT NOT NULL,
  tier_name       TEXT NOT NULL,
  pos             INTEGER NOT NULL,   -- order within (document, tier), by start time
  participant     TEXT,
  value           TEXT NOT NULL,
  start_s         REAL,
  end_s           REAL,
  utterance_pm_id TEXT
);

CREATE TABLE IF NOT EXISTS collections (
  id         INTEGER PRIMARY KEY,
  name       TEXT UNIQUE NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS collection_items (
  id            INTEGER PRIMARY KEY,
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,       -- utterance | annotation | pattern | bookmark | span
  doc_path      TEXT NOT NULL,       -- stable across reindex (unlike documents.id)
  ref_id        TEXT,                -- utterance_pm_id / ann_id / pattern_id / bookmark_id
  start_s       REAL,
  end_s         REAL,
  label         TEXT,                -- display text captured when added
  note          TEXT,
  added_at      INTEGER NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS tier_annotations_fts USING fts5(
  value,
  content=tier_annotations,
  content_rowid=id
);

CREATE VIRTUAL TABLE IF NOT EXISTS patterns_fts USING fts5(
  schema_name,
  speakers,
  summary,
  content=patterns,
  content_rowid=rowid
);
