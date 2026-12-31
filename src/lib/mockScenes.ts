import type { Asset, AssetClassDef } from '../store/db';
import { dayOf, readDays } from './dailyTotals';
import type { DailyTotal } from './dailyTotals';
import type { Dividend, DividendPeriod } from './dividends';
import { SPLIT_CURRENCIES, takeBase } from './changeParts';
import type { ChangeBase, MonthParts, OwnerParts } from './changeParts';
import { convertAmount, getCurrentTotal } from './portfolioMetrics';
import { buildHouseholdFinanceBaseline } from './householdFinance';
import type { HouseholdFinanceState } from './householdFinance';
import type { RestorePoint, SourceRecord } from './sources';
import type { TaxPool, Trade, TradePeriod } from './trades';

/** Invented households for trying the screens: `npm run dev:mock`, then `?scene=home`, `new` (no saved days), `empty`, `old`, `long` (long names), `loss`, `big` (eight digits), `numbers` (one of each number to check), or a number of holdings. */
export interface Scene { assets: Asset[]; sources: SourceRecord[]; assetClasses?: AssetClassDef[]; dailyTotals?: DailyTotal[]; householdFinance?: HouseholdFinanceState; dividends?: Dividend[]; dividendPeriods?: DividendPeriod[]; trades?: Trade[]; tradePeriods?: TradePeriod[]; taxPools?: TaxPool[]; restorePoints?: RestorePoint[]; changeMonths?: MonthParts[]; changeBase?: ChangeBase }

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

/** Invented pictures, as somebody could have chosen them for a type. */
const picture = (color: string, shape: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="8" fill="${color}"/>${shape}</svg>`)}`;
const assetClasses: AssetClassDef[] = [
  { id: 'scene-etf', country: 'Canada', name: 'ETF', image: picture('#1B4F9C', '<path d="M9 28l8-9 6 5 9-12" fill="none" stroke="#fff" stroke-width="4"/>') },
  { id: 'scene-etf-in', country: 'India', name: 'ETF', image: picture('#C2571A', '<circle cx="20" cy="20" r="9" fill="none" stroke="#fff" stroke-width="4"/>') },
  { id: 'scene-funds', country: 'India', name: 'Mutual funds', image: picture('#5B3A8C', '<path d="M10 29V18M20 29V11M30 29v-7" stroke="#fff" stroke-width="5"/>') },
];

function home(): Scene {
  const rrsp = { accountType: 'RRSP' };
  const tfsa = { accountType: 'TFSA' };
  return {
    assetClasses,
    assets: [
      holding('US Total Market ETF', 'Alex', 'ETF', 'Interactive Brokers', 'USD', 310, 341.2, 241, { ticker: 'VTI', previousClose: 339.06, ...rrsp }),
      holding('US Total Market ETF', 'Sam', 'ETF', 'Interactive Brokers', 'USD', 118, 341.2, 262.4, { ticker: 'VTI', previousClose: 339.06, ...tfsa }),
      holding('US Total Market ETF', 'Alex', 'ETF', 'Webull', 'USD', 64, 341.2, 288.1, { ticker: 'VTI', previousClose: 339.06, accountType: 'Non-registered' }),
      holding('Canadian Market ETF', 'Sam', 'ETF', 'Wealthsimple', 'CAD', 1450, 56.96, 38.4, { ticker: 'TSE:XIC', previousClose: 57.21, ...rrsp }),
      holding('Global Equity ETF', 'Alex', 'ETF', 'Wealthsimple', 'CAD', 1820, 41.18, 29.7, { ticker: 'TSE:XEQT', previousClose: 40.96, ...tfsa }),
      holding('Example Software Inc', 'Alex', 'Stocks', 'Webull', 'USD', 210, 188.4, 96.2, { ticker: 'EXSW', previousClose: 193.1, comments: 'Bought in three parts.', purchaseDate: '2023-03-14', accountType: 'Non-registered' }),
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
    assetClasses,
    assets: assets.map((asset) => ({ ...asset, ...changes[asset.name] })),
    sources: sources.map((source) => (source.platformId === 'wealthsimple' && source.owner === 'Sam' ? { ...source, updatedAt: now - 46 * DAY } : source.platformId === 'ibkr' ? { ...source, accessEndsAt: now + 9 * DAY } : source)),
  };
}

/** Room that ends this year, so Home reminds of it only from the middle of November. */
function withRoomLeft(scene: Scene): Scene {
  const finance = buildHouseholdFinanceBaseline({ assets: scene.assets, members: [] });
  const personId = finance.people.find(({ sourceOwnerLabel }) => sourceOwnerLabel === 'Alex')!.id;
  const roomRecords: HouseholdFinanceState['roomRecords'] = [{ id: 'scene-room', personId, programCode: 'CA_FHSA', periodKey: String(new Date(now).getFullYear()), currency: 'CAD', openingRoom: 8000, adjustments: 0, asOfDate: dayOf(now, 'CAD'), source: 'user_entered', updatedAt: now }];
  return { ...scene, householdFinance: { ...finance, roomRecords } };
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

function withLongNames(): Scene {
  const scene = home();
  return { ...scene, assets: scene.assets.map((asset) => ({ ...asset, name: `${asset.name}, Accumulating Units, Series F, Hedged to Canadian Dollars`, currentPrice: (asset.currentPrice ?? 0) * 10, costBasis: asset.costBasis * 10 })) };
}

/** Every amount this many times as large, and yesterday's prices this many times today's. */
function timesPrice(scene: Scene, times: number, before?: number): Scene {
  return { ...scene, assets: scene.assets.map((asset) => {
    const currentPrice = (asset.currentPrice ?? 0) * times;
    return { ...asset, currentPrice, costBasis: times > 1 ? asset.costBasis * times : asset.costBasis, ...(asset.previousClose ? { previousClose: before ? currentPrice * before : asset.previousClose * times } : {}) };
  }) };
}

/** Invented days that end near today's total, with gaps for days nobody opened Nexus. */
function withHistory(scene: Scene, growth = 0.07, days = 400): Scene {
  const rates = { CAD: 1.37, INR: 84 };
  const owners = [...new Set(scene.assets.map(({ owner }) => owner))].map((owner) => {
    const net = scene.assets.filter((asset) => asset.owner === owner).reduce((sum, asset) => sum + convertAmount(getCurrentTotal(asset), asset.currency, 'CAD', { USD: 1, ...rates }), 0);
    return { owner, net, owed: 0 };
  });
  const dailyTotals = Array.from({ length: days }, (_, index) => days - index).filter((ago) => ago % 7 !== 3).map((ago): DailyTotal => {
    const part = 1 - (ago / days) * growth + Math.sin(ago / 2.3) * 0.004 + Math.sin(ago / 6) * 0.003;
    const then = owners.map((entry) => ({ ...entry, net: Math.round(entry.net * part * 100) / 100 }));
    return { day: dayOf(now - ago * DAY, 'CAD'), currency: 'CAD', net: then.reduce((sum, { net }) => sum + net, 0), owed: 0, owners: then, rates, oldShare: 0 };
  });
  // Thinned out the way Nexus keeps them.
  return { ...scene, dailyTotals: readDays(dailyTotals) };
}

/** Splits the invented days into months: some new money, some not known, and the rest growth. The last day is yesterday. */
function withChange(scene: Scene): Scene {
  const days = (scene.dailyTotals ?? []).filter(({ currency }) => currency === 'CAD');
  if (days.length < 2) return scene;
  const rates = { USD: 1, CAD: 1.37, INR: 84 };
  const three = (amount: number) => SPLIT_CURRENCIES.map((to) => Math.round(convertAmount(amount, 'CAD', to, rates) * 100) / 100) as OwnerParts['money'];
  const ends = days.filter(({ day }, index) => index === 0 || index === days.length - 1 || day.slice(0, 7) !== days[index + 1].day.slice(0, 7));
  const changeMonths = ends.slice(1).map(({ day, owners }, index): MonthParts => ({
    month: day.slice(0, 7), since: ends[index].day, until: day,
    owners: (owners ?? []).map(({ owner, net }, place) => {
      const [money, exchange, paid, edited, unanswered] = [index % 3 === place ? 2500 : 0, Math.round(net * 0.0011 * Math.sin(index)), place === 0 ? 61.4 : 0, index % 5 === place ? -640 : 0, index % 4 === 3 && place === 1 ? 1800 : 0];
      const growth = net - (ends[index].owners?.[place]?.net ?? net) - money - exchange - paid - edited - unanswered;
      return { owner, money: three(money), growth: three(growth), exchange: three(exchange), ...(paid ? { paid: three(paid) } : {}), unknown: { ...(edited ? { edited: three(edited) } : {}), ...(unanswered ? { unanswered: three(unanswered) } : {}) } };
    }),
  }));
  const yesterday = scene.assets.map((asset) => ({ ...asset, currentPrice: asset.previousClose ?? asset.currentPrice }));
  return { ...scene, changeMonths, changeBase: { ...takeBase(yesterday, { ...rates, CAD: 1.368 }, 'CAD', []), day: ends[ends.length - 1].day } };
}

/** Invented dividends of this year and last, as if they came from files. */
function withDividends(scene: Scene): Scene {
  const today = dayOf(now, 'CAD');
  const year = Number(today.slice(0, 4));
  const find = (name: string, owner: string) => scene.assets.find((asset) => asset.name === name && asset.owner === owner);
  const plans = [
    { name: 'US Total Market ETF', owner: 'Alex', place: 'ibkr:a1b', currency: 'USD', amount: 286, tax: 0.15, months: [3, 6, 9, 12], day: 21 },
    { name: 'US Total Market ETF', owner: 'Sam', place: 'ibkr:c2d', currency: 'USD', amount: 109, tax: 0.15, months: [3, 6, 9, 12], day: 21 },
    { name: 'Canadian Market ETF', owner: 'Sam', place: 'wealthsimple:e3f', currency: 'CAD', amount: 512, tax: 0, months: [3, 6, 9, 12], day: 28, reinvested: true },
    { name: 'Global Equity ETF', owner: 'Alex', place: 'wealthsimple:g4h', currency: 'CAD', amount: 348, tax: 0, months: [1, 4, 7, 10], day: 6 },
    { name: 'Example Software Inc', owner: 'Alex', place: 'ibkr:a1b', currency: 'USD', amount: 44, tax: 0.15, months: [2, 5, 8, 11], day: 13 },
    { name: 'Example Utilities Inc', owner: 'Sam', place: 'wealthsimple:e3f', currency: 'CAD', amount: 96, tax: 0, months: [2, 5], day: 17 },
  ] as const;
  const dividends = [year - 1, year].flatMap((each) => plans.flatMap((plan) => plan.months.map((month): Dividend => {
    const amount = Math.round(plan.amount * (each === year ? 1.08 : 1) * (1 + month / 200) * 100) / 100;
    return {
      id: `${plan.place}:${each}${month}${plan.name.length}${plan.owner}`, holdingId: find(plan.name, plan.owner)?.id, name: plan.name, owner: plan.owner, day: `${each}-${String(month).padStart(2, '0')}-${String(plan.day).padStart(2, '0')}`, currency: plan.currency,
      amount, ...(plan.tax ? { tax: Math.round(amount * plan.tax * 100) / 100 } : {}), ...('reinvested' in plan ? { reinvested: true } : {}), rates: { CAD: 1.35 + month / 400, INR: 84 + month / 10 },
    };
  }))).filter(({ day }) => day <= today).sort((left, right) => left.day.localeCompare(right.day));
  const places = [...new Map(plans.map(({ place, owner }) => [place, owner]))];
  return { ...scene, dividends, dividendPeriods: places.map(([place, owner]) => ({ platformId: place.split(':')[0], account: place.split(':')[1], owner, from: `${year - 1}-01-01`, to: today })) };
}

/** Invented purchases and sales of the two non-registered holdings of Alex: one is complete, one still has open points. */
function withTrades(scene: Scene): Scene {
  const today = dayOf(now, 'CAD');
  const year = Number(today.slice(0, 4));
  const trade = (key: string, kind: Trade['kind'], day: string, units: number, price: number, rate: number, extra: Partial<Trade> = {}): Trade => ({
    id: `hand:${key}`, security: 'EXSW USD', name: 'Example Software Inc', owner: 'Alex', account: 'NON_REGISTERED', kind, day, units, currency: 'USD', amount: Math.round(units * price * 100) / 100, fee: 1, rate, ...extra,
  });
  const etf = { security: 'VTI USD', name: 'US Total Market ETF' };
  return {
    ...scene,
    trades: [
      trade('s1', 'buy', '2023-03-16', 120, 84.1, 1.3746), trade('s2', 'buy', '2023-11-08', 100, 101.35, 1.3781), trade('s3', 'sell', `${year - 1}-05-14`, 40, 166.2, 1.3967), trade('s4', 'buy', `${year - 1}-09-10`, 60, 118.4, 1.3859),
      trade('s5', 'sell', `${year}-02-11`, 50, 91.2, 1.3702), trade('s6', 'buy', `${year}-02-24`, 20, 94.6, 1.3688),
      trade('v1', 'buy', '2024-02-08', 50, 246.3, 1.3466, etf), trade('v2', 'buy', `${year - 1}-04-09`, 34, 256.1, 1.4201, etf), trade('v3', 'sell', `${year}-06-10`, 20, 301.4, 1.3655, etf),
      trade('v4', 'buy', `${year - 1}-04-22`, 15, 254, 1.38, { ...etf, account: 'TFSA' }),
    ].filter(({ day }) => day <= today).sort((left, right) => left.day.localeCompare(right.day)),
  };
}

/** One of each kind of number to check, among holdings that are fine. */
function withWrongNumbers(): Scene {
  const scene = home();
  const changes: Record<string, Partial<Asset>> = {
    'Example Software Inc': { currentPrice: 47.6, previousClose: 47.1, priceJump: { from: 189.2, to: 47.3, since: now - 3 * DAY, at: now - 2 * DAY, units: 210 } },
    'Global Equity ETF': { costBasis: 29.7 },
    'Example Private Bank': { priceSince: now - 74 * DAY, previousClose: 1764 },
    'Flexi Cap Fund, Direct Growth': { currentPrice: 1.14, previousClose: 1.14, priceJump: { from: 95.72, to: 1.14, since: now - 4 * DAY, at: now - 2 * DAY, units: 21500 } },
    'Gold coins': { currentPrice: 0 },
  };
  const assets = scene.assets.map((asset) => ({ ...asset, ...changes[asset.name] }));
  const twice = assets.find(({ name }) => name === 'Canadian Market ETF')!;
  const typed = assets.find(({ name }) => name === 'Nifty 50 ETF')!;
  const source = { platformId: 'zerodha', platformName: 'Zerodha', owner: 'Alex', method: 'file' as const, updatedAt: now - 9 * DAY };
  return {
    ...scene, assets: [...assets, { ...twice, id: 'scene-twice', name: 'Canadian Market ETF Copy' }],
    sources: [...scene.sources, source],
    restorePoints: [{ at: now - 9 * DAY, summary: '1 quantity changed', undo: { updateId: 'scene-update', previousSource: null, source, holdings: { appliedAt: now - 9 * DAY, steps: [{ before: { ...typed, quantity: 900 }, after: { ...typed, quantity: 920 } }] } } }],
  };
}

export function getScene(): Scene | null {
  const name = new URL(window.location.href).searchParams.get('scene');
  if (!name) return null;
  if (name === 'empty') return { assets: [], sources: [] };
  if (name === 'old') return withHistory(withRoomLeft(withOldValues()));
  if (name === 'numbers') return withHistory(withWrongNumbers());
  if (name === 'new') return home();
  if (name === 'long') return withLongNames();
  if (name === 'loss') return withChange(withHistory(timesPrice(home(), 0.55, 1.02), -0.2));
  if (name === 'big') return withDividends(withChange(withHistory(timesPrice(home(), 10))));
  return withTrades(withDividends(withChange(withHistory(Number(name) > 0 ? many(Number(name)) : home()))));
}
