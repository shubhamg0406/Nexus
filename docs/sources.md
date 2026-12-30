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

## Interactive Brokers

Interactive Brokers connects through its Flex Web Service, which only hands out reports. Each person connects their own login. The server needs `INTEGRATION_TOKEN_ENCRYPTION_KEY` (or `CONNECTED_ACCOUNTS_ENCRYPTION_KEY`) and Firebase Admin. The key is stored encrypted, and is deleted on Disconnect and when the account is deleted.

## Where it is saved

The portfolio document gains two lists: `sources` (last update per platform and person) and `holdingsUpdates` (a short log of the last 300 updates). Firestore rules need no change.

## Adding a platform

Add an entry to `src/lib/platforms.ts`. For a file with known columns, add a reader in `src/lib/statements`.
