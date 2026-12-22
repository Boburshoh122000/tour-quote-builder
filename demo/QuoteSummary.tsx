import { getCostBreakdown } from '../src/quote-insights';
import { MAX_PAX } from '../src/vehicle-tier';
import { AmountInput } from './AmountInput';
import { moneyFormatters } from './format';
import { getSingleSupplement, type Gap, type PriceRow } from './pricing';
import { toFormInputs, type QuoteState } from './quote-state';

/** The quote for the chosen group: price, what you keep, and what it is made of. */
export function QuoteSummary({
    quote,
    rows,
    gaps,
    onPax,
}: {
    quote: QuoteState;
    rows: PriceRow[];
    gaps: Gap[];
    onPax: (pax: number) => void;
}) {
    const { whole, exact } = moneyFormatters(quote.currency);
    const { pax } = quote;
    const row = rows[pax - 1];
    const next = rows[pax];
    const cost = getCostBreakdown(toFormInputs(quote), pax);
    // From the rounded price people actually pay, so it matches the group total.
    const kept = row.total - (cost.net + cost.tax) * pax;
    const supplement = getSingleSupplement(quote);

    const lines: [string, number][] = [
        ['Hotels', cost.hotels],
        ['Transport', cost.transport],
        ['Guide', cost.guide],
        ['Entrance fees', cost.entrances],
        ['Extras', cost.additional],
    ];

    return (
        <section className="summary" id="summary" aria-label={`Quote for a group of ${pax}`}>
            <div className="headline">
                <div className="group-size">
                    <span>Group of</span>
                    <button
                        type="button"
                        aria-label="One person fewer"
                        disabled={pax <= 1}
                        onClick={() => onPax(pax - 1)}
                    >
                        −
                    </button>
                    <AmountInput
                        label="Group size"
                        whole
                        min={1}
                        max={MAX_PAX}
                        value={pax}
                        onChange={onPax}
                    />
                    <button
                        type="button"
                        aria-label="One person more"
                        disabled={pax >= MAX_PAX}
                        onClick={() => onPax(pax + 1)}
                    >
                        +
                    </button>
                    <span className="vehicle-name">{row.vehicle}</span>
                </div>
                <p className="price" aria-live="polite">
                    <strong className={whole(row.final).length > 9 ? 'long' : undefined}>
                        {whole(row.final)}
                    </strong>{' '}
                    per person
                </p>
                <dl className="totals">
                    <div>
                        <dt>Group total</dt>
                        <dd>{whole(row.total)}</dd>
                    </div>
                    <div>
                        <dt>You keep{cost.tax > 0 ? ' after tax' : ''}</dt>
                        <dd>{whole(kept)}</dd>
                    </div>
                </dl>
            </div>

            {gaps.length > 0 && (
                <div className="alert" role="status">
                    <strong>
                        {row.incomplete
                            ? 'This price is too low. A cost is missing.'
                            : 'Some group sizes are missing a cost.'}
                    </strong>
                    <ul>
                        {gaps.map((g, i) => (
                            <li key={i}>{g.message}</li>
                        ))}
                    </ul>
                </div>
            )}

            <table className="breakdown">
                <caption>What one person pays for</caption>
                <tbody>
                    {lines.map(([label, amount]) => (
                        <tr key={label}>
                            <th scope="row">{label}</th>
                            <td>{exact(amount)}</td>
                        </tr>
                    ))}
                    <tr className="sum">
                        <th scope="row">Net cost</th>
                        <td>{exact(cost.net)}</td>
                    </tr>
                    <tr>
                        <th scope="row">Your margin, {quote.marginPercent}%</th>
                        <td>{exact(cost.margin)}</td>
                    </tr>
                    {quote.taxPercent > 0 && (
                        <tr>
                            <th scope="row">Tax, {quote.taxPercent}%</th>
                            <td>{exact(cost.tax)}</td>
                        </tr>
                    )}
                    <tr className="sum">
                        <th scope="row">Price before rounding</th>
                        <td>{exact(cost.final)}</td>
                    </tr>
                </tbody>
            </table>

            {next && next.increase > 0 && (
                <p className="advice">
                    One more person moves the group to a {next.vehicle}, and everyone pays{' '}
                    {whole(next.increase)} more.
                </p>
            )}
            {cost.hotels > 0 && pax % 2 === 1 && (
                <p className="advice">
                    {pax === 1 ? 'A solo traveller' : 'An odd group has one person who'} needs a
                    single room.{' '}
                    {supplement > 0 ? (
                        <>
                            Charge them the {whole(supplement)} supplement on top. It is not in this
                            price.
                        </>
                    ) : (
                        'The single supplement is 0, so you pay for the empty half of the room.'
                    )}
                </p>
            )}
        </section>
    );
}
