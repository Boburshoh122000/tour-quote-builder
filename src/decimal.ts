/**
 * Private Decimal constructor for the pricing math.
 *
 * `Decimal.set()` mutates one constructor shared by every module in the
 * process. If a host app lowers the precision for its own purposes, prices
 * computed here would change with it. A clone with `defaults: true` starts from
 * decimal.js's stock settings (20 significant digits, HALF_UP) and ignores
 * whatever the host has set.
 */

import DecimalJs from 'decimal.js';

export const Decimal = DecimalJs.clone({ defaults: true });
export type Decimal = DecimalJs;
