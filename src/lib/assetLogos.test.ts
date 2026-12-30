import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Asset } from '../store/db';
import { normalizeTickerForLogoDev } from './assetLogos';

describe('listLogos', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  const asset = (extra: Partial<Asset>) => ({ id: 'a', name: 'Sample', quantity: 1, costBasis: 1, currency: 'CAD', owner: 'Alex', country: 'Canada', assetClass: 'Cash', autoUpdate: false, ...extra }) as Asset;
  const load = async (key: string) => { vi.stubEnv('VITE_LOGO_DEV_PUBLISHABLE_KEY', key); vi.resetModules(); return (await import('./assetLogos')).listLogos; };

  it('tries its own logo, then the chosen picture, and tells the logo service about no bank or broker', async () => {
    const listLogos = await load('pk_test');
    const names = (extra: Partial<Asset>, chosen?: string, withPlaces?: boolean) => listLogos(asset(extra), chosen, withPlaces).map((url) => url.replace(/^https:\/\/img\.logo\.dev\/|\?.*$/g, ''));
    expect(names({ ticker: 'TSX:VFV', assetClass: 'ETF', holdingPlatform: 'Questrade' }, 'data:mine')).toEqual(['ticker/VFV.TO', 'data:mine']);
    expect(names({ holdingPlatform: 'CIBC' }, 'data:mine')).toEqual(['data:mine']);
    expect(names({ holdingPlatform: 'CIBC' })).toEqual([]);
    // With the switch on.
    expect(names({ holdingPlatform: 'CIBC' }, 'data:mine', true)).toEqual(['data:mine', 'cibc.com']);
    // The name of a place that is not in the list is never sent, nor that of a home or gold.
    expect(names({ holdingPlatform: 'Example Bank' }, undefined, true)).toEqual([]);
    expect(names({ holdingPlatform: 'CIBC', assetClass: 'Gold' }, undefined, true)).toEqual([]);
  });

  it('asks no logo service without a key', async () => {
    const listLogos = await load('');
    expect(listLogos(asset({ ticker: 'VFV', holdingPlatform: 'CIBC' }), 'data:mine')).toEqual(['data:mine']);
  });
});

describe('normalizeTickerForLogoDev', () => {
  it('uses Logo.dev exchange shortcodes', () => {
    expect(normalizeTickerForLogoDev('NASDAQ:AAPL')).toBe('AAPL');
    expect(normalizeTickerForLogoDev('NYSE:SHOP')).toBe('SHOP');
    expect(normalizeTickerForLogoDev('XIC:TO')).toBe('XIC.TO');
    expect(normalizeTickerForLogoDev('TSX:VFV')).toBe('VFV.TO');
    expect(normalizeTickerForLogoDev('CVE:PNG')).toBe('PNG.V');
    expect(normalizeTickerForLogoDev('NSE:HDFCBANK')).toBe('HDFCBANK.IN');
    expect(normalizeTickerForLogoDev('RELIANCE.NS')).toBe('RELIANCE.IN');
  });

  it('keeps unsupported Bombay listings on the local fallback', () => {
    expect(normalizeTickerForLogoDev('BOM:500325')).toBe('');
    expect(normalizeTickerForLogoDev('500325.BO')).toBe('');
  });
});
