import React from 'react';
import { Wallet } from 'lucide-react';

const ISSUES_URL = 'https://github.com/shubhamg0406/Nexus/issues';

const SECTIONS: Array<{ title: string; items: string[] }> = [
  {
    title: 'What is stored',
    items: [
      'Your Google account name, email address and user ID, used to sign you in and to decide which portfolios you can open.',
      'What you enter or import: holdings, accounts, liabilities, contribution room, notes, and the email addresses of people you invite.',
      'On days you open Nexus: that day\u2019s total, what is owed, the total for each person and the exchange rates used, so that Nexus can show how the total changed.',
      'If you connect Upstox: your account name there and the last holdings that were read. Nexus signs out after every read and does not keep the access token.',
      'If you connect Splitwise: the access token, your account name there and the last balances that were read. The connection is read-only.',
      'If you add an AI key: the key and its last four characters. If you use the AI assistant: a record of each question and answer.',
    ],
  },
  {
    title: 'Where it is stored',
    items: [
      'In Google Firebase, which encrypts it on disk. Access tokens and AI keys are also encrypted by the app before they are saved. Holdings and notes are not, so the person who runs this deployment is technically able to read them.',
      'If you chose your own Firebase project, your portfolio is stored there instead.',
      'Your browser keeps a copy of your portfolio and preferences, so the app opens faster. Clearing site data removes it.',
    ],
  },
  {
    title: 'Who else receives data',
    items: [
      'People you invite see the whole portfolio. They see balances from your connected accounts only after you have opened that portfolio yourself.',
      'Vercel runs the server and keeps short-lived request logs that include IP addresses.',
      'Price sources (such as Yahoo Finance and AMFI) receive ticker symbols from the server, without your name or quantities. Exchange rates, gold prices and logos are requested by your browser, so those services see your IP address.',
      'If you connect Google for prices: Google receives ticker symbols and currency pairs in a sheet in your own Drive, never quantities, values or names. The sign-in lasts about an hour, stays in your browser and is not saved. The prices stay in your browser too.',
      'The AI provider you choose receives your question with a summary of your portfolio, or the screenshot you upload. This happens only when you use those features.',
      'Nobody receives an Indian statement (CAS). Your browser reads the PDF. The PDF, its password, and the PAN, folio numbers, address and e-mail in it are not sent, saved or logged. Only the holdings you confirm are saved.',
      'The server also has an older way to read a CAS PDF, which sends it to a separate parser. No screen uses it, and it works only where the person who runs the deployment has set up a parser of their own.',
      'There are no ads, analytics or tracking scripts, and data is not sold.',
    ],
  },
  {
    title: 'Your choices',
    items: [
      'Save a copy of your holdings at any time in Settings, Backup.',
      'Disconnect Upstox or Splitwise in Update, and remove an AI key in Settings, Advanced. Any stored token or key is deleted.',
      'Disconnect Google prices in Update. The Nexus Prices sheet stays in your Drive until you delete it, and you can remove the permission in your Google Account.',
      'Delete your account in Settings, Delete account. This removes your personal portfolio, tokens, keys, AI history and sign-in. A portfolio shared with you stays with its other members; if you were its only owner, one of them becomes the owner.',
    ],
  },
];

export function PrivacyPage() {
  return (
    <div className="min-h-screen bg-card text-ink">
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-4 sm:px-6">
          <a href="/" className="flex items-center gap-2.5 font-semibold">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-action">
              <Wallet className="h-4 w-4 text-on-action" aria-hidden="true" />
            </span>
            Nexus Portfolio
          </a>
          <a href="/docs" className="text-sm font-medium text-mute hover:text-ink">Docs</a>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <h1 className="text-3xl font-bold tracking-tight">Privacy</h1>
        <p className="mt-3 text-mute">
          Nexus is a hobby project for tracking a family portfolio. This page describes what the app does with your data. Last updated December 29, 2026.
        </p>
        {SECTIONS.map((section) => (
          <section key={section.title} className="mt-8">
            <h2 className="text-lg font-semibold">{section.title}</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5 leading-7 text-ink">
              {section.items.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </section>
        ))}
        <section className="mt-8">
          <h2 className="text-lg font-semibold">Questions</h2>
          <p className="mt-3 leading-7 text-ink">
            Open an issue on <a href={ISSUES_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-link underline">GitHub</a>. Issues are public, so do not include financial or personal details.
          </p>
        </section>
      </main>
    </div>
  );
}
