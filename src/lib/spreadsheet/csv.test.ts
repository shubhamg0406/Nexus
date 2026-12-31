import { describe, expect, it } from 'vitest';
import type { Asset } from '../../store/db';
import { emptyTemplate, exampleList, exportList } from '../holdingsCsv';
import type { ListCountry } from '../holdingsCsv';
import type { PortfolioDocument } from '../../store/portfolioHelpers';
import { applyHoldingsUpdate, SPREADSHEET_ID } from '../sources';
import { readCsv } from './csv';
import { listChanges, planSheet } from './planSheet';
import { findHoldingsTabs, readHoldings } from './readHoldings';

const PEOPLE = ['Alex', 'Sam'].map((name) => ({ label: name, name, aliases: [name], hasHoldings: true }));
const RATES = { USD: 1, CAD: 1.4, INR: 85 };

async function read(name: string, text: string, country?: ListCountry) {
  const file = readCsv(name, text);
  const workbook = file.open(country ?? file.country!);
  const tabs = await findHoldingsTabs(workbook);
  return readHoldings(await Promise.all(tabs.map((tab) => workbook.read(tab.info))));
}
const plan = async (name: string, text: string, assets: Asset[]) => planSheet({ lots: (await read(name, text)).lots, assets, people: PEOPLE, rates: RATES });
const save = (assets: Asset[], result: Awaited<ReturnType<typeof plan>>) => applyHoldingsUpdate(
  { assets, assetClasses: [], members: [], memberEmails: [] } as unknown as PortfolioDocument,
  { changes: listChanges(result, new Set()), source: { platformId: SPREADSHEET_ID, platformName: 'My spreadsheet', owner: '', method: 'file' }, summary: 'Test' },
).portfolio.assets;

describe('a list saved as CSV', () => {
  it.each(['Canada', 'India'] as const)('reads the %s example, and adds nothing the second time', async (country) => {
    const name = `${country.toLowerCase()}_holdings_template_sample_data.csv`;
    const saved = save([], await plan(name, exampleList(country), []));
    expect(saved.length).toBe(country === 'Canada' ? 3 : 2);
    expect(new Set(saved.map((asset) => asset.country))).toEqual(new Set([country]));
    const again = await plan(name, exampleList(country), saved);
    expect([listChanges(again, new Set()).length, again.questions.length, again.onlyInNexus.length]).toEqual([0, 0, 0]);
  });

  it('brings an export back without a change, U.S. dollars and rupees included', async () => {
    const base = { owner: 'Alex', country: 'Canada', holdingPlatform: 'Example Broker', autoUpdate: true, purchaseDate: '2024-01-15' } as const;
    const assets: Asset[] = [
      { ...base, id: 'a', name: 'Example ETF', ticker: 'TSE:EXMPL', quantity: 20, costBasis: 600, currentPrice: 34, currency: 'CAD', assetClass: 'TFSA' },
      { ...base, id: 'b', name: 'Example US', ticker: 'NASDAQ:EXMPL', quantity: 5, costBasis: 500, currentPrice: 112, currency: 'USD', assetClass: 'Stocks' },
      // What the old upload made of a purchase in U.S. dollars.
      { ...base, id: 'c', name: 'Old US', ticker: 'NYSE:OLDX', quantity: 5, costBasis: 700, currentPrice: 157, currency: 'CAD', originalCurrency: 'USD', exchangeRate: 1.4, assetClass: 'Stocks' },
      { ...base, id: 'd', name: 'Example India', ticker: 'NSE:EXMPL', quantity: 10, costBasis: 1500, currentPrice: 171, currency: 'INR', country: 'India', assetClass: 'Stocks' },
    ];
    for (const country of ['Canada', 'India'] as const) {
      const result = await plan(`${country}_holdings_export.csv`, exportList(country, assets), assets);
      expect(result.holdings.map((holding) => [holding.name, holding.status]).sort()).toEqual(assets.filter((asset) => asset.country === country).map((asset) => [asset.name, 'same']).sort());
    }
  });

  it('asks for the country only when nothing says it', () => {
    const list = 'Owner,Holding Name,Qty,Current Value\nAlex,Fund,1,10';
    expect(readCsv('my list.csv', list).country).toBeNull();
    expect(readCsv('India-2024.csv', list).country).toBe('India');
    expect(readCsv('list.csv', emptyTemplate('Canada')).country).toBe('Canada');
  });

  it('splits a list that names the country of each row', async () => {
    const { lots } = await read('all.csv', 'Country,Owner,Asset Name,Quantity,Cost,Current Price\nIndia,Alex,Fund A,2,100,60\nCanada,Sam,Fund B,3,90,35');
    expect(lots.map(({ name, country, currency }) => [name, country, currency]).sort()).toEqual([['Fund A', 'India', 'INR'], ['Fund B', 'Canada', 'CAD']]);
  });

  it('says nothing is there in an empty template', async () => {
    expect((await read('canada_holdings_template.csv', emptyTemplate('Canada'))).lots).toEqual([]);
  });
});
