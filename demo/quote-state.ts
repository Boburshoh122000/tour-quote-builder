/**
 * The quote being edited: its shape, starting values, and how it is saved in
 * the browser or packed into a link. Everything read back in is validated, so a
 * damaged or hand-edited link can never put a bad number into the pricing math.
 */

import { z } from 'zod';
import type { QuoteFormInputs } from '../src/form-math';
import { MAX_PAX } from '../src/vehicle-tier';

export const CURRENCIES = ['USD', 'EUR', 'GBP', 'UZS', 'KZT', 'RUB'] as const;

export const MAX_DAYS = 365;
export const MAX_PRICE = 1e10;
export const MAX_MARGIN = 99.99;
/** Rows per list. The form stops here too, so a saved draft always loads again. */
export const MAX_ROWS = 100;

const text = z.string().max(200);
const price = z.number().min(0).max(MAX_PRICE);
const days = z.number().int().min(0).max(MAX_DAYS);
const id = z.number().optional();
const rows = <T extends z.ZodType>(row: T) => z.array(row).max(MAX_ROWS);

const quoteSchema = z.object({
    company: text,
    tour: text,
    client: text,
    validUntil: z.union([z.literal(''), z.iso.date()]),
    currency: z.enum(CURRENCIES),
    pax: z.number().int().min(1).max(MAX_PAX),
    marginPercent: z.number().min(0).max(MAX_MARGIN),
    taxPercent: z.number().min(0).max(100),
    guideDays: days,
    guideDailyRate: price,
    hotels: rows(
        z.object({ id, name: text, nights: days, pricePerRoom: price, singleSupplement: price }),
    ),
    transportLegs: rows(
        z.object({
            id,
            name: text,
            type: z.enum(['DAILY', 'TRANSFER']),
            days,
            sedan: price,
            minivan: price,
            minibus: price,
            bus: price,
            coach_33: price,
        }),
    ),
    entrances: rows(z.object({ id, name: text, pricePerPerson: price })),
    additionalItems: rows(z.object({ id, name: text, amount: price, perPax: z.boolean() })),
});

type Parsed = z.infer<typeof quoteSchema>;
type WithIds<T> = { [K in keyof T]: T[K] extends (infer R)[] ? (R & { id: number })[] : T[K] };

export type QuoteState = WithIds<Parsed>;
export type ListKey = 'hotels' | 'transportLegs' | 'entrances' | 'additionalItems';
export type Row<K extends ListKey> = QuoteState[K][number];

let lastId = 0;
export const newId = () => ++lastId;

const withFreshIds = <T extends object>(list: T[]) => list.map((row) => ({ ...row, id: newId() }));

/** Validate anything that claims to be a quote. Null when it is not one. */
export function parseQuote(data: unknown): QuoteState | null {
    const parsed = quoteSchema.safeParse(data);
    if (!parsed.success) return null;
    return {
        ...parsed.data,
        hotels: withFreshIds(parsed.data.hotels),
        transportLegs: withFreshIds(parsed.data.transportLegs),
        entrances: withFreshIds(parsed.data.entrances),
        additionalItems: withFreshIds(parsed.data.additionalItems),
    };
}

export const BLANK_QUOTE: QuoteState = {
    company: '',
    tour: '',
    client: '',
    validUntil: '',
    currency: 'USD',
    pax: 2,
    marginPercent: 20,
    taxPercent: 0,
    guideDays: 0,
    guideDailyRate: 0,
    hotels: [],
    transportLegs: [],
    entrances: [],
    additionalItems: [],
};

/** A realistic 8-day itinerary, so the first screen shows a real price curve. */
export const SAMPLE_QUOTE: QuoteState = {
    ...BLANK_QUOTE,
    tour: 'Classic Uzbekistan, 8 days',
    pax: 8,
    guideDays: 8,
    guideDailyRate: 50,
    hotels: withFreshIds([
        { name: 'Tashkent', nights: 2, pricePerRoom: 55, singleSupplement: 25 },
        { name: 'Samarkand', nights: 3, pricePerRoom: 70, singleSupplement: 30 },
        { name: 'Bukhara', nights: 2, pricePerRoom: 60, singleSupplement: 25 },
    ]),
    transportLegs: withFreshIds([
        {
            name: 'Main route',
            type: 'DAILY' as const,
            days: 8,
            sedan: 60,
            minivan: 90,
            minibus: 130,
            bus: 170,
            coach_33: 260,
        },
        {
            name: 'Airport transfers',
            type: 'TRANSFER' as const,
            days: 0,
            sedan: 20,
            minivan: 35,
            minibus: 50,
            bus: 70,
            coach_33: 110,
        },
    ]),
    entrances: withFreshIds([
        { name: 'Registan ensemble', pricePerPerson: 10 },
        { name: 'Gur-e-Amir', pricePerPerson: 5 },
        { name: 'Ark of Bukhara', pricePerPerson: 7 },
    ]),
    additionalItems: withFreshIds([
        { name: 'Water and snacks', amount: 10, perPax: true },
        { name: 'Registration fees', amount: 40, perPax: false },
    ]),
};

export function toFormInputs(quote: QuoteState): QuoteFormInputs {
    return { ...quote, hotelCategory: 'STANDARD', partnerQuotes: [] };
}

// ─── Links and browser storage ────────────────────────────────────────

/** Pack a quote into URL-safe base64. */
export function encodeQuote(quote: QuoteState): string {
    const bytes = new TextEncoder().encode(
        JSON.stringify(quote, (key, value) => (key === 'id' ? undefined : value)),
    );
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/** Unpack a link. Null when it is broken, cut short, or not a quote. */
export function decodeQuote(encoded: string): QuoteState | null {
    try {
        const binary = atob(encoded.replaceAll('-', '+').replaceAll('_', '/'));
        const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
        return parseQuote(JSON.parse(new TextDecoder().decode(bytes)));
    } catch {
        return null;
    }
}

const STORAGE_KEY = 'tour-quote-builder:draft';

export function loadDraft(): QuoteState | null {
    try {
        return parseQuote(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'));
    } catch {
        return null;
    }
}

/** False when the browser refuses (private mode, storage full). */
export function saveDraft(quote: QuoteState): boolean {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(quote));
        return true;
    } catch {
        return false;
    }
}
