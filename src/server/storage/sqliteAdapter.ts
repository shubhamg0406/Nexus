import type Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { StorageAdapter, BatchWriter } from './adapter.js';
import {
  applyWrite,
  DELETE_SENTINEL,
  matchesFilter,
  readUid,
  type BatchOperation,
  type DocumentData,
  type WriteMode,
} from './documentMerge.js';

const _require = createRequire(import.meta.url);

type Row = { id: string; data: string };

function openDatabase(dbPath: string): Database.Database {
  try {
    if (dbPath !== ':memory:') {
      mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    const BetterSqlite3 = _require('better-sqlite3');
    const db: Database.Database = new BetterSqlite3(dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('busy_timeout = 5000');
    db.exec(`
      CREATE TABLE IF NOT EXISTS collections (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        uid TEXT,
        data TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (collection, id)
      );
      CREATE INDEX IF NOT EXISTS idx_collections_uid ON collections(collection, uid);
    `);
    return db;
  } catch (err) {
    throw new Error(`Failed to initialize SQLite at ${dbPath}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function createSqliteAdapter(dbPath: string): StorageAdapter {
  const db = openDatabase(dbPath);
  const selectOne = db.prepare('SELECT id, data FROM collections WHERE collection = ? AND id = ?');
  const selectAll = db.prepare('SELECT id, data FROM collections WHERE collection = ?');
  const selectByUid = db.prepare('SELECT id, data FROM collections WHERE collection = ? AND uid = ?');
  const removeOne = db.prepare('DELETE FROM collections WHERE collection = ? AND id = ?');
  const upsert = db.prepare(`
    INSERT INTO collections (collection, id, uid, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (collection, id) DO UPDATE SET uid = excluded.uid, data = excluded.data, updated_at = excluded.updated_at
  `);

  function read(collection: string, docId: string): DocumentData | null {
    const row = selectOne.get(collection, docId) as Row | undefined;
    return row ? (JSON.parse(row.data) as DocumentData) : null;
  }

  function write(collection: string, docId: string, data: DocumentData, mode: WriteMode) {
    const next = applyWrite(mode === 'replace' ? null : read(collection, docId), data, mode);
    const timestamp = Date.now();
    upsert.run(collection, docId, readUid(next), JSON.stringify(next), timestamp, timestamp);
  }

  // `immediate` takes the write lock before reading, so a second process cannot interleave.
  const writeOne = db.transaction(write);
  const takeOne = db.transaction((collection: string, docId: string) => {
    const doc = read(collection, docId);
    if (doc) removeOne.run(collection, docId);
    return doc;
  });
  const writeMany = db.transaction((operations: BatchOperation[]) => {
    for (const op of operations) {
      if (op.type === 'set') write(op.collection, op.docId, op.data, 'merge');
      else removeOne.run(op.collection, op.docId);
    }
  });

  return {
    async getDoc<T>(collection: string, docId: string) {
      return read(collection, docId) as T | null;
    },

    async takeDoc<T>(collection: string, docId: string) {
      return takeOne.immediate(collection, docId) as T | null;
    },

    async setDoc(collection, docId, data, merge) {
      writeOne.immediate(collection, docId, data, merge ? 'merge' : 'replace');
    },

    async updateDoc(collection, docId, data) {
      writeOne.immediate(collection, docId, data, 'update');
    },

    async deleteDoc(collection, docId) {
      removeOne.run(collection, docId);
    },

    async queryWhere<T>(collection: string, field: string, op: '==' | 'array-contains', value: unknown) {
      const byUid = field === 'uid' && op === '==';
      const rows = (byUid ? selectByUid.all(collection, value) : selectAll.all(collection)) as Row[];
      return rows
        .map((row): DocumentData => ({ id: row.id, ...JSON.parse(row.data) }))
        .filter((doc) => byUid || matchesFilter(doc, field, op, value)) as T[];
    },

    batch(): BatchWriter {
      const operations: BatchOperation[] = [];
      return {
        set: (collection, docId, data) => void operations.push({ type: 'set', collection, docId, data }),
        delete: (collection, docId) => void operations.push({ type: 'delete', collection, docId }),
        commit: async () => writeMany.immediate(operations),
      };
    },

    deleteFieldSentinel: () => DELETE_SENTINEL,

    async ping() {
      try {
        db.prepare('SELECT 1').get();
        return true;
      } catch {
        return false;
      }
    },

    async close() {
      db.close();
    },
  };
}
