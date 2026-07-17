# Tour Quote Builder

**Per-person group pricing for tour operators** — the quoting engine extracted from
[TourTracker](https://tourtracker.uz), a production tour-operator CRM used by agencies
across Central Asia. MIT licensed.

![MIT license](https://img.shields.io/badge/license-MIT-2ea44f)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![Tests](https://img.shields.io/badge/tests-107%20passing-2ea44f)
![Dependencies](https://img.shields.io/badge/runtime%20deps-decimal.js%20%2B%20zod-blue)

![Interactive demo — quote form with live pricing grid](docs/demo-full.png)

Give it hotels, transport, a guide, entrance fees and a margin — it gives you the
per-person price for every group size from 1 to 25, with the right vehicle tier
picked automatically for each column.

```bash
git clone https://github.com/boburshoh122000/tour-quote-builder.git
cd tour-quote-builder
npm install
npm run demo    # interactive quote builder at localhost:5173
npm test        # 107 tests incl. the engine↔form parity sweep
```

## Why this is harder than it looks

Group-tour pricing has real teeth. Every one of these bit us in production before
the current design settled:

- **Float drift is a money bug.** Sum a few `cost ÷ pax` terms in IEEE-754 and a
  price that is mathematically exactly `$X.50` arrives as `X.4999…9`. Round it and
  your on-screen price disagrees with the persisted/PDF price by $1 — on about 10%
  of quotes. The fix is a deliberate two-implementation design (see below), not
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
      │  9-dp snap + HALF_UP     │  parity  │  9-dp snap + HALF_UP     │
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
  disagree. Change one side without the other and CI fails.
- **`manual-quote.ts`** — the "type the price you actually quoted" path (flat
  per-person price + per-person/per-group extra lines), emitting the same row shape
  so downstream code doesn't care which engine produced a quote.
- **`vehicle-tier.ts` / `margin.ts` / `currency.ts`** — shared primitives: the
  pax→vehicle ladder, margin-on-selling-price helpers, ISO currency-code schema.

![Pricing grid with live decimal-engine parity badge](docs/demo-grid.png)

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
  implementations first snap to 9 decimal places to shave IEEE-754/division dust off
  the `.5` boundary — the reason the parity sweep can demand byte-identical output.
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
  under-quoting transport silently.

## About TourTracker

This engine powers quoting inside [**TourTracker**](https://tourtracker.uz) — a
cloud CRM for tour operators in Central Asia: leads, tour packages, multi-currency
quotes, itineraries, invoicing, payment tracking and reporting, in Uzbek, Russian
and English. The quote builder is open source because pricing math this fiddly
deserves tests everyone can read.

## License

[MIT](LICENSE) © TourTracker
