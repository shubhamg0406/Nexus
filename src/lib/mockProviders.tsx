import React, { useMemo, useState, lazy, Suspense } from 'react';
import { markNumber } from './numberChecks';
import type { User } from 'firebase/auth';
import type { Asset, AssetClassDef } from '../store/db';
import type { PortfolioBaseCurrency, PortfolioCurrency, PortfolioDocument, PortfolioMember, PortfolioSummary } from '../store/portfolioHelpers';
import type { PriceProviderSettings } from '../lib/api';
import { PortfolioContext, type ImportProgress, type PortfolioContextType } from '../store/PortfolioContext';
import type { UserProviderOverrides } from '../store/userPreferences';
import { SplitwiseContext, type SplitwiseContextType } from '../store/SplitwiseContext';
import { ConnectedAccountsContext, type ConnectedAccountsContextType } from '../store/ConnectedAccountsContext';
import { AuthContext } from '../store/AuthContext';
import { DEFAULT_PRICE_PROVIDER_SETTINGS } from '../lib/api';
import { DEFAULT_USER_PROVIDER_OVERRIDES } from '../store/userPreferences';
import {
  addContributionEvent as appendContributionEvent,
  buildHouseholdFinanceBaseline,
  linkPersonToMember as linkFinancePersonToMember,
  upsertRoomRecord as upsertFinanceRoomRecord,
} from './householdFinance';
import { copyForTest, TEST_PORTFOLIO_ID, TEST_SUMMARY } from '../store/testPortfolio';
import { getScene } from './mockScenes';
import { SampleModeProvider } from './samplePortfolio';
import { restoreBackup } from './backup';
import { dividendRoom } from './dividends';
import { tradeRoom } from './trades';
import { settleEditedCost } from './holdingsUpdate';
import { applyHoldingsUpdate, saveSource, undoHoldingsUpdate } from './sources';

const MOCK_USER = {
  uid: 'mock-user-1',
  email: 'demo@nexus.local',
  displayName: 'Demo User',
  emailVerified: true,
  isAnonymous: false,
  providerData: [],
  metadata: {},
  refreshToken: '',
  tenantId: null,
  photoURL: null,
  providerId: 'google.com',
  delete: async () => {},
  getIdToken: async () => 'mock-token',
  getIdTokenResult: async () => ({}) as any,
  reload: async () => {},
  toJSON: () => ({}),
} as User;

const MOCK_PORTFOLIO_ID = 'mock-portfolio';

const MOCK_PORTFOLIO_DOC: PortfolioDocument = {
  assets: [
    { id: 'asset-1', name: 'VTI', ticker: 'VTI', quantity: 10, costBasis: 2600, currency: 'USD', owner: 'Demo User', country: 'Canada', assetClass: 'US Total Market ETF', autoUpdate: true, currentPrice: 275.5, priceFetchStatus: 'success', priceProvider: 'yahoo', priceAsOf: Date.now(), priceCheckedAt: Date.now() },
    { id: 'asset-2', name: 'VXUS', ticker: 'VXUS', quantity: 8, costBasis: 900, currency: 'USD', owner: 'Demo User', country: 'Canada', assetClass: 'International Equity ETF', autoUpdate: true, currentPrice: 62.3, priceFetchStatus: 'success', priceProvider: 'yahoo', priceAsOf: Date.now(), priceCheckedAt: Date.now() },
    { id: 'asset-3', name: 'XIC', ticker: 'XIC:TO', quantity: 15, costBasis: 540, currency: 'CAD', owner: 'Demo User', country: 'Canada', assetClass: 'Canada Equity ETF', autoUpdate: true, currentPrice: 38.2, priceFetchStatus: 'success', priceProvider: 'yahoo', priceAsOf: Date.now(), priceCheckedAt: Date.now() },
    { id: 'asset-4', name: 'VAB', ticker: 'VAB:TO', quantity: 20, costBasis: 480, currency: 'CAD', owner: 'Demo User', country: 'Canada', assetClass: 'Canadian Bond ETF', autoUpdate: true, currentPrice: 24.1, priceFetchStatus: 'success', priceProvider: 'yahoo', priceAsOf: Date.now() - 6 * 86_400_000 },
    { id: 'asset-5', name: 'NIFTY 50 ETF', ticker: 'NSE:NIFTY', quantity: 5, costBasis: 1200, currency: 'INR', owner: 'Demo User', country: 'India', assetClass: 'India Index ETF', autoUpdate: true, currentPrice: 255, priceFetchStatus: 'failed', priceProvider: 'yahoo', priceIssue: 'not_found' },
    { id: 'asset-6', name: 'HDFC Bank', ticker: 'NSE:HDFCBANK', quantity: 3, costBasis: 450, currency: 'INR', owner: 'Demo User', country: 'India', assetClass: 'Stocks', autoUpdate: true, currentPrice: 160, priceFetchStatus: 'success', priceProvider: 'yahoo' },
    { id: 'asset-7', name: 'Emergency Fund', quantity: 1, costBasis: 10000, currency: 'CAD', owner: 'Demo User', country: 'Canada', assetClass: 'Cash', autoUpdate: false, currentPrice: 10000, priceFetchStatus: 'success' },
    { id: 'asset-8', name: 'Chequing Account', quantity: 1, costBasis: 3500, currency: 'CAD', owner: 'Partner', country: 'Canada', assetClass: 'Cash', autoUpdate: false, currentPrice: 3500, priceFetchStatus: 'success' },
    { id: 'asset-9', name: 'Primary Residence', quantity: 1, costBasis: 650000, currency: 'CAD', owner: 'Demo User', country: 'Canada', assetClass: 'Real Estate', autoUpdate: false, currentPrice: 685000, priceFetchStatus: 'success' },
    { id: 'asset-10', name: 'PPF Account', quantity: 1, costBasis: 150000, currency: 'INR', owner: 'Demo User', country: 'India', assetClass: 'Fixed Income', autoUpdate: false, currentPrice: 162000, priceFetchStatus: 'success' },
    { id: 'asset-11', name: 'NPS Tier 1', quantity: 1, costBasis: 80000, currency: 'INR', owner: 'Partner', country: 'India', assetClass: 'Fixed Income', autoUpdate: false, currentPrice: 88000, priceFetchStatus: 'success' },
    { id: 'asset-12', name: 'iShares Core Equity ETF', ticker: 'TSE:XEQT', quantity: 120, costBasis: 3300, currency: 'CAD', owner: 'Partner', country: 'Canada', assetClass: 'TFSA', autoUpdate: true, currentPrice: 34.1, priceAsOf: Date.now(), priceCheckedAt: Date.now(), holdingPlatform: 'Wealthsimple' },
    { id: 'asset-13', name: 'Example Pipeline Inc', ticker: 'TSE:EPL', quantity: 80, costBasis: 3900, currency: 'CAD', owner: 'Partner', country: 'Canada', assetClass: 'TFSA', autoUpdate: true, currentPrice: 60, priceAsOf: Date.now(), priceCheckedAt: Date.now(), holdingPlatform: 'Wealthsimple' },
    { id: 'asset-14', name: 'Example Shops Inc', ticker: 'TSE:ESH', quantity: 12, costBasis: 1100, currency: 'CAD', owner: 'Partner', country: 'Canada', assetClass: 'TFSA', autoUpdate: true, currentPrice: 140, priceAsOf: Date.now(), priceCheckedAt: Date.now(), holdingPlatform: 'Wealthsimple' },
    { id: 'asset-15', name: 'Workplace pension', quantity: 1, costBasis: 21000, currency: 'CAD', owner: 'Demo User', country: 'Canada', assetClass: 'Pension', autoUpdate: false, currentPrice: 24800, holdingPlatform: 'Sun Life' },
    { id: 'asset-16', name: 'Pension growth fund', quantity: 1, costBasis: 8000, currency: 'CAD', owner: 'Demo User', country: 'Canada', assetClass: 'Pension', autoUpdate: false, currentPrice: 9150, holdingPlatform: 'Sun Life' },
    { id: 'asset-17', name: 'U.S. dollar cash', quantity: 1, costBasis: 900, currency: 'USD', owner: 'Demo User', country: 'Canada', assetClass: 'Cash', autoUpdate: false, currentPrice: 900, holdingPlatform: 'Interactive Brokers' },
    { id: 'asset-18', name: 'Example Fund', quantity: 40, costBasis: 1600, currency: 'CAD', owner: 'Partner', country: 'Canada', assetClass: 'Mutual fund', autoUpdate: false, currentPrice: 44, holdingPlatform: 'Webull' },
  ] as Asset[],
  sources: [
    { platformId: 'wealthsimple', platformName: 'Wealthsimple', owner: 'Partner', method: 'file', updatedAt: Date.now() - 46 * 86_400_000 },
    { platformId: 'ibkr', platformName: 'Interactive Brokers', owner: 'Demo User', method: 'direct', updatedAt: Date.now() - 86_400_000, accessEndsAt: Date.now() + 9 * 86_400_000, connectedUid: 'mock-user-1' },
    { platformId: 'sunlife', platformName: 'Sun Life', owner: 'Demo User', method: 'hand', updatedAt: Date.now() - 32 * 86_400_000 },
  ],
  assetClasses: [
    { id: 'ac-1', country: 'Canada', name: 'US Total Market ETF' },
    { id: 'ac-2', country: 'Canada', name: 'International Equity ETF' },
    { id: 'ac-3', country: 'Canada', name: 'Canada Equity ETF' },
    { id: 'ac-4', country: 'Canada', name: 'Canadian Bond ETF' },
    { id: 'ac-5', country: 'India', name: 'India Index ETF' },
    { id: 'ac-6', country: 'India', name: 'Stocks' },
    { id: 'ac-7', country: 'Canada', name: 'Cash' },
    { id: 'ac-8', country: 'Canada', name: 'Real Estate' },
    { id: 'ac-9', country: 'India', name: 'Fixed Income' },
  ] as AssetClassDef[],
  baseCurrency: 'CAD',
  primaryCurrency: 'CAD',
  secondaryCurrency: 'USD',
  currencySettingsVersion: 1,
  members: [
    { email: 'demo@nexus.local', role: 'owner', uid: 'mock-user-1' },
    { email: 'partner@nexus.local', role: 'partner' },
  ] as PortfolioMember[],
  memberEmails: ['demo@nexus.local', 'partner@nexus.local'],
  name: 'Family Portfolio',
  ownerEmail: 'demo@nexus.local',
  ownerUid: 'mock-user-1',
  isPersonal: false,
  priceProviderSettings: DEFAULT_PRICE_PROVIDER_SETTINGS,
};

const MOCK_SUMMARIES: PortfolioSummary[] = [
  { id: MOCK_PORTFOLIO_ID, name: 'Family Portfolio', ownerEmail: 'demo@nexus.local', isPersonal: false },
  { id: `${MOCK_PORTFOLIO_ID}-personal`, name: 'My Portfolio', ownerEmail: 'demo@nexus.local', isPersonal: true },
];

const EMPTY_PROGRESS: ImportProgress = { visible: false, current: 0, total: 0, message: '' };
/** Units per US dollar, the same shape the live rate sources return. */
const MOCK_RATES: Record<string, number> = { USD: 1, CAD: 1.37, INR: 84 };
const noop = async () => {};
const MOCK_SPLITWISE: SplitwiseContextType['summary'] = {
  connected: true, profile: { firstName: 'Demo' }, lastSyncAt: Date.now(),
  balances: { net: [{ currency: 'CAD', amount: 64.2 }, { currency: 'USD', amount: -18 }], owed: [{ currency: 'CAD', amount: 64.2 }], owes: [{ currency: 'USD', amount: 18 }] },
  groups: [{ id: 1, name: 'Example cabin weekend', memberCount: 4, balances: [{ currency: 'CAD', amount: 64.2 }] }],
  recentExpenses: [{ id: 1, description: 'Example groceries', cost: '85.60', currencyCode: 'CAD', date: new Date().toISOString(), groupName: 'Example cabin weekend', createdBy: 'Demo' }],
};

export function MockApp() {
  const [user, setUser] = useState<User | null>(MOCK_USER);
  const [sheetConnected, setSheetConnected] = useState(false);
  const [mainPortfolio, setMainPortfolio] = useState<PortfolioDocument>(() => ({ ...MOCK_PORTFOLIO_DOC, ...getScene() }));
  const [testPortfolio, setTestPortfolio] = useState<PortfolioDocument | null>(null);
  const [activePortfolioId, setActivePortfolioIdState] = useState<string | null>(MOCK_PORTFOLIO_ID);
  const isTestPortfolio = activePortfolioId === TEST_PORTFOLIO_ID && testPortfolio !== null;
  const portfolio = isTestPortfolio ? testPortfolio : mainPortfolio;
  const setPortfolio = (isTestPortfolio ? setTestPortfolio : setMainPortfolio) as React.Dispatch<React.SetStateAction<PortfolioDocument>>;
  const [userProviderOverrides, setUserProviderOverrides] = useState<UserProviderOverrides>(DEFAULT_USER_PROVIDER_OVERRIDES);

  const currentUserRole = useMemo(() => {
    if (!user?.email) return null;
    return portfolio.members.find((m) => m.email.toLowerCase() === user.email?.toLowerCase())?.role || null;
  }, [portfolio.members, user?.email]);

  const mergedAssets = useMemo(() => portfolio.assets, [portfolio.assets]);

  const authValue = useMemo(() => ({
    user,
    loading: false,
    authError: null,
    runtime: 'hosted' as const,
    signInWithGoogle: async () => { setUser(MOCK_USER); },
    logout: async () => { setUser(null); },
  }), [user]);

  const [isSplitwiseOn, setIsSplitwiseOn] = useState(false);
  const splitwiseValue = useMemo<SplitwiseContextType>(() => ({
    status: isSplitwiseOn ? 'connected' as const : 'disconnected' as const,
    summary: isSplitwiseOn ? MOCK_SPLITWISE : null,
    loading: false,
    error: null,
    refresh: noop,
    connect: () => setIsSplitwiseOn(true),
    disconnect: async () => setIsSplitwiseOn(false),
  }), [isSplitwiseOn]);

  const connectedAccountsValue = useMemo<ConnectedAccountsContextType>(() => ({
    upstox: null,
    upstoxHoldings: [],
    loading: false,
    error: null,
    connectUpstox: () => {},
    disconnectUpstox: noop,
    reload: noop,
    saveUpstoxOverride: noop,
  }), []);

  const portfolioValue = useMemo<PortfolioContextType>(() => ({
    assets: mergedAssets,
    assetClasses: portfolio.assetClasses,
    members: portfolio.members,
    portfolios: testPortfolio ? [...MOCK_SUMMARIES, TEST_SUMMARY] : MOCK_SUMMARIES,
    activePortfolioId,
    setActivePortfolioId: setActivePortfolioIdState,
    currentUserRole,
    householdFinance: portfolio.householdFinance,
    householdFinancePreview: buildHouseholdFinanceBaseline({
      assets: portfolio.assets,
      members: portfolio.members,
      existing: portfolio.householdFinance,
    }),
    initializeHouseholdFinance: async () => {
      setPortfolio((prev) => ({
        ...prev,
        householdFinance: prev.householdFinance || buildHouseholdFinanceBaseline({ assets: prev.assets, members: prev.members }),
      }));
    },
    refreshHouseholdFinance: async () => {
      setPortfolio((prev) => ({
        ...prev,
        householdFinance: buildHouseholdFinanceBaseline({ assets: prev.assets, members: prev.members, existing: prev.householdFinance }),
      }));
    },
    linkFinancePerson: async (personId, memberEmail) => {
      setPortfolio((prev) => {
        const base = prev.householdFinance || buildHouseholdFinanceBaseline({ assets: prev.assets, members: prev.members });
        const member = memberEmail
          ? prev.members.find((candidate) => candidate.email.toLowerCase() === memberEmail.toLowerCase()) || null
          : null;
        return { ...prev, householdFinance: linkFinancePersonToMember(base, personId, member) };
      });
    },
    upsertContributionRoom: async (record) => {
      setPortfolio((prev) => {
        const base = prev.householdFinance || buildHouseholdFinanceBaseline({ assets: prev.assets, members: prev.members });
        return { ...prev, householdFinance: upsertFinanceRoomRecord(base, record) };
      });
    },
    recordContributionEvent: async (event) => {
      setPortfolio((prev) => {
        const base = prev.householdFinance || buildHouseholdFinanceBaseline({ assets: prev.assets, members: prev.members });
        return { ...prev, householdFinance: appendContributionEvent(base, event) };
      });
    },
    sharedIntegrationMembers: [],
    membersWaitingToJoin: isTestPortfolio || getScene() ? [] : ['partner@nexus.local'],
    refreshSharedIntegrations: noop,
    disconnectMemberIntegration: async () => {},
    refreshMemberIntegration: async () => {},
    baseCurrency: portfolio.primaryCurrency || 'CAD',
    setBaseCurrency: async () => {},
    primaryCurrency: (portfolio.primaryCurrency || 'CAD') as PortfolioCurrency,
    secondaryCurrency: (portfolio.secondaryCurrency || 'USD') as PortfolioCurrency,
    setPrimaryCurrency: async () => {},
    setSecondaryCurrency: async () => {},
    setPortfolioCurrencies: async () => {},
    rates: MOCK_RATES,
    sharedPriceProviderSettings: DEFAULT_PRICE_PROVIDER_SETTINGS,
    priceProviderSettings: DEFAULT_PRICE_PROVIDER_SETTINGS,
    updatePriceProviderSettings: async () => {},
    userProviderOverrides,
    updateUserProviderOverrides: async (s) => { setUserProviderOverrides(s); },
    addAsset: async (assetData) => {
      const newAsset: Asset = { ...assetData, id: crypto.randomUUID(), lastUpdated: Date.now() };
      setPortfolio((prev) => ({ ...prev, assets: [...prev.assets, newAsset] }));
    },
    duplicateAsset: noop,
    updateAsset: async (asset) => {
      setPortfolio((prev) => ({ ...prev, assets: prev.assets.map((a) => a.id === asset.id ? settleEditedCost(asset, a) : a) }));
    },
    removeAsset: async (id) => {
      setPortfolio((prev) => ({ ...prev, assets: prev.assets.filter((a) => a.id !== id) }));
    },
    refreshAsset: noop,
    refreshPrices: noop,
    importAssets: async (assets) => {
      setPortfolio((prev) => ({ ...prev, assets }));
    },
    savedAssets: portfolio.assets,
    sources: portfolio.sources ?? [],
    dailyTotals: portfolio.dailyTotals ?? [],
    dividends: portfolio.dividends ?? [],
    dividendPeriods: portfolio.dividendPeriods ?? [],
    dividendRoom: dividendRoom(portfolio),
    trades: portfolio.trades ?? [],
    tradePeriods: portfolio.tradePeriods ?? [],
    taxPools: portfolio.taxPools ?? [],
    rightNumbers: portfolio.rightNumbers ?? [],
    changeMonths: portfolio.changeMonths ?? [],
    changeBase: portfolio.changeBase ?? null,
    sayNumberIsRight: async (mark, isRight) => { setPortfolio((prev) => ({ ...prev, rightNumbers: markNumber(prev.rightNumbers, mark, isRight) })); },
    tradeRoom: tradeRoom(portfolio),
    holdingsUpdates: portfolio.holdingsUpdates ?? [],
    saveSource: async (record) => { setPortfolio((prev) => saveSource(prev, record)); },
    applyHoldingsUpdate: async (input) => {
      const { portfolio: next, undo } = applyHoldingsUpdate(portfolio, input);
      setPortfolio(next);
      return undo;
    },
    restoreBackup: async (input) => {
      const { portfolio: next, undo } = restoreBackup(portfolio, input);
      setPortfolio(next);
      return undo;
    },
    undoHoldingsUpdate: async (undo) => {
      const { portfolio: next, kept } = undoHoldingsUpdate(portfolio, undo);
      setPortfolio(next);
      return kept;
    },
    restorePoints: portfolio.restorePoints ?? [],
    isTestPortfolio,
    tryInTestPortfolio: async (input) => {
      const { portfolio: next, undo } = applyHoldingsUpdate(copyForTest(mainPortfolio, MOCK_USER), input);
      setTestPortfolio(next);
      setActivePortfolioIdState(TEST_PORTFOLIO_ID);
      return undo;
    },
    closeTestPortfolio: () => setActivePortfolioIdState(MOCK_PORTFOLIO_ID),
    removeTestPortfolio: async () => {
      setActivePortfolioIdState(MOCK_PORTFOLIO_ID);
      setTestPortfolio(null);
    },
    importAssetClasses: async (classes) => {
      setPortfolio((prev) => ({ ...prev, assetClasses: classes }));
    },
    replaceCloudPortfolio: async (data) => {
      setPortfolio((prev) => ({ ...prev, ...data }));
    },
    addAssetClass: async (cls) => {
      const newClass: AssetClassDef = { ...cls, id: crypto.randomUUID() };
      setPortfolio((prev) => ({ ...prev, assetClasses: [...prev.assetClasses, newClass] }));
    },
    updateAssetClass: async (cls) => {
      setPortfolio((prev) => ({ ...prev, assetClasses: prev.assetClasses.map((c) => c.id === cls.id ? cls : c) }));
    },
    removeAssetClass: async (id) => {
      setPortfolio((prev) => ({ ...prev, assetClasses: prev.assetClasses.filter((c) => c.id !== id) }));
    },
    clearAllAssets: async (withHistory = false) => {
      setPortfolio((prev) => ({ ...prev, assets: [], ...(withHistory ? { dailyTotals: [], changeMonths: [], changeBase: null, dividends: [], dividendPeriods: [], trades: [], tradePeriods: [], taxPools: [], rightNumbers: [] } : {}) }));
    },
    clearAllAssetClasses: async () => {
      setPortfolio((prev) => ({ ...prev, assetClasses: [] }));
    },
    inviteMember: noop,
    removeMember: noop,
    isRefreshing: false,
    priceNote: null,
    priceSheet: { status: sheetConnected ? 'connected' : 'off', url: null, connect: async () => setSheetConnected(true), disconnect: () => setSheetConnected(false) },
    isPortfolioLoading: false,
    hasAccess: true,
    accessError: null,
    importProgress: EMPTY_PROGRESS,
    setImportProgress: () => {},
  }), [mergedAssets, portfolio, mainPortfolio, testPortfolio, activePortfolioId, currentUserRole, userProviderOverrides, sheetConnected]);

  const MockMainApp = lazy(() => import('../App').then((m) => ({ default: m.MainApp })));

  return (
    <AuthContext.Provider value={authValue}>
      <ConnectedAccountsContext.Provider value={connectedAccountsValue}>
        <SplitwiseContext.Provider value={splitwiseValue}>
          <PortfolioContext.Provider value={portfolioValue}>
            <Suspense fallback={<div className="flex min-h-screen items-center justify-center text-slate-500">Loading Nexus Portfolio (mock mode)...</div>}>
              <SampleModeProvider><MockMainApp /></SampleModeProvider>
            </Suspense>
          </PortfolioContext.Provider>
        </SplitwiseContext.Provider>
      </ConnectedAccountsContext.Provider>
    </AuthContext.Provider>
  );
}
