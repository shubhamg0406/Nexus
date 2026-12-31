// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Asset } from '../../store/db';
import type { HoldingsUpdateInput, Person } from '../../lib/sources';
import { camsPages, cdslPages, ISINS, SECRETS } from '../../test/statements/samples';
import type { Text } from '../../test/statements/makePdf';

const state = vi.hoisted(() => ({ assets: [] as unknown[], sources: [] as unknown[], apply: vi.fn(), pages: [] as unknown[], password: '' }));
vi.mock('../../store/PortfolioContext', () => ({ usePortfolio: () => ({ assets: state.assets, savedAssets: state.assets, sources: state.sources, rates: {}, applyHoldingsUpdate: state.apply, undoHoldingsUpdate: vi.fn() }) }));
// The real reader is tested with real PDFs elsewhere; happy-dom has no worker to run it in.
vi.mock('../../lib/indianStatement/pdf', async (original) => {
  const real = await original<typeof import('../../lib/indianStatement/pdf')>();
  return { ...real, readPdf: async (_data: Uint8Array, password: string) => { if (password !== state.password) throw new real.PasswordError(); return state.pages; } };
});

vi.mock('../../store/ConnectedAccountsContext', () => ({ useConnectedAccounts: () => ({ upstox: null }) }));

import { IndianStatementStep } from './IndianStatementStep';

const toPages = (pages: Text[][]) => pages.map((texts) => ({
  sideways: texts.filter(({ isSideways }) => isSideways).map(({ text }) => text).join(''),
  pieces: texts.filter(({ isSideways }) => !isSideways).map(({ text, x, y, size = 7 }) => ({ text, x, y, size, right: x + text.length * size * 0.5 })),
}));
const people: Person[] = ['Asha', 'Ravi'].map((label) => ({ label, name: label, aliases: [label], hasHoldings: true }));
const open = async (password = SECRETS.password) => {
  render(<IndianStatementStep people={people} back="Update" onBack={vi.fn()} onDone={vi.fn()} onFindSymbols={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('Statement PDF'), { target: { files: [new File(['%PDF-'], `${SECRETS.pan}.pdf`, { type: 'application/pdf' })] } });
  await userEvent.type(screen.getByLabelText(/Password of the PDF/), password);
  fireEvent.submit(screen.getByLabelText(/Password of the PDF/).closest('form')!);
};
const see = async () => userEvent.click(await screen.findByRole('button', { name: 'See the changes' }));
const answer = (group: string, name: string) => userEvent.click(within(screen.getByRole('radiogroup', { name: group })).getByRole('radio', { name }));

beforeEach(() => {
  Object.assign(state, { assets: [], sources: [], pages: toPages(cdslPages()), password: SECRETS.password });
  state.apply.mockReset().mockImplementation(async (input: HoldingsUpdateInput) => ({ holdings: { appliedAt: 1, steps: [] }, updateId: 'u', previousSource: null, source: input.source }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('reads, asks who is who, shows the changes and saves them, and nothing private gets out', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const send = vi.spyOn(XMLHttpRequest.prototype, 'send');
  const store = vi.spyOn(Storage.prototype, 'setItem');
  const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
  await open();
  expect(await screen.findByText('Who is who?')).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Asha', checked: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'See the changes' })).toHaveProperty('disabled', true);
  await answer('Who is ASHA SAMPLE and RAVI SAMPLE', 'Ravi');
  const seen = [document.body.innerHTML];
  await see();
  expect(screen.getByText('7 new')).toBeTruthy();
  expect(screen.getAllByText('Cost not known')).toHaveLength(5);
  seen.push(document.body.innerHTML);
  await userEvent.click(screen.getByRole('button', { name: 'Apply 7 changes' }));
  expect(await screen.findByText('Saved')).toBeTruthy();
  seen.push(document.body.innerHTML);

  const [input] = state.apply.mock.calls[0] as [HoldingsUpdateInput];
  expect([input.source, ...input.otherSources!].map(({ owner, asOf }) => [owner, asOf])).toEqual(['Asha', 'Ravi'].map((owner) => [owner, input.source.asOf]));
  expect(input.changes.map(({ after }) => [after!.owner, after!.holdingPlatform, after!.costBasis])).toEqual([
    ...Array(3).fill(['Asha', 'Zerodha', 0]), ['Asha', 'Indian statement (CAS)', 75000], ['Asha', 'Indian statement (CAS)', 40000], ['Asha', 'Indian statement (CAS)', 0], ['Ravi', 'Invented Securities', 0],
  ]);
  const out = [...seen, JSON.stringify(state.apply.mock.calls)].join('\n');
  for (const [name, secret] of Object.entries(SECRETS)) expect(out, name).not.toContain(secret);
  expect([fetch, send, store, ...logs].flatMap(({ mock }) => mock.calls as unknown[][])).toEqual([]);
});

it('says a wrong password and lets you try again', async () => {
  await open('nope');
  expect((await screen.findByRole('alert')).textContent).toBe('This password does not open the PDF.');
  expect(screen.queryByText('Who is who?')).toBeNull();
});

it('waits for a separate yes when the totals differ or newer data is saved', async () => {
  state.pages = toPages(cdslPages({ wrongBy: 500 }));
  state.sources = [{ platformId: 'my-spreadsheet', platformName: 'My spreadsheet', owner: '', method: 'file', updatedAt: Date.UTC(2026, 11, 20) }];
  state.assets = [{ id: 'cash', name: 'Cash', owner: 'Asha', quantity: 1, costBasis: 1, currentPrice: 1, assetClass: 'Cash', currency: 'CAD', country: 'Canada' }];
  await open();
  await screen.findByText('Who is who?');
  await answer('Who is ASHA SAMPLE and RAVI SAMPLE', 'Leave out');
  await see();
  expect(screen.getByText(/Your spreadsheet was updated later, on December 20, 2026/)).toBeTruthy();
  expect(screen.getByText(/Zerodha Broking, ending 2233: Nexus read/)).toBeTruthy();
  const apply = screen.getByRole('button', { name: 'Apply 6 changes' });
  expect(apply).toHaveProperty('disabled', true);
  await userEvent.click(screen.getByRole('checkbox', { name: 'I have checked it, save anyway' }));
  expect(apply).toHaveProperty('disabled', false);
});

it('says that a statement is old even when nothing newer is saved', async () => {
  state.pages = toPages(cdslPages({ day: '31-10-2024' }));
  await open();
  await screen.findByText('Who is who?');
  await answer('Who is ASHA SAMPLE and RAVI SAMPLE', 'Leave out');
  await see();
  expect(screen.getByText('This statement is from October 31, 2024. A newer one may be in your e-mail.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Apply 6 changes' })).toHaveProperty('disabled', true);
});

it('answers several look-alikes at once, and takes a cost only when it is ticked', async () => {
  const saved = (id: string, extra: Partial<Asset>): Asset => ({ id, owner: 'Asha', currency: 'INR', country: 'India', assetClass: 'Mutual Funds', holdingPlatform: 'Groww', autoUpdate: true, ...extra }) as Asset;
  state.pages = toPages(camsPages());
  state.assets = [
    saved('flexi', { name: 'Sample Flexi Fund Direct', quantity: 1234.567, costBasis: 70000, ticker: 'AMFI:100001' }),
    saved('small', { name: 'Sample Small Cap Fund', quantity: 300, costBasis: 0, ticker: 'AMFI:100002' }),
  ];
  await open();
  await screen.findByText('Who is who?');
  await see();
  await userEvent.click(screen.getByRole('button', { name: 'All 2 are the same' }));
  expect(screen.queryByText('Nexus needs to know')).toBeNull();
  const tick = screen.getByRole('checkbox', { name: /Sample Flexi Fund Direct/ });
  expect(tick).toHaveProperty('checked', false);
  await userEvent.click(tick);
  await userEvent.click(screen.getByRole('button', { name: 'Apply 3 changes' }));
  await waitFor(() => expect(state.apply).toHaveBeenCalled());
  const { changes } = state.apply.mock.calls[0][0] as HoldingsUpdateInput;
  expect(changes.map(({ before, after }) => [before?.id, after!.quantity, after!.costBasis, after!.statementIds])).toEqual([
    ['flexi', 1234.567, 75000, [`isin:${ISINS.flexi}`]], ['small', 310.25, 0, [`isin:${ISINS.small}`]], [undefined, 500, 65000, [`isin:${ISINS.small}`]],
  ]);
});

it('has no way to the old server route, and PDF.js runs no script from a file', () => {
  const sources = [...readdirSync('src/lib/indianStatement').filter((name) => !name.includes('.test.')).map((name) => `src/lib/indianStatement/${name}`), 'src/components/sources/IndianStatementStep.tsx', 'src/components/sources/SourcesPage.tsx'];
  for (const path of sources) expect(readFileSync(path, 'utf8'), path).not.toMatch(/casImportApi|importCasPdf|connections\/cas|casparser\.in|\bfetch\(|localStorage|console\./);
  for (const name of ['pdf.min.mjs', 'pdf.worker.min.mjs']) expect(readFileSync(`node_modules/pdfjs-dist/legacy/build/${name}`, 'utf8'), name).not.toMatch(/\bnew Function\(|\beval\(/);
});

it('starts an empty Nexus with a name instead of an address, and warns of no newer data', async () => {
  state.sources = [{ platformId: 'my-spreadsheet', platformName: 'My spreadsheet', owner: '', method: 'file', updatedAt: Date.UTC(2026, 11, 20) }];
  const address: Person = { label: 'asha@example.com', name: 'asha@example.com', aliases: ['asha@example.com'], hasHoldings: false };
  render(<IndianStatementStep people={[address]} back="Update" onBack={vi.fn()} onDone={vi.fn()} onFindSymbols={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('Statement PDF'), { target: { files: [new File(['%PDF-'], 'a.pdf', { type: 'application/pdf' })] } });
  await userEvent.type(screen.getByLabelText(/Password of the PDF/), SECRETS.password);
  fireEvent.submit(screen.getByLabelText(/Password of the PDF/).closest('form')!);
  await screen.findByText('Who is who?');
  await answer('Who is ASHA SAMPLE', 'Somebody else');
  await answer('Who is ASHA SAMPLE and RAVI SAMPLE', 'Leave out');
  expect(screen.getByRole('button', { name: 'See the changes' })).toHaveProperty('disabled', true);
  await userEvent.type(screen.getByLabelText('Their name'), ' Asha ');
  await see();
  expect(screen.queryByText(/was updated later/)).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: /^Apply/ }));
  const [input] = state.apply.mock.calls[0] as [HoldingsUpdateInput];
  expect([input.source.owner, ...new Set(input.changes.map(({ after }) => after!.owner))]).toEqual(['Asha', 'Asha']);
});
