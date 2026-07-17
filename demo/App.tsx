/**
 * Interactive demo of the quote-builder math.
 *
 * Architecture mirrors the production pattern this library was extracted
 * from: the form recomputes live on every keystroke with the float-fast
 * `form-math` module, while the Decimal `engine` re-runs in parallel and
 * the parity badge proves both implementations agree on every visible
 * price. In a real app the engine runs server-side and is the only thing
 * allowed to persist numbers.
 */

import { useMemo, useState } from 'react';
import {
    calculateFinal,
    getNetPerPerson,
    hasAllZeroTierForPax,
    type QuoteFormInputs,
    type QuoteFormTransportLeg,
} from '../src/form-math';
import { QuoteEngineInputsSchema, recomputeQuoteResults } from '../src/engine';
import {
    PAX_RANGES,
    getPaxRangeBounds,
    getVehicleKeyForPax,
    getVehicleLabelForKey,
    VEHICLES,
    type PaxRange,
    type VehicleKey,
} from '../src/vehicle-tier';

// ─── Demo state types (UI ids/names live here, never in the math) ─────

type HotelRow = {
    id: number;
    name: string;
    nights: number;
    pricePerRoom: number;
    singleSupplement: number;
};

type LegRow = {
    id: number;
    label: string;
    type: 'DAILY' | 'TRANSFER';
    days: number;
} & Record<VehicleKey, number>;

type EntranceRow = { id: number; name: string; pricePerPerson: number };

type ExtraRow = { id: number; label: string; amount: number; perPax: boolean };

let nextId = 100;

// Seed: a realistic 8-day Uzbekistan itinerary so the grid means something.
const SEED_HOTELS: HotelRow[] = [
    { id: 1, name: 'Tashkent', nights: 2, pricePerRoom: 55, singleSupplement: 25 },
    { id: 2, name: 'Samarkand', nights: 3, pricePerRoom: 70, singleSupplement: 30 },
    { id: 3, name: 'Bukhara', nights: 2, pricePerRoom: 60, singleSupplement: 25 },
];

const SEED_LEGS: LegRow[] = [
    {
        id: 1,
        label: 'Main route (per day)',
        type: 'DAILY',
        days: 8,
        sedan: 60,
        minivan: 90,
        minibus: 130,
        bus: 170,
        coach_33: 260,
    },
    {
        id: 2,
        label: 'Airport transfers',
        type: 'TRANSFER',
        days: 0,
        sedan: 20,
        minivan: 35,
        minibus: 50,
        bus: 70,
        coach_33: 110,
    },
];

const SEED_ENTRANCES: EntranceRow[] = [
    { id: 1, name: 'Registan ensemble', pricePerPerson: 10 },
    { id: 2, name: 'Gur-e-Amir', pricePerPerson: 5 },
    { id: 3, name: 'Ark of Bukhara', pricePerPerson: 7 },
];

const SEED_EXTRAS: ExtraRow[] = [
    { id: 1, label: 'Water & snacks', amount: 10, perPax: true },
    { id: 2, label: 'Registration fees', amount: 40, perPax: false },
];

const CURRENCIES = ['USD', 'EUR', 'UZS'] as const;

// ─── Small controlled number input ────────────────────────────────────

function Num({
    value,
    onChange,
    step = 1,
    className,
}: {
    value: number;
    onChange: (v: number) => void;
    step?: number;
    className?: string;
}) {
    return (
        <input
            type="number"
            min={0}
            step={step}
            value={Number.isFinite(value) ? value : 0}
            className={className}
            onChange={(e) => {
                const v = parseFloat(e.target.value);
                onChange(Number.isFinite(v) && v >= 0 ? v : 0);
            }}
        />
    );
}

// ─── App ──────────────────────────────────────────────────────────────

export function App() {
    const [hotels, setHotels] = useState<HotelRow[]>(SEED_HOTELS);
    const [legs, setLegs] = useState<LegRow[]>(SEED_LEGS);
    const [entrances, setEntrances] = useState<EntranceRow[]>(SEED_ENTRANCES);
    const [extras, setExtras] = useState<ExtraRow[]>(SEED_EXTRAS);
    const [guideDays, setGuideDays] = useState(8);
    const [guideDailyRate, setGuideDailyRate] = useState(50);
    const [marginPercent, setMarginPercent] = useState(20);
    const [taxPercent, setTaxPercent] = useState(0);
    const [currency, setCurrency] = useState<(typeof CURRENCIES)[number]>('USD');
    const [range, setRange] = useState<PaxRange>('1-13');
    const [targetPax, setTargetPax] = useState(8);

    const inputs: QuoteFormInputs = useMemo(
        () => ({
            hotels: hotels.map((h) => ({
                nights: h.nights,
                pricePerRoom: h.pricePerRoom,
                singleSupplement: h.singleSupplement,
            })),
            hotelCategory: 'STANDARD',
            transportLegs: legs.map<QuoteFormTransportLeg>((l) => ({
                type: l.type,
                days: l.days,
                sedan: l.sedan,
                minivan: l.minivan,
                minibus: l.minibus,
                bus: l.bus,
                coach_33: l.coach_33,
            })),
            guideDays,
            guideDailyRate,
            entrances: entrances.map((e) => ({ pricePerPerson: e.pricePerPerson })),
            additionalItems: extras.map((x) => ({ amount: x.amount, perPax: x.perPax })),
            partnerQuotes: [],
            marginPercent,
            taxPercent,
        }),
        [hotels, legs, entrances, extras, guideDays, guideDailyRate, marginPercent, taxPercent],
    );

    const { start, end } = getPaxRangeBounds(range);
    const paxCols = useMemo(
        () => Array.from({ length: end - start + 1 }, (_, i) => start + i),
        [start, end],
    );

    const grid = useMemo(
        () =>
            paxCols.map((pax) => ({
                pax,
                net: getNetPerPerson(inputs, pax),
                final: calculateFinal(inputs, pax),
            })),
        [inputs, paxCols],
    );

    // Re-run the authoritative Decimal engine over the same inputs and
    // verify every visible number matches the float math byte-for-byte.
    const parityOk = useMemo(() => {
        const parsed = QuoteEngineInputsSchema.safeParse({
            hotels: inputs.hotels,
            hotelCategory: inputs.hotelCategory,
            transportLegs: inputs.transportLegs,
            guide: { days: guideDays, dailyRate: guideDailyRate },
            entrances: inputs.entrances,
            additionalItems: inputs.additionalItems,
            partnerQuotes: [],
            marginPercent: inputs.marginPercent,
            taxPercent: inputs.taxPercent,
        });
        if (!parsed.success) return false;
        const engineRows = recomputeQuoteResults(parsed.data, end);
        return grid.every((row) => {
            const e = engineRows[row.pax - 1];
            return e && e.netPerPerson === row.net && e.finalPerPerson === row.final;
        });
    }, [inputs, grid, guideDays, guideDailyRate, end]);

    const fmt = useMemo(
        () =>
            new Intl.NumberFormat('en-US', {
                style: 'currency',
                currency,
                maximumFractionDigits: 0,
            }),
        [currency],
    );

    const clampedTarget = Math.min(Math.max(targetPax, 1), 25);
    const targetNet = getNetPerPerson(inputs, clampedTarget);
    const targetFinal = calculateFinal(inputs, clampedTarget);
    const ssTotal = hotels.reduce((s, h) => s + h.singleSupplement * h.nights, 0);
    const zeroTierWarning = hasAllZeroTierForPax(inputs.transportLegs, clampedTarget);
    const targetTier = getVehicleLabelForKey(getVehicleKeyForPax(clampedTarget));

    return (
        <div className="page">
            <header className="topbar">
                <div>
                    <span className="brand">Tour Quote Builder</span>
                    <span className="tagline">
                        open-source per-person group pricing for tour operators
                    </span>
                </div>
                <nav>
                    <a href="https://tourtracker.uz" target="_blank" rel="noreferrer">
                        by TourTracker
                    </a>
                </nav>
            </header>

            <main className="layout">
                <div className="col inputs">
                    <section className="card">
                        <h2>Hotels <span className="hint">per room (DBL), twin-share</span></h2>
                        <table className="edit">
                            <thead>
                                <tr>
                                    <th>City / hotel</th>
                                    <th>Nights</th>
                                    <th>Room</th>
                                    <th>SS</th>
                                    <th />
                                </tr>
                            </thead>
                            <tbody>
                                {hotels.map((h) => (
                                    <tr key={h.id}>
                                        <td>
                                            <input
                                                value={h.name}
                                                onChange={(e) =>
                                                    setHotels((hs) =>
                                                        hs.map((x) =>
                                                            x.id === h.id ? { ...x, name: e.target.value } : x,
                                                        ),
                                                    )
                                                }
                                            />
                                        </td>
                                        <td>
                                            <Num
                                                value={h.nights}
                                                onChange={(v) =>
                                                    setHotels((hs) =>
                                                        hs.map((x) =>
                                                            x.id === h.id ? { ...x, nights: Math.floor(v) } : x,
                                                        ),
                                                    )
                                                }
                                            />
                                        </td>
                                        <td>
                                            <Num
                                                value={h.pricePerRoom}
                                                onChange={(v) =>
                                                    setHotels((hs) =>
                                                        hs.map((x) =>
                                                            x.id === h.id ? { ...x, pricePerRoom: v } : x,
                                                        ),
                                                    )
                                                }
                                            />
                                        </td>
                                        <td>
                                            <Num
                                                value={h.singleSupplement}
                                                onChange={(v) =>
                                                    setHotels((hs) =>
                                                        hs.map((x) =>
                                                            x.id === h.id ? { ...x, singleSupplement: v } : x,
                                                        ),
                                                    )
                                                }
                                            />
                                        </td>
                                        <td>
                                            <button
                                                className="ghost"
                                                aria-label={`Remove ${h.name}`}
                                                onClick={() =>
                                                    setHotels((hs) => hs.filter((x) => x.id !== h.id))
                                                }
                                            >
                                                ×
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        <button
                            className="add"
                            onClick={() =>
                                setHotels((hs) => [
                                    ...hs,
                                    {
                                        id: nextId++,
                                        name: 'New city',
                                        nights: 1,
                                        pricePerRoom: 0,
                                        singleSupplement: 0,
                                    },
                                ])
                            }
                        >
                            + Add hotel
                        </button>
                    </section>

                    <section className="card">
                        <h2>Transport <span className="hint">price per vehicle tier</span></h2>
                        {legs.map((l) => (
                            <div className="leg" key={l.id}>
                                <div className="leg-head">
                                    <input
                                        className="leg-label"
                                        value={l.label}
                                        onChange={(e) =>
                                            setLegs((ls) =>
                                                ls.map((x) =>
                                                    x.id === l.id ? { ...x, label: e.target.value } : x,
                                                ),
                                            )
                                        }
                                    />
                                    <select
                                        value={l.type}
                                        onChange={(e) =>
                                            setLegs((ls) =>
                                                ls.map((x) =>
                                                    x.id === l.id
                                                        ? { ...x, type: e.target.value as 'DAILY' | 'TRANSFER' }
                                                        : x,
                                                ),
                                            )
                                        }
                                    >
                                        <option value="DAILY">Daily</option>
                                        <option value="TRANSFER">One-time</option>
                                    </select>
                                    {l.type === 'DAILY' && (
                                        <label className="days">
                                            days
                                            <Num
                                                value={l.days}
                                                onChange={(v) =>
                                                    setLegs((ls) =>
                                                        ls.map((x) =>
                                                            x.id === l.id ? { ...x, days: Math.floor(v) } : x,
                                                        ),
                                                    )
                                                }
                                            />
                                        </label>
                                    )}
                                    <button
                                        className="ghost"
                                        aria-label={`Remove ${l.label}`}
                                        onClick={() => setLegs((ls) => ls.filter((x) => x.id !== l.id))}
                                    >
                                        ×
                                    </button>
                                </div>
                                <div className="tiers">
                                    {VEHICLES.map((v) => (
                                        <label key={v.key}>
                                            <span>
                                                {v.label}
                                                <em>
                                                    {v.minPax}–{v.maxPax}
                                                </em>
                                            </span>
                                            <Num
                                                value={l[v.key]}
                                                onChange={(val) =>
                                                    setLegs((ls) =>
                                                        ls.map((x) =>
                                                            x.id === l.id ? { ...x, [v.key]: val } : x,
                                                        ),
                                                    )
                                                }
                                            />
                                        </label>
                                    ))}
                                </div>
                            </div>
                        ))}
                        <button
                            className="add"
                            onClick={() =>
                                setLegs((ls) => [
                                    ...ls,
                                    {
                                        id: nextId++,
                                        label: 'New leg',
                                        type: 'TRANSFER',
                                        days: 0,
                                        sedan: 0,
                                        minivan: 0,
                                        minibus: 0,
                                        bus: 0,
                                        coach_33: 0,
                                    },
                                ])
                            }
                        >
                            + Add leg
                        </button>
                    </section>

                    <section className="card">
                        <h2>Guide</h2>
                        <div className="row2">
                            <label>
                                Days
                                <Num value={guideDays} onChange={(v) => setGuideDays(Math.floor(v))} />
                            </label>
                            <label>
                                Daily rate
                                <Num value={guideDailyRate} onChange={setGuideDailyRate} />
                            </label>
                        </div>
                    </section>

                    <section className="card">
                        <h2>Entrance fees <span className="hint">per person</span></h2>
                        {entrances.map((e) => (
                            <div className="row-line" key={e.id}>
                                <input
                                    value={e.name}
                                    onChange={(ev) =>
                                        setEntrances((es) =>
                                            es.map((x) =>
                                                x.id === e.id ? { ...x, name: ev.target.value } : x,
                                            ),
                                        )
                                    }
                                />
                                <Num
                                    value={e.pricePerPerson}
                                    onChange={(v) =>
                                        setEntrances((es) =>
                                            es.map((x) =>
                                                x.id === e.id ? { ...x, pricePerPerson: v } : x,
                                            ),
                                        )
                                    }
                                />
                                <button
                                    className="ghost"
                                    aria-label={`Remove ${e.name}`}
                                    onClick={() => setEntrances((es) => es.filter((x) => x.id !== e.id))}
                                >
                                    ×
                                </button>
                            </div>
                        ))}
                        <button
                            className="add"
                            onClick={() =>
                                setEntrances((es) => [
                                    ...es,
                                    { id: nextId++, name: 'New site', pricePerPerson: 0 },
                                ])
                            }
                        >
                            + Add entrance
                        </button>
                    </section>

                    <section className="card">
                        <h2>Additional items</h2>
                        {extras.map((x) => (
                            <div className="row-line" key={x.id}>
                                <input
                                    value={x.label}
                                    onChange={(ev) =>
                                        setExtras((xs) =>
                                            xs.map((y) =>
                                                y.id === x.id ? { ...y, label: ev.target.value } : y,
                                            ),
                                        )
                                    }
                                />
                                <Num
                                    value={x.amount}
                                    onChange={(v) =>
                                        setExtras((xs) =>
                                            xs.map((y) => (y.id === x.id ? { ...y, amount: v } : y)),
                                        )
                                    }
                                />
                                <label className="chk">
                                    <input
                                        type="checkbox"
                                        checked={x.perPax}
                                        onChange={(ev) =>
                                            setExtras((xs) =>
                                                xs.map((y) =>
                                                    y.id === x.id ? { ...y, perPax: ev.target.checked } : y,
                                                ),
                                            )
                                        }
                                    />
                                    per pax
                                </label>
                                <button
                                    className="ghost"
                                    aria-label={`Remove ${x.label}`}
                                    onClick={() => setExtras((xs) => xs.filter((y) => y.id !== x.id))}
                                >
                                    ×
                                </button>
                            </div>
                        ))}
                        <button
                            className="add"
                            onClick={() =>
                                setExtras((xs) => [
                                    ...xs,
                                    { id: nextId++, label: 'New item', amount: 0, perPax: false },
                                ])
                            }
                        >
                            + Add item
                        </button>
                    </section>

                    <section className="card">
                        <h2>Margin &amp; tax</h2>
                        <div className="row2">
                            <label>
                                Margin % <span className="hint">on selling price</span>
                                <Num value={marginPercent} onChange={(v) => setMarginPercent(Math.min(v, 99.99))} step={0.5} />
                            </label>
                            <label>
                                Tax %
                                <Num value={taxPercent} onChange={(v) => setTaxPercent(Math.min(v, 100))} step={0.5} />
                            </label>
                        </div>
                        <div className="row2">
                            <label>
                                Currency
                                <select
                                    value={currency}
                                    onChange={(e) =>
                                        setCurrency(e.target.value as (typeof CURRENCIES)[number])
                                    }
                                >
                                    {CURRENCIES.map((c) => (
                                        <option key={c}>{c}</option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                Pax range
                                <select
                                    value={range}
                                    onChange={(e) => setRange(e.target.value as PaxRange)}
                                >
                                    {PAX_RANGES.map((r) => (
                                        <option key={r.id} value={r.id}>
                                            {r.label} pax
                                        </option>
                                    ))}
                                </select>
                            </label>
                        </div>
                    </section>
                </div>

                <div className="col results">
                    <div className={`parity ${parityOk ? 'ok' : 'bad'}`}>
                        {parityOk
                            ? '✓ Decimal engine parity — float form math and the authoritative decimal.js engine agree on every price below'
                            : '✗ Engine mismatch — file a bug, the parity sweep should make this impossible'}
                    </div>

                    <section className="card grid-card">
                        <h2>Per-person pricing grid</h2>
                        <div className="grid-scroll">
                            <table className="grid">
                                <thead>
                                    <tr>
                                        <th className="stub" />
                                        {grid.map((r) => (
                                            <th key={r.pax}>
                                                {r.pax}
                                                <em>
                                                    {getVehicleLabelForKey(getVehicleKeyForPax(r.pax))}
                                                </em>
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr className="net">
                                        <td className="stub">NET / person</td>
                                        {grid.map((r) => (
                                            <td key={r.pax}>{fmt.format(r.net)}</td>
                                        ))}
                                    </tr>
                                    <tr className="final">
                                        <td className="stub">FINAL / person</td>
                                        {grid.map((r) => (
                                            <td key={r.pax}>{fmt.format(r.final)}</td>
                                        ))}
                                    </tr>
                                    <tr className="total">
                                        <td className="stub">Group total</td>
                                        {grid.map((r) => (
                                            <td key={r.pax}>{fmt.format(r.final * r.pax)}</td>
                                        ))}
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                        <p className="foot-note">
                            Hotels priced on twin-share ({fmt.format(ssTotal)} single supplement for
                            solo travellers, charged separately). Vehicle tier follows group size.
                        </p>
                    </section>

                    <section className="card summary">
                        <h2>
                            Quote for
                            <Num
                                className="target"
                                value={clampedTarget}
                                onChange={(v) => setTargetPax(Math.floor(v))}
                            />
                            pax <span className="hint">({targetTier})</span>
                        </h2>
                        <div className="stats">
                            <div>
                                <span className="label">NET / person</span>
                                <span className="value">{fmt.format(targetNet)}</span>
                            </div>
                            <div>
                                <span className="label">FINAL / person</span>
                                <span className="value big">{fmt.format(targetFinal)}</span>
                            </div>
                            <div>
                                <span className="label">Group revenue</span>
                                <span className="value">{fmt.format(targetFinal * clampedTarget)}</span>
                            </div>
                        </div>
                        {zeroTierWarning && (
                            <p className="warn">
                                ⚠ Every transport leg has 0 priced for the {targetTier} tier — the
                                grid is silently missing all transport cost at {clampedTarget} pax.
                            </p>
                        )}
                    </section>

                    <section className="card how">
                        <h2>How the math works</h2>
                        <p>
                            <code>
                                NET/person = hotels ÷ 2 (twin-share) + transport ÷ pax + guide ÷ pax
                                + entrances + extras
                            </code>
                        </p>
                        <p>
                            <code>
                                FINAL/person = NET ÷ (1 − margin%) × (1 + tax%)
                            </code>{' '}
                            — margin is taken on the <strong>selling price</strong>, the industry
                            standard: margin 20% means 20% of what the client pays is yours.
                        </p>
                        <p>
                            Every price is recomputed live with float math (<code>form-math.ts</code>)
                            and re-verified against the authoritative decimal.js engine
                            (<code>engine.ts</code>) — the green badge above proves the two agree,
                            which is also guaranteed by the parity test sweep.
                        </p>
                    </section>
                </div>
            </main>

            <footer className="pagefoot">
                MIT licensed · extracted from{' '}
                <a href="https://tourtracker.uz" target="_blank" rel="noreferrer">
                    TourTracker
                </a>{' '}
                — tour CRM for Central Asia
            </footer>
        </div>
    );
}
