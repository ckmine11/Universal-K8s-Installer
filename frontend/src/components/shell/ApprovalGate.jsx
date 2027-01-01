import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { UserCheck, Loader2, CheckCircle2, XCircle, Clock, AlertTriangle } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'
import Dialog from '../ui/Dialog'
import { whenVisible } from '../../utils/whenVisible'

// Two-person rule, in one place: when an action answers "needs a second
// admin's approval" (428), this dialog asks for it (with a reason), waits for
// the decision and then runs the very same request again — the page that
// started it just receives the result. Closing keeps the request; the
// Approvals page shows it. Several at once wait in line.
export default function ApprovalGate() {
    const [line, setLine] = useState([])        // { key, url, options, info, response, resolve, reject }
    useEffect(() => {
        let n = 0
        const gate = (c) => new Promise((resolve, reject) => setLine(l => [...l, { ...c, key: ++n, resolve, reject }]))
        window.__kubeezApprovalGate = gate
        return () => { if (window.__kubeezApprovalGate === gate) delete window.__kubeezApprovalGate }
    }, [])
    const c = line[0]
    return c ? <Gate key={c.key} c={c} more={line.length - 1} next={() => setLine(l => l.filter(x => x !== c))} /> : null
}

const OVER = ['denied', 'expired', 'cancelled', 'used']

function Gate({ c, more, next }) {
    const [req, setReq] = useState(c.info.existing || null)
    const [phase, setPhase] = useState(() => ({ approved: 'running', pending: 'waiting' })[c.info.existing?.status] || 'ask')   // ask | waiting | running | over | error
    const [reason, setReason] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const ran = useRef(false)
    const approvers = c.info.approvers   // who else can approve it (not sent by older servers)
    const nobody = Array.isArray(approvers) && !approvers.length

    const run = async (id) => {
        if (ran.current) return   // one approval, one run
        ran.current = true; setPhase('running')
        try {
            const res = await apiFetch(c.url, { ...c.options, skipApprovalGate: true, headers: { ...(c.options.headers || {}), 'x-kubeez-approval': id } })
            c.resolve(res); next()
        } catch (e) { setError(e.message); setPhase('error') }
    }
    const close = () => {
        if (phase === 'running') return   // it runs: the page waits for its answer
        if (phase === 'error') c.reject(new Error(error)); else c.resolve(c.response)
        next()
    }
    useEffect(() => { if (phase === 'running' && req?.id) run(req.id) }, [])   // eslint-disable-line react-hooks/exhaustive-deps

    // waiting: look every few seconds
    useEffect(() => {
        if (phase !== 'waiting' || !req?.id) return
        let off = false
        const check = async () => {
            const r = await apiFetch(`/api/approvals/${req.id}`).catch(() => null)
            const d = await r?.json().catch(() => null)
            if (off || !r) return
            if (r.status === 404) { setReq(null); setPhase('over') }
            else if (r.ok && d?.status === 'approved') { setReq(d); run(d.id) }
            else if (r.ok && OVER.includes(d?.status)) { setReq(d); setPhase('over') }
        }
        const t = setInterval(whenVisible(check), 3000)
        return () => { off = true; clearInterval(t) }
    }, [phase, req?.id])   // eslint-disable-line react-hooks/exhaustive-deps

    const ask = async (e) => {
        e.preventDefault()
        if (busy || reason.trim().length < 5) return
        setError(''); setBusy(true)
        try {
            let body = {}
            try { body = c.options.body ? JSON.parse(c.options.body) : {} } catch { /* not JSON: an empty body, as the server reads it */ }
            const path = new URL(c.url, window.location.origin).pathname
            const r = await apiFetch('/api/approvals', { method: 'POST', body: JSON.stringify({ kind: 'action', action: c.info.action, clusterId: c.info.clusterId, method: c.options.method || 'GET', path, body, reason }) })
            const d = await r.json().catch(() => ({}))
            if (!r.ok) throw new Error(d.error || 'Could not ask for approval')
            setReq(d)
            if (d.status === 'approved') run(d.id); else setPhase('waiting')
        } catch (err) { setError(err.message) }
        setBusy(false)
    }

    const over = { denied: `Denied${req?.decidedBy ? ` by ${req.decidedBy.username}` : ''}${req?.comment ? `: “${req.comment}”` : ''}`, expired: 'The request expired.', used: 'This approval was already used — maybe in another tab.' }
    return (
        <Dialog title="A second admin has to approve this" subtitle={more ? `${more} more waiting after this one` : undefined} icon={UserCheck} layer="z-[80]" busy={phase === 'running'} keepOpen={() => phase === 'ask' && !!reason.trim()} onClose={close}
            footer={phase === 'ask' ? <>
                <button type="button" onClick={close} className="kz-btn-ghost !py-2 !text-xs">Cancel</button>
                <button type="submit" form="kz-approval" disabled={busy || reason.trim().length < 5} className="kz-btn-primary !py-2 !text-xs">{busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}Ask for approval</button>
            </> : phase !== 'running' && <button type="button" onClick={close} className="kz-btn-ghost !py-2 !text-xs">Close</button>}>
            <p className="text-sm text-slate-200 break-words">{c.info.summary}</p>
            {nobody && ['ask', 'waiting'].includes(phase) && (
                <p role="status" className="flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-500/[0.07] p-3 text-xs text-amber-200"><AlertTriangle className="w-4 h-4 shrink-0" /><span>Nobody else in this workspace can approve it yet. <Link to="/users" onClick={close} className="underline">Add a second admin</Link> — or an admin can switch the rule off.</span></p>
            )}
            {phase === 'ask' && (
                <form id="kz-approval" onSubmit={ask} className="space-y-3">
                    <label className="block space-y-1.5 text-xs text-slate-400"><span>Your workspace protects this action with the two-person rule. Say why — the approver sees it, and both of you are in the audit trail.</span>
                        <textarea className="kz-input min-h-[84px]" value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Monthly patch window, change CHG-1042" autoFocus maxLength={300} aria-label="Why" /></label>
                    {!nobody && approvers && <p className="text-[11px] text-slate-500">Can approve: {approvers.join(', ')}</p>}
                    {error && <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-2" role="alert">{error}</p>}
                </form>
            )}
            {phase === 'waiting' && (
                <div role="status" className="rounded-2xl border border-white/[0.07] bg-black/25 p-4">
                    <div className="flex items-center gap-2 text-sm text-white"><Loader2 className="w-4 h-4 animate-spin text-blue-300" /> Waiting for {approvers?.length ? approvers.join(' or ') : 'a second admin'}…</div>
                    <p className="mt-2 text-xs text-slate-400 leading-relaxed">As soon as someone approves, this runs by itself. You can close this window — the request stays on the <Link to="/approvals" onClick={close} className="text-blue-300 hover:underline">Approvals</Link> page; once approved, run the action again within an hour.</p>
                </div>
            )}
            {phase === 'running' && <p role="status" className="flex items-center gap-2 text-sm text-emerald-300"><CheckCircle2 className="w-4 h-4" /> Approved{req?.decidedBy ? ` by ${req.decidedBy.username}` : ''} — running it now…</p>}
            {phase === 'over' && <p role="alert" className="flex items-start gap-2 text-sm text-rose-300 break-words"><XCircle className="w-4 h-4 mt-0.5 shrink-0" />{over[req?.status] || 'The request was cancelled.'}</p>}
            {phase === 'error' && <p role="alert" className="flex items-start gap-2 text-sm text-rose-300 break-words"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /><span>It was approved, but KubeEZ did not answer: {error}. Check whether it was done before you run it again.</span></p>}
            <p className="flex items-center gap-1.5 text-[11px] text-slate-500"><Clock className="w-3.5 h-3.5" /> An approval is for exactly this request, once.</p>
        </Dialog>
    )
}
