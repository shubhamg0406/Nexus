# Average cost for tax

The average cost in Canadian dollars of what is in non-registered accounts in Canada, and the gain or loss of each sale, by year. It is a calculation aid, not tax advice. It never changes the cost that Nexus stores or the gain on Home.

Code: `src/lib/averageCost.ts` (the calculation), `src/lib/trades.ts` (what is saved), `src/lib/tradePlan.ts` (what a file adds), `src/components/tax`.

## Rules and where they are from

| Rule | Source |
|---|---|
| Identical properties have one average cost; fees are part of the cost; a sale leaves the average as it is | [T4037, Capital Gains](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/t4037/capital-gains.html) |
| Reinvested distributions add to the cost. Return of capital (box 42, T3) lowers it; what is above the cost is a gain and the cost becomes zero | [Tax treatment of mutual funds](https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/personal-income/line-12700-capital-gains/completing-schedule-3/tax-treatment-mutual-funds.html) |
| Superficial loss: the same bought from 30 days before to 30 days after, by you or somebody affiliated, and still held at the end of the 30th day after. The loss is added to the cost of what was bought | [Capital losses and deductions](https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/personal-income/line-12700-capital-gains/capital-losses-deductions.html) |
| Only a part bought again: average loss per unit × units bought again | [IT-456R, paragraph 12](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/it456r/archived-capital-property-some-adjustments-cost-base.html), archived |
| Moving units into a TFSA counts as a sale at their value, and a loss does not count | [TFSA, before you contribute](https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/tax-free-savings-account/contributing/before.html) |
| Moving units into an FHSA counts as a sale at their value | [Investments in your FHSA](https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/first-home-savings-account/investments-your-fhsa.html) |
| Without a rate on a day, the closest day before | [Folio S5-F4-C1, 1.4](https://www.canada.ca/en/revenue-agency/services/tax/technical-information/income-tax/income-tax-folios-index/series-5-international-residency/series-5-international-residency-folio-4-foreign-currency/income-tax-folio-s5-f4-c1-income-tax-reporting-currency.html) |
| Slips go by the settlement date (box 14) | [T5008 guide](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/t4091/t5008-guide-return-securities-transactions.html), read only as a search extract |

## Not confirmed on an official page

These are never guessed. Nexus asks, marks the sale “To check”, or names them on the page.

- Whether a purchase in a registered account in the 30 days denies the loss. The sale stays “Not complete”, with the loss “before this rule”, until somebody answers.
- Trade or settlement date on your own return. Nexus uses the settlement date for the year, the rate and the 30 days, and says so. Without one it uses the trade date, and marks a sale from December 25 on “To check”.
- Which units count as bought again when there is another sale in the same 30 days; which comes first on a day with a purchase and a sale (“To check”).
- Whether a loss on units moved into an FHSA counts (asked), and what units cost that came out of a registered account (enter it by hand).
- The same security in two currencies or under two symbols: asked, never joined by itself.
- Rounding. Nexus keeps full precision and rounds only what is shown. In the agency's own mutual fund example the average is rounded on the way ($18.29), so its last average is $18.38 where Nexus has $18.39.

## Numbers

Money that is shown is in whole cents, taken so that lines add up to the totals. A year is a total only when every sale is worked out; otherwise it says how many are. An average is shown only when the purchases and sales come to the units Nexus shows, no days are missing between files, and every rate is known.

Exchange rates are the Bank of Canada's daily rates (Valet, `FXUSDCAD`, from January 3, 2017). One request goes out, with the first and the last day and nothing about the trades. Dividends keep their own source.

## Where trades come from

- Interactive Brokers: the report with the sections Trades (Execution), Corporate Actions and Transfers, or an activity statement as CSV. A CSV has no settlement dates.
- Wealthsimple: the activity export.
- By hand: a purchase, sale, reinvestment, return of capital, split, move, or another change of the cost with a note. Or an opening balance: units and cost at the end of a day.

Purchases of one account on one day are saved as one. In a registered account only purchases are saved, for the 30 days. Crypto, options, short sales and rupees are left out, and what is left out is named. Splits and moves in a file are never worked out by themselves; Nexus asks. Account numbers are not saved. A file older than the last update leaves the holdings as they are.

`npm run samples:average-cost -- <folder>` writes invented files to try it with.

## What is saved

`trades`, `tradePeriods` (which days the files covered) and `taxPools` (opening balances, joined symbols, years without a return of capital). Results are not saved. The limit is 200 KB for the three together, about 870 trades; a warning comes before that. When full, nothing is saved and nothing is dropped. Undo data of the last 7 days is never given up for trades: the save is refused with the reason. Undo data adds `addedTrades`, `replacedTrades`, `removedTrades`, `tradePeriods` and `taxPools`. All fields are optional, copies include them, and Firestore rules need no change. New holdings out of a non-registered account get the account type “Non-registered”.
