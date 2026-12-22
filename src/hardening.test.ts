/**
 * Regression tests for inputs that used to slip past the guards and reach the
 * money math, plus the isolation of the engine from host-app Decimal settings.
 */
import { afterEach, describe, it, expect } from 'vitest';
import Decimal from 'decimal.js';
import { QuoteEngineInputsSchema, recomputeQuoteResults } from './engine.js';
import { ManualQuoteInputsSchema, computeManualQuoteTotals } from './manual-quote.js';
import { currencyCode } from './currency.js';
import { applyMargin } from './margin.js';

const bucket = { pricePerRoom: 50, singleSupplement: 10 };
const buckets = {
    STANDARD: bucket,
    SUPERIOR: { pricePerRoom: 70, singleSupplement: 20 },
    LUXURY: { pricePerRoom: 90, singleSupplement: 30 },
};

describe('hotel rows carrying both the flat and the legacy shape', () => {
    it.each([-500, Number.NaN, 'abc'])(
        'rejects an invalid flat price (%s) even when the legacy buckets are valid',
        (pricePerRoom) => {
            const parsed = QuoteEngineInputsSchema.safeParse({
                hotels: [{ nights: 2, pricePerRoom, singleSupplement: 0, prices: buckets }],
            });
            expect(parsed.success).toBe(false);
        },
    );

    // Stored JSON writes a missing value as null.
    it.each([undefined, null])('falls back to the active bucket when flat values are %s', (missing) => {
        const parsed = QuoteEngineInputsSchema.parse({
            hotelCategory: 'SUPERIOR',
            hotels: [
                { nights: 2, pricePerRoom: missing, singleSupplement: missing, prices: buckets },
                { nights: 2, singleSupplement: missing, prices: buckets },
            ],
        });
        for (const hotel of parsed.hotels) {
            expect(hotel).toMatchObject({ pricePerRoom: 70, singleSupplement: 20 });
        }
        expect(recomputeQuoteResults(parsed, 1)[0].netPerPerson).toBe(140);
    });

    it('keeps a valid flat price and fills only a missing supplement from the bucket', () => {
        const parsed = QuoteEngineInputsSchema.parse({
            hotels: [{ nights: 2, pricePerRoom: 64, prices: buckets }],
        });
        expect(parsed.hotels[0]).toMatchObject({ pricePerRoom: 64, singleSupplement: 10 });
    });
});

describe('currencyCode', () => {
    it.each(['123', '$$$', 'a b', 'US1', 'сум'])('rejects %s', (code) => {
        expect(currencyCode.safeParse(code).success).toBe(false);
    });

    it('still trims and upper-cases a real code', () => {
        expect(currencyCode.parse(' uzs ')).toBe('UZS');
    });
});

describe('applyMargin', () => {
    it('throws on a negative margin instead of silently discounting', () => {
        expect(() => applyMargin(100, -20)).toThrow('Margin cannot be negative');
    });
});

describe('isolation from host-app Decimal configuration', () => {
    afterEach(() => {
        Decimal.set({ defaults: true });
    });

    it('prices are unchanged when the host lowers global Decimal precision', () => {
        const inputs = QuoteEngineInputsSchema.parse({
            hotels: [{ nights: 7, pricePerRoom: 123.45, singleSupplement: 0 }],
            guide: { days: 8, dailyRate: 50 },
            marginPercent: 20,
        });
        const manual = ManualQuoteInputsSchema.parse({
            base_per_person: 1234.56,
            currency: 'USD',
            lines: [{ label: 'Photographer', amount: 200, basis: 'PER_GROUP' }],
        });
        const quote = recomputeQuoteResults(inputs);
        const manualQuote = computeManualQuoteTotals(manual);

        Decimal.set({ precision: 3 });

        expect(recomputeQuoteResults(inputs)).toEqual(quote);
        expect(computeManualQuoteTotals(manual)).toEqual(manualQuote);
    });
});
