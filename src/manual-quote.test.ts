import { describe, it, expect } from 'vitest';
import {
    computeManualQuoteTotals,
    ManualQuoteInputsSchema,
    type ManualQuoteInputs,
} from './manual-quote.js';
import { MAX_PAX } from './vehicle-tier.js';

function inputs(overrides: Partial<ManualQuoteInputs> = {}): ManualQuoteInputs {
    return ManualQuoteInputsSchema.parse({
        base_per_person: 1000,
        currency: 'USD',
        ...overrides,
    });
}

describe('computeManualQuoteTotals', () => {
    it('flat per-person price is identical across all pax (no per-group lines)', () => {
        const rows = computeManualQuoteTotals(inputs({ base_per_person: 1200 }));
        expect(rows).toHaveLength(MAX_PAX);
        for (const r of rows) {
            expect(r.finalPerPerson).toBe(1200);
            // A manual quote has no separate cost basis → net === final.
            expect(r.netPerPerson).toBe(1200);
        }
    });

    it('per-person lines add a flat amount to every pax', () => {
        const rows = computeManualQuoteTotals(inputs({
            base_per_person: 1000,
            lines: [
                { kind: 'FLIGHT_TICKET', label: 'Flight', amount: 450, basis: 'PER_PERSON' },
                { kind: 'EXTRA_NIGHTS', label: '2 extra nights', amount: 120, basis: 'PER_PERSON' },
            ],
        }));
        for (const r of rows) {
            expect(r.finalPerPerson).toBe(1570); // 1000 + 450 + 120
        }
    });

    it('per-group lines are divided by pax (larger groups pay less per head)', () => {
        const rows = computeManualQuoteTotals(inputs({
            base_per_person: 1000,
            lines: [{ kind: 'SERVICE', label: 'Private van', amount: 800, basis: 'PER_GROUP' }],
        }));
        const at = (pax: number) => rows.find(r => r.pax === pax)!.finalPerPerson;
        expect(at(1)).toBe(1800); // 1000 + 800/1
        expect(at(2)).toBe(1400); // 1000 + 800/2
        expect(at(4)).toBe(1200); // 1000 + 800/4
    });

    it('single supplement is NOT folded into the per-person price', () => {
        const withSupp = computeManualQuoteTotals(inputs({ base_per_person: 1000, single_supplement: 300 }));
        const without = computeManualQuoteTotals(inputs({ base_per_person: 1000, single_supplement: null }));
        expect(withSupp.map(r => r.finalPerPerson)).toEqual(without.map(r => r.finalPerPerson));
    });

    it('rounds per-group division to 2dp (ROUND_HALF_UP)', () => {
        const rows = computeManualQuoteTotals(inputs({
            base_per_person: 0,
            lines: [{ kind: 'SERVICE', label: 'x', amount: 100, basis: 'PER_GROUP' }],
        }));
        // 100 / 3 = 33.333… → 33.33
        expect(rows.find(r => r.pax === 3)!.finalPerPerson).toBe(33.33);
    });

    it('covers pax beyond MAX_PAX (a manual quote is engine-independent) and caps a pathological range', () => {
        // A large-group tour (pax > MAX_PAX) still gets a row at its own pax — a
        // manual quote is a flat typed price, not bound by the calculator's
        // vehicle-tier MAX_PAX — so consumers can read a row at the group's own pax.
        const rows = computeManualQuoteTotals(inputs(), 40);
        expect(rows).toHaveLength(40);
        expect(rows[rows.length - 1].pax).toBe(40);
        // A pathological range is still capped so the persisted grid stays bounded.
        const capped = computeManualQuoteTotals(inputs(), 9999);
        expect(capped.length).toBeGreaterThan(MAX_PAX);
        expect(capped.length).toBeLessThanOrEqual(300);
    });

    it('rejects a non-ISO / non-3-letter currency and upper-cases a valid one', () => {
        expect(ManualQuoteInputsSchema.safeParse({ base_per_person: 100, currency: 'US' }).success).toBe(false);
        expect(ManualQuoteInputsSchema.safeParse({ base_per_person: 100, currency: 'DOLLAR' }).success).toBe(false);
        const ok = ManualQuoteInputsSchema.parse({ base_per_person: 100, currency: 'usd' });
        expect(ok.currency).toBe('USD');
    });

    it('the schema rejects a negative base price and a blank line label', () => {
        expect(ManualQuoteInputsSchema.safeParse({ base_per_person: -1, currency: 'USD' }).success).toBe(false);
        expect(
            ManualQuoteInputsSchema.safeParse({
                base_per_person: 1000, currency: 'USD',
                lines: [{ label: '', amount: 10 }],
            }).success,
        ).toBe(false);
    });
});
