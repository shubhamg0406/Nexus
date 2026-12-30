import React, { useRef } from 'react';
import Papa from 'papaparse';
import { usePortfolio } from '../store/PortfolioContext';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from './ui/card';
import { Download, Upload, Trash2, PieChart, TrendingUp, Plus, RefreshCw, UserPlus, Shield, UserX, Globe2, RotateCw, FileJson, FlaskConical, Wand2, AlertTriangle } from 'lucide-react';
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
import { downloadCsv, exportList } from '../lib/holdingsCsv';
import type { ListCountry } from '../lib/holdingsCsv';
import { GoogleDriveSync } from './GoogleDriveSync';
import { useSampleMode } from '../lib/samplePortfolio';
import { Asset, AssetClassDef, getAllAssetClasses, getAllAssets, getSetting } from '../store/db';
import { Dialog, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';
import { DEFAULT_PRICE_PROVIDER_SETTINGS, PriceProvider, PriceProviderSettings } from '../lib/api';
import { AddAssetClassModal } from './AddAssetClassModal';
import { AiSettingsCard } from './AiSettingsCard';
import { ProviderCredentialsSection } from './ProviderCredentialsSection';
import { AssetClassLogo } from '../lib/assetClassBranding';
import { SYSTEM_ASSET_CLASSES } from '../lib/systemAssetClasses';
import { Input } from './ui/input';
import { Select } from './ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { DEFAULT_BROKER_CONNECTIONS, DEFAULT_USER_PROVIDER_OVERRIDES, DEFAULT_WORKSPACE_PREFERENCES, type BrokerConnectionConfig, type UserBrokerConnections, type UserProviderOverrides, type WorkspacePreferences } from '../store/userPreferences';
import { useAuth } from '../store/AuthContext';
import { useConnectedAccounts } from '../store/ConnectedAccountsContext';
import { SetupHealthCard } from './SetupHealthCard';
import { ProviderCapabilityMatrix } from './ProviderCapabilityMatrix';
import { getWorkspaceOwnership, resetWorkspaceOwnership, type WorkspaceMode } from '../store/workspaceOwnership';
import { deleteAccount as deleteAccountApi, DeleteAccountError } from '../lib/accountApi';
import { signOut } from 'firebase/auth';
import { auth as hostedAuth } from '../lib/firebase';
import { SetupHistoryPanel } from './SetupHistoryPanel';
import { recordEvent, getSetupHistory, clearSetupHistory, type SetupEvent } from '../store/setupHistory';
import { AccountsRoom } from './AccountsRoom';

export type SettingsSection = 'household' | 'accounts-limits' | 'preferences' | 'manage-members' | 'price-providers' | 'asset-classes-overview' | 'price-updates' | 'data-management' | 'cloud-sync' | 'workspace';
type SettingsTab = 'household' | 'accounts' | 'preferences' | 'data' | 'advanced';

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
    default:
      return 'household';
  }
}

export function Settings({ initialSection, onStartSetupWizard }: { initialSection?: SettingsSection; onStartSetupWizard?: () => void } = {}) {
  const showDeveloperMigrationTools =
    typeof window !== 'undefined' &&
    (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
  const {
    importAssetClasses,
    replaceCloudPortfolio,
    removeAssetClass,
    clearAllAssets,
    dailyTotals,
    clearAllAssetClasses,
    assets,
    assetClasses,
    refreshPrices,
    isRefreshing,
    baseCurrency,
    primaryCurrency,
    secondaryCurrency,
    setPortfolioCurrencies,
    sharedPriceProviderSettings,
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
    setImportProgress,
    workspacePreferences,
    updateWorkspacePreferences,
  } = usePortfolio();
  const { user } = useAuth();
  const { upstox } = useConnectedAccounts();
  const { isSampleMode, sampleData, disableSampleMode } = useSampleMode();
  const displayAssets = isSampleMode ? sampleData.assets : assets;
  const displayAssetClasses = isSampleMode ? sampleData.assetClasses : assetClasses;

  const classesFileRef = useRef<HTMLInputElement>(null);
  const importJsonFileRef = useRef<HTMLInputElement>(null);

  // Data portability state
  const [importPreview, setImportPreview] = React.useState<ImportPreview | null>(null);
  const [importMode, setImportMode] = React.useState<ImportMode>('merge');
  const [importPayloadData, setImportPayloadData] = React.useState<NexusExportData | null>(null);

  const [confirmDialog, setConfirmDialog] = React.useState<{ open: boolean, title: string, description: string, option?: string, onConfirm: (isOptionOn: boolean) => void }>({ open: false, title: '', description: '', onConfirm: () => {} });
  const [alertDialog, setAlertDialog] = React.useState<{ open: boolean, title: string, description: string }>({ open: false, title: '', description: '' });
  const [isAssetClassModalOpen, setIsAssetClassModalOpen] = React.useState(false);
  const [classToEdit, setClassToEdit] = React.useState<AssetClassDef | null>(null);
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

  const exportHoldings = (country: ListCountry) => {
    // What each person's connections bring in is included, as before.
    const count = assets.filter((asset) => asset.country === country).length;
    if (count === 0) {
      setAlertDialog({ open: true, title: 'Nothing to export', description: `There are no holdings in ${country}.` });
      return;
    }
    downloadCsv(exportList(country, assets), `${country.toLowerCase()}_holdings_export.csv`);
    recordEvent('csv_export_run', `Exported ${count} ${country} holdings as CSV`, 'success');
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
            .filter((row: any) => !['asset class name', 'name'].includes(String(row['Asset Class Name'] || row['Name'] || '').trim().toLowerCase()))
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
      description: 'This will reset the workspace name and currency to their defaults. Your portfolio data is not affected.',
      onConfirm: () => {
        // Values that are no longer shown stay as they are.
        setWorkspaceForm(({ primaryRegion, householdLabel, defaultMarketPreference }) => ({ ...DEFAULT_WORKSPACE_PREFERENCES, primaryRegion, householdLabel, defaultMarketPreference }));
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
          dailyTotals,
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
        dailyTotals: result.dailyTotals,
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
    { id: 'data', label: 'Data & privacy', description: 'Export, backup, deletion' },
    { id: 'advanced', label: 'Advanced', description: 'Price sources, keys and checks' },
  ];

  return (
    <div className="mx-auto max-w-[1180px] pb-12">
      <div className="mb-8 border-b border-slate-200 pb-5 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Settings</h1>
          {isSampleMode && <span className="rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">Sample data</span>}
        </div>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Household, preferences, backup and price sources.</p>
      </div>

      <div className="grid gap-8 md:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-2 md:sticky md:top-24 md:mx-0 md:block md:self-start md:space-y-1 md:overflow-visible md:p-0" aria-label="Settings sections">
          {tabItems.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button key={tab.id} type="button" onClick={() => setActiveTab(tab.id)} aria-current={isActive ? 'page' : undefined} className={`w-auto shrink-0 whitespace-nowrap rounded-md px-3 py-2 text-left transition-colors md:w-full md:whitespace-normal ${isActive ? 'bg-soft text-link dark:bg-soft dark:text-emerald-200' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-900'}`}>
                <div className="text-sm font-semibold">{tab.label}</div>
                <div className="mt-0.5 hidden text-xs opacity-75 md:block">{tab.description}</div>
              </button>
            );
          })}
        </aside>

        <div className="min-w-0">
      {activeTab === 'advanced' && (
        <>
      <div className="mb-6 space-y-6">
        {onStartSetupWizard && <Button variant="outline" onClick={onStartSetupWizard} data-testid="settings-launch-wizard"><Wand2 className="mr-2 h-4 w-4" />Guided setup</Button>}
        <SetupHealthCard />
        <ProviderCapabilityMatrix />
        <SetupHistoryPanel
          events={setupEvents}
          onClear={() => { clearSetupHistory(); refreshSetupHistory(); }}
        />
      </div>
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
              </div>
              <p className="text-sm text-slate-500 dark:text-slate-400">Overview and charts use the reporting currency. Native amounts remain available in holding details and exports.</p>
              <Button disabled={!canEditCurrencies} onClick={() => void saveCurrencyPreferences()} className="rounded-lg bg-action text-white hover:bg-action-strong">Save currency preferences</Button>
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
          <CardTitle>Your holdings as a file</CardTitle>
          <CardDescription>Opens in Excel or Google Sheets. To bring holdings in, use the Update page.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {(['Canada', 'India'] as const).map((country) => (
            <Button key={country} variant="outline" onClick={() => exportHoldings(country)}><Download className="mr-2 h-4 w-4" />{country} holdings (CSV)</Button>
          ))}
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
                {importPreview.savedDays > 0 && (
                  <p className="text-sm text-slate-500 mt-2">Has the totals of {importPreview.savedDays} days. Replace brings them back; Merge keeps the days saved here.</p>
                )}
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
              description: 'Are you sure you want to erase ALL holdings? This cannot be undone. The totals saved for each day, which draw the chart on Home, stay.',
              option: dailyTotals.length > 0 ? 'Erase the saved daily totals too' : undefined,
              onConfirm: (isOptionOn) => {
                void clearAllAssets(isOptionOn);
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
          <ConfirmChoice key={confirmDialog.title} option={confirmDialog.option} onCancel={() => setConfirmDialog(prev => ({ ...prev, open: false }))} onConfirm={confirmDialog.onConfirm} />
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
    </div>
  );
}

function ConfirmChoice({ option, onCancel, onConfirm }: { key?: React.Key; option?: string; onCancel: () => void; onConfirm: (isOptionOn: boolean) => void }) {
  const [isOn, setIsOn] = React.useState(false);
  return (
    <div className="mt-4">
      {option && <label className="mb-4 flex min-h-11 items-center gap-3 text-base"><input type="checkbox" className="h-5 w-5" checked={isOn} onChange={(event) => setIsOn(event.target.checked)} />{option}</label>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
        <Button variant="destructive" onClick={() => onConfirm(isOn)}>Confirm</Button>
      </div>
    </div>
  );
}
