import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { PortfolioProvider, usePortfolio } from './store/PortfolioContext';
import { AuthProvider, useAuth } from './store/AuthContext';
import { Asset, saveSetting } from './store/db';
import { Home } from './components/home/Home';
import { Holdings } from './components/holdings/Holdings';
import type { HoldingsStart } from './components/holdings/Holdings';
import { AppMenu } from './components/AppMenu';
import type { Page } from './components/AppMenu';
import { PriceFreshness } from './components/PriceFreshness';
import { EVERYONE } from './components/view/controls';
import type { DisplayCurrency } from './lib/portfolioMetrics';
import { AddAssetModal } from './components/AddAssetModal';
import { SettingsPage } from './components/settings/SettingsPage';
import { ImportProgressOverlay } from './components/ImportProgressOverlay';
import { Button } from './components/ui/button';
import { SplitwiseProvider, useSplitwise } from './store/SplitwiseContext';
import { ConnectedAccountsProvider, useConnectedAccounts } from './store/ConnectedAccountsContext';
import { parseInitialViewFromQuery, settingsPageOf } from './lib/appNavigation';
import type { SettingsPage as SettingsPageName } from './lib/appNavigation';
import { PublicHome } from './components/PublicHome';
import { PrivacyPage } from './components/PrivacyPage';
import { PricingPage } from './components/PricingPage';
import { CenteredState } from './components/CenteredState';
import { GettingStartedChecklist } from './components/GettingStartedChecklist';
import { NextActionPanel } from './components/NextActionPanel';
import { getAiCredentials } from './lib/aiCredentialsApi';
import { Docs } from './components/Docs';
import { SetupWizard } from './components/SetupWizard';
import { WorkspaceOwnershipSetup } from './components/WorkspaceOwnershipSetup';
import { OnboardingWizard } from './components/OnboardingWizard';
import { getWorkspaceOwnership, saveWorkspaceOwnership, resetWorkspaceOwnership } from './store/workspaceOwnership';
import type { FirebaseClientConfig, WorkspaceMode } from './store/workspaceOwnership';
import { getServerWorkspaceOwnership, saveServerWorkspaceOwnership } from './lib/workspaceOwnershipApi';
import { getOnboardingState } from './lib/onboardingApi';
import { SampleModeProvider, useSampleMode } from './lib/samplePortfolio';
import { WorkspaceProvider } from './lib/WorkspaceContext';
import { createSelfOwnedRuntime, destroySelfOwnedRuntime, getHostedRuntime } from './lib/firebaseRuntime';
import type { FirebaseRuntime } from './lib/firebaseRuntime';
import { setWorkspaceMode } from './lib/workspaceGuard';
import { getWorkspacePreferencesKey, type WorkspacePreferences } from './store/userPreferences';
import { useSetupTabVisibility } from './lib/useSetupTabVisibility';
import { useSources } from './components/sources/useSources';

const DividendsPage = React.lazy(() => import('./components/dividends/DividendsPage').then((page) => ({ default: page.DividendsPage })));
const AverageCostPage = React.lazy(() => import('./components/tax/AverageCostPage').then((page) => ({ default: page.AverageCostPage })));
const ChangePage = React.lazy(() => import('./components/change/ChangePage').then((page) => ({ default: page.ChangePage })));
const NumbersPage = React.lazy(() => import('./components/checks/NumbersPage').then((page) => ({ default: page.NumbersPage })));
const SourcesPage = React.lazy(() => import('./components/sources/SourcesPage').then((page) => ({ default: page.SourcesPage })));

type AppView = 'dashboard' | 'dividends' | 'change' | 'average-cost' | 'numbers' | 'assets' | 'sources' | 'settings' | 'docs' | 'setup';

export function MainApp() {
  const { user } = useAuth();
  const { assets, primaryCurrency, isTestPortfolio, closeTestPortfolio, removeTestPortfolio } = usePortfolio();
  const { people } = useSources();
  const { upstox } = useConnectedAccounts();
  const { status: splitwiseStatus } = useSplitwise();
  const { isSampleMode, disableSampleMode } = useSampleMode();
  const initialView = parseInitialViewFromQuery();
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<Asset | undefined>(undefined);
  const [currentView, setCurrentView] = useState<AppView>(initialView.view);
  const [settingsPage, setSettingsPage] = useState<SettingsPageName | undefined>(initialView.settingsPage);
  const [changeVisit, setChangeVisit] = useState<{ isAtBought?: boolean; from?: 'advanced' }>({ isAtBought: initialView.isAtBought });
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [aiKeyConfigured, setAiKeyConfigured] = useState(false);
  const [isSetupWizardOpen, setIsSetupWizardOpen] = useState(false);
  /** Pressing Update again leaves an open step and returns to the list. */
  const [sourcesVisit, setSourcesVisit] = useState(0);
  /** Home and Holdings show the same person and currency. Until somebody picks one, it is the household's. */
  const [person, setPerson] = useState(EVERYONE);
  const [pickedCurrency, setPickedCurrency] = useState<DisplayCurrency | null>(null);
  const currency = pickedCurrency ?? primaryCurrency ?? 'CAD';
  const [holdingsVisit, setHoldingsVisit] = useState<{ count: number; start?: HoldingsStart }>({ count: 0 });

  const handleStartSetupWizard = useCallback(() => {
    setIsSetupWizardOpen(true);
  }, []);

  useEffect(() => {
    const storedTheme = window.localStorage.getItem('nexus-theme');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const shouldUseDark = storedTheme ? storedTheme === 'dark' : prefersDark;
    setIsDarkMode(shouldUseDark);
    document.documentElement.classList.toggle('dark', shouldUseDark);
  }, []);

  useEffect(() => {
    getAiCredentials()
      .then((creds) => setAiKeyConfigured(Boolean(creds.provider)))
      .catch(() => setAiKeyConfigured(false));
  }, []);

  const chooseAppearance = (isDark: boolean) => {
    setIsDarkMode(isDark);
    document.documentElement.classList.toggle('dark', isDark);
    window.localStorage.setItem('nexus-theme', isDark ? 'dark' : 'light');
  };

  const navigateToView = useCallback((view: AppView) => {
    if (typeof window !== 'undefined' && view !== 'docs') {
      const url = new URL(window.location.href);
      if (url.pathname.startsWith('/docs')) url.pathname = '/';
      if (view === 'dashboard') {
        url.searchParams.delete('view');
        url.searchParams.delete('section');
      } else {
        url.searchParams.set('view', view);
        if (view !== 'settings') url.searchParams.delete('section');
      }
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
    setCurrentView(view);
  }, []);

  /** Without a page it is the list. */
  const openSettings = useCallback((page?: SettingsPageName) => {
    setSettingsPage(page);
    const url = new URL(window.location.href);
    if (page) url.searchParams.set('section', page);
    else url.searchParams.delete('section');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    navigateToView('settings');
    window.scrollTo(0, 0);
  }, [navigateToView]);

  /** The setup guide still uses the older names of the pages. */
  const navigateToSettings = useCallback((section: string) => {
    if (section === 'integrations') {
      setSourcesVisit((visit) => visit + 1);
      navigateToView('sources');
    } else openSettings(settingsPageOf(section));
  }, [navigateToView, openSettings]);

  const navigateToDocs = useCallback(() => {
    window.history.pushState({}, '', '/docs');
    setCurrentView('docs');
  }, []);

  const upstoxConnected = upstox?.status === 'connected';
  const splitwiseConnected = splitwiseStatus === 'connected';

  const { visible: setupTabVisible } = useSetupTabVisibility({
    assetsCount: assets.length,
    upstoxConnected,
    splitwiseConnected,
    aiKeyConfigured,
    userUid: user?.uid,
  });

  const prevSetupVisible = useRef(setupTabVisible);
  useEffect(() => {
    if (!setupTabVisible && currentView === 'setup') {
      navigateToView('dashboard');
    }
    prevSetupVisible.current = setupTabVisible;
  }, [setupTabVisible, currentView, navigateToView]);

  const openUpdate = () => { setSourcesVisit((visit) => visit + 1); navigateToView('sources'); };
  const openHoldings = (start?: HoldingsStart) => { setHoldingsVisit(({ count }) => ({ count: count + 1, start })); navigateToView('assets'); window.scrollTo(0, 0); };
  const openDividends = () => { navigateToView('dividends'); window.scrollTo(0, 0); };
  const openAverageCost = () => { navigateToView('average-cost'); window.scrollTo(0, 0); };
  const openChange = (from?: 'advanced') => { setChangeVisit({ isAtBought: from === 'advanced', from }); navigateToView('change'); window.scrollTo(0, 0); };
  const openNumbers = () => { navigateToView('numbers'); window.scrollTo(0, 0); };
  const addHolding = () => { if (isSampleMode) disableSampleMode(); setIsAddModalOpen(true); };

  const handleEditAsset = useCallback((asset: Asset) => {
    setEditingAsset(asset);
    setIsAddModalOpen(true);
  }, []);

  const openPage = (page: Page) => {
    if (page === 'assets') openHoldings();
    else if (page === 'sources') openUpdate();
    else if (page === 'settings') openSettings();
    else navigateToView('dashboard');
    window.scrollTo(0, 0);
  };
  const choices = { person, onPerson: setPerson, currency, onCurrency: setPickedCurrency };

  return (
    <div className="min-h-screen bg-page lg:pl-[214px] font-sans text-base text-ink tabular-nums">
      <AppMenu current={currentView === 'dividends' || currentView === 'change' || currentView === 'numbers' ? 'dashboard' : currentView === 'average-cost' ? 'assets' : currentView} onOpen={openPage} />
      {isTestPortfolio && (
        <div role="status" className="border-b border-warn/30 bg-warn-soft text-sm text-warn">
          <div className="mx-auto flex max-w-[1320px] flex-wrap items-center gap-x-4 px-4 py-1 sm:px-6">
            <p className="py-2"><strong>Test portfolio.</strong> A copy on this device, not part of your real totals.</p>
            <button type="button" className="min-h-11 font-medium underline" onClick={closeTestPortfolio}>Back to my portfolio</button>
            <button type="button" className="min-h-11 font-medium underline" onClick={() => void removeTestPortfolio()}>Remove it</button>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-[1320px] px-4 pb-28 pt-[calc(0.75rem+env(safe-area-inset-top))] sm:px-6 lg:py-7">
        {currentView === 'dashboard' && (
          <Home
            {...choices} onEditAsset={handleEditAsset} onOpenUpdate={openUpdate} onOpenHoldings={openHoldings}
            onManageLimits={() => openSettings('contribution-room')} onOpenDividends={openDividends} onOpenAverageCost={openAverageCost} onOpenNumbers={openNumbers} onOpenChange={() => openChange()}
          />
        )}
        {currentView === 'dividends' && (
          <React.Suspense fallback={<p role="status" className="text-mute">Loading…</p>}>
            <DividendsPage {...choices} onBack={() => openPage('dashboard')} onOpenUpdate={openUpdate} />
          </React.Suspense>
        )}
        {currentView === 'change' && (
          <React.Suspense fallback={<p role="status" className="text-mute">Loading…</p>}>
            <ChangePage {...choices} isAtBought={changeVisit.isAtBought} {...(changeVisit.from ? { back: 'Advanced', onBack: () => openSettings('advanced') } : { onBack: () => openPage('dashboard') })} />
          </React.Suspense>
        )}
        {currentView === 'numbers' && (
          <React.Suspense fallback={<p role="status" className="text-mute">Loading…</p>}>
            <NumbersPage {...choices} onBack={() => openPage('dashboard')} onEditAsset={handleEditAsset} onOpenUpdate={openUpdate} />
          </React.Suspense>
        )}
        {currentView === 'average-cost' && (
          <React.Suspense fallback={<p role="status" className="text-mute">Loading…</p>}>
            <AverageCostPage {...choices} onBack={() => openHoldings()} onOpenUpdate={openUpdate} />
          </React.Suspense>
        )}
        {currentView === 'setup' && (
          <>
            <GettingStartedChecklist
              assetsCount={assets.length}
              upstoxConnected={upstoxConnected}
              splitwiseConnected={splitwiseConnected}
              aiKeyConfigured={aiKeyConfigured}
              onNavigateToSettings={navigateToSettings}
              onNavigateToDocs={navigateToDocs}
              onStartSetupWizard={handleStartSetupWizard}
            />
            <NextActionPanel
              assetsCount={assets.length}
              upstoxConnected={upstoxConnected}
              splitwiseConnected={splitwiseConnected}
              aiKeyConfigured={aiKeyConfigured}
              userUid={user?.uid}
              onNavigateToSettings={navigateToSettings}
              onNavigateToDocs={navigateToDocs}
              onAddAsset={() => setIsAddModalOpen(true)}
            />
          </>
        )}
        {currentView === 'assets' && <Holdings key={holdingsVisit.count} start={holdingsVisit.start} {...choices} onEditAsset={handleEditAsset} onOpenUpdate={openUpdate} onOpenAverageCost={openAverageCost} />}
        {currentView === 'sources' && (
          <React.Suspense fallback={<p role="status" className="text-mute">Loading…</p>}>
            <SourcesPage key={sourcesVisit} prices={<PriceFreshness onEditAsset={handleEditAsset} />} onAddAsset={addHolding} onOpenHoldings={() => openHoldings()} onOpenDividends={openDividends} />
          </React.Suspense>
        )}
        {currentView === 'settings' && (
          <SettingsPage
            page={settingsPage} onPage={openSettings} isDark={isDarkMode} onDark={chooseAppearance} onOpenDocs={navigateToDocs}
            onOpenChecklist={setupTabVisible ? () => navigateToView('setup') : undefined} onStartSetupWizard={handleStartSetupWizard} onOpenSinceBought={() => openChange('advanced')}
          />
        )}
        {currentView === 'docs' && <Docs onBack={() => openSettings('help')} onStartSetupWizard={handleStartSetupWizard} />}
      </main>

      <AddAssetModal
        open={isAddModalOpen}
        onOpenChange={(open) => {
          setIsAddModalOpen(open);
          if (!open) setEditingAsset(undefined);
        }}
        assetToEdit={editingAsset}
        people={people}
      />
      <ImportProgressOverlay />
      <SetupWizard
        open={isSetupWizardOpen}
        onClose={() => setIsSetupWizardOpen(false)}
        onNavigateToSettings={navigateToSettings}
        onNavigateToDocs={navigateToDocs}
      />
    </div>
  );
}

function PortfolioApp() {
  const { logout } = useAuth();
  const { hasAccess, accessError, isPortfolioLoading } = usePortfolio();

  if (isPortfolioLoading) {
    return <CenteredState title="Loading portfolio" description="Connecting to Firebase and syncing your shared portfolio..." />;
  }

  if (!hasAccess) {
    return (
      <CenteredState
        title="Preparing your portfolio"
        description={accessError || 'We are creating or syncing the portfolios available to your Google account. Please refresh in a moment if this screen persists.'}
        action={(
          <Button variant="outline" onClick={() => void logout()}>
            Sign out
          </Button>
        )}
      />
    );
  }

  return <MainApp />;
}

function AppContent() {
  return (
    <ConnectedAccountsProvider>
      <SplitwiseProvider>
        <PortfolioProvider>
          <SampleModeProvider>
            <PortfolioApp />
          </SampleModeProvider>
        </PortfolioProvider>
      </SplitwiseProvider>
    </ConnectedAccountsProvider>
  );
}

function WorkspaceGate({ children, selfOwnedConfig }: {
  children: React.ReactNode;
  selfOwnedConfig?: FirebaseClientConfig;
}) {
  const runtime = useMemo<FirebaseRuntime>(() => {
    if (selfOwnedConfig) {
      return createSelfOwnedRuntime(selfOwnedConfig);
    }
    return getHostedRuntime();
  }, [selfOwnedConfig]);

  useEffect(() => {
    setWorkspaceMode(selfOwnedConfig ? 'selfOwned' : 'hosted');
    return () => {
      setWorkspaceMode('hosted');
      if (selfOwnedConfig) {
        destroySelfOwnedRuntime();
      }
    };
  }, [selfOwnedConfig]);

  return (
    <WorkspaceProvider runtime={runtime}>
      <AuthProvider>
        {children}
      </AuthProvider>
    </WorkspaceProvider>
  );
}

function SelfOwnedSignInGate({ onSignedIn }: { onSignedIn: () => void }) {
  const { user, loading, authError, signInWithGoogle } = useAuth();

  const initialCheckDone = useRef(false);

  useEffect(() => {
    if (loading) return;
    if (user && !initialCheckDone.current) {
      initialCheckDone.current = true;
      onSignedIn();
    }
  }, [user, loading, onSignedIn]);

  if (loading) {
    return <CenteredState title="Connecting to your Firebase" description="Initializing connection to your Firebase project..." />;
  }

  if (!user) {
    return (
      <CenteredState
        title="Sign in to your Firebase"
        description={authError || 'Sign in with Google to authenticate against your own Firebase project. Your portfolio data will be stored there.'}
        action={(
          <Button onClick={() => void signInWithGoogle()}>
            Sign in with Google
          </Button>
        )}
      />
    );
  }

  return null;
}

function AuthenticatedApp() {
  const { user, loading, authError, signInWithGoogle } = useAuth();

  const prevUserRef = useRef(user);
  const [signedOut, setSignedOut] = useState(false);

  const [ownershipChoice, setOwnershipChoice] = useState<WorkspaceMode | null>(null);
  const [ownershipChecked, setOwnershipChecked] = useState(false);
  const [ownershipCheckedUid, setOwnershipCheckedUid] = useState<string | null>(null);
  const [ownershipError, setOwnershipError] = useState<string | null>(null);
  const [selfOwnedConfig, setSelfOwnedConfig] = useState<FirebaseClientConfig | undefined>(undefined);
  const [selfOwnedSignInDone, setSelfOwnedSignInDone] = useState(false);

  const [onboardingChecked, setOnboardingChecked] = useState(false);
  const [onboardingComplete, setOnboardingComplete] = useState(false);
  const [onboardingError, setOnboardingError] = useState<string | null>(null);

  useEffect(() => {
    if (prevUserRef.current && !user) {
      setSignedOut(true);
    }
    prevUserRef.current = user;
  }, [user]);

  useEffect(() => {
    setOwnershipChoice(null);
    setSelfOwnedConfig(undefined);
    setSelfOwnedSignInDone(false);
    setOwnershipChecked(false);
    setOwnershipCheckedUid(null);
    setOwnershipError(null);
    setOnboardingChecked(false);
    setOnboardingComplete(false);
    setOnboardingError(null);
    if (!user) return;

    let cancelled = false;
    const localOwnership = getWorkspaceOwnership(user.uid);
    if (localOwnership) {
      setOwnershipChoice(localOwnership.mode);
      setSelfOwnedConfig(localOwnership.mode === 'selfOwned' ? localOwnership.firebaseConfig : undefined);
      setOwnershipChecked(true);
      setOwnershipCheckedUid(user.uid);
    }

    void (async () => {
      try {
        const serverOwnership = await getServerWorkspaceOwnership();
        if (cancelled) return;
        const ownership = serverOwnership || localOwnership;
        if (ownership) {
          setOwnershipChoice(ownership.mode);
          setSelfOwnedConfig(ownership.mode === 'selfOwned' ? ownership.firebaseConfig : undefined);
          saveWorkspaceOwnership(ownership.mode, ownership.firebaseConfig, user.uid);
          if (!serverOwnership) {
            void saveServerWorkspaceOwnership(ownership.mode, ownership.firebaseConfig).catch(() => undefined);
          }
        }
      } catch (error) {
        if (cancelled) return;
        if (localOwnership) {
          setOwnershipError('Using cached workspace choice. Nexus could not refresh hosted setup state.');
        } else {
          setOwnershipError(error instanceof Error ? error.message : 'Could not load your workspace setup.');
        }
      } finally {
        if (!cancelled) {
          setOwnershipChecked(true);
          setOwnershipCheckedUid(user.uid);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  const ownershipReady = ownershipChecked && ownershipCheckedUid === user?.uid;

  useEffect(() => {
    if (!ownershipReady || !ownershipChoice || onboardingChecked) return;
    let cancelled = false;
    const uid = user?.uid;
    if (!uid) return;

    void getOnboardingState()
      .then((state) => {
        if (cancelled) return;
        setOnboardingComplete(state?.status === 'completed');
        setOnboardingChecked(true);
      })
      .catch((err) => {
        if (cancelled) return;
        // Stay on the error screen: showing the setup wizard would let a returning user overwrite their setup.
        setOnboardingError(err instanceof Error ? err.message : 'Onboarding check failed');
      });

    return () => { cancelled = true; };
  }, [ownershipReady, ownershipChoice, onboardingChecked, user?.uid]);

  const handleOnboardingComplete = useCallback(async () => {
    if (!user?.uid) return;
    try {
      const state = await getOnboardingState();
      if (state && state.status === 'completed') {
        const prefs: WorkspacePreferences = {
          baseCurrency: (state.primaryCurrency as WorkspacePreferences['baseCurrency']) || 'CAD',
          primaryRegion: state.primaryCountry || '',
          householdLabel: '',
          defaultMarketPreference: (state.primaryCountry === 'IN' ? 'India' : state.primaryCountry === 'CA' ? 'Canada' : 'US') as WorkspacePreferences['defaultMarketPreference'],
        };
        await saveSetting(getWorkspacePreferencesKey(user.uid), prefs);
      }
    } catch {
    }
    setOnboardingComplete(true);
  }, [user?.uid]);

  const handleOwnershipChoice = useCallback(async (mode: WorkspaceMode, firebaseConfig?: FirebaseClientConfig) => {
    if (!user?.uid) return;
    setOwnershipError(null);
    try {
      const saved = await saveServerWorkspaceOwnership(mode, firebaseConfig);
      saveWorkspaceOwnership(saved.mode, saved.firebaseConfig, user.uid);
      setOwnershipChoice(saved.mode);
      setOwnershipCheckedUid(user.uid);
      setSelfOwnedConfig(saved.mode === 'selfOwned' ? saved.firebaseConfig : undefined);
    } catch (error) {
      setOwnershipError(error instanceof Error ? error.message : 'Could not save your workspace setup.');
    }
  }, [user?.uid]);

  const handleSwitchToHosted = useCallback(() => {
    resetWorkspaceOwnership(user?.uid);
    setOwnershipChoice(null);
    setSelfOwnedConfig(undefined);
    setSelfOwnedSignInDone(false);
  }, [user?.uid]);

  const handleSelfOwnedSignInDone = useCallback(() => {
    setSelfOwnedSignInDone(true);
  }, []);

  if (loading) {
    return <CenteredState title="Loading portfolio" description="Checking your sign-in session..." />;
  }

  if (!user) {
    if (typeof window !== 'undefined' && window.location.pathname === '/pricing') {
      return <PricingPage authError={authError} onLaunch={() => void signInWithGoogle()} />;
    }
    return <PublicHome authError={authError} onLaunch={() => void signInWithGoogle()} signedOut={signedOut} />;
  }

  if (ownershipReady && ownershipError && !ownershipChoice) {
    return (
      <CenteredState
        title="Workspace setup unavailable"
        description={ownershipError}
        action={(
          <Button variant="outline" onClick={() => window.location.reload()}>
            Try again
          </Button>
        )}
      />
    );
  }

  if (ownershipReady && !ownershipChoice) {
    return <WorkspaceOwnershipSetup onChooseMode={(mode, config) => void handleOwnershipChoice(mode, config)} />;
  }

  if (ownershipReady && ownershipChoice === 'selfOwned' && selfOwnedConfig && !selfOwnedSignInDone) {
    return (
      <WorkspaceGate selfOwnedConfig={selfOwnedConfig}>
        <SelfOwnedSignInGate onSignedIn={handleSelfOwnedSignInDone} />
      </WorkspaceGate>
    );
  }

  if (!ownershipReady) {
    return null;
  }

  if (ownershipReady && !onboardingChecked) {
    if (onboardingError) {
      return (
        <CenteredState
          title="Setup check"
          description={onboardingError}
          action={(
            <Button variant="outline" onClick={() => window.location.reload()}>
              Try again
            </Button>
          )}
        />
      );
    }
    return (
      <CenteredState title="Loading portfolio" description="Checking your setup progress..." />
    );
  }

  if (ownershipReady && onboardingChecked && !onboardingComplete) {
    return (
      <OnboardingWizard
        onComplete={() => void handleOnboardingComplete()}
      />
    );
  }

  const shouldUseSelfOwned = ownershipChoice === 'selfOwned' && selfOwnedConfig && selfOwnedSignInDone;

  if (shouldUseSelfOwned) {
    return (
      <WorkspaceGate selfOwnedConfig={selfOwnedConfig}>
        <AppContent />
      </WorkspaceGate>
    );
  }

  return (
    <WorkspaceGate>
      <AppContent />
    </WorkspaceGate>
  );
}

export { AuthenticatedApp };

function getDocSectionFromPath(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const match = window.location.pathname.match(/^\/docs\/(.+)/);
  return match?.[1] || undefined;
}

export default function App() {
  const [docRoute, setDocRoute] = useState<{ active: boolean; section?: string }>(() => ({
    active: typeof window !== 'undefined' && window.location.pathname.startsWith('/docs'),
    section: getDocSectionFromPath(),
  }));
  const [standaloneWizardOpen, setStandaloneWizardOpen] = useState(false);

  useEffect(() => {
    const handlePop = () => {
      setDocRoute({
        active: window.location.pathname.startsWith('/docs'),
        section: getDocSectionFromPath(),
      });
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);

  const closeDocs = () => {
    window.history.pushState({}, '', '/');
    setDocRoute({ active: false, section: undefined });
  };

  const handleDocWizard = () => {
    closeDocs();
    setStandaloneWizardOpen(true);
  };

  const handleCloseStandaloneWizard = () => {
    setStandaloneWizardOpen(false);
  };

  if (docRoute.active) {
    return (
      <>
        <Docs initialSection={docRoute.section as any} onBack={closeDocs} onStartSetupWizard={handleDocWizard} />
        <SetupWizard open={standaloneWizardOpen} onClose={handleCloseStandaloneWizard} />
      </>
    );
  }

  if (window.location.pathname === '/privacy') return <PrivacyPage />;

  return (
    <AuthProvider>
      <AuthenticatedApp />
    </AuthProvider>
  );
}
