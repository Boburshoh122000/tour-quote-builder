/**
 * The rounding contract shared by `form-math.ts` (JS `number`) and `engine.ts`
 * (Decimal). Both sides snap to the SAME number of decimals before the final
 * whole-unit HALF_UP round, which is what makes their outputs identical.
 *
 * Why snap at all: every cost term is divided by pax separately and then
 * summed, so a price that is mathematically exactly X.5 can arrive as
 * X.4999…9 and round down on one side only.
 *
 * Why the precision depends on magnitude: a double carries about 15–16
 * significant digits, not a fixed number of decimals. At $500 the spare
 * precision reaches far past 9 dp. At 25,000,000 UZS one floating-point step
 * is already ~4e-9, so a fixed 9-dp snap removes nothing and the form drifts
 * by 1 from the engine. Holding the snap to 14 significant digits keeps it
 * wider than the dust at every magnitude and far finer than any real price
 * step.
 */

/** Finest snap, used for any price below 100,000. */
const MAX_SNAP_DP = 9;
/** Below this, 14 significant digits is at least 9 decimals. */
const FULL_PRECISION_LIMIT = 1e5;

/** Decimals to snap a price of this size to: 9 below 100k, one fewer per digit above. */
export function snapDecimalPlaces(value: number): number {
    const magnitude = Math.abs(value);
    let dp = MAX_SNAP_DP;
    for (let limit = FULL_PRECISION_LIMIT; magnitude >= limit && dp > 0; limit *= 10) dp--;
    return dp;
}
