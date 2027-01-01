import { useEffect, useState } from 'react'
import { Check, X, Loader2, Server, Cpu, MemoryStick, HardDrive, Boxes, CheckCircle2, AlertTriangle, Rocket, Package } from 'lucide-react'
import Dialog from '../ui/Dialog'
import StatTile, { StatGrid } from '../ui/StatTile'
import { HealthSkeleton } from '../Skeleton'
import { ClusterTopology3D } from '../LazyHeavy'
import { WIZARD_ADDONS } from '../../config/addons'
import { useK8sVersions, upgradeOptions } from '../../config/versions'
import { AddonCard } from '../wizard/WizardParts'
import { stageStates, healthFindings, duration } from './job'

// runs while the job runs, stands still when it is over
export function Elapsed({ from, to }) {
    const [now, setNow] = useState(Date.now())
    useEffect(() => {
        if (to) return
        const t = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(t)
    }, [to])
    const ms = (to ? new Date(to).getTime() : now) - new Date(from).getTime()
    return Number.isFinite(ms) ? <span className="tabular-nums">{duration(ms)}</span> : null
}

export function Stages({ job, progress, status, step }) {
    return (
        <ol aria-label="Steps of this job" className="relative">
            {stageStates(job, progress, status).map((s, i, all) => (
                <li key={s.title} data-state={s.state} aria-current={s.state === 'now' ? 'step' : undefined} className="kz-stage">
                    {i < all.length - 1 && <span aria-hidden="true" className="kz-stage-line" />}
                    <span aria-hidden="true" className="kz-stage-dot">
                        {s.state === 'done' ? <Check className="w-3.5 h-3.5" strokeWidth={3} /> : s.state === 'now' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : s.state === 'stopped' ? <X className="w-3.5 h-3.5" strokeWidth={3} /> : i + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                        <span className={`block text-sm ${s.state === 'next' ? 'text-slate-500' : 'font-semibold text-white'}`}>{s.title}<span className="sr-only"> — {{ done: 'done', now: 'running', stopped: 'stopped here', next: 'waiting' }[s.state]}</span></span>
                        {(s.state === 'now' || s.state === 'stopped') && step && <span className="mt-0.5 block text-xs leading-relaxed text-slate-400">{step}</span>}
                    </span>
                </li>
            ))}
        </ol>
    )
}

// every server of the job; live state once the cluster answers
export function Servers({ nodes, live }) {
    return (
        <ul className="divide-y divide-white/[0.07]">
            {nodes.map((n, i) => {
                const ready = String(n.status || '').split(',').includes('Ready')
                const I = n.role === 'master' ? Server : Cpu
                return (
                    <li key={n.ip || n.name || i} className="flex items-center gap-3 py-2.5">
                        <span aria-hidden="true" className="kz-hexcell" data-on={live && ready ? 'ready' : 'set'}><I className="w-4 h-4" /></span>
                        <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-white">{n.name || n.hostname || n.ip}</span>
                            <span className="block truncate text-xs text-slate-500">{n.role === 'master' ? 'Control plane' : 'Worker'}{n.ip && n.ip !== (n.name || n.hostname) ? ` · ${n.ip}` : ''}{n.version ? ` · ${n.version}` : ''}</span>
                        </span>
                        {live && <span className={`shrink-0 text-xs font-semibold ${ready ? 'text-emerald-400' : 'text-red-400'}`}>{String(n.status || 'Unknown').split(',')[0]}</span>}
                    </li>
                )
            })}
        </ul>
    )
}

// the cluster after the job, from its own answers — nothing here is assumed
export function LiveHealth({ health, error, simulated, clusterInfo }) {
    const [view, setView] = useState('list')
    const findings = healthFindings(health)
    const nodes = health?.nodes || []
    const ready = nodes.filter(n => String(n.status).split(',').includes('Ready')).length
    const tone = (v) => (v == null ? 'idle' : v >= 95 ? 'bad' : v >= 85 ? 'warn' : 'accent')
    const pct = (v) => (v == null ? '—' : `${Math.round(v)}%`)
    const where = health?.imported ? 'average of the servers' : 'first control-plane'
    return (
        <section aria-label="Cluster health" className="kz-card p-5">
            <div className="mb-4 flex flex-wrap items-center gap-3">
                <h2 className="text-base font-semibold text-white">How the cluster is now</h2>
                {health?.timestamp && !error && <span className="text-xs text-slate-500">checked {new Date(health.timestamp).toLocaleTimeString()}, again every 10 s</span>}
            </div>
            {simulated && <p className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-400/25 bg-amber-500/[0.07] p-3 text-sm text-amber-300"><AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" />Simulation: no real cluster was made, and these numbers are examples.</p>}
            {error ? (
                <div role="status" className="flex items-start gap-2.5 rounded-xl border border-red-400/25 bg-red-500/[0.07] p-3 text-sm text-red-300">
                    <AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" /><span className="min-w-0 break-words"><b>KubeEZ cannot read the cluster right now.</b> {error}</span>
                </div>
            ) : !health ? <HealthSkeleton /> : (
                <>
                    <div role="status" className="mb-4 space-y-2">
                        {findings.map(f => (
                            <p key={f.text} className={`flex items-start gap-2.5 rounded-xl border p-3 text-sm ${f.tone === 'bad' ? 'border-red-400/25 bg-red-500/[0.07] text-red-300' : 'border-amber-400/25 bg-amber-500/[0.07] text-amber-300'}`}><AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" /><span className="min-w-0 break-words">{f.text}</span></p>
                        ))}
                        {!findings.length && nodes.length > 0 && (
                            <p className="flex items-start gap-2.5 rounded-xl border border-emerald-400/25 bg-emerald-500/[0.07] p-3 text-sm text-emerald-300"><CheckCircle2 className="mt-0.5 w-4 h-4 shrink-0" />{nodes.length === 1 ? 'The server is Ready' : `All ${nodes.length} servers are Ready`}, and {health.cpu == null ? 'nothing else stands out' : 'CPU, memory and disk have room'}.</p>
                        )}
                    </div>
                    <StatGrid>
                        <StatTile icon={Cpu} label="CPU" value={pct(health.cpu)} sub={health.cpu == null ? 'needs Metrics Server' : where} tone={tone(health.cpu)} />
                        <StatTile icon={MemoryStick} label="Memory" value={pct(health.mem)} sub={health.mem == null ? 'needs Metrics Server' : where} tone={tone(health.mem)} />
                        {health.imported
                            ? <StatTile icon={Server} label="Servers ready" value={ready} of={nodes.length} tone={ready === nodes.length ? 'good' : 'bad'} />
                            : <StatTile icon={HardDrive} label="Disk" value={pct(health.disk)} sub={where} tone={tone(health.disk)} />}
                        <StatTile icon={Boxes} label="Pods running" value={health.pods} />
                    </StatGrid>
                </>
            )}
            {(nodes.length > 0 || clusterInfo?.nodes?.length > 0) && (
                <div className="mt-5">
                    <div role="tablist" aria-label="Servers" className="kz-tabs mb-2 inline-flex text-xs font-semibold">
                        {[['list', 'Servers'], ['3d', '3D map']].map(([id, l]) => <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)} className="px-3.5 py-1.5 text-slate-400">{l}</button>)}
                    </div>
                    {view === '3d' ? <ClusterTopology3D clusterInfo={nodes.length ? health : clusterInfo} height="320px" /> : <Servers nodes={nodes.length ? nodes : clusterInfo.nodes} live={nodes.length > 0 && !error} />}
                </div>
            )}
        </section>
    )
}

export function AddonsDialog({ isFreePlan, installed, busy, onClose, onStart }) {
    const [pick, setPick] = useState({})
    const n = Object.values(pick).filter(Boolean).length
    return (
        <Dialog title="Install add-ons" icon={Package} width="max-w-4xl" busy={busy} keepOpen={() => n > 0} onClose={onClose}
            footer={<>
                <button type="button" onClick={onClose} disabled={busy} className="kz-btn-ghost">Cancel</button>
                <button type="button" onClick={() => onStart(pick)} disabled={busy || !n} className="kz-btn-primary">{busy ? <><Loader2 className="w-4 h-4 animate-spin" /> Starting…</> : n ? `Install ${n} add-on${n > 1 ? 's' : ''}` : 'Choose an add-on'}</button>
            </>}>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {WIZARD_ADDONS.map(a => (
                    <AddonCard key={a.key} addon={a} locked={a.tier === 'pro' && isFreePlan} selected={!!pick[a.key]} installed={!!installed[a.key]} onToggle={() => setPick(p => ({ ...p, [a.key]: !p[a.key] }))} />
                ))}
            </div>
        </Dialog>
    )
}

export function UpgradeDialog({ version, busy, onClose, onStart }) {
    const options = upgradeOptions(version, useK8sVersions())
    const [picked, setPicked] = useState('')
    const target = picked || options[0]?.version || ''
    return (
        <Dialog title="Upgrade Kubernetes" icon={Rocket} busy={busy} onClose={onClose}
            footer={<>
                <button type="button" onClick={onClose} disabled={busy} className="kz-btn-ghost">Cancel</button>
                <button type="button" onClick={() => onStart(target)} disabled={busy || !target} className="kz-btn-primary">{busy ? <><Loader2 className="w-4 h-4 animate-spin" /> Starting…</> : 'Start upgrade'}</button>
            </>}>
            <p>The cluster runs <b className="text-white">{version}</b>.</p>
            {options.length ? (
                <>
                    <label className="block"><span className="kz-label">Upgrade to</span>
                        <select className="kz-input" value={target} onChange={e => setPicked(e.target.value)}>
                            {options.map((u, i) => <option key={u.version} value={u.version}>{u.version} — {u.kind === 'minor' ? 'next version' : 'fixes for your version'}{i === 0 ? ' (recommended)' : ''}</option>)}
                        </select>
                    </label>
                    <p className="text-slate-400">Servers are emptied and upgraded one by one, so apps with more than one copy keep running. Every server must be Ready first.</p>
                </>
            ) : <p className="text-slate-400">This is the newest version KubeEZ can upgrade to.</p>}
        </Dialog>
    )
}
