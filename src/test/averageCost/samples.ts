/** Invented files with purchases and sales. The companies, accounts and amounts do not exist. */
interface Line { day: string; settled?: string; side?: 'BUY' | 'SELL'; symbol: string; units: number; price: number; fee?: number; currency?: string; category?: string; name?: string }

const ISIN: Record<string, string> = { EXCO: 'US0000000101', EXFUND: 'CA0000000102' };
const NAMES: Record<string, string> = { EXCO: 'EXAMPLE COMPANY INC', EXFUND: 'EXAMPLE BOND ETF' };
const short = (day: string) => day.replace(/-/g, '');
const money = (value: number) => Math.round(value * 100) / 100;

/** One year of a margin account. Two purchases of 4 March 2024 are one order that was filled in two parts. */
export const TRADES: Record<string, Line[]> = {
  2023: [{ day: '2023-11-06', settled: '2023-11-08', symbol: 'EXCO', units: 40, price: 62.5, fee: 1 }],
  2024: [
    { day: '2024-03-04', settled: '2024-03-06', symbol: 'EXCO', units: 60, price: 80, fee: 1 }, { day: '2024-03-04', settled: '2024-03-06', symbol: 'EXCO', units: 40, price: 80.05, fee: 0.4 },
    { day: '2024-05-13', settled: '2024-05-15', symbol: 'EXFUND', units: 200, price: 25.1, fee: 1, currency: 'CAD' },
    { day: '2024-09-16', settled: '2024-09-17', side: 'SELL', symbol: 'EXCO', units: 30, price: 104, fee: 1 },
  ],
  2025: [
    // A loss, and 20 units bought again 11 days later.
    { day: '2025-04-07', settled: '2025-04-08', side: 'SELL', symbol: 'EXCO', units: 30, price: 58, fee: 1 }, { day: '2025-04-18', settled: '2025-04-21', symbol: 'EXCO', units: 20, price: 61, fee: 1 },
    // Agreed in 2025, settled in 2026.
    { day: '2025-12-31', settled: '2026-01-02', side: 'SELL', symbol: 'EXFUND', units: 50, price: 27.4, fee: 1, currency: 'CAD' },
  ],
};

const flexTrade = (account: string, { day, settled, side = 'BUY', symbol, units, price, fee = 0, currency = 'USD', category = 'STK' }: Line, level: string) => {
  const sign = side === 'SELL' ? -1 : 1;
  return `<${level === 'ORDER' ? 'Order' : 'Trade'} accountId="${account}" currency="${currency}" assetCategory="${category}" symbol="${symbol}" description="${NAMES[symbol] ?? symbol}" isin="${ISIN[symbol] ?? ''}" tradeDate="${short(day)}" dateTime="${short(day)};103000" settleDateTarget="${short(settled ?? day)}" transactionType="ExchTrade" buySell="${side}" quantity="${units * sign}" tradePrice="${price}" proceeds="${money(-units * price * sign)}" taxes="0" ibCommission="${-fee}" ibCommissionCurrency="${currency}" levelOfDetail="${level}" />`;
};

export interface FlexOptions { trades?: Line[]; from: string; to: string; account?: string; alias?: string; positions?: Array<{ symbol: string; units: number; price: number; cost: number; currency?: string }>; hasTrades?: boolean; hasOther?: boolean; actions?: string; transfers?: string }

export function flexTrades({ trades = [], from, to, account = 'U0000009', alias = 'Example Margin', positions = [], hasTrades = true, hasOther = true, actions = '', transfers = '' }: FlexOptions) {
  return `<FlexQueryResponse queryName="Nexus" type="AF"><FlexStatements count="1"><FlexStatement accountId="${account}" fromDate="${short(from)}" toDate="${short(to)}" period="Custom" whenGenerated="${short(to)};200000">
<AccountInformation accountId="${account}" acctAlias="${alias}" />
<OpenPositions>${positions.map(({ symbol, units, price, cost, currency = 'USD' }) => `<OpenPosition accountId="${account}" currency="${currency}" assetCategory="STK" symbol="${symbol}" description="${NAMES[symbol] ?? symbol}" isin="${ISIN[symbol] ?? ''}" listingExchange="${currency === 'CAD' ? 'TSE' : 'NYSE'}" multiplier="1" position="${units}" markPrice="${price}" costBasisMoney="${cost}" levelOfDetail="SUMMARY" />`).join('')}</OpenPositions>
<CashReport><CashReportCurrency currency="USD" endingCash="0" /></CashReport>
${hasTrades ? `<Trades>${trades.flatMap((line) => [flexTrade(account, line, 'ORDER'), flexTrade(account, line, 'EXECUTION')]).join('\n')}<Trade accountId="${account}" currency="CAD" assetCategory="CASH" symbol="USD.CAD" description="USD.CAD" tradeDate="${short(from)}" buySell="BUY" quantity="1000" proceeds="-1350" ibCommission="-2" ibCommissionCurrency="USD" levelOfDetail="EXECUTION" /></Trades>` : ''}
${hasOther ? `<CorporateActions>${actions}</CorporateActions><Transfers>${transfers}</Transfers>` : ''}
</FlexStatement></FlexStatements></FlexQueryResponse>\n`;
}

const at = (exco: number, fund: number) => [{ symbol: 'EXCO', units: exco, price: 71.2, cost: 9400 }, ...(fund ? [{ symbol: 'EXFUND', units: fund, price: 27.4, cost: 5021, currency: 'CAD' }] : [])];
export const flexYear = {
  2023: () => flexTrades({ trades: TRADES[2023], from: '2023-01-01', to: '2023-12-31', positions: at(40, 0) }),
  2024: () => flexTrades({ trades: TRADES[2024], from: '2024-01-01', to: '2024-12-31', positions: at(110, 200) }),
  2025: () => flexTrades({ trades: TRADES[2025], from: '2025-01-01', to: '2025-12-31', positions: at(100, 150) }),
  /** Still held today, after a 2-for-1 split and units that were moved out. */
  2026: () => flexTrades({
    from: '2026-01-01', to: '2026-12-29', positions: [{ symbol: 'EXCO', units: 180, price: 35.6, cost: 9400 }, { symbol: 'EXFUND', units: 150, price: 27.4, cost: 3766, currency: 'CAD' }],
    actions: '<CorporateAction accountId="U0000009" currency="USD" assetCategory="STK" symbol="EXCO" description="EXCO(US0000000101) SPLIT 2 FOR 1 (EXCO, EXAMPLE COMPANY INC, US0000000101)" isin="US0000000101" reportDate="20260316" dateTime="20260315;202500" quantity="100" amount="0" type="FS" levelOfDetail="DETAIL" />',
    transfers: '<Transfer accountId="U0000009" currency="USD" assetCategory="STK" symbol="EXCO" description="EXAMPLE COMPANY INC" isin="US0000000101" reportDate="20260601" direction="OUT" quantity="-20" type="INTERNAL" />',
  }),
};

/** 2025 as a CSV statement, which has no settlement dates. */
export function tradesStatement() {
  const rows = TRADES[2025];
  const line = ({ day, side, symbol, units, price, fee = 0, currency = 'USD' }: Line) => `Trades,Data,Order,Stocks,${currency},${symbol},"${day}, 10:30:00",${side === 'SELL' ? -units : units},${price},${price},${money(units * price * (side === 'SELL' ? 1 : -1))},${-fee},0,0,0,O`;
  return [
    'Statement,Header,Field Name,Field Value', 'Statement,Data,BrokerName,Interactive Brokers Canada Inc.', 'Statement,Data,Period,"January 1, 2025 - December 31, 2025"',
    'Account Information,Header,Field Name,Field Value', 'Account Information,Data,Account,U0000009', 'Account Information,Data,Account Alias,Example Margin',
    'Open Positions,Header,DataDiscriminator,Asset Category,Currency,Symbol,Quantity,Mult,Cost Price,Cost Basis,Close Price,Value,Unrealized P/L,Code',
    'Open Positions,Data,Summary,Stocks,USD,EXCO,100,1,80,8000,71.2,7120,-880,', 'Open Positions,Data,Summary,Stocks,CAD,EXFUND,150,1,25.1,3766,27.4,4110,344,',
    'Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L,MTM P/L,Code', ...rows.map(line), 'Trades,SubTotal,,Stocks,USD,EXCO,,1,,,1,1,1,1,1,',
    'Financial Instrument Information,Header,Asset Category,Symbol,Description,Conid,Security ID,Underlying,Listing Exch,Multiplier,Type,Code',
    `Financial Instrument Information,Data,Stocks,EXCO,${NAMES.EXCO},1,${ISIN.EXCO},EXCO,NYSE,1,COMMON,`, `Financial Instrument Information,Data,Stocks,EXFUND,${NAMES.EXFUND},2,${ISIN.EXFUND},EXFUND,TSE,1,ETF,`,
  ].join('\n');
}

/** Two accounts. The TFSA bought EXCO nine days after the loss of April 2025. */
export function wealthsimpleTrades({ withoutColumn = '' }: { withoutColumn?: string } = {}) {
  const columns = ['transaction_date', 'settlement_date', 'account_id', 'account_type', 'activity_type', 'activity_sub_type', 'direction', 'symbol', 'name', 'currency', 'quantity', 'unit_price', 'commission', 'net_cash_amount'];
  const row = (day: string, settled: string, account: 'Personal' | 'TFSA' | 'Crypto', type: string, sub: string, symbol: string, units: number, price: number, net: number, currency = 'CAD', commission = 0) => [
    day, settled, `EX-${account}-01`, account === 'Personal' ? 'Non-registered' : account, type, sub, 'LONG', symbol, symbol === 'EXGRO' ? 'Example Growth ETF' : NAMES[symbol] ?? symbol, currency, units || '', price || '', commission, net,
  ];
  const rows = [
    row('2024-02-05', '2024-02-07', 'Personal', 'Trade', 'BUY', 'EXGRO', 100, 30, -3000), row('2024-06-28', '', 'Personal', 'Dividend', '', 'EXGRO', 0, 0, 21.6), row('2024-06-28', '', 'Personal', 'Trade', 'DRIP', 'EXGRO', 0.6857, 31.5, -21.6),
    row('2025-04-17', '2025-04-21', 'TFSA', 'Trade', 'BUY', 'EXCO', 10, 60, -600, 'USD'), row('2025-08-11', '2025-08-12', 'Personal', 'Trade', 'SELL', 'EXGRO', -50, 36, 1799, 'CAD', 1),
    row('2025-09-02', '', 'Personal', 'InstitutionalSecurityTransfer', 'TRANSFER_IN', 'EXGRO', 25, 0, 0), row('2025-10-01', '', 'Crypto', 'Trade', 'BUY', 'EXCOIN', 0.1, 50000, -5000), row('2026-01-05', '', 'Personal', 'Interest', '', '', 0, 0, 1.25),
  ];
  const kept = columns.map((name, index) => ({ name, index })).filter(({ name }) => name !== withoutColumn);
  return [kept.map(({ name }) => name).join(','), ...rows.map((cells) => kept.map(({ index }) => cells[index]).join(',')), '', '"As of 2026-12-29 18:00 GMT-05:00"'].join('\n');
}
