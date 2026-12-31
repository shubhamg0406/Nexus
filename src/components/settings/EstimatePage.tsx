import React, { useState } from 'react';
import { estimateChange } from '../../lib/estimate';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { usePortfolio } from '../../store/PortfolioContext';
import { cn } from '../../lib/utils';
import { Amount, Change, EVERYONE, PersonAndCurrency } from '../view/controls';
import { useHousehold } from '../view/useHousehold';
import { SettingsStep } from './parts';

export function EstimatePage({ onBack }: { onBack: () => void }) {
  const { primaryCurrency } = usePortfolio();
  const [currency, setCurrency] = useState<DisplayCurrency>(primaryCurrency ?? 'CAD');
  const [chosen, setChosen] = useState(EVERYONE);
  const [country, setCountry] = useState('');
  const { counted, names, person, rates, noRate, isSample } = useHousehold(currency, chosen);
  const countries = [...new Set(counted.map((holding) => holding.country))].sort();
  const shown = country && countries.includes(country) ? counted.filter((holding) => holding.country === country) : counted;
  const { paid, prices, exchange, unknown, cash, owed, total, withoutCost } = estimateChange(shown, currency, rates);
  const rows = [
    { label: 'What you paid', detail: 'For what you hold now', value: paid },
    { label: 'Prices', detail: 'Up or down since you bought', value: prices, isChange: true },
    { label: 'Exchange rates', detail: 'Only where the rate of that day was saved', value: exchange, isChange: true },
    { label: 'Cash and shared bills', value: cash },
    { label: 'Purchase cost not known', detail: `${withoutCost} ${withoutCost === 1 ? 'holding' : 'holdings'}, at today’s value`, value: unknown },
    { label: 'Debts', value: owed },
  ].filter(({ value }, index) => index < 2 || !(Math.abs(value) < 0.005));
  const longest = Math.max(1, ...rows.map(({ value }) => Math.abs(value) || 0));

  return (
    <SettingsStep title="Estimate: why your total changed" back="Advanced" onBack={onBack} detail="It cannot know what you sold or took out, dividends paid to you, or exchange rates from before.">
      <PersonAndCurrency people={names} person={person} onPerson={setChosen} currency={currency} onCurrency={setCurrency} />
      {countries.length > 1 && (
        <select aria-label="Country" className="h-11 rounded-control border border-field bg-card px-3 text-[15px] font-medium" value={countries.includes(country) ? country : ''} onChange={(event) => setCountry(event.target.value)}>
          <option value="">All countries</option>{countries.map((name) => <option key={name}>{name}</option>)}
        </select>
      )}
      {isSample && <p className="text-mute">This is a sample with made-up holdings.</p>}
      {noRate.length > 0 && <p role="status" className="text-warn">No exchange rate for {noRate.join(' or ')} right now, so this is not known.</p>}
      <dl className="divide-y divide-line rounded-control border border-line bg-card">
        {rows.map(({ label, detail, value, isChange }) => (
          <div key={label} className="px-4 py-3">
            <div className="flex justify-between gap-4"><dt className="font-semibold">{label}</dt><dd className="font-semibold">{isChange ? <Change value={value} currency={currency} /> : <Amount value={value} currency={currency} />}</dd></div>
            {detail && <p className="text-[15px] text-mute">{detail}</p>}
            <div aria-hidden className="mt-2 h-1.5 rounded-full bg-track"><div className={cn('h-full rounded-full', !isChange ? 'bg-bar' : value < 0 ? 'bg-loss' : 'bg-gain')} style={{ width: `${(Math.abs(value) / longest) * 100 || 0}%` }} /></div>
          </div>
        ))}
        <div className="flex justify-between gap-4 px-4 py-3 font-semibold"><dt>Total now</dt><dd><Amount value={total} currency={currency} /></dd></div>
      </dl>
    </SettingsStep>
  );
}
