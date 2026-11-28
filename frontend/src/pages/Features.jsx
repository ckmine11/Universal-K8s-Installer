import { useState, useEffect, useCallback } from 'react'
import { Navigate } from 'react-router-dom'
import { ToggleLeft, Loader2, AlertTriangle } from 'lucide-react'
import { apiFetch, useAuth } from '../context/AuthContext'
import { useToast } from '../components/ToastProvider'
import PageHeader from '../components/ui/PageHeader'
import { setFeatures } from '../config/features'

// Server features (Super Admin only): which features this server offers at all,
// or follow the KUBEEZ_FEATURES / KUBEEZ_FEATURES_DEFAULT environment variables.
// Workspaces do not switch features — the plan decides who may use them.
const json = async (res) => { const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || `Request failed (${res.status})`); return d }

export default function Features() {
    const { user } = useAuth()
    const { toast } = useToast()
    const [list, setList] = useState(null)
    const [error, setError] = useState(null)
    const [busy, setBusy] = useState(null)
    const isRoot = user?.role === 'superadmin'
    const load = useCallback(async () => {
        try {
            setList((await json(await apiFetch('/api/features/platform'))).features); setError(null)
            const d = await json(await apiFetch('/api/features'))
            setFeatures(d.enabled, d.features)
        } catch (e) { setError(e.message) }
    }, [])
    useEffect(() => { if (isRoot) load() }, [isRoot, load])
    if (!isRoot) return <Navigate to="/" replace />
    const put = async (key, value) => {
        setBusy(key)
        try { await json(await apiFetch('/api/features/platform', { method: 'PUT', body: JSON.stringify({ [key]: value }) })); toast({ title: 'Server setting saved', type: 'success' }); await load() }
        catch (e) { toast({ title: 'Not changed', message: e.message, type: 'error' }) } finally { setBusy(null) }
    }
    const groups = (list || []).reduce((m, f) => { (m[f.group] ||= []).push(f); return m }, {})

    return (
        <div className="max-w-4xl mx-auto space-y-5">
            <PageHeader eyebrow="Platform" title="Server features" icon={ToggleLeft} description="What this server offers to every workspace. A feature that is on here works for each workspace whose plan includes it (Free sees Pro features with an upgrade prompt)." />
            {error && <p className="flex items-center gap-1.5 text-sm text-red-300"><AlertTriangle className="w-4 h-4" />{error}</p>}
            {!list && !error && <Loader2 className="w-5 h-5 animate-spin text-blue-400" />}
            {Object.entries(groups).map(([group, items]) => (
                <section key={group} className="kz-card p-5 space-y-2">
                    <h2 className="text-sm font-semibold text-white">{group}</h2>
                    <ul className="divide-y divide-white/[0.06]">{items.map(f => (
                        <li key={f.key} className="flex flex-wrap items-center gap-3 py-2.5">
                            <div className="flex-1 min-w-[220px]">
                                <p className="text-sm text-white">{f.label}
                                    {f.plan && f.plan !== 'free' && <span className="ml-2 rounded-md border border-amber-400/30 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">Pro</span>}
                                    {f.background && <span className="ml-2 text-[10px] text-slate-500">runs in the background</span>}</p>
                                <p className="text-[11px] text-slate-400">{f.description}</p>
                            </div>
                            {busy === f.key && <Loader2 className="w-3 h-3 animate-spin text-slate-400" />}
                            <select className="kz-input !w-auto !py-1 !text-[11px]" aria-label={`${f.label} on the server`} disabled={!!busy}
                                value={f.saved === null || f.saved === undefined ? 'default' : f.saved ? 'on' : 'off'}
                                onChange={e => put(f.key, e.target.value === 'default' ? null : e.target.value === 'on')}>
                                <option value="default">From environment ({f.available ? 'on' : 'off'})</option><option value="on">On</option><option value="off">Off</option>
                            </select>
                        </li>
                    ))}</ul>
                </section>
            ))}
        </div>
    )
}
