# Numbers to check

Nexus looks for numbers that are probably wrong. Home says “3 numbers to check” when there is something, and nothing otherwise. Each has one step that settles it, or “This is right”.

Code: `src/lib/numberChecks.ts`, `src/components/checks`. Try it with `npm run dev:mock` and `?scene=numbers`.

A false alarm is worse than a missed one. A test makes 1,000 invented portfolios of 40 holdings with ordinary oddities, moves their prices for 60 days, and allows none.

| Check | When |
|---|---|
| Worth nothing | A price of 0, no price after a failed lookup, or no units. Not for cash, cards and connected accounts |
| Here twice | The same symbol or ISIN, person, place, account and units, with a cost within 0.5%. Without a cost to compare, only for units nobody buys twice by chance |
| Looks like a split | Two prices within 14 days, a whole number of times apart (8% either way), and the units were neither changed nor confirmed since. Not for crypto; a 3-for-2 split is not found, because ordinary falls look the same |
| Another currency | Two prices within 14 days more than 50 times apart, or the same number for one symbol in two currencies |
| Units | At least 5 times, or at most a tenth of, what the last file or connection gave, as far back as Undo goes (30 days). A purchase or sale typed in since is not named |
| Cost | The average is 60 times the price or more, the price is 500 times the average or more, or the pattern of a total and a unit cost that were mixed up. Not for crypto |
| Stands still | The source gave the same price for 30 days, with new dates. Not for money market funds, bonds, deposits or gold |

Said elsewhere, so not here: old prices and places that need an update (Home and Update), and holdings without a purchase price (Home).

## What is saved

- With a holding, only when it applies: `priceSince` (since when every answer was the same) and `priceJump` (the two prices, their days, and the units then). Both start with the first price check after this was added.
- With the portfolio: `rightNumbers`, what somebody said is right, with the numbers it was about. It ends when those numbers change. The list, and the holding's own panel, take it back. Copies include it.

All are optional. Nothing is migrated and the Firestore rules stay as they are.
