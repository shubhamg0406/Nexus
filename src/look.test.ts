import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// The whole look lives in index.css, so that a new one is a change to that file alone.
const COMPONENTS = 'src/components/';
const isComponent = (name: string) => name.endsWith('.tsx') && !name.includes('.test.');
const FOLDERS = ['view', 'home', 'holdings', 'sources', 'settings', 'ui'];
const files = [
  ...FOLDERS.flatMap((folder) => readdirSync(COMPONENTS + folder).filter(isComponent).map((name) => `${folder}/${name}`)),
  'AppMenu.tsx', 'HouseholdPendingNote.tsx', 'TickerRepairModal.tsx', 'PriceFreshness.tsx', 'AddAssetModal.tsx',
  'AiSettingsCard.tsx', 'ProviderCapabilityMatrix.tsx', 'ProviderCredentialsSection.tsx', 'SetupHealthCard.tsx', 'SetupHistoryPanel.tsx', 'AddAssetClassModal.tsx',
];
// These take their colours from there, and still have corners and shadows of their own. Nothing opens the chat now.
const onlyColours = readdirSync(COMPONENTS).filter((name) => isComponent(name) && !files.includes(name) && name !== 'AiChatWidget.tsx');

const PALETTE = 'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
const COLOURS = [
  new RegExp(`-(?:${PALETTE})-\\d{2,3}\\b`, 'g'),
  /-(?:white|black)\b(?!-)/g,
  /#[0-9a-f]{3,8}\b(?=['"\]\s;])|\brgba?\(/gi,
  /\bdark:/g,
];
const FIXED = [
  ...COLOURS,
  /(?<=[\s"'`:])rounded(?:-[trbl]{1,2})?(?:-(?:xs|sm|md|lg|xl|[234]xl)|-\[\d[^\]]*\])?(?=[\s"'`])/g,
  /(?<=[\s"'`:])shadow(?:-(?:2?xs|sm|md|lg|xl|2xl)|-\[[^\]]*\])?(?=[\s"'`])/g,
  /\bfont-(?:\[[^\]]*\]|mono|serif)/g,
];

it.each(files)('%s takes its look from index.css', (file) => {
  const code = readFileSync(COMPONENTS + file, 'utf8');
  expect(FIXED.flatMap((pattern) => code.match(pattern) ?? [])).toEqual([]);
});

it.each(onlyColours)('%s takes its colours from index.css', (file) => {
  const code = readFileSync(COMPONENTS + file, 'utf8');
  expect(COLOURS.flatMap((pattern) => code.match(pattern) ?? [])).toEqual([]);
});
