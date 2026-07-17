import { describe, it, expect, vi } from 'vitest';
import {
    QuoteEngineInputsSchema,
    recomputeQuoteResults,
    type QuoteEngineInputs,
} from './engine.js';

const empty: QuoteEngineInputs = {
    hotels: [],
    hotelCategory: 'STANDARD',
    transportLegs: [],
    guide: { days: 0, dailyRate: 0 },
    entrances: [],
    additionalItems: [],
    partnerQuotes: [],
    marginPercent: 0,
    taxPercent: 0,
    oddPaxRoomingPolicy: 'EXTRA_ROOM',
};

describe('recomputeQuoteResults', () => {
    it('returns 25 rows (pax 1..25) by default', () => {
        const result = recomputeQuoteResults(empty);
        expect(result).toHaveLength(25);
        expect(result[0].pax).toBe(1);
        expect(result[12].pax).toBe(13);
        expect(result[24].pax).toBe(25);
    });

    it('returns zero net + final when all inputs are empty', () => {
        const result = recomputeQuoteResults(empty);
        for (const row of result) {
            expect(row.netPerPerson).toBe(0);
            expect(row.finalPerPerson).toBe(0);
        }
    });

    it('hotel cost: twin-share flat — per-pax is constant across all pax, SS not auto-applied', () => {
        // 2 nights × $100/room → DBL room cost per hotel = $200.
        // Twin-share per-pax = $200 ÷ 2 = $100, flat for every pax.
        // singleSupplement is informational only and never enters the
        // matrix math.
        const inputs: QuoteEngineInputs = {
            ...empty,
            hotels: [
                {
                    nights: 2,
                    pricePerRoom: 100,
                    singleSupplement: 30,
                },
            ],
        };
        const result = recomputeQuoteResults(inputs, 5);
        // pax=1: $100/pp (twin-share; solo gets the same number — the
        //   PDF surfaces SS separately for the operator to charge solo
        //   travellers off-matrix).
        expect(result[0]).toEqual({ pax: 1, netPerPerson: 100, finalPerPerson: 100 });
        // pax=2,3,4,5: all $100/pp — flat curve is the invariant.
        for (const pax of [1, 2, 3, 4, 5]) {
            expect(result[pax - 1].netPerPerson).toBe(100);
        }
    });

    it('transport: DAILY multiplies by days, TRANSFER is one-time', () => {
        const inputs: QuoteEngineInputs = {
            ...empty,
            transportLegs: [
                { type: 'DAILY', days: 5, sedan: 50, minivan: 80, minibus: 150, bus: 250, coach_33: 0, coach_55: 0 },
                { type: 'TRANSFER', days: 0, sedan: 30, minivan: 50, minibus: 100, bus: 200, coach_33: 0, coach_55: 0 },
            ],
        };
        // pax=1 → sedan: daily 50*5 = 250 + transfer 30 = 280; /1 = 280
        const r1 = recomputeQuoteResults(inputs, 1);
        expect(r1[0].netPerPerson).toBe(280);
        // pax=4 → minivan: daily 80*5 = 400 + transfer 50 = 450; /4 = 112.5 → ROUND_HALF_UP → 113
        const r4 = recomputeQuoteResults(inputs, 4);
        expect(r4[3].netPerPerson).toBe(113);
    });

    it('partner quotes: applies own margin and tax', () => {
        // partner price 100 with margin=20 (selling price formula): 100/(1-0.20) = 125; tax=10: 125*1.1 = 137.5
        const inputs: QuoteEngineInputs = {
            ...empty,
            partnerQuotes: [{
                prices: Array.from({ length: 13 }, () => 100),
                margin: 20,
                tax: 10,
            }],
        };
        const result = recomputeQuoteResults(inputs, 1);
        // NET (no margin/tax on partner): 100
        expect(result[0].netPerPerson).toBe(100);
        // FINAL: partner with own margin+tax = 137.5 → ROUND_HALF_UP → 138
        expect(result[0].finalPerPerson).toBe(138);
    });

    it('uzbek margin+tax applied separately from partner totals', () => {
        const inputs: QuoteEngineInputs = {
            ...empty,
            entrances: [{ pricePerPerson: 100 }],
            marginPercent: 20,
            taxPercent: 10,
            partnerQuotes: [{
                prices: Array.from({ length: 13 }, () => 50),
                margin: 0,
                tax: 0,
            }],
        };
        // uzbekNet = 100 (entrance)
        // uzbekFinal = 100/(1-0.2) * 1.1 = 125 * 1.1 = 137.5
        // partnerTotal = 50 (no margin/tax)
        // FINAL = 137.5 + 50 = 187.5 → 188
        // NET = 100 + 50 = 150
        const result = recomputeQuoteResults(inputs, 1);
        expect(result[0].netPerPerson).toBe(150);
        expect(result[0].finalPerPerson).toBe(188);
    });

    it('handles margin >= 100 by passing net cost through unchanged', () => {
        const inputs: QuoteEngineInputs = {
            ...empty,
            entrances: [{ pricePerPerson: 100 }],
            marginPercent: 100, // guard kicks in
            taxPercent: 0,
        };
        const result = recomputeQuoteResults(inputs, 1);
        expect(result[0].finalPerPerson).toBe(100);
    });

    it('vehicle key picks correctly by pax', () => {
        // Use distinct prices to verify the right key is selected
        const inputs: QuoteEngineInputs = {
            ...empty,
            transportLegs: [
                { type: 'DAILY', days: 1, sedan: 1, minivan: 2, minibus: 3, bus: 4, coach_33: 0, coach_55: 0 },
            ],
        };
        const result = recomputeQuoteResults(inputs, 13);
        // pax=2 → sedan: 1/2 = 0.5 → 1
        expect(result[1].netPerPerson).toBe(1);
        // pax=5 → minivan: 2/5 = 0.4 → 0
        expect(result[4].netPerPerson).toBe(0);
        // pax=10 → minibus: 3/10 = 0.3 → 0
        expect(result[9].netPerPerson).toBe(0);
        // pax=11 → bus: 4/11 = 0.36 → 0
        expect(result[10].netPerPerson).toBe(0);
    });

    it('additional items: respects perPax flag', () => {
        const inputs: QuoteEngineInputs = {
            ...empty,
            additionalItems: [
                { amount: 100, perPax: true },   // already per-pax
                { amount: 60, perPax: false },   // group cost, divides by pax
            ],
        };
        // pax=1: 100 + (60/1) = 160
        // pax=2: 100 + (60/2) = 130
        // pax=4: 100 + (60/4) = 115
        const result = recomputeQuoteResults(inputs, 4);
        expect(result[0].netPerPerson).toBe(160);
        expect(result[1].netPerPerson).toBe(130);
        expect(result[3].netPerPerson).toBe(115);
    });

    // ── Tier boundary tests (post 2026-05 cap drop to 25 pax) ──────────
    // Storage keys for the renamed tiers stay 'minibus' (display: Sprinter)
    // and 'bus' (display: Minibus). The 26-35 pax tier (coach_55) was
    // retired; pax 14..25 (and any pax above, defensively) resolves to
    // 'coach_33'. coach_55 remains a tolerated field on legacy payloads
    // (Zod .optional().default(0)) but the engine never looks it up.

    it('pax 13 stays on the bus tier (regression: label rename did not move the threshold)', () => {
        // bus=100, coach_33=999. Picking coach_33 at pax=13 would surface 999.
        const inputs: QuoteEngineInputs = {
            ...empty,
            transportLegs: [
                { type: 'TRANSFER', days: 0, sedan: 0, minivan: 0, minibus: 0, bus: 100, coach_33: 999, coach_55: 0 },
            ],
        };
        const result = recomputeQuoteResults(inputs, 13);
        // pax=13 → bus: 100 / 13 = 7.69... → ROUND_HALF_UP → 8
        expect(result[12].netPerPerson).toBe(8);
    });

    it('pax 14 jumps to the coach_33 tier (auto-select boundary)', () => {
        const inputs: QuoteEngineInputs = {
            ...empty,
            transportLegs: [
                { type: 'TRANSFER', days: 0, sedan: 0, minivan: 0, minibus: 0, bus: 100, coach_33: 999, coach_55: 0 },
            ],
        };
        const result = recomputeQuoteResults(inputs, 14);
        // pax=14 → coach_33: 999 / 14 = 71.36... → ROUND_HALF_UP → 71
        expect(result[13].netPerPerson).toBe(71);
    });

    it('pax 25 still routes to coach_33 (upper boundary of coach_33 tier)', () => {
        const inputs: QuoteEngineInputs = {
            ...empty,
            transportLegs: [
                { type: 'TRANSFER', days: 0, sedan: 0, minivan: 0, minibus: 0, bus: 0, coach_33: 250, coach_55: 999 },
            ],
        };
        const result = recomputeQuoteResults(inputs, 25);
        // pax=25 → coach_33: 250 / 25 = 10 (picking coach_55 would give 39.96)
        expect(result[24].netPerPerson).toBe(10);
    });

    it('paxRange above MAX_PAX clamps to the cap; engine ignores any legacy coach_55 leg value', () => {
        // Pre-2026-05 ladder routed pax 26 to coach_55; the cap drop
        // removed that tier. A legacy leg carrying coach_55: 250 should
        // produce only 25 rows (the clamp) and zero contribution from
        // the coach_55 slot — the engine reads coach_33 for pax 14-25
        // and never looks past it.
        const inputs: QuoteEngineInputs = {
            ...empty,
            transportLegs: [
                { type: 'TRANSFER', days: 0, sedan: 0, minivan: 0, minibus: 0, bus: 0, coach_33: 0, coach_55: 250 },
            ],
        };
        const result = recomputeQuoteResults(inputs, 30);
        // Clamped to MAX_PAX (25); no row 26+ exists in the output.
        expect(result).toHaveLength(25);
        // coach_55=250 is ignored (coach_33=0 is the active tier);
        // every pax 14-25 row has zero transport from this leg.
        expect(result[24].netPerPerson).toBe(0);
    });

    it('legacy payload missing coach_33 / coach_55 in transportLegs parses and recomputes 25 rows', () => {
        // Simulate a quote saved before the 35-pax extension. zod
        // .optional().default(0) accepts the legacy shape (both
        // coach_33 and coach_55 fields missing), and
        // recomputeQuoteResults produces MAX_PAX (25) rows without
        // throwing.
        const legacyInputs = {
            hotels: [],
            hotelCategory: 'STANDARD',
            transportLegs: [
                // No coach_33 / coach_55 fields, as legacy data lacks them.
                { type: 'DAILY', days: 1, sedan: 10, minivan: 20, minibus: 30, bus: 40 },
            ],
            guide: { days: 0, dailyRate: 0 },
            entrances: [],
            additionalItems: [],
            partnerQuotes: [],
            marginPercent: 0,
            taxPercent: 0,
        };
        const parsed = QuoteEngineInputsSchema.safeParse(legacyInputs);
        expect(parsed.success).toBe(true);
        if (!parsed.success) return;
        const result = recomputeQuoteResults(parsed.data);
        expect(result).toHaveLength(25);
        // pax 1-13 still produce non-zero NET from the sedan/minivan/
        // minibus/bus fields. pax 14-25 see coach_33 = 0 (legacy field
        // absent → Zod default 0) and produce 0 NET.
        expect(result[0].netPerPerson).toBe(10); // pax=1 sedan
        expect(result[13].netPerPerson).toBe(0); // pax=14 coach_33 absent
        expect(result[24].netPerPerson).toBe(0); // pax=25 coach_33 absent (top of cap)
    });
});

describe('QuoteEngineInputsSchema', () => {
    it('accepts a minimal payload via .default fields', () => {
        const result = QuoteEngineInputsSchema.safeParse({});
        expect(result.success).toBe(true);
    });

    it('rejects negative pricing', () => {
        const result = QuoteEngineInputsSchema.safeParse({
            entrances: [{ pricePerPerson: -10 }],
        });
        expect(result.success).toBe(false);
    });

    // Schema tightened to .lt(100). At exactly 100, the
    // mathematical formula 1/(1-margin/100) is infinite; the engine's
    // runtime guard would silently return netCost (zero markup), which
    // an operator typing 100 reads as "100% markup". The schema now
    // surfaces that as a parse error.
    it('rejects margin = 100 (mathematically infinite, surfaced as parse error)', () => {
        const result = QuoteEngineInputsSchema.safeParse({ marginPercent: 100 });
        expect(result.success).toBe(false);
    });

    it('rejects margin > 100', () => {
        const result = QuoteEngineInputsSchema.safeParse({ marginPercent: 101 });
        expect(result.success).toBe(false);
    });

    it('accepts margin = 99.99 (closest legal value to 100)', () => {
        const result = QuoteEngineInputsSchema.safeParse({ marginPercent: 99.99 });
        expect(result.success).toBe(true);
    });

    it('passes through extra UI-only fields without rejection', () => {
        const result = QuoteEngineInputsSchema.safeParse({
            hotels: [{
                id: 'ui-only-id',
                city: 'Bukhara',
                nights: 2,
                prices: {
                    STANDARD: { pricePerRoom: 100, singleSupplement: 30 },
                    SUPERIOR: { pricePerRoom: 120, singleSupplement: 40 },
                    LUXURY: { pricePerRoom: 200, singleSupplement: 80 },
                },
            }],
        });
        expect(result.success).toBe(true);
    });

    it('legacy 3-bucket hotel JSON flattens via hotelCategory bucket on parse', () => {
        // 2026-05 simplification: the schema's .transform collapses any
        // legacy 3-bucket hotel into a flat {pricePerRoom, singleSupplement}
        // using the quote's active hotelCategory. This test pins the
        // contract so a future change can't silently drop legacy quotes.
        const result = QuoteEngineInputsSchema.safeParse({
            hotelCategory: 'SUPERIOR',
            hotels: [{
                nights: 2,
                prices: {
                    STANDARD: { pricePerRoom: 100, singleSupplement: 30 },
                    SUPERIOR: { pricePerRoom: 150, singleSupplement: 45 },
                    LUXURY: { pricePerRoom: 250, singleSupplement: 80 },
                },
            }],
        });
        expect(result.success).toBe(true);
        if (!result.success) return;
        // SUPERIOR bucket selected — flat fields reflect that bucket.
        expect(result.data.hotels[0]).toMatchObject({
            nights: 2,
            pricePerRoom: 150,
            singleSupplement: 45,
        });
    });

    it('new flat hotel JSON parses unchanged (identity branch of transform)', () => {
        const result = QuoteEngineInputsSchema.safeParse({
            hotels: [{
                nights: 3,
                pricePerRoom: 100,
                singleSupplement: 25,
            }],
        });
        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.data.hotels[0]).toMatchObject({
            nights: 3,
            pricePerRoom: 100,
            singleSupplement: 25,
        });
    });
});

// ════════════════════════════════════════════════════════════════════════
//
// REGRESSION: rows 1-13 byte-identical guarantee
//
// The 35-pax / Coach-33 / Coach-55 extension must NOT alter the per-person
// NET or FINAL output for pax 1-13 on any pre-existing quote shape.
//
// This block locks expected values for 10 hand-crafted fixtures covering
// the shape catalogue from the pre-merge verification plan:
//
//   1.  minimal — single DAILY transport leg, no partner, no additionalItems
//   2.  multi-leg transport
//   3.  additionalCost percentage-style (perPax: true — see comment)
//   4.  additionalCost flat (perPax: false)
//   5.  partner quote with prices length 13 (legacy stored shape)
//   6.  partner quote with prices length 35 (post-PR shape)
//   7.  partner + additionalCosts combined
//   8.  legacy payload missing coach_33 / coach_55 fields entirely
//   9.  currency-independence (engine has no currency input)
//   10. zero-price transport legs (divide-by-pax math stress)
//
// CONTRACT: the inline snapshots below are the permanent regression guard.
// They MUST NEVER be edited to make a future test pass — they can only be
// edited to ADD new fixtures, not to update existing ones. If a future
// change drifts any row 1-13 by even 1 unit on any fixture, that change
// is wrong and the engine math has regressed. Rows 14-35 are spot-checked
// for shape (finite, non-negative) but not byte-locked, since they're
// newly populated by this PR with no historical baseline.
//
// ════════════════════════════════════════════════════════════════════════

describe('regression: rows 1-13 byte-identical guarantee', () => {
    const baseEmpty = {
        hotels: [],
        hotelCategory: 'STANDARD' as const,
        transportLegs: [],
        guide: { days: 0, dailyRate: 0 },
        entrances: [],
        additionalItems: [],
        partnerQuotes: [],
        marginPercent: 0,
        taxPercent: 0,
        // Default rooming policy: matches the engine's schema default
        // (EXTRA_ROOM = legacy ceil(pax/2) + SS for odd). All regression
        // fixtures inherit this so their byte-identical guarantees stay
        // pinned to the pre-toggle math.
        oddPaxRoomingPolicy: 'EXTRA_ROOM' as const,
    };

    // ── Fixture 1: minimal ──────────────────────────────────────────────
    it('fixture 1 — minimal (single transport leg, no partner, no addons)', () => {
        const inputs: QuoteEngineInputs = {
            ...baseEmpty,
            transportLegs: [
                { type: 'DAILY', days: 2, sedan: 50, minivan: 80, minibus: 120, bus: 200, coach_33: 0, coach_55: 0 },
            ],
        };
        const result = recomputeQuoteResults(inputs, 35);
        expect(result).toHaveLength(25);
        expect(result.slice(0, 13)).toMatchInlineSnapshot(`
          [
            {
              "finalPerPerson": 100,
              "netPerPerson": 100,
              "pax": 1,
            },
            {
              "finalPerPerson": 50,
              "netPerPerson": 50,
              "pax": 2,
            },
            {
              "finalPerPerson": 53,
              "netPerPerson": 53,
              "pax": 3,
            },
            {
              "finalPerPerson": 40,
              "netPerPerson": 40,
              "pax": 4,
            },
            {
              "finalPerPerson": 32,
              "netPerPerson": 32,
              "pax": 5,
            },
            {
              "finalPerPerson": 40,
              "netPerPerson": 40,
              "pax": 6,
            },
            {
              "finalPerPerson": 34,
              "netPerPerson": 34,
              "pax": 7,
            },
            {
              "finalPerPerson": 30,
              "netPerPerson": 30,
              "pax": 8,
            },
            {
              "finalPerPerson": 27,
              "netPerPerson": 27,
              "pax": 9,
            },
            {
              "finalPerPerson": 24,
              "netPerPerson": 24,
              "pax": 10,
            },
            {
              "finalPerPerson": 36,
              "netPerPerson": 36,
              "pax": 11,
            },
            {
              "finalPerPerson": 33,
              "netPerPerson": 33,
              "pax": 12,
            },
            {
              "finalPerPerson": 31,
              "netPerPerson": 31,
              "pax": 13,
            },
          ]
        `);
    });

    // ── Fixture 2: multi-leg transport ──────────────────────────────────
    it('fixture 2 — multi-leg transport (3 legs, DAILY + TRANSFER mix)', () => {
        const inputs: QuoteEngineInputs = {
            ...baseEmpty,
            transportLegs: [
                { type: 'DAILY', days: 3, sedan: 60, minivan: 100, minibus: 180, bus: 280, coach_33: 0, coach_55: 0 },
                { type: 'DAILY', days: 2, sedan: 45, minivan: 75, minibus: 140, bus: 220, coach_33: 0, coach_55: 0 },
                { type: 'TRANSFER', days: 0, sedan: 30, minivan: 50, minibus: 100, bus: 180, coach_33: 0, coach_55: 0 },
            ],
            marginPercent: 12,
            taxPercent: 12,
        };
        const result = recomputeQuoteResults(inputs, 35);
        expect(result).toHaveLength(25);
        expect(result.slice(0, 13)).toMatchInlineSnapshot(`
          [
            {
              "finalPerPerson": 382,
              "netPerPerson": 300,
              "pax": 1,
            },
            {
              "finalPerPerson": 191,
              "netPerPerson": 150,
              "pax": 2,
            },
            {
              "finalPerPerson": 212,
              "netPerPerson": 167,
              "pax": 3,
            },
            {
              "finalPerPerson": 159,
              "netPerPerson": 125,
              "pax": 4,
            },
            {
              "finalPerPerson": 127,
              "netPerPerson": 100,
              "pax": 5,
            },
            {
              "finalPerPerson": 195,
              "netPerPerson": 153,
              "pax": 6,
            },
            {
              "finalPerPerson": 167,
              "netPerPerson": 131,
              "pax": 7,
            },
            {
              "finalPerPerson": 146,
              "netPerPerson": 115,
              "pax": 8,
            },
            {
              "finalPerPerson": 130,
              "netPerPerson": 102,
              "pax": 9,
            },
            {
              "finalPerPerson": 117,
              "netPerPerson": 92,
              "pax": 10,
            },
            {
              "finalPerPerson": 169,
              "netPerPerson": 133,
              "pax": 11,
            },
            {
              "finalPerPerson": 155,
              "netPerPerson": 122,
              "pax": 12,
            },
            {
              "finalPerPerson": 143,
              "netPerPerson": 112,
              "pax": 13,
            },
          ]
        `);
    });

    // ── Fixture 3: additionalCost perPax: true ──────────────────────────
    // The original spec mentioned a "percentage type" for additionalCost.
    // The schema has no percentage type;
    // additionalItems are { amount: number, perPax: boolean }. The closest
    // analog to a per-person/percentage-style contribution is perPax: true,
    // where the amount is added to every person's NET regardless of group
    // size. Mapping perPax:true → "percentage-style" per the spec intent.
    it('fixture 3 — additionalCost perPax: true (percentage-style per spec)', () => {
        const inputs: QuoteEngineInputs = {
            ...baseEmpty,
            additionalItems: [
                { amount: 25, perPax: true },
            ],
            entrances: [{ pricePerPerson: 30 }],
            marginPercent: 15,
            taxPercent: 12,
        };
        const result = recomputeQuoteResults(inputs, 35);
        expect(result).toHaveLength(25);
        expect(result.slice(0, 13)).toMatchInlineSnapshot(`
          [
            {
              "finalPerPerson": 72,
              "netPerPerson": 55,
              "pax": 1,
            },
            {
              "finalPerPerson": 72,
              "netPerPerson": 55,
              "pax": 2,
            },
            {
              "finalPerPerson": 72,
              "netPerPerson": 55,
              "pax": 3,
            },
            {
              "finalPerPerson": 72,
              "netPerPerson": 55,
              "pax": 4,
            },
            {
              "finalPerPerson": 72,
              "netPerPerson": 55,
              "pax": 5,
            },
            {
              "finalPerPerson": 72,
              "netPerPerson": 55,
              "pax": 6,
            },
            {
              "finalPerPerson": 72,
              "netPerPerson": 55,
              "pax": 7,
            },
            {
              "finalPerPerson": 72,
              "netPerPerson": 55,
              "pax": 8,
            },
            {
              "finalPerPerson": 72,
              "netPerPerson": 55,
              "pax": 9,
            },
            {
              "finalPerPerson": 72,
              "netPerPerson": 55,
              "pax": 10,
            },
            {
              "finalPerPerson": 72,
              "netPerPerson": 55,
              "pax": 11,
            },
            {
              "finalPerPerson": 72,
              "netPerPerson": 55,
              "pax": 12,
            },
            {
              "finalPerPerson": 72,
              "netPerPerson": 55,
              "pax": 13,
            },
          ]
        `);
    });

    // ── Fixture 4: additionalCost perPax: false ─────────────────────────
    it('fixture 4 — additionalCost perPax: false (flat group cost, divides by pax)', () => {
        const inputs: QuoteEngineInputs = {
            ...baseEmpty,
            additionalItems: [
                { amount: 120, perPax: false },
            ],
            marginPercent: 15,
            taxPercent: 12,
        };
        const result = recomputeQuoteResults(inputs, 35);
        expect(result).toHaveLength(25);
        expect(result.slice(0, 13)).toMatchInlineSnapshot(`
          [
            {
              "finalPerPerson": 158,
              "netPerPerson": 120,
              "pax": 1,
            },
            {
              "finalPerPerson": 79,
              "netPerPerson": 60,
              "pax": 2,
            },
            {
              "finalPerPerson": 53,
              "netPerPerson": 40,
              "pax": 3,
            },
            {
              "finalPerPerson": 40,
              "netPerPerson": 30,
              "pax": 4,
            },
            {
              "finalPerPerson": 32,
              "netPerPerson": 24,
              "pax": 5,
            },
            {
              "finalPerPerson": 26,
              "netPerPerson": 20,
              "pax": 6,
            },
            {
              "finalPerPerson": 23,
              "netPerPerson": 17,
              "pax": 7,
            },
            {
              "finalPerPerson": 20,
              "netPerPerson": 15,
              "pax": 8,
            },
            {
              "finalPerPerson": 18,
              "netPerPerson": 13,
              "pax": 9,
            },
            {
              "finalPerPerson": 16,
              "netPerPerson": 12,
              "pax": 10,
            },
            {
              "finalPerPerson": 14,
              "netPerPerson": 11,
              "pax": 11,
            },
            {
              "finalPerPerson": 13,
              "netPerPerson": 10,
              "pax": 12,
            },
            {
              "finalPerPerson": 12,
              "netPerPerson": 9,
              "pax": 13,
            },
          ]
        `);
    });

    // ── Fixture 5: partner quote, prices length 13 (legacy stored) ──────
    it('fixture 5 — partner quote with prices length 13 (legacy stored shape)', () => {
        const inputs: QuoteEngineInputs = {
            ...baseEmpty,
            partnerQuotes: [
                {
                    prices: [50, 50, 60, 60, 70, 70, 80, 80, 90, 90, 100, 100, 110],
                    margin: 20,
                    tax: 12,
                },
            ],
            marginPercent: 15,
            taxPercent: 12,
        };
        const result = recomputeQuoteResults(inputs, 35);
        expect(result).toHaveLength(25);
        expect(result.slice(0, 13)).toMatchInlineSnapshot(`
          [
            {
              "finalPerPerson": 70,
              "netPerPerson": 50,
              "pax": 1,
            },
            {
              "finalPerPerson": 70,
              "netPerPerson": 50,
              "pax": 2,
            },
            {
              "finalPerPerson": 84,
              "netPerPerson": 60,
              "pax": 3,
            },
            {
              "finalPerPerson": 84,
              "netPerPerson": 60,
              "pax": 4,
            },
            {
              "finalPerPerson": 98,
              "netPerPerson": 70,
              "pax": 5,
            },
            {
              "finalPerPerson": 98,
              "netPerPerson": 70,
              "pax": 6,
            },
            {
              "finalPerPerson": 112,
              "netPerPerson": 80,
              "pax": 7,
            },
            {
              "finalPerPerson": 112,
              "netPerPerson": 80,
              "pax": 8,
            },
            {
              "finalPerPerson": 126,
              "netPerPerson": 90,
              "pax": 9,
            },
            {
              "finalPerPerson": 126,
              "netPerPerson": 90,
              "pax": 10,
            },
            {
              "finalPerPerson": 140,
              "netPerPerson": 100,
              "pax": 11,
            },
            {
              "finalPerPerson": 140,
              "netPerPerson": 100,
              "pax": 12,
            },
            {
              "finalPerPerson": 154,
              "netPerPerson": 110,
              "pax": 13,
            },
          ]
        `);
        // Pax 14-25: legacy-length partner prices read as 0 (rows above
        // MAX_PAX no longer exist post 2026-05 cap drop).
        for (let i = 13; i < 25; i++) {
            expect(result[i].netPerPerson).toBe(0);
            expect(result[i].finalPerPerson).toBe(0);
        }
    });

    // ── Fixture 6: partner quote, prices length 35 (post-PR) ────────────
    it('fixture 6 — partner quote with prices length 35 (post-PR shape)', () => {
        const inputs: QuoteEngineInputs = {
            ...baseEmpty,
            partnerQuotes: [
                {
                    // Length-35 array: $50 base, decreasing by $1 per pax bucket
                    prices: Array.from({ length: 35 }, (_, i) => Math.max(20, 50 - i)),
                    margin: 20,
                    tax: 12,
                },
            ],
            marginPercent: 15,
            taxPercent: 12,
        };
        const result = recomputeQuoteResults(inputs, 35);
        expect(result).toHaveLength(25);
        expect(result.slice(0, 13)).toMatchInlineSnapshot(`
          [
            {
              "finalPerPerson": 70,
              "netPerPerson": 50,
              "pax": 1,
            },
            {
              "finalPerPerson": 69,
              "netPerPerson": 49,
              "pax": 2,
            },
            {
              "finalPerPerson": 67,
              "netPerPerson": 48,
              "pax": 3,
            },
            {
              "finalPerPerson": 66,
              "netPerPerson": 47,
              "pax": 4,
            },
            {
              "finalPerPerson": 64,
              "netPerPerson": 46,
              "pax": 5,
            },
            {
              "finalPerPerson": 63,
              "netPerPerson": 45,
              "pax": 6,
            },
            {
              "finalPerPerson": 62,
              "netPerPerson": 44,
              "pax": 7,
            },
            {
              "finalPerPerson": 60,
              "netPerPerson": 43,
              "pax": 8,
            },
            {
              "finalPerPerson": 59,
              "netPerPerson": 42,
              "pax": 9,
            },
            {
              "finalPerPerson": 57,
              "netPerPerson": 41,
              "pax": 10,
            },
            {
              "finalPerPerson": 56,
              "netPerPerson": 40,
              "pax": 11,
            },
            {
              "finalPerPerson": 55,
              "netPerPerson": 39,
              "pax": 12,
            },
            {
              "finalPerPerson": 53,
              "netPerPerson": 38,
              "pax": 13,
            },
          ]
        `);
        // Pax 14-25 populated (non-zero from partner pricing). The
        // post-PR length-35 partner array still indexes by pax-1, so
        // entries 14..25 are read; entries 26..35 are no longer
        // computed (cap drop to MAX_PAX = 25).
        for (let i = 13; i < 25; i++) {
            expect(result[i].finalPerPerson).toBeGreaterThan(0);
        }
    });

    // ── Fixture 7: partner + additionalCosts combined ───────────────────
    it('fixture 7 — partner quote + additionalCosts combined', () => {
        const inputs: QuoteEngineInputs = {
            ...baseEmpty,
            additionalItems: [
                { amount: 80, perPax: false }, // flat
                { amount: 15, perPax: true },  // per-pax
            ],
            partnerQuotes: [
                {
                    prices: Array.from({ length: 13 }, () => 75),
                    margin: 10,
                    tax: 10,
                },
            ],
            guide: { days: 2, dailyRate: 100 },
            entrances: [{ pricePerPerson: 20 }],
            marginPercent: 15,
            taxPercent: 12,
        };
        const result = recomputeQuoteResults(inputs, 35);
        expect(result).toHaveLength(25);
        expect(result.slice(0, 13)).toMatchInlineSnapshot(`
          [
            {
              "finalPerPerson": 507,
              "netPerPerson": 390,
              "pax": 1,
            },
            {
              "finalPerPerson": 322,
              "netPerPerson": 250,
              "pax": 2,
            },
            {
              "finalPerPerson": 261,
              "netPerPerson": 203,
              "pax": 3,
            },
            {
              "finalPerPerson": 230,
              "netPerPerson": 180,
              "pax": 4,
            },
            {
              "finalPerPerson": 212,
              "netPerPerson": 166,
              "pax": 5,
            },
            {
              "finalPerPerson": 199,
              "netPerPerson": 157,
              "pax": 6,
            },
            {
              "finalPerPerson": 190,
              "netPerPerson": 150,
              "pax": 7,
            },
            {
              "finalPerPerson": 184,
              "netPerPerson": 145,
              "pax": 8,
            },
            {
              "finalPerPerson": 179,
              "netPerPerson": 141,
              "pax": 9,
            },
            {
              "finalPerPerson": 175,
              "netPerPerson": 138,
              "pax": 10,
            },
            {
              "finalPerPerson": 171,
              "netPerPerson": 135,
              "pax": 11,
            },
            {
              "finalPerPerson": 169,
              "netPerPerson": 133,
              "pax": 12,
            },
            {
              "finalPerPerson": 166,
              "netPerPerson": 132,
              "pax": 13,
            },
          ]
        `);
    });

    // ── Fixture 8: legacy payload missing coach_33 / coach_55 ────────────
    it('fixture 8 — legacy payload missing coach fields parses and recomputes', () => {
        // Mirrors a quote saved before the 35-pax extension. zod .optional()
        // .default(0) supplies the missing coach_33 / coach_55 fields.
        const legacyPayload = {
            hotels: [],
            hotelCategory: 'STANDARD',
            transportLegs: [
                // Deliberately no coach_33 / coach_55 — legacy DB shape
                { type: 'DAILY' as const, days: 2, sedan: 40, minivan: 70, minibus: 130, bus: 200 },
            ],
            guide: { days: 0, dailyRate: 0 },
            entrances: [{ pricePerPerson: 25 }],
            additionalItems: [],
            partnerQuotes: [],
            marginPercent: 15,
            taxPercent: 12,
        };
        const parsed = QuoteEngineInputsSchema.safeParse(legacyPayload);
        expect(parsed.success).toBe(true);
        if (!parsed.success) return;
        const result = recomputeQuoteResults(parsed.data, 35);
        expect(result).toHaveLength(25);
        expect(result.slice(0, 13)).toMatchInlineSnapshot(`
          [
            {
              "finalPerPerson": 138,
              "netPerPerson": 105,
              "pax": 1,
            },
            {
              "finalPerPerson": 86,
              "netPerPerson": 65,
              "pax": 2,
            },
            {
              "finalPerPerson": 94,
              "netPerPerson": 72,
              "pax": 3,
            },
            {
              "finalPerPerson": 79,
              "netPerPerson": 60,
              "pax": 4,
            },
            {
              "finalPerPerson": 70,
              "netPerPerson": 53,
              "pax": 5,
            },
            {
              "finalPerPerson": 90,
              "netPerPerson": 68,
              "pax": 6,
            },
            {
              "finalPerPerson": 82,
              "netPerPerson": 62,
              "pax": 7,
            },
            {
              "finalPerPerson": 76,
              "netPerPerson": 58,
              "pax": 8,
            },
            {
              "finalPerPerson": 71,
              "netPerPerson": 54,
              "pax": 9,
            },
            {
              "finalPerPerson": 67,
              "netPerPerson": 51,
              "pax": 10,
            },
            {
              "finalPerPerson": 81,
              "netPerPerson": 61,
              "pax": 11,
            },
            {
              "finalPerPerson": 77,
              "netPerPerson": 58,
              "pax": 12,
            },
            {
              "finalPerPerson": 73,
              "netPerPerson": 56,
              "pax": 13,
            },
          ]
        `);
        // Pax 14-25: legacy legs lack coach prices → transport = 0
        // Entrance fees still contribute, so NET = 25 for those rows.
        // (Rows 26-35 no longer exist post 2026-05 cap drop.)
        for (let i = 13; i < 25; i++) {
            expect(result[i].netPerPerson).toBe(25);
        }
    });

    // ── Fixture 9: currency-independence ────────────────────────────────
    // QuoteEngineInputs has no `currency` field — currency is metadata at
    // the Quote model level, applied only at render time. The engine
    // computes raw numbers; the same input must produce the same output
    // regardless of which currency the caller plans to render in. This
    // fixture is a documentation entry that asserts the engine's
    // currency-blindness explicitly. The "multi-currency" shape from the
    // spec ("skip if schema doesn't support") resolves to this assertion.
    it('fixture 9 — currency-independence (engine has no currency input)', () => {
        const inputs: QuoteEngineInputs = {
            ...baseEmpty,
            transportLegs: [
                { type: 'DAILY', days: 1, sedan: 100, minivan: 0, minibus: 0, bus: 0, coach_33: 0, coach_55: 0 },
            ],
            marginPercent: 10,
            taxPercent: 10,
        };
        // Running the same input twice MUST produce identical output.
        // Trivially true today; serves as documentation that callers must
        // not encode currency into the engine inputs.
        const a = recomputeQuoteResults(inputs, 35);
        const b = recomputeQuoteResults(inputs, 35);
        expect(a).toEqual(b);
        expect(a.slice(0, 13)).toMatchInlineSnapshot(`
          [
            {
              "finalPerPerson": 122,
              "netPerPerson": 100,
              "pax": 1,
            },
            {
              "finalPerPerson": 61,
              "netPerPerson": 50,
              "pax": 2,
            },
            {
              "finalPerPerson": 0,
              "netPerPerson": 0,
              "pax": 3,
            },
            {
              "finalPerPerson": 0,
              "netPerPerson": 0,
              "pax": 4,
            },
            {
              "finalPerPerson": 0,
              "netPerPerson": 0,
              "pax": 5,
            },
            {
              "finalPerPerson": 0,
              "netPerPerson": 0,
              "pax": 6,
            },
            {
              "finalPerPerson": 0,
              "netPerPerson": 0,
              "pax": 7,
            },
            {
              "finalPerPerson": 0,
              "netPerPerson": 0,
              "pax": 8,
            },
            {
              "finalPerPerson": 0,
              "netPerPerson": 0,
              "pax": 9,
            },
            {
              "finalPerPerson": 0,
              "netPerPerson": 0,
              "pax": 10,
            },
            {
              "finalPerPerson": 0,
              "netPerPerson": 0,
              "pax": 11,
            },
            {
              "finalPerPerson": 0,
              "netPerPerson": 0,
              "pax": 12,
            },
            {
              "finalPerPerson": 0,
              "netPerPerson": 0,
              "pax": 13,
            },
          ]
        `);
    });

    // ── Fixture 10: zero-price transport legs ───────────────────────────
    it('fixture 10 — zero-price transport legs (divide-by-pax math stress)', () => {
        const inputs: QuoteEngineInputs = {
            ...baseEmpty,
            // All vehicle prices = 0; transport contributes 0 to NET
            transportLegs: [
                { type: 'DAILY', days: 5, sedan: 0, minivan: 0, minibus: 0, bus: 0, coach_33: 0, coach_55: 0 },
                { type: 'TRANSFER', days: 0, sedan: 0, minivan: 0, minibus: 0, bus: 0, coach_33: 0, coach_55: 0 },
            ],
            hotels: [
                {
                    nights: 2,
                    // Flat post 2026-05 simplification.
                    pricePerRoom: 90,
                    singleSupplement: 25,
                },
            ],
            entrances: [{ pricePerPerson: 10 }],
            marginPercent: 0,
            taxPercent: 0,
        };
        const result = recomputeQuoteResults(inputs, 35);
        expect(result).toHaveLength(25);
        expect(result.slice(0, 13)).toMatchInlineSnapshot(`
          [
            {
              "finalPerPerson": 100,
              "netPerPerson": 100,
              "pax": 1,
            },
            {
              "finalPerPerson": 100,
              "netPerPerson": 100,
              "pax": 2,
            },
            {
              "finalPerPerson": 100,
              "netPerPerson": 100,
              "pax": 3,
            },
            {
              "finalPerPerson": 100,
              "netPerPerson": 100,
              "pax": 4,
            },
            {
              "finalPerPerson": 100,
              "netPerPerson": 100,
              "pax": 5,
            },
            {
              "finalPerPerson": 100,
              "netPerPerson": 100,
              "pax": 6,
            },
            {
              "finalPerPerson": 100,
              "netPerPerson": 100,
              "pax": 7,
            },
            {
              "finalPerPerson": 100,
              "netPerPerson": 100,
              "pax": 8,
            },
            {
              "finalPerPerson": 100,
              "netPerPerson": 100,
              "pax": 9,
            },
            {
              "finalPerPerson": 100,
              "netPerPerson": 100,
              "pax": 10,
            },
            {
              "finalPerPerson": 100,
              "netPerPerson": 100,
              "pax": 11,
            },
            {
              "finalPerPerson": 100,
              "netPerPerson": 100,
              "pax": 12,
            },
            {
              "finalPerPerson": 100,
              "netPerPerson": 100,
              "pax": 13,
            },
          ]
        `);
    });

    // ── Rows 14-25 shape sanity (not byte-locked) ───────────────────────
    // Pre-2026-05 the upper bound was 35 (coach_55). The cap drop to 25
    // moved the top of the supported range to coach_33. coach_55: 700
    // here is tolerated legacy data — Zod accepts it, the engine ignores
    // it (no row 26+ is computed).
    it('rows 14-25: finite, non-negative across fixtures', () => {
        const inputs: QuoteEngineInputs = {
            ...baseEmpty,
            transportLegs: [
                {
                    type: 'DAILY',
                    days: 2,
                    sedan: 50,
                    minivan: 80,
                    minibus: 120,
                    bus: 200,
                    coach_33: 400,
                    coach_55: 700,
                },
            ],
            marginPercent: 15,
            taxPercent: 12,
        };
        const result = recomputeQuoteResults(inputs);
        for (let i = 13; i < 25; i++) {
            const row = result[i];
            expect(row.pax).toBe(i + 1);
            expect(Number.isFinite(row.netPerPerson)).toBe(true);
            expect(Number.isFinite(row.finalPerPerson)).toBe(true);
            expect(row.netPerPerson).toBeGreaterThanOrEqual(0);
            expect(row.finalPerPerson).toBeGreaterThanOrEqual(0);
        }
    });
});

// ─── paxRange clamping────────────────────────────────────────────

describe('recomputeQuoteResults — paxRange clamp', () => {
    const baseEmpty: QuoteEngineInputs = {
        hotels: [],
        hotelCategory: 'STANDARD',
        transportLegs: [],
        guide: { days: 0, dailyRate: 0 },
        entrances: [{ pricePerPerson: 100 }],
        additionalItems: [],
        partnerQuotes: [],
        marginPercent: 0,
        taxPercent: 0,
        oddPaxRoomingPolicy: 'EXTRA_ROOM',
    };

    it('caps result length at MAX_PAX (25) when paxRange exceeds the cap', () => {
        const result = recomputeQuoteResults(baseEmpty, 50);
        // Should NOT produce 50 rows — silently under-quoting transport
        // for groups > Coach 33 capacity (25 pax, post 2026-05 cap drop)
        // is exactly the design gap this clamp protects against.
        // Above-MAX_PAX callers get truncated to MAX_PAX and a
        // console.warn.
        expect(result).toHaveLength(25);
        expect(result[24].pax).toBe(25);
    });

    it('respects paxRange when below MAX_PAX (no truncation)', () => {
        const result = recomputeQuoteResults(baseEmpty, 13);
        expect(result).toHaveLength(13);
        expect(result[12].pax).toBe(13);
    });

    it('default paxRange is MAX_PAX (produces 25 rows)', () => {
        const result = recomputeQuoteResults(baseEmpty);
        expect(result).toHaveLength(25);
    });

    it('emits console.warn when paxRange > MAX_PAX', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            recomputeQuoteResults(baseEmpty, 50);
            expect(warnSpy).toHaveBeenCalledWith(
                expect.stringContaining('paxRange exceeds MAX_PAX'),
                expect.objectContaining({ paxRange: 50, MAX_PAX: 25 }),
            );
        } finally {
            warnSpy.mockRestore();
        }
    });
});

// ─── twin-share flat hotel pricing (2026-05-29 redesign) ─────────────────────

describe('recomputeQuoteResults — twin-share flat hotel pricing', () => {
    // 1-night fixture at $120 DBL / $40 SS — keeps arithmetic
    // checkable in your head. Twin-share flat = DBL × nights ÷ 2,
    // constant across all pax counts. SS is informational only and
    // never enters per-pax math.
    const hotelsOnly: QuoteEngineInputs = {
        hotels: [
            {
                nights: 1,
                pricePerRoom: 120,
                singleSupplement: 40,
            },
        ],
        hotelCategory: 'STANDARD',
        transportLegs: [],
        guide: { days: 0, dailyRate: 0 },
        entrances: [],
        additionalItems: [],
        partnerQuotes: [],
        marginPercent: 0,
        taxPercent: 0,
        oddPaxRoomingPolicy: 'EXTRA_ROOM',
    };

    it('per-pax hotel cost is constant across every pax count (no saw)', () => {
        const result = recomputeQuoteResults(hotelsOnly);
        // DBL × nights ÷ 2 = $120 × 1 ÷ 2 = $60/pp — same at every pax.
        for (let pax = 1; pax <= 25; pax++) {
            expect(result[pax - 1].netPerPerson).toBe(60);
        }
    });

    it('headline pax 4 vs pax 5 equality (the inversion is gone)', () => {
        // The original user complaint that drove this redesign: pax 5
        // costing more per-person than pax 4. Twin-share flat removes
        // the comparison entirely — they're identical.
        const result = recomputeQuoteResults(hotelsOnly);
        expect(result[3].netPerPerson).toBe(60);
        expect(result[4].netPerPerson).toBe(60);
        expect(result[5].netPerPerson).toBe(60);
    });

    it('single-supplement does NOT enter the per-pax matrix', () => {
        // Same fixture, different SS values — per-pax doesn't change.
        const noSS = recomputeQuoteResults({
            ...hotelsOnly,
            hotels: [{ nights: 1, pricePerRoom: 120, singleSupplement: 0 }],
        });
        const bigSS = recomputeQuoteResults({
            ...hotelsOnly,
            hotels: [{ nights: 1, pricePerRoom: 120, singleSupplement: 999 }],
        });
        for (let pax = 1; pax <= 25; pax++) {
            expect(noSS[pax - 1].netPerPerson).toBe(bigSS[pax - 1].netPerPerson);
            expect(noSS[pax - 1].netPerPerson).toBe(60);
        }
    });

    it('oddPaxRoomingPolicy is ignored — EXTRA_ROOM and SHARED_ROOM both produce twin-share flat', () => {
        // The policy enum is kept on the schema for legacy parse compat
        // (see OddPaxRoomingPolicyEnum deprecation note), but the math
        // ignores it. Both values must produce identical output.
        const asExtra = recomputeQuoteResults({
            ...hotelsOnly,
            oddPaxRoomingPolicy: 'EXTRA_ROOM',
        });
        const asShared = recomputeQuoteResults({
            ...hotelsOnly,
            oddPaxRoomingPolicy: 'SHARED_ROOM',
        });
        for (let pax = 1; pax <= 25; pax++) {
            expect(asShared[pax - 1].netPerPerson).toBe(asExtra[pax - 1].netPerPerson);
        }
    });

    it('legacy payload without oddPaxRoomingPolicy parses cleanly and computes twin-share flat', () => {
        // Pre-toggle quotes stored generated_from_json without the
        // field. The schema's default fills it in (then the math
        // ignores it). Output is the twin-share flat curve regardless.
        const legacyInputs = {
            hotels: hotelsOnly.hotels,
            hotelCategory: hotelsOnly.hotelCategory,
            transportLegs: [],
            guide: { days: 0, dailyRate: 0 },
            entrances: [],
            additionalItems: [],
            partnerQuotes: [],
            marginPercent: 0,
            taxPercent: 0,
            // No oddPaxRoomingPolicy.
        };
        const parsed = QuoteEngineInputsSchema.safeParse(legacyInputs);
        expect(parsed.success).toBe(true);
        if (!parsed.success) return;
        const result = recomputeQuoteResults(parsed.data);
        // Flat $60/pp at every pax, including the formerly-saw'd 5.
        expect(result[3].netPerPerson).toBe(60);
        expect(result[4].netPerPerson).toBe(60);
        expect(result[5].netPerPerson).toBe(60);
    });
});
