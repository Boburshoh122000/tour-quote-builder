/**
 * Vehicle tier shared primitives.
 *
 * Single source of truth for:
 *   - the pax → storage-key mapping (`getVehicleKeyForPax`)
 *   - the display label and pax bounds per tier (`VEHICLES`)
 *   - the pax-range buckets used by the calculator's range selector
 *     (`PAX_RANGES`)
 *
 * Imported by both `engine.ts` (server-side Decimal math) and the
 * client-side quote form UI, so the pax→tier mapping can never drift
 * between the two.
 *
 * Storage keys (`VehicleKey`) are stable — never rename them. Display
 * labels in `VEHICLES` can change freely; nothing reads them at the data
 * layer.
 *
 * Cap history: the calculator topped out at 35 pax (`coach_55`) until
 * 2026-05; pax 26-35 was retired and the ladder now ends at 25
 * (`coach_33`). The `coach_55` storage field is preserved as a passive
 * legacy column on persisted leg JSON so old quotes hydrate without
 * error — see TransportLeg / QuoteFormTransportLeg / QuoteEngineInputs.
 */

export type VehicleKey =
    | 'sedan'
    | 'minivan'
    | 'minibus'
    | 'bus'
    | 'coach_33';

/** Top of the calculator's supported pax range. */
export const MAX_PAX = 25;

/**
 * Display tier catalogue. `key` is the persisted storage field, `label`
 * is what the UI renders. Renaming `label` is safe; renaming `key` is a
 * data migration.
 *
 * ⚠️ KEY↔LABEL MISMATCH (intentional, do not "fix" by renaming the key):
 * two storage keys read differently from their display labels because the
 * business renamed the vehicles after the keys were already persisted ——
 *
 *   storage key 'minibus'  →  label "Sprinter"  (6–10 pax)
 *   storage key 'bus'      →  label "Minibus"   (11–13 pax)
 *
 * Operators only ever see the labels (always rendered via
 * `getVehicleLabelForKey` / this catalogue), so the mismatch is invisible
 * in the product — it is only confusing when reading raw quote JSON. The
 * keys are STABLE STORAGE IDENTIFIERS embedded in every saved quote's
 * persisted `transportLegs[]` JSON; renaming them would rewrite the
 * meaning of persisted financial snapshots (and `minibus`→`sprinter`,
 * `bus`→`minibus` even collides on the `minibus` token), so it must never
 * be done as a casual rename. Always go label-first in code: derive the
 * human name from the key via `getVehicleLabelForKey`, never hard-code it.
 */
export const VEHICLES: {
    key: VehicleKey;
    label: string;
    minPax: number;
    maxPax: number;
}[] = [
    { key: 'sedan', label: 'Sedan', minPax: 1, maxPax: 2 },
    { key: 'minivan', label: 'Minivan', minPax: 3, maxPax: 5 },
    { key: 'minibus', label: 'Sprinter', minPax: 6, maxPax: 10 },
    { key: 'bus', label: 'Minibus', minPax: 11, maxPax: 13 },
    { key: 'coach_33', label: 'Coach 33', minPax: 14, maxPax: 25 },
];

/**
 * Pax-range buckets for the calculator's range selector and PDF export.
 *
 * Ranges intentionally overlap on the boundary column (pax 13). The
 * selector / PDF show pax 13 in BOTH the `1-13` and `13-25` buckets so a
 * reader comparing two slices can pin the value at the boundary; per-pax
 * math is independent of which range is visible, so column 13 is
 * byte-identical in either bucket.
 *
 * Edit this array to change the available presets — both surfaces
 * (the form's range selector and the PDF export filter) consume it
 * unchanged.
 */
export type PaxRange = '1-13' | '13-25';
export const PAX_RANGES: {
    id: PaxRange;
    label: string;
    start: number;
    end: number;
}[] = [
    { id: '1-13', label: '1-13', start: 1, end: 13 },
    { id: '13-25', label: '13-25', start: 13, end: 25 },
];

/**
 * Bounds for a stored range id. Unknown / legacy ids (e.g. "26-35" from
 * a pre-cap session) fall back to the `1-13` default rather than throwing
 * — stored component state isn't persisted today, but defensive handling
 * keeps the function total against any future caller passing unchecked
 * input.
 */
export function getPaxRangeBounds(range: string): { start: number; end: number } {
    const r = PAX_RANGES.find((x) => x.id === range);
    return r ? { start: r.start, end: r.end } : { start: 1, end: 13 };
}

/**
 * Tiers whose pax band intersects `[start, end]`. Used by the calculator's
 * transport input table to hide tier columns nobody in the active pax
 * range would ride. Hidden tiers' prices remain in state untouched —
 * switching back to a wider range surfaces them again, so this is a
 * display-only filter, never a data drop.
 *
 * Intersection rule: tier `v` is active iff `v.maxPax >= start AND
 * v.minPax <= end`. Returns tiers in their original VEHICLES order
 * (sedan → coach_33) so the rendered column order stays stable.
 *
 * Clamp: if the range is entirely above the calculator's cap
 * (e.g. legacy "26-35" coming through after the cap drop to 25), the
 * intersection is empty but we fall back to the top tier (`coach_33`)
 * so the caller never gets a zero-tier vehicle path that would silently
 * route to $0 transport.
 */
export function getActiveVehicleKeysForRange(
    start: number,
    end: number,
): VehicleKey[] {
    const intersecting = VEHICLES.filter(
        (v) => v.maxPax >= start && v.minPax <= end,
    ).map((v) => v.key);
    if (intersecting.length > 0) return intersecting;
    const topTier = VEHICLES.at(-1);
    return topTier ? [topTier.key] : [];
}

/**
 * Maps a pax count to the storage key for its transport tier.
 *
 *   pax ≤ 2   → sedan       (display: Sedan)
 *   pax ≤ 5   → minivan     (display: Minivan)
 *   pax ≤ 10  → minibus     (display: Sprinter)  — label diverges from key
 *   pax ≤ 13  → bus         (display: Minibus)   — label diverges from key
 *   else      → coach_33    (display: Coach 33, top of supported range)
 *
 * Returns coach_33 for any pax above 25 (treated as the open-top bucket).
 * The calculator caps input at MAX_PAX so this only fires for legacy
 * quotes hydrated with a pre-cap stored pax count or direct API callers.
 */
export function getVehicleKeyForPax(pax: number): VehicleKey {
    if (pax <= 2) return 'sedan';
    if (pax <= 5) return 'minivan';
    if (pax <= 10) return 'minibus';
    if (pax <= 13) return 'bus';
    return 'coach_33';
}

/**
 * UI display label for a storage key. Used by the quote PDF and any other
 * surface that needs to show the human tier name without re-finding the
 * VEHICLES row inline. Falls back to the storage key for unknown values
 * (shouldn't happen with type-safe input, but keeps the function total).
 *
 *   getVehicleLabelForKey('minibus') → 'Sprinter'
 *   getVehicleLabelForKey('bus')     → 'Minibus'
 */
export function getVehicleLabelForKey(key: VehicleKey): string {
    return VEHICLES.find((v) => v.key === key)?.label ?? key;
}
