/**
 * Pure margin calculation utilities — safe to import from client components.
 *
 * These use margin-on-selling-price (industry standard):
 *   sellingPrice = netCost / (1 - margin/100)
 *
 * This means margin=20 → 20% of the selling price is profit.
 */

/**
 * Applies margin (on selling price) and tax to a net cost.
 *
 * Guards:
 *   - `marginPercent < 0` throws — a negative margin is mathematically a
 *     discount (selling below cost). The form's partner-quote margin and
 *     the Uzbek-margin inputs are operator-facing "margin" fields where a
 *     negative value is almost always a typo. Callers wanting discount
 *     semantics should explicitly clamp at the input boundary or use a
 *     dedicated discount helper (none exists yet — add one if needed).
 *   - `taxPercent < 0` throws — negative tax has no real-world meaning
 *     and previously silently zeroed (tax=-100) or reversed (tax<-100)
 *     the selling price.
 *   - `marginPercent >= 100` returns net cost unchanged (divisor would
 *     be zero or negative). The engine's Zod schema is tightened
 *     to `.lt(100)` so server-validated inputs cannot reach margin=100;
 *     this guard remains for client-side preview math where the form
 *     may receive an in-progress operator input before validation lands.
 */
export function applyMarginAndTax(
    netCost: number,
    marginPercent: number,
    taxPercent: number = 0,
): number {
    if (marginPercent < 0) {
        throw new Error('Margin cannot be negative');
    }
    if (taxPercent < 0) {
        throw new Error('Tax cannot be negative');
    }
    const withMargin = marginPercent >= 100 ? netCost : netCost / (1 - marginPercent / 100);
    return withMargin * (1 + taxPercent / 100);
}

/**
 * Applies margin only (no tax). Margin on selling price.
 * Same `>= 100` guard rationale as applyMarginAndTax above.
 */
export function applyMargin(netCost: number, marginPercent: number): number {
    if (marginPercent >= 100) return netCost;
    return netCost / (1 - marginPercent / 100);
}
