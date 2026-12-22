/**
 * tour-quote-builder — per-person group pricing for tour operators.
 *
 * Two mirrored implementations of the same math:
 *
 *   - `engine.ts` (Decimal, authoritative): validate untrusted input with
 *     `QuoteEngineInputsSchema`, recompute with `recomputeQuoteResults`,
 *     persist THAT. Never persist client-computed numbers.
 *   - `form-math.ts` (JS `number`, fast): live recompute on every keystroke
 *     in a browser form. Guaranteed to agree with the engine at the rounded
 *     integer boundary (see the parity sweep in `form-math.test.ts`).
 *
 * Plus `manual-quote.ts` for the "type the price you actually quoted" path,
 * and the shared vehicle-tier / margin / currency primitives.
 */

export {
    QuoteEngineInputsSchema,
    OddPaxRoomingPolicyEnum,
    recomputeQuoteResults,
    type QuoteEngineInputs,
    type QuoteEngineResult,
    type OddPaxRoomingPolicy,
} from './engine.js';

export {
    calculatePerPerson,
    calculateFinal,
    getNetPerPerson,
    hasAllZeroTierForPax,
    type HotelCategory,
    type QuoteFormHotel,
    type QuoteFormTransportLeg,
    type QuoteFormEntrance,
    type QuoteFormAdditional,
    type QuoteFormPartnerQuote,
    type QuoteFormInputs,
} from './form-math.js';

export {
    findPricingGaps,
    getCostBreakdown,
    findPriceRises,
    type PricingGap,
    type CostBreakdown,
} from './quote-insights.js';

export {
    ManualQuoteInputsSchema,
    ManualQuoteLineSchema,
    ManualQuoteLineBasisEnum,
    computeManualQuoteTotals,
    MANUAL_MAX_PAX,
    type ManualQuoteInputs,
    type ManualQuoteLine,
    type ManualQuoteLineBasis,
    type ManualQuoteRow,
} from './manual-quote.js';

export {
    VEHICLES,
    PAX_RANGES,
    MAX_PAX,
    getVehicleKeyForPax,
    getVehicleLabelForKey,
    getPaxRangeBounds,
    getActiveVehicleKeysForRange,
    type VehicleKey,
    type PaxRange,
} from './vehicle-tier.js';

export { applyMarginAndTax, applyMargin } from './margin.js';

export { currencyCode, normalizeCurrency } from './currency.js';
