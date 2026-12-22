# Tour Quote Builder

**Per-person group pricing for tour operators** — the quoting engine extracted from
[TourTracker](https://tourtracker.uz), a production tour-operator CRM used by agencies
across Central Asia. MIT licensed.

![MIT license](https://img.shields.io/badge/license-MIT-2ea44f)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
[![CI](https://github.com/boburshoh122000/tour-quote-builder/actions/workflows/ci.yml/badge.svg)](https://github.com/boburshoh122000/tour-quote-builder/actions/workflows/ci.yml)
![Dependencies](https://img.shields.io/badge/runtime%20deps-decimal.js%20%2B%20zod-blue)

![The demo: quote form, price by group size, and the cost behind one price](docs/demo-full.png)

Give it hotels, transport, a guide, entrance fees and a margin — it gives you the
per-person price for every group size from 1 to 25, with the right vehicle tier
picked automatically for each column.

```bash
git clone https://github.com/boburshoh122000/tour-quote-builder.git
cd tour-quote-builder
npm install
npm run demo    # interactive quote builder at localhost:5173
npm test        # includes the engine↔form parity sweeps
```

To use the engine in your own project, install it from GitHub (it is not on npm):

```bash
npm install github:boburshoh122000/tour-quote-builder
```

## The demo is a working quote tool

- **Price by group size.** All 25 prices at once, banded by vehicle. It marks the
  sizes where one more traveller makes everyone pay more.
- **Missing-cost warnings.** Leave a hotel, guide or vehicle price empty and it tells
  you which group sizes are quoted too low, before the client sees it.
- **Client quote.** A one-page sheet to print or save as PDF, with no net cost or
  margin on it.
- **Internal link and CSV.** Both carry your costs, so keep them inside the company.
- Your quote stays in your browser. There is no server and nothing is uploaded.

![The client quote: selling prices only](docs/demo-client.png)

## Why this is harder than it looks

Group-tour pricing has real teeth. Every one of these bit us in production before
the current design settled:

- **Float drift is a money bug.** Sum a few `cost ÷ pax` terms in IEEE-754 and a
  price that is mathematically exactly `$X.50` arrives as `X.4999…9`. Round it and
  your on-screen price disagrees with the persisted/PDF price by $1 — on about 10%
  of quotes. Prices in the millions (any quote in UZS or IDR) need extra care: a
  correction tuned for dollars stops working there. The fix is a deliberate two-implementation design (see below), not
  "just use Decimal everywhere" (you don't want a Decimal lib re-running in the
  browser on every keystroke).
- **The odd-pax hotel saw.** Price rooms as `ceil(pax / 2)` and a group of 5 pays
  *more per person* than a group of 4. Price them as `floor(pax / 2)` and every even
  group becomes a local maximum. Twin-share flat (`room ÷ 2` per person, single
  supplement charged separately) is the only basis that keeps the per-person curve
  monotonic — and it's how B2B tour pricing actually works.
- **Margin is on the selling price.** `sell = net ÷ (1 − margin%)`, not
  `net × (1 + margin%)`. Operators think in "20% of what the client pays is mine";
  naive markup silently under-prices every quote.
- **Vehicle tiers are step functions.** 2 people fit a sedan; 6 need a Sprinter;
  14 need a coach. The engine picks the tier per pax column, so the grid shows the
  true price cliff between 13 and 14 travellers instead of hiding it.

## Architecture: two implementations, one truth

```
        browser, every keystroke              server, before persisting
      ┌──────────────────────────┐          ┌──────────────────────────┐
      │  form-math.ts            │          │  engine.ts               │
      │  plain JS numbers, fast  │  ═════   │  decimal.js + zod, exact │
      │  shared snap + HALF_UP   │  parity  │  shared snap + HALF_UP   │
      └──────────────────────────┘          └──────────────────────────┘
```

- **`engine.ts`** — the authoritative engine. Validates untrusted input with a Zod
  schema (which also migrates legacy payload shapes), recomputes every price with
  decimal.js, rounds `ROUND_HALF_UP` at the display boundary. What it returns is
  what you persist. Never store client-computed prices.
- **`form-math.ts`** — the same math in plain JS `number`, for live recompute in a
  browser form without shipping a Decimal library to the client.
- **The parity sweep** (`form-math.test.ts`) asserts both implementations produce
  byte-identical rounded output for every pax 1–25 across every regression fixture,
  plus a fuzz suite on the `.5` rounding boundary where float and Decimal naturally
  disagree. `parity-fuzz.test.ts` repeats it at USD, UZS and IDR magnitudes. Change
  one side without the other and CI fails.
- **`quote-insights.ts`** — reads a quote without changing it: `findPricingGaps`
  lists hotels, transport, guide and partner prices that silently count as 0, `getCostBreakdown` shows what a price
  is made of, `findPriceRises` finds the sizes where the price goes up.
- **`manual-quote.ts`** — the "type the price you actually quoted" path (flat
  per-person price + per-person/per-group extra lines), emitting the same row shape
  so downstream code doesn't care which engine produced a quote.
- **`vehicle-tier.ts` / `margin.ts` / `currency.ts`** — shared primitives: the
  pax→vehicle ladder, margin-on-selling-price helpers, ISO currency-code schema.

![Price by group size, with the vehicle bands and price jumps](docs/demo-grid.png)

## Usage

Authoritative recompute (server side):

```ts
import { QuoteEngineInputsSchema, recomputeQuoteResults } from 'tour-quote-builder';

const inputs = QuoteEngineInputsSchema.parse({
    hotels: [
        { nights: 2, pricePerRoom: 55, singleSupplement: 25 }, // Tashkent
        { nights: 3, pricePerRoom: 70, singleSupplement: 30 }, // Samarkand
    ],
    transportLegs: [
        { type: 'DAILY', days: 8, sedan: 60, minivan: 90, minibus: 130, bus: 170, coach_33: 260 },
        { type: 'TRANSFER', days: 0, sedan: 20, minivan: 35, minibus: 50, bus: 70, coach_33: 110 },
    ],
    guide: { days: 8, dailyRate: 50 },
    entrances: [{ pricePerPerson: 10 }, { pricePerPerson: 5 }],
    additionalItems: [{ amount: 40, perPax: false }],
    marginPercent: 20,
    taxPercent: 0,
});

const grid = recomputeQuoteResults(inputs);
// [{ pax: 1,  netPerPerson: 1115, finalPerPerson: 1394 },
//  …
//  { pax: 25, netPerPerson: 280,  finalPerPerson: 350 }]
```

Live form math (client side), guaranteed to agree with the engine:

```ts
import { calculateFinal, getNetPerPerson } from 'tour-quote-builder';

const final = calculateFinal(formInputs, 8); // per-person FINAL at 8 pax
const net = getNetPerPerson(formInputs, 8);  // per-person cost basis
```

Check a quote before it goes out:

```ts
import { findPricingGaps } from 'tour-quote-builder';

findPricingGaps(formInputs);
// [{ kind: 'TRANSPORT_TIER', index: 0, vehicleKey: 'minibus', minPax: 6, maxPax: 10 }]
// → leg 0 has no price for the 6–10 pax vehicle, so those groups are under-quoted
```

Manual quote (operator types the price, extras added on top):

```ts
import { ManualQuoteInputsSchema, computeManualQuoteTotals } from 'tour-quote-builder';

const manual = ManualQuoteInputsSchema.parse({
    base_per_person: 950,
    currency: 'usd', // normalised to 'USD'
    lines: [
        { kind: 'FLIGHT_TICKET', label: 'Domestic flight', amount: 85, basis: 'PER_PERSON' },
        { kind: 'SERVICE', label: 'Photography', amount: 200, basis: 'PER_GROUP' },
    ],
});

const rows = computeManualQuoteTotals(manual, 12);
```

## Design decisions worth stealing

- **Round once, at the boundary.** All accumulation is unrounded; a single
  `ROUND_HALF_UP` to whole units happens at the display/persistence boundary. Both
  implementations first apply the same snap (`rounding.ts`) to shave
  IEEE-754/division dust off the `.5` boundary — the reason the parity sweep can
  demand byte-identical output. The snap keeps 14 significant digits, at most 9
  decimals.
- **Storage keys are forever.** Vehicle tier keys (`sedan`, `minibus`, …) are
  persisted in every saved quote. When the business renamed the vehicles, the labels
  changed and the keys didn't — there's a documented key↔label mismatch instead of a
  data migration rewriting historical financial snapshots.
- **Schemas tolerate history.** Legacy payload shapes (3-bucket hotel prices,
  retired vehicle tiers) still parse and recompute correctly. A pricing engine that
  can't re-open last year's quote is a liability.
- **Guardrails over conventions.** `margin ≥ 100` is rejected at the schema (the
  formula divides by `1 − margin/100`); negative margins throw instead of silently
  discounting; `paxRange` above the tier table clamps loudly rather than
  under-quoting transport silently. The engine uses its own Decimal
  constructor, so a host app that calls `Decimal.set()` cannot change a price.

## About TourTracker

This engine powers quoting inside [**TourTracker**](https://tourtracker.uz) — a
cloud CRM for tour operators in Central Asia: leads, tour packages, multi-currency
quotes, itineraries, invoicing, payment tracking and reporting, in Uzbek, Russian
and English. The quote builder is open source because pricing math this fiddly
deserves tests everyone can read.

## License

[MIT](LICENSE) © TourTracker
