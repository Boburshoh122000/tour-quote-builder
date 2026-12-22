import { useState } from 'react';
import { getVehicleKeyForPax } from '../src/vehicle-tier';
import { moneyFormatters, plural } from './format';
import { getClientPrices, type Gap, type PriceRow } from './pricing';
import type { QuoteState } from './quote-state';

const longDate = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
    });

/**
 * The page the client sees. It never receives net cost or margin to show: only
 * selling prices and what is included.
 */
export function ClientQuote({
    quote,
    rows,
    gaps,
    onClose,
}: {
    quote: QuoteState;
    rows: PriceRow[];
    gaps: Gap[];
    onClose: () => void;
}) {
    const [allSizes, setAllSizes] = useState(false);
    const { whole } = moneyFormatters(quote.currency);
    const row = rows[quote.pax - 1];
    const { prices, supplement } = getClientPrices(quote);
    const price = prices[quote.pax - 1];
    const solo = quote.pax === 1;
    const nights = quote.hotels.reduce((sum, h) => sum + h.nights, 0);
    const vehicleKey = getVehicleKeyForPax(quote.pax);
    const unpriced = allSizes ? gaps.length > 0 : row.incomplete;

    // Leave out transport and guiding the price does not contain. Free sites and
    // extras stay, because operators do include them, but the toolbar names them.
    const hotels = quote.hotels.filter((h) => h.nights > 0);
    const transport = quote.transportLegs.filter(
        (l) => l[vehicleKey] > 0 && (l.type === 'TRANSFER' || l.days > 0),
    );
    const named = (items: { name: string }[]) => items.map((i) => i.name.trim()).filter(Boolean);
    const sites = named(quote.entrances);
    const extras = named(quote.additionalItems);
    const free = named([
        ...quote.entrances.filter((e) => !e.pricePerPerson),
        ...quote.additionalItems.filter((x) => !x.amount),
    ]);
    const hasGuide = quote.guideDays > 0 && quote.guideDailyRate > 0;

    return (
        <div className="client-view">
            <div className="client-toolbar">
                <button type="button" onClick={onClose}>
                    Back to editing
                </button>
                <label>
                    <input
                        type="checkbox"
                        checked={allSizes}
                        onChange={(e) => setAllSizes(e.target.checked)}
                    />
                    Show prices for every group size
                </label>
                <button type="button" className="primary" onClick={() => window.print()}>
                    Print or save as PDF
                </button>
                {unpriced && (
                    <p className="alert" role="alert">
                        <strong>Do not send this yet.</strong> A cost is missing, so the price is too
                        low. Go back and fill it in.
                    </p>
                )}
                {free.length > 0 && (
                    <p className="hint">Listed as included, with no price set: {free.join(', ')}.</p>
                )}
            </div>

            <article className="sheet">
                <header>
                    {quote.company.trim() && <p className="company">{quote.company}</p>}
                    <h1>{quote.tour.trim() || 'Tour quote'}</h1>
                    <p>
                        {quote.client.trim() && <>Prepared for {quote.client}. </>}
                        {quote.validUntil && <>Valid until {longDate(quote.validUntil)}.</>}
                    </p>
                </header>

                <section className="sheet-price">
                    <p>
                        <strong>{whole(price)}</strong> per person
                    </p>
                    <p>
                        For {plural(quote.pax, 'traveller')}
                        {!solo && <>, {whole(row.total)} for the group</>}
                        {hotels.length > 0 &&
                            (solo ? ' in a single room' : '. Based on two people sharing a room')}
                        .{quote.taxPercent > 0 && <> Tax included.</>}
                    </p>
                    {supplement > 0 && !solo && (
                        <p>For a room alone, add {whole(supplement)} per person.</p>
                    )}
                </section>

                {hotels.length > 0 && (
                    <section>
                        <h2>Where you stay</h2>
                        <table>
                            <tbody>
                                {hotels.map((h) => (
                                    <tr key={h.id}>
                                        <th scope="row">{h.name || 'Hotel'}</th>
                                        <td>{plural(h.nights, 'night')}</td>
                                    </tr>
                                ))}
                            </tbody>
                            {hotels.length > 1 && (
                                <tfoot>
                                    <tr>
                                        <th scope="row">Total</th>
                                        <td>{plural(nights, 'night')}</td>
                                    </tr>
                                </tfoot>
                            )}
                        </table>
                    </section>
                )}

                {(transport.length > 0 || hasGuide || sites.length > 0 || extras.length > 0) && (
                    <section>
                        <h2>What is included</h2>
                        <ul>
                            {transport.length > 0 && (
                                <li>
                                    Private transport by {row.vehicle}:{' '}
                                    {named(transport).join(', ') || 'full route'}
                                </li>
                            )}
                            {hasGuide && <li>Guide for {plural(quote.guideDays, 'day')}</li>}
                            {sites.length > 0 && <li>Entrance fees: {sites.join(', ')}</li>}
                            {extras.map((name, i) => (
                                <li key={i}>{name}</li>
                            ))}
                        </ul>
                    </section>
                )}

                {allSizes && (
                    <section>
                        <h2>Price per person by group size</h2>
                        <ol className="size-grid">
                            {rows.map((r) => (
                                <li key={r.pax} className={r.pax === quote.pax ? 'current' : ''}>
                                    <span>{plural(r.pax, 'person', 'people')}</span>
                                    <span>{whole(prices[r.pax - 1])}</span>
                                </li>
                            ))}
                        </ol>
                        {supplement > 0 && <p>The price for 1 person includes a single room.</p>}
                    </section>
                )}
            </article>
        </div>
    );
}
