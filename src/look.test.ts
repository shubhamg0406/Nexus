import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// The look of the four pages lives in index.css, so that a new one is a change to that file alone.
// Settings.tsx and the setup pages are not here yet: they still use fixed colours.
const COMPONENTS = 'src/components/';
const FOLDERS = ['view', 'home', 'holdings', 'sources', 'ui'];
const files = [
  ...FOLDERS.flatMap((folder) => readdirSync(COMPONENTS + folder).filter((name) => name.endsWith('.tsx') && !name.includes('.test.')).map((name) => `${folder}/${name}`)),
  'AppMenu.tsx', 'HouseholdPendingNote.tsx', 'TickerRepairModal.tsx', 'PriceFreshness.tsx', 'AddAssetModal.tsx',
];

const PALETTE = 'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
const FIXED = [
  new RegExp(`-(?:${PALETTE})-\\d{2,3}\\b`, 'g'),
  /-(?:white|black)\b(?!-)/g,
  /#[0-9a-f]{3,8}\b(?=['"\]\s;])|\brgba?\(/gi,
  /\bdark:/g,
  /(?<=[\s"'`:])rounded(?:-[trbl]{1,2})?(?:-(?:xs|sm|md|lg|xl|[234]xl)|-\[\d[^\]]*\])?(?=[\s"'`])/g,
  /(?<=[\s"'`:])shadow(?:-(?:2?xs|sm|md|lg|xl|2xl)|-\[[^\]]*\])?(?=[\s"'`])/g,
  /\bfont-(?:\[[^\]]*\]|mono|serif)/g,
];

it.each(files)('%s takes its look from index.css', (file) => {
  const code = readFileSync(COMPONENTS + file, 'utf8');
  expect(FIXED.flatMap((pattern) => code.match(pattern) ?? [])).toEqual([]);
});
