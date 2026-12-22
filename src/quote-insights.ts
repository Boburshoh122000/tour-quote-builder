/**
 * Read-only analysis of a quote: what is missing from it, what the price is
 * made of, and where the price jumps. Nothing here changes a price.
 *
 * The engine treats an empty price as 0 by design, so a forgotten vehicle tier
 * produces a confident, wrong, too-low quote. `findPricingGaps` names those
 * holes so a form can show them before the quote goes out.
 */

import {
    calculateFinal,
    calculateOwnCostLines,
    type OwnCostLines,
    type QuoteFormInputs,
} from './form-math.js';
import { applyMarginAndTax } from './margin.js';
import { MAX_PAX, VEHICLES, type VehicleKey } from './vehicle-tier.js';

export type PricingGap =
    /** A hotel with nights but no room price. */
    | { kind: 'HOTEL_PRICE'; index: number }
    /** A priced hotel with 0 nights: its price is multiplied by 0. */
    | { kind: 'HOTEL_NIGHTS'; index: number }
    /** Guide days with no daily rate. */
    | { kind: 'GUIDE_RATE' }
    /** A guide rate with 0 days. */
    | { kind: 'GUIDE_DAYS' }
    /** A leg priced for some vehicles but not this one: 0 transport for these group sizes. */
    | {
          kind: 'TRANSPORT_TIER';
          index: number;
          vehicleKey: VehicleKey;
          minPax: number;
          maxPax: number;
      }
    /** A leg with no price for any vehicle. */
    | { kind: 'TRANSPORT_LEG'; index: number }
    /** A priced DAILY leg with 0 days: its price is multiplied by 0. */
    | { kind: 'TRANSPORT_DAYS'; index: number }
    /** Group sizes this partner quote has no price for. */
    | { kind: 'PARTNER_PAX'; index: number; minPax: number; maxPax: number };

/**
 * Hotels, transport, guide and partner prices that silently count as 0.
 * `index` points into `hotels`, `transportLegs` or `partnerQuotes`. An
 * intentionally free item also shows up here, so treat the result as a prompt
 * to check, not as an error.
 *
 * Entrance fees and additional items are left out: free sites and
 * complimentary extras are routine, and a warning on each would teach people to
 * ignore the ones that matter.
 */
export function findPricingGaps(
    inputs: Pick<
        QuoteFormInputs,
        'hotels' | 'transportLegs' | 'guideDays' | 'guideDailyRate' | 'partnerQuotes'
    >,
): PricingGap[] {
    const gaps: PricingGap[] = [];

    inputs.hotels.forEach((hotel, index) => {
        if (hotel.nights > 0 && !hotel.pricePerRoom) gaps.push({ kind: 'HOTEL_PRICE', index });
        if (hotel.nights === 0 && hotel.pricePerRoom > 0) gaps.push({ kind: 'HOTEL_NIGHTS', index });
    });

    inputs.transportLegs.forEach((leg, index) => {
        const unpriced = VEHICLES.filter((v) => !leg[v.key]);
        if (unpriced.length === VEHICLES.length) {
            gaps.push({ kind: 'TRANSPORT_LEG', index });
            return;
        }
        if (leg.type === 'DAILY' && leg.days === 0) {
            gaps.push({ kind: 'TRANSPORT_DAYS', index });
        }
        for (const v of unpriced) {
            gaps.push({
                kind: 'TRANSPORT_TIER',
                index,
                vehicleKey: v.key,
                minPax: v.minPax,
                maxPax: v.maxPax,
            });
        }
    });

    if (inputs.guideDays > 0 && !inputs.guideDailyRate) gaps.push({ kind: 'GUIDE_RATE' });
    if (inputs.guideDays === 0 && inputs.guideDailyRate > 0) gaps.push({ kind: 'GUIDE_DAYS' });

    inputs.partnerQuotes.forEach((partner, index) => {
        let start: number | null = null;
        for (let pax = 1; pax <= MAX_PAX + 1; pax++) {
            const missing = pax <= MAX_PAX && !partner.prices[pax - 1];
            if (missing) {
                start ??= pax;
            } else if (start !== null) {
                gaps.push({ kind: 'PARTNER_PAX', index, minPax: start, maxPax: pax - 1 });
                start = null;
            }
        }
    });

    return gaps;
}

/** Per-person amounts, unrounded. `net + margin + tax === final`, bar float dust. */
export interface CostBreakdown extends OwnCostLines {
    /** Raw partner prices, before their own margin and tax. */
    partners: number;
    net: number;
    /** What the operator keeps before tax, on own costs and partner quotes together. */
    margin: number;
    tax: number;
    final: number;
}

/** What one person's price is made of at this group size. */
export function getCostBreakdown(inputs: QuoteFormInputs, pax: number): CostBreakdown {
    const own: OwnCostLines =
        pax < 1
            ? { hotels: 0, transport: 0, guide: 0, entrances: 0, additional: 0 }
            : calculateOwnCostLines(inputs, pax);
    const ownNet = own.hotels + own.transport + own.guide + own.entrances + own.additional;

    let partners = 0;
    let beforeTax = applyMarginAndTax(ownNet, inputs.marginPercent);
    let final = applyMarginAndTax(ownNet, inputs.marginPercent, inputs.taxPercent);
    for (const p of inputs.partnerQuotes) {
        const price = p.prices[pax - 1] ?? 0;
        partners += price;
        beforeTax += applyMarginAndTax(price, p.margin);
        final += applyMarginAndTax(price, p.margin, p.tax);
    }

    const net = ownNet + partners;
    return { ...own, partners, net, margin: beforeTax - net, tax: final - beforeTax, final };
}

/**
 * Group sizes where adding one traveller makes the price per person go UP,
 * because the group outgrows its vehicle. Worth knowing before confirming a
 * late joiner.
 */
export function findPriceRises(inputs: QuoteFormInputs): { pax: number; increase: number }[] {
    const rises: { pax: number; increase: number }[] = [];
    let previous = calculateFinal(inputs, 1);
    for (let pax = 2; pax <= MAX_PAX; pax++) {
        const final = calculateFinal(inputs, pax);
        if (final > previous) rises.push({ pax, increase: final - previous });
        previous = final;
    }
    return rises;
}
