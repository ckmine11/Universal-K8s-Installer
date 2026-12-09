// Node bay — one node drawn as a server bay: its capacity (CPU, memory, pods) along the top, every pod
// in a slot (bigger slots for pods that ask for more), and a side panel listing the pods by risk with
// the detail of the one picked: owner, requests, images, risk score and what to do.
// Phones: the node chips scroll, the slots are two across, the panel follows below.
import { useState, useMemo, useEffect } from 'react'
import { Crown, Server, Search, AlertOctagon, Loader2, CheckCircle2, Hourglass, Box, RotateCcw, Flame, ChevronDown, Compass, Info } from 'lucide-react'

const STATE = {
    crashing: { label: 'Crashing', icon: AlertOctagon, chip: 'text-red-200 bg-red-500/15 border-red-400/30', box: 'bg-red-500/15 text-red-300', dot: 'bg-red-500' },
    starting: { label: 'Starting', icon: Loader2, chip: 'text-amber-200 bg-amber-500/15 border-amber-400/30', box: 'bg-amber-500/15 text-amber-300', dot: 'bg-amber-400' },
    running: { label: 'Running', icon: CheckCircle2, chip: 'text-emerald-200 bg-emerald-500/10 border-emerald-400/25', box: 'bg-emerald-500/10 text-emerald-300', dot: 'bg-emerald-400' },
    done: { label: 'Finished', icon: Box, chip: 'text-slate-300 bg-white/5 border-white/10', box: 'bg-white/5 text-slate-400', dot: 'bg-slate-500' }
}
// risk score → a word and its colour (the same steps as the security severities)
const riskOf = (r) => r >= 70 ? { label: 'Critical', chip: 'text-red-200 bg-red-500/15 border-red-400/30', bar: 'bg-red-500' }
    : r >= 40 ? { label: 'High', chip: 'text-orange-200 bg-orange-500/15 border-orange-400/30', bar: 'bg-orange-500' }
        : r >= 15 ? { label: 'Medium', chip: 'text-amber-200 bg-amber-500/10 border-amber-400/25', bar: 'bg-amber-400' }
            : { label: 'Low', chip: 'text-emerald-200 bg-emerald-500/10 border-emerald-400/25', bar: 'bg-emerald-400' }
const age = (iso) => { const s = (Date.now() - Date.parse(iso)) / 1000; return !iso || Number.isNaN(s) ? '—' : s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 86400 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d` }
const cpuText = (c) => !c ? 'none' : c < 1 ? `${Math.round(c * 1000)}m` : `${c} cores`
const memText = (m) => !m ? 'none' : m >= 1024 ? `${(m / 1024).toFixed(1)} GiB` : `${m} MiB`
const key = (p) => `${p.namespace}/${p.name}`
// the app's name: a ReplicaSet "web-7d9f8c6b5" belongs to the Deployment "web"
// a static pod (etcd, kube-apiserver …) is owned by its Node: "etcd-master-1" → "etcd"
const appName = (p) => p.owner === 'ReplicaSet' && p.ownerName ? p.ownerName.replace(/-[a-z0-9]{6,10}$/, '')
    : p.owner === 'Node' ? (p.ownerName && p.name.endsWith(`-${p.ownerName}`) ? p.name.slice(0, -p.ownerName.length - 1) : p.name)
        : p.ownerName || p.name

function advice(p) {
    if (p.state === 'crashing') {
        if (/ImagePull|ErrImage|InvalidImage/.test(p.reason)) return { tone: 'red', title: 'The image cannot be pulled', text: 'Check the image name and tag, and the registry login (Add-ons → Registry pull secrets).' }
        if (p.reason === 'OOMKilled') return { tone: 'red', title: 'Out of memory', text: 'The container used more memory than its limit — raise the memory limit or find the leak.' }
        if (/Config/.test(p.reason || '')) return { tone: 'red', title: 'A ConfigMap or Secret is missing', text: 'The pod refers to a ConfigMap, Secret or key that does not exist in its namespace.' }
        return { tone: 'red', title: 'The container keeps stopping', text: 'Open its logs in the Explorer — the last lines before the restart usually say why.' }
    }
    if (p.state === 'starting') return { tone: 'amber', title: `Not ready yet${p.reason ? ` — ${p.reason}` : ''}`, text: p.reason === 'Pending' ? 'No node has room for its requests, or it waits for a volume.' : 'It is starting, or its readiness check fails. Its events say which.' }
    if (p.cves) return { tone: 'orange', title: `${p.cves} critical vulnerabilit${p.cves === 1 ? 'y' : 'ies'} in its image`, text: 'Security → Fix first shows the image version that fixes them.' }
    if (p.restarts >= 5) return { tone: 'amber', title: `Restarted ${p.restarts} times`, text: 'It runs now, but restarts that often usually mean a memory limit, a failing health check or a crash under load.' }
    if (p.state !== 'done' && !p.requests?.cpu && !p.requests?.memoryMi) return { tone: 'blue', title: 'No resource requests', text: 'Without requests Kubernetes cannot place it well and it can starve its neighbours — set CPU and memory requests.' }
    return { tone: 'green', title: 'Healthy', text: 'Running, ready, no critical vulnerabilities.' }
}
const ADVICE_TONE = {
    red: 'border-red-400/30 bg-red-500/[0.07] text-red-100', orange: 'border-orange-400/30 bg-orange-500/[0.07] text-orange-100',
    amber: 'border-amber-400/30 bg-amber-500/[0.07] text-amber-100', blue: 'border-blue-400/30 bg-blue-500/[0.07] text-blue-100', green: 'border-emerald-400/25 bg-emerald-500/[0.06] text-emerald-100'
}

function Capacity({ label, used, usedText, requested, total }) {
    const pct = used == null ? null : Math.min(100, Math.round(used))
    const req = requested == null ? null : Math.min(100, Math.round(requested))
    const tone = pct == null ? 'bg-slate-600' : pct >= 90 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-400' : 'bg-emerald-400'
    return (
        <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1.5">
                <span className={`text-[10px] font-black px-1.5 py-0.5 rounded-md ${pct >= 90 ? 'bg-red-500/15 text-red-200' : pct >= 70 ? 'bg-amber-500/15 text-amber-200' : 'bg-white/[0.06] text-slate-200'}`}>{pct == null ? '—' : `${pct}%`}</span>
                <span className="text-sm font-bold text-white truncate">{usedText}</span>
                <span className="text-[11px] text-slate-500 truncate">/ {total}</span>
            </div>
            <div className="relative h-1.5 rounded-full bg-white/[0.07] overflow-hidden" title={req != null ? `Requested by pods: ${req}%` : undefined}>
                <span className={`kz-bar absolute inset-y-0 left-0 rounded-full ${tone}`} style={{ width: `${pct ?? 0}%`, transition: 'width .8s' }} />
                {req != null && <span className="absolute inset-y-0 w-0.5 bg-white/70" style={{ left: `calc(${req}% - 1px)` }} />}
            </div>
            <p className="mt-1 text-[10px] text-slate-500 uppercase tracking-wider">{label}{req != null ? <> · requested {req}%</> : null}</p>
        </div>
    )
}

function Slot({ p, big, picked, onPick, index = 0 }) {
    const s = STATE[p.state]
    const Icon = s.icon
    return (
        <button onClick={() => onPick(p)} aria-pressed={picked} style={{ '--i': index }} aria-label={`${key(p)}: ${s.label}${p.cves ? `, ${p.cves} critical vulnerabilities` : ''}`}
            className={`kz-slot group text-left rounded-xl p-2.5 min-h-[5.25rem] flex flex-col justify-between gap-2 transition ${big ? 'col-span-2' : ''} ${picked ? 'kz-slot-on' : ''}`}>
            <div className="flex items-start gap-2 min-w-0">
                <span className={`shrink-0 w-6 h-6 rounded-lg flex items-center justify-center ${s.box}`}><Icon className={`w-3.5 h-3.5 ${p.state === 'starting' ? 'animate-spin [animation-duration:2.5s]' : ''}`} /></span>
                <div className="min-w-0">
                    <p className="text-xs font-bold text-white line-clamp-2 [overflow-wrap:anywhere] leading-snug" title={p.name}>{appName(p)}</p>
                    <p className="text-[10px] text-slate-500 truncate">{p.namespace}</p>
                </div>
            </div>
            <div className="flex flex-wrap items-center gap-1">
                <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md border ${s.chip}`}>{s.label}</span>
                {p.cves > 0 && <span className="flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-md border text-orange-200 bg-orange-500/15 border-orange-400/30"><Flame className="w-2.5 h-2.5" />{p.cves} CVE</span>}
                {p.restarts > 0 && <span className="flex items-center gap-0.5 text-[9px] text-slate-400"><RotateCcw className="w-2.5 h-2.5" />{p.restarts}</span>}
            </div>
        </button>
    )
}

function PodRow({ p, open, onToggle, onOpenTab }) {
    const s = STATE[p.state], r = riskOf(p.risk || 0), a = advice(p)
    const Icon = s.icon
    return (
        <li id={`kz-pod-${key(p)}`} className={`scroll-mt-20 rounded-xl border transition ${open ? 'border-blue-400/40 bg-blue-500/[0.05]' : 'border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.04]'}`}>
            <button onClick={onToggle} aria-expanded={open} className="w-full flex items-center gap-2.5 p-2.5 text-left">
                <span className={`shrink-0 w-8 h-8 rounded-lg flex items-center justify-center ${s.box}`}><Icon className="w-4 h-4" /></span>
                <span className="min-w-0 flex-1">
                    <span className="block text-xs font-bold text-white truncate" title={p.name}>{p.name}</span>
                    <span className="block text-[10px] text-slate-500 truncate">{p.namespace}{p.owner ? ` · ${p.owner}` : ''}</span>
                </span>
                <span className={`shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded-md border ${r.chip}`}>{r.label}</span>
                <ChevronDown className={`w-3.5 h-3.5 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
            {open && (
                <div className="px-2.5 pb-2.5 space-y-2.5 kz-rise">
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                        {[['Status', `${s.label}${p.reason ? ` · ${p.reason}` : ''}`], ['Owner', p.ownerName ? `${p.owner} ${p.ownerName}` : p.owner || '—'], ['Restarts', p.restarts], ['Age', age(p.created)],
                            ['CPU request', cpuText(p.requests?.cpu)], ['Memory request', memText(p.requests?.memoryMi)]].map(([k, v]) => (
                            <div key={k} className="min-w-0"><dt className="text-slate-500">{k}</dt><dd className="text-slate-100 font-semibold truncate" title={String(v)}>{v}</dd></div>
                        ))}
                    </dl>
                    {p.images?.length > 0 && <div className="text-[11px]"><p className="text-slate-500">Image{p.images.length > 1 ? 's' : ''}</p>{p.images.map(i => <p key={i} className="font-mono text-[10px] text-slate-300 break-all">{i}</p>)}</div>}
                    <div>
                        <div className="flex items-center justify-between text-[11px] mb-1"><span className="text-slate-500">Risk score</span><span className="font-bold text-white">{p.risk || 0}% <span className={`ml-1 text-[9px] px-1.5 py-0.5 rounded-md border ${r.chip}`}>{r.label}</span></span></div>
                        <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden"><span className={`block h-full rounded-full ${r.bar}`} style={{ width: `${Math.max(3, p.risk || 0)}%` }} /></div>
                    </div>
                    <div className={`flex gap-2 rounded-lg border p-2.5 text-[11px] ${ADVICE_TONE[a.tone]}`}>
                        <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                        <div><p className="font-bold">{a.title}</p><p className="opacity-80">{a.text}</p></div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                        <button onClick={() => onOpenTab?.('explorer')} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/10 text-[11px] font-bold"><Compass className="w-3.5 h-3.5" /> Logs & events</button>
                        {p.cves > 0 && <button onClick={() => onOpenTab?.('security')} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-orange-400/30 text-orange-200 hover:bg-orange-500/10 text-[11px] font-bold"><Flame className="w-3.5 h-3.5" /> Fix the image</button>}
                    </div>
                </div>
            )}
        </li>
    )
}

export default function NodeBay({ pulse, onOpenTab }) {
    const nodes = pulse?.nodes || []
    const bays = useMemo(() => [...nodes, ...(pulse?.unscheduled?.length ? [{ name: '__waiting', waiting: true, ready: true, pods: pulse.unscheduled }] : [])], [pulse])   // eslint-disable-line react-hooks/exhaustive-deps
    // the node with the most trouble first
    const worst = useMemo(() => [...bays].sort((a, b) => (!a.ready ? -1 : 0) - (!b.ready ? -1 : 0) || b.pods.reduce((s, p) => s + (p.risk || 0), 0) - a.pods.reduce((s, p) => s + (p.risk || 0), 0))[0]?.name, [bays])
    const [sel, setSel] = useState(null)
    const [filter, setFilter] = useState('all')
    const [ns, setNs] = useState('')
    const [q, setQ] = useState('')
    const [open, setOpen] = useState(null)
    const [all, setAll] = useState(false)
    useEffect(() => { if (!sel || !bays.some(b => b.name === sel)) setSel(worst) }, [worst, bays, sel])

    // a slot picked on a narrow screen: the panel is below the bay, bring the pod's detail into view
    const pick = (x) => {
        const k = key(x), on = open !== k
        setOpen(on ? k : null)
        if (on && window.innerWidth < 1280) setTimeout(() => document.getElementById(`kz-pod-${k}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
    }
    const bay = bays.find(b => b.name === sel) || bays[0]
    const namespaces = useMemo(() => [...new Set(bays.flatMap(b => b.pods).map(p => p.namespace))].sort(), [bays])
    if (!bay) return <p className="text-xs text-slate-500">No nodes reported.</p>
    const words = q.trim().toLowerCase()
    const keep = (p) => (filter === 'all' || ['crashing', 'starting'].includes(p.state) || p.cves > 0 || (p.risk || 0) >= 40) && (!ns || p.namespace === ns) && (!words || `${p.name} ${p.namespace} ${p.ownerName || ''}`.toLowerCase().includes(words))
    const pods = bay.pods.filter(keep)
    const byRisk = [...pods].sort((a, b) => (b.risk || 0) - (a.risk || 0) || a.name.localeCompare(b.name))
    const listed = all ? byRisk : byRisk.slice(0, 8)
    const bigCut = bay.capacity ? { cpu: bay.capacity.cores * 0.12, mem: bay.capacity.memoryGi * 1024 * 0.12 } : null
    const problems = (b) => b.pods.filter(p => p.state === 'crashing' || p.state === 'starting').length

    return (
        <div className="space-y-3">
            {/* node chips */}
            <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 snap-x" role="tablist" aria-label="Nodes">
                {bays.map(b => (
                    <button key={b.name} role="tab" aria-selected={b.name === bay.name} onClick={() => { setSel(b.name); setOpen(null) }}
                        className={`snap-start shrink-0 flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition ${b.name === bay.name ? 'border-blue-400/50 bg-blue-500/[0.12]' : 'border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.05]'}`}>
                        <span className={`w-2 h-2 rounded-full ${b.waiting ? 'bg-amber-400' : !b.ready ? 'bg-red-500 kz-pulse-dot' : problems(b) ? 'bg-amber-400' : 'bg-emerald-400'}`} />
                        <span className="min-w-0">
                            <span className="block text-xs font-bold text-white max-w-[11rem] truncate">{b.waiting ? 'Waiting for a node' : b.name}</span>
                            <span className="block text-[10px] text-slate-500">{b.pods.length} pod{b.pods.length === 1 ? '' : 's'}{b.cpu != null ? ` · CPU ${b.cpu}%` : ''}{problems(b) ? ` · ${problems(b)} need a look` : ''}</span>
                        </span>
                    </button>
                ))}
            </div>

            <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,21rem)]">
                {/* the bay */}
                <section className="kz-bay rounded-2xl p-3 sm:p-4 min-w-0" aria-label={bay.waiting ? 'Pods waiting for a node' : `Node ${bay.name}`}>
                    <div className="flex flex-wrap items-center gap-2 mb-3">
                        <span className="kz-hex w-8 h-8 flex items-center justify-center bg-gradient-to-br from-blue-500/30 to-violet-500/20 text-blue-200 shrink-0">
                            {bay.waiting ? <Hourglass className="w-4 h-4" /> : bay.controlPlane ? <Crown className="w-4 h-4" /> : <Server className="w-4 h-4" />}
                        </span>
                        <div className="min-w-0 flex-1">
                            <p className="text-sm font-black text-white truncate">{bay.waiting ? 'Waiting for a node' : bay.name}</p>
                            <p className="text-[10px] text-slate-500">{bay.waiting ? 'No node had room for these pods, or they ask for one that does not exist' : `${bay.controlPlane ? 'control-plane' : 'worker'}${bay.version ? ` · ${bay.version}` : ''}`}</p>
                        </div>
                        {!bay.waiting && (
                            <span className="flex items-center gap-1" aria-label={bay.ready ? 'Ready' : 'Not ready'}>
                                {[0, 1, 2].map(i => <span key={i} className={`w-1.5 h-1.5 rounded-full ${bay.ready ? 'bg-emerald-400' : 'bg-red-500'} ${i === 0 ? 'kz-led' : 'opacity-50'}`} />)}
                                <span className={`ml-1 text-[10px] font-bold ${bay.ready ? 'text-emerald-300' : 'text-red-300'}`}>{bay.ready ? 'Ready' : 'Not ready'}</span>
                            </span>
                        )}
                    </div>
                    {!bay.waiting && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 rounded-xl border border-white/[0.06] bg-black/10 p-3 mb-3">
                            <Capacity label="CPU" used={bay.cpu} usedText={bay.cpu == null ? '—' : `${(bay.capacity.cores * bay.cpu / 100).toFixed(1)} cores`} total={`${bay.capacity.cores} cores`} requested={bay.capacity.cores ? 100 * bay.requested?.cores / bay.capacity.cores : null} />
                            <Capacity label="Memory" used={bay.memory} usedText={bay.memory == null ? '—' : `${(bay.capacity.memoryGi * bay.memory / 100).toFixed(1)} GiB`} total={`${bay.capacity.memoryGi} GiB`} requested={bay.capacity.memoryGi ? 100 * bay.requested?.memoryGi / bay.capacity.memoryGi : null} />
                            <Capacity label="Pods" used={bay.maxPods ? 100 * bay.pods.filter(p => p.state !== 'done').length / bay.maxPods : null} usedText={`${bay.pods.filter(p => p.state !== 'done').length}`} total={bay.maxPods ? `${bay.maxPods} pods` : 'pods'} />
                        </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2 mb-3">
                        {[['all', 'All pods'], ['problems', 'Needs a look']].map(([k, l]) => (
                            <button key={k} onClick={() => setFilter(k)} aria-pressed={filter === k} className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${filter === k ? 'border-blue-400/40 bg-blue-500/15 text-white' : 'border-white/10 text-slate-400 hover:text-white'}`}>{l}</button>
                        ))}
                        <select value={ns} onChange={e => setNs(e.target.value)} aria-label="Namespace" className="px-2 py-1.5 rounded-lg text-[11px] bg-white/5 border border-white/10 text-slate-200 max-w-[10rem]">
                            <option value="">Every namespace</option>
                            {namespaces.map(n => <option key={n} value={n}>{n}</option>)}
                        </select>
                        <label className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-white/5 border border-white/10 flex-1 min-w-[8rem]">
                            <Search className="w-3.5 h-3.5 text-slate-500" />
                            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a pod" aria-label="Find a pod" className="!bg-transparent !border-0 !shadow-none !p-0 text-[11px] text-white placeholder:text-slate-500 outline-none w-full" />
                        </label>
                    </div>
                    <div className="kz-bay-floor rounded-xl p-2 max-h-[30rem] overflow-y-auto">
                        {pods.length ? (
                            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-2">
                                {pods.map((p, n) => <Slot key={key(p)} p={p} index={n} picked={open === key(p)} onPick={pick}
                                    big={!!bigCut && ((p.requests?.cpu || 0) >= bigCut.cpu || (p.requests?.memoryMi || 0) >= bigCut.mem)} />)}
                            </div>
                        ) : <p className="py-8 text-center text-xs text-slate-500">{bay.pods.length ? 'No pod matches the filter.' : 'No pods on this node.'}</p>}
                    </div>
                    <div className="kz-bay-rail mt-2 h-2 rounded-full" aria-hidden="true" />
                </section>

                {/* the pods panel */}
                <aside className="kz-bay rounded-2xl p-3 sm:p-4 min-w-0" aria-label="Pods by risk">
                    <div className="flex items-center justify-between gap-2 mb-1">
                        <p className="text-sm font-black text-white">Pods</p>
                        <span className="text-[10px] text-slate-500">most at risk first</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mb-3">Total: <b className="text-white">{pods.length}</b>{!bay.waiting && bay.requested ? <> · requested <b className="text-white">{cpuText(bay.requested.cores)}</b>, <b className="text-white">{bay.requested.memoryGi} GiB</b></> : null}</p>
                    <ul className="space-y-1.5 xl:max-h-[33rem] xl:overflow-y-auto xl:pr-1">
                        {listed.map(p => <PodRow key={key(p)} p={p} open={open === key(p)} onToggle={() => setOpen(o => o === key(p) ? null : key(p))} onOpenTab={onOpenTab} />)}
                    </ul>
                    {byRisk.length > 8 && <button onClick={() => setAll(a => !a)} className="mt-2 text-[11px] font-bold text-blue-300 hover:text-blue-200">{all ? 'Show the top 8' : `Show all ${byRisk.length}`}</button>}
                    {open && !listed.some(p => key(p) === open) && byRisk.some(p => key(p) === open) && (
                        <ul className="mt-2"><PodRow p={byRisk.find(p => key(p) === open)} open onToggle={() => setOpen(null)} onOpenTab={onOpenTab} /></ul>
                    )}
                </aside>
            </div>
        </div>
    )
}
