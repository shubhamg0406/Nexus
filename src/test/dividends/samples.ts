/** Invented files with dividends. The companies, accounts and amounts do not exist; the symbols fit the invented household of `npm run dev:mock`. */
interface Paid { day: string; symbol: string; isin?: string; amount: number; tax?: number; currency?: string; type?: string }

const VTI = 'US0000000002';
const quarters = (year: number, amount: number) => ['03-27', '06-26', '09-25', '12-24'].map((day, index) => ({ day: `${year}-${day}`, amount: Math.round((amount + index * 4.5) * 100) / 100 }));

export const flexPayments = (year: number): Paid[] => [
  ...quarters(year, year === 2026 ? 281.4 : 262.1).map(({ day, amount }) => ({ day, symbol: 'VTI', isin: VTI, amount, tax: Math.round(amount * 15) / 100 })),
  // Sold since: not one of the open positions.
  { day: `${year}-02-13`, symbol: 'OLDCO', isin: 'US0000000099', amount: 41, tax: 6.15 },
];

/** Paid by mistake and taken back, two equal payments on one day, and a currency Nexus does not count. */
export const flexOddities: Paid[] = [
  { day: '2026-05-15', symbol: 'OLDCO', isin: 'US0000000099', amount: 41 }, { day: '2026-05-20', symbol: 'OLDCO', isin: 'US0000000099', amount: -41 },
  { day: '2026-08-14', symbol: 'VTI', isin: VTI, amount: 12.5 }, { day: '2026-08-14', symbol: 'VTI', isin: VTI, amount: 12.5, type: 'Payment In Lieu Of Dividends' }, { day: '2026-08-14', symbol: 'VTI', isin: VTI, amount: 12.5 },
  { day: '2026-07-10', symbol: 'EUCO', amount: 30, currency: 'EUR' },
];

export function flexReport({ payments = [], from = '2026-01-01', to = '2026-12-29', account = 'U0000001', hasSection = true, units = 310, isDetailed = true }: { payments?: Paid[]; from?: string; to?: string; account?: string; hasSection?: boolean; units?: number; isDetailed?: boolean } = {}) {
  const short = (day: string) => day.replace(/-/g, '');
  let id = 0;
  const line = ({ day, symbol, isin = '', currency = 'USD' }: Paid, type: string, amount: number, about: string) => {
    id += 1;
    const tag = (level: string) => `<CashTransaction accountId="${account}" currency="${currency}" assetCategory="STK" symbol="${symbol}" description="${symbol}(${isin || 'XX'}) ${about}" isin="${isin}" dateTime="${short(day)};202000" settleDate="${short(day)}" amount="${amount}" type="${type}" transactionID="${1000 + id}" reportDate="${short(day)}" levelOfDetail="${level}" />`;
    return `${tag('DETAIL')}${isDetailed ? tag('SUMMARY') : ''}`;
  };
  const lines = payments.flatMap((paid) => [
    line(paid, paid.type ?? 'Dividends', paid.amount, 'Cash Dividend (Ordinary Dividend)'), ...(paid.tax ? [line(paid, 'Withholding Tax', -paid.tax, 'Cash Dividend - US Tax')] : []),
  ]);
  const interest = `<CashTransaction accountId="${account}" currency="USD" symbol="" description="USD Credit Interest" amount="3.2" type="Broker Interest Received" settleDate="${short(to)}" levelOfDetail="DETAIL" /><CashTransaction accountId="${account}" currency="USD" symbol="" description="Withholding @ 15% on Credit Interest" amount="-0.48" type="Withholding Tax" settleDate="${short(to)}" levelOfDetail="DETAIL" />`;
  return `<FlexQueryResponse queryName="Nexus" type="AF"><FlexStatements count="1"><FlexStatement accountId="${account}" fromDate="${short(from)}" toDate="${short(to)}" period="Last365CalendarDays" whenGenerated="${short(to)};200000">
<AccountInformation accountId="${account}" acctAlias="Example RRSP" />
<OpenPositions><OpenPosition accountId="${account}" currency="USD" assetCategory="STK" symbol="VTI" description="US TOTAL MARKET ETF" isin="${VTI}" listingExchange="ARCA" multiplier="1" position="${units}" markPrice="341.2" costBasisMoney="74710" levelOfDetail="SUMMARY" /></OpenPositions>
<CashReport><CashReportCurrency currency="USD" endingCash="0" /></CashReport>
${hasSection ? `<CashTransactions>${lines.join('\n')}${interest}</CashTransactions>` : ''}
</FlexStatement></FlexStatements></FlexQueryResponse>\n`;
}

/** The same account as a CSV statement. `later`: days added to every date, as two reports of one payment can differ. */
export function activityStatement({ payments = [], later = 0 }: { payments?: Paid[]; later?: number } = {}) {
  const move = (day: string) => new Date(Date.parse(day) + later * 86_400_000).toISOString().slice(0, 10);
  const row = ({ day, symbol, isin = '', currency = 'USD' }: Paid, amount: number, about: string) => `${currency},${move(day)},${symbol}(${isin}) ${about},${amount}`;
  const taxed = payments.filter(({ tax }) => tax);
  return [
    'Statement,Header,Field Name,Field Value', 'Statement,Data,BrokerName,Interactive Brokers Canada Inc.', 'Statement,Data,Period,"January 1, 2026 - December 29, 2026"',
    'Account Information,Header,Field Name,Field Value', 'Account Information,Data,Account,U0000001', 'Account Information,Data,Account Alias,Example RRSP',
    'Open Positions,Header,DataDiscriminator,Asset Category,Currency,Symbol,Quantity,Mult,Cost Price,Cost Basis,Close Price,Value,Unrealized P/L,Code', 'Open Positions,Data,Summary,Stocks,USD,VTI,310,1,241,74710,341.2,105772,31062,',
    'Financial Instrument Information,Header,Asset Category,Symbol,Description,Conid,Security ID,Underlying,Listing Exch,Multiplier,Type,Code', `Financial Instrument Information,Data,Stocks,VTI,US TOTAL MARKET ETF,1,${VTI},VTI,ARCA,1,ETF,`,
    ...(payments.length ? ['Dividends,Header,Currency,Date,Description,Amount', ...payments.map((paid) => `Dividends,Data,${row(paid, paid.amount, 'Cash Dividend USD 0.90 per Share (Ordinary Dividend)')}`), 'Dividends,Data,Total,,,1', 'Dividends,Data,Total in CAD,,,1'] : []),
    ...(taxed.length ? ['Withholding Tax,Header,Currency,Date,Description,Amount,Code', ...taxed.map((paid) => `Withholding Tax,Data,${row(paid, -paid.tax!, 'Cash Dividend USD 0.90 per Share - US Tax')},`), 'Withholding Tax,Data,Total,,,-1,'] : []),
  ].join('\n');
}

/** The three ways this file has been seen to write its first columns. */
export type ActivityKind = 'transaction_date' | 'effective_date' | 'effective_at';

export function wealthsimpleActivity({ kind = 'transaction_date', until = '2026-12-29', withoutColumn = '' }: { kind?: ActivityKind; until?: string; withoutColumn?: string } = {}) {
  const rows: Array<Record<string, string>> = [];
  const put = (day: string, account: 'TFSA' | 'RRSP', type: string, sub: string, symbol: string, name: string, amount: number, extra: Record<string, string> = {}, time = '08:00:00') => rows.push({
    transaction_date: day, effective_date: day, effective_time: time, effective_at: `${day}T${time}-05:00`, settlement_date: '', account_id: account === 'RRSP' ? 'WK0000002CAD' : 'WK0000001CAD', account_type: account,
    activity_type: type, activity_sub_type: sub, direction: '', symbol, name, currency: 'CAD', quantity: String(amount), unit_price: '', commission: '', net_cash_amount: amount.toFixed(2), ...extra,
  });
  put('2025-01-02', 'RRSP', 'MoneyMovement', 'EFT', '', 'Deposit', 500);
  for (const year of [2025, 2026]) {
    const more = year === 2026 ? 18 : 0;
    // Written late in the evening of the last day of March.
    put(`${year}-03-31`, 'RRSP', 'Dividend', '-', 'XIC', 'Canadian Market ETF', 301.6 + more, {}, '22:00:00');
    put(`${year}-06-30`, 'RRSP', 'Dividend', '-', 'XIC', 'Canadian Market ETF', 311.75 + more);
    put(`${year}-09-29`, 'RRSP', 'Dividend', '-', 'XIC', 'Canadian Market ETF', 306.1 + more);
    put(`${year}-07-15`, 'TFSA', 'Dividend', '-', 'EXSW', 'Example Software Inc', 20, { currency: 'USD' });
    put(`${year}-07-15`, 'TFSA', 'Tax', 'NRT', 'EXSW', 'Example Software Inc', -3, { currency: 'USD' });
  }
  // Reinvested the next day.
  put('2026-09-30', 'RRSP', 'Trade', 'DRIP', 'XIC', 'Canadian Market ETF', -319.13, { quantity: '5.6', unit_price: '56.99' });
  put('2026-10-05', 'TFSA', 'Interest', '-', '', 'Interest', 1.1);
  put('2026-10-06', 'TFSA', 'NonCashDistribution', '-', 'EXSW', 'Example Software Inc', 9);
  const columns = [...(kind === 'effective_date' ? ['effective_date', 'effective_time'] : [kind]), 'settlement_date', 'account_id', 'account_type', 'activity_type', 'activity_sub_type', 'direction', 'symbol', 'name', 'currency', 'quantity', 'unit_price', 'commission', 'net_cash_amount'].filter((name) => name !== withoutColumn);
  return [columns.join(','), ...rows.filter(({ transaction_date: day }) => day <= until).map((row) => columns.map((name) => row[name]).join(',')), '', `"As of ${until} 21:30 GMT-05:00"`].join('\n');
}
