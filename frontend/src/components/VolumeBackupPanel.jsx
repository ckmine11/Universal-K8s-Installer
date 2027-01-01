import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiFetch, useAuth } from '../context/AuthContext'
import { can } from '../config/permissions'
import Dialog, { useAsk } from './ui/Dialog'
import NamespacePicker from './ui/NamespacePicker'
import LoadError from './ui/LoadError'
import CopyButton from './ui/CopyButton'
import { PRESETS, cronText } from './backups/cronText'
import {
    HardDrive, Loader2, RefreshCw, Cloud, Server, Boxes, AlertTriangle, CheckCircle2, X,
    Play, RotateCcw, Trash2, CalendarClock, FileText, Settings2, Lock, Zap, Copy, Undo2
} from 'lucide-react'

// Volume backups = Velero: the FILES inside persistent volumes (databases,
// uploads) + the namespace's objects, copied to S3-compatible storage.

const input = 'w-full bg-black/40 border border-white/10 focus:border-emerald-500/50 rounded-xl px-3 py-2.5 text-sm text-white placeholder-slate-600 outline-none transition-colors'
const label = 'block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1'
const PROVIDERS = {
    aws: { name: 'AWS S3', icon: Cloud },
    minio: { name: 'MinIO', icon: Server },
    other: { name: 'Other S3-compatible', icon: Boxes }
}
const RUNNING = ['New', 'InProgress', 'WaitingForPluginOperations', 'WaitingForPluginOperationsPartiallyFailed', 'Finalizing', 'FinalizingPartiallyFailed', 'Deleting']
const PHASE_CLS = {
    Completed: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/20',
    PartiallyFailed: 'text-amber-300 bg-amber-500/10 border-amber-500/20',
    Failed: 'text-red-300 bg-red-500/10 border-red-500/20',
    FailedValidation: 'text-red-300 bg-red-500/10 border-red-500/20'
}
const fmt = (iso) => iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'
// Velero TTL "720h0m0s" → "30 days"
const ttlDays = (ttl) => { const h = parseInt(String(ttl || '').match(/^(\d+)h/)?.[1], 10); return h ? (h % 24 ? `${h} hours` : `${h / 24} days`) : '30 days' }
const nsLabel = (list) => !list?.length || list.includes('*') ? 'All namespaces' : list.join(', ')

function Phase({ phase }) {
    const run = RUNNING.includes(phase)
    return (
        <span className={`inline-flex items-center gap-1 text-[10px] font-bold border rounded px-1.5 py-0.5 ${PHASE_CLS[phase] || 'text-slate-300 bg-white/5 border-white/10'}`}>
            {run && <Loader2 className="w-3 h-3 animate-spin" />} {phase}
        </span>
    )
}

// what a backup or a restore may be asked for: never the system's own namespaces
const userNs = (list) => (list || []).filter(n => n !== '*' && !/^kube-|^velero$/.test(n))
const KEEP = [7, 14, 30, 90, 180, 365]
const EMPTY = { useOffsite: true, provider: 'other', endpoint: '', region: '', bucket: '', prefix: '', accessKey: '', secretKey: '', insecureTls: false }
const clusterPath = (id, rest = '') => `/api/clusters/${id}/volume-backups${rest}`

export default function VolumeBackupPanel({ clusterId, clusterName, canManage = false, onData }) {
    const navigate = useNavigate()
    const { user } = useAuth()
    const canConfigure = can(user?.role, 'backup:manage')
    const [data, setData] = useState(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState(null)
    const [locked, setLocked] = useState(false)
    const [notice, setNotice] = useState(null)
    const [setup, setSetup] = useState(false)
    const [form, setForm] = useState(EMPTY)
    const [busy, setBusy] = useState(null)
    const [sameCluster, setSameCluster] = useState(null)   // { message, body }: the storage is on this cluster
    const [backupNs, setBackupNs] = useState([])
    const [keepDays, setKeepDays] = useState(30)
    const [restore, setRestore] = useState(null)     // the backup to restore
    const [details, setDetails] = useState(null)     // { kind, title, text? , error? }
    const [sched, setSched] = useState(null)         // { cron, ttlDays } while it is being changed
    const [ask, question] = useAsk()
    const have = useRef(null)                        // the last answer that came from the cluster
    const [polls, setPolls] = useState(0)

    const load = async (quiet) => {
        if (!quiet) setLoading(true)
        try {
            const r = await apiFetch(clusterPath(clusterId))
            const j = await r.json().catch(() => ({}))
            if (r.status === 402 || j.upgradeRequired) { setLocked(true); onData?.({ locked: true }); return }
            // (200 with an error: KubeEZ knows the settings, but the cluster could not be read)
            if (!r.ok || j.error) throw new Error(j.error || 'Could not load volume backups')
            have.current = j
            setLocked(false); setError(null); setData(j)
            onData?.(j)
            if (!j.offsite?.connected) setForm(f => ({ ...f, useOffsite: false }))
        } catch (e) {
            setError(e.message)
            if (!have.current) onData?.({ error: e.message })
        } finally { setLoading(false); setPolls(n => n + 1) }
    }
    useEffect(() => { have.current = null; setData(null); load() }, [clusterId])   // eslint-disable-line react-hooks/exhaustive-deps
    // Follow running backups / restores and a Velero install — also over an answer that did not come
    const active = data && [...(data.backups || []), ...(data.restores || [])].some(x => RUNNING.includes(x.phase))
    const installing = !!data?.runningJob && !data.installed
    useEffect(() => {
        if (!active && !installing) return
        const t = setTimeout(() => load(true), error || installing ? 10000 : 5000)
        return () => clearTimeout(t)
    }, [polls])   // eslint-disable-line react-hooks/exhaustive-deps

    const call = async (key, method, path, body, okMsg) => {
        setBusy(key); setNotice(null)
        try {
            const r = await apiFetch(path, { method, body: body ? JSON.stringify(body) : undefined })
            const j = await r.json().catch(() => ({}))
            if (!r.ok) throw new Error(j.error || 'Request failed')
            if (okMsg) setNotice({ ok: true, msg: typeof okMsg === 'function' ? okMsg(j) : okMsg })
            await load(true)
            return j
        } catch (e) { setNotice({ ok: false, msg: e.message }); return null } finally { setBusy(null) }
    }

    // Storage on a node of THIS cluster is refused first (backups would die
    // with the cluster); the user may still accept it, e.g. for testing.
    const saveConfig = async (body, allowSameCluster = false) => {
        setBusy('config'); setNotice(null); setSameCluster(null)
        try {
            const r = await apiFetch(clusterPath(clusterId, '/config'), { method: 'PUT', body: JSON.stringify({ ...body, allowSameCluster }) })
            const j = await r.json().catch(() => ({}))
            if (r.status === 400 && j.sameCluster) { setSameCluster({ message: j.error, body }); return }
            if (!r.ok) throw new Error(j.error || 'Could not save the settings')
            if (j.newInstallationId) navigate(`/dashboard/${j.newInstallationId}`)
            else { setSetup(false); setNotice({ ok: true, msg: 'Settings saved.' }); load(true) }
        } catch (e) { setNotice({ ok: false, msg: e.message }) } finally { setBusy(null) }
    }
    const typed = () => form.useOffsite && data?.offsite?.connected ? { useOffsite: true } : { ...form, useOffsite: false }
    const changeStorage = () => {
        const c = data.config || {}
        setForm({ ...EMPTY, useOffsite: c.source === 'offsite' && !!data.offsite?.connected, ...(c.source === 'custom' ? { provider: c.provider, endpoint: c.endpoint || '', region: c.region || '', bucket: c.bucket || '', prefix: c.prefix || '', insecureTls: !!c.insecureTls } : {}) })
        setSetup(true)
    }
    const keepsKeys = data?.config?.configured && data.config.source === 'custom'
    const filled = form.useOffsite && data?.offsite?.connected || (form.bucket && (form.provider === 'aws' ? form.region : form.endpoint) && (keepsKeys || (form.accessKey && form.secretKey)))
    const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))

    const describe = async (kind, name) => {
        setDetails({ title: name })
        try {
            const r = await apiFetch(clusterPath(clusterId, `/describe/${kind}/${name}`))
            const j = await r.json().catch(() => ({}))
            if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
            setDetails(d => d?.title === name ? { title: name, text: j.text || '(empty)' } : d)
        } catch (e) { setDetails(d => d?.title === name ? { title: name, error: e.message } : d) }
    }
    const removeBackup = async (b) => {
        if (!await ask({ title: 'Delete this backup?', text: `${b.name}\n${nsLabel(b.namespaces)} · ${fmt(b.started)}\n\nIt is deleted from the storage too and cannot be brought back.`, confirm: 'Delete', danger: true })) return
        call(`del-${b.name}`, 'DELETE', clusterPath(clusterId, `/backups/${b.name}`), null, 'The backup is being deleted.')
    }
    const now = sched || { cron: data?.schedule?.cron || PRESETS[0][0], ttlDays: Math.round((parseInt(data?.schedule?.ttl, 10) || 720) / 24) || 30 }
    const custom = !PRESETS.some(p => p[0] === now.cron)
    const saveSchedule = async (body, msg) => { if (await call('sched', 'PUT', clusterPath(clusterId, '/schedule'), body, msg)) setSched(null) }

    const header = (
        <div className="flex items-center justify-between mb-5 gap-3">
            <div className="flex items-center gap-3 min-w-0">
                <HardDrive className="w-5 h-5 text-violet-400 shrink-0" />
                <div className="min-w-0">
                    <h3 className="text-lg font-black text-white tracking-tight">Volume Backups</h3>
                    <p className="text-slate-500 text-xs mt-0.5">The files inside persistent volumes (databases, uploads) + their namespace — with Velero</p>
                </div>
            </div>
            <button onClick={() => load()} disabled={loading} aria-label="Refresh" className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 disabled:opacity-50 shrink-0">
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
        </div>
    )

    if (locked) {
        return (
            <div className="glass rounded-2xl border border-white/8 p-6">
                {header}
                <div className="py-6 text-center">
                    <Lock className="w-7 h-7 text-amber-400 mx-auto mb-3" />
                    <p className="text-slate-400 text-sm mb-4">Volume backups are part of <span className="text-amber-400 font-bold">Pro</span>.</p>
                    <a href="/pricing" className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-amber-500 hover:bg-amber-400 text-black font-black text-xs uppercase tracking-wider"><Zap className="w-4 h-4" /> Upgrade to Pro</a>
                </div>
            </div>
        )
    }

    const showSetup = setup || (data && !data.config?.configured)
    const storageOk = data?.storage?.phase === 'Available'

    return (
        <div className="glass rounded-2xl border border-white/8 p-6">
            {header}

            {notice && (
                <div className={`mb-4 flex items-start gap-2 rounded-xl p-3 text-xs ${notice.ok ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-300' : 'bg-red-500/10 border border-red-500/20 text-red-300'}`}>
                    {notice.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
                    <span className="flex-1">{notice.msg}</span>
                    <button onClick={() => setNotice(null)} aria-label="Dismiss"><X className="w-3.5 h-3.5" /></button>
                </div>
            )}

            {sameCluster && (
                <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-3 text-xs text-amber-200 space-y-2">
                    <p className="flex gap-2"><AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" /> {sameCluster.message}</p>
                    <p className="text-amber-200/80">Fine for trying Volume Backups out — for real protection use storage outside this cluster.</p>
                    <div className="flex gap-2 justify-end">
                        <button onClick={() => setSameCluster(null)} className="px-3 py-1.5 rounded-lg border border-white/10 text-slate-300 font-bold">Cancel</button>
                        <button onClick={() => saveConfig(sameCluster.body, true)} disabled={busy === 'config'} className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-black disabled:opacity-50">Use it anyway (testing only)</button>
                    </div>
                </div>
            )}
            {question}
            {error && data && <LoadError what="Could not refresh — this is what was read before" error={error} onRetry={() => load()} busy={loading} className="mb-4" />}

            {loading && !data ? (
                <div className="py-8 flex flex-col items-center gap-2 text-xs text-slate-500"><Loader2 className="w-6 h-6 animate-spin text-violet-400" /> Asking the cluster…</div>
            ) : !data ? (
                <LoadError what="Could not read the volume backups" error={error} onRetry={() => load()} busy={loading} />
            ) : showSetup ? (
                /* ── Setup ── */
                <div className="space-y-4">
                    <div className="rounded-xl border border-violet-500/20 bg-violet-500/[0.04] p-3 text-xs text-slate-300 leading-relaxed">
                        etcd snapshots never contain the data <span className="text-white font-bold">inside</span> volumes. Volume Backups copy those files (through a small agent on every node) together with the namespace's
                        objects to S3-compatible storage — restore a deleted app with its data, or a copy next to the original.
                    </div>
                    {!canConfigure ? (
                        <p className="text-sm text-slate-400">An Org Admin has to choose where volume backups are stored.</p>
                    ) : (
                        <>
                            {data?.offsite?.connected && (
                                <label className={`flex gap-3 rounded-xl border p-3 cursor-pointer ${form.useOffsite ? 'border-emerald-500/40 bg-emerald-500/[0.05]' : 'border-white/10'}`}>
                                    <input type="radio" checked={form.useOffsite} onChange={() => setForm(f => ({ ...f, useOffsite: true }))} className="mt-1" />
                                    <span className="text-xs">
                                        <span className="text-white font-bold block">Use the workspace's offsite storage</span>
                                        <span className="text-slate-400">Bucket <span className="font-mono">{data.offsite.bucket}</span> on {data.offsite.endpoint}, in its own folder. Velero runs inside the cluster, so these keys are stored in the cluster (Secret velero/cloud-credentials).</span>
                                    </span>
                                </label>
                            )}
                            <label className={`flex gap-3 rounded-xl border p-3 cursor-pointer ${!form.useOffsite ? 'border-emerald-500/40 bg-emerald-500/[0.05]' : 'border-white/10'}`}>
                                <input type="radio" checked={!form.useOffsite} onChange={() => setForm(f => ({ ...f, useOffsite: false }))} className="mt-1" />
                                <span className="text-xs">
                                    <span className="text-white font-bold block">Separate storage / keys (recommended)</span>
                                    <span className="text-slate-400">Best: a key that can only reach one bucket — it lives inside the cluster.</span>
                                </span>
                            </label>
                            {!form.useOffsite && (
                                <div className="grid sm:grid-cols-2 gap-3">
                                    <div className="sm:col-span-2 flex gap-2 flex-wrap">
                                        {Object.entries(PROVIDERS).map(([k, p]) => (
                                            <button key={k} onClick={() => setForm(f => ({ ...f, provider: k, region: k === 'aws' ? (/-\d$/.test(f.region) ? f.region : 'ap-south-1') : f.provider === 'aws' ? '' : f.region }))}
                                                className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold ${form.provider === k ? 'border-emerald-500/40 text-white bg-emerald-500/10' : 'border-white/10 text-slate-400'}`}>
                                                <p.icon className="w-3.5 h-3.5" /> {p.name}
                                            </button>
                                        ))}
                                    </div>
                                    {form.provider !== 'aws' && (
                                        <div className="sm:col-span-2"><label className={label} htmlFor="vb-endpoint">Endpoint</label>
                                            <input id="vb-endpoint" className={input} value={form.endpoint} onChange={set('endpoint')} placeholder="https://minio.example.com:9000" /></div>
                                    )}
                                    <div><label className={label} htmlFor="vb-bucket">Bucket</label><input id="vb-bucket" className={input} value={form.bucket} onChange={set('bucket')} placeholder="velero-backups" /></div>
                                    <div><label className={label} htmlFor="vb-region">Region</label><input id="vb-region" className={input} value={form.region} onChange={set('region')} placeholder={form.provider === 'aws' ? 'ap-south-1' : 'us-east-1'} /></div>
                                    <div><label className={label} htmlFor="vb-ak">Access key</label><input id="vb-ak" className={input} value={form.accessKey} onChange={set('accessKey')} autoComplete="off" placeholder={keepsKeys ? `keep current (${data.config.accessKeyHint})` : ''} /></div>
                                    <div><label className={label} htmlFor="vb-sk">Secret key</label><input id="vb-sk" type="password" className={input} value={form.secretKey} onChange={set('secretKey')} autoComplete="new-password" placeholder={keepsKeys ? 'keep current' : ''} /></div>
                                    {form.provider !== 'aws' && (
                                        <label className="sm:col-span-2 flex items-center gap-2 text-xs text-slate-400"><input type="checkbox" checked={form.insecureTls} onChange={set('insecureTls')} /> Allow a self-signed certificate</label>
                                    )}
                                </div>
                            )}
                            <div className="flex gap-2 justify-end">
                                {data?.config?.configured && <button onClick={() => setSetup(false)} className="px-4 py-2.5 rounded-xl border border-white/10 text-slate-300 text-xs font-bold">Cancel</button>}
                                <button onClick={() => saveConfig(typed())} disabled={busy === 'config' || !filled} className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-black disabled:opacity-50">
                                    {busy === 'config' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Settings2 className="w-3.5 h-3.5" />}
                                    {data?.installed ? 'Save & apply' : 'Save & install Velero'}
                                </button>
                            </div>
                        </>
                    )}
                </div>
            ) : !data.installed ? (
                <div className="py-6 text-center space-y-3">
                    {installing
                        ? <p className="flex items-center justify-center gap-2 text-sm text-slate-300"><Loader2 className="w-4 h-4 animate-spin text-violet-400" /> An operation is running on this cluster — this page follows it. <button onClick={() => navigate(`/dashboard/${data.runningJob.id}`)} className="font-bold text-blue-300 hover:underline">See its progress</button></p>
                        : <p className="text-sm text-slate-400">The storage is chosen ({data.config.bucket}), but Velero is not installed — nothing is backed up yet.</p>}
                    {canConfigure && !installing && (
                        <div className="flex flex-wrap justify-center gap-2">
                            <button onClick={() => saveConfig({ useSaved: true })} disabled={busy === 'config'} className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-black disabled:opacity-50">{busy === 'config' && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Install Velero</button>
                            <button onClick={changeStorage} className="px-4 py-2.5 rounded-xl border border-white/10 text-slate-300 text-xs font-bold">Change storage</button>
                        </div>
                    )}
                </div>
            ) : (
                /* ── Installed ── */
                <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 ${storageOk ? 'border-emerald-500/20 bg-emerald-500/[0.06] text-emerald-300' : 'border-red-500/20 bg-red-500/[0.06] text-red-300'}`}>
                            {storageOk ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />} Storage {data.storage?.phase || 'unknown'}
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-slate-300"><Cloud className="w-3.5 h-3.5" /> {data.config.bucket}/{data.config.prefix}</span>
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-slate-300">Node agents {data.nodeAgent || '?'}</span>
                        {canConfigure && <button onClick={changeStorage} className="text-[11px] text-blue-300 hover:underline">Change storage</button>}
                    </div>
                    {data.staleOffsite && (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-red-500/25 bg-red-500/[0.06] p-3 text-xs text-red-200">
                            <span className="flex gap-2"><AlertTriangle className="w-4 h-4 shrink-0 text-red-400" /> The offsite storage settings (keys or bucket) changed after Velero was set up — Velero still uses the old ones, so it cannot reach the storage.</span>
                            {canConfigure && <button onClick={() => saveConfig({ useOffsite: true }, true)} disabled={busy === 'config'}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white font-black shrink-0 disabled:opacity-50">
                                {busy === 'config' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Settings2 className="w-3.5 h-3.5" />} Apply the new settings
                            </button>}
                        </div>
                    )}
                    {!storageOk && !data.staleOffsite && data.storage?.message && <p className="text-xs text-red-300">{data.storage.message}</p>}

                    {canManage && (
                        <div className="grid md:grid-cols-2 gap-3">
                            {/* Back up now */}
                            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3 space-y-2.5">
                                <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">Back up now</p>
                                <NamespacePicker options={userNs(data.namespaces)} value={backupNs} onChange={setBackupNs} label="Namespaces to back up" />
                                <p className="text-[11px] text-slate-400">{backupNs.length ? `Only ${backupNs.join(', ')}.` : 'Nothing picked = every namespace (Velero and its own storage are skipped).'}</p>
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <label className="flex items-center gap-1.5 text-xs text-slate-400">Keep
                                        <select className="kz-input !w-auto !py-1 !text-xs" value={keepDays} onChange={e => setKeepDays(Number(e.target.value))}>{KEEP.map(d => <option key={d} value={d}>{d} days</option>)}</select>
                                    </label>
                                    <button onClick={async () => { if (await call('backup', 'POST', clusterPath(clusterId, '/backups'), { namespaces: backupNs, ttlDays: keepDays }, (j) => `Backup ${j.name} started.`)) setBackupNs([]) }}
                                        disabled={busy === 'backup' || !storageOk} title={storageOk ? undefined : 'The storage is not available'} className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-black disabled:opacity-50">
                                        {busy === 'backup' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />} Back up
                                    </button>
                                </div>
                            </div>
                            {/* Schedule */}
                            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3 space-y-2.5">
                                <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 flex items-center gap-1"><CalendarClock className="w-3.5 h-3.5" /> Automatic backups</p>
                                {data.schedule ? (
                                    <p className="text-xs text-slate-300">{data.schedule.paused ? <b className="text-amber-200">Paused in Velero</b> : <b className="text-emerald-300">On</b>} — everything, {cronText(data.schedule.cron)} · kept {ttlDays(data.schedule.ttl)}{data.schedule.lastBackup ? ` · last ${fmt(data.schedule.lastBackup)}` : ''}</p>
                                ) : <p className="text-xs text-slate-400">Off — only manual backups.</p>}
                                {data.schedule?.problem && <p className="text-xs text-red-300">{data.schedule.problem}</p>}
                                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="How often">
                                    {PRESETS.map(([c, n]) => <button key={c} type="button" role="radio" aria-checked={now.cron === c} onClick={() => setSched({ ...now, cron: c })} className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${now.cron === c ? 'border-blue-400/40 bg-blue-500/20 text-white' : 'border-white/10 text-slate-300 hover:bg-white/5'}`}>{n}</button>)}
                                    <button type="button" role="radio" aria-checked={custom} onClick={() => custom || setSched({ ...now, cron: '30 1 * * *' })} className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${custom ? 'border-blue-400/40 bg-blue-500/20 text-white' : 'border-white/10 text-slate-300 hover:bg-white/5'}`}>Own time</button>
                                </div>
                                {custom && <input aria-label="Schedule (cron)" value={now.cron} onChange={e => setSched({ ...now, cron: e.target.value })} className={`${input} !py-1.5 font-mono text-xs`} placeholder="minute hour day month weekday" />}
                                <p className="text-[11px] text-slate-500">{cronText(now.cron)}</p>
                                <div className="flex flex-wrap items-center gap-2">
                                    <label className="flex items-center gap-1.5 text-xs text-slate-400 mr-auto">Keep
                                        <select className="kz-input !w-auto !py-1 !text-xs" value={now.ttlDays} onChange={e => setSched({ ...now, ttlDays: Number(e.target.value) })}>{[...new Set([...KEEP, now.ttlDays])].sort((a, b) => a - b).map(d => <option key={d} value={d}>{d} days</option>)}</select>
                                    </label>
                                    {data.schedule && <button onClick={() => saveSchedule({ enabled: false }, 'Automatic backups turned off. Existing backups stay.')} disabled={busy === 'sched'} className="kz-btn-ghost !py-1.5 !text-xs">Turn off</button>}
                                    {(!data.schedule || sched) && <button onClick={() => saveSchedule({ enabled: true, ...now }, 'Automatic backups are on.')} disabled={busy === 'sched'} className="kz-btn-primary !py-1.5 !text-xs">{busy === 'sched' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{data.schedule ? 'Save' : 'Turn on'}</button>}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Backups */}
                    <div>
                        <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 mb-2">Backups ({data.backups.length})</p>
                        {!data.backups.length ? <p className="text-xs text-slate-500 rounded-xl border border-dashed border-white/10 p-4 text-center">No volume backups yet{canManage ? ' — take the first one above' : ''}.</p> : (
                            <div className="space-y-1.5 max-h-80 overflow-y-auto">
                                {data.backups.map(b => (
                                    <div key={b.name} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-white/8 bg-white/[0.02] px-3 py-2">
                                        <div className="min-w-0 text-[11px]">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <Phase phase={b.phase} />
                                                <span className="text-white font-bold">{fmt(b.started)}</span>
                                                {b.schedule && <span className="text-[10px] text-slate-500">scheduled</span>}
                                                {(b.errors > 0 || b.warnings > 0) && <span className="text-[10px] text-amber-300">{b.errors || 0} errors · {b.warnings || 0} warnings</span>}
                                            </div>
                                            <p className="text-slate-400 truncate">{nsLabel(b.namespaces)}{b.items ? ` · ${b.items.done}/${b.items.total} items` : ''}{b.expires ? ` · until ${fmt(b.expires)}` : ''}</p>
                                            {(b.failureReason || b.validationErrors?.length > 0) && <p className="text-red-300 text-[10px]">{[b.failureReason, ...(b.validationErrors || [])].filter(Boolean).join(' · ')}</p>}
                                            <p className="font-mono text-[10px] text-slate-600 truncate">{b.name}</p>
                                        </div>
                                        <div className="flex gap-1.5 shrink-0">
                                            <button onClick={() => describe('backup', b.name)}
                                                aria-label="Details" className="p-1.5 rounded-lg border border-white/10 text-slate-300 hover:bg-white/5"><FileText className="w-3.5 h-3.5" /></button>
                                            {canManage && (b.phase === 'Completed' || b.phase === 'PartiallyFailed') && (
                                                <button onClick={() => setRestore(b)}
                                                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-500/30 text-amber-300 hover:bg-amber-500/10 text-[11px] font-bold"><RotateCcw className="w-3 h-3" /> Restore</button>
                                            )}
                                            {canManage && !RUNNING.includes(b.phase) && (
                                                <button onClick={() => removeBackup(b)} disabled={!!busy}
                                                    aria-label="Delete backup" className="p-1.5 rounded-lg border border-white/10 text-slate-400 hover:text-red-300 hover:bg-red-500/10"><Trash2 className="w-3.5 h-3.5" /></button>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {data.restores?.length > 0 && (
                        <div>
                            <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 mb-2">Recent restores</p>
                            <div className="space-y-1.5">
                                {data.restores.slice(0, 5).map(r => (
                                    <div key={r.name} className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-white/[0.02] px-3 py-2 text-[11px]">
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2"><Phase phase={r.phase} /> <span className="text-white">{fmt(r.started)}</span> <span className="text-slate-500 truncate">from {r.backup}</span></div>
                                            <p className="text-slate-400 truncate">{r.mappings ? Object.entries(r.mappings).map(([a, b]) => `${a} → ${b}`).join(', ') : nsLabel(r.namespaces)}{(r.errors || r.warnings) ? ` · ${r.errors || 0} errors · ${r.warnings || 0} warnings` : ''}</p>
                                            {(r.failureReason || r.validationErrors?.length > 0) && <p className="text-red-300 text-[10px]">{[r.failureReason, ...(r.validationErrors || [])].filter(Boolean).join(' · ')}</p>}
                                        </div>
                                        <button onClick={() => describe('restore', r.name)}
                                            aria-label="Details" className="p-1.5 rounded-lg border border-white/10 text-slate-300 hover:bg-white/5 shrink-0"><FileText className="w-3.5 h-3.5" /></button>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {restore && (
                <RestoreDialog backup={restore} namespaces={data.namespaces} clusterName={clusterName} busy={busy === 'restore'} failed={notice && !notice.ok ? notice.msg : null}
                    onClose={() => { setRestore(null); setNotice(n => n?.ok ? n : null) }}
                    onRestore={async (body) => {
                        const j = await call('restore', 'POST', clusterPath(clusterId, '/restores'), { backup: restore.name, ...body }, (x) => x.pending
                            ? 'Still waiting for the old namespaces to be gone — the restore starts right after and shows up below. You get an alert if it fails.'
                            : `Restore ${x.name} started${x.mappings?.length ? ` → ${x.mappings.map(m => m.split(':')[1]).join(', ')}` : ''}.`)
                        if (j) setRestore(null)
                    }} />
            )}

            {details && (
                <Dialog title={details.title} icon={FileText} width="max-w-3xl" onClose={() => setDetails(null)} footer={details.text ? <CopyButton text={details.text} /> : null}>
                    {details.error ? <LoadError what="Could not read the details" error={details.error} />
                        : details.text ? <pre className="bg-black/50 border border-white/10 rounded-xl p-3 max-h-[60vh] overflow-auto text-[11px] text-slate-300 whitespace-pre-wrap">{details.text}</pre>
                            : <p className="flex items-center gap-2 py-6 text-xs text-slate-400"><Loader2 className="w-4 h-4 animate-spin" /> Asking Velero…</p>}
                </Dialog>
            )}
        </div>
    )
}

const MODES = [
    ['missing', Undo2, 'Bring back what is missing', 'Deleted apps come back with their volume data. Objects that exist are not touched.'],
    ['copy', Copy, 'Restore as a copy', 'Into new namespaces "<name>-restored-…" next to the original — to compare, or to get single files back.'],
    ['replace', AlertTriangle, 'Replace (delete first)', 'Deletes the picked namespaces now, then restores them from the backup. Data written since the backup is lost. The backup is checked before anything is deleted.']
]
function RestoreDialog({ backup, namespaces, clusterName, busy, failed, onClose, onRestore }) {
    const all = !backup.namespaces?.length || backup.namespaces.includes('*')   // a backup of everything
    const [mode, setMode] = useState('missing')
    const [picked, setPicked] = useState(all ? [] : userNs(backup.namespaces))
    const [added, setAdded] = useState([])   // deleted since: no longer in the cluster's list
    const [name, setName] = useState('')
    const [confirm, setConfirm] = useState('')
    const allowed = (n) => mode !== 'replace' || !/^(kube-|velero$|default$)/.test(n)
    const options = [...new Set([...(all ? userNs(namespaces) : userNs(backup.namespaces)), ...added])].filter(allowed)
    const chosen = picked.filter(allowed)
    const validName = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name.trim())
    const add = () => { const n = name.trim(); if (!validName) return; setAdded(a => [...a, n]); setPicked(p => [...new Set([...p, n])]); setName('') }
    const ready = (mode === 'missing' || chosen.length) && (mode !== 'replace' || confirm.trim() === String(clusterName).trim())
    return (
        <Dialog title="Restore a volume backup" subtitle={`${backup.name} · ${fmt(backup.started)}`} icon={RotateCcw} tone={mode === 'replace' ? 'danger' : 'warn'} busy={busy} onClose={onClose}
            footer={<>
                <button onClick={onClose} disabled={busy} className="kz-btn-ghost !py-2 !text-xs">Cancel</button>
                <button onClick={() => onRestore({ namespaces: chosen, mode })} disabled={busy || !ready}
                    className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-white text-xs font-black disabled:opacity-40 ${mode === 'replace' ? 'bg-red-600 hover:bg-red-500' : 'bg-amber-600 hover:bg-amber-500'}`}>
                    {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />} {mode === 'replace' ? 'Delete and restore' : 'Restore'}
                </button>
            </>}>
            {backup.phase === 'PartiallyFailed' && <p className="flex gap-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] p-3 text-xs text-amber-200"><AlertTriangle className="w-4 h-4 shrink-0" /> This backup finished with errors — some data may be missing in it. Restore it as a copy and look first.</p>}
            <div role="radiogroup" aria-label="How to restore" className="space-y-2">
                {MODES.map(([k, Icon, t, d]) => {
                    const off = k === 'replace' && backup.phase !== 'Completed'
                    return (
                        <label key={k} className={`flex gap-3 rounded-xl border p-3 ${off ? 'opacity-50' : 'cursor-pointer'} ${mode === k ? (k === 'replace' ? 'border-red-500/40 bg-red-500/[0.05]' : 'border-emerald-500/40 bg-emerald-500/[0.05]') : 'border-white/10'}`}>
                            <input type="radio" name="vr-mode" checked={mode === k} disabled={off} onChange={() => setMode(k)} className="mt-1" />
                            <span className="text-xs"><span className="text-white font-bold flex items-center gap-1"><Icon className="w-3.5 h-3.5" /> {t}</span><span className="text-slate-400">{d}</span></span>
                        </label>
                    )
                })}
            </div>
            <div className="space-y-2">
                <p className={label}>Namespaces</p>
                <NamespacePicker options={options} value={chosen} onChange={setPicked} label="Namespaces to restore" />
                {all && (
                    <div className="flex gap-2">
                        <input className="kz-input !py-1.5 !text-xs" value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add() }} placeholder="A namespace that was deleted since" aria-label="Another namespace" />
                        <button type="button" onClick={add} disabled={!validName} className="kz-btn-ghost !py-1.5 !text-xs">Add</button>
                    </div>
                )}
                <p className="text-[11px] text-slate-400">{chosen.length ? `Restores ${chosen.join(', ')}.` : mode === 'missing' ? 'Nothing picked = everything in the backup.' : 'Pick at least one namespace.'}</p>
            </div>
            {mode === 'replace' && (
                <label className="block text-xs text-slate-400 space-y-1">Type <span className="font-mono text-white">{clusterName}</span> to confirm
                    <input value={confirm} onChange={e => setConfirm(e.target.value)} className={input} autoComplete="off" />
                </label>
            )}
            {failed && <p role="alert" className="text-xs text-red-300 break-words">{failed}</p>}
        </Dialog>
    )
}
