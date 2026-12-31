import React, { useState } from 'react';
import { useAuth } from '../../store/AuthContext';
import { usePortfolio } from '../../store/PortfolioContext';
import { HouseholdPendingNote } from '../HouseholdPendingNote';
import { Field, FIELD, MainButton, Notice, Panel, PlainButton } from '../sources/parts';
import { AskFirst, EACH, SettingsStep, useSaving } from './parts';

const COUNTRIES = { CA: 'Canada', IN: 'India', US: 'United States' };
const MAY = { owner: 'Can change everything, also who is here', partner: 'Can see and change holdings' };

/** Whose holdings these are, and who can open them. */
export function PeoplePage({ onBack }: { onBack: () => void }) {
  const { user } = useAuth();
  const {
    householdFinancePreview, members, currentUserRole, membersWaitingToJoin, linkFinancePerson, inviteMember, removeMember, refreshHouseholdFinance,
  } = usePortfolio();
  const { isBusy, run, message } = useSaving();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'owner' | 'partner'>('partner');
  const isOwner = currentUserRole === 'owner';
  const owners = members.filter((member) => member.role === 'owner').length;
  const { people } = householdFinancePreview;

  return (
    <SettingsStep title="People" detail="Whose holdings these are, and who can sign in to see them." onBack={onBack}>
      {message}
      {!isOwner && <Notice>Only an owner of this portfolio can change who is here.</Notice>}
      <HouseholdPendingNote emails={membersWaitingToJoin} />
      <Panel title="Whose holdings">
        {people.map((person) => (
          <div key={person.id} className={EACH}>
            <div className="min-w-0"><p className="break-words font-semibold">{person.displayName}</p><p className="text-[15px] text-mute">{person.jurisdictions.map((code) => COUNTRIES[code]).join(' and ') || 'No holdings yet'}</p></div>
            <label className="w-full sm:w-72"><span className="mb-1 block text-[15px] text-mute">Signs in as</span>
              <select aria-label={`${person.displayName} signs in as`} className={FIELD} value={person.linkedMemberEmail ?? ''} disabled={isBusy || !isOwner} onChange={(event) => void run(() => linkFinancePerson(person.id, event.target.value || null), 'Saved.')}>
                <option value="">Does not sign in</option>
                {members.map((member) => <option key={member.email} value={member.email}>{member.email}</option>)}
              </select>
            </label>
          </div>
        ))}
        {people.length === 0 && <p className="px-4 py-3 text-mute">People appear here once a holding or a place has an owner.</p>}
      </Panel>
      <Panel title="Who can sign in">
        {members.map((member) => {
          const isMe = member.email.toLowerCase() === user?.email?.toLowerCase();
          return (
            <div key={member.email} className={EACH}>
              <div className="min-w-0"><p className="break-words font-semibold">{member.email}{isMe && ' (you)'}</p><p className="text-[15px] text-mute">{MAY[member.role === 'owner' ? 'owner' : 'partner']}</p></div>
              {isOwner && !(member.role === 'owner' && owners === 1) && (
                <AskFirst
                  button="Remove" spoken={`Remove ${member.email}`} question={`Remove ${member.email}?`} yes="Yes, remove" no="Keep" disabled={isBusy}
                  detail={isMe ? 'You will no longer see this portfolio.' : 'They will no longer see this portfolio. The holdings stay.'}
                  onYes={() => void run(() => removeMember(member.email), `${member.email} can no longer open this portfolio.`)}
                />
              )}
            </div>
          );
        })}
      </Panel>
      {isOwner && (
        <section>
          <h2 className="mb-2 font-semibold">Let somebody in</h2>
          <form
            className="space-y-4 rounded-control border border-line bg-card p-4"
            onSubmit={(event) => {
              event.preventDefault();
              const address = email.trim().toLowerCase();
              void run(() => inviteMember(address, role), `${address} can now sign in with Google and see this portfolio. Nexus does not send an email, so tell them.`).then((isDone) => { if (isDone) { setEmail(''); setRole('partner'); } });
            }}
          >
            <Field label="Their Google address"><input type="email" required className={FIELD} autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
            <Field label="What they can do">
              <select className={FIELD} value={role} onChange={(event) => setRole(event.target.value as typeof role)}><option value="partner">{MAY.partner}</option><option value="owner">{MAY.owner}</option></select>
            </Field>
            <MainButton type="submit" disabled={isBusy || !email.trim()}>Add them</MainButton>
          </form>
        </section>
      )}
      {isOwner && <div>
        <PlainButton disabled={isBusy || people.length === 0} onClick={() => void run(refreshHouseholdFinance, 'Read again. Names and accounts match your holdings.')}>Read people again</PlainButton>
        <p className="mt-2 text-[15px] text-mute">Names come from your holdings and places.</p>
      </div>}
    </SettingsStep>
  );
}
