import React from 'react';
import {
  BadgeDollarSign,
  Briefcase,
  Building2,
  ChartCandlestick,
  Coins,
  Gem,
  Globe,
  HandCoins,
  Home,
  Landmark,
  Layers3,
  PieChart,
  ReceiptText,
  Shield,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';

type Branding = {
  icon: React.ReactNode;
};

type AssetBrandingRule = {
  category: string;
  matchers: string[];
  icon: React.ReactNode;
};

const BRANDING_RULES: AssetBrandingRule[] = [
  {
    category: 'index-fund',
    matchers: ['index fund'],
    icon: <Layers3 className="h-5 w-5" />,
  },
  {
    category: 'mutual-fund',
    matchers: ['mutual fund', 'mf'],
    icon: <Landmark className="h-5 w-5" />,
  },
  {
    category: 'etf',
    matchers: ['etf'],
    icon: <PieChart className="h-5 w-5" />,
  },
  {
    category: 'stock',
    matchers: ['stock', 'equity', 'share'],
    icon: <ChartCandlestick className="h-5 w-5" />,
  },
  {
    category: 'bond',
    matchers: ['bond', 'debt', 'fixed income'],
    icon: <ReceiptText className="h-5 w-5" />,
  },
  {
    category: 'fixed-deposit',
    matchers: ['fixed deposit', 'term deposit', 'fd', 'gic'],
    icon: <BadgeDollarSign className="h-5 w-5" />,
  },
  {
    category: 'cash',
    matchers: ['cash', 'savings', 'checking', 'wallet'],
    icon: <Wallet className="h-5 w-5" />,
  },
  {
    category: 'gold',
    matchers: ['gold'],
    icon: <Gem className="h-5 w-5" />,
  },
  {
    category: 'silver',
    matchers: ['silver'],
    icon: <Gem className="h-5 w-5" />,
  },
  {
    category: 'commodity',
    matchers: ['commodity'],
    icon: <Gem className="h-5 w-5" />,
  },
  {
    category: 'real-estate',
    matchers: ['real estate', 'property', 'home', 'reit'],
    icon: <Home className="h-5 w-5" />,
  },
  {
    category: 'retirement',
    matchers: ['retirement', 'pension', 'nps'],
    icon: <Shield className="h-5 w-5" />,
  },
  {
    category: 'provident-fund',
    matchers: ['provident fund', 'provident', 'epf', 'ppf'],
    icon: <Building2 className="h-5 w-5" />,
  },
  {
    category: 'insurance',
    matchers: ['insurance'],
    icon: <ShieldCheck className="h-5 w-5" />,
  },
  {
    category: 'crypto',
    matchers: ['crypto', 'bitcoin', 'ethereum', 'btc', 'eth', 'digital asset', 'digital'],
    icon: <Coins className="h-5 w-5" />,
  },
  {
    category: 'loan',
    matchers: ['loan', 'liability', 'debt owed'],
    icon: <HandCoins className="h-5 w-5" />,
  },
  {
    category: 'splitwise',
    matchers: ['splitwise', 'receivable', 'payable', 'settlement'],
    icon: <Users className="h-5 w-5" />,
  },
  {
    category: 'broker',
    matchers: ['broker', 'trading account', 'connected account', 'tfsa', 'rrsp', 'fhsa'],
    icon: <Briefcase className="h-5 w-5" />,
  },
  {
    category: 'international',
    matchers: ['international', 'global'],
    icon: <Globe className="h-5 w-5" />,
  },
  {
    category: 'alternative',
    matchers: ['alternative'],
    icon: <Sparkles className="h-5 w-5" />,
  },
  {
    category: 'other',
    matchers: ['other', 'uncategorized'],
    icon: <Layers3 className="h-5 w-5" />,
  },
];

function matchAssetClass(name: string, matchers: string[]): boolean {
  const normalized = name.trim().toLowerCase();
  for (const matcher of matchers) {
    const m = matcher.toLowerCase();
    if (m.length <= 2) {
      if (normalized === m) return true;
      const words = normalized.split(/\s+/);
      if (words.includes(m)) return true;
    } else {
      if (normalized.includes(m)) return true;
    }
  }
  return false;
}

export function resolveAssetClassBranding(name: string): string {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return 'other';
  for (const rule of BRANDING_RULES) {
    if (matchAssetClass(normalized, rule.matchers)) {
      return rule.category;
    }
  }
  return 'other';
}

function getBranding(name: string): Branding {
  const normalized = name.trim().toLowerCase();
  if (!normalized) {
    return {
      icon: <Layers3 className="h-5 w-5" />,
    };
  }
  for (const rule of BRANDING_RULES) {
    if (matchAssetClass(normalized, rule.matchers)) {
      return {
        icon: rule.icon,
      };
    }
  }
  return {
    icon: <Layers3 className="h-5 w-5" />,
  };
}

export const getClassIcon = (name: string) => getBranding(name).icon;

export function AssetClassLogo({
  name,
  image,
  className = '',
}: {
  name: string;
  image?: string;
  className?: string;
}) {
  const branding = getBranding(name);

  if (image) {
    return (
      <div className={`overflow-hidden rounded-2xl border border-line bg-logo-back ${className}`}>
        <img src={image} alt={`${name} logo`} className="h-full w-full object-contain" />
      </div>
    );
  }

  return (
    <div className={`flex items-center justify-center rounded-2xl bg-track text-bar ${className}`}>
      {branding.icon}
    </div>
  );
}
