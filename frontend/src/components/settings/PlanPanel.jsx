import { useState } from 'react'
import { Key, Server, RefreshCw, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'
import { useToast } from '../ToastProvider'
import { json } from '../../utils/useList'
import { useAsk } from '../ui/Dialog'
import CopyButton from '../ui/CopyButton'
import LoadError from '../ui/LoadError'

const day = (iso) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
const Line = ({ label, children }) => <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-white/[0.06] py-2.5 last:border-0"><dt className="text-xs text-slate-400">{label}</dt><dd className="text-sm font-semibold text-white text-right min-w-0 break-words">{children}</dd></div>

function Usage({ label, used, max }) {
    const limited = max != null && max !== '' && max >= 0 && max < 9999,   // 9999: unlimited
        pct = !limited ? 0 : max ? Math.min(100, used / max * 100) : 100
    return (
        <div>
            <div className="flex justify-between gap-3 text-sm"><span className="text-slate-300">{label}</span><span className="font-semibold text-white">{used} {limited ? `of ${max}` : '· no limit'}</span></div>
            {limited && <div role="progressbar" aria-label={label} aria-valuenow={used} aria-valuemin={0} aria-valuemax={max} className="mt-1.5 h-2 rounded-full bg-white/[0.07] overflow-hidden"><div className={`h-full rounded-full ${used >= max ? 'bg-amber-400' : 'bg-blue-500'}`} style={{ width: `${pct}%` }} /></div>}
            {limited && used >= max && <p className="mt-1 text-[11px] text-amber-200">The limit is reached.</p>}
        </div>
    )
}

// Plan, billing and limits. `license`: useList('/api/license/status')
export default function PlanPanel({ mode, license, isSuperAdmin, onUpgrade }) {
    const { toast } = useToast()
    const [ask, question] = useAsk()
    const [busy, setBusy] = useState(false)
    const [key, setKey] = useState('')
    const [error, setError] = useState('')
    const l = license.data
    if (!l) return license.error ? <LoadError what="Could not load your plan" error={license.error} onRetry={license.reload} busy={license.loading} /> : <p className="flex items-center gap-2 py-10 justify-center text-sm text-slate-500"><Loader2 className="w-5 h-5 animate-spin text-blue-400" />Loading your plan…</p>
    const saas = mode === 'saas'
    const canUpgrade = l.planCode === 'FREE' || l.plan === 'Free Tier' || !!l.trial?.daysLeft   // also while the trial runs

    const cancel = async () => {
        if (!await ask({ title: 'Cancel Pro?', text: l.paymentStatus === 'past_due' ? 'The last payment failed, so nothing is paid ahead: the workspace is on Free at once. Nothing is deleted.' : 'It stops renewing. Pro stays until the end of the period you already paid for; then the workspace is on Free. Nothing is deleted.', confirm: 'Cancel subscription', danger: true })) return
        setBusy(true)
        try { const j = await json(await apiFetch('/api/cashfree/cancel', { method: 'POST', body: '{}' })); toast({ title: 'Subscription cancelled', message: j.message, type: 'success' }); license.reload() }
        catch (e) { toast({ title: 'Not cancelled', message: e.message, type: 'error' }) }
        setBusy(false)
    }
    const activate = async (e) => {
        e.preventDefault(); setBusy(true); setError('')
        try { const d = await json(await apiFetch('/api/license/activate', { method: 'POST', body: JSON.stringify({ licenseKey: key.trim() }) })); toast({ title: 'License active', message: `Plan: ${d.plan}`, type: 'success' }); setKey(''); license.reload() }
        catch (err) { setError(err.message) }
        setBusy(false)
    }

    return (
        <div className="grid lg:grid-cols-2 gap-5 items-start">
            {question}
            <section className="kz-card p-5">
                <div className="flex items-center gap-3"><Key className="w-5 h-5 text-blue-300" /><h2 className="flex-1 text-base font-semibold text-white">{saas ? 'Your plan' : 'License of this server'}</h2>
                    <button type="button" onClick={license.reload} disabled={license.loading} className="kz-btn-ghost !py-1.5 !px-2" aria-label="Refresh"><RefreshCw className={`w-3.5 h-3.5 ${license.loading ? 'animate-spin' : ''}`} /></button></div>
                {license.error && <LoadError className="mt-3" what="Could not refresh it" error={license.error} onRetry={license.reload} busy={license.loading} />}
                <dl className="mt-3">
                    <Line label="Plan">{l.plan}</Line>
                    <Line label="Status">{l.status === 'active' ? <span className="inline-flex items-center gap-1.5 text-emerald-300"><CheckCircle2 className="w-4 h-4" />Active</span> : <span className="inline-flex items-center gap-1.5 text-amber-200"><AlertTriangle className="w-4 h-4" />{l.status === 'expired' ? 'Expired — the Free limits apply' : 'No license'}</span>}</Line>
                    {l.autoRenew ? <Line label="Billing">{l.expiresAt ? `Renews ${day(l.expiresAt)}` : `Renews ${l.billingCycle === 'halfyearly' ? 'every 6 months' : l.billingCycle || 'monthly'}`}</Line>
                        : l.expiresAt ? <Line label={l.status === 'expired' ? 'Ended' : l.trial?.daysLeft ? 'Trial ends' : l.prepaid ? 'Paid until' : 'Ends'}>{day(l.expiresAt)}</Line>
                            : saas && <Line label="Ends">Never — Free stays free</Line>}
                    {!saas && l.systemId && <Line label="System ID"><span className="inline-flex items-center gap-2"><code className="font-mono text-xs break-all">{l.systemId}</code><CopyButton text={l.systemId} ariaLabel="Copy the system ID" /></span></Line>}
                </dl>
                {saas && (
                    <div className="mt-4 space-y-3">
                        {l.paymentStatus === 'past_due' && <p role="alert" className="rounded-xl border border-amber-400/25 bg-amber-500/[0.07] p-3 text-xs text-amber-200">A payment failed — Cashfree will try again. Keep enough balance on the UPI account or card, or Pro ends after the retries.</p>}
                        {canUpgrade && (<>
                            <div className="flex flex-wrap gap-2">
                                <button type="button" onClick={onUpgrade} className="kz-btn-primary !py-2.5">Upgrade to Pro</button>
                                <a href="mailto:trenddecoded769@gmail.com" className="kz-btn-ghost !py-2.5">Enterprise: contact sales</a>
                            </div>
                            <p className="text-xs text-slate-400">Pro: 10 clusters, 50 nodes, 5 members. Paid through Cashfree: UPI Autopay or card in rupees, or an international card in US dollars.</p>
                        </>)}
                        {l.billingProvider === 'cashfree' && !l.autoRenew && l.expiresAt && (
                            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
                                <p className="text-sm font-semibold text-white">{l.daysLeft <= 14 ? `Pro ends in ${l.daysLeft} day${l.daysLeft === 1 ? '' : 's'} — renew to keep it.` : `Pro is paid until ${day(l.expiresAt)}.`}</p>
                                <p className="mt-1 text-xs text-slate-400">{l.prepaid ? 'Paid once — it does not renew by itself. ' : 'Your subscription is cancelled. '}Renew any time: the new period starts when this one ends, so you never lose days.</p>
                                <button type="button" onClick={onUpgrade} className="mt-3 kz-btn-primary !py-2 !text-xs">Renew Pro</button>
                            </div>
                        )}
                        {l.billingProvider === 'cashfree' && l.autoRenew && <button type="button" onClick={cancel} disabled={busy} className="kz-btn-ghost !py-2 !text-xs !text-red-300">{busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}Cancel subscription</button>}
                    </div>
                )}
            </section>
            <div className="space-y-5">
                <section className="kz-card p-5 space-y-4">
                    <div className="flex items-center gap-3"><Server className="w-5 h-5 text-blue-300" /><h2 className="text-base font-semibold text-white">Used</h2></div>
                    <Usage label="Clusters" used={l.activeClustersCount} max={l.maxClusters} />
                    <Usage label="Nodes" used={l.activeNodesCount} max={l.maxNodes} />
                </section>
                {!saas && (
                    <section className="kz-card p-5">
                        <h2 className="text-base font-semibold text-white">Activate a license key</h2>
                        {isSuperAdmin ? (
                            <form onSubmit={activate} className="mt-3 space-y-2">
                                <label htmlFor="lic-key" className="text-xs text-slate-400">The license is for the whole server. Paste the key made for the system ID shown here.</label>
                                <textarea id="lic-key" className="kz-input font-mono !text-xs min-h-[84px]" value={key} onChange={e => setKey(e.target.value)} placeholder="eyJhbGciOiJSUzI1Ni…" spellCheck={false} autoComplete="off" />
                                {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
                                <button type="submit" disabled={busy || !key.trim()} className="kz-btn-primary !py-2 !text-xs">{busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}Activate</button>
                            </form>
                        ) : <p className="mt-2 text-xs text-slate-400">Only the server's super admin can activate a key — it applies to every workspace on it.</p>}
                    </section>
                )}
            </div>
        </div>
    )
}
