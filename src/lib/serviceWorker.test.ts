// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { showNewVersions } from './serviceWorker';

let worker: EventTarget & { controller: object | null };
const reload = vi.fn();
const takeOver = () => worker.dispatchEvent(new Event('controllerchange'));
const notice = () => document.getElementById('nexus-new-version');

beforeEach(() => {
  reload.mockClear();
  sessionStorage.clear();
  document.body.innerHTML = '';
  worker = Object.assign(new EventTarget(), { controller: {} });
  vi.stubGlobal('navigator', { serviceWorker: worker });
});
afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });

it('reloads an untouched page once when a new version takes over', () => {
  showNewVersions(reload);
  takeOver();
  expect(reload).toHaveBeenCalledOnce();
  expect(notice()).toBeNull();
  takeOver();
  expect(reload).toHaveBeenCalledOnce();
  expect(notice()).not.toBeNull();
});

it.each(['pointerdown', 'keydown', 'input', 'drop'])('offers a button instead after %s', (event) => {
  showNewVersions(reload);
  document.body.dispatchEvent(new Event(event, { bubbles: true }));
  takeOver();
  takeOver();
  expect(reload).not.toHaveBeenCalled();
  expect(document.querySelectorAll('#nexus-new-version')).toHaveLength(1);
  expect(notice()!.textContent).toBe('New version ready.Reload');
  notice()!.querySelector('button')!.click();
  expect(reload).toHaveBeenCalledOnce();
});

it('keeps the result of an Upstox sign-in on screen', () => {
  window.history.replaceState({}, '', '/?upstox=connected');
  showNewVersions(reload);
  takeOver();
  expect(reload).not.toHaveBeenCalled();
  expect(notice()).not.toBeNull();
});

it('does nothing on the very first visit', () => {
  worker.controller = null;
  showNewVersions(reload);
  takeOver();
  expect(reload).not.toHaveBeenCalled();
  expect(notice()).toBeNull();
  takeOver();
  expect(reload).toHaveBeenCalledOnce();
});
