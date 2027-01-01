/** ₹3,699 · $49 · $416.67 */
export function money(n, currency = 'USD') {
    const v = Number(n) || 0
    try { return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: Number.isInteger(v) ? 0 : 2 }).format(v) } catch { return `${v} ${currency}` }
}
/** A date for people, or '' when there is none. */
export const day = (iso) => { const d = iso ? new Date(iso) : null; return d && !isNaN(d) ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '' }
