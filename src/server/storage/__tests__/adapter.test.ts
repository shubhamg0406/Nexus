import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { createPostgresAdapter } from '../postgresAdapter';
import { createSqliteAdapter } from '../sqliteAdapter';
import type { StorageAdapter } from '../adapter';

type Backend = { adapter: StorageAdapter; stop: () => Promise<void> };

/**
 * TEST_DATABASE_URL points the Postgres run at a real server. Without it the real `pg` driver talks
 * over TCP to PGlite, which is Postgres compiled to WebAssembly and accepts one connection.
 */
async function startPostgres(): Promise<Backend> {
  if (process.env.TEST_DATABASE_URL) {
    const adapter = await createPostgresAdapter(process.env.TEST_DATABASE_URL);
    return { adapter, stop: async () => {} };
  }
  const database = await PGlite.create();
  const server = new PGLiteSocketServer({ db: database, port: 0, host: '127.0.0.1' });
  await server.start();
  const adapter = await createPostgresAdapter(
    `postgres://postgres:postgres@${server.getServerConn()}/postgres`,
    { max: 1 },
  );
  return { adapter, stop: async () => { await server.stop(); await database.close(); } };
}

async function startSqlite(): Promise<Backend> {
  const directory = mkdtempSync(path.join(tmpdir(), 'nexus-sqlite-'));
  const adapter = createSqliteAdapter(path.join(directory, 'nested', 'nexus.db'));
  return { adapter, stop: async () => rmSync(directory, { recursive: true, force: true }) };
}

describe.each([
  ['SQLite', startSqlite],
  ['Postgres', startPostgres],
])('StorageAdapter — %s', (_name, start) => {
  let adapter: StorageAdapter;
  let stop: () => Promise<void>;

  beforeAll(async () => {
    ({ adapter, stop } = await start());
  }, 60_000);

  afterAll(async () => {
    await adapter?.close();
    await stop?.();
  });

  it('ping returns true', async () => {
    await expect(adapter.ping()).resolves.toBe(true);
  });

  it('getDoc returns null for missing doc', async () => {
    const doc = await adapter.getDoc('test_collection', 'nonexistent');
    expect(doc).toBeNull();
  });

  it('setDoc creates a document', async () => {
    await adapter.setDoc('test_collection', 'doc1', { uid: 'user1', name: 'test' });
    const doc = await adapter.getDoc('test_collection', 'doc1');
    expect(doc).not.toBeNull();
    expect((doc as Record<string, unknown>).name).toBe('test');
    expect((doc as Record<string, unknown>).uid).toBe('user1');
  });

  it('setDoc with merge updates existing doc', async () => {
    await adapter.setDoc('test_collection', 'doc_merge', { uid: 'user1', name: 'original' });
    await adapter.setDoc('test_collection', 'doc_merge', { uid: 'user1', extra: 'added' }, true);
    const doc = await adapter.getDoc('test_collection', 'doc_merge');
    expect((doc as Record<string, unknown>).name).toBe('original');
    expect((doc as Record<string, unknown>).extra).toBe('added');
  });

  it('setDoc without merge replaces doc', async () => {
    await adapter.setDoc('test_collection', 'doc_replace', { uid: 'user1', name: 'original' });
    await adapter.setDoc('test_collection', 'doc_replace', { uid: 'user1', name: 'replaced' });
    const doc = await adapter.getDoc('test_collection', 'doc_replace');
    expect((doc as Record<string, unknown>).name).toBe('replaced');
  });

  it('deleteDoc removes document', async () => {
    await adapter.setDoc('test_collection', 'doc_delete', { uid: 'user1' });
    await adapter.deleteDoc('test_collection', 'doc_delete');
    const doc = await adapter.getDoc('test_collection', 'doc_delete');
    expect(doc).toBeNull();
  });

  it('queryWhere returns docs matching uid', async () => {
    await adapter.setDoc('query_uid_test', 'q1', { uid: 'user1', value: 'a' });
    await adapter.setDoc('query_uid_test', 'q2', { uid: 'user2', value: 'b' });
    await adapter.setDoc('query_uid_test', 'q3', { uid: 'user1', value: 'c' });

    const results = await adapter.queryWhere('query_uid_test', 'uid', '==', 'user1');
    expect(results).toHaveLength(2);
    const values = results.map((r: Record<string, unknown>) => r.value);
    expect(values).toContain('a');
    expect(values).toContain('c');
  });

  it('queryWhere with array-contains', async () => {
    await adapter.setDoc('test_list', 'l1', { uid: 'user1', tags: ['a', 'b'] });
    await adapter.setDoc('test_list', 'l2', { uid: 'user1', tags: ['b', 'c'] });
    await adapter.setDoc('test_list', 'l3', { uid: 'user2', tags: ['a'] });

    const results = await adapter.queryWhere('test_list', 'tags', 'array-contains', 'a');
    expect(results).toHaveLength(2);
  });

  it('batch set creates multiple docs atomically', async () => {
    const batch = adapter.batch();
    batch.set('batch_test', 'b1', { uid: 'user1', val: 1 });
    batch.set('batch_test', 'b2', { uid: 'user1', val: 2 });
    batch.set('batch_test', 'b3', { uid: 'user2', val: 3 });
    await batch.commit();

    const doc1 = await adapter.getDoc('batch_test', 'b1');
    const doc2 = await adapter.getDoc('batch_test', 'b2');
    const doc3 = await adapter.getDoc('batch_test', 'b3');
    expect(doc1).not.toBeNull();
    expect(doc2).not.toBeNull();
    expect(doc3).not.toBeNull();
  });

  it('batch delete removes docs', async () => {
    const batch = adapter.batch();
    batch.delete('batch_test', 'b1');
    batch.delete('batch_test', 'b2');
    await batch.commit();

    const doc1 = await adapter.getDoc('batch_test', 'b1');
    const doc2 = await adapter.getDoc('batch_test', 'b2');
    expect(doc1).toBeNull();
    expect(doc2).toBeNull();
  });

  it('updateDoc merges data', async () => {
    await adapter.setDoc('update_test', 'u1', { uid: 'user1', name: 'hello' });
    await adapter.updateDoc('update_test', 'u1', { extra: 'world' });
    const doc = await adapter.getDoc('update_test', 'u1');
    expect((doc as Record<string, unknown>).name).toBe('hello');
    expect((doc as Record<string, unknown>).extra).toBe('world');
  });

  it('updateDoc creates doc if not exists', async () => {
    await adapter.updateDoc('update_test', 'u2', { uid: 'user1', name: 'new' });
    const doc = await adapter.getDoc('update_test', 'u2');
    expect(doc).not.toBeNull();
    expect((doc as Record<string, unknown>).name).toBe('new');
  });

  it('deleteFieldSentinel is removed on setDoc', async () => {
    await adapter.setDoc('sentinel_test', 's1', { uid: 'user1', name: 'hello', secret: 'keep' });
    const sentinel = adapter.deleteFieldSentinel();
    await adapter.setDoc('sentinel_test', 's1', { uid: 'user1', secret: sentinel } as unknown as Record<string, unknown>, true);
    const doc = await adapter.getDoc('sentinel_test', 's1');
    expect((doc as Record<string, unknown>).name).toBe('hello');
    expect((doc as Record<string, unknown>).secret).toBeUndefined();
  });

  it('batch set merges a partial update and keeps the uid searchable', async () => {
    await adapter.setDoc('batch_merge', 'h1', { uid: 'user1', name: 'keep', isActive: true });
    const batch = adapter.batch();
    batch.set('batch_merge', 'h1', { isActive: false });
    await batch.commit();
    expect(await adapter.getDoc('batch_merge', 'h1')).toEqual({ uid: 'user1', name: 'keep', isActive: false });
    expect(await adapter.queryWhere('batch_merge', 'uid', '==', 'user1')).toHaveLength(1);
  });

  it('merge keeps the uid index in step when the uid arrives later', async () => {
    await adapter.setDoc('late_uid', 'd1', { name: 'x' });
    await adapter.setDoc('late_uid', 'd1', { uid: 'user9' }, true);
    expect(await adapter.queryWhere('late_uid', 'uid', '==', 'user9')).toHaveLength(1);
  });

  it('merges nested maps on set and replaces them on update, as Firestore does', async () => {
    await adapter.setDoc('nested', 'n1', { metrics: { a: 1, b: 2 } });
    await adapter.setDoc('nested', 'n1', { metrics: { b: 3 } }, true);
    expect(await adapter.getDoc('nested', 'n1')).toEqual({ metrics: { a: 1, b: 3 } });
    await adapter.updateDoc('nested', 'n1', { metrics: { c: 4 } });
    expect(await adapter.getDoc('nested', 'n1')).toEqual({ metrics: { c: 4 } });
  });

  it('takeDoc returns a document once only, even when called concurrently', async () => {
    await adapter.setDoc('take', 't1', { uid: 'user1', nonce: 'n' });
    const results = await Promise.all([1, 2, 3].map(() => adapter.takeDoc('take', 't1')));
    expect(results.filter(Boolean)).toEqual([{ uid: 'user1', nonce: 'n' }]);
    expect(await adapter.getDoc('take', 't1')).toBeNull();
  });

  it('does not lose concurrent merges to one document', async () => {
    await Promise.all(
      Array.from({ length: 12 }, (_, index) => adapter.setDoc('race', 'r1', { [`field${index}`]: index }, true)),
    );
    expect(Object.keys((await adapter.getDoc('race', 'r1'))!)).toHaveLength(12);
  });

  it('rolls the whole batch back when one write fails', async () => {
    const circular: Record<string, unknown> = { uid: 'user1' };
    circular.self = [circular];
    const batch = adapter.batch();
    batch.set('atomic', 'a1', { uid: 'user1' });
    batch.set('atomic', 'a2', circular);
    await expect(batch.commit()).rejects.toThrow();
    expect(await adapter.getDoc('atomic', 'a1')).toBeNull();
    expect(await adapter.ping()).toBe(true);
  });
});

describe('persistence and startup errors', () => {
  it('SQLite creates the folder and keeps data after a restart', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'nexus-sqlite-'));
    const file = path.join(directory, 'data', 'nexus.db');
    try {
      const first = createSqliteAdapter(file);
      await first.setDoc('c', 'd', { value: 1 });
      await first.close();
      expect(existsSync(file)).toBe(true);
      const second = createSqliteAdapter(file);
      expect(await second.getDoc('c', 'd')).toEqual({ value: 1 });
      await second.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('Postgres reports an unreachable server instead of starting', async () => {
    await expect(createPostgresAdapter('postgres://nexus:nexus@127.0.0.1:1/nexus')).rejects.toThrow(/Failed to initialize Postgres/);
  });
});
