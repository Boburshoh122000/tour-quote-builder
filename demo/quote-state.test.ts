import { describe, it, expect } from 'vitest';
import { getClientPrices, getPriceRowsForState } from './pricing';
import {
    BLANK_QUOTE,
    MAX_ROWS,
    SAMPLE_QUOTE,
    decodeQuote,
    encodeQuote,
    parseQuote,
    type QuoteState,
} from './quote-state';

const withoutIds = (q: QuoteState) => JSON.parse(JSON.stringify(q, (k, v) => (k === 'id' ? undefined : v)));

describe('quote links', () => {
    it('round-trips a quote, including Cyrillic and Uzbek text', () => {
        const quote = {
            ...SAMPLE_QUOTE,
            client: 'Gulnora Oʻrinboyeva',
            tour: 'Самарканд и Бухара 🕌',
        };
        const decoded = decodeQuote(encodeQuote(quote));
        expect(decoded && withoutIds(decoded)).toEqual(withoutIds(quote));
    });

    it('is safe to put in a URL', () => {
        expect(encodeQuote({ ...SAMPLE_QUOTE, tour: '???>>>~~~ÿÿÿ' })).toMatch(/^[A-Za-z0-9_-]+$/);
    });

    it.each(['', 'not-base64!', 'e30', encodeQuote(SAMPLE_QUOTE).slice(0, 40)])(
        'returns null for a broken link (%j)',
        (link) => {
            expect(decodeQuote(link)).toBeNull();
        },
    );

    it('refuses values the engine would reject', () => {
        const bad = (over: object) => parseQuote({ ...SAMPLE_QUOTE, ...over });
        expect(bad({ marginPercent: 100 })).toBeNull();
        expect(bad({ marginPercent: -5 })).toBeNull();
        expect(bad({ guideDays: 400 })).toBeNull();
        expect(bad({ pax: 26 })).toBeNull();
        expect(bad({ currency: '<b>' })).toBeNull();
        expect(bad({ hotels: [{ ...SAMPLE_QUOTE.hotels[0], pricePerRoom: -1 }] })).toBeNull();
    });

    it('accepts exactly as many rows as the form lets you add', () => {
        const entrances = (n: number) =>
            Array.from({ length: n }, () => ({ name: 'Site', pricePerPerson: 1 }));
        expect(parseQuote({ ...SAMPLE_QUOTE, entrances: entrances(MAX_ROWS) })).not.toBeNull();
        expect(parseQuote({ ...SAMPLE_QUOTE, entrances: entrances(MAX_ROWS + 1) })).toBeNull();
    });

    it('gives every row its own id, whatever the link says', () => {
        const row = { ...SAMPLE_QUOTE.hotels[0], id: 1 };
        const quote = parseQuote({ ...SAMPLE_QUOTE, hotels: [row, row, row] })!;
        const ids = [...quote.hotels, ...quote.transportLegs].map((r) => r.id);
        expect(new Set(ids).size).toBe(ids.length);
    });
});

describe('pricing a quote state', () => {
    it('prices the sample and matches the exact engine', () => {
        const { rows, check } = getPriceRowsForState(SAMPLE_QUOTE);
        expect(rows).toHaveLength(25);
        expect(rows[7]).toMatchObject({ pax: 8, vehicle: 'Sprinter', net: 443, final: 554, total: 4432 });
        expect(rows[5]).toMatchObject({ pax: 6, increase: 20 });
        expect(rows[4].increase).toBe(0);
        expect(check).toBe('match');
    });

    it('prices a blank quote at zero without warnings', () => {
        const { rows, gaps, check } = getPriceRowsForState(BLANK_QUOTE);
        expect(rows.every((r) => r.final === 0)).toBe(true);
        expect(gaps).toEqual([]);
        expect(check).toBe('match');
    });

    it('marks every group size when a hotel or the guide has no price', () => {
        const [first, ...others] = SAMPLE_QUOTE.hotels;
        const { rows, gaps } = getPriceRowsForState({
            ...SAMPLE_QUOTE,
            hotels: [{ ...first, pricePerRoom: 0 }, ...others],
            guideDailyRate: 0,
        });
        expect(gaps.map((g) => g.message)).toEqual([
            '“Tashkent” has no room price, so it adds nothing to the quote.',
            'The guide has 8 days but no price, so the guide adds nothing to the quote.',
        ]);
        expect(rows.every((r) => r.incomplete)).toBe(true);
    });

    it('says which leg is missing which price, and for which group sizes', () => {
        const [route, ...others] = SAMPLE_QUOTE.transportLegs;
        const { rows, gaps } = getPriceRowsForState({
            ...SAMPLE_QUOTE,
            transportLegs: [{ ...route, minibus: 0 }, ...others],
        });
        expect(gaps).toEqual([
            {
                message: '“Main route” has no Sprinter price, so groups of 6–10 are quoted without it.',
                minPax: 6,
                maxPax: 10,
            },
        ]);
        expect(rows.filter((r) => r.incomplete).map((r) => r.pax)).toEqual([6, 7, 8, 9, 10]);
        // The step from 10 to 11 is measured from a wrong price, so it is not reported.
        expect(rows.filter((r) => r.increase > 0).map((r) => r.pax)).toEqual([14]);
    });
});

describe('what the client pays', () => {
    it('matches the internal price for a group', () => {
        const { prices, supplement } = getClientPrices(SAMPLE_QUOTE);
        expect(prices[7]).toBe(554);
        expect(supplement).toBe(190);
    });

    it('adds the single room to the price of a solo traveller', () => {
        expect(getClientPrices(SAMPLE_QUOTE).prices[0]).toBe(1490 + 190);
    });

    it('taxes the single supplement like the rest of the price', () => {
        const { prices, supplement } = getClientPrices({ ...SAMPLE_QUOTE, taxPercent: 12 });
        expect(supplement).toBe(213); // 190 x 1.12 = 212.8
        const { rows } = getPriceRowsForState({ ...SAMPLE_QUOTE, taxPercent: 12 });
        expect(prices[0]).toBe(rows[0].final + 213);
    });
});
