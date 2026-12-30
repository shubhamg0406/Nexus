import { describe, expect, it } from 'vitest';
import type { Asset } from '../store/db';
import { getPlatform } from './platforms';
import { checkSeen, planSeen, toSeen } from './screenshotPlan';

const NOW = Date.UTC(2026, 11, 1);
const person = { label: 'Alex', name: 'Alex', aliases: ['Alex'], hasHoldings: true };
const platform = getPlatform('Webull');
const fund: Asset = { id: 'fund', name: 'Example Fund', ticker: 'TSE:EXMPL', quantity: 10, costBasis: 200, currentPrice: 25, currency: 'CAD', owner: 'Alex', country: 'Canada', assetClass: 'TFSA', autoUpdate: true };
const plot: Asset = { ...fund, id: 'plot', name: 'Example Notes', ticker: '', quantity: 4, costBasis: 400, currentPrice: 100, autoUpdate: false };
const plan = (rows: ReturnType<typeof toSeen>) => planSeen({ rows, holdings: [fund, plot], person, platform, now: NOW });

describe('holdings read from a picture', () => {
  it('changes a saved holding instead of adding it again, and keeps its own price', () => {
    const rows = toSeen([{ name: 'EXMPL fund', ticker: 'EXMPL.TO', quantity: 12, price: 26 }], [fund, plot]);
    expect(rows[0].sameAs).toBe('fund');
    expect(plan(rows)).toMatchObject([{ kind: 'quantity', before: fund, after: { id: 'fund', quantity: 12, currentPrice: 25, costBasis: 250 } }]);
  });

  it('adds a purchase to what is there', () => {
    const rows = toSeen([{ name: 'Example Fund', quantity: 2, price: 30, currency: 'CAD' }], [fund]).map((row) => ({ ...row, isPurchase: true }));
    expect(plan(rows)[0].after).toMatchObject({ quantity: 12, costBasis: 260 });
  });

  it('uses the price for a holding that has no other, but not in another currency', () => {
    const [row] = toSeen([{ name: 'Example Notes', quantity: 4, value: 440, currency: 'CAD' }], [plot]);
    expect(plan([row])).toMatchObject([{ kind: 'price', after: { quantity: 4, currentPrice: 110 } }]);
    expect(plan([{ ...row, currency: 'USD' }])).toEqual([]);
  });

  it('gives a new holding its owner and place', () => {
    const rows = toSeen([{ name: 'New Co', ticker: 'NEWC', quantity: 3, price: 10, currency: 'USD', assetClass: 'Stocks' }], [fund]);
    expect(plan(rows)).toMatchObject([{ kind: 'added', costEstimated: true, after: { owner: 'Alex', holdingPlatform: 'Webull', currency: 'USD', country: 'Canada', quantity: 3, costBasis: 30, autoUpdate: true } }]);
  });

  it('does not guess from a similar name, or between two', () => {
    expect(toSeen([{ name: 'Example', quantity: 1 }], [fund])[0].sameAs).toBe('new');
    expect(toSeen([{ name: 'Example Fund', quantity: 1 }], [fund, { ...fund, id: 'other' }])[0].sameAs).toBe('new');
  });

  it('refuses rows that cannot be saved', () => {
    const [row] = toSeen([{ name: 'Example Fund', quantity: 1 }], [fund]);
    expect(checkSeen([row])).toBeNull();
    expect(checkSeen([{ ...row, isWanted: false }])).toContain('at least one');
    expect(checkSeen([{ ...row, quantity: null }])).toContain('quantity of Example Fund');
    expect(checkSeen([row, { ...row, id: 'b', name: 'Again' }])).toContain('Untick Again');
  });
});
