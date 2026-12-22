import { describe, it, expect } from 'vitest';
import { parseAmount } from './parse-amount';

describe('parseAmount', () => {
    it.each([
        ['55', 55],
        ['12.5', 12.5],
        ['12,5', 12.5],
        ['1,500', 1500],
        ['1,500,000', 1500000],
        ['1,500.75', 1500.75],
        ['1.500', 1500],
        ['150.000', 150000],
        ['1.500.000', 1500000],
        ['1.500.000,50', 1500000.5],
        ['1 500 000', 1500000],
        ['1\u00a0500\u202f000', 1500000],
        ['.5', 0.5],
        ['0,500', 0.5],
        ['0.500', 0.5],
        ['12.50', 12.5],
        ['1500.125', 1500.125],
        ['7.', 7],
        [' 42 ', 42],
    ])('reads %j as %d', (text, expected) => {
        expect(parseAmount(text)).toBe(expected);
    });

    it('reads three decimals as decimals where thousands make no sense', () => {
        expect(parseAmount('8.875', { thousands: false })).toBe(8.875);
        expect(parseAmount('8,875', { thousands: false })).toBe(8.875);
        expect(parseAmount('1,500,000', { thousands: false })).toBeNull();
    });

    it.each(['', '  ', '-5', 'abc', '1e5', '1,2,3', '12.3.4', '$5', '.', 'Infinity'])(
        'refuses %j instead of guessing',
        (text) => {
            expect(parseAmount(text)).toBeNull();
        },
    );
});
