import { useState, useEffect, useCallback } from 'react'
import { BayHeader, BayStats, SlotBoard, scrollToItem, domId } from '../ui/Bay'
import { GitBranch, RefreshCw, Loader2, AlertTriangle, CheckCircle2, XCircle, PauseCircle, CircleDashed, ChevronDown, ChevronRight, Search, Lock, ExternalLink, Play } from 'lucide-react'
import { apiFetch, useAuth } from '../../context/AuthContext'
import { can } from '../../config/permissions'
import { useToast } from '../ToastProvider'
import AiExplain from '../ai/AiExplain'
import { useFeatures } from '../../config/features'

// GitOps view of one cluster: Argo CD Applications and Flux Kustomizations /
// HelmReleases — sync and health, repo and revision, what drifted — with
// "Sync now" / "Refresh" for members with gitops:sync (backend enforces it).
const SYNC_TONE = { Synced: 'text-emerald-300 border-emerald-400/25 bg-emerald-500/10', OutOfSync: 'text-amber-200 border-amber-400/30 bg-amber-500/10', Failed: 'text-red-300 border-red-400/30 bg-red-500/10', Unknown: 'text-slate-300 border-white/10 bg-white/5' }
const HEALTH_TONE = { Healthy: 'text-emerald-300', Progressing: 'text-blue-300', Degraded: 'text-red-300', Missing: 'text-red-300', Suspended: 'text-slate-400', Unknown: 'text-slate-400' }
const HEALTH_ICON = { Healthy: CheckCircle2, Progressing: Loader2, Degraded: XCircle, Missing: XCircle, Suspended: PauseCircle, Unknown: CircleDashed }
const FILTERS = [
    ['all', 'All', () => true],
    ['problem', 'Needs attention', a => ['Failed', 'OutOfSync'].includes(a.sync) || ['Degraded', 'Missing'].includes(a.health)],
    ['synced', 'Synced', a => a.sync === 'Synced'],
    ['progressing', 'Progressing', a => a.health === 'Progressing' || a.running],
    ['suspended', 'Suspended', a => a.suspended]
]
const TOOL_NAME = { argocd: 'Argo CD', flux: 'Flux' }
// same rule as the backend (services/gitops.js problemOf): what can be explained
const hasProblem = (a) => !a.suspended && (a.sync === 'Failed' || ['Degraded', 'Missing'].includes(a.health) || (a.sync === 'OutOfSync' && !a.running))
const ago = (iso) => {
    if (!iso) return null
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
    return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`
}

function ToolStatus({ tool, status, canInstall, onInstall }) {
    if (!status || status.state === 'ok') return null
    if (status.state === 'missing') return (
        <p className="text-[11px] text-slate-500">{TOOL_NAME[tool]} is not installed on this cluster.{canInstall && <> <button onClick={onInstall} className="text-blue-300 hover:underline">Install it from Add-ons</button>.</>}</p>
    )
    return <p className="flex items-start gap-1.5 text-[11px] text-amber-200"><AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" />{TOOL_NAME[tool]}: {status.message}</p>
}

// The repository's folders that can be deployed (GitHub / GitLab), best first — click one to use it
const VERDICT = {
    ok: { icon: CheckCircle2, tone: 'text-emerald-300', label: 'deploys' },
    warn: { icon: AlertTriangle, tone: 'text-amber-200', label: 'deploys — read the note' },
    no: { icon: XCircle, tone: 'text-red-300', label: 'will fail' }
}
const TYPE_NAME = { kustomize: 'Kustomize', helm: 'Helm chart', yaml: 'YAML' }
function PathFinder({ clusterId, f, onPick }) {
    const [state, setState] = useState(null)   // null | 'busy' | { error } | result
    const [all, setAll] = useState(false)
    const find = async () => {
        setState('busy'); setAll(false)
        try {
            const qs = new URLSearchParams({ repo: f.repoURL.trim(), revision: f.targetRevision.trim() || 'HEAD', tool: f.tool })
            const res = await apiFetch(`/api/clusters/${clusterId}/gitops/apps/paths?${qs}`)
            const d = await res.json().catch(() => ({}))
            setState(res.ok ? d : { error: d.error || 'Could not read the repository' })
        } catch (e) { setState({ error: e.message }) }
    }
    // a new repository, revision or tool: the list found before no longer applies
    useEffect(() => { setState(null) }, [f.repoURL, f.targetRevision, f.tool])
    const r = state && state !== 'busy' && !state.error ? state : null
    const chosen = r?.paths?.find(p => p.path === f.path.replace(/^\/+|\/+$/g, ''))
    const shown = r?.paths ? (all ? r.paths : r.paths.filter(p => p.verdict !== 'no').slice(0, 8)) : []
    return (
        <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
                <button onClick={find} disabled={state === 'busy' || !/^https:\/\/\S+\/\S+/.test(f.repoURL.trim())} className="kz-btn-ghost !py-1 !px-2.5 !text-xs">
                    {state === 'busy' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />} Find folders to deploy
                </button>
                {r && <span className="text-[11px] text-slate-500">{r.repo} @ {r.branch} — {r.paths.length ? 'click a folder to use it' : 'no folder with Kubernetes manifests found'}</span>}
                {state?.error && <span className="text-[11px] text-red-300">{state.error}</span>}
                {state && state.supported === false && <span className="text-[11px] text-slate-400">{state.message}</span>}
            </div>
            {shown.length > 0 && (
                <ul className="rounded-lg border border-white/10 divide-y divide-white/5 max-h-72 overflow-y-auto" aria-label="Folders found">
                    {shown.map(p => {
                        const V = VERDICT[p.verdict], Icon = V.icon
                        return (
                            <li key={p.path}>
                                <button onClick={() => onPick(p)} className={`w-full text-left px-3 py-2 hover:bg-white/5 ${p.path === f.path ? 'bg-blue-500/10' : ''}`}>
                                    <span className="flex items-center gap-2 text-xs">
                                        <Icon className={`w-3.5 h-3.5 shrink-0 ${V.tone}`} aria-label={V.label} />
                                        <span className="font-mono text-slate-200">{p.path || '(repository root)'}</span>
                                        <span className="text-[10px] px-1.5 py-px rounded border border-white/10 text-slate-400">{TYPE_NAME[p.type]}{p.chart ? ` · ${p.chart}` : ''}</span>
                                        {p.kinds?.length > 0 && <span className="text-[10px] text-slate-500 truncate">{p.kinds.join(', ')}</span>}
                                    </span>
                                    {p.notes?.length > 0 && <span className={`block mt-0.5 ml-5 pl-0.5 text-[11px] ${p.verdict === 'no' ? 'text-red-300/80' : 'text-slate-400'}`}>{p.notes.join(' · ')}</span>}
                                </button>
                            </li>
                        )
                    })}
                </ul>
            )}
            {r?.paths?.length > shown.length && <button onClick={() => setAll(true)} className="text-[11px] text-blue-300 hover:underline">Show all {r.paths.length} folders (also those that would fail)</button>}
            {chosen?.verdict === 'no' && <p className="flex items-start gap-1.5 text-[11px] text-red-300"><XCircle className="w-3.5 h-3.5 mt-px shrink-0" />{chosen.path || 'The repository root'} will not deploy: {chosen.notes.join(' · ')}</p>}
        </div>
    )
}

// GitOps level 2: an Argo CD or Flux app from a public Git repository, locked to one namespace
function NewApp({ clusterId, isAdmin, tools, onCreated }) {
    const { toast } = useToast()
    const [open, setOpen] = useState(false)
    const [f, setF] = useState({ tool: tools[0], name: '', repoURL: '', path: '', targetRevision: 'HEAD', namespace: '', autoSync: false })
    const flux = f.tool === 'flux'
    const [busy, setBusy] = useState(false)
    const set = (k) => (e) => setF(x => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
    const create = async (overrideFreeze) => {
        setBusy(true)
        try {
            const res = await apiFetch(`/api/clusters/${clusterId}/gitops/apps`, { method: 'POST', body: JSON.stringify({ ...f, ...(overrideFreeze ? { overrideFreeze } : {}) }) })
            const d = await res.json().catch(() => ({}))
            if (res.status === 423 && isAdmin && !overrideFreeze) { const why = window.prompt(`${d.error}\n\nOverride as admin — why?`); setBusy(false); return why ? create(why) : undefined }
            if (!res.ok) throw new Error(d.error || 'Not created')
            toast({ title: 'App created', message: d.message, type: 'success' }); setOpen(false); onCreated()
        } catch (e) { toast({ title: 'Not created', message: e.message, type: 'error' }) } finally { setBusy(false) }
    }
    if (!open) return <button onClick={() => setOpen(true)} className="kz-btn-primary !py-1.5 !text-xs">+ New {tools.length > 1 ? 'GitOps' : TOOL_NAME[tools[0]]} app</button>
    return (
        <div className="rounded-xl border border-blue-400/20 bg-blue-500/[0.04] p-4 space-y-3 w-full">
            {tools.length > 1 && (
                <div className="flex gap-1.5" role="radiogroup" aria-label="GitOps tool">
                    {tools.map(t => <button key={t} role="radio" aria-checked={f.tool === t} onClick={() => setF(x => ({ ...x, tool: t }))} className={`${f.tool === t ? 'kz-btn-primary' : 'kz-btn-ghost'} !py-1 !px-2.5 !text-xs`}>{TOOL_NAME[t]}</button>)}
                </div>
            )}
            <p className="text-xs text-slate-300">{flux
                ? 'KubeEZ makes a GitRepository and a Kustomization in that namespace, run as their own ServiceAccount that may only change that namespace — nothing cluster-wide, never pruned. Flux reconciles every 5 minutes. Public https repositories; a branch, a full commit SHA or refs/tags/… as the revision.'
                : 'KubeEZ gives the app its own Argo CD project: only this repository, only this namespace, nothing cluster-wide — and it never prunes. Public https repositories.'}</p>
            <div className="grid sm:grid-cols-3 gap-2">
                <input className="kz-input !text-xs" placeholder="name (shop-web)" value={f.name} onChange={set('name')} aria-label="App name" />
                <input className="kz-input !text-xs sm:col-span-2" placeholder="https://github.com/org/deploy.git" value={f.repoURL} onChange={set('repoURL')} aria-label="Git repository" />
                <input className="kz-input !text-xs" placeholder="path in the repo (apps/web)" value={f.path} onChange={set('path')} aria-label="Path" />
                <input className="kz-input !text-xs" placeholder={flux ? 'branch (HEAD = default branch)' : 'branch / tag (HEAD)'} value={f.targetRevision} onChange={set('targetRevision')} aria-label="Revision" />
                <input className="kz-input !text-xs" placeholder="namespace to deploy into" value={f.namespace} onChange={set('namespace')} aria-label="Namespace" />
            </div>
            {/* a folder whose files name their namespace (Argo CD keeps it): that namespace is filled in when none is chosen */}
            <PathFinder clusterId={clusterId} f={f} onPick={(p) => setF(x => ({ ...x, path: p.path, namespace: x.namespace || (!flux && p.namespace) || x.namespace }))} />
            <div className="flex flex-wrap items-center gap-3">
                {!flux && <label className="flex items-center gap-1.5 text-xs text-slate-300"><input type="checkbox" checked={f.autoSync} onChange={set('autoSync')} /> Sync by itself when Git changes</label>}
                <span className="flex-1" />
                <button onClick={() => setOpen(false)} className="kz-btn-ghost !py-1.5 !text-xs">Cancel</button>
                <button onClick={() => create()} disabled={busy || !f.name || !f.repoURL || !f.namespace} className="kz-btn-primary !py-1.5 !text-xs">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Create</button>
            </div>
        </div>
    )
}

function SyncButtons({ app, busy, onAct }) {
    const [confirm, setConfirm] = useState(false)
    useEffect(() => { if (!confirm) return; const t = setTimeout(() => setConfirm(false), 5000); return () => clearTimeout(t) }, [confirm])
    const working = busy === app.id
    const remove = app.canDelete && <button onClick={() => onAct(app, 'remove')} disabled={working} className="kz-btn-ghost !py-1 !px-2 !text-[11px] text-red-300" title={`Created by KubeEZ — remove it from ${TOOL_NAME[app.tool]}`}>Remove</button>
    if (!app.canSync) return remove || null
    return (
        <div className="flex items-center gap-1.5">
            {remove}
            {app.tool === 'argocd' && (
                <button onClick={() => onAct(app, 'refresh')} disabled={working} className="kz-btn-ghost !py-1 !px-2 !text-[11px]" title="Compare with Git again (changes nothing)">
                    <RefreshCw className="w-3 h-3" /> Refresh
                </button>
            )}
            <button
                onClick={() => confirm ? (setConfirm(false), onAct(app, 'sync')) : setConfirm(true)}
                disabled={working || app.suspended || (app.tool === 'argocd' && app.running)}
                title={app.suspended ? 'Suspended in Flux — resume it first' : app.running ? 'A sync is already running' : app.tool === 'argocd' ? 'Sync from Git now (no prune)' : 'Ask Flux to reconcile now'}
                className={`${confirm ? 'kz-btn-primary' : 'kz-btn-ghost'} !py-1 !px-2 !text-[11px]`}
            >
                {working ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />} {confirm ? 'Confirm sync' : 'Sync now'}
            </button>
        </div>
    )
}

function AppRow({ app, busy, onAct, clusterId, canAi }) {
    const [open, setOpen] = useState(false)
    const HIcon = HEALTH_ICON[app.health] || CircleDashed
    const src = app.source || {}
    const explain = canAi && hasProblem(app)
    const detail = app.drift?.length || app.operation || app.message || explain
    return (
        <li id={domId('gitops', app.id)} className="scroll-mt-24 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
            <div className="flex flex-wrap items-center gap-3">
                <button onClick={() => setOpen(o => !o)} disabled={!detail} className="text-slate-500 disabled:opacity-30" aria-label={open ? 'Hide details' : 'Show details'}>
                    {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                </button>
                <div className="flex-1 min-w-[220px]">
                    <p className="text-sm font-semibold text-white break-all">
                        {app.name}
                        <span className="ml-2 text-[10px] font-medium text-slate-500">{TOOL_NAME[app.tool]} · {app.kind} · {app.namespace}</span>
                    </p>
                    <p className="text-[11px] text-slate-400 font-mono break-all">
                        {src.repo || '—'}{src.path ? ` · ${src.path}` : ''}{src.chart ? ` · chart ${src.chart}` : ''}{src.revision ? ` @ ${src.revision}` : ''}{src.count > 1 ? ` (+${src.count - 1} more sources)` : ''}
                    </p>
                    <p className="text-[11px] text-slate-500">
                        → {app.destination?.external ? <span className="text-amber-200">{app.destination.server}</span> : 'this cluster'}{app.targetNamespaces?.length ? ` · ${app.targetNamespaces.join(', ')}` : ''}
                        {app.revision && <> · at <span className="font-mono text-slate-400">{app.revision}</span></>}
                        {app.lastSyncAt && <> · {ago(app.lastSyncAt)}</>}
                        {app.automated && app.tool === 'argocd' && <> · auto-sync</>}
                    </p>
                </div>
                <span className={`rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${SYNC_TONE[app.sync] || SYNC_TONE.Unknown}`}>{app.sync === 'OutOfSync' ? 'Out of sync' : app.sync}</span>
                <span className={`flex items-center gap-1 text-[11px] font-semibold ${HEALTH_TONE[app.health] || 'text-slate-400'}`}>
                    <HIcon className={`w-3.5 h-3.5 ${app.health === 'Progressing' ? 'animate-spin' : ''}`} />{app.health}
                </span>
                <SyncButtons app={app} busy={busy} onAct={onAct} />
            </div>
            {app.message && !open && <p className="mt-2 ml-7 text-[11px] text-red-300/90 break-words line-clamp-2">{app.message}</p>}
            {open && (
                <div className="mt-3 ml-7 space-y-2">
                    {app.message && <p className="text-[11px] text-red-300/90 break-words whitespace-pre-wrap">{app.message}</p>}
                    {app.operation && (
                        <p className="text-[11px] text-slate-400">
                            Last operation: <span className="text-slate-200">{app.operation.phase}</span>
                            {app.operation.by && <> by {app.operation.by}</>}
                            {app.operation.finishedAt && <> · {new Date(app.operation.finishedAt).toLocaleString()}</>}
                            {app.operation.message && <> · {app.operation.message}</>}
                        </p>
                    )}
                    {app.drift?.length > 0 && (
                        <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Drift — {app.driftCount} resource{app.driftCount === 1 ? '' : 's'} differ from Git or are unhealthy{app.driftCount > app.drift.length ? ` (first ${app.drift.length})` : ''}</p>
                            <ul className="space-y-1">
                                {app.drift.map((r, i) => (
                                    <li key={i} className="text-[11px] font-mono text-slate-300 break-all">
                                        {r.kind} {r.namespace ? `${r.namespace}/` : ''}{r.name}
                                        {r.sync && r.sync !== 'Synced' && <span className="text-amber-200"> · {r.sync}</span>}
                                        {r.health && r.health !== 'Healthy' && <span className="text-red-300"> · {r.health}</span>}
                                        {r.message && <span className="text-slate-500"> · {r.message}</span>}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {explain && (
                        <AiExplain url={`/api/ai/explain/gitops/${clusterId}`} body={{ kind: app.kind, namespace: app.namespace, name: app.name }} clusterId={clusterId}
                            label="Explain with AI" hint="KubeEZ AI reads Argo CD / Flux status, events and what changed, and says why — and what to change in Git. Secrets are masked first." />
                    )}
                </div>
            )}
        </li>
    )
}

export default function GitOpsTab({ clusterId, canInstall, onOpenAddons }) {
    const { toast } = useToast()
    const { user } = useAuth()
    const canAi = can(user?.role, 'ai:use', clusterId)
    const [data, setData] = useState(null)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState(null)
    const [filter, setFilter] = useState('all')
    const [q, setQ] = useState('')
    const [busy, setBusy] = useState(null)
    const [picked, setPicked] = useState(null)

    const load = useCallback(async (fresh = false) => {
        setLoading(true); setError(null)
        try {
            const res = await apiFetch(`/api/clusters/${clusterId}/gitops${fresh ? '?fresh=1' : ''}`)
            const d = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(d.error || 'Could not read the GitOps apps')
            setData(d)
        } catch (e) { setError(e.message) } finally { setLoading(false) }
    }, [clusterId])
    useEffect(() => { load() }, [load])

    const isAdmin = ['admin', 'superadmin'].includes(user?.role)
    const featureOn = useFeatures()
    const act = async (app, action, overrideFreeze) => {
        if (action === 'remove') return removeApp(app)
        setBusy(app.id)
        try {
            const res = await apiFetch(`/api/clusters/${clusterId}/gitops/sync`, { method: 'POST', body: JSON.stringify({ kind: app.kind, namespace: app.namespace, name: app.name, action, ...(overrideFreeze ? { overrideFreeze } : {}) }) })
            const d = await res.json().catch(() => ({}))
            // a change freeze: an admin may push it through with a reason
            if (res.status === 423 && isAdmin && !overrideFreeze) { const why = window.prompt(`${d.error}\n\nOverride as admin — why?`); setBusy(null); return why ? act(app, action, why) : undefined }
            if (!res.ok) throw new Error(d.error || 'The sync was refused')
            toast({ title: action === 'refresh' ? 'Refresh requested' : 'Sync started', message: d.message, type: 'success' })
            setTimeout(() => load(true), 3000)
        } catch (e) {
            toast({ title: 'Sync failed', message: e.message, type: 'error' })
        } finally { setBusy(null) }
    }
    const removeApp = async (app) => {
        // default: the app AND everything it deployed are deleted from the cluster; declining offers to keep the workloads
        let keep = false
        if (!window.confirm(`Remove ${app.name} and everything it deployed from the cluster?\n\n${TOOL_NAME[app.tool]} deletes its Deployments, Services and other resources first. The namespace stays.`)) {
            if (!window.confirm(`Remove only the ${TOOL_NAME[app.tool]} app ${app.name} and keep what it deployed running?`)) return
            keep = true
        }
        setBusy(app.id)
        try {
            const qs = new URLSearchParams({ ...(app.kind === 'Kustomization' ? { kind: 'Kustomization' } : {}), ...(keep ? { keep: '1' } : {}) }).toString()
            const res = await apiFetch(`/api/clusters/${clusterId}/gitops/apps/${app.namespace}/${app.name}${qs ? `?${qs}` : ''}`, { method: 'DELETE' })
            const d = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(d.error || 'Not removed')
            toast({ title: 'Removed', message: d.message, type: 'success' }); load(true)
        } catch (e) { toast({ title: 'Not removed', message: e.message, type: 'error' }) } finally { setBusy(null) }
    }

    const apps = data?.apps || []
    const match = FILTERS.find(f => f[0] === filter)?.[2] || (() => true)
    const needle = q.trim().toLowerCase()
    const shown = apps.filter(match).filter(a => !needle || [a.name, a.namespace, a.source?.repo, a.source?.path, a.source?.chart, ...(a.targetNamespaces || [])].some(v => v && String(v).toLowerCase().includes(needle)))
    const s = data?.summary
    const noTools = data && data.tools?.argocd?.state === 'missing' && data.tools?.flux?.state === 'missing'

    return (
        <div className="space-y-5">
            <div className="kz-bay rounded-2xl p-4 sm:p-5 space-y-4">
                <BayHeader icon={GitBranch} title="GitOps" subtitle="Argo CD and Flux apps on this cluster — are they in sync with Git and healthy, from which repo and revision, and what drifted."
                    status={s?.total ? (Math.max(s.failed, s.degraded) ? 'bad' : s.outOfSync ? 'warn' : 'ok') : null}
                    statusLabel={s?.total ? (Math.max(s.failed, s.degraded) ? `${Math.max(s.failed, s.degraded)} failing` : s.outOfSync ? `${s.outOfSync} out of sync` : 'All in sync') : null}>
                    {data?.at && <span className="text-[11px] text-slate-500">read {ago(data.at)}</span>}
                    <button onClick={() => load(true)} disabled={loading} className="kz-btn-ghost !py-1.5 !text-xs" aria-label="Read again"><RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
                </BayHeader>

                {s && s.total > 0 && (
                    <BayStats items={[
                        { label: 'Apps in sync', value: s.synced, total: s.total, pct: 100 * s.synced / s.total, tone: s.synced === s.total ? 'ok' : 'warn' },
                        { label: 'Out of sync', value: s.outOfSync, tone: s.outOfSync ? 'warn' : undefined },
                        { label: 'Failed / degraded', value: Math.max(s.failed, s.degraded), tone: Math.max(s.failed, s.degraded) ? 'bad' : undefined },
                        { label: 'Progressing', value: s.progressing }
                    ]} />
                )}
                {apps.length > 0 && (
                    <SlotBoard placeholder="Find an app, repo or namespace" picked={picked} onPick={(i) => { setPicked(i.id); setFilter('all'); setQ(''); setTimeout(() => scrollToItem(domId('gitops', i.id)), 50) }}
                        extraFilters={[['argocd', 'Argo CD', i => i.tool === 'argocd'], ['flux', 'Flux', i => i.tool === 'flux']]}
                        items={apps.map(a => ({
                            id: a.id, tool: a.tool, title: a.name, sub: `${a.namespace} · ${TOOL_NAME[a.tool] || a.tool}`,
                            search: [a.source?.repo, a.source?.path, a.source?.chart, ...(a.targetNamespaces || [])].filter(Boolean).join(' '),
                            state: a.suspended ? 'off' : hasProblem(a) ? (a.sync === 'Failed' || ['Degraded', 'Missing'].includes(a.health) ? 'bad' : 'warn') : (a.health === 'Progressing' || a.running) ? 'busy' : a.sync === 'Synced' ? 'ok' : 'unknown',
                            stateLabel: a.suspended ? 'Suspended' : a.sync,
                            chips: [a.health && { label: a.health, tone: a.health === 'Healthy' ? 'green' : ['Degraded', 'Missing'].includes(a.health) ? 'red' : 'plain' }, a.drift?.length && { label: `drift ${a.drift.length}`, tone: 'amber' }]
                        }))} />
                )}

                {data && (
                    <div className="space-y-1">
                        <ToolStatus tool="argocd" status={data.tools?.argocd} canInstall={canInstall} onInstall={onOpenAddons} />
                        <ToolStatus tool="flux" status={data.tools?.flux} canInstall={canInstall} onInstall={onOpenAddons} />
                    </div>
                )}
                {data?.canCreate && featureOn('gitopsCreate') && <NewApp clusterId={clusterId} isAdmin={isAdmin} tools={data.createTools?.length ? data.createTools : ['argocd']} onCreated={() => load(true)} />}
                {data?.readOnlyReason && <p className="flex items-center gap-1.5 text-[11px] text-slate-400"><Lock className="w-3.5 h-3.5" />{data.readOnlyReason}</p>}
                {data?.hidden > 0 && <p className="text-[11px] text-slate-500">{data.hidden} app{data.hidden === 1 ? '' : 's'} not shown — they deploy outside your namespaces, cluster-wide or to another cluster.</p>}
                {error && <p className="flex items-center gap-1.5 text-xs text-red-300"><AlertTriangle className="w-3.5 h-3.5" />{error}</p>}
                {loading && !data && <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-blue-400" /></div>}

                {noTools && (
                    <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4 text-sm text-slate-300">
                        Neither Argo CD nor Flux runs on this cluster yet. Install one to deploy your apps from Git.
                        {canInstall && <button onClick={onOpenAddons} className="ml-2 inline-flex items-center gap-1 text-blue-300 hover:underline">Open Add-ons <ExternalLink className="w-3 h-3" /></button>}
                    </div>
                )}

                {apps.length > 0 && (
                    <>
                        <p className="pt-2 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500 border-t border-white/[0.06]">Apps — source, revision, drift and Sync now</p>
                        <div className="flex flex-wrap items-center gap-2">
                            {FILTERS.map(([k, l, f]) => (
                                <button key={k} onClick={() => setFilter(k)} className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${filter === k ? 'bg-blue-500/20 text-white' : 'text-slate-400 hover:bg-white/5'}`}>{l} {apps.filter(f).length}</button>
                            ))}
                            <div className="relative ml-auto">
                                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
                                <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search apps, repos, namespaces" className="kz-input !py-1.5 !pl-8 !text-xs !w-56 max-w-full" aria-label="Search apps" />
                            </div>
                        </div>
                        {shown.length ? (
                            <ul className="space-y-2">{shown.map(a => <AppRow key={a.id} app={a} busy={busy} onAct={act} clusterId={clusterId} canAi={canAi} />)}</ul>
                        ) : <p className="text-sm text-slate-500 py-2">No apps match.</p>}
                    </>
                )}
                {data && !noTools && !apps.length && !error && <p className="text-sm text-slate-500 py-2">No GitOps apps{data.hidden ? ' you can see' : ''} on this cluster yet.</p>}
            </div>
        </div>
    )
}
