import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { camsPdf, cdslPdf, nsdlPdf, SECRETS } from './samples';

/** `npm run samples:cas -- <folder>` writes the invented statements, to try the import by hand. */
const folder = process.argv[2] ?? 'cas-samples';
const files: Array<[string, Uint8Array, string]> = [
  ['1-cdsl.pdf', cdslPdf(), 'Asha, Asha with Ravi, and fund folios. Everything adds up.'],
  ['2-nsdl.pdf', nsdlPdf(), 'Ravi: shares with symbols, a bond, a gold bond, and folios. Everything adds up.'],
  ['3-cams-detailed.pdf', camsPdf(), 'Folios of Asha and Ravi with what was paid. Everything adds up.'],
  ['4-kfintech-detailed.pdf', camsPdf({ mark: 'KFINCASWS-00000000-1.0' }), 'The same, from KFintech.'],
  ['5-cdsl-totals-wrong.pdf', cdslPdf({ wrongBy: 500 }), 'The printed total is 500 too high: Nexus has to warn and wait.'],
  ['6-cdsl-unreadable-line.pdf', cdslPdf({ hasBadLine: true }), 'One line does not fit: Nexus has to name it.'],
  ['7-cdsl-old.pdf', cdslPdf({ day: '31-10-2024' }), 'From October 2024: Nexus has to say that newer data is saved, if there is any.'],
  ['8-cams-summary.pdf', camsPdf({ kind: 'Summary' }), 'Nexus has to refuse it and ask for "Detailed".'],
  ['9-no-password.pdf', cdslPdf({}, ''), 'Opens without a password.'],
  ['10-cdsl-more-units.pdf', cdslPdf({ day: '15-12-2026', moreUnits: 100 }), 'Load it after file 1: the flexi fund has 100 more units. Without ticking the cost, it is saved as an estimate.'],
];
mkdirSync(folder, { recursive: true });
for (const [name, bytes] of files) writeFileSync(join(folder, name), bytes);
writeFileSync(join(folder, 'README.md'), `# Invented statements\n\nThe people, companies, funds and numbers do not exist.\n\nPassword: \`${SECRETS.password}\`. File 9 has none.\n\n${files.map(([name, , about]) => `- \`${name}\`: ${about}`).join('\n')}\n`);
console.log(`${files.length} statements are in ${folder}.`);
