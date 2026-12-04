// Cluster Pulse — the Overview's live picture: the cluster's "weather", a heartbeat line of CPU and
// memory, and every node with its pods as dots (green running, amber starting, red crashing).
// Reads GET /api/clusters/:id/pulse every 15 s (the server keeps one read per 10 s).
import { useState, useEffect, useMemo, useRef } from 'react'
import { Loader2, Sun, CloudSun, CloudRain, CloudLightning, CloudOff, Crown, Server, X, Compass, RefreshCw } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'
import { HowTo } from '../security/SecurityExtras'

const WEATHER = {
    clear: { icon: Sun, tone: 'text-emerald-300', ring: 'from-emerald-400/25', words: 'All calm' },
    cloudy: { icon: CloudSun, tone: 'text-amber-300', ring: 'from-amber-400/25', words: 'Keep an eye on it' },
    rain: { icon: CloudRain, tone: 'text-orange-300', ring: 'from-orange-400/25', words: 'Something is failing' },
    storm: { icon: CloudLightning, tone: 'text-red-300', ring: 'from-red-500/30', words: 'Needs you now' },
    unknown: { icon: CloudOff, tone: 'text-slate-400', ring: 'from-slate-400/20', words: 'No signal' }
}
const DOT = { running: 'bg-emerald-400', starting: 'bg-amber-400', crashing: 'bg-red-500 kz-pulse-dot', done: 'bg-slate-500/60' }
const LABEL = { running: 'Running', starting: 'Starting / not ready', crashing: 'Crashing', done: 'Finished (job)' }
// validated pair (dataviz): CPU blue, memory pink — never the status colours of the dots
const SERIES = [{ key: 'cpu', label: 'CPU', color: '#3b82f6' }, { key: 'memory', label: 'Memory', color: '#ec4899' }]

function Heartbeat({ samples }) {
    const [hover, setHover] = useState(null)
    const ref = useRef(null)
    const pts = samples.filter(s => s.cpu != null || s.memory != null)
    if (pts.length < 2) return <p className="text-[11px] text-slate-500">The heartbeat line fills in while this page is open (one point every 20 s{samples.length && samples[0].cpu == null ? '; CPU and memory need metrics-server' : ''}).</p>
    const W = 320, H = 70, t0 = pts[0].at, t1 = pts[pts.length - 1].at
    const x = (t) => ((t - t0) / Math.max(1, t1 - t0)) * W
    const y = (v) => H - 4 - (Math.min(100, Math.max(0, v)) / 100) * (H - 8)
    const path = (k) => pts.filter(p => p[k] != null).map((p, i) => `${i ? 'L' : 'M'}${x(p.at).toFixed(1)},${y(p[k]).toFixed(1)}`).join(' ')
    const last = pts[pts.length - 1]
    const onMove = (e) => {
        const r = ref.current.getBoundingClientRect()
        const t = t0 + ((e.clientX - r.left) / r.width) * (t1 - t0)
        setHover(pts.reduce((a, p) => Math.abs(p.at - t) < Math.abs(a.at - t) ? p : a, pts[0]))
    }
    return (
        <div className="relative">
            <div className="flex items-center gap-3 mb-1 text-[10px] text-slate-400">
                {SERIES.map(s => <span key={s.key} className="flex items-center gap-1"><span className="w-3 h-0.5 rounded" style={{ background: s.color }} />{s.label} <b className="text-slate-200">{last[s.key] ?? '—'}%</b></span>)}
                <span className="ml-auto">last {Math.round((t1 - t0) / 60e3) || 1} min · average of the nodes</span>
            </div>
            <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="w-full h-[70px] overflow-visible" preserveAspectRatio="none" onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label={`CPU ${last.cpu ?? 'unknown'}%, memory ${last.memory ?? 'unknown'}%`}>
                {[25, 50, 75].map(v => <line key={v} x1="0" x2={W} y1={y(v)} y2={y(v)} stroke="currentColor" className="text-white/[0.06]" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
                {SERIES.map(s => <path key={s.key} d={path(s.key)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
                {hover && <line x1={x(hover.at)} x2={x(hover.at)} y1="0" y2={H} stroke="currentColor" className="text-white/30" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
            </svg>
            {hover && (
                <div className="pointer-events-none absolute top-5 z-10 rounded-lg border border-white/10 bg-[#0b0b0f]/95 px-2 py-1 text-[10px] text-slate-200 shadow-xl" style={{ left: `min(calc(${(x(hover.at) / W) * 100}% + 8px), calc(100% - 9rem))` }}>
                    <div className="text-slate-400">{new Date(hover.at).toLocaleTimeString()}</div>
                    <div>CPU {hover.cpu ?? '—'}% · Memory {hover.memory ?? '—'}%</div>
                    {hover.crashing > 0 && <div className="text-red-300">{hover.crashing} pod{hover.crashing === 1 ? '' : 's'} crashing</div>}
                </div>
            )}
        </div>
    )
}

function Meter({ label, value }) {
    const tone = value == null ? 'bg-slate-600' : value >= 90 ? 'bg-red-500' : value >= 70 ? 'bg-amber-400' : 'bg-emerald-400'
    return (
        <div className="flex items-center gap-1.5 text-[10px] text-slate-400" title={value == null ? 'Needs metrics-server' : `${label} ${value}%`}>
            <span className="w-7">{label}</span>
            <span className="flex-1 h-1.5 rounded-full bg-white/[0.06] overflow-hidden"><span className={`block h-full rounded-full ${tone}`} style={{ width: `${value ?? 0}%`, transition: 'width .8s' }} /></span>
            <span className="w-8 text-right text-slate-300">{value == null ? '—' : `${value}%`}</span>
        </div>
    )
}

function NodeCard({ node, pods, onPick, picked }) {
    return (
        <div className={`rounded-2xl border p-3 ${node.ready ? 'border-white/8 bg-white/[0.02]' : 'border-red-500/40 bg-red-500/[0.06]'}`}>
            <div className="flex items-center gap-2 mb-2">
                <span className="kz-hex w-7 h-7 flex items-center justify-center bg-gradient-to-br from-blue-500/30 to-violet-500/20 text-blue-200">
                    {node.controlPlane ? <Crown className="w-3.5 h-3.5" /> : <Server className="w-3.5 h-3.5" />}
                </span>
                <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-white truncate" title={node.name}>{node.name}</p>
                    <p className="text-[10px] text-slate-500">{node.controlPlane ? 'control-plane' : 'worker'} · {node.capacity.cores} CPU · {node.capacity.memoryGi} GiB{node.version ? ` · ${node.version}` : ''}</p>
                </div>
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${node.ready ? 'text-emerald-300 border-emerald-400/30' : 'text-red-300 border-red-400/40'}`}>{node.ready ? 'Ready' : 'Not ready'}</span>
            </div>
            <div className="space-y-1 mb-2.5">
                <Meter label="CPU" value={node.cpu} />
                <Meter label="Mem" value={node.memory} />
            </div>
            <div className="flex flex-wrap gap-1" role="list" aria-label={`Pods on ${node.name}`}>
                {pods.map(p => (
                    <button key={`${p.namespace}/${p.name}`} role="listitem" onClick={() => onPick(p, node)}
                        title={`${p.namespace}/${p.name} — ${LABEL[p.state]}${p.reason ? ` (${p.reason})` : ''}${p.restarts ? ` · ${p.restarts} restarts` : ''}`}
                        aria-label={`${p.namespace}/${p.name}: ${LABEL[p.state]}`}
                        className={`w-3 h-3 rounded-[4px] ${DOT[p.state]} hover:scale-150 transition-transform ${picked === `${p.namespace}/${p.name}` ? 'ring-2 ring-white scale-150' : ''}`} />
                ))}
                {!pods.length && <span className="text-[10px] text-slate-500">No pods{node.pods.length ? ' match the filter' : ''}</span>}
            </div>
        </div>
    )
}

export default function ClusterPulse({ clusterId, onOpenTab }) {
    const [p, setP] = useState(null)
    const [error, setError] = useState(null)
    const [loading, setLoading] = useState(false)
    const [filter, setFilter] = useState('all')   // all | problems
    const [ns, setNs] = useState('')
    const [pick, setPick] = useState(null)

    const load = () => {
        setLoading(true)
        apiFetch(`/api/clusters/${clusterId}/pulse`).then(async r => {
            const d = await r.json().catch(() => ({}))
            if (r.status === 403 && d.code === 'FEATURE_OFF') { setP({ off: true }); return }
            if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`)
            setP(d); setError(null)
        }).catch(e => setError(e.message)).finally(() => setLoading(false))
    }
    useEffect(() => {
        load()
        const t = setInterval(() => { if (!document.hidden) load() }, 15000)
        return () => clearInterval(t)
    }, [clusterId])   // eslint-disable-line react-hooks/exhaustive-deps

    const namespaces = useMemo(() => [...new Set((p?.nodes || []).flatMap(n => n.pods).concat(p?.unscheduled || []).map(x => x.namespace))].sort(), [p])
    const keep = (x) => (filter === 'all' || x.state === 'crashing' || x.state === 'starting') && (!ns || x.namespace === ns)

    if (p?.off) return null
    const w = WEATHER[p?.weather?.kind] || WEATHER.unknown
    const Icon = w.icon
    const c = p?.counts || {}

    return (
        <div className="glass rounded-[28px] border border-white/8 p-5 md:p-6 relative overflow-hidden mb-6">
            <div className={`pointer-events-none absolute -top-24 -left-24 w-72 h-72 rounded-full bg-gradient-to-br ${w.ring} to-transparent blur-2xl`} />
            <div className="relative grid gap-6 lg:grid-cols-[minmax(0,18rem)_1fr]">
                {/* weather + heartbeat */}
                <div className="space-y-4">
                    <div className="flex items-center justify-between">
                        <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-slate-400">Cluster pulse</p>
                        <button onClick={load} disabled={loading} aria-label="Refresh" className="p-1.5 rounded-lg border border-white/10 text-slate-300 hover:bg-white/5 disabled:opacity-50"><RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
                    </div>
                    {!p && !error ? (
                        <div className="py-8 flex items-center gap-2 text-xs text-slate-500"><Loader2 className="w-4 h-4 animate-spin" /> Listening to the cluster…</div>
                    ) : (
                        <div className="flex items-center gap-4">
                            <Icon className={`w-14 h-14 ${w.tone} kz-float`} strokeWidth={1.5} />
                            <div>
                                <p className={`font-display text-2xl font-bold ${w.tone}`}>{p?.weather?.label || 'No signal'}</p>
                                <p className="text-xs text-slate-300">{w.words}</p>
                                <p className="text-[11px] text-slate-500 mt-0.5">{error || p?.weather?.why}</p>
                            </div>
                        </div>
                    )}
                    {p?.ok && (
                        <>
                            <div className="grid grid-cols-4 gap-1.5 text-center">
                                {[['running', c.running, 'text-emerald-300'], ['starting', c.starting, 'text-amber-300'], ['crashing', c.crashing, 'text-red-300'], ['restarts', c.restarts, 'text-slate-200']].map(([k, v, tone]) => (
                                    <div key={k} className="rounded-xl bg-white/[0.03] border border-white/5 py-2">
                                        <p className={`text-lg font-black ${tone}`}>{v ?? 0}</p>
                                        <p className="text-[9px] uppercase tracking-wider text-slate-500">{k}</p>
                                    </div>
                                ))}
                            </div>
                            <Heartbeat samples={p.samples || []} />
                        </>
                    )}
                </div>

                {/* node map */}
                <div className="min-w-0 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                        {[['all', 'All pods'], ['problems', 'Only problems']].map(([k, l]) => (
                            <button key={k} onClick={() => setFilter(k)} className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${filter === k ? 'border-blue-400/40 bg-blue-500/15 text-white' : 'border-white/10 text-slate-400 hover:text-white'}`}>{l}</button>
                        ))}
                        <select value={ns} onChange={e => setNs(e.target.value)} aria-label="Namespace" className="px-2 py-1 rounded-lg text-[11px] bg-white/5 border border-white/10 text-slate-200">
                            <option value="">Every namespace</option>
                            {namespaces.map(n => <option key={n} value={n}>{n}</option>)}
                        </select>
                        <span className="ml-auto flex flex-wrap gap-2.5 text-[10px] text-slate-400">
                            {Object.entries(LABEL).map(([k, l]) => <span key={k} className="flex items-center gap-1"><span className={`w-2.5 h-2.5 rounded-[3px] ${DOT[k].split(' ')[0]}`} />{l}</span>)}
                        </span>
                    </div>
                    {p?.ok ? (
                        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                            {p.nodes.map(n => <NodeCard key={n.name} node={n} pods={n.pods.filter(keep)} onPick={(x, node) => setPick({ ...x, node: node.name })} picked={pick && `${pick.namespace}/${pick.name}`} />)}
                            {p.unscheduled.filter(keep).length > 0 && (
                                <div className="rounded-2xl border border-dashed border-amber-400/40 p-3">
                                    <p className="text-xs font-bold text-amber-200 mb-1">Waiting for a node</p>
                                    <p className="text-[10px] text-slate-400 mb-2">No node has room, or the pods ask for one that does not exist.</p>
                                    <div className="flex flex-wrap gap-1">{p.unscheduled.filter(keep).map(x => <button key={`${x.namespace}/${x.name}`} onClick={() => setPick({ ...x, node: null })} title={`${x.namespace}/${x.name}`} className={`w-3 h-3 rounded-[4px] ${DOT[x.state]}`} />)}</div>
                                </div>
                            )}
                        </div>
                    ) : p && !p.ok && <p className="text-xs text-amber-300">The cluster did not answer — the map shows again on the next read.</p>}
                    {c.hidden > 0 && <p className="text-[10px] text-slate-500">{c.hidden} pods in namespaces you have no access to are not shown.</p>}

                    {pick && (
                        <div className="flex flex-wrap items-start gap-3 rounded-xl border border-white/10 bg-black/20 p-3 text-xs kz-rise">
                            <span className={`mt-1 w-3 h-3 rounded-[4px] ${DOT[pick.state].split(' ')[0]}`} />
                            <div className="flex-1 min-w-[12rem]">
                                <p className="font-bold text-white break-all">{pick.namespace}/{pick.name}</p>
                                <p className="text-slate-400">{LABEL[pick.state]}{pick.reason ? ` — ${pick.reason}` : ''} · {pick.restarts} restart{pick.restarts === 1 ? '' : 's'}{pick.owner ? ` · ${pick.owner}` : ''} · {pick.node ? `on ${pick.node}` : 'not on a node yet'}</p>
                                {pick.state === 'crashing' && <p className="text-[11px] text-red-200/80 mt-1">{pick.reason === 'ImagePullBackOff' || pick.reason === 'ErrImagePull' ? 'The image cannot be pulled: check its name and tag, and the registry login (Add-ons → Registry pull secrets).' : pick.reason === 'OOMKilled' ? 'The container ran out of memory: raise its memory limit.' : 'The container keeps stopping: open its logs in the Explorer to see why.'}</p>}
                            </div>
                            <button onClick={() => onOpenTab?.('explorer')} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/10 font-bold"><Compass className="w-3.5 h-3.5" /> Logs & events</button>
                            <button onClick={() => setPick(null)} aria-label="Close" className="p-1.5 rounded-lg text-slate-400 hover:text-white"><X className="w-3.5 h-3.5" /></button>
                        </div>
                    )}
                    <HowTo id="cluster-pulse" steps={[
                        'The weather sums the cluster up: Clear (all fine), Cloudy (watch it — busy nodes, pods starting, critical vulnerabilities), Rain (pods crashing or an open incident), Storm (a node down or several incidents).',
                        'Each card is a node, with its CPU and memory use (needs metrics-server — install it from Add-ons). Each small square is a pod: green running, amber starting, red crashing, grey a finished job.',
                        'Click a square to see the pod, why it fails and open its logs and events in the Explorer. "Only problems" and the namespace list narrow the map.',
                        'The heartbeat line shows the nodes\' average CPU and memory while this page is open. Everything refreshes every 15 seconds.'
                    ]} />
                </div>
            </div>
        </div>
    )
}
