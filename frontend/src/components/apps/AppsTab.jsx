import { useState, useEffect, useCallback, useRef } from 'react'
import { BayHeader, BayStats, SlotBoard, scrollToItem, domId } from '../ui/Bay'
import { Boxes, RefreshCw, Loader2, AlertTriangle, Plus, ChevronDown, ChevronRight, Undo2, Trash2, ArrowUpCircle, Eye, Lock, Snowflake, Search, X, CheckCircle2, XCircle, Gauge, Sparkles, GitCompare } from 'lucide-react'
import { apiFetch, useAuth } from '../../context/AuthContext'
import { useToast } from '../ToastProvider'
import Dialog, { useAsk } from '../ui/Dialog'
import LoadError from '../ui/LoadError'
import OpsPanel from './OpsPanel'
import { useFeatures, featureUsable, featureOn as isOn, featureIncluded, featuresKnown, featureLabel } from '../../config/features'
import ProLock from '../ui/ProLock'
import ProgressivePanel from './ProgressivePanel'
import MetricsPanel from './MetricsPanel'
import CostPanel from './CostPanel'

// Helm apps of one cluster: releases with their environment, history with
// roll back, values (secrets masked), and install / upgrade with a preview of
// what changes. The server checks every permission, protected environments
// (second person), change freezes and namespace limits.
const STATUS = { deployed: 'text-emerald-300', failed: 'text-red-300', 'pending-install': 'text-blue-300', 'pending-upgrade': 'text-blue-300', 'pending-rollback': 'text-blue-300', superseded: 'text-slate-500', uninstalling: 'text-amber-200' }
const json = async (res) => { const d = await res.json().catch(() => ({})); if (!res.ok) throw Object.assign(new Error(d.error || `Request failed (${res.status})`), { status: res.status, data: d }); return d }
const yamlOf = (v) => {
    // a small YAML writer for showing values (the server accepts YAML or JSON)
    const esc = (s) => /^[\w./@:-]+$/.test(s) && !/^(true|false|null|yes|no|\d.*)$/i.test(s) ? s : JSON.stringify(s)
    const w = (x, ind) => {
        if (Array.isArray(x)) return x.length ? x.map(i => `\n${ind}- ${w(i, ind + '  ').replace(/^\n\s*/, '')}`).join('') : ' []'
        if (x && typeof x === 'object') return Object.keys(x).length ? Object.entries(x).map(([k, i]) => `\n${ind}${esc(k)}:${(i && typeof i === 'object') ? w(i, ind + '  ') : ` ${typeof i === 'string' ? esc(i) : JSON.stringify(i)}`}`).join('') : ' {}'
        return ` ${typeof x === 'string' ? esc(x) : JSON.stringify(x)}`
    }
    return v && Object.keys(v).length ? w(v, '').trim() + '\n' : ''
}

function useJob(clusterId, onDone) {
    const [job, setJob] = useState(null)
    const timer = useRef(null)
    const done = useRef(onDone)
    done.current = onDone
    useEffect(() => () => clearTimeout(timer.current), [])
    const follow = useCallback((j) => {
        clearTimeout(timer.current)
        setJob(j)
        const poll = async () => {
            try {
                const d = await json(await apiFetch(`/api/clusters/${clusterId}/apps/jobs/${j.id}`))
                setJob(d)
                if (d.status === 'running') timer.current = setTimeout(poll, 2500); else done.current?.(d)
            } catch (e) {
                // gone (the server restarted): Helm may still have finished — the list shows how it ended
                if (e.status === 404 || e.status === 403) { setJob({ ...j, status: 'lost' }); done.current?.(j) } else timer.current = setTimeout(poll, 5000)
            }
        }
        timer.current = setTimeout(poll, 1500)
    }, [clusterId])
    return [job, follow, () => setJob(null)]
}

// what the pods said when a deploy did not get ready (read before it was undone)
function Diagnosis({ d }) {
    if (!d || !(d.pods?.length || d.logs?.length || d.events?.length)) return null
    return (
        <details className="mt-2 text-[11px] text-slate-300" open>
            <summary className="cursor-pointer text-slate-400">What the pods said</summary>
            <div className="mt-1.5 space-y-2">
                {d.pods?.length > 0 && <ul className="space-y-0.5">{d.pods.map(p => (
                    <li key={p.name} className="font-mono break-all"><span className="text-slate-200">{p.name}</span> {p.phase}{p.containers.map(c => ` · ${c.name}: ${c.ready ? 'ready' : c.waiting || c.terminated || (c.lastTerminated ? `restarted (${c.lastTerminated})` : 'not ready')}`).join('')}{p.scheduling ? ` · ${p.scheduling}` : ''}{p.message ? ` · ${p.message}` : ''}</li>
                ))}</ul>}
                {d.logs?.map(l => (
                    <div key={l.pod}><p className="text-slate-400">Last log lines of {l.pod}</p>
                        <pre className="mt-0.5 max-h-40 overflow-auto rounded-lg bg-black/30 p-2 font-mono leading-snug whitespace-pre-wrap">{l.lines.join('\n') || '(empty)'}</pre></div>
                ))}
                {d.events?.length > 0 && <div><p className="text-slate-400">Warning events</p><ul className="space-y-0.5">{d.events.map((e, i) => <li key={i}><span className="font-mono text-slate-200">{e.object}</span> {e.reason}: {e.message}</li>)}</ul></div>}
            </div>
        </details>
    )
}

function JobBar({ job, onClose }) {
    if (!job) return null
    const run = job.status === 'running', ok = job.status === 'done', lost = job.status === 'lost'
    return (
        <div className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${run ? 'border-blue-400/25 text-blue-100' : ok ? 'border-emerald-400/25 text-emerald-100' : lost ? 'border-amber-400/25 text-amber-100' : 'border-red-400/25 text-red-200'}`} role="status">
            {run ? <Loader2 className="w-4 h-4 animate-spin shrink-0" /> : ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : lost ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <XCircle className="w-4 h-4 shrink-0" />}
            <div className="flex-1 min-w-0 break-words">{job.action} {job.namespace}/{job.release} — {run ? 'running (Helm waits until the pods are ready)…' : ok ? (job.output?.split('\n')[0] || 'done') : lost ? 'KubeEZ restarted and no longer follows it. The list below shows how the release is now.' : job.error}
                {(job.warnings || []).map((w, i) => <span key={i} className="block text-amber-200">⚠ {w}</span>)}
                {ok && job.output?.includes('\n') && <details className="mt-1.5 text-[11px] text-slate-300"><summary className="cursor-pointer text-slate-400">Notes from the chart</summary><pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-black/30 p-2 font-mono whitespace-pre-wrap">{job.output.split('\n').slice(1).join('\n').trim()}</pre></details>}
                {!run && !ok && !lost && <Diagnosis d={job.diagnosis} />}
            </div>
            {!run && <button onClick={onClose} aria-label="Close"><X className="w-3.5 h-3.5" /></button>}
        </div>
    )
}

// ── install / upgrade ──
const RISK = { low: 'border-emerald-400/25 text-emerald-100', medium: 'border-amber-400/30 text-amber-100', high: 'border-red-400/30 text-red-200' }
function DeployDialog({ clusterId, start, environments, isAdmin, freeze, onClose, onStarted }) {
    const { toast } = useToast()
    const featureOn = useFeatures()
    const upgrade = !!start?.release
    const [repos, setRepos] = useState(null)        // null: loading
    const [repoErr, setRepoErr] = useState(null)
    const [noRepo, setNoRepo] = useState(false)     // none of them has this release's chart
    // an upgrade starts from the values the release has now: 'loading' | 'ready' | 'hidden' (this role may not see them) | { error }
    const [current, setCurrent] = useState(upgrade ? 'loading' : 'ready')
    const [dirty, setDirty] = useState(false)
    const asked = useRef(0)                         // an answer for a form that changed since is dropped
    const [repoId, setRepoId] = useState(start?.repoId || '')
    const [charts, setCharts] = useState(null)
    const [q, setQ] = useState('')
    const [form, setForm] = useState({ release: start?.release || '', namespace: start?.namespace || '', chart: start?.chart || '', version: '', values: '', timeout: 10 })
    const [preview, setPreview] = useState(null)
    const [busy, setBusy] = useState(false)
    const [override, setOverride] = useState('')
    const [overrideCve, setOverrideCve] = useState('')
    const [overrideSign, setOverrideSign] = useState('')
    const [assessment, setAssessment] = useState(null)
    const change = (patch) => { asked.current++; setDirty(true); setForm(f => ({ ...f, ...patch })); setPreview(null); setAssessment(null) }
    const set = (k) => (e) => change({ [k]: e.target.value })

    const loadValues = useCallback(async () => {
        if (!upgrade) return
        setCurrent('loading')
        try {
            const d = await json(await apiFetch(`/api/clusters/${clusterId}/apps/${start.namespace}/${start.release}`))
            if (!d.values) return setCurrent('hidden')
            setForm(f => ({ ...f, values: yamlOf(d.values) })); setCurrent('ready')
        } catch (e) { setCurrent({ error: e.message }) }
    }, [clusterId, upgrade, start?.namespace, start?.release])
    useEffect(() => { loadValues() }, [loadValues])

    const loadRepos = useCallback(async () => {
        setRepoErr(null)
        try {
            const d = await json(await apiFetch('/api/delivery/repos'))
            // an upgrade: the repository that has the release's chart (never just the first one)
            let found = upgrade ? null : d.repos[0]?.id
            if (upgrade) {
                const has = await Promise.all(d.repos.map(r => apiFetch(`/api/delivery/repos/${r.id}/charts?q=${encodeURIComponent(start.chart)}`).then(json).catch(() => null)))
                const at = has.findIndex(c => c?.charts?.some(x => x.name === start.chart))
                const oci = has.flatMap((c, i) => c?.oci ? [i] : [])
                found = d.repos[at >= 0 ? at : oci.length === 1 ? oci[0] : -1]?.id
                setNoRepo(!found && d.repos.length > 0)
            }
            setRepos(d.repos); setRepoId(found || '')
        } catch (e) { setRepoErr(e.message) }
    }, [upgrade, start?.chart])
    useEffect(() => { loadRepos() }, [loadRepos])
    useEffect(() => {
        if (!repoId) return
        setCharts(null)
        const t = setTimeout(() => apiFetch(`/api/delivery/repos/${repoId}/charts?q=${encodeURIComponent(q)}`).then(json).then(setCharts).catch(e => setCharts({ error: e.message, charts: [] })), 300)
        return () => clearTimeout(t)
    }, [repoId, q])
    const chart = charts?.charts?.find(c => c.name === form.chart)
    const env = environments.find(e => e.namespace === form.namespace)
    // values nobody could see are left out: the release keeps the ones it has
    const body = () => ({ ...form, ...(current === 'hidden' && !form.values.trim() ? { values: undefined } : {}), repoId, version: form.version || undefined, ...(override ? { overrideFreeze: override } : {}), ...(overrideCve ? { overrideCve } : {}), ...(overrideSign ? { overrideSign } : {}) })
    // KubeEZ's risk score of this deploy (from the dry run) and the AI's view of it
    const dryRun = async (path, done, failed) => {
        const n = ++asked.current
        setBusy(true)
        try { const d = await json(await apiFetch(`/api/clusters/${clusterId}/apps/${path}`, { method: 'POST', body: JSON.stringify(body()) })); if (n === asked.current) done(d) }
        catch (e) { if (n === asked.current) failed({ error: e.message }) } finally { setBusy(false) }
    }
    const doAssess = () => { setAssessment({ loading: true }); return dryRun('risk', d => { setAssessment(d); setPreview(d.preview) }, setAssessment) }
    const doPreview = () => { setPreview(null); return dryRun('preview', setPreview, setPreview) }
    const doDeploy = async () => {
        setBusy(true)
        try { onStarted(await json(await apiFetch(`/api/clusters/${clusterId}/apps`, { method: 'POST', body: JSON.stringify(body()) }))); onClose() }
        catch (e) { toast({ title: 'Not deployed', message: e.message, type: 'error' }) } finally { setBusy(false) }
    }

    const known = current === 'ready' || current === 'hidden'
    const incomplete = busy || !known || !repoId || !form.chart || !form.release || !form.namespace
    return (
        <Dialog title={upgrade ? `Upgrade ${start.namespace}/${start.release}` : 'Install an app'} subtitle={upgrade ? `Runs now: ${start.chart}${start.version ? ` ${start.version}` : ''}` : null} icon={Boxes} width="max-w-3xl" onClose={onClose} keepOpen={() => dirty}
            footer={<>
                {featureOn('deployRisk') && <button onClick={doAssess} disabled={incomplete} className="kz-btn-ghost !py-2 !text-xs" title="KubeEZ's risk score from the dry run, the history and open problems — explained by the AI"><Gauge className="w-3.5 h-3.5" /> Assess risk</button>}
                <button onClick={doPreview} disabled={incomplete} className="kz-btn-ghost !py-2 !text-xs">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />} Preview changes</button>
                <button onClick={doDeploy} disabled={incomplete || (freeze && !override)} className="kz-btn-primary !py-2 !text-xs"><ArrowUpCircle className="w-3.5 h-3.5" /> {upgrade ? 'Upgrade' : 'Install'}</button>
            </>}>
                {repoErr && <LoadError what="Could not load the chart repositories" error={repoErr} onRetry={loadRepos} />}
                {!repos && !repoErr && <p className="flex items-center gap-1.5 text-xs text-slate-400"><Loader2 className="w-3.5 h-3.5 animate-spin" />Loading the chart repositories…</p>}
                {repos && !repos.length && <p className="text-sm text-amber-200">No chart repositories yet — an admin adds them in Delivery settings.</p>}
                {noRepo && !repoId && <p className="flex gap-2 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] p-3 text-xs text-amber-100"><AlertTriangle className="w-4 h-4 shrink-0" />None of your repositories lists the chart {start.chart}. Pick the one it came from — a chart with the same name from elsewhere can be a different app.</p>}
                <div className="grid sm:grid-cols-2 gap-3">
                    <label className="text-xs text-slate-400 space-y-1">Repository
                        <select className="kz-input" value={repoId} onChange={e => { setRepoId(e.target.value); change({ version: '', ...(upgrade ? {} : { chart: '' }) }) }}>{!repoId && <option value="">Pick a repository</option>}{(repos || []).map(r => <option key={r.id} value={r.id}>{r.name} — {r.url}</option>)}</select>
                    </label>
                    <label className="text-xs text-slate-400 space-y-1">Chart
                        {charts?.oci || !charts || charts.error ? (<>
                            <input className="kz-input" value={form.chart} onChange={set('chart')} placeholder={charts?.oci || charts?.error ? 'chart name in the repository' : repoId ? 'loading…' : 'pick a repository first'} />
                            {charts?.error && <span className="block text-red-300 break-words">The charts could not be listed: {charts.error}. You can type the name.</span>}
                        </>) : (
                            <div className="space-y-1">
                                <div className="relative"><Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" /><input className="kz-input !pl-8" value={q} onChange={e => setQ(e.target.value)} placeholder="Search charts" aria-label="Search charts" /></div>
                                <select className="kz-input" value={form.chart} onChange={e => change({ chart: e.target.value, version: '' })} aria-label="Chart name">
                                    <option value="">{`Pick a chart (${charts.charts.length}${charts.total > charts.charts.length ? ` of ${charts.total} — search to narrow` : ''})`}</option>
                                    {form.chart && !chart && <option value={form.chart}>{form.chart}</option>}
                                    {charts.charts.map(c => <option key={c.name} value={c.name}>{c.name}{c.description ? ` — ${c.description.slice(0, 60)}` : ''}</option>)}
                                </select>
                            </div>
                        )}
                    </label>
                    <label className="text-xs text-slate-400 space-y-1">Version
                        {chart ? (
                            <select className="kz-input" value={form.version} onChange={set('version')}><option value="">Newest ({chart.versions[0]?.version})</option>{chart.versions.map(v => <option key={v.version} value={v.version}>{v.version}{v.appVersion ? ` (app ${v.appVersion})` : ''}{upgrade && v.version === start.version ? ' — runs now' : ''}</option>)}</select>
                        ) : <input className="kz-input" value={form.version} onChange={set('version')} placeholder="newest" />}
                    </label>
                    <label className="text-xs text-slate-400 space-y-1">Release name
                        <input className="kz-input" value={form.release} onChange={set('release')} disabled={!!start?.release} placeholder="web" />
                    </label>
                    <label className="text-xs text-slate-400 space-y-1 sm:col-span-2">Namespace{env && <span className={`ml-2 ${env.protected ? 'text-amber-200' : 'text-slate-500'}`}>environment {env.name}{env.protected ? ' — protected: a second person approves the deploy' : ''}</span>}
                        <div className="flex gap-2">
                            <input className="kz-input" value={form.namespace} onChange={set('namespace')} disabled={!!start?.release} placeholder="shop" />
                            {!start?.release && environments.length > 0 && <select className="kz-input !w-auto" value="" onChange={e => change({ namespace: e.target.value })} aria-label="Environment"><option value="">Environment…</option>{environments.map(e => <option key={e.id} value={e.namespace}>{e.name} ({e.namespace})</option>)}</select>}
                        </div>
                    </label>
                </div>
                {current === 'loading' ? <p className="flex items-center gap-1.5 text-xs text-slate-400"><Loader2 className="w-3.5 h-3.5 animate-spin" />Reading the values this release has now…</p>
                    : current.error ? <LoadError what="The current values could not be read, so the upgrade is stopped — without them every setting would go back to the chart's defaults" error={current.error} onRetry={loadValues} />
                        : (
                            <label className="block text-xs text-slate-400 space-y-1">Values (YAML) <span className="text-slate-500">{current === 'hidden' ? '— your role may not see them; left empty, the release keeps its own' : '— secrets show as ••••••; leave them so to keep the current value'}</span>
                                <textarea className="kz-input font-mono !text-xs min-h-[200px]" value={form.values} onChange={set('values')} spellCheck={false} placeholder="replicaCount: 2" />
                                {upgrade && current === 'ready' && dirty && !form.values.trim() && <span className="block text-amber-200">Empty: every setting goes back to the chart's defaults.</span>}
                            </label>
                        )}
                <label className="flex flex-wrap items-center gap-2 text-xs text-slate-400">Wait up to
                    <input type="number" min={1} max={30} className="kz-input !w-20 !py-1" value={form.timeout} onChange={e => { setDirty(true); setForm(f => ({ ...f, timeout: e.target.value === '' ? '' : Number(e.target.value) })) }} aria-label="Minutes to wait for the pods" />
                    minutes for the pods to get ready <span className="text-slate-500">— if they do not, KubeEZ shows what the pods said and puts the previous revision back (a new install is removed)</span>
                </label>
                {freeze && (
                    <div className="rounded-xl border border-sky-400/25 bg-sky-500/[0.05] p-3 text-xs text-sky-100 space-y-2">
                        <p className="flex items-center gap-1.5"><Snowflake className="w-3.5 h-3.5" />Change freeze until {new Date(freeze.until).toLocaleString()}: {freeze.reason}</p>
                        {isAdmin ? <input className="kz-input !text-xs" value={override} onChange={e => setOverride(e.target.value)} placeholder="Override as admin — why? (recorded in the audit trail)" /> : <p className="text-sky-200/80">Deploys are paused — ask an admin.</p>}
                    </div>
                )}
                {preview && (preview.error ? <p className="text-xs text-red-300 break-words">{preview.error}</p> : (
                    <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 space-y-2">
                        <p className="text-xs text-slate-300">{preview.install ? 'Installs' : 'Upgrades to'} <span className="font-mono">{preview.chart}</span>{preview.appVersion ? ` (app ${preview.appVersion})` : ''} — {preview.changes.length} resource{preview.changes.length === 1 ? '' : 's'} change, {preview.unchanged} unchanged. The API server checked it (dry run).</p>
                        {preview.changes.map((c, i) => (
                            <details key={i} className="text-[11px]" open={preview.changes.length <= 3}>
                                <summary className="cursor-pointer"><span className={c.action === 'add' ? 'text-emerald-300' : c.action === 'remove' ? 'text-red-300' : 'text-amber-200'}>{c.action}</span> <span className="font-mono text-slate-200">{c.kind} {c.namespace ? `${c.namespace}/` : ''}{c.name}</span></summary>
                                {c.diff ? <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-black/30 p-2 font-mono leading-snug">{c.diff.map((l, k) => <div key={k} className={l[0] === '+' ? 'text-emerald-300' : l[0] === '-' ? 'text-red-300' : 'text-slate-500'}>{l}</div>)}</pre> : c.action !== 'remove' && <p className="text-slate-500">Too large to show.</p>}
                            </details>
                        ))}
                        {preview.cveHint && (
                            <div className="rounded-lg border border-amber-400/25 bg-amber-500/[0.06] p-2.5 text-[11px] space-y-1 text-amber-100">
                                <p className="font-semibold">{preview.cveHint.failing.length} image{preview.cveHint.failing.length === 1 ? '' : 's'} with critical vulnerabilities — with Pro, the CVE gate would stop this deploy</p>
                                {preview.cveHint.failing.map(f => <p key={f.image} className="font-mono break-all">{f.image}: {f.critical} critical{f.cves.length ? ` (${f.cves.join(', ')})` : ''}</p>)}
                                <p className="text-slate-400">You can still deploy. <a href="/pricing" className="text-blue-300 hover:underline">See Pro</a></p>
                            </div>
                        )}
                        {preview.cve && (
                            <div className={`rounded-lg border p-2.5 text-[11px] space-y-1 ${preview.cve.blocked ? 'border-red-400/30 text-red-200' : preview.cve.failing.length ? 'border-amber-400/30 text-amber-100' : 'border-emerald-400/25 text-emerald-100'}`}>
                                <p className="font-semibold">CVE policy of this environment: {preview.cve.mode} on {preview.cve.severity.toLowerCase()}{preview.cve.blocked ? ' — this deploy will be blocked' : preview.cve.failing.length ? ' — vulnerable images, deploy allowed' : ' — passed'}</p>
                                {preview.cve.failing.map(f => <p key={f.image} className="font-mono break-all">{f.image}: {f.critical} critical, {f.high} high{f.cves.length ? ` (${f.cves.join(', ')})` : ''}</p>)}
                                {preview.cve.unscanned.length > 0 && <p className="text-slate-400">Not scanned by Trivy yet: {preview.cve.unscanned.join(', ')}</p>}
                                {preview.cve.blocked && isAdmin && <input className="kz-input !text-xs" value={overrideCve} onChange={e => setOverrideCve(e.target.value)} placeholder="Deploy anyway as admin — why? (recorded in the audit trail)" />}
                            </div>
                        )}
                        {preview.signatures && (
                            <div className={`rounded-lg border p-2.5 text-[11px] space-y-1 ${preview.signatures.blocked ? 'border-red-400/30 text-red-200' : preview.signatures.failing.length ? 'border-amber-400/30 text-amber-100' : 'border-emerald-400/25 text-emerald-100'}`}>
                                <p className="font-semibold">Image signature policy of this environment: {preview.signatures.mode}{preview.signatures.blocked ? ' — this deploy will be blocked' : preview.signatures.failing.length ? ' — not every image is signed, deploy allowed' : ' — every image is signed'}</p>
                                {preview.signatures.signed.map(s => <p key={s.image} className="font-mono break-all text-emerald-200">✓ {s.image} — key {s.key}</p>)}
                                {preview.signatures.failing.map(f => <p key={f.image} className="font-mono break-all">✗ {f.image}: {f.status === 'invalid' ? 'signed with a key this workspace does not trust' : f.status === 'error' ? `could not be checked — ${f.message}` : 'not signed'}</p>)}
                                {preview.signatures.blocked && isAdmin && <input className="kz-input !text-xs" value={overrideSign} onChange={e => setOverrideSign(e.target.value)} placeholder="Deploy anyway as admin — why? (recorded in the audit trail)" />}
                            </div>
                        )}
                        {preview.notes && <pre className="text-[11px] text-slate-400 whitespace-pre-wrap max-h-32 overflow-auto">{preview.notes}</pre>}
                    </div>
                ))}
                {assessment && (assessment.loading ? <p className="flex items-center gap-1.5 text-xs text-slate-400"><Loader2 className="w-3.5 h-3.5 animate-spin" />Assessing the risk (dry run, history, open problems, AI)…</p>
                    : assessment.error ? <p className="text-xs text-red-300 break-words">{assessment.error}</p> : (
                        <div className={`rounded-xl border p-3 space-y-2 text-xs ${RISK[assessment.risk.level]}`}>
                            <p className="flex items-center gap-1.5 font-semibold"><Gauge className="w-3.5 h-3.5" />Deploy risk: {assessment.risk.level} ({assessment.risk.score}/100){assessment.ai?.level && assessment.ai.level !== assessment.risk.level ? ` — the AI rates it ${assessment.ai.level}` : ''}</p>
                            {assessment.risk.factors.length ? <ul className="space-y-0.5 text-[11px]">{assessment.risk.factors.map(f => <li key={f.key}><span className="font-mono text-slate-400">+{f.points}</span> {f.label}</li>)}</ul> : <p className="text-[11px]">KubeEZ found no risk factors.</p>}
                            {assessment.ai?.summary && (
                                <div className="rounded-lg border border-white/10 bg-black/20 p-2.5 space-y-1.5 text-[11px] text-slate-200">
                                    <p className="flex items-center gap-1.5 font-semibold text-violet-200"><Sparkles className="w-3.5 h-3.5" />KubeEZ AI <span className="font-normal text-slate-500">({assessment.ai.engine?.provider} {assessment.ai.engine?.model})</span></p>
                                    <p>{assessment.ai.summary}</p>
                                    {assessment.ai.risks.length > 0 && <><p className="font-semibold text-slate-300">What could go wrong</p><ul className="list-disc pl-4">{assessment.ai.risks.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
                                    {assessment.ai.checks.length > 0 && <><p className="font-semibold text-slate-300">Check</p><ul className="list-disc pl-4">{assessment.ai.checks.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
                                    {assessment.ai.rollback && <p><span className="font-semibold text-slate-300">If it goes wrong:</span> {assessment.ai.rollback}</p>}
                                </div>
                            )}
                            {assessment.ai?.unavailable && <p className="text-[11px] text-slate-400">{assessment.ai.unavailable}</p>}
                        </div>
                    ))}
        </Dialog>
    )
}

function ReleaseRow({ clusterId, r, can: canAll, isAdmin, freeze, drift, onJob, onUpgrade }) {
    const { toast } = useToast()
    // a KubeEZ add-on: changed under Add-ons (its settings, logins and updates), never here
    const can = r.addon ? { ...canAll, deploy: false, delete: false } : canAll
    // a Helm operation that was cut off leaves the release "pending-…": Helm refuses the next one
    const stuck = /^pending-/.test(r.status)
    const [open, setOpen] = useState(false)
    const [detail, setDetail] = useState(null)
    const [busy, setBusy] = useState(null)
    const load = async () => { try { setDetail(await json(await apiFetch(`/api/clusters/${clusterId}/apps/${r.namespace}/${r.name}`))) } catch (e) { setDetail({ error: e.message }) } }
    const toggle = () => setOpen(o => !o)
    // read when it is opened, and again after a deploy made a new revision
    useEffect(() => { setDetail(null); if (open) load() }, [open, r.revision, r.status, r.updated])   // eslint-disable-line react-hooks/exhaustive-deps
    const [ask, question] = useAsk()
    const act = async (kind, revision) => {
        const name = `${r.namespace}/${r.name}`
        if (freeze && !isAdmin) return toast({ title: 'Change freeze', message: `${freeze.reason} — until ${new Date(freeze.until).toLocaleString()}`, type: 'error' })
        const q = {
            uninstall: { title: `Uninstall ${name}?`, text: 'Everything Helm installed for it is deleted from the cluster. Volumes the chart keeps (and data in them) may stay.', confirm: 'Uninstall', danger: true },
            restore: { title: `Restore ${name}?`, text: `Back to what Helm deployed in revision ${r.revision}. Changes made by hand are undone.`, confirm: 'Restore' },
            rollback: { title: `Roll ${name} back to revision ${revision}?`, text: `The chart version and values of revision ${revision} are deployed again, as a new revision. Data in databases does not go back.`, confirm: 'Roll back' }
        }[kind]
        const a = await ask({ ...q, ...(freeze ? { text: `${q.text}\n\nChange freeze until ${new Date(freeze.until).toLocaleString()}: ${freeze.reason}`, reason: { label: 'Override the freeze as admin — why?', placeholder: 'Goes into the audit trail' } } : {}) })
        if (!a) return
        const ov = a.reason
        setBusy(kind)
        try {
            const url = kind === 'uninstall' ? `/api/clusters/${clusterId}/apps/${r.namespace}/${r.name}` : `/api/clusters/${clusterId}/apps/${r.namespace}/${r.name}/rollback`
            onJob(await json(await apiFetch(url, { method: kind === 'uninstall' ? 'DELETE' : 'POST', body: JSON.stringify({ ...(revision ? { revision } : {}), ...(ov ? { overrideFreeze: ov } : {}) }) })))
        } catch (e) { toast({ title: kind === 'uninstall' ? 'Not uninstalled' : kind === 'restore' ? 'Not restored' : 'Not rolled back', message: e.message, type: 'error' }) } finally { setBusy(null) }
    }
    return (
        <li id={domId('rel', r.namespace, r.name)} className="scroll-mt-24 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
            {question}
            <div className="flex flex-wrap items-center gap-3">
                <button onClick={toggle} className="text-slate-500" aria-expanded={open} aria-label={open ? 'Hide details' : 'Show details'}>{open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}</button>
                <div className="flex-1 min-w-[200px]">
                    <p className="text-sm font-semibold text-white break-all">{r.name} <span className="text-[10px] font-medium text-slate-500">{r.namespace}</span>
                        {r.environment && <span className={`ml-2 rounded-md border px-1.5 py-0.5 text-[10px] ${r.environment.protected ? 'border-amber-400/30 text-amber-200' : 'border-white/10 text-slate-300'}`}>{r.environment.protected && <Lock className="inline w-2.5 h-2.5 mr-0.5" />}{r.environment.name}</span>}
                        {r.addon && <span className="ml-2 rounded-md border border-fuchsia-400/30 px-1.5 py-0.5 text-[10px] text-fuchsia-200" title="Change it under Add-ons → Manage & logs: Settings, Update, Repair, Uninstall">add-on: {r.addon.label}</span>}
                    </p>
                    <p className="text-[11px] text-slate-400 font-mono">{r.chart}{r.version ? ` ${r.version}` : ''}{r.appVersion ? ` · app ${r.appVersion}` : ''} · revision {r.revision}{r.updated ? ` · ${String(r.updated).slice(0, 16)}` : ''}</p>
                </div>
                {drift?.drifted && <button onClick={() => setOpen(true)} className="rounded-md border border-amber-400/30 px-1.5 py-0.5 text-[10px] text-amber-200" title="Changed by hand since Helm deployed it"><GitCompare className="inline w-2.5 h-2.5 mr-0.5" />drift: {drift.resources.length} resource{drift.resources.length === 1 ? '' : 's'}</button>}
                {drift?.error && <span className="text-[10px] text-slate-500" title={drift.error}>drift not checked</span>}
                <span className={`text-[11px] font-semibold ${STATUS[r.status] || 'text-slate-300'}`}>{r.status}</span>
                {can.deploy && <button onClick={() => onUpgrade(r)} className="kz-btn-ghost !py-1 !px-2 !text-[11px]"><ArrowUpCircle className="w-3 h-3" /> Upgrade</button>}
                {can.delete && <button onClick={() => act('uninstall')} disabled={!!busy} className="kz-btn-ghost !py-1 !px-2 !text-[11px] text-red-300"><Trash2 className="w-3 h-3" /> Uninstall</button>}
            </div>
            {r.addon && <p className="mt-1.5 ml-7 text-[11px] text-slate-500">Installed by KubeEZ as an add-on — change it under <b className="text-slate-300">Add-ons → Manage & logs</b> (Settings, Update, Repair, Uninstall), so its settings, logins and updates stay right.</p>}
            {stuck && !r.addon && <p className="mt-1.5 ml-7 text-[11px] text-amber-200">A Helm operation on this release was cut off ({r.status}), so Helm refuses the next upgrade. Open the history and <b>Roll back</b> to the last good revision to unlock it.</p>}
            {r.status === 'failed' && !r.addon && <p className="mt-1.5 ml-7 text-[11px] text-red-200">The last deploy of this release failed. Upgrade again with fixed values, or roll back to a revision that worked (history).</p>}
            {open && (
                <div className="mt-3 ml-7 space-y-3">
                    {drift?.drifted && (
                        <div className="rounded-lg border border-amber-400/25 bg-amber-500/[0.04] p-2.5 space-y-2 text-[11px]">
                            <div className="flex flex-wrap items-center gap-2">
                                <p className="flex-1 text-amber-100">Changed by hand since Helm deployed revision {r.revision} — the next upgrade overwrites it. Put the change into the values, or restore what Helm deployed.</p>
                                {can.deploy && <button onClick={() => act('restore', r.revision)} disabled={!!busy} className="kz-btn-ghost !py-1 !px-2 !text-[11px]"><Undo2 className="w-3 h-3" /> Restore</button>}
                            </div>
                            {drift.resources.map(x => (
                                <details key={`${x.kind}/${x.namespace}/${x.name}`}>
                                    <summary className="cursor-pointer font-mono text-slate-200">{x.kind} {x.namespace ? `${x.namespace}/` : ''}{x.name}{x.missing ? <span className="text-red-300"> — deleted</span> : ` — ${x.lines.length + x.more} line${x.lines.length + x.more === 1 ? '' : 's'}`}</summary>
                                    {!x.missing && <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-black/30 p-2 font-mono leading-snug">{x.lines.map((l, k) => <div key={k} className={l[0] === '+' ? 'text-emerald-300' : 'text-red-300'} title={l[0] === '+' ? 'what Helm deployed' : 'what runs now'}>{l}</div>)}{x.more ? <div className="text-slate-500">…{x.more} more</div> : null}</pre>}
                                </details>
                            ))}
                            <p className="text-slate-500"><span className="text-red-300">−</span> runs now · <span className="text-emerald-300">+</span> what Helm deployed</p>
                        </div>
                    )}
                    {!detail && <Loader2 className="w-4 h-4 animate-spin text-blue-400" />}
                    {detail?.error && <LoadError what="Could not read the history and values" error={detail.error} onRetry={load} />}
                    {detail?.history && (
                        <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">History</p>
                            <ul className="space-y-1">{detail.history.map(h => (
                                <li key={h.revision} className="flex flex-wrap items-center gap-2 text-[11px]">
                                    <span className="font-mono text-slate-300">#{h.revision}</span><span className={STATUS[h.status] || 'text-slate-400'}>{h.status}</span>
                                    <span className="text-slate-400 font-mono">{h.chart}</span><span className="text-slate-500">{String(h.updated || '').slice(0, 16)} {h.description}</span>
                                    {can.deploy && h.revision !== r.revision && <button onClick={() => act('rollback', h.revision)} disabled={!!busy} className="kz-btn-ghost !py-0.5 !px-1.5 !text-[10px]"><Undo2 className="w-3 h-3" /> Roll back to #{h.revision}</button>}
                                </li>
                            ))}</ul>
                        </div>
                    )}
                    {detail && 'values' in detail && (detail.values ? (
                        <div><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Values (set at install / upgrade; secrets masked)</p>
                            <pre className="max-h-64 overflow-auto rounded-lg bg-black/30 p-2 text-[11px] font-mono text-slate-300">{yamlOf(detail.values) || '(chart defaults)'}</pre></div>
                    ) : <p className="text-[11px] text-slate-500">Your role may not see values.</p>)}
                </div>
            )}
        </li>
    )
}

export default function AppsTab({ clusterId }) {
    const { user } = useAuth()
    const featureOn = useFeatures()
    const isAdmin = ['admin', 'superadmin'].includes(user?.role)
    const [data, setData] = useState(null)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState(null)
    const [dialog, setDialog] = useState(null)   // null | {} (install) | { release, namespace, … } (upgrade)
    const [q, setQ] = useState('')
    const load = useCallback(async () => {
        setLoading(true); setError(null)
        try { setData(await json(await apiFetch(`/api/clusters/${clusterId}/apps`))) } catch (e) { setError(e.message) } finally { setLoading(false) }
    }, [clusterId])
    useEffect(() => { load() }, [load])
    const [job, follow, clearJob] = useJob(clusterId, (j) => {
        load()
        // what was compared with the revision before no longer holds for this release
        setDrift(d => d?.releases ? { ...d, releases: d.releases.filter(x => !(x.namespace === j.namespace && x.release === j.release)) } : d)
    })
    // an operation that still runs (the page was reloaded, or a colleague started it)
    useEffect(() => { const j = data?.running?.[0]; if (j && job?.status !== 'running') follow(j) }, [data])   // eslint-disable-line react-hooks/exhaustive-deps
    // Helm drift: what was changed by hand since Helm deployed it (a dry-run diff of every release)
    const [drift, setDrift] = useState(null)
    const driftRun = useRef(0)
    const checkDrift = async () => {
        const n = ++driftRun.current
        setDrift({ loading: true })
        try {
            // many releases: the server goes on and is asked again until it is done
            for (let i = 0; i < 20; i++) {
                const d = await json(await apiFetch(`/api/clusters/${clusterId}/apps/drift`))
                if (n !== driftRun.current) return
                if (!d.running) return setDrift(d)
                await new Promise(r => setTimeout(r, 1000))
            }
            throw new Error('The check did not finish — try again later')
        } catch (e) { if (n === driftRun.current) setDrift({ error: e.message }) }
    }
    useEffect(() => () => { driftRun.current++ }, [])
    const drifted = (drift?.releases || []).filter(x => x.drifted).length
    const driftFailed = (drift?.releases || []).filter(x => x.error).length, driftChecked = (drift?.releases || []).length - driftFailed
    const driftOf = (r) => drift?.releases?.find(x => x.namespace === r.namespace && x.release === r.name) || null

    const needle = q.trim().toLowerCase()
    const releases = (data?.releases || []).filter(r => !needle || [r.name, r.namespace, r.chart, r.environment?.name].some(v => v && String(v).toLowerCase().includes(needle)))
    // the bay: a slot per release, numbers along the top
    const [picked, setPicked] = useState(null)
    const stateOf = (r) => r.status === 'deployed' ? (driftOf(r)?.drifted ? 'warn' : 'ok') : r.status === 'failed' ? 'bad' : /^pending-|uninstalling/.test(r.status) ? 'busy' : 'warn'
    const all = data?.releases || []
    const bay = data && all.length ? (() => {
        const items = all.map(r => ({
            id: `${r.namespace}/${r.name}`, dom: domId('rel', r.namespace, r.name), addon: !!r.addon,
            title: r.name, sub: `${r.namespace} · ${r.chart}${r.version ? ' ' + r.version : ''}`, search: `${r.chart} ${r.environment?.name || ''}`,
            state: stateOf(r), stateLabel: r.status === 'deployed' ? 'Deployed' : r.status,
            chips: [{ label: `rev ${r.revision}`, tone: 'plain' }, driftOf(r)?.drifted && { label: 'drift', tone: 'amber' }, r.addon && { label: 'add-on', tone: 'violet' }, r.environment && { label: r.environment.name, tone: r.environment.protected ? 'amber' : 'sky' }]
        }))
        const n = (st) => items.filter(i => i.state === st).length
        const ok = items.filter(i => i.state === 'ok').length
        const broken = n('bad'), working = n('busy')
        return {
            items, status: broken ? 'bad' : working || n('warn') ? 'warn' : 'ok', statusLabel: broken ? `${broken} failed` : working ? `${working} in progress` : 'All deployed',
            stats: [
                { label: 'Releases deployed', value: ok, total: items.length, pct: 100 * ok / items.length, tone: ok === items.length ? 'ok' : 'warn' },
                { label: 'Failed', value: broken, tone: broken ? 'bad' : undefined },
                { label: 'In progress / stuck', value: working, tone: working ? 'warn' : undefined },
                { label: drift?.releases ? 'Changed by hand' : 'Drift — not checked yet', value: drift?.releases ? drifted : '—', tone: drifted ? 'warn' : undefined },
                { label: 'Add-on releases', value: items.filter(i => i.addon).length }
            ]
        }
    })() : null
    const upgrade = (r) => setDialog({ release: r.name, namespace: r.namespace, chart: r.chart, version: r.version })

    return (
        <div className="space-y-5">
            <div className="kz-bay rounded-2xl p-4 sm:p-5 space-y-4">
                <BayHeader icon={Boxes} title="Apps" subtitle="Helm releases on this cluster — install and upgrade with a preview of what changes, roll back to any revision, see the values."
                    status={bay ? bay.status : null} statusLabel={bay?.statusLabel}>
                    {featureOn('helmDrift') && data?.releases?.length > 0 && <button onClick={checkDrift} disabled={drift?.loading} className="kz-btn-ghost !py-1.5 !text-xs" title="Compare every release with what Helm deployed (a dry run — nothing changes)">{drift?.loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitCompare className="w-3.5 h-3.5" />} Check drift</button>}
                    {data?.can?.deploy && <button onClick={() => setDialog({})} className="kz-btn-primary !py-1.5 !text-xs"><Plus className="w-3.5 h-3.5" /> Install an app</button>}
                    <button onClick={load} disabled={loading} className="kz-btn-ghost !py-1.5 !text-xs" aria-label="Read again"><RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
                </BayHeader>
                <JobBar job={job} onClose={clearJob} />
                {bay && <BayStats items={bay.stats} />}
                {bay && <SlotBoard items={bay.items} picked={picked} onPick={(i) => { setPicked(i.id); scrollToItem(i.dom) }} placeholder="Find a release" empty="No releases yet."
                    extraFilters={[['addons', 'Add-ons', i => i.addon], ['mine', 'Your apps', i => !i.addon]]} />}
                {drift?.error && <p className="flex items-center gap-1.5 text-xs text-red-300"><AlertTriangle className="w-3.5 h-3.5" />Drift: {drift.error}</p>}
                {drift?.releases && <p className={`flex items-start gap-1.5 rounded-xl border p-2.5 text-xs ${drifted || driftFailed ? 'border-amber-400/25 text-amber-100' : 'border-emerald-400/25 text-emerald-100'}`}><GitCompare className="w-3.5 h-3.5 mt-px shrink-0" /><span>{drifted ? `${drifted} of ${driftChecked} release${driftChecked === 1 ? '' : 's'} changed by hand — open one to see what and restore it.` : driftChecked ? `No drift: ${driftChecked} release${driftChecked === 1 ? ' is' : 's are'} as Helm deployed ${driftChecked === 1 ? 'it' : 'them'}.` : 'No release could be checked.'}{driftFailed ? ` ${driftFailed} could not be checked.` : ''}{drift.skipped ? ` ${drift.skipped} not checked — up to 40 at a time.` : ''}</span></p>}
                {data?.freeze && <p className="flex items-center gap-1.5 rounded-xl border border-sky-400/25 bg-sky-500/[0.05] p-2.5 text-xs text-sky-100"><Snowflake className="w-3.5 h-3.5" />Change freeze until {new Date(data.freeze.until).toLocaleString()}: {data.freeze.reason}{isAdmin ? ' — admins may override with a reason.' : ''}</p>}
                {data?.readOnlyReason && <p className="flex items-center gap-1.5 text-[11px] text-slate-400"><Lock className="w-3.5 h-3.5" />{data.readOnlyReason}</p>}
                {data?.hidden > 0 && <p className="text-[11px] text-slate-500">{data.hidden} release{data.hidden === 1 ? '' : 's'} in namespaces you do not have.</p>}
                {error && <LoadError what={data ? 'Could not refresh — this is what was read before' : 'Could not read the apps'} error={error} onRetry={load} busy={loading} />}
                {loading && !data && <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-blue-400" /></div>}
                {data && (data.releases.length ? (
                    <>
                        <p className="pt-2 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500 border-t border-white/[0.06]">Releases — details, history, values and actions</p>
                        <div className="relative w-64 max-w-full"><Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search releases" className="kz-input !py-1.5 !pl-8 !text-xs" aria-label="Search releases" /></div>
                        {!releases.length && <p className="text-sm text-slate-500">No release matches "{q}".</p>}
                        <ul className="space-y-2">{releases.map(r => <ReleaseRow key={`${r.namespace}/${r.name}`} clusterId={clusterId} r={r} can={data.can} isAdmin={isAdmin} freeze={data.freeze} drift={driftOf(r)} onJob={follow} onUpgrade={upgrade} />)}</ul>
                    </>
                ) : <p className="text-sm text-slate-500 py-2">No Helm releases{data.hidden ? ' you can see' : ''} on this cluster yet.{data.can?.deploy ? ' "Install an app" puts the first one on it.' : ''}</p>)}
            </div>
            {(featureUsable('rollouts') || featureUsable('autoscale')) && <ProgressivePanel clusterId={clusterId} rollouts={featureUsable('rollouts')} autoscale={featureUsable('autoscale')} />}
            {featureOn('appMetrics') && <MetricsPanel clusterId={clusterId} />}
            {featureOn('costs') && <CostPanel clusterId={clusterId} />}
            {(featureOn('hibernate') || featureUsable('debug')) && <OpsPanel clusterId={clusterId} hibernate={featureOn('hibernate')} debug={featureUsable('debug')} schedules={featureOn('hibernate') && featureUsable('hibernateSchedule')} />}
            {(() => {
                // Pro panels on a Free workspace: what they are and how to get them, nothing loaded
                const locked = ['rollouts', 'autoscale', 'debug', 'hibernateSchedule'].filter(k => featuresKnown() && isOn(k) && !featureIncluded(k))
                return locked.length > 0 && <ProLock title={locked.map(featureLabel).join(' · ')}>Canary and blue-green rollouts, autoscaling, debug containers and sleep schedules are part of Pro.</ProLock>
            })()}
            {dialog && <DeployDialog clusterId={clusterId} start={dialog.release ? dialog : null} environments={data?.environments || []} isAdmin={isAdmin} freeze={data?.freeze} onClose={() => setDialog(null)} onStarted={follow} />}
        </div>
    )
}
