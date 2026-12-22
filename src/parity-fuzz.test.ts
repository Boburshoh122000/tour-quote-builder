/**
 * Form ↔ engine parity at every currency magnitude.
 *
 * The 2500-quote fuzz in `form-math.test.ts` uses dollar-sized amounts. A quote
 * in UZS, IDR or VND has per-person prices in the tens of millions, where one
 * IEEE-754 step is wider than a fixed 9-dp snap can absorb. These sweeps cover
 * that range, with a seeded generator so a failure always reproduces.
 */
import { describe, it, expect } from 'vitest';
import { calculateFinal, getNetPerPerson, type QuoteFormInputs } from './form-math.js';
import { QuoteEngineInputsSchema, recomputeQuoteResults } from './engine.js';

function makeRandom(seed: number) {
    let state = seed;
    const next = () => {
        // mulberry32
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
    const list = <T>(max: number, make: () => T) => Array.from({ length: int(0, max) }, make);
    return { next, int, list };
}
type Random = ReturnType<typeof makeRandom>;

function randomQuote(r: Random, price: () => number, percent: () => number): QuoteFormInputs {
    return {
        hotels: r.list(4, () => ({
            nights: r.int(1, 5),
            pricePerRoom: price(),
            singleSupplement: 0,
        })),
        hotelCategory: 'STANDARD',
        transportLegs: r.list(3, () => ({
            type: r.next() < 0.5 ? ('DAILY' as const) : ('TRANSFER' as const),
            days: r.int(1, 12),
            sedan: price(),
            minivan: price(),
            minibus: price(),
            bus: price(),
            coach_33: price(),
        })),
        guideDays: r.int(0, 12),
        guideDailyRate: price(),
        entrances: r.list(3, () => ({ pricePerPerson: price() })),
        additionalItems: r.list(3, () => ({ amount: price(), perPax: r.next() < 0.5 })),
        partnerQuotes: r.list(1, () => ({
            prices: Array.from({ length: 25 }, price),
            margin: percent(),
            tax: percent(),
        })),
        marginPercent: percent(),
        taxPercent: percent(),
    };
}

function engineRows(inputs: QuoteFormInputs) {
    const { guideDays, guideDailyRate, ...rest } = inputs;
    return recomputeQuoteResults(
        QuoteEngineInputsSchema.parse({
            ...rest,
            guide: { days: guideDays, dailyRate: guideDailyRate },
        }),
    );
}

const SCALES: {
    name: string;
    price: (r: Random) => number;
    percent: (r: Random) => number;
}[] = [
    {
        name: 'USD cents, 2-dp percents',
        price: (r) => r.int(0, 30_000) / 100,
        percent: (r) => r.int(0, 4_000) / 100,
    },
    {
        name: 'UZS whole som, no margin',
        price: (r) => r.int(50_000, 5_000_000),
        percent: () => 0,
    },
    {
        name: 'UZS whole som, whole percents',
        price: (r) => r.int(50_000, 5_000_000),
        percent: (r) => r.int(0, 40),
    },
    {
        name: 'UZS rounded to thousands, 5% steps',
        price: (r) => r.int(50, 5_000) * 1_000,
        percent: (r) => r.int(0, 8) * 5,
    },
    {
        name: 'IDR / VND whole units, 5% steps',
        price: (r) => r.int(100_000, 90_000_000),
        percent: (r) => r.int(0, 8) * 5,
    },
];

describe('form ↔ engine parity across currency magnitudes', () => {
    it.each(SCALES)('agrees on every pax: $name', ({ price, percent }) => {
        const r = makeRandom(20260529);
        const mismatches: unknown[] = [];
        for (let i = 0; i < 1500; i++) {
            const inputs = randomQuote(r, () => price(r), () => percent(r));
            for (const row of engineRows(inputs)) {
                const net = getNetPerPerson(inputs, row.pax);
                const final = calculateFinal(inputs, row.pax);
                if (net !== row.netPerPerson || final !== row.finalPerPerson) {
                    mismatches.push({ quote: i, form: { net, final }, engine: row });
                }
            }
        }
        expect(mismatches).toEqual([]);
    });

    it('rounds an exact half up at UZS magnitude in both implementations', () => {
        // Guide 32,450,000 + shared cost 2,500,003 over 6 people, plus 3,000,000
        // each, is exactly 8,825,000.5. The form used to show 8,825,000 while
        // the engine stored 8,825,001.
        const inputs: QuoteFormInputs = {
            hotels: [],
            hotelCategory: 'STANDARD',
            transportLegs: [],
            guideDays: 1,
            guideDailyRate: 32_450_000,
            entrances: [{ pricePerPerson: 3_000_000 }],
            additionalItems: [{ amount: 2_500_003, perPax: false }],
            partnerQuotes: [],
            marginPercent: 0,
            taxPercent: 0,
        };
        expect(engineRows(inputs)[5].netPerPerson).toBe(8_825_001);
        expect(getNetPerPerson(inputs, 6)).toBe(8_825_001);
    });
});
