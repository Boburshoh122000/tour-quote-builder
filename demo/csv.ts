import { getPriceRowsForState } from './pricing';
import type { QuoteState } from './quote-state';

/**
 * Quote for spreadsheets, and stop typed text from running as a formula. A
 * quote can arrive from someone else's link, so its text is not trusted.
 */
function cell(value: string | number): string {
    if (typeof value === 'number') return String(value);
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** The internal price list, one row per group size. Includes net cost. */
export function quoteToCsv(quote: QuoteState): string {
    const { rows } = getPriceRowsForState(quote);
    const table: (string | number)[][] = [
        ['Tour', quote.tour],
        ['Client', quote.client],
        ['Currency', quote.currency],
        ['Margin %', quote.marginPercent],
        ['Tax %', quote.taxPercent],
        [],
        ['Group size', 'Vehicle', 'Net per person', 'Price per person', 'Group total'],
        ...rows.map((r) => [r.pax, r.vehicle, r.net, r.final, r.total]),
    ];
    // The byte-order mark makes Excel read the file as UTF-8.
    return '\ufeff' + table.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
