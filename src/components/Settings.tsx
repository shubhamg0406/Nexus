import React, { useRef } from 'react';
import Papa from 'papaparse';
import { usePortfolio } from '../store/PortfolioContext';
import { Button } from './ui/button';
import { HouseholdPendingNote } from './HouseholdPendingNote';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from './ui/card';
import { Cloud, Download, Edit3, Upload, Trash2, Users, PieChart, TrendingUp, Plus, RefreshCw, UserPlus, Shield, UserX, Link2, Unlink2, ScanLine, Camera, Globe2, RotateCw, FileJson, FlaskConical, Wand2, AlertTriangle } from 'lucide-react';
import {
  buildExportPayload,
  computeImportResult,
  downloadExportFile,
  getImportPreview,
  validateImportPayload,
  type ImportMode,
  type ImportPreview,
  type NexusExportData,
} from '../lib/dataPortability';
import { PriceSheetCard } from './PriceSheetCard';
import { GoogleDriveSync } from './GoogleDriveSync';
import { useSampleMode } from '../lib/samplePortfolio';
import { SyncHistoryPanel } from './SyncHistoryPanel';
import { Asset, AssetClassDef, getAllAssetClasses, getAllAssets, getSetting } from '../store/db';
import { Dialog, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';
import { DEFAULT_PRICE_PROVIDER_SETTINGS, PriceProvider, PriceProviderSettings, fetchHistoricalExchangeRate } from '../lib/api';
import { AddAssetClassModal } from './AddAssetClassModal';
import { ScreenshotImportModal } from './ScreenshotImportModal';
import { AiSettingsCard } from './AiSettingsCard';
import { ProviderCredentialsSection } from './ProviderCredentialsSection';
import { AssetClassLogo } from '../lib/assetClassBranding';
import { SYSTEM_ASSET_CLASSES } from '../lib/systemAssetClasses';
import { Input } from './ui/input';
import { Select } from './ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { DEFAULT_BROKER_CONNECTIONS, DEFAULT_USER_PROVIDER_OVERRIDES, DEFAULT_WORKSPACE_PREFERENCES, type BrokerConnectionConfig, type UserBrokerConnections, type UserProviderOverrides, type WorkspacePreferences } from '../store/userPreferences';
import { useSplitwise } from '../store/SplitwiseContext';
import { useConnectedAccounts } from '../store/ConnectedAccountsContext';
import { ConnectedHoldingOverrideModal } from './ConnectedHoldingOverrideModal';
import type { ConnectedHolding } from '../lib/connectedAccountsApi';
import type { CurrencyAmount } from '../lib/splitwiseTypes';
import { useAuth } from '../store/AuthContext';
import { SetupHealthCard } from './SetupHealthCard';
import { ProviderCapabilityMatrix } from './ProviderCapabilityMatrix';
import { getWorkspaceOwnership, resetWorkspaceOwnership, type WorkspaceMode } from '../store/workspaceOwnership';
import { deleteAccount as deleteAccountApi, DeleteAccountError } from '../lib/accountApi';
import { signOut } from 'firebase/auth';
import { auth as hostedAuth } from '../lib/firebase';
import { SetupHistoryPanel } from './SetupHistoryPanel';
import { recordEvent, getSetupHistory, clearSetupHistory, type SetupEvent } from '../store/setupHistory';
import { AccountsRoom } from './AccountsRoom';

export type SettingsSection = 'household' | 'accounts-limits' | 'preferences' | 'manage-members' | 'price-providers' | 'asset-classes-overview' | 'price-updates' | 'data-management' | 'cloud-sync' | 'integrations' | 'workspace';
type SettingsTab = 'household' | 'accounts' | 'preferences' | 'connections' | 'data' | 'advanced';

function getTabForSection(section?: SettingsSection): SettingsTab {
  switch (section) {
    case 'manage-members':
    case 'household':
      return 'household';
    case 'accounts-limits':
      return 'accounts';
    case 'preferences':
      return 'preferences';
    case 'price-providers':
    case 'price-updates':
      return 'advanced';
    case 'asset-classes-overview':
      return 'advanced';
    case 'data-management':
    case 'cloud-sync':
      return 'data';
    case 'workspace':
      return 'household';
    case 'integrations':
      return 'connections';
    default:
      return 'household';
  }
}

export function Settings({ initialSection, onStartSetupWizard }: { initialSection?: SettingsSection; onStartSetupWizard?: () => void } = {}) {
  const showDeveloperMigrationTools =
    typeof window !== 'undefined' &&
    (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
  const {
    importAssets,
    importAssetClasses,
    replaceCloudPortfolio,
    removeAssetClass,
    clearAllAssets,
    clearAllAssetClasses,
    assets,
    assetClasses,
    refreshPrices,
    isRefreshing,
    rates,
    baseCurrency,
    primaryCurrency,
    secondaryCurrency,
    setPortfolioCurrencies,
    sharedPriceProviderSettings,
    priceProviderSettings,
    updatePriceProviderSettings,
    userProviderOverrides,
    updateUserProviderOverrides,
    userBrokerConnections,
    updateUserBrokerConnections,
    members,
    inviteMember,
    removeMember,
    currentUserRole,
    householdFinance,
    sharedIntegrationMembers,
    refreshSharedIntegrations,
    disconnectMemberIntegration,
    refreshMemberIntegration,
    setImportProgress,
    workspacePreferences,
    updateWorkspacePreferences,
  } = usePortfolio();
  const { user } = useAuth();
  const {
    status: splitwiseStatus,
    summary: splitwiseSummary,
    loading: splitwiseLoading,
    error: splitwiseError,
    refresh: refreshSplitwise,
    connect: connectSplitwise,
    disconnect: disconnectSplitwise,
  } = useSplitwise();
  const {
    upstox,
    upstoxHoldings,
    loading: connectedAccountsLoading,
    error: connectedAccountsError,
    connectUpstox,
    refreshUpstox,
    disconnectUpstox,
    saveUpstoxOverride,
  } = useConnectedAccounts();
  const { isSampleMode, sampleData, disableSampleMode } = useSampleMode();
  const displayAssets = isSampleMode ? sampleData.assets : assets;
  const displayAssetClasses = isSampleMode ? sampleData.assetClasses : assetClasses;
  const displayMembers = isSampleMode ? sampleData.members : members;

  const indiaFileRef = useRef<HTMLInputElement>(null);
  const canadaFileRef = useRef<HTMLInputElement>(null);
  const classesFileRef = useRef<HTMLInputElement>(null);
  const importJsonFileRef = useRef<HTMLInputElement>(null);

  // Data portability state
  const [importPreview, setImportPreview] = React.useState<ImportPreview | null>(null);
  const [importMode, setImportMode] = React.useState<ImportMode>('merge');
  const [importPayloadData, setImportPayloadData] = React.useState<NexusExportData | null>(null);

  const [confirmDialog, setConfirmDialog] = React.useState<{ open: boolean, title: string, description: string, onConfirm: () => void }>({ open: false, title: '', description: '', onConfirm: () => {} });
  const [alertDialog, setAlertDialog] = React.useState<{ open: boolean, title: string, description: string }>({ open: false, title: '', description: '' });
  const [isAssetClassModalOpen, setIsAssetClassModalOpen] = React.useState(false);
  const [isScreenshotModalOpen, setIsScreenshotModalOpen] = React.useState(false);
  const [classToEdit, setClassToEdit] = React.useState<AssetClassDef | null>(null);
  const [overrideModal, setOverrideModal] = React.useState<{ open: boolean; holdingId: string | null; holdingName: string; currentLabel?: string; currentOwner?: string; currentAssetClass?: string; currentNotes?: string }>({ open: false, holdingId: null, holdingName: '' });
  const [sharedProviderForm, setSharedProviderForm] = React.useState<PriceProviderSettings>(DEFAULT_PRICE_PROVIDER_SETTINGS);
  const [overrideForm, setOverrideForm] = React.useState<UserProviderOverrides>(DEFAULT_USER_PROVIDER_OVERRIDES);
  const [brokerForm, setBrokerForm] = React.useState<UserBrokerConnections>(DEFAULT_BROKER_CONNECTIONS);
  const [workspaceForm, setWorkspaceForm] = React.useState<WorkspacePreferences>(DEFAULT_WORKSPACE_PREFERENCES);
  const [inviteEmail, setInviteEmail] = React.useState('');
  const [inviteRole, setInviteRole] = React.useState<'owner' | 'partner'>('partner');
  const [migrationPreview, setMigrationPreview] = React.useState<{
    loading: boolean;
    localAssets: Asset[];
    localClasses: AssetClassDef[];
    localBaseCurrency: 'CAD' | 'INR' | 'USD' | 'ORIGINAL' | null;
    localPrimaryCurrency: 'CAD' | 'INR' | 'USD' | null;
    localSecondaryCurrency: 'CAD' | 'INR' | 'USD' | null;
    localPriceProviderSettings: PriceProviderSettings | null;
  }>({
    loading: true,
    localAssets: [],
    localClasses: [],
    localBaseCurrency: null,
    localPrimaryCurrency: null,
    localSecondaryCurrency: null,
    localPriceProviderSettings: null,
  });
  const [replaceConfirmText, setReplaceConfirmText] = React.useState('');
  const [isReplacingCloud, setIsReplacingCloud] = React.useState(false);
  const [migrationSource, setMigrationSource] = React.useState<'screen' | 'local'>('screen');
  const [activeTab, setActiveTab] = React.useState<SettingsTab>(() => getTabForSection(initialSection));
  const [personalPricingMode, setPersonalPricingMode] = React.useState<'system' | 'override'>('system');
  const [brokerPricingMode, setBrokerPricingMode] = React.useState<'system' | 'override'>('system');
  const [showAdvancedProviderRouting, setShowAdvancedProviderRouting] = React.useState(false);
  const [currencyForm, setCurrencyForm] = React.useState<{ primary: 'CAD' | 'INR' | 'USD'; secondary: 'CAD' | 'INR' | 'USD' }>({
    primary: primaryCurrency,
    secondary: secondaryCurrency,
  });
  const lastIntegrationAutoRefreshRef = React.useRef<number>(0);
  const [teamIntegrationBusyKey, setTeamIntegrationBusyKey] = React.useState<string | null>(null);
  const [selectedIntegrationMemberKey, setSelectedIntegrationMemberKey] = React.useState<string>('mine');
  const [workspaceMode, setWorkspaceMode] = React.useState<WorkspaceMode | null>(null);
  const [workspaceResetBusy, setWorkspaceResetBusy] = React.useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = React.useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = React.useState('');
  const [isDeletingAccount, setIsDeletingAccount] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [setupEvents, setSetupEvents] = React.useState<SetupEvent[]>(() => getSetupHistory());
  const refreshSetupHistory = React.useCallback(() => {
    setSetupEvents(getSetupHistory());
  }, []);
  const canEditCurrencies = currentUserRole === 'owner';

  const formatCurrencyAmount = React.useCallback((entry: CurrencyAmount) => {
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: entry.currency,
        maximumFractionDigits: 2,
      }).format(entry.amount);
    } catch {
      return `${entry.amount.toFixed(2)} ${entry.currency}`;
    }
  }, []);
  const formatMoney = React.useCallback((amount: number, currency: string) => {
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency,
        maximumFractionDigits: 2,
      }).format(amount);
    } catch {
      return `${amount.toFixed(2)} ${currency}`;
    }
  }, []);

  const isNonZeroAmount = React.useCallback((value: number) => Math.abs(value) > 0.000001, []);
  const splitwiseNetBalances = React.useMemo(
    () => (splitwiseSummary?.balances.net || []).filter((entry) => Number.isFinite(entry.amount) && isNonZeroAmount(entry.amount)),
    [isNonZeroAmount, splitwiseSummary],
  );
  const splitwiseOwesBalances = React.useMemo(
    () => (splitwiseSummary?.balances.owes || []).filter((entry) => Number.isFinite(entry.amount) && isNonZeroAmount(entry.amount)),
    [isNonZeroAmount, splitwiseSummary],
  );
  const splitwiseOwedBalances = React.useMemo(
    () => (splitwiseSummary?.balances.owed || []).filter((entry) => Number.isFinite(entry.amount) && isNonZeroAmount(entry.amount)),
    [isNonZeroAmount, splitwiseSummary],
  );
  const splitwiseGroupsWithBalances = React.useMemo(
    () => (splitwiseSummary?.groups || [])
      .map((group) => ({
        ...group,
        balances: group.balances.filter((entry) => Number.isFinite(entry.amount) && isNonZeroAmount(entry.amount)),
      }))
      .filter((group) => group.balances.length > 0),
    [isNonZeroAmount, splitwiseSummary],
  );
  const splitwiseRecentExpenses = React.useMemo(
    () => (splitwiseSummary?.recentExpenses || []).filter((expense) => {
      const cost = Number(expense.cost);
      return Number.isFinite(cost) && isNonZeroAmount(cost);
    }),
    [isNonZeroAmount, splitwiseSummary],
  );

  const splitwiseConvertedNet = React.useMemo(() => {
    if (!splitwiseSummary) {
      return { value: 0, missingCurrencies: [] as string[] };
    }
    const missingCurrencies: string[] = [];
    const value = splitwiseNetBalances.reduce((sum, entry) => {
      const from = String(entry.currency || '').toUpperCase();
      if (!from || !Number.isFinite(entry.amount)) return sum;
      if (from === primaryCurrency) return sum + entry.amount;
      if (!rates) {
        missingCurrencies.push(from);
        return sum;
      }
      const fromRate = from === 'USD' ? 1 : rates[from];
      const toRate = primaryCurrency === 'USD' ? 1 : rates[primaryCurrency];
      if (!fromRate || !toRate) {
        missingCurrencies.push(from);
        return sum;
      }
      return sum + (entry.amount / fromRate) * toRate;
    }, 0);
    return { value, missingCurrencies: Array.from(new Set(missingCurrencies)) };
  }, [primaryCurrency, rates, splitwiseNetBalances, splitwiseSummary]);

  const formatTimestamp = React.useCallback((value?: number) => {
    if (!value) return 'Never';
    return new Date(value).toLocaleString();
  }, []);

  React.useEffect(() => {
    setSharedProviderForm(sharedPriceProviderSettings);
  }, [sharedPriceProviderSettings]);

  React.useEffect(() => {
    setOverrideForm(userProviderOverrides);
  }, [userProviderOverrides]);

  React.useEffect(() => {
    setBrokerForm(userBrokerConnections);
  }, [userBrokerConnections]);

  React.useEffect(() => {
    setWorkspaceForm(workspacePreferences ?? DEFAULT_WORKSPACE_PREFERENCES);
  }, [workspacePreferences]);

  React.useEffect(() => {
    setPersonalPricingMode(userProviderOverrides.enabled ? 'override' : 'system');
  }, [userProviderOverrides.enabled]);

  React.useEffect(() => {
    setBrokerPricingMode((userBrokerConnections.upstox.enabled || userBrokerConnections.groww.enabled) ? 'override' : 'system');
  }, [userBrokerConnections]);

  React.useEffect(() => {
    setCurrencyForm({
      primary: primaryCurrency,
      secondary: secondaryCurrency,
    });
  }, [primaryCurrency, secondaryCurrency]);

  React.useEffect(() => {
    void loadMigrationPreview();
  }, []);

  React.useEffect(() => {
    if (!initialSection) return;
    setActiveTab(getTabForSection(initialSection));
  }, [initialSection]);

  React.useEffect(() => {
    refreshSetupHistory();
  }, [refreshSetupHistory]);

  React.useEffect(() => {
    const ownership = getWorkspaceOwnership(user?.uid);
    setWorkspaceMode(ownership?.mode || null);
  }, [user?.uid]);

  const handleResetWorkspace = () => {
    setConfirmDialog({
      open: true,
      title: 'Reset Workspace Ownership',
      description: 'This will clear your workspace ownership choice. On your next visit, you will be asked to choose between Nexus Hosted and self-owned Firebase again. Your existing portfolio data is not affected — this only controls how Nexus connects to Firebase.',
      onConfirm: () => {
        setWorkspaceResetBusy(true);
        resetWorkspaceOwnership(user?.uid);
        setWorkspaceMode(null);
        setWorkspaceResetBusy(false);
        setConfirmDialog(prev => ({ ...prev, open: false }));
        setAlertDialog({ open: true, title: 'Workspace Reset', description: 'Your workspace ownership preference has been cleared. You will be asked to choose again on your next visit.' });
      },
    });
  };

  const handleDeleteAccount = async () => {
    setIsDeletingAccount(true);
    setDeleteError(null);
    try {
      const { authDeleted } = await deleteAccountApi();

      clearSetupHistory();
      const uid = user?.uid;
      if (uid) {
        resetWorkspaceOwnership(uid);
        const keysToRemove = [
          `nexus-active-portfolio:${uid}`,
          `nexus_assets_cache_${uid}`,
        ];
        for (const key of keysToRemove) {
          try { window.localStorage.removeItem(key); } catch { }
        }
      }
      try { window.localStorage.removeItem('nexus-checklist-state'); } catch { }

      setDeleteDialogOpen(false);
      setDeleteConfirmText('');
      setIsDeletingAccount(false);

      const currentUser = hostedAuth.currentUser;
      if (currentUser) {
        if (!authDeleted) {
          try {
            await currentUser.delete();
          } catch (err) {
            const fbErr = err as { code?: string };
            if (fbErr.code === 'auth/requires-recent-login') {
              setAlertDialog({
                open: true,
                title: 'Sign in again required',
                description: 'For security, please sign out and sign in again, then retry account deletion. Your server data has already been removed.',
              });
              await signOut(hostedAuth);
              return;
            }
          }
        }
        await signOut(hostedAuth);
      }
    } catch (err) {
      setIsDeletingAccount(false);
      if (err instanceof DeleteAccountError) {
        setDeleteError(err.message);
      } else {
        setDeleteError(err instanceof Error ? err.message : 'Account deletion failed. Please try again.');
      }
    }
  };

  React.useEffect(() => {
    if (activeTab !== 'connections') return;
    const justRanRecently = Date.now() - lastIntegrationAutoRefreshRef.current < 10 * 1000;
    if (justRanRecently) return;

    lastIntegrationAutoRefreshRef.current = Date.now();
    void refreshSharedIntegrations();
    if (upstox?.status === 'connected') {
      void refreshUpstox();
    }
  }, [activeTab, refreshSharedIntegrations, refreshUpstox, upstox]);

  const handleDisconnectTeamIntegration = React.useCallback(async (
    provider: 'upstox' | 'splitwise',
    targetUid: string,
  ) => {
    const key = `${provider}:${targetUid}`;
    setTeamIntegrationBusyKey(key);
    try {
      await disconnectMemberIntegration(provider, targetUid);
      await refreshSharedIntegrations();
    } catch (error) {
      setAlertDialog({
        open: true,
        title: 'Disconnect failed',
        description: error instanceof Error ? error.message : 'Could not disconnect integration for this member.',
      });
    } finally {
      setTeamIntegrationBusyKey(null);
    }
  }, [disconnectMemberIntegration, refreshSharedIntegrations]);

  const handleRefreshTeamIntegration = React.useCallback(async (
    provider: 'upstox' | 'splitwise',
    targetUid: string,
  ) => {
    const key = `refresh:${provider}:${targetUid}`;
    setTeamIntegrationBusyKey(key);
    try {
      await refreshMemberIntegration(provider, targetUid);
      await refreshSharedIntegrations();
    } catch (error) {
      setAlertDialog({
        open: true,
        title: 'Refresh failed',
        description: error instanceof Error ? error.message : 'Could not refresh integration for this member.',
      });
    } finally {
      setTeamIntegrationBusyKey(null);
    }
  }, [refreshMemberIntegration, refreshSharedIntegrations]);

  const integrationMembersView = React.useMemo(() => {
    const byUid = new Map(sharedIntegrationMembers.map((entry) => [entry.member.uid, entry]));
    return members.map((member, index) => {
      const memberEmail = (member.email || '').trim().toLowerCase();
      const memberUid = member.uid || '';
      const sharedEntry = memberUid ? byUid.get(memberUid) : undefined;
      const key = memberUid ? `uid:${memberUid}` : `email:${memberEmail || index}`;
      const label = memberEmail || `Member ${index + 1}`;
      return {
        key,
        email: memberEmail,
        uid: memberUid || null,
        role: member.role,
        label,
        sharedEntry: sharedEntry || null,
      };
    });
  }, [members, sharedIntegrationMembers]);

  React.useEffect(() => {
    if (integrationMembersView.length === 0) {
      setSelectedIntegrationMemberKey('mine');
      return;
    }
    if (!integrationMembersView.some((member) => member.key === selectedIntegrationMemberKey)) {
      const mine = integrationMembersView.find((member) => member.uid === user?.uid);
      setSelectedIntegrationMemberKey(mine?.key || integrationMembersView[0].key);
    }
  }, [integrationMembersView, selectedIntegrationMemberKey, user?.uid]);

  const selectedIntegrationMember = React.useMemo(
    () => integrationMembersView.find((member) => member.key === selectedIntegrationMemberKey) || integrationMembersView[0] || null,
    [integrationMembersView, selectedIntegrationMemberKey],
  );
  const selectedSharedIntegration = selectedIntegrationMember?.sharedEntry || null;
  const selectedMemberIsSelf = selectedIntegrationMember?.uid === user?.uid;
  const selectedMemberCanBeManagedByOwner = Boolean(selectedIntegrationMember?.uid && !selectedMemberIsSelf && currentUserRole === 'owner');

  const downloadIndiaTemplate = () => {
    const csv = "Purchase Date,Owner,Holding Name,Ticker,Type,Holding Platform,Comments,Qty,Average Purchase Price,Purchase Value,Current Price,Current Value";
    downloadCSV(csv, "india_holdings_template.csv");
  };

  const downloadIndiaSampleTemplate = () => {
    const rows = buildSampleHoldingsRows('India', assets);
    const csv = Papa.unparse(rows, {
      columns: ['Purchase Date', 'Owner', 'Holding Name', 'Ticker', 'Type', 'Holding Platform', 'Comments', 'Qty', 'Average Purchase Price', 'Purchase Value', 'Current Price', 'Current Value'],
    });
    downloadCSV(csv, "india_holdings_template_sample_data.csv");
  };

  const downloadCanadaTemplate = () => {
    const csv = "Purchase Date,Owner,Holding Name,Ticker,Type,Holding Platform,Comments,Qty,Avg Purchase Price,Purchase Value,Current Price,Current Value,US or CAD";
    downloadCSV(csv, "canada_holdings_template.csv");
  };

  const downloadCanadaSampleTemplate = () => {
    const rows = buildSampleHoldingsRows('Canada', assets);
    const csv = Papa.unparse(rows, {
      columns: ['Purchase Date', 'Owner', 'Holding Name', 'Ticker', 'Type', 'Holding Platform', 'Comments', 'Qty', 'Avg Purchase Price', 'Purchase Value', 'Current Price', 'Current Value', 'US or CAD'],
    });
    downloadCSV(csv, "canada_holdings_template_sample_data.csv");
  };

  const downloadClassesTemplate = () => {
    const knownClasses = new Map<string, { country: string; name: string; imageUrl: string }>();

    [...SYSTEM_ASSET_CLASSES, ...assetClasses].forEach((assetClass) => {
      const key = `${assetClass.country}::${assetClass.name}`.toLowerCase();
      if (!knownClasses.has(key)) {
        knownClasses.set(key, {
          country: assetClass.country,
          name: assetClass.name,
          imageUrl: assetClass.imageUrl || '',
        });
      }
    });

    assets.forEach((asset) => {
      const key = `${asset.country}::${asset.assetClass}`.toLowerCase();
      if (!knownClasses.has(key)) {
        knownClasses.set(key, {
          country: asset.country,
          name: asset.assetClass,
          imageUrl: '',
        });
      }
    });

    const rows = Array.from(knownClasses.values())
      .sort((left, right) =>
        left.country.localeCompare(right.country) || left.name.localeCompare(right.name),
      )
      .map((assetClass) => ({
        'Country': assetClass.country,
        'Asset Class Name': assetClass.name,
        'Image URL': assetClass.imageUrl,
      }));

    const csv = Papa.unparse(rows, {
      columns: ['Country', 'Asset Class Name', 'Image URL'],
    });
    downloadCSV(csv, "asset_classes_template.csv");
  };

  const exportHoldings = (targetCountry: 'India' | 'Canada') => {
    const countryAssets = assets.filter((asset) => asset.country === targetCountry);
    if (countryAssets.length === 0) {
      setAlertDialog({
        open: true,
        title: 'Nothing To Export',
        description: `There are no ${targetCountry} holdings available to export right now.`,
      });
      return;
    }

    const rows = countryAssets.map((asset) => {
      const quantity = Number.isFinite(asset.quantity) ? asset.quantity : 0;
      const averagePurchasePrice = quantity > 0 ? asset.costBasis / quantity : 0;
      const currentPrice = typeof asset.currentPrice === 'number' && Number.isFinite(asset.currentPrice) ? asset.currentPrice : 0;
      const currentValue = currentPrice > 0 && quantity > 0 ? currentPrice * quantity : 0;

      if (targetCountry === 'India') {
        return {
          'Purchase Date': asset.purchaseDate || '',
          'Owner': asset.owner || '',
          'Holding Name': asset.name || '',
          'Ticker': asset.ticker || '',
          'Type': asset.assetClass || '',
          'Holding Platform': asset.holdingPlatform || '',
          'Comments': asset.comments || '',
          'Qty': quantity || '',
          'Average Purchase Price': averagePurchasePrice || '',
          'Purchase Value': asset.costBasis || '',
          'Current Price': currentPrice || '',
          'Current Value': currentValue || '',
        };
      }

      return {
        'Purchase Date': asset.purchaseDate || '',
        'Owner': asset.owner || '',
        'Holding Name': asset.name || '',
        'Ticker': asset.ticker || '',
        'Type': asset.assetClass || '',
        'Holding Platform': asset.holdingPlatform || '',
        'Comments': asset.comments || '',
        'Qty': quantity || '',
        'Avg Purchase Price': averagePurchasePrice || '',
        'Purchase Value': asset.costBasis || '',
        'Current Price': currentPrice || '',
        'Current Value': currentValue || '',
        'US or CAD': asset.originalCurrency === 'USD' ? 'USD' : 'CAD',
      };
    });

    const csv = Papa.unparse(rows, { columns: Object.keys(rows[0]) });
    downloadCSV(
      csv,
      targetCountry === 'India' ? 'india_holdings_export.csv' : 'canada_holdings_export.csv',
    );
    recordEvent('csv_export_run', `Exported ${countryAssets.length} ${targetCountry} holdings as CSV`, 'success');
    refreshSetupHistory();
  };

  const downloadCSV = (csv: string, filename: string) => {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", filename);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const buildSampleHoldingsRows = (targetCountry: 'India' | 'Canada', sourceAssets: Asset[]) => {
    const countryAssets = sourceAssets.filter((asset) => asset.country === targetCountry);
    const seedAssets = countryAssets.length > 0
      ? countryAssets.slice(0, Math.min(countryAssets.length, 8))
      : buildFallbackSampleAssets(targetCountry);

    return seedAssets.map((asset, index) => {
      const sample = buildSampleHoldingRow(asset, targetCountry, index);
      if (targetCountry === 'India') {
        return {
          'Purchase Date': sample.purchaseDate,
          'Owner': sample.owner,
          'Holding Name': sample.name,
          'Ticker': sample.ticker,
          'Type': sample.assetClass,
          'Holding Platform': sample.holdingPlatform,
          'Comments': sample.comments,
          'Qty': sample.quantity,
          'Average Purchase Price': sample.averagePurchasePrice,
          'Purchase Value': sample.purchaseValue,
          'Current Price': sample.currentPrice,
          'Current Value': sample.currentValue,
        };
      }

      return {
        'Purchase Date': sample.purchaseDate,
        'Owner': sample.owner,
        'Holding Name': sample.name,
        'Ticker': sample.ticker,
        'Type': sample.assetClass,
        'Holding Platform': sample.holdingPlatform,
        'Comments': sample.comments,
        'Qty': sample.quantity,
        'Avg Purchase Price': sample.averagePurchasePrice,
        'Purchase Value': sample.purchaseValue,
        'Current Price': sample.currentPrice,
        'Current Value': sample.currentValue,
        'US or CAD': sample.originalCurrency,
      };
    });
  };

  const buildFallbackSampleAssets = (targetCountry: 'India' | 'Canada'): Asset[] => {
    const fallbackClasses = [...SYSTEM_ASSET_CLASSES, ...assetClasses]
      .filter((assetClass) => assetClass.country === targetCountry)
      .slice(0, 6);

    return fallbackClasses.map((assetClass, index) => ({
      id: `sample-${targetCountry}-${index}`,
      name: `${assetClass.name} Sample ${index + 1}`,
      ticker: assetClass.name.toLowerCase().includes('stock')
        ? (targetCountry === 'India' ? `NSE:SAMPLE${index + 1}` : `NASDAQ:SAMPLE${index + 1}`)
        : '',
      quantity: 1,
      costBasis: 0,
      currency: targetCountry === 'India' ? 'INR' : 'CAD',
      owner: index % 2 === 0 ? 'Shubham Gupta' : 'Mayuri Garg',
      country: targetCountry,
      assetClass: assetClass.name,
      autoUpdate: false,
      holdingPlatform: targetCountry === 'India' ? 'Sample Platform' : 'Sample Brokerage',
      comments: '',
      originalCurrency: targetCountry === 'Canada' ? 'CAD' : undefined,
    }));
  };

  const buildSampleHoldingRow = (asset: Asset, targetCountry: 'India' | 'Canada', index: number) => {
    const isLiability = asset.assetClass.trim().toLowerCase() === 'credit card';
    const quantity = isLiability ? 1 : Number(((index + 2) * 7.5).toFixed(2));
    const averagePurchasePrice = Number((getSampleBasePrice(asset, targetCountry, index) * (isLiability ? 1 : 1)).toFixed(2));
    const currentPrice = Number((averagePurchasePrice * (1 + getSampleDrift(index, isLiability))).toFixed(2));
    const purchaseValue = Number((quantity * averagePurchasePrice).toFixed(2));
    const currentValue = Number((quantity * currentPrice).toFixed(2));

    return {
      purchaseDate: `2024-${String((index % 9) + 1).padStart(2, '0')}-15`,
      owner: asset.owner || (index % 2 === 0 ? 'Shubham Gupta' : 'Mayuri Garg'),
      name: asset.name || `${asset.assetClass} Sample ${index + 1}`,
      ticker: asset.ticker || '',
      assetClass: asset.assetClass || 'Other',
      holdingPlatform: asset.holdingPlatform || (targetCountry === 'India' ? 'Groww' : 'Wealthsimple'),
      comments: asset.comments ? 'Sample import row based on existing structure' : '',
      quantity,
      averagePurchasePrice,
      purchaseValue,
      currentPrice,
      currentValue,
      originalCurrency: targetCountry === 'Canada' ? (asset.originalCurrency === 'USD' ? 'USD' : 'CAD') : undefined,
    };
  };

  const getSampleBasePrice = (asset: Asset, targetCountry: 'India' | 'Canada', index: number) => {
    const canonical = asset.assetClass.trim().toLowerCase();
    if (canonical.includes('gold')) return targetCountry === 'India' ? 6450 + index * 120 : 118 + index * 7;
    if (canonical.includes('credit')) return targetCountry === 'India' ? 12000 + index * 2500 : 1800 + index * 350;
    if (canonical.includes('cash') || canonical.includes('bank')) return targetCountry === 'India' ? 1 : 1;
    if (canonical === 'pf' || canonical === 'ppf' || canonical === 'fd' || canonical === 'nps') return targetCountry === 'India' ? 102 + index * 11 : 55 + index * 6;
    if (canonical.includes('real estate')) return targetCountry === 'India' ? 2500000 + index * 150000 : 450000 + index * 25000;
    if (canonical.includes('mutual')) return targetCountry === 'India' ? 82 + index * 9 : 24 + index * 4;
    return targetCountry === 'India' ? 135 + index * 18 : 42 + index * 6;
  };

  const getSampleDrift = (index: number, isLiability: boolean) => {
    const drift = [0.14, -0.06, 0.09, 0.03, -0.02, 0.11, 0.05, -0.04][index % 8];
    return isLiability ? Math.abs(drift) : drift;
  };

  const parseCurrencyStr = (val: any) => {
    if (val === undefined || val === null || val === '') return 0;
    if (typeof val === 'number') return val;
    const strVal = String(val);
    const parsed = parseFloat(strVal.replace(/[^0-9.-]+/g, ""));
    return isNaN(parsed) ? 0 : parsed;
  };

  const parseDateValue = (val: any) => {
    if (!val) return '';
    const raw = String(val).trim();
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().split('T')[0];
    }
    return raw;
  };

  const getRowValue = (row: Record<string, any>, keys: string[]) => {
    for (const key of keys) {
      if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
        return row[key];
      }
    }
    return '';
  };

  const isHeaderLikeValue = (value: string, labels: string[]) => {
    const normalizedValue = value.trim().toLowerCase();
    return labels.some((label) => normalizedValue === label.trim().toLowerCase());
  };

  const isHeaderRow = (row: Record<string, any>) => {
    const owner = String(getRowValue(row, ['Owner', 'Member', 'owner']) || '');
    const holdingName = String(getRowValue(row, ['Holding Name', '\uFEFFHolding Name', 'Asset Name', 'Name', 'name']) || '');
    const type = String(getRowValue(row, ['Type', 'Asset Class', 'assetClass']) || '');
    const ticker = String(getRowValue(row, ['Ticker', 'Google Finance', 'Google Finance Name', 'ticker']) || '');

    return (
      isHeaderLikeValue(owner, ['Owner', 'Member']) ||
      isHeaderLikeValue(holdingName, ['Holding Name', 'Asset Name', 'Name']) ||
      isHeaderLikeValue(type, ['Type', 'Asset Class']) ||
      isHeaderLikeValue(ticker, ['Ticker', 'Google Finance', 'Google Finance Name'])
    );
  };

  const mapTicker = (googleTicker: string) => {
    if (!googleTicker) return '';
    return String(googleTicker).trim();
  };

  const resolvePurchaseTriangle = (qtyValue: number, avgPurchasePriceValue: number, purchaseValueValue: number) => {
    let qty = qtyValue;
    let avgPurchasePrice = avgPurchasePriceValue;
    let purchaseValue = purchaseValueValue;

    if (!qty && purchaseValue > 0 && avgPurchasePrice > 0) {
      qty = purchaseValue / avgPurchasePrice;
    }
    if (!avgPurchasePrice && purchaseValue > 0 && qty > 0) {
      avgPurchasePrice = purchaseValue / qty;
    }
    if (!purchaseValue && qty > 0 && avgPurchasePrice > 0) {
      purchaseValue = qty * avgPurchasePrice;
    }

    return { qty, avgPurchasePrice, purchaseValue };
  };

  const resolveCurrentTriangle = ({
    qty,
    currentPriceValue,
    currentValueValue,
  }: {
    qty: number;
    currentPriceValue: number;
    currentValueValue: number;
  }) => {
    let currentPrice = currentPriceValue;
    let currentValue = currentValueValue;

    if (!currentPrice && qty > 0 && currentValue > 0) {
      currentPrice = currentValue / qty;
    }
    if (!currentValue && qty > 0 && currentPrice > 0) {
      currentValue = qty * currentPrice;
    }

    return { currentPrice, currentValue };
  };

  const handleHoldingsUpload = (event: React.ChangeEvent<HTMLInputElement>, targetCountry: 'India' | 'Canada') => {
    const file = event.target.files?.[0];
    if (!file) return;

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      error: (error) => {
        setImportProgress({ visible: false, current: 0, total: 0, message: '' });
        setAlertDialog({
          open: true,
          title: 'Import Failed',
          description: `Could not parse the CSV file: ${error.message}`,
        });
      },
      complete: async (results) => {
        try {
          const rows = results.data as any[];
          const parsedAssets: Array<Asset | null> = [];
          setImportProgress({ visible: true, current: 0, total: rows.length, message: `Parsing ${targetCountry} holdings...` });

          for (let index = 0; index < rows.length; index += 1) {
            const row = rows[index];
            if (isHeaderRow(row)) {
              setImportProgress({ visible: true, current: index + 1, total: rows.length, message: `Parsing ${targetCountry} holdings...` });
              continue;
            }

            const holdingName = getRowValue(row, ['Holding Name', '\uFEFFHolding Name', 'Asset Name', 'Name']);
            const isCustomFormat = Boolean(holdingName || getRowValue(row, ['Type', 'Qty', 'Owner', 'Ticker', 'Google Finance', 'Google Finance Name']));
          
            if (isCustomFormat) {
              const owner = String(getRowValue(row, ['Owner', 'Member']) || '').trim();
              const name = String(holdingName || '').trim();
              const assetClass = String(getRowValue(row, ['Type', 'Asset Class']) || '').trim();
              if (!owner || !name || !assetClass) {
                parsedAssets.push(null);
                setImportProgress({ visible: true, current: index + 1, total: rows.length, message: `Parsing ${targetCountry} holdings...` });
                continue;
              }

              const qtyFromSheet = parseCurrencyStr(getRowValue(row, ['Qty', 'Quantity']));
              const purchasePriceFromSheet = parseCurrencyStr(getRowValue(row, ['Average Purchase Price', 'Avg Purchase Price', 'Purchase Price']));
              const purchaseValueFromSheet = parseCurrencyStr(getRowValue(row, ['Purchase Value', 'Cost', 'Total Cost']));
              const { qty, purchaseValue } = resolvePurchaseTriangle(qtyFromSheet, purchasePriceFromSheet, purchaseValueFromSheet);

              let currency: Asset['currency'] = 'USD';
              let country: Asset['country'] = targetCountry;
              let originalCurrency: Asset['originalCurrency'] = undefined;
              let exchangeRate: number | undefined = undefined;

              const purchaseDateStr = parseDateValue(getRowValue(row, ['Purchase Date', '\uFEFFPurchase Date', 'Avg Purchase Date', '\uFEFFAvg Purchase Date']));
              const ticker = mapTicker(getRowValue(row, ['Ticker', 'Google Finance Name', 'Google Finance']));
              const currentPriceFromSheet = parseCurrencyStr(getRowValue(row, ['Current Price', 'Price']));
              const currentValueFromSheet = parseCurrencyStr(getRowValue(row, ['Current Value', 'Market Value']));
              const resolvedCurrent = resolveCurrentTriangle({
                qty,
                currentPriceValue: currentPriceFromSheet,
                currentValueValue: currentValueFromSheet,
              });

              let costBasis = purchaseValue;
              let currentPrice = resolvedCurrent.currentPrice;

              if (targetCountry === 'Canada') {
                const currencyFlag = String(getRowValue(row, ['US or CAD', 'Currency Flag']) || 'CAD').trim().toUpperCase();
                const isUS = currencyFlag === 'US' || currencyFlag === 'USD';
                currency = 'CAD';
                
                if (isUS) {
                  originalCurrency = 'USD';
                  let rate = 1;
                  if (purchaseDateStr) {
                    const dateObj = new Date(purchaseDateStr);
                    if (!isNaN(dateObj.getTime())) {
                      const formattedDate = dateObj.toISOString().split('T')[0];
                      const historicalRate = await fetchHistoricalExchangeRate(formattedDate, 'USD', 'CAD');
                      if (historicalRate) {
                        rate = historicalRate;
                      } else if (rates && rates['CAD']) {
                        rate = rates['CAD'];
                      }
                    } else if (rates && rates['CAD']) {
                      rate = rates['CAD'];
                    }
                  } else if (rates && rates['CAD']) {
                    rate = rates['CAD'];
                  }
                  exchangeRate = rate;
                  costBasis = costBasis * rate;
                  
                  if (currentPrice > 0 && rates && rates['CAD']) {
                    currentPrice = currentPrice * rates['CAD'];
                  }
                }
              } else if (targetCountry === 'India') {
                currency = 'INR';
                costBasis = purchaseValue;
              }

              parsedAssets.push({
                id: crypto.randomUUID(),
                name,
                ticker: ticker,
                quantity: qty,
                costBasis: costBasis,
                currency: currency,
                owner,
                country: country,
                assetClass: assetClass,
                autoUpdate: Boolean(ticker),
                currentPrice: currentPrice,
                lastUpdated: Date.now(),
                purchaseDate: purchaseDateStr,
                originalCurrency: originalCurrency,
                exchangeRate: exchangeRate,
                holdingPlatform: String(getRowValue(row, ['Holding Platform', 'Platform']) || '').trim() || undefined,
                comments: String(getRowValue(row, ['Comments', 'Comment', 'Notes']) || '').trim() || undefined,
              });
            } else {
              const owner = String(getRowValue(row, ['Owner', 'owner']) || '').trim();
              const name = String(getRowValue(row, ['Asset Name', 'name']) || '').trim();
              const assetClass = String(getRowValue(row, ['Asset Class', 'assetClass']) || '').trim();
              if (!owner || !name || !assetClass) {
                parsedAssets.push(null);
                setImportProgress({ visible: true, current: index + 1, total: rows.length, message: `Parsing ${targetCountry} holdings...` });
                continue;
              }

              parsedAssets.push({
                id: crypto.randomUUID(),
                name,
                ticker: String(getRowValue(row, ['Ticker', 'ticker']) || '').trim(),
                quantity: parseFloat(getRowValue(row, ['Quantity', 'quantity']) || '0'),
                costBasis: parseFloat(getRowValue(row, ['Cost', 'cost']) || '0'),
                currency: (getRowValue(row, ['Currency', 'currency']) || 'USD') as Asset['currency'],
                owner,
                country: (getRowValue(row, ['Country', 'country']) || 'India') as Asset['country'],
                assetClass,
                autoUpdate: getRowValue(row, ['Auto Update', 'autoUpdate']) === 'true',
                currentPrice: parseFloat(getRowValue(row, ['Current Price', 'currentPrice']) || '0'),
                lastUpdated: Date.now(),
                holdingPlatform: String(getRowValue(row, ['Holding Platform', 'Platform', 'platform']) || '').trim() || undefined,
                comments: String(getRowValue(row, ['Comments', 'Comment', 'Notes', 'comments']) || '').trim() || undefined,
              });
            }

            setImportProgress({ visible: true, current: index + 1, total: rows.length, message: `Parsing ${targetCountry} holdings...` });
          }

          const newAssets = parsedAssets.filter((asset): asset is Asset => asset !== null);

          if (newAssets.length === 0) {
            setImportProgress({ visible: false, current: 0, total: 0, message: '' });
            setAlertDialog({ open: true, title: 'Nothing Imported', description: `No valid ${targetCountry} holdings were found in that file. Please check the template headers and required fields.` });
            return;
          }

          setImportProgress({ visible: true, current: newAssets.length, total: newAssets.length, message: `Saving ${targetCountry} holdings to Firebase...` });
          await importAssets([...assets, ...newAssets]);
          setImportProgress({ visible: false, current: 0, total: 0, message: '' });
          if (targetCountry === 'India' && indiaFileRef.current) indiaFileRef.current.value = '';
          if (targetCountry === 'Canada' && canadaFileRef.current) canadaFileRef.current.value = '';
          setAlertDialog({ open: true, title: 'Import Successful', description: `Successfully imported ${newAssets.length} ${targetCountry} holdings! Prices can be refreshed afterwards.` });
          recordEvent('csv_import_run', `Imported ${newAssets.length} ${targetCountry} holdings from CSV`, 'success');
          refreshSetupHistory();
        } catch (error) {
          setImportProgress({ visible: false, current: 0, total: 0, message: '' });
          setAlertDialog({
            open: true,
            title: 'Import Failed',
            description: error instanceof Error ? error.message : `Failed to import ${targetCountry} holdings.`,
          });
        }
      },
    });
  };

  const handleClassesUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      error: (error) => {
        setImportProgress({ visible: false, current: 0, total: 0, message: '' });
        setAlertDialog({
          open: true,
          title: 'Import Failed',
          description: `Could not parse the CSV file: ${error.message}`,
        });
      },
      complete: async (results) => {
        try {
          setImportProgress({ visible: true, current: 0, total: results.data.length, message: 'Parsing asset classes...' });
          const newClasses: AssetClassDef[] = results.data
            .filter((row: any) => !isHeaderLikeValue(String(row['Asset Class Name'] || row['Name'] || ''), ['Asset Class Name', 'Name']))
            .map((row: any) => ({
              id: crypto.randomUUID(),
              country: row['Country'] || 'India',
              name: row['Asset Class Name'] || row['Name'] || 'Unknown',
              image: row['Image URL'] || row['Image'] || '',
            }));

          if (newClasses.length === 0) {
            setImportProgress({ visible: false, current: 0, total: 0, message: '' });
            setAlertDialog({ open: true, title: 'Nothing Imported', description: 'No valid asset classes were found in that file.' });
            return;
          }

          setImportProgress({ visible: true, current: newClasses.length, total: newClasses.length, message: 'Saving asset classes to Firebase...' });
          await importAssetClasses([...assetClasses, ...newClasses]);
          setImportProgress({ visible: false, current: 0, total: 0, message: '' });
          if (classesFileRef.current) classesFileRef.current.value = '';
          setAlertDialog({ open: true, title: 'Import Successful', description: `Successfully imported ${newClasses.length} asset classes!` });
          recordEvent('csv_import_run', `Imported ${newClasses.length} asset classes from CSV`, 'success');
          refreshSetupHistory();
        } catch (error) {
          setImportProgress({ visible: false, current: 0, total: 0, message: '' });
          setAlertDialog({
            open: true,
            title: 'Import Failed',
            description: error instanceof Error ? error.message : 'Failed to import asset classes.',
          });
        }
      },
    });
  };

  const owners = Array.from(new Set(assets.map(a => a.owner).filter(Boolean))).map(String);
  
  const allAssetClasses = [...SYSTEM_ASSET_CLASSES, ...displayAssetClasses];

  // Group asset classes by country
  const assetClassesByCountry = allAssetClasses.reduce((acc, cls) => {
    if (!acc[cls.country]) acc[cls.country] = [];
    acc[cls.country].push(cls);
    return acc;
  }, {} as Record<string, AssetClassDef[]>);

  // Find used classes that aren't in assetClasses (legacy or imported without class def)
  const usedClassNames = Array.from(new Set(assets.map(a => a.assetClass).filter(Boolean)));
  const definedClassNames = new Set(allAssetClasses.map(c => c.name));
  const undefinedUsedClasses = usedClassNames.filter(name => !definedClassNames.has(name));
  
  if (undefinedUsedClasses.length > 0) {
    if (!assetClassesByCountry['Other']) assetClassesByCountry['Other'] = [];
    undefinedUsedClasses.forEach(name => {
      assetClassesByCountry['Other'].push({ id: `temp-${name}`, country: 'Other', name });
    });
  }

  const saveSharedProviderPreferences = async () => {
    await updatePriceProviderSettings(sharedProviderForm);
    setAlertDialog({ open: true, title: 'Saved', description: 'Shared provider defaults have been updated.' });
    recordEvent('provider_preference_changed', 'Shared price providers saved', 'info', `Primary: ${sharedProviderForm.primaryProvider}, Secondary: ${sharedProviderForm.secondaryProvider}`);
    refreshSetupHistory();
  };

  const savePersonalProviderOverrides = async () => {
    await updateUserProviderOverrides({ ...overrideForm, enabled: true });
    setAlertDialog({ open: true, title: 'Saved', description: 'Your personal provider overrides are stored on this device.' });
    recordEvent('provider_preference_changed', 'Personal provider overrides saved', 'info', `Primary: ${overrideForm.primaryProviderOverride}, Secondary: ${overrideForm.secondaryProviderOverride}`);
    refreshSetupHistory();
  };

  const saveSystemProvidedPricing = async () => {
    await updateUserProviderOverrides({ ...overrideForm, enabled: false });
    setAlertDialog({ open: true, title: 'Using System Pricing', description: 'This device will use the shared app pricing setup.' });
    recordEvent('provider_preference_changed', 'Reverted to system pricing', 'info');
    refreshSetupHistory();
  };

  const saveBrokerConnections = async () => {
    await updateUserBrokerConnections(brokerForm);
    setAlertDialog({ open: true, title: 'Saved', description: 'Broker connection details are stored on this device.' });
    recordEvent('key_saved', 'Broker credentials saved', 'info');
    refreshSetupHistory();
  };

  const saveCurrencyPreferences = async () => {
    if (!canEditCurrencies) {
      setAlertDialog({
        open: true,
        title: 'Owner Access Required',
        description: 'Only portfolio owners can update primary and secondary currencies.',
      });
      return;
    }
    const primary = currencyForm.primary;
    const secondary = currencyForm.secondary === primary
      ? (primary === 'USD' ? 'CAD' : 'USD')
      : currencyForm.secondary;
    await setPortfolioCurrencies(primary, secondary);
    setCurrencyForm({ primary, secondary });
    setAlertDialog({ open: true, title: 'Saved', description: `Primary currency set to ${primary} and secondary currency set to ${secondary}.` });
  };

  const saveSystemBrokerRouting = async () => {
    await updateUserBrokerConnections({
      ...brokerForm,
      upstox: { ...brokerForm.upstox, enabled: false },
      groww: { ...brokerForm.groww, enabled: false },
    });
    setAlertDialog({ open: true, title: 'Using System Routing', description: 'This device will keep using the shared/default India stock routing.' });
  };

  const saveWorkspacePreferences = async () => {
    await updateWorkspacePreferences(workspaceForm);
    setAlertDialog({ open: true, title: 'Workspace Saved', description: 'Your workspace preferences have been updated.' });
  };

  const resetWorkspacePreferences = () => {
    setConfirmDialog({
      open: true,
      title: 'Reset Workspace Settings',
      description: 'This will reset workspace name, currency, region, label and market preference to their defaults. Your portfolio data is not affected.',
      onConfirm: () => {
        setWorkspaceForm(DEFAULT_WORKSPACE_PREFERENCES);
        setConfirmDialog(prev => ({ ...prev, open: false }));
        setAlertDialog({ open: true, title: 'Workspace Reset', description: 'Workspace settings have been reset to defaults. Save to persist these changes.' });
      },
    });
  };

  const handleInvite = async () => {
    const normalizedEmail = inviteEmail.trim().toLowerCase();
    if (!normalizedEmail) return;
    await inviteMember(normalizedEmail, inviteRole);
    setInviteEmail('');
    setInviteRole('partner');
    setAlertDialog({ open: true, title: 'Member Added', description: `${normalizedEmail} can now access this shared portfolio.` });
  };

  const loadMigrationPreview = async () => {
    setMigrationPreview((current) => ({ ...current, loading: true }));
    try {
      const [localAssets, localClasses, localBaseCurrency, localPrimaryCurrency, localSecondaryCurrency, localProviderSettings] = await Promise.all([
        getAllAssets(),
        getAllAssetClasses(),
        getSetting<'CAD' | 'INR' | 'USD' | 'ORIGINAL'>('baseCurrency'),
        getSetting<'CAD' | 'INR' | 'USD'>('primaryCurrency'),
        getSetting<'CAD' | 'INR' | 'USD'>('secondaryCurrency'),
        getSetting<PriceProviderSettings>('priceProviderSettings'),
      ]);

      setMigrationPreview({
        loading: false,
        localAssets,
        localClasses,
        localBaseCurrency: localBaseCurrency || null,
        localPrimaryCurrency: localPrimaryCurrency || null,
        localSecondaryCurrency: localSecondaryCurrency || null,
        localPriceProviderSettings: localProviderSettings || null,
      });
    } catch {
      setMigrationPreview({
        loading: false,
        localAssets: [],
        localClasses: [],
        localBaseCurrency: null,
        localPrimaryCurrency: null,
        localSecondaryCurrency: null,
        localPriceProviderSettings: null,
      });
    }
  };

  const handleReplaceCloudPortfolio = async () => {
    if (replaceConfirmText.trim() !== 'REPLACE') return;
    setIsReplacingCloud(true);
    const sourceAssets = migrationSource === 'screen' ? assets : migrationPreview.localAssets;
    const sourceAssetClasses = migrationSource === 'screen' ? assetClasses : migrationPreview.localClasses;
    const sourceBaseCurrency = migrationSource === 'screen' ? baseCurrency : migrationPreview.localBaseCurrency || undefined;
    const sourcePrimaryCurrency = migrationSource === 'screen' ? primaryCurrency : migrationPreview.localPrimaryCurrency || undefined;
    const sourceSecondaryCurrency = migrationSource === 'screen' ? secondaryCurrency : migrationPreview.localSecondaryCurrency || undefined;
    const sourcePriceProviderSettings = migrationSource === 'screen'
      ? sharedPriceProviderSettings
      : migrationPreview.localPriceProviderSettings || undefined;
    try {
      await replaceCloudPortfolio({
        assets: sourceAssets,
        assetClasses: sourceAssetClasses,
        baseCurrency: sourceBaseCurrency,
        primaryCurrency: sourcePrimaryCurrency,
        secondaryCurrency: sourceSecondaryCurrency,
        priceProviderSettings: sourcePriceProviderSettings,
        householdFinance: migrationSource === 'screen' ? householdFinance : undefined,
      });
      setReplaceConfirmText('');
      setConfirmDialog({ open: false, title: '', description: '', onConfirm: () => {} });
      setAlertDialog({
        open: true,
        title: 'Cloud Replaced',
        description: `Live Firebase data now matches your ${migrationSource === 'screen' ? 'current app view' : 'browser local snapshot'}: ${sourceAssets.length} holdings and ${sourceAssetClasses.length} legacy category mappings.`,
      });
    } catch (error) {
      setAlertDialog({
        open: true,
        title: 'Replacement Failed',
        description: error instanceof Error ? error.message : 'Could not replace live Firebase data.',
      });
    } finally {
      setIsReplacingCloud(false);
    }
  };

  // ── Data portability handlers ────────────────────────────────

  const handleExportData = () => {
    const confirmExport = () => {
      try {
        const payload = buildExportPayload({
          assets: displayAssets,
          assetClasses: displayAssetClasses,
          baseCurrency,
          primaryCurrency,
          secondaryCurrency,
          householdFinance,
          connectedAccounts: {
            upstox: upstox ? {
              status: upstox.status,
              connectedAt: upstox.connectedAt,
              lastSyncAt: upstox.lastSyncAt,
              accountCount: upstox.accounts.length,
              holdingsCount: upstox.holdingsSummary.totalHoldingsCount,
              positionsCount: upstox.holdingsSummary.totalPositionsCount,
            } : null,
          },
        });
        downloadExportFile(payload);
      } catch (error) {
        setAlertDialog({
          open: true,
          title: 'Export Failed',
          description: error instanceof Error ? error.message : 'Could not generate export file.',
        });
      }
    };

    if (isSampleMode) {
      setConfirmDialog({
        open: true,
        title: 'Export Sample Data?',
        description: 'Your portfolio is currently showing sample data. The export will include these sample holdings. They are not your real financial data. Continue?',
        onConfirm: () => {
          setConfirmDialog(prev => ({ ...prev, open: false }));
          confirmExport();
        },
      });
    } else {
      confirmExport();
    }
  };

  const handleImportJsonFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const raw = JSON.parse(reader.result as string);
        const validation = validateImportPayload(raw);

        if (!validation.valid) {
          setAlertDialog({
            open: true,
            title: 'Invalid Import File',
            description: validation.errors.join(' '),
          });
          return;
        }

        const preview = getImportPreview(validation.data!);
        setImportPayloadData(validation.data!);
        setImportPreview(preview);
        setImportMode('merge');
      } catch {
        setAlertDialog({
          open: true,
          title: 'Invalid File',
          description: 'The selected file is not valid JSON. Please check the file and try again.',
        });
      }
    };
    reader.readAsText(file);

    // Reset file input so the same file can be re-selected
    if (importJsonFileRef.current) importJsonFileRef.current.value = '';
  };

  const handleConfirmImport = async () => {
    if (!importPayloadData) return;

    try {
      const result = computeImportResult(importPayloadData, importMode, assets, assetClasses);

      await replaceCloudPortfolio({
        assets: result.assets,
        assetClasses: result.assetClasses,
        baseCurrency: result.baseCurrency,
        primaryCurrency: result.primaryCurrency,
        secondaryCurrency: result.secondaryCurrency,
        householdFinance: result.householdFinance,
      });

      // Restore checklist preferences if present
      if (importPayloadData.preferences?.checklist) {
        try {
          window.localStorage.setItem(
            'nexus-checklist-state',
            JSON.stringify(importPayloadData.preferences.checklist),
          );
        } catch { /* silently skip */ }
      }

      setImportPreview(null);
      setImportPayloadData(null);
      setAlertDialog({
        open: true,
        title: 'Import Successful',
        description: `Successfully imported ${result.assets.length} holdings using ${importMode === 'replace' ? 'replace' : 'merge'} mode.`,
      });
    } catch (error) {
      setAlertDialog({
        open: true,
        title: 'Import Failed',
        description: error instanceof Error ? error.message : 'Could not import portfolio data.',
      });
    }
  };

  const updateBrokerConfig = (
    broker: keyof UserBrokerConnections,
    field: keyof BrokerConnectionConfig,
    value: string | boolean,
  ) => {
    setBrokerForm((current) => ({
      ...current,
      [broker]: {
        ...current[broker],
        [field]: value,
      },
    }));
  };

  const providerOptions: Array<{ value: PriceProvider; label: string }> = [
    { value: 'yahoo', label: 'Yahoo Finance' },
    { value: 'alphavantage', label: 'Alpha Vantage' },
    { value: 'finnhub', label: 'Finnhub' },
  ];

  const tabItems: Array<{ id: SettingsTab; label: string; description: string }> = [
    { id: 'household', label: 'Household', description: 'Profiles, access, workspace' },
    { id: 'accounts', label: 'Accounts & limits', description: 'Accounts, liabilities, contribution room' },
    { id: 'preferences', label: 'Preferences', description: 'Currency and display defaults' },
    { id: 'connections', label: 'Connections', description: 'Connected services and sync' },
    { id: 'data', label: 'Data & privacy', description: 'Import, export, backup, deletion' },
    { id: 'advanced', label: 'Advanced', description: 'Providers and diagnostics' },
  ];

  return (
    <div className="mx-auto max-w-[1180px] pb-12">
      <div className="mb-8 border-b border-slate-200 pb-5 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Settings</h1>
          {isSampleMode && <span className="rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">Sample data</span>}
        </div>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Household structure, reporting preferences, connections, and data controls.</p>
      </div>

      <div className="grid gap-8 md:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-2 md:sticky md:top-24 md:mx-0 md:block md:self-start md:space-y-1 md:overflow-visible md:p-0" aria-label="Settings sections">
          {tabItems.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button key={tab.id} type="button" onClick={() => setActiveTab(tab.id)} aria-current={isActive ? 'page' : undefined} className={`w-auto shrink-0 whitespace-nowrap rounded-md px-3 py-2 text-left transition-colors md:w-full md:whitespace-normal ${isActive ? 'bg-[#e8f2ed] text-[#185c43] dark:bg-[#20372d] dark:text-emerald-200' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-900'}`}>
                <div className="text-sm font-semibold">{tab.label}</div>
                <div className="mt-0.5 hidden text-xs opacity-75 md:block">{tab.description}</div>
              </button>
            );
          })}
        </aside>

        <div className="min-w-0">
      {activeTab === 'advanced' && (
        <>
      <Card id="price-providers" className="border-none shadow-sm rounded-2xl mb-6">
        <CardHeader>
          <div className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-slate-700 dark:text-slate-300" />
            <CardTitle>Price Provider Settings</CardTitle>
          </div>
          <CardDescription>Set up each asset type in one pass. For every route, users can stay on the system setup or override with their own credentials on this device.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950">
            <Table className="[&_td]:py-3 [&_th]:py-3">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-5">Asset Type</TableHead>
                  <TableHead>System Source</TableHead>
                  <TableHead className="w-[240px]">Choice</TableHead>
                  <TableHead>Meaning</TableHead>
                  <TableHead className="pr-5 text-right">State</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className="pl-5">
                    <div className="font-semibold text-slate-900 dark:text-white">U.S. & Canada Stocks / ETFs</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Market-data powered prices</div>
                  </TableCell>
                  <TableCell className="text-slate-700 dark:text-slate-300">Shared market-data route</TableCell>
                  <TableCell>
                    <Select
                      value={personalPricingMode}
                      onChange={(event) => setPersonalPricingMode(event.target.value as 'system' | 'override')}
                      className="min-w-[220px]"
                    >
                      <option value="system">System provided API</option>
                      <option value="override">Override with my credentials</option>
                    </Select>
                  </TableCell>
                  <TableCell className="text-slate-600 dark:text-slate-300">
                    {personalPricingMode === 'override'
                      ? 'Use a personal data key on this device only.'
                      : 'Use the shared route and shared quota.'}
                  </TableCell>
                  <TableCell className="pr-5 text-right">
                    <span className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wide ${
                      personalPricingMode === 'override'
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                        : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                    }`}>
                      {personalPricingMode === 'override' ? 'Needs config' : 'System'}
                    </span>
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="pl-5">
                    <div className="font-semibold text-slate-900 dark:text-white">India Mutual Funds</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">No manual setup</div>
                  </TableCell>
                  <TableCell className="text-slate-700 dark:text-slate-300">AMFI public feed</TableCell>
                  <TableCell>No override needed</TableCell>
                  <TableCell className="text-slate-600 dark:text-slate-300">Handled automatically without user credentials.</TableCell>
                  <TableCell className="pr-5 text-right">
                    <span className="inline-flex rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      Ready
                    </span>
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="pl-5">
                    <div className="font-semibold text-slate-900 dark:text-white">India Stocks</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Broker-backed option</div>
                  </TableCell>
                  <TableCell className="text-slate-700 dark:text-slate-300">Shared/default India route</TableCell>
                  <TableCell>
                    <Select
                      value={brokerPricingMode}
                      onChange={(event) => setBrokerPricingMode(event.target.value as 'system' | 'override')}
                      className="min-w-[220px]"
                    >
                      <option value="system">System provided route</option>
                      <option value="override">Override with my credentials</option>
                    </Select>
                  </TableCell>
                  <TableCell className="text-slate-600 dark:text-slate-300">
                    {brokerPricingMode === 'override'
                      ? 'Use broker credentials saved on this device.'
                      : 'Use the shared/default India stock route.'}
                  </TableCell>
                  <TableCell className="pr-5 text-right">
                    <span className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wide ${
                      brokerPricingMode === 'override'
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                        : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                    }`}>
                      {brokerPricingMode === 'override' ? 'Needs config' : 'System'}
                    </span>
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>

          {personalPricingMode === 'override' && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
              <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Stocks & ETFs Override Credentials</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Private to this device. Other users keep using the shared setup.</p>
                </div>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <label className="text-sm font-medium">Alpha Vantage API Key</label>
                  <Input
                    type="password"
                    value={overrideForm.alphaVantageApiKey}
                    onChange={(event) => setOverrideForm((prev) => ({ ...prev, alphaVantageApiKey: event.target.value.trim() }))}
                    placeholder="Enter your Alpha Vantage key"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">Finnhub API Key</label>
                  <Input
                    type="password"
                    value={overrideForm.finnhubApiKey}
                    onChange={(event) => setOverrideForm((prev) => ({ ...prev, finnhubApiKey: event.target.value.trim() }))}
                    placeholder="Enter your Finnhub key"
                  />
                </div>
              </div>
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <label className="text-sm font-medium">Primary Override</label>
                  <Select
                    value={overrideForm.primaryProviderOverride}
                    onChange={(event) => setOverrideForm((prev) => ({ ...prev, primaryProviderOverride: event.target.value as UserProviderOverrides['primaryProviderOverride'] }))}
                  >
                    <option value="app-default">Use app default</option>
                    {providerOptions.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">Secondary Override</label>
                  <Select
                    value={overrideForm.secondaryProviderOverride}
                    onChange={(event) => setOverrideForm((prev) => ({ ...prev, secondaryProviderOverride: event.target.value as UserProviderOverrides['secondaryProviderOverride'] }))}
                  >
                    <option value="app-default">Use app default</option>
                    {providerOptions.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </Select>
                </div>
              </div>
              <div className="mt-4 flex justify-end">
                <Button className="rounded-full bg-[#00875A] text-white hover:bg-[#007A51]" onClick={savePersonalProviderOverrides}>
                  Save Personal Credentials
                </Button>
              </div>
            </div>
          )}

          {brokerPricingMode === 'override' && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
              <div className="mb-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">India Stocks Override Credentials</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">Private to this device. Pick whichever broker this user wants to rely on.</p>
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                {([
                  ['upstox', 'Upstox', 'Good fit for India stock pricing and instrument matching.'],
                  ['groww', 'Groww', 'Useful if this user wants to rely on their Groww account instead.'],
                ] as const).map(([brokerKey, brokerLabel, brokerDescription]) => (
                  <div key={brokerKey} className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900">
                    <div className="mb-3 flex items-start justify-between gap-4">
                      <div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-white">{brokerLabel}</div>
                        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{brokerDescription}</p>
                      </div>
                      <label className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-200">
                        <input
                          type="checkbox"
                          checked={brokerForm[brokerKey].enabled}
                          onChange={(event) => updateBrokerConfig(brokerKey, 'enabled', event.target.checked)}
                          className="h-4 w-4 rounded border-slate-300 text-[#00875A] focus:ring-[#00875A]"
                        />
                        Use
                      </label>
                    </div>
                    <div className="grid gap-3">
                      <Input
                        value={brokerForm[brokerKey].accountLabel}
                        onChange={(event) => updateBrokerConfig(brokerKey, 'accountLabel', event.target.value)}
                        placeholder={`${brokerLabel} account label`}
                        disabled={!brokerForm[brokerKey].enabled}
                      />
                      <Input
                        value={brokerForm[brokerKey].clientId}
                        onChange={(event) => updateBrokerConfig(brokerKey, 'clientId', event.target.value.trim())}
                        placeholder="Client ID / API key"
                        disabled={!brokerForm[brokerKey].enabled}
                      />
                      <Input
                        type="password"
                        value={brokerForm[brokerKey].clientSecret}
                        onChange={(event) => updateBrokerConfig(brokerKey, 'clientSecret', event.target.value.trim())}
                        placeholder="Client secret"
                        disabled={!brokerForm[brokerKey].enabled}
                      />
                      <Input
                        value={brokerForm[brokerKey].redirectUri}
                        onChange={(event) => updateBrokerConfig(brokerKey, 'redirectUri', event.target.value.trim())}
                        placeholder="Redirect URI"
                        disabled={!brokerForm[brokerKey].enabled}
                      />
                      <Input
                        type="password"
                        value={brokerForm[brokerKey].accessToken}
                        onChange={(event) => updateBrokerConfig(brokerKey, 'accessToken', event.target.value.trim())}
                        placeholder="Access token"
                        disabled={!brokerForm[brokerKey].enabled}
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-4 flex justify-end">
                <Button className="rounded-full bg-[#00875A] text-white hover:bg-[#007A51]" onClick={saveBrokerConnections}>
                  Save Broker Credentials
                </Button>
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Advanced fallback order</h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Most users do not need this. Auto-routing already picks the right source for the asset type.
                </p>
              </div>
                <div className="flex items-center gap-3">
                  <div className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:bg-slate-900 dark:text-slate-300">
                    {sharedProviderForm.primaryProvider}{' -> '}{sharedProviderForm.secondaryProvider}
                  </div>
                <Button variant="outline" className="rounded-full" onClick={() => setShowAdvancedProviderRouting((current) => !current)}>
                  {showAdvancedProviderRouting ? 'Hide advanced routing' : 'Edit advanced routing'}
                </Button>
              </div>
            </div>

            {showAdvancedProviderRouting && (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Primary Fallback</label>
                    <Select
                      value={sharedProviderForm.primaryProvider}
                      onChange={(event) => setSharedProviderForm((prev) => ({ ...prev, primaryProvider: event.target.value as PriceProvider }))}
                    >
                      {providerOptions.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Secondary Fallback</label>
                    <Select
                      value={sharedProviderForm.secondaryProvider}
                      onChange={(event) => setSharedProviderForm((prev) => ({ ...prev, secondaryProvider: event.target.value as PriceProvider }))}
                    >
                      {providerOptions.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </Select>
                  </div>
                </div>
                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  This only affects shared/system routes that still need a fallback chain. It does not override asset-type auto-routing like AMFI for India mutual funds or Upstox for India stocks.
                </p>
                <div className="mt-4 flex justify-end">
                  <Button className="rounded-full bg-[#00875A] text-white hover:bg-[#007A51]" onClick={saveSharedProviderPreferences}>
                    Save Advanced Routing
                  </Button>
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
      
      <AiSettingsCard />

      <Card id="price-updates" className="border-none shadow-sm rounded-2xl mb-12">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-slate-700 dark:text-slate-300" />
              <CardTitle>Price Updates</CardTitle>
            </div>
            <CardDescription>Nexus updates prices by itself when you open it. Use this to update them now.</CardDescription>
          </div>
          <Button variant="outline" onClick={refreshPrices} disabled={isRefreshing} className="rounded-full">
            <RefreshCw className={`h-4 w-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} />
            Refresh All Prices
          </Button>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-slate-500 mb-1">Assets with valid tickers will have their prices updated automatically.</p>
          <p className="text-sm text-slate-500">Ticker format: use `EXCHANGE:TICKER` where needed (e.g., `NASDAQ:AAPL`, `NSE:RELIANCE`).</p>
        </CardContent>
      </Card>

      <ProviderCredentialsSection />
        </>
      )}

      {false && (
        <>
      <Card id="asset-classes-overview" className="border-none shadow-sm rounded-2xl mb-6">
        <CardHeader className="flex flex-row items-start justify-between">
          <div>
            <div className="flex items-center gap-2">
              <PieChart className="h-5 w-5 text-slate-700 dark:text-slate-300" />
              <CardTitle>Asset Classes</CardTitle>
            </div>
            <CardDescription>Categories for organizing your assets</CardDescription>
          </div>
          <Button 
            className="bg-[#00875A] hover:bg-[#007A51] text-white rounded-full"
            onClick={() => {
              setClassToEdit(null);
              setIsAssetClassModalOpen(true);
            }}
          >
            <Plus className="h-4 w-4 mr-2" /> Add Class
          </Button>
        </CardHeader>
        <CardContent>
          <div className="space-y-6">
            {Object.keys(assetClassesByCountry).length > 0 ? (
              Object.entries(assetClassesByCountry).map(([country, classes]) => (
                <div key={country} className="space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white uppercase tracking-wider">{country}</h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {(classes as AssetClassDef[]).map(cls => {
                      const count = assets.filter(a => a.assetClass === cls.name).length;
                      return (
                        <div key={cls.id} className="flex items-center justify-between p-4 bg-white dark:bg-slate-950 border border-slate-100 dark:border-slate-800 rounded-xl shadow-sm hover:border-slate-200 dark:hover:border-slate-700 transition-colors cursor-pointer" onClick={() => {
                          if (cls.id.startsWith('temp-') || cls.id.startsWith('system-')) return;
                          setClassToEdit(cls);
                          setIsAssetClassModalOpen(true);
                        }}>
                          <div className="flex items-center gap-3">
                            <AssetClassLogo name={cls.name} image={cls.image} className="h-12 w-12 shrink-0" />
                            <div>
                              <p className="font-medium text-slate-700 dark:text-slate-200">{cls.name}</p>
                              <p className="text-xs text-slate-500">{count} assets</p>
                            </div>
                          </div>
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            className="text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-full"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (cls.id.startsWith('system-')) {
                                setAlertDialog({ open: true, title: 'System Class', description: 'Credit Card is a built-in asset class and cannot be deleted.' });
                                return;
                              }
                              if (cls.id.startsWith('temp-')) {
                                setAlertDialog({ open: true, title: 'Cannot Delete', description: 'This class is currently in use by imported assets. Reassign those assets first.' });
                                return;
                              }
                              setConfirmDialog({
                                open: true,
                                title: 'Delete Asset Class',
                                description: `Are you sure you want to delete ${cls.name}?`,
                                onConfirm: async () => {
                                  await removeAssetClass(cls.id);
                                  setConfirmDialog(prev => ({ ...prev, open: false }));
                                }
                              });
                            }}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            ) : (
              <p className="text-sm text-slate-500">No asset classes found.</p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card className="border-none shadow-sm rounded-2xl">
        <CardHeader>
          <CardTitle>Asset Class Library</CardTitle>
          <CardDescription>Import, export, or erase custom asset class definitions.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={downloadClassesTemplate}>
              <Download className="mr-2 h-4 w-4" />
              Download Template
            </Button>
            <input type="file" accept=".csv,.tsv" className="hidden" ref={classesFileRef} onChange={handleClassesUpload} />
            <Button variant="outline" onClick={() => classesFileRef.current?.click()}>
              <Upload className="mr-2 h-4 w-4" />
              Import Asset Classes
            </Button>
            <Button variant="destructive" onClick={() => {
              setConfirmDialog({
                open: true,
                title: 'Erase All Classes',
                description: 'Are you sure you want to erase ALL custom asset classes? This cannot be undone.',
                onConfirm: () => {
                  clearAllAssetClasses();
                  setConfirmDialog(prev => ({ ...prev, open: false }));
                }
              });
            }}>
              <Trash2 className="mr-2 h-4 w-4" />
              Erase All Classes
            </Button>
          </div>
        </CardContent>
      </Card>
        </>
      )}

      {activeTab === 'accounts' && (
        <AccountsRoom mode="accounts" embedded />
      )}

      {activeTab === 'preferences' && (
        <div className="space-y-6">
          <div>
            <h2 className="text-xl font-semibold text-slate-900 dark:text-white">Reporting preferences</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Choose one shared currency for headline totals. Every holding keeps its native currency.</p>
          </div>
          <Card className="rounded-lg border border-slate-200 shadow-none dark:border-slate-800">
            <CardContent className="space-y-5 p-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-2 text-sm font-medium">Reporting currency<Select disabled={!canEditCurrencies} value={currencyForm.primary} onChange={(event) => setCurrencyForm((current) => ({ ...current, primary: event.target.value as 'CAD' | 'INR' | 'USD' }))}><option value="CAD">CAD — Canadian dollar</option><option value="USD">USD — U.S. dollar</option><option value="INR">INR — Indian rupee</option></Select></label>
                <label className="space-y-2 text-sm font-medium">Comparison currency<Select disabled={!canEditCurrencies} value={currencyForm.secondary} onChange={(event) => setCurrencyForm((current) => ({ ...current, secondary: event.target.value as 'CAD' | 'INR' | 'USD' }))}><option value="CAD">CAD — Canadian dollar</option><option value="USD">USD — U.S. dollar</option><option value="INR">INR — Indian rupee</option></Select></label>
              </div>
              <p className="text-sm text-slate-500 dark:text-slate-400">Overview and charts use the reporting currency. Native amounts remain available in holding details and exports.</p>
              <Button disabled={!canEditCurrencies} onClick={() => void saveCurrencyPreferences()} className="rounded-lg bg-[#1f6f50] text-white hover:bg-[#185c43]">Save currency preferences</Button>
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'data' && (
      <div id="data-management" className="space-y-6">
        <div className="mb-6">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Data Management & Sync</h2>
          <p className="text-slate-500 dark:text-slate-400">Manage your raw data imports, exports, and cloud synchronization.</p>
        </div>
      
      <Card id="cloud-sync" className="border-none shadow-sm rounded-2xl">
        <CardHeader>
          <CardTitle>Cloud Sync</CardTitle>
          <CardDescription>Sync your portfolio data across devices using Google Drive.</CardDescription>
        </CardHeader>
        <CardContent>
          <GoogleDriveSync />
        </CardContent>
      </Card>

      {showDeveloperMigrationTools && (
      <Card className="border-none shadow-sm rounded-2xl">
        <CardHeader>
          <CardTitle>Local To Cloud Migration</CardTitle>
          <CardDescription>Replace the live Firebase portfolio using either the portfolio currently loaded on screen or the browser IndexedDB snapshot from this device.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant={migrationSource === 'screen' ? 'default' : 'outline'}
              className={`rounded-full ${migrationSource === 'screen' ? 'bg-[#00875A] text-white hover:bg-[#007A51]' : ''}`}
              onClick={() => setMigrationSource('screen')}
            >
              Use Current App Data
            </Button>
            <Button
              type="button"
              variant={migrationSource === 'local' ? 'default' : 'outline'}
              className={`rounded-full ${migrationSource === 'local' ? 'bg-[#00875A] text-white hover:bg-[#007A51]' : ''}`}
              onClick={() => setMigrationSource('local')}
            >
              Use Browser Local Snapshot
            </Button>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className={`rounded-2xl border p-4 ${migrationSource === 'screen' ? 'border-emerald-300 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/20' : 'border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900'}`}>
              <div className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Current App Portfolio (On Screen)</div>
              <div className="space-y-2 text-sm text-slate-600 dark:text-slate-300">
                <div>Assets: <span className="font-semibold text-slate-900 dark:text-white">{assets.length}</span></div>
                <div>Legacy categories: <span className="font-semibold text-slate-900 dark:text-white">{assetClasses.length}</span></div>
                <div>Primary Currency: <span className="font-semibold text-slate-900 dark:text-white">{primaryCurrency}</span></div>
                <div>Secondary Currency: <span className="font-semibold text-slate-900 dark:text-white">{secondaryCurrency}</span></div>
                <div>Legacy Base Currency: <span className="font-semibold text-slate-900 dark:text-white">{baseCurrency}</span></div>
                <div>Primary Provider: <span className="font-semibold text-slate-900 dark:text-white">{sharedPriceProviderSettings.primaryProvider}</span></div>
              </div>
            </div>
            <div className={`rounded-2xl border p-4 ${migrationSource === 'local' ? 'border-emerald-300 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/20' : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950'}`}>
              <div className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Browser Local IndexedDB Snapshot</div>
              {migrationPreview.loading ? (
                <p className="text-sm text-slate-500">Loading browser local data...</p>
              ) : (
                <div className="space-y-2 text-sm text-slate-600 dark:text-slate-300">
                  <div>Assets: <span className="font-semibold text-slate-900 dark:text-white">{migrationPreview.localAssets.length}</span></div>
                  <div>Legacy categories: <span className="font-semibold text-slate-900 dark:text-white">{migrationPreview.localClasses.length}</span></div>
                  <div>Primary Currency: <span className="font-semibold text-slate-900 dark:text-white">{migrationPreview.localPrimaryCurrency || 'Not stored locally'}</span></div>
                  <div>Secondary Currency: <span className="font-semibold text-slate-900 dark:text-white">{migrationPreview.localSecondaryCurrency || 'Not stored locally'}</span></div>
                  <div>Legacy Base Currency: <span className="font-semibold text-slate-900 dark:text-white">{migrationPreview.localBaseCurrency || 'Not stored locally'}</span></div>
                  <div>Primary Provider: <span className="font-semibold text-slate-900 dark:text-white">{migrationPreview.localPriceProviderSettings?.primaryProvider || 'Not stored locally'}</span></div>
                </div>
              )}
            </div>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
            This is a full replacement. It overwrites cloud holdings, legacy category mappings, currency settings, and price-provider settings with the selected source. Member access stays intact so you do not lose login access.
          </div>
          <div className="flex flex-wrap gap-3">
            <Button variant="outline" onClick={() => void loadMigrationPreview()}>
              <RefreshCw className="mr-2 h-4 w-4" />
              Refresh Snapshot
            </Button>
            <Button
              variant="destructive"
              disabled={migrationPreview.loading}
              onClick={() => {
                setReplaceConfirmText('');
                const sourceAssetsCount = migrationSource === 'screen' ? assets.length : migrationPreview.localAssets.length;
                const sourceClassesCount = migrationSource === 'screen' ? assetClasses.length : migrationPreview.localClasses.length;
                setConfirmDialog({
                  open: true,
                  title: 'Replace Live Portfolio',
                  description: `Type REPLACE to overwrite the live Firebase portfolio with ${sourceAssetsCount} holdings and ${sourceClassesCount} legacy category mappings from the ${migrationSource === 'screen' ? 'current app view' : 'browser local snapshot'}.`,
                  onConfirm: () => {},
                });
              }}
            >
              <Upload className="mr-2 h-4 w-4" />
              Push Selected Data To Cloud
            </Button>
          </div>
        </CardContent>
      </Card>
      )}

      <Card className="border-none shadow-sm rounded-2xl">
        <CardHeader>
          <CardTitle>Holdings Data</CardTitle>
          <CardDescription>Import, export, or erase your asset holdings.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800">
                <ScanLine className="h-4 w-4 text-slate-600 dark:text-slate-400" />
              </div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Screenshot / AI Import</h3>
            </div>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Upload screenshots of your broker portfolio or transaction receipts. AI extracts asset names, quantities, and prices — then matches against your existing holdings.
            </p>
            <Button
              className="rounded-full bg-[#00875A] text-white hover:bg-[#007A51]"
              onClick={() => setIsScreenshotModalOpen(true)}
            >
              <Camera className="mr-2 h-4 w-4" />
              Import from Screenshots
            </Button>
          </div>

          <hr className="border-slate-200 dark:border-slate-800" />

          <div className="space-y-3">
            <h3 className="text-sm font-medium text-slate-500 uppercase tracking-wider">India Holdings</h3>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={downloadIndiaTemplate}>
                <Download className="mr-2 h-4 w-4" />
                India Template
              </Button>
              <Button variant="outline" onClick={downloadIndiaSampleTemplate}>
                <Download className="mr-2 h-4 w-4" />
                India Sample Template
              </Button>
              <Button variant="outline" onClick={() => exportHoldings('India')}>
                <Download className="mr-2 h-4 w-4" />
                Export India Holdings
              </Button>
              <input type="file" accept=".csv,.tsv" className="hidden" ref={indiaFileRef} onChange={(e) => handleHoldingsUpload(e, 'India')} />
              <Button variant="outline" onClick={() => indiaFileRef.current?.click()}>
                <Upload className="mr-2 h-4 w-4" />
                Import India Holdings
              </Button>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-medium text-slate-500 uppercase tracking-wider">Canada Holdings</h3>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={downloadCanadaTemplate}>
                <Download className="mr-2 h-4 w-4" />
                Canada Template
              </Button>
              <Button variant="outline" onClick={downloadCanadaSampleTemplate}>
                <Download className="mr-2 h-4 w-4" />
                Canada Sample Template
              </Button>
              <Button variant="outline" onClick={() => exportHoldings('Canada')}>
                <Download className="mr-2 h-4 w-4" />
                Export Canada Holdings
              </Button>
              <input type="file" accept=".csv,.tsv" className="hidden" ref={canadaFileRef} onChange={(e) => handleHoldingsUpload(e, 'Canada')} />
              <Button variant="outline" onClick={() => canadaFileRef.current?.click()}>
                <Upload className="mr-2 h-4 w-4" />
                Import Canada Holdings
              </Button>
            </div>
          </div>

        </CardContent>
      </Card>

      {false && (<Card className="border-none shadow-sm rounded-2xl">
        <CardHeader>
          <CardTitle>Asset Class Data</CardTitle>
          <CardDescription>Import, export, or erase custom asset class definitions.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <h3 className="text-sm font-medium text-slate-500 uppercase tracking-wider">Asset Class Library</h3>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={downloadClassesTemplate}>
              <Download className="mr-2 h-4 w-4" />
              Download Template
            </Button>
            <input type="file" accept=".csv,.tsv" className="hidden" ref={classesFileRef} onChange={handleClassesUpload} />
            <Button variant="outline" onClick={() => classesFileRef.current?.click()}>
              <Upload className="mr-2 h-4 w-4" />
              Import Asset Classes
            </Button>
            <Button variant="destructive" onClick={() => {
              setConfirmDialog({
                open: true,
                title: 'Erase All Classes',
                description: 'Are you sure you want to erase ALL custom asset classes? This cannot be undone.',
                onConfirm: () => {
                  clearAllAssetClasses();
                  setConfirmDialog(prev => ({ ...prev, open: false }));
                }
              });
            }}>
              <Trash2 className="mr-2 h-4 w-4" />
              Erase All Classes
            </Button>
          </div>
        </CardContent>
      </Card>)}

      {isSampleMode && (
        <Card className="border-none shadow-sm rounded-2xl border-amber-200 dark:border-amber-900/60">
          <CardHeader>
            <div className="flex items-center gap-2">
              <FlaskConical className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              <CardTitle>Sample Portfolio</CardTitle>
            </div>
            <CardDescription>
              You are currently viewing a sample portfolio for demonstration.
              <span className="block mt-1 font-medium text-amber-700 dark:text-amber-300">This is not your real financial data.</span>
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              variant="outline"
              className="border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/30"
              onClick={() => {
                setConfirmDialog({
                  open: true,
                  title: 'Clear Sample Data',
                  description: 'Remove all sample holdings and legacy category mappings, then exit demo mode. Your real portfolio (if any) will remain unchanged.',
                  onConfirm: () => {
                    disableSampleMode();
                    setConfirmDialog(prev => ({ ...prev, open: false }));
                    setAlertDialog({
                      open: true,
                      title: 'Sample Data Cleared',
                      description: 'Sample portfolio has been removed. You can now add your real financial data.',
                    });
                  },
                });
              }}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              Clear Sample Data
            </Button>
          </CardContent>
        </Card>
      )}

      <Card className="border-none shadow-sm rounded-2xl">
        <CardHeader>
          <CardTitle>Data Portability</CardTitle>
          <CardDescription>Export your portfolio data as a portable JSON file, or restore from a previous export.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={handleExportData}>
              <Download className="mr-2 h-4 w-4" />
              Export Data (JSON)
            </Button>
            <input
              type="file"
              accept=".json"
              className="hidden"
              ref={importJsonFileRef}
              onChange={handleImportJsonFile}
            />
            <Button variant="outline" onClick={() => importJsonFileRef.current?.click()}>
              <FileJson className="mr-2 h-4 w-4" />
              Import Data (JSON)
            </Button>
          </div>

          {importPreview && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
              <div>
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Import Preview</h4>
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-950">
                    <div className="text-xs text-slate-500 uppercase tracking-wider">Portfolios</div>
                    <div className="mt-1 text-lg font-semibold text-slate-900 dark:text-white">{importPreview.portfolioCount}</div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-950">
                    <div className="text-xs text-slate-500 uppercase tracking-wider">Assets</div>
                    <div className="mt-1 text-lg font-semibold text-slate-900 dark:text-white">{importPreview.assets}</div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-950">
                    <div className="text-xs text-slate-500 uppercase tracking-wider">Connected Accounts</div>
                    <div className="mt-1 text-lg font-semibold text-slate-900 dark:text-white">{importPreview.connectedAccounts}</div>
                  </div>
                </div>
                {importPreview.hasChecklist && (
                  <p className="text-xs text-slate-500 mt-2">Includes onboarding checklist preferences.</p>
                )}
                {importPreview.warnings.length > 0 && (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-200">
                    {importPreview.warnings.map((warning, i) => (
                      <p key={i}>{warning}</p>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white mb-2">Import Mode</h4>
                <div className="flex gap-2">
                  <Button
                    variant={importMode === 'merge' ? 'default' : 'outline'}
                    className={`rounded-full ${importMode === 'merge' ? 'bg-[#00875A] text-white hover:bg-[#007A51]' : ''}`}
                    onClick={() => setImportMode('merge')}
                  >
                    Merge
                  </Button>
                  <Button
                    variant={importMode === 'replace' ? 'default' : 'outline'}
                    className={`rounded-full ${importMode === 'replace' ? 'bg-[#00875A] text-white hover:bg-[#007A51]' : ''}`}
                    onClick={() => setImportMode('replace')}
                  >
                    Replace
                  </Button>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {importMode === 'merge'
                    ? 'Merge adds imported assets and classes alongside your existing portfolio data.'
                    : 'Replace clears your current portfolio and loads only the imported data.'}
                </p>
              </div>

              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-900/40 dark:bg-emerald-950/20 dark:text-emerald-200">
                Your export may contain financial holdings data. Store it safely.
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  className="rounded-full bg-[#00875A] text-white hover:bg-[#007A51]"
                  onClick={() => {
                    setConfirmDialog({
                      open: true,
                      title: `${importMode === 'replace' ? 'Replace' : 'Merge'} Portfolio Data`,
                      description: `This will ${importMode === 'replace' ? 'replace your current portfolio' : 'merge into your current portfolio'} with ${importPreview.assets} holdings. Continue?`,
                      onConfirm: () => {
                        setConfirmDialog(prev => ({ ...prev, open: false }));
                        handleConfirmImport();
                      },
                    });
                  }}
                >
                  <Upload className="mr-2 h-4 w-4" />
                  Apply Import
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setImportPreview(null);
                    setImportPayloadData(null);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-200">
            Your export may contain financial holdings data. Store it safely.
          </div>
        </CardContent>
      </Card>

      <Card className="border-none shadow-sm rounded-2xl">
        <CardHeader>
          <CardTitle>Danger Zone</CardTitle>
          <CardDescription>Erase imported holdings if you need to reset the portfolio data.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="destructive" onClick={() => {
            setConfirmDialog({
              open: true,
              title: 'Erase All Holdings',
              description: 'Are you sure you want to erase ALL holdings? This cannot be undone.',
              onConfirm: () => {
                clearAllAssets();
                setConfirmDialog(prev => ({ ...prev, open: false }));
              }
            });
          }}>
            <Trash2 className="mr-2 h-4 w-4" />
            Erase All Holdings
          </Button>
        </CardContent>
      </Card>

      {isSampleMode && (
        <Card className="border-none shadow-sm rounded-2xl border-amber-200 dark:border-amber-900/60">
          <CardHeader>
            <div className="flex items-center gap-2">
              <FlaskConical className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              <CardTitle>Sample Portfolio</CardTitle>
            </div>
            <CardDescription>
              You are currently viewing a sample portfolio for demonstration.
              <span className="block mt-1 font-medium text-amber-700 dark:text-amber-300">This is not your real financial data.</span>
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              variant="outline"
              className="border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/30"
              onClick={() => {
                setConfirmDialog({
                  open: true,
                  title: 'Clear Sample Data',
                  description: 'Remove all sample holdings and legacy category mappings, then exit demo mode. Your real portfolio (if any) will remain unchanged.',
                  onConfirm: () => {
                    disableSampleMode();
                    setConfirmDialog(prev => ({ ...prev, open: false }));
                  },
                });
              }}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              Clear Sample Data
            </Button>
          </CardContent>
        </Card>
      )}
      </div>
      )}

      {activeTab === 'household' && (<>
        <AccountsRoom mode="household" embedded />
        {workspaceMode && (
          <Card className="border-none shadow-sm rounded-2xl mb-4">
            <CardContent className="pt-6">
              <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div className="flex items-start gap-4">
                  <div className={`flex h-10 w-10 items-center justify-center rounded-xl shrink-0 ${
                    workspaceMode === 'hosted'
                      ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400'
                      : 'bg-sky-50 dark:bg-sky-950 text-sky-600 dark:text-sky-400'
                  }`}>
                    {workspaceMode === 'hosted' ? <Globe2 className="h-5 w-5" /> : <Shield className="h-5 w-5" />}
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Workspace Mode: {workspaceMode === 'hosted' ? 'Nexus Hosted' : 'Self-Owned Firebase'}
                    </h3>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                      {workspaceMode === 'hosted'
                        ? 'Your portfolio data is stored in Nexus-hosted infrastructure.'
                        : 'Signed into Nexus. Portfolio data source: your Firebase project. Self-owned data routing requires additional configuration.'}
                    </p>
                  </div>
                </div>
                <Button
                  variant="outline"
                  onClick={handleResetWorkspace}
                  disabled={workspaceResetBusy}
                  className="shrink-0 rounded-full"
                >
                  <RotateCw className="h-4 w-4 mr-1.5" />
                  Reset / Change Mode
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

      <Card id="member-access" className="border-none shadow-sm rounded-2xl mb-6">
        <CardHeader className="flex flex-row items-start justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Shield className="h-5 w-5 text-slate-700 dark:text-slate-300" />
              <CardTitle>Workspace access</CardTitle>
            </div>
            <CardDescription>Authorized Google accounts that can access and edit this shared Firebase portfolio.</CardDescription>
          </div>
          <div className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-slate-600">
            Your role: {currentUserRole || 'viewer'}
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-3">
            {members.length > 0 ? members.map((member) => (
              <div key={member.email} className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-4 md:flex-row md:items-center md:justify-between dark:border-slate-800 dark:bg-slate-950">
                <div>
                  <div className="font-medium text-slate-900 dark:text-white">{member.email}</div>
                  <div className="text-sm text-slate-500">Role: {member.role}</div>
                </div>
                <Button
                  variant="outline"
                  onClick={() => void removeMember(member.email)}
                  disabled={currentUserRole !== 'owner'}
                  className="rounded-full"
                >
                  <UserX className="mr-2 h-4 w-4" />
                  Remove
                </Button>
              </div>
            )) : (
              <p className="text-sm text-slate-500">No authorized members yet.</p>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <UserPlus className="h-4 w-4" />
              Invite by Email
            </div>
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_180px_auto]">
              <Input
                value={inviteEmail}
                onChange={(event) => setInviteEmail(event.target.value)}
                placeholder="partner@example.com"
                disabled={currentUserRole !== 'owner'}
              />
              <Select
                value={inviteRole}
                onChange={(event) => setInviteRole(event.target.value as 'owner' | 'partner')}
                disabled={currentUserRole !== 'owner'}
              >
                <option value="partner">Partner</option>
                <option value="owner">Owner</option>
              </Select>
              <Button onClick={() => void handleInvite()} disabled={currentUserRole !== 'owner' || !inviteEmail.trim()} className="rounded-full bg-[#00875A] text-white hover:bg-[#007A51]">
                Add Member
              </Button>
            </div>
            {currentUserRole !== 'owner' && (
              <p className="mt-3 text-sm text-slate-500">Only portfolio owners can change the member list.</p>
            )}
          </div>
        </CardContent>
      </Card>

        <Card id="workspace" className="border-none shadow-sm rounded-2xl mb-6">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Globe2 className="h-5 w-5 text-slate-700 dark:text-slate-300" />
              <CardTitle>Workspace Settings</CardTitle>
            </div>
            <CardDescription>Configure how your portfolio identifies itself and what defaults to use across the app.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-5 md:grid-cols-2">
              <div className="space-y-2">
                <label className="text-sm font-medium text-slate-900 dark:text-white">Workspace / Portfolio Name</label>
                <Input
                  value={workspaceForm.workspaceName}
                  onChange={(event) => setWorkspaceForm((prev) => ({ ...prev, workspaceName: event.target.value }))}
                  placeholder="e.g. Family Wealth Tracker"
                />
                <p className="text-xs text-slate-500">Shown in the header and portfolio selector when set.</p>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-slate-900 dark:text-white">Primary Country / Region</label>
                <Select
                  value={workspaceForm.primaryRegion}
                  onChange={(event) => setWorkspaceForm((prev) => ({ ...prev, primaryRegion: event.target.value }))}
                >
                  <option value="Canada">Canada</option>
                  <option value="India">India</option>
                  <option value="US">United States</option>
                  <option value="Global">Global</option>
                </Select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-slate-900 dark:text-white">Household / Family Label</label>
                <Input
                  value={workspaceForm.householdLabel}
                  onChange={(event) => setWorkspaceForm((prev) => ({ ...prev, householdLabel: event.target.value }))}
                  placeholder="e.g. The Smith Family"
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-slate-900 dark:text-white">Default Market Preference</label>
                <Select
                  value={workspaceForm.defaultMarketPreference}
                  onChange={(event) => setWorkspaceForm((prev) => ({ ...prev, defaultMarketPreference: event.target.value as 'India' | 'Canada' | 'US' | 'Global' }))}
                >
                  <option value="Canada">Canada</option>
                  <option value="India">India</option>
                  <option value="US">United States</option>
                  <option value="Global">Global</option>
                </Select>
              </div>
            </div>
            <div className="flex flex-wrap gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
              <Button onClick={() => void saveWorkspacePreferences()} className="rounded-full bg-[#00875A] text-white hover:bg-[#007A51]">
                Save Workspace Settings
              </Button>
              <Button variant="outline" onClick={resetWorkspacePreferences} className="rounded-full">
                <RotateCw className="h-4 w-4 mr-1.5" />
                Reset to Defaults
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="border-none shadow-sm rounded-2xl border-red-200 dark:border-red-900/50">
          <CardHeader>
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400" />
              <CardTitle className="text-red-600 dark:text-red-400">Danger Zone</CardTitle>
            </div>
            <CardDescription>Irreversible actions that affect your entire Nexus account.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-2xl border border-red-200 bg-red-50 p-4 dark:border-red-900/40 dark:bg-red-950/20">
              <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-red-800 dark:text-red-200">Delete Account</h3>
                  <p className="text-sm text-red-700 dark:text-red-300">
                    Permanently delete your Nexus account and all associated data. This will:
                  </p>
                  <ul className="list-disc pl-5 text-sm text-red-700 dark:text-red-300 space-y-1">
                    <li>Remove all portfolio data, connected accounts, and API credentials from our servers</li>
                    <li>Delete your personal portfolio, also for anyone you invited to it</li>
                    <li>Remove you from any other shared portfolio; if you are its only owner, another member becomes the owner</li>
                    <li>Delete your Firebase Auth account (you will need a new account to use Nexus again)</li>
                    <li>Reset all local browser preferences and setup choices</li>
                  </ul>
                  <p className="text-sm font-semibold text-red-800 dark:text-red-200">This action is permanent and cannot be undone.</p>
                </div>
                <Button
                  variant="destructive"
                  onClick={() => {
                    setDeleteConfirmText('');
                    setDeleteError(null);
                    setDeleteDialogOpen(true);
                  }}
                  className="rounded-full shrink-0"
                  data-testid="delete-account-button"
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Delete Account
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <Dialog open={deleteDialogOpen} onOpenChange={(open) => { if (!isDeletingAccount) setDeleteDialogOpen(open); }}>
          <DialogHeader>
            <DialogTitle>Delete Account</DialogTitle>
            <DialogDescription>
              This will permanently delete all your Nexus data. Type <strong>{user?.email || 'DELETE'}</strong> to confirm.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            {deleteError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-300">
                {deleteError}
              </div>
            )}
            <div className="space-y-2">
              <label className="text-sm font-medium">Type {user?.email || 'DELETE'} to confirm</label>
              <Input
                value={deleteConfirmText}
                onChange={(event) => setDeleteConfirmText(event.target.value)}
                placeholder={user?.email || 'DELETE'}
                data-testid="delete-confirm-input"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => { setDeleteDialogOpen(false); setDeleteError(null); }} disabled={isDeletingAccount}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={deleteConfirmText.trim() !== (user?.email || 'DELETE') || isDeletingAccount}
                onClick={() => void handleDeleteAccount()}
                data-testid="delete-confirm-button"
              >
                {isDeletingAccount ? 'Deleting...' : 'Permanently Delete Account'}
              </Button>
            </div>
          </div>
        </Dialog>
      </>
      )}

      {activeTab === 'connections' && (
        <div id="integrations" className="space-y-6">
          <div className="mb-6">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Integrations</h2>
                <p className="text-slate-500 dark:text-slate-400">Connect cloud accounts to enrich Nexus with external financial context.</p>
              </div>
              {onStartSetupWizard && (
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-full h-9 px-3 text-xs border-[#00875A]/30 text-[#00875A] hover:bg-[#00875A]/10 dark:border-emerald-800 dark:text-emerald-400 shrink-0"
                  onClick={onStartSetupWizard}
                  data-testid="settings-launch-wizard"
                >
                  <Wand2 className="h-3.5 w-3.5 mr-1" />
                  Guided Setup
                </Button>
              )}
            </div>
          </div>

          <PriceSheetCard />

          <SetupHealthCard />

          <ProviderCapabilityMatrix />

          <Card className="border-none shadow-sm rounded-2xl">
            <CardHeader>
              <div className="flex items-center gap-2">
                <Link2 className="h-5 w-5 text-slate-700 dark:text-slate-300" />
                <CardTitle>Connected Accounts</CardTitle>
              </div>
              <CardDescription>Cloud-backed, read-only broker sync. Connected holdings are source-managed and synced across devices.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
                <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                  <div className="space-y-3">
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wide ${
                        upstox?.status === 'connected'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                          : upstox?.status === 'syncing' || upstox?.status === 'connecting'
                            ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/40 dark:text-sky-200'
                            : upstox?.status === 'revoked' || upstox?.status === 'reconnect_needed'
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                              : upstox?.status === 'error'
                                ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200'
                                : 'bg-slate-100 text-slate-700 dark:bg-slate-900 dark:text-slate-300'
                      }`}>
                        <Cloud className={`h-3 w-3 ${upstox?.status === 'connected' ? 'text-emerald-600' : ''}`} />
                        {(upstox?.status || 'disconnected').replace('_', ' ')}
                      </span>
                      {upstox?.status === 'connected' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-medium text-sky-700 dark:bg-sky-950/30 dark:text-sky-300">
                          <Cloud className="h-3 w-3" />
                          Cloud-connected
                        </span>
                      )}
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        Last synced: {formatTimestamp(upstox?.lastSyncAt)}
                      </span>
                    </div>

                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">Upstox</div>
                      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                        {upstox?.status === 'connected'
                          ? `${upstox.displayName || 'Upstox account'} is connected. Holdings and positions are synced as read-only cloud snapshots.`
                          : upstox?.status === 'reconnect_needed'
                            ? 'Upstox ends every session at 3:30 AM India time. Your last synced holdings stay in your totals until you reconnect.'
                            : 'Connect Upstox to sync holdings and positions into your cloud-backed Nexus account. Nexus redirects you to Upstox for secure login/consent.'}
                      </p>
                    </div>

                    {upstox?.status === 'connected' && (
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <Shield className="h-3.5 w-3.5 text-emerald-500" />
                        Source-managed data — prices and values are synced from Upstox; metadata is overridable
                      </div>
                    )}

                    {connectedAccountsError ? (
                      <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900/40 dark:bg-rose-950/20 dark:text-rose-300">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{connectedAccountsError}</span>
                      </div>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {!upstox || upstox.status === 'disconnected' || upstox.status === 'error' || upstox.status === 'revoked' || upstox.status === 'reconnect_needed' ? (
                      <Button onClick={connectUpstox} disabled={connectedAccountsLoading} className="rounded-full bg-[#00875A] text-white hover:bg-[#007A51]">
                        {upstox?.status === 'reconnect_needed' ? 'Reconnect Upstox' : 'Connect Upstox'}
                      </Button>
                    ) : null}

                    {upstox?.status === 'connected' ? (
                      <>
                        <Button variant="outline" onClick={() => void refreshUpstox()} disabled={connectedAccountsLoading} className="rounded-full">
                          <RefreshCw className={`mr-2 h-4 w-4 ${connectedAccountsLoading ? 'animate-spin' : ''}`} />
                          Refresh
                        </Button>
                        <Button variant="outline" onClick={connectUpstox} disabled={connectedAccountsLoading} className="rounded-full">
                          Reconnect
                        </Button>
                        <Button
                          variant="outline"
                          className="rounded-full"
                          onClick={() => upstoxHoldings.length > 0 && setOverrideModal({
                            open: true,
                            holdingId: upstoxHoldings[0].id,
                            holdingName: upstoxHoldings[0].securityName,
                            currentLabel: upstoxHoldings[0].override?.customLabel,
                            currentOwner: upstoxHoldings[0].override?.ownerOverride,
                            currentAssetClass: upstoxHoldings[0].override?.assetClassOverride,
                            currentNotes: upstoxHoldings[0].override?.notes,
                          })}
                          disabled={upstoxHoldings.length === 0}
                        >
                          <Edit3 className="mr-2 h-4 w-4" />
                          Override
                        </Button>
                        <Button variant="outline" onClick={() => void disconnectUpstox()} disabled={connectedAccountsLoading} className="rounded-full">
                          <Unlink2 className="mr-2 h-4 w-4" />
                          Disconnect
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>
              </div>

              {upstox?.status === 'connected' ? (
                <div className="space-y-4">
                  <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">Connected Holdings</div>
                      <div className="mt-2 text-2xl font-semibold text-slate-900 dark:text-white">{upstox.holdingsSummary.totalHoldingsCount}</div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">Open Positions</div>
                      <div className="mt-2 text-2xl font-semibold text-slate-900 dark:text-white">{upstox.holdingsSummary.totalPositionsCount}</div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">Connected Accounts</div>
                      <div className="mt-2 text-2xl font-semibold text-slate-900 dark:text-white">{upstox.accounts.length}</div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">Recent Sync</div>
                      <div className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">{upstox.syncRuns?.[0]?.status || 'n/a'}</div>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
                    <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Market Value By Currency</h3>
                    <div className="mt-3 space-y-2">
                      {upstox.holdingsSummary.totalMarketValueByCurrency.length > 0 ? (
                        upstox.holdingsSummary.totalMarketValueByCurrency.map((entry) => (
                          <div key={entry.currency} className="flex items-center justify-between text-sm">
                            <span className="text-slate-500 dark:text-slate-400">{entry.currency}</span>
                            <span className="font-semibold text-slate-900 dark:text-white">{entry.value.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                          </div>
                        ))
                      ) : (
                        <p className="text-sm text-slate-500 dark:text-slate-400">No market value returned yet.</p>
                      )}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
                    <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Accounts</h3>
                    <div className="mt-3 space-y-2">
                      {upstox.accounts.length > 0 ? upstox.accounts.map((account) => (
                        <div key={account.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 px-3 py-2 text-sm dark:border-slate-800">
                          <div>
                            <div className="font-medium text-slate-900 dark:text-white">{account.accountName}</div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">{account.currency}</div>
                          </div>
                          <div className="text-right">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {(account.marketValue || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">Market value</div>
                          </div>
                        </div>
                      )) : (
                        <p className="text-sm text-slate-500 dark:text-slate-400">No account snapshots available yet.</p>
                      )}
                    </div>
                  </div>

                  <SyncHistoryPanel
                    syncRuns={upstox.syncRuns}
                    loading={connectedAccountsLoading}
                    onRefresh={() => void refreshUpstox()}
                  />
                </div>
              ) : null}

              <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Member Integration Views</h3>
                  <Button variant="outline" className="rounded-full" onClick={() => void refreshSharedIntegrations()} disabled={connectedAccountsLoading}>
                    <RefreshCw className="mr-2 h-4 w-4" />
                    Refresh team
                  </Button>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {integrationMembersView.map((member) => (
                    <Button
                      key={`member-tab-${member.key}`}
                      variant={selectedIntegrationMember?.key === member.key ? 'default' : 'outline'}
                      className={`rounded-full ${selectedIntegrationMember?.key === member.key ? 'bg-[#00875A] text-white hover:bg-[#007A51]' : ''}`}
                      onClick={() => setSelectedIntegrationMemberKey(member.key)}
                    >
                      {member.label}
                      {member.uid === user?.uid ? ' (you)' : ''}
                    </Button>
                  ))}
                </div>

                {selectedIntegrationMember ? (
                  <div className="mt-4 space-y-3 rounded-xl border border-slate-100 p-3 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-white">
                          {selectedIntegrationMember.label}
                          {selectedMemberIsSelf ? ' (you)' : ''}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">{selectedIntegrationMember.role}</div>
                      </div>
                    </div>

                    {!selectedIntegrationMember.uid ? (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-200">
                        This member has not logged into Nexus yet. Ask them to sign in once to activate personal integration setup.
                      </div>
                    ) : !selectedMemberIsSelf && !selectedSharedIntegration ? (
                      <HouseholdPendingNote emails={[selectedIntegrationMember.label]} />
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700 dark:bg-slate-900 dark:text-slate-300">
                            Upstox: {selectedSharedIntegration?.upstox.status.status || 'disconnected'}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700 dark:bg-slate-900 dark:text-slate-300">
                            Splitwise: {selectedSharedIntegration?.splitwise.status.status || 'disconnected'}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {selectedMemberIsSelf ? (
                            <>
                              <Button variant="outline" className="rounded-full" onClick={() => void refreshUpstox()} disabled={connectedAccountsLoading}>
                                <RefreshCw className="mr-2 h-4 w-4" />
                                Refresh My Upstox
                              </Button>
                              <Button variant="outline" className="rounded-full" onClick={() => void refreshSplitwise()} disabled={splitwiseLoading}>
                                <RefreshCw className="mr-2 h-4 w-4" />
                                Refresh My Splitwise
                              </Button>
                            </>
                          ) : null}

                          {selectedMemberCanBeManagedByOwner && selectedIntegrationMember.uid ? (
                            <>
                              <Button
                                variant="outline"
                                className="rounded-full"
                                disabled={Boolean(teamIntegrationBusyKey)}
                                onClick={() => void handleRefreshTeamIntegration('upstox', selectedIntegrationMember.uid!)}
                              >
                                Refresh Upstox
                              </Button>
                              <Button
                                variant="outline"
                                className="rounded-full"
                                disabled={Boolean(teamIntegrationBusyKey)}
                                onClick={() => void handleRefreshTeamIntegration('splitwise', selectedIntegrationMember.uid!)}
                              >
                                Refresh Splitwise
                              </Button>
                              <Button
                                variant="outline"
                                className="rounded-full"
                                disabled={Boolean(teamIntegrationBusyKey)}
                                onClick={() => void handleDisconnectTeamIntegration('upstox', selectedIntegrationMember.uid!)}
                              >
                                Disconnect Upstox
                              </Button>
                              <Button
                                variant="outline"
                                className="rounded-full"
                                disabled={Boolean(teamIntegrationBusyKey)}
                                onClick={() => void handleDisconnectTeamIntegration('splitwise', selectedIntegrationMember.uid!)}
                              >
                                Disconnect Splitwise
                              </Button>
                            </>
                          ) : null}
                        </div>

                        {!selectedMemberIsSelf ? (
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Connecting/reconnecting for this member still requires their own login credentials and consent.
                          </p>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : null}

                <div className="mt-2">
                  {integrationMembersView.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-slate-400">No portfolio members found yet.</p>
                  ) : null}
                </div>
              </div>

              <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                <div className="font-semibold text-slate-800 dark:text-slate-100">Future integrations</div>
                <div className="mt-2">Groww: Requires paid Groww Trading API subscription; not enabled in this build.</div>
                <div className="mt-1">Canada Bank Aggregation: Planned; no live free production-safe aggregator is enabled in this build.</div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-none shadow-sm rounded-2xl">
            <CardHeader>
              <div className="flex items-center gap-2">
                <Link2 className="h-5 w-5 text-slate-700 dark:text-slate-300" />
                <CardTitle>Splitwise</CardTitle>
              </div>
              <CardDescription>Connect your Splitwise account to show shared-expense balances in Nexus.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
                <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                  <div className="space-y-2">
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wide ${
                        splitwiseStatus === 'connected'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                          : splitwiseStatus === 'reconnect_needed'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                          : splitwiseStatus === 'revoked'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                            : splitwiseStatus === 'error'
                              ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200'
                              : 'bg-slate-100 text-slate-700 dark:bg-slate-900 dark:text-slate-300'
                      }`}>
                        <Cloud className={`h-3 w-3 ${splitwiseStatus === 'connected' ? 'text-emerald-600' : ''}`} />
                        {splitwiseStatus.replace('_', ' ')}
                      </span>
                      {splitwiseStatus === 'connected' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-medium text-sky-700 dark:bg-sky-950/30 dark:text-sky-300">
                          <Cloud className="h-3 w-3" />
                          Cloud-connected
                        </span>
                      )}
                      {splitwiseSummary?.lastSyncAt ? (
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          Last synced: {formatTimestamp(splitwiseSummary.lastSyncAt)}
                        </span>
                      ) : null}
                    </div>

                    {splitwiseSummary?.profile ? (
                      <div className="flex items-center gap-3">
                        {splitwiseSummary.profile.pictureUrl ? (
                          <img
                            src={splitwiseSummary.profile.pictureUrl}
                            alt="Splitwise profile"
                            className="h-10 w-10 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                          />
                        ) : (
                          <div className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-slate-100 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                            {(splitwiseSummary.profile.firstName || 'S').charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-white">
                            {[splitwiseSummary.profile.firstName, splitwiseSummary.profile.lastName].filter(Boolean).join(' ') || 'Splitwise User'}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">{splitwiseSummary.profile.email || 'No email available'}</div>
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm text-slate-600 dark:text-slate-300">
                        Connect Splitwise to display balances by currency, group-level balances, and recent expenses in this shared cloud account.
                      </p>
                    )}

                    {splitwiseStatus === 'connected' && (
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <Shield className="h-3.5 w-3.5 text-emerald-500" />
                        Source-managed expense data — balances are synced from Splitwise; metadata is overridable
                      </div>
                    )}

                    {splitwiseError ? (
                      <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900/40 dark:bg-rose-950/20 dark:text-rose-300">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{splitwiseError}</span>
                      </div>
                    ) : null}

                    {splitwiseStatus === 'connecting' ? (
                      <p className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                        <RefreshCw className="h-4 w-4 animate-spin" />
                        Opening Splitwise authorization...
                      </p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {(splitwiseStatus === 'disconnected' || splitwiseStatus === 'error' || splitwiseStatus === 'revoked' || splitwiseStatus === 'reconnect_needed') ? (
                      <Button
                        onClick={connectSplitwise}
                        disabled={splitwiseLoading}
                        className="rounded-full bg-[#00875A] text-white hover:bg-[#007A51]"
                      >
                        Connect Splitwise
                      </Button>
                    ) : null}

                    {splitwiseStatus === 'connecting' ? (
                      <Button disabled className="rounded-full bg-[#00875A] text-white">
                        <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                        Connecting...
                      </Button>
                    ) : null}

                    {splitwiseStatus === 'connected' ? (
                      <>
                        <Button variant="outline" onClick={() => void refreshSplitwise()} disabled={splitwiseLoading} className="rounded-full">
                          <RefreshCw className={`mr-2 h-4 w-4 ${splitwiseLoading ? 'animate-spin' : ''}`} />
                          Refresh
                        </Button>
                        <Button variant="outline" onClick={connectSplitwise} disabled={splitwiseLoading} className="rounded-full">
                          Reconnect
                        </Button>
                        <Button variant="outline" onClick={() => void disconnectSplitwise()} disabled={splitwiseLoading} className="rounded-full">
                          <Unlink2 className="mr-2 h-4 w-4" />
                          Disconnect
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>
              </div>

              {splitwiseStatus === 'connected' && splitwiseSummary ? (
                <details className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950">
                  <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold text-slate-900 dark:text-white [&::-webkit-details-marker]:hidden">
                    Splitwise details (click to expand)
                  </summary>
                  <div className="space-y-6 border-t border-slate-200 p-4 dark:border-slate-800">
                    <div>
                      <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Converted Net (Primary)</h3>
                      <div className="mt-3 grid gap-4 md:grid-cols-2">
                        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900">
                          <div className="text-sm font-semibold text-slate-900 dark:text-white">Net in {primaryCurrency}</div>
                          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white">
                            {formatMoney(splitwiseConvertedNet.value, primaryCurrency)}
                          </div>
                          {splitwiseConvertedNet.missingCurrencies.length > 0 ? (
                            <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                              Missing FX for {splitwiseConvertedNet.missingCurrencies.join(', ')} {'->'} {primaryCurrency}. Those amounts are excluded.
                            </p>
                          ) : (
                            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                              All Splitwise net balances were converted to your primary currency.
                            </p>
                          )}
                        </div>
                        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900">
                          <div className="text-sm font-semibold text-slate-900 dark:text-white">Original Breakdown</div>
                          <div className="mt-2 space-y-1">
                            {splitwiseNetBalances.length > 0 ? (
                              splitwiseNetBalances.map((entry) => (
                                <div key={`breakdown-${entry.currency}`} className="flex items-center justify-between text-sm">
                                  <span className="text-slate-500 dark:text-slate-400">{entry.currency}</span>
                                  <span className="font-semibold text-slate-900 dark:text-white">{formatCurrencyAmount(entry)}</span>
                                </div>
                              ))
                            ) : (
                              <p className="text-sm text-slate-500 dark:text-slate-400">No non-zero balances available.</p>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div>
                      <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Splitwise Balances (Original)</h3>
                      <div className="mt-3 grid gap-4 md:grid-cols-3">
                        {[
                          ['Owes', splitwiseOwesBalances],
                          ['Owed', splitwiseOwedBalances],
                          ['Net', splitwiseNetBalances],
                        ].map(([title, values]) => (
                          <div key={title} className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900">
                            <div className="text-sm font-semibold text-slate-900 dark:text-white">{title}</div>
                            <div className="mt-2 space-y-1">
                              {(values as CurrencyAmount[]).length > 0 ? (
                                (values as CurrencyAmount[]).map((entry) => (
                                  <div key={`${title}-${entry.currency}`} className="flex items-center justify-between text-sm">
                                    <span className="text-slate-500 dark:text-slate-400">{entry.currency}</span>
                                    <span className="font-semibold text-slate-900 dark:text-white">{formatCurrencyAmount(entry)}</span>
                                  </div>
                                ))
                              ) : (
                                <p className="text-sm text-slate-500 dark:text-slate-400">No non-zero balances in this section.</p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Groups</h3>
                      <div className="mt-3 grid gap-4 md:grid-cols-2">
                        {splitwiseGroupsWithBalances.length > 0 ? (
                          splitwiseGroupsWithBalances.map((group) => (
                            <div key={group.id} className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
                              <div className="flex items-start justify-between gap-3">
                                <div>
                                  <div className="text-sm font-semibold text-slate-900 dark:text-white">{group.name}</div>
                                  <div className="text-xs text-slate-500 dark:text-slate-400">Members: {group.memberCount}</div>
                                </div>
                                <div className="text-xs text-slate-500 dark:text-slate-400">
                                  {group.updatedAt ? new Date(group.updatedAt).toLocaleDateString() : 'No update time'}
                                </div>
                              </div>
                              <div className="mt-3 space-y-1">
                                {group.balances.map((entry) => (
                                  <div key={`${group.id}-${entry.currency}`} className="flex items-center justify-between text-sm">
                                    <span className="text-slate-500 dark:text-slate-400">{entry.currency}</span>
                                    <span className="font-semibold text-slate-900 dark:text-white">{formatCurrencyAmount(entry)}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))
                        ) : (
                          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                            No non-zero group balances available.
                          </div>
                        )}
                      </div>
                    </div>

                    <div>
                      <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Recent Expenses</h3>
                      <div className="mt-3 space-y-2">
                        {splitwiseRecentExpenses.length > 0 ? (
                          splitwiseRecentExpenses.map((expense) => (
                            <div key={expense.id} className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
                              <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                                <div>
                                  <div className="text-sm font-semibold text-slate-900 dark:text-white">{expense.description}</div>
                                  <div className="text-xs text-slate-500 dark:text-slate-400">
                                    {expense.groupName || 'No group'}{expense.createdBy ? ` • by ${expense.createdBy}` : ''}
                                  </div>
                                </div>
                                <div className="text-right">
                                  <div className="text-sm font-semibold text-slate-900 dark:text-white">{expense.cost} {expense.currencyCode || ''}</div>
                                  <div className="text-xs text-slate-500 dark:text-slate-400">{new Date(expense.date).toLocaleDateString()}</div>
                                </div>
                              </div>
                            </div>
                          ))
                        ) : (
                          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                            No non-zero recent expenses returned for this account.
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </details>
              ) : null}
            </CardContent>
          </Card>

          <SetupHistoryPanel
            events={setupEvents}
            onClear={() => { clearSetupHistory(); refreshSetupHistory(); }}
          />
        </div>
      )}

        </div>
      </div>

      <Dialog open={confirmDialog.open} onOpenChange={(open) => setConfirmDialog(prev => ({ ...prev, open }))}>
        <DialogHeader>
          <DialogTitle>{confirmDialog.title}</DialogTitle>
          <DialogDescription>{confirmDialog.description}</DialogDescription>
        </DialogHeader>
        {confirmDialog.title === 'Replace Live Portfolio' ? (
          <div className="mt-4 space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Type REPLACE to confirm</label>
              <Input value={replaceConfirmText} onChange={(event) => setReplaceConfirmText(event.target.value)} placeholder="REPLACE" />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmDialog(prev => ({ ...prev, open: false }))}>Cancel</Button>
              <Button variant="destructive" disabled={replaceConfirmText.trim() !== 'REPLACE' || isReplacingCloud} onClick={() => void handleReplaceCloudPortfolio()}>
                {isReplacingCloud ? 'Replacing...' : 'Replace Live Data'}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="outline" onClick={() => setConfirmDialog(prev => ({ ...prev, open: false }))}>Cancel</Button>
            <Button variant="destructive" onClick={confirmDialog.onConfirm}>Confirm</Button>
          </div>
        )}
      </Dialog>

      <Dialog open={alertDialog.open} onOpenChange={(open) => setAlertDialog(prev => ({ ...prev, open }))}>
        <DialogHeader>
          <DialogTitle>{alertDialog.title}</DialogTitle>
          <DialogDescription>{alertDialog.description}</DialogDescription>
        </DialogHeader>
        <div className="flex justify-end mt-4">
          <Button onClick={() => setAlertDialog(prev => ({ ...prev, open: false }))}>OK</Button>
        </div>
      </Dialog>

      <AddAssetClassModal 
        open={isAssetClassModalOpen} 
        onOpenChange={setIsAssetClassModalOpen} 
        classToEdit={classToEdit} 
      />
      <ScreenshotImportModal
        open={isScreenshotModalOpen}
        onOpenChange={setIsScreenshotModalOpen}
      />
      <ConnectedHoldingOverrideModal
        open={overrideModal.open}
        onOpenChange={(open) => setOverrideModal((prev) => ({ ...prev, open }))}
        holdingId={overrideModal.holdingId}
        holdingName={overrideModal.holdingName}
        currentLabel={overrideModal.currentLabel}
        currentOwner={overrideModal.currentOwner}
        currentAssetClass={overrideModal.currentAssetClass}
        currentNotes={overrideModal.currentNotes}
        onSaved={() => void refreshUpstox()}
      />
    </div>
  );
}
