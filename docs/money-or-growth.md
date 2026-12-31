# New money or growth

The page opens from one line on Home, and at its second part, “Since you bought”, from Settings, Advanced. From the first saved day after this was added, Nexus splits every change of a person's total into money in or out, growth, exchange rates, and what is not known. Nothing is worked out for earlier days.

Code: `src/lib/changeParts.ts` splits, in `saveDailyTotal`, in the same transaction as the saved day. `src/lib/changePeriods.ts` adds up a period, with what has changed since the last saved day, so that it ends at the total Home shows. `src/components/change/` is the page.

A period never reaches over a break in the saved days. The page says from which day it adds up, and when a gap from before the period is in it. There is no return in percent, because deposits in between would make it wrong.

## Formula

For what one person has in one currency, `w0` then and `w1` now, at the rates `r0` and `r1`:

| Part | Amount |
|---|---|
| Change | `w1 × r1 − w0 × r0` |
| Exchange rates | `w0 × (r1 − r0)` |
| Money | change in units × price now × `r1`, if “Did new money go in?” was answered “Yes” |
| Dividends | what raised a balance and came as a dividend in the same update |
| Not known | the same for every other change in units, with the reason |
| Growth | the rest: `(w1 − w0 − all changes in units × price now) × r1` |

What price and rate did together is in growth. Rounding goes into the largest part, so the parts add up to the cent.

- A balance or a debt has no growth. Every change of it is money or not known. Interest is therefore not known.
- A dividend that did not raise a balance in Nexus is no part of the change. The page names it below the sum.
- A split is neither money nor unknown: units and price cancel out in growth. It is recognised by the jump in price that Nexus noted.
- Units bought with their own dividends are growth, when the dividend came in the same update.
- A holding deleted by hand leaves no last price. For that person and currency, everything since the last saved day is then not known.
- A gap counts in the month Nexus was opened again. `since` says from which day.

## What is saved

- `changeBase`: units of each holding and one amount for each person and currency at the last saved day. No price of a holding, because a price from somebody's own sheet stays on their device. Replaced each time.
- `changeMonths`: the parts for each person in CAD, USD and INR, by month for two years, then by year.
- `moved`, with an update, only until the next day is saved.

All are optional. Nothing is migrated and the Firestore rules stay as they are. An older version of Nexus that is still open leaves them alone; the next save by this version covers its days too. A backup includes both. A copy that is brought back adds only months from before the first one here.
