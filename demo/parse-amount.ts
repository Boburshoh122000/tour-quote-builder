/**
 * Read an amount the way operators type and paste it: "1 500 000", "1,500,000",
 * "150.000", "1.500.000,50", "12,5". Returns null for anything unclear, because
 * guessing wrong here puts a wrong price in front of a client.
 *
 * One comma or dot before exactly three digits is a thousands separator: prices
 * have two decimals at most, so "150.000" is a hundred and fifty thousand. Turn
 * `thousands` off for percentages, where "8.875" means what it says.
 */
export function parseAmount(text: string, { thousands = true } = {}): number | null {
    const compact = text.replace(/\s/g, '');
    let normal: string;
    if (thousands && /^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(compact)) {
        normal = compact.replaceAll(',', '');
    } else if (thousands && /^[1-9]\d{0,2}(\.\d{3})+(,\d*)?$/.test(compact)) {
        normal = compact.replaceAll('.', '').replace(',', '.');
    } else if (/^\d*[.,]?\d*$/.test(compact) && /\d/.test(compact)) {
        normal = compact.replace(',', '.');
    } else {
        return null;
    }
    return Number(normal);
}
