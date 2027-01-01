import { useState, useEffect, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { Globe2, Loader2, RefreshCw, Sparkles, Layers, GitCompareArrows, AlertTriangle, Server, ShieldAlert, CalendarX } from 'lucide-react'
import { apiFetch, useAuth } from '../context/AuthContext'
import { can } from '../config/permissions'
import PageHeader from '../components/ui/PageHeader'
import StatTile, { StatGrid } from '../components/ui/StatTile'
import ScoreRing from '../components/ui/ScoreRing'
import { RISK_TONE } from '../components/ai/RiskCard'
import { aiJob } from '../components/ai/aiJob'
import Feedback from '../components/ai/Feedback'
import Markdown from '../components/ai/Markdown'

// Fleet: every cluster on one page — riskiest first, the same problem on
// several clusters, Kubernetes and add-on version drift.
export default function Fleet() {
    const { user } = useAuth()
    const [f, setF] = useState(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState(null)
    const [summary, setSummary] = useState(null)
    const load = useCallback(() => {
        setLoading(true)
        apiFetch('/api/clusters/fleet').then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || `The server answered ${r.status}`); setF(d); setError(null) }).catch(e => setError(e.message)).finally(() => setLoading(false))
    }, [])
    useEffect(() => { load() }, [load])
    const summarize = async () => { setSummary({ loading: true }); try { const { ok, data } = await aiJob('/api/ai/fleet/summary', {}); setSummary(ok ? data : { error: data.error }) } catch (e) { setSummary({ error: e.message || 'No connection to KubeEZ' }) } }

    return (
        <div className="max-w-7xl mx-auto space-y-6">
            <PageHeader icon={Globe2} eyebrow="Overview" title="Fleet" description="Every cluster on one page — riskiest first, problems shared by several clusters, versions that drifted apart."
                actions={<>
                    <button onClick={load} disabled={loading} className="kz-btn-ghost !py-2"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh</button>
                    {can(user?.role, 'ai:use') && f?.clusters.length > 0 && <button onClick={summarize} disabled={summary?.loading} className="kz-btn-primary !py-2">{summary?.loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} What needs attention (AI)</button>}
                </>} />
            {error && <p role="alert" className="text-sm text-red-300">The fleet could not be loaded: {error}{f ? ' — showing the last known state.' : ''}</p>}
            {!f && loading && <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-blue-400" /></div>}
            {summary && !summary.loading && (
                <div className={`rounded-2xl border p-4 text-sm ${summary.error ? 'border-amber-400/25 text-amber-100' : 'border-violet-400/25 bg-violet-500/[0.05] text-slate-200'}`}>
                    {summary.error || <><div className="leading-relaxed"><Markdown text={summary.summary} /></div><div className="mt-2 flex items-center gap-3 text-[10px] text-slate-500"><span>{summary.engine?.provider} · {summary.engine?.model}</span><Feedback traceId={summary.engine?.traceId} /></div></>}
                </div>
            )}
            {f && (
                <>
                    <StatGrid className="grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
                        <StatTile icon={Server} label="Clusters" value={f.totals.clusters} />
                        <StatTile icon={ShieldAlert} label="High risk" value={f.totals.high} tone={f.totals.high ? 'bad' : 'good'} />
                        <StatTile icon={AlertTriangle} label="Open problems" value={f.totals.open} tone={f.totals.open ? 'warn' : 'good'} sub={f.totals.critical ? `${f.totals.critical} critical` : null} />
                        <StatTile icon={CalendarX} label="Out of support" value={f.totals.unsupported} tone={f.totals.unsupported ? 'bad' : 'good'} sub="Kubernetes version" />
                        <StatTile icon={GitCompareArrows} label="Version spread" value={`${f.k8s.spread} minor`} tone={f.k8s.spread > 1 ? 'warn' : 'good'} />
                    </StatGrid>

                    {f.shared.length > 0 && (
                        <section className="kz-card p-5 space-y-3">
                            <h3 className="flex items-center gap-2 text-base font-semibold text-white"><Layers className="w-4 h-4 text-amber-300" /> The same problem on several clusters</h3>
                            <p className="text-xs text-slate-400">Often one root cause — the same image, setting or dependency rolled out everywhere. Fix it once.</p>
                            <ul className="space-y-2">
                                {f.shared.map(s => (
                                    <li key={`${s.reason}|${s.workload}`} className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/20 bg-amber-500/[0.04] p-3 text-sm">
                                        <AlertTriangle className="w-4 h-4 text-amber-300" />
                                        <span className="text-white font-semibold">{s.label}</span>
                                        {s.workload && <span className="font-mono text-xs text-slate-400">{s.workload}</span>}
                                        <span className="text-xs text-slate-400 flex-1">on {s.clusters.length} clusters: {s.clusters.join(', ')}</span>
                                        <Link to="/incidents" className="text-xs text-blue-300 hover:underline">Incidents →</Link>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    )}

                    <section className="kz-card p-5">
                        <h3 className="text-base font-semibold text-white mb-3">Clusters — riskiest first</h3>
                        {!f.clusters.length && <p className="text-sm text-slate-400">No clusters yet.</p>}
                        <div className="overflow-x-auto">
                            <table className="kz-table w-full text-sm">
                                <thead><tr><th className="py-2 pr-3">Cluster</th><th className="pr-3" title="Health score: 100 is safest; every point off has a reason on the cluster page">Health</th><th className="pr-3">Biggest risk</th><th className="pr-3">Kubernetes</th><th className="pr-3">Nodes</th><th className="pr-3">Open</th><th>Add-ons</th></tr></thead>
                                <tbody>
                                    {f.clusters.map(c => (
                                        <tr key={c.id}>
                                            <td className="py-2.5 pr-3"><Link to={`/cluster/${c.id}`} className="font-semibold text-white hover:text-blue-300">{c.name}</Link></td>
                                            <td className="pr-3">{c.risk ? <span className="inline-flex items-center gap-2 whitespace-nowrap"><ScoreRing size={38} score={c.risk.score} level={c.risk.level} title="Health score — 100 is safest" /><span className={`text-xs font-semibold ${RISK_TONE[c.risk.level]?.text}`}>{RISK_TONE[c.risk.level]?.label}</span></span> : '—'}</td>
                                            <td className="pr-3 text-xs text-slate-400">{c.risk?.top || '—'}</td>
                                            <td className="pr-3 font-mono text-xs text-slate-300">{c.k8sVersion || '—'}</td>
                                            <td className="pr-3 text-xs text-slate-400">{c.nodes}{c.controlPlanes > 1 ? ` (${c.controlPlanes} CP)` : ''}</td>
                                            <td className={`pr-3 text-xs ${c.critical ? 'text-red-300' : c.open ? 'text-amber-300' : 'text-slate-500'}`}>{c.open}{c.critical ? ` (${c.critical} critical)` : ''}</td>
                                            <td className="text-[11px] text-slate-500">{c.addons.join(', ') || '—'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </section>

                    <div className="grid md:grid-cols-2 gap-4">
                        <section className="kz-card p-5 space-y-2">
                            <h3 className="flex items-center gap-2 text-base font-semibold text-white"><GitCompareArrows className="w-4 h-4 text-blue-300" /> Kubernetes versions</h3>
                            {f.k8s.versions.map(v => (
                                <p key={v.version} className="text-xs"><span className={`font-mono font-semibold ${v.supported === false ? 'text-red-300' : 'text-slate-200'}`}>{v.version}</span>{v.supported === false && <span className="ml-1 text-red-300">out of support</span>} <span className="text-slate-400">— {v.clusters.join(', ')}</span></p>
                            ))}
                            {!f.k8s.versions.length && <p className="text-xs text-slate-400">No clusters yet.</p>}
                        </section>
                        <section className="kz-card p-5 space-y-2">
                            <h3 className="flex items-center gap-2 text-base font-semibold text-white"><GitCompareArrows className="w-4 h-4 text-violet-300" /> Add-ons on different versions</h3>
                            {!f.addonDrift.length && <p className="text-xs text-emerald-300">The same versions everywhere.</p>}
                            {f.addonDrift.map(d => (
                                <div key={d.addon} className="text-xs"><p className="font-semibold text-slate-200">{d.addon}</p>{d.versions.map(v => <p key={v.version} className="ml-3 text-slate-400"><span className="font-mono text-slate-300">{v.version}</span> — {v.clusters.join(', ')}</p>)}</div>
                            ))}
                        </section>
                    </div>
                </>
            )}
        </div>
    )
}
