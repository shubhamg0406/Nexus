import type { SetupStatusResponse } from './setupStatusApi';

export type CostPosture = 'free' | 'bring-your-own-key' | 'hosted-managed' | 'paid-third-party' | 'unsupported';

export type SetupStatus = 'ready' | 'needs-key' | 'needs-setup' | 'unavailable';

export interface ProviderCapabilityRow {
  key: string;
  capability: string;
  description: string;
  hostedAvailable: boolean;
  userKeySupported: boolean;
  costPosture: CostPosture;
  docsPath?: string;
  envVars?: string[];
}

export interface ProviderCapabilityDisplayRow extends ProviderCapabilityRow {
  setupStatus: SetupStatus;
  setupHint: string;
}

function postureLabel(posture: CostPosture): string {
  switch (posture) {
    case 'free': return 'Free';
    case 'bring-your-own-key': return 'Your own key';
    case 'hosted-managed': return 'Included';
    case 'paid-third-party': return 'Paid service';
    case 'unsupported': return 'Unsupported';
  }
}

export function postureBadgeStyle(posture: CostPosture): string {
  switch (posture) {
    case 'free':
      return 'bg-soft text-gain';
    case 'bring-your-own-key':
      return 'bg-soft text-link';
    case 'hosted-managed':
      return 'bg-soft text-link';
    case 'paid-third-party':
      return 'bg-warn-soft text-warn';
    case 'unsupported':
      return 'bg-track text-mute';
  }
}

function statusBadgeStyle(status: SetupStatus): string {
  switch (status) {
    case 'ready':
      return 'bg-soft text-gain';
    case 'needs-key':
      return 'bg-warn-soft text-warn';
    case 'needs-setup':
      return 'bg-loss-soft text-loss';
    case 'unavailable':
      return 'bg-track text-mute';
  }
}

function statusLabel(status: SetupStatus): string {
  switch (status) {
    case 'ready': return 'Ready';
    case 'needs-key': return 'Needs Key';
    case 'needs-setup': return 'Needs Setup';
    case 'unavailable': return 'Unavailable';
  }
}

const PROVIDER_ROWS: ProviderCapabilityRow[] = [
  {
    key: 'yahoo',
    capability: 'Yahoo Finance (fallback)',
    description: 'Free price fallback for US/Canada equities. Works without any API key.',
    hostedAvailable: true,
    userKeySupported: false,
    costPosture: 'free',
    docsPath: 'docs/capability-cost-posture.md',
  },
  {
    key: 'massive',
    capability: 'Massive',
    description: 'US equity pricing with better coverage than Yahoo. Free tier available.',
    hostedAvailable: true,
    userKeySupported: true,
    costPosture: 'bring-your-own-key',
    docsPath: 'docs/capability-cost-posture.md',
    envVars: ['MASSIVE_API_KEY'],
  },
  {
    key: 'alpha-vantage',
    capability: 'Alpha Vantage',
    description: 'Canada equity fallback pricing. Free tier available.',
    hostedAvailable: true,
    userKeySupported: true,
    costPosture: 'bring-your-own-key',
    docsPath: 'docs/capability-cost-posture.md',
    envVars: ['ALPHA_VANTAGE_API_KEY'],
  },
  {
    key: 'gemini',
    capability: 'Gemini',
    description: 'AI-powered portfolio Q&A and screenshot OCR via Gemini models.',
    hostedAvailable: true,
    userKeySupported: true,
    costPosture: 'bring-your-own-key',
    docsPath: 'docs/capability-cost-posture.md',
    envVars: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  },
  {
    key: 'deepseek',
    capability: 'DeepSeek',
    description: 'AI-powered portfolio Q&A; vision OCR depends on model selection.',
    hostedAvailable: true,
    userKeySupported: true,
    costPosture: 'bring-your-own-key',
    docsPath: 'docs/capability-cost-posture.md',
  },
  {
    key: 'logo-dev',
    capability: 'Logo.dev',
    description: 'Mutual fund and stock logos in the asset list.',
    hostedAvailable: true,
    userKeySupported: true,
    costPosture: 'bring-your-own-key',
    docsPath: 'docs/capability-cost-posture.md',
    envVars: ['VITE_LOGO_DEV_PUBLISHABLE_KEY', 'LOGO_DEV_SECRET_KEY'],
  },
  {
    key: 'upstox',
    capability: 'Upstox',
    description: 'India stock pricing and connected-account portfolio sync.',
    hostedAvailable: true,
    userKeySupported: true,
    costPosture: 'bring-your-own-key',
    docsPath: 'docs/capability-cost-posture.md',
    envVars: ['UPSTOX_CLIENT_ID', 'UPSTOX_CLIENT_SECRET', 'UPSTOX_REDIRECT_URI'],
  },
  {
    key: 'splitwise',
    capability: 'Splitwise',
    description: 'Sync shared expenses and balances into your portfolio.',
    hostedAvailable: true,
    userKeySupported: true,
    costPosture: 'bring-your-own-key',
    docsPath: 'docs/capability-cost-posture.md',
    envVars: ['SPLITWISE_CLIENT_ID', 'SPLITWISE_CLIENT_SECRET'],
  },
  {
    key: 'cas-parser',
    capability: 'Indian statements',
    description: 'Parse India mutual fund CAS PDFs for holdings import. Self-host or use paid cloud API.',
    hostedAvailable: false,
    userKeySupported: true,
    costPosture: 'paid-third-party',
    docsPath: 'docs/capability-cost-posture.md',
    envVars: ['CAS_PARSER_SERVICE_URL', 'CAS_PARSER_API_KEY', 'CAS_PARSER_ALLOW_EXTERNAL_FALLBACK'],
  },
];

function resolveStatus(row: ProviderCapabilityRow, data: SetupStatusResponse): { status: SetupStatus; hint: string } {
  switch (row.key) {
    case 'yahoo':
      return { status: 'ready', hint: 'Always available. No setup needed.' };

    case 'massive':
      if (data.pricing.massive.configured) {
        return { status: 'ready', hint: 'MASSIVE_API_KEY is configured.' };
      }
      return { status: 'needs-key', hint: 'Set MASSIVE_API_KEY in server env.' };

    case 'alpha-vantage':
      if (data.pricing.alphaVantage.configured) {
        return { status: 'ready', hint: 'ALPHA_VANTAGE_API_KEY is configured.' };
      }
      return { status: 'needs-key', hint: 'Set ALPHA_VANTAGE_API_KEY in server env.' };

    case 'gemini':
      if (data.ai.serverKey.configured) {
        return { status: 'ready', hint: 'Server-level Gemini key configured.' };
      }
      if (data.ai.userCredentialsSupported) {
        return { status: 'ready', hint: 'User key supported - add in Settings → Advanced → Key for reading screenshots.' };
      }
      return { status: 'needs-key', hint: 'Set GEMINI_API_KEY or add user key in Settings → Advanced → Key for reading screenshots.' };

    case 'deepseek':
      if (data.ai.userCredentialsSupported) {
        return { status: 'ready', hint: 'User key supported - add in Settings → Advanced → Key for reading screenshots.' };
      }
      return { status: 'needs-key', hint: 'Add a DeepSeek API key in Settings → Advanced → Key for reading screenshots.' };

    case 'logo-dev':
      if (data.features.logoProvider) {
        return { status: 'ready', hint: 'Logo provider key configured.' };
      }
      return { status: 'needs-key', hint: 'Set VITE_LOGO_DEV_PUBLISHABLE_KEY or LOGO_DEV_SECRET_KEY.' };

    case 'upstox':
      if (data.features.upstoxConnectedAccounts) {
        return { status: 'ready', hint: 'Upstox connected accounts ready.' };
      }
      if (data.integrations.upstox.clientConfigured) {
        return { status: 'needs-setup', hint: 'Upstox client configured but missing encryption/state secrets.' };
      }
      return { status: 'needs-key', hint: 'Set UPSTOX_CLIENT_ID, UPSTOX_CLIENT_SECRET, and related env vars.' };

    case 'splitwise':
      if (data.features.splitwise) {
        return { status: 'ready', hint: 'Splitwise integration ready.' };
      }
      if (data.integrations.splitwise.clientConfigured) {
        return { status: 'needs-setup', hint: 'Splitwise client configured but missing state/encryption secrets.' };
      }
      return { status: 'needs-key', hint: 'Set SPLITWISE_CLIENT_ID, SPLITWISE_CLIENT_SECRET, and related env vars.' };

    case 'cas-parser':
      if (data.features.casParser) {
        return {
          status: 'ready',
          hint: data.casParser.hasServiceUrl
            ? 'Self-hosted parser configured.'
            : 'External fallback (casparser.in) enabled.',
        };
      }
      return { status: 'needs-key', hint: 'Set CAS_PARSER_SERVICE_URL or CAS_PARSER_API_KEY + ALLOW_EXTERNAL_FALLBACK.' };

    default:
      return { status: 'unavailable', hint: 'Status unknown.' };
  }
}

export function getProviderCapabilityRows(data: SetupStatusResponse): ProviderCapabilityDisplayRow[] {
  return PROVIDER_ROWS.map((row) => {
    const { status, hint } = resolveStatus(row, data);
    return { ...row, setupStatus: status, setupHint: hint };
  });
}

export {
  postureLabel,
  statusLabel,
  statusBadgeStyle,
  PROVIDER_ROWS,
};
