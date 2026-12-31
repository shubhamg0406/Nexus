import Papa from 'papaparse';
import type { Asset } from '../store/db';

export type ListCountry = 'Canada' | 'India';

const START = ['Purchase Date', 'Owner', 'Holding Name', 'Ticker', 'Type', 'Holding Platform', 'Comments', 'Qty'];
const COLUMNS: Record<ListCountry, string[]> = {
  Canada: [...START, 'Avg Purchase Price', 'Purchase Value', 'Current Price', 'Current Value', 'US or CAD'],
  India: [...START, 'Average Purchase Price', 'Purchase Value', 'Current Price', 'Current Value'],
};

type Cell = string | number;
const toCsv = (country: ListCountry, rows: Cell[][]) => Papa.unparse({ fields: COLUMNS[country], data: rows });

export const emptyTemplate = (country: ListCountry) => toCsv(country, []);

/** Invented, and never the person's own holdings: people share an example to ask for help. */
const EXAMPLES: Record<ListCountry, Cell[][]> = {
  Canada: [
    ['2024-01-15', 'Alex', 'Example Canada ETF', 'TSE:EXMPL', 'TFSA', 'Example Broker', '', 20, 30, 600, 34, 680, 'CAD'],
    ['2024-02-15', 'Sam', 'Example US Company', 'NASDAQ:EXMPL', 'Stocks', 'Example Broker', '', 5, 100, 500, 112, 560, 'USD'],
    ['2024-03-15', 'Sam', 'Savings', '', 'Cash', 'Example Bank', '', 1, 2500, 2500, 2500, 2500, 'CAD'],
  ],
  India: [
    ['2024-01-15', 'Alex', 'Example India Company', 'NSE:EXMPL', 'Stocks', 'Example Broker', '', 10, 150, 1500, 171, 1710],
    ['2024-02-15', 'Sam', 'Provident fund', '', 'PPF', 'Example Bank', '', 1, 50000, 50000, 53500, 53500],
  ],
};
export const exampleList = (country: ListCountry) => toCsv(country, EXAMPLES[country]);

/** Every holding of a country as a table. "US or CAD" is the currency of the amounts in the row. */
export function exportList(country: ListCountry, assets: Asset[]) {
  const known = (value: number | undefined) => (typeof value === 'number' && Number.isFinite(value) && value !== 0 ? value : '');
  return toCsv(country, assets.filter((asset) => asset.country === country).map((asset) => {
    const quantity = Number.isFinite(asset.quantity) ? asset.quantity : 0;
    return [
      asset.purchaseDate ?? '', asset.owner ?? '', asset.name ?? '', asset.ticker ?? '', asset.assetClass ?? '', asset.holdingPlatform ?? '', asset.comments ?? '',
      known(quantity), quantity > 0 ? known(asset.costBasis / quantity) : '', known(asset.costBasis), known(asset.currentPrice), known((asset.currentPrice ?? 0) * quantity),
      ...(country === 'Canada' ? [asset.currency] : []),
    ];
  }));
}

export function downloadCsv(csv: string, name: string) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
