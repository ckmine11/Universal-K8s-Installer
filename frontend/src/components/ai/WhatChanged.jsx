import { useState, useEffect, useCallback, useRef } from 'react'
import { History, Loader2, RefreshCw, Sparkles, Rocket, Package, FileCog, Server, FolderPlus, ShieldCheck, AlertTriangle, Undo2, Search } from 'lucide-react'
import { apiFetch, useAuth } from '../../context/AuthContext'
import { can } from '../../config/permissions'
import { UndoButton } from './FixPreview'
import { aiJob } from './aiJob'
import Feedback from './Feedback'
import Markdown from './Markdown'
import LoadError from '../ui/LoadError'

// "What changed?" for one cluster: KubeEZ's own actions and the changes inside
// Kubernetes on one timeline, plus the fixes applied from KubeEZ AI (with undo).
const RANGES = [[1, '1 h', '1 hour'], [6, '6 h', '6 hours'], [24, '24 h', '24 hours'], [72, '3 days', '3 days'], [168, '7 days', '7 days']]
const ICON = { rollout: Rocket, created: Rocket, helm: Package, config: FileCog, node: Server, namespace: FolderPlus, kubeez: ShieldCheck }
const TONE = { rollout: 'text-blue-300', created: 'text-blue-300', helm: 'text-violet-300', config: 'text-amber-300', node: 'text-emerald-300', namespace: 'text-slate-300', kubeez: 'text-fuchsia-300' }
const FILTERS = [['all', 'All'], ['kubeez', 'By KubeEZ'], ['rollout', 'Rollouts'], ['helm', 'Helm'], ['config', 'Config & Secrets'], ['node', 'Nodes'], ['namespace', 'Namespaces']]
const inFilter = (i, f) => f === 'all' || (f === 'rollout' ? ['rollout', 'created'].includes(i.kind) : i.kind === f)
const PAGE = 100
const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60e3)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : null }

export default function WhatChanged({ clusterId }) {
    const { user } = useAuth()
    const [hours, setHours] = useState(24)
    const [filter, setFilter] = useState('all')
    const [q, setQ] = useState('')
    const [max, setMax] = useState(PAGE)
    const [data, setData] = useState(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState(null)
    const [summary, setSummary] = useState(null)
    const [actions, setActions] = useState([])
    const seq = useRef(0)   // an answer for another time range that comes back late is ignored
    const canAi = can(user?.role, 'ai:use', clusterId)
    useEffect(() => { setMax(PAGE) }, [filter, q, hours])

    const load = useCallback(async () => {
        const mine = ++seq.current
        setLoading(true); setError(null); setSummary(null)
        try {
            const res = await apiFetch(`/api/ai/changes/${clusterId}?hours=${hours}`)
            const d = await res.json().catch(() => ({}))
            if (!res.ok || !d.items) throw new Error(d.error || `HTTP ${res.status}`)
            if (mine === seq.current) setData({ ...d, hours })
        } catch (e) { if (mine === seq.current) { setError(e.message); setData(p => p?.hours === hours ? p : null) } } finally { if (mine === seq.current) setLoading(false) }
    }, [clusterId, hours])
    const loadActions = useCallback(() => apiFetch(`/api/clusters/${clusterId}/ai-actions`).then(r => r.ok ? r.json() : { actions: [] }).then(d => setActions(d.actions || [])).catch(() => { }), [clusterId])
    useEffect(() => { load(); return () => { seq.current++ } }, [load])
    useEffect(() => { loadActions() }, [loadActions])

    const summarize = async () => {
        const mine = seq.current, again = !!summary
        setSummary({ loading: true })
        const { ok, data: d } = await aiJob(`/api/ai/changes/${clusterId}/summary`, { hours, fresh: again })
        if (mine === seq.current) setSummary(ok ? d : { error: d.error || 'No answer' })
    }

    const stale = !!data && data.hours !== hours   // the list on screen is of the range picked before
    const found = (data?.items || []).filter(i => `${i.ns || ''} ${i.title} ${i.detail || ''} ${i.actor || ''}`.toLowerCase().includes(q.trim().toLowerCase()))
    const items = found.filter(i => inFilter(i, filter))
    const byDay = items.slice(0, max).reduce((m, i) => { const d = new Date(i.at).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }); (m[d] ||= []).push(i); return m }, {})
    const label = RANGES.find(r => r[0] === hours)[2]

    return (
        <div className="space-y-5">
            <div className="kz-card p-5 space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                    <div className="flex flex-wrap gap-1 rounded-xl border border-white/[0.07] bg-white/[0.02] p-1" role="group" aria-label="Time range">
                        {RANGES.map(([h, short, long]) => <button key={h} type="button" aria-pressed={hours === h} title={`The last ${long}`} onClick={() => setHours(h)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${hours === h ? 'bg-blue-500/20 text-white' : 'text-slate-400 hover:text-white'}`}>{short}</button>)}
                    </div>
                    <div className="relative flex-1 min-w-[180px] max-w-xs">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
                        <input className="kz-input !pl-9 !py-1.5 !text-xs" value={q} onChange={e => setQ(e.target.value)} placeholder="Find an app, image, namespace, person" aria-label="Find a change" />
                    </div>
                    <div className="ml-auto flex items-center gap-2">
                        <button type="button" onClick={load} disabled={loading} className="kz-btn-ghost !py-1.5 !text-xs" aria-label="Refresh"><RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
                        {canAi && <button type="button" onClick={summarize} disabled={!data?.items?.length || stale || loading || summary?.loading} className="kz-btn-primary !py-1.5 !text-xs">{summary?.loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />} Summarize with AI</button>}
                    </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                    {FILTERS.map(([k, l]) => { const n = found.filter(i => inFilter(i, k)).length; return <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={`rounded-full border px-3 py-1 text-xs ${filter === k ? 'border-blue-400/50 bg-blue-500/15 text-white' : n || k === 'all' ? 'border-white/10 text-slate-300 hover:bg-white/5' : 'border-white/[0.05] text-slate-500'}`}>{l}{data ? <span className="ml-1.5 text-slate-500">{n}</span> : ''}</button> })}
                </div>
                {summary && !summary.loading && (
                    <div className={`rounded-2xl border p-4 text-sm ${summary.error ? 'border-amber-400/25 bg-amber-500/[0.06] text-amber-100' : 'border-violet-400/25 bg-violet-500/[0.05] text-slate-200'}`}>
                        {summary.error ? summary.error : <><div className="leading-relaxed"><Markdown text={summary.summary} /></div><div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-500"><span>{summary.engine?.provider} · {summary.engine?.model}</span><Feedback key={summary.engine?.traceId} traceId={summary.engine?.traceId} /></div></>}
                    </div>
                )}
                {data?.clusterError && !stale && <p className="flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] p-3 text-xs text-amber-100"><AlertTriangle className="w-4 h-4 shrink-0 text-amber-300" /><span><b>Only what KubeEZ did is shown.</b> {data.clusterError}</span></p>}
                {error && <LoadError what="Could not load the changes" error={error} onRetry={load} busy={loading} />}
                {loading && (!data || stale) && <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-400"><Loader2 className="w-5 h-5 animate-spin text-blue-400" /> Reading the last {label}…</div>}
                {data && !stale && !items.length && <div className="py-10 text-center"><History className="w-7 h-7 mx-auto text-slate-500" /><p className="mt-2 text-sm text-slate-300">{data.items.length ? 'Nothing matches this filter.' : data.clusterError ? `KubeEZ changed nothing in the last ${label}.` : `Nothing changed in the last ${label}.`}</p>{!data.items.length && hours < 168 && <button type="button" onClick={() => setHours(168)} className="mt-2 text-xs text-blue-300 hover:underline">Look at the last 7 days</button>}</div>}
                {!stale && Object.entries(byDay).map(([day, list]) => (
                    <div key={day}>
                        <p className="mb-2 text-xs font-semibold text-slate-400">{day} <span className="font-normal text-slate-500">· {list.length} change{list.length === 1 ? '' : 's'}</span></p>
                        <ol className="relative ml-3 border-l border-white/10 space-y-1">
                            {list.map((i, k) => {
                                const Icon = ICON[i.kind] || History
                                return (
                                    <li key={`${i.at}-${k}`} className="relative pl-7 py-1.5">
                                        <span className="absolute -left-3 top-1.5 w-6 h-6 rounded-full bg-[#0b0b0f] border border-white/10 flex items-center justify-center"><Icon className={`w-3 h-3 ${TONE[i.kind] || 'text-slate-300'}`} /></span>
                                        <p className="text-sm text-slate-200 break-words">{i.title}{i.ns && <span className="ml-2 kz-chip !py-0 !text-[11px] font-mono !font-normal !text-slate-400">{i.ns}</span>}</p>
                                        <p className="text-[11px] text-slate-500 break-words"><time dateTime={i.at} title={new Date(i.at).toLocaleString()}>{new Date(i.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}{ago(i.at) ? ` · ${ago(i.at)}` : ''}</time>{i.actor && <> · by {i.actor}</>}{i.detail && <> · <span className="font-mono text-slate-400 break-all">{i.detail}</span></>}</p>
                                    </li>
                                )
                            })}
                        </ol>
                    </div>
                ))}
                {!stale && items.length > max && <div className="text-center"><button type="button" onClick={() => setMax(m => m + PAGE)} className="kz-btn-ghost !py-1.5 !text-xs">Show more ({items.length - max})</button></div>}
                {!stale && data?.older > 0 && items.length <= max && <p className="text-center text-[11px] text-slate-500">{data.older} older changes are not shown — pick a shorter time.</p>}
            </div>

            {actions.length > 0 && (
                <div className="kz-card p-5 space-y-3">
                    <h3 className="flex items-center gap-2 text-base font-semibold text-white"><Undo2 className="w-4 h-4 text-blue-300" /> Fixes applied from KubeEZ AI</h3>
                    <ul className="space-y-2">
                        {actions.map(a => (
                            <li key={a.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                                <div className="flex-1 min-w-[220px]">
                                    <p className="text-xs font-semibold text-white">{a.title} {a.status === 'undone' && <span className="kz-chip !text-slate-400 ml-1">undone by {a.undoneBy}</span>}</p>
                                    <p className="text-[11px] text-slate-500">{new Date(a.at).toLocaleString()} · {a.by}{a.reason ? ` · “${a.reason}”` : ''} · {a.change}</p>
                                </div>
                                <UndoButton clusterId={clusterId} rec={a} onDone={() => { loadActions(); load() }} />
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    )
}
