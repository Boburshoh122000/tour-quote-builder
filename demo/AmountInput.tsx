import { useState } from 'react';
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
    const invalid = draft !== null && draft.trim() !== '' && parseAmount(draft) === null;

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
                setDraft(String(value));
                const input = e.currentTarget;
                requestAnimationFrame(() => input.select());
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
                const amount = e.target.value.trim() === '' ? min : parseAmount(e.target.value);
                if (amount === null) return;
                onChange(Math.min(max, Math.max(min, whole ? Math.floor(amount) : amount)));
            }}
        />
    );
}
