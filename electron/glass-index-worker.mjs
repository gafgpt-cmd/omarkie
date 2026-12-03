// Glass index worker: node:sqlite lives off the main thread so scans never stall the UI.
import { parentPort } from "node:worker_threads";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { studySections } from "../shared/study-sections.mjs";
import { cockpitCards, parseStudyText } from "../shared/srs-core.mjs";
import { conceptDefinitions, conceptKey, conceptMentions, unspacedTerm } from "../shared/concepts.mjs";
import { citationBlocks, citationMatch } from "../shared/tutor-citations.mjs";

const schemaVersion = 5;
let db = null;

const schema = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS files (
  path TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  mtime INTEGER NOT NULL DEFAULT 0,
  hash TEXT,
  note_id TEXT
);
CREATE TABLE IF NOT EXISTS study_sections (path TEXT PRIMARY KEY, sections TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS files_note ON files(note_id);
CREATE INDEX IF NOT EXISTS files_kind ON files(kind);
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  title TEXT,
  fingerprint TEXT,
  updated INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS notes_path ON notes(path);
CREATE TABLE IF NOT EXISTS magnets (
  id TEXT NOT NULL,
  note_id TEXT NOT NULL,
  kind TEXT,
  text TEXT,
  fields TEXT,
  PRIMARY KEY(note_id, id)
);
CREATE INDEX IF NOT EXISTS magnets_note ON magnets(note_id);
CREATE TABLE IF NOT EXISTS search_docs (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  item_id TEXT NOT NULL,
  note_id TEXT,
  title TEXT,
  body TEXT,
  UNIQUE(kind, item_id, note_id)
);
CREATE INDEX IF NOT EXISTS search_docs_kind ON search_docs(kind);
CREATE TABLE IF NOT EXISTS concepts (
  key TEXT NOT NULL, term TEXT NOT NULL, path TEXT NOT NULL,
  element TEXT NOT NULL, line INTEGER NOT NULL, definition TEXT NOT NULL,
  PRIMARY KEY(key, path, element)
);
CREATE INDEX IF NOT EXISTS concepts_path ON concepts(path);
CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
  title, body, tokenize = 'unicode61 remove_diacritics 2'
);
`;

function open(dbPath) {
  mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  try { return prepare(dbPath); }
  catch (error) {
    // The index is a cache: a file SQLite reports as malformed (11) or as not a database (26) is
    // replaced and filled by the next scan, instead of failing every open from then on.
    if (![11, 26].includes(error?.errcode & 0xff)) throw error;
    close();
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${dbPath}${suffix}`, { force: true });
    return prepare(dbPath);
  }
}

function prepare(dbPath) {
  db = new DatabaseSync(dbPath);
  const version = db.prepare("PRAGMA user_version").get()?.user_version ?? 0;
  if (version !== schemaVersion) {
    for (const table of ["concepts", "search_fts", "search_docs", "magnets", "notes", "files", "study_sections"]) db.exec(`DROP TABLE IF EXISTS ${table}`);
    db.exec(schema);
    db.exec(`PRAGMA user_version = ${schemaVersion}`);
  } else db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; CREATE INDEX IF NOT EXISTS files_note ON files(note_id); CREATE INDEX IF NOT EXISTS files_kind ON files(kind); CREATE INDEX IF NOT EXISTS notes_path ON notes(path); CREATE INDEX IF NOT EXISTS magnets_note ON magnets(note_id); CREATE INDEX IF NOT EXISTS search_docs_kind ON search_docs(kind);");
  return { dbPath, files: db.prepare("SELECT count(*) AS count FROM files").get().count, notes: db.prepare("SELECT count(*) AS count FROM notes").get().count };
}

function transaction(run) {
  db.exec("BEGIN");
  try { const value = run(); db.exec("COMMIT"); return value; }
  catch (error) { db.exec("ROLLBACK"); throw error; }
}

function indexFiles(files) {
  if (!files?.length) return 0;
  return transaction(() => {
    const upsert = db.prepare(`INSERT INTO files(path, kind, size, mtime, hash, note_id) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(path) DO UPDATE SET kind = excluded.kind, size = excluded.size, mtime = excluded.mtime,
      hash = coalesce(excluded.hash, files.hash), note_id = coalesce(excluded.note_id, files.note_id)`);
    const findDoc = db.prepare("SELECT id FROM search_docs WHERE kind = 'note' AND item_id = ?");
    const insertDoc = db.prepare("INSERT INTO search_docs(kind, item_id, note_id, title, body) VALUES ('note', ?, ?, ?, ?)");
    const updateDoc = db.prepare("UPDATE search_docs SET note_id = ?, title = ?, body = ? WHERE id = ?");
    const putSections = db.prepare("INSERT OR REPLACE INTO study_sections(path, sections) VALUES (?, ?)");
    const insertSearch = db.prepare("INSERT INTO search_fts(rowid, title, body) VALUES (?, ?, ?)");
    const dropSearch = db.prepare("DELETE FROM search_fts WHERE rowid = ?");
    const removeConcepts = db.prepare("DELETE FROM concepts WHERE path = ?");
    const insertConcept = db.prepare("INSERT OR REPLACE INTO concepts(key, term, path, element, line, definition) VALUES (?, ?, ?, ?, ?, ?)");
    for (const file of files) {
      upsert.run(file.path, file.kind ?? "other", file.size ?? 0, file.mtime ?? 0, file.hash ?? null, file.noteId ?? null);
      if (file.text === undefined) continue;
      putSections.run(file.path, JSON.stringify(studySections(file.text)));
      const title = file.title ?? "", body = file.text.slice(0, 512 * 1024), existing = findDoc.get(file.path);
      removeConcepts.run(file.path);
      for (const row of conceptDefinitions(body, file.path))
        insertConcept.run(row.key, row.term, row.path, row.element, row.line, row.definition);
      if (existing) {
        dropSearch.run(existing.id);
        updateDoc.run(file.noteId ?? null, title, body, existing.id);
        insertSearch.run(existing.id, title, body);
      } else {
        const info = insertDoc.run(file.path, file.noteId ?? null, title, body);
        insertSearch.run(Number(info.lastInsertRowid), title, body);
      }
    }
    return files.length;
  });
}

function removeFiles(paths) {
  if (!paths?.length) return 0;
  return transaction(() => {
    const remove = db.prepare("DELETE FROM files WHERE path = ?");
    const removeSections = db.prepare("DELETE FROM study_sections WHERE path = ?");
    const findDoc = db.prepare("SELECT id FROM search_docs WHERE kind = 'note' AND item_id = ?");
    const removeDoc = db.prepare("DELETE FROM search_docs WHERE id = ?");
    const removeConcepts = db.prepare("DELETE FROM concepts WHERE path = ?");
    const dropSearch = db.prepare("DELETE FROM search_fts WHERE rowid = ?");
    for (const file of paths) {
      remove.run(file);
      removeConcepts.run(file);
      removeSections.run(file);
      const doc = findDoc.get(file);
      if (!doc) continue;
      dropSearch.run(doc.id);
      removeDoc.run(doc.id);
    }
    return paths.length;
  });
}

function putNotes(notes) {
  return transaction(() => {
    db.exec("DELETE FROM notes");
    const insert = db.prepare("INSERT INTO notes(id, path, title, fingerprint, updated) VALUES (?, ?, ?, ?, ?)");
    for (const note of notes ?? []) insert.run(note.id, note.path, note.title ?? "", JSON.stringify(note.fingerprint ?? null), Date.now());
    const attach = db.prepare("UPDATE files SET note_id = ? WHERE path = ?");
    for (const note of notes ?? []) attach.run(note.id, note.path);
    return notes?.length ?? 0;
  });
}

function putMagnets(magnets) {
  return transaction(() => {
    db.exec("DELETE FROM magnets");
    const stale = db.prepare("SELECT id FROM search_docs WHERE kind = 'magnet'").all();
    const dropSearch = db.prepare("DELETE FROM search_fts WHERE rowid = ?");
    const dropDoc = db.prepare("DELETE FROM search_docs WHERE id = ?");
    for (const doc of stale) { dropSearch.run(doc.id); dropDoc.run(doc.id); }
    const insert = db.prepare("INSERT OR REPLACE INTO magnets(id, note_id, kind, text, fields) VALUES (?, ?, ?, ?, ?)");
    const insertDoc = db.prepare("INSERT INTO search_docs(kind, item_id, note_id, title, body) VALUES ('magnet', ?, ?, ?, ?)");
    const insertSearch = db.prepare("INSERT INTO search_fts(rowid, title, body) VALUES (?, ?, ?)");
    for (const magnet of magnets ?? []) {
      insert.run(magnet.id, magnet.noteId, magnet.kind ?? "", magnet.text ?? "", JSON.stringify(magnet.fields ?? {}));
      const info = insertDoc.run(magnet.id, magnet.noteId, magnet.kind ?? "", magnet.text ?? "");
      insertSearch.run(Number(info.lastInsertRowid), magnet.kind ?? "", magnet.text ?? "");
    }
    return magnets?.length ?? 0;
  });
}

function map() {
  const kinds = db.prepare("SELECT kind, count(*) AS count FROM files GROUP BY kind").all();
  const biggest = db.prepare(`SELECT CASE WHEN instr(path, '/') = 0 THEN '.' ELSE substr(path, 1, instr(path, '/') - 1) END AS folder,
    count(*) AS count FROM files GROUP BY folder ORDER BY count DESC LIMIT 8`).all();
  return {
    files: db.prepare("SELECT count(*) AS count FROM files").get().count,
    kinds: Object.fromEntries(kinds.map(row => [row.kind, row.count])),
    topLevel: biggest.map(row => ({ folder: row.folder, files: row.count })),
    notes: db.prepare("SELECT count(*) AS count FROM notes").get().count,
    magnets: db.prepare("SELECT count(*) AS count FROM magnets").get().count,
  };
}

function searchQuery(value) {
  return String(value ?? "").split(/\s+/).filter(Boolean).map(term => `"${term.replaceAll('"', '""')}"*`).join(" ");
}

function find(query, limit = 20) {
  const match = searchQuery(query);
  if (!match) return [];
  return db.prepare(`SELECT docs.kind, docs.item_id AS id, docs.note_id, docs.title,
    coalesce(notes.path, files.path) AS path, files.kind AS file_kind,
    snippet(search_fts, 1, '[', ']', '…', 18) AS snippet
    FROM search_fts
    JOIN search_docs docs ON docs.id = search_fts.rowid
    LEFT JOIN files ON files.path = docs.item_id
    LEFT JOIN notes ON notes.id = docs.note_id
    WHERE search_fts MATCH ? ORDER BY rank LIMIT ?`).all(match, Math.max(1, Math.min(200, limit)));
}

// Tutor citations: the best notes by bm25, then their blocks ranked the same way in a throwaway in-memory table.
function cite(query) {
  const match = citationMatch(query);
  if (!match) return [];
  const notes = db.prepare(`SELECT docs.item_id AS path, docs.body FROM search_fts JOIN search_docs docs ON docs.id = search_fts.rowid
    WHERE docs.kind = 'note' AND search_fts MATCH ? ORDER BY rank LIMIT 8`).all(match);
  if (!notes.length) return [];
  const scratch = new DatabaseSync(":memory:"), blocks = [];
  try {
    scratch.exec("CREATE VIRTUAL TABLE blocks USING fts5(body, tokenize = 'unicode61 remove_diacritics 2')");
    const insert = scratch.prepare("INSERT INTO blocks(rowid, body) VALUES (?, ?)");
    for (const note of notes) for (const block of citationBlocks(note.body)) {
      blocks.push({ doc: note.path, ...block });
      insert.run(blocks.length, `${block.headings.join("\n")}\n${block.text}`);
    }
    return scratch.prepare("SELECT rowid FROM blocks WHERE blocks MATCH ? ORDER BY rank LIMIT 5").all(match).map(row => blocks[row.rowid - 1]);
  } finally { scratch.close(); }
}

function snapshot() {
  return db.prepare("SELECT path, kind, size, mtime, hash, note_id FROM files").all();
}

function file(pathName) {
  return db.prepare("SELECT * FROM files WHERE path = ?").get(pathName) ?? null;
}

// A card link such as [[Note]] resolves by basename once the vault is indexed; shortest path wins.
function locate({ target }) {
  const clean = String(target ?? "").replace(/\.(?:md|markdown|mdown)$/i, "").replace(/^\/+/, "").slice(0, 2048);
  if (!clean) return [];
  const escaped = clean.replace(/[\\%_]/g, value => `\\${value}`);
  return db.prepare(`SELECT path FROM files WHERE kind = 'note' AND (path = ? OR path LIKE ? ESCAPE '\\')
    ORDER BY length(path), path LIMIT 8`).all(`${clean}.md`, `%/${escaped}.md`).map(row => row.path);
}

function sectionsAfter(after = "") {
  const pageSize = 64;
  const rows = db.prepare("SELECT path, sections FROM study_sections WHERE path > ? ORDER BY path LIMIT ?").all(after, pageSize + 1);
  const more = rows.length > pageSize;
  if (more) rows.pop();
  return { notes: rows.map(row => ({ note: row.path, sections: JSON.parse(row.sections) })), next: more ? rows.at(-1).path : null };
}

function concepts(term) {
  if (typeof term !== "string" || !term.trim()) return { terms: db.prepare("SELECT DISTINCT term FROM concepts ORDER BY term").all().map(row => row.term) };
  if (term.length > 120) throw new Error("Concept term is too long.");
  const definitions = db.prepare("SELECT term, path, element, line, definition FROM concepts WHERE key = ? ORDER BY path, line").all(conceptKey(term));
  if (!definitions.length) return { definitions: [], backlinks: [] };
  const aliases = db.prepare(`SELECT DISTINCT alias.term FROM concepts alias JOIN concepts target
    ON alias.path = target.path AND alias.element = target.element WHERE target.key = ?`).all(conceptKey(term)).map(row => row.term);
  const spaced = aliases.filter(value => !unspacedTerm(value)), plain = aliases.filter(unspacedTerm);
  const candidates = new Map();
  if (spaced.length) for (const row of db.prepare(`SELECT docs.item_id AS path, docs.body FROM search_fts
    JOIN search_docs docs ON docs.id = search_fts.rowid WHERE docs.kind = 'note' AND search_fts MATCH ? ORDER BY docs.item_id LIMIT 200`)
    .all(spaced.map(value => `"${value.replaceAll('"', '""')}"`).join(" OR "))) candidates.set(row.path, row);
  for (const value of plain) for (const row of db.prepare("SELECT item_id AS path, body FROM search_docs WHERE kind = 'note' AND instr(body, ?) > 0 ORDER BY item_id LIMIT 200").all(value)) candidates.set(row.path, row);
  const backlinks = [];
  for (const candidate of [...candidates.values()].sort((a, b) => a.path.localeCompare(b.path))) {
    if (definitions.some(row => row.path === candidate.path)) continue;
    for (const mention of conceptMentions(candidate.body, aliases)) backlinks.push({ path: candidate.path, ...mention });
    if (backlinks.length >= 50) break;
  }
  backlinks.length = Math.min(backlinks.length, 50);
  return { definitions, backlinks };
}

function close() {
  db?.close();
  db = null;
}

const operations = {
  open: ({ dbPath }) => open(dbPath),
  files: ({ files }) => indexFiles(files),
  remove: ({ paths }) => removeFiles(paths),
  notes: ({ notes }) => putNotes(notes),
  magnets: ({ magnets }) => putMagnets(magnets),
  map: () => map(),
  find: ({ query, limit }) => find(query, limit),
  cite: ({ query }) => cite(query),
  "study-sections": ({ after }) => sectionsAfter(after),
  "study-cards": ({ text, now }) => cockpitCards(parseStudyText(text), now),
  concepts: ({ term }) => concepts(term),
  locate: ({ target }) => locate({ target }),
  file: ({ path: pathName }) => file(pathName),
  snapshot: () => snapshot(),
  close: () => { close(); return true; },
  ping: () => ({ ok: true, files: db ? db.prepare("SELECT count(*) AS count FROM files").get().count : 0 }),
};

parentPort.on("message", message => {
  const reply = (value, error) => parentPort.postMessage({ id: message.id, ...(error ? { error: error.message } : { value }) });
  const operation = operations[message.op];
  if (!operation) return reply(null, new Error(`Unknown index operation: ${message.op}`));
  try { reply(operation(message)); }
  catch (error) { reply(null, error); }
});
