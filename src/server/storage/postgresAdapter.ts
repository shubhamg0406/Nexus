import type { Pool, PoolClient, PoolConfig } from 'pg';
import { createRequire } from 'node:module';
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

// Arbitrary constant: serialises schema creation when several app instances start together.
const SCHEMA_LOCK_ID = 7_276_001;

type Row = { id: string; data: DocumentData };

function createPool(connectionString: string, options: PoolConfig): Pool {
  let PgPool: new (config: PoolConfig) => Pool;
  try {
    ({ Pool: PgPool } = _require('pg'));
  } catch {
    throw new Error('Failed to load the Postgres driver. Install it with: npm install pg');
  }
  const pool = new PgPool({ connectionString, max: 10, connectionTimeoutMillis: 10_000, ...options });
  // Without a listener, an idle connection dropped by the server would crash the process.
  pool.on('error', (error) => console.error('Postgres idle connection error:', error.message));
  return pool;
}

async function inTransaction<T>(pool: Pool, run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    client.release();
    return result;
  } catch (error) {
    const rollbackError = await client.query('ROLLBACK').then(() => undefined, (err: Error) => err);
    client.release(rollbackError);
    throw error;
  }
}

async function ensureSchema(pool: Pool) {
  await inTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [SCHEMA_LOCK_ID]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS collections (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        uid TEXT,
        data JSONB NOT NULL DEFAULT '{}',
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        PRIMARY KEY (collection, id)
      )
    `);
    await client.query('CREATE INDEX IF NOT EXISTS idx_collections_uid ON collections(collection, uid)');
  });
}

async function write(client: PoolClient, collection: string, docId: string, data: DocumentData, mode: WriteMode) {
  const timestamp = Date.now();
  // Create the row first so FOR UPDATE always has something to lock, even for a new document.
  await client.query(
    `INSERT INTO collections (collection, id, data, created_at, updated_at) VALUES ($1, $2, '{}', $3, $3)
     ON CONFLICT (collection, id) DO NOTHING`,
    [collection, docId, timestamp],
  );
  const { rows } = await client.query<Row>(
    'SELECT id, data FROM collections WHERE collection = $1 AND id = $2 FOR UPDATE',
    [collection, docId],
  );
  const next = applyWrite(rows[0]?.data ?? null, data, mode);
  await client.query(
    'UPDATE collections SET uid = $1, data = $2, updated_at = $3 WHERE collection = $4 AND id = $5',
    [readUid(next), JSON.stringify(next), timestamp, collection, docId],
  );
}

/** Connects and creates the table before resolving, so a bad DATABASE_URL fails at startup. */
export async function createPostgresAdapter(
  connectionString: string,
  options: PoolConfig = {},
): Promise<StorageAdapter> {
  const pool = createPool(connectionString, options);
  try {
    await ensureSchema(pool);
  } catch (error) {
    await pool.end().catch(() => undefined);
    throw new Error(`Failed to initialize Postgres: ${error instanceof Error ? error.message : String(error)}`);
  }

  return {
    async getDoc<T>(collection: string, docId: string) {
      const { rows } = await pool.query<Row>('SELECT id, data FROM collections WHERE collection = $1 AND id = $2', [collection, docId]);
      return (rows[0]?.data ?? null) as T | null;
    },

    async takeDoc<T>(collection: string, docId: string) {
      const { rows } = await pool.query<Row>('DELETE FROM collections WHERE collection = $1 AND id = $2 RETURNING id, data', [collection, docId]);
      return (rows[0]?.data ?? null) as T | null;
    },

    async setDoc(collection, docId, data, merge) {
      await inTransaction(pool, (client) => write(client, collection, docId, data, merge ? 'merge' : 'replace'));
    },

    async updateDoc(collection, docId, data) {
      await inTransaction(pool, (client) => write(client, collection, docId, data, 'update'));
    },

    async deleteDoc(collection, docId) {
      await pool.query('DELETE FROM collections WHERE collection = $1 AND id = $2', [collection, docId]);
    },

    async queryWhere<T>(collection: string, field: string, op: '==' | 'array-contains', value: unknown) {
      const byUid = field === 'uid' && op === '==';
      const { rows } = byUid
        ? await pool.query<Row>('SELECT id, data FROM collections WHERE collection = $1 AND uid = $2', [collection, value])
        : await pool.query<Row>('SELECT id, data FROM collections WHERE collection = $1', [collection]);
      return rows
        .map((row): DocumentData => ({ id: row.id, ...row.data }))
        .filter((doc) => byUid || matchesFilter(doc, field, op, value)) as T[];
    },

    batch(): BatchWriter {
      const operations: BatchOperation[] = [];
      return {
        set: (collection, docId, data) => void operations.push({ type: 'set', collection, docId, data }),
        delete: (collection, docId) => void operations.push({ type: 'delete', collection, docId }),
        commit: () => inTransaction(pool, async (client) => {
          // Lock rows in one order in every batch, so two concurrent batches cannot deadlock.
          const ordered = operations
            .map((op, index) => ({ op, index, key: `${op.collection}/${op.docId}` }))
            .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.index - b.index));
          for (const { op } of ordered) {
            if (op.type === 'set') await write(client, op.collection, op.docId, op.data, 'merge');
            else await client.query('DELETE FROM collections WHERE collection = $1 AND id = $2', [op.collection, op.docId]);
          }
        }),
      };
    },

    deleteFieldSentinel: () => DELETE_SENTINEL,

    async ping() {
      try {
        await pool.query('SELECT 1');
        return true;
      } catch {
        return false;
      }
    },

    async close() {
      await pool.end();
    },
  };
}
