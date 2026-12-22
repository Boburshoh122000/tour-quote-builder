import { describe, it, expect } from 'vitest';
import { quoteToCsv } from './csv';
import { SAMPLE_QUOTE } from './quote-state';

const lines = (csv: string) => csv.replace(/^\ufeff/, '').trimEnd().split('\r\n');

describe('quoteToCsv', () => {
    it('writes one row per group size with plain numbers', () => {
        const out = lines(quoteToCsv(SAMPLE_QUOTE));
        const header = out.findIndex((l) => l.startsWith('Group size'));
        expect(out[header]).toBe('Group size,Vehicle,Net per person,Price per person,Group total,Note');
        expect(out[header + 8]).toBe('8,Sprinter,443,554,4432,');
        expect(out.slice(header + 1)).toHaveLength(25);
    });

    it('marks prices that are missing a cost', () => {
        const [route, ...others] = SAMPLE_QUOTE.transportLegs;
        const out = lines(
            quoteToCsv({ ...SAMPLE_QUOTE, transportLegs: [{ ...route, minibus: 0 }, ...others] }),
        );
        expect(out.filter((l) => l.endsWith(',cost missing'))).toHaveLength(5);
    });

    it('starts with a byte-order mark so Excel reads Cyrillic', () => {
        expect(quoteToCsv(SAMPLE_QUOTE).startsWith('\ufeff')).toBe(true);
    });

    it('quotes separators and defuses spreadsheet formulas in typed text', () => {
        const csv = quoteToCsv({
            ...SAMPLE_QUOTE,
            tour: '=HYPERLINK("http://evil.example","x")',
            client: 'Smith, "Bob"',
        });
        expect(csv).toContain(`Tour,"'=HYPERLINK(""http://evil.example"",""x"")"`);
        expect(csv).toContain('Client,"Smith, ""Bob"""');
    });

    it('leaves nothing for a semicolon or line break to split into a formula', () => {
        // Excel in Russian or German splits on ";", and a link can carry any text.
        const csv = quoteToCsv({ ...SAMPLE_QUOTE, tour: 'x;=1+1', client: 'y\r\n=2+2\t=3+3' });
        const cells = csv.split(/[;\t\r\n]/);
        expect(cells.filter((c) => c.startsWith('='))).toEqual([]);
    });
});
