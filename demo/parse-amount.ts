/**
 * Read an amount the way operators type and paste it: "1 500 000", "1,500,000",
 * "1.500.000,50", "12,5". Returns null for anything unclear, because guessing
 * wrong here puts a wrong price in front of a client.
 *
 * A lone comma before exactly three digits is a thousands separator ("1,500" is
 * fifteen hundred); any other lone comma is a decimal one ("12,5").
 */
export function parseAmount(text: string): number | null {
    const compact = text.replace(/\s/g, '');
    let normal: string;
    if (/^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(compact)) {
        normal = compact.replaceAll(',', '');
    } else if (/^[1-9]\d{0,2}(\.\d{3})+,\d*$|^[1-9]\d{0,2}(\.\d{3}){2,}$/.test(compact)) {
        normal = compact.replaceAll('.', '').replace(',', '.');
    } else if (/^\d*[.,]?\d*$/.test(compact) && /\d/.test(compact)) {
        normal = compact.replace(',', '.');
    } else {
        return null;
    }
    return Number(normal);
}
