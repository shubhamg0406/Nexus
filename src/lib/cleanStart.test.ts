// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { Asset } from '../store/db';
import { normalizePortfolio } from '../store/portfolioHelpers';
import type { PortfolioDocument } from '../store/portfolioHelpers';
import { countChanges, readBackup, restoreBackup } from './backup';
import { buildExportPayload } from './dataPortability';
import { householdOf, householdWith, knownOwners, linkPersonToMember, upsertRoomRecord } from './householdFinance';
import { applyHoldingsUpdate, deleteHoldings, listPeople, listSources, peopleToChoose, personNamed } from './sources';
import type { SourceRecord } from './sources';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 30, 18);
const members = [{ email: 'alex@example.com', role: 'owner' as const }, { email: 'sam@example.com', role: 'partner' as const }];
const holding = (id: string, owner: string, holdingPlatform: string, more: Partial<Asset> = {}): Asset => ({ id, name: `Example ${id}`, quantity: 2, costBasis: 10, currency: 'CAD', owner, country: 'Canada', assetClass: 'TFSA', autoUpdate: false, currentPrice: 7, holdingPlatform, ...more });
const place = (platformId: string, platformName: string, owner: string, more: Partial<SourceRecord> = {}): SourceRecord => ({ platformId, platformName, owner, method: 'file', updatedAt: NOW - 2 * DAY, ...more });
const start = (more: Partial<PortfolioDocument> = {}) => normalizePortfolio({
  members, primaryCurrency: 'CAD', secondaryCurrency: 'USD', baseCurrency: 'CAD',
  assets: [holding('a', 'Alex', 'Wealthsimple'), holding('b', 'Sam', 'Fidelity'), holding('c', 'Example Inc', 'Wealthsimple'), holding('d', 'Maple Example', '')],
  sources: [place('wealthsimple', 'Wealthsimple', 'Alex'), place('fidelity', 'Fidelity', 'Sam'), place('wealthsimple', 'Wealthsimple', 'Example Inc')],
  dividends: [{ id: 'd', name: 'Example a', owner: 'Alex', day: '2026-06-01', currency: 'CAD', amount: 3 }], ...more,
});
const peopleOf = (portfolio: PortfolioDocument) => listPeople(portfolio.assets, householdOf(portfolio).people, portfolio.members, [{ email: 'alex@example.com', name: '' }], knownOwners(portfolio));
const offered = (portfolio: PortfolioDocument) => peopleToChoose(peopleOf(portfolio)).map(({ name }) => name).sort();
const inSettings = (portfolio: PortfolioDocument) => householdOf(portfolio).people.map(({ displayName }) => displayName).sort();
const rowsOf = (portfolio: PortfolioDocument) => listSources({ assets: portfolio.assets, records: portfolio.sources ?? [], people: peopleOf(portfolio), now: NOW });
const add = (portfolio: PortfolioDocument, assets: Asset[], source: SourceRecord) => applyHoldingsUpdate(portfolio, {
  changes: assets.map((after) => ({ id: after.id, kind: 'added', accountLabel: '', name: after.name, before: null, after, costEstimated: false, selected: true })), source,
}, NOW).portfolio;
const EVERYBODY = ['Alex', 'Example Inc', 'Maple Example', 'Sam'];
const WITH_PLACE = ['Alex', 'Example Inc', 'Sam'];

describe('a clean start', () => {
  it.each([false, true])('keeps the names, asks for the files, and comes back whole (history deleted: %s)', (withHistory) => {
    const before = start();
    const copy = buildExportPayload({ ...before, assetClasses: [] } as never);
    let now = deleteHoldings(before, withHistory);
    expect(now.assets).toEqual([]);
    expect(now.dividends).toHaveLength(withHistory ? 0 : 1);
    expect([offered(now), inSettings(now)]).toEqual([EVERYBODY, EVERYBODY]);
    expect(rowsOf(now).map(({ owner, state, headline }) => [owner, state, headline]).sort()).toEqual(WITH_PLACE.map((name) => [name, 'due', 'Needs its file']));

    const [alex, sam] = ['Alex', 'Sam'].map((name) => peopleToChoose(peopleOf(now)).find((person) => person.name === name)!.label);
    now = add(now, [holding('n1', alex, 'Wealthsimple')], place('wealthsimple', 'Wealthsimple', alex));
    now = add(now, [holding('n2', sam, 'Fidelity')], place('fidelity', 'Fidelity', sam));
    expect([offered(now), inSettings(now)]).toEqual([EVERYBODY, EVERYBODY]);
    expect(rowsOf(now).map(({ owner, state }) => [owner, state]).sort()).toEqual([['Alex', 'fine'], ['Example Inc', 'due'], ['Sam', 'fine']]);

    const { data } = readBackup(JSON.parse(JSON.stringify(copy)));
    const { portfolio: back } = restoreBackup(now, { data, mode: 'replace', expected: countChanges(now.assets, data, 'replace') }, NOW);
    expect([...back.assets].sort((left, right) => left.id.localeCompare(right.id))).toEqual(before.assets);
    expect(back.dividends).toEqual(before.dividends);
    expect([offered(back), inSettings(back)]).toEqual([offered(before), inSettings(before)]);
    const seen = (portfolio: PortfolioDocument) => rowsOf(portfolio).map(({ key, state, holdings }) => [key, state, holdings.map(({ id }) => id)]).sort();
    expect(seen(back)).toEqual(seen(before));
  });

  it('knows names from room, dividends and trades alone, and an address only without a name', () => {
    const empty = normalizePortfolio({ members });
    expect(offered(empty)).toEqual(['alex@example.com', 'sam@example.com']);
    expect(offered({ ...empty, dividends: start().dividends })).toEqual(['Alex', 'alex@example.com', 'sam@example.com']);
    expect(offered({ ...empty, members: [members[0]], dividends: start().dividends })).toEqual(['Alex']);
    expect(offered({ ...empty, members: [members[0]], trades: [{ owner: 'Sam' }] as never })).toEqual(['Sam']);
    const first = start({ sources: [], dividends: [] });
    const person = householdOf(first).people.find(({ displayName }) => displayName === 'Sam')!;
    const withRoom = { ...first, householdFinance: upsertRoomRecord(householdOf(first), { personId: person.id, programCode: 'CA_TFSA', periodKey: '2026', currency: 'CAD', openingRoom: 7000, adjustments: 0, asOfDate: '2026-01-01', source: 'user_entered' }) };
    // Deleted before Nexus kept names.
    expect(householdOf({ ...withRoom, assets: [] }).people).toHaveLength(1);
    expect(householdOf({ ...withRoom, assets: [] }).people[0]).toMatchObject({ id: person.id, displayName: 'Sam', jurisdictions: ['CA'] });
  });

  it('shows a linked, renamed or differently spelled person once', () => {
    const base = start();
    const sam = householdOf(base).people.find(({ displayName }) => displayName === 'Sam')!;
    const linked = { ...base, householdFinance: linkPersonToMember(householdWith(base, sam.id), sam.id, members[1]) };
    const gone = deleteHoldings(linked, true);
    expect(peopleOf(gone).filter(({ memberEmail }) => memberEmail === 'sam@example.com')).toMatchObject([{ label: 'Sam', name: 'Sam', aliases: ['Sam', 'sam@example.com'] }]);
    // Under a second name, linked to the same member.
    const second = add(gone, [holding('s', 'Samantha', 'Fidelity')], place('fidelity', 'Fidelity', 'Samantha'));
    const id = householdOf(second).people.find(({ displayName }) => displayName === 'Samantha')!.id;
    const merged = { ...second, householdFinance: linkPersonToMember(householdWith(second, id), id, members[1]) };
    expect(peopleOf(merged).filter(({ memberEmail }) => memberEmail === 'sam@example.com')).toHaveLength(1);
    expect(rowsOf(merged).filter(({ platform }) => platform.id === 'fidelity')).toHaveLength(1);
    // An old name with nothing left under it goes.
    expect(inSettings({ ...merged, sources: [place('fidelity', 'Fidelity', 'Samantha')] })).toEqual(['Alex', 'Example Inc', 'Maple Example', 'Samantha']);
    expect(householdOf(start({ sources: [place('fidelity', 'Fidelity', ' sam ')] })).people.map(({ displayName }) => displayName)).toEqual(['Alex', 'Sam', 'Example Inc', 'Maple Example']);
  });

  it('links a person who is only known from a place, also when the household was saved without them', () => {
    const gone = deleteHoldings(start({ householdFinance: householdOf(start({ sources: [], assets: [holding('a', 'Alex', 'Wealthsimple')] })) }), true);
    const { id } = householdOf(gone).people.find(({ displayName }) => displayName === 'Sam')!;
    expect(linkPersonToMember(householdWith(gone, id), id, members[1]).people.find((person) => person.id === id)?.linkedMemberEmail).toBe('sam@example.com');
  });

  it('takes a typed name for the person who has it', () => {
    const people = peopleOf(start());
    expect(personNamed(people, ' sam ')).toBe(people.find(({ name }) => name === 'Sam'));
    expect(personNamed(people, 'Priya  Example')).toMatchObject({ label: 'Priya Example', name: 'Priya Example' });
    expect(personNamed(people, '  ')).toBeNull();
  });
});
