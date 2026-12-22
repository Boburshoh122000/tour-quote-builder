/** Everything the screen shows, computed from one quote state. */

import { calculateFinal, getNetPerPerson } from '../src/form-math';
import { QuoteEngineInputsSchema, recomputeQuoteResults } from '../src/engine';
import { findPriceRises, findPricingGaps } from '../src/quote-insights';
import { MAX_PAX, getVehicleKeyForPax, getVehicleLabelForKey } from '../src/vehicle-tier';
import { plural } from './format';
import { toFormInputs, type QuoteState } from './quote-state';

export type PriceRow = {
    pax: number;
    vehicle: string;
    net: number;
    final: number;
    total: number;
    /**
     * How much more each person pays than in a group one smaller. 0 when they
     * pay less, or when either price is incomplete and the step means nothing.
     */
    increase: number;
    /** A cost is missing at this group size, so the price is too low. */
    incomplete: boolean;
};

export type Gap = { message: string; minPax: number; maxPax: number };

/** 'match' when the live price equals the exact Decimal engine at every group size. */
export type EngineCheck = 'match' | 'mismatch' | 'invalid';

const NOTHING = 'adds nothing to the quote.';
const quoted = (name: string, fallback: string) => `“${name.trim() || fallback}”`;

function describeGaps(quote: QuoteState): Gap[] {
    const legName = (index: number) => quoted(quote.transportLegs[index].name, 'Unnamed transport');
    const hotelName = (index: number) => quoted(quote.hotels[index].name, 'Unnamed hotel');
    const everyone = (message: string): Gap => ({ message, minPax: 1, maxPax: MAX_PAX });

    return findPricingGaps(toFormInputs(quote)).flatMap((gap): Gap[] => {
        switch (gap.kind) {
            case 'HOTEL_PRICE':
                return [everyone(`${hotelName(gap.index)} has no room price, so it ${NOTHING}`)];
            case 'HOTEL_NIGHTS':
                return [everyone(`${hotelName(gap.index)} has 0 nights, so it ${NOTHING}`)];
            case 'GUIDE_RATE':
                return [
                    everyone(
                        `The guide has ${plural(quote.guideDays, 'day')} but no price, so the guide ${NOTHING}`,
                    ),
                ];
            case 'GUIDE_DAYS':
                return [everyone(`The guide has a price but 0 days, so the guide ${NOTHING}`)];
            case 'TRANSPORT_LEG':
                return [everyone(`${legName(gap.index)} has no price, so it ${NOTHING}`)];
            case 'TRANSPORT_DAYS':
                return [
                    everyone(`${legName(gap.index)} is priced per day but has 0 days, so it ${NOTHING}`),
                ];
            case 'TRANSPORT_TIER': {
                const { minPax, maxPax } = gap;
                const vehicle = getVehicleLabelForKey(gap.vehicleKey);
                return [
                    {
                        message: `${legName(gap.index)} has no ${vehicle} price, so groups of ${minPax}–${maxPax} are quoted without it.`,
                        minPax,
                        maxPax,
                    },
                ];
            }
            case 'PARTNER_PAX':
                return []; // The demo has no partner quotes.
        }
    });
}

/** What one person pays extra for a room alone: the supplement as typed, plus tax, no margin. */
export function getSingleSupplement(quote: QuoteState): number {
    const cost = quote.hotels.reduce((sum, h) => sum + h.singleSupplement * h.nights, 0);
    return Math.round(cost * (1 + quote.taxPercent / 100));
}

/**
 * The per-person price to show a client at each group size. A solo traveller
 * always has a room alone, so their price includes the supplement.
 */
export function getClientPrices(quote: QuoteState): { prices: number[]; supplement: number } {
    const inputs = toFormInputs(quote);
    const supplement = getSingleSupplement(quote);
    const prices = Array.from(
        { length: MAX_PAX },
        (_, i) => calculateFinal(inputs, i + 1) + (i === 0 ? supplement : 0),
    );
    return { prices, supplement };
}

export function getPriceRowsForState(quote: QuoteState): {
    rows: PriceRow[];
    gaps: Gap[];
    check: EngineCheck;
} {
    const inputs = toFormInputs(quote);
    const gaps = describeGaps(quote);
    const rises = new Map(findPriceRises(inputs).map((r) => [r.pax, r.increase]));

    const isIncomplete = (pax: number) => gaps.some((g) => pax >= g.minPax && pax <= g.maxPax);

    const rows = Array.from({ length: MAX_PAX }, (_, i): PriceRow => {
        const pax = i + 1;
        const final = calculateFinal(inputs, pax);
        return {
            pax,
            vehicle: getVehicleLabelForKey(getVehicleKeyForPax(pax)),
            net: getNetPerPerson(inputs, pax),
            final,
            total: final * pax,
            increase: isIncomplete(pax) || isIncomplete(pax - 1) ? 0 : (rises.get(pax) ?? 0),
            incomplete: isIncomplete(pax),
        };
    });

    const parsed = QuoteEngineInputsSchema.safeParse({
        ...inputs,
        guide: { days: quote.guideDays, dailyRate: quote.guideDailyRate },
    });
    let check: EngineCheck = 'invalid';
    if (parsed.success) {
        const exact = recomputeQuoteResults(parsed.data);
        check = rows.every(
            (r, i) => r.net === exact[i].netPerPerson && r.final === exact[i].finalPerPerson,
        )
            ? 'match'
            : 'mismatch';
    }

    return { rows, gaps, check };
}
