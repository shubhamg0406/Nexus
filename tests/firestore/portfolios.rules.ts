import { readFileSync } from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection, deleteDoc, doc, getDoc, getDocs, onSnapshot, query, runTransaction, serverTimestamp, setDoc, where,
  type Firestore,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDefaultPortfolio, normalizePortfolio, type PortfolioDocument } from '../../src/store/portfolioHelpers';

const OWNER = { uid: 'owner-uid', email: 'owner@example.com' };
const PARTNER = { uid: 'partner-uid', email: 'partner@example.com' };
const STRANGER = { uid: 'stranger-uid', email: 'stranger@example.com' };
type Person = typeof OWNER;

let env: RulesTestEnvironment;

function as(person: Person, claims: Record<string, unknown> = {}) {
  return env.authenticatedContext(person.uid, { email: person.email, email_verified: true, ...claims })
    .firestore() as unknown as Firestore;
}

async function seed(id: string, data: Record<string, unknown>) {
  await env.withSecurityRulesDisabled((context) => setDoc(doc(context.firestore() as unknown as Firestore, 'portfolios', id), data));
}

/** The query in PortfolioContext. */
function listOwn(db: Firestore, person: Person) {
  return query(collection(db, 'portfolios'), where('memberEmails', 'array-contains', person.email.toLowerCase()));
}

/** What mutatePortfolio in PortfolioContext writes: the whole normalized document. */
async function saveLikeTheApp(db: Firestore, id: string, change: (current: PortfolioDocument) => PortfolioDocument) {
  const current = normalizePortfolio((await getDoc(doc(db, 'portfolios', id))).data() as Partial<PortfolioDocument>);
  const next = change(current);
  await setDoc(doc(db, 'portfolios', id), {
    ...JSON.parse(JSON.stringify({
      ...next,
      memberEmails: next.members.map((member) => member.email.toLowerCase()),
      currencySettingsVersion: 1,
    })),
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

/** What bindMemberUidToPortfolio in PortfolioContext writes on a member's first visit. */
function bindUid(db: Firestore, id: string, person: Person) {
  return runTransaction(db, async (transaction) => {
    const ref = doc(db, 'portfolios', id);
    const current = normalizePortfolio((await transaction.get(ref)).data() as Partial<PortfolioDocument>);
    const members = current.members.map((member) => (
      member.email.toLowerCase() === person.email && !member.uid ? { ...member, uid: person.uid } : member));
    transaction.set(ref, {
      members,
      memberEmails: members.map((member) => member.email.toLowerCase()),
      updatedAt: serverTimestamp(),
    }, { merge: true });
  });
}

const rename = (current: PortfolioDocument) => ({ ...current, name: 'Edited' });

const shared = {
  assets: [],
  assetClasses: [],
  ownerEmail: OWNER.email,
  ownerUid: OWNER.uid,
  members: [{ email: OWNER.email, role: 'owner', uid: OWNER.uid }, { email: PARTNER.email, role: 'partner' }],
  memberEmails: [OWNER.email, PARTNER.email],
};

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-nexus',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
beforeEach(() => env.clearFirestore());
afterAll(() => env?.cleanup());

describe('personal portfolio', () => {
  const id = `user-${OWNER.uid}`;
  const create = (db: Firestore) => runTransaction(db, async (transaction) => {
    const ref = doc(db, 'portfolios', id);
    if ((await transaction.get(ref)).exists()) return;
    transaction.set(ref, {
      ...JSON.parse(JSON.stringify(createDefaultPortfolio(OWNER.email, OWNER.uid, id))),
      updatedAt: serverTimestamp(),
    });
  });

  it('is created on first sign-in, then listed and edited', async () => {
    const db = as(OWNER);
    await assertSucceeds(create(db));
    await assertSucceeds(create(db));
    expect((await assertSucceeds(getDocs(listOwn(db, OWNER)))).size).toBe(1);
    await assertSucceeds(saveLikeTheApp(db, id, rename));
  });

  it('cannot be created for someone else, by an unverified email, or under another id', async () => {
    const data = { ownerUid: STRANGER.uid, ownerEmail: STRANGER.email, members: [], memberEmails: [STRANGER.email] };
    await assertFails(setDoc(doc(as(STRANGER), 'portfolios', id), data));
    await assertFails(setDoc(doc(as(STRANGER), 'portfolios', 'anything'), data));
    await assertFails(create(as(OWNER, { email_verified: false })));
  });
});

describe('shared portfolio', () => {
  beforeEach(() => seed('household', shared));

  it('is listed live and edited by both people', async () => {
    for (const person of [OWNER, PARTNER]) {
      const db = as(person);
      const size = await new Promise<number>((resolve, reject) => {
        const stop = onSnapshot(listOwn(db, person), (snapshot) => { stop(); resolve(snapshot.size); }, reject);
      });
      expect(size).toBe(1);
      await assertSucceeds(saveLikeTheApp(db, 'household', rename));
    }
  });

  it('lets a new member add their own uid', async () => {
    await assertSucceeds(bindUid(as(PARTNER), 'household', PARTNER));
    await assertSucceeds(saveLikeTheApp(as(PARTNER), 'household', rename));
  });

  it('lets only the owner invite and remove people', async () => {
    const invite = (current: PortfolioDocument): PortfolioDocument => ({
      ...current, members: [...current.members, { email: STRANGER.email, role: 'partner' }],
    });
    const removePartner = (current: PortfolioDocument) => ({
      ...current, members: current.members.filter((member) => member.email !== PARTNER.email),
    });
    await assertFails(saveLikeTheApp(as(PARTNER), 'household', invite));
    await assertSucceeds(saveLikeTheApp(as(OWNER), 'household', invite));
    await assertSucceeds(saveLikeTheApp(as(OWNER), 'household', removePartner));
    await assertFails(getDoc(doc(as(PARTNER), 'portfolios', 'household')));
  });

  it.each([
    ['take ownership', { ownerEmail: PARTNER.email }],
    ['take the owner uid', { ownerUid: PARTNER.uid }],
    ['become an owner', { members: [shared.members[0], { email: PARTNER.email, role: 'owner', uid: PARTNER.uid }] }],
    ['become an owner with an extra field', { members: [shared.members[0], { email: PARTNER.email, role: 'owner', note: 'x' }] }],
    ['change the owner entry', { members: [{ ...shared.members[0], uid: PARTNER.uid }, shared.members[1]] }],
    ['add an entry without an address', { members: [...shared.members, { email: '', role: 'owner', uid: PARTNER.uid }] }],
  ])('does not let a member %s', async (_name, change) => {
    await assertFails(setDoc(doc(as(PARTNER), 'portfolios', 'household'), change, { merge: true }));
  });

  it('is closed to strangers, unverified emails and signed-out visitors', async () => {
    const visitors = [as(STRANGER), as(PARTNER, { email_verified: false }), env.unauthenticatedContext().firestore() as unknown as Firestore];
    for (const db of visitors) {
      await assertFails(getDoc(doc(db, 'portfolios', 'household')));
      await assertFails(getDocs(listOwn(db, PARTNER)));
      await assertFails(getDocs(collection(db, 'portfolios')));
      await assertFails(setDoc(doc(db, 'portfolios', 'household'), { name: 'x' }, { merge: true }));
    }
  });

  it('cannot be deleted from the browser', async () => {
    await assertFails(deleteDoc(doc(as(OWNER), 'portfolios', 'household')));
  });
});

describe('old documents', () => {
  it('without ownerEmail: every member can edit and manage people', async () => {
    const { ownerEmail: _email, ownerUid: _uid, ...legacy } = shared;
    await seed('legacy', legacy);
    await assertSucceeds(saveLikeTheApp(as(PARTNER), 'legacy', rename));
    await assertSucceeds(saveLikeTheApp(as(OWNER), 'legacy', (current) => ({
      ...current, members: [...current.members, { email: STRANGER.email, role: 'partner' }],
    })));
    await assertFails(getDoc(doc(as({ uid: 'x', email: 'x@example.com' }), 'portfolios', 'legacy')));
  });

  it('with a null owner: members can still edit', async () => {
    await seed('legacy', { ...shared, ownerEmail: null, ownerUid: null });
    await assertSucceeds(saveLikeTheApp(as(PARTNER), 'legacy', rename));
  });

  it('with mixed-case addresses: a lower-case member can edit, and the app repairs the list', async () => {
    await seed('legacy', {
      ...shared,
      ownerEmail: 'Owner@Example.com',
      members: [{ email: 'Owner@Example.com', role: 'owner' }, { email: PARTNER.email, role: 'partner' }],
      memberEmails: ['Owner@Example.com', PARTNER.email],
    });
    // The app's query is case sensitive, so the owner cannot find the portfolio until someone saves it.
    expect((await assertSucceeds(getDocs(listOwn(as(OWNER), OWNER)))).size).toBe(0);
    await assertSucceeds(getDoc(doc(as(OWNER), 'portfolios', 'legacy')));
    await assertSucceeds(saveLikeTheApp(as(PARTNER), 'legacy', rename));
    expect((await assertSucceeds(getDocs(listOwn(as(OWNER), OWNER)))).size).toBe(1);
    await assertSucceeds(bindUid(as(OWNER), 'legacy', OWNER));
    await assertSucceeds(saveLikeTheApp(as(OWNER), 'legacy', rename));
  });

  it('without memberEmails: nobody can read it from the browser', async () => {
    const { memberEmails: _emails, ...legacy } = shared;
    await seed('legacy', legacy);
    await assertFails(getDoc(doc(as(OWNER), 'portfolios', 'legacy')));
  });
});

it('keeps every other collection for the server', async () => {
  for (const name of ['user_ai_credentials', 'splitwise_connections', 'household_links', 'ai_runs']) {
    await assertFails(getDoc(doc(as(OWNER), name, OWNER.uid)));
    await assertFails(setDoc(doc(as(OWNER), name, OWNER.uid), { uid: OWNER.uid }));
  }
});
