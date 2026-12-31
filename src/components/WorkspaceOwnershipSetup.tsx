import React, { useState } from 'react';
import { Wallet, Globe2, Shield, ArrowRight, ArrowLeft, Key, ExternalLink, Check, Copy, MousePointerClick } from 'lucide-react';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from './ui/card';
import { Input } from './ui/input';
import type { FirebaseClientConfig, WorkspaceMode } from '../store/workspaceOwnership';
import { validateFirebaseConfigFields } from '../store/workspaceOwnership';

interface WorkspaceOwnershipSetupProps {
  onChooseMode: (mode: WorkspaceMode, firebaseConfig?: FirebaseClientConfig) => void;
}

const FIREBASE_CONFIG_FIELDS: { key: keyof FirebaseClientConfig; label: string; placeholder: string; hint: string }[] = [
  { key: 'apiKey', label: 'API Key', placeholder: 'AIza...', hint: 'apiKey' },
  { key: 'authDomain', label: 'Auth Domain', placeholder: 'project.firebaseapp.com', hint: 'authDomain' },
  { key: 'projectId', label: 'Project ID', placeholder: 'my-project-id', hint: 'projectId' },
  { key: 'storageBucket', label: 'Storage Bucket', placeholder: 'project.firebasestorage.app', hint: 'storageBucket' },
  { key: 'messagingSenderId', label: 'Messaging Sender ID', placeholder: '123456789', hint: 'messagingSenderId' },
  { key: 'appId', label: 'App ID', placeholder: '1:123:web:abc', hint: 'appId' },
];

export function parseFirebaseConfigText(input: string): Partial<FirebaseClientConfig> {
  return FIREBASE_CONFIG_FIELDS.reduce<Partial<FirebaseClientConfig>>((parsed, field) => {
    const match = input.match(new RegExp(`${field.key}\\s*:\\s*["']([^"']+)["']`));
    if (match?.[1]) parsed[field.key] = match[1].trim();
    return parsed;
  }, {});
}

export function WorkspaceOwnershipSetup({ onChooseMode }: WorkspaceOwnershipSetupProps) {
  const [step, setStep] = useState<'choose' | 'selfOwned'>('choose');
  const [form, setForm] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const [pasteValue, setPasteValue] = useState('');

  const handleFieldChange = (key: string, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (submitted) {
      const newErrors = validateFirebaseConfigFields({ ...form, [key]: value } as FirebaseClientConfig);
      setErrors(newErrors);
    }
  };

  const handleHostedChoice = () => {
    onChooseMode('hosted');
  };

  const handleSelfOwnedNext = () => {
    setStep('selfOwned');
  };

  const handleSelfOwnedBack = () => {
    setStep('choose');
  };

  const handlePasteConfig = (value: string) => {
    setPasteValue(value);
    const parsed = parseFirebaseConfigText(value);
    if (Object.keys(parsed).length === 0) return;
    const nextForm = { ...form, ...parsed };
    setForm(nextForm);
    if (submitted) {
      setErrors(validateFirebaseConfigFields(nextForm as FirebaseClientConfig));
    }
  };

  const handleSubmit = () => {
    setSubmitted(true);
    const validationErrors = validateFirebaseConfigFields(form as FirebaseClientConfig);
    setErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) return;
    onChooseMode('selfOwned', form as FirebaseClientConfig);
  };

  if (step === 'selfOwned') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-page px-4 py-12">
        <div className="w-full max-w-xl">
          <div className="mx-auto mb-6 flex h-12 w-12 items-center justify-center rounded-2xl bg-soft text-link">
            <Key className="h-6 w-6" />
          </div>
          <h1 className="text-center text-2xl font-bold text-ink mb-2">Configure Your Firebase</h1>
          <p className="text-center text-sm text-mute mb-8">
            In Firebase Console, click <strong>Add app</strong>, choose <strong>Web</strong>, register the app, then copy the firebaseConfig block.
            Paste it here and Nexus will fill the fields.
          </p>

          <Card className="shadow-sm">
            <CardContent className="pt-6 space-y-4">
              <div className="rounded-lg border border-line bg-soft p-4">
                <div className="flex items-start gap-3">
                  <MousePointerClick className="mt-0.5 h-4 w-4 shrink-0 text-link" />
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-ink">Where to find this in Firebase</p>
                    <p className="text-sm text-mute">
                      Project Overview &rarr; <strong>Add app</strong> &rarr; Web icon <strong>&lt;/&gt;</strong> &rarr; App nickname <strong>Nexus</strong> &rarr; Register app &rarr; copy <strong>firebaseConfig</strong>.
                    </p>
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="firebase-config-paste" className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-ink">
                  <Copy className="h-4 w-4 text-mute" />
                  Paste firebaseConfig
                </label>
                <textarea
                  id="firebase-config-paste"
                  value={pasteValue}
                  onChange={(e) => handlePasteConfig(e.target.value)}
                  placeholder={'const firebaseConfig = {\n  apiKey: "...",\n  authDomain: "...",\n  projectId: "...",\n  storageBucket: "...",\n  messagingSenderId: "...",\n  appId: "..."\n};'}
                  className="min-h-32 w-full rounded-md border border-line bg-card px-3 py-2 font-mono text-sm text-ink shadow-sm outline-none transition-colors placeholder:text-mute focus:border-action focus:ring-2 focus:ring-action"
                />
              </div>

              {FIREBASE_CONFIG_FIELDS.map((field) => (
                <div key={field.key}>
                  <label className="mb-1.5 flex items-center justify-between gap-3 text-sm font-medium text-ink">
                    <span>{field.label}</span>
                    <span className="font-mono text-xs font-normal text-mute">{field.hint}</span>
                  </label>
                  <Input
                    value={form[field.key] || ''}
                    onChange={(e) => handleFieldChange(field.key, e.target.value)}
                    placeholder={field.placeholder}
                    className={errors[field.key] ? 'border-loss ' : ''}
                    aria-invalid={!!errors[field.key]}
                  />
                  {errors[field.key] && (
                    <p className="mt-1 text-xs text-loss">{errors[field.key]}</p>
                  )}
                </div>
              ))}

              <div className="rounded-lg border border-warn/30 bg-warn-soft p-4">
                <p className="text-sm text-warn">
                  These are public Firebase client configuration values.
                  Server-side Admin credentials are configured separately in{' '}
                  <strong>Settings &gt; Integrations</strong> or via setup docs.
                </p>
              </div>

              <div className="flex items-center gap-3 pt-4">
                <Button variant="outline" onClick={handleSelfOwnedBack} className="flex-1">
                  <ArrowLeft className="h-4 w-4 mr-1.5" />
                  Back
                </Button>
                <Button onClick={handleSubmit} className="flex-1 bg-action hover:bg-action-strong text-on-action">
                  Save &amp; Continue
                  <ArrowRight className="h-4 w-4 ml-1.5" />
                </Button>
              </div>
            </CardContent>
          </Card>

          <p className="mt-6 text-center text-xs text-mute">
            Need help? See the{' '}
            <a href="/docs/development" className="text-link underline">
              setup docs
            </a>{' '}
            for Firebase configuration instructions.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-page px-4 py-12">
      <div className="w-full max-w-2xl">
        <div className="text-center mb-10">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-action">
            <Wallet className="h-7 w-7 text-on-action" />
          </div>
          <h1 className="text-3xl font-bold text-ink mb-3">Welcome to Nexus Portfolio</h1>
          <p className="text-lg text-mute">
            You still sign into Nexus. Choose how your portfolio data is stored.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Card className="relative shadow-sm border-line hover:shadow-md transition-shadow cursor-pointer" onClick={handleHostedChoice}>
            <CardContent className="pt-6">
              <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-soft text-link">
                <Globe2 className="h-5 w-5" />
              </div>
              <h2 className="text-lg font-semibold text-ink">Use Nexus Hosted</h2>
              <p className="mt-2 text-sm text-mute leading-relaxed">
                Your portfolio data is stored in Nexus-hosted infrastructure. No setup required &mdash; just sign in and start tracking.
              </p>
              <ul className="mt-4 space-y-2">
                {[
                  'Zero configuration required',
                  'Automatic backups and updates',
                  'Shared portfolio with family members',
                ].map((text) => (
                  <li key={text} className="flex items-start gap-2 text-sm text-mute">
                    <Check className="h-4 w-4 mt-0.5 text-link shrink-0" />
                    <span>{text}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-6">
                <Button className="w-full bg-action hover:bg-action-strong text-on-action" onClick={(e) => { e.stopPropagation(); handleHostedChoice(); }}>
                  Use Nexus Hosted
                  <ArrowRight className="h-4 w-4 ml-1.5" />
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card className="relative shadow-sm border-line hover:shadow-md transition-shadow cursor-pointer" onClick={handleSelfOwnedNext}>
            <CardContent className="pt-6">
              <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-soft text-link">
                <Shield className="h-5 w-5" />
              </div>
              <h2 className="text-lg font-semibold text-ink">Bring Your Own Firebase</h2>
              <p className="mt-2 text-sm text-mute leading-relaxed">
                You still sign into Nexus. Your portfolio data connects to your Firebase project under your control.
              </p>
              <ul className="mt-4 space-y-2">
                {[
                  'Full data ownership and privacy',
                  'Use your own Firebase project',
                  'Still use Nexus app and login',
                ].map((text) => (
                  <li key={text} className="flex items-start gap-2 text-sm text-mute">
                    <Check className="h-4 w-4 mt-0.5 text-link shrink-0" />
                    <span>{text}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-6">
                <Button variant="outline" className="w-full border-line text-link" onClick={(e) => { e.stopPropagation(); handleSelfOwnedNext(); }}>
                  Configure My Firebase
                  <ArrowRight className="h-4 w-4 ml-1.5" />
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="mt-8 text-center">
          <a href="/docs/development" className="inline-flex items-center gap-1 text-sm text-mute hover:text-link">
            <ExternalLink className="h-3.5 w-3.5" />
            Learn more about setup modes in the docs
          </a>
        </div>
      </div>
    </div>
  );
}
