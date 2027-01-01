import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom'
import { useToast } from '../components/ToastProvider'
import { apiFetch, useAuth } from '../context/AuthContext'
import { can, kubeLevel } from '../config/permissions'
import { useFeatures } from '../config/features'
import ClusterLabels from '../components/ClusterLabels'
import ElevationBar from '../components/ElevationBar'
import { useK8sVersions, upgradeOptions } from '../config/versions'
import Skeleton from '../components/Skeleton'
import {
    Activity,
    Server,
    Cpu,
    Network,
    Zap,
    Download,
    Plus,
    ArrowLeft,
    Trash2,
    Layers,
    List,
    Terminal,
    Globe,
    Command,
    Box,
    PlayCircle,
    AlertTriangle,
    ArrowUpCircle,
    Database,
    PlugZap } from 'lucide-react'
import { ClusterTopology3D, OrbitalTerminal } from '../components/LazyHeavy'
import ResumeModal from '../components/ResumeModal'
import AddonAccessPanel from '../components/AddonAccessPanel'
import AddonManagerPanel from '../components/AddonManagerPanel'
import BackupsTab from '../components/backups/BackupsTab'
import ExplorerTab from '../components/explorer/ExplorerTab'
import GitOpsTab from '../components/gitops/GitOpsTab'
import AppsTab from '../components/apps/AppsTab'
import SecurityTab from '../components/security/SecurityTab'
import DoraTab from '../components/delivery/DoraTab'
import CertificatesTab from '../components/security/CertificatesTab'
import { clusterState } from '../utils/clusterStatus'
import { rememberCluster, forgetCluster } from '../utils/lastCluster'
import { visibleSections } from '../config/clusterSections'
import UpgradeSafetyCheck from '../components/explorer/UpgradeSafetyCheck'
import HealthScoreCard from '../components/explorer/HealthScoreCard'
import RiskCard from '../components/ai/RiskCard'
import ClusterPulse from '../components/overview/ClusterPulse'
import TodayFocus from '../components/overview/TodayFocus'
import ChangeTimeline from '../components/overview/ChangeTimeline'

const minorOf = (v) => String(v || '').replace(/^v/, '').split('.').slice(0, 2).join('.')

// moved to the AI section of the sidebar (old links still work)
const MOVED_TO_AI = { changes: 'changes', advisor: 'advisor', create: 'create' }
const ADDON_SECTIONS = [
    { key: 'access', label: 'Access & logins' },
    { key: 'manage', label: 'Manage & logs' }
]

// another cluster: a fresh page — nothing of the previous one may stay on screen
export default function ClusterDetails(props) {
    const { id } = useParams()
    return <ClusterPage key={id} {...props} />
}

function ClusterPage({ onScaleCluster }) {
    const { toast } = useToast()
    const { user, access } = useAuth()   // access: re-render when it loads
    const { id } = useParams()
    const navigate = useNavigate()

    // RBAC UI gating (backend enforces the real checks)
    // on THIS cluster — custom roles and cluster rules apply
    const [cluster, setCluster] = useState(null)
    // an imported cluster (Connected clusters): no SSH — upgrades, nodes, etcd stay with its provider;
    // changes inside it only with "Full manage"
    const imported = !!cluster?.access?.mode && !(cluster?.masterNodes?.length)
    const fullAccess = !imported || cluster?.access?.level === 'full'
    // (an imported cluster with SSH: as far as the server says it works — features)
    const featureOk = (k) => cluster?.features?.[k]?.ok !== false
    // (an installation that did not finish has nothing to upgrade or add nodes to)
    const installed = !['failed', 'cancelled', 'installing'].includes(clusterState(cluster))
    const canUpgrade = installed && can(user?.role, 'cluster:upgrade', id) && !imported && featureOk('upgrade')
    const canScale = installed && can(user?.role, 'cluster:scale', id) && !imported && featureOk('scale')
    const canResume = can(user?.role, 'cluster:resume', id) && !imported
    const canManageAddons = can(user?.role, 'addon:install', id) && fullAccess
    const canKubeconfig = can(user?.role, 'kubeconfig:download', id) && fullAccess && !(imported && cluster?.access?.mode === 'agent')
    const canTerminal = can(user?.role, 'terminal:access', id) && fullAccess
    const canBackupVolumes = can(user?.role, 'cluster:upgrade', id) && fullAccess
    const isAdmin = ['admin', 'superadmin'].includes(user?.role)
    const state = clusterState(cluster)
    const failedUpgrade = state === 'upgradeFailed' || state === 'upgradeCancelled'
    const failedScale = state === 'scaleFailed' || state === 'scaleCancelled'
    const [loadError, setLoadError] = useState(null)
    const [loading, setLoading] = useState(true)
    const [health, setHealth] = useState(null)
    const [healthLoading, setHealthLoading] = useState(true)
    const [healthError, setHealthError] = useState(null)   // { error, details } when live status can't be read

    const [viewMode, setViewMode] = useState('3d') // 'list' | '3d'
    const [isTerminalOpen, setIsTerminalOpen] = useState(false)
    const [upgradeModalOpen, setUpgradeModalOpen] = useState(false)
    const [targetVersion, setTargetVersion] = useState('')
    const [upgradeLoading, setUpgradeLoading] = useState(false)
    const [safety, setSafety] = useState(null)          // upgrade safety check result (Explorer)
    const [acceptBlockers, setAcceptBlockers] = useState(false)
    const [resumeModalOpen, setResumeModalOpen] = useState(false)

    // Open tab + add-on section live in the URL (?tab=addons&section=manage):
    // refresh, back button and shared links keep the user where they were
    const [params, setParams] = useSearchParams()
    const featureOn = useFeatures()
    const tabs = visibleSections(user?.role, id, featureOn)
    const tab = tabs.some(t => t.key === params.get('tab')) ? params.get('tab') : 'overview'
    const section = ADDON_SECTIONS.some(s => s.key === params.get('section')) ? params.get('section') : 'access'
    const setTab = (key) => setParams(key === 'overview' ? {} : { tab: key })
    useEffect(() => { const m = MOVED_TO_AI[params.get('tab')]; if (m) navigate(`/ai/${m}?cluster=${id}`, { replace: true }) }, [params, id])   // eslint-disable-line react-hooks/exhaustive-deps
    // the sidebar's cluster section follows the cluster opened last
    useEffect(() => { if (cluster?.id) rememberCluster({ id: cluster.id, name: cluster.clusterName || cluster.id }) }, [cluster?.id, cluster?.clusterName])
    const setSection = (key) => setParams({ tab: 'addons', section: key }, { replace: true })

    // Upgrade targets: the next minor only (kubeadm cannot skip one — 1.28 → 1.30
    // is forbidden), at its newest patch, and a newer patch of the current minor.
    // New releases come from the server's upstream check (config/versions.js).
    const k8sVersions = useK8sVersions()
    const upgrades = upgradeOptions(cluster?.k8sVersion, k8sVersions)
    const availableUpgrades = upgrades.map(u => u.version)

    const handleUpgrade = () => {
        if (!targetVersion) return
        setUpgradeLoading(true)

        apiFetch(`/api/clusters/${id}/upgrade`, {
            method: 'POST',
            body: JSON.stringify({ targetVersion, skipSafetyCheck: acceptBlockers })
        })
            .then(res => res.json())
            .then(data => {
                setUpgradeLoading(false)
                if (data.safetyCheck) setSafety(data.safetyCheck)
                if (data.success) {
                    // Redirect to installation view to watch progress
                    navigate(`/dashboard/${data.newInstallationId}`)
                } else {
                    toast({
                        title: 'Upgrade Failed',
                        message: data.error,
                        type: 'error'
                    })
                }
            })
            .catch(err => {
                toast({
                    title: 'Upgrade Error',
                    message: err.message,
                    type: 'error'
                })
            })
            .finally(() => setUpgradeLoading(false))
    }

    useEffect(() => {
        // 1. Fetch Cluster Config
        loadCluster()

        // 2. Fetch Real Health Data
        fetchHealthData()
        const interval = setInterval(fetchHealthData, 15000) // Poll every 15s — catch transient node states
        return () => clearInterval(interval)
    }, [id, navigate])

    const loadCluster = async () => {
        try {
            const res = await apiFetch('/api/clusters/list')
            const data = await res.json().catch(() => ({}))
            if (!res.ok || !Array.isArray(data)) throw new Error(data.error || `The server answered ${res.status}`)
            const found = data.find(c => c.id === id)
            if (!found) { forgetCluster(id); navigate('/'); return }   // removed, or no longer visible to this member
            setCluster(found); setLoadError(null)
        } catch (e) { setLoadError(e.message || 'No connection to KubeEZ') } finally { setLoading(false) }
    }

    const healthBusy = useRef(false)
    const fetchHealthData = () => {
        if (healthBusy.current) return   // the last check is still waiting for the cluster
        healthBusy.current = true
        apiFetch(`/api/clusters/${id}/health`)
            .then(res => res.json())
            .then(data => {
                if (data.error) {
                    setHealthError({ error: data.error, details: data.details, down: true })
                } else {
                    setHealth(data)
                    setHealthError(data.nodesError ? { error: 'Connected, but the node list could not be read', details: data.nodesError } : null)
                }
            })
            .catch(err => setHealthError({ error: 'Could not reach KubeEZ', details: err.message }))
            .finally(() => { healthBusy.current = false; setHealthLoading(false) })
    }

    const downloadKubeconfig = async () => {
        try {
            const res = await apiFetch(`/api/clusters/${id}/kubeconfig`)
            if (!res.ok) {
                const j = await res.json().catch(() => ({}))
                throw new Error(j.details || j.error || `The server answered ${res.status}`)
            }
            const name = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || `kubeconfig-${id}.yaml`
            const url = URL.createObjectURL(await res.blob())
            const a = document.createElement('a')
            a.href = url
            a.download = name
            a.click()
            setTimeout(() => URL.revokeObjectURL(url), 5000)
        } catch (e) { toast({ title: 'Kubeconfig not downloaded', message: e.message, type: 'error' }) }
    }

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-screen text-blue-500">
                <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-current"></div>
            </div>
        )
    }

    if (!cluster && loadError) return (
        <div role="alert" className="max-w-xl mx-auto mt-16 kz-card p-8 text-center">
            <AlertTriangle className="w-8 h-8 mx-auto text-amber-300" />
            <p className="mt-3 text-slate-200">The cluster could not be loaded</p>
            <p className="mt-1 text-sm text-slate-400">{loadError}</p>
            <button onClick={loadCluster} className="kz-btn-ghost !py-2 mt-4">Try again</button>
        </div>
    )
    if (!cluster) return null

    // Determine nodes list (merge with real status if available)
    const masterNodes = cluster.masterNodes || []
    const workerNodes = cluster.workerNodes || []
    let allNodes = [...masterNodes.map(n => ({ ...n, role: 'master' })), ...workerNodes.map(n => ({ ...n, role: 'worker' }))]
    // imported: the nodes as the cluster reports them (live first, then the last check)
    if (imported) allNodes = (health?.nodes || (cluster.importedNodes || []).map(n => ({ name: n.name, status: n.ready ? 'Ready' : 'NotReady', role: n.role === 'control-plane' ? 'master' : 'worker', ip: n.ip }))).map(n => ({ ...n, hostname: n.name, ip: n.ip }))

    if (!imported && health?.nodes && health.nodes.length) {
        // Reliably map each configured node to its live kubectl status.
        // Old code matched on role ('worker') which mismapped multiple workers,
        // so a downed node could still show 'Ready'. Now: exact hostname match →
        // hostname substring → role+order fallback, each live node used once.
        const live = health.nodes.map(n => ({ ...n, _used: false }))
        const matchByHost = (node) => {
            if (!node.hostname) return null
            const h = node.hostname.toLowerCase()
            return live.find(n => !n._used && n.name.toLowerCase() === h)
                || live.find(n => !n._used && (n.name.toLowerCase().includes(h) || h.includes(n.name.toLowerCase())))
        }
        allNodes = allNodes.map(node => {
            let rn = matchByHost(node)
            if (!rn) {
                // Fallback: pair by role in order
                rn = live.find(n => !n._used && ((node.role === 'master') === (n.role === 'master')))
            }
            if (rn) rn._used = true
            return {
                ...node,
                status: rn ? rn.status : 'Unknown',
                version: rn?.version,
                // Fill IP/hostname from live cluster data if the stored config lacks it
                ip: node.ip || rn?.ip || node.host,
                hostname: node.hostname || rn?.name
            }
        })
    }

    const tabClass = (active) => `flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold whitespace-nowrap transition-all ${active
        ? 'bg-gradient-to-r from-blue-500/25 to-violet-500/20 text-white shadow-[inset_0_0_0_1px_rgba(128,105,251,.35)]'
        : 'text-slate-400 hover:text-white hover:bg-white/5'}`
    const actionBtn = 'flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition-all active:scale-95'

    return (
        <div className="max-w-7xl mx-auto">
            {/* Resume Modal — rendered at root so it overlays entire page */}
            {resumeModalOpen && (
                <ResumeModal
                    cluster={cluster}
                    onClose={() => setResumeModalOpen(false)}
                />
            )}

            {/* Header: name + status, and the cluster actions (available on every tab) */}
            <div className="flex flex-wrap items-center gap-4 mb-6">
                <button
                    onClick={() => navigate('/')}
                    className="p-2.5 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/10 transition-colors"
                    title="Back to clusters"
                >
                    <ArrowLeft className="w-5 h-5 text-slate-300" />
                </button>
                <div className="flex-1 min-w-0">
                    <div className="text-[11px] font-bold uppercase tracking-[0.22em] text-blue-300/80">Cluster</div>
                    <h1 className="font-display text-3xl font-bold text-white tracking-tight">{cluster.clusterName}</h1>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-400 text-sm mt-1">
                        {(() => {
                            // Live health badge — derived from real node status, not the static field
                            const liveNodes = health?.nodes || []
                            const notReady = liveNodes.filter(n => n.status && n.status !== 'Ready')
                            const ended = { failed: 'Installation Failed', cancelled: 'Installation Cancelled', upgradeFailed: 'Upgrade Failed', upgradeCancelled: 'Upgrade Cancelled', scaleFailed: 'Adding Nodes Failed', scaleCancelled: 'Adding Nodes Cancelled' }[state]
                            if (ended) {
                                return <span className={`flex items-center ${state === 'failed' || state === 'upgradeFailed' ? 'text-red-400' : 'text-amber-400'}`}><AlertTriangle className="w-4 h-4 mr-1" /> {ended}</span>
                            }
                            if (!health && !healthError) return <span className="flex items-center text-slate-400"><Activity className="w-4 h-4 mr-1" /> Checking…</span>
                            if (healthError?.down || (healthError && !health)) {
                                return <span className="flex items-center text-red-400"><AlertTriangle className="w-4 h-4 mr-1" /> Unreachable</span>
                            }
                            if (notReady.length > 0) {
                                return <span className="flex items-center text-amber-400"><AlertTriangle className="w-4 h-4 mr-1" /> Degraded — {notReady.length} node(s) not ready</span>
                            }
                            return <span className="flex items-center"><Activity className="w-4 h-4 mr-1 text-green-400" /> Active</span>
                        })()}
                        <span className="hidden sm:inline">•</span>
                        <span className="hidden sm:inline break-all" title={cluster.id}>ID: {cluster.id}</span>
                        <span>•</span>
                        <span>Created: {cluster.createdAt ? new Date(cluster.createdAt).toLocaleDateString() : '—'}</span>
                    </div>
                    {imported && (
                        <Link to={`/connect/cluster/${cluster.id}`} className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-sky-400/30 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-sky-100 hover:bg-sky-500/20" title="Connected cluster — its connection settings">
                            <PlugZap className="w-3 h-3" /> Imported · {cluster.provider || 'Kubernetes'} · {cluster.access.level === 'full' ? 'Full manage' : 'Read-only'}
                        </Link>
                    )}
                    <ClusterLabels cluster={cluster} canEdit={isAdmin} onSaved={(labels) => setCluster(c => ({ ...c, labels }))} />
                    <ElevationBar clusterId={cluster.id} clusterName={cluster.clusterName} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {canKubeconfig && (
                        <button onClick={downloadKubeconfig} className={`${actionBtn} bg-slate-800 hover:bg-slate-700 text-slate-200 border border-white/5`}>
                            <Download className="w-4 h-4" /> Kubeconfig
                        </button>
                    )}
                    {canTerminal && (
                        <button onClick={() => setIsTerminalOpen(true)} className={`${actionBtn} bg-slate-800 hover:bg-slate-700 text-blue-400 border border-blue-500/30`}>
                            <Terminal className="w-4 h-4" /> Terminal
                        </button>
                    )}
                    {canScale && (
                        <button onClick={() => onScaleCluster(cluster)} className={`${actionBtn} bg-white/5 hover:bg-white/10 text-white border border-white/10`}>
                            <Plus className="w-4 h-4" /> Scale
                        </button>
                    )}
                    {canUpgrade && availableUpgrades.length > 0 && (
                        <button onClick={() => setUpgradeModalOpen(true)} className={`${actionBtn} bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg shadow-emerald-600/20`}>
                            <ArrowUpCircle className="w-4 h-4" /> Upgrade to v{availableUpgrades[0]}
                        </button>
                    )}
                    {!canKubeconfig && !canUpgrade && !canTerminal && !canScale && (
                        <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">{imported ? (fullAccess ? 'Imported — managed where it runs' : 'Imported — read-only') : 'Read-only — view access'}</span>
                    )}
                </div>
            </div>

            {/* What went wrong + what to do — one place, with shortcuts */}
            {!['healthy', 'installing'].includes(state) && (
                <div className="mb-6 flex flex-wrap items-center gap-3 p-4 rounded-2xl border border-amber-500/20 bg-amber-500/5 text-sm text-amber-200">
                    <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400" />
                    <span className="flex-1 min-w-[16rem]">
                        {failedScale
                            ? <>The new nodes were not all added. The cluster itself keeps running — try again: nodes that joined already are not touched.</>
                            : state === 'upgradeCancelled'
                            ? <>The upgrade was stopped. Some nodes may run the new version already — run the upgrade again to finish it; finished nodes are skipped.</>
                            : failedUpgrade
                            ? <>The upgrade failed. Usually the cluster still runs its previous version — retry the upgrade first. If the cluster is broken, restore the <b>Before upgrade (automatic)</b> snapshot.</>
                            : state === 'cancelled'
                                ? <>The installation was cancelled. Resume it to finish the remaining steps.</>
                                : <>The installation did not finish. Resume it — completed steps are skipped.</>}
                    </span>
                    {failedScale ? canScale && (
                        <button onClick={() => onScaleCluster(cluster)} className={`${actionBtn} bg-white/5 hover:bg-white/10 text-white border border-white/10`}>
                            <Plus className="w-4 h-4" /> Add the nodes again
                        </button>
                    ) : failedUpgrade ? (
                        <>
                            {canUpgrade && availableUpgrades.length > 0 && (
                                <button onClick={() => setUpgradeModalOpen(true)} className={`${actionBtn} bg-emerald-600 hover:bg-emerald-700 text-white`}>
                                    <ArrowUpCircle className="w-4 h-4" /> Retry upgrade
                                </button>
                            )}
                            <button onClick={() => setTab('backups')} className={`${actionBtn} bg-white/5 hover:bg-white/10 text-white border border-white/10`}>
                                <Database className="w-4 h-4" /> Restore a snapshot
                            </button>
                        </>
                    ) : canResume && (
                        <button onClick={() => setResumeModalOpen(true)} className={`${actionBtn} bg-gradient-to-r from-blue-600 to-blue-500 hover:from-blue-500 hover:to-blue-400 text-white shadow-lg shadow-blue-500/20`}>
                            <PlayCircle className="w-4 h-4" /> Resume Installation
                        </button>
                    )}
                </div>
            )}

            {/* Tabs (the open tab is kept in the URL: ?tab=addons). On wide screens the
                sidebar's cluster group lists the same sections, so the strip is for phones only. */}
            <div role="tablist" className="lg:hidden sticky top-16 z-20 mb-6 p-1 rounded-2xl bg-[#0b0b0f]/80 backdrop-blur-xl border border-white/10 flex gap-1 overflow-x-auto">
                {tabs.map(t => (
                    <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} className={tabClass(tab === t.key)}>
                        <t.icon className="w-4 h-4" /> {t.label}
                        <span className="hidden md:inline text-[11px] font-medium opacity-60">{t.hint}</span>
                    </button>
                ))}
            </div>
            {(() => { const t = tabs.find(x => x.key === tab); return t && (
                <h2 className="hidden lg:flex items-center gap-2 mb-6 text-base font-semibold text-white">
                    <t.icon className="w-4 h-4 text-blue-300" /> {t.label}
                    <span className="text-xs font-medium text-slate-500">{t.hint}</span>
                </h2>
            ) })()}

            {/* the open tab: slides in when another one is picked (index.css .kz-tab) */}
            <div key={tab} className="kz-tab">
            {/* ── Overview ─────────────────────────────────────────────── */}
            {tab === 'overview' && (
                <>
                    <ClusterPulse clusterId={id} onOpenTab={setTab} />
                    <TodayFocus clusterId={id} onOpenTab={setTab} onUpgrade={() => setUpgradeModalOpen(true)}
                        upgrade={canUpgrade && availableUpgrades.length ? { target: availableUpgrades[0], current: String(cluster.k8sVersion || '').replace(/^v/, ''), unsupported: k8sVersions.find?.(v => minorOf(v.value) === minorOf(cluster.k8sVersion))?.status === 'eol' } : null} />
                    <div className="mb-6">
                        <HealthScoreCard clusterId={id} installed={!!cluster.addons?.explorer} onOpenExplorer={() => setTab('explorer')} />
                    </div>
                    <div className="mb-6"><RiskCard clusterId={id} /></div>
                    {/* Quick Stats */}
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
                        <div className="glass p-6 rounded-2xl border border-white/5 relative overflow-hidden">
                            <p className="text-slate-500 text-xs font-bold uppercase tracking-widest mb-2">Kubernetes Version</p>
                            <p className="text-xl font-bold text-white flex items-center">
                                <Layers className="w-6 h-6 mr-2 text-blue-400" />
                                v{String(cluster.k8sVersion || "").replace(/^v/, "")}
                            </p>
                            {availableUpgrades.length > 0 && (
                                <div className="absolute top-4 right-4">
                                    <span className="flex h-3 w-3 relative">
                                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                                        <span className="relative inline-flex rounded-full h-3 w-3 bg-blue-500"></span>
                                    </span>
                                </div>
                            )}
                        </div>
                        <div className="glass p-6 rounded-2xl border border-white/5">
                            <p className="text-slate-500 text-xs font-bold uppercase tracking-widest mb-2">Network Plugin</p>
                            <p className="text-xl font-bold text-white flex items-center">
                                <Network className="w-5 h-5 mr-2 text-blue-400" />
                                {cluster.networkPlugin || '—'}
                            </p>
                        </div>
                        <div className="glass p-6 rounded-2xl border border-white/5">
                            <p className="text-slate-500 text-xs font-bold uppercase tracking-widest mb-2">Total Nodes</p>
                            <p className="text-xl font-bold text-white flex items-center">
                                <Server className="w-5 h-5 mr-2 text-purple-400" />
                                {allNodes.length} Nodes
                            </p>
                        </div>
                        <div className="glass p-6 rounded-2xl border border-white/5">
                            <p className="text-slate-500 text-xs font-bold uppercase tracking-widest mb-2">API Endpoint</p>
                            {imported
                                ? <p className="text-sm font-mono text-slate-300 truncate" title={cluster.access.server}>{cluster.access.mode === 'agent' ? 'inside the cluster (KubeEZ agent)' : cluster.access.server}</p>
                                : <p className="text-sm font-mono text-slate-300 truncate" title={`https://${masterNodes[0]?.ip}:6443`}>
                                    https://{masterNodes[0]?.ip}:6443
                                </p>}
                        </div>
                    </div>
                    <ChangeTimeline clusterId={id} />
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                        <div className="lg:col-span-2 space-y-6">
                            {/* Why live status is missing (instead of silent "Unknown" nodes) */}
                            {healthError && (
                                <div className="flex items-start gap-3 p-4 rounded-2xl border border-amber-500/20 bg-amber-500/5 text-sm text-amber-200">
                                    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-400" />
                                    <div className="min-w-0">
                                        <div className="font-bold">{healthError.error}{health ? ' — showing the last known status' : ''}</div>
                                        {healthError.details && <div className="text-xs text-amber-200/80 mt-1 break-words font-mono">{healthError.details}</div>}
                                        <div className="text-xs text-amber-200/70 mt-1">
                                            Retries every 15 s. In SaaS mode check that the Gateway Agent is online on the Gateway agents page and can reach the control-plane.
                                        </div>
                                    </div>
                                </div>
                            )}
                            {/* Nodes Visualization */}
                            <div className="glass rounded-[32px] p-8 border border-white/5 overflow-hidden relative">
                                <div className="flex items-center justify-between mb-6 relative z-10">
                                    <h3 className="text-xl font-bold text-white">Cluster Topology</h3>
                                    <div className="flex bg-white/5 p-1 rounded-xl border border-white/5">
                                        <button
                                            onClick={() => setViewMode('list')}
                                            className={`p-2 rounded-lg transition-all ${viewMode === 'list' ? 'bg-blue-500 text-white shadow-lg' : 'text-slate-400 hover:text-white'}`}
                                            title="List View"
                                        >
                                            <List className="w-4 h-4" />
                                        </button>
                                        <button
                                            onClick={() => setViewMode('3d')}
                                            className={`p-2 rounded-lg transition-all ${viewMode === '3d' ? 'bg-blue-500 text-white shadow-lg' : 'text-slate-400 hover:text-white'}`}
                                            title="3D View"
                                        >
                                            <Box className="w-4 h-4" />
                                        </button>
                                    </div>
                                </div>

                                {viewMode === '3d' ? (
                                    <div className="h-[500px] w-full bg-black/20 rounded-2xl border border-white/5 overflow-hidden">
                                        <ClusterTopology3D
                                            clusterId={id}
                                            clusterInfo={{
                                                nodes: allNodes.map((n, idx) => ({
                                                    ip: n.ip || `10.0.0.${idx}`,
                                                    hostname: n.hostname || (n.role === 'master' ? 'master' : `worker-${idx}`),
                                                    role: n.role,
                                                    status: n.status || 'Pending'   // never assume Ready without live data
                                                }))
                                            }}
                                            stats={health && !health.error ? {
                                                cpu: health.cpu, mem: health.mem, disk: health.disk, pods: health.pods
                                            } : null}
                                            height="500px"
                                        />
                                    </div>
                                ) : (
                                    <div className="space-y-3">
                                        {(() => {
                                            // a node left on another version (an upgrade that did not finish there)
                                            const vs = [...new Set(allNodes.map(n => n.version).filter(Boolean))]
                                            return vs.length > 1 && (
                                                <p className="flex items-start gap-1.5 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-xs text-amber-200">
                                                    <AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" />
                                                    The nodes run different Kubernetes versions ({vs.join(', ')}) — the last upgrade did not finish everywhere. Run Upgrade again to the version the control plane runs; finished nodes are skipped.
                                                </p>
                                            )
                                        })()}
                                        {allNodes.map((node, i) => (
                                            <div key={i} className="flex items-center justify-between p-4 bg-white/5 rounded-2xl border border-white/5 hover:border-white/10 transition-colors group">
                                                <div className="flex items-center space-x-4">
                                                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${node.role === 'master' ? 'bg-purple-500/10 text-purple-400' : 'bg-blue-500/10 text-blue-400'}`}>
                                                        <Server className="w-5 h-5" />
                                                    </div>
                                                    <div>
                                                        <p className="font-bold text-white">{node.hostname || `${node.role.charAt(0).toUpperCase() + node.role.slice(1)} Node`}</p>
                                                        <p className="text-xs text-slate-500 font-mono">{node.ip || 'IP pending...'}{node.version && <span className="ml-2 text-slate-400">v{node.version}</span>}</p>
                                                    </div>
                                                </div>
                                                <div className="flex items-center space-x-6">
                                                    <div className="text-right">
                                                        <p className="text-[10px] text-slate-500 uppercase font-black tracking-widest">Role</p>
                                                        <p className="text-sm font-bold text-slate-300 capitalize">{node.role}</p>
                                                    </div>
                                                    <div className="text-right">
                                                        <p className="text-[10px] text-slate-500 uppercase font-black tracking-widest">Status</p>
                                                        <div className={`flex items-center justify-end text-sm font-bold ${node.status === 'Ready' ? 'text-emerald-400' : 'text-yellow-400'}`}>
                                                            <span className={`w-1.5 h-1.5 rounded-full mr-1.5 ${node.status === 'Ready' ? 'bg-emerald-400' : 'bg-yellow-400'}`}></span>
                                                            {node.status || 'Unknown'}
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                        {/* Right Column: Health & Diagnostics (Real Data) */}
                        <div className="space-y-6">
                            {/* Health Monitor */}
                            <div className="glass rounded-[32px] p-8 border border-white/5 relative overflow-hidden">
                                <div className="absolute -top-20 -right-20 w-60 h-60 bg-blue-500/10 blur-[80px] rounded-full pointer-events-none"></div>
                                <div className="flex items-center justify-between mb-6 relative z-10">
                                    <h3 className="text-xl font-bold text-white">Live Metrics</h3>
                                    {healthLoading && <div className="text-xs text-blue-400 animate-pulse">Syncing...</div>}
                                </div>

                                {!health && healthError ? (
                                    <div className="relative z-10 text-sm text-amber-200">
                                        <div className="font-bold mb-1">No live metrics</div>
                                        <div className="text-xs text-amber-200/80 break-words">{healthError.error}{healthError.details ? ` — ${healthError.details}` : ''}</div>
                                        <div className="text-xs text-slate-500 mt-2">Retrying every 15 seconds.</div>
                                    </div>
                                ) : health ? (
                                    <div className="space-y-6 relative z-10 animate-in fade-in duration-500">
                                        <div>
                                            <div className="flex justify-between text-sm mb-2">
                                                <span className="text-slate-400">Cluster CPU</span>
                                                <span className="text-blue-400 font-bold">{health.cpu == null ? '—' : `${health.cpu}%`}</span>
                                            </div>
                                            <div className="w-full bg-white/5 rounded-full h-2 overflow-hidden">
                                                <div className="h-full bg-blue-500 rounded-full transition-all duration-1000" style={{ width: `${Math.min(health.cpu || 0, 100)}%` }}></div>
                                            </div>
                                        </div>
                                        <div>
                                            <div className="flex justify-between text-sm mb-2">
                                                <span className="text-slate-400">Cluster Memory</span>
                                                <span className="text-purple-400 font-bold">{health.mem == null ? '—' : `${health.mem}%`}</span>
                                            </div>
                                            <div className="w-full bg-white/5 rounded-full h-2 overflow-hidden">
                                                <div className="h-full bg-purple-500 rounded-full transition-all duration-1000" style={{ width: `${Math.min(health.mem || 0, 100)}%` }}></div>
                                            </div>
                                        </div>
                                        <div>
                                            <div className="flex justify-between text-sm mb-2">
                                                <span className="text-slate-400">Storage (Root)</span>
                                                <span className="text-green-400 font-bold">{health.disk == null ? '—' : `${health.disk}%`}</span>
                                            </div>
                                            <div className="w-full bg-white/5 rounded-full h-2 overflow-hidden">
                                                <div className="h-full bg-green-500 rounded-full transition-all duration-1000" style={{ width: `${Math.min(health.disk || 0, 100)}%` }}></div>
                                            </div>
                                        </div>
                                        <div className="text-right text-[10px] text-slate-600 font-mono mt-2">
                                            Last Check: {new Date(health.timestamp).toLocaleTimeString()}
                                        </div>
                                    </div>
                                ) : (
                                    <div className="space-y-6 relative z-10">
                                        <div className="space-y-2">
                                            <Skeleton className="w-24 h-4" />
                                            <Skeleton className="w-full h-8" />
                                        </div>
                                        <div className="space-y-2">
                                            <Skeleton className="w-24 h-4" />
                                            <Skeleton className="w-full h-8" />
                                        </div>
                                        <div className="space-y-2">
                                            <Skeleton className="w-24 h-4" />
                                            <Skeleton className="w-full h-8" />
                                        </div>
                                    </div>
                                )}

                                {health && <div className="mt-8 pt-6 border-t border-white/10">
                                    <div className="flex items-center space-x-3 text-sm text-slate-400">
                                        <Zap className="w-4 h-4 text-yellow-400" />
                                        <span>Optimization Tips:</span>
                                    </div>
                                    <p className="mt-2 text-xs text-slate-500 leading-relaxed">
                                        {health && health.cpu > 80 ? 'High CPU usage detected. Consider adding more worker nodes.' :
                                            health && health.mem > 80 ? 'High Memory usage detected. Check for memory leaks or scale up.' :
                                                health.cpu == null || health.mem == null ? 'CPU and memory are not measured on this cluster — install metrics-server to see them.' :
                                                    'Cluster is running within optimal parameters.'}
                                    </p>
                                </div>}
                            </div>
                        </div>
                    </div>
                </>
            )}

            {/* ── Add-ons ──────────────────────────────────────────────── */}
            {tab === 'addons' && (
                <>
                    <div className="mb-4 inline-flex bg-white/5 p-1 rounded-xl border border-white/5">
                        {ADDON_SECTIONS.map(s => (
                            <button key={s.key} onClick={() => setSection(s.key)}
                                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all ${section === s.key ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-white'}`}>
                                {s.label}
                            </button>
                        ))}
                    </div>
                    {section === 'manage'
                        ? <AddonManagerPanel clusterId={id} canManage={canManageAddons} />
                        : <AddonAccessPanel clusterId={id} />}
                </>
            )}

            {/* ── Backups ──────────────────────────────────────────────── */}
            {tab === 'backups' && (
                <BackupsTab clusterId={id} clusterName={cluster.clusterName} masterIp={cluster.masterNodes?.[0]?.ip} canManage={imported ? canBackupVolumes : can(user?.role, 'cluster:upgrade', id) && featureOk('etcdBackup')} explorer={!!cluster.addons?.explorer} imported={imported} provider={cluster.provider} />
            )}

            {/* ── What changed? ───────────────────────────────────────── */}

            {/* ── Explorer (Radar behind KubeEZ) ─────────────────────── */}
            {tab === 'explorer' && (
                <ExplorerTab clusterId={id} installed={!!cluster.addons?.explorer} canInstall={canManageAddons} level={kubeLevel(user?.role, id)} />
            )}

            {/* ── Apps (Helm releases) ───────────────────────────────── */}
            {tab === 'apps' && <AppsTab clusterId={id} />}

            {/* ── GitOps (Argo CD / Flux apps) ───────────────────────── */}
            {tab === 'gitops' && (
                <GitOpsTab clusterId={id} canInstall={canManageAddons} onOpenAddons={() => setParams({ tab: 'addons', section: 'manage' })} />
            )}

            {/* ── Security (Trivy reports) ───────────────────────────── */}
            {tab === 'security' && (
                <SecurityTab clusterId={id} canInstall={canManageAddons} onOpenAddons={() => setParams({ tab: 'addons', section: 'manage' })} />
            )}

            {/* ── Delivery (DORA) ─────────────────────────────────────── */}
            {tab === 'delivery' && <DoraTab clusterId={id} />}

            {/* ── Certificates (cert-manager) ─────────────────────────── */}
            {tab === 'certificates' && <CertificatesTab clusterId={id} canInstall={canManageAddons} onOpenAddons={() => setParams({ tab: 'addons', section: 'manage' })} />}
            </div>


            {/* UPGRADE MODAL */}
            {upgradeModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
                    <div className="bg-[#16161b] border border-white/10 rounded-2xl w-full max-w-2xl p-6 shadow-2xl animate-in zoom-in duration-200 max-h-[92vh] overflow-y-auto">
                        <h2 className="text-xl font-bold text-white mb-2">Upgrade Cluster Version</h2>
                        <p className="text-slate-400 text-sm mb-6">Select a target version to upgrade to. This process will sequentially upgrade control plane and worker nodes.</p>

                        <div className="space-y-4">
                            <div>
                                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Current Version</label>
                                <div className="p-3 bg-white/5 rounded-xl text-white font-mono text-sm border border-white/5">
                                    v{String(cluster.k8sVersion || "").replace(/^v/, "")}
                                </div>
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-blue-400 uppercase tracking-wider mb-2">Target Version</label>
                                <select
                                    className="w-full p-3 bg-slate-800 rounded-xl text-white border border-white/10 focus:border-blue-500 outline-none appearance-none"
                                    value={targetVersion}
                                    onChange={(e) => { setTargetVersion(e.target.value); setAcceptBlockers(false) }}
                                >
                                    <option value="" disabled>Select Version</option>
                                    {upgrades.map((u, i) => (
                                        <option key={u.version} value={u.version}>v{u.version} — {u.kind === 'minor' ? 'next version' : 'fixes for your version'}{i === 0 ? ' (Recommended)' : ''}</option>
                                    ))}
                                </select>
                            </div>

                            <UpgradeSafetyCheck clusterId={id} target={targetVersion} onResult={setSafety} />
                            {safety?.verdict === 'blocked' && (
                                ['admin', 'superadmin'].includes(user?.role) ? (
                                    <label className="flex items-start gap-2 text-[11px] text-red-200 cursor-pointer">
                                        <input type="checkbox" className="mt-0.5" checked={acceptBlockers} onChange={e => setAcceptBlockers(e.target.checked)} />
                                        I understand the blockers above and want to upgrade anyway (an etcd snapshot is still taken first).
                                    </label>
                                ) : <p className="text-[11px] text-red-200">Fix the blockers first — only a workspace admin can upgrade despite them.</p>
                            )}

                            <div className="pt-4 flex space-x-3">
                                <button
                                    onClick={() => setUpgradeModalOpen(false)}
                                    className="flex-1 py-3 rounded-xl text-slate-400 hover:text-white hover:bg-white/5 font-bold transition-all"
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={handleUpgrade}
                                    disabled={!targetVersion || upgradeLoading || (targetVersion && !safety) || (safety?.verdict === 'blocked' && !acceptBlockers)}
                                    className="flex-1 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold shadow-lg shadow-blue-600/20 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                                >
                                    {upgradeLoading ? 'Starting...' : 'Start Upgrade'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Orbital Terminal Modal */}
            {isTerminalOpen && (
                <OrbitalTerminal
                    clusterId={id}
                    nodes={imported ? [{ ip: 'cluster', hostname: 'kubectl' }, ...(cluster.sshNodes || []).map(n => ({ ...n, hostname: n.hostname || n.ip }))] : allNodes}
                    kubectlOnly={imported}
                    onClose={() => setIsTerminalOpen(false)}
                />
            )}
        </div>
    )
}
