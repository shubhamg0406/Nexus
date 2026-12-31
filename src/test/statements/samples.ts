import { makePdf } from './makePdf';
import type { Text } from './makePdf';

/**
 * Invented statements. The people, companies, funds, numbers and ISINs do not exist; only the shape of the pages
 * follows the real ones. `npm run samples:cas -- <folder>` writes them as files.
 */
export const isin = (start: string) => {
  const digits = [...start].map((character) => String(parseInt(character, 36))).join('');
  const sum = [...digits].reverse().reduce((total, digit, index) => {
    const value = Number(digit) * (index % 2 ? 1 : 2);
    return total + (value > 9 ? value - 9 : value);
  }, 0);
  return `${start}${(10 - (sum % 10)) % 10}`;
};

export const ISINS = {
  river: isin('INE000A0101'), hill: isin('INE000B0101'), lake: isin('INE000C0101'), bridge: isin('INE000D0701'), gold: isin('IN002099901'),
  index: isin('INF000X01AA'), flexi: isin('INF000X01BB'), small: isin('INF000X01CC'), liquid: isin('INF000X01DD'),
};
/** Private details that must never leave the reader. */
export const SECRETS = {
  pan: 'ABCDE1234F', otherPan: 'PQRSX6789K', email: 'asha.sample@example.com', mobile: '9000000001', street: '12 Invented Street', pin: '000001',
  client: '10203040', dp: 'IN399999', bo: '1299999900112233', folio: '91012112582', folio2: '7700123', folio3: '55501234', password: 'Sample@123',
};

const money = (value: number) => value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const units = (value: number, digits = 3) => value.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Writes rows down a page. A cell can have several lines, 7 points apart; rows are 11 apart. */
class Sheet {
  pages: Text[][] = [[]];
  y = 800;
  row(cells: Array<[number, string | string[]]>, size = 7) {
    const height = Math.max(...cells.map(([, text]) => (Array.isArray(text) ? text.length : 1)));
    for (const [x, text] of cells) [text].flat().forEach((line, index) => this.pages[this.pages.length - 1].push({ text: line, x, y: this.y - index * 7, size }));
    this.y -= (height - 1) * 7 + 12;
    if (this.y < 60) this.page();
    return this;
  }
  page() {
    this.pages.push([]);
    this.y = 800;
    return this;
  }
}

export interface DepositoryOptions {moreUnits?: number; 
  /** Added to the total that the statement prints for the first account. */
  wrongBy?: number;
  /** Prints a line whose units, price and value do not fit. */
  hasBadLine?: boolean;
  hasPension?: boolean;
  day?: string;
}

function investor(sheet: Sheet, id: string) {
  return sheet.row([[30, id]]).row([[30, 'ASHA SAMPLE']]).row([[30, SECRETS.street]]).row([[30, 'SAMPLE TOWN']]).row([[30, `PINCODE: ${SECRETS.pin}`]]);
}

/** Asha alone, Asha with Ravi, and Asha's fund folios. */
export function cdslPages({ wrongBy = 0, hasBadLine, hasPension, moreUnits = 0, day = '30-11-2026' }: DepositoryOptions = {}) {
  const sheet = new Sheet();
  sheet.row([[30, 'Central Depository Services (India) Limited']], 10).row([[30, 'Consolidated Account Statement']], 10).page();
  investor(sheet, 'CAS ID: SAMPLE01');
  sheet.row([[30, `Statement for the period from 01-11-2026 to ${day}`]]);
  sheet.row([[30, 'Account Type'], [150, 'Account Details'], [400, 'No. of ISINs / Schemes'], [500, 'Value in INR']]);
  const alone = 250 * 1420.5 + 40 * 88.25 + 120 * 251.4;
  const joint = 75 * 640.1;
  const folios = (1234.567 + moreUnits) * 81.2345 + 310.25 * 150.1 + 42.5 * 1010.0;
  sheet.row([[30, 'In the single name of']]).row([[30, `ASHA SAMPLE (PAN:${SECRETS.pan})`]]);
  sheet.row([[30, 'CDSL Demat Account'], [150, ['ZERODHA BROKING LIMITED', `DP Id:${SECRETS.bo.slice(0, 8)} Client Id : ${SECRETS.bo.slice(8)}`]], [430, '3'], [500, money(alone + wrongBy)]]);
  sheet.row([[30, 'Mutual Fund Folios'], [150, '3 Folios'], [430, '3'], [500, money(folios)]]);
  sheet.row([[30, 'In the joint names of']]).row([[30, `ASHA SAMPLE (PAN:${SECRETS.pan})`]]).row([[30, `RAVI SAMPLE (PAN:${SECRETS.otherPan})`]]);
  sheet.row([[30, 'NSDL Demat Account'], [150, 'INVENTED SECURITIES PVT LTD'], [280, `DP Id: ${SECRETS.dp} Client Id : ${SECRETS.client}`], [430, '1'], [500, money(joint)]]);
  if (hasPension) sheet.row([[30, 'National Pension System (NPS)'], [430, '1'], [500, money(50000)]]);
  sheet.row([[30, 'Grand Total'], [500, money(alone + joint + folios + wrongBy + (hasPension ? 50000 : 0))]]);
  sheet.page().row([[30, `Scheme Name : Sample Flexi Fund Scheme Code : FX`]]).row([[30, `Folio No : ${SECRETS.folio}/0`]]).row([[30, `ISIN : ${ISINS.flexi}`], [200, 'UCC : 0001']]);
  sheet.page().row([[30, `DP Name : ZERODHA BROKING LIMITED BO ID : ${SECRETS.bo}`]]);
  sheet.row([[30, 'STATEMENT OF TRANSACTIONS FOR THE PERIOD FROM 01-11-2026 TO 30-11-2026']]);
  sheet.row([[30, ISINS.river], [100, 'RIVER WORKS LIMITED'], [250, 'By purchase'], [330, '15-11-2026'], [400, '200.000'], [450, '50.000'], [500, '250.000']]);
  sheet.row([[30, `HOLDING STATEMENT AS ON ${day}`]]);
  sheet.row([[30, 'ISIN'], [100, 'Security'], [250, ['Current', 'Bal.']], [290, ['Frozen', 'Bal.']], [330, ['Pledge', 'Bal.']], [370, ['Pledge', 'Setup']], [410, ['Free', 'Bal.']], [450, ['Market', 'Price']], [510, 'Value']]);
  const line = (code: string, name: string | string[], held: number, price: number, value = held * price) => sheet.row([[30, code], [100, name], [250, units(held)], [290, '--'], [330, '--'], [370, '--'], [410, units(held)], [450, money(price)], [510, money(value)]]);
  line(ISINS.river, ['RIVER WORKS LIMITED', 'EQUITY SHARES'], 250, 1420.5);
  line(ISINS.lake, 'LAKE FOODS LIMITED', 40, 88.25);
  line(ISINS.index, 'SAMPLE NIFTY INDEX ETF', 120, 251.4);
  if (hasBadLine) line(ISINS.hill, 'HILL POWER LIMITED', 10, 100, 5000);
  sheet.row([[30, `Portfolio Value ${money(alone)} as on ${day}`]]);
  sheet.page().row([[30, `DP Name : INVENTED SECURITIES PVT LTD DPID : ${SECRETS.dp}${SECRETS.client}`]]);
  sheet.row([[30, `HOLDING STATEMENT AS ON ${day}`]]);
  line(ISINS.hill, 'HILL POWER LIMITED', 75, 640.1);
  sheet.page().row([[30, `MUTUAL FUND UNITS HELD AS ON ${day}`]]);
  sheet.row([[30, 'Scheme Name'], [130, 'ISIN'], [195, 'Folio No.'], [245, 'ARN Code'], [290, 'Closing Units'], [340, 'NAV'], [385, 'Invested'], [440, 'Valuation'], [500, 'Profit']]);
  const fund = (name: string[], code: string, folio: string | [string, string], held: number, nav: number, cost: number | null) => sheet.row([[22, name], [125, code], [195, typeof folio === 'string' ? folio : folio[0]], ...(typeof folio === 'string' ? [] : [[232, folio[1]] as [number, string]]), [255, 'DIRECT'], [290, units(held)], [340, units(nav, 4)], [385, cost === null ? '--' : money(cost)], [440, money(held * nav)], [500, cost === null ? '--' : money(held * nav - cost)]]);
  fund(['FX1 - Sample Flexi Fund -', 'Direct Plan - Growth'], ISINS.flexi, ['910121125', '82/0'], 1234.567 + moreUnits, 81.2345, 75000 + moreUnits * 80);
  fund(['SM - Sample Small Cap Fund', '- Direct Plan - Growth'], ISINS.small, SECRETS.folio2, 310.25, 150.1, 40000);
  fund(['LQ - Sample Liquid Fund -', 'Direct Plan - Growth'], ISINS.liquid, SECRETS.folio3, 42.5, 1010, null);
  return sheet.pages;
}

/** One demat account with shares, bonds and gold bonds, a second one in CDSL, and fund folios with their cost. */
export function nsdlPages({ wrongBy = 0, day = '30-Nov-2026' }: DepositoryOptions = {}) {
  const sheet = new Sheet();
  sheet.row([[30, 'NSDL Consolidated Account Statement']], 10).page();
  investor(sheet, 'NSDL ID: 100000001');
  sheet.row([[30, `Statement for the period from 01-Nov-2026 to ${day}`]]);
  const first = 100 * 1420.5 + 20 * 640.1 + 5 * 1000 + 8 * 7500;
  const second = 40 * 88.25 + 3 * 1005.5;
  const folios = 1234.567 * 81.2345 + 310.25 * 150.1;
  sheet.row([[30, 'In the single name of']]).row([[30, `RAVI SAMPLE (PAN:${SECRETS.otherPan})`]]);
  sheet.row([[30, 'NSDL Demat Account'], [150, ['INVENTED SECURITIES PVT LTD', `DP ID:${SECRETS.dp} Client ID:${SECRETS.client}`]], [430, '4'], [500, money(first + wrongBy)]]);
  sheet.row([[30, 'CDSL Demat Account'], [150, ['ZERODHA BROKING LIMITED', `DP ID:${SECRETS.bo.slice(0, 8)} Client ID:${SECRETS.bo.slice(8)}`]], [430, '2'], [500, money(second)]]);
  sheet.row([[30, 'Mutual Fund Folios'], [150, '2 Folios'], [430, '2'], [500, money(folios)]]);
  sheet.row([[30, 'Total'], [500, money(first + second + folios + wrongBy)]]);
  sheet.page().row([[30, ['NSDL Demat Account', 'INVENTED SECURITIES PVT LTD']], [200, `DP ID:${SECRETS.dp} Client ID:${SECRETS.client}`], [380, 'ACCOUNT HOLDER'], [470, `RAVI SAMPLE (PAN:${SECRETS.otherPan})`]]);
  sheet.row([[30, 'Equities (E)']]).row([[30, 'Equity Shares']]);
  sheet.row([[25, ['ISIN', 'Stock Symbol']], [105, 'Company Name'], [300, ['Face Value', 'in INR']], [360, ['No. of', 'Shares']], [430, ['Market Price', 'in INR']], [510, 'Value in INR']]);
  const share = (code: string, symbol: string, name: string, held: number, price: number) => sheet.row([[25, [code, symbol]], [105, name], [300, '10.00'], [360, units(held, 0)], [430, money(price)], [510, money(held * price)]]);
  share(ISINS.river, 'RIVERWKS.NSE', 'RIVER WORKS LIMITED', 100, 1420.5);
  share(ISINS.hill, 'HILLPWR.NSE', 'HILL POWER LIMITED', 20, 640.1);
  sheet.row([[30, 'Corporate Bonds (C)']]);
  sheet.row([[25, 'ISIN'], [105, 'Company Name'], [185, 'Coupon Frequency'], [250, 'Maturity Date'], [330, 'No. of Bonds'], [410, 'Face Value'], [510, 'Value in INR']]);
  sheet.row([[25, ISINS.bridge], [105, ['BRIDGE FINANCE LTD', 'SR I 8.10 NCD']], [185, 'Once a year'], [225, '8.10'], [250, '31-Mar-2030'], [330, '5'], [410, '1,000.00'], [510, '5,000.00']]);
  sheet.row([[30, 'Sovereign Gold Bonds (SGB)']]);
  sheet.row([[25, 'ISIN'], [105, 'Name'], [185, 'Coupon Frequency'], [250, 'Maturity Date'], [330, 'No. of Bonds'], [410, 'Face Value'], [510, 'Value in INR']]);
  sheet.row([[25, ISINS.gold], [105, 'INVENTED GOLD BOND 2029'], [185, 'Half yearly'], [225, '2.50'], [250, '30-Jun-2029'], [330, '8'], [410, '7,500.00'], [510, '60,000.00']]);
  // Joint and other accounts print the title and the numbers in separate rows.
  sheet.page().row([[30, 'CDSL Demat Account'], [380, 'ACCOUNT HOLDER']]).row([[30, 'ZERODHA BROKING LIMITED'], [380, `RAVI SAMPLE (PAN:${SECRETS.otherPan})`]]).row([[30, `DP ID:${SECRETS.bo.slice(0, 8)} Client ID:${SECRETS.bo.slice(8)}`]]);
  sheet.row([[30, 'Equities (E)']]);
  sheet.row([[20, 'ISIN'], [80, 'Security'], [200, 'Current Bal.'], [240, 'Free Bal.'], [280, 'Lent Bal.'], [320, 'Locked In'], [360, 'Safekeep'], [400, 'Pledged'], [440, 'Pledgee'], [480, 'Market Price'], [530, 'Value in INR']]);
  const long = (code: string, name: string, held: number, free: number, price: number) => sheet.row([[20, code], [80, name], [200, units(held)], [240, units(free)], [280, '0.000'], [310, '0.000'], [340, '0.000'], [370, units(held - free)], [400, '0.000'], [430, '0.000'], [455, '0.000'], [485, money(price)], [530, money(held * price)]]);
  long(ISINS.lake, 'LAKE FOODS LIMITED', 40, 15, 88.25);
  sheet.row([[30, 'Mutual Funds (M)']]);
  long(ISINS.liquid, 'SAMPLE LIQUID ETF', 3, 3, 1005.5);
  sheet.page().row([[30, 'Mutual Fund Folios (F)']]);
  sheet.row([[20, ['ISIN', 'UCC']], [90, 'ISIN Description'], [195, 'Folio No.'], [250, 'No. of Units'], [300, ['Average Cost', 'Per Units']], [350, 'Total Cost'], [400, ['Current NAV', 'per unit']], [450, 'Current Value in INR'], [520, 'Unrealised Profit']]);
  sheet.row([[20, [ISINS.flexi, 'MFSAMPLE0001']], [90, ['FX1 - Sample Flexi Fund -', 'Direct Plan - Growth']], [195, SECRETS.folio], [250, '1,234.567'], [300, units(75000 / 1234.567, 4)], [350, '75,000.00'], [400, '81.2345'], [450, money(1234.567 * 81.2345)], [520, money(1234.567 * 81.2345 - 75000)]]);
  // The investor's code is missing, and a lone digit of it stands in the column of the units.
  sheet.row([[20, [ISINS.small, 'NOT AVAILABLE']], [90, ['SM - Sample Small Cap Fund', '- Direct Plan - Growth']], [195, SECRETS.folio2], [248, '8'], [256, '310.250'], [300, 'N.A.'], [350, 'N.A.'], [400, '150.1000'], [450, money(310.25 * 150.1)], [520, 'N.A.']]);
  return sheet.pages;
}

export interface RegistrarOptions { kind?: 'Statement' | 'Summary'; mark?: string; wrongBy?: number; day?: string }

/** Two people's folios at two fund houses, one fund sold completely and one without a printed cost. */
export function camsPages({ kind = 'Statement', mark = 'CAMSCASWS-00000000-1.0', wrongBy = 0, day = '30-Nov-2026' }: RegistrarOptions = {}) {
  const sheet = new Sheet();
  const flexi = 1234.567 * 81.2345;
  const small = 310.25 * 150.1;
  const other = 500 * 150.1;
  sheet.pages[0].push({ text: mark, x: 585, y: 300, isSideways: true });
  sheet.row([[200, `Consolidated Account ${kind}`]], 12).row([[230, `01-Apr-2020 To ${day}`]]);
  sheet.row([[30, `Email Id: ${SECRETS.email}`]]).row([[30, 'Asha Sample']]).row([[30, SECRETS.street]]).row([[30, `Mobile: ${SECRETS.mobile}`]]);
  sheet.row([[200, 'PORTFOLIO SUMMARY']]).row([[30, 'Mutual Fund'], [300, 'Cost Value'], [420, 'Market Value']]);
  sheet.row([[30, 'Sample Mutual Fund'], [300, '1,40,000.00'], [420, money(flexi + small + other)]]);
  sheet.row([[30, 'Total'], [300, '1,40,000.00'], [420, money(flexi + small + other + wrongBy)]]);
  const table = () => sheet.row([[30, 'Date'], [90, 'Transaction'], [320, 'Amount'], [380, 'Units'], [440, 'Price'], [500, 'Unit Balance']]);
  const folio = (number: string, pan: string, name: string) => sheet.row([[30, `Folio No: ${number} / 0`], [300, `PAN: ${pan}`], [420, 'KYC: OK'], [480, 'PAN: OK']]).row([[30, name]]);
  const fund = (code: string, name: string, security: string, registrar: string, moves: Array<[string, string, number, number, number]>, close: number, nav: number, cost: number | null) => {
    sheet.row([[30, `${code}-${name} - ISIN: ${security}(Advisor: DIRECT)`], [430, `Registrar : ${registrar}`]]);
    sheet.row([[30, 'Nominee 1: SOMEBODY SAMPLE'], [200, 'Nominee 2:'], [330, 'Nominee 3:']]);
    sheet.row([[90, 'Opening Unit Balance: 0.000']]);
    let balance = 0;
    for (const [when, what, amount, bought, price] of moves) {
      balance += bought;
      sheet.row([[30, when], [90, what], [320, amount < 0 ? `(${money(-amount)})` : money(amount)], [380, bought < 0 ? `(${units(-bought)})` : units(bought)], [440, units(price, 4)], [500, units(balance)]]);
    }
    sheet.row([[30, `Closing Unit Balance: ${units(close)}`], [170, `NAV on ${day}: INR ${units(nav, 4)}`], ...(cost === null ? [] : [[300, `Total Cost Value: ${money(cost)}`] as [number, string]]), [430, `Market Value on ${day}: INR ${money(close * nav)}`]]);
    sheet.row([[30, 'Entry Load : NIL. Exit Load : NIL for units sold after 1 year.']]);
  };
  sheet.row([[30, 'Sample Mutual Fund']], 9);
  folio(SECRETS.folio, SECRETS.pan, 'Asha Sample');
  table();
  fund('HFX', 'Sample Flexi Fund - Direct Plan - Growth', ISINS.flexi, 'CAMS', [['05-Jan-2023', 'Purchase - Instalment 1/12', 50000, 800, 62.5], ['05-Feb-2024', 'Purchase - Instalment 2/12', 25000, 434.567, 57.5285]], 1234.567, 81.2345, 75000);
  fund('HOLD', 'Sample Sold Fund - Direct Plan - Growth', ISINS.liquid, 'CAMS', [['05-Jan-2021', 'Purchase', 1000, 10, 100], ['05-Jan-2022', 'Redemption', -1100, -10, 110]], 0, 120, 0);
  sheet.page().row([[30, 'Invented Fund House']], 9);
  folio(SECRETS.folio2, SECRETS.pan, 'ASHA SAMPLE');
  table();
  fund('SMDG', 'Sample Small Cap Fund - Direct Plan - Growth', ISINS.small, 'KFINTECH', [['10-Mar-2024', 'Systematic Purchase', 40000, 310.25, 128.9283]], 310.25, 150.1, null);
  folio(SECRETS.folio3, SECRETS.otherPan, 'Ravi Sample');
  fund('SMDG', 'Sample Small Cap Fund - Direct Plan - Growth', ISINS.small, 'KFINTECH', [['10-Mar-2024', 'Purchase', 65000, 500, 130]], 500, 150.1, 65000);
  return sheet.pages;
}

export const cdslPdf = (options?: DepositoryOptions, password = SECRETS.password) => makePdf(cdslPages(options), password);
export const nsdlPdf = (options?: DepositoryOptions, password = SECRETS.password) => makePdf(nsdlPages(options), password);
export const camsPdf = (options?: RegistrarOptions, password = SECRETS.password) => makePdf(camsPages(options), password);
