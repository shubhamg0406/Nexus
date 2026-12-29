import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getMissingFirebaseKeys, isMockMode, resolveFirebaseDataNamespace } from './env';
import { createBrowserFirestore } from './firestoreClient';

export const isFirebaseConfigured = isMockMode() || getMissingFirebaseKeys().length === 0;

const firebaseConfig = {
  // getAuth() throws at import time on an empty key, which would blank the landing page, the docs
  // and mock mode. The placeholder lets the app load; sign-in then reports the missing setup.
  apiKey: import.meta.env.NEXT_PUBLIC_FIREBASE_API_KEY || 'firebase-not-configured',
  authDomain: import.meta.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'firebase-not-configured',
  storageBucket: import.meta.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = createBrowserFirestore(app, { persistent: isFirebaseConfigured && !isMockMode() });
export const googleProvider = new GoogleAuthProvider();
export const firebaseDataNamespace = resolveFirebaseDataNamespace();

googleProvider.setCustomParameters({
  prompt: 'select_account',
});

export const defaultPortfolioId = import.meta.env.NEXT_PUBLIC_FIREBASE_PORTFOLIO_ID || 'default-portfolio';
