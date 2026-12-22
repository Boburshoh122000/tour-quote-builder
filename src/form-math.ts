/**
 * Pure quote calculator math for the FORM side (client UI).
 *
 * The form needs JS `number` math (not `Decimal`) for live recompute
 * on every keystroke without bundling a Decimal library into the client.
 * The server-side engine (`engine.ts`) does the authoritative
 * Decimal recompute before storage.
 *
 * This module exists so the form's math is unit-testable, parallel to
 * the engine's regression suite — never inline this into a component
 * closure where it can only be exercised through manual UI testing.
 *
 * Math is identical to the engine's for the standard case; both produce
 * the same rounded integer outputs for the 10 regression fixtures.
 *
 * Rounding policy: the form deliberately uses JS `number` (perf — no
 * Decimal in the client bundle) and rounds at the display boundary via
 * the local `roundHalfUp` helper below. Because each cost term is divided
 * by pax separately and only summed at the end, IEEE-754 accumulation dust
 * can push a value that is mathematically exactly X.5 to X.4999…9; a bare
 * round would then drift by $1 from the server engine's Decimal result.
 * `roundHalfUp` therefore snaps the dust before the integer round, and the
 * engine (`engine.ts`) applies the IDENTICAL snap (`rounding.ts`), so the two
 * agree on the .5 boundary. They produce the same rounded integer for every
 * realistic input (2-dp percents, pax ≤ 25), from dollar-sized to
 * rupiah-sized prices; the parity sweep and .5-boundary fuzz in
 * `form-math.test.ts` and the magnitude fuzz in `parity-fuzz.test.ts` guard
 * this.
 */

import { getVehicleKeyForPax, type VehicleKey } from './vehicle-tier.js';
import { applyMarginAndTax } from './margin.js';
import { snapDecimalPlaces } from './rounding.js';

/**
 * Round a JS number to whole units using ROUND_HALF_UP semantics —
 * exactly matching the engine's
 * `Decimal.toDecimalPlaces(0, Decimal.ROUND_HALF_UP)`.
 *
 * For positive halves (e.g. 100.5) this matches `Math.round` (→ 101).
 * For negative halves (e.g. -100.5) it diverges from `Math.round`
 * (HALF_UP → -101 vs Math.round → -100). The calculator is non-negative
 * today, but the helper is symmetric so any future signed leg (refund,
 * discount step) stays in parity with the server engine.
 *
 * Intentionally NOT exported — the form's rounding boundary is internal
 * to this module; callers must use `calculateFinal` / `getNetPerPerson`.
 */
function roundHalfUp(n: number): number {
    // Snap IEEE-754 dust BEFORE the integer round, at the width the engine uses
    // for the same magnitude. See rounding.ts for why.
    const scale = 10 ** snapDecimalPlaces(n);
    const snapped = Math.round(n * scale) / scale;
    if (snapped >= 0) return Math.floor(snapped + 0.5);
    return -Math.floor(-snapped + 0.5);
}

export type HotelCategory = 'STANDARD' | 'SUPERIOR' | 'LUXURY';

/**
 * Hotel pricing input for the form math.
 *
 * 2026-05 flattening: previously `prices: {STANDARD, SUPERIOR, LUXURY}`
 * — the contract-rate auto-pull always wrote the same DBL value to all
 * three buckets, and operators almost never edited the non-active
 * buckets. The shape is now flat. The legacy 3-bucket shape is still
 * tolerated on the persistence side: the host app's hydration layer
 * normalises legacy entries to flat using the active category,
 * and the engine's Zod schema accepts either shape and transforms to
 * flat. The form math sees only flat.
 */
export interface QuoteFormHotel {
    nights: number;
    pricePerRoom: number;
    singleSupplement: number;
}

export interface QuoteFormTransportLeg {
    type: 'DAILY' | 'TRANSFER';
    days: number;
    sedan: number;
    minivan: number;
    minibus: number;
    bus: number;
    coach_33?: number;
    /**
     * LEGACY (pre-2026-05 cap drop from 35 to 25). Kept as an optional
     * field so persisted leg JSON from the coach_55 era hydrates without
     * a type error. The form math no longer reads it: getVehicleKeyForPax
     * caps at coach_33 and pricingGrid iterates 1..MAX_PAX (25). Do not
     * render new inputs against this field.
     */
    coach_55?: number;
}

export interface QuoteFormEntrance {
    pricePerPerson: number;
}

export interface QuoteFormAdditional {
    amount: number;
    perPax: boolean;
}

export interface QuoteFormPartnerQuote {
    prices: number[];
    margin: number;
    tax: number;
}

/**
 * DEPRECATED (2026-05-29). Calculator now uses twin-share flat hotel
 * pricing — see calculatePerPerson below. The field is kept on the
 * type as a tolerated optional so legacy hydrated quotes don't break
 * type-checking; the math ignores it. Mirrors the engine's deprecation
 * of the same enum.
 */
export type OddPaxRoomingPolicy = 'EXTRA_ROOM' | 'SHARED_ROOM';

export interface QuoteFormInputs {
    hotels: QuoteFormHotel[];
    hotelCategory: HotelCategory;
    transportLegs: QuoteFormTransportLeg[];
    guideDays: number;
    guideDailyRate: number;
    entrances: QuoteFormEntrance[];
    additionalItems: QuoteFormAdditional[];
    partnerQuotes: QuoteFormPartnerQuote[];
    marginPercent: number;
    taxPercent: number;
    oddPaxRoomingPolicy?: OddPaxRoomingPolicy;
}

/** Unrounded per-person cost of each line the operator buys directly. */
export interface OwnCostLines {
    hotels: number;
    transport: number;
    guide: number;
    entrances: number;
    additional: number;
}

/**
 * The per-person cost lines behind `calculatePerPerson`. Kept as one function
 * so a displayed cost breakdown can never disagree with the price it explains.
 * `pax` must be >= 1.
 */
export function calculateOwnCostLines(inputs: QuoteFormInputs, pax: number): OwnCostLines {
    // Hotels: TWIN-SHARE FLAT (2026-05-29). Per-pax hotel cost =
    // (pricePerRoom × nights) ÷ 2, flat across all pax counts. SS is
    // NOT added to per-pax — it's shown as a separate informational
    // line on the PDF. Mirrors engine.ts; parity asserted by
    // form-math.test.ts. The per-quote hotelCategory is a PDF
    // heading label only, not a pricing dimension.
    // inputs.oddPaxRoomingPolicy is deprecated and intentionally
    // ignored — see QuoteFormInputs docstring.
    let hotelTotal = 0;
    for (const h of inputs.hotels) {
        hotelTotal += h.pricePerRoom * h.nights;
    }
    // Twin-share basis: total ÷ 2, divided by pax — works out to a
    // constant per-pax across all group sizes. Written this way (×pax
    // then /pax) so the structural relationship matches the engine's
    // Decimal version line-for-line.
    const hotelPerPerson = (hotelTotal * pax) / 2 / pax;

    // Transport: sum legs, vehicle picked from pax count. `?? 0` guards
    // legacy legs hydrated from quotes saved before the 35-pax extension —
    // those have no coach_33 field. The legacy coach_55 field is silently
    // ignored: getVehicleKeyForPax now caps at coach_33 and pricingGrid
    // never iterates past MAX_PAX (25).
    const vehicleKey: VehicleKey = getVehicleKeyForPax(pax);
    let transportTotal = 0;
    for (const leg of inputs.transportLegs) {
        const price = leg[vehicleKey] ?? 0;
        if (leg.type === 'DAILY') {
            transportTotal += price * leg.days;
        } else {
            transportTotal += price; // transfer = one-time cost
        }
    }
    const transportPerPerson = transportTotal / pax;

    // Guide: divided by group
    const guideTotal = inputs.guideDailyRate * inputs.guideDays;
    const guidePerPerson = guideTotal / pax;

    // Entrance fees: per person
    let entranceTotal = 0;
    for (const e of inputs.entrances) {
        entranceTotal += e.pricePerPerson;
    }

    // Additional: perPax flag determines whether to divide by pax
    let additionalPerPerson = 0;
    for (const a of inputs.additionalItems) {
        if (a.perPax) {
            additionalPerPerson += a.amount;
        } else {
            additionalPerPerson += a.amount / pax;
        }
    }

    return {
        hotels: hotelPerPerson,
        transport: transportPerPerson,
        guide: guidePerPerson,
        entrances: entranceTotal,
        additional: additionalPerPerson,
    };
}

/**
 * Per-person Uzbekistan NET and partner total, before any final rounding.
 * Returns `{0, 0}` for `pax < 1` (defensive — caller's loops start at 1).
 */
export function calculatePerPerson(
    inputs: QuoteFormInputs,
    pax: number,
): { uzbekNet: number; partnerTotal: number } {
    if (pax < 1) return { uzbekNet: 0, partnerTotal: 0 };

    // Partner quotes (each carries its own margin + tax)
    let partnerTotal = 0;
    for (const p of inputs.partnerQuotes) {
        const paxPrice = p.prices[pax - 1] ?? 0;
        partnerTotal += applyMarginAndTax(paxPrice, p.margin, p.tax);
    }

    const own = calculateOwnCostLines(inputs, pax);
    const uzbekNet =
        own.hotels + own.transport + own.guide + own.entrances + own.additional;

    return { uzbekNet, partnerTotal };
}

/**
 * Final price per person — Uzbekistan margin+tax applied to uzbekNet,
 * partners already carry their own margin+tax. Rounded to whole units.
 */
export function calculateFinal(inputs: QuoteFormInputs, pax: number): number {
    const { uzbekNet, partnerTotal } = calculatePerPerson(inputs, pax);
    const uzbekWithMarginAndTax = applyMarginAndTax(
        uzbekNet,
        inputs.marginPercent,
        inputs.taxPercent,
    );
    return roundHalfUp(uzbekWithMarginAndTax + partnerTotal);
}

/**
 * NET per person — Uzbekistan net + partner raw prices (before partner
 * margin/tax). Rounded to whole units. Used for the NET column in the
 * pricing grid.
 */
export function getNetPerPerson(inputs: QuoteFormInputs, pax: number): number {
    const { uzbekNet } = calculatePerPerson(inputs, pax);
    const partnerRaw = inputs.partnerQuotes.reduce(
        (sum, p) => sum + (p.prices[pax - 1] ?? 0),
        0,
    );
    return roundHalfUp(uzbekNet + partnerRaw);
}

/**
 * Returns true when every transport leg has $0 priced for the vehicle
 * tier matching the given pax count. Used by the form to warn before
 * exporting a PDF whose Transport rows will all be $0 — the engine reads
 * exactly one tier per pax and does not fall back, so an unfilled tier
 * silently zeroes the entire transport contribution at that pax. Empty
 * `legs` returns false: there's nothing to warn about when no legs exist
 * (callers that intentionally pass `[]` rely on this).
 */
export function hasAllZeroTierForPax(
    legs: QuoteFormTransportLeg[],
    paxCount: number,
): boolean {
    if (legs.length === 0) return false;
    if (paxCount < 1) return false;
    const tierKey = getVehicleKeyForPax(paxCount);
    return legs.every((l) => (l[tierKey] ?? 0) === 0);
}
