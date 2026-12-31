import React from 'react';
import { signOut } from 'firebase/auth';
import { deleteAccount } from '../../lib/accountApi';
import { auth as hostedAuth } from '../../lib/firebase';
import { useAuth } from '../../store/AuthContext';
import { clearSetupHistory } from '../../store/setupHistory';
import { resetWorkspaceOwnership } from '../../store/workspaceOwnership';
import { AskFirst, SettingsStep, useSaving } from './parts';

export function DeleteAccountPage({ onBack }: { onBack: () => void }) {
  const { user } = useAuth();
  const { isBusy, run, message } = useSaving();

  const remove = async () => {
    const { authDeleted } = await deleteAccount();
    clearSetupHistory();
    if (user?.uid) resetWorkspaceOwnership(user.uid);
    for (const key of ['nexus-checklist-state', ...(user?.uid ? [`nexus-active-portfolio:${user.uid}`, `nexus_assets_cache_${user.uid}`] : [])]) {
      try { window.localStorage.removeItem(key); } catch { /* This browser saves nothing. */ }
    }
    const current = hostedAuth.currentUser;
    if (!current) return;
    if (!authDeleted) {
      try { await current.delete(); } catch (failure) {
        if ((failure as { code?: string }).code === 'auth/requires-recent-login') {
          window.alert('Your data is deleted. To delete the sign-in as well, sign in again and repeat this.');
        }
      }
    }
    await signOut(hostedAuth);
  };

  return (
    <SettingsStep title="Delete account" detail="This cannot be undone, and nobody can bring the data back. Save a copy under Backup first if you may need it." onBack={onBack}>
      {message}
      <ul className="list-disc space-y-2 pl-5">
        <li>Your portfolio is deleted, also for the people you let in.</li>
        <li>Your connections and saved keys are deleted.</li>
        <li>You leave portfolios of other people. If you are the only owner of one, another member becomes its owner.</li>
        <li>Your sign-in to Nexus is deleted, and so are the choices saved on this device.</li>
      </ul>
      <AskFirst
        button={isBusy ? 'Deleting…' : 'Delete my account'} question="Delete your account and all its data?" yes="Delete for good" no="Keep my account" typed={user?.email || 'DELETE'} disabled={isBusy}
        onYes={() => void run(remove)}
      />
    </SettingsStep>
  );
}
