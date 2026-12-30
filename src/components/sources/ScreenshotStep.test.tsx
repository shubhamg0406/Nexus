// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Asset } from '../../store/db';
import { getPlatform } from '../../lib/platforms';

const spies = vi.hoisted(() => ({ read: vi.fn(), apply: vi.fn(async () => ({})) }));
vi.mock('../../lib/screenshotImport', () => ({ extractAssetsFromScreenshots: spies.read }));
vi.mock('../../store/PortfolioContext', () => ({ usePortfolio: () => ({ applyHoldingsUpdate: spies.apply }) }));

import { ScreenshotStep } from './ScreenshotStep';

const saved: Asset = { id: 'a', name: 'Example Fund', ticker: 'EXMPL', quantity: 10, costBasis: 200, currentPrice: 25, currency: 'CAD', owner: 'Asha', country: 'Canada', assetClass: 'TFSA', autoUpdate: true };
const person = { label: 'Asha', name: 'Asha', aliases: ['Asha'], hasHoldings: true };
const show = () => {
  const onSaved = vi.fn();
  render(<ScreenshotStep platform={getPlatform('Webull')} person={person} holdings={[saved]} source={{ platformId: 'webull', platformName: 'Webull', owner: 'Asha', method: 'hand' }} back="Back" onBack={vi.fn()} onSaved={onSaved} />);
  return onSaved;
};
const choose = (file: File) => userEvent.upload(screen.getByLabelText('Pictures'), file, { applyAccept: false });
const picture = new File(['x'], 'holdings.png', { type: 'image/png' });
afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

it('saves only after a check and a preview, as a change to the holding that is already there', async () => {
  spies.read.mockResolvedValue({ candidates: [{ name: 'Example', ticker: 'EXMPL', quantity: 12, confidence: 0.5, warnings: ['Quantity is blurred.'] }, { name: 'Not mine', quantity: 1, confidence: 1, warnings: [] }], errors: [] });
  const onSaved = show();
  await choose(picture);
  await screen.findByRole('heading', { name: 'Check what was read' });
  expect(screen.getByText('Quantity is blurred. This was hard to read.')).toBeTruthy();
  await userEvent.click(screen.getByRole('checkbox', { name: 'Not mine' }));
  await userEvent.click(screen.getByRole('button', { name: 'See the changes' }));
  expect(spies.apply).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Apply 1 change' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  const [{ changes }] = spies.apply.mock.calls[0] as unknown as [{ changes: Array<{ before: Asset; after: Asset }> }];
  expect(changes.map(({ before, after }) => [before.id, after.id, after.quantity])).toEqual([['a', 'a', 12]]);
});

it('stays on the check while a quantity is missing', async () => {
  spies.read.mockResolvedValue({ candidates: [{ name: 'New Co', quantity: 0, confidence: 1, warnings: [] }], errors: [] });
  show();
  await choose(picture);
  await userEvent.click(await screen.findByRole('button', { name: 'See the changes' }));
  expect(screen.getByRole('alert').textContent).toContain('quantity of New Co');
});

it('says why nothing could be read, and refuses other files', async () => {
  spies.read.mockRejectedValue(new Error('Add your AI key in Settings.'));
  show();
  await choose(picture);
  expect((await screen.findByRole('alert')).textContent).toBe('Add your AI key in Settings.');
  await choose(new File(['x'], 'list.pdf', { type: 'application/pdf' }));
  expect(screen.getByRole('alert').textContent).toContain('Choose pictures');
  expect(spies.read).toHaveBeenCalledTimes(1);
});
