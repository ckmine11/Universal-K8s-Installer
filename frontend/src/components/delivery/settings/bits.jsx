import { useState, useEffect, useCallback, useRef, useId } from 'react'
import { Loader2, AlertTriangle, RefreshCw } from 'lucide-react'
import { apiFetch } from '../../../context/AuthContext'
import { useToast } from '../../ToastProvider'
import { useAsk, freezeQuestion } from '../../ui/Dialog'
import LoadError from '../../ui/LoadError'
import FormDialog, { Field } from '../../ui/FormDialog'
import { useList, json } from '../../../utils/useList'

export { FormDialog, Field, useList, json }

// What the tabs of Delivery settings share: saving with a confirmation or a
// freeze override, a section with its list, names read from the cluster.
/**
 * const { send, ask, question } = useActions()   // render {question} once
 * send(url, method, body, done) → the answer, or null when it was not done (said in a toast;
 * with { throws: true } an error is thrown instead — for a dialog that shows it itself).
 * A change freeze (423) asks an admin for the reason and tries again.
 */
export function useActions() {
    const { toast } = useToast()
    const [ask, question] = useAsk()
    const send = useCallback(async (url, method, body, done, { throws = false } = {}) => {
        try {
            const go = async (b) => {
                const r = await apiFetch(url, { method, body: b ? JSON.stringify(b) : undefined })
                const d = await r.json().catch(() => ({}))
                if (r.status === 423 && /you may override/i.test(d.error || '') && !b?.overrideFreeze) {
                    const a = await ask(freezeQuestion(d.error))
                    return a ? go({ ...b, overrideFreeze: a.reason }) : null
                }
                if (r.status === 428) { toast({ title: 'Not done yet', message: 'It runs once a second admin approved it — see Approvals.', type: 'info' }); return null }
                if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`)
                return d
            }
            const d = await go(body)
            if (d && done) toast({ type: 'success', ...(typeof done === 'function' ? done(d) : { title: done }) })
            return d
        } catch (e) {
            if (throws) throw e
            toast({ title: 'Not saved', message: e.message, type: 'error' }); return null
        }
    }, [ask, toast])
    return { send, ask, question }
}

/** One section of the page: its title, what it is for, its list — or why the list is missing. */
export function Section({ Icon, title, hint, list, what, action, children }) {
    const id = useId()
    return (
        <section className="kz-card p-5 space-y-4" aria-labelledby={id}>
            <div className="flex flex-wrap items-start gap-3">
                <Icon className="w-5 h-5 text-blue-300 mt-0.5 shrink-0" />
                <div className="flex-1 min-w-[14rem]"><h2 id={id} className="text-base font-semibold text-white">{title}</h2><p className="text-xs text-slate-400 leading-relaxed max-w-3xl">{hint}</p></div>
                {action}
            </div>
            {list?.error && <LoadError what={`Could not load ${what || 'this list'}`} error={list.error} onRetry={list.reload} busy={list.loading} />}
            {list && !list.data ? (!list.error && <p className="flex items-center gap-2 text-xs text-slate-500"><Loader2 className="w-4 h-4 animate-spin text-blue-400" />Loading…</p>) : children}
        </section>
    )
}
export const Row = ({ children }) => <li className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-xs">{children}</li>
export const Empty = ({ children }) => <li className="rounded-xl border border-dashed border-white/10 p-4 text-xs text-slate-400 leading-relaxed">{children}</li>
export const AddButton = ({ children, ...p }) => <button type="button" className="kz-btn-primary !py-2 !text-xs" {...p}>{children}</button>
export const RowButton = ({ danger, className = '', ...p }) => <button type="button" className={`kz-btn-ghost !py-1.5 !px-2.5 !text-[11px] ${danger ? '!text-red-300' : ''} ${className}`} {...p} />

// What a cluster has now — its namespaces and Helm releases (add-ons left out) —
// read when a form picks the cluster, so names are picked instead of typed.
export function useClusterFacts(...ids) {
    const [facts, setFacts] = useState({})
    const asked = useRef(new Set())
    const read = useCallback((id, again = false) => {
        if (!id || (asked.current.has(id) && !again)) return
        asked.current.add(id)
        setFacts(f => ({ ...f, [id]: { ...f[id], loading: true, error: null } }))
        const get = (u) => apiFetch(u).then(json)
        Promise.allSettled([get(`/api/clusters/${id}/apps/namespaces`), get(`/api/clusters/${id}/apps`)]).then(([n, a]) => setFacts(f => ({
            ...f, [id]: {
                loading: false,
                namespaces: n.status === 'fulfilled' ? n.value.namespaces || [] : [],
                releases: a.status === 'fulfilled' ? (a.value.releases || []).filter(r => !r.addon) : [],
                error: n.status === 'rejected' ? n.reason.message : a.status === 'rejected' ? a.reason.message : null
            }
        })))
    }, [])
    useEffect(() => { ids.forEach(id => read(id)) }, [read, ...ids])   // eslint-disable-line react-hooks/exhaustive-deps
    return [facts, read]
}
/** The charts of a workspace repository (none listed for oci:// registries). */
export function useRepoCharts(id) {
    const [charts, setCharts] = useState({})
    useEffect(() => {
        if (!id || charts[id]) return
        let on = true
        apiFetch(`/api/delivery/repos/${id}/charts`).then(json).then(d => on && setCharts(c => ({ ...c, [id]: (d.charts || []).map(x => x.name) }))).catch(() => { })
        return () => { on = false }
    }, [id])   // eslint-disable-line react-hooks/exhaustive-deps
    return charts[id] || []
}
/** A text field with suggestions: pick one, or type a name that is not there yet. */
export function Pick({ list, options = [], ...props }) {
    return <><input list={list} autoComplete="off" spellCheck={false} className="kz-input" {...props} /><datalist id={list}>{[...new Set(options)].map(o => <option key={o} value={o} />)}</datalist></>
}
/** "reading the cluster…" / why it could not be read, with a retry. */
export function ClusterNote({ f, onRetry }) {
    if (!f) return null
    if (f.loading) return <p className="sm:col-span-2 flex items-center gap-1 text-[11px] text-slate-500"><Loader2 className="w-3 h-3 animate-spin" />reading the cluster…</p>
    if (f.error) return <p className="sm:col-span-2 flex items-center gap-1 text-[11px] text-amber-200" title={f.error}><AlertTriangle className="w-3 h-3" />could not read the cluster — type the names<button type="button" onClick={onRetry} className="ml-1 p-1 text-blue-300 hover:text-white" aria-label="Read the cluster again"><RefreshCw className="w-3 h-3" /></button></p>
    return null
}
export const releasesIn = (f, ns) => (f?.releases || []).filter(r => !ns || r.namespace === ns).map(r => r.name)
export const ClusterSelect = ({ clusters, ...p }) => <select className="kz-input" {...p}><option value="">Pick a cluster…</option>{clusters.map(c => <option key={c.id} value={c.id}>{c.clusterName || c.id}</option>)}</select>
export const RepoSelect = ({ repos, ...p }) => <select className="kz-input" {...p}><option value="">{repos.length ? 'Pick a repository…' : 'No repository yet — add one first'}</option>{repos.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
export const EnvSelect = ({ envs, first = 'Pick an environment…', ...p }) => <select className="kz-input" {...p}><option value="">{first}</option>{envs.map(e => <option key={e.id} value={e.id}>{e.name} ({e.clusterName}/{e.namespace})</option>)}</select>

const TEXT_KEY = /(tag|version|sha|digest|revision|commit)$/i
/**
 * "image.tag=1.10, replicas=3" → { "image.tag": "1.10", replicas: 3 }
 * Tags and versions stay text (1.10 is not 1.1); a number is only what reads back the same.
 * skipEmpty: "image.tag=" is left out instead of set to nothing.
 */
export function parseSet(text, { skipEmpty = false } = {}) {
    const out = {}
    for (const part of String(text || '').split(',').map(s => s.trim()).filter(Boolean)) {
        const i = part.indexOf('=')
        if (i < 1) throw new Error(`"${part}" — write it as key=value, e.g. image.tag=1.4.2`)
        const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim()
        if (!v && skipEmpty) continue
        out[k] = TEXT_KEY.test(k) ? v : v === 'true' ? true : v === 'false' ? false : /^-?\d/.test(v) && String(Number(v)) === v ? Number(v) : v
    }
    return out
}
