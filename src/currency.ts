/**
 * Currency code primitives shared by the quote engines.
 */

import { z } from 'zod';

/** Strict 3-letter ISO currency code — trims and upper-cases on parse. */
export const currencyCode = z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, 'Currency must be a 3-letter ISO code')
    .toUpperCase();

/**
 * Normalize a currency code that did NOT pass through `currencyCode` — i.e. a
 * value read back from storage that may be a legacy row (lower-case or
 * whitespace-padded). Produces the same canonical form `currencyCode` does
 * (trim + upper-case) so same-currency comparisons and FX lookups don't
 * spuriously diverge. Null / undefined collapses to `''` so callers can
 * compare without an extra guard.
 */
export function normalizeCurrency(raw: string | null | undefined): string {
    return (raw ?? '').trim().toUpperCase();
}
