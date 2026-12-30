import { describe, expect, it } from 'vitest';
import { readStatementFile, readWithColumns, StatementError } from './index';
import { readDate } from './table';
import { readAccountKind, readNumber } from './types';

function read(text: string) {
  const result = readStatementFile(text);
  if (result.status !== 'read') throw new Error('Expected a known file');
  return result.statement;
}

const WS_HEADER = 'Account Name,Account Type,Account Classification,Account Number,Symbol,Exchange,MIC,Name,Security Type,Quantity,Position Direction,Market Price,Market Price Currency,Book Value (CAD),Book Value Currency (CAD),Book Value (Market),Book Value Currency (Market),Market Value,Market Value Currency,Market Unrealized Returns,Market Unrealized Returns Currency';
const WS = [
  WS_HEADER,
  'My TFSA,TFSA,Self-Directed,XX0001,AAA,TSX,XTSE,Example ETF,EXCHANGE_TRADED_FUND,10.5,LONG,40,CAD,400,CAD,400,CAD,420,CAD,20,CAD',
  'My TFSA,TFSA,Self-Directed,XX0001,CAD,,,Canadian Dollar,CASH,125.10,LONG,1,CAD,125.10,CAD,125.10,CAD,125.10,CAD,0,CAD',
  'My RRSP,RRSP,Self-Directed,XX0002,BBB,NASDAQ,XNAS,"Example, Inc.",EQUITY,2,LONG,100,USD,"1,120.00",CAD,150,USD,200,USD,50,USD',
  '',
  '"As of 2026-10-17 16:05 GMT-04:00"',
];

describe('Wealthsimple holdings report', () => {
  it('reads accounts, holdings, cash and the date', () => {
    const statement = read(WS.join('\r\n'));
    expect(new Date(statement.asOf!).toISOString()).toBe('2026-10-17T20:05:00.000Z');
    expect(statement.accounts.map((account) => [account.label, account.kind, account.coverage])).toEqual([['My TFSA', 'TFSA', 'full'], ['My RRSP', 'RRSP', 'full']]);
    expect(statement.accounts[0].holdings).toEqual([
      { kind: 'security', name: 'Example ETF', symbol: 'AAA', exchange: 'TSE', quantity: 10.5, currency: 'CAD', price: 40, cost: 400 },
      { kind: 'cash', name: 'Cash', quantity: 125.1, currency: 'CAD' },
    ]);
    expect(statement.accounts[1].holdings[0]).toMatchObject({ name: 'Example, Inc.', exchange: 'NASDAQ', currency: 'USD', cost: 150 });
  });

  it('never uses a Canadian cost for a U.S. holding', () => {
    const row = 'My RRSP,RRSP,Self-Directed,XX0002,BBB,NASDAQ,XNAS,Example,EQUITY,2,LONG,100,USD,1120,CAD,,,200,USD,50,USD';
    expect(read([WS_HEADER, row].join('\n')).accounts[0].holdings[0]).not.toHaveProperty('cost');
  });

  it('marks an account it could not fully read', () => {
    const statement = read([...WS.slice(0, 2), 'My TFSA,TFSA,Self-Directed,XX0001,CCC,TSX,XTSE,Shorted,EQUITY,3,SHORT,1,CAD,3,CAD,3,CAD,3,CAD,0,CAD'].join('\n'));
    expect(statement.accounts[0].coverage).toBe('partial');
    expect(statement.warnings[0]).toContain('short position');
  });

  it('refuses a report with no holdings', () => {
    expect(() => read(WS_HEADER)).toThrow('no holdings');
  });
});

const flex = (positions: string, info = '<AccountInformation accountId="U0000001" acctAlias="Family RRSP" />') => `<FlexQueryResponse queryName="Nexus" type="AF"><FlexStatements count="1"><FlexStatement accountId="U0000001" fromDate="20261229" toDate="20261229" period="LastBusinessDay" whenGenerated="20261230;010203">${info}${positions}<CashReport><CashReportCurrency currency="BASE_SUMMARY" endingCash="999" /><CashReportCurrency currency="USD" endingCash="50.25" /></CashReport></FlexStatement></FlexStatements></FlexQueryResponse>`;

describe('Interactive Brokers', () => {
  it('reads a Flex report once per holding, with cash by currency', () => {
    const position = (level: string, units: number) => `<OpenPosition accountId="U0000001" currency="USD" assetCategory="STK" symbol="EX B" description="EXAMPLE &amp; CO" isin="US0000000002" listingExchange="NYSE" multiplier="1" position="${units}" markPrice="20" costBasisMoney="${units * 15}" levelOfDetail="${level}" />`;
    const statement = read(flex(`<OpenPositions>${position('SUMMARY', 10)}${position('LOT', 4)}${position('LOT', 6)}</OpenPositions>`));
    expect(statement.accounts).toEqual([{
      key: 'U0000001', label: 'Family RRSP', kind: 'RRSP', coverage: 'full', holdings: [
        { kind: 'security', name: 'EXAMPLE & CO', symbol: 'EX B', exchange: 'NYSE', isin: 'US0000000002', quantity: 10, currency: 'USD', price: 20, cost: 150 },
        { kind: 'cash', name: 'Cash', quantity: 50.25, currency: 'USD' },
      ],
    }]);
    expect(new Date(statement.asOf!).toISOString().slice(0, 10)).toBe('2026-12-29');
  });

  it('tells an empty account from a report without holdings', () => {
    expect(read(flex('<OpenPositions />')).accounts[0].holdings).toHaveLength(1);
    expect(() => read(flex(''))).toThrow('Open Positions');
  });

  it('shows only the end of an account number', () => {
    expect(read(flex('<OpenPositions />', '')).accounts[0].label).toBe('Account ending 0001');
  });

  const activity = [
    'Statement,Header,Field Name,Field Value', 'Statement,Data,BrokerName,Interactive Brokers Canada Inc.', 'Statement,Data,Period,"January 1, 2026 - December 29, 2026"',
    'Account Information,Header,Field Name,Field Value', 'Account Information,Data,Account,U0000001', 'Account Information,Data,Customer Type,Individual',
    'Open Positions,Header,DataDiscriminator,Asset Category,Currency,Symbol,Quantity,Mult,Cost Price,Cost Basis,Close Price,Value,Unrealized P/L,Code',
    'Open Positions,Data,Summary,Stocks,CAD,AAA,"1,010",1,10,10100,12,12120,2020,', 'Open Positions,Data,Lot,Stocks,CAD,AAA,10,1,10,100,12,120,20,', 'Open Positions,Total,,Stocks,CAD,,,,,10100,,12120,2020,',
    'Cash Report,Header,Currency Summary,Currency,Total,Securities,Futures', 'Cash Report,Data,Starting Cash,CAD,1,1,0', 'Cash Report,Data,Ending Cash,Base Currency Summary,80,80,0', 'Cash Report,Data,Ending Cash,CAD,80,80,0',
    'Financial Instrument Information,Header,Asset Category,Symbol,Description,Conid,Security ID,Underlying,Listing Exch,Multiplier,Type,Code',
    'Financial Instrument Information,Data,Stocks,AAA,EXAMPLE ETF,1,CA0000000001,AAA,TSE,1,ETF,',
  ];
  it('reads an activity statement', () => {
    const statement = read(activity.join('\n'));
    expect(new Date(statement.asOf!).toISOString().slice(0, 10)).toBe('2026-12-29');
    expect(statement.accounts[0]).toMatchObject({ kind: 'NON_REGISTERED', holdings: [
      { name: 'EXAMPLE ETF', symbol: 'AAA', exchange: 'TSE', isin: 'CA0000000001', quantity: 1010, price: 12, cost: 10100 },
      { kind: 'cash', quantity: 80, currency: 'CAD' },
    ] });
  });
});

describe('other files', () => {
  const file = ['Portfolio for account 12345678', 'As of Dec 29 2026', '', 'Symbol,Description,Qty,Last Price,Average Cost,Exchange', 'AAA,Example,"1,000",$12.50,$10.00,TSX', 'BBB,Other,(5),1,1,TSX', 'Total,,,"$12,500",,'].join('\n');

  it('suggests columns below a title, then reads them', () => {
    const result = readStatementFile(file);
    expect(result).toMatchObject({ status: 'choose_columns', suggested: { symbol: 'Symbol', name: 'Description', quantity: 'Qty', price: 'Last Price', averageCost: 'Average Cost', exchange: 'Exchange' } });
    if (result.status !== 'choose_columns') return;
    const statement = readWithColumns(file, result.suggested, { platform: 'Example Broker', currency: 'CAD' });
    expect(statement.accounts[0]).toMatchObject({ coverage: 'partial', holdings: [{ symbol: 'AAA', exchange: 'TSE', quantity: 1000, price: 12.5, cost: 10000 }] });
    expect(statement.warnings).toHaveLength(1);
    expect(statement.asOf).toBe(readDate('Dec 29 2026'));
  });

  it('never treats a file it does not know as complete', () => {
    const statement = readWithColumns('Symbol,Quantity\nAAA,1', { symbol: 'Symbol', quantity: 'Quantity' }, { platform: 'Example', currency: 'CAD' });
    expect(statement.accounts[0].coverage).toBe('unknown');
  });

  it.each([['%PDF-1.7', 'PDF'], ['PK\u0003\u0004', 'Excel'], ['', 'empty'], ['hello', 'no table']])('explains why it cannot read %j', (text, reason) => {
    expect(() => readStatementFile(text)).toThrow(StatementError);
    expect(() => readStatementFile(text)).toThrow(reason);
  });
});

describe('cells', () => {
  it.each([['$1,234.50', 1234.5], ['(12.5)', -12.5], ['1,23,456.78', 123456.78], ['₹ 5', 5], ['-$3', -3], ['', null], ['n/a', null], ['--', null], ['12 units', null]])('reads %j', (text, expected) => {
    expect(readNumber(text)).toBe(expected);
  });
  it('reads only dates with one meaning', () => {
    expect(readDate('03/04/2026')).toBeNull();
    expect(readDate('2026-02-30')).toBeNull();
    expect(readDate('29-Dec-2026')).toBe(Date.UTC(2026, 11, 29, 12));
  });
  it('reads an account type only when one is named', () => {
    expect(readAccountKind('SELF_DIRECTED_TFSA')).toBe('TFSA');
    expect(readAccountKind('TFSA/RRSP/FHSA')).toBeNull();
    expect(readAccountKind('Individual RRSP')).toBe('RRSP');
    expect(readAccountKind('Non-registered')).toBe('NON_REGISTERED');
  });
});
