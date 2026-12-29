// Promo codes for Pro (launch offers, friends, communities).
//
// Set in the environment, one entry per code, comma-separated:
//   KUBEEZ_COUPONS="LAUNCH30:30:100:2027-03-31,FRIENDS50:50:20"
//   code : percent off : how many customers may use it (empty = no limit) : last day (empty = no end)
//
// The discount is part of the price the customer agrees to. On a renewing
// subscription it stays for as long as that subscription runs (its plan's
// amount is fixed). On a one-time payment (6 months / yearly in rupees) it
// applies to that payment.
//
// A code counts as used when Pro is paid for: data/coupons.json keeps, per
// code, the subscriptions and orders that used it (each once).
import fs from 'fs'
import path from 'path'
import { DATA_DIR } from '../utils/paths.js'
import { writeFileAtomicSync } from '../utils/atomicWrite.js'
import { niceRupees } from './cashfree.js'

const FILE = path.join(DATA_DIR, 'coupons.json')

/** A promo code as typed: letters, digits, - and _, upper case. */
export const normalizeCode = (v) => String(v || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32)

/** The codes from KUBEEZ_COUPONS: Map code → { code, pct, maxUses, lastDay }. Bad entries are skipped. */
export function parseCoupons(str = process.env.KUBEEZ_COUPONS) {
    const out = new Map()
    for (const entry of String(str || '').split(',')) {
        const [rawCode, rawPct, rawMax, rawDay] = entry.split(':').map(s => (s || '').trim())
        const code = normalizeCode(rawCode)
        const pct = Number(rawPct)
        if (!code || !Number.isFinite(pct) || pct <= 0 || pct >= 100) continue
        const maxUses = rawMax ? Math.floor(Number(rawMax)) : null
        const lastDay = /^\d{4}-\d{2}-\d{2}$/.test(rawDay || '') ? rawDay : null
        out.set(code, { code, pct, maxUses: maxUses > 0 ? maxUses : null, lastDay })
    }
    return out
}

/** A price with a code's discount: rupees tidy (…99), dollars to whole dollars (never below 1). */
export function discounted(amount, pct, currency) {
    const n = amount * (1 - pct / 100)
    return currency === 'INR' ? niceRupees(n) : Math.max(1, Math.round(n))
}

/** Every price with the discount: { INR: { monthly, … }, USD: { … } }. */
export const discountedPrices = (prices, pct) => Object.fromEntries(Object.entries(prices).map(([cur, p]) =>
    [cur, Object.fromEntries(Object.entries(p).map(([cycle, v]) => [cycle, v ? discounted(v, pct, cur) : v]))]))

function load() {
    try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {} } catch { return {} }
}

/** How many paid subscriptions / orders used each code. */
export const usesOf = (code, store = load()) => (store[code] || []).length

/**
 * Can this code be used now? { ok: true, coupon } or { ok: false, error }.
 * The last day counts in India time (the end of that day, IST).
 */
export function checkCoupon(rawCode, { now = Date.now(), coupons = parseCoupons(), store = load() } = {}) {
    const code = normalizeCode(rawCode)
    const coupon = code && coupons.get(code)
    if (!coupon) return { ok: false, error: 'This promo code is not valid.' }
    if (coupon.lastDay && now > Date.parse(`${coupon.lastDay}T23:59:59+05:30`)) return { ok: false, error: 'This promo code has expired.' }
    if (coupon.maxUses && usesOf(code, store) >= coupon.maxUses) return { ok: false, error: 'This promo code has been fully used.' }
    return { ok: true, coupon }
}

/** Count a paid subscription or order against its code (once per id). */
export function redeemCoupon(rawCode, id) {
    const code = normalizeCode(rawCode)
    if (!code || !id) return false
    const store = load()
    const used = store[code] || []
    if (used.includes(id)) return false
    store[code] = [...used, id]
    try { fs.mkdirSync(DATA_DIR, { recursive: true }); writeFileAtomicSync(FILE, JSON.stringify(store, null, 2)) }
    catch (e) { console.error(`[Coupons] could not save: ${e.message}`); return false }
    console.log(`[Coupons] ${code} used by ${id} (${store[code].length} so far)`)
    return true
}
