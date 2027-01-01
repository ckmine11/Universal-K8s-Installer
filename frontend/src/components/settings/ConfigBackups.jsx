import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Database, Loader2, Check, X, Shield, RefreshCw, Download, RotateCcw, AlertTriangle, Users } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'
import { useToast } from '../ToastProvider'
import { useList, json } from '../../utils/useList'
import LoadError from '../ui/LoadError'
import ProLock from '../ui/ProLock'
import Dialog from '../ui/Dialog'

const KEPT = ['Cluster name, labels and creation date', 'Kubernetes version and network plugin', 'Nodes: address, host name, user name', 'SSH credentials of the nodes (encrypted)', 'The list of installed add-ons']
const NOT_KEPT = ['Pods, deployments and other workloads', 'Volumes and databases', 'Kubernetes secrets and config maps', 'The state of the cluster (etcd)']

function DiffRow({ sym, color, name, detail }) {
    return <li className="flex items-start gap-2 text-xs rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2"><span className={`font-bold ${color} w-3`}>{sym}</span><span className="min-w-0 break-words"><b className="text-white">{name}</b> <span className="text-slate-400">— {detail}</span></span></li>
}

function RestoreDialog({ file, onClose, onDone }) {
    const { toast } = useToast()
    const preview = useList(`/api/health/backups/preview?filename=${encodeURIComponent(file.filename)}`)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const p = preview.data
    const same = p && !p.counts.added && !p.counts.changed && !p.counts.removed
    const restore = async () => {
        setBusy(true); setError('')
        try {
            await json(await apiFetch('/api/health/backups/restore', { method: 'POST', body: JSON.stringify({ filename: file.filename }) }))
            toast({ title: 'Restored', message: `Your cluster records are as they were on ${new Date(file.created).toLocaleString()}.`, type: 'success' })
            onDone()
        } catch (e) { setError(e.message); setBusy(false) }
    }
    return (
        <Dialog title="Restore this backup?" subtitle={`${new Date(file.created).toLocaleString()} · ${file.filename}`} icon={RotateCcw} tone="warn" busy={busy} onClose={onClose} footer={<>
            <button type="button" onClick={onClose} disabled={busy} className="kz-btn-ghost !py-2 !text-xs">Cancel</button>
            <button type="button" onClick={restore} disabled={busy || !p || same} className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}Restore</button>
        </>}>
            {preview.error ? <LoadError what="Could not compare it with what you have now" error={preview.error} onRetry={preview.reload} busy={preview.loading} />
                : !p ? <p className="flex items-center gap-2 text-xs text-slate-400"><Loader2 className="w-4 h-4 animate-spin" /> Comparing with what you have now…</p>
                    : same ? <p className="text-sm text-emerald-300">Nothing would change — your clusters are as in this backup.</p> : (<>
                        <p className="text-xs text-slate-400">This changes only KubeEZ's records, not the clusters themselves:</p>
                        <ul className="space-y-1.5 max-h-60 overflow-y-auto">
                            {p.added.map((c, i) => <DiffRow key={`a${i}`} sym="+" color="text-emerald-400" name={c.clusterName} detail={`comes back (${c.nodeCount} nodes, ${c.k8sVersion})`} />)}
                            {p.changed.map((c, i) => <DiffRow key={`c${i}`} sym="~" color="text-blue-400" name={c.to.clusterName} detail={`set back: ${c.from.nodeCount} → ${c.to.nodeCount} nodes, ${c.to.addons.length} add-ons`} />)}
                            {p.removed.map((c, i) => <DiffRow key={`r${i}`} sym="−" color="text-red-400" name={c.clusterName} detail={`removed from KubeEZ — it was added after this backup (${c.nodeCount} nodes)`} />)}
                        </ul>
                        <p className="flex items-start gap-2 text-[11px] text-slate-400"><Shield className="w-3.5 h-3.5 shrink-0 text-emerald-300" />What you have now is backed up first, so you can go back.</p>
                    </>)}
            {error && <p role="alert" className="flex items-start gap-1.5 rounded-xl border border-red-400/25 bg-red-500/[0.06] p-3 text-xs text-red-200"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{error}</p>}
        </Dialog>
    )
}

function Backups() {
    const { toast } = useToast()
    const { data, error, loading, reload } = useList('/api/health/backups')
    const [busy, setBusy] = useState('')
    const [restore, setRestore] = useState(null)
    const b = data?.backupSystem
    const mine = b?.covers?.mine, others = b?.covers?.others || []
    const create = async () => {
        setBusy('create')
        try { await json(await apiFetch('/api/health/backups', { method: 'POST' })); toast({ title: 'Backup created', message: 'It is at the top of the list.', type: 'success' }); await reload() }
        catch (e) { toast({ title: 'No backup was made', message: e.message, type: 'error' }) }
        setBusy('')
    }
    const download = async (filename) => {
        setBusy(filename)
        try {
            const res = await apiFetch(`/api/health/backups/download?filename=${encodeURIComponent(filename)}`)
            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'The download failed')
            const url = URL.createObjectURL(await res.blob())
            const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove()
            setTimeout(() => URL.revokeObjectURL(url), 1000)
        } catch (e) { toast({ title: 'Not downloaded', message: e.message, type: 'error' }) }
        setBusy('')
    }
    if (!b) return error ? <LoadError what="Could not load the backups" error={error} onRetry={reload} busy={loading} /> : <p className="flex items-center gap-2 py-10 justify-center text-sm text-slate-500"><Loader2 className="w-5 h-5 animate-spin text-blue-400" />Loading the backups…</p>
    return (
        <div className="space-y-5">
            {restore && <RestoreDialog file={restore} onClose={() => setRestore(null)} onDone={() => { setRestore(null); reload() }} />}
            {error && <LoadError what="Could not refresh the backups" error={error} onRetry={reload} busy={loading} />}
            <section className="kz-card p-5 space-y-4">
                <div className="flex flex-wrap items-start gap-3">
                    <Database className="w-5 h-5 text-blue-300 mt-0.5" />
                    <div className="flex-1 min-w-[14rem]"><h2 className="text-base font-semibold text-white">Backups of your cluster records</h2>
                        <p className="text-xs text-slate-400">Once a day, and when you press the button. {b.stats.totalBackups} kept, {Number(b.stats.totalSizeMB) < 0.1 ? 'under 0.1' : b.stats.totalSizeMB} MB. Credentials in them are encrypted.</p></div>
                    <button type="button" onClick={reload} disabled={loading} className="kz-btn-ghost !py-2 !px-2.5" aria-label="Refresh"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /></button>
                    <button type="button" onClick={create} disabled={!!busy || mine?.length === 0} className="kz-btn-primary !py-2 !text-xs">{busy === 'create' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />} Back up now</button>
                </div>
                {mine && <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-xs text-slate-300 space-y-1">
                    <p>{mine.length ? <>Your backups hold the {mine.length} cluster{mine.length > 1 ? 's' : ''} you added: <b className="text-white">{mine.slice(0, 8).join(', ')}{mine.length > 8 ? ` and ${mine.length - 8} more` : ''}</b>.</> : 'You have not added a cluster yourself, so there is nothing to back up here.'}</p>
                    {others.map(o => <p key={o.username} className="flex items-start gap-1.5 text-amber-200"><Users className="w-3.5 h-3.5 mt-0.5 shrink-0" />{o.clusters.slice(0, 6).join(', ')}{o.clusters.length > 6 ? '…' : ''}: added by {o.username}, so only in their backups.</p>)}
                </div>}
                {b.recentBackups.length ? (
                    <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.07]">{b.recentBackups.map(x => (
                        <li key={x.filename} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3 text-xs">
                            <div className="flex-1 min-w-[12rem]"><p className="text-sm font-semibold text-white">{new Date(x.created).toLocaleString()}</p><p className="font-mono text-[11px] text-slate-500 break-all">{x.filename} · {x.size}</p></div>
                            <button type="button" onClick={() => download(x.filename)} disabled={!!busy} className="kz-btn-ghost !py-1.5 !text-[11px]">{busy === x.filename ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />} Download</button>
                            <button type="button" onClick={() => setRestore(x)} className="kz-btn-ghost !py-1.5 !text-[11px]"><RotateCcw className="w-3 h-3" /> Restore…</button>
                        </li>
                    ))}</ul>
                ) : <p className="rounded-xl border border-dashed border-white/10 p-4 text-xs text-slate-400">No backup yet.</p>}
            </section>
            <section className="kz-card p-5">
                <h2 className="text-base font-semibold text-white">What is in them</h2>
                <div className="mt-3 grid sm:grid-cols-2 gap-4 text-xs text-slate-300">
                    {[['Kept', KEPT, Check, 'text-emerald-300'], ['Not kept', NOT_KEPT, X, 'text-slate-500']].map(([t, list, Icon, tone]) => (
                        <div key={t}><h3 className="kz-label">{t}</h3><ul className="space-y-1.5">{list.map(i => <li key={i} className="flex items-start gap-2"><Icon className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${tone}`} />{i}</li>)}</ul></div>
                    ))}
                </div>
                <p className="mt-4 text-xs text-slate-400">To back up what runs inside a cluster — etcd, volumes and databases — open the cluster and use its <b className="text-slate-200">Backups</b> tab. <Link to="/" className="text-blue-300 hover:underline">Your clusters</Link></p>
            </section>
        </div>
    )
}

export default function ConfigBackups({ allowed }) {
    return allowed ? <Backups /> : <ProLock title="Daily config backups">Your cluster records are saved every day and can be restored in one step — with a comparison first, and a backup of what you have now.</ProLock>
}
