import React, { createContext, useContext, useEffect, useMemo, useState, useRef } from 'react';
import type { User } from 'firebase/auth';
import { getRedirectResult, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut as firebaseSignOut } from 'firebase/auth';
import { auth as hostedAuth, isFirebaseConfigured, googleProvider as hostedGoogleProvider } from '../lib/firebase';
import { WorkspaceContext } from '../lib/WorkspaceContext';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  runtime: 'hosted' | 'selfOwned';
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const workspace = useContext(WorkspaceContext);
  const auth = workspace?.auth ?? hostedAuth;
  const googleProvider = workspace?.googleProvider ?? hostedGoogleProvider;

  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const prevAuthRef = useRef(auth);

  useEffect(() => {
    if (prevAuthRef.current !== auth) {
      setLoading(true);
      setUser(null);
      setAuthError(null);
      prevAuthRef.current = auth;
    }

    void getRedirectResult(auth).catch((error: unknown) => {
      setAuthError(getAuthErrorMessage(error));
    });

    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setLoading(false);
    });

    return unsubscribe;
  }, [auth]);

  const value = useMemo<AuthContextType>(() => ({
    user,
    loading,
    authError,
    runtime: auth === hostedAuth ? 'hosted' : 'selfOwned',
    signInWithGoogle: async () => {
      setAuthError(null);
      if (auth === hostedAuth && !isFirebaseConfigured) {
        setAuthError('Sign-in is not set up on this server. Add the NEXT_PUBLIC_FIREBASE_* settings and rebuild.');
        return;
      }
      try {
        await signInWithPopup(auth, googleProvider);
      } catch (error) {
        const code = getErrorCode(error);
        // The user closed the popup or started another one: not a failure, and no reason to leave the page.
        if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return;
        if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
          try {
            await signInWithRedirect(auth, googleProvider);
          } catch (redirectError) {
            setAuthError(getAuthErrorMessage(redirectError));
          }
          return;
        }
        setAuthError(getAuthErrorMessage(error));
      }
    },
    logout: async () => {
      setAuthError(null);
      await firebaseSignOut(auth);
      if (auth !== hostedAuth) {
        await firebaseSignOut(hostedAuth);
      }
    },
  }), [user, loading, authError, auth, googleProvider]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

function getErrorCode(error: unknown) {
  if (error && typeof error === 'object' && 'code' in error) {
    return String((error as { code?: string }).code);
  }
  return '';
}

function getAuthErrorMessage(error: unknown) {
  const code = getErrorCode(error);
  if (code === 'auth/unauthorized-domain') {
    return 'This domain is not authorized in Firebase Auth. Add this domain to Authorized domains in Firebase Console.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Google sign-in is not enabled in Firebase Authentication. Enable the Google provider in Firebase Console.';
  }
  if (code === 'auth/popup-blocked') {
    return 'The browser blocked the Google sign-in popup.';
  }
  if (error instanceof Error) {
    return error.message;
  }
  return 'Google sign-in failed.';
}
