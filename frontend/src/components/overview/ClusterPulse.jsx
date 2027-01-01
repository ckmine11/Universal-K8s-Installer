// Cluster Pulse — the Overview's live picture: the cluster's "weather", the pod counts, a heartbeat
// line of CPU and memory, and the node bay (NodeBay.jsx): each node as a bay with its capacity and a
// slot per pod, and the pods by risk with what to do.
// Reads GET /api/clusters/:id/pulse every 15 s (the server keeps one read per 10 s).
import { useState, useEffect, useRef } from 'react'
import { Loader2, Sun, CloudSun, CloudRain, CloudLightning, CloudOff, RefreshCw } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'
import { HowTo } from '../security/SecurityExtras'
import NodeBay from './NodeBay'

const WEATHER = {
    clear: { icon: Sun, tone: 'text-emerald-300', ring: 'from-emerald-400/25', words: 'All calm' },
    cloudy: { icon: CloudSun, tone: 'text-amber-300', ring: 'from-amber-400/25', words: 'Keep an eye on it' },
    rain: { icon: CloudRain, tone: 'text-orange-300', ring: 'from-orange-400/25', words: 'Something is failing' },
    storm: { icon: CloudLightning, tone: 'text-red-300', ring: 'from-red-500/30', words: 'Needs you now' },
    unknown: { icon: CloudOff, tone: 'text-slate-400', ring: 'from-slate-400/20', words: 'No signal' }
}
// validated pair (dataviz): CPU blue, memory pink — never the status colours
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

export default function ClusterPulse({ clusterId, onOpenTab }) {
    const [p, setP] = useState(null)
    const [error, setError] = useState(null)
    const [loading, setLoading] = useState(false)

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

    if (p?.off) return null
    const w = WEATHER[p?.weather?.kind] || WEATHER.unknown
    const Icon = w.icon
    const c = p?.counts || {}

    return (
        <div className="glass rounded-[28px] border border-white/8 p-4 sm:p-5 md:p-6 relative overflow-hidden mb-6">
            <div className={`pointer-events-none absolute -top-24 -left-24 w-72 h-72 rounded-full bg-gradient-to-br ${w.ring} to-transparent blur-2xl`} />
            <div className="relative space-y-5">
                {/* weather · counts · heartbeat */}
                <div className={`grid gap-4 items-center ${p?.ok ? 'md:grid-cols-2 xl:grid-cols-[minmax(0,17rem)_minmax(0,1fr)_minmax(0,1.2fr)]' : ''}`}>
                    <div>
                        <div className="flex items-center justify-between mb-2">
                            <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-slate-400">Cluster pulse</p>
                            <button onClick={load} disabled={loading} aria-label="Refresh" className="p-1.5 rounded-lg border border-white/10 text-slate-300 hover:bg-white/5 disabled:opacity-50"><RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
                        </div>
                        {!p && !error ? (
                            <div className="py-6 flex items-center gap-2 text-xs text-slate-500"><Loader2 className="w-4 h-4 animate-spin" /> Listening to the cluster…</div>
                        ) : (
                            <div className="flex items-center gap-4">
                                <Icon className={`w-14 h-14 shrink-0 ${w.tone} kz-float`} strokeWidth={1.5} />
                                <div className="min-w-0">
                                    <p className={`font-display text-2xl font-bold ${w.tone}`}>{p?.weather?.label || 'No signal'}</p>
                                    <p className="text-xs text-slate-300">{w.words}</p>
                                    <p className="text-[11px] text-slate-500 mt-0.5 break-words">{error || p?.weather?.why}</p>
                                </div>
                            </div>
                        )}
                    </div>
                    {p?.ok && (
                        <div className="grid grid-cols-4 gap-1.5 text-center">
                            {[['running', c.running, 'text-emerald-300'], ['starting', c.starting, 'text-amber-300'], ['crashing', c.crashing, 'text-red-300'], ['restarts', c.restarts, 'text-slate-200']].map(([k, v, tone]) => (
                                <div key={k} className="rounded-xl bg-white/[0.03] border border-white/5 py-2.5">
                                    <p className={`text-xl font-black ${tone}`}>{v ?? 0}</p>
                                    <p className="text-[9px] uppercase tracking-wider text-slate-500">{k}</p>
                                </div>
                            ))}
                        </div>
                    )}
                    {p?.ok && <div className="md:col-span-2 xl:col-span-1"><Heartbeat samples={p.samples || []} /></div>}
                </div>

                {p?.ok ? <NodeBay pulse={p} onOpenTab={onOpenTab} />
                    : p && !p.ok && <p className="text-xs text-amber-300">The cluster did not answer — the bay shows again on the next read.</p>}
                {c.hidden > 0 && <p className="text-[10px] text-slate-500">{c.hidden} pods in namespaces you have no access to are not shown.</p>}

                <HowTo id="cluster-pulse" steps={[
                    'The weather sums the cluster up: Clear (all fine), Cloudy (watch it — busy nodes, pods starting, critical vulnerabilities), Rain (pods crashing or an open incident), Storm (a node down or several incidents).',
                    'Pick a node at the top (the one with the most trouble is open first). Its bay shows CPU, memory and pods in use — the white tick on a bar is what its pods requested — and a slot for every pod: green running, amber starting, red crashing; a flame marks critical vulnerabilities in its image. Pods that ask for a lot get a wider slot.',
                    'Click a slot, or a pod in the Pods list (most at risk first): its owner, requests, images, risk score and what to do, with its logs and events one click away. "Needs a look", the namespace list and "Find a pod" narrow it.',
                    'The risk score adds up a pod\'s state, restarts, critical vulnerabilities and missing resource requests. The heartbeat line shows the nodes\' average CPU and memory while this page is open. Everything refreshes every 15 seconds.'
                ]} />
            </div>
        </div>
    )
}
