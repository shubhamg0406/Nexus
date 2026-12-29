import { initializeApp, getApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';
import type { FirebaseClientConfig } from '../store/workspaceOwnership';
import { auth as hostedAuth, db as hostedDb, googleProvider as hostedGoogleProvider } from './firebase';
import { createBrowserFirestore } from './firestoreClient';

const SELF_OWNED_APP_NAME = 'nexus-self-owned';

export interface FirebaseRuntime {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  googleProvider: GoogleAuthProvider;
}

function createApp(name: string, config: Record<string, string>): FirebaseApp {
  try {
    return getApp(name);
  } catch {
    return initializeApp(config, name);
  }
}

export function getHostedRuntime(): FirebaseRuntime {
  return {
    app: hostedAuth.app,
    auth: hostedAuth,
    db: hostedDb,
    googleProvider: hostedGoogleProvider,
  };
}

export function createSelfOwnedRuntime(config: FirebaseClientConfig): FirebaseRuntime {
  const app = createApp(SELF_OWNED_APP_NAME, {
    apiKey: config.apiKey,
    authDomain: config.authDomain,
    projectId: config.projectId,
    storageBucket: config.storageBucket,
    messagingSenderId: config.messagingSenderId,
    appId: config.appId,
  });
  const auth = getAuth(app);
  const db = createBrowserFirestore(app);
  const googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });
  return { app, auth, db, googleProvider };
}

export function destroySelfOwnedRuntime(): void {
  try {
    const app = getApp(SELF_OWNED_APP_NAME);
    const auth = getAuth(app);
    auth.signOut().catch(() => {});
  } catch {
  }
}
