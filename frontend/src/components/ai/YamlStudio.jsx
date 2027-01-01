import { useState, useEffect, useCallback, useRef } from 'react'
import { Wand2, Loader2, ShieldCheck, Eye, Play, Undo2, AlertTriangle, XCircle, CheckCircle2, History, Sparkles, Wrench, Info, BadgeCheck, X, RotateCcw, Lightbulb, Boxes, Check } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'
import { useToast } from '../ToastProvider'
import CopyButton from '../ui/CopyButton'
import LoadError from '../ui/LoadError'
import { useAiReady, AiNotice } from './AiReady'
import { aiJob } from './aiJob'
import Feedback from './Feedback'

// AI → Create YAML: describe what you want — the AI connected to the workspace
// writes the YAML (from a draft and the rules KubeEZ gives it); KubeEZ checks and
// fixes it, dry-runs it on the cluster and shows the diff; Apply can be undone.
// what can be asked
const EXAMPLES = [
    ['App from your image', 'ghcr.io/acme/shop:1.4 on port 8080, 3 replicas, ingress host shop.example.com'],
    ['Web server', 'nginx 1.27 with 2 replicas, 64Mi memory and a service on port 80'],
    ['Autoscaling', 'nginx autoscaling 2 to 5 replicas at 70% cpu'],
    ['Database', 'postgres 16 with a 5Gi volume'],
    ['App + database', 'wordpress with mysql'],
    ['Internal cache', 'redis 7 with a 1Gi volume, only reachable inside the namespace'],
    ['Scheduled job', 'a cronjob that runs busybox every night at 2am and prints the date'],
    ['Settings', 'configmap app-config with LOG_LEVEL=info and MODE=prod'],
    ['Expose what runs', 'expose deployment web on nodeport 30080'],
    ['Hinglish', 'ek postgres chahiye 5Gi volume ke saath']
]
// how the YAML came about — the first one is always valid
const METHOD = {
    ai: [Sparkles, (e) => `Written by ${e?.provider || 'your AI'}${e?.model ? ` · ${e.model}` : ''} — checked and fixed by KubeEZ; dry-run it before applying`, 'text-violet-300 border-violet-400/30 bg-violet-500/10'],
    templates: [BadgeCheck, 'Built by KubeEZ from the description — no AI needed, always valid', 'text-emerald-300 border-emerald-400/30 bg-emerald-500/10'],
    'ai-intent': [Sparkles, 'Understood by KubeEZ AI, built by KubeEZ — always valid', 'text-violet-300 border-violet-400/30 bg-violet-500/10'],
    'ai-yaml': [Wrench, 'Written by KubeEZ AI, checked and fixed by KubeEZ — review it', 'text-amber-300 border-amber-400/30 bg-amber-500/10']
}
async function call(url, body) {
    const res = await apiFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) throw Object.assign(new Error(d.error || 'Request failed'), { data: d })
    return d
}

// where you are: describe → review → dry-run → apply
function Steps({ at }) {
    return (
        <ol className="flex flex-wrap items-center gap-x-2 gap-y-2 text-xs" aria-label="Steps">
            {['Describe', 'Review the YAML', 'Dry-run', 'Apply'].map((s, i) => (
                <li key={s} aria-current={i === at ? 'step' : undefined} className={`flex items-center gap-2 ${i === at ? 'text-white font-semibold' : i < at ? 'text-emerald-300' : 'text-slate-500'}`}>
                    {i > 0 && <span className="w-5 sm:w-8 h-px bg-white/10" aria-hidden="true" />}
                    <span className={`w-5 h-5 rounded-full border text-[10px] font-semibold flex items-center justify-center ${i === at ? 'border-violet-400/50 bg-violet-500/20 text-white' : i < at ? 'border-emerald-400/30 bg-emerald-500/10' : 'border-white/10'}`}>{i < at ? <Check className="w-3 h-3" /> : i + 1}</span>{s}
                </li>
            ))}
        </ol>
    )
}

function Problems({ list }) {
    if (!list?.length) return <p className="flex items-center gap-1.5 text-xs text-emerald-300"><CheckCircle2 className="w-3.5 h-3.5" /> All checks passed</p>
    return (
        <ul className="space-y-1">
            {list.map((p, i) => (
                <li key={i} className={`flex items-start gap-1.5 text-xs ${p.level === 'block' ? 'text-red-300' : 'text-amber-200'}`}>
                    {p.level === 'block' ? <XCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />}
                    <span><b>{p.object}</b> — {p.text}</span>
                </li>
            ))}
        </ul>
    )
}

export default function YamlStudio({ clusterId, canEdit }) {
    const { toast } = useToast()
    const [desc, setDesc] = useState('')
    const [ns, setNs] = useState('default')
    const [busy, setBusy] = useState(null)       // 'gen' | 'check' | 'preview' | 'apply'
    const [yaml, setYaml] = useState('')
    const [checked, setChecked] = useState(null) // { problems, blocked, objects }
    const [engine, setEngine] = useState(null)
    const [info, setInfo] = useState(null)        // { method, understood, notes, fixes }
    const [preview, setPreview] = useState(null)
    const [history, setHistory] = useState([])
    const [error, setError] = useState(null)
    const [showExamples, setShowExamples] = useState(true)
    const [historyError, setHistoryError] = useState(null)
    const [edited, setEdited] = useState(false)   // changed by hand: "Write again" asks first
    const [applied, setApplied] = useState(null)  // what was just applied from this YAML
    const [spaces, setSpaces] = useState([])      // the cluster's namespaces, as suggestions
    // written by the AI connected to the workspace — none yet: connect one first
    const ai = useAiReady('chat')
    useEffect(() => {
        let on = true
        apiFetch(`/api/clusters/${clusterId}/apps/namespaces`).then(r => r.ok ? r.json() : null).then(d => { if (on && Array.isArray(d?.namespaces)) setSpaces(d.namespaces) }).catch(() => { })
        return () => { on = false }
    }, [clusterId])
    const run = useRef(0)          // the current "Write YAML" — a cancelled one is ignored when it comes back
    const descBox = useRef(null)

    const loadHistory = useCallback(() => apiFetch(`/api/clusters/${clusterId}/ai-manifests`).then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`); setHistory(d.applied || []); setHistoryError(null) }).catch(e => setHistoryError(e.message)), [clusterId])
    useEffect(() => { loadHistory() }, [loadHistory])

    const generate = async () => {
        if (edited && !window.confirm('Write it again? Your own changes to the YAML are replaced.')) return
        const mine = ++run.current
        setBusy('gen'); setError(null); setPreview(null)
        const { ok, data } = await aiJob('/api/ai/generate-yaml', { clusterId, namespace: ns, description: desc })
        if (mine !== run.current) return   // cancelled meanwhile
        setBusy(null)
        if (!ok) { if (data.code === 'AI_NONE') ai.setNone(); return setError(data.error) }
        setYaml(data.yaml); setShowExamples(false); setEdited(false); setApplied(null); setChecked(data); setEngine(data.engine); setInfo({ method: data.method, understood: data.understood || [], notes: data.notes || [], fixes: data.fixes || [] })
    }
    const cancel = () => { run.current++; setBusy(null) }
    // a new description from scratch: the output and the checks go away
    const startOver = () => {
        run.current++
        setYaml(''); setChecked(null); setEngine(null); setInfo(null); setPreview(null); setError(null); setBusy(null); setDesc(''); setShowExamples(true); setEdited(false); setApplied(null)
        setTimeout(() => descBox.current?.focus(), 0)
    }
    // what was checked or dry-run is exactly this YAML in exactly this namespace — any change: again
    const changed = () => { setPreview(null); setChecked(null); setApplied(null) }
    const check = async (fix = false) => {
        setBusy(fix ? 'fix' : 'check'); setError(null); setPreview(null)
        try {
            const r = await call('/api/ai/check-yaml', { yaml, namespace: ns, fix })
            setChecked(r)
            if (fix) { setYaml(r.yaml); setInfo(i => ({ ...(i || { understood: [], notes: [] }), fixes: r.fixes })); toast({ title: r.fixes.length ? `${r.fixes.length} fix(es) applied` : 'Nothing to fix', type: 'success' }) }
        } catch (e) { setError(e.message) } finally { setBusy(null) }
    }
    const doPreview = async () => {
        setBusy('preview'); setError(null)
        try { const p = await call(`/api/clusters/${clusterId}/ai-manifests/preview`, { yaml, namespace: ns }); setPreview(p); setChecked(p) }
        catch (e) { setError(e.message); if (e.data?.problems) setChecked({ problems: e.data.problems, blocked: true }) } finally { setBusy(null) }
    }
    const apply = async () => {
        setBusy('apply'); setError(null)
        try {
            const r = await call(`/api/clusters/${clusterId}/ai-manifests`, { yaml, namespace: ns, description: desc })
            toast({ title: 'Applied', message: `Created: ${r.created.join(', ') || '—'} · Changed: ${r.changed.join(', ') || '—'}`, type: 'success' })
            setPreview(null); setApplied(r); loadHistory()
        } catch (e) { if (!/approval/i.test(e.message)) setError(e.message); loadHistory() /* a part may have been applied: it is listed, with Undo */ } finally { setBusy(null) }
    }
    const undo = async (m) => {
        if (!window.confirm(`Undo this apply?\n\nDeletes: ${m.created.join(', ') || '—'}\nPuts back: ${m.changed.join(', ') || '—'}`)) return
        try { await call(`/api/clusters/${clusterId}/ai-manifests/${m.id}/undo`); toast({ title: 'Undone', type: 'success' }); setApplied(null); loadHistory() }
        catch (e) { toast({ title: 'Undo failed', message: e.message, type: 'error' }) }
    }

    return (
        <div className="space-y-5">
            <AiNotice state={ai.state}>Create YAML is written by the AI connected to this workspace.</AiNotice>
            <div className="kz-card p-5 space-y-4">
                <Steps at={applied ? 4 : preview?.ok ? 3 : yaml && checked && !checked.blocked ? 2 : yaml ? 1 : 0} />
                <div>
                    <h3 className="text-base font-semibold text-white">What do you want to create?</h3>
                    <p className="mt-0.5 text-xs text-slate-400">Your AI writes the YAML; KubeEZ checks and fixes it — limits, pinned images, health checks, no privileged access. Passwords are filled in by KubeEZ and never sent to the AI.</p>
                </div>
                <textarea ref={descBox} className="kz-input min-h-[70px]" value={desc} onChange={e => setDesc(e.target.value)} maxLength={2000} placeholder="e.g. ghcr.io/acme/shop:1.4 on port 8080, 3 replicas, ingress host shop.example.com" aria-label="What do you want to create?" disabled={busy === 'gen'} />
                <div>
                    <button type="button" onClick={() => setShowExamples(v => !v)} className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 hover:text-white"><Lightbulb className="w-3.5 h-3.5" /> {showExamples ? 'Hide examples' : 'Examples — what you can ask'}</button>
                    {showExamples && (
                        <div className="mt-2 grid sm:grid-cols-2 xl:grid-cols-3 gap-2">
                            {EXAMPLES.map(([title, x]) => (
                                <button key={x} onClick={() => { setDesc(x); setShowExamples(false); descBox.current?.focus() }} className="text-left rounded-xl border border-white/10 px-3 py-2 hover:bg-white/5 hover:border-violet-400/30">
                                    <span className="block text-xs font-semibold text-slate-200">{title}</span>
                                    <span className="block text-[11px] text-slate-500 mt-0.5">{x}</span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>
                <div className="flex flex-wrap items-end gap-3">
                    <div>
                        <label className="kz-label" htmlFor="yaml-ns">Namespace</label>
                        <input id="yaml-ns" list="yaml-ns-list" className="kz-input !w-48 font-mono" value={ns} disabled={!!busy} onChange={e => { setNs(e.target.value.trim()); changed() }} autoComplete="off" />
                        <datalist id="yaml-ns-list">{spaces.map(s => <option key={s} value={s} />)}</datalist>
                    </div>
                    <button onClick={generate} disabled={!!busy || desc.trim().length < 3 || !ns || ai.blocked} className={yaml ? 'kz-btn-ghost' : 'kz-btn-primary'}>{busy === 'gen' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />} {yaml ? 'Write again' : 'Write YAML'}</button>
                    {busy === 'gen' && <button onClick={cancel} className="kz-btn-ghost"><X className="w-4 h-4" /> Cancel</button>}
                    {busy === 'gen' && <span className="text-xs text-slate-500">The AI is writing it… (a model on CPU can take a minute)</span>}
                </div>
                {error && !yaml && <p role="alert" className="flex items-start gap-1.5 text-xs text-red-300"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{error}</p>}
            </div>

            {yaml && (
                <div className="kz-card p-5 space-y-4">
                    <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-white flex-1">YAML <span className="text-xs font-normal text-slate-500">— edit it if you like, then check again</span></h3>
                        <CopyButton text={yaml} />
                        <button onClick={startOver} className="kz-btn-ghost !py-1.5 !text-xs" title="Clear this YAML and write a new description"><RotateCcw className="w-3.5 h-3.5" /> New description</button>
                    </div>
                    {info?.method && METHOD[info.method] && (() => { const [Icon, text, tone] = METHOD[info.method]; return <p className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${tone}`}><Icon className="w-3.5 h-3.5" />{typeof text === 'function' ? text(engine) : text}</p> })()}
                    {checked?.objects?.length > 0 && <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-300"><Boxes className="w-3.5 h-3.5 text-blue-300" /><span className="text-slate-500">Will create:</span>{checked.objects.map((o, i) => <span key={i} className="kz-chip font-mono">{o.kind} {o.name}</span>)}<span className="text-slate-500">in {ns}</span></p>}
                    {info?.understood?.length > 0 && <div className="text-xs text-slate-300"><span className="text-slate-500">Understood: </span>{info.understood.map((u, i) => <span key={i} className="kz-chip mr-1.5 mb-1">{u}</span>)}<span className="block text-[11px] text-slate-500 mt-1">Not what you meant? Change the description (e.g. add "3 replicas", "port 8080", "2Gi volume", "nodeport") and write again.</span></div>}
                    {info?.notes?.length > 0 && <ul className="space-y-1">{info.notes.map((n, i) => <li key={i} className="flex items-start gap-1.5 text-xs text-sky-200"><Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />{n}</li>)}</ul>}
                    {info?.fixes?.length > 0 && <details className="text-xs text-slate-400"><summary className="cursor-pointer hover:text-slate-200">KubeEZ fixed {info.fixes.length} thing(s)</summary><ul className="mt-1 ml-4 list-disc space-y-0.5">{info.fixes.map((f, i) => <li key={i}>{f}</li>)}</ul></details>}
                    <textarea className="kz-input font-mono !text-[12px] min-h-[340px] leading-relaxed" value={yaml} readOnly={!!busy} onChange={e => { setYaml(e.target.value); setEdited(true); changed() }} spellCheck={false} aria-label="YAML" />
                    {checked ? <Problems list={checked.problems} /> : <p className="flex items-center gap-1.5 text-xs text-slate-400"><Info className="w-3.5 h-3.5" /> Changed since the last check — check it again, or dry-run it (that checks it too).</p>}
                    {error && <p role="alert" className="flex items-start gap-1.5 text-xs text-red-300 break-words"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{error}</p>}
                    {applied && <p className="flex items-start gap-1.5 rounded-xl border border-emerald-400/25 bg-emerald-500/[0.06] p-3 text-xs text-emerald-200"><CheckCircle2 className="w-4 h-4 shrink-0" /><span>Applied in <b>{ns}</b> — created {applied.created.join(', ') || 'nothing new'}{applied.changed.length ? `, changed ${applied.changed.join(', ')}` : ''}. You can undo it below for 24 hours.</span></p>}
                    {engine && <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-500"><span>{engine.provider} · {engine.model}</span><Feedback traceId={engine.traceId} /></div>}
                    <div className="flex flex-wrap gap-2">
                        <button onClick={() => check(false)} disabled={!!busy} className="kz-btn-ghost !py-2">{busy === 'check' ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />} Check</button>
                        <button onClick={() => check(true)} disabled={!!busy} className="kz-btn-ghost !py-2" title="Pin images, add resources, health checks and labels, fix units and apiVersions">{busy === 'fix' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wrench className="w-4 h-4" />} Auto-fix</button>
                        <button onClick={doPreview} disabled={!!busy || !canEdit || !ns || checked?.blocked} className={`${preview?.ok || applied ? 'kz-btn-ghost' : 'kz-btn-primary'} !py-2`} title={!canEdit ? 'Needs Kubernetes edit access on this cluster and "Ask & apply" AI access' : ''}>{busy === 'preview' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />} Dry-run on the cluster</button>
                        {preview?.ok && <button onClick={apply} disabled={!!busy} className="kz-btn-primary !py-2">{busy === 'apply' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />} Apply</button>}
                    </div>
                    {!canEdit && <p className="text-[11px] text-slate-500">You can check and copy the YAML; applying needs Kubernetes edit access on this cluster and "Ask & apply" KubeEZ AI access (an admin gives it in Team & Roles).</p>}
                    {preview && (
                        <div className="space-y-2">
                            <p className={`flex items-center gap-1.5 text-xs ${preview.ok ? 'text-emerald-300' : 'text-red-300'}`}>{preview.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />} Dry-run on the cluster {preview.ok ? 'passed' : 'failed'}{preview.existing?.length ? ` — changes existing: ${preview.existing.join(', ')}` : ' — everything is new'}</p>
                            <pre className="max-h-40 overflow-auto rounded-xl border border-white/[0.07] bg-black/40 p-3 text-[11px] text-slate-300 whitespace-pre-wrap">{preview.dryRun}</pre>
                            {preview.diff && <pre className="max-h-72 overflow-auto rounded-xl border border-white/[0.07] bg-black/40 p-3 text-[11px] whitespace-pre-wrap">{preview.diff.split('\n').map((l, i) => <span key={i} className={l.startsWith('+') ? 'text-emerald-300' : l.startsWith('-') ? 'text-red-300' : 'text-slate-500'}>{l}{'\n'}</span>)}</pre>}
                        </div>
                    )}
                </div>
            )}

            {historyError && <LoadError what="Could not load what was applied from here" error={historyError} onRetry={loadHistory} />}
            {history.length > 0 && (
                <div className="kz-card p-5 space-y-3">
                    <h3 className="flex items-center gap-2 text-base font-semibold text-white"><History className="w-4 h-4 text-blue-300" /> Applied from here</h3>
                    <ul className="space-y-2">
                        {history.map(m => (
                            <li key={m.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-xs">
                                <div className="flex-1 min-w-[220px]">
                                    <p className="text-slate-200">{m.description || 'YAML'} {m.status === 'undone' && <span className="kz-chip !text-slate-400 ml-1">undone by {m.undoneBy}</span>}{m.partial && m.status !== 'undone' && <span className="kz-chip !text-amber-300 ml-1">only a part was applied</span>}</p>
                                    <p className="text-slate-500">{new Date(m.at).toLocaleString()} · {m.by} · created {m.created.join(', ') || '—'} · changed {m.changed.join(', ') || '—'}</p>
                                </div>
                                {m.canUndo && canEdit && <button onClick={() => undo(m)} className="kz-btn-ghost !py-1.5 !text-xs"><Undo2 className="w-3.5 h-3.5" /> Undo</button>}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    )
}
