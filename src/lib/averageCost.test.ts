import { describe, expect, it } from 'vitest';
import type { Asset } from '../store/db';
import { addUpYear, compareResults, workOut } from './averageCost';
import type { Input } from './averageCost';
import type { TaxPool, Trade, TradePeriod } from './trades';

let count = 0;
const trade = (day: string, kind: Trade['kind'], units: number, amount: number, extra: Partial<Trade> = {}): Trade => {
  count += 1;
  return { id: `hand:${String(count).padStart(4, '0')}`, security: 'STU CAD', name: 'STU Ltd', owner: 'Alex', account: 'NON_REGISTERED', kind, day, ...(units ? { units } : {}), currency: 'CAD', amount, ...extra };
};
const holding = (quantity: number, extra: Partial<Asset> = {}) => ({ id: `h${quantity}${extra.owner ?? ''}${extra.accountType ?? ''}`, name: 'STU Ltd', ticker: 'TSE:STU', owner: 'Alex', assetClass: 'Stocks', accountType: 'Non-registered', currency: 'CAD', country: 'Canada', quantity, costBasis: 1, currentPrice: 1, autoUpdate: true, ...extra }) as Asset;
const work = (trades: Trade[], held: number | Asset[] = 0, extra: Partial<Input> = {}) => workOut({ trades, periods: [], pools: [], assets: Array.isArray(held) ? held : held ? [holding(held)] : [], personOf: (owner) => owner, today: '2026-12-30', ...extra });
const only = (result: ReturnType<typeof workOut>) => { expect(result.pools).toHaveLength(1); return result.pools[0]; };
const texts = (item: { reasons: Array<{ text: string }> }) => item.reasons.map(({ text }) => text).join(' | ');

describe('the examples on the tax agency’s own pages', () => {
  it('T4037, identical properties, example 1: the average after each purchase', () => {
    const pool = only(work([trade('2001-05-01', 'buy', 100, 1500), trade('2006-05-01', 'buy', 150, 3000), trade('2008-05-01', 'sell', 200, 4000), trade('2025-05-01', 'buy', 350, 7350)], 400));
    expect(pool.steps.map(({ unitsAfter, costAfter, average }) => [unitsAfter, costAfter, average!.toFixed(2)])).toEqual([[100, 150000, '15.00'], [250, 450000, '18.00'], [50, 90000, '18.00'], [400, 825000, '20.63']]);
    expect(pool.steps[2].change).toBe(-360000);
    expect(pool.state).toBe('done');
  });

  it('T4037, identical properties, example 2: reinvested distributions add to the cost', () => {
    const fund = { name: 'Example Mutual Fund', security: 'FUND CAD' };
    const pool = work([
      trade('2001-01-15', 'buy', 833.3333, 15000, fund), trade('2001-12-31', 'drip', 59.8466, 1170, fund), trade('2002-12-31', 'drip', 70.5429, 1455.3, fund), trade('2008-06-01', 'sell', 400, 8000, fund), trade('2025-12-31', 'drip', 36.2821, 721.65, fund),
    ], [holding(600.0049, { ticker: 'TSE:FUND', name: 'Example Mutual Fund' })]).pools[0];
    expect(pool.steps.map(({ average }) => average!.toFixed(2))).toEqual(['18.00', '18.10', '18.29', '18.29', '18.39']);
    // The page takes 400 × the rounded 18.29 = 7,316.00. Full precision gives 7,315.51, so its last total is 49 cents lower, and its last average 18.38.
    expect(pool.steps[3].change).toBe(-731551);
    expect(pool.cost).toBe(1103144);
  });

  it('The mutual fund page: a redemption with a fee, and a return of capital', () => {
    const fund = { name: 'XYZ Mutual Fund Trust', security: 'XYZ CAD' };
    const result = work([
      trade('2018-03-12', 'buy', 1355.9322, 20000, fund), trade('2018-12-31', 'drip', 87.0622, 1427.82, fund), trade('2019-04-15', 'buy', 289.1845, 5000, fund), trade('2020-12-31', 'drip', 69.87, 962.11, fund),
      trade('2025-06-30', 'sell', 200, 3484, { ...fund, fee: 70 }), trade('2025-12-31', 'drip', 50, 750, fund), trade('2025-12-31', 'capital', 0, 500, fund),
    ], [holding(1652.0489, { ticker: 'TSE:XYZ', name: 'XYZ Mutual Fund Trust' })]);
    const [pool] = result.pools;
    expect(pool.steps.map(({ average }) => average!.toFixed(2))).toEqual(['14.75', '14.85', '15.26', '15.20', '15.20', '15.19', '14.89']);
    // $374 on the page, with 200 × the rounded 15.20.
    const { gain, cost, fees, proceeds } = result.gains[0].money!;
    expect({ proceeds, fees }).toEqual({ proceeds: 348400, fees: 7000 });
    expect(Math.round(cost / 100)).toBe(3040);
    expect(Math.round(gain / 100)).toBe(374);
    expect(pool.reasons.some(({ text }) => text.includes('2025'))).toBe(false);
    expect(texts(pool)).toContain('Return of capital for 2026');
  });

  it('T4037: 400 shares sold for $6,500 with a $60 commission and a cost of $4,000 give $2,440', () => {
    const { gains } = work([trade('2020-01-06', 'buy', 400, 4000), trade('2025-03-13', 'sell', 400, 6500, { fee: 60 })]);
    expect(gains[0]).toMatchObject({ state: 'done', year: '2025', money: { proceeds: 650000, fees: 6000, cost: 400000, before: 244000, denied: 0, gain: 244000 } });
  });

  it('T4037: a 2-for-1 split halves the average, and a consolidation raises it, with the same total', () => {
    expect(only(work([trade('2020-01-06', 'buy', 100, 1000), trade('2021-01-06', 'split', 0, 0, { ratio: 2 })], 200)).average).toBe(5);
    expect(only(work([trade('2020-01-06', 'buy', 600, 6000), trade('2021-01-06', 'split', 0, 0, { ratio: 1 / 3 })], 200)).average).toBeCloseTo(30, 10);
  });

  it('The mutual fund page: a return of capital above the cost is a gain, and the cost stays zero', () => {
    const { gains, pools } = work([trade('2013-02-01', 'buy', 100, 1000), ...[2016, 2017, 2018, 2019, 2020].map((year) => trade(`${year}-12-31`, 'capital', 0, 200)), trade('2025-05-15', 'capital', 0, 100)], 100);
    expect(pools[0].cost).toBe(0);
    expect(gains).toHaveLength(1);
    expect(gains[0]).toMatchObject({ kind: 'capital', year: '2025', money: { gain: 10000 } });
  });

  it('IT-456R, 12: 50 units, 20 sold at a loss, 15 bought again: the loss of 15 is denied', () => {
    const { gains, pools } = work([trade('2024-01-10', 'buy', 50, 5000), trade('2025-06-02', 'sell', 20, 1600), trade('2025-06-20', 'buy', 15, 1200)], 45);
    expect(gains[0]).toMatchObject({ state: 'done', money: { before: -40000, denied: 30000, gain: -10000 } });
    // 3,000 left, 1,200 paid, and 300 of loss that was not allowed.
    expect(pools[0].cost).toBe(450000);
    expect(pools[0].steps[3]).toMatchObject({ change: 30000, detail: expect.stringContaining('× 15 units bought again') });
  });
});

describe('the superficial loss, within one person’s own accounts', () => {
  const start = trade('2024-01-10', 'buy', 100, 10000);
  it('two purchases in the window: each gets its own part, up to what was sold', () => {
    const { gains, pools } = work([start, trade('2025-06-02', 'sell', 100, 8000), trade('2025-06-10', 'buy', 60, 4800), trade('2025-06-25', 'buy', 80, 6400)], 140);
    expect(gains[0].money).toMatchObject({ before: -200000, denied: 200000, gain: 0 });
    expect(pools[0].steps.filter(({ what }) => what.startsWith('Loss')).map(({ day, change }) => [day, change])).toEqual([['2025-06-10', 120000], ['2025-06-25', 80000]]);
    expect(pools[0].cost).toBe(480000 + 640000 + 200000);
  });

  it('everything sold again after the window: the rule still applied, and the denied part comes back in that sale', () => {
    const { gains } = work([start, trade('2025-06-02', 'sell', 100, 8000), trade('2025-06-10', 'buy', 100, 8100), trade('2025-08-01', 'sell', 100, 8100)]);
    expect(gains.map(({ money }) => money!.gain)).toEqual([0, -200000]);
  });

  it('everything sold again within the window: nothing is held at the end, so the loss stands', () => {
    const { gains } = work([start, trade('2025-06-02', 'sell', 100, 8000), trade('2025-06-10', 'buy', 100, 8100), trade('2025-06-20', 'sell', 100, 8200)]);
    expect(gains[0].money).toMatchObject({ denied: 0, gain: -200000 });
  });

  it('a purchase before the sale that is itself sold does not deny the loss', () => {
    const { gains } = work([trade('2025-06-01', 'buy', 100, 10000), trade('2025-06-20', 'sell', 100, 8000)]);
    expect(gains[0]).toMatchObject({ state: 'done', money: { denied: 0, gain: -200000 } });
  });

  it('a purchase before the sale that is still held denies as many units', () => {
    const { gains, pools } = work([start, trade('2025-05-20', 'buy', 50, 5000), trade('2025-06-02', 'sell', 100, 8000)], 50);
    expect(gains[0].money).toMatchObject({ before: -200000, denied: 100000, gain: -100000 });
    expect(pools[0].cost).toBe(500000 + 100000);
  });

  it('counts 30 days on both sides, and not the 31st', () => {
    const denied = (day: string) => work([start, trade('2025-06-15', 'sell', 100, 8000), trade(day, 'buy', 100, 8000)], 100).gains[0].money!.denied;
    expect([denied('2025-07-15'), denied('2025-07-16')]).toEqual([200000, 0]);
    const earlier = (day: string) => work([start, trade(day, 'buy', 100, 10000), trade('2025-06-15', 'sell', 100, 8000)], 100).gains[0].money!.denied;
    expect([earlier('2025-05-16'), earlier('2025-05-15')]).toEqual([200000, 0]);
  });

  it('one purchase is not used for two losses, and says that the order is Nexus’s own', () => {
    const { gains } = work([start, trade('2025-06-02', 'sell', 50, 4000), trade('2025-06-04', 'sell', 50, 4000), trade('2025-06-10', 'buy', 50, 4000)], 50);
    expect(gains.map(({ money }) => money!.denied)).toEqual([100000, 0]);
    expect(gains[0].state).toBe('check');
    expect(texts(gains[0])).toContain('do not say which units');
  });

  it('a split between the sale and the purchase is taken into account', () => {
    const { gains } = work([start, trade('2025-06-02', 'sell', 50, 4000), trade('2025-06-05', 'split', 0, 0, { ratio: 2 }), trade('2025-06-10', 'buy', 40, 1600)], 140);
    // 40 new units are 20 of those that were sold, at a loss of 20 each.
    expect(gains[0].money!.denied).toBe(40000);
  });

  it('a gain is never denied', () => {
    expect(work([start, trade('2025-06-02', 'sell', 100, 12000), trade('2025-06-10', 'buy', 100, 12000)], 100).gains[0].money).toMatchObject({ denied: 0, gain: 200000 });
  });

  it('a loss of the last 30 days is not final, and says until when', () => {
    const { gains } = work([start, trade('2026-12-10', 'sell', 100, 8000)]);
    expect(gains[0].state).toBe('check');
    expect(texts(gains[0])).toContain('not final until Jan 9, 2027');
  });

  it('still denies the loss when the working stops before the purchase', () => {
    const { gains } = work([{ ...start, currency: 'USD', rate: 1.3 }, trade('2025-06-02', 'sell', 100, 8000, { currency: 'USD', rate: 1.3 }), trade('2025-06-10', 'buy', 100, 8000, { currency: 'USD' })], 100);
    expect(gains[0].money).toMatchObject({ before: -260000, denied: 260000, gain: 0 });
  });
});

describe('a purchase elsewhere', () => {
  const sale = trade('2025-06-02', 'sell', 100, 8000);
  const own = [trade('2024-01-10', 'buy', 100, 10000), sale];
  const cases: Array<[string, Partial<Trade>]> = [['TFSA of the same person', { account: 'TFSA' }], ['another person', { owner: 'Sam' }], ['the company', { owner: 'Maple Studio Inc' }]];
  it.each(cases)('%s: no number is claimed until it is answered', (_, extra) => {
    const buy = trade('2025-06-10', 'buy', 30, 2400, extra);
    const gain = (answer?: Trade['answer']) => work([own[0], { ...sale, ...(answer ? { answer } : {}) }, buy], extra.owner ? [holding(30, { owner: extra.owner })] : []).gains.find(({ kind, person }) => kind === 'sale' && person === 'Alex')!;
    expect(gain()).toMatchObject({ state: 'open', money: { before: -200000 } });
    expect(texts(gain())).toMatch(/bought 30 units on Jun 10, 2025 .*may be denied, wholly or partly/);
    expect(addUpYear([gain()])).toMatchObject({ workedOut: 0, count: 1, state: 'open', gain: 0 });
    expect(gain({ is: 'allowed', seen: 1 })).toMatchObject({ state: 'done', money: { gain: -200000 } });
    expect(gain({ is: 'denied', seen: 1 })).toMatchObject({ state: 'done', money: { gain: 0 } });
    expect(gain({ is: 'part', amount: 600, note: '30 of 100 units', seen: 1 })).toMatchObject({ state: 'done', money: { denied: 60000, gain: -140000 } });
    // It was answered before this purchase was known.
    expect(gain({ is: 'allowed' }).state).toBe('open');
  });

  it('asks as well when somebody holds it and no file lists their purchases', () => {
    const tfsa = holding(30, { accountType: 'TFSA', holdingPlatform: 'Wealthsimple' });
    const period: TradePeriod = { platformId: 'wealthsimple', owner: 'Alex', account: 'abc', from: '2025-01-01', to: '2025-12-31', kind: 'TFSA' };
    expect(texts(work(own, [tfsa]).gains[0])).toContain('no file lists what was bought there');
    expect(work(own, [tfsa], { periods: [period] }).gains[0].state).toBe('done');
    expect(work(own, [tfsa], { periods: [{ ...period, kind: 'RRSP' }] }).gains[0].state).toBe('open');
  });
});

describe('what is missing', () => {
  it('shows no average when the units do not fit, and one way to fix it', () => {
    const pool = only(work([trade('2024-01-10', 'buy', 100, 10000)], 120));
    expect(pool).toMatchObject({ state: 'open', average: null, cost: null });
    expect(texts(pool)).toContain('come to 100 units, but Nexus shows 120');
    expect(pool.reasons[0].fix.do).toBe('opening');
    expect(pool.steps[0]).toMatchObject({ costAfter: null, average: null });
  });

  it('starts from an opening balance and ignores what came before it', () => {
    const pools: TaxPool[] = [{ owner: 'Alex', security: 'STU CAD', opening: { day: '2023-12-31', units: 20, cost: 1500 } }];
    const pool = only(work([trade('2020-01-10', 'buy', 999, 1), trade('2024-01-10', 'buy', 100, 10000)], 120, { pools }));
    expect(pool).toMatchObject({ state: 'done', cost: 1150000 });
    expect(pool.steps).toHaveLength(2);
  });

  it('a holding without any purchase, and more sold than bought', () => {
    expect(only(work([], 10))).toMatchObject({ state: 'open', average: null, reasons: [{ fix: { do: 'opening' } }] });
    const { gains } = work([trade('2025-01-10', 'sell', 10, 100)]);
    expect(gains[0]).toMatchObject({ state: 'open', money: null });
  });

  it('days that no file lists', () => {
    const periods: TradePeriod[] = [['2024-01-01', '2024-06-30'], ['2024-09-01', '2026-12-29']].map(([from, to]) => ({ platformId: 'ibkr', owner: 'Alex', account: 'a1b', from, to }));
    const trades = [trade('2024-02-01', 'buy', 10, 100, { id: 'ibkr:a1b:1' }), trade('2024-05-01', 'sell', 5, 100, { id: 'ibkr:a1b:2' }), trade('2025-02-01', 'sell', 5, 100, { id: 'ibkr:a1b:3' })];
    const result = work(trades, 0, { periods });
    expect(texts(result.pools[0])).toBe('No file from Interactive Brokers lists Jul 1, 2024 to Aug 31, 2024.');
    expect(result.gains.map(({ state }) => state)).toEqual(['done', 'open']);
    const [{ fix }] = result.pools[0].reasons;
    expect(work(trades, 0, { periods: [...periods, ...(fix.do === 'nothing-then' ? fix.periods : [])] }).pools[0].state).toBe('done');
  });

  it('a missing rate, a move and an unnamed account stop the numbers from that day', () => {
    const first = trade('2024-01-10', 'buy', 10, 1000);
    expect(texts(only(work([first, trade('2025-01-10', 'buy', 10, 1000, { currency: 'USD' })], 20)))).toContain('no exchange rate for Jan 10, 2025');
    const move = trade('2025-01-10', 'move', -4, 0, { amount: undefined });
    expect(only(work([first, move], 6)).reasons).toHaveLength(1);
    expect(work([first, { ...move, answer: { is: 'nothing' } }], 10).pools[0].state).toBe('done');
    expect(texts(only(work([first, { ...first, id: 'hand:x', account: undefined }], 20)))).toContain('kind is not known');
  });

  it('units that went to a TFSA count as sold, and the loss does not count', () => {
    const move = (amount: number) => trade('2025-01-10', 'move', -10, 0, { amount: undefined, answer: { is: 'tfsa', amount } });
    const first = trade('2024-01-10', 'buy', 10, 1000);
    expect(work([first, move(800)]).gains[0]).toMatchObject({ state: 'done', money: { before: -20000, denied: 20000, gain: 0 } });
    expect(work([first, move(1300)]).gains[0].money!.gain).toBe(30000);
    const fhsa = (isDenied?: boolean) => work([first, { ...move(800), answer: { is: 'fhsa', amount: 800, ...(isDenied === undefined ? {} : { isDenied }) } }]).gains[0];
    expect([fhsa(), fhsa(true), fhsa(false)].map(({ state, money }) => [state, money!.gain])).toEqual([['open', -20000], ['done', 0], ['done', -20000]]);
  });

  it('a fund waits for its slip, unless there was no return of capital', () => {
    const pool = (noCapital?: string[]) => only(work([trade('2025-02-01', 'buy', 10, 100, { name: 'Example ETF' })], [holding(10, { name: 'Example ETF' })], noCapital ? { pools: [{ owner: 'Alex', security: 'STU CAD', noCapital }] } : {}));
    expect(pool()).toMatchObject({ state: 'check', average: 10 });
    expect(pool().reasons).toHaveLength(2);
    expect(pool(['2025', '2026']).state).toBe('done');
  });

  it('a trade date in the last week of a year is to check, an earlier one is not', () => {
    const sold = (day: string) => work([trade('2020-02-01', 'buy', 10, 100), trade(day, 'sell', 10, 200, { isTradeDay: true })]).gains[0];
    expect([sold('2025-12-30').state, sold('2025-12-10').state]).toEqual(['check', 'done']);
  });

  it('two symbols with one ISIN are suggested, and count together once confirmed', () => {
    const trades = [trade('2024-01-10', 'buy', 10, 1000, { isin: 'CA0000000001' }), trade('2025-01-10', 'buy', 10, 1000, { security: 'STUU USD', currency: 'USD', rate: 1.4, isin: 'CA0000000001' })];
    const result = work(trades, 20);
    expect(result.suggestions).toHaveLength(1);
    const { owner, from, to } = result.suggestions[0];
    const joined = work(trades, [holding(20)], { pools: [{ owner, security: from, joinedTo: to }] });
    expect(joined.pools).toHaveLength(1);
    expect(joined.suggestions).toHaveLength(0);
  });
});

describe('amounts', () => {
  it('uses the rate of each day, with fees on both sides', () => {
    const { gains, pools } = work([trade('2024-01-10', 'buy', 10, 1000, { currency: 'USD', rate: 1.3, fee: 1, security: 'STU USD' }), trade('2025-01-10', 'sell', 10, 1200, { currency: 'USD', rate: 1.4, fee: 2, security: 'STU USD' })]);
    expect(gains[0].money).toMatchObject({ proceeds: 168000, fees: 280, cost: 130130, gain: 37590 });
    expect(pools[0].steps[0].detail).toBe('US$1,000.00 + US$1.00 fee, × 1.3, the Bank of Canada’s rate of Jan 10, 2024');
  });

  it('lines add up to the totals to the cent, over many odd amounts', () => {
    const trades = Array.from({ length: 120 }, (_, index) => trade(`${2018 + Math.floor(index / 15)}-${String(1 + (index % 12)).padStart(2, '0')}-${String(1 + (index * 7) % 27).padStart(2, '0')}`, index % 3 === 2 ? 'sell' : 'buy', 7.3331 + index / 7, 411.117 + index * 3.337, { fee: 1.013, currency: 'USD', rate: 1.2513 + index / 997 }));
    const result = work(trades, 0, { today: '2027-06-30' });
    const [pool] = result.pools;
    const withHeld = work(trades, pool.units, { today: '2027-06-30' });
    const [exact] = withHeld.pools;
    expect(exact.steps.reduce((sum, { change }) => sum + change!, 0)).toBe(exact.cost);
    for (const { money } of withHeld.gains) {
      expect(money!.gain).toBe(money!.proceeds - money!.fees - money!.cost + money!.denied);
      expect(Object.values(money!).every(Number.isInteger)).toBe(true);
    }
    const total = addUpYear(withHeld.gains);
    expect(total.gain).toBe(withHeld.gains.reduce((sum, { money }) => sum + money!.gain, 0));
    // Money in and out agrees with the costs and gains, whatever was denied.
    const paid = exact.steps.filter(({ what }) => what === 'Bought').reduce((sum, { change }) => sum + change!, 0);
    expect(paid - withHeld.gains.reduce((sum, { money }) => sum + money!.cost, 0) + total.denied).toBe(exact.cost);
  });
});

describe('what a change does', () => {
  it('names the years and sales that change, and by how much', () => {
    const trades = [trade('2023-01-10', 'buy', 10, 1000), trade('2024-05-10', 'sell', 5, 900), trade('2025-05-09', 'sell', 5, 900)];
    const { years, averages } = compareResults(work(trades), work([...trades, trade('2022-01-10', 'buy', 10, 500)], 10));
    expect(years.map(({ year, before, after }) => [year, before.gain, after.gain])).toEqual([['2024', 40000, 52500], ['2025', 40000, 52500]]);
    expect(years[0].sales).toEqual([{ name: 'STU Ltd', day: '2024-05-10', before: 40000, after: 52500 }]);
    expect(averages).toEqual([{ person: 'Alex', name: 'STU Ltd', before: null, after: 75 }]);
  });
});

describe('which account a holding is in', () => {
  const held = (extra: Partial<Asset>) => ({ id: 'x', name: 'Example', ticker: 'EXA', owner: 'Alex', assetClass: 'Stocks', holdingPlatform: 'Interactive Brokers', currency: 'CAD', country: 'Canada', quantity: 10, costBasis: 1, autoUpdate: true, ...extra }) as Asset;
  const period = (account: string, kind: 'NON_REGISTERED' | 'TFSA') => ({ platformId: 'ibkr', owner: 'Alex', account, from: '2024-01-01', to: '2024-12-31', kind });
  const run = (asset: Asset, periods: ReturnType<typeof period>[]) => workOut({ trades: [], periods, pools: [], assets: [asset], personOf: (owner) => owner, today: '2024-12-31' });
  it('goes by the files of its place when they are all of one kind, and asks otherwise', () => {
    expect(run(held({}), [period('a', 'NON_REGISTERED')]).pools).toHaveLength(1);
    expect(run(held({}), [period('a', 'NON_REGISTERED'), period('b', 'TFSA')])).toMatchObject({ pools: [], unnamed: [{ id: 'x' }] });
    expect(run(held({ accountType: 'TFSA' }), [period('a', 'NON_REGISTERED')])).toMatchObject({ pools: [], unnamed: [] });
    expect(run(held({}), [])).toMatchObject({ pools: [], unnamed: [{ id: 'x' }] });
  });
});
