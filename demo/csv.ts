import { getPriceRowsForState } from './pricing';
import type { QuoteState } from './quote-state';

/**
 * Quote for spreadsheets, and stop typed text from running as a formula. A
 * quote can arrive from someone else's link, so its text is not trusted.
 *
 * Semicolons, tabs and line breaks are replaced rather than quoted: Excel in
 * Russian or German splits on ";", and quotes in the middle of a line do not
 * stop it there.
 */
function cell(value: string | number): string {
    if (typeof value === 'number') return String(value);
    const flat = value.replaceAll(';', ',').replace(/\s+/g, ' ').trim();
    const safe = /^[=+\-@]/.test(flat) ? `'${flat}` : flat;
    return /[",]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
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
        ['Group size', 'Vehicle', 'Net per person', 'Price per person', 'Group total', 'Note'],
        ...rows.map((r) => [
            r.pax,
            r.vehicle,
            r.net,
            r.final,
            r.total,
            r.incomplete ? 'cost missing' : '',
        ]),
    ];
    // The byte-order mark makes Excel read the file as UTF-8.
    return '\ufeff' + table.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
