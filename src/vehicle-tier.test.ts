import { describe, it, expect } from 'vitest';
import {
    getVehicleKeyForPax,
    getVehicleLabelForKey,
    getPaxRangeBounds,
    getActiveVehicleKeysForRange,
    PAX_RANGES,
    MAX_PAX,
    type VehicleKey,
} from './vehicle-tier.js';
import {
    calculatePerPerson,
    calculateFinal,
    getNetPerPerson,
    type QuoteFormInputs,
} from './form-math.js';

describe('getVehicleKeyForPax', () => {
    // Boundary table — every threshold checked at both edges of its range.
    // Post 2026-05 cap drop: coach_55 (pax 26-35) was retired; pax >= 14
    // now resolves to coach_33 and stays there for any pax above MAX_PAX.
    const cases: { pax: number; expected: VehicleKey }[] = [
        { pax: 1, expected: 'sedan' },
        { pax: 2, expected: 'sedan' },
        { pax: 3, expected: 'minivan' },
        { pax: 5, expected: 'minivan' },
        { pax: 6, expected: 'minibus' },
        { pax: 10, expected: 'minibus' },
        { pax: 11, expected: 'bus' },
        { pax: 13, expected: 'bus' },
        { pax: 14, expected: 'coach_33' },
        { pax: 25, expected: 'coach_33' },
    ];

    for (const c of cases) {
        it(`pax ${c.pax} → ${c.expected}`, () => {
            expect(getVehicleKeyForPax(c.pax)).toBe(c.expected);
        });
    }

    it('pax above MAX_PAX clamps to the top tier (coach_33), never $0', () => {
        // Defensive — the form clamps input to MAX_PAX = 25, but a direct
        // API caller or a hydrated legacy quote with a stored pax count > 25 might
        // arrive here. Returning coach_33 keeps the function total and
        // prevents the silent-$0-transport failure that an empty fallback
        // would cause.
        expect(getVehicleKeyForPax(26)).toBe('coach_33');
        expect(getVehicleKeyForPax(35)).toBe('coach_33');
        expect(getVehicleKeyForPax(100)).toBe('coach_33');
    });
});

describe('getVehicleLabelForKey', () => {
    // The two label-vs-key divergences are the historical footgun: a
    // reader looking at JSON sees `minibus` and `bus` but the UI says
    // "Sprinter" and "Minibus". Pinning the mapping here so a future
    // rename of the VEHICLES catalogue can't silently regress display.
    const cases: { key: VehicleKey; expected: string }[] = [
        { key: 'sedan', expected: 'Sedan' },
        { key: 'minivan', expected: 'Minivan' },
        { key: 'minibus', expected: 'Sprinter' }, // diverges from key
        { key: 'bus', expected: 'Minibus' }, // diverges from key
        { key: 'coach_33', expected: 'Coach 33' },
    ];

    for (const c of cases) {
        it(`key ${c.key} → label "${c.expected}"`, () => {
            expect(getVehicleLabelForKey(c.key)).toBe(c.expected);
        });
    }

    it('composes with getVehicleKeyForPax — pax 13 → "Minibus"', () => {
        // pax 13 is the form's default. Common reader question is "what
        // tier does the PDF use at the default pax?" — pin it.
        expect(getVehicleLabelForKey(getVehicleKeyForPax(13))).toBe('Minibus');
    });

    it('composes with getVehicleKeyForPax — pax 4 → "Minivan"', () => {
        expect(getVehicleLabelForKey(getVehicleKeyForPax(4))).toBe('Minivan');
    });

    it('composes with getVehicleKeyForPax — pax 25 → "Coach 33" (top of supported range)', () => {
        expect(getVehicleLabelForKey(getVehicleKeyForPax(25))).toBe('Coach 33');
    });
});

describe('PAX_RANGES — selector buckets and PDF-export slicing', () => {
    it('exposes buckets ending at MAX_PAX', () => {
        // Pins the editable preset shape — the form selector and the PDF
        // export filter both iterate PAX_RANGES directly. Adding a third
        // bucket is a one-line change and should not break this test.
        expect(PAX_RANGES.length).toBeGreaterThanOrEqual(1);
        expect(PAX_RANGES[0].start).toBe(1);
        expect(PAX_RANGES[PAX_RANGES.length - 1].end).toBe(MAX_PAX);
    });

    it('1-13 and 13-25 overlap on the boundary column (pax 13)', () => {
        // Intentional overlap — the spec wants pax 13 visible in both
        // buckets so a reader comparing slices can pin the value at the
        // boundary.
        const first = getPaxRangeBounds('1-13');
        const second = getPaxRangeBounds('13-25');
        expect(first.end).toBe(13);
        expect(second.start).toBe(13);
    });

    it('getPaxRangeBounds tolerates an unknown / legacy range id (e.g. "26-35")', () => {
        // Defensive: stored component state isn't persisted today, but a
        // future caller passing a string from old session storage should
        // fall back to a usable bucket, never throw or return junk.
        const legacy = getPaxRangeBounds('26-35' as unknown as Parameters<typeof getPaxRangeBounds>[0]);
        expect(legacy.start).toBe(1);
        expect(legacy.end).toBe(13);
    });

    // Realistic inputs lifted from a typical 3-city / 3-night Uzbekistan
    // quote — non-zero hotels, transport, guide, and entrances so the per-
    // pax matrix produces distinct values across columns. The exact numbers
    // don't matter; what matters is that filtering the grid cannot alter
    // any column value.
    const inputs: QuoteFormInputs = {
        // Flat hotel prices post 2026-05 simplification. The
        // hotelCategory below is now only a PDF heading label, not a
        // pricing dimension.
        hotels: [
            {
                nights: 2,
                pricePerRoom: 120,
                singleSupplement: 40,
            },
            {
                nights: 1,
                pricePerRoom: 95,
                singleSupplement: 35,
            },
        ],
        hotelCategory: 'STANDARD',
        transportLegs: [
            {
                type: 'DAILY',
                days: 3,
                sedan: 80,
                minivan: 110,
                minibus: 160,
                bus: 200,
                coach_33: 380,
            },
        ],
        guideDays: 3,
        guideDailyRate: 50,
        entrances: [{ pricePerPerson: 15 }, { pricePerPerson: 10 }],
        additionalItems: [],
        partnerQuotes: [],
        marginPercent: 15,
        taxPercent: 12,
    };

    // Mirrors the quote form UI's pricing grid — the same shape
    // the PDF filter consumes. Iterates 1..MAX_PAX (now 25 post cap drop).
    const fullGrid = Array.from({ length: MAX_PAX }, (_, i) => {
        const pax = i + 1;
        return {
            pax,
            net: getNetPerPerson(inputs, pax),
            final: calculateFinal(inputs, pax),
            uzbekNet: calculatePerPerson(inputs, pax).uzbekNet,
        };
    });

    const sliceByRange = (rangeId: '1-13' | '13-25') => {
        const bounds = getPaxRangeBounds(rangeId);
        return fullGrid.filter((g) => g.pax >= bounds.start && g.pax <= bounds.end);
    };

    it('filtering to {min:1, max:13} returns exactly columns 1..13', () => {
        const slice = sliceByRange('1-13');
        expect(slice.map((g) => g.pax)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
        expect(slice.length).toBe(13);
    });

    it('each filtered column value equals the value from the full unfiltered grid', () => {
        // Proves slicing changed no numbers — the DOD invariant.
        for (const rangeId of ['1-13', '13-25'] as const) {
            const slice = sliceByRange(rangeId);
            for (const sliced of slice) {
                const full = fullGrid.find((g) => g.pax === sliced.pax);
                expect(full).toBeDefined();
                expect(sliced.net).toBe(full!.net);
                expect(sliced.final).toBe(full!.final);
                expect(sliced.uzbekNet).toBe(full!.uzbekNet);
            }
        }
    });

    it('getActiveVehicleKeysForRange filters tiers to the active pax range', () => {
        // 1-13 → sedan + minivan + minibus + bus. No Coach 33 (minPax=14).
        expect(getActiveVehicleKeysForRange(1, 13)).toEqual([
            'sedan',
            'minivan',
            'minibus',
            'bus',
        ]);
        // 13-25 → `bus` (covers pax 11-13, intersects 13) plus
        // `coach_33` (covers 14-25).
        expect(getActiveVehicleKeysForRange(13, 25)).toEqual(['bus', 'coach_33']);
        // Defensive: full sweep returns all 5 remaining tiers in
        // declaration order (coach_55 was dropped in the 2026-05 cap).
        expect(getActiveVehicleKeysForRange(1, MAX_PAX)).toEqual([
            'sedan',
            'minivan',
            'minibus',
            'bus',
            'coach_33',
        ]);
    });

    it('getActiveVehicleKeysForRange clamps to top tier when the range is entirely above MAX_PAX', () => {
        // Legacy "26-35" range value (no longer a valid PaxRange) maps
        // to no intersecting tier under the new ladder. Returning an
        // empty array would silently route to a $0/no-vehicle code path
        // in the form's transport input render; clamping to the top
        // tier keeps the UI populated and prevents the foot-gun.
        expect(getActiveVehicleKeysForRange(26, 35)).toEqual(['coach_33']);
        expect(getActiveVehicleKeysForRange(50, 100)).toEqual(['coach_33']);
    });

    it('boundary column (pax 13) is byte-identical across 1-13 and 13-25 slices', () => {
        // Specific DOD assertion — the user must trust that picking a
        // different preset never changes the boundary value.
        const first = sliceByRange('1-13');
        const second = sliceByRange('13-25');
        const inFirst = first.find((g) => g.pax === 13);
        const inSecond = second.find((g) => g.pax === 13);
        expect(inFirst).toBeDefined();
        expect(inSecond).toBeDefined();
        expect(inFirst!.net).toBe(inSecond!.net);
        expect(inFirst!.final).toBe(inSecond!.final);
        expect(inFirst!.uzbekNet).toBe(inSecond!.uzbekNet);
    });
});
