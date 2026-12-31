/**
 * What Nexus takes from a Consolidated Account Statement (CAS). Numbers that identify somebody (PAN, folio,
 * demat account, address, e-mail) are never part of it: only the last four digits of an account are.
 */
export type Issuer = 'CDSL' | 'NSDL' | 'CAMS' | 'KFintech';

export interface CasHolding {
  isin: string;
  name: string;
  kind: 'stock' | 'fund' | 'bond';
  units: number;
  /** Of one unit. Missing where the statement prints none. */
  price?: number;
  value: number;
  /** Only where the statement prints it. */
  cost?: number;
  /** NSE symbol, which only some statements print. */
  symbol?: string;
}

export interface CasAccount {
  key: string;
  holderKey: string;
  type: 'demat' | 'folios';
  label: string;
  /** The broker or bank, for a demat account. */
  broker?: string;
  holdings: CasHolding[];
  /** What the statement itself says this account is worth. */
  stated: number | null;
}

export interface CasStatement {
  issuer: Issuer;
  asOf: number;
  /** One for each name, or each set of joint names. Used for one question, never saved. */
  holders: Array<{ key: string; name: string }>;
  accounts: CasAccount[];
  /** The total the statement prints for everything Nexus reads. */
  stated: number | null;
  /** What did not add up or could not be read. Saving then needs a separate yes. */
  problems: string[];
  notes: string[];
}

export const rupees = (amount: number) => amount.toLocaleString('en-CA', { style: 'currency', currency: 'INR' });
