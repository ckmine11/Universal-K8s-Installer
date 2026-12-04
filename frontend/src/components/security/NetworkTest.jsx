import { useState, useEffect, useRef } from 'react'
import { Network, Loader2, CheckCircle2, XCircle, ChevronDown, ChevronRight, Wand2, AlertTriangle } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'

// "Test the network" (on-premises): can this cluster get Trivy's CVE database, and how?
// Two short-lived pods (pod network, node network) try each registry with the normal and
// the classic TLS handshake — the same Trivy the scans use — and KubeEZ recommends the
// settings that work; one click applies them to the Trivy Operator.
const TARGETS = { mirror: 'mirror.gcr.io', ghcr: 'ghcr.io', custom: 'your registry', kubeez: 'KubeEZ (delivered)', file: 'database file' }
const COLS = [['pod', 'default', 'Pod network'], ['pod', 'classic', 'Pod · classic TLS'], ['node', 'default', 'Node network'], ['node', 'classic', 'Node · classic TLS'], ['host', 'default', 'Node curl (TLS 1.2)']]
const json = async (res) => { const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || `Request failed (${res.status})`); return d }

export default function NetworkTest({ clusterId, onApplied }) {
    const [open, setOpen] = useState(false)
    const [more, setMore] = useState(false)
    const [form, setForm] = useState({ httpsProxy: '', noProxy: '', caBundle: '', dbRegistry: '', dbUrl: '' })
    const [test, setTest] = useState(null)       // the job
    const [error, setError] = useState(null)
    const [applied, setApplied] = useState(null)
    const timer = useRef(null)
    useEffect(() => () => clearTimeout(timer.current), [])

    const poll = (id) => {
        timer.current = setTimeout(async () => {
            try {
                const t = await json(await apiFetch(`/api/clusters/${clusterId}/security/network-test/${id}`))
                setTest(t); if (t.status === 'running') poll(id)
            } catch (e) { setError(e.message) }
        }, 3000)
    }
    const start = async () => {
        setError(null); setApplied(null); setTest({ status: 'running' })
        // only what was typed: empty fields keep the saved Trivy settings
        const body = Object.fromEntries(Object.entries(form).filter(([, v]) => String(v).trim()))
        try { const { id } = await json(await apiFetch(`/api/clusters/${clusterId}/security/network-test`, { method: 'POST', body: JSON.stringify(body) })); poll(id) }
        catch (e) { setTest(null); setError(e.message) }
    }
    const apply = async () => {
        setError(null)
        try {
            const cur = await json(await apiFetch(`/api/clusters/${clusterId}/addons/trivy-operator/settings`))
            const settings = { ...(cur.applied?.settings || cur.lastSettings || {}), ...test.recommendation.settings }
            const r = await json(await apiFetch(`/api/clusters/${clusterId}/addons/trivy-operator/settings`, { method: 'POST', body: JSON.stringify({ settings, advanced: cur.applied?.advanced || '', version: cur.applied?.version || cur.suggestedVersion }) }))
            setApplied(r); onApplied?.(r)
        } catch (e) { setError(e.message) }
    }
    const cell = (net, target, mode) => (test?.results || []).find(r => r.net === net && r.target === target && r.mode === mode)
    const targets = [...new Set((test?.results || []).map(r => r.target))]
    const running = test?.status === 'running'

    return (
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-xs">
            <button onClick={() => setOpen(o => !o)} className="w-full flex items-center gap-2 text-left" aria-expanded={open}>
                {open ? <ChevronDown className="w-4 h-4 text-slate-500" /> : <ChevronRight className="w-4 h-4 text-slate-500" />}
                <Network className="w-4 h-4 text-sky-300" />
                <span className="flex-1"><b className="text-white">Test the network</b> <span className="text-slate-400">— can this cluster download Trivy&apos;s CVE database, and how? (proxy, company CA, firewalls, air-gapped)</span></span>
            </button>
            {open && (
                <div className="mt-3 ml-6 space-y-3">
                    <p className="text-[11px] text-slate-400">Two short-lived pods — one on the pod network, one on the node&apos;s network — try mirror.gcr.io and ghcr.io (and your registry) with the normal and the classic TLS handshake, using the same Trivy the scans use. Nothing is downloaded; it takes 1–5 minutes and then recommends the settings that work.</p>
                    <button onClick={() => setMore(m => !m)} className="text-[11px] text-blue-300 hover:underline">{more ? 'Hide' : 'Add'} a proxy, a company CA, your registry or a database file to try</button>
                    {more && (
                        <div className="grid sm:grid-cols-2 gap-2">
                            {[['httpsProxy', 'HTTPS proxy', 'http://proxy.company.lan:3128'], ['noProxy', 'No proxy for', '.company.lan,10.0.0.0/8'], ['dbRegistry', 'Your registry (with a copy of the database)', 'registry.company.com:5000'], ['dbUrl', 'Database file (URL of db.tar.gz)', 'http://files.company.lan/trivy/db.tar.gz']].map(([k, l, ph]) => (
                                <label key={k} className="text-[11px] text-slate-400 space-y-1">{l}<input className="kz-input !py-1.5 !text-xs" value={form[k]} onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} placeholder={ph} /></label>
                            ))}
                            <label className="text-[11px] text-slate-400 space-y-1 sm:col-span-2">Company CA certificate (PEM)
                                <textarea className="kz-input font-mono !text-[11px] min-h-[80px]" value={form.caBundle} onChange={e => setForm(f => ({ ...f, caBundle: e.target.value }))} placeholder="-----BEGIN CERTIFICATE-----" spellCheck={false} /></label>
                        </div>
                    )}
                    <button onClick={start} disabled={running} className="kz-btn-primary !py-1.5 !text-xs">{running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Network className="w-3.5 h-3.5" />} {running ? 'Testing… (1–5 minutes)' : test ? 'Test again' : 'Start the test'}</button>
                    {error && <p className="flex items-start gap-1.5 text-red-300"><AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" />{error}</p>}
                    {test?.status === 'failed' && <p className="flex items-start gap-1.5 text-red-300"><XCircle className="w-3.5 h-3.5 mt-px shrink-0" />The test could not run: {test.error}</p>}
                    {test?.status === 'done' && (
                        <>
                            <div className="overflow-x-auto">
                                <table className="w-full text-[11px]">
                                    <thead><tr className="text-left text-slate-500 border-b border-white/10"><th className="py-1.5 pr-2 font-semibold">Source</th>{COLS.map(([, , l]) => <th key={l} className="py-1.5 pr-2 font-semibold">{l}</th>)}</tr></thead>
                                    <tbody>{targets.map(target => (
                                        <tr key={target} className="border-b border-white/[0.05] align-top">
                                            <td className="py-1.5 pr-2 font-mono text-slate-200">{TARGETS[target] || target}</td>
                                            {COLS.map(([net, mode, l]) => { const c = cell(net, target, mode); return (
                                                <td key={l} className="py-1.5 pr-2">{!c ? <span className="text-slate-600">—</span> : c.ok ? <span className="text-emerald-300"><CheckCircle2 className="inline w-3.5 h-3.5 mr-0.5" />works</span> : <span className="text-red-300" title={c.text}><XCircle className="inline w-3.5 h-3.5 mr-0.5" />{c.kind === 'tls' ? 'TLS broken off' : c.kind === 'ca' ? 'certificate not trusted' : c.kind === 'proxy' ? 'proxy refused' : c.kind === 'dns' ? 'name not found' : c.kind === 'timeout' ? 'no answer' : c.kind === 'refused' ? 'refused' : 'failed'}</span>}</td>
                                            ) })}
                                        </tr>
                                    ))}</tbody>
                                </table>
                            </div>
                            {test.recommendation && (
                                <div className={`rounded-lg border p-2.5 space-y-1.5 ${test.recommendation.settings ? 'border-emerald-400/25 bg-emerald-500/[0.05] text-emerald-100' : 'border-amber-400/25 bg-amber-500/[0.05] text-amber-100'}`}>
                                    <p className="font-semibold"><Wand2 className="inline w-3.5 h-3.5 mr-1" />{test.recommendation.text}</p>
                                    {test.recommendation.why && <p className="text-[11px] text-slate-300">{test.recommendation.why}</p>}
                                    {test.recommendation.settings && !applied && <button onClick={apply} className="kz-btn-primary !py-1 !text-[11px]">Apply these Trivy settings</button>}
                                    {applied && <p className="text-[11px] text-emerald-200">Applying — the job runs under Add-ons → Manage & logs. The KubeEZ database server downloads the database, then the operator scans every workload again; this page shows the progress.</p>}
                                </div>
                            )}
                        </>
                    )}
                </div>
            )}
        </div>
    )
}
