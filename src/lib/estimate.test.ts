import { expect, it } from 'vitest';
import type { Asset } from '../store/db';
import { estimateChange } from './estimate';
import { valueHoldings } from './figures';

const rates = { USD: 1, CAD: 1.4, INR: 84 };
const holding = (id: string, more: Partial<Asset>): Asset => ({ id, name: id, quantity: 1, costBasis: 0, currency: 'CAD', owner: 'Alex', country: 'Canada', assetClass: 'Stocks', autoUpdate: false, ...more });

it('splits the total into parts that add up to it', () => {
  const assets = [
    holding('gain', { costBasis: 100, currentPrice: 150 }),
    // Bought for US$100 at 1.30.
    holding('exchange', { costBasis: 130, currentPrice: 150, originalCurrency: 'USD', exchangeRate: 1.3 }),
    holding('unknown', { currentPrice: 40 }),
    holding('cash', { assetClass: 'Cash', currentPrice: 500 }),
    holding('debt', { assetClass: 'Credit Card', costBasis: 70, currentPrice: 70 }),
  ];
  const parts = estimateChange(valueHoldings(assets, { currency: 'CAD', rates, people: [], records: [] }), 'CAD', rates);
  expect(parts.paid).toBeCloseTo(230);
  expect(parts.exchange).toBeCloseTo(10);
  expect(parts.prices).toBeCloseTo(60);
  expect([parts.unknown, parts.withoutCost, parts.cash, parts.owed]).toEqual([40, 1, 500, -70]);
  expect(parts.total).toBeCloseTo(parts.paid + parts.exchange + parts.prices + parts.unknown + parts.cash + parts.owed);
});
