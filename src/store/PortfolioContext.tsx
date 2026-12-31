import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { Asset, AssetClassDef, getSetting, saveSetting } from './db';
import {
  DEFAULT_PRICE_PROVIDER_SETTINGS,
  PriceProviderSettings,
  fetchExchangeRates,
} from '../lib/api';
import { db as hostedDb } from '../lib/firebase';
import { useAuth } from './AuthContext';
import { WorkspaceContext } from '../lib/WorkspaceContext';
import { readSavedRates, saveRates } from '../lib/fx';
import { changeSavedPortfolio, savePortfolio, saveRefreshedPrices, stripUndefinedDeep } from './portfolioSaves';
import { settleEditedCost } from '../lib/holdingsUpdate';
import { mergeRefreshedPrices, settleEditedPrice, withoutSheetPrices } from './priceRefresh';
import { usePriceRefresh, type PriceSheetState } from './usePriceRefresh';
import { useDailyTotal } from './useDailyTotal';
import { markNumber } from '../lib/numberChecks';
import type { RightNumber } from '../lib/numberChecks';
import type { ChangeBase, MonthParts } from '../lib/changeParts';
import type { DailyTotal } from '../lib/dailyTotals';
import { dividendRoom } from '../lib/dividends';
import type { Dividend, DividendPeriod } from '../lib/dividends';
import { tradeRoom } from '../lib/trades';
import type { TaxPool, Trade, TradePeriod } from '../lib/trades';
import {
  buildPortfolioName,
  createDefaultPortfolio,
  derivePortfolioCurrencies,
  getActivePortfolioStorageKey,
  getPersonalPortfolioId,
  isLegacySelfPortfolioCandidate,
  normalizePortfolio,
  removeLegacySelfPortfolioDuplicates,
  removeSupersededPortfolios,
  shouldHydratePersonalPortfolioFromLegacy,
  type PortfolioBaseCurrency,
  type PortfolioCurrency,
  type PortfolioDocument,
  type PortfolioMember,
  type PortfolioSummary,
  selectActivePortfolioId,
} from './portfolioHelpers';
import {
  DEFAULT_USER_PROVIDER_OVERRIDES,
  type UserProviderOverrides,
  getUserProviderOverridesKey,
  mergePriceProviderSettings,
  normalizeUserProviderOverrides,
} from './userPreferences';
import { useConnectedAccounts } from './ConnectedAccountsContext';
import { useSplitwise } from './SplitwiseContext';
import { mapSplitwiseSummaryToAssets } from './splitwiseAssetMapper';
import { disconnectSharedIntegration, getSharedIntegrations, refreshSharedIntegration, type SharedIntegrationMember } from '../lib/sharedIntegrationsApi';
import {
  addContributionEvent as appendContributionEvent,
  buildHouseholdFinanceBaseline,
  linkPersonToMember as linkFinancePersonToMember,
  upsertRoomRecord as upsertFinanceRoomRecord,
  type ContributionEvent,
  type ContributionRoomRecord,
  type HouseholdFinanceState,
} from '../lib/householdFinance';

import {
  applyHoldingsUpdate as applyToPortfolio,
  saveSource as saveSourceTo,
  undoHoldingsUpdate as undoInPortfolio,
  type HoldingsUndo,
  type HoldingsUpdateInput,
  type HoldingsUpdateRecord,
  type RestorePoint,
  type SourceRecord,
} from '../lib/sources';
import { restoreBackup as restoreInPortfolio, type RestoreInput } from '../lib/backup';
import { copyForTest, loadTestPortfolio, storeTestPortfolio, TEST_PORTFOLIO_ID, TEST_SUMMARY } from './testPortfolio';

export interface ImportProgress {
  visible: boolean;
  current: number;
  total: number;
  message: string;
}

export interface PortfolioContextType {
  assets: Asset[];
  assetClasses: AssetClassDef[];
  members: PortfolioMember[];
  portfolios: PortfolioSummary[];
  activePortfolioId: string | null;
  setActivePortfolioId: (id: string) => void;
  currentUserRole: PortfolioMember['role'] | null;
  householdFinance?: HouseholdFinanceState;
  householdFinancePreview: HouseholdFinanceState;
  initializeHouseholdFinance: () => Promise<void>;
  refreshHouseholdFinance: () => Promise<void>;
  linkFinancePerson: (personId: string, memberEmail: string | null) => Promise<void>;
  upsertContributionRoom: (record: Omit<ContributionRoomRecord, 'id' | 'updatedAt'>) => Promise<void>;
  recordContributionEvent: (event: Omit<ContributionEvent, 'id' | 'createdAt'>) => Promise<void>;
  sharedIntegrationMembers: SharedIntegrationMember[];
  membersWaitingToJoin: string[];
  refreshSharedIntegrations: () => Promise<void>;
  disconnectMemberIntegration: (provider: 'upstox' | 'splitwise', targetUid: string) => Promise<void>;
  refreshMemberIntegration: (provider: 'upstox' | 'splitwise', targetUid: string) => Promise<void>;
  baseCurrency: PortfolioBaseCurrency;
  setBaseCurrency: (currency: PortfolioBaseCurrency) => Promise<void>;
  primaryCurrency: PortfolioCurrency;
  secondaryCurrency: PortfolioCurrency;
  setPrimaryCurrency: (currency: PortfolioCurrency) => Promise<void>;
  setSecondaryCurrency: (currency: PortfolioCurrency) => Promise<void>;
  setPortfolioCurrencies: (primary: PortfolioCurrency, secondary: PortfolioCurrency) => Promise<void>;
  rates: Record<string, number> | null;
  sharedPriceProviderSettings: PriceProviderSettings;
  priceProviderSettings: PriceProviderSettings;
  updatePriceProviderSettings: (settings: PriceProviderSettings) => Promise<void>;
  userProviderOverrides: UserProviderOverrides;
  updateUserProviderOverrides: (settings: UserProviderOverrides) => Promise<void>;
  addAsset: (asset: Omit<Asset, 'id'>) => Promise<void>;
  duplicateAsset: (id: string) => Promise<void>;
  updateAsset: (asset: Asset) => Promise<void>;
  removeAsset: (id: string) => Promise<void>;
  refreshAsset: (id: string) => Promise<void>;
  refreshPrices: () => Promise<void>;
  importAssets: (assets: Asset[]) => Promise<void>;
  /** Holdings as saved, without prices only this device knows. Updates are planned against these. */
  savedAssets: Asset[];
  sources: SourceRecord[];
  saveSource: (record: SourceRecord) => Promise<void>;
  /** Applies every change or none, and returns what is needed to take it back. */
  applyHoldingsUpdate: (input: HoldingsUpdateInput) => Promise<HoldingsUndo>;
  /** Returns how many holdings were edited since and so kept their edit. */
  undoHoldingsUpdate: (undo: HoldingsUndo) => Promise<number>;
  /** Brings a copy back, with a way back as for any other update. */
  restoreBackup: (input: RestoreInput) => Promise<HoldingsUndo>;
  /** Updates that can still be taken back. */
  restorePoints: RestorePoint[];
  /** One per day Nexus was opened, oldest first. */
  dailyTotals: DailyTotal[];
  dividends: Dividend[];
  dividendPeriods: DividendPeriod[];
  /** For the average cost for tax. */
  trades: Trade[];
  tradePeriods: TradePeriod[];
  taxPools: TaxPool[];
  /** Numbers somebody said are right, though they look wrong. */
  rightNumbers: RightNumber[];
  changeMonths: MonthParts[];
  changeBase: ChangeBase | null;
  sayNumberIsRight: (mark: RightNumber, isRight: boolean) => Promise<void>;
  /** What earlier updates did. */
  holdingsUpdates: HoldingsUpdateRecord[];
  /** Bytes left for more dividends. */
  dividendRoom: number;
  tradeRoom: number;
  /** The holdings on screen are the private copy on this device. */
  isTestPortfolio: boolean;
  /** Copies the portfolio on this device, applies the update to the copy, and opens it. */
  tryInTestPortfolio: (input: HoldingsUpdateInput) => Promise<HoldingsUndo>;
  closeTestPortfolio: () => void;
  removeTestPortfolio: () => Promise<void>;
  importAssetClasses: (classes: AssetClassDef[]) => Promise<void>;
  replaceCloudPortfolio: (data: {
    assets: Asset[];
    assetClasses: AssetClassDef[];
    baseCurrency?: PortfolioBaseCurrency;
    primaryCurrency?: PortfolioCurrency;
    secondaryCurrency?: PortfolioCurrency;
    priceProviderSettings?: PriceProviderSettings;
    householdFinance?: HouseholdFinanceState;
    /** Left out, the saved days stay. */
    dailyTotals?: DailyTotal[];
  }) => Promise<void>;
  addAssetClass: (cls: Omit<AssetClassDef, 'id'>) => Promise<void>;
  updateAssetClass: (cls: AssetClassDef) => Promise<void>;
  removeAssetClass: (id: string) => Promise<void>;
  /** `withHistory`: the saved daily totals, the dividends and the trades too. */
  clearAllAssets: (withHistory?: boolean) => Promise<void>;
  clearAllAssetClasses: () => Promise<void>;
  inviteMember: (email: string, role?: PortfolioMember['role']) => Promise<void>;
  removeMember: (email: string) => Promise<void>;
  isRefreshing: boolean;
  /** A plain sentence about the last refresh, when something needs saying. */
  priceNote: string | null;
  priceSheet: PriceSheetState;
  isPortfolioLoading: boolean;
  hasAccess: boolean;
  accessError: string | null;
  importProgress: ImportProgress;
  setImportProgress: (progress: ImportProgress) => void;
}

export const PortfolioContext = createContext<PortfolioContextType | undefined>(undefined);

const EMPTY_PROGRESS: ImportProgress = { visible: false, current: 0, total: 0, message: '' };
const EMPTY_PORTFOLIO: PortfolioDocument = {
  assets: [],
  assetClasses: [],
  baseCurrency: 'CAD',
  primaryCurrency: 'CAD',
  secondaryCurrency: 'USD',
  currencySettingsVersion: 1,
  members: [],
  memberEmails: [],
  name: '',
  ownerEmail: '',
  ownerUid: '',
  isPersonal: false,
  priceProviderSettings: DEFAULT_PRICE_PROVIDER_SETTINGS,
};
const PORTFOLIO_CACHE_VERSION = 1;

interface CachedPortfolioSnapshot {
  id: string;
  name: string;
  ownerEmail: string;
  isPersonal: boolean;
  document: PortfolioDocument;
}

interface PortfolioCachePayload {
  version: number;
  activePortfolioId: string | null;
  portfolios: CachedPortfolioSnapshot[];
}

const NO_SOURCES: SourceRecord[] = [];
const NO_RESTORE_POINTS: RestorePoint[] = [];
const NO_DAYS: DailyTotal[] = [];
const NO_DIVIDENDS: Dividend[] = [];
const NO_PERIODS: DividendPeriod[] = [];
const NO_TRADES: Trade[] = [];
const NO_POOLS: TaxPool[] = [];
const NO_MARKS: RightNumber[] = [];
const NO_MONTHS: MonthParts[] = [];
const NO_UPDATES: HoldingsUpdateRecord[] = [];
const NO_MEMBERS: never[] = [];

export function PortfolioProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const workspace = React.useContext(WorkspaceContext);
  const db = workspace?.db ?? hostedDb;
  const { upstox, upstoxHoldings, saveUpstoxOverride, connectUpstox, reload: reloadUpstox } = useConnectedAccounts();
  const { status: splitwiseStatus, summary: splitwiseSummary, refresh: refreshSplitwise } = useSplitwise();
  const [savedPortfolio, setPortfolio] = useState<PortfolioDocument>(EMPTY_PORTFOLIO);
  const [testPortfolio, setTestPortfolio] = useState<PortfolioDocument | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const isTestPortfolio = isTesting && testPortfolio !== null;
  const portfolio = isTestPortfolio ? testPortfolio : savedPortfolio;
  const roomForDividends = useMemo(() => dividendRoom(portfolio), [portfolio]);
  const roomForTrades = useMemo(() => tradeRoom(portfolio), [portfolio]);
  const testPortfolioRef = React.useRef<PortfolioDocument | null>(null);
  const saveTestPortfolio = React.useCallback(async (next: PortfolioDocument | null) => {
    if (!user?.uid) return;
    testPortfolioRef.current = next;
    setTestPortfolio(next);
    await storeTestPortfolio(user.uid, next);
  }, [user?.uid]);
  useEffect(() => {
    let isCurrent = true;
    testPortfolioRef.current = null;
    setTestPortfolio(null);
    setIsTesting(false);
    if (user?.uid) void loadTestPortfolio(user.uid).then((saved) => {
      if (!isCurrent || !saved || testPortfolioRef.current) return;
      testPortfolioRef.current = normalizePortfolio(saved);
      setTestPortfolio(testPortfolioRef.current);
    }).catch(() => {});
    return () => { isCurrent = false; };
  }, [user?.uid]);
  const [portfolios, setPortfolios] = useState<PortfolioSummary[]>([]);
  const [activePortfolioId, setActivePortfolioIdState] = useState<string | null>(null);
  const [baseRates, setBaseRates] = useState<Record<string, number> | null>(readSavedRates);
  const [userProviderOverrides, setUserProviderOverrides] = useState<UserProviderOverrides>(DEFAULT_USER_PROVIDER_OVERRIDES);
  const [isPortfolioLoading, setIsPortfolioLoading] = useState(true);
  const [hasAccess, setHasAccess] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [importProgress, setImportProgress] = useState<ImportProgress>(EMPTY_PROGRESS);
  const [sharedIntegrationMembers, setSharedIntegrationMembers] = useState<SharedIntegrationMember[]>([]);
  /** The portfolio whose connected accounts have been read in this visit. */
  const [connectedLoadedFor, setConnectedLoadedFor] = useState<string | null>(null);
  const [membersWaitingToJoin, setMembersWaitingToJoin] = useState<string[]>([]);
  const effectivePriceProviderSettings = useMemo(
    () => mergePriceProviderSettings(portfolio.priceProviderSettings, userProviderOverrides),
    [portfolio.priceProviderSettings, userProviderOverrides],
  );
  const loadRates = React.useCallback(async () => {
    const fetchedRates = await fetchExchangeRates('USD');
    if (fetchedRates) {
      setBaseRates(fetchedRates);
      saveRates(fetchedRates);
    }
    return fetchedRates;
  }, []);
  const savePrices = React.useCallback(async (refreshed: Asset[]) => {
    if (isTestPortfolio) {
      const current = testPortfolioRef.current;
      if (current) await saveTestPortfolio({ ...current, assets: mergeRefreshedPrices(current.assets, refreshed) });
      return;
    }
    if (!activePortfolioId) return;
    await saveRefreshedPrices(db, activePortfolioId, refreshed);
  }, [activePortfolioId, db, isTestPortfolio, saveTestPortfolio]);
  const {
    shownAssets, withDevicePrices, rates, isRefreshing, priceNote, refreshPrices, refreshRow, retrySoon, priceSheet,
  } = usePriceRefresh({
    uid: user?.uid,
    assets: portfolio.assets,
    baseRates,
    loadRates,
    settings: effectivePriceProviderSettings,
    savePrices,
    ready: hasAccess && !isPortfolioLoading,
  });
  const connectedAssets = useMemo(
    () => sharedIntegrationMembers.flatMap((member) => mapConnectedHoldingsToAssets(member.upstox.holdings, member.member.label)),
    [sharedIntegrationMembers],
  );
  const splitwiseAssets = useMemo(
    () => sharedIntegrationMembers.flatMap((member) => mapSplitwiseSummaryToAssets(
      member.splitwise.summary ? 'connected' : 'disconnected',
      member.splitwise.summary,
      member.member.label,
      portfolio.primaryCurrency || 'CAD',
      rates,
      member.member.uid,
    )),
    [sharedIntegrationMembers, portfolio.primaryCurrency, rates],
  );
  const connectedRows = useMemo(() => [...connectedAssets, ...splitwiseAssets], [connectedAssets, splitwiseAssets]);
  const mergedAssets = useMemo(
    () => (isTestPortfolio ? shownAssets : [...shownAssets, ...connectedRows]),
    [connectedRows, shownAssets, isTestPortfolio],
  );
  useDailyTotal({
    db,
    portfolioId: activePortfolioId,
    ready: hasAccess && !isPortfolioLoading && !isTestPortfolio && !isRefreshing && connectedLoadedFor === activePortfolioId,
    history: portfolio.dailyTotals,
    currency: portfolio.primaryCurrency ?? 'CAD',
    shownAssets,
    connectedAssets: connectedRows,
    withDevicePrices,
    // Rates from the person's Google sheet stay on this device.
    rates: baseRates,
    loadRates,
  });
  const currentUserRole = useMemo(() => {
    if (!user?.email) return null;
    return portfolio.members.find((member) => member.email.toLowerCase() === user.email?.toLowerCase())?.role || null;
  }, [portfolio.members, user?.email]);

  useEffect(() => {
    void loadRates();
  }, [loadRates]);

  const portfolioRef = React.useRef(portfolio);
  const activePortfolioIdRef = React.useRef<string | null>(null);
  const userRef = React.useRef(user);
  const migrationInFlightRef = React.useRef(new Set<string>());
  const memberUidBindingRef = React.useRef(new Set<string>());

  useEffect(() => {
    portfolioRef.current = portfolio;
  }, [portfolio]);

  useEffect(() => {
    activePortfolioIdRef.current = activePortfolioId;
  }, [activePortfolioId]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    if (!user?.email) {
      setPortfolio(EMPTY_PORTFOLIO);
      setPortfolios([]);
      setActivePortfolioIdState(null);
      activePortfolioIdRef.current = null;
      setSharedIntegrationMembers([]);
      setUserProviderOverrides(DEFAULT_USER_PROVIDER_OVERRIDES);
      setHasAccess(false);
      setAccessError(null);
      setIsPortfolioLoading(false);
      return;
    }

    setIsPortfolioLoading(true);
    const personalPortfolioId = getPersonalPortfolioId(user.uid);
    const personalPortfolioRef = doc(db, 'portfolios', personalPortfolioId);
    const cachedPortfolioState = readPortfolioCache(user.uid);
    if (cachedPortfolioState && cachedPortfolioState.portfolios.length > 0) {
      const persistedPortfolioId = window.localStorage.getItem(getActivePortfolioStorageKey(user.uid));
      const nextActivePortfolioId = selectActivePortfolioId({
        currentActivePortfolioId: activePortfolioIdRef.current,
        persistedPortfolioId: persistedPortfolioId || cachedPortfolioState.activePortfolioId,
        availablePortfolios: cachedPortfolioState.portfolios,
        personalPortfolioId,
      });
      const activeCachedPortfolio = cachedPortfolioState.portfolios.find((candidate) => candidate.id === nextActivePortfolioId)
        || cachedPortfolioState.portfolios[0];
      setPortfolios(cachedPortfolioState.portfolios.map(({ document: _document, ...summary }) => summary));
      setActivePortfolioIdState(activeCachedPortfolio.id);
      activePortfolioIdRef.current = activeCachedPortfolio.id;
      setPortfolio(activeCachedPortfolio.document);
      setHasAccess(true);
      setAccessError(null);
      setIsPortfolioLoading(false);
    }
    void ensurePersonalPortfolio(personalPortfolioRef, user.email, user.uid, db);

    const portfoliosQuery = query(
      collection(db, 'portfolios'),
      where('memberEmails', 'array-contains', user.email.toLowerCase()),
    );

    const unsubscribe = onSnapshot(
      portfoliosQuery,
      (snapshot) => {
        const availablePortfolios = snapshot.docs.map((portfolioDoc) => {
          const normalized = normalizePortfolio(portfolioDoc.data() as Partial<PortfolioDocument>);
          return {
            id: portfolioDoc.id,
            name: portfolioDoc.id === personalPortfolioId ? 'My Portfolio' : (normalized.name || buildPortfolioName(normalized, portfolioDoc.id)),
            ownerEmail: normalized.ownerEmail || normalized.members[0]?.email || '',
            isPersonal: normalized.isPersonal || portfolioDoc.id === personalPortfolioId,
            document: normalized,
          };
        });
        const personalPortfolioCandidate = availablePortfolios.find((portfolio) => portfolio.id === personalPortfolioId);
        const legacySelfPortfolioCandidate = availablePortfolios.find((portfolio) =>
          isLegacySelfPortfolioCandidate(portfolio, user.email, personalPortfolioId)
        );
        if (
          personalPortfolioCandidate &&
          legacySelfPortfolioCandidate &&
          shouldHydratePersonalPortfolioFromLegacy(
            personalPortfolioCandidate.document,
            legacySelfPortfolioCandidate.document,
          )
        ) {
          void hydratePersonalPortfolioFromLegacy(
            doc(db, 'portfolios', personalPortfolioId),
            legacySelfPortfolioCandidate.document,
            db,
          );
        }
        const selectablePortfolios = removeSupersededPortfolios(availablePortfolios);
        const visiblePortfolios = removeLegacySelfPortfolioDuplicates(selectablePortfolios, user.email);

        if (visiblePortfolios.length === 0) {
          setPortfolio(EMPTY_PORTFOLIO);
          setPortfolios([]);
          setActivePortfolioIdState(null);
          setHasAccess(false);
          setAccessError('No accessible portfolios were found yet. Your personal portfolio is being created.');
          setIsPortfolioLoading(false);
          return;
        }

        const persistedPortfolioId = window.localStorage.getItem(getActivePortfolioStorageKey(user.uid));
        const nextActivePortfolioId = selectActivePortfolioId({
          currentActivePortfolioId: activePortfolioIdRef.current,
          persistedPortfolioId,
          availablePortfolios: visiblePortfolios,
          personalPortfolioId,
        });
        const activePortfolio = visiblePortfolios.find((candidate) => candidate.id === nextActivePortfolioId) || visiblePortfolios[0];

        const normalizedEmail = user.email.trim().toLowerCase();
        const matchingMember = activePortfolio.document.members.find(
          (member) => (member.email || '').trim().toLowerCase() === normalizedEmail,
        );
        if (matchingMember && !matchingMember.uid) {
          const bindingKey = `${activePortfolio.id}:${user.uid}`;
          if (!memberUidBindingRef.current.has(bindingKey)) {
            memberUidBindingRef.current.add(bindingKey);
            void bindMemberUidToPortfolio(activePortfolio.id, user.uid, normalizedEmail, db)
              .finally(() => {
                memberUidBindingRef.current.delete(bindingKey);
              });
          }
        }

        if (activePortfolio.document.currencySettingsVersion !== 1 && !migrationInFlightRef.current.has(activePortfolio.id)) {
          migrationInFlightRef.current.add(activePortfolio.id);
          void migratePortfolioCurrencySettings(doc(db, 'portfolios', activePortfolio.id), db)
            .finally(() => {
              migrationInFlightRef.current.delete(activePortfolio.id);
            });
        }

        setPortfolios(visiblePortfolios.map(({ document: _document, ...summary }) => summary));
        setActivePortfolioIdState(activePortfolio.id);
        activePortfolioIdRef.current = activePortfolio.id;
        setPortfolio(activePortfolio.document);
        writePortfolioCache(user.uid, {
          version: PORTFOLIO_CACHE_VERSION,
          activePortfolioId: activePortfolio.id,
          portfolios: visiblePortfolios,
        });
        setHasAccess(true);
        setAccessError(null);
        setIsPortfolioLoading(false);
      },
      (error) => {
        setIsPortfolioLoading(false);
        setHasAccess(false);
        setAccessError(getFirestoreErrorMessage(error));
      }
    );

    return unsubscribe;
  }, [user?.email, user?.uid]);

  const sharedIntegrationsPortfolioRef = React.useRef<string | null>(null);
  const refreshSharedIntegrations = React.useCallback(async () => {
    if (!user?.uid || !activePortfolioId) {
      setSharedIntegrationMembers([]);
      setMembersWaitingToJoin([]);
      return;
    }

    try {
      const payload = await getSharedIntegrations(activePortfolioId);
      setSharedIntegrationMembers(payload.members || []);
      setMembersWaitingToJoin(payload.waitingFor || []);
      sharedIntegrationsPortfolioRef.current = activePortfolioId;
      setConnectedLoadedFor(activePortfolioId);
    } catch {
      // Keep the last known balances: dropping them would show a wrong net worth.
      if (sharedIntegrationsPortfolioRef.current !== activePortfolioId) {
        setSharedIntegrationMembers([]);
        setMembersWaitingToJoin([]);
      }
    }
  }, [activePortfolioId, user?.uid]);

  useEffect(() => {
    void refreshSharedIntegrations();
  }, [
    refreshSharedIntegrations,
    upstox?.lastSyncAt,
    splitwiseStatus,
    splitwiseSummary?.lastSyncAt,
  ]);

  useEffect(() => {
    if (!user?.uid || !activePortfolioId) return;
    window.localStorage.setItem(getActivePortfolioStorageKey(user.uid), activePortfolioId);
  }, [activePortfolioId, user?.uid]);

  useEffect(() => {
    if (!user?.uid) {
      setUserProviderOverrides(DEFAULT_USER_PROVIDER_OVERRIDES);
      return;
    }

    let cancelled = false;

    void getSetting<UserProviderOverrides>(getUserProviderOverridesKey(user.uid)).then((storedOverrides) => {
      if (cancelled) return;
      setUserProviderOverrides(normalizeUserProviderOverrides(storedOverrides));
    }).catch(() => {
      if (cancelled) return;
      setUserProviderOverrides(DEFAULT_USER_PROVIDER_OVERRIDES);
    });

    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  const setActivePortfolioId = (id: string) => {
    setIsTesting(id === TEST_PORTFOLIO_ID);
    if (id === TEST_PORTFOLIO_ID) return;
    activePortfolioIdRef.current = id;
    setActivePortfolioIdState(id);
  };

  const mutatePortfolio = React.useCallback(async (updater: (current: PortfolioDocument) => PortfolioDocument) => {
    if (isTestPortfolio) {
      const current = testPortfolioRef.current!;
      const next = updater(current);
      await saveTestPortfolio(normalizePortfolio({ ...next, assets: withoutSheetPrices(next.assets, current.assets) }));
      return;
    }
    const portfolioId = activePortfolioIdRef.current;
    if (!portfolioId) {
      throw new Error('No active portfolio selected.');
    }

    const current = portfolioRef.current;
    const fallback = createDefaultPortfolio(userRef.current?.email || '', userRef.current?.uid || '', portfolioId);
    const source = current.ownerEmail || current.members.length > 0 ? current : fallback;
    const nextRaw = updater(source);
    const nextCurrencies = derivePortfolioCurrencies(nextRaw);
    const next: PortfolioDocument = {
      ...nextRaw,
      primaryCurrency: nextCurrencies.primaryCurrency,
      secondaryCurrency: nextCurrencies.secondaryCurrency,
      baseCurrency: nextCurrencies.primaryCurrency,
    };
    await savePortfolio(db, portfolioId, next, source);
  }, [db, isTestPortfolio, saveTestPortfolio]);

  /** Changes holdings as they are on the server now, so another person's edit is never overwritten. Fails offline. */
  const transactPortfolio = async <T,>(change: (current: PortfolioDocument) => { portfolio: PortfolioDocument; result: T }): Promise<T> => {
    if (isTestPortfolio) {
      const { portfolio: next, result } = change(testPortfolioRef.current!);
      await saveTestPortfolio(next);
      return result;
    }
    if (!activePortfolioId) throw new Error('No active portfolio selected.');
    return changeSavedPortfolio(db, activePortfolioId, change);
  };

  const saveSource = (record: SourceRecord) => transactPortfolio((current) => ({ portfolio: saveSourceTo(current, record), result: undefined }));

  const sayNumberIsRight = (mark: RightNumber, isRight: boolean) => transactPortfolio((current) => ({ portfolio: { ...current, rightNumbers: markNumber(current.rightNumbers, mark, isRight) }, result: undefined }));

  const applyHoldingsUpdate = (input: HoldingsUpdateInput) => transactPortfolio((current) => {
    const { portfolio: next, undo } = applyToPortfolio(current, input);
    return { portfolio: next, result: undo };
  });

  const restoreBackup = (input: RestoreInput) => transactPortfolio((current) => {
    const { portfolio: next, undo } = restoreInPortfolio(current, input);
    return { portfolio: next, result: undo };
  });

  const undoHoldingsUpdate = (undo: HoldingsUndo) => transactPortfolio((current) => {
    const { portfolio: next, kept } = undoInPortfolio(current, undo);
    return { portfolio: next, result: kept };
  });

  const tryInTestPortfolio = async (input: HoldingsUpdateInput) => {
    if (!user) throw new Error('Sign in first.');
    const { portfolio: next, undo } = applyToPortfolio(copyForTest(savedPortfolio, user), input);
    await saveTestPortfolio(next);
    setIsTesting(true);
    return undo;
  };

  const removeTestPortfolio = async () => {
    setIsTesting(false);
    await saveTestPortfolio(null);
  };

  const updatePriceProviderSettings = async (settings: PriceProviderSettings) => {
    await mutatePortfolio((current) => ({
      ...current,
      priceProviderSettings: settings,
    }));
  };

  const updateUserProviderOverrides = async (settings: UserProviderOverrides) => {
    const normalized = normalizeUserProviderOverrides(settings);
    setUserProviderOverrides(normalized);
    if (!user?.uid) return;
    await saveSetting(getUserProviderOverridesKey(user.uid), normalized);
  };

  const disconnectMemberIntegration = React.useCallback(async (
    provider: 'upstox' | 'splitwise',
    targetUid: string,
  ) => {
    if (!activePortfolioId) {
      throw new Error('No active portfolio selected.');
    }
    await disconnectSharedIntegration({
      portfolioId: activePortfolioId,
      provider,
      targetUid,
    });
    await refreshSharedIntegrations();
    if (provider === 'upstox' && targetUid === user?.uid) {
      await reloadUpstox();
    }
    if (provider === 'splitwise' && targetUid === user?.uid) {
      await refreshSplitwise();
    }
  }, [activePortfolioId, refreshSharedIntegrations, refreshSplitwise, reloadUpstox, user?.uid]);

  const refreshMemberIntegration = React.useCallback(async (
    provider: 'upstox' | 'splitwise',
    targetUid: string,
  ) => {
    if (!activePortfolioId) {
      throw new Error('No active portfolio selected.');
    }
    await refreshSharedIntegration({
      portfolioId: activePortfolioId,
      provider,
      targetUid,
    });
    await refreshSharedIntegrations();
    if (provider === 'splitwise' && targetUid === user?.uid) {
      await refreshSplitwise();
    }
  }, [activePortfolioId, refreshSharedIntegrations, refreshSplitwise, user?.uid]);

  const setBaseCurrency = async (currency: PortfolioBaseCurrency) => {
    if (currency === 'ORIGINAL') return;
    await mutatePortfolio((current) => ({
      ...current,
      baseCurrency: currency,
      primaryCurrency: currency,
    }));
  };

  const setPrimaryCurrency = async (currency: PortfolioCurrency) => {
    if (currentUserRole !== 'owner') {
      throw new Error('Only portfolio owners can update currency preferences.');
    }
    await mutatePortfolio((current) => ({
      ...current,
      primaryCurrency: currency,
      baseCurrency: currency,
      secondaryCurrency: current.secondaryCurrency === currency
        ? (currency === 'USD' ? 'CAD' : 'USD')
        : current.secondaryCurrency,
    }));
  };

  const setSecondaryCurrency = async (currency: PortfolioCurrency) => {
    if (currentUserRole !== 'owner') {
      throw new Error('Only portfolio owners can update currency preferences.');
    }
    await mutatePortfolio((current) => ({
      ...current,
      secondaryCurrency: currency === current.primaryCurrency
        ? (currency === 'USD' ? 'CAD' : 'USD')
        : currency,
    }));
  };

  const setPortfolioCurrencies = async (primary: PortfolioCurrency, secondary: PortfolioCurrency) => {
    if (currentUserRole !== 'owner') {
      throw new Error('Only portfolio owners can update currency preferences.');
    }
    await mutatePortfolio((current) => ({
      ...current,
      primaryCurrency: primary,
      baseCurrency: primary,
      secondaryCurrency: secondary === primary
        ? (primary === 'USD' ? 'CAD' : 'USD')
        : secondary,
    }));
  };

  const addAsset = async (assetData: Omit<Asset, 'id'>) => {
    const now = Date.now();
    const newAsset: Asset = {
      ...assetData,
      id: crypto.randomUUID(),
      lastUpdated: now,
      priceAsOf: assetData.priceAsOf ?? (assetData.currentPrice != null ? now : undefined),
    };
    await mutatePortfolio((current) => ({
      ...current,
      assets: [...current.assets, newAsset],
    }));
  };

  const duplicateAsset = async (id: string) => {
    const sourceAsset = mergedAssets.find((asset) => asset.id === id);
    if (sourceAsset?.sourceManaged) {
      return;
    }

    await mutatePortfolio((current) => {
      const sourceManualAsset = current.assets.find((asset) => asset.id === id);
      if (!sourceManualAsset) return current;

      const duplicatedAsset: Asset = {
        ...sourceManualAsset,
        id: crypto.randomUUID(),
        name: `${sourceManualAsset.name} Copy`,
        lastUpdated: Date.now(),
      };

      return {
        ...current,
        assets: [...current.assets, duplicatedAsset],
      };
    });
  };

  const updateAsset = async (asset: Asset) => {
    if (asset.sourceManaged && asset.connectedProvider === 'upstox' && asset.connectedHoldingId) {
      await saveUpstoxOverride(asset.connectedHoldingId, {
        customLabel: asset.name?.trim() || undefined,
        ownerOverride: asset.owner?.trim() || undefined,
        assetClassOverride: asset.assetClass?.trim() || undefined,
        hidden: asset.hiddenFromDashboard,
        notes: asset.comments?.trim() || undefined,
      });
      return;
    }

    const shown = mergedAssets.find((candidate) => candidate.id === asset.id);
    retrySoon(asset.id);
    await mutatePortfolio((current) => ({
      ...current,
      assets: current.assets.map((existing) => existing.id === asset.id
        ? { ...settleEditedCost(settleEditedPrice(asset, shown, existing), existing), lastUpdated: Date.now() }
        : existing),
    }));
  };

  const removeAsset = async (id: string) => {
    const sourceAsset = mergedAssets.find((asset) => asset.id === id);
    if (sourceAsset?.sourceManaged && sourceAsset.connectedProvider === 'upstox' && sourceAsset.connectedHoldingId) {
      await saveUpstoxOverride(sourceAsset.connectedHoldingId, { hidden: true });
      return;
    }

    await mutatePortfolio((current) => ({
      ...current,
      assets: current.assets.filter((asset) => asset.id !== id),
    }));
  };

  const refreshAsset = async (id: string) => {
    const sourceAsset = mergedAssets.find((asset) => asset.id === id);
    if (sourceAsset?.sourceManaged && sourceAsset.connectedProvider === 'upstox') {
      // Only the person themselves can sign in; for anyone else, read what they last saved.
      if (upstoxHoldings.some((holding) => holding.id === sourceAsset.connectedHoldingId)) connectUpstox();
      else await refreshSharedIntegrations();
      return;
    }
    if (sourceAsset?.sourceManaged && sourceAsset.connectedProvider === 'splitwise') {
      await refreshSplitwise();
      return;
    }

    await refreshRow(id);
  };

  const importAssets = async (nextAssets: Asset[]) => {
    try {
      setImportProgress({ visible: true, current: 0, total: nextAssets.length, message: 'Importing holdings...' });
      await mutatePortfolio((current) => ({
        ...current,
        assets: nextAssets,
      }));
      setImportProgress({ visible: true, current: nextAssets.length, total: nextAssets.length, message: 'Import complete.' });
    } finally {
      setImportProgress(EMPTY_PROGRESS);
    }
  };

  const importAssetClasses = async (nextClasses: AssetClassDef[]) => {
    try {
      setImportProgress({ visible: true, current: 0, total: nextClasses.length, message: 'Importing asset classes...' });
      await mutatePortfolio((current) => ({
        ...current,
        assetClasses: nextClasses,
      }));
      setImportProgress({ visible: true, current: nextClasses.length, total: nextClasses.length, message: 'Import complete.' });
    } finally {
      setImportProgress(EMPTY_PROGRESS);
    }
  };

  const replaceCloudPortfolio = async (data: {
    assets: Asset[];
    assetClasses: AssetClassDef[];
    baseCurrency?: PortfolioBaseCurrency;
    primaryCurrency?: PortfolioCurrency;
    secondaryCurrency?: PortfolioCurrency;
    priceProviderSettings?: PriceProviderSettings;
    householdFinance?: HouseholdFinanceState;
    dailyTotals?: DailyTotal[];
  }) => {
    await mutatePortfolio((current) => ({
      ...current,
      ...(data.dailyTotals ? { dailyTotals: data.dailyTotals } : {}),
      assets: data.assets,
      assetClasses: data.assetClasses,
      baseCurrency: data.primaryCurrency ?? (data.baseCurrency !== 'ORIGINAL' ? data.baseCurrency : undefined) ?? current.primaryCurrency,
      primaryCurrency: data.primaryCurrency ?? (data.baseCurrency !== 'ORIGINAL' ? data.baseCurrency : undefined) ?? current.primaryCurrency,
      secondaryCurrency: data.secondaryCurrency ?? current.secondaryCurrency,
      priceProviderSettings: data.priceProviderSettings ?? current.priceProviderSettings,
      householdFinance: data.householdFinance ?? (current.householdFinance
        ? buildHouseholdFinanceBaseline({
            assets: data.assets,
            members: current.members,
            existing: current.householdFinance,
          })
        : undefined),
    }));
  };

  const addAssetClass = async (cls: Omit<AssetClassDef, 'id'>) => {
    const newClass: AssetClassDef = { ...cls, id: crypto.randomUUID() };
    await mutatePortfolio((current) => ({
      ...current,
      assetClasses: [...current.assetClasses, newClass],
    }));
  };

  const updateAssetClass = async (cls: AssetClassDef) => {
    await mutatePortfolio((current) => ({
      ...current,
      assetClasses: current.assetClasses.map((existing) => existing.id === cls.id ? cls : existing),
    }));
  };

  const removeAssetClass = async (id: string) => {
    await mutatePortfolio((current) => ({
      ...current,
      assetClasses: current.assetClasses.filter((cls) => cls.id !== id),
    }));
  };

  const clearAllAssets = async (withHistory = false) => {
    await mutatePortfolio((current) => ({
      ...current,
      ...(withHistory ? { dailyTotals: [], changeMonths: [], changeBase: null, dividends: [], dividendPeriods: [], trades: [], tradePeriods: [], taxPools: [], rightNumbers: [] } : {}),
      assets: [],
    }));
  };

  const clearAllAssetClasses = async () => {
    await mutatePortfolio((current) => ({
      ...current,
      assetClasses: [],
    }));
  };

  const inviteMember = async (email: string, role: PortfolioMember['role'] = 'partner') => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return;
    if (isTestPortfolio) throw new Error('The test portfolio is only on this device, so nobody can be invited to it.');

    await mutatePortfolio((current) => {
      const existing = current.members.find((member) => member.email.toLowerCase() === normalizedEmail);
      if (existing) {
        return current;
      }

      return {
        ...current,
        members: [...current.members, { email: normalizedEmail, role }],
      };
    });
  };

  const removeMember = async (email: string) => {
    const normalizedEmail = email.trim().toLowerCase();
    await mutatePortfolio((current) => ({
      ...current,
      members: current.members.filter((member) => member.email.toLowerCase() !== normalizedEmail),
    }));
  };

  const initializeHouseholdFinance = async () => {
    await mutatePortfolio((current) => ({
      ...current,
      householdFinance: current.householdFinance || buildHouseholdFinanceBaseline({
        assets: current.assets,
        members: current.members,
      }),
    }));
  };

  const refreshHouseholdFinance = async () => {
    await mutatePortfolio((current) => ({
      ...current,
      householdFinance: buildHouseholdFinanceBaseline({
        assets: current.assets,
        members: current.members,
        existing: current.householdFinance,
      }),
    }));
  };

  const linkFinancePerson = async (personId: string, memberEmail: string | null) => {
    await mutatePortfolio((current) => {
      const base = current.householdFinance || buildHouseholdFinanceBaseline({
        assets: current.assets,
        members: current.members,
      });
      const member = memberEmail
        ? current.members.find((candidate) => candidate.email.toLowerCase() === memberEmail.toLowerCase()) || null
        : null;
      return {
        ...current,
        householdFinance: linkFinancePersonToMember(base, personId, member),
      };
    });
  };

  const upsertContributionRoom = async (record: Omit<ContributionRoomRecord, 'id' | 'updatedAt'>) => {
    await mutatePortfolio((current) => {
      const base = current.householdFinance || buildHouseholdFinanceBaseline({
        assets: current.assets,
        members: current.members,
      });
      return {
        ...current,
        householdFinance: upsertFinanceRoomRecord(base, record),
      };
    });
  };

  const recordContributionEvent = async (event: Omit<ContributionEvent, 'id' | 'createdAt'>) => {
    await mutatePortfolio((current) => {
      const base = current.householdFinance || buildHouseholdFinanceBaseline({
        assets: current.assets,
        members: current.members,
      });
      return {
        ...current,
        householdFinance: appendContributionEvent(base, event),
      };
    });
  };

  return (
    <PortfolioContext.Provider value={{
      assets: mergedAssets,
      assetClasses: portfolio.assetClasses,
      members: portfolio.members,
      portfolios: testPortfolio ? [...portfolios, TEST_SUMMARY] : portfolios,
      activePortfolioId: isTestPortfolio ? TEST_PORTFOLIO_ID : activePortfolioId,
      setActivePortfolioId,
      currentUserRole,
      householdFinance: portfolio.householdFinance,
      householdFinancePreview: buildHouseholdFinanceBaseline({
        assets: portfolio.assets,
        members: portfolio.members,
        existing: portfolio.householdFinance,
      }),
      initializeHouseholdFinance,
      refreshHouseholdFinance,
      linkFinancePerson,
      upsertContributionRoom,
      recordContributionEvent,
      sharedIntegrationMembers: isTestPortfolio ? NO_MEMBERS : sharedIntegrationMembers,
      membersWaitingToJoin: isTestPortfolio ? NO_MEMBERS : membersWaitingToJoin,
      refreshSharedIntegrations,
      disconnectMemberIntegration,
      refreshMemberIntegration,
      baseCurrency: portfolio.primaryCurrency || 'CAD',
      setBaseCurrency,
      primaryCurrency: portfolio.primaryCurrency || 'CAD',
      secondaryCurrency: portfolio.secondaryCurrency || 'USD',
      setPrimaryCurrency,
      setSecondaryCurrency,
      setPortfolioCurrencies,
      rates,
      sharedPriceProviderSettings: portfolio.priceProviderSettings,
      priceProviderSettings: effectivePriceProviderSettings,
      updatePriceProviderSettings,
      userProviderOverrides,
      updateUserProviderOverrides,
      addAsset,
      duplicateAsset,
      updateAsset,
      removeAsset,
      refreshAsset,
      refreshPrices,
      importAssets,
      savedAssets: portfolio.assets,
      sources: portfolio.sources ?? NO_SOURCES,
      saveSource,
      applyHoldingsUpdate,
      undoHoldingsUpdate,
      restoreBackup,
      restorePoints: portfolio.restorePoints ?? NO_RESTORE_POINTS,
      dailyTotals: portfolio.dailyTotals ?? NO_DAYS,
      dividends: portfolio.dividends ?? NO_DIVIDENDS,
      dividendPeriods: portfolio.dividendPeriods ?? NO_PERIODS,
      dividendRoom: roomForDividends,
      trades: portfolio.trades ?? NO_TRADES,
      tradePeriods: portfolio.tradePeriods ?? NO_PERIODS,
      taxPools: portfolio.taxPools ?? NO_POOLS,
      rightNumbers: portfolio.rightNumbers ?? NO_MARKS,
      changeMonths: portfolio.changeMonths ?? NO_MONTHS,
      changeBase: portfolio.changeBase ?? null,
      sayNumberIsRight,
      tradeRoom: roomForTrades,
      holdingsUpdates: portfolio.holdingsUpdates ?? NO_UPDATES,
      isTestPortfolio,
      tryInTestPortfolio,
      closeTestPortfolio: () => setIsTesting(false),
      removeTestPortfolio,
      importAssetClasses,
      replaceCloudPortfolio,
      addAssetClass,
      updateAssetClass,
      removeAssetClass,
      clearAllAssets,
      clearAllAssetClasses,
      inviteMember,
      removeMember,
      isRefreshing,
      priceNote,
      priceSheet,
      isPortfolioLoading,
      hasAccess,
      accessError,
      importProgress,
      setImportProgress,
    }}>
      {children}
    </PortfolioContext.Provider>
  );
}

export function usePortfolio() {
  const context = useContext(PortfolioContext);
  if (!context) {
    throw new Error('usePortfolio must be used within a PortfolioProvider');
  }
  return context;
}

async function bindMemberUidToPortfolio(portfolioId: string, uid: string, email: string, db_: typeof hostedDb = hostedDb) {
  const portfolioRef = doc(db_, 'portfolios', portfolioId);
  await runTransaction(db_, async (transaction) => {
    const snapshot = await transaction.get(portfolioRef);
    if (!snapshot.exists()) return;
    const current = normalizePortfolio(snapshot.data() as Partial<PortfolioDocument>);
    const normalizedEmail = email.trim().toLowerCase();
    const members = Array.isArray(current.members) ? current.members : [];
    const hasPendingBinding = members.some((member) => (member.email || '').trim().toLowerCase() === normalizedEmail && !member.uid);
    if (!hasPendingBinding) return;

    const nextMembers = members.map((member) => {
      if ((member.email || '').trim().toLowerCase() !== normalizedEmail) return member;
      if (member.uid) return member;
      return { ...member, uid };
    });

    transaction.set(portfolioRef, {
      members: nextMembers,
      memberEmails: nextMembers.map((member) => member.email.toLowerCase()),
      updatedAt: serverTimestamp(),
    }, { merge: true });
  });
}

function mapConnectedHoldingsToAssets(
  holdings: Array<{
    id: string;
    provider: 'upstox';
    isin?: string;
    ticker?: string;
    securityName: string;
    assetType: 'stock' | 'etf' | 'fund' | 'cash' | 'derivative' | 'other';
    quantity: number;
    averageCost?: number;
    investedValue?: number;
    price?: number;
    marketValue?: number;
    unrealizedPnl?: number;
    accountCurrency: string;
    holdingKind?: 'holding' | 'position';
    positionSide?: 'long' | 'short' | 'unknown';
    possibleDuplicateOf?: string;
    override?: {
      customLabel?: string;
      ownerOverride?: string;
      assetClassOverride?: string;
      hidden?: boolean;
      notes?: string;
    } | null;
  }>,
  ownerLabel: string,
): Asset[] {
  return holdings.map((holding) => {
    const quantity = Number.isFinite(holding.quantity) ? holding.quantity : 0;
    const reportedAverageCost = Number.isFinite(holding.averageCost) ? Number(holding.averageCost) : 0;
    const marketValue = Number.isFinite(holding.marketValue) ? Number(holding.marketValue) : quantity * (holding.price || 0);
    const investedValue = Number.isFinite(holding.investedValue)
      ? Number(holding.investedValue)
      : Number.isFinite(holding.unrealizedPnl)
        ? marketValue - Number(holding.unrealizedPnl)
        : 0;
    const averageCost = reportedAverageCost > 0
      ? reportedAverageCost
      : quantity !== 0 && investedValue > 0
        ? investedValue / quantity
        : 0;
    const currentPrice = Number.isFinite(holding.price)
      ? Number(holding.price)
      : quantity > 0
        ? marketValue / quantity
        : 0;

    const assetClass = 'Upstox Cloud';
    const currency = normalizeAssetCurrency(holding.accountCurrency);
    const hidden = Boolean(holding.override?.hidden);

    return {
      id: `connected:${holding.id}`,
      name: holding.override?.customLabel || holding.securityName || holding.ticker || holding.isin || 'Connected holding',
      ticker: holding.ticker || holding.isin,
      quantity,
      costBasis: quantity !== 0 && averageCost > 0 ? quantity * averageCost : investedValue,
      currency,
      owner: ownerLabel,
      country: 'India',
      assetClass,
      autoUpdate: false,
      currentPrice: Number.isFinite(currentPrice) ? currentPrice : 0,
      priceFetchStatus: 'success',
      priceFetchMessage: holding.holdingKind === 'position'
        ? 'Synced from Upstox short-term positions (read-only).'
        : 'Synced from Upstox holdings (read-only).',
      priceProvider: 'upstox',
      holdingPlatform: 'Upstox Cloud',
      comments: holding.override?.notes || undefined,
      sourceType: 'connected',
      sourceManaged: true,
      connectedProvider: 'upstox',
      connectedHoldingId: holding.id,
      holdingKind: holding.holdingKind || 'holding',
      positionSide: holding.positionSide,
      hiddenFromDashboard: hidden,
      possibleDuplicateOf: holding.possibleDuplicateOf,
    } satisfies Asset;
  });
}

function normalizeAssetCurrency(value?: string): 'CAD' | 'INR' | 'USD' {
  const upper = (value || '').trim().toUpperCase();
  if (upper === 'CAD') return 'CAD';
  if (upper === 'USD') return 'USD';
  return 'INR';
}

function getFirestoreErrorMessage(error: unknown) {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String((error as { code?: string }).code);
    if (code.includes('permission-denied')) {
      return 'Access denied by Firestore rules. The signed-in account is not allowed to read or write this portfolio yet.';
    }
    if (code.includes('failed-precondition')) {
      return 'Firestore is not fully set up yet. Create the Firestore database in Firebase Console first.';
    }
    if (code.includes('unavailable')) {
      return 'Firestore is temporarily unavailable. Please refresh and try again.';
    }
  }

  if (error instanceof Error) {
    return error.message;
  }

  return 'Failed to load the shared portfolio from Firestore.';
}

function getPortfolioCacheKey(uid: string) {
  return `nexus_assets_cache_${uid}`;
}

function readPortfolioCache(uid: string): PortfolioCachePayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getPortfolioCacheKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PortfolioCachePayload>;
    if (parsed.version !== PORTFOLIO_CACHE_VERSION) return null;
    if (!Array.isArray(parsed.portfolios)) return null;

    const portfolios = parsed.portfolios
      .map((entry) => {
        if (!entry || typeof entry !== 'object') return null;
        const id = typeof entry.id === 'string' ? entry.id : '';
        if (!id) return null;
        const normalized = normalizePortfolio((entry as { document?: Partial<PortfolioDocument> }).document || {});
        return {
          id,
          name: typeof entry.name === 'string' ? entry.name : '',
          ownerEmail: typeof entry.ownerEmail === 'string' ? entry.ownerEmail : '',
          isPersonal: Boolean(entry.isPersonal),
          document: normalized,
        } satisfies CachedPortfolioSnapshot;
      })
      .filter(Boolean) as CachedPortfolioSnapshot[];

    return {
      version: PORTFOLIO_CACHE_VERSION,
      activePortfolioId: typeof parsed.activePortfolioId === 'string' ? parsed.activePortfolioId : null,
      portfolios,
    };
  } catch {
    return null;
  }
}

function writePortfolioCache(uid: string, payload: PortfolioCachePayload) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getPortfolioCacheKey(uid), JSON.stringify(payload));
  } catch {
    // Best-effort cache write.
  }
}

async function migratePortfolioCurrencySettings(portfolioRef: ReturnType<typeof doc>, db_: typeof hostedDb = hostedDb) {
  await runTransaction(db_, async (transaction) => {
    const snapshot = await transaction.get(portfolioRef);
    if (!snapshot.exists()) return;
    const current = normalizePortfolio(snapshot.data() as Partial<PortfolioDocument>);
    if (current.currencySettingsVersion === 1) return;

    const derived = derivePortfolioCurrencies(current);
    transaction.set(portfolioRef, {
      ...stripUndefinedDeep({
        primaryCurrency: derived.primaryCurrency,
        secondaryCurrency: derived.secondaryCurrency,
        baseCurrency: derived.primaryCurrency,
        currencySettingsVersion: 1 as const,
      }),
      updatedAt: serverTimestamp(),
    }, { merge: true });
  });
}

async function ensurePersonalPortfolio(portfolioRef: ReturnType<typeof doc>, email: string, uid: string, db_: typeof hostedDb = hostedDb) {
  await runTransaction(db_, async (transaction) => {
    const snapshot = await transaction.get(portfolioRef);
    if (snapshot.exists()) return;
    transaction.set(portfolioRef, {
      ...createDefaultPortfolio(email, uid, portfolioRef.id),
      updatedAt: serverTimestamp(),
    });
  });
}

async function hydratePersonalPortfolioFromLegacy(
  personalPortfolioRef: ReturnType<typeof doc>,
  legacyPortfolio: PortfolioDocument,
  db_: typeof hostedDb = hostedDb,
) {
  await runTransaction(db_, async (transaction) => {
    const snapshot = await transaction.get(personalPortfolioRef);
    const currentPersonal = snapshot.exists()
      ? normalizePortfolio(snapshot.data() as Partial<PortfolioDocument>)
      : createDefaultPortfolio('', '', personalPortfolioRef.id);

    if (!shouldHydratePersonalPortfolioFromLegacy(currentPersonal, legacyPortfolio)) {
      return;
    }

    transaction.set(personalPortfolioRef, {
      ...stripUndefinedDeep({
        ...currentPersonal,
        assets: legacyPortfolio.assets,
        assetClasses: legacyPortfolio.assetClasses,
        baseCurrency: legacyPortfolio.primaryCurrency
          || (legacyPortfolio.baseCurrency !== 'ORIGINAL' ? legacyPortfolio.baseCurrency : undefined)
          || currentPersonal.primaryCurrency,
        primaryCurrency: legacyPortfolio.primaryCurrency
          || (legacyPortfolio.baseCurrency !== 'ORIGINAL' ? legacyPortfolio.baseCurrency : undefined)
          || currentPersonal.primaryCurrency,
        secondaryCurrency: legacyPortfolio.secondaryCurrency || currentPersonal.secondaryCurrency,
        currencySettingsVersion: 1 as const,
        priceProviderSettings: legacyPortfolio.priceProviderSettings ?? currentPersonal.priceProviderSettings,
      }),
      updatedAt: serverTimestamp(),
    }, { merge: true });
  });
}
