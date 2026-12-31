import React, { useEffect, useState, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from './ui/card';
import { Button } from './ui/button';
import { Dialog, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';
import { Loader2, CheckCircle, XCircle, AlertCircle, RefreshCw, Server, Activity, ExternalLink, Copy, Settings, Play, HelpCircle } from 'lucide-react';
import { fetchSetupStatus, verifyCapability, verifyAllCapabilities, type SetupStatusResponse } from '../lib/setupStatusApi';
import { loadVerificationResults, saveVerificationResult, saveVerificationResults, type ClientVerificationResult } from '../lib/verificationStore';

type HealthItemStatus = 'trusted' | 'needs-attention' | 'unavailable';
type FeatureImportance = 'required' | 'recommended' | 'optional';

type HealthItem = {
  key: string;
  label: string;
  status: HealthItemStatus;
  importance: FeatureImportance;
  hint: string;
  docRef?: string;
};

type EnvSnippet = {
  vars: string[];
  template?: string;
};

type FeatureDetail = {
  summary: string;
  importance: 'Required' | 'Recommended' | 'Optional';
  envSnippets: EnvSnippet[];
  instructions: string[];
  redirectUri?: string;
  needsRestart: boolean;
  docsPath?: string;
  aiSettingsLink?: boolean;
  verificationHint?: string;
};

const VERIFY_KEYS: Record<string, string> = {
  'firebase-auth': 'firebase-auth',
  'firebase-admin': 'firebase-admin',
  'price-refresh': 'price-provider',
  upstox: 'upstox',
  splitwise: 'splitwise',
  'cas-parser': 'cas-parser',
  'screenshot-import': 'ai-provider',
  'ai-assistant': 'ai-provider',
  'logo-provider': 'logo-provider',
  'google-drive': null as unknown as string,
};

const VERIFY_LABELS: Record<string, string> = {
  'firebase-auth': 'Sign-in',
  'firebase-admin': 'Server access',
  'price-provider': 'Prices',
  'ai-provider': 'Reading screenshots',
  'logo-provider': 'Logos',
  'cas-parser': 'Indian statements',
  upstox: 'Upstox',
  splitwise: 'Splitwise',
};

const FEATURE_DETAILS: Record<string, FeatureDetail> = {
  'firebase-auth': {
    summary: 'Firebase Auth handles user sign-in and portfolio access.',
    importance: 'Required',
    envSnippets: [
      {
        vars: [
          'NEXT_PUBLIC_FIREBASE_API_KEY',
          'NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN',
          'NEXT_PUBLIC_FIREBASE_PROJECT_ID',
          'NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET',
          'NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID',
          'NEXT_PUBLIC_FIREBASE_APP_ID',
        ],
        template: 'NEXT_PUBLIC_FIREBASE_API_KEY="..."\nNEXT_PUBLIC_FIREBASE_AUTH_DOMAIN="..."\nNEXT_PUBLIC_FIREBASE_PROJECT_ID="..."',
      },
    ],
    instructions: [
      'Go to Firebase Console → Create a project (free tier works).',
      'Enable Google sign-in under Authentication → Sign-in method.',
      'Register a web app under Project Settings → General → Your apps.',
      'Copy the Firebase config values into your .env.local or Vercel environment variables.',
    ],
    needsRestart: true,
    docsPath: 'docs/setup-modes.md',
    verificationHint: 'Verifies that all 6 NEXT_PUBLIC_FIREBASE_* environment variables are set. No live Firebase API call is made.',
  },
  'firebase-admin': {
    summary: 'Firebase Admin SDK verifies ID tokens server-side. Required for connected accounts, Splitwise, AI, and server endpoints.',
    importance: 'Required',
    envSnippets: [
      {
        vars: ['FIREBASE_ADMIN_PROJECT_ID', 'FIREBASE_ADMIN_CLIENT_EMAIL', 'FIREBASE_ADMIN_PRIVATE_KEY'],
        template: 'FIREBASE_ADMIN_PROJECT_ID="..."\nFIREBASE_ADMIN_CLIENT_EMAIL="..."\nFIREBASE_ADMIN_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\\n...\\n-----END PRIVATE KEY-----\\n"',
      },
    ],
    instructions: [
      'Go to Firebase Console → Project Settings → Service Accounts.',
      'Click "Generate new private key" — this downloads a JSON file.',
      'Copy project_id, client_email, and private_key into env vars.',
      'The private key must have \\n for newlines if set as a single-line env var.',
      'On GCP with workload identity, default credentials can be used instead.',
    ],
    needsRestart: true,
    docsPath: 'docs/setup-modes.md',
    verificationHint: 'Verifies that FIREBASE_ADMIN_PROJECT_ID, FIREBASE_ADMIN_CLIENT_EMAIL, and FIREBASE_ADMIN_PRIVATE_KEY are set. No live Firebase API call is made.',
  },
  'price-refresh': {
    summary: 'Automatic price updates for stocks, ETFs, and mutual funds. Yahoo Finance fallback works without any keys.',
    importance: 'Recommended',
    envSnippets: [
      {
        vars: ['MASSIVE_API_KEY', 'ALPHA_VANTAGE_API_KEY'],
        template: 'MASSIVE_API_KEY="..."\nALPHA_VANTAGE_API_KEY="..."',
      },
    ],
    instructions: [
      'Yahoo Finance provides free price data for many tickers without any API key.',
      'For better US equity coverage, sign up at Massive (free tier) and set MASSIVE_API_KEY.',
      'For Canada equity fallback, sign up at Alpha Vantage (free tier) and set ALPHA_VANTAGE_API_KEY.',
      'India mutual funds use AMFI (free, no key needed).',
      'India stocks use Upstox system pricing when connected.',
    ],
    needsRestart: true,
    docsPath: 'docs/capability-cost-posture.md',
    verificationHint: 'Checks that at least one price provider key is configured. Yahoo Finance fallback always works without a key.',
  },
  upstox: {
    summary: 'Sync your Upstox portfolio as read-only connected holdings.',
    importance: 'Optional',
    envSnippets: [
      {
        vars: ['UPSTOX_CLIENT_ID', 'UPSTOX_CLIENT_SECRET', 'UPSTOX_REDIRECT_URI'],
        template: 'UPSTOX_CLIENT_ID="..."\nUPSTOX_CLIENT_SECRET="..."\nUPSTOX_REDIRECT_URI="https://your-domain.com/api/connections/upstox/callback"',
      },
      {
        vars: ['CONNECTED_ACCOUNTS_ENCRYPTION_KEY', 'CONNECTED_ACCOUNTS_STATE_SECRET'],
      },
    ],
    instructions: [
      'Go to Upstox Developer Console → Create App.',
      'Set redirect URI to: {APP_BASE_URL}/api/connections/upstox/callback',
      'Copy Client ID and Client Secret into env vars.',
      'Generate two long random strings for encryption key and state secret.',
    ],
    redirectUri: '{APP_BASE_URL}/api/connections/upstox/callback',
    needsRestart: true,
    docsPath: 'docs/capability-cost-posture.md',
    verificationHint: 'Verifies that Upstox OAuth credentials and encryption keys are configured. A real connection requires user OAuth authorization.',
  },
  splitwise: {
    summary: 'Sync shared expenses from Splitwise into your portfolio.',
    importance: 'Optional',
    envSnippets: [
      {
        vars: ['SPLITWISE_CLIENT_ID', 'SPLITWISE_CLIENT_SECRET', 'SPLITWISE_REDIRECT_URI'],
        template: 'SPLITWISE_CLIENT_ID="..."\nSPLITWISE_CLIENT_SECRET="..."\nSPLITWISE_REDIRECT_URI="https://your-domain.com/api/splitwise/callback"',
      },
      {
        vars: ['SPLITWISE_STATE_SECRET', 'INTEGRATION_TOKEN_ENCRYPTION_KEY'],
      },
    ],
    instructions: [
      'Go to Splitwise Developer → Register Your Application.',
      'Set redirect URI to: {APP_BASE_URL}/api/splitwise/callback',
      'Copy Consumer Key (Client ID) and Consumer Secret (Client Secret).',
      'Generate random strings for state secret and encryption key.',
    ],
    redirectUri: '{APP_BASE_URL}/api/splitwise/callback',
    needsRestart: true,
    docsPath: 'docs/capability-cost-posture.md',
    verificationHint: 'Verifies that Splitwise OAuth credentials, encryption key, and state secret are configured. A real connection requires user OAuth authorization.',
  },
  'cas-parser': {
    summary: 'Parse CAS (Consolidated Account Statement) PDFs to import India mutual fund holdings.',
    importance: 'Optional',
    envSnippets: [
      {
        vars: ['CAS_PARSER_SERVICE_URL'],
        template: 'CAS_PARSER_SERVICE_URL="http://localhost:8000"',
      },
      {
        vars: ['CAS_PARSER_API_KEY', 'CAS_PARSER_ALLOW_EXTERNAL_FALLBACK'],
      },
    ],
    instructions: [
      'Option A: Self-host the parser service (docker) — run services/casparser-service/.',
      'Set CAS_PARSER_SERVICE_URL to your self-hosted endpoint (default: http://localhost:8000).',
      'Option B: Use casparser.in cloud API — set CAS_PARSER_API_KEY and CAS_PARSER_ALLOW_EXTERNAL_FALLBACK=true.',
      'The cloud API is a paid third-party service.',
    ],
    needsRestart: true,
    docsPath: 'docs/capability-cost-posture.md',
    verificationHint: 'Verifies that a CAS parser URL or an external fallback API key is configured. No paid API call is made during verification.',
  },
  'screenshot-import': {
    summary: 'Upload screenshots of holdings for AI-powered OCR extraction.',
    importance: 'Optional',
    envSnippets: [],
    instructions: [
      'Screenshot import uses an AI provider (Gemini or DeepSeek) for OCR.',
      'You can set a server-wide GEMINI_API_KEY, or configure your own key in Settings.',
      'Go to Settings → Advanced → Key for reading screenshots to add your personal API key.',
      'User-supplied keys are encrypted at rest in Firestore.',
    ],
    needsRestart: false,
    aiSettingsLink: true,
  },
  'google-drive': {
    summary: 'Backup and sync portfolio data with Google Drive.',
    importance: 'Optional',
    envSnippets: [
      {
        vars: ['VITE_GOOGLE_CLIENT_ID'],
        template: 'VITE_GOOGLE_CLIENT_ID="....apps.googleusercontent.com"',
      },
    ],
    instructions: [
      'Go to Google Cloud Console → APIs & Services → Credentials.',
      'Create an OAuth 2.0 Client ID for a Web application.',
      'Add authorized JavaScript origins and redirect URIs for your domain.',
      'Copy the Client ID into VITE_GOOGLE_CLIENT_ID env var.',
      'This is a client-safe public env variable (VITE_ prefix).',
    ],
    needsRestart: true,
    docsPath: 'docs/capability-cost-posture.md',
    verificationHint: 'Google Drive verification requires the VITE_GOOGLE_CLIENT_ID to be set. A real connection requires user OAuth authorization.',
  },
  'ai-assistant': {
    summary: 'Ask questions about your portfolio using AI. Works with Gemini or DeepSeek.',
    importance: 'Optional',
    envSnippets: [
      {
        vars: ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'NEXUS_AI_MODEL'],
        template: 'GEMINI_API_KEY="..."',
      },
    ],
    instructions: [
      'Option A: Set GEMINI_API_KEY in server env for a system-wide AI provider.',
      'Option B: Go to Settings → Advanced → Key for reading screenshots to add your own key.',
      'User keys are encrypted and stored per-user in Firestore.',
      'Supports Gemini, DeepSeek, OpenAI and Anthropic models.',
    ],
    needsRestart: true,
    aiSettingsLink: true,
    docsPath: 'docs/capability-cost-posture.md',
    verificationHint: 'Verifies that a server-level AI key or the infrastructure for user credentials is configured. No paid API call is made during verification.',
  },
  'logo-provider': {
    summary: 'Show mutual fund and stock logos in the asset list.',
    importance: 'Optional',
    envSnippets: [
      {
        vars: ['VITE_LOGO_DEV_PUBLISHABLE_KEY', 'LOGO_DEV_SECRET_KEY'],
        template: 'VITE_LOGO_DEV_PUBLISHABLE_KEY="pk_..."',
      },
    ],
    instructions: [
      'Sign up at Logo.dev (free tier available).',
      'Copy your publishable key into VITE_LOGO_DEV_PUBLISHABLE_KEY (client-side).',
      'Optionally set LOGO_DEV_SECRET_KEY server-side for server-side logo resolution.',
    ],
    needsRestart: true,
    docsPath: 'docs/capability-cost-posture.md',
    verificationHint: 'Verifies that a Logo.dev key is configured. No API call is made during verification.',
  },
};

function getImportance(item: HealthItem): FeatureImportance {
  return item.importance;
}

function toStatus(configured: boolean): HealthItemStatus {
  return configured ? 'trusted' : 'unavailable';
}

function buildItems(data: SetupStatusResponse): HealthItem[] {
  return [
    {
      key: 'firebase-auth',
      label: 'Sign-in',
      status: toStatus(data.features.firebaseAuth),
      importance: 'required',
      hint: data.features.firebaseAuth
        ? `Project: ${data.firebase.projectId || 'set'}`
        : 'Set NEXT_PUBLIC_FIREBASE_* env vars',
      docRef: 'docs/setup-modes.md',
    },
    {
      key: 'firebase-admin',
      label: 'Server access',
      status: toStatus(data.features.firebaseAdmin),
      importance: 'required',
      hint: adminHint(data.firebaseAdmin),
      docRef: 'docs/setup-modes.md',
    },
    {
      key: 'price-refresh',
      label: 'Prices',
      status: toStatus(data.features.priceRefresh),
      importance: 'recommended',
      hint: 'Yahoo fallback always works. Configure MASSIVE_API_KEY or ALPHA_VANTAGE_API_KEY for better coverage.',
      docRef: 'docs/capability-cost-posture.md',
    },
    {
      key: 'upstox',
      label: 'Upstox',
      status: upstoxStatus(data),
      importance: 'optional',
      hint: upstoxHint(data),
      docRef: 'docs/capability-cost-posture.md',
    },
    {
      key: 'splitwise',
      label: 'Splitwise',
      status: splitwiseStatus(data),
      importance: 'optional',
      hint: splitwiseHint(data),
      docRef: 'docs/capability-cost-posture.md',
    },
    {
      key: 'cas-parser',
      label: 'Indian statements',
      status: toStatus(data.features.casParser),
      importance: 'optional',
      hint: data.features.casParser
        ? data.casParser.hasServiceUrl
          ? 'Self-hosted parser configured'
          : 'External fallback enabled (casparser.in)'
        : 'Set CAS_PARSER_SERVICE_URL or CAS_PARSER_API_KEY + ALLOW_EXTERNAL_FALLBACK',
      docRef: 'docs/capability-cost-posture.md',
    },
    {
      key: 'screenshot-import',
      label: 'Reading screenshots',
      status: toStatus(data.features.screenshotImport),
      importance: 'optional',
      hint: data.features.screenshotImport
        ? 'AI provider configured (server key or user credentials)'
        : 'Add a Gemini/DeepSeek API key in Settings → Advanced → Key for reading screenshots or set GEMINI_API_KEY env var',
    },
    {
      key: 'google-drive',
      label: 'Google Drive copy',
      status: toStatus(data.features.googleDriveSync),
      importance: 'optional',
      hint: data.features.googleDriveSync
        ? 'VITE_GOOGLE_CLIENT_ID is set'
        : 'Set VITE_GOOGLE_CLIENT_ID in env',
      docRef: 'docs/capability-cost-posture.md',
    },
    {
      key: 'ai-assistant',
      label: 'AI answers',
      status: toStatus(data.features.aiAssistant),
      importance: 'optional',
      hint: data.features.aiAssistant
        ? data.ai.serverKey.configured
          ? 'Server-level Gemini key configured'
          : 'User credentials supported via Settings → Advanced → Key for reading screenshots'
        : 'Set GEMINI_API_KEY env var or add your own AI key in Settings → Advanced → Key for reading screenshots',
    },
    {
      key: 'logo-provider',
      label: 'Logos',
      status: toStatus(data.features.logoProvider),
      importance: 'optional',
      hint: data.features.logoProvider
        ? 'Logo.dev key configured'
        : 'Set VITE_LOGO_DEV_PUBLISHABLE_KEY or LOGO_DEV_SECRET_KEY',
      docRef: 'docs/capability-cost-posture.md',
    },
  ];
}

function upstoxStatus(data: SetupStatusResponse): HealthItemStatus {
  if (data.features.upstoxConnectedAccounts) return 'trusted';
  if (data.integrations.upstox.clientConfigured) return 'needs-attention';
  return 'unavailable';
}

function splitwiseStatus(data: SetupStatusResponse): HealthItemStatus {
  if (data.features.splitwise) return 'trusted';
  if (data.integrations.splitwise.clientConfigured) return 'needs-attention';
  return 'unavailable';
}

function upstoxHint(data: SetupStatusResponse): string {
  if (data.features.upstoxConnectedAccounts) return 'Upstox connected accounts ready';
  const parts: string[] = [];
  if (!data.integrations.upstox.clientConfigured) parts.push('UPSTOX_CLIENT_ID');
  if (!data.integrations.upstox.redirectConfigured) parts.push('UPSTOX_REDIRECT_URI');
  if (!data.connectedAccounts.encryptionConfigured) parts.push('CONNECTED_ACCOUNTS_ENCRYPTION_KEY');
  if (!data.connectedAccounts.stateSecretConfigured) parts.push('CONNECTED_ACCOUNTS_STATE_SECRET');
  if (!data.firebaseAdmin.configured) parts.push('FIREBASE_ADMIN_*');
  return parts.length > 0 ? `Needs: ${parts.join(', ')}` : 'Partial config — check env vars';
}

function splitwiseHint(data: SetupStatusResponse): string {
  if (data.features.splitwise) return 'Splitwise integration ready';
  const parts: string[] = [];
  if (!data.integrations.splitwise.clientConfigured) parts.push('SPLITWISE_CLIENT_ID');
  if (!data.integrations.splitwise.redirectConfigured) parts.push('SPLITWISE_REDIRECT_URI');
  if (!data.integrationTokens.encryptionConfigured) parts.push('INTEGRATION_TOKEN_ENCRYPTION_KEY');
  if (!data.integrations.splitwise.stateSecretConfigured) parts.push('SPLITWISE_STATE_SECRET');
  if (!data.firebaseAdmin.configured) parts.push('FIREBASE_ADMIN_*');
  return parts.length > 0 ? `Needs: ${parts.join(', ')}` : 'Partial config — check env vars';
}

function adminHint(admin: SetupStatusResponse['firebaseAdmin']): string {
  if (admin.configured) return 'Firebase Admin SDK ready';
  const parts: string[] = [];
  if (!admin.hasProjectId) parts.push('FIREBASE_ADMIN_PROJECT_ID');
  if (!admin.hasClientEmail) parts.push('FIREBASE_ADMIN_CLIENT_EMAIL');
  if (!admin.hasPrivateKey) parts.push('FIREBASE_ADMIN_PRIVATE_KEY');
  return `Needs: ${parts.join(', ')}`;
}

function formatTimeAgo(isoString: string | null): string {
  if (!isoString) return '';
  const diff = Date.now() - new Date(isoString).getTime();
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function ModeBadge({ mode }: { mode: SetupStatusResponse['mode'] }) {
  const colors: Record<string, string> = {
    development: 'bg-soft text-link ',
    'self-hosted': 'bg-warn-soft text-warn ',
    hosted: 'bg-soft text-link ',
  };
  const labels: Record<string, string> = {
    development: 'Development',
    'self-hosted': 'Self-Hosted',
    hosted: 'Hosted',
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[13px] font-semibold uppercase tracking-wide ${colors[mode] || ''}`}>
      <Server className="h-3 w-3" />
      {labels[mode] || mode}
    </span>
  );
}

function StatusIcon({ status }: { status: HealthItemStatus }) {
  switch (status) {
    case 'trusted':
      return <CheckCircle className="h-4 w-4 text-link shrink-0 mt-0.5" />;
    case 'needs-attention':
      return <AlertCircle className="h-4 w-4 text-warn shrink-0 mt-0.5" />;
    case 'unavailable':
      return <XCircle className="h-4 w-4 text-mute shrink-0 mt-0.5" />;
  }
}

const STATUS_LABELS: Record<HealthItemStatus, string> = {
  trusted: 'Ready',
  'needs-attention': 'Needs Setup',
  unavailable: 'Not Available',
};

function StatusBadge({ status }: { status: HealthItemStatus }) {
  const styles: Record<HealthItemStatus, string> = {
    trusted: 'bg-soft text-link ',
    'needs-attention': 'bg-warn-soft text-warn ',
    unavailable: 'bg-track text-mute ',
  };
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[13px] font-medium ${styles[status]}`}>
      {STATUS_LABELS[status]}
    </span>
  );
}

function ImportanceBadge({ importance }: { importance: FeatureImportance }) {
  const styles: Record<FeatureImportance, string> = {
    required: 'bg-loss-soft text-loss ',
    recommended: 'bg-soft text-link ',
    optional: 'bg-track text-mute ',
  };
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[13px] font-medium ${styles[importance]}`}>
      {importance}
    </span>
  );
}

function VerificationBadge({ status }: { status: ClientVerificationResult['status'] }) {
  if (status === 'configured-not-tested') return null;
  const styles: Record<string, string> = {
    working: 'bg-soft text-link ',
    failed: 'bg-loss-soft text-loss ',
    'not-configured': 'bg-track text-mute ',
  };
  const icons: Record<string, React.ReactNode> = {
    working: <CheckCircle className="h-3 w-3" />,
    failed: <XCircle className="h-3 w-3" />,
    'not-configured': <AlertCircle className="h-3 w-3" />,
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[13px] font-medium ${styles[status] || ''}`}>
      {icons[status] || null}
      {status === 'working' ? 'verified' : status}
    </span>
  );
}

function EnvBlock({ snippet }: { snippet: EnvSnippet; key?: number }) {
  const [copied, setCopied] = useState(false);
  const text = snippet.template || snippet.vars.join(' ');
  const handleCopy = useCallback(() => {
    void navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [text]);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-medium text-mute">
          {snippet.vars.length === 1 ? 'Env var' : 'Env vars'}
        </span>
        <button type="button" onClick={handleCopy} className="flex items-center gap-1 text-[13px] text-mute hover:text-mute">
          <Copy className="h-3 w-3" />
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
      <code className="block rounded-part bg-page p-2.5 text-[13px] text-ink overflow-x-auto leading-relaxed">
        {snippet.template || snippet.vars.join('\n')}
      </code>
    </div>
  );
}

function SetupDetailPanel({ item, open, onClose }: { item: HealthItem; open: boolean; onClose: () => void }) {
  const detail = FEATURE_DETAILS[item.key];
  const verifyKey = VERIFY_KEYS[item.key];
  const verifyDetail = verifyKey ? FEATURE_DETAILS[verifyKey] : null;
  const verifyHint = verifyDetail?.verificationHint;

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <div className="space-y-5 p-1">
        <DialogHeader>
          <div className="flex items-center gap-2 mb-1">
            <DialogTitle>{item.label}</DialogTitle>
            <StatusBadge status={item.status} />
          </div>
          <DialogDescription>
            {detail?.summary || 'No additional details available.'}
          </DialogDescription>
        </DialogHeader>

        {detail && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1.5 text-[13px] text-mute">
                <AlertCircle className="h-3 w-3" />
                {detail.importance}
              </span>
              {detail.needsRestart && (
                <span className="flex items-center gap-1.5 text-[13px] text-warn">
                  <RefreshCw className="h-3 w-3" />
                  Restart or redeploy required
                </span>
              )}
            </div>

            <div className="space-y-3">
              {detail.envSnippets.map((snippet, idx) => (
                <EnvBlock key={idx} snippet={snippet} />
              ))}
            </div>

            {detail.redirectUri && (
              <div className="rounded-control border border-line bg-page p-3">
                <p className="text-[13px] font-medium text-mute mb-1">Redirect URI</p>
                <code className="text-[13px] text-ink break-all">{detail.redirectUri}</code>
              </div>
            )}

            <div className="space-y-2">
              <p className="text-sm font-medium text-ink">Setup steps</p>
              <ol className="space-y-2">
                {detail.instructions.map((step, idx) => (
                  <li key={idx} className="flex items-start gap-2 text-sm text-mute">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-track text-[13px] font-medium text-mute">
                      {idx + 1}
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            {verifyHint && (
              <div className="rounded-control border border-line bg-soft p-3">
                <p className="text-[13px] font-medium text-link mb-1">Verification info</p>
                <p className="text-[13px] text-link">{verifyHint}</p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              {detail.aiSettingsLink && (
                <Button
                  variant="default"
                  size="sm"
                  className="rounded-full bg-action text-on-action hover:bg-action-strong"
                  onClick={onClose}
                >
                  <Settings className="mr-1.5 h-3.5 w-3.5" />
                  Open AI Settings
                </Button>
              )}
              {detail.docsPath && (
                <Button variant="outline" size="sm" className="rounded-full" onClick={onClose}>
                  <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                  View docs
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

export function SetupHealthCard() {
  const [data, setData] = useState<SetupStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detailItem, setDetailItem] = useState<HealthItem | null>(null);
  const [verificationResults, setVerificationResults] = useState<Record<string, ClientVerificationResult>>({});
  const [testingCapabilities, setTestingCapabilities] = useState<Set<string>>(new Set());
  const [testingAll, setTestingAll] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [result, stored] = await Promise.all([
        fetchSetupStatus(),
        Promise.resolve(loadVerificationResults()),
      ]);
      setData(result);
      setVerificationResults(stored);
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Failed to load setup status';
      if (raw === 'Failed to fetch' || raw.includes('NetworkError') || raw.includes('network')) {
        setError('Cannot connect to the server. Make sure the app is running and retry.');
      } else {
        setError(raw);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleVerify = useCallback(async (healthKey: string) => {
    const verifyKey = VERIFY_KEYS[healthKey];
    if (!verifyKey) return;

    setTestingCapabilities((prev) => new Set(prev).add(verifyKey));

    try {
      const result = await verifyCapability(verifyKey);
      setVerificationResults((prev) => ({ ...prev, [verifyKey]: result }));
      saveVerificationResult(result);
    } catch (err) {
      const failed: ClientVerificationResult = {
        capabilityId: verifyKey,
        status: 'failed',
        checkedAt: new Date().toISOString(),
        errorCode: 'REQUEST_FAILED',
        errorMessage: err instanceof Error ? err.message : 'Verification request failed',
        guidance: { missingEnvKeys: [] },
      };
      setVerificationResults((prev) => ({ ...prev, [verifyKey]: failed }));
      saveVerificationResult(failed);
    } finally {
      setTestingCapabilities((prev) => {
        const next = new Set(prev);
        next.delete(verifyKey);
        return next;
      });
    }
  }, []);

  const handleVerifyAll = useCallback(async () => {
    setTestingAll(true);
    try {
      const results = await verifyAllCapabilities();
      const mapped: Record<string, ClientVerificationResult> = {};
      for (const r of results) {
        mapped[r.capabilityId] = r;
      }
      setVerificationResults((prev) => ({ ...prev, ...mapped }));
      saveVerificationResults(results);
    } catch (err) {
    } finally {
      setTestingAll(false);
    }
  }, []);

  const getResult = useCallback((healthKey: string): ClientVerificationResult | undefined => {
    const verifyKey = VERIFY_KEYS[healthKey];
    if (!verifyKey) return undefined;
    return verificationResults[verifyKey];
  }, [verificationResults]);

  const isTesting = useCallback((healthKey: string): boolean => {
    const verifyKey = VERIFY_KEYS[healthKey];
    if (!verifyKey) return false;
    return testingCapabilities.has(verifyKey);
  }, [testingCapabilities]);

  const hasConfiguredItems = data && buildItems(data).some((item) => item.status === 'trusted' || item.status === 'needs-attention');

  return (
    <Card className="rounded-control">
      <CardHeader>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-ink" />
            <CardTitle>What works</CardTitle>
          </div>
          <div className="flex items-center gap-2">
            {hasConfiguredItems && !loading && (
              <Button
                variant="outline"
                size="sm"
                className="min-h-11 text-[13px] rounded-full"
                onClick={handleVerifyAll}
                disabled={testingAll}
              >
                {testingAll ? (
                  <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                ) : (
                  <Play className="h-3 w-3 mr-1" />
                )}
                Verify All
              </Button>
            )}
            {data && <ModeBadge mode={data.mode} />}
          </div>
        </div>
        <CardDescription>
          {data?.mode === 'hosted'
            ? 'The shared services are set up. You can add your own keys.'
            : data?.mode === 'self-hosted'
            ? 'You run this Nexus yourself, so you add the keys. Most services have a free plan.'
            : 'This copy runs on your computer. Keys go into the file .env.local.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {loading && (
          <div className="flex items-center justify-center py-6">
            <Loader2 className="h-6 w-6 animate-spin text-mute" />
          </div>
        )}

        {error && (
          <div className="flex flex-col items-center gap-4 py-6">
            <div className="flex items-start gap-3 rounded-control border border-loss/30 bg-loss-soft px-5 py-4">
              <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-loss" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-loss">Diagnostics Unavailable</p>
                <p className="text-sm text-loss">{error}</p>
                <p className="text-[13px] text-loss">
                  The check could not be loaded. The status endpoint may be unreachable or the server environment is still initializing.
                </p>
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={load} className="rounded-full">
              <RefreshCw className="mr-2 h-3 w-3" />
              Retry
            </Button>
          </div>
        )}

        {data && !loading && (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {buildItems(data).map((item) => {
              const isNotReady = item.status !== 'trusted';
              const isOptional = item.importance === 'optional';
              const result = getResult(item.key);
              const testing = isTesting(item.key);
              const canTest = item.status === 'trusted' || item.status === 'needs-attention';

              return (
                <div
                  key={item.key}
                  className="flex flex-col gap-2 rounded-control border border-line bg-card p-3"
                >
                  <div className="flex items-start gap-3">
                    <StatusIcon status={item.status} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-ink truncate">
                          {item.label}
                        </span>
                        <StatusBadge status={item.status} />
                        {isNotReady && <ImportanceBadge importance={item.importance} />}
                        {result && !isNotReady && <VerificationBadge status={result.status} />}
                      </div>
                      {result && !isNotReady && result.checkedAt && (
                        <p className="mt-0.5 text-[13px] text-mute">
                          Last tested: {formatTimeAgo(result.checkedAt)}
                        </p>
                      )}
                      <p className="mt-0.5 text-[13px] text-mute leading-relaxed">
                        {item.hint}
                      </p>
                    </div>
                  </div>

                  {result?.status === 'failed' && result.errorMessage && (
                    <div className="flex items-start gap-2 pl-7">
                      <div className="rounded-part border border-loss/30 bg-loss-soft p-2 text-[13px] text-loss flex-1">
                        <p className="font-semibold mb-1">Verification failed — action needed</p>
                        <p>{result.errorMessage}</p>
                        {result.guidance.missingEnvKeys.length > 0 && (
                          <div className="mt-2 space-y-1">
                            <p className="text-[13px] font-medium uppercase tracking-wider text-loss">Missing environment variables</p>
                            <div className="flex flex-wrap gap-1">
                              {result.guidance.missingEnvKeys.map((key) => (
                                <code key={key} className="rounded-part bg-loss-soft px-1.5 py-0.5 text-[13px] text-loss">
                                  {key}
                                </code>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-2 pl-7 flex-wrap">
                    {item.status === 'trusted' ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="min-h-11 text-[13px] rounded-full text-link"
                        onClick={() => setDetailItem(item)}
                      >
                        <CheckCircle className="h-3 w-3 mr-1" />
                        View setup
                      </Button>
                    ) : isOptional ? (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="min-h-11 text-[13px] rounded-full text-mute"
                          onClick={() => setDetailItem(item)}
                        >
                          View steps
                        </Button>
                        <span className="text-[13px] text-mute">Optional</span>
                      </>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-11 text-[13px] rounded-full"
                        onClick={() => setDetailItem(item)}
                      >
                        Setup
                      </Button>
                    )}
                    {canTest && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-11 text-[13px] rounded-full"
                        onClick={() => void handleVerify(item.key)}
                        disabled={testing}
                      >
                        {testing ? (
                          <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                        ) : (
                          <Play className="h-3 w-3 mr-1" />
                        )}
                        {result ? 'Re-test' : 'Test'}
                      </Button>
                    )}
                    {result?.status === 'failed' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="min-h-11 text-[13px] rounded-full text-loss"
                        onClick={() => setDetailItem(item)}
                      >
                        <HelpCircle className="h-3 w-3 mr-1" />
                        Fix this
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      {detailItem && (
        <SetupDetailPanel
          item={detailItem}
          open={true}
          onClose={() => setDetailItem(null)}
        />
      )}
    </Card>
  );
}
