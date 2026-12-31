// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../store/db', () => ({ getSetting: async (key: string) => settings.get(key) ?? null, deleteSetting: async (key: string) => { settings.delete(key); } }));
import { hasOldKeys, removeOldKeys } from './oldKeys';

const NO_KEYS = { enabled: false, clientId: '', clientSecret: '', redirectUri: '', accessToken: '', accountLabel: '' };
beforeEach(() => { settings.clear(); window.localStorage.clear(); });

it('finds nothing when no key was saved, also when the empty form was', async () => {
  settings.set('user-broker-connections:u1', { upstox: { ...NO_KEYS, enabled: true, accountLabel: 'Main' }, groww: NO_KEYS });
  window.localStorage.setItem('nexus:provider-pref:massive', 'user');
  expect(await hasOldKeys('u1')).toBe(false);
});

it('removes both kinds of old keys and nothing else', async () => {
  settings.set('user-broker-connections:u1', { upstox: { ...NO_KEYS, clientSecret: 'invented' }, groww: NO_KEYS });
  settings.set('user-provider-overrides:u1', { alphaVantageApiKey: 'invented' });
  expect(await hasOldKeys('u1')).toBe(true);
  expect(await hasOldKeys('u2')).toBe(false);
  window.localStorage.setItem('nexus:provider-key:logo_dev', '{"key":"invented"}');
  window.localStorage.setItem('nexus:provider-pref:logo_dev', 'user');
  window.localStorage.setItem('nexus-theme', 'dark');
  expect(await hasOldKeys('u2')).toBe(true);
  await removeOldKeys('u1');
  expect(await hasOldKeys('u1')).toBe(false);
  expect([...settings.keys()]).toEqual(['user-provider-overrides:u1']);
  expect(Object.keys(window.localStorage)).toEqual(['nexus-theme']);
});
