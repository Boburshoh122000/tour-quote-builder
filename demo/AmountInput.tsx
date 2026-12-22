import { useState } from 'react';
import { flushSync } from 'react-dom';
import { parseAmount } from './parse-amount';

const grouped = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 });

/**
 * A number field that keeps what you type while you type it. The parent gets a
 * valid, in-range number on every keystroke; the raw text lives here until you
 * leave the field, so clearing it and typing "12" gives 12.
 */
export function AmountInput({
    label,
    value,
    onChange,
    min = 0,
    max,
    whole = false,
    className = '',
}: {
    label: string;
    value: number;
    onChange: (value: number) => void;
    min?: number;
    max: number;
    whole?: boolean;
    className?: string;
}) {
    const [draft, setDraft] = useState<string | null>(null);
    const parse = (text: string) => parseAmount(text, { thousands: max >= 1000 });
    const invalid = draft !== null && draft.trim() !== '' && parse(draft) === null;

    return (
        <input
            type="text"
            inputMode={whole ? 'numeric' : 'decimal'}
            autoComplete="off"
            className={`amount ${className}`}
            aria-label={label}
            aria-invalid={invalid || undefined}
            value={draft ?? grouped.format(value)}
            onFocus={(e) => {
                const input = e.currentTarget;
                const text = String(value);
                // Swap "150,000" for "150000" before anything can be typed. A later
                // swap would drop the selection, and new digits would join the old.
                flushSync(() => setDraft(text));
                input.select();
                // A mouse click moves the caret after focus, so select once more,
                // unless typing has already begun.
                requestAnimationFrame(() => {
                    if (input.value === text) input.select();
                });
            }}
            onBlur={() => setDraft(null)}
            onKeyDown={(e) => {
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                e.preventDefault();
                const next = Math.min(max, Math.max(min, value + (e.key === 'ArrowUp' ? 1 : -1)));
                onChange(next);
                setDraft(String(next));
            }}
            onChange={(e) => {
                setDraft(e.target.value);
                const amount = e.target.value.trim() === '' ? min : parse(e.target.value);
                if (amount === null) return;
                onChange(Math.min(max, Math.max(min, whole ? Math.floor(amount) : amount)));
            }}
        />
    );
}
