// Today's focus — the few things to do first on this cluster, from what KubeEZ already knows
// (live pods and nodes, open incidents, the last security read, certificates, the Explorer's checks)
// plus a Kubernetes upgrade when one is waiting. Each item opens the place where it is fixed.
import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Target, Loader2, AlertOctagon, AlertTriangle, Info, ArrowRight, PartyPopper, RefreshCw } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'
import { HowTo } from '../security/SecurityExtras'

const SEV = {
    critical: { icon: AlertOctagon, tone: 'text-red-300', chip: 'border-red-400/40 bg-red-500/10 text-red-200', label: 'Now' },
    warning: { icon: AlertTriangle, tone: 'text-amber-300', chip: 'border-amber-400/40 bg-amber-500/10 text-amber-200', label: 'Soon' },
    info: { icon: Info, tone: 'text-blue-300', chip: 'border-blue-400/30 bg-blue-500/10 text-blue-200', label: 'Plan' }
}
const RANK = { critical: 0, warning: 1, info: 2 }
// the security read is the one that can be missing (it is made when someone opens the tab, or every 15 min for the badge)
const SOURCE_NAMES = { security: 'Security' }

export default function TodayFocus({ clusterId, upgrade, onOpenTab, onUpgrade }) {
    const navigate = useNavigate()
    const [d, setD] = useState(null)
    const [error, setError] = useState(null)
    const [all, setAll] = useState(false)
    const [loading, setLoading] = useState(false)

    const load = () => {
        setLoading(true)
        apiFetch(`/api/clusters/${clusterId}/focus`).then(async r => {
            const j = await r.json().catch(() => ({}))
            if (r.status === 403 && j.code === 'FEATURE_OFF') return setD({ off: true })
            if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`)
            setD(j); setError(null)
        }).catch(e => setError(e.message)).finally(() => setLoading(false))
    }
    useEffect(() => {
        load()
        const t = setInterval(() => { if (!document.hidden) load() }, 60000)
        return () => clearInterval(t)
    }, [clusterId])   // eslint-disable-line react-hooks/exhaustive-deps

    if (d?.off) return null
    const items = [...(d?.items || [])]
    if (upgrade) items.push({ id: 'upgrade', severity: upgrade.unsupported ? 'warning' : 'info', title: upgrade.unsupported ? `Kubernetes ${upgrade.current} is out of support — upgrade to ${upgrade.target}` : `Kubernetes ${upgrade.target} is available`, detail: 'The upgrade checks the cluster first and takes a snapshot before it changes anything.', action: 'upgrade' })
    items.sort((a, b) => RANK[a.severity] - RANK[b.severity])
    const shown = all ? items : items.slice(0, 3)
    const go = (i) => i.action === 'upgrade' ? onUpgrade?.() : i.tab ? onOpenTab?.(i.tab) : i.href && navigate(i.href)
    const unread = Object.entries(d?.sources || {}).filter(([k, v]) => !v && SOURCE_NAMES[k]).map(([k]) => SOURCE_NAMES[k])

    return (
        <div className="glass rounded-2xl border border-white/8 p-5 mb-6">
            <div className="flex items-center justify-between gap-3 mb-3">
                <div className="flex items-center gap-2">
                    <Target className="w-5 h-5 text-blue-300" />
                    <p className="text-sm font-black text-white">Today's focus</p>
                    {items.length > 0 && <span className="text-[11px] text-slate-500">{items.length} thing{items.length === 1 ? '' : 's'} to look at</span>}
                </div>
                <button onClick={load} disabled={loading} aria-label="Refresh" className="p-1.5 rounded-lg border border-white/10 text-slate-300 hover:bg-white/5 disabled:opacity-50"><RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
            </div>
            {!d && !error ? (
                <div className="py-4 flex items-center gap-2 text-xs text-slate-500"><Loader2 className="w-4 h-4 animate-spin" /> Looking for what matters…</div>
            ) : error ? <p className="text-xs text-amber-300">{error}</p> : !items.length ? (
                <div className="flex items-center gap-3 py-2">
                    <PartyPopper className="w-8 h-8 text-emerald-300" />
                    <div>
                        <p className="text-sm font-bold text-emerald-200">Nothing urgent on this cluster.</p>
                        <p className="text-[11px] text-slate-400">No crashing pods, open incidents, critical vulnerabilities or certificates about to expire.</p>
                    </div>
                </div>
            ) : (
                <ol className="space-y-2">
                    {shown.map((i, n) => {
                        const s = SEV[i.severity] || SEV.info
                        const Icon = s.icon
                        return (
                            <li key={i.id} className="flex items-start gap-3 rounded-xl border border-white/6 bg-white/[0.02] p-3 hover:bg-white/[0.04] transition kz-rise" style={{ animationDelay: `${n * 60}ms` }}>
                                <span className="font-display text-lg font-black text-slate-600 w-5 text-center">{n + 1}</span>
                                <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${s.tone}`} />
                                <div className="min-w-0 flex-1">
                                    <p className="text-sm font-bold text-white">{i.title}</p>
                                    {i.detail && <p className="text-[11px] text-slate-400 break-words">{i.detail}</p>}
                                </div>
                                <span className={`hidden sm:inline text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${s.chip}`}>{s.label}</span>
                                <button onClick={() => go(i)} className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-500/15 border border-blue-400/30 text-blue-100 hover:bg-blue-500/25 text-[11px] font-bold">Fix it <ArrowRight className="w-3 h-3" /></button>
                            </li>
                        )
                    })}
                </ol>
            )}
            {items.length > 3 && <button onClick={() => setAll(a => !a)} className="mt-2 text-[11px] font-bold text-blue-300 hover:text-blue-200">{all ? 'Show the top 3 only' : `Show ${items.length - 3} more`}</button>}
            {unread.length > 0 && d && <p className="mt-2 text-[10px] text-slate-500">Not read yet in this session: {unread.join(', ')} — open {unread.length === 1 ? 'that tab' : 'those tabs'} once and their findings join this list.</p>}
            <div className="mt-3">
                <HowTo id="today-focus" steps={[
                    'This list gathers the most urgent problems of the cluster from every tab: nodes down and crashing pods (live), open incidents, critical vulnerabilities, certificates expiring, serious Explorer findings and a waiting Kubernetes upgrade.',
                    'Red ("Now") comes first, then amber ("Soon") and blue ("Plan"). The top 3 are shown — "Show more" lists the rest.',
                    'Press "Fix it" to open the place where the problem is fixed. The list refreshes every minute; when everything is fine it says so.'
                ]} />
            </div>
        </div>
    )
}
