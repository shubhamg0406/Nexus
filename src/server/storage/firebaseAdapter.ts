import { FieldValue } from 'firebase-admin/firestore';
import { getFirebaseAdminFirestore } from '../firebaseAdmin.js';
import type { StorageAdapter, BatchWriter } from './adapter.js';
import { DELETE_SENTINEL, isDeleteSentinel, type BatchOperation, type DocumentData } from './documentMerge.js';

// Firestore rejects a batch with more than 500 writes.
const MAX_BATCH_WRITES = 500;

function toFirestoreData(data: DocumentData, keepDeletes: boolean): DocumentData {
  const result: DocumentData = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    if (!isDeleteSentinel(value)) result[key] = value;
    else if (keepDeletes) result[key] = FieldValue.delete();
  }
  return result;
}

function docRef(collection: string, docId: string) {
  return getFirebaseAdminFirestore().collection(collection).doc(docId);
}

export function createFirebaseAdapter(): StorageAdapter {
  return {
    async getDoc<T>(collection: string, docId: string) {
      const snapshot = await docRef(collection, docId).get();
      return snapshot.exists ? (snapshot.data() as T) : null;
    },

    async takeDoc<T>(collection: string, docId: string) {
      const ref = docRef(collection, docId);
      return getFirebaseAdminFirestore().runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists) return null;
        transaction.delete(ref);
        return snapshot.data() as T;
      });
    },

    async setDoc(collection, docId, data, merge) {
      if (merge) await docRef(collection, docId).set(toFirestoreData(data, true), { merge: true });
      else await docRef(collection, docId).set(toFirestoreData(data, false));
    },

    async updateDoc(collection, docId, data) {
      const ref = docRef(collection, docId);
      if ((await ref.get()).exists) await ref.update(toFirestoreData(data, true));
      else await ref.set(toFirestoreData(data, false));
    },

    async deleteDoc(collection, docId) {
      await docRef(collection, docId).delete();
    },

    async queryWhere<T>(collection: string, field: string, op: '==' | 'array-contains', value: unknown) {
      const snapshot = await getFirebaseAdminFirestore().collection(collection).where(field, op, value).get();
      return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as T);
    },

    batch(): BatchWriter {
      const operations: BatchOperation[] = [];
      return {
        set: (collection, docId, data) => void operations.push({ type: 'set', collection, docId, data }),
        delete: (collection, docId) => void operations.push({ type: 'delete', collection, docId }),
        async commit() {
          for (let start = 0; start < operations.length; start += MAX_BATCH_WRITES) {
            const batch = getFirebaseAdminFirestore().batch();
            for (const op of operations.slice(start, start + MAX_BATCH_WRITES)) {
              const ref = docRef(op.collection, op.docId);
              if (op.type === 'set') batch.set(ref, toFirestoreData(op.data, true), { merge: true });
              else batch.delete(ref);
            }
            await batch.commit();
          }
        },
      };
    },

    deleteFieldSentinel: () => DELETE_SENTINEL,

    async ping() {
      try {
        await docRef('_health', '_check').get();
        return true;
      } catch {
        return false;
      }
    },

    async close() {},
  };
}
