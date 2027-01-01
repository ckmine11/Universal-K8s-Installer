// Change timeline (Pro) — what happened on the cluster, newest first, grouped by day:
// changes by people and KubeEZ (the audit trail — for those who may read it), incidents and their end,
// Kubernetes warning events, and days when critical vulnerabilities went up or down.
import { useState, useEffect, useRef } from 'react'
import { History, Loader2, Wrench, Siren, CheckCircle2, AlertTriangle, ShieldAlert, RefreshCw } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'
import { featureIncluded, featuresKnown } from '../../config/features'
import ProLock from '../ui/ProLock'
import { HowTo } from '../security/SecurityExtras'

const KIND = {
    change: { icon: Wrench, label: 'Changes', dot: 'bg-blue-400' },
    incident: { icon: Siren, label: 'Incidents', dot: 'bg-red-400' },
    resolved: { icon: CheckCircle2, label: 'Resolved', dot: 'bg-emerald-400' },
    event: { icon: AlertTriangle, label: 'Warnings', dot: 'bg-amber-400' },
    security: { icon: ShieldAlert, label: 'Security', dot: 'bg-pink-400' }
}
const TONE = { bad: 'text-red-300', warn: 'text-amber-300', good: 'text-emerald-300', info: 'text-blue-300' }
const dayOf = (iso) => { const d = new Date(iso), t = new Date(); const y = new Date(t - 864e5); return d.toDateString() === t.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }) }

export default function ChangeTimeline({ clusterId }) {
    const [hours, setHours] = useState(72)
    const [d, setD] = useState(null)
    const [error, setError] = useState(null)
    const [off, setOff] = useState(new Set())
    const [loading, setLoading] = useState(false)
    const locked = featuresKnown() && !featureIncluded('changeTimeline')

    const asked = useRef(0)   // only the answer to the last question counts
    const load = () => {
        const n = ++asked.current
        setLoading(true)
        apiFetch(`/api/clusters/${clusterId}/timeline?hours=${hours}`).then(async r => {
            const j = await r.json().catch(() => ({}))
            if (n !== asked.current) return
            if (r.status === 403 && j.code === 'FEATURE_OFF') return setD({ hidden: true })
            if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`)
            setD(j); setError(null)
        }).catch(e => { if (n === asked.current) setError(e.message) }).finally(() => { if (n === asked.current) setLoading(false) })
    }
    useEffect(() => { if (!locked) load() }, [clusterId, hours, locked])   // eslint-disable-line react-hooks/exhaustive-deps

    if (locked) return <div className="mb-6"><ProLock feature="changeTimeline">What changed on this cluster and when, in one story: deploys and changes by your team and KubeEZ, incidents and when they ended, Kubernetes warnings and security changes — "what happened last night" in one look.</ProLock></div>
    if (d?.hidden) return null
    const items = (d?.items || []).filter(i => !off.has(i.kind))
    const days = []
    for (const i of items) { const k = dayOf(i.at); if (days[days.length - 1]?.day !== k) days.push({ day: k, items: [] }); days[days.length - 1].items.push(i) }
    const toggle = (k) => setOff(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n })

    return (
        <div className="glass rounded-2xl border border-white/8 p-5 mb-6">
            <div className="flex flex-wrap items-center gap-2 mb-3">
                <History className="w-5 h-5 text-blue-300" />
                <p className="text-sm font-black text-white mr-auto">Change timeline</p>
                {[24, 72, 168].map(h => <button key={h} onClick={() => setHours(h)} className={`px-2 py-1 rounded-lg text-[11px] font-bold border ${hours === h ? 'border-blue-400/40 bg-blue-500/15 text-white' : 'border-white/10 text-slate-400 hover:text-white'}`}>{h === 168 ? '7 days' : `${h} h`}</button>)}
                <button onClick={load} disabled={loading} aria-label="Refresh" className="p-1.5 rounded-lg border border-white/10 text-slate-300 hover:bg-white/5 disabled:opacity-50"><RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
            </div>
            <div className="flex flex-wrap gap-1.5 mb-3">
                {Object.entries(KIND).map(([k, v]) => {
                    const n = (d?.items || []).filter(i => i.kind === k).length
                    return <button key={k} onClick={() => toggle(k)} aria-pressed={!off.has(k)} className={`flex items-center gap-1.5 px-2 py-1 rounded-full text-[11px] border ${off.has(k) ? 'border-white/5 text-slate-600 line-through' : 'border-white/10 text-slate-300'}`}><span className={`w-2 h-2 rounded-full ${v.dot}`} />{v.label} <b>{n}</b></button>
                })}
            </div>
            {!d && !error ? <div className="py-4 flex items-center gap-2 text-xs text-slate-500"><Loader2 className="w-4 h-4 animate-spin" /> Putting the story together…</div>
                : error ? <p className="text-xs text-amber-300">{error}</p>
                    : !items.length ? <p className="text-xs text-slate-400 py-2">Nothing happened in this time — a quiet cluster.</p> : (
                        <div className="max-h-[28rem] overflow-y-auto pr-1 space-y-4">
                            {days.map(g => (
                                <div key={g.day}>
                                    <p className="sticky top-0 z-[1] bg-[var(--kz-surface)] py-1 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">{g.day}</p>
                                    <ol className="relative ml-2 border-l border-white/10 space-y-2.5 mt-1">
                                        {g.items.map((i, n) => {
                                            const k = KIND[i.kind] || KIND.change
                                            const Icon = k.icon
                                            return (
                                                <li key={n} className="relative pl-5">
                                                    <span className={`absolute -left-[5px] top-1.5 w-2.5 h-2.5 rounded-full ring-4 ring-[var(--kz-surface)] ${k.dot}`} />
                                                    <div className="flex items-start gap-2">
                                                        <Icon className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${TONE[i.tone] || 'text-slate-400'}`} />
                                                        <div className="min-w-0 flex-1">
                                                            <p className="text-xs font-bold text-white break-words">{i.title}{i.by && <span className="font-normal text-slate-500"> · by {i.by}</span>}</p>
                                                            {i.detail && <p className="text-[11px] text-slate-400 break-words">{i.detail}</p>}
                                                        </div>
                                                        <time className="shrink-0 text-[10px] text-slate-500" dateTime={i.at}>{new Date(i.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
                                                    </div>
                                                </li>
                                            )
                                        })}
                                    </ol>
                                </div>
                            ))}
                        </div>
                    )}
            {d && !d.audit && <p className="mt-2 text-[10px] text-slate-500">Changes by people are shown to roles that may read the audit trail (admin, auditor).</p>}
            <div className="mt-3">
                <HowTo id="change-timeline" steps={[
                    'The timeline answers "what changed?" — newest first, grouped by day: changes made in KubeEZ (deploys, upgrades, scans, settings — and who made them), incidents and when they were resolved, Kubernetes warnings (failed mounts, back-offs, evictions) and days when critical vulnerabilities went up or down.',
                    'Choose 24 hours, 72 hours or 7 days. Click a kind (Changes, Incidents …) to hide or show it.',
                    'Something broke? Look at what changed just before it — that is usually the cause.'
                ]} />
            </div>
        </div>
    )
}
