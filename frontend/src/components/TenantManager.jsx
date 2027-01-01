import { useState, useMemo } from 'react'
import { useToast } from './ToastProvider'
import { apiFetch, useAuth } from '../context/AuthContext'
import { useList, json } from '../utils/useList'
import LoadError from './ui/LoadError'
import FormDialog, { Field } from './ui/FormDialog'
import { useAsk } from './ui/Dialog'
import { money, day } from './admin/format'
import { Loader2, CheckCircle2, ShieldOff, Edit3, CreditCard, ExternalLink, Trash2, Search, RefreshCw, AlertTriangle } from 'lucide-react'

const EMPTY_BILLING = { amount: '', cycle: 'monthly', currency: 'USD', paymentLink: '', notes: '', renewsAt: '' }
// choosing a plan fills in its usual limits (9999 = unlimited)
const PRESETS = {
    FREE: { maxClusters: 1, maxNodes: 5, maxMembers: 1 },
    PRO: { maxClusters: 10, maxNodes: 50, maxMembers: 5 },
    ENTERPRISE: { maxClusters: 9999, maxNodes: 9999, maxMembers: 9999 }
}
const ROLE = {
    superadmin: ['Super Admin', 'text-purple-300 border-purple-500/30'], admin: ['Admin', 'text-blue-300 border-blue-500/30'],
    operator: ['Operator', 'text-emerald-300 border-emerald-500/30'], viewer: ['Viewer', 'text-slate-400 border-slate-500/30']
}
const planOf = (u) => String(u.subscription?.plan || 'FREE').toUpperCase()
// a renewing Cashfree subscription sets the plan itself
const renewing = (u) => !!u.subscription?.cashfreeSubscriptionId && ['active', 'past_due'].includes(u.subscription.paymentStatus) && planOf(u) !== 'FREE'
const many = (n) => n >= 9999 ? '∞' : n

const Badge = ({ cls, children }) => <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-bold border ${cls}`}>{children}</span>
function Person({ u, owner }) {
    const [label, cls] = ROLE[u.role] || ['Custom role', 'text-slate-300 border-slate-500/30']
    return (
        <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-white break-all">{u.username}</span>
                <Badge cls={cls}>{label}</Badge>
                {owner && <Badge cls="text-slate-400 border-white/10">Owner</Badge>}
                {u.isSuspended && <Badge cls="text-red-300 border-red-500/30"><ShieldOff className="w-3 h-3" /> Suspended</Badge>}
            </div>
            <div className="text-xs text-slate-500 break-all">{u.email || 'No email'}</div>
        </div>
    )
}

/** Every workspace on this server: its owner (who holds the plan) and its members. */
export default function TenantManager() {
    const { user: me } = useAuth()
    const { toast } = useToast()
    const list = useList('/api/superadmin/users')
    const [editing, setEditing] = useState(null)
    const [busy, setBusy] = useState(null)
    const [q, setQ] = useState('')
    const [ask, question] = useAsk()

    const workspaces = useMemo(() => {
        const groups = {}
        for (const u of Array.isArray(list.data) ? list.data : []) (groups[u.orgId || u.id] ||= []).push(u)
        return Object.entries(groups).map(([orgId, people]) => {
            const owner = people.find(u => u.isOwner) || people[0]
            return { orgId, owner, members: people.filter(u => u !== owner) }
        }).sort((a, b) => b.members.length - a.members.length || a.owner.username.localeCompare(b.owner.username))
    }, [list.data])
    const words = q.trim().toLowerCase()
    const shown = words ? workspaces.filter(w => [w.orgId, w.owner, ...w.members].some(u => (typeof u === 'string' ? u : `${u.username} ${u.email || ''}`).toLowerCase().includes(words))) : workspaces

    const call = async (u, method, path, body) => {
        setBusy(u.id)
        try {
            const d = await json(await apiFetch(`/api/superadmin/users/${u.id}${path}`, { method, body: JSON.stringify(body || {}) }))
            toast({ title: 'Done', message: d.message, type: 'success' })
            list.reload()
        } catch (e) { toast({ title: 'Nothing was changed', message: e.message, type: 'error' }) } finally { setBusy(null) }
    }
    const toggle = async (u, members = 0) => {
        const on = u.isSuspended
        if (await ask(on ? { title: `Activate ${u.username}?`, text: 'They can sign in again.', confirm: 'Activate' }
            : { title: `Suspend ${u.username}?`, text: `They are signed out now and cannot sign in until you activate the account.${members ? ` The other ${members === 1 ? 'person' : `${members} people`} in the workspace can still sign in — suspend them one by one.` : ''}\nClusters keep running, and KubeEZ goes on watching them.`, confirm: 'Suspend', danger: true })) call(u, 'PUT', '/status', { isSuspended: !on })
    }
    const remove = async (u, w) => {
        const n = w?.members.length || 0, c = (w && u.clusters) || 0
        const whole = n || c
        const a = await ask(whole ? {
            title: `Delete the workspace of ${u.username}?`, confirm: 'Delete the workspace', danger: true,
            text: `Deleted for good: ${n + 1} account${n ? 's' : ''}, and what KubeEZ holds about ${c} cluster${c === 1 ? '' : 's'} (logins, settings, history). The clusters themselves keep running on their servers.\nTo only lock the workspace, suspend it instead.`,
            reason: { label: `Type ${u.username} to confirm`, placeholder: u.username }
        } : { title: `Delete ${u.username}?`, text: 'The account is deleted for good.', confirm: 'Delete', danger: true })
        if (!a) return
        if (whole && a.reason !== u.username) return toast({ title: 'Nothing was deleted', message: 'The name does not match.', type: 'error' })
        call(u, 'DELETE', '', whole ? { workspace: true } : {})
    }

    const actions = (u, w) => {
        const wait = busy === u.id, self = u.id === me?.id
        return (
            <div className="flex items-center gap-2 shrink-0">
                {w && <button type="button" onClick={() => setEditing(u)} disabled={wait} className="kz-btn-ghost !px-2.5 !py-1.5 !text-xs"><Edit3 className="w-3.5 h-3.5" /> Plan</button>}
                {!self && <button type="button" onClick={() => toggle(u, w?.members.length)} disabled={wait} aria-label={`${u.isSuspended ? 'Activate' : 'Suspend'} ${u.username}`} title={u.isSuspended ? 'Activate' : 'Suspend'}
                    className={`p-2 border rounded-lg disabled:opacity-50 ${u.isSuspended ? 'border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/10' : 'border-amber-500/25 text-amber-300 hover:bg-amber-500/10'}`}>
                    {wait ? <Loader2 className="w-4 h-4 animate-spin" /> : u.isSuspended ? <CheckCircle2 className="w-4 h-4" /> : <ShieldOff className="w-4 h-4" />}</button>}
                {!self && u.role !== 'superadmin' && <button type="button" onClick={() => remove(u, w)} disabled={wait} aria-label={`Delete ${u.username}`} title="Delete" className="p-2 border border-red-500/25 text-red-300 hover:bg-red-500/10 rounded-lg disabled:opacity-50"><Trash2 className="w-4 h-4" /></button>}
            </div>
        )
    }

    return (
        <div className="space-y-4">
            {question}
            <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-lg font-black text-slate-200 mr-auto">Workspaces{list.data ? ` (${workspaces.length})` : ''}</h2>
                <div className="relative w-full sm:w-64 order-last sm:order-none">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                    <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Name, email or workspace id" aria-label="Find a workspace" className="kz-input !pl-9 !py-2 !text-xs" />
                </div>
                <button type="button" onClick={list.reload} disabled={list.loading} aria-label="Refresh" className="p-2.5 bg-white/5 hover:bg-white/10 border border-white/5 rounded-xl text-slate-300 disabled:opacity-60"><RefreshCw className={`w-4 h-4 ${list.loading ? 'animate-spin' : ''}`} /></button>
            </div>
            {list.error && <LoadError what="Could not load the workspaces" error={list.error} onRetry={list.reload} busy={list.loading} />}
            {!list.data && !list.error && <div role="status" className="flex items-center justify-center gap-3 py-20 text-sm text-slate-500"><Loader2 className="w-6 h-6 text-blue-400 animate-spin" /> Loading the workspaces…</div>}
            {list.data && shown.length === 0 && <p className="glass rounded-2xl border border-white/5 p-8 text-center text-sm text-slate-500">{words ? `Nobody matches “${q.trim()}”.` : 'No workspace yet.'}</p>}

            {shown.map(w => {
                const o = w.owner, s = o.subscription || {}, now = o.effective || s, bill = s.billing
                const late = bill?.amount && s.renewsAt && Date.parse(s.renewsAt) < Date.now()
                return (
                    <section key={w.orgId} aria-label={`Workspace of ${o.username}`} className="glass rounded-2xl border border-white/5 overflow-hidden">
                        <div className="p-4 sm:p-5 flex flex-wrap items-start justify-between gap-4">
                            <div className="min-w-0"><Person u={o} owner /><div className="text-[11px] font-mono text-slate-600 mt-0.5 select-all break-all">{w.orgId}</div></div>
                            <div className="flex flex-wrap items-center gap-4">
                                <div className="sm:text-right text-[11px] text-slate-400">
                                    <div className={`font-black text-xs ${now.trial?.daysLeft ? 'text-emerald-300' : now.plan === 'ENTERPRISE' ? 'text-purple-300' : now.plan === 'PRO' ? 'text-blue-300' : 'text-slate-300'}`}>{now.trial?.daysLeft ? `Pro trial · ${now.trial.daysLeft} day${now.trial.daysLeft === 1 ? '' : 's'} left` : now.plan || 'FREE'}</div>
                                    <div>{o.clusters || 0} of {many(now.maxClusters)} clusters · {many(now.maxNodes)} nodes</div>
                                    <div>{w.members.length + 1} of {many(now.maxMembers)} seats</div>
                                </div>
                                {actions(o, w)}
                            </div>
                        </div>
                        {(bill?.amount || s.provider === 'cashfree' && planOf(o) !== 'FREE') && (
                            <div className="px-4 sm:px-5 pb-3 flex items-center gap-x-3 gap-y-1 flex-wrap text-[11px] text-slate-400">
                                <CreditCard className="w-3.5 h-3.5 text-purple-300" />
                                {bill?.amount ? <span className="font-bold text-purple-200">{money(bill.amount, bill.currency)} / {bill.cycle === 'annual' ? 'year' : 'month'}</span> : <span>Cashfree{s.paymentStatus === 'past_due' ? <b className="text-red-300"> — a payment failed</b> : s.paymentStatus === 'canceled' ? ' — cancelled' : ''}</span>}
                                {s.endsAt ? <span>until {day(s.endsAt)}</span> : s.renewsAt && <span className={late ? 'text-amber-200 font-bold' : ''}>{late ? `was due ${day(s.renewsAt)}` : `renews ${day(s.renewsAt)}`}</span>}
                                {/^https:\/\//i.test(bill?.paymentLink || '') && <a href={bill.paymentLink} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-300 hover:underline">Payment link <ExternalLink className="w-3 h-3" /></a>}
                            </div>
                        )}
                        {w.members.length > 0 && (
                            <ul className="divide-y divide-white/5 border-t border-white/5" aria-label="Members">
                                {w.members.map(m => <li key={m.id} className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3"><Person u={m} />{actions(m)}</li>)}
                            </ul>
                        )}
                    </section>
                )
            })}
            {editing && <PlanDialog u={editing} onClose={() => setEditing(null)} onSaved={(m) => { toast({ title: 'Saved', message: m, type: 'success' }); list.reload() }} />}
        </div>
    )
}

function PlanDialog({ u, onClose, onSaved }) {
    const s = u.subscription || {}, locked = renewing(u)
    const initial = {
        plan: planOf(u), ...Object.fromEntries(['maxClusters', 'maxNodes', 'maxMembers'].map(k => [k, String(s[k] || PRESETS[planOf(u)]?.[k] || 1)])),
        billing: { ...EMPTY_BILLING, ...(s.billing || {}), renewsAt: s.billing && s.renewsAt ? s.renewsAt.slice(0, 10) : '' }
    }
    const whole = (v) => /^\d+$/.test(v) && Number(v) >= 1
    const save = async (f) => {
        const { billing, ...rest } = f
        await json(await apiFetch(`/api/superadmin/users/${u.id}/limits`, { method: 'PUT', body: JSON.stringify(f.plan === 'ENTERPRISE' ? { ...rest, billing } : rest) }))
        onSaved(`${u.username} is on ${f.plan}.`)
    }
    return (
        <FormDialog title={`Plan of ${u.username}`} subtitle={u.email} icon={Edit3} initial={initial} submit={save} onClose={onClose}
            ready={f => !locked && ['maxClusters', 'maxNodes', 'maxMembers'].every(k => whole(f[k]))}>
            {(f, set) => {
                const bill = (patch) => set(x => ({ billing: { ...x.billing, ...patch } }))
                return <>
                    {locked && <p className="sm:col-span-2 flex gap-2 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] p-3 text-xs text-amber-100"><AlertTriangle className="w-4 h-4 shrink-0" />This workspace pays with a renewing Cashfree subscription, which sets its plan and limits. To change them here, the subscription has to be cancelled first — otherwise they would go on being charged.</p>}
                    <Field label="Plan" wide hint={u.effective?.trial?.daysLeft && f.plan === 'FREE' ? `In the Pro trial for ${u.effective.trial.daysLeft} more days: Pro limits apply until then.` : 'Another plan fills in its usual limits; change them for a custom deal.'}>{(id) =>
                        <select id={id} value={f.plan} disabled={locked} onChange={e => set({ plan: e.target.value, ...Object.fromEntries(Object.entries(PRESETS[e.target.value]).map(([k, v]) => [k, String(v)])) })} className="kz-input">
                            <option value="FREE">Free</option><option value="PRO">Pro</option><option value="ENTERPRISE">Enterprise</option></select>}</Field>
                    <div className="sm:col-span-2 grid grid-cols-3 gap-3">{[['maxClusters', 'Clusters'], ['maxNodes', 'Nodes'], ['maxMembers', 'Members']].map(([k, label]) =>
                        <Field key={k} label={label}>{(id) => <input id={id} type="number" min="1" disabled={locked} value={f[k]} onChange={e => set({ [k]: e.target.value })} className="kz-input font-mono" />}</Field>)}
                        <p className="col-span-3 -mt-1 text-[11px] text-slate-500">9999 = unlimited.</p></div>
                    {f.plan === 'ENTERPRISE' && <>
                        <Field label="Price of the deal">{(id) => <div className="flex gap-2">
                            <select aria-label="Currency" value={f.billing.currency} onChange={e => bill({ currency: e.target.value })} className="kz-input !w-24">{['USD', 'EUR', 'INR', 'GBP'].map(c => <option key={c}>{c}</option>)}</select>
                            <input id={id} type="number" min="0" step="any" placeholder="499" value={f.billing.amount} onChange={e => bill({ amount: e.target.value })} className="kz-input font-mono" /></div>}</Field>
                        <Field label="Paid">{(id) => <select id={id} value={f.billing.cycle} onChange={e => bill({ cycle: e.target.value, renewsAt: '' })} className="kz-input"><option value="monthly">Monthly</option><option value="annual">Yearly</option></select>}</Field>
                        <Field label="Renews on" hint={`Empty: ${f.billing.cycle === 'annual' ? 'a year' : '30 days'} from today. Move it on after each payment.`}>{(id) => <input id={id} type="date" value={f.billing.renewsAt} onChange={e => bill({ renewsAt: e.target.value })} className="kz-input" />}</Field>
                        <Field label="Payment or invoice link">{(id) => <input id={id} type="url" placeholder="https://payments.cashfree.com/links/…" value={f.billing.paymentLink} onChange={e => bill({ paymentLink: e.target.value })} className="kz-input" />}</Field>
                        <Field label="Notes" wide hint="Only Super Admins see the notes.">{(id) => <textarea id={id} rows="2" maxLength={2000} placeholder="Support level, PO number, contact, contract term…" value={f.billing.notes} onChange={e => bill({ notes: e.target.value })} className="kz-input" />}</Field>
                    </>}
                </>
            }}
        </FormDialog>
    )
}
