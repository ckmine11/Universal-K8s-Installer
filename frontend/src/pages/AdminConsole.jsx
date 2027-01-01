import { useEffect, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import TenantManager from '../components/TenantManager'
import LoadError from '../components/ui/LoadError'
import { PageTitle } from '../components/ui/PageHeader'
import { useList } from '../utils/useList'
import { clusterState } from '../utils/clusterStatus'
import { money, day } from '../components/admin/format'
import {
    LayoutDashboard, Users, Server, ShieldAlert, Activity, Banknote,
    Boxes, TrendingUp, Loader2, Crown, RefreshCw, Cpu, Database,
    AlertTriangle, CheckCircle2, ArrowUpRight, Zap
} from 'lucide-react'

const SECTIONS = [
    { key: 'overview', label: 'Overview', icon: LayoutDashboard },
    { key: 'tenants', label: 'Workspaces', icon: Users },
    { key: 'clusters', label: 'Clusters', icon: Server },
    { key: 'incidents', label: 'Incidents', icon: ShieldAlert },
    { key: 'system', label: 'System', icon: Activity },
]
const VIEWS = { overview: OverviewSection, tenants: TenantManager, clusters: ClustersSection, incidents: IncidentsSection, system: SystemSection }

export default function AdminConsole() {
    const { user } = useAuth()
    // the section is in the address: a reload, Back and a shared link keep it
    const [params, setParams] = useSearchParams()
    const section = VIEWS[params.get('section')] ? params.get('section') : 'overview'
    const go = (key) => setParams(key === 'overview' ? {} : { section: key })
    const View = VIEWS[section]
    // on a phone the sections scroll sideways: keep the open one in view
    const nav = useRef(null)
    useEffect(() => { const n = nav.current, e = n?.querySelector('[aria-current]'); if (e) n.scrollLeft = e.offsetLeft - n.offsetLeft - 24 }, [section])

    if (!user) return null
    if (user.role !== 'superadmin') {
        return (
            <div className="flex flex-col items-center justify-center min-h-[60vh] text-center">
                <ShieldAlert className="w-12 h-12 text-red-500 mb-4" />
                <h1 className="text-2xl font-black text-white mb-2">Access Denied</h1>
                <p className="text-slate-400">The Admin Console is for the Super Admin of this server.</p>
            </div>
        )
    }

    return (
        <div className="max-w-7xl mx-auto animate-in fade-in duration-300">
            <div className="mb-8">
                <PageTitle icon={Crown} eyebrow="Platform" title="Admin Console"
                    description="Every workspace on this server: people, plans, clusters, incidents and the server itself." />
            </div>
            <div className="flex flex-col lg:flex-row gap-6">
                <aside className="lg:w-56 shrink-0 min-w-0">
                    <nav ref={nav} aria-label="Admin Console" className="glass rounded-2xl border border-white/5 p-2 flex lg:flex-col gap-1 overflow-x-auto">
                        {SECTIONS.map(({ key, label, icon: Icon }) => (
                            <button key={key} type="button" onClick={() => go(key)} aria-current={section === key ? 'page' : undefined}
                                className={`flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-bold transition-all whitespace-nowrap ${section === key ? 'bg-blue-600 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-white'}`}>
                                <Icon className="w-4 h-4" /> {label}
                            </button>
                        ))}
                    </nav>
                </aside>
                <div className="flex-1 min-w-0"><View onGoto={go} /></div>
            </div>
        </div>
    )
}

/* ─── shared ────────────────────────────────────────────────────────────── */
const Refresh = ({ list }) => (
    <button type="button" onClick={list.reload} disabled={list.loading} aria-label="Refresh" className="p-2.5 bg-white/5 hover:bg-white/10 border border-white/5 rounded-xl text-slate-300 disabled:opacity-60">
        <RefreshCw className={`w-4 h-4 ${list.loading ? 'animate-spin' : ''}`} />
    </button>
)
const Heading = ({ children, list }) => (
    <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-black text-slate-200">{children}</h2><Refresh list={list} /></div>
)
// waiting, or what went wrong with a way to try again; what was loaded before stays on the page
function Wait({ list, what }) {
    if (list.error) return <LoadError what={`Could not load ${what}`} error={list.error} onRetry={list.reload} busy={list.loading} />
    if (list.data) return null
    return <div role="status" className="flex items-center justify-center gap-3 py-20 text-sm text-slate-500"><Loader2 className="w-6 h-6 text-blue-400 animate-spin" /> Loading {what}…</div>
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/* ─── Overview ──────────────────────────────────────────────────────────── */
const TONE = {
    emerald: 'from-emerald-500/20 to-emerald-700/5 text-emerald-400 border-emerald-500/20',
    blue: 'from-blue-500/20 to-blue-700/5 text-blue-400 border-blue-500/20',
    purple: 'from-purple-500/20 to-purple-700/5 text-purple-400 border-purple-500/20',
    red: 'from-red-500/20 to-red-700/5 text-red-400 border-red-500/20',
    slate: 'from-slate-500/20 to-slate-700/5 text-slate-400 border-slate-500/20',
}
const STATE = { healthy: 'Working', installing: 'Installing', failed: 'Install failed', cancelled: 'Install cancelled', upgradeFailed: 'Upgrade failed', upgradeCancelled: 'Upgrade cancelled', scaleFailed: 'Adding nodes failed', scaleCancelled: 'Adding nodes cancelled' }

function OverviewSection({ onGoto }) {
    const list = useList('/api/superadmin/stats')
    const s = list.data
    const cards = s && [
        { label: 'Revenue per month', value: Object.entries(s.revenue.monthly).map(([cur, n]) => money(n, cur)).join(' + ') || '—', sub: [`${s.revenue.paying} paying`, s.revenue.pastDue && `${s.revenue.pastDue} payment failed`, s.revenue.ending && `${s.revenue.ending} cancelled, running out`, s.revenue.given && `${s.revenue.given} given by hand`].filter(Boolean).join(' · '), icon: Banknote, color: 'emerald' },
        { label: 'Workspaces', value: s.workspaces.total, sub: [plural(s.users.total, 'person', 'people'), s.users.suspended && `${s.users.suspended} suspended`].filter(Boolean).join(' · '), icon: Users, color: 'blue', to: 'tenants' },
        { label: 'Clusters', value: s.clusters.total, sub: plural(s.clusters.totalNodes, 'node'), icon: Server, color: 'purple', to: 'clusters' },
        { label: 'Open incidents', value: s.incidents.unresolved, sub: `${s.incidents.total} in the last 7 days`, icon: ShieldAlert, color: s.incidents.unresolved > 0 ? 'red' : 'slate', to: 'incidents' },
    ]
    return (
        <div className="space-y-6">
            <Heading list={list}>Platform overview</Heading>
            <Wait list={list} what="the platform numbers" />
            {s && <>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                    {cards.map(({ label, value, sub, icon: Icon, color, to }) => {
                        const body = <>
                            <span className="flex items-center justify-between mb-3"><span className="text-[11px] font-bold text-slate-400">{label}</span><Icon className="w-4 h-4" /></span>
                            <span className="block text-2xl font-black text-white break-words">{value}</span>
                            <span className="block text-[11px] text-slate-400 mt-1">{sub}</span>
                        </>
                        const cls = `glass rounded-2xl p-5 border bg-gradient-to-br text-left ${TONE[color]}`
                        return to ? <button key={label} type="button" onClick={() => onGoto(to)} className={`${cls} hover:border-white/25 transition-colors`}>{body}</button> : <div key={label} className={cls}>{body}</div>
                    })}
                </div>
                <p className="text-[11px] text-slate-500">Revenue: Cashfree plans at their list price (promo codes are not taken off) and Enterprise deals as recorded, each in its own currency. Trials, cancelled plans and plans given by hand are not counted.</p>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="glass rounded-2xl p-6 border border-white/5">
                        <h3 className="flex items-center gap-2 mb-5 text-sm font-black text-slate-200"><Boxes className="w-4 h-4 text-blue-400" /> Plans</h3>
                        <PlanBar label={s.trials ? `Free (${s.trials} in Pro trial)` : 'Free'} count={s.plans.FREE} total={s.workspaces.total} color="bg-slate-500" />
                        <PlanBar label="Pro" count={s.plans.PRO} total={s.workspaces.total} color="bg-blue-500" />
                        <PlanBar label="Enterprise" count={s.plans.ENTERPRISE} total={s.workspaces.total} color="bg-purple-500" />
                    </div>
                    <div className="glass rounded-2xl p-6 border border-white/5">
                        <h3 className="flex items-center gap-2 mb-5 text-sm font-black text-slate-200"><TrendingUp className="w-4 h-4 text-emerald-400" /> Clusters by saved status</h3>
                        {Object.keys(s.clusters.byStatus).length === 0 ? <p className="text-sm text-slate-500">No clusters yet.</p>
                            : Object.entries(s.clusters.byStatus).map(([status, count]) => <Row key={status} label={<span className="capitalize">{status}</span>} value={count} />)}
                    </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <QuickAction icon={Users} label="Manage workspaces" onClick={() => onGoto('tenants')} />
                    <QuickAction icon={Server} label="All clusters" onClick={() => onGoto('clusters')} />
                    <QuickAction icon={Activity} label="Server health" onClick={() => onGoto('system')} />
                </div>
            </>}
        </div>
    )
}

function PlanBar({ label, count, total, color }) {
    const pct = total > 0 ? Math.round((count / total) * 100) : 0
    return (
        <div className="mb-4 last:mb-0">
            <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-bold text-slate-300">{label}</span>
                <span className="text-xs font-black text-white">{count} <span className="text-slate-500 font-normal">({pct}%)</span></span>
            </div>
            <div className="h-2 bg-white/5 rounded-full overflow-hidden"><div className={`h-full ${color} rounded-full`} style={{ width: `${pct}%` }} /></div>
        </div>
    )
}

function QuickAction({ icon: Icon, label, onClick }) {
    return (
        <button type="button" onClick={onClick} className="glass rounded-2xl p-5 border border-white/5 hover:border-white/20 transition-all flex items-center justify-between group">
            <span className="flex items-center gap-3 text-sm font-bold text-slate-200"><Icon className="w-4 h-4 text-blue-400" /> {label}</span>
            <ArrowUpRight className="w-4 h-4 text-slate-500 group-hover:text-white transition-colors" />
        </button>
    )
}

/* ─── Clusters ──────────────────────────────────────────────────────────── */
const PLAN_INK = { ENTERPRISE: 'text-purple-300', PRO: 'text-blue-300', TRIAL: 'text-emerald-300' }

function ClustersSection() {
    const list = useList('/api/superadmin/clusters')
    const clusters = list.data || []
    const chip = (st) => st === 'healthy' ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20' : st === 'failed' ? 'bg-red-500/10 text-red-300 border-red-500/20'
        : st === 'installing' ? 'bg-blue-500/10 text-blue-200 border-blue-500/20' : 'bg-amber-500/10 text-amber-200 border-amber-500/20'
    return (
        <div className="space-y-4">
            <Heading list={list}>All clusters{list.data ? ` (${clusters.length})` : ''}</Heading>
            <Wait list={list} what="the clusters" />
            {list.data && clusters.length === 0 && <div className="glass rounded-2xl border border-white/5 p-12 text-center text-sm text-slate-500">No workspace has a cluster yet.</div>}
            {clusters.length > 0 && (
                <div className="glass rounded-2xl border border-white/5 overflow-x-auto">
                    <table className="w-full text-left text-sm text-slate-300">
                        <thead className="bg-black/20 text-slate-400 border-b border-white/5 text-[11px]">
                            <tr>{['Cluster', 'Workspace', 'Plan', 'Version', 'Nodes', 'Status'].map(h => <th key={h} className="px-4 py-3 font-bold">{h}</th>)}</tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                            {clusters.map(c => {
                                const st = clusterState(c)
                                return (
                                    <tr key={c.id}>
                                        <td className="px-4 py-3 whitespace-nowrap"><span className="font-bold text-white">{c.clusterName || c.id}</span><span className="block text-[11px] text-slate-500">{c.imported ? 'connected' : 'made with KubeEZ'}{day(c.createdAt) && ` · ${day(c.createdAt)}`}</span></td>
                                        <td className="px-4 py-3">{c.ownerName ? <><span className="text-slate-200">{c.ownerName}</span><span className="block text-[11px] text-slate-500">{c.ownerEmail}</span></> : <span className="text-amber-200" title="The account that owned it was deleted">no account</span>}</td>
                                        <td className={`px-4 py-3 text-[11px] font-black ${PLAN_INK[c.ownerPlan] || 'text-slate-400'}`}>{c.ownerPlan || '—'}</td>
                                        <td className="px-4 py-3 font-mono text-xs text-slate-400">{c.k8sVersion || '—'}</td>
                                        <td className="px-4 py-3 font-mono">{c.nodeCount}</td>
                                        <td className="px-4 py-3"><span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${chip(st)}`}>{STATE[st] || c.status}</span></td>
                                    </tr>
                                )
                            })}
                        </tbody>
                    </table>
                </div>
            )}
            {clusters.length > 0 && <p className="text-[11px] text-slate-500">The status is that of the last job on the cluster. Problems found since are under Incidents.</p>}
        </div>
    )
}

/* ─── Incidents ─────────────────────────────────────────────────────────── */
function IncidentsSection() {
    const list = useList('/api/superadmin/incidents')
    const d = list.data
    return (
        <div className="space-y-4">
            <Heading list={list}>Incidents{d ? ` (${d.open} open)` : ''}</Heading>
            <Wait list={list} what="the incidents" />
            {d && d.total === 0 && (
                <div className="glass rounded-2xl border border-white/5 p-12 text-sm text-slate-400 flex flex-col items-center gap-3"><CheckCircle2 className="w-9 h-9 text-emerald-500" /> No incident on any cluster in the last 7 days.</div>
            )}
            {d?.total > 0 && (
                <ul className="glass rounded-2xl border border-white/5 divide-y divide-white/5">
                    {d.incidents.map(i => (
                        <li key={i.id} className="p-4 flex items-start gap-3">
                            {i.open ? <AlertTriangle className={`w-5 h-5 mt-0.5 shrink-0 ${i.severity === 'critical' ? 'text-red-400' : 'text-amber-400'}`} /> : <CheckCircle2 className="w-5 h-5 mt-0.5 shrink-0 text-emerald-500" />}
                            <div className="flex-1 min-w-0">
                                <p className="text-sm"><span className="font-bold text-white">{i.title}</span> <span className="text-slate-400 break-all">{i.namespace ? `${i.namespace}/` : ''}{i.target}</span></p>
                                {i.message && <p className="text-xs text-slate-400 mt-0.5 break-words">{i.message}</p>}
                                <p className="text-[11px] text-slate-500 mt-1">{[i.clusterName, i.workspace && `workspace of ${i.workspace}`, i.timestamp && new Date(i.timestamp).toLocaleString(), i.count > 1 && `seen ${i.count} times`].filter(Boolean).join(' · ')}</p>
                            </div>
                            <span className={`shrink-0 text-[11px] font-bold px-2 py-0.5 rounded-full border ${i.open ? 'bg-red-500/10 text-red-300 border-red-500/20' : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20'}`}>{i.open ? 'Open' : 'Closed'}</span>
                        </li>
                    ))}
                </ul>
            )}
            {d && d.total > d.incidents.length && <p className="text-[11px] text-slate-500">The first {d.incidents.length} of {d.total}, open ones first.</p>}
        </div>
    )
}

/* ─── System ────────────────────────────────────────────────────────────── */
function SystemSection() {
    const list = useList('/api/health/detailed')
    const h = list.data
    const Card = ({ icon: Icon, title, rows }) => (
        <div className="glass rounded-2xl p-6 border border-white/5">
            <h3 className="flex items-center gap-2 mb-4 text-sm font-black text-slate-200"><Icon className="w-4 h-4 text-blue-400" /> {title}</h3>
            {rows.map(([label, value]) => <Row key={label} label={label} value={value} />)}
        </div>
    )
    return (
        <div className="space-y-6">
            <Heading list={list}>Server health</Heading>
            <Wait list={list} what="the server numbers" />
            {h && <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <Card icon={Cpu} title="Server" rows={[
                        ['CPU cores', h.cpu?.cores], ['CPU model', h.cpu?.model],
                        ['Load (1, 5, 15 min)', h.cpu?.loadAverage?.map(n => n.toFixed(2)).join(' · ')],
                        ['Memory in use', h.memory?.system && `${h.memory.system.used} of ${h.memory.system.total} (${h.memory.system.usedPercentage})`]
                    ]} />
                    <Card icon={Database} title="KubeEZ process" rows={[
                        ['Running for', h.uptime?.formatted], ['Memory (RSS)', h.memory?.process?.rss],
                        ['Heap', h.memory?.process && `${h.memory.process.heapUsed} of ${h.memory.process.heapTotal}`], ['Node.js', h.process?.version]
                    ]} />
                </div>
                <p className="glass rounded-2xl p-4 border border-white/5 text-xs text-slate-400"><Zap className="inline w-4 h-4 mr-1.5 text-emerald-400" />Copies of KubeEZ&apos;s own records are under <Link to="/settings?tab=backups" className="text-blue-300 hover:underline">Settings → Config backups</Link>; which features this server offers under <Link to="/features" className="text-blue-300 hover:underline">Server features</Link>.</p>
            </>}
        </div>
    )
}

function Row({ label, value }) {
    return (
        <div className="flex items-center justify-between gap-4 py-2.5 border-b border-white/5 last:border-0">
            <span className="text-xs text-slate-400">{label}</span>
            <span className="text-xs font-bold text-slate-200 text-right min-w-0 break-words">{value ?? '—'}</span>
        </div>
    )
}
