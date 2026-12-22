import { describe, it, expect } from 'vitest';
import { calculatePerPerson, type QuoteFormInputs, type QuoteFormTransportLeg } from './form-math.js';
import { findPriceRises, findPricingGaps, getCostBreakdown } from './quote-insights.js';

const leg = (over: Partial<QuoteFormTransportLeg> = {}): QuoteFormTransportLeg => ({
    type: 'DAILY',
    days: 8,
    sedan: 60,
    minivan: 90,
    minibus: 130,
    bus: 170,
    coach_33: 260,
    ...over,
});

const quote = (over: Partial<QuoteFormInputs> = {}): QuoteFormInputs => ({
    hotels: [{ nights: 7, pricePerRoom: 60, singleSupplement: 25 }],
    hotelCategory: 'STANDARD',
    transportLegs: [leg()],
    guideDays: 8,
    guideDailyRate: 50,
    entrances: [{ pricePerPerson: 10 }, { pricePerPerson: 5 }],
    additionalItems: [
        { amount: 10, perPax: true },
        { amount: 40, perPax: false },
    ],
    partnerQuotes: [],
    marginPercent: 20,
    taxPercent: 0,
    ...over,
});

describe('findPricingGaps', () => {
    it('finds nothing in a fully priced quote', () => {
        expect(findPricingGaps(quote())).toEqual([]);
    });

    it('flags one unpriced tier on one leg, even when another leg covers that tier', () => {
        const gaps = findPricingGaps(
            quote({ transportLegs: [leg({ minibus: 0 }), leg({ type: 'TRANSFER' })] }),
        );
        expect(gaps).toEqual([
            { kind: 'TRANSPORT_TIER', index: 0, vehicleKey: 'minibus', minPax: 6, maxPax: 10 },
        ]);
    });

    it('treats a legacy leg without coach_33 as unpriced for 14-25 pax', () => {
        expect(findPricingGaps(quote({ transportLegs: [leg({ coach_33: undefined })] }))).toEqual([
            { kind: 'TRANSPORT_TIER', index: 0, vehicleKey: 'coach_33', minPax: 14, maxPax: 25 },
        ]);
    });

    it('reports a leg with no price at all once, not once per tier', () => {
        const blank = leg({ sedan: 0, minivan: 0, minibus: 0, bus: 0, coach_33: 0 });
        expect(findPricingGaps(quote({ transportLegs: [blank] }))).toEqual([
            { kind: 'TRANSPORT_LEG', index: 0 },
        ]);
    });

    it('reports a priced daily leg with 0 days, which adds nothing to the quote', () => {
        expect(findPricingGaps(quote({ transportLegs: [leg({ days: 0 })] }))).toEqual([
            { kind: 'TRANSPORT_DAYS', index: 0 },
        ]);
        expect(
            findPricingGaps(quote({ transportLegs: [leg({ type: 'TRANSFER', days: 0 })] })),
        ).toEqual([]);
    });

    it('flags a hotel with nights but no price, and one with a price but no nights', () => {
        const hotels = [
            { nights: 3, pricePerRoom: 0, singleSupplement: 0 },
            { nights: 0, pricePerRoom: 70, singleSupplement: 0 },
            { nights: 2, pricePerRoom: 55, singleSupplement: 0 },
        ];
        expect(findPricingGaps(quote({ hotels }))).toEqual([
            { kind: 'HOTEL_PRICE', index: 0 },
            { kind: 'HOTEL_NIGHTS', index: 1 },
        ]);
    });

    it('flags a guide with days but no rate, or a rate but no days', () => {
        expect(findPricingGaps(quote({ guideDailyRate: 0 }))).toEqual([{ kind: 'GUIDE_RATE' }]);
        expect(findPricingGaps(quote({ guideDays: 0 }))).toEqual([{ kind: 'GUIDE_DAYS' }]);
        expect(findPricingGaps(quote({ guideDays: 0, guideDailyRate: 0 }))).toEqual([]);
    });

    it('groups the pax counts a partner did not price into ranges', () => {
        const prices = Array.from({ length: 10 }, () => 100);
        prices[2] = 0;
        expect(
            findPricingGaps(quote({ partnerQuotes: [{ prices, margin: 10, tax: 0 }] })),
        ).toEqual([
            { kind: 'PARTNER_PAX', index: 0, minPax: 3, maxPax: 3 },
            { kind: 'PARTNER_PAX', index: 0, minPax: 11, maxPax: 25 },
        ]);
    });
});

describe('getCostBreakdown', () => {
    it('splits the per-person net into its cost lines', () => {
        expect(getCostBreakdown(quote(), 8)).toEqual({
            hotels: 210,
            transport: 130,
            guide: 50,
            entrances: 15,
            additional: 15,
            partners: 0,
            net: 420,
            margin: 105,
            tax: 0,
            final: 525,
        });
    });

    it('adds up for every pax, with tax and a marked-up partner', () => {
        const inputs = quote({
            taxPercent: 12,
            partnerQuotes: [{ prices: Array.from({ length: 25 }, () => 80), margin: 20, tax: 10 }],
        });
        for (let pax = 1; pax <= 25; pax++) {
            const b = getCostBreakdown(inputs, pax);
            const { uzbekNet } = calculatePerPerson(inputs, pax);
            expect(b.partners).toBe(80);
            expect(b.net).toBeCloseTo(uzbekNet + 80, 9);
            expect(b.net + b.margin + b.tax).toBeCloseTo(b.final, 9);
            // Own margin: 20% of the pre-tax price. Partner margin: 80 / 0.8 - 80.
            expect(b.margin).toBeCloseTo(uzbekNet / 0.8 - uzbekNet + 20, 9);
        }
    });

    it('returns zeros for pax < 1', () => {
        expect(getCostBreakdown(quote(), 0).final).toBe(0);
    });
});

describe('findPriceRises', () => {
    it('finds the group sizes where one more traveller raises the per-person price', () => {
        // 5 pax ride a minivan (90/day), 6 need a Sprinter (130/day).
        const rises = findPriceRises(quote());
        expect(rises[0]).toEqual({ pax: 6, increase: 18 });
        expect(rises.map((r) => r.pax)).toEqual([6, 11, 14]);
    });

    it('finds nothing when every tier costs the same', () => {
        const flat = leg({ sedan: 90, minivan: 90, minibus: 90, bus: 90, coach_33: 90 });
        expect(findPriceRises(quote({ transportLegs: [flat] }))).toEqual([]);
    });
});
