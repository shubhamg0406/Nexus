// @vitest-environment happy-dom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const firebase = vi.hoisted(() => ({
  auth: { config: { authDomain: 'project.firebaseapp.com' } },
  popup: vi.fn(),
  redirect: vi.fn(),
}));
vi.mock('../lib/firebase', () => ({ auth: firebase.auth, isFirebaseConfigured: true, googleProvider: {} }));
vi.mock('firebase/auth', () => ({
  getRedirectResult: async () => null,
  onAuthStateChanged: (_auth: unknown, next: (user: null) => void) => { next(null); return () => {}; },
  signInWithPopup: firebase.popup,
  signInWithRedirect: firebase.redirect,
  signOut: vi.fn(),
}));

import { AuthProvider, useAuth } from './AuthContext';

const STOPPED = 'Your browser or an ad blocker stopped the Google window. Allow pop-ups for this site, then try again.';
const realOpen = window.open;

function Button() {
  const { authError, signInWithGoogle } = useAuth();
  return <><button onClick={() => void signInWithGoogle()}>Sign in</button><p data-testid="error">{authError}</p></>;
}
async function signIn() {
  render(<AuthProvider><Button /></AuthProvider>);
  await act(async () => { fireEvent.click(screen.getByRole('button')); });
  return screen.getByTestId('error').textContent;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  firebase.auth.config.authDomain = 'project.firebaseapp.com';
});
afterEach(() => { cleanup(); window.open = realOpen; });

it('explains it when an ad blocker has removed window.open, without a redirect that cannot work', async () => {
  window.open = undefined as unknown as typeof window.open;
  firebase.popup.mockRejectedValue(new TypeError('window.open is not a function'));
  expect(await signIn()).toBe(STOPPED);
  expect(firebase.redirect).not.toHaveBeenCalled();
});

it('explains it when the window is blocked', async () => {
  firebase.popup.mockRejectedValue({ code: 'auth/popup-blocked' });
  expect(await signIn()).toBe(STOPPED);
  expect(firebase.redirect).not.toHaveBeenCalled();
});

it('uses the redirect when sign-in runs on the same site as the app', async () => {
  firebase.auth.config.authDomain = window.location.host;
  firebase.popup.mockRejectedValue({ code: 'auth/popup-blocked' });
  expect(await signIn()).toBe('');
  expect(firebase.redirect).toHaveBeenCalledOnce();
});

it('says nothing when the person closes the window', async () => {
  firebase.popup.mockRejectedValue({ code: 'auth/popup-closed-by-user' });
  expect(await signIn()).toBe('');
});

it('never shows the technical text of another failure', async () => {
  firebase.popup.mockRejectedValue(new Error('Cannot read properties of undefined\n at x.js:1'));
  expect(await signIn()).toBe('Google sign-in did not work. Try again.');
  cleanup();
  firebase.popup.mockRejectedValue(Object.assign(new Error('Firebase: Error'), { code: 'auth/internal-error' }));
  expect(await signIn()).toBe('Google sign-in did not work. Try again. (auth/internal-error)');
});
