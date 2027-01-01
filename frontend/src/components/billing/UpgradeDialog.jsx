import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, Loader2, Zap, ShieldCheck } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'
import useBackdropClose from '../ui/useBackdropClose'
import { json } from '../../utils/useList'
import LoadError from '../ui/LoadError'
import { savedCoupon, rememberCoupon, forgetCoupon } from '../../utils/coupon'

// Buying Pro with Cashfree Subscriptions: the customer approves a mandate
// (UPI Autopay or card in rupees, an international card in dollars) on
// Cashfree's page once; Cashfree then charges every
// month or year by itself. Back from Cashfree, Settings confirms the
// subscription with the server (?cf_sub=…, see useCashfreeReturn).
const SDK = 'https://sdk.cashfree.com/js/v3/cashfree.js'
let loading = null
function loadCashfree() {
    if (window.Cashfree) return Promise.resolve(window.Cashfree)
    loading ||= new Promise((resolve, reject) => {
        const s = document.createElement('script')
        s.src = SDK; s.async = true
        s.onload = () => { if (window.Cashfree) return resolve(window.Cashfree); loading = null; reject(new Error('Cashfree did not load — try again')) }
        s.onerror = () => { loading = null; reject(new Error('Could not reach Cashfree — check your connection or ad blocker')) }
        document.head.appendChild(s)
    })
    return loading
}

export const formatPrice = (n, currency = 'INR') =>
    new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, maximumFractionDigits: n % 1 ? 2 : 0 }).format(n)

/** Rupees for visitors in India, dollars elsewhere — of the currencies this server sells in. */
export function defaultCurrency(currencies = []) {
    if (currencies.length < 2) return currencies[0] || 'INR'
    let inIndia = false
    try { inIndia = /^Asia\/(Kolkata|Calcutta)$/.test(Intl.DateTimeFormat().resolvedOptions().timeZone) } catch { }
    return inIndia && currencies.includes('INR') ? 'INR' : currencies.includes('USD') ? 'USD' : currencies[0]
}

const CURRENCY_LABEL = { INR: '₹ Rupees', USD: '$ US dollars' }

// billing periods, in the order shown; months: for the saving against paying monthly
export const CYCLES = [
    { key: 'monthly', label: 'Monthly', per: 'month', months: 1 },
    { key: 'halfyearly', label: '6 months', per: '6 months', months: 6 },
    { key: 'yearly', label: 'Yearly', per: 'year', months: 12 },
]
/** Percent saved against paying monthly for the same months, or 0. */
export const savingPct = (prices, c) => {
    const months = CYCLES.find(x => x.key === c)?.months || 1
    return months > 1 && prices.monthly && prices[c] < prices.monthly * months ? Math.round((1 - prices[c] / (prices.monthly * months)) * 100) : 0
}

const inputCls = 'w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-sky-500/50'

export default function UpgradeDialog({ onClose, onUpgraded, initialCycle = 'monthly', initialCurrency = null }) {
    const [options, setOptions] = useState(null)
    const [cycle, setCycle] = useState(initialCycle)
    const [currency, setCurrency] = useState(initialCurrency)
    const [phone, setPhone] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState(null)
    // promo code: what is typed, and the one applied ({ code, pct, prices })
    const [promoOpen, setPromoOpen] = useState(false)
    const [promo, setPromo] = useState('')
    const [applied, setApplied] = useState(null)
    const [promoError, setPromoError] = useState(null)
    const [promoBusy, setPromoBusy] = useState(false)
    const backdrop = useBackdropClose(onClose, { keepOpen: () => busy || !!phone })

    const applyPromo = async (code, { quiet = false } = {}) => {
        if (!code?.trim()) return
        setPromoBusy(true); setPromoError(null)
        try {
            const r = await apiFetch(`/api/cashfree/coupon?code=${encodeURIComponent(code.trim())}`)
            const j = await r.json().catch(() => ({}))
            if (!r.ok) throw new Error(j.error || 'This promo code is not valid.')
            setApplied(j); rememberCoupon(j.code); setPromoOpen(false)
        } catch (e) {
            setApplied(null)
            if (quiet) forgetCoupon()          // a saved code that no longer works: drop it quietly
            else setPromoError(e.message)
        } finally { setPromoBusy(false) }
    }
    // a code from a launch link
    useEffect(() => { const c = savedCoupon(); if (c) { setPromo(c); applyPromo(c, { quiet: true }) } }, [])

    const [loadError, setLoadError] = useState(null)
    const loadOptions = async () => {
        setLoadError(null)
        try { setOptions(await json(await apiFetch('/api/cashfree/options'))) } catch (e) { setLoadError(e.message) }
    }
    useEffect(() => { loadOptions() }, [])
    // the browser's Back button from Cashfree's page brings this page back as it was: waiting
    useEffect(() => {
        const back = (e) => { if (e.persisted) setBusy(false) }
        window.addEventListener('pageshow', back)
        return () => window.removeEventListener('pageshow', back)
    }, [])
    useEffect(() => {
        const key = (e) => { if (e.key === 'Escape' && !busy) onClose() }
        window.addEventListener('keydown', key)
        return () => window.removeEventListener('keydown', key)
    }, [busy, onClose])

    const currencies = options?.currencies || []
    const cur = currencies.includes(currency) ? currency : defaultCurrency(currencies)
    const listPrices = options?.prices?.[cur] || {}
    const prices = applied?.prices?.[cur] || listPrices      // with the promo code, if one is applied
    const cycles = CYCLES.filter(c => prices[c.key])
    const cyc = prices[cycle] ? cycle : (cycles[0]?.key || 'monthly')
    const amount = prices[cyc]
    const money = (n) => formatPrice(n, cur)
    const perLabel = (c) => CYCLES.find(x => x.key === c)?.per || 'month'
    const prepaid = (c) => (options?.prepaid?.[cur] || []).includes(c)

    const start = async () => {
        setBusy(true); setError(null)
        try {
            const r = await apiFetch('/api/cashfree/checkout', { method: 'POST', body: JSON.stringify({ cycle: cyc, currency: cur, phone, amount, ...(applied ? { coupon: applied.code } : {}) }) })
            const j = await r.json().catch(() => ({}))
            // the rupee price moved with the exchange rate: show the new one, the customer decides
            if (r.status === 409 && j.priceChanged) { await loadOptions(); if (applied) await applyPromo(applied.code); throw new Error(`${j.error} New price: ${formatPrice(j.amount, j.currency)}.`) }
            if (j.couponInvalid) { setApplied(null); forgetCoupon() }
            if (!r.ok) throw new Error(j.error || 'Could not start the checkout')
            if (j.mock) { onUpgraded?.(); onClose(); return }
            const Cashfree = await loadCashfree()
            const cf = Cashfree({ mode: j.mode === 'production' ? 'production' : 'sandbox' })
            // this tab goes to Cashfree and comes back to Settings (return_url)
            const result = j.kind === 'order'
                ? await cf.checkout({ paymentSessionId: j.paymentSessionId, redirectTarget: '_self' })      // paid once
                : await cf.subscriptionsCheckout({ subsSessionId: j.subsSessionId, redirectTarget: '_self' })
            if (result?.error) throw new Error(result.error.message || 'Cashfree could not open the checkout')
        } catch (e) {
            setError(e.message)
            setBusy(false)
        }
    }

    return createPortal(
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" {...backdrop}>
            <div className="glass w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-white/10" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Upgrade to Pro">
                <div className="flex items-start gap-3 p-5 border-b border-white/5">
                    <Zap className="w-5 h-5 text-sky-300 mt-0.5" />
                    <div className="flex-1">
                        <h3 className="text-white font-black">Upgrade to Pro</h3>
                        <p className="text-xs text-slate-400 mt-0.5">{currencies.length > 1 ? 'Pay in rupees (UPI, card, net banking) or US dollars (international card). ' : currencies[0] === 'INR' ? 'Pay in rupees: UPI, card or net banking. ' : currencies[0] === 'USD' ? 'Pay in US dollars with an international card. ' : ''}Cancel any time — Pro stays until the end of the period you paid for.</p>
                    </div>
                    <button onClick={onClose} className="text-slate-500 hover:text-white" aria-label="Close"><X className="w-5 h-5" /></button>
                </div>

                <div className="p-5 space-y-4">
                    {!options && loadError ? <LoadError what="Could not load the prices" error={loadError} onRetry={loadOptions} /> : !options ? (
                        <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>
                    ) : !options.available ? (
                        <p className="text-sm text-slate-300">Online payment is not set up on this server yet. Write to <a className="text-sky-300 underline" href="mailto:trenddecoded769@gmail.com">trenddecoded769@gmail.com</a> to upgrade.</p>
                    ) : (
                        <>
                            {currencies.length > 1 && (
                                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Currency">
                                    {currencies.map(c => (
                                        <button key={c} type="button" role="radio" aria-checked={cur === c} onClick={() => { setCurrency(c); setError(null) }}
                                            className={`rounded-xl border px-3 py-2 text-sm font-bold transition-colors ${cur === c ? 'border-sky-400/60 bg-sky-500/10 text-white' : 'border-white/10 bg-white/[0.03] text-slate-400 hover:border-white/20'}`}>
                                            {CURRENCY_LABEL[c] || c}
                                        </button>
                                    ))}
                                </div>
                            )}

                            {cycles.length > 1 ? (
                                <div className={`grid gap-2 ${cycles.length > 2 ? 'grid-cols-3' : 'grid-cols-2'}`} role="radiogroup" aria-label="Billing period">
                                    {cycles.map(({ key: c, label }) => (
                                        <button key={c} type="button" role="radio" aria-checked={cyc === c} onClick={() => setCycle(c)}
                                            className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${cyc === c ? 'border-sky-400/60 bg-sky-500/10' : 'border-white/10 bg-white/[0.03] hover:border-white/20'}`}>
                                            <div className="text-[10px] font-black uppercase tracking-widest text-slate-400">{label}</div>
                                            <div className="text-white font-bold">{money(prices[c])}{applied && listPrices[c] !== prices[c] && <span className="ml-1.5 text-[11px] text-slate-500 line-through font-medium">{money(listPrices[c])}</span>}</div>
                                            <div className="text-[11px] text-slate-500">
                                                /{perLabel(c)}
                                                {savingPct(prices, c) > 0 && <span className="ml-1 text-emerald-400 font-semibold">save {savingPct(prices, c)}%</span>}
                                            </div>
                                            {cycles.length > 1 && <div className="text-[10px] text-slate-500 mt-0.5">{prepaid(c) ? 'Pay once' : 'Auto-renews'}</div>}
                                        </button>
                                    ))}
                                </div>
                            ) : amount ? (
                                <div className="text-white font-bold text-2xl">{money(amount)}<span className="text-slate-500 text-sm font-medium"> /{perLabel(cyc)}</span>{applied && listPrices[cyc] !== amount && <span className="ml-2 text-sm text-slate-500 line-through font-medium">{money(listPrices[cyc])}</span>}</div>
                            ) : null}

                            {applied ? (
                                <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2">
                                    <span className="text-[12px] text-emerald-200"><b>{applied.code}</b> — {applied.pct}% off{prepaid(cyc) ? ' this payment' : ' for as long as you stay subscribed'}</span>
                                    <button type="button" onClick={() => { setApplied(null); forgetCoupon() }} className="text-[11px] text-slate-400 hover:text-white underline">Remove</button>
                                </div>
                            ) : promoOpen ? (
                                <div>
                                    <div className="flex gap-2">
                                        <input className={inputCls} placeholder="Promo code" value={promo} autoFocus aria-label="Promo code"
                                            onChange={e => { setPromo(e.target.value); setPromoError(null) }} onKeyDown={e => { if (e.key === 'Enter') applyPromo(promo) }} />
                                        <button type="button" onClick={() => applyPromo(promo)} disabled={promoBusy || !promo.trim()} className="kz-btn-ghost !px-4 !rounded-xl disabled:opacity-50">
                                            {promoBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Apply'}
                                        </button>
                                    </div>
                                    {promoError && <p className="text-[11px] text-rose-300 mt-1" role="alert">{promoError}</p>}
                                </div>
                            ) : (
                                <button type="button" onClick={() => setPromoOpen(true)} className="text-[12px] text-sky-300 hover:text-sky-200 underline">Have a promo code?</button>
                            )}

                            {cur === 'INR' && options.inrFollowsUsd?.discountPct > 0 && (
                                <p className="text-[11px] text-emerald-300/90">India price — {options.inrFollowsUsd.discountPct}% lower than the international price.</p>
                            )}
                            <p className="text-[11px] text-slate-400">
                                {prepaid(cyc)
                                    ? `One payment of ${money(amount)} by UPI, card or net banking — Pro for ${cyc === 'yearly' ? '12' : '6'} months. It does not renew by itself: Settings reminds you before it ends, and renewing early never loses days.`
                                    : cur === 'INR'
                                        ? 'Approve UPI Autopay or a card mandate once; Cashfree charges every month. Cancel any time.'
                                        : 'Approve an international card once; Cashfree charges every period. Cancel any time.'}
                            </p>

                            <label className="block">
                                <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">Mobile number</span>
                                <input className={inputCls} type="tel" inputMode="tel" autoComplete="tel" placeholder={cur === 'INR' ? '98765 43210' : '+1 415 555 0100'} value={phone}
                                    onChange={e => setPhone(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !busy) start() }} />
                                <span className="block text-[11px] text-slate-500 mt-1">
                                    {cur === 'INR' ? 'Indian mobile number.' : 'With your country code.'} Cashfree sends the payment notices to it.
                                </span>
                            </label>

                            {options.mode === 'sandbox' && (
                                <p className="text-[11px] text-amber-300/90">Test mode (Cashfree sandbox): no real money is charged.</p>
                            )}
                            {error && <p className="text-sm text-rose-300" role="alert">{error}</p>}

                            <button onClick={start} disabled={busy || !phone.trim()} className="kz-btn-light w-full !py-3 !rounded-xl disabled:opacity-50">
                                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : `Continue to payment${amount ? ` · ${money(amount)}` : ''}`}
                            </button>
                            <p className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
                                <ShieldCheck className="w-3.5 h-3.5" /> Payments by Cashfree. KubeEZ never sees your card or UPI details.
                            </p>
                            <p className="text-center text-[11px] text-slate-500">
                                By paying you agree to the <a className="underline hover:text-slate-300" href="/terms" target="_blank" rel="noopener">Terms</a> and
                                the <a className="underline hover:text-slate-300" href="/refund-policy" target="_blank" rel="noopener">Refund and Cancellation Policy</a>.
                            </p>
                        </>
                    )}
                </div>
            </div>
        </div>,
        document.body
    )
}

/**
 * Back from Cashfree's page (Settings?cf_sub=…): ask the server to read the
 * subscription now. Resolves to { ok, status, plan } or { ok: false, error }.
 */
export async function confirmCashfreeReturn(ref) {
    try {
        // a subscription id, or { orderId } for a one-time payment
        const body = typeof ref === 'object' && ref ? { orderId: ref.orderId } : { subscriptionId: ref }
        const r = await apiFetch('/api/cashfree/confirm', { method: 'POST', body: JSON.stringify(body) })
        const j = await r.json().catch(() => ({}))
        return r.ok ? { ok: true, ...j } : { ok: false, error: j.error || 'Could not check the payment' }
    } catch (e) {
        return { ok: false, error: e.message }
    }
}
