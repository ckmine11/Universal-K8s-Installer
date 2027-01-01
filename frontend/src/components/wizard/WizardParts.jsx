import { Check, Server, Cpu, Package, Network, Layers } from 'lucide-react'
import { ADDONS_LIST } from '../../config/addons'
import { nodeReady } from './NodeForm'

export const networkName = (p) => (p === 'calico' ? 'Calico' : 'Flannel')

// where you are in the wizard; a finished step opens again with a click
export function Stepper({ steps, current, onGo }) {
    const at = steps.findIndex(s => s.id === current)
    return (
        <ol aria-label="Steps" className="mb-6 grid gap-2" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
            {steps.map((s, i) => {
                const done = i < at, now = i === at
                return (
                    <li key={s.id}>
                        <button type="button" disabled={!done} onClick={() => onGo(s.id)} aria-current={now ? 'step' : undefined} aria-label={`Step ${i + 1}: ${s.title}`}
                            data-state={done ? 'done' : now ? 'now' : 'next'} className="kz-step">
                            <span className="kz-step-no">{done ? <Check className="w-4 h-4" strokeWidth={3} /> : <s.icon className="w-4 h-4" />}</span>
                            <span className="hidden min-w-0 text-left sm:block">
                                <span className="block text-[11px] text-slate-500">Step {i + 1}</span>
                                <span className={`block truncate text-sm font-semibold ${now || done ? 'text-white' : 'text-slate-500'}`}>{s.title}</span>
                            </span>
                        </button>
                    </li>
                )
            })}
        </ol>
    )
}

export function StepHead({ title, children, aside }) {
    return (
        <div className="mb-7 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
                <h2 className="text-2xl font-semibold tracking-tight text-white">{title}</h2>
                <p className="mt-1 max-w-xl text-sm leading-relaxed text-slate-400">{children}</p>
            </div>
            {aside}
        </div>
    )
}

// a group of servers, with the button that adds one more
export function NodeGroup({ icon: Icon, title, text, action, children }) {
    return (
        <div className="mt-8 first:mt-0">
            <div className="mb-4 flex flex-wrap items-center gap-3">
                <span aria-hidden="true" className="kz-stat-icon" data-tone="accent"><Icon className="w-4 h-4" /></span>
                <div className="min-w-[180px] flex-1">
                    <h3 className="text-base font-semibold text-white">{title}</h3>
                    <p className="text-xs leading-relaxed text-slate-400">{text}</p>
                </div>
                {action}
            </div>
            <div className="space-y-4">{children}</div>
        </div>
    )
}

// the cluster as it grows: one hexagon for every server
export function HexMap({ masters, workers, className = '' }) {
    const cells = [...masters.map(n => ({ n, I: Server, t: 'Control plane' })), ...workers.map(n => ({ n, I: Cpu, t: 'Worker' }))]
    return (
        <div aria-hidden="true" className={`kz-hexmap ${className}`}>
            {cells.slice(0, 15).map(({ n, I, t }, i) => (
                <span key={i} title={`${t} ${n.ip}`} className="kz-hexcell" data-on={nodeReady(n) ? 'ready' : n.ip ? 'set' : undefined}><I className="w-4 h-4" /></span>
            ))}
            {cells.length > 15 && <span className="kz-hexcell text-xs font-semibold">+{cells.length - 15}</span>}
        </div>
    )
}

// the column on the right: what you have chosen so far
export function ClusterSummary({ formData, selectedAddons, mode }) {
    const all = [...formData.masterNodes, ...formData.workerNodes]
    const ready = all.filter(nodeReady).length
    const addons = ADDONS_LIST.filter(a => selectedAddons[a.key])
    const rows = [
        [Layers, 'Kubernetes', formData.k8sVersion],
        [Network, 'Network', networkName(formData.networkPlugin)],
        [Server, 'Control planes', formData.masterNodes.length],
        [Cpu, 'Workers', formData.workerNodes.length],
        ...(mode === 'install' ? [[Package, 'Add-ons', addons.length]] : [])
    ]
    return (
        <aside aria-label="Your cluster" className="hidden xl:block">
            <div className="kz-card sticky top-24 overflow-hidden p-5">
                <div className="text-xs text-slate-500">{mode === 'scale' ? 'Adding servers to' : 'Your cluster'}</div>
                <div className="mt-0.5 truncate font-display text-lg font-semibold text-white">{formData.clusterName.trim() || 'No name yet'}</div>
                <HexMap masters={formData.masterNodes} workers={formData.workerNodes} className="mt-5" />
                <div className="mt-5">
                    <div className="flex items-center justify-between text-xs"><span className="text-slate-400">Servers checked</span><span className="font-semibold tabular-nums text-white">{ready} / {all.length}</span></div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-emerald-400 transition-all duration-500" style={{ width: `${all.length ? ready / all.length * 100 : 0}%` }} /></div>
                </div>
                <dl className="mt-5 divide-y divide-white/[0.07] border-t border-white/[0.07]">
                    {rows.map(([I, k, v]) => (
                        <div key={k} className="flex items-center gap-2.5 py-2.5 text-sm">
                            <I className="w-4 h-4 text-slate-500" /><dt className="text-slate-400">{k}</dt><dd className="ml-auto font-semibold tabular-nums text-white">{v}</dd>
                        </div>
                    ))}
                </dl>
            </div>
        </aside>
    )
}
