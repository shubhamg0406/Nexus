import { readCsv, readDate } from './table';
import { readAccountKind, readCurrency, readExchange, readNumber, StatementError } from './types';
import type { Statement, StatementAccount, StatementDividends, StatementHolding, StatementPayment, StatementTrade, StatementTrades } from './types';

const PLATFORM = { platform: 'Interactive Brokers', platformAliases: ['interactivebrokers', 'ibkr', 'interactivebroker'] };

/** Account numbers are shown by their last four characters only. */
const accountLabel = (id: string) => `Account ending ${id.slice(-4)}`;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function readAttributes(tag: string) {
  const attributes: Record<string, string> = {};
  for (const [, name, value] of tag.matchAll(/([\w:]+)="([^"]*)"/g)) {
    attributes[name] = value.replace(/&(#x?[\da-f]+|\w+);/gi, (whole, code: string) => {
      if (code[0] !== '#') return ENTITIES[code] ?? whole;
      const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    });
  }
  return attributes;
}

const isIsin = (text?: string) => Boolean(text && /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(text));
const isoDay = (text = '') => text.match(/^(\d{4})-?(\d{2})-?(\d{2})(?!\d)/)?.slice(1).join('-') ?? null;

/** "AAA(US0000000001) Cash Dividend USD 0.24 per Share" names the security first. */
function toPayment({ type, accountKey, day, currency, amount, description, symbol, isin }: { type: string; accountKey: string; day: string | null; currency?: string; amount?: string; description: string; symbol?: string; isin?: string }, warnings: string[]): StatementPayment[] {
  const kind = /^withholding tax$/i.test(type) ? 'tax' as const : /^(dividends|payment in lieu of dividends)$/i.test(type) ? 'dividend' as const : null;
  if (!kind) return [];
  const [, named, number] = description.match(/^([A-Z0-9][A-Z0-9 .-]*?)\s*\(([A-Z0-9]+)\)/) ?? [];
  const security = symbol || named;
  // Tax on interest names no security.
  if (kind === 'tax' && !security) return [];
  const value = readNumber(amount);
  const known = readCurrency(currency);
  if (!day || value === null || !known || !security) {
    warnings.push(`A dividend${security ? ` of ${security}` : ''}${day ? ` on ${day}` : ''} ${day && value !== null && currency && !known ? `is in ${currency}, which Nexus does not count` : 'could not be read'}. It was left out.`);
    return [];
  }
  if (value === 0) return [];
  const id = [isin, number].find(isIsin);
  return [{ kind, accountKey, day, currency: known, amount: value, symbol: security, ...(id ? { isin: id } : {}), name: security }];
}

const isShare = (category = '') => !category || /^(STK|FUND|Stocks|Mutual Funds)$/i.test(category);

/** Options, futures and money changed into another currency have their own rules, so they never count as a purchase or sale. */
function toTrade({ side, accountKey, day, settled, category, currency, feeCurrency, units, amount, fees, symbol, isin, name }: {
  side: string; accountKey: string; day: string | null; settled?: string | null; category?: string; currency?: string; feeCurrency?: string; units?: string; amount?: string; fees: Array<string | undefined>; symbol?: string; isin?: string; name?: string;
}, warnings: string[]): StatementTrade[] {
  if (!isShare(category)) {
    if (!/^(CASH|Forex)$/i.test(category ?? '')) warnings.push(`A trade of ${name || symbol || 'something'}${day ? ` on ${day}` : ''} is not a share or fund. It is not part of the average cost.`);
    return [];
  }
  const what = `${symbol || name || 'One holding'}${day ? ` on ${day}` : ''}`;
  const [size, value, known] = [readNumber(units), readNumber(amount), readCurrency(currency)];
  const paid = fees.map((fee) => (fee?.trim() ? readNumber(fee) : 0));
  const kind = /^buy$/i.test(side) ? 'buy' as const : /^sell$/i.test(side) ? 'sell' as const : null;
  if (!kind || !day || !size || value === null || !known || paid.includes(null)) {
    warnings.push(`A trade of ${what} ${currency && !known ? `is in ${currency}, which Nexus does not count` : /\(ca/i.test(side) ? 'is a cancellation, which Nexus cannot place' : 'could not be read'}. It was left out.`);
    return [];
  }
  const fee = -paid.reduce((sum: number, part) => sum + part!, 0);
  if (fee !== 0 && feeCurrency && feeCurrency.toUpperCase() !== known) {
    warnings.push(`The trade of ${what} has its fee in ${feeCurrency}, not in ${known}. It was left out; add it by hand.`);
    return [];
  }
  return [{ kind, accountKey, day, ...(settled ? { settled } : {}), currency: known, units: Math.abs(size), amount: Math.abs(value), ...(fee ? { fee: Math.round(fee * 1e6) / 1e6 } : {}), ...(symbol ? { symbol } : {}), ...(isIsin(isin) ? { isin } : {}), name: name || symbol || '' }];
}

const tagsNamed = (xml: string, name: string) => (xml.match(new RegExp(`<${name}\\s[^>]*>`, 'g')) ?? []).map(readAttributes);

/** A Flex report: flat tags with every value in an attribute, so it needs no XML library here or on the server. */
export function readIbkrFlex(xml: string): Statement {
  const statements = xml.match(/<FlexStatement\s[\s\S]*?<\/FlexStatement>/g) ?? [];
  if (statements.length === 0) throw new StatementError('This Interactive Brokers report has no account in it.');
  const warnings: string[] = [];
  let asOf: number | null = null;
  const dividends: StatementDividends = { payments: [], periods: [] };
  let hasDividends = true;
  const trades: StatementTrades = { trades: [], periods: [] };
  let hasTrades = true;

  const accounts = statements.map((part): StatementAccount => {
    const statement = tagsNamed(part, 'FlexStatement')[0];
    const id = statement.accountId ?? '';
    const day = statement.toDate?.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') ?? '';
    // The oldest account decides, so no holding is shown as newer than it is.
    const at = readDate(day);
    if (at !== null) asOf = asOf === null ? at : Math.min(asOf, at);
    if (!/<OpenPositions[\s/>]/.test(part)) {
      throw new StatementError('This Interactive Brokers report has no "Open Positions" section. Add it to the report and try again.');
    }
    const info = tagsNamed(part, 'AccountInformation')[0] ?? {};
    const account: StatementAccount = {
      key: id, label: info.acctAlias || accountLabel(id), kind: readAccountKind(`${info.acctAlias ?? ''} ${info.accountType ?? ''} ${info.customerType ?? ''}`), holdings: [], coverage: 'full',
    };

    const positions = tagsNamed(part, 'OpenPosition');
    // With both levels switched on, every position appears again as its purchases.
    const summaries = positions.filter((position) => position.levelOfDetail?.toUpperCase() !== 'LOT');
    for (const position of summaries.length > 0 ? summaries : positions) {
      const quantity = readNumber(position.position);
      const currency = readCurrency(position.currency);
      const name = position.description || position.symbol || 'One row';
      if (quantity === null || quantity < 0 || !currency) {
        account.coverage = 'partial';
        warnings.push(quantity !== null && quantity < 0 ? `${name} is a short position, which Nexus cannot update. It was skipped.` : `${name} could not be read, so it was skipped.`);
        continue;
      }
      account.holdings.push(toHolding({
        name, symbol: position.symbol, exchange: position.listingExchange, category: position.assetCategory, isin: position.isin, quantity, currency,
        price: readNumber(position.markPrice), multiplier: readNumber(position.multiplier), cost: readNumber(position.costBasisMoney),
      }));
    }
    for (const cash of tagsNamed(part, 'CashReportCurrency')) {
      const currency = readCurrency(cash.currency);
      const amount = readNumber(cash.endingCash);
      if (currency && amount !== null) account.holdings.push({ kind: 'cash', name: 'Cash', quantity: amount, currency });
    }
    const [from, to] = [isoDay(statement.fromDate), isoDay(statement.toDate)];
    if (!/<CashTransactions[\s/>]/.test(part)) hasDividends = false;
    else {
      const all = tagsNamed(part, 'CashTransaction');
      const details = all.filter(({ levelOfDetail }) => levelOfDetail?.toUpperCase() !== 'SUMMARY');
      dividends.payments.push(...(details.length > 0 ? details : all).flatMap((line) => toPayment({
        type: line.type ?? '', accountKey: line.accountId || id, day: isoDay(line.settleDate) ?? isoDay(line.reportDate) ?? isoDay(line.dateTime), currency: line.currency, amount: line.amount, description: line.description ?? '', symbol: line.symbol, isin: line.isin,
      }, warnings)));
      if (from && to) dividends.periods.push({ accountKey: id, from, to });
    }
    if (!/<Trades[\s/>]/.test(part)) hasTrades = false;
    else {
      const all = tagsNamed(part, 'Trade');
      const level = (name: string) => all.filter(({ levelOfDetail }) => levelOfDetail?.toUpperCase() === name);
      // The same trade appears once at every level that is switched on.
      const lines = [level('EXECUTION'), all.filter(({ levelOfDetail }) => !levelOfDetail)].find((list) => list.length > 0) ?? tagsNamed(part, 'Order');
      if (lines.length === 0 && all.length > 0) warnings.push('The trades in this report could not be read. Tick “Execution” for the section Trades.');
      trades.trades.push(...lines.flatMap((line) => toTrade({
        side: line.buySell ?? '', accountKey: line.accountId || id, day: isoDay(line.tradeDate) ?? isoDay(line.dateTime), settled: isoDay(line.settleDateTarget), category: line.assetCategory, currency: line.currency, feeCurrency: line.ibCommissionCurrency,
        units: line.quantity, amount: line.proceeds, fees: [line.ibCommission, line.taxes], symbol: line.symbol, isin: line.isin, name: line.description,
      }, warnings)));
      for (const [tag, kind] of [['CorporateAction', 'event'], ['Transfer', 'move']] as const) {
        const items = tagsNamed(part, tag);
        const details = items.filter(({ levelOfDetail }) => levelOfDetail?.toUpperCase() !== 'SUMMARY');
        for (const line of details.length > 0 ? details : items) {
          const [on, units, currency] = [isoDay(line.reportDate) ?? isoDay(line.date) ?? isoDay(line.dateTime), readNumber(line.quantity), readCurrency(line.currency)];
          const name = line.description || line.symbol;
          if (!isShare(line.assetCategory) || (kind === 'move' && !line.symbol)) continue;
          if (!on || !name || !currency) {
            warnings.push(`${kind === 'move' ? 'A transfer' : 'A corporate action'}${name ? ` of ${name}` : ''} could not be read. Check the units of that holding.`);
            continue;
          }
          const isOut = /^out$/i.test(line.direction ?? '') || (units ?? 0) < 0;
          trades.trades.push({ kind, accountKey: line.accountId || id, day: on, currency, units: Math.abs(units ?? 0) * (isOut ? -1 : 1), ...(line.symbol ? { symbol: line.symbol } : {}), ...(isIsin(line.isin) ? { isin: line.isin } : {}), name: line.symbol || name, note: (kind === 'move' ? `Transfer ${isOut ? 'out' : 'in'}` : line.description || line.type || 'Corporate action').slice(0, 120) });
        }
      }
      const left = [['CorporateActions', 'Corporate Actions'], ['Transfers', 'Transfers']].filter(([tag]) => !new RegExp(`<${tag}[\\s/>]`).test(part)).map(([, name]) => `“${name}”`);
      if (left.length > 0) warnings.push(`This report has no section ${left.join(' or ')}, so Nexus cannot see splits or moved units in it.`);
      if (from && to) trades.periods.push({ accountKey: id, accountKind: account.kind, from, to });
    }
    return account;
  });
  return { ...PLATFORM, asOf, accounts, warnings: [...new Set(warnings)], ...(hasDividends || dividends.payments.length > 0 ? { dividends } : {}), ...(hasTrades || trades.trades.length > 0 ? { trades } : {}) };
}

export function isIbkrActivity(lines: string[][]) {
  return lines.some((cells) => cells[0] === 'Open Positions' && cells[1] === 'Header') || lines.some((cells) => cells[0] === 'Statement' && cells.includes('BrokerName'));
}

/** The activity statement in CSV: sections, each with a header line and data lines. */
export function readIbkrActivity(text: string): Statement {
  const lines = readCsv(text);
  const section = (name: string) => {
    let headers: string[] = [];
    const rows: Array<Record<string, string>> = [];
    for (const [title, type, ...cells] of lines) {
      if (title !== name) continue;
      if (type === 'Header') headers = cells;
      if (type === 'Data') rows.push(Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ''])));
    }
    return rows;
  };
  const fields = (name: string) => Object.fromEntries(section(name).map((row) => [row['Field Name'], row['Field Value']]));
  if (!lines.some((cells) => cells[0] === 'Open Positions')) {
    throw new StatementError('This Interactive Brokers statement has no "Open Positions" section, so there is nothing to update.');
  }
  const info = fields('Account Information');
  if (/consolidated|multiple/i.test(info.Account ?? '') || lines.filter((cells) => cells[0] === 'Account Information' && cells[2] === 'Account').length > 1) {
    throw new StatementError('This statement combines several accounts. Download one statement for each account.');
  }
  const id = info.Account ?? '';
  const instruments = new Map(section('Financial Instrument Information').map((row) => [`${row['Asset Category']}|${row.Symbol}`, row]));
  const warnings: string[] = [];
  const account: StatementAccount = {
    key: id, label: info['Account Alias'] || accountLabel(id), kind: readAccountKind(`${info['Account Alias'] ?? ''} ${info['Account Type'] ?? ''} ${info['Customer Type'] ?? ''}`), holdings: [], coverage: 'full',
  };
  for (const row of section('Open Positions')) {
    if (row.DataDiscriminator && row.DataDiscriminator !== 'Summary') continue;
    const quantity = readNumber(row.Quantity);
    const currency = readCurrency(row.Currency);
    const instrument = instruments.get(`${row['Asset Category']}|${row.Symbol}`);
    const name = instrument?.Description || row.Symbol;
    if (quantity === null || quantity < 0 || !currency) {
      account.coverage = 'partial';
      warnings.push(quantity !== null && quantity < 0 ? `${name} is a short position, which Nexus cannot update. It was skipped.` : `${name} could not be read, so it was skipped.`);
      continue;
    }
    account.holdings.push(toHolding({
      name, symbol: row.Symbol, exchange: instrument?.['Listing Exch'], category: row['Asset Category'], isin: instrument?.['Security ID'], quantity, currency,
      price: readNumber(row['Close Price']), multiplier: readNumber(row.Mult), cost: readNumber(row['Cost Basis']),
    }));
  }
  for (const row of section('Cash Report')) {
    const currency = readCurrency(row.Currency);
    const amount = readNumber(row.Total);
    if (row['Currency Summary'] === 'Ending Cash' && currency && amount !== null) account.holdings.push({ kind: 'cash', name: 'Cash', quantity: amount, currency });
  }
  const ends = (fields('Statement').Period ?? '').split(/\s+-\s+/).map(readDate);
  const asOf = ends[ends.length - 1];
  // The section is only there when something was paid, so without it the file may just have left it out.
  const paid = (['Dividends', 'Payment In Lieu Of Dividends', 'Withholding Tax'] as const).flatMap((type) => section(type).filter((row) => row.Currency && !/^total/i.test(row.Currency)).flatMap((row) => toPayment({
    type, accountKey: id, day: isoDay(row.Date), currency: row.Currency, amount: row.Amount, description: row.Description ?? '',
  }, warnings)));
  const [from, to] = [ends[0], asOf].map((at) => (at == null ? null : new Date(at).toISOString().slice(0, 10)));
  const dividends = paid.length > 0 ? { payments: paid, periods: from && to ? [{ accountKey: id, from, to }] : [] } : undefined;
  // One line for each order, and again for its parts when they are switched on.
  const orders = section('Trades').filter((row) => row.Symbol && row.Quantity);
  const parts = orders.filter((row) => row.DataDiscriminator === 'Order');
  const list = (parts.length > 0 ? parts : orders.filter((row) => !row.DataDiscriminator || row.DataDiscriminator === 'Trade')).flatMap((row) => {
    const instrument = instruments.get(`${row['Asset Category']}|${row.Symbol}`);
    return toTrade({
      side: (readNumber(row.Quantity) ?? 0) < 0 ? 'SELL' : 'BUY', accountKey: id, day: isoDay(row['Date/Time']), category: row['Asset Category'], currency: row.Currency, units: row.Quantity, amount: row.Proceeds, fees: [row['Comm/Fee'] ?? row['Comm in CAD']],
      symbol: row.Symbol, isin: instrument?.['Security ID'], name: instrument?.Description || row.Symbol,
    }, warnings);
  });
  const other = [...section('Corporate Actions'), ...section('Transfers')].filter((row) => !/^total/i.test(row['Asset Category'] ?? '') && isShare(row['Asset Category']) && (row.Symbol || row.Description)).length;
  if (other > 0 && list.length > 0) warnings.push(`This statement lists ${other} ${other === 1 ? 'corporate action or transfer' : 'corporate actions or transfers'}, which Nexus reads only from the report (Flex Query). Enter ${other === 1 ? 'it' : 'them'} by hand if the units changed.`);
  const trades: StatementTrades | undefined = list.length > 0 ? { trades: list, periods: from && to ? [{ accountKey: id, accountKind: account.kind, from, to }] : [] } : undefined;
  return { ...PLATFORM, asOf, accounts: [account], warnings: [...new Set(warnings)], ...(dividends ? { dividends } : {}), ...(trades ? { trades } : {}) };
}

function toHolding({ name, symbol, exchange, category, isin, quantity, currency, price, multiplier, cost }: {
  name: string; symbol?: string; exchange?: string; category?: string; isin?: string; quantity: number; currency: StatementHolding['currency'];
  price: number | null; multiplier: number | null; cost: number | null;
}): StatementHolding {
  return {
    kind: 'security',
    name,
    ...(symbol ? { symbol } : {}),
    ...(isShare(category) ? { exchange: readExchange(exchange) } : {}),
    ...(isin && /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin) ? { isin } : {}),
    quantity,
    currency,
    ...(price !== null ? { price: price * (multiplier || 1) } : {}),
    ...(cost !== null ? { cost } : {}),
  };
}
