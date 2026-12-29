// The US dollar → rupee rate for the rupee price (CASHFREE_INR_FROM_USD=true).
//
// Read twice a day from Frankfurter (European Central Bank rates, free, no key;
// only "USD → INR" is sent). The price customers see should not jump around, so
// the rate in use changes only when the market moves more than
// CASHFREE_FX_THRESHOLD_PCT (default 3 %). It is kept in data/fx-rate.json, so
// a restart keeps the same price, and when Frankfurter cannot be reached the
// last rate stays in use.
//
// Only new subscriptions get a new price: a Cashfree subscription's amount
// is fixed when the customer approves it.
import fs from 'fs'
import path from 'path'
import { DATA_DIR } from '../utils/paths.js'
import { writeFileAtomicSync } from '../utils/atomicWrite.js'
import { setUsdInrRate } from './cashfree.js'

const FILE = path.join(DATA_DIR, 'fx-rate.json')
const SOURCE = 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR'

/** A believable USD → INR rate, or null. */
export const saneRate = (r) => (Number.isFinite(r) && r > 30 && r < 300 ? Math.round(r * 100) / 100 : null)

/** The rate to use: the one in use unless the market moved more than thresholdPct. */
export function nextRate(current, market, thresholdPct = 3) {
    if (!saneRate(market)) return current || null
    if (!current) return saneRate(market)
    return Math.abs(market - current) / current * 100 > thresholdPct ? saneRate(market) : current
}

/** Ask Frankfurter for 1 USD in rupees. */
export async function fetchUsdInr(fetchImpl = globalThis.fetch) {
    // CASHFREE_TEST_FX_URL: a fake rate source for the tests; never in production
    const url = process.env.CASHFREE_TEST_FX_URL && process.env.NODE_ENV !== 'production' ? process.env.CASHFREE_TEST_FX_URL : SOURCE
    const res = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) })
    if (!res.ok) throw new Error(`exchange rate: HTTP ${res.status}`)
    const rate = saneRate(Number((await res.json())?.rates?.INR))
    if (!rate) throw new Error('exchange rate: no believable USD → INR rate in the answer')
    return rate
}

function load() {
    try {
        const d = JSON.parse(fs.readFileSync(FILE, 'utf8'))
        return saneRate(d.rate) ? d : null
    } catch { return null }
}

function save(d) {
    try { fs.mkdirSync(DATA_DIR, { recursive: true }); writeFileAtomicSync(FILE, JSON.stringify(d, null, 2)) }
    catch (e) { console.error(`[Pricing] could not save the exchange rate: ${e.message}`) }
}

/** One check: read the market rate, change the rate in use if it moved enough. */
export async function refreshRate({ fetchImpl, thresholdPct = Number(process.env.CASHFREE_FX_THRESHOLD_PCT) || 3, now = Date.now() } = {}) {
    const stored = load()
    const market = await fetchUsdInr(fetchImpl)
    const rate = nextRate(stored?.rate, market, thresholdPct)
    const changed = rate !== stored?.rate
    save({ rate, market, checkedAt: new Date(now).toISOString(), changedAt: changed ? new Date(now).toISOString() : stored?.changedAt || null })
    setUsdInrRate(rate)
    if (changed) console.log(`[Pricing] USD → INR rate for the rupee price: ${stored?.rate ? `${stored.rate} → ` : ''}${rate} (market ${market})`)
    return { rate, market, changed }
}

/** Use the saved rate now, then check the market soon after start and every 12 hours. */
export function startFxRefresh({ everyMs = 12 * 3600e3 } = {}) {
    if (String(process.env.CASHFREE_INR_FROM_USD || '').toLowerCase() !== 'true') return null
    const saved = load()
    if (saved) setUsdInrRate(saved.rate)
    const run = () => refreshRate().catch(e => console.error(`[Pricing] ${e.message} — the rupee price stays as it is`))
    const first = setTimeout(run, 5e3)
    const timer = setInterval(run, everyMs)
    first.unref?.(); timer.unref?.()
    return timer
}
