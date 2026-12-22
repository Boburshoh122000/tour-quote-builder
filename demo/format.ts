import type { CURRENCIES } from './quote-state';

type Currency = (typeof CURRENCIES)[number];

/** Currencies whose cents are worth showing in a cost breakdown. */
const HAS_CENTS = new Set<Currency>(['USD', 'EUR', 'GBP']);

export function moneyFormatters(currency: Currency) {
    const make = (digits: number) => {
        const format = new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency,
            minimumFractionDigits: digits,
            maximumFractionDigits: digits,
        });
        return (amount: number) => format.format(amount);
    };
    const whole = make(0);
    // "UZS 46,043,804" in every cell of a price list is noise. Codes go in the
    // heading instead; one-character symbols stay with the number.
    const usesCode = whole(0).startsWith(currency);
    const plain = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
    return {
        whole,
        exact: make(HAS_CENTS.has(currency) ? 2 : 0),
        cell: usesCode ? (amount: number) => plain.format(amount) : whole,
        cellUnit: usesCode ? currency : null,
    };
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
