import { afterEach, describe, expect, it, vi } from 'vitest';
import { makePdf } from '../../test/statements/makePdf';
import { camsPdf, cdslPdf, ISINS, nsdlPdf, SECRETS } from '../../test/statements/samples';
import { MAX_PDF_BYTES } from './pdf';
import { PasswordError, readIndianStatement } from './index';

const read = (pdf: Uint8Array, password = SECRETS.password) => readIndianStatement(pdf, password);
const brief = (statement: Awaited<ReturnType<typeof read>>) => statement.accounts.map(({ label, holdings }) => [label, holdings.map(({ isin, units, value, cost }) => [isin, units, Math.round(value), cost])]);
const rounded = (amount: number) => Math.round(amount);

describe('CDSL statement', () => {
  it('reads every account with its holdings, day, holders and total', async () => {
    const statement = await read(cdslPdf());
    expect(statement.issuer).toBe('CDSL');
    expect(new Date(statement.asOf).toISOString().slice(0, 10)).toBe('2026-11-30');
    expect(statement.problems).toEqual([]);
    expect(brief(statement)).toEqual([
      ['Zerodha Broking, ending 2233', [[ISINS.river, 250, rounded(250 * 1420.5), undefined], [ISINS.lake, 40, 3530, undefined], [ISINS.index, 120, 30168, undefined]]],
      ['Mutual fund folios', [[ISINS.flexi, 1234.567, rounded(1234.567 * 81.2345), 75000], [ISINS.small, 310.25, rounded(310.25 * 150.1), 40000], [ISINS.liquid, 42.5, 42925, undefined]]],
      ['Invented Securities, ending 3040', [[ISINS.hill, 75, rounded(75 * 640.1), undefined]]],
    ]);
    expect(statement.holders.map(({ name }) => name)).toEqual(['ASHA SAMPLE', 'ASHA SAMPLE and RAVI SAMPLE']);
    expect(statement.accounts.map(({ holderKey }) => holderKey)).toEqual(['p1', 'p1', 'p2']);
  });

  it('takes names without the fund house code, and tells stocks from funds', async () => {
    const [demat, folios] = (await read(cdslPdf())).accounts;
    expect(demat.holdings.map(({ name, kind }) => [name, kind])).toEqual([['RIVER WORKS LIMITED EQUITY SHARES', 'stock'], ['LAKE FOODS LIMITED', 'stock'], ['SAMPLE NIFTY INDEX ETF', 'fund']]);
    expect(folios.holdings[0].name).toBe('Sample Flexi Fund - Direct Plan - Growth');
  });

  it('says when the statement itself adds up to something else', async () => {
    const { problems } = await read(cdslPdf({ wrongBy: 500 }));
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^Zerodha Broking, ending 2233: Nexus read ₹388,823\.00, the statement says ₹389,323\.00\.$/);
    expect(problems[1]).toMatch(/^Everything together/);
  });

  it('names a line whose units, price and value do not fit, and leaves it out', async () => {
    const statement = await read(cdslPdf({ hasBadLine: true }));
    expect(statement.problems).toEqual([`One line could not be read: ${ISINS.hill} in Zerodha Broking, ending 2233.`]);
    expect(statement.accounts[0].holdings).toHaveLength(3);
  });

  it('leaves a pension account out of the total and says so', async () => {
    const statement = await read(cdslPdf({ hasPension: true }));
    expect(statement.problems).toEqual([]);
    expect(statement.notes[0]).toContain('NPS');
  });
});

describe('NSDL statement', () => {
  it('reads shares, bonds, gold bonds and folios', async () => {
    const statement = await read(nsdlPdf());
    expect(statement.issuer).toBe('NSDL');
    expect(statement.problems).toEqual([]);
    expect(brief(statement)).toEqual([
      ['Invented Securities, ending 3040', [[ISINS.river, 100, 142050, undefined], [ISINS.hill, 20, 12802, undefined], [ISINS.bridge, 5, 5000, undefined], [ISINS.gold, 8, 60000, undefined]]],
      ['Zerodha Broking, ending 2233', [[ISINS.lake, 40, 3530, undefined], [ISINS.liquid, 3, rounded(3 * 1005.5), undefined]]],
      ['Mutual fund folios', [[ISINS.flexi, 1234.567, rounded(1234.567 * 81.2345), 75000], [ISINS.small, 310.25, rounded(310.25 * 150.1), undefined]]],
    ]);
    expect(statement.accounts[0].holdings.slice(2).map(({ name }) => name)).toEqual(['BRIDGE FINANCE LTD SR I 8.10 NCD', 'INVENTED GOLD BOND 2029']);
    expect(statement.accounts[0].holdings.map(({ kind, symbol }) => [kind, symbol])).toEqual([['stock', 'RIVERWKS'], ['stock', 'HILLPWR'], ['bond', undefined], ['bond', undefined]]);
  });

  it('compares each account with the total printed for it', async () => {
    expect((await read(nsdlPdf({ wrongBy: -2000 }))).problems[0]).toContain('Invented Securities, ending 3040');
  });
});

describe('CAMS and KFintech statement', () => {
  it('reads what is held at the end, with its cost where one is printed', async () => {
    const statement = await read(camsPdf());
    expect(statement.issuer).toBe('CAMS');
    expect(statement.problems).toEqual([]);
    expect(statement.holders.map(({ name }) => name)).toEqual(['Asha Sample', 'Ravi Sample']);
    expect(brief(statement)).toEqual([
      ['Mutual fund folios', [[ISINS.flexi, 1234.567, rounded(1234.567 * 81.2345), 75000], [ISINS.small, 310.25, rounded(310.25 * 150.1), undefined]]],
      ['Mutual fund folios', [[ISINS.small, 500, 75050, 65000]]],
    ]);
    expect(statement.accounts[0].holdings[0].name).toBe('Sample Flexi Fund - Direct Plan - Growth');
  });

  it('knows KFintech by its mark', async () => expect((await read(camsPdf({ mark: 'KFINCASWS-1' }))).issuer).toBe('KFintech'));
  it('compares with the total on the first page', async () => expect((await read(camsPdf({ wrongBy: 1000 }))).problems[0]).toMatch(/^Everything together/));
});

describe('what Nexus refuses', () => {
  const page = (...lines: string[]) => makePdf([[...lines, ...Array.from({ length: 30 }, (_, index) => `Line ${index}`)].map((text, index) => ({ text, x: 30, y: 800 - index * 12 }))]);
  it('a wrong or missing password', async () => {
    await expect(read(cdslPdf(), 'wrong')).rejects.toBeInstanceOf(PasswordError);
    await expect(read(cdslPdf(), '')).rejects.toThrow('This password does not open the PDF.');
  });
  it('opens one without a password', async () => expect((await read(cdslPdf({}, ''), '')).accounts).toHaveLength(3));
  it('a summary, MFCentral, a scan, another PDF, and a file that is no PDF', async () => {
    await expect(read(camsPdf({ kind: 'Summary' }))).rejects.toThrow('Ask CAMS or KFintech for the "Detailed" one');
    await expect(read(page('MFCentral', 'Consolidated Account Statement'))).rejects.toThrow('MFCentral, which Nexus cannot read yet');
    await expect(read(makePdf([[]]))).rejects.toThrow('picture without text');
    await expect(read(page('Electricity bill'))).rejects.toThrow('Nexus does not know this PDF');
    await expect(read(new TextEncoder().encode('name,units'))).rejects.toThrow('This is not a PDF.');
    await expect(read(page('NSDL Consolidated Account Statement'))).rejects.toThrow('could not find its accounts');
  });
  it('a damaged PDF, without quoting it', async () => {
    const cut = cdslPdf().slice(0, 900);
    await expect(read(cut)).rejects.toThrow(/could not open this PDF|does not open/);
  });
  it('files and page counts far beyond a statement', async () => {
    await expect(read(new Uint8Array(MAX_PDF_BYTES + 1))).rejects.toThrow('larger than 10 MB');
    await expect(read(makePdf(Array.from({ length: 301 }, () => [])))).rejects.toThrow('more than 300 pages');
  });
});

describe('private details', () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each([['CDSL', cdslPdf], ['NSDL', nsdlPdf], ['CAMS', camsPdf]] as const)('%s: none is kept, logged or sent', async (_name, make) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
    const { asOf: _day, ...statement } = await read(make());
    const kept = JSON.stringify(statement);
    for (const secret of Object.values(SECRETS)) expect(kept).not.toContain(secret);
    // No number as long as a folio, an account or a telephone number.
    expect(kept).not.toMatch(/\b\d{7,}\b/);
    expect(logs.flatMap((log) => log.mock.calls)).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
