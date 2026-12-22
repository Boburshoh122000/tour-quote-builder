/**
 * Manual quote — the "type the price you actually quoted" path.
 *
 * Unlike the SIMPLE calculator (which builds a price up from hotel/transport/
 * guide costs + margin + tax) and the BANDS engine, a manual quote is a flat
 * per-person price the operator enters directly. Tax and profit are already
 * baked into that number by the operator; the `includes_tax` / `includes_profit`
 * flags are INDICATORS only (surfaced on the quote), not formulas.
 *
 * Extra lines (flight, extra nights, additional services) add ON TOP of the
 * base per-person price, each either per-person (flat) or per-group (÷ pax).
 * The single supplement is a solo-traveler charge and is NOT part of the
 * per-person price — it's carried through for display only.
 *
 * Output is deliberately the SAME shape the SIMPLE engine writes
 * (`{ pax, netPerPerson, finalPerPerson }[]`), so a manual quote plugs straight
 * into any read path built for engine output with no changes.
 * `netPerPerson === finalPerPerson`: a manual quote carries no separate cost
 * basis (real cost is tracked via the budget / actuals), so quote-level margin
 * is 0 by construction — the tour's true profit is revenue − actual spend,
 * computed elsewhere.
 */

import { z } from 'zod';
import { Decimal } from './decimal.js';
import { MAX_PAX } from './vehicle-tier.js';
import { currencyCode } from './currency.js';

/**
 * Upper bound on the per-pax grid for a manual quote. A manual quote is a flat
 * typed price (engine-independent), so — unlike the SIMPLE calculator, which is
 * bounded by MAX_PAX vehicle-tier logic — it can safely cover larger groups. The
 * cap only bounds the row count / persisted grid size for a pathological pax count.
 */
export const MANUAL_MAX_PAX = 300;

export const ManualQuoteLineBasisEnum = z.enum(['PER_PERSON', 'PER_GROUP']);
export type ManualQuoteLineBasis = z.infer<typeof ManualQuoteLineBasisEnum>;

/** A typed extra line (flight, extra nights, service, or freeform). `kind` is a
 *  presentation tag only; the math depends solely on `amount` + `basis`. */
export const ManualQuoteLineSchema = z.object({
    kind: z.enum(['FLIGHT_TICKET', 'EXTRA_NIGHTS', 'SERVICE', 'OTHER']).default('OTHER'),
    label: z.string().trim().min(1).max(200),
    amount: z.number().finite().gte(0).lte(1e9),
    basis: ManualQuoteLineBasisEnum.default('PER_PERSON'),
});
export type ManualQuoteLine = z.infer<typeof ManualQuoteLineSchema>;

export const ManualQuoteInputsSchema = z.object({
    base_per_person: z.number().finite().gte(0).lte(1e9),
    // Strict 3-letter ISO code (trim + upper-case), matching the simple-quotes
    // route — was a loose 1–8 char string.
    currency: currencyCode,
    includes_tax: z.boolean().default(false),
    includes_profit: z.boolean().default(false),
    // Solo-traveler charge, per single room. Display-only; never folded into the
    // per-person price. null/0 = none.
    single_supplement: z.number().finite().gte(0).lte(1e9).nullable().default(null),
    lines: z.array(ManualQuoteLineSchema).default([]),
});
export type ManualQuoteInputs = z.infer<typeof ManualQuoteInputsSchema>;

export type ManualQuoteRow = {
    pax: number;
    netPerPerson: number;
    finalPerPerson: number;
};

const TWO_DP = 2;

/**
 * Per-person price for a given pax = base + Σ(per-person lines) + Σ(per-group
 * lines) ÷ pax. Rounded 2dp ROUND_HALF_UP. Same value for `net` and `final`.
 */
function perPersonForPax(inputs: ManualQuoteInputs, pax: number): number {
    let perPerson = new Decimal(inputs.base_per_person);
    let perGroup = new Decimal(0);
    for (const line of inputs.lines) {
        if (line.basis === 'PER_PERSON') {
            perPerson = perPerson.plus(line.amount);
        } else {
            perGroup = perGroup.plus(line.amount);
        }
    }
    if (pax >= 1 && !perGroup.isZero()) {
        perPerson = perPerson.plus(perGroup.div(new Decimal(pax)));
    }
    return perPerson.toDecimalPlaces(TWO_DP, Decimal.ROUND_HALF_UP).toNumber();
}

/**
 * Builds the per-pax grid (pax 1..paxRange) in the SIMPLE engine's row shape.
 * When there are no per-group lines the value is flat across all pax (a true
 * "per person for the whole tour" price). `paxRange` defaults to MAX_PAX but the
 * caller should pass the group's actual pax count so a large group (pax >
 * MAX_PAX) still gets a row at its own pax. Bounded by MANUAL_MAX_PAX to cap
 * the persisted grid size.
 */
export function computeManualQuoteTotals(
    inputs: ManualQuoteInputs,
    paxRange: number = MAX_PAX,
): ManualQuoteRow[] {
    const capped = Math.min(Math.max(1, Math.floor(paxRange)), MANUAL_MAX_PAX);
    const rows: ManualQuoteRow[] = [];
    for (let pax = 1; pax <= capped; pax++) {
        const value = perPersonForPax(inputs, pax);
        rows.push({ pax, netPerPerson: value, finalPerPerson: value });
    }
    return rows;
}
