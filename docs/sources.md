# Updating holdings from Sources

Sources lists every platform of every person, when it was last updated, and one button to do it again.

## How an update works

1. Refresh a connection, upload a file or enter the values.
2. Nexus shows what is changed, new and no longer there. Nothing is saved yet.
3. Apply saves everything at once. Undo is on the next screen.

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
- Conversion Ratio is not used yet. The price of one unit is Current Value divided by Qty. A Canadian receipt listed under its U.S. ticker keeps that price and gets no live one.
- Each import can be undone for 30 days.

**Try in a separate test portfolio** applies the same changes to a copy of your saved holdings, in this browser only. Holdings from live connections such as Upstox are not in the copy. Clearing the browser's data deletes it.

## Interactive Brokers

Interactive Brokers connects through its Flex Web Service, which only hands out reports. Each person connects their own login. The server needs `INTEGRATION_TOKEN_ENCRYPTION_KEY` (or `CONNECTED_ACCOUNTS_ENCRYPTION_KEY`) and Firebase Admin. The key is stored encrypted, and is deleted on Disconnect and when the account is deleted.

## Where it is saved

The portfolio document gains three lists: `sources` (last update per platform and person), `holdingsUpdates` (a short log of the last 300 updates) and `restorePoints` (what each spreadsheet import replaced, for 30 days). Holdings can have an `accountType`. Firestore rules need no change.

## Adding a platform

Add an entry to `src/lib/platforms.ts`. For a file with known columns, add a reader in `src/lib/statements`.
