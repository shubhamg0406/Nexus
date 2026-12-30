import type { FirebaseApp } from 'firebase/app';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';

/**
 * Firestore with an offline cache shared between tabs. Falls back to the in-memory cache when the
 * browser has no IndexedDB (private windows, embedded browsers) or Firestore is already running.
 */
export function createBrowserFirestore(app: FirebaseApp, options: { persistent?: boolean } = {}): Firestore {
  const { persistent = true } = options;
  if (!persistent || typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return getFirestore(app);
  }

  try {
    return initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
  } catch (error) {
    console.warn('Offline cache is unavailable; continuing without it.', error);
    return getFirestore(app);
  }
}
