import { useState, useEffect, useCallback, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plug, BellRing, Wallet, FileBadge, Brain, MessageCircle, Coins, BookOpenCheck, GraduationCap, ThumbsUp, ThumbsDown, Bot, Plus, Pencil, Trash2, Loader2, PlugZap, Download, ArrowUp, ArrowDown, X, ShieldCheck, Route, Send, History, Power, CheckCircle2, AlertTriangle, EyeOff, Cloud } from 'lucide-react'
import { apiFetch } from '../../context/AuthContext'
import { useToast } from '../ToastProvider'
import QualityPanel from './QualityPanel'
import RunbooksPanel from './RunbooksPanel'
import ChatOpsPanel from './ChatOpsPanel'
import { McpPanel, AiBomPanel, LearningPanel } from './Phase6Panels'
import Feedback from './Feedback'
import ConnectAi from './ConnectAi'
import Markdown from './Markdown'
import UsagePanel, { AlertsAiPanel } from './UsagePanel'
import LoadError from '../ui/LoadError'

// AI settings: the engines (models) KubeEZ AI may use, which engine does
// which job (with fallbacks), the safety switches, a test box and the log.
const AUTONOMY_INFO = {
    suggest: ['Suggest only', 'AI explains and suggests; it never runs anything.'],
    approve: ['Ask first (recommended)', 'AI may prepare a fix; a person approves before it runs.'],
    auto: ['Auto for low-risk', 'Low-risk fixes (e.g. restart a crashed pod) run on their own; everything else asks first.']
}
const kindIcon = (k) => k === 'ollama' ? Bot : Cloud
const isLocal = (k) => k === 'ollama'   // engines that can download models

async function call(url, opts) {
    const res = await apiFetch(url, opts)
    const d = await res.json().catch(() => ({}))
    if (!res.ok) throw Object.assign(new Error(d.error || 'Request failed'), { data: d })
    return d
}
const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

function Toggle({ on, onChange, label, disabled }) {
    return (
        <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
            className={`relative w-10 h-6 rounded-full transition-colors shrink-0 ${on ? 'bg-blue-500' : 'bg-white/15'} disabled:opacity-40`}>
            <span className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${on ? 'left-5' : 'left-1'}`} />
        </button>
    )
}

function EngineStatus({ e }) {
    if (e.enabled === false) return <span className="kz-chip !text-slate-400">off</span>
    if (e.breaker?.open && e.breaker.account) return <span className="kz-chip !text-red-300" title={e.breaker.reason}>account problem</span>
    if (e.breaker?.open) return <span className="kz-chip !text-red-300" title="It failed 3 times in a row; KubeEZ skips it for 2 minutes and uses the next engine">paused — failing</span>
    if (e.pull?.status === 'downloading') return <span className="kz-chip !text-amber-300"><Loader2 className="w-3 h-3 animate-spin" /> downloading {e.pull.model}</span>
    if (e.pull?.status === 'failed') return <span className="kz-chip !text-red-300" title={e.pull.error}>download failed</span>
    return <span className="kz-chip !text-emerald-300">on</span>
}

function RouteEditor({ data, onSave }) {
    const [routes, setRoutes] = useState(() => Object.fromEntries(Object.keys(data.tasks).map(t => [t, data.routes[t]?.length ? data.routes[t] : []])))
    const [dirty, setDirty] = useState(false)
    const names = Object.fromEntries(data.engines.map(e => [e.id, e.name]))
    const change = (t, list) => { setRoutes(r => ({ ...r, [t]: list })); setDirty(true) }
    const move = (t, i, d) => { const l = [...routes[t]]; const j = i + d; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; change(t, l) }

    return (
        <div className="space-y-3">
            {Object.entries(data.tasks).map(([t, label]) => {
                const list = routes[t]
                const shown = list.length ? list : data.effectiveRoutes[t]
                const unused = data.engines.filter(e => !list.includes(e.id))
                return (
                    <div key={t} className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-sm font-semibold text-white">{label}</div>
                            {!list.length && <span className="text-[11px] text-slate-500">Automatic: every engine, in list order</span>}
                        </div>
                        <ol className="mt-2 flex flex-wrap items-center gap-2">
                            {shown.map((id, i) => (
                                <li key={id} className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-xs ${list.length ? 'border-blue-400/30 bg-blue-500/10 text-white' : 'border-white/10 text-slate-400'}`}>
                                    <span className="text-slate-500">{i === 0 ? 'first' : 'then'}</span> {names[id] || id}
                                    {list.length > 0 && <>
                                        <button type="button" onClick={() => move(t, i, -1)} className="p-0.5 hover:text-blue-300" aria-label="Earlier"><ArrowUp className="w-3 h-3" /></button>
                                        <button type="button" onClick={() => move(t, i, 1)} className="p-0.5 hover:text-blue-300" aria-label="Later"><ArrowDown className="w-3 h-3" /></button>
                                        <button type="button" onClick={() => change(t, list.filter(x => x !== id))} className="p-0.5 hover:text-red-300" aria-label="Remove"><X className="w-3 h-3" /></button>
                                    </>}
                                </li>
                            ))}
                            {unused.length > 0 && (
                                <select className="kz-input !w-auto !py-1 !text-xs" value="" onChange={e => e.target.value && change(t, [...list, e.target.value])} aria-label={`Add an engine to ${label}`}>
                                    <option value="">+ add engine</option>
                                    {unused.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                                </select>
                            )}
                            {list.length > 0 && <button type="button" onClick={() => change(t, [])} className="text-[11px] text-slate-500 hover:text-white underline">automatic</button>}
                        </ol>
                    </div>
                )
            })}
            <div className="flex justify-end">
                <button type="button" disabled={!dirty} onClick={async () => { if (await onSave({ routes })) setDirty(false) }} className="kz-btn-primary">Save routing</button>
            </div>
        </div>
    )
}

function TryIt() {
    const { toast } = useToast()
    const [q, setQ] = useState('A pod is in CrashLoopBackOff. What should I check first?')
    const [busy, setBusy] = useState(false)
    const [r, setR] = useState(null)
    const ask = async () => {
        setBusy(true); setR(null)
        try { setR(await call('/api/ai/ask', json('POST', { question: q }))) }
        catch (e) { setR({ error: e.message, attempts: e.data?.attempts }); if (!e.data?.attempts) toast({ title: 'No answer', message: e.message, type: 'error' }) }
        finally { setBusy(false) }
    }
    return (
        <div className="space-y-3">
            <textarea className="kz-input min-h-[80px]" value={q} onChange={e => setQ(e.target.value)} maxLength={4000} aria-label="Question for KubeEZ AI" />
            <div className="flex items-center gap-3">
                <button type="button" onClick={ask} disabled={busy || q.trim().length < 3} className="kz-btn-primary">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Ask</button>
                {busy && <span className="text-xs text-slate-500">A local model on CPU can take 10–60 seconds…</span>}
            </div>
            {r && (
                <div className={`rounded-2xl border p-4 text-sm ${r.error ? 'border-red-400/25 bg-red-500/[0.05]' : 'border-white/10 bg-white/[0.02]'}`}>
                    {r.error ? <p className="text-red-200 flex items-center gap-2"><AlertTriangle className="w-4 h-4" />{r.error}</p>
                        : <div className="text-slate-200 leading-relaxed"><Markdown text={r.answer} /></div>}
                    <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-slate-500">
                        {r.provider && <span className="kz-chip">{r.provider} · {r.model} · {(r.ms / 1000).toFixed(1)} s</span>}
                        {r.masked > 0 && <span className="kz-chip !text-amber-300"><EyeOff className="w-3 h-3" />{r.masked} secret(s) masked before sending</span>}
                        {(r.attempts || []).filter(a => !a.ok).map((a, i) => <span key={i} className="kz-chip !text-slate-400" title={a.error || a.skipped}>{a.provider}: {a.skipped || 'failed'} → next</span>)}
                    </div>
                    {!r.error && <div className="mt-2"><Feedback traceId={r.traceId} /></div>}
                </div>
            )}
        </div>
    )
}

function Activity() {
    const [list, setList] = useState(null)
    const [error, setError] = useState(null)
    const load = useCallback(() => { setError(null); return call('/api/ai/activity?limit=50').then(d => setList(d.traces || [])).catch(e => setError(e.message)) }, [])
    useEffect(() => { load() }, [load])
    if (error) return <LoadError what="Could not load the activity" error={error} onRetry={load} />
    if (!list) return <Loader2 className="w-5 h-5 animate-spin text-slate-500" />
    if (!list.length) return <p className="text-sm text-slate-500">Nothing yet — questions to KubeEZ AI show up here (with secrets masked).</p>
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-xs">
                <thead className="text-left text-slate-500"><tr><th className="py-2 pr-3">When</th><th className="pr-3">Who</th><th className="pr-3">For</th><th className="pr-3">Engine</th><th className="pr-3">Time</th><th className="pr-3">Rated</th><th>Notes</th></tr></thead>
                <tbody>
                    {list.map(t => (
                        <tr key={t.id} className="border-t border-white/5 text-slate-300 align-top">
                            <td className="py-2 pr-3 whitespace-nowrap">{new Date(t.at).toLocaleString()}</td>
                            <td className="pr-3">{t.user}</td>
                            <td className="pr-3">{t.purpose}</td>
                            <td className="pr-3">{t.ok ? `${t.provider} (${t.model})` : <span className="text-red-300">no answer</span>}</td>
                            <td className="pr-3 whitespace-nowrap">{(t.ms / 1000).toFixed(1)} s</td>
                            <td className="pr-3" title={t.feedback ? `${t.feedback.by}${t.feedback.reason ? ` — ${t.feedback.reason}` : ''}${t.feedback.comment ? `: ${t.feedback.comment}` : ''}` : ''}>{t.feedback ? (t.feedback.rating === 'up' ? <ThumbsUp className="w-3.5 h-3.5 text-emerald-300" /> : <ThumbsDown className="w-3.5 h-3.5 text-red-300" />) : ''}</td>
                            <td className="space-x-1">
                                {t.attempts?.length > 1 && <span className="kz-chip" title={t.attempts.map(a => `${a.provider}: ${a.ok ? 'ok' : a.skipped || a.error}`).join('\n')}>{t.attempts.length} attempts</span>}
                                {t.masked > 0 && <span className="kz-chip !text-amber-300">{t.masked} masked</span>}
                                {t.suspicious && <span className="kz-chip !text-red-300" title={t.injectionHits?.join(', ')}>trick text flagged</span>}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    )
}

// the page in parts: what to set up first comes first
const TABS = [
    ['engines', 'Engines', PlugZap, 'The AI models this workspace uses'],
    ['safety', 'Safety', ShieldCheck, 'What AI may do, and what it may see'],
    ['quality', 'Quality & activity', GraduationCap, 'How good the answers are, and who asked what'],
    ['alerts', 'Alerts & chat', BellRing, 'AI in your alert channels, Telegram and Slack'],
    ['cost', 'Usage & cost', Wallet, 'What AI costs, and the prices the Advisor uses'],
    ['learning', 'Learning', Brain, 'What KubeEZ learned from your fixes and 👍'],
    ['connect', 'MCP & AI-BOM', Plug, 'Use KubeEZ from your AI assistant; the audit list']
]

// a price: saved when it changed; empty or refused goes back to what it was
function PriceInput({ id, label, value, onSave }) {
    const [v, setV] = useState(String(value ?? ''))
    useEffect(() => setV(String(value ?? '')), [value])
    const done = async () => {
        if (!v.trim() || !Number.isFinite(Number(v)) || Number(v) < 0) return setV(String(value ?? ''))
        if (Number(v) !== value && !await onSave(Number(v))) setV(String(value ?? ''))
    }
    return <div><label className="kz-label" htmlFor={id}>{label}</label><input id={id} type="number" min={0} className="kz-input !w-40" value={v} onChange={e => setV(e.target.value)} onBlur={done} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} /></div>
}

const Section = ({ icon: Icon, title, hint, children, right }) => (
    <section className="kz-card p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
                <h3 className="text-base font-semibold text-white flex items-center gap-2"><Icon className="w-4 h-4 text-blue-300" />{title}</h3>
                {hint && <p className="text-xs text-slate-400 mt-1 max-w-2xl leading-relaxed">{hint}</p>}
            </div>
            {right}
        </div>
        {children}
    </section>
)

export default function AiSettings() {
    const { toast } = useToast()
    const [data, setData] = useState(null)
    const [error, setError] = useState(null)
    const [dialog, setDialog] = useState(null)    // null | 'new' | engine
    const [busy, setBusy] = useState(null)        // engine id being tested / pulled
    const [tests, setTests] = useState({})
    const [params, setParams] = useSearchParams()
    const tab = TABS.some(t => t[0] === params.get('tab')) ? params.get('tab') : 'engines'
    const openTab = (t) => setParams(t === 'engines' ? {} : { tab: t }, { replace: true })
    const tabBar = useRef(null)
    const onTabKey = (e) => {
        const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return
        e.preventDefault()
        const i = (TABS.findIndex(t => t[0] === tab) + d + TABS.length) % TABS.length
        openTab(TABS[i][0]); tabBar.current?.children[i]?.focus()
    }

    const load = useCallback(() => call('/api/ai').then(d => { setData(d); setError(null); return d }).catch(e => setError(e.message)), [])
    const [signIn, setSignIn] = useState(null)   // null | 'finishing' — back from "Sign in with OpenRouter"
    useEffect(() => {
        const q = new URLSearchParams(window.location.search)
        const code = q.get('code'), state = q.get('state')
        if (!code || !state) { load(); return }
        window.history.replaceState(null, '', window.location.pathname)   // the code is single-use: off the address bar
        setSignIn('finishing')
        call('/api/ai/openrouter/finish', json('POST', { code, state }))
            .then(async (p) => {
                toast({ title: p.again ? 'OpenRouter signed in again' : 'OpenRouter connected', message: `${p.models} models available — pick the one to use.`, type: 'success' })
                const d = await load()
                const eng = d?.engines.find(e => e.id === p.id)
                if (eng) setDialog(eng)   // straight to the model picker
            })
            .catch(e => { toast({ title: 'OpenRouter sign-in failed', message: e.message, type: 'error' }); load() })
            .finally(() => setSignIn(null))
    }, [load])   // eslint-disable-line react-hooks/exhaustive-deps
    // while a model downloads, keep the list fresh
    const downloading = data?.engines.some(e => e.pull?.status === 'downloading' || ['downloading', 'waiting'].includes(e.state?.status))
    useEffect(() => { if (!downloading) return; const t = setInterval(load, 5000); return () => clearInterval(t) }, [downloading, load])
    const testing = data?.engines.some(e => e.qualityRunning)
    useEffect(() => { if (!testing) return; const t = setInterval(load, 10000); return () => clearInterval(t) }, [testing, load])

    const saveSettings = async (patch, msg) => {
        try { await call('/api/ai/settings', json('PUT', patch)); if (msg) toast({ title: msg, type: 'success' }); await load(); return true }
        catch (e) { toast({ title: 'Not saved', message: e.message, type: 'error' }); return false }
    }
    const test = async (e) => {
        setBusy(e.id)
        try { const r = await call(`/api/ai/providers/${e.id}/test`, { method: 'POST' }); setTests(t => ({ ...t, [e.id]: r })) }
        catch (err) { setTests(t => ({ ...t, [e.id]: { ok: false, detail: err.message } })) } finally { setBusy(null) }
    }
    const pull = async (e) => {
        const model = window.prompt('Which model should this engine download? (e.g. qwen2.5:3b, llama3.2:3b)', e.model || 'qwen2.5:3b')
        if (!model) return
        try { await call(`/api/ai/providers/${e.id}/pull`, json('POST', { model })); toast({ title: 'Download started', message: `${model} — this can take a few minutes.`, type: 'success' }); load() }
        catch (err) { toast({ title: 'Download not started', message: err.message, type: 'error' }) }
    }
    const remove = async (e) => {
        if (!window.confirm(e.signedIn ? `Sign out of OpenRouter in KubeEZ?\n\nKubeEZ forgets the key. To cancel the key itself: openrouter.ai → Settings → API Keys.` : `Remove the AI engine "${e.name}"?`)) return
        try { await call(`/api/ai/providers/${e.id}`, { method: 'DELETE' }); load() } catch (err) { toast({ title: 'Not removed', message: err.message, type: 'error' }) }
    }
    const toggleEngine = async (e, enabled) => {
        try { await call(`/api/ai/providers/${e.id}`, json('PUT', { enabled })); load() } catch (err) { toast({ title: 'Not saved', message: err.message, type: 'error' }) }
    }

    if (signIn === 'finishing') return <div className="kz-card p-10 flex flex-col items-center gap-3 text-sm text-slate-300"><Loader2 className="w-6 h-6 animate-spin text-violet-300" />Connecting your OpenRouter account…</div>
    if (error && !data) return <LoadError what="Could not load the AI settings" error={error} onRetry={load} />
    if (!data) return <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-blue-400" /></div>

    const active = data.engines.filter(e => e.enabled !== false)
    return (
        <div className="space-y-5">
            {error && <LoadError what="Could not refresh — this may be out of date" error={error} onRetry={load} />}
            <section className="kz-card p-5">
                <div className="flex flex-wrap items-center gap-4">
                    <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-600 flex items-center justify-center"><Bot className="w-5 h-5 text-white" /></div>
                    <div className="flex-1 min-w-[220px]">
                        <h2 className="text-base font-semibold text-white">KubeEZ AI is {data.enabled ? 'on' : 'off'} for this workspace</h2>
                        <p className="text-xs text-slate-400">{!data.enabled ? 'Nobody can ask it anything until you turn it on again.' : active.length ? <>Questions go to <b className="text-slate-200">{active.find(e => e.id === data.effectiveRoutes?.chat?.[0])?.name || active[0].name}</b> first{active.length > 1 ? `, then ${active.length - 1} more if it does not answer` : ''}. Secrets are masked before any model sees the data.</> : 'Connect an AI below — KubeEZ has no model of its own. Secrets are masked before any model sees the data.'}</p>
                    </div>
                    <Toggle on={data.enabled} label="KubeEZ AI on" onChange={v => saveSettings({ enabled: v }, v ? 'KubeEZ AI is on' : 'KubeEZ AI is off')} />
                </div>
            </section>

            <div ref={tabBar} role="tablist" aria-label="AI settings" onKeyDown={onTabKey} className="flex gap-1 overflow-x-auto rounded-2xl border border-white/[0.07] bg-white/[0.02] p-1">
                {TABS.map(([k, l, Icon, hint]) => (
                    <button key={k} type="button" role="tab" id={`ai-tab-${k}`} aria-selected={tab === k} aria-controls="ai-tab-panel" tabIndex={tab === k ? 0 : -1} title={hint} onClick={() => openTab(k)}
                        className={`flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold whitespace-nowrap transition ${tab === k ? 'bg-blue-500/20 text-white' : 'text-slate-400 hover:text-white hover:bg-white/5'}`}><Icon className="w-3.5 h-3.5" /> {l}</button>
                ))}
            </div>

            <div id="ai-tab-panel" role="tabpanel" aria-labelledby={`ai-tab-${tab}`} className="space-y-5">
            {tab === 'engines' && <>
            <Section icon={PlugZap} title="Engines" hint="Any AI you like: a cloud one with your own key, or a model on your own machine (Ollama, LM Studio, vLLM…). With two engines, the second answers when the first is down."
                right={<button onClick={() => setDialog('new')} className="kz-btn-primary"><Plus className="w-4 h-4" /> Connect AI</button>}>
                {!data.engines.length && <div className="rounded-2xl border border-dashed border-white/15 p-8 text-center"><PlugZap className="w-7 h-7 mx-auto text-violet-300" /><p className="mt-2 text-sm font-semibold text-white">No AI connected yet</p><p className="mx-auto mt-1 max-w-md text-xs text-slate-400">Ask AI answers through the AI you connect here, with live data from your clusters.</p><button type="button" onClick={() => setDialog('new')} className="kz-btn-primary !text-xs mt-4"><Plus className="w-4 h-4" /> Connect AI</button></div>}
                <div className="grid md:grid-cols-2 gap-3">
                    {data.engines.map(e => {
                        const Icon = kindIcon(e.kind)
                        const t = tests[e.id]
                        return (
                            <div key={e.id} className="min-w-0 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4 space-y-3">
                                <div className="flex items-start gap-3">
                                    <Icon className="w-5 h-5 text-blue-300 mt-0.5" />
                                    <div className="flex-1 min-w-0">
                                        <div className="text-sm font-semibold text-white truncate">{e.name}</div>
                                        <div className="text-[11px] text-slate-500 truncate">{(data.presets || []).find(p => p.id === e.preset)?.label || data.kinds[e.kind]?.label}{e.offline || isLocal(e.kind) ? ' · offline' : ' · cloud'}{e.viaClusterName ? ` · through cluster ${e.viaClusterName}` : ''} · <span className="font-mono">{e.model || 'default model'}</span>{e.signedIn ? ' · signed in' : e.hasKey ? ' · key saved' : ''}</div>
                                    </div>
                                    <EngineStatus e={e} />
                                    {<Toggle on={e.enabled !== false} label={`${e.name} on`} onChange={v => toggleEngine(e, v)} />}
                                </div>
                                {e.breaker?.open && e.breaker.account && <p className="rounded-lg border border-red-400/25 bg-red-500/[0.06] px-2.5 py-1.5 text-[11px] text-red-200 leading-relaxed"><AlertTriangle className="inline w-3.5 h-3.5 mr-1" />The provider refused: {e.breaker.reason} KubeEZ skips this engine for 30 minutes and uses the next one. Fix it at the provider (add credits, a new key or plan), then click <b>Test</b>.</p>}
                                <div className="flex flex-wrap gap-1.5 text-[11px]">
                                    {e.qualityError && (!e.quality || e.qualityError.at > e.quality.at) ? <span className="kz-chip !text-red-300" title={e.qualityError.error}><GraduationCap className="w-3 h-3" />could not test — the provider refused</span> : e.quality ? <span className={`kz-chip ${e.quality.score >= 80 ? '!text-emerald-300' : e.quality.score >= 60 ? '!text-amber-300' : '!text-red-300'}`} title="The last quality test (Quality & activity)"><GraduationCap className="w-3 h-3" />{e.quality.score}/100</span> : e.qualityRunning ? <span className="kz-chip !text-blue-300"><Loader2 className="w-3 h-3 animate-spin" />quality test running</span> : <span className="kz-chip !text-slate-500">not tested yet</span>}
                                    {e.quality && e.quality.score < 60 && !e.quality.stale && <span className="kz-chip !text-red-300" title="It failed many of the 16 test cases"><AlertTriangle className="w-3 h-3" />answers may be wrong — try a bigger model</span>}
                                    {e.newModels > 0 && <button type="button" onClick={() => setDialog(e)} className="kz-chip !text-fuchsia-200 hover:!border-fuchsia-300/50" title="Models the provider added in the last 14 days">{e.newModels} new model{e.newModels > 1 ? 's' : ''}</button>}
                                    {e.quality?.stale && <span className="kz-chip !text-amber-300">model changed — test again</span>}
                                    {e.feedback && e.feedback.up + e.feedback.down >= 5 && e.feedback.rate < 60 && <span className="kz-chip !text-red-300" title={Object.entries(e.feedback.reasons).map(([k, v]) => `${k}: ${v}`).join(', ')}><ThumbsDown className="w-3 h-3" />members marked {100 - e.feedback.rate}% of its answers wrong</span>}
                                </div>
                                {e.queue?.busy > 0 && <p className="text-[11px] text-slate-500">Answering now{e.queue.waiting ? ` · ${e.queue.waiting} waiting` : ''}</p>}
                                {t && <p className={`text-[11px] flex items-center gap-1.5 ${t.ok ? 'text-emerald-300' : 'text-red-300'}`}>{t.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}{t.detail}{t.ms != null ? ` (${t.ms} ms)` : ''}</p>}
                                <div className="flex flex-wrap gap-2">
                                    <button onClick={() => test(e)} disabled={busy === e.id} className="kz-btn-ghost !py-1.5 !text-xs">{busy === e.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PlugZap className="w-3.5 h-3.5" />} Test</button>
                                    {isLocal(e.kind) && <button onClick={() => pull(e)} disabled={e.pull?.status === 'downloading'} className="kz-btn-ghost !py-1.5 !text-xs"><Download className="w-3.5 h-3.5" /> Download model</button>}
                                    {<button onClick={() => setDialog(e)} className="kz-btn-ghost !py-1.5 !text-xs"><Pencil className="w-3.5 h-3.5" /> Model & settings</button>}
                                    {<button onClick={() => remove(e)} className="kz-btn-ghost !py-1.5 !text-xs hover:!text-red-300"><Trash2 className="w-3.5 h-3.5" /> {e.signedIn ? 'Sign out' : 'Remove'}</button>}
                                </div>
                            </div>
                        )
                    })}
                </div>
            </Section>

            {data.engines.length > 1 && (
                <Section icon={Route} title="Routing" hint="For each job, the engines to try in order. Each engine gets a time limit and one retry; one that keeps failing is paused for 2 minutes and the next engine answers.">
                    <RouteEditor key={JSON.stringify(data.routes) + data.engines.length} data={data} onSave={(p) => saveSettings(p, 'Routing saved')} />
                </Section>
            )}

            {data.engines.length > 0 && (
                <Section icon={Send} title="Try it" hint="Ask anything — it goes through the same routing, masking and fallbacks as the real features.">
                <TryIt />
            </Section>
            )}
            </>}

            {tab === 'safety' && <Section icon={ShieldCheck} title="Safety">
                <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4">
                    <Power className={`w-5 h-5 ${data.actionsEnabled ? 'text-emerald-300' : 'text-red-300'}`} />
                    <div className="flex-1 min-w-[220px]">
                        <div className="text-sm font-semibold text-white">AI actions {data.actionsEnabled ? 'allowed' : 'stopped'}</div>
                        <p className="text-xs text-slate-400">The kill switch. Off = AI can only explain; nothing it suggests can run until you switch it back on.</p>
                    </div>
                    <Toggle on={data.actionsEnabled} label="AI actions allowed" onChange={v => saveSettings({ actionsEnabled: v }, v ? 'AI actions allowed again' : 'All AI actions stopped')} />
                </div>
                <div>
                    <label className="kz-label">When AI suggests a fix</label>
                    <div className="grid md:grid-cols-3 gap-2">
                        {data.autonomyLevels.map(a => (
                            <button type="button" key={a} onClick={() => saveSettings({ autonomy: a }, 'Saved')}
                                className={`text-left rounded-xl border px-3 py-2.5 transition ${data.autonomy === a ? 'border-blue-400/60 bg-blue-500/10' : 'border-white/10 hover:bg-white/5'}`}>
                                <div className="text-xs font-semibold text-white">{AUTONOMY_INFO[a][0]}</div>
                                <div className="text-[11px] text-slate-400 mt-0.5">{AUTONOMY_INFO[a][1]}</div>
                            </button>
                        ))}
                    </div>
                </div>
                <div className="grid md:grid-cols-2 gap-3">
                    <div className="flex items-center gap-3 rounded-xl border border-white/[0.07] p-3">
                        <div className="flex-1"><div className="text-xs font-semibold text-white">Mask e-mail addresses</div><div className="text-[11px] text-slate-500">Passwords, tokens and keys are always masked.</div></div>
                        <Toggle on={data.maskEmails} label="Mask e-mail addresses" onChange={v => saveSettings({ maskEmails: v })} />
                    </div>
                    <div className="flex items-center gap-3 rounded-xl border border-white/[0.07] p-3">
                        <div className="flex-1"><div className="text-xs font-semibold text-white">Mask IP addresses</div><div className="text-[11px] text-slate-500">Hides IPs from models (answers get less specific).</div></div>
                        <Toggle on={data.maskIps} label="Mask IP addresses" onChange={v => saveSettings({ maskIps: v })} />
                    </div>
                </div>
            </Section>}

            {tab === 'quality' && <>
            {data.engines.length > 0 ? (
                <Section icon={GraduationCap} title="Quality" hint="Test your engines on real-looking Kubernetes failures and compare them — so a weak model or a worse new version never goes unnoticed.">
                    <QualityPanel settings={data} onRoutesSaved={load} />
                </Section>
            ) : <Section icon={GraduationCap} title="Quality"><p className="text-sm text-slate-400">Connect an AI first — then its answers can be tested here. <button type="button" onClick={() => openTab('engines')} className="text-blue-300 hover:underline">Engines</button></p></Section>}

            <Section icon={History} title="Activity" hint="The last questions and which engine answered. Prompts are stored masked; API keys are never stored here.">
                <Activity />
            </Section>
            </>}

            {tab === 'alerts' && <>
            <Section icon={BellRing} title="AI in alerts" hint="The connected AI in your alert channels: the likely cause and fix under each new alert, and a daily or weekly digest.">
                <AlertsAiPanel data={data} save={saveSettings} />
            </Section>

            <Section icon={MessageCircle} title="ChatOps" hint="Ask KubeEZ from your Telegram or Slack alert channel — ask in English, हिन्दी or Hinglish — answers are always in English.">
                <ChatOpsPanel channels={data.chatops || []} onChanged={load} />
            </Section>
            </>}

            {tab === 'cost' && <>
            <Section icon={Wallet} title="Usage & cost" hint="Tokens and cost per AI engine, and a monthly budget for this workspace.">
                <UsagePanel data={data} save={saveSettings} />
            </Section>

            <Section icon={Coins} title="Cost prices" hint="What a CPU core and a GiB of memory cost you a month — the Advisor uses them to estimate savings.">
                <div className="flex flex-wrap items-end gap-3">
                    <div><label className="kz-label" htmlFor="rate-cur">Currency</label><select id="rate-cur" className="kz-input !w-24" value={data.costRates?.currency || '₹'} onChange={e => saveSettings({ costRates: { ...data.costRates, currency: e.target.value } }, 'Saved')}>{['₹', '$', '€', '£'].map(c => <option key={c}>{c}</option>)}</select></div>
                    <PriceInput id="rate-cpu" label="Per CPU core / month" value={data.costRates?.cpu} onSave={v => saveSettings({ costRates: { ...data.costRates, cpu: v } }, 'Saved')} />
                    <PriceInput id="rate-mem" label="Per GiB memory / month" value={data.costRates?.memGb} onSave={v => saveSettings({ costRates: { ...data.costRates, memGb: v } }, 'Saved')} />
                </div>
            </Section>
            </>}

            {tab === 'learning' && <>
            <Section icon={BookOpenCheck} title="Runbooks" hint="Fixes KubeEZ learned: what really made a problem go away on a workload. They are offered first next time; proven restarts can run by themselves.">
                <RunbooksPanel autonomy={data.autonomy} />
            </Section>

            <Section icon={Brain} title="Learning" hint="KubeEZ AI gets better from your 👍 — without training a model.">
                <LearningPanel />
            </Section>
            </>}

            {tab === 'connect' && <>
            <Section icon={Plug} title="MCP — use KubeEZ from your AI assistant" hint="Personal tokens for Claude Code, Claude Desktop, Cursor and other MCP clients.">
                <McpPanel />
            </Section>

            <Section icon={FileBadge} title="AI-BOM" hint="The bill of materials of KubeEZ AI: models with digests, prompts, where data goes, safety controls.">
                <AiBomPanel />
            </Section>
            </>}
            </div>

            {dialog && <ConnectAi data={data} initial={dialog === 'new' ? null : dialog} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); load() }} />}
        </div>
    )
}
