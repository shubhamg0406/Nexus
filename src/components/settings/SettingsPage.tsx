import React, { useEffect, useRef } from 'react';
import type { SettingsPage as PageName } from '../../lib/appNavigation';
import { useSampleMode } from '../../lib/samplePortfolio';
import { useAuth } from '../../store/AuthContext';
import { usePortfolio } from '../../store/PortfolioContext';
import { LINK } from '../view/controls';
import { AdvancedPage, ChecksPage, HistoryPage, KeysPage, StoragePage, ThisDevicePage, UnusedPage } from './AdvancedPages';
import { AssetTypesPage } from './AssetTypesPage';
import { BackupPage } from './BackupPage';
import { ContributionRoomPage } from './ContributionRoomPage';
import { DeleteAccountPage } from './DeleteAccountPage';
import { EstimatePage } from './EstimatePage';
import { joinNames, RowList } from './parts';
import { PeoplePage } from './PeoplePage';
import { PriceSourcesPage } from './PriceSourcesPage';
import { AppearancePage, CurrencyPage, HelpPage } from './SmallPages';

export interface SettingsProps {
  page?: PageName;
  onPage: (page: PageName | undefined) => void;
  isDark: boolean;
  onDark: (isDark: boolean) => void;
  onOpenDocs: () => void;
  /** Left out once everything is set up. */
  onOpenChecklist?: () => void;
  onStartSetupWizard: () => void;
}

/** One short list. Each row opens a page of its own. */
export function SettingsPage({ page, onPage, isDark, onDark, onOpenDocs, onOpenChecklist, onStartSetupWizard }: SettingsProps) {
  const toList = { onBack: () => onPage(undefined) };
  const toAdvanced = { onBack: () => onPage('advanced') };
  switch (page) {
    case 'people': return <PeoplePage {...toList} />;
    case 'contribution-room': return <ContributionRoomPage {...toList} />;
    case 'currency': return <CurrencyPage {...toList} />;
    case 'backup': return <BackupPage {...toList} />;
    case 'appearance': return <AppearancePage isDark={isDark} onDark={onDark} {...toList} />;
    case 'help': return <HelpPage onOpenDocs={onOpenDocs} onOpenChecklist={onOpenChecklist} {...toList} />;
    case 'delete-account': return <DeleteAccountPage {...toList} />;
    case 'advanced': return <AdvancedPage onPage={onPage} onStartSetupWizard={onStartSetupWizard} {...toList} />;
    case 'keys': return <KeysPage {...toAdvanced} />;
    case 'price-sources': return <PriceSourcesPage {...toAdvanced} />;
    case 'asset-types': return <AssetTypesPage {...toAdvanced} />;
    case 'estimate': return <EstimatePage {...toAdvanced} />;
    case 'checks': return <ChecksPage {...toAdvanced} />;
    case 'history': return <HistoryPage {...toAdvanced} />;
    case 'storage': return <StoragePage {...toAdvanced} />;
    case 'this-device': return <ThisDevicePage {...toAdvanced} />;
    case 'unused': return <UnusedPage {...toAdvanced} />;
    default: return <SettingsList isDark={isDark} onPage={onPage} />;
  }
}

/** The row a person came from takes the focus when they come back. */
let lastRow = '';

function SettingsList({ isDark, onPage }: Pick<SettingsProps, 'isDark' | 'onPage'>) {
  const { user, logout } = useAuth();
  const { householdFinancePreview, primaryCurrency } = usePortfolio();
  const { isSampleMode, disableSampleMode } = useSampleMode();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (lastRow) box.current?.querySelector<HTMLElement>(`[data-row="${lastRow}"]`)?.focus();
    lastRow = '';
  }, []);
  const row = (id: PageName, label: string, detail?: string) => ({ id, label, detail, onPress: () => { lastRow = id; onPage(id); } });
  const names = householdFinancePreview.people.map(({ displayName }) => displayName);
  return (
    <div ref={box}>
      <div className="flex min-h-12 items-center"><h1 className="text-2xl font-title tracking-tight">Settings</h1></div>
      {isSampleMode && (
        <p role="status" className="mt-3 flex flex-wrap items-center gap-x-4 rounded-control border border-line bg-card px-4 py-1">
          <span>Home and Holdings show a sample with made-up holdings.</span>
          <button type="button" className={LINK} onClick={disableSampleMode}>Close the sample</button>
        </p>
      )}
      <div className="mt-3 max-w-2xl space-y-6">
        <RowList label="Settings" rows={[
          row('people', 'People', names.length === 0 ? undefined : names.length > 3 ? `${names.length} people` : joinNames(names)),
          row('contribution-room', 'Contribution room', 'TFSA, RRSP, PPF and others'),
          row('currency', 'Currency', primaryCurrency),
          row('backup', 'Backup', 'Save a copy or bring one back'),
          row('appearance', 'Appearance', isDark ? 'Dark' : 'Light'),
          row('help', 'Help'),
          { id: 'sign-out', label: 'Sign out', detail: user?.email ?? undefined, isAction: true, onPress: () => void logout() },
          row('advanced', 'Advanced', 'Prices, keys and asset types'),
        ]} />
        <RowList label="Account" rows={[{ ...row('delete-account', 'Delete account'), tone: 'loss' }]} />
      </div>
    </div>
  );
}
