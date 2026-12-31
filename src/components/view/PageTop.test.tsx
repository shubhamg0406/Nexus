// @vitest-environment happy-dom
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';

const open = vi.hoisted(() => vi.fn());
vi.mock('../../store/PortfolioContext', () => ({
  usePortfolio: () => ({ activePortfolioId: 'p1', setActivePortfolioId: open, portfolios: [{ id: 'p1', name: 'My Portfolio' }, { id: 'p2', name: 'Example family' }] }),
}));
import { PageTop } from './PageTop';

it('switches between portfolios by name', () => {
  const household = { names: ['Alex'], person: '', isSample: false, noRate: [] } as unknown as Parameters<typeof PageTop>[0]['household'];
  render(<PageTop title="Home" household={household} choices={{ person: '', onPerson: vi.fn(), currency: 'CAD', onCurrency: vi.fn() }} />);
  const select = screen.getByLabelText('Portfolio');
  expect([...select.querySelectorAll('option')].map(({ textContent }) => textContent)).toEqual(['My Portfolio', 'Example family']);
  fireEvent.change(select, { target: { value: 'p2' } });
  expect(open).toHaveBeenCalledWith('p2');
});
