# Updating holdings from Sources

Sources lists every platform of every person, when it was last updated, and one button to do it again.

## How an update works

1. Refresh a connection, upload a file or enter the values.
2. Nexus shows what is changed, new and no longer there. Nothing is saved yet.
3. Apply saves everything at once. Undo is on the next screen, and under **Recent updates** for up to 30 days.

- A file is read in the browser and is not stored or uploaded.
- An update only touches the accounts it contains, for one person and one platform.
- A holding is never removed unless you choose Remove.
- If a live connection already lists the same holdings, Nexus asks before counting them twice.
- Notes, purchase dates and tickers you corrected are kept.

## My spreadsheet

Upload the Excel copy of a Google Sheet (**File**, **Download**, **Microsoft Excel**) to bring in a whole portfolio, and again later to update what changed.

- The file is read in the browser and never leaves the device. Tabs named after taxes, pay, transactions, history and the like are not opened. Of the others, the first 12 rows are read to see whether the headings are those of a list of holdings.
- One row is one purchase. A row matches a holding with the same person, platform, account type and ticker, or name when there is no ticker. Nexus asks when an owner, an account or a currency is unclear.
- Numeric dates are read day first.
- Rows marked sold, of a type such as "Gold (used)", or with a note that they are not counted are left out and listed.
- Holdings that are only in Nexus stay unless you tick Remove.
- A **Conversion Ratio** is the day's U.S. to Canadian dollar rate. With one, the unit prices are in U.S. dollars: the holding is saved in U.S. dollars at Purchase Price × Qty, and Nexus uses its own live rate. The Canadian Purchase Value is never used as the cost. Without one, the row is in Canadian dollars.
- Cash is one unit with the amount as its price. An amount in a registered account without a ticker can also be a fund, so Nexus asks when the name does not say.
- Credit cards and Splitwise count with the sheet's sign: negative is owed. Nexus stores a card's debt as a positive amount of the class Credit Card, which it subtracts.
- Rows that a Splitwise or Upstox connection already brings in are left out and listed.
- The totals compare the sheet's own Current Value with Nexus, per person, and explain the difference. U.S. dollars are in the Canadian total.
- A `TSE:` ticker that is not found is tried on NEO (`NEOE:`). That price is used only in Canadian dollars and within 25% of the last known price.

**Try in a separate test portfolio** applies the same changes to a copy of your saved holdings, in this browser only. Holdings from live connections such as Upstox are not in the copy. Clearing the browser's data deletes it.

## Indian statement (CAS)

One Consolidated Account Statement covers every broker and, for CDSL and NSDL, several people. `src/lib/indianStatement` reads it.

- It reads the monthly CDSL and NSDL statement, and the "Detailed" statement of CAMS and KFintech. MFCentral, "Summary" statements, scans, and PDFs over 10 MB or 300 pages are refused with the reason.
- PDF.js runs in the browser from Nexus's own files and gets no address to fetch from. The PDF, its password, the PAN, folio and account numbers, the address and the e-mail are not sent, saved or logged. The PAN is used while reading, to tell two people apart. The preview shows the last four digits of an account.
- Every line has to fit: units times price gives the value. Every account and the whole statement are compared with the printed totals. If something differs, Apply waits for a separate yes, and nothing is offered for removal.
- A holding is looked for by ISIN among everything Indian the person has, on any platform. A similar name is asked about once. If the same ISIN is saved in two places and the statement does not settle which one a line is, both are shown.
- The saved cost stays unless the other one is ticked. An unknown cost is filled in where the statement has one, and stays "not known" where it has none.
- When units changed and nobody says what they cost, the cost is worked out from the price and saved with `costIsEstimate`. Holdings calls it an estimate until a real cost comes in: typed, from a file, a connection, the spreadsheet or a later statement.
- Everyone whose holdings were compared gets a date of their own, and Undo puts back all of them. The date shown is the day of the statement (`unitsAsOf` on a holding), not the day it was loaded.
- An Upstox account that a connection brings in is left to the connection.

### Symbols

CDSL and NSDL give a stock's ISIN and no symbol, and a price needs the symbol. **Find symbols**, after saving and in Update, looks in this order:

1. The household's own data: another holding, or a connected Upstox, with the same ISIN.
2. Upstox's public lists of NSE and BSE shares, only for somebody who has connected their own Upstox account. The server reads both lists (about 3 MB) when that person presses the button, keeps them in memory for a day at most, and returns only the matches asked for. Nothing about the person or the holding is sent to Upstox. NSE comes before BSE.
3. By hand, with the ISIN to copy.

Nothing is saved before it is confirmed, and Undo takes the symbols away again. Funds need none of this: their ISIN is matched with AMFI's daily list.

**A doubt about the lists.** Upstox names them on its [Instruments](https://upstox.com/developer/api-documentation/instruments/) page and sets no terms for them there. Its [API usage policy](https://upstox.com/developer/api-documentation/api-usage-policy/) asks for an Upstox account, allows storing market data for one's own private use and forbids showing it to other users. It does not say whether a list of symbols is market data. That is why only account holders get an answer. `INDIAN_SYMBOL_LIST=off` on the server switches the lists off; steps 1 and 3 still work.

OpenFIGI is not used: it returns Bloomberg's symbols, which differ from those of NSE.

`npm run samples:cas -- <folder>` writes invented statements to try it with.

## Interactive Brokers

Interactive Brokers connects through its Flex Web Service, which only hands out reports. Each person connects their own login. The server needs `INTEGRATION_TOKEN_ENCRYPTION_KEY` (or `CONNECTED_ACCOUNTS_ENCRYPTION_KEY`) and Firebase Admin. The key is stored encrypted, and is deleted on Disconnect and when the account is deleted.

## Dividends

Three places: Interactive Brokers (the connection with the section **Cash Transactions** in its report, or an activity statement as CSV), Wealthsimple's activity export, and by hand on the Dividends page. An Indian statement is not read for dividends. A file without them says so.

- Totals are after tax withheld, at the exchange rate of the day of payment. The rates come from Frankfurter: one request with the first and the last day, and nothing else. A dividend without a rate is named and not counted.
- A payment has an id made from the broker, a three-letter code of the account, the day, the amount and the security, so a file loaded twice adds nothing. Account numbers are not saved. The same payment a day apart in two files, or up to five days from one typed by hand, is a question before saving.
- Dates are saved as the file has them. Wealthsimple's can be a day early, and the preview says so.
- A reinvested dividend is counted once. Its amount after tax is taken off "Money added" for that update, and Undo puts it back.
- The change from last year compares the same days, and only shows when the loaded files cover both years for every account that paid.
- "By person" uses the owner saved with the payment.

`npm run samples:dividends -- <folder>` writes invented files to try it with.

## Purchases and sales

The same Interactive Brokers and Wealthsimple files give purchases and sales, for the average cost for tax. See [average-cost.md](average-cost.md).

## Where it is saved

The portfolio document gains three lists: `sources` (last update per platform and person), `holdingsUpdates` (a short log of the last 300 updates) and `restorePoints` (what each update replaced, for up to 30 days). Holdings can have an `accountType`, and after an Indian statement `costIsEstimate` and `unitsAsOf`. Undo data of a statement for several people has `otherSources`. Dividends add `dividends` (up to 200 KB) and `dividendPeriods` (which days the files covered), and to undo data `addedDividends`, `replacedDividends` and `dividendPeriods`. All are optional and missing when they do not apply. Firestore rules need no change.

Firestore allows 1 MB per portfolio. When dividends come near their limit, or the portfolio near its own, Nexus says how many more fit. When full it saves nothing and drops nothing. Undo data is kept under 250 KB, oldest dropped first, and makes room whenever the portfolio nears the limit, so it never blocks a save. An update whose own undo data does not fit changes nothing until you have downloaded a backup. `tests/firestore/holdingsUpdate.rules.ts` covers this in the emulator.

## Adding a platform

Add an entry to `src/lib/platforms.ts`. For a file with known columns, add a reader in `src/lib/statements`.
