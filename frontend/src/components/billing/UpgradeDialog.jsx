import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, Loader2, Zap, ShieldCheck } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'
import useBackdropClose from '../ui/useBackdropClose'

// Buying Pro with Cashfree Subscriptions: the customer approves a mandate
// (UPI Autopay or card) on Cashfree's page once; Cashfree then charges every
// month or year by itself. Back from Cashfree, Settings confirms the
// subscription with the server (?cf_sub=…, see useCashfreeReturn).
const SDK = 'https://sdk.cashfree.com/js/v3/cashfree.js'
let loading = null
function loadCashfree() {
    if (window.Cashfree) return Promise.resolve(window.Cashfree)
    loading ||= new Promise((resolve, reject) => {
        const s = document.createElement('script')
        s.src = SDK; s.async = true
        s.onload = () => (window.Cashfree ? resolve(window.Cashfree) : reject(new Error('Cashfree did not load')))
        s.onerror = () => { loading = null; reject(new Error('Could not reach Cashfree — check your connection or ad blocker')) }
        document.head.appendChild(s)
    })
    return loading
}

export const formatInr = (n) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: n % 1 ? 2 : 0 }).format(n)

const inputCls = 'w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-sky-500/50'

export default function UpgradeDialog({ onClose, onUpgraded, initialCycle = 'monthly' }) {
    const [options, setOptions] = useState(null)
    const [cycle, setCycle] = useState(initialCycle)
    const [phone, setPhone] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState(null)
    const backdrop = useBackdropClose(onClose, { keepOpen: () => busy || !!phone })

    useEffect(() => {
        apiFetch('/api/cashfree/options').then(r => r.ok ? r.json() : null).then(o => {
            setOptions(o || { available: false, prices: {} })
            if (o && !o.prices?.yearly) setCycle('monthly')
        }).catch(() => setOptions({ available: false, prices: {} }))
    }, [])

    const prices = options?.prices || {}
    const amount = prices[cycle]

    const start = async () => {
        setBusy(true); setError(null)
        try {
            const r = await apiFetch('/api/cashfree/checkout', { method: 'POST', body: JSON.stringify({ cycle, phone }) })
            const j = await r.json().catch(() => ({}))
            if (!r.ok) throw new Error(j.error || 'Could not start the checkout')
            if (j.mock) { onUpgraded?.(); onClose(); return }
            const Cashfree = await loadCashfree()
            const cf = Cashfree({ mode: j.mode === 'production' ? 'production' : 'sandbox' })
            // this tab goes to Cashfree and comes back to Settings (return_url)
            const result = await cf.subscriptionsCheckout({ subsSessionId: j.subsSessionId, redirectTarget: '_self' })
            if (result?.error) throw new Error(result.error.message || 'Cashfree could not open the checkout')
        } catch (e) {
            setError(e.message)
            setBusy(false)
        }
    }

    return createPortal(
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" {...backdrop}>
            <div className="glass w-full max-w-md rounded-2xl border border-white/10" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Upgrade to Pro">
                <div className="flex items-start gap-3 p-5 border-b border-white/5">
                    <Zap className="w-5 h-5 text-sky-300 mt-0.5" />
                    <div className="flex-1">
                        <h3 className="text-white font-black">Upgrade to Pro</h3>
                        <p className="text-xs text-slate-400 mt-0.5">Approve automatic payments once with UPI Autopay or a card. Cancel any time — Pro stays until the end of the period you paid for.</p>
                    </div>
                    <button onClick={onClose} className="text-slate-500 hover:text-white" aria-label="Close"><X className="w-5 h-5" /></button>
                </div>

                <div className="p-5 space-y-4">
                    {!options ? (
                        <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>
                    ) : !options.available ? (
                        <p className="text-sm text-slate-300">Online payment is not set up on this server yet. Write to <a className="text-sky-300 underline" href="mailto:trenddecoded769@gmail.com">trenddecoded769@gmail.com</a> to upgrade.</p>
                    ) : (
                        <>
                            {prices.yearly ? (
                                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Billing period">
                                    {['monthly', 'yearly'].map(c => (
                                        <button key={c} type="button" role="radio" aria-checked={cycle === c} onClick={() => setCycle(c)}
                                            className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${cycle === c ? 'border-sky-400/60 bg-sky-500/10' : 'border-white/10 bg-white/[0.03] hover:border-white/20'}`}>
                                            <div className="text-[10px] font-black uppercase tracking-widest text-slate-400">{c === 'monthly' ? 'Monthly' : 'Yearly'}</div>
                                            <div className="text-white font-bold">{formatInr(prices[c])}<span className="text-slate-500 text-xs font-medium">/{c === 'monthly' ? 'month' : 'year'}</span></div>
                                        </button>
                                    ))}
                                </div>
                            ) : amount ? (
                                <div className="text-white font-bold text-2xl">{formatInr(amount)}<span className="text-slate-500 text-sm font-medium"> /month</span></div>
                            ) : null}

                            <label className="block">
                                <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">Mobile number</span>
                                <input className={inputCls} type="tel" inputMode="tel" autoComplete="tel" placeholder="98765 43210" value={phone}
                                    onChange={e => setPhone(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !busy) start() }} />
                                <span className="block text-[11px] text-slate-500 mt-1">Indian mobile number. Cashfree sends the payment notices to it.</span>
                            </label>

                            {options.mode === 'sandbox' && (
                                <p className="text-[11px] text-amber-300/90">Test mode (Cashfree sandbox): no real money is charged.</p>
                            )}
                            {error && <p className="text-sm text-rose-300" role="alert">{error}</p>}

                            <button onClick={start} disabled={busy || !phone.trim()} className="kz-btn-light w-full !py-3 !rounded-xl disabled:opacity-50">
                                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : `Continue to payment${amount ? ` · ${formatInr(amount)}` : ''}`}
                            </button>
                            <p className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
                                <ShieldCheck className="w-3.5 h-3.5" /> Payments by Cashfree. KubeEZ never sees your card or UPI details.
                            </p>
                            <p className="text-center text-[11px] text-slate-500">
                                By subscribing you agree to the <a className="underline hover:text-slate-300" href="/terms" target="_blank" rel="noopener">Terms</a> and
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
export async function confirmCashfreeReturn(subscriptionId) {
    try {
        const r = await apiFetch('/api/cashfree/confirm', { method: 'POST', body: JSON.stringify({ subscriptionId }) })
        const j = await r.json().catch(() => ({}))
        return r.ok ? { ok: true, ...j } : { ok: false, error: j.error || 'Could not check the payment' }
    } catch (e) {
        return { ok: false, error: e.message }
    }
}
