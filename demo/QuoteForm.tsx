import type { ReactNode } from 'react';
import { VEHICLES } from '../src/vehicle-tier';
import { AmountInput } from './AmountInput';
import {
    CURRENCIES,
    MAX_DAYS,
    MAX_MARGIN,
    MAX_PRICE,
    MAX_ROWS,
    type ListKey,
    type QuoteState,
    type Row,
} from './quote-state';

export type FormActions = {
    set: (patch: Partial<QuoteState>) => void;
    setRow: <K extends ListKey>(list: K, id: number, patch: Partial<Row<K>>) => void;
    addRow: (list: ListKey) => void;
    removeRow: (list: ListKey, id: number) => void;
};

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
    return (
        <section className="form-section">
            <h2>{title}</h2>
            {hint && <p className="hint">{hint}</p>}
            {children}
        </section>
    );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <label className="field">
            <span>{label}</span>
            {children}
        </label>
    );
}

export function QuoteForm({
    quote,
    actions,
    focusRowId,
}: {
    quote: QuoteState;
    actions: FormActions;
    /** The row just added: its name field takes focus. */
    focusRowId: number | null;
}) {
    const { set, setRow, addRow, removeRow } = actions;

    const nameInput = (list: ListKey, row: { id: number; name: string }, label: string) => (
        <input
            aria-label={label}
            placeholder={label}
            maxLength={200}
            autoFocus={row.id === focusRowId}
            value={row.name}
            onChange={(e) => setRow(list, row.id, { name: e.target.value })}
        />
    );
    const removeButton = (list: ListKey, row: { id: number; name: string }) => (
        <button
            type="button"
            className="remove"
            aria-label={`Remove ${row.name || 'this row'}`}
            onClick={() => removeRow(list, row.id)}
        >
            ×
        </button>
    );
    const addButton = (list: ListKey, label: string) => (
        <button
            type="button"
            className="add"
            disabled={quote[list].length >= MAX_ROWS}
            onClick={() => addRow(list)}
        >
            {label}
        </button>
    );

    return (
        <form className="form" aria-label="Quote details" onSubmit={(e) => e.preventDefault()}>
            <Section title="Trip" hint="Shown on the client quote.">
                <Field label="Tour name">
                    <input
                        value={quote.tour}
                        maxLength={200}
                        onChange={(e) => set({ tour: e.target.value })}
                    />
                </Field>
                <div className="pair">
                    <Field label="Your company">
                        <input
                            value={quote.company}
                            maxLength={200}
                            onChange={(e) => set({ company: e.target.value })}
                        />
                    </Field>
                    <Field label="Client">
                        <input
                            value={quote.client}
                            maxLength={200}
                            onChange={(e) => set({ client: e.target.value })}
                        />
                    </Field>
                    <Field label="Valid until">
                        <input
                            type="date"
                            max="9999-12-31"
                            value={quote.validUntil}
                            onChange={(e) => {
                                // A 5-digit year is a typo, and would not load back.
                                if (e.target.value.length <= 10) set({ validUntil: e.target.value });
                            }}
                        />
                    </Field>
                </div>
            </Section>

            <Section
                title="Margin and tax"
                hint="Margin is your share of the selling price. Changing the currency does not convert amounts."
            >
                <div className="triple">
                    <Field label="Margin %">
                        <AmountInput
                            label="Margin %"
                            max={MAX_MARGIN}
                            value={quote.marginPercent}
                            onChange={(marginPercent) => set({ marginPercent })}
                        />
                    </Field>
                    <Field label="Tax %">
                        <AmountInput
                            label="Tax %"
                            max={100}
                            value={quote.taxPercent}
                            onChange={(taxPercent) => set({ taxPercent })}
                        />
                    </Field>
                    <Field label="Currency">
                        <select
                            value={quote.currency}
                            onChange={(e) =>
                                set({ currency: e.target.value as QuoteState['currency'] })
                            }
                        >
                            {CURRENCIES.map((c) => (
                                <option key={c}>{c}</option>
                            ))}
                        </select>
                    </Field>
                </div>
            </Section>

            <Section
                title="Hotels"
                hint="Double-room price per night, split between two. The single supplement is per night and charged separately, with tax but no margin."
            >
                {quote.hotels.length > 0 && (
                    <div className="hotel-row head" aria-hidden="true">
                        <span>City or hotel</span>
                        <span>Nights</span>
                        <span>Room</span>
                        <span>Single supp.</span>
                    </div>
                )}
                {quote.hotels.map((h) => (
                    <div className="hotel-row" key={h.id}>
                        {nameInput('hotels', h, 'City or hotel')}
                        <label>
                            <span className="phone-label">Nights</span>
                            <AmountInput
                                label={`Nights in ${h.name || 'this hotel'}`}
                                whole
                                max={MAX_DAYS}
                                value={h.nights}
                                onChange={(nights) => setRow('hotels', h.id, { nights })}
                            />
                        </label>
                        <label>
                            <span className="phone-label">Room</span>
                            <AmountInput
                                label={`Room price per night in ${h.name || 'this hotel'}`}
                                max={MAX_PRICE}
                                value={h.pricePerRoom}
                                onChange={(pricePerRoom) => setRow('hotels', h.id, { pricePerRoom })}
                            />
                        </label>
                        <label>
                            <span className="phone-label">Single supp.</span>
                            <AmountInput
                                label={`Single supplement per night in ${h.name || 'this hotel'}`}
                                max={MAX_PRICE}
                                value={h.singleSupplement}
                                onChange={(singleSupplement) =>
                                    setRow('hotels', h.id, { singleSupplement })
                                }
                            />
                        </label>
                        {removeButton('hotels', h)}
                    </div>
                ))}
                {addButton('hotels', 'Add hotel')}
            </Section>

            <Section
                title="Transport"
                hint="Price for the whole vehicle. The group size picks the vehicle, so fill in every size you sell."
            >
                {quote.transportLegs.map((leg) => {
                    const partlyPriced = VEHICLES.some((v) => leg[v.key] > 0);
                    const name = leg.name || 'this transport';
                    return (
                        <div className="leg" key={leg.id}>
                            <div className="leg-head">
                                {nameInput('transportLegs', leg, 'Route or transfer')}
                                <select
                                    aria-label={`How ${name} is charged`}
                                    value={leg.type}
                                    onChange={(e) =>
                                        setRow('transportLegs', leg.id, {
                                            type: e.target.value as 'DAILY' | 'TRANSFER',
                                        })
                                    }
                                >
                                    <option value="DAILY">Per day</option>
                                    <option value="TRANSFER">One time</option>
                                </select>
                                {leg.type === 'DAILY' && (
                                    <label className="days">
                                        <AmountInput
                                            label={`Days of ${name}`}
                                            whole
                                            max={MAX_DAYS}
                                            value={leg.days}
                                            onChange={(days) =>
                                                setRow('transportLegs', leg.id, { days })
                                            }
                                        />
                                        days
                                    </label>
                                )}
                                {removeButton('transportLegs', leg)}
                            </div>
                            <div className="tiers">
                                {VEHICLES.map((v) => (
                                    <label key={v.key}>
                                        <span>{v.label}</span>
                                        <small>
                                            {v.minPax}–{v.maxPax} people
                                        </small>
                                        <AmountInput
                                            label={`${v.label} price for ${name}`}
                                            className={partlyPriced && !leg[v.key] ? 'missing' : ''}
                                            max={MAX_PRICE}
                                            value={leg[v.key]}
                                            onChange={(amount) =>
                                                setRow('transportLegs', leg.id, { [v.key]: amount })
                                            }
                                        />
                                    </label>
                                ))}
                            </div>
                        </div>
                    );
                })}
                {addButton('transportLegs', 'Add transport')}
            </Section>

            <Section title="Guide">
                <div className="pair">
                    <Field label="Days">
                        <AmountInput
                            label="Guide days"
                            whole
                            max={MAX_DAYS}
                            value={quote.guideDays}
                            onChange={(guideDays) => set({ guideDays })}
                        />
                    </Field>
                    <Field label="Price per day">
                        <AmountInput
                            label="Guide price per day"
                            max={MAX_PRICE}
                            value={quote.guideDailyRate}
                            onChange={(guideDailyRate) => set({ guideDailyRate })}
                        />
                    </Field>
                </div>
            </Section>

            <Section title="Entrance fees" hint="Per person.">
                {quote.entrances.map((e) => (
                    <div className="item-row" key={e.id}>
                        {nameInput('entrances', e, 'Site')}
                        <AmountInput
                            label={`Entrance fee for ${e.name || 'this site'}`}
                            max={MAX_PRICE}
                            value={e.pricePerPerson}
                            onChange={(pricePerPerson) =>
                                setRow('entrances', e.id, { pricePerPerson })
                            }
                        />
                        {removeButton('entrances', e)}
                    </div>
                ))}
                {addButton('entrances', 'Add entrance fee')}
            </Section>

            <Section title="Extras">
                {quote.additionalItems.map((x) => (
                    <div className="item-row with-basis" key={x.id}>
                        {nameInput('additionalItems', x, 'Item')}
                        <AmountInput
                            label={`Price of ${x.name || 'this item'}`}
                            max={MAX_PRICE}
                            value={x.amount}
                            onChange={(amount) => setRow('additionalItems', x.id, { amount })}
                        />
                        <select
                            aria-label={`How ${x.name || 'this item'} is charged`}
                            value={x.perPax ? 'person' : 'group'}
                            onChange={(ev) =>
                                setRow('additionalItems', x.id, {
                                    perPax: ev.target.value === 'person',
                                })
                            }
                        >
                            <option value="person">Per person</option>
                            <option value="group">Per group</option>
                        </select>
                        {removeButton('additionalItems', x)}
                    </div>
                ))}
                {addButton('additionalItems', 'Add extra')}
            </Section>
        </form>
    );
}
