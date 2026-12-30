import type { Asset } from '../store/db';
import { dayOf } from './dailyTotals';
import type { DailyTotal } from './dailyTotals';
import { convertAmount, getCurrentTotal } from './portfolioMetrics';
import type { SourceRecord } from './sources';

/** Invented households for trying the screens: `npm run dev:mock`, then `?scene=home`, `new` (no saved days), `empty`, `old`, or a number of holdings. */
export interface Scene { assets: Asset[]; sources: SourceRecord[]; dailyTotals?: DailyTotal[] }

const DAY = 86_400_000;
const now = Date.now();
let count = 0;

function holding(name: string, owner: string, assetClass: string, holdingPlatform: string, currency: Asset['currency'], quantity: number, price: number, cost: number, extra: Partial<Asset> = {}): Asset {
  count += 1;
  return {
    id: `scene-${count}`, name, owner, assetClass, holdingPlatform, currency, quantity, currentPrice: price, costBasis: Math.round(quantity * cost * 100) / 100,
    country: currency === 'INR' ? 'India' : 'Canada', autoUpdate: Boolean(extra.ticker), lastUpdated: now - 4 * DAY,
    ...(extra.ticker ? { priceAsOf: now - 60_000, priceCheckedAt: now - 60_000, priceProvider: 'yahoo', previousClose: price / 1.004 } : {}), ...extra,
  };
}

function home(): Scene {
  const rrsp = { accountType: 'RRSP' };
  const tfsa = { accountType: 'TFSA' };
  return {
    assets: [
      holding('US Total Market ETF', 'Alex', 'ETF', 'Interactive Brokers', 'USD', 310, 341.2, 241, { ticker: 'VTI', previousClose: 339.06, ...rrsp }),
      holding('US Total Market ETF', 'Sam', 'ETF', 'Interactive Brokers', 'USD', 118, 341.2, 262.4, { ticker: 'VTI', previousClose: 339.06, ...tfsa }),
      holding('US Total Market ETF', 'Alex', 'ETF', 'Webull', 'USD', 64, 341.2, 288.1, { ticker: 'VTI', previousClose: 339.06 }),
      holding('Canadian Market ETF', 'Sam', 'ETF', 'Wealthsimple', 'CAD', 1450, 56.96, 38.4, { ticker: 'TSE:XIC', previousClose: 57.21, ...rrsp }),
      holding('Global Equity ETF', 'Alex', 'ETF', 'Wealthsimple', 'CAD', 1820, 41.18, 29.7, { ticker: 'TSE:XEQT', previousClose: 40.96, ...tfsa }),
      holding('Example Software Inc', 'Alex', 'Stocks', 'Webull', 'USD', 210, 188.4, 96.2, { ticker: 'EXSW', previousClose: 193.1, comments: 'Bought in three parts.', purchaseDate: '2023-03-14' }),
      holding('Example Private Bank', 'Sam', 'Stocks', 'Zerodha', 'INR', 1400, 1764, 1210, { ticker: 'NSE:EXBANK', previousClose: 1741.5 }),
      holding('Nifty 50 ETF', 'Alex', 'ETF', 'Zerodha', 'INR', 9200, 287.34, 198, { ticker: 'NSE:NIFTYEX', previousClose: 286.11 }),
      holding('Flexi Cap Fund, Direct Growth', 'Alex', 'Mutual funds', 'Groww', 'INR', 21500, 96.04, 58.2, { ticker: 'AMFI:100001', priceProvider: 'amfi', previousClose: 95.72 }),
      holding('Home', 'Alex', 'Real estate', '', 'CAD', 1, 715000, 598000),
      holding('Emergency savings', 'Alex', 'Cash', 'Example Bank', 'CAD', 1, 38500, 38500),
      holding('5-year GIC, 4.1%', 'Sam', 'Fixed income', 'Example Bank', 'CAD', 1, 25000, 25000, tfsa),
      holding('Public Provident Fund', 'Alex', 'Fixed income', 'Example Post', 'INR', 1, 2460000, 2100000),
      holding('Business account', 'Maple Studio Inc', 'Cash', 'Example Bank', 'CAD', 1, 64200, 64200),
      holding('Gold coins', 'Sam', 'Gold', '', 'INR', 80, 12850, 7100),
      holding('Travel card', 'Alex', 'Credit Card', 'Example Bank', 'CAD', 1, 3240, 3240),
    ],
    sources: [
      { platformId: 'wealthsimple', platformName: 'Wealthsimple', owner: 'Sam', method: 'file', updatedAt: now - 8 * DAY },
      { platformId: 'wealthsimple', platformName: 'Wealthsimple', owner: 'Alex', method: 'file', updatedAt: now - 8 * DAY },
      { platformId: 'ibkr', platformName: 'Interactive Brokers', owner: 'Alex', method: 'direct', updatedAt: now - DAY, accessEndsAt: now + 200 * DAY, connectedUid: 'mock-user-1' },
    ],
  };
}

function withOldValues(): Scene {
  const { assets, sources } = home();
  const changes: Record<string, Partial<Asset>> = {
    'Emergency savings': { lastUpdated: now - 46 * DAY }, 'Public Provident Fund': { lastUpdated: now - 71 * DAY }, 'Business account': { lastUpdated: undefined },
    'Example Private Bank': { priceAsOf: now - 13 * DAY, priceIssue: 'not_found', priceFetchStatus: 'failed' }, 'Nifty 50 ETF': { priceAsOf: now - 5 * DAY, priceCheckedAt: now - 5 * DAY },
    'Flexi Cap Fund, Direct Growth': { priceIssue: 'confirm_fund', priceAsOf: now - 6 * DAY },
  };
  return {
    assets: assets.map((asset) => ({ ...asset, ...changes[asset.name] })),
    sources: sources.map((source) => (source.platformId === 'wealthsimple' && source.owner === 'Sam' ? { ...source, updatedAt: now - 46 * DAY } : source.platformId === 'ibkr' ? { ...source, accessEndsAt: now + 9 * DAY } : source)),
  };
}

function many(size: number): Scene {
  const base = home();
  const people = ['Alex', 'Sam', 'Maple Studio Inc'];
  const platforms = ['Interactive Brokers', 'Wealthsimple', 'Zerodha', 'Groww', 'Fidelity'];
  const extra = Array.from({ length: Math.max(0, size - base.assets.length) }, (_, index) => {
    const isIndian = index % 5 >= 2 && index % 5 <= 3;
    const price = 12 + ((index * 37) % 480) + (index % 100) / 100;
    // Every third one is held twice, in two accounts.
    const number = 100 + index - (index % 3 === 2 ? 1 : 0);
    return holding(`Example Company ${number}`, people[index % 3], index % 4 ? 'Stocks' : 'ETF', platforms[index % 5], isIndian ? 'INR' : index % 2 ? 'USD' : 'CAD', 5 + ((index * 13) % 220), price, price * (0.6 + ((index * 7) % 70) / 100), {
      ticker: `${isIndian ? 'NSE:' : index % 2 ? '' : 'TSE:'}EX${number}`, previousClose: price * (0.98 + ((index * 11) % 40) / 1000),
    });
  });
  return { ...base, assets: [...base.assets, ...extra] };
}

/** Invented days that end near today's total, with gaps for days nobody opened Nexus. */
function withHistory(scene: Scene, days = 90): Scene {
  const rates = { CAD: 1.37, INR: 84 };
  const owners = [...new Set(scene.assets.map(({ owner }) => owner))].map((owner) => {
    const net = scene.assets.filter((asset) => asset.owner === owner).reduce((sum, asset) => sum + convertAmount(getCurrentTotal(asset), asset.currency, 'CAD', { USD: 1, ...rates }), 0);
    return { owner, net, owed: 0 };
  });
  const dailyTotals = Array.from({ length: days }, (_, index) => days - index).filter((ago) => ago % 7 !== 3).map((ago): DailyTotal => {
    const part = 1 - (ago / days) * 0.07 + Math.sin(ago / 2.3) * 0.004 + Math.sin(ago / 6) * 0.003;
    const then = owners.map((entry) => ({ ...entry, net: Math.round(entry.net * part * 100) / 100 }));
    return { day: dayOf(now - ago * DAY), currency: 'CAD', net: then.reduce((sum, { net }) => sum + net, 0), owed: 0, owners: then, rates, oldShare: 0 };
  });
  return { ...scene, dailyTotals };
}

export function getScene(): Scene | null {
  const name = new URL(window.location.href).searchParams.get('scene');
  if (!name) return null;
  if (name === 'empty') return { assets: [], sources: [] };
  if (name === 'old') return withOldValues();
  if (name === 'new') return home();
  return withHistory(Number(name) > 0 ? many(Number(name)) : home());
}
