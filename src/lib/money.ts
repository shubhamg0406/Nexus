import type { DisplayCurrency } from './portfolioMetrics';

const formatters = new Map<string, Intl.NumberFormat>();

/** "$1,200" is Canadian, "US$1,200" American, "₹1,20,000" Indian. A dash when it cannot be worked out. */
export function money(value: number, currency: DisplayCurrency, digits: 0 | 2 = 0) {
  if (!Number.isFinite(value)) return '—';
  const key = `${currency}${digits}`;
  if (!formatters.has(key)) {
    formatters.set(key, new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-CA', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }));
  }
  const text = formatters.get(key)!.format(Math.abs(value));
  return value < 0 && /[1-9]/.test(text) ? `−${text}` : text;
}

/** The same, with a plus in front of a gain. */
export function change(value: number, currency: DisplayCurrency, digits: 0 | 2 = 0) {
  const text = money(value, currency, digits);
  return value > 0 && /[1-9]/.test(text) ? `+${text}` : text;
}

export function percent(value: number | null, digits = 1) {
  if (value === null || !Number.isFinite(value)) return '—';
  const text = `${Math.abs(value * 100).toFixed(digits)}%`;
  return `${/[1-9]/.test(text) ? (value < 0 ? '−' : '+') : ''}${text}`;
}

export function share(value: number) {
  if (!Number.isFinite(value)) return '—';
  const size = Math.abs(value * 100);
  const text = size > 0 && size < 0.1 ? '<0.1%' : `${size.toFixed(1)}%`;
  return value < 0 ? `−${text}` : text;
}
