import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { flexTrades, flexYear, TRADES, tradesStatement, wealthsimpleTrades } from './samples';

/** `npm run samples:average-cost -- <folder>` writes invented files, to try the average cost for tax by hand. */
const folder = process.argv[2] ?? 'average-cost-samples';
const IB = 'Interactive Brokers, Alex';
const files: Array<[string, string, string, string]> = [
  ['1-ib-2024.xml', flexYear[2024](), IB, 'Three purchases (two are parts of one order) and one sale with a gain. The bond ETF fits the units held. EXCO does not: 40 units are from 2023, so it stays “Not complete” and says that units are missing.'],
  ['2-ib-2025.xml', flexYear[2025](), IB, 'A loss with 20 units bought again 13 days later: a part of it is not allowed. And a sale agreed on 31 December 2025 that settled on 2 January 2026: it belongs to 2026.'],
  ['3-ib-2026.xml', flexYear[2026](), IB, 'A split and units that were moved out. Nexus has to stop there and ask about both. Answers that fit: 2 new units for each old one, then a move to a TFSA with any value.'],
  ['4-ib-2023-older.xml', flexYear[2023](), IB, 'An older purchase. Your holdings must stay as they are. Before saving, Nexus has to show which years and sales change, and by how much. After files 1 and 2 it completes EXCO: both years go from “not known” to an amount. Load it before file 3 to see that, or after the answers of file 3.'],
  ['5-ib-2025.csv', tradesStatement(), IB, 'File 2 as a CSV statement without settlement dates. After file 2 it adds nothing.'],
  ['6-ib-without-trades.xml', flexTrades({ from: '2026-01-01', to: '2026-12-29', hasTrades: false, positions: [{ symbol: 'EXCO', units: 180, price: 35.6, cost: 9400 }] }), IB, 'A report without the section Trades. Nexus has to say so.'],
  ['7-ib-odd.xml', flexTrades({ from: '2026-01-01', to: '2026-12-29', trades: [{ day: '2026-02-02', symbol: 'EUCO', units: 5, price: 10, currency: 'EUR' }, { day: '2026-02-03', symbol: 'EXCO 260619C00080000', units: 1, price: 300, category: 'OPT' }], hasOther: false, positions: [{ symbol: 'EXCO', units: 180, price: 35.6, cost: 9400 }] }), IB, 'A purchase in euros and an option. Both are left out and named, and so are the two sections that are missing.'],
  ['8-ws-activity.csv', wealthsimpleTrades(), 'Wealthsimple, Alex', 'A dividend that bought units, a sale, units that came in, and a purchase of EXCO in a TFSA nine days after the loss in file 2. After file 2 that loss has to wait for an answer. A crypto trade is left out and named.'],
  ['9-ws-activity-without-units.csv', wealthsimpleTrades({ withoutColumn: 'quantity' }), 'Wealthsimple, Alex', 'The column with the units is missing. Nexus reads the dividend and says that it read no purchases.'],
];
mkdirSync(folder, { recursive: true });
for (const [name, text] of files) writeFileSync(join(folder, name), text);
writeFileSync(join(folder, 'README.md'), `# Invented files with purchases and sales\n\nThe accounts, companies and amounts do not exist. Start \`npm run dev:mock\` and open \`http://localhost:6868/?scene=new\`.\n\nIn Update, choose **Add a place**, the place and the person below, then **Upload a file**. Load them in order, or 1, 2, 4, 3. The result is under Holdings, **Average cost for tax**. The exchange rates come from the Bank of Canada, so the page needs the internet.\n\n${files.map(([name, , place, about]) => `- \`${name}\` (${place}): ${about}`).join('\n')}\n`);
console.log(`${files.length} files with ${Object.values(TRADES).flat().length} trades and more are in ${folder}.`);
