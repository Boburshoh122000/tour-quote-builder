/**
 * Tests for the form's pure math module.
 *
 * Two purposes:
 *
 * 1. Direct boundary coverage — same auto-select / NET / FINAL assertions
 *    the engine has, but for the JS-number variant the form uses live.
 *
 * 2. Form-vs-engine parity — for every regression fixture in
 *    `engine.test.ts > "regression: rows 1-13 byte-identical
 *    guarantee"`, the form's rounded integer outputs must equal the
 *    engine's. Catches drift between the two implementations
 *    (which we deliberately keep separate — the form
 *    can't import Decimal client-side).
 *
 *
 */
import { describe, it, expect } from 'vitest';
import {
    calculatePerPerson,
    calculateFinal,
    getNetPerPerson,
    hasAllZeroTierForPax,
    type QuoteFormInputs,
    type QuoteFormTransportLeg,
} from './form-math.js';
import { recomputeQuoteResults, QuoteEngineInputsSchema } from './engine.js';

const baseEmpty: QuoteFormInputs = {
    hotels: [],
    hotelCategory: 'STANDARD',
    transportLegs: [],
    guideDays: 0,
    guideDailyRate: 0,
    entrances: [],
    additionalItems: [],
    partnerQuotes: [],
    marginPercent: 0,
    taxPercent: 0,
};

describe('form-math — direct math', () => {
    it('returns {0, 0} for pax < 1', () => {
        expect(calculatePerPerson(baseEmpty, 0)).toEqual({ uzbekNet: 0, partnerTotal: 0 });
        expect(calculatePerPerson(baseEmpty, -3)).toEqual({ uzbekNet: 0, partnerTotal: 0 });
        expect(calculateFinal(baseEmpty, 0)).toBe(0);
        expect(getNetPerPerson(baseEmpty, 0)).toBe(0);
    });

    it('all-empty inputs produce 0 NET/FINAL for any pax', () => {
        for (let pax = 1; pax <= 35; pax++) {
            expect(getNetPerPerson(baseEmpty, pax)).toBe(0);
            expect(calculateFinal(baseEmpty, pax)).toBe(0);
        }
    });

    it('hotel: twin-share flat — per-pax is constant across all pax, SS ignored', () => {
        // 2 nights × $100/room → DBL = $200; twin-share per-pax = $100, flat.
        // singleSupplement is informational and never enters per-pax math.
        const inputs: QuoteFormInputs = {
            ...baseEmpty,
            hotels: [{
                nights: 2,
                pricePerRoom: 100,
                singleSupplement: 30,
            }],
        };
        for (const pax of [1, 2, 3, 4, 5, 6, 7]) {
            expect(getNetPerPerson(inputs, pax)).toBe(100);
        }
    });

    it('transport: vehicle key picks the right tier by pax', () => {
        const inputs: QuoteFormInputs = {
            ...baseEmpty,
            transportLegs: [{
                type: 'TRANSFER', days: 0,
                sedan: 0, minivan: 0, minibus: 0, bus: 100, coach_33: 999, coach_55: 0,
            }],
        };
        // pax=13 → bus tier: 100 / 13 = 7.69 → round → 8
        expect(getNetPerPerson(inputs, 13)).toBe(8);
        // pax=14 → coach_33 tier: 999 / 14 = 71.36 → round → 71
        expect(getNetPerPerson(inputs, 14)).toBe(71);
    });

    it('transport: legacy leg missing coach fields produces 0 for pax 14-35', () => {
        const inputs: QuoteFormInputs = {
            ...baseEmpty,
            transportLegs: [{
                type: 'DAILY', days: 1,
                sedan: 50, minivan: 80, minibus: 120, bus: 200,
                // coach_33 / coach_55 intentionally absent
            }],
        };
        expect(getNetPerPerson(inputs, 14)).toBe(0);
        expect(getNetPerPerson(inputs, 35)).toBe(0);
        // pax 1-13 still produces non-zero from the existing tiers
        expect(getNetPerPerson(inputs, 1)).toBe(50);
    });

    it('partner quote: applies own margin + tax for FINAL', () => {
        const inputs: QuoteFormInputs = {
            ...baseEmpty,
            partnerQuotes: [{
                prices: Array.from({ length: 13 }, () => 100),
                margin: 20,
                tax: 10,
            }],
        };
        // NET = 100 (raw partner, no margin/tax)
        expect(getNetPerPerson(inputs, 1)).toBe(100);
        // FINAL: partner 100 → 100 / 0.8 = 125, × 1.1 = 137.5 → 138
        expect(calculateFinal(inputs, 1)).toBe(138);
    });

    it('margin = 100 short-circuits (no divide by zero)', () => {
        const inputs: QuoteFormInputs = {
            ...baseEmpty,
            entrances: [{ pricePerPerson: 100 }],
            marginPercent: 100,
            taxPercent: 0,
        };
        expect(calculateFinal(inputs, 1)).toBe(100);
    });

    it('additionalItems perPax flag', () => {
        const inputs: QuoteFormInputs = {
            ...baseEmpty,
            additionalItems: [
                { amount: 100, perPax: true },   // applied per person
                { amount: 60, perPax: false },   // group cost
            ],
        };
        // pax=2: 100 + 60/2 = 130
        expect(getNetPerPerson(inputs, 2)).toBe(130);
        // pax=4: 100 + 60/4 = 115
        expect(getNetPerPerson(inputs, 4)).toBe(115);
    });

    // ── Rounding parity: ROUND_HALF_UP at the display boundary ──────────
    //
    // The form uses JS `number` and rounds at the boundary; the engine
    // uses `Decimal.toDecimalPlaces(0, ROUND_HALF_UP)`. For positive
    // halves these agree on the rounded integer (both → ceil-of-half).
    // The form previously called `Math.round`, which is half-away-from-
    // zero and agrees with HALF_UP only for positives. Using a local
    // `roundHalfUp` helper that matches the engine across the full
    // domain prevents silent $1 drift when float dust lands exactly on
    // .5 — e.g. a 99.5 NET must round to 100, a 100.5 to 101.
    it('rounding: NET on exact 0.5 → HALF_UP (entrances driving the boundary)', () => {
        // Single entrance at $99.5 → NET = 99.5 → HALF_UP → 100.
        const inputs99: QuoteFormInputs = {
            ...baseEmpty,
            entrances: [{ pricePerPerson: 99.5 }],
        };
        expect(getNetPerPerson(inputs99, 1)).toBe(100);

        // Single entrance at $100.5 → NET = 100.5 → HALF_UP → 101.
        const inputs100: QuoteFormInputs = {
            ...baseEmpty,
            entrances: [{ pricePerPerson: 100.5 }],
        };
        expect(getNetPerPerson(inputs100, 1)).toBe(101);
    });

    it('rounding: FINAL on exact 0.5 → HALF_UP', () => {
        // Entrance $100.5, no margin, no tax → final = 100.5 → 101.
        const inputs: QuoteFormInputs = {
            ...baseEmpty,
            entrances: [{ pricePerPerson: 100.5 }],
            marginPercent: 0,
            taxPercent: 0,
        };
        expect(calculateFinal(inputs, 1)).toBe(101);

        // Entrance $99.5, no margin, no tax → final = 99.5 → 100.
        const inputs2: QuoteFormInputs = {
            ...baseEmpty,
            entrances: [{ pricePerPerson: 99.5 }],
            marginPercent: 0,
            taxPercent: 0,
        };
        expect(calculateFinal(inputs2, 1)).toBe(100);
    });

    it('rounding: form matches engine across a sweep of .5-boundary entrance prices', () => {
        // Sweep values landing on the half so the rounding mode is
        // exercised at every boundary. Both implementations must agree
        // on every output — this is the parity tripwire for
        // float vs Decimal rounding drift.
        for (const halfPrice of [0.5, 1.5, 9.5, 49.5, 99.5, 100.5, 199.5, 999.5, 1000.5]) {
            const inputs: QuoteFormInputs = {
                ...baseEmpty,
                entrances: [{ pricePerPerson: halfPrice }],
            };
            const enginePayload = {
                hotels: inputs.hotels,
                hotelCategory: inputs.hotelCategory,
                transportLegs: inputs.transportLegs,
                guide: { days: inputs.guideDays, dailyRate: inputs.guideDailyRate },
                entrances: inputs.entrances,
                additionalItems: inputs.additionalItems,
                partnerQuotes: inputs.partnerQuotes,
                marginPercent: inputs.marginPercent,
                taxPercent: inputs.taxPercent,
            };
            const parsed = QuoteEngineInputsSchema.safeParse(enginePayload);
            expect(parsed.success).toBe(true);
            if (!parsed.success) return;
            const engineRow = recomputeQuoteResults(parsed.data)[0];
            expect(
                getNetPerPerson(inputs, 1),
                `NET diverges at halfPrice=${halfPrice}`,
            ).toBe(engineRow.netPerPerson);
            expect(
                calculateFinal(inputs, 1),
                `FINAL diverges at halfPrice=${halfPrice}`,
            ).toBe(engineRow.finalPerPerson);
        }
    });
});

// ────────────────────────────────────────────────────────────────────────
// Form-vs-engine parity: for every regression fixture, the form's math
// must produce the same rounded integer outputs as the engine's. This is
// the parity tripwire — if the two diverge, this fails.
// ────────────────────────────────────────────────────────────────────────

// ────────────────────────────────────────────────────────────────────────
// .5-boundary parity regression regression. Each cost term is
// divided by pax separately then summed, so a value that is mathematically
// exactly X.5 reaches the form's rounder as float dust (X.4999…995) and the
// engine's as Decimal dust. Before the fix the form rounded DOWN and the
// engine UP → the on-screen/clipboard price differed from the persisted /
// PDF / emailed price by $1 on ~10% of quotes. Both now snap to 9 dp before
// the integer round. The single-entrance sweep above can't reach this case
// (no division → no accumulation dust); these tests do.
// ────────────────────────────────────────────────────────────────────────

describe('form-math — .5-boundary form↔engine parity', () => {
    const toEnginePayload = (inputs: QuoteFormInputs) => ({
        hotels: inputs.hotels,
        hotelCategory: inputs.hotelCategory,
        transportLegs: inputs.transportLegs,
        guide: { days: inputs.guideDays, dailyRate: inputs.guideDailyRate },
        entrances: inputs.entrances,
        additionalItems: inputs.additionalItems,
        partnerQuotes: inputs.partnerQuotes,
        marginPercent: inputs.marginPercent,
        taxPercent: inputs.taxPercent,
    });

    // Reproducible LCG — keeps the fuzz deterministic across CI runs.
    function makeRng(seed: number): () => number {
        let s = seed >>> 0;
        return () => {
            s = (s * 1664525 + 1013904223) >>> 0;
            return s / 0x100000000;
        };
    }

    it('reproduces the historical divergence and confirms the fix (NET lands on exact 2304.5 → 2305)', () => {
        const inputs: QuoteFormInputs = {
            ...baseEmpty,
            hotels: [{ nights: 1, pricePerRoom: 2221, singleSupplement: 0 }],
            transportLegs: [{
                type: 'DAILY', days: 1,
                sedan: 0, minivan: 2142, minibus: 0, bus: 0, coach_33: 0, coach_55: 0,
            }],
            guideDays: 1,
            guideDailyRate: 247,
            entrances: [{ pricePerPerson: 145 }],
            additionalItems: [
                { amount: 155, perPax: true },
                { amount: 293, perPax: false },
            ],
            marginPercent: 0,
            taxPercent: 0,
        };
        const parsed = QuoteEngineInputsSchema.safeParse(toEnginePayload(inputs));
        expect(parsed.success).toBe(true);
        if (!parsed.success) return;
        const engineRow = recomputeQuoteResults(parsed.data)[2]; // pax = 3
        // Mathematically exact per-pax NET = 2304.5 → ROUND_HALF_UP → 2305.
        expect(engineRow.netPerPerson).toBe(2305);
        // Form must match the engine to the dollar.
        expect(getNetPerPerson(inputs, 3)).toBe(engineRow.netPerPerson);
        expect(calculateFinal(inputs, 3)).toBe(engineRow.finalPerPerson);
    });

    it('form and engine agree on NET + FINAL for every pax across 2500 random realistic quotes', () => {
        const rng = makeRng(0xc0ffee);
        const pick = <T>(arr: T[]): T => arr[Math.floor(rng() * arr.length)];
        const SAMPLES = 2500;
        const divergences: string[] = [];

        for (let i = 0; i < SAMPLES; i++) {
            const inputs: QuoteFormInputs = {
                ...baseEmpty,
                hotels: Array.from({ length: Math.floor(rng() * 3) }, () => ({
                    nights: 1 + Math.floor(rng() * 5),
                    pricePerRoom: Math.floor(rng() * 4000),
                    singleSupplement: 0,
                })),
                transportLegs: Array.from({ length: Math.floor(rng() * 3) }, () => ({
                    type: rng() < 0.5 ? ('DAILY' as const) : ('TRANSFER' as const),
                    days: 1 + Math.floor(rng() * 6),
                    sedan: Math.floor(rng() * 3000),
                    minivan: Math.floor(rng() * 3000),
                    minibus: Math.floor(rng() * 3000),
                    bus: Math.floor(rng() * 3000),
                    coach_33: Math.floor(rng() * 3000),
                    coach_55: 0,
                })),
                guideDays: Math.floor(rng() * 8),
                guideDailyRate: Math.floor(rng() * 500),
                entrances: Array.from({ length: Math.floor(rng() * 3) }, () => ({
                    pricePerPerson: Math.floor(rng() * 300),
                })),
                additionalItems: Array.from({ length: Math.floor(rng() * 3) }, () => ({
                    amount: Math.floor(rng() * 500),
                    perPax: rng() < 0.5,
                })),
                partnerQuotes:
                    rng() < 0.4
                        ? [{
                            prices: Array.from({ length: 25 }, () => Math.floor(rng() * 1500)),
                            margin: pick([0, 10, 12, 15, 12.5, 17.5]),
                            tax: pick([0, 12]),
                        }]
                        : [],
                marginPercent: pick([0, 10, 12, 15, 20, 12.5]),
                taxPercent: pick([0, 12]),
            };
            const parsed = QuoteEngineInputsSchema.safeParse(toEnginePayload(inputs));
            if (!parsed.success) continue;
            const rows = recomputeQuoteResults(parsed.data);
            for (let pax = 1; pax <= 25; pax++) {
                const fNet = getNetPerPerson(inputs, pax);
                const fFinal = calculateFinal(inputs, pax);
                const eRow = rows[pax - 1];
                if (fNet !== eRow.netPerPerson || fFinal !== eRow.finalPerPerson) {
                    if (divergences.length < 5) {
                        divergences.push(
                            `sample ${i} pax ${pax}: form(net=${fNet},final=${fFinal}) engine(net=${eRow.netPerPerson},final=${eRow.finalPerPerson})`,
                        );
                    }
                }
            }
        }
        expect(divergences, divergences.join('\n')).toEqual([]);
    });
});

describe('form-math — parity with engine for regression fixtures', () => {
    const fixtures: { name: string; inputs: QuoteFormInputs }[] = [
        {
            name: 'minimal (single leg)',
            inputs: {
                ...baseEmpty,
                transportLegs: [{
                    type: 'DAILY', days: 2,
                    sedan: 50, minivan: 80, minibus: 120, bus: 200, coach_33: 0, coach_55: 0,
                }],
            },
        },
        {
            name: 'multi-leg DAILY + TRANSFER',
            inputs: {
                ...baseEmpty,
                transportLegs: [
                    { type: 'DAILY', days: 3, sedan: 60, minivan: 100, minibus: 180, bus: 280, coach_33: 0, coach_55: 0 },
                    { type: 'TRANSFER', days: 0, sedan: 30, minivan: 50, minibus: 100, bus: 180, coach_33: 0, coach_55: 0 },
                ],
                marginPercent: 12,
                taxPercent: 12,
            },
        },
        {
            name: 'additionalItems perPax mix',
            inputs: {
                ...baseEmpty,
                additionalItems: [
                    { amount: 25, perPax: true },
                    { amount: 120, perPax: false },
                ],
                entrances: [{ pricePerPerson: 40 }],
                marginPercent: 20,
                taxPercent: 12,
            },
        },
        {
            name: 'partner quote with margin + tax',
            inputs: {
                ...baseEmpty,
                partnerQuotes: [{
                    prices: [50, 50, 60, 60, 70, 70, 80, 80, 90, 90, 100, 100, 110],
                    margin: 20,
                    tax: 12,
                }],
                entrances: [{ pricePerPerson: 30 }],
                marginPercent: 15,
                taxPercent: 12,
            },
        },
        {
            name: 'additionalItems + partner combined',
            inputs: {
                ...baseEmpty,
                additionalItems: [{ amount: 80, perPax: false }],
                partnerQuotes: [{
                    prices: Array.from({ length: 13 }, () => 75),
                    margin: 10,
                    tax: 10,
                }],
                guideDays: 2,
                guideDailyRate: 100,
                marginPercent: 15,
                taxPercent: 12,
            },
        },
        {
            name: 'high-pax hotels + minibus/bus tiers',
            inputs: {
                ...baseEmpty,
                hotels: [{
                    nights: 5,
                    // Post 2026-05 flattening: the hotelCategory below
                    // is a PDF heading label only; the math reads the
                    // flat pricePerRoom + SS directly regardless of
                    // which tier is selected.
                    pricePerRoom: 80,
                    singleSupplement: 20,
                }],
                hotelCategory: 'SUPERIOR',
                transportLegs: [{
                    type: 'DAILY', days: 5,
                    sedan: 0, minivan: 0, minibus: 200, bus: 350, coach_33: 0, coach_55: 0,
                }],
                marginPercent: 18,
                taxPercent: 12,
            },
        },
        {
            name: 'partner prices length 35 (post-PR)',
            inputs: {
                ...baseEmpty,
                partnerQuotes: [{
                    prices: Array.from({ length: 35 }, (_, i) => Math.max(20, 50 - i)),
                    margin: 20,
                    tax: 12,
                }],
                marginPercent: 15,
                taxPercent: 12,
            },
        },
    ];

    for (const f of fixtures) {
        it(`form matches engine for: ${f.name}`, () => {
            // Translate the form's inputs shape into the engine's (the engine
            // uses `guide: {days, dailyRate}` whereas the form uses two flat
            // fields). Parse through zod so coach_33/coach_55 defaults to 0
            // and the passthrough index signature is added to the type.
            const enginePayload = {
                hotels: f.inputs.hotels,
                hotelCategory: f.inputs.hotelCategory,
                transportLegs: f.inputs.transportLegs,
                guide: { days: f.inputs.guideDays, dailyRate: f.inputs.guideDailyRate },
                entrances: f.inputs.entrances,
                additionalItems: f.inputs.additionalItems,
                partnerQuotes: f.inputs.partnerQuotes,
                marginPercent: f.inputs.marginPercent,
                taxPercent: f.inputs.taxPercent,
            };
            const parsed = QuoteEngineInputsSchema.safeParse(enginePayload);
            expect(parsed.success, `fixture inputs should parse: ${f.name}`).toBe(true);
            if (!parsed.success) return;
            // Engine clamps paxRange to MAX_PAX (25 post 2026-05 cap drop),
            // so even an explicit 35 returns 25 rows. The form's pricingGrid
            // also iterates 1..MAX_PAX. Parity is asserted across the
            // shared range only.
            const engineResults = recomputeQuoteResults(parsed.data);

            for (let pax = 1; pax <= engineResults.length; pax++) {
                const formNet = getNetPerPerson(f.inputs, pax);
                const formFinal = calculateFinal(f.inputs, pax);
                const engineRow = engineResults[pax - 1];
                expect(formNet, `${f.name}: NET diverges at pax=${pax}`).toBe(engineRow.netPerPerson);
                expect(formFinal, `${f.name}: FINAL diverges at pax=${pax}`).toBe(engineRow.finalPerPerson);
            }
        });
    }
});

// ── hasAllZeroTierForPax ────────────────────────────────────────────────────
//
// Mirrors the "3 stans 3 Standard" production quote (Phase 2a) — Sedan and
// Minivan filled, every other tier at 0. The engine reads exactly one tier
// per pax with no fallback, so:
//   pax 1-2   → sedan    → non-zero
//   pax 3-5   → minivan  → non-zero
//   pax 6-10  → minibus  → ALL ZERO (silent $0 transport)
//   pax 11-13 → bus      → ALL ZERO
//   pax 14-25 → coach_33 → ALL ZERO
// This is the silent-failure shape the form's pre-PDF warning catches.
// The pre-2026-05 coach_55 tier (pax 26-35) was retired in the cap drop.

describe('hasAllZeroTierForPax', () => {
    // Reproduces the production fixture's leg shape (one TRANSFER and one
    // DAILY, only Sedan and Minivan priced).
    const stansLikeLegs: QuoteFormTransportLeg[] = [
        {
            type: 'TRANSFER',
            days: 1,
            sedan: 50,
            minivan: 60,
            minibus: 0,
            bus: 0,
            coach_33: 0,
            coach_55: 0,
        },
        {
            type: 'DAILY',
            days: 1,
            sedan: 55,
            minivan: 100,
            minibus: 0,
            bus: 0,
            coach_33: 0,
            coach_55: 0,
        },
    ];

    it('pax=2 (Sedan tier, priced) → false', () => {
        expect(hasAllZeroTierForPax(stansLikeLegs, 2)).toBe(false);
    });

    it('pax=4 (Minivan tier, priced) → false', () => {
        expect(hasAllZeroTierForPax(stansLikeLegs, 4)).toBe(false);
    });

    it('pax=7 (Sprinter tier, all zero) → true', () => {
        expect(hasAllZeroTierForPax(stansLikeLegs, 7)).toBe(true);
    });

    it('pax=11 (Minibus tier, all zero) → true', () => {
        expect(hasAllZeroTierForPax(stansLikeLegs, 11)).toBe(true);
    });

    it('pax=14 (Coach 33 tier, all zero) → true', () => {
        expect(hasAllZeroTierForPax(stansLikeLegs, 14)).toBe(true);
    });

    it('pax=25 (Coach 33 tier upper boundary, all zero) → true', () => {
        // Post 2026-05 cap drop, pax 25 is the top of the supported
        // range and resolves to coach_33. Replaces the prior
        // "pax=30 → coach_55" assertion, which became unreachable when
        // coach_55 was retired (the form's pax input now caps at 25).
        expect(hasAllZeroTierForPax(stansLikeLegs, 25)).toBe(true);
    });

    it('empty legs → false (nothing to warn about)', () => {
        // Callers that intentionally pass [] rely on this.
        expect(hasAllZeroTierForPax([], 13)).toBe(false);
    });

    it('partially priced tier (one leg zero, one non-zero) → false', () => {
        // Defensive — only "every leg zero" triggers the warning. A single
        // partial-zero is operator-entered intent (e.g. one transfer free).
        const partial: QuoteFormTransportLeg[] = [
            { type: 'TRANSFER', days: 1, sedan: 0, minivan: 0, minibus: 50, bus: 0 },
            { type: 'DAILY', days: 2, sedan: 0, minivan: 0, minibus: 0, bus: 0 },
        ];
        expect(hasAllZeroTierForPax(partial, 7)).toBe(false);
    });

    it('legacy leg without coach_33/coach_55 fields → treats missing as 0', () => {
        // Mirrors legacy stored payloads (pre-35-pax extension). Engine
        // already uses `?? 0`; helper must agree to avoid false negatives.
        const legacy: QuoteFormTransportLeg[] = [
            { type: 'TRANSFER', days: 1, sedan: 50, minivan: 60, minibus: 0, bus: 0 },
        ];
        expect(hasAllZeroTierForPax(legacy, 20)).toBe(true);
    });

    it('paxCount < 1 → false (defensive against bad input)', () => {
        expect(hasAllZeroTierForPax(stansLikeLegs, 0)).toBe(false);
        expect(hasAllZeroTierForPax(stansLikeLegs, -3)).toBe(false);
    });
});
