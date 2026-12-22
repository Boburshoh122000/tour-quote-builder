/**
 * Quote pricing engine — Decimal-based authoritative recomputation.
 *
 * A live quote form computes prices client-side in JS `number` math
 * (float drift, especially around hotel-per-person division and the
 * margin-on-selling-price formula). Persisted quotes should never
 * inherit those float-rounded values. This module is the single source
 * of truth for *what gets stored*: recompute from the typed inputs
 * using Decimal arithmetic before persisting anything.
 *
 * Mirrors the math in `form-math.ts` exactly, with two differences:
 *   1. all accumulation is done with decimal.js (no float drift)
 *   2. final rounding is ROUND_HALF_UP to 0 decimals, matching the
 *      display-boundary rounding in the form-side math
 *
 * Parity is guaranteed by `form-math.test.ts`'s parity-fixture sweep —
 * every pax 1..MAX_PAX × every regression fixture is asserted
 * byte-identical between the two implementations. If you change anything
 * in this file, the parity tests will fail unless `form-math.ts` gets
 * the matching change.
 */

import { z } from 'zod';
import { Decimal } from './decimal.js';
import { snapDecimalPlaces } from './rounding.js';
import { getVehicleKeyForPax, MAX_PAX } from './vehicle-tier.js';

const ZERO = new Decimal(0);
const ONE = new Decimal(1);
const HUNDRED = new Decimal(100);

// ─── Input schema ─────────────────────────────────────────────────────

const HotelCategoryEnum = z.enum(['STANDARD', 'SUPERIOR', 'LUXURY']);
type HotelCategory = z.infer<typeof HotelCategoryEnum>;

const HotelPriceTier = z.object({
    pricePerRoom: z.number().finite().gte(0),
    singleSupplement: z.number().finite().gte(0),
});

/**
 * Hotel input shape — accepts both the new flat shape
 * (`{nights, pricePerRoom, singleSupplement}`) and the legacy 3-bucket
 * shape (`{nights, prices: {STANDARD, SUPERIOR, LUXURY}}`). The
 * top-level QuoteEngineInputsSchema's `.transform` collapses any
 * legacy entries to flat using the active `hotelCategory`, so the
 * math downstream only ever sees the flat shape.
 *
 * 2026-05 simplification context: the auto-pull always wrote the same
 * DBL rate to all three buckets; the buckets were vestigial. The flat
 * shape removes the redundancy without dropping any legacy quote.
 */
const HotelInputFlat = z.object({
    nights: z.number().int().gte(0).max(365),
    pricePerRoom: z.number().finite().gte(0),
    singleSupplement: z.number().finite().gte(0),
}).passthrough();

const HotelInputLegacy = z.object({
    nights: z.number().int().gte(0).max(365),
    // A row can carry both shapes. When it does, the flat price wins in the
    // transform below, so it must be validated here too: without these two
    // fields an invalid flat price (negative, NaN, a string) fails the flat
    // branch, passes this one untouched via .passthrough(), and reaches the math.
    // Null counts as missing, because stored JSON has no undefined.
    pricePerRoom: z.number().finite().gte(0).nullish(),
    singleSupplement: z.number().finite().gte(0).nullish(),
    prices: z.object({
        STANDARD: HotelPriceTier,
        SUPERIOR: HotelPriceTier,
        LUXURY: HotelPriceTier,
    }),
}).passthrough();

const HotelInput = z.union([HotelInputFlat, HotelInputLegacy]); // form attaches additional UI-only fields (id, city, name)

/** True for a row that only parsed as legacy: its flat price or supplement is missing. */
function isLegacyHotel(
    h: z.infer<typeof HotelInput>,
): h is z.infer<typeof HotelInputLegacy> {
    return h.pricePerRoom == null || h.singleSupplement == null;
}

const TransportLegInput = z.object({
    type: z.enum(['DAILY', 'TRANSFER']),
    days: z.number().int().gte(0).max(365),
    sedan: z.number().finite().gte(0),
    minivan: z.number().finite().gte(0),
    minibus: z.number().finite().gte(0),
    bus: z.number().finite().gte(0),
    // Optional with .default(0) so legacy payloads stored before the
    // 35-pax extension still pass safeParse and recompute correctly.
    coach_33: z.number().finite().gte(0).optional().default(0),
    // LEGACY (pre-2026-05 cap drop from 35 to 25). Kept as a tolerated
    // field so persisted leg JSON from the coach_55 era hydrates without
    // a Zod parse error. The engine no longer reads it: getVehicleKeyForPax
    // never returns 'coach_55', so this field is silently ignored during
    // recompute. Do not render new inputs against it.
    coach_55: z.number().finite().gte(0).optional().default(0),
}).passthrough();

const EntranceInput = z.object({
    pricePerPerson: z.number().finite().gte(0),
}).passthrough();

const AdditionalInput = z.object({
    amount: z.number().finite().gte(0),
    perPax: z.boolean(),
}).passthrough();

// IMPORTANT: partner prices in `prices[]` MUST be in the same currency
// as the quote itself. The engine performs NO FX conversion — partner
// prices are summed raw into per-pax totals alongside Uzbek-side
// amounts. Mixed-currency quotes will silently produce wrong NET/FINAL
// values. A single top-level currency selector in the UI should enforce
// this invariant; direct API callers must enforce it themselves.
//   - DO NOT add a `currency` field here without also adding an FX path.
//   - If you need multi-currency partner pricing, that's a feature change
//     requiring product input on refuse / warn / auto-convert behavior.
const PartnerQuoteInput = z.object({
    prices: z.array(z.number().finite().gte(0)).min(1),
    // Strict `<` 100. At exactly 100, `1 / (1 − margin/100)` is
    // mathematically infinite; the engine guard at applyMarginAndTaxDecimal
    // would silently return netCost (no markup), which a typing-100-on-purpose
    // operator interprets as "100% markup". Rejecting at the schema turns
    // that silent degrade into a visible parse error.
    margin: z.number().finite().gte(0).lt(100),
    tax: z.number().finite().gte(0).lte(100),
}).passthrough();

/**
 * DEPRECATED (2026-05-29): rooming policy was an opt-in toggle to
 * mitigate the 4→5 odd-pax inversion in the integer-rooms-per-integer-pax
 * model. Neither branch produced a truly flat per-pax curve. The
 * calculator now uses pure twin-share flat pricing for hotels (see
 * `calculatePerPersonDecimal` below), so this field is ignored by the
 * math. The enum + schema field are kept ONLY so legacy quote JSON
 * carrying the field still parses without error. New quotes don't
 * write it; existing quotes' value has no effect on recompute.
 *
 * Do not delete the type — a host app's quote form may still hydrate
 * the field from legacy JSON, and dropping it would break the parse.
 */
export const OddPaxRoomingPolicyEnum = z.enum(['EXTRA_ROOM', 'SHARED_ROOM']);
export type OddPaxRoomingPolicy = z.infer<typeof OddPaxRoomingPolicyEnum>;

export const QuoteEngineInputsSchema = z.object({
    hotels: z.array(HotelInput).default([]),
    hotelCategory: HotelCategoryEnum.default('STANDARD'),
    transportLegs: z.array(TransportLegInput).default([]),
    guide: z.object({
        days: z.number().int().gte(0).max(365),
        dailyRate: z.number().finite().gte(0),
    }).default({ days: 0, dailyRate: 0 }),
    entrances: z.array(EntranceInput).default([]),
    additionalItems: z.array(AdditionalInput).default([]),
    partnerQuotes: z.array(PartnerQuoteInput).default([]),
    // Strict `<` 100 to match PartnerQuoteInput.margin. The
    // engine's applyMarginAndTaxDecimal guard at margin >= 100 stays as
    // belt-and-suspenders but is now unreachable through the schema —
    // any caller landing at exactly 100 gets a parse error instead of a
    // silently-zeroed markup.
    marginPercent: z.number().finite().gte(0).lt(100).default(0),
    taxPercent: z.number().finite().gte(0).lte(100).default(0),
    oddPaxRoomingPolicy: OddPaxRoomingPolicyEnum.default('EXTRA_ROOM'),
}).passthrough().transform((data) => {
    // Normalise legacy 3-bucket hotel entries to flat
    // {pricePerRoom, singleSupplement}, picking the bucket matching the
    // quote's active hotelCategory. Post-transform the engine math only
    // sees the flat shape.
    //
    // Legacy 2026-04 quotes hit this branch; new quotes hit the
    // identity branch. The transform is idempotent.
    const normalisedHotels = data.hotels.map((h) => {
        if (!isLegacyHotel(h)) return h;
        const bucket = h.prices[data.hotelCategory];
        if (h.pricePerRoom != null) {
            return {
                ...h,
                pricePerRoom: h.pricePerRoom,
                singleSupplement: h.singleSupplement ?? bucket.singleSupplement,
            };
        }
        const { prices: _prices, ...rest } = h;
        return {
            ...rest,
            pricePerRoom: bucket.pricePerRoom,
            singleSupplement: bucket.singleSupplement,
        };
    });
    return { ...data, hotels: normalisedHotels };
});

export type QuoteEngineInputs = z.infer<typeof QuoteEngineInputsSchema>;

export type QuoteEngineResult = {
    pax: number;
    netPerPerson: number;
    finalPerPerson: number;
};

// ─── Internal math ────────────────────────────────────────────────────

function applyMarginAndTaxDecimal(
    netCost: Decimal,
    marginPercent: number,
    taxPercent: number,
): Decimal {
    const margin = new Decimal(marginPercent);
    const tax = new Decimal(taxPercent);

    // Guard: margin >= 100 makes the divisor (1 - m/100) zero or negative.
    // Mirrors the form's behavior — return netCost unchanged. The schema
    // is tightened to .lt(100), so this branch is now unreachable
    // via QuoteEngineInputsSchema. Kept as belt-and-suspenders for direct
    // callers of applyMarginAndTaxDecimal that bypass the schema (e.g.
    // tests, or future internal callers).
    const withMargin = margin.gte(HUNDRED)
        ? netCost
        : netCost.div(ONE.minus(margin.div(HUNDRED)));

    return withMargin.mul(ONE.plus(tax.div(HUNDRED)));
}

/**
 * Round to whole units, HALF_UP, after snapping division dust. The snap width
 * comes from `rounding.ts`, which the form-side math shares: that is what keeps
 * the on-screen price and the persisted price identical.
 */
function roundHalfUp(value: Decimal): number {
    return value
        .toDecimalPlaces(snapDecimalPlaces(value.toNumber()), Decimal.ROUND_HALF_UP)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber();
}

function calculatePerPersonDecimal(
    inputs: QuoteEngineInputs,
    pax: number,
): { uzbekNet: Decimal; partnerTotal: Decimal } {
    if (pax < 1) return { uzbekNet: ZERO, partnerTotal: ZERO };

    const paxDec = new Decimal(pax);

    // Hotels: TWIN-SHARE FLAT (2026-05-29 cap on the integer-rooms saw).
    //
    // Per-pax hotel cost = (pricePerRoom × nights) ÷ 2, flat across all
    // pax counts. This is the industry-standard B2B tour-operator
    // quoting basis: client pays "per person on twin sharing," operator
    // books real rooms (ceil(pax/2)) separately and absorbs the gap
    // for odd-pax groups via the single supplement.
    //
    // Why flat, not integer-rooms-per-integer-pax:
    //   - ceil(pax/2) + SS-on-odd produces a saw where pax 5 > pax 4
    //     (the "5>4 inversion" that drove this redesign).
    //   - floor(pax/2) (the prior SHARED_ROOM toggle) just inverts the
    //     saw direction; every EVEN pax becomes a local maximum.
    //   - pax/2 (continuous) is the only formula that gives a flat,
    //     monotonic-with-other-costs per-pax curve. Hotels contribute
    //     a constant; transport/guide/per-fixed-additional still
    //     decrease with group size.
    //
    // singleSupplement is NOT added to the per-pax matrix. It's an
    // informational field surfaced on the PDF as "SS: $X/night/room"
    // for the operator to charge solo travelers separately (or fold
    // into their own internal cost when quoting odd-pax groups).
    //
    // Backward compat: `inputs.oddPaxRoomingPolicy` is ignored (see
    // OddPaxRoomingPolicyEnum docstring). Legacy quotes with odd pax
    // counts will re-price on re-save — an explicit design choice
    // (twin-share flat replaces the toggle).
    //
    // Hotel prices arrive flat (post 2026-05 schema simplification).
    // Legacy 3-bucket entries get normalised by the
    // QuoteEngineInputsSchema's .transform before reaching this fn.
    let hotelTotal: Decimal = ZERO;
    const TWO = new Decimal(2);
    for (const h of inputs.hotels) {
        // The union (HotelInputFlat | HotelInputLegacy) widens the
        // post-transform field type to `unknown` from TS's perspective;
        // the runtime invariant is enforced by the transform.
        const flat = h as { pricePerRoom: number; nights: number };
        hotelTotal = hotelTotal.plus(new Decimal(flat.pricePerRoom).mul(flat.nights));
    }
    // Twin-share basis: total ÷ 2 per pax, regardless of group size.
    // The pax divisor below (`hotelTotal.div(paxDec)`) cancels: actual
    // contribution per pax = (sum of DBL × nights) ÷ 2. Implementing
    // it via hotelTotal × pax/2 makes the relationship explicit and
    // mirrors the legacy `rooms × DBL × nights / pax` shape for diff
    // readability.
    hotelTotal = hotelTotal.mul(paxDec).div(TWO);
    const hotelPerPerson = hotelTotal.div(paxDec);

    // Transport: sum legs, vehicle picked from pax count
    const vehicleKey = getVehicleKeyForPax(pax);
    let transportTotal: Decimal = ZERO;
    for (const leg of inputs.transportLegs) {
        // `?? 0` guards legacy payloads stored before the 35-pax extension —
        // they have no coach_33 field. `Decimal(undefined)` throws. The
        // legacy coach_55 field on the schema is ignored here: pax > 25 is
        // unreachable because recomputeQuoteResults clamps paxRange to
        // MAX_PAX (25), so getVehicleKeyForPax never returns a coach_55
        // key (in fact it's no longer in the union — pax 14+ → coach_33).
        const price = leg[vehicleKey] ?? 0;
        if (leg.type === 'DAILY') {
            transportTotal = transportTotal.plus(new Decimal(price).mul(leg.days));
        } else {
            transportTotal = transportTotal.plus(price);
        }
    }
    const transportPerPerson = transportTotal.div(paxDec);

    // Guide: divided by group
    const guideTotal = new Decimal(inputs.guide.dailyRate).mul(inputs.guide.days);
    const guidePerPerson = guideTotal.div(paxDec);

    // Entrance: already per-person
    let entranceTotal: Decimal = ZERO;
    for (const e of inputs.entrances) {
        entranceTotal = entranceTotal.plus(e.pricePerPerson);
    }

    // Additional: per-pax flag determines whether to divide by pax
    let additionalPerPerson: Decimal = ZERO;
    for (const a of inputs.additionalItems) {
        if (a.perPax) {
            additionalPerPerson = additionalPerPerson.plus(a.amount);
        } else {
            additionalPerPerson = additionalPerPerson.plus(new Decimal(a.amount).div(paxDec));
        }
    }

    // Partner quotes carry their own margin+tax
    let partnerTotal: Decimal = ZERO;
    for (const p of inputs.partnerQuotes) {
        const paxPrice = new Decimal(p.prices[pax - 1] ?? 0);
        partnerTotal = partnerTotal.plus(applyMarginAndTaxDecimal(paxPrice, p.margin, p.tax));
    }

    const uzbekNet = hotelPerPerson
        .plus(transportPerPerson)
        .plus(guidePerPerson)
        .plus(entranceTotal)
        .plus(additionalPerPerson);

    return { uzbekNet, partnerTotal };
}

// ─── Public API ───────────────────────────────────────────────────────

/**
 * Recomputes the per-pax pricing grid from typed inputs using Decimal math.
 * Output is rounded ROUND_HALF_UP to whole units, matching the form's
 * Math.round() at the display boundary.
 *
 * @param paxRange max pax to compute (1..paxRange). Defaults to MAX_PAX
 *                 (25) — the upper bound of the tier table after the
 *                 2026-05 cap drop (Coach 33 covers 14-25). Note:
 *                 paxRange is clamped to MAX_PAX. Above that the engine
 *                 has no vehicle multiplication, so a group of 50 would
 *                 be charged 1× Coach 33, silently under-quoting
 *                 transport. Operators with larger groups must split
 *                 them into multiple quotes.
 */
export function recomputeQuoteResults(
    inputs: QuoteEngineInputs,
    paxRange: number = MAX_PAX,
): QuoteEngineResult[] {
    const results: QuoteEngineResult[] = [];

    const cappedPaxRange = Math.min(paxRange, MAX_PAX);
    if (paxRange > MAX_PAX) {
        // Surface the clamp so direct API callers see they're hitting the
        // boundary. The form clamps at the UI layer (vehicle-tier.ts:30
        // MAX_PAX), so this only ever fires for non-form callers.
        console.warn(
            '[quote-engine] paxRange exceeds MAX_PAX; clamping to avoid silent under-quote on pax > tier capacity',
            { paxRange, MAX_PAX },
        );
    }

    for (let pax = 1; pax <= cappedPaxRange; pax++) {
        const { uzbekNet, partnerTotal } = calculatePerPersonDecimal(inputs, pax);

        // Subtle: partner accumulation differs between NET and FINAL.
        //   NET column uses RAW partner prices (pre-markup) — represents
        //     the operator's cost basis from the partner.
        //   FINAL column uses MARKED-UP partner prices — represents what
        //     the client actually pays. Markup is each partner's OWN
        //     margin+tax (applied inside calculatePerPersonDecimal at
        //     line ~190), separate from the Uzbek-side marginPercent /
        //     taxPercent on this row.
        // The two columns are computed from the same source data but
        // through different accumulators on purpose. Don't unify them.
        //
        // Note: `p.prices[pax - 1] ?? 0` silently returns 0 when the
        // partner's prices array doesn't cover this pax (e.g. partner
        // priced bands 1..10, operator computes pax=11). No warning. The
        // form's UI does not surface this either. Document this as
        // intentional silent-zero behavior — partner contribution beyond
        // stored array length is treated as "operator decides what to
        // charge themselves", not extrapolated.
        const partnerRaw = inputs.partnerQuotes.reduce<Decimal>(
            (sum, p) => sum.plus(p.prices[pax - 1] ?? 0),
            ZERO,
        );
        const net = uzbekNet.plus(partnerRaw);

        // FINAL = uzbek-with-margin-tax + partner-with-margin-tax
        const uzbekFinal = applyMarginAndTaxDecimal(
            uzbekNet,
            inputs.marginPercent,
            inputs.taxPercent,
        );
        const final = uzbekFinal.plus(partnerTotal);

        results.push({
            pax,
            netPerPerson: roundHalfUp(net),
            finalPerPerson: roundHalfUp(final),
        });
    }

    return results;
}
