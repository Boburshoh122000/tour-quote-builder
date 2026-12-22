/** Everything the screen shows, computed from one quote state. */

import { calculateFinal, getNetPerPerson } from '../src/form-math';
import { QuoteEngineInputsSchema, recomputeQuoteResults } from '../src/engine';
import { findPriceRises, findPricingGaps } from '../src/quote-insights';
import { MAX_PAX, getVehicleKeyForPax, getVehicleLabelForKey } from '../src/vehicle-tier';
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

function describeGaps(quote: QuoteState): Gap[] {
    return findPricingGaps(toFormInputs(quote)).flatMap((gap): Gap[] => {
        if (gap.kind === 'PARTNER_PAX') return []; // The demo has no partner quotes.
        const name = `“${quote.transportLegs[gap.index].name.trim() || 'Unnamed transport'}”`;
        const everyone = { minPax: 1, maxPax: MAX_PAX };
        switch (gap.kind) {
            case 'TRANSPORT_LEG':
                return [{ message: `${name} has no price, so it adds nothing to the quote.`, ...everyone }];
            case 'TRANSPORT_DAYS':
                return [
                    {
                        message: `${name} is priced per day but has 0 days, so it adds nothing to the quote.`,
                        ...everyone,
                    },
                ];
            case 'TRANSPORT_TIER': {
                const { minPax, maxPax } = gap;
                const vehicle = getVehicleLabelForKey(gap.vehicleKey);
                return [
                    {
                        message: `${name} has no ${vehicle} price, so groups of ${minPax}–${maxPax} are quoted without it.`,
                        minPax,
                        maxPax,
                    },
                ];
            }
        }
    });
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
