import type { User } from 'firebase/auth';
import { getSetting, saveSetting } from './db';
import type { PortfolioDocument, PortfolioSummary } from './portfolioHelpers';

/**
 * A copy of the portfolio to try things in. It is kept in this browser only: nobody else can open it,
 * nothing on the server knows of it, and no total includes it.
 */
export const TEST_PORTFOLIO_ID = 'test-portfolio';

const storageKey = (uid: string) => `testPortfolio:${uid}`;

export const TEST_SUMMARY: PortfolioSummary = { id: TEST_PORTFOLIO_ID, name: 'Test portfolio', ownerEmail: '', isPersonal: true, isTest: true };

export function copyForTest(portfolio: PortfolioDocument, user: Pick<User, 'uid' | 'email'>): PortfolioDocument {
  const { restorePoints: _points, dailyTotals: _days, changeMonths: _months, changeBase: _base, updatedAt: _at, ...rest } = portfolio;
  const email = user.email?.toLowerCase() ?? '';
  return { ...rest, name: TEST_SUMMARY.name, isPersonal: true, ownerEmail: email, ownerUid: user.uid, members: [{ email, role: 'owner', uid: user.uid }], memberEmails: [email] };
}

export const loadTestPortfolio = (uid: string) => getSetting<PortfolioDocument>(storageKey(uid));
export const storeTestPortfolio = (uid: string, portfolio: PortfolioDocument | null) => saveSetting(storageKey(uid), portfolio);
