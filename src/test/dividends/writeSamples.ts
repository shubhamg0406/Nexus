import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { activityStatement, flexOddities, flexPayments, flexReport, wealthsimpleActivity } from './samples';

/** `npm run samples:dividends -- <folder>` writes invented files, to try dividends by hand. */
const folder = process.argv[2] ?? 'dividend-samples';
const files: Array<[string, string, string, string]> = [
  ['1-ib-2025.xml', flexReport({ payments: flexPayments(2025), from: '2025-01-01', to: '2025-12-31' }), 'Interactive Brokers, Alex', 'Last year. One holding, OLDCO, is not held now. 5 dividends, US$1,116.40 before tax.'],
  ['2-ib-2026.xml', flexReport({ payments: flexPayments(2026) }), 'Interactive Brokers, Alex', 'This year. After it, Home compares the same days. Load it twice: the second time adds nothing.'],
  ['3-ib-2026-odd.xml', flexReport({ payments: [...flexPayments(2026), ...flexOddities] }), 'Interactive Brokers, Alex', 'File 2 and more: a dividend that was taken back, three equal ones on one day (all three count), and one in euros, which is left out and named.'],
  ['4-ib-2026-one-day-later.csv', activityStatement({ payments: flexPayments(2026), later: 1 }), 'Interactive Brokers, Alex', 'File 2 as a CSV statement, every date a day later. Nexus has to ask whether they are the same.'],
  ['5-ib-without-dividends.xml', flexReport({ hasSection: false }), 'Interactive Brokers, Alex', 'A report without the section. Nexus has to say so.'],
  ['6-ws-activity.csv', wealthsimpleActivity(), 'Wealthsimple, Sam', 'Two years. One dividend was reinvested; one is dated on the last evening of a month.'],
  ['7-ws-activity-other-columns.csv', wealthsimpleActivity({ kind: 'effective_date' }), 'Wealthsimple, Sam', 'File 6 with the dates in other columns. After file 6 it adds nothing.'],
  ['8-ws-activity-changed.csv', wealthsimpleActivity({ withoutColumn: 'currency' }), 'Wealthsimple, Sam', 'A column is missing. Nexus has to refuse it and name the column.'],
];
mkdirSync(folder, { recursive: true });
for (const [name, text] of files) writeFileSync(join(folder, name), text);
writeFileSync(join(folder, 'README.md'), `# Invented files with dividends\n\nThe accounts, companies and amounts do not exist. Start \`npm run dev:mock\` and open \`http://localhost:6868/?scene=new\`, which has no dividends yet.\n\nIn Update, choose **Add a place**, the place and the person below, then **Upload a file**.\n\n${files.map(([name, , place, about]) => `- \`${name}\` (${place}): ${about}`).join('\n')}\n`);
console.log(`${files.length} files are in ${folder}.`);
