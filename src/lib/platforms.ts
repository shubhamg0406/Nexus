import { normalizePlatform } from './statements/types';

export type SourceMethod = 'direct' | 'file' | 'hand';

export interface PlatformGuide {
  /** `**bold**` marks what to look for on the page. */
  steps: string[];
  minutes: number;
  /** Where the steps start. */
  url: string;
  /** Said when the platform's own pages do not confirm every step. */
  unsure?: string;
  computerOnly?: string;
}

export interface Platform {
  id: string;
  name: string;
  /** Normalised names. Short ones must be a whole word, so "Coin" is not "Coinbase". */
  aliases: string[];
  method: SourceMethod;
  /** One line on why this method is the recommended one. */
  why: string;
  everyDays: number;
  fileGuide?: PlatformGuide;
  /** Shown above the form when the values are typed in. */
  handHint?: string;
  directId?: 'ibkr' | 'upstox';
}

const MONTH = 30;
const QUARTER = 91;

export const PLATFORMS: Platform[] = [
  {
    id: 'ibkr', name: 'Interactive Brokers', aliases: ['interactivebroker', 'ibkr'], method: 'direct', directId: 'ibkr', everyDays: MONTH,
    why: 'Interactive Brokers can send Nexus a report. It lists your holdings and cannot trade.',
    fileGuide: {
      minutes: 3, url: 'https://www.interactivebrokers.com/portal', unsure: 'Menu names can differ slightly in your account.',
      steps: ['Log in to the **Client Portal**.', 'Open **Performance & Reports**, then **Statements**.', 'Choose the **Activity** statement for one account and the latest day.', 'Select **Download CSV**.'],
    },
  },
  {
    id: 'wealthsimple', name: 'Wealthsimple', aliases: ['wealthsimple'], method: 'file', everyDays: MONTH,
    why: 'One download covers all of this person\u2019s Wealthsimple accounts, and no password is shared.',
    fileGuide: {
      minutes: 2, url: 'https://my.wealthsimple.com', computerOnly: 'The Wealthsimple phone app does not offer this file.',
      steps: ['Log in at **wealthsimple.com**.', 'Open the **Profile** menu at the bottom left, then **Documents**.', 'Select **Generate document**, then **Holdings report (CSV)**.', 'Keep today as the **As of date** and select **Next**.', 'Select every account, then **Download CSV**.'],
    },
  },
  {
    id: 'webull', name: 'Webull', aliases: ['webull'], method: 'hand', everyDays: MONTH,
    why: 'Webull offers no file of your holdings.',
    handHint: 'Your monthly statement in the Webull app lists every holding.',
  },
  {
    id: 'upstox', name: 'Upstox', aliases: ['upstox'], method: 'direct', directId: 'upstox', everyDays: MONTH,
    why: 'Upstox connects directly. You sign in on Upstox\u2019s own page.',
  },
  {
    id: 'zerodha', name: 'Zerodha', aliases: ['zerodha', 'kite', 'coin'], method: 'file', everyDays: MONTH,
    why: 'One download lists every stock and fund in the account.',
    fileGuide: {
      minutes: 3, url: 'https://console.zerodha.com/portfolio/holdings',
      steps: ['Log in to **Console** and open **Portfolio**, then **Holdings**.', 'Download the holdings as **XLSX**.', 'Open the file and save the **Equity** sheet as **CSV**.', 'If you hold funds, do the same with the **Mutual Funds** sheet afterwards.'],
      unsure: 'Sheet names can differ slightly in your file.',
    },
  },
  { id: 'groww', name: 'Groww', aliases: ['groww'], method: 'hand', everyDays: MONTH, why: 'Groww\u2019s own connection costs money, so it is not used.' },
  { id: 'etmoney', name: 'ET Money', aliases: ['etmoney'], method: 'hand', everyDays: MONTH, why: 'Nexus found no holdings file from ET Money.' },
  { id: 'phonepe', name: 'PhonePe', aliases: ['phonepe'], method: 'hand', everyDays: MONTH, why: 'Nexus found no holdings file from PhonePe.' },
  {
    id: 'fidelity', name: 'Fidelity', aliases: ['fidelity'], method: 'file', everyDays: QUARTER,
    why: 'Fidelity\u2019s positions page has a download.',
    fileGuide: {
      minutes: 3, url: 'https://www.fidelity.com', unsure: 'Not confirmed for employer share plans. If there is no download, enter the values by hand.',
      steps: ['Log in and open **Positions**.', 'Select **Download** near the top of the list.', 'Save the **CSV** file.'],
    },
  },
  { id: 'qtrade', name: 'Qtrade', aliases: ['qtrade'], method: 'hand', everyDays: QUARTER, why: 'Nexus found no holdings file from Qtrade.' },
  { id: 'itrade', name: 'Scotia iTRADE', aliases: ['itrade'], method: 'hand', everyDays: QUARTER, why: 'Its downloads list transactions, not holdings.' },
  { id: 'morganstanley', name: 'Morgan Stanley', aliases: ['morganstanley', 'shareworks'], method: 'hand', everyDays: QUARTER, why: 'Nexus found no holdings file from Morgan Stanley.' },
  { id: 'tangerine', name: 'Tangerine', aliases: ['tangerine'], method: 'hand', everyDays: MONTH, why: 'Its downloads list transactions, not balances.' },
  { id: 'sunlife', name: 'Sun Life', aliases: ['sunlife'], method: 'hand', everyDays: QUARTER, why: 'Sun Life offers statements as PDF only.' },
  { id: 'manulife', name: 'Manulife', aliases: ['manulife'], method: 'hand', everyDays: QUARTER, why: 'Nexus found no holdings file from Manulife.' },
  { id: 'wise', name: 'Wise', aliases: ['wise'], method: 'hand', everyDays: MONTH, why: 'A Wise connection could also move money, so it is not used.' },
  { id: 'sbi', name: 'SBI', aliases: ['sbi', 'statebankofindia'], method: 'hand', everyDays: MONTH, why: 'There is only a balance to copy.' },
  { id: 'hdfc', name: 'HDFC Bank', aliases: ['hdfc', 'hdfcbank'], method: 'hand', everyDays: MONTH, why: 'There is only a balance to copy.' },
  { id: 'nps', name: 'NPS', aliases: ['nps', 'kfintech'], method: 'hand', everyDays: QUARTER, why: 'There is only a value to copy.' },
  {
    id: 'indianstatement', name: 'Indian statement (CAS)', aliases: ['indianstatement'], method: 'file', everyDays: MONTH,
    why: 'One PDF lists the stocks, funds and bonds of everyone in it, whichever app they were bought with.',
  },
  { id: 'epfo', name: 'EPF', aliases: ['epf', 'epfo'], method: 'hand', everyDays: 365, why: 'Interest is added once a year.', handHint: 'Your EPFO passbook shows the balance.' },
];

/** One statement from India's depositories or fund registrars can cover several people and every broker. */
export const INDIAN_STATEMENT = 'Indian statement (CAS)';
export const INDIAN_STATEMENT_ID = 'indianstatement';
/** They come once a month, some weeks after its end. By then there is a newer one. */
export const INDIAN_STATEMENT_DAYS = 62;

const HALF_YEAR = 182;

/** Platforms Nexus does not know can still send a file or be typed in. */
export function getPlatform(name: string): Platform {
  const key = normalizePlatform(name);
  const words = name.toLowerCase().split(/[^a-z0-9]+/);
  const known = PLATFORMS.find((platform) => platform.id === key || platform.aliases.some((alias) => (alias.length > 4 ? key.includes(alias) : words.includes(alias))));
  if (known) return known;
  if (!key) return { id: '', name: 'No place named', aliases: [], method: 'hand', everyDays: HALF_YEAR, why: 'Property, gold and similar things have no file to upload.' };
  return { id: key, name: name.trim(), aliases: [key], method: 'hand', everyDays: QUARTER, why: 'Nexus has no reader made for this platform.' };
}
