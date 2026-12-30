import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { PortfolioProvider, usePortfolio } from './store/PortfolioContext';
import { AuthProvider, useAuth } from './store/AuthContext';
import { Asset, saveSetting } from './store/db';
import { Overview } from './components/overview/Overview';
import { Holdings } from './components/holdings/Holdings';
import type { HoldingsStart } from './components/holdings/Holdings';
import { BottomMenu } from './components/BottomMenu';
import { LINK } from './components/view/controls';
import type { DisplayCurrency } from './lib/portfolioMetrics';
import { cn } from './lib/utils';
import { AddAssetModal } from './components/AddAssetModal';
import { Settings, type SettingsSection } from './components/Settings';
import { ImportProgressOverlay } from './components/ImportProgressOverlay';
import { Button } from './components/ui/button';
import { Select } from './components/ui/select';
import { RefreshCw, Moon, Sun, Settings as SettingsIcon, Wallet, LogOut, BookOpen, Rocket, Plus, ChevronDown } from 'lucide-react';
import { SplitwiseProvider, useSplitwise } from './store/SplitwiseContext';
import { ConnectedAccountsProvider, useConnectedAccounts } from './store/ConnectedAccountsContext';
import { parseInitialViewFromQuery } from './lib/appNavigation';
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

const Dashboard = React.lazy(() => import('./components/Dashboard').then((page) => ({ default: page.Dashboard })));
const SourcesPage = React.lazy(() => import('./components/sources/SourcesPage').then((page) => ({ default: page.SourcesPage })));

type AppView = 'dashboard' | 'charts' | 'accounts' | 'assets' | 'sources' | 'settings' | 'docs' | 'setup';

export function MainApp() {
  const { user, logout } = useAuth();
  const { assets, primaryCurrency, refreshPrices, isRefreshing, portfolios, activePortfolioId, setActivePortfolioId, isTestPortfolio, closeTestPortfolio, removeTestPortfolio } = usePortfolio();
  const { upstox } = useConnectedAccounts();
  const { status: splitwiseStatus } = useSplitwise();
  const { isSampleMode, disableSampleMode } = useSampleMode();
  const initialView = parseInitialViewFromQuery();
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<Asset | undefined>(undefined);
  const [currentView, setCurrentView] = useState<AppView>(initialView.view);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | undefined>(initialView.settingsSection);
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [aiKeyConfigured, setAiKeyConfigured] = useState(false);
  const [isSetupWizardOpen, setIsSetupWizardOpen] = useState(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  /** Pressing Sources again leaves an open step and returns to the list. */
  const [sourcesVisit, setSourcesVisit] = useState(0);
  /** Overview and Holdings show the same currency. Until somebody picks one, it is the household's. */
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

  const toggleDarkMode = () => {
    setIsDarkMode((current) => {
      const next = !current;
      document.documentElement.classList.toggle('dark', next);
      window.localStorage.setItem('nexus-theme', next ? 'dark' : 'light');
      return next;
    });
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

  const navigateToSettings = useCallback((section: string) => {
    setSettingsSection(section as SettingsSection);
    const url = new URL(window.location.href);
    url.searchParams.set('section', section);
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    navigateToView('settings');
  }, [navigateToView]);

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

  const openSources = () => { setSourcesVisit((visit) => visit + 1); navigateToView('sources'); };
  const openHoldings = (start?: HoldingsStart) => { setHoldingsVisit(({ count }) => ({ count: count + 1, start })); navigateToView('assets'); window.scrollTo(0, 0); };
  const addHolding = () => { if (isSampleMode) disableSampleMode(); setIsAddModalOpen(true); };

  const handleEditAsset = useCallback((asset: Asset) => {
    setEditingAsset(asset);
    setIsAddModalOpen(true);
  }, []);

  return (
    <div className="min-h-screen bg-page font-sans text-base text-ink tabular-nums">
      <header className="sticky top-0 z-20 border-b border-line bg-card">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center gap-2 px-4 sm:gap-4 sm:px-6">
          <div className="flex min-w-0 cursor-pointer items-center gap-3" onClick={() => navigateToView('dashboard')}>
            <div className="w-9 h-9 shrink-0 bg-action rounded-lg flex items-center justify-center">
              <Wallet className="text-white h-5 w-5" />
            </div>
            <span className="whitespace-nowrap text-lg font-semibold tracking-tight">Nexus</span>
          </div>

          <nav aria-label="Primary" className="ml-2 hidden items-center gap-1 md:flex">
            {([['dashboard', 'Overview', () => navigateToView('dashboard')], ['assets', 'Holdings', () => openHoldings()], ['sources', 'Sources', openSources]] as const).map(([view, label, onPress]) => (
              <button key={view} type="button" onClick={onPress} aria-current={currentView === view ? 'page' : undefined} className={cn('min-h-11 rounded-lg px-4 font-medium', currentView === view ? 'bg-soft text-link' : 'text-mute hover:text-ink')}>{label}</button>
            ))}
          </nav>

          <div className="ml-auto flex items-center justify-end gap-2">
            {portfolios.length > 1 && (
              <div className="hidden w-[150px] shrink-0 lg:block xl:w-[220px]">
                <Select
                  value={activePortfolioId || ''}
                  onChange={(event) => setActivePortfolioId(event.target.value)}
                  className="h-11 rounded-lg border-line bg-card text-[15px] dark:border-line dark:bg-card"
                  aria-label="Active portfolio"
                >
                  {portfolios.map((portfolio) => (
                    <option key={portfolio.id} value={portfolio.id}>
                      {portfolio.name}{portfolio.isPersonal || !portfolio.ownerEmail ? '' : ` • ${portfolio.ownerEmail}`}
                    </option>
                  ))}
                </Select>
              </div>
            )}

            <Button onClick={addHolding} className="hidden h-11 whitespace-nowrap rounded-lg bg-action px-4 text-base text-white hover:bg-action-strong md:inline-flex dark:bg-action dark:text-white dark:hover:bg-action-strong">
              <Plus className="mr-1.5 h-4 w-4" />Add holding
            </Button>

            <Button variant="outline" size="icon" onClick={refreshPrices} disabled={isRefreshing} className="h-11 w-11 shrink-0 rounded-lg border-line bg-card dark:border-line dark:bg-card" title="Refresh prices" aria-label="Refresh prices">
              <RefreshCw className={`h-4 w-4 text-mute ${isRefreshing ? 'animate-spin' : ''}`} />
            </Button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setIsUserMenuOpen((open) => !open)}
                className="flex h-11 max-w-[210px] items-center gap-2 rounded-lg border border-line bg-card px-3 text-[15px] hover:bg-page"
                aria-label="Open account menu"
                aria-expanded={isUserMenuOpen}
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-900 text-[10px] font-semibold text-white dark:bg-slate-100 dark:text-slate-900">{(user?.displayName || user?.email || 'U').charAt(0).toUpperCase()}</span>
                <span className="hidden truncate xl:block">{user?.displayName || user?.email}</span>
                <ChevronDown className="hidden h-4 w-4 text-slate-400 sm:block" />
              </button>
              {isUserMenuOpen && (
                <div className="absolute right-0 top-12 z-30 w-60 rounded-xl border border-line bg-card p-1 shadow-lg">
                  <button type="button" data-nav-settings onClick={() => { navigateToSettings('household'); setIsUserMenuOpen(false); }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-page"><SettingsIcon className="h-4 w-4" />Settings</button>
                  {setupTabVisible && <button type="button" onClick={() => { navigateToView('setup'); setIsUserMenuOpen(false); }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-page"><Rocket className="h-4 w-4" />Setup checklist</button>}
                  <button type="button" onClick={() => { navigateToDocs(); setIsUserMenuOpen(false); }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-page"><BookOpen className="h-4 w-4" />Help</button>
                  <button type="button" onClick={() => { toggleDarkMode(); setIsUserMenuOpen(false); }} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-page">{isDarkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}{isDarkMode ? 'Light appearance' : 'Dark appearance'}</button>
                  <div className="my-1 border-t border-line" />
                  <button type="button" onClick={() => void logout()} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-page"><LogOut className="h-4 w-4" />Sign out</button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {isTestPortfolio && (
        <div role="status" className="border-b border-amber-300 bg-amber-50 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
          <div className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-x-4 px-4 py-1 sm:px-6">
            <p className="py-2"><strong>Test portfolio.</strong> A copy on this device, not part of your real totals.</p>
            <button type="button" className="min-h-11 font-medium underline" onClick={closeTestPortfolio}>Back to my portfolio</button>
            <button type="button" className="min-h-11 font-medium underline" onClick={() => void removeTestPortfolio()}>Remove it</button>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-[1280px] px-4 pb-28 pt-4 sm:px-6 md:py-6">
        {currentView === 'dashboard' && (
          <Overview
            currency={currency} onCurrency={setPickedCurrency} onEditAsset={handleEditAsset} onOpenSources={openSources} onOpenHoldings={openHoldings}
            onOpenCharts={() => { navigateToView('charts'); window.scrollTo(0, 0); }} onManageLimits={() => navigateToSettings('accounts-limits')}
          />
        )}
        {currentView === 'charts' && (
          <React.Suspense fallback={<p role="status" className="text-mute">Loading…</p>}>
            <button type="button" className={LINK} onClick={() => navigateToView('dashboard')}>Back to Overview</button>
            <Dashboard />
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
        {currentView === 'assets' && <Holdings key={holdingsVisit.count} start={holdingsVisit.start} currency={currency} onCurrency={setPickedCurrency} onEditAsset={handleEditAsset} onOpenSources={openSources} />}
        {currentView === 'sources' && (
          <React.Suspense fallback={<p role="status" className="text-slate-500 dark:text-slate-400">Loading…</p>}>
            <SourcesPage key={sourcesVisit} onAddAsset={() => setIsAddModalOpen(true)} onOpenHoldings={() => openHoldings()} />
          </React.Suspense>
        )}
        {currentView === 'accounts' && <Settings initialSection="accounts-limits" onStartSetupWizard={handleStartSetupWizard} />}
        {currentView === 'settings' && <Settings initialSection={settingsSection} onStartSetupWizard={handleStartSetupWizard} />}
        {currentView === 'docs' && <Docs onBack={() => navigateToView('dashboard')} onStartSetupWizard={handleStartSetupWizard} />}
      </main>

      <BottomMenu
        view={currentView} onOverview={() => navigateToView('dashboard')} onHoldings={() => openHoldings()} onAdd={addHolding} onSources={openSources}
        onSettings={() => navigateToSettings('household')}
      />

      <AddAssetModal
        open={isAddModalOpen}
        onOpenChange={(open) => {
          setIsAddModalOpen(open);
          if (!open) setEditingAsset(undefined);
        }}
        assetToEdit={editingAsset}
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
          <Button onClick={() => void signInWithGoogle()} className="bg-[#00875A] hover:bg-emerald-700 text-white">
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
          workspaceName: '',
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
