import { backup, DatabaseSync } from 'node:sqlite'
import type { SQLInputValue, StatementSync } from 'node:sqlite'

// Seul module qui connaît node:sqlite : son API n'est pas encore déclarée stable.

const MIGRATIONS = [
  `CREATE TABLE pages (
     id TEXT PRIMARY KEY,
     parent_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
     title TEXT NOT NULL,
     icon TEXT,
     favorite INTEGER NOT NULL DEFAULT 0,
     position INTEGER NOT NULL,
     blocks TEXT NOT NULL,
     revision INTEGER NOT NULL DEFAULT 1,
     updated_at INTEGER NOT NULL,
     opened_at INTEGER,
     trashed_at INTEGER,
     trash_root TEXT
   );
   CREATE INDEX pages_parent ON pages(parent_id, position);
   CREATE TABLE links (
     source_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
     target_id TEXT NOT NULL,
     PRIMARY KEY (source_id, target_id)
   ) WITHOUT ROWID;
   CREATE INDEX links_target ON links(target_id);`,

  // entries.id croît à chaque réindexation : l'ordre des id est donc celui des dernières modifications.
  // Les index ne gardent pas le texte (content=''), déjà présent dans entries.
  `CREATE TABLE entries (
     id INTEGER PRIMARY KEY,
     page_id TEXT NOT NULL UNIQUE,
     title TEXT NOT NULL,
     folded_title TEXT NOT NULL,
     body TEXT NOT NULL,
     block_ids TEXT NOT NULL
   );
   CREATE INDEX entries_title ON entries(folded_title);
   CREATE VIRTUAL TABLE fts_folded USING fts5(title, body, content='', contentless_delete=1, tokenize='trigram case_sensitive 1');
   CREATE VIRTUAL TABLE fts_exact USING fts5(title, body, content='', contentless_delete=1, tokenize='trigram case_sensitive 1');
   CREATE VIRTUAL TABLE fts_words USING fts5(title, body, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 0', prefix='1 2');`,

  `CREATE VIRTUAL TABLE vocabulary USING fts5vocab(fts_words, 'row');`,

  `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
   CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL) WITHOUT ROWID;`,

  // doc est la source; title, icon, favorite et blocks en sont déduits. Vide tant que la page n'a pas été ouverte.
  `ALTER TABLE pages ADD COLUMN doc BLOB;
   ALTER TABLE pages ADD COLUMN epoch TEXT;`,
]

export class Db {
  readonly raw: DatabaseSync
  #statements = new Map<string, StatementSync>()
  #depth = 0

  constructor(path: string) {
    this.raw = new DatabaseSync(path)
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
    this.#migrate()
  }

  #migrate(): void {
    const version = this.get<{ user_version: number }>('PRAGMA user_version')!.user_version
    if (version > MIGRATIONS.length) throw new Error('Base créée par une version plus récente du Facteur')
    for (let i = version; i < MIGRATIONS.length; i++) {
      this.tx(() => this.raw.exec(`${MIGRATIONS[i]}; PRAGMA user_version = ${i + 1};`))
    }
  }

  #prepare(sql: string): StatementSync {
    let statement = this.#statements.get(sql)
    if (!statement) this.#statements.set(sql, (statement = this.raw.prepare(sql)))
    return statement
  }

  get<T>(sql: string, ...args: SQLInputValue[]): T | undefined {
    return this.#prepare(sql).get(...args) as T | undefined
  }

  all<T>(sql: string, ...args: SQLInputValue[]): T[] {
    return this.#prepare(sql).all(...args) as T[]
  }

  /** Requête préparée à chaque appel : deux lectures ouvertes sur une même requête partagée s'invalideraient. */
  iterate<T>(sql: string, ...args: SQLInputValue[]): Iterable<T> {
    return this.raw.prepare(sql).iterate(...args) as Iterable<T>
  }

  run(sql: string, ...args: SQLInputValue[]): number {
    return Number(this.#prepare(sql).run(...args).changes)
  }

  /** Un appel imbriqué rejoint la transaction en cours : tout réussit ou tout est annulé. */
  tx<T>(fn: () => T): T {
    if (this.#depth > 0) return fn()
    this.raw.exec('BEGIN IMMEDIATE')
    this.#depth++
    try {
      const result = fn()
      this.raw.exec('COMMIT')
      return result
    } catch (error) {
      this.raw.exec('ROLLBACK')
      throw error
    } finally {
      this.#depth--
    }
  }

  /** Copie cohérente, même si des écritures ont lieu pendant ce temps. */
  async backupTo(path: string): Promise<void> {
    await backup(this.raw, path)
  }

  close(): void {
    this.#statements.clear()
    this.raw.close()
  }
}

/** Lance une erreur si le fichier n'est pas une base du Facteur intacte. */
export function checkDatabase(path: string): void {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const result = db.prepare('PRAGMA quick_check').get() as { quick_check: string }
    if (result.quick_check !== 'ok') throw new Error('Base de données endommagée')
    db.prepare('SELECT count(*) FROM pages').get()
  } finally {
    db.close()
  }
}

export const openDb = (path: string): Db => new Db(path)
