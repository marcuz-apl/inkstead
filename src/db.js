// SQLite holds what files don't suit: the sign-in, settings, saved versions and the search index.
// The entries and search tables are only a copy of the Markdown files, rebuilt at every start.
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { config } from "./config.js";

export const db = new DatabaseSync(join(config.dataDir, "inkstead.db"), { timeout: 5000 });
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, password TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, device TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS failures (client TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS redirects (from_slug TEXT PRIMARY KEY, to_slug TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS versions (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, slug TEXT NOT NULL, saved_at INTEGER NOT NULL, source TEXT NOT NULL, auto INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS versions_of ON versions (kind, slug, id);
  CREATE TABLE IF NOT EXISTS trash (
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, path TEXT NOT NULL, stored TEXT NOT NULL, deleted_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS views (day TEXT NOT NULL, slug TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, slug)) WITHOUT ROWID;

  DROP TABLE IF EXISTS entries;
  DROP TABLE IF EXISTS search;
  CREATE TABLE entries (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, slug TEXT NOT NULL, mtime REAL NOT NULL, size INTEGER NOT NULL, hash TEXT NOT NULL,
    title TEXT NOT NULL, date INTEGER NOT NULL, dated INTEGER NOT NULL DEFAULT 0, draft INTEGER NOT NULL, tags TEXT NOT NULL, image TEXT NOT NULL, image_alt TEXT NOT NULL,
    description TEXT NOT NULL, featured INTEGER NOT NULL DEFAULT 0, more TEXT NOT NULL DEFAULT '{}', body TEXT NOT NULL, html TEXT NOT NULL, error TEXT NOT NULL, UNIQUE (kind, slug));
  CREATE VIRTUAL TABLE search USING fts5(title, tags, body, tokenize = "unicode61 remove_diacritics 2");
`);

// Databases made by version 0.1 lack this column.
if (!db.prepare("SELECT 1 FROM pragma_table_info('versions') WHERE name = 'auto'").get()) db.exec("ALTER TABLE versions ADD COLUMN auto INTEGER NOT NULL DEFAULT 0");

const statements = new Map();
const prepare = (sql) => statements.get(sql) || statements.set(sql, db.prepare(sql)).get(sql);
export const all = (sql, ...args) => prepare(sql).all(...args);
export const get = (sql, ...args) => prepare(sql).get(...args);
export const run = (sql, ...args) => prepare(sql).run(...args);
export function transaction(work) {
  db.exec("BEGIN IMMEDIATE");
  try { const result = work(); db.exec("COMMIT"); return result; }
  catch (e) { db.exec("ROLLBACK"); throw e; }
}
