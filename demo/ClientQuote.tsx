import { useState } from 'react';
import { getVehicleKeyForPax } from '../src/vehicle-tier';
import { moneyFormatters, plural } from './format';
import type { Gap, PriceRow } from './pricing';
import { singleSupplementTotal } from './QuoteSummary';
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
    const supplement = singleSupplementTotal(quote);
    const nights = quote.hotels.reduce((sum, h) => sum + h.nights, 0);
    const vehicleKey = getVehicleKeyForPax(quote.pax);
    const unpriced = allSizes ? gaps.length > 0 : row.incomplete;

    // Leave out anything the price does not contain, so the page never promises it.
    const hotels = quote.hotels.filter((h) => h.nights > 0);
    const transport = quote.transportLegs.filter(
        (l) => l[vehicleKey] > 0 && (l.type === 'TRANSFER' || l.days > 0),
    );
    const named = (items: { name: string }[]) => items.map((i) => i.name.trim()).filter(Boolean);
    const sites = named(quote.entrances);
    const extras = named(quote.additionalItems);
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
                        <strong>Do not send this yet.</strong> A transport cost is missing, so the
                        price is too low. Go back and fill it in.
                    </p>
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
                        <strong>{whole(row.final)}</strong> per person
                    </p>
                    <p>
                        For {plural(quote.pax, 'traveller')}
                        {quote.pax > 1 && <>, {whole(row.total)} for the group</>}
                        {hotels.length > 0 && <>. Based on two people sharing a room</>}.
                        {quote.taxPercent > 0 && <> Tax included.</>}
                    </p>
                    {supplement > 0 && (
                        <p>Single room supplement: {whole(supplement)} per person.</p>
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
                                    <span>{whole(r.final)}</span>
                                </li>
                            ))}
                        </ol>
                    </section>
                )}
            </article>
        </div>
    );
}
