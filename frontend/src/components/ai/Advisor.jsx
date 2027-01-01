import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { ShieldAlert, Coins, Loader2, RefreshCw, Sparkles, ChevronDown, ChevronRight, Search, CheckCircle2, Info } from 'lucide-react'
import { apiFetch, useAuth } from '../../context/AuthContext'
import { can } from '../../config/permissions'
import { aiJob } from './aiJob'
import Feedback from './Feedback'
import Markdown from './Markdown'
import LoadError from '../ui/LoadError'

// AI → Advisor: security and cost per workload, facts first, AI summary on demand.
const SEV = { high: '!text-red-300 !border-red-400/30 !bg-red-500/10', medium: '!text-amber-300 !border-amber-400/30 !bg-amber-500/10', low: '!text-slate-300 !border-white/15 !bg-white/5' }
const KIND = { over: ['Asks for too much', 'text-amber-300'], under: ['Asks for too little', 'text-red-300'], 'no-requests': ['No requests set', 'text-amber-300'], idle: ['Idle', 'text-slate-400'] }
const PAGE = 50
const cores = (c) => c >= 1 ? `${+c.toFixed(2)}` : `${Math.max(1, Math.round(c * 1000))}m`
const mem = (b) => b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)}Gi` : `${Math.max(1, Math.round(b / 1024 ** 2))}Mi`
const pct = (a, b) => b ? Math.round(100 * a / b) : 0

function Bar({ label, used, requested, total, fmt }) {
    return (
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
            <div className="flex flex-wrap justify-between gap-x-3 text-xs"><span className="font-semibold text-slate-200">{label}</span><span className="text-slate-400">{fmt(used)} used · {fmt(requested)} requested · {fmt(total)} in all</span></div>
            <div className="mt-2 h-2 rounded-full bg-white/10 overflow-hidden relative">
                <div className="absolute inset-y-0 left-0 bg-blue-400/40" style={{ width: `${Math.min(100, pct(requested, total))}%` }} />
                <div className="absolute inset-y-0 left-0 bg-emerald-400" style={{ width: `${Math.min(100, pct(used, total))}%` }} />
            </div>
        </div>
    )
}

const More = ({ shown, total, onMore }) => total > shown ? (
    <div className="flex items-center justify-center gap-3 pt-1 text-xs text-slate-500">{shown} of {total}<button type="button" onClick={onMore} className="kz-btn-ghost !py-1.5 !text-xs">Show more</button></div>
) : null

export default function Advisor({ clusterId }) {
    const { user } = useAuth()
    const [a, setA] = useState(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState(null)
    const [showSystem, setShowSystem] = useState(false)
    const [summary, setSummary] = useState(null)
    const [open, setOpen] = useState(null)
    const [tab, setTab] = useState('security')
    const [sev, setSev] = useState(null)
    const [q, setQ] = useState('')
    const [max, setMax] = useState(PAGE)
    const seq = useRef(0)
    useEffect(() => { setMax(PAGE) }, [tab, sev, q, showSystem])

    const load = useCallback(async (refresh = false) => {
        const mine = ++seq.current
        setLoading(true); setError(null)
        try {
            const res = await apiFetch(`/api/clusters/${clusterId}/advisor${refresh ? '?refresh=1' : ''}`)
            const d = await res.json().catch(() => ({}))
            if (!res.ok || !d.security) throw new Error(d.error || 'Could not read the cluster')
            if (mine === seq.current) { setA(d); if (refresh) setSummary(null) }   // the AI's words were about the old facts
        } catch (e) { if (mine === seq.current) setError(e.message) } finally { if (mine === seq.current) setLoading(false) }
    }, [clusterId])
    useEffect(() => { load(); return () => { seq.current++ } }, [load])

    const summarize = async () => {
        const again = !!summary
        setSummary({ loading: true })
        const { ok, data } = await aiJob(`/api/ai/advisor/${clusterId}/summary`, { fresh: again })
        setSummary(ok ? data : { error: data.error })
    }

    const match = useCallback((x) => (showSystem || x.scope === 'app') && `${x.namespace}/${x.workload} ${x.text || x.advice?.text || ''}`.toLowerCase().includes(q.trim().toLowerCase()), [showSystem, q])
    const allFindings = useMemo(() => (a?.security.findings || []).filter(match), [a, match])
    const findings = sev ? allFindings.filter(f => f.severity === sev) : allFindings
    const costs = useMemo(() => (a?.cost.workloads || []).filter(match), [a, match])

    if (!a) return loading
        ? <div className="kz-card p-10 flex flex-col items-center gap-3 text-sm text-slate-400"><Loader2 className="w-6 h-6 animate-spin text-blue-400" /> Looking at every workload of the cluster…</div>
        : <LoadError what="Could not check this cluster" error={error} onRetry={() => load()} />

    const score = a.security.score, { high, medium, low } = a.security.counts
    const tone = score >= 80 ? ['text-emerald-300', 'bg-emerald-400', 'Good'] : score >= 50 ? ['text-amber-300', 'bg-amber-400', 'Needs work'] : ['text-red-300', 'bg-red-500', 'At risk']
    const hidden = (list) => list.filter(x => x.scope !== 'app').length
    const systemHidden = showSystem ? 0 : hidden(tab === 'security' ? a.security.findings : a.cost.workloads)
    const pickSev = (s) => { setTab('security'); setSev(x => x === s ? null : s) }

    return (
        <div className="space-y-5">
            <div className="grid gap-3 md:grid-cols-3">
                <div className="kz-card p-4">
                    <p className="flex items-center gap-1.5 text-xs text-slate-400"><ShieldAlert className="w-4 h-4 text-blue-300" /> Security score</p>
                    <p className="mt-2 flex items-baseline gap-1.5"><span className={`font-display text-3xl font-semibold ${tone[0]}`}>{score}</span><span className="text-sm text-slate-500">/100</span><span className={`ml-auto text-xs font-semibold ${tone[0]}`}>{tone[2]}</span></p>
                    <div className="mt-2 h-1.5 rounded-full bg-white/10 overflow-hidden"><div className={`h-full rounded-full ${tone[1]}`} style={{ width: `${score}%` }} /></div>
                </div>
                <div className="kz-card p-4">
                    <p className="text-xs text-slate-400">Findings in your workloads</p>
                    <div className="mt-2 grid grid-cols-3 gap-2">
                        {[['high', high, 'text-red-300'], ['medium', medium, 'text-amber-300'], ['low', low, 'text-slate-300']].map(([s, n, c]) => (
                            <button key={s} type="button" aria-pressed={sev === s} onClick={() => pickSev(s)} title={`Show ${s} findings only`} className={`rounded-xl border px-2 py-1.5 text-left ${sev === s ? 'border-blue-400/60 bg-blue-500/10' : 'border-white/[0.07] hover:bg-white/5'}`}>
                                <span className={`block text-xl font-semibold ${n ? c : 'text-slate-500'}`}>{n}</span><span className="block text-[11px] capitalize text-slate-500">{s}</span>
                            </button>
                        ))}
                    </div>
                </div>
                <div className="kz-card p-4">
                    <p className="flex items-center gap-1.5 text-xs text-slate-400"><Coins className="w-4 h-4 text-amber-300" /> Could be saved</p>
                    {a.cost.savings
                        ? <><p className={`mt-2 font-display text-3xl font-semibold ${a.cost.savings.monthly > 0 ? 'text-emerald-300' : 'text-slate-300'}`}>{a.cost.rates.currency}{a.cost.savings.monthly.toLocaleString('en-IN')}<span className="text-sm font-normal text-slate-500"> / month</span></p>
                            <p className="mt-1 text-[11px] text-slate-500">{a.cost.savings.monthly > 0 ? `${cores(a.cost.savings.cpu)} CPU and ${mem(a.cost.savings.mem)} asked for but not used` : 'Nothing much to save right now'}</p></>
                        : <p className="mt-2 text-xs text-slate-500">Shown to members who see the whole cluster.</p>}
                </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
                <p className="text-xs text-slate-500 flex-1 min-w-[220px]">Checked {new Date(a.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Usage is what runs right now — check again at a busy time before you cut requests.{a.limited ? ' You see only your namespaces.' : ''}</p>
                <button onClick={() => load(true)} disabled={loading} className="kz-btn-ghost !py-1.5 !text-xs"><RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Check again</button>
                {can(user?.role, 'ai:use', clusterId) && <button onClick={summarize} disabled={summary?.loading} className="kz-btn-primary !py-1.5 !text-xs">{summary?.loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />} What to fix first (AI)</button>}
            </div>
            {error && <LoadError what="Could not check again — this is the last result" error={error} onRetry={() => load(true)} busy={loading} />}
            {summary && !summary.loading && (
                <div className={`rounded-2xl border p-4 text-sm ${summary.error ? 'border-amber-400/25 bg-amber-500/[0.06] text-amber-100' : 'border-violet-400/25 bg-violet-500/[0.05] text-slate-200'}`}>
                    {summary.error || <><p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-violet-200"><Sparkles className="w-3.5 h-3.5" /> Fix these first</p><div className="leading-relaxed"><Markdown text={summary.summary} /></div><div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-500"><span>{summary.engine?.provider} · {summary.engine?.model}</span><Feedback key={summary.engine?.traceId} traceId={summary.engine?.traceId} /></div></>}
                </div>
            )}

            <section className="kz-card p-5 space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                    <div className="flex gap-1 rounded-xl border border-white/[0.07] bg-white/[0.02] p-1" role="tablist" aria-label="Advice">
                        {[['security', 'Security', ShieldAlert, allFindings.length], ['cost', 'Cost', Coins, costs.length]].map(([k, l, Icon, n]) => (
                            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${tab === k ? 'bg-blue-500/20 text-white' : 'text-slate-400 hover:text-white'}`}><Icon className="w-3.5 h-3.5" /> {l} <span className="text-slate-500">{n}</span></button>
                        ))}
                    </div>
                    <div className="relative flex-1 min-w-[180px] max-w-xs">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
                        <input className="kz-input !pl-9 !py-1.5 !text-xs" value={q} onChange={e => setQ(e.target.value)} placeholder="Find a workload or namespace" aria-label="Find a workload" />
                    </div>
                    {sev && tab === 'security' && <button type="button" onClick={() => setSev(null)} className={`kz-chip ${SEV[sev]}`}>{sev} only ✕</button>}
                    <label className="ml-auto flex items-center gap-1.5 text-xs text-slate-400"><input type="checkbox" checked={showSystem} onChange={e => setShowSystem(e.target.checked)} /> System & add-ons too</label>
                </div>

                {tab === 'security' && <>
                    {!findings.length && <p className="flex items-center gap-2 py-4 text-sm text-slate-300">{q || sev ? 'Nothing matches.' : <><CheckCircle2 className="w-4 h-4 text-emerald-300" /> No findings in your workloads.</>}</p>}
                    <ul className="space-y-1.5">
                        {findings.slice(0, max).map(f => {
                            const key = `${f.namespace}/${f.workload}/${f.key}`, on = open === key
                            return (
                                <li key={key} className="rounded-xl border border-white/[0.07] bg-white/[0.02]">
                                    <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : key)} className="w-full flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1 p-3 text-left text-xs">
                                        {on ? <ChevronDown className="w-3.5 h-3.5 shrink-0 text-slate-500" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0 text-slate-500" />}
                                        <span className={`kz-chip shrink-0 w-[72px] justify-center ${SEV[f.severity]}`}>{f.severity}</span>
                                        <span className="flex-1 min-w-0"><span className="block text-slate-200">{f.text}</span><span className="block font-mono text-[11px] text-slate-500 break-all">{f.namespace}/{f.workload}</span></span>
                                        {f.scope !== 'app' && <span className="kz-chip !text-slate-500 shrink-0">{f.scope}</span>}
                                    </button>
                                    {on && <p className="border-t border-white/5 px-4 py-2.5 text-xs text-slate-300"><b className="text-blue-200">How to fix it: </b>{f.fix}</p>}
                                </li>
                            )
                        })}
                    </ul>
                    <More shown={Math.min(max, findings.length)} total={findings.length} onMore={() => setMax(m => m + PAGE)} />
                </>}

                {tab === 'cost' && <>
                    {a.cost.nodes && (
                        <div className="space-y-2">
                            <div className="grid gap-2 md:grid-cols-2">
                                <Bar label={`CPU · ${a.cost.nodes.count} node${a.cost.nodes.count === 1 ? '' : 's'}`} used={a.cost.nodes.used.cpu} requested={a.cost.nodes.requested.cpu} total={a.cost.nodes.total.cpu} fmt={cores} />
                                <Bar label="Memory" used={a.cost.nodes.used.mem} requested={a.cost.nodes.requested.mem} total={a.cost.nodes.total.mem} fmt={mem} />
                            </div>
                            <p className="text-[11px] text-slate-500"><span className="inline-block w-2 h-2 rounded-sm bg-emerald-400 mr-1" />used now <span className="inline-block w-2 h-2 rounded-sm bg-blue-400/40 ml-3 mr-1" />requested · Prices: {a.cost.rates.currency}{a.cost.rates.cpu} per core and {a.cost.rates.currency}{a.cost.rates.memGb} per GiB a month (AI settings → Usage & cost).</p>
                            {a.cost.nodes.used.cpu === 0 && a.cost.nodes.used.mem === 0 && <p className="flex items-start gap-1.5 text-xs text-amber-200"><Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />The nodes did not report what the workloads use, so there is no cost advice right now.</p>}
                        </div>
                    )}
                    {!costs.length && <p className="flex items-center gap-2 py-4 text-sm text-slate-300">{q ? 'Nothing matches.' : <><CheckCircle2 className="w-4 h-4 text-emerald-300" /> Nothing to change in your workloads.</>}</p>}
                    {costs.length > 0 && (
                        <div className="overflow-x-auto">
                            <table className="w-full text-xs">
                                <thead className="text-left text-slate-500"><tr><th className="py-2 pr-3 font-medium">Workload</th><th className="pr-3 font-medium">Advice</th><th className="pr-3 font-medium">Why</th><th className="font-medium">Requests to set{' '}<span className="font-normal">(per pod)</span></th></tr></thead>
                                <tbody>
                                    {costs.slice(0, max).map(w => (
                                        <tr key={`${w.namespace}/${w.workload}`} className="border-t border-white/5 align-top">
                                            <td className="py-2.5 pr-3 font-mono text-slate-300">{w.workload}<span className="block text-[11px] text-slate-500">{w.namespace}{w.pods > 1 ? ` · ${w.pods} pods` : ''}</span></td>
                                            <td className={`py-2.5 pr-3 whitespace-nowrap font-semibold ${KIND[w.advice.kind][1]}`}>{KIND[w.advice.kind][0]}</td>
                                            <td className="py-2.5 pr-3 text-slate-400 min-w-[220px]">{w.advice.text}</td>
                                            <td className="py-2.5 font-mono text-[11px] text-blue-200 whitespace-nowrap">{w.advice.suggest ? <>cpu {cores(w.advice.suggest.cpu / Math.max(1, w.pods))}<br />memory {mem(w.advice.suggest.mem / Math.max(1, w.pods))}</> : '—'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                    <More shown={Math.min(max, costs.length)} total={costs.length} onMore={() => setMax(m => m + PAGE)} />
                </>}
                {systemHidden > 0 && <p className="text-[11px] text-slate-500">{systemHidden} more in system namespaces and add-ons — tick "System & add-ons too" to see them.</p>}
            </section>
        </div>
    )
}
