/**
 * Quote builder demo.
 *
 * The screen recomputes on every keystroke with the float-fast `form-math`
 * module, while the exact Decimal `engine` re-runs beside it and confirms every
 * price. In a real app the engine runs on the server and is the only thing
 * allowed to save prices.
 */

import { useEffect, useMemo, useState } from 'react';
import { ClientQuote } from './ClientQuote';
import { quoteToCsv } from './csv';
import { moneyFormatters } from './format';
import { PriceLadder } from './PriceLadder';
import { getPriceRowsForState } from './pricing';
import { QuoteForm, type FormActions } from './QuoteForm';
import { QuoteSummary } from './QuoteSummary';
import {
    BLANK_QUOTE,
    SAMPLE_QUOTE,
    decodeQuote,
    encodeQuote,
    loadDraft,
    newId,
    saveDraft,
    type ListKey,
    type QuoteState,
} from './quote-state';

const LINK_PREFIX = '#quote=';

const NEW_ROWS = {
    hotels: { name: '', nights: 1, pricePerRoom: 0, singleSupplement: 0 },
    transportLegs: {
        name: '',
        type: 'TRANSFER',
        days: 1,
        sedan: 0,
        minivan: 0,
        minibus: 0,
        bus: 0,
        coach_33: 0,
    },
    entrances: { name: '', pricePerPerson: 0 },
    additionalItems: { name: '', amount: 0, perPax: true },
} as const;

type Notice = { message: string; undo?: QuoteState };

type Session = {
    quote: QuoteState;
    /** Opened from a link. Not saved until the user keeps it, so their own draft survives. */
    shared: boolean;
    notice: Notice | null;
};

function openSession(): Session {
    const own = loadDraft() ?? SAMPLE_QUOTE;
    if (!location.hash.startsWith(LINK_PREFIX)) return { quote: own, shared: false, notice: null };
    const linked = decodeQuote(location.hash.slice(LINK_PREFIX.length));
    if (linked) return { quote: linked, shared: true, notice: null };
    return {
        quote: own,
        shared: false,
        notice: { message: 'That link is broken or cut short. This is your own quote.' },
    };
}

const clearLink = () => history.replaceState(null, '', location.pathname + location.search);

function download(name: string, content: string) {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function App() {
    const [{ quote, shared, notice }, setSession] = useState(openSession);
    const [focusRowId, setFocusRowId] = useState<number | null>(null);
    const [showClient, setShowClient] = useState(false);
    const [saved, setSaved] = useState(true);

    useEffect(() => {
        if (!shared) setSaved(saveDraft(quote));
    }, [quote, shared]);

    useEffect(() => {
        const onHashChange = () => {
            if (location.hash.startsWith(LINK_PREFIX)) setSession(openSession());
        };
        addEventListener('hashchange', onHashChange);
        return () => removeEventListener('hashchange', onHashChange);
    }, []);

    const { rows, gaps, check } = useMemo(() => getPriceRowsForState(quote), [quote]);
    const money = moneyFormatters(quote.currency);

    const notify = (next: Notice | null) => setSession((s) => ({ ...s, notice: next }));
    const edit = (change: (q: QuoteState) => QuoteState) =>
        setSession((s) => ({ ...s, quote: change(s.quote), notice: null }));
    const replaceQuote = (next: QuoteState, message: string) =>
        setSession((s) => ({ ...s, quote: next, notice: { message, undo: s.quote } }));

    const actions: FormActions = {
        set: (patch) => edit((q) => ({ ...q, ...patch })),
        setRow: (list, id, patch) =>
            edit((q) => ({
                ...q,
                [list]: (q[list] as { id: number }[]).map((r) =>
                    r.id === id ? { ...r, ...patch } : r,
                ),
            })),
        addRow: (list: ListKey) => {
            const id = newId();
            setFocusRowId(id);
            edit((q) => ({ ...q, [list]: [...q[list], { ...NEW_ROWS[list], id }] }));
        },
        removeRow: (list, id) => {
            const removed = quote[list].find((r) => r.id === id);
            replaceQuote(
                { ...quote, [list]: (quote[list] as { id: number }[]).filter((r) => r.id !== id) },
                `Removed ${removed?.name || 'the row'}.`,
            );
        },
    };
    const setPax = (pax: number) => actions.set({ pax });

    const copyLink = async () => {
        const url = `${location.origin}${location.pathname}${LINK_PREFIX}${encodeQuote(quote)}`;
        try {
            await navigator.clipboard.writeText(url);
            notify({
                message:
                    'Link copied. It opens this quote with your costs and margin, so send it to colleagues, not clients.',
            });
        } catch {
            notify({ message: 'Your browser blocked copying. Allow clipboard access and try again.' });
        }
    };

    if (showClient) {
        return (
            <ClientQuote quote={quote} rows={rows} gaps={gaps} onClose={() => setShowClient(false)} />
        );
    }

    const selected = rows[quote.pax - 1];

    return (
        <div className="page">
            <header className="topbar">
                <h1>Tour Quote Builder</h1>
                <div className="actions">
                    <button
                        type="button"
                        onClick={() =>
                            replaceQuote(
                                { ...BLANK_QUOTE, company: quote.company, currency: quote.currency },
                                'Started a new quote.',
                            )
                        }
                    >
                        New quote
                    </button>
                    <button type="button" onClick={copyLink}>
                        Copy internal link
                    </button>
                    <button
                        type="button"
                        onClick={() => download('tour-prices-internal.csv', quoteToCsv(quote))}
                    >
                        Download CSV
                    </button>
                    <button type="button" className="primary" onClick={() => setShowClient(true)}>
                        Client quote
                    </button>
                </div>
            </header>

            {shared && (
                <div className="banner" role="status">
                    <p>You opened a shared quote. It is not saved on this device, and your own is safe.</p>
                    <button
                        type="button"
                        onClick={() => {
                            const own = loadDraft();
                            clearLink();
                            setSession({
                                quote,
                                shared: false,
                                notice: {
                                    message: 'Kept. It replaced your own quote.',
                                    undo: own ?? undefined,
                                },
                            });
                        }}
                    >
                        Keep this quote
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            clearLink();
                            setSession(openSession());
                        }}
                    >
                        Back to mine
                    </button>
                </div>
            )}
            {!saved && !shared && (
                <p className="banner" role="status">
                    This browser is not saving your quote. Copy the internal link before you leave.
                </p>
            )}

            <main className="layout">
                <QuoteForm quote={quote} actions={actions} focusRowId={focusRowId} />
                <QuoteSummary quote={quote} rows={rows} gaps={gaps} onPax={setPax} />
                <div className="ladder-panel">
                    <div className="ladder-scroll">
                        <PriceLadder
                            rows={rows}
                            selected={quote.pax}
                            onSelect={setPax}
                            money={money.cell}
                            unit={money.cellUnit}
                        />
                    </div>
                    {check === 'match' ? (
                        <p className="hint">
                            All 25 prices match the exact decimal engine, to the last unit.
                        </p>
                    ) : (
                        <p className="alert" role="alert">
                            {check === 'mismatch'
                                ? 'The live price and the exact engine disagree. Do not send this quote. Please report it with the internal link.'
                                : 'The exact engine rejected these values, so the prices are unchecked. Look for an amount that is out of range.'}
                        </p>
                    )}
                    <details>
                        <summary>How the price is worked out</summary>
                        <p>
                            Net cost per person is half of each room, plus entrance fees and
                            per-person extras, plus a share of the vehicle, the guide and per-group
                            extras.
                        </p>
                        <p>
                            The price is net ÷ (1 − margin) × (1 + tax). A 20% margin means you keep
                            20% of the price before tax, not net plus 20%.
                        </p>
                        <p>
                            The browser uses fast floating-point math (<code>form-math.ts</code>). The
                            exact decimal engine (<code>engine.ts</code>) recomputes every price beside
                            it.
                        </p>
                    </details>
                </div>
            </main>

            <a
                className="price-bar"
                href="#summary"
                onClick={(e) => {
                    // Keep the address clean: the hash belongs to shared quotes.
                    e.preventDefault();
                    document.getElementById('summary')?.scrollIntoView();
                }}
            >
                <span>Group of {quote.pax}</span>
                {selected.incomplete && <span className="note">⚠ cost missing</span>}
                <strong>{money.whole(selected.final)} each</strong>
            </a>

            <footer className="pagefoot">
                Open source under MIT, from{' '}
                <a href="https://tourtracker.uz" target="_blank" rel="noreferrer">
                    TourTracker
                </a>
                , the tour CRM for Central Asia.{' '}
                <button
                    type="button"
                    className="link"
                    onClick={() => replaceQuote(SAMPLE_QUOTE, 'Loaded the sample quote.')}
                >
                    Load the sample quote
                </button>
            </footer>

            {notice && (
                <div className="toast" role="status">
                    <span>{notice.message}</span>
                    {notice.undo && (
                        <button
                            type="button"
                            onClick={() =>
                                setSession((s) => ({ ...s, quote: notice.undo!, notice: null }))
                            }
                        >
                            Undo
                        </button>
                    )}
                    <button type="button" aria-label="Dismiss" onClick={() => notify(null)}>
                        ×
                    </button>
                </div>
            )}
        </div>
    );
}
