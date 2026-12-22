import type { CSSProperties } from 'react';
import { VEHICLES } from '../src/vehicle-tier';
import type { PriceRow } from './pricing';

/**
 * The price at every group size, one row each, banded by the vehicle the group
 * rides in. The bar shows the curve; the number beside it is the exact value.
 */
export function PriceLadder({
    rows,
    selected,
    onSelect,
    money,
    unit,
}: {
    rows: PriceRow[];
    selected: number;
    onSelect: (pax: number) => void;
    money: (amount: number) => string;
    /** Currency code to name in the heading when `money` leaves it out. */
    unit: string | null;
}) {
    const highest = Math.max(...rows.map((r) => r.final), 1);

    return (
        <table className={unit ? 'ladder long-amounts' : 'ladder'}>
            <caption>
                <h2>Price by group size{unit && `, in ${unit}`}</h2>
                <span className="hint">Choose a row to quote that group.</span>
            </caption>
            <thead>
                <tr>
                    <th scope="col">Vehicle</th>
                    <th scope="col">People</th>
                    <th scope="col" className="num">
                        Each pays
                    </th>
                    <th className="bar-cell" aria-hidden="true" />
                    <th scope="col" className="num net">
                        Net cost
                    </th>
                    <th scope="col" className="num">
                        Group total
                    </th>
                </tr>
            </thead>
            {VEHICLES.map((v) => (
                <tbody key={v.key}>
                    {rows.slice(v.minPax - 1, v.maxPax).map((r, i) => (
                        <tr
                            key={r.pax}
                            className={r.pax === selected ? 'selected' : undefined}
                            onClick={() => onSelect(r.pax)}
                        >
                            {i === 0 && (
                                <th
                                    scope="rowgroup"
                                    className="vehicle"
                                    rowSpan={v.maxPax - v.minPax + 1}
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    {v.label}
                                </th>
                            )}
                            <td className="people">
                                <button
                                    type="button"
                                    aria-pressed={r.pax === selected}
                                    aria-label={`Quote a group of ${r.pax}`}
                                >
                                    {r.pax}
                                </button>
                            </td>
                            <td className="num final">{money(r.final)}</td>
                            <td className="bar-cell">
                                {/* No bar for a price known to be wrong. */}
                                {r.incomplete ? (
                                    <span className="note">
                                        ⚠<span className="note-text"> cost missing</span>
                                    </span>
                                ) : (
                                    <div className="bar-line">
                                        <span
                                            className="bar"
                                            style={{ '--share': r.final / highest } as CSSProperties}
                                        />
                                        {r.increase > 0 && (
                                            <span
                                                className="note"
                                                title={`Each person pays ${money(r.increase)} more than in a group of ${r.pax - 1}, because the group needs a bigger vehicle.`}
                                            >
                                                ▲
                                                <span className="note-text">
                                                    {' '}
                                                    {money(r.increase)} more
                                                </span>
                                            </span>
                                        )}
                                    </div>
                                )}
                            </td>
                            <td className="num net">{money(r.net)}</td>
                            <td className="num">{money(r.total)}</td>
                        </tr>
                    ))}
                </tbody>
            ))}
        </table>
    );
}
