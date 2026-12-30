import type { StorageAdapter, StorageDriver } from './adapter.js';
import { createFirebaseAdapter } from './firebaseAdapter.js';

const DRIVERS: readonly StorageDriver[] = ['firebase', 'sqlite', 'postgres'];

let _adapter: StorageAdapter | null = null;
let _pending: Promise<StorageAdapter> | null = null;

export function getStorageDriver(): StorageDriver {
  const value = (process.env.NEXUS_STORAGE_DRIVER || 'firebase').trim().toLowerCase();
  if (!DRIVERS.includes(value as StorageDriver)) {
    throw new Error(`Unknown NEXUS_STORAGE_DRIVER '${value}'. Use one of: ${DRIVERS.join(', ')}.`);
  }
  return value as StorageDriver;
}

async function createAdapter(): Promise<StorageAdapter> {
  switch (getStorageDriver()) {
    case 'sqlite': {
      const { createSqliteAdapter } = await import('./sqliteAdapter.js');
      return createSqliteAdapter(process.env.SQLITE_PATH?.trim() || './data/nexus.db');
    }
    case 'postgres': {
      const databaseUrl = process.env.DATABASE_URL?.trim();
      if (!databaseUrl) {
        throw new Error('DATABASE_URL is required when NEXUS_STORAGE_DRIVER=postgres');
      }
      const { createPostgresAdapter } = await import('./postgresAdapter.js');
      return createPostgresAdapter(databaseUrl);
    }
    default:
      return createFirebaseAdapter();
  }
}

export async function getStorageAdapterAsync(): Promise<StorageAdapter> {
  if (_adapter) return _adapter;
  _pending ??= createAdapter();
  try {
    _adapter = await _pending;
    return _adapter;
  } finally {
    _pending = null;
  }
}

export function getStorageAdapter(): StorageAdapter {
  if (_adapter) return _adapter;

  const driver = getStorageDriver();
  if (driver !== 'firebase') {
    throw new Error(
      `Storage driver '${driver}' requires async initialization. Use getStorageAdapterAsync() instead.`,
    );
  }

  _adapter = createFirebaseAdapter();
  return _adapter;
}

export async function closeStorage(): Promise<void> {
  const adapter = _adapter;
  _adapter = null;
  await adapter?.close();
}

export { type StorageAdapter, type StorageDriver } from './adapter.js';
