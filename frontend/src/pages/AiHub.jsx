import { useState, useEffect, useRef, useCallback } from 'react'
import { useParams, useSearchParams, Link, Navigate } from 'react-router-dom'
import { Sparkles, Send, Loader2, Wand2, Coins, History, Bot, Server, Square, RotateCcw, MessageSquarePlus, HeartPulse, ListTree, GraduationCap, AlertTriangle, ArrowRight, Plug } from 'lucide-react'
import { apiFetch, useAuth } from '../context/AuthContext'
import { can, kubeLevel } from '../config/permissions'
import { PageTitle } from '../components/ui/PageHeader'
import CopyButton from '../components/ui/CopyButton'
import LoadError from '../components/ui/LoadError'
import YamlStudio from '../components/ai/YamlStudio'
import Advisor from '../components/ai/Advisor'
import WhatChanged from '../components/ai/WhatChanged'
import FixPreview, { actionLabel } from '../components/ai/FixPreview'
import Markdown from '../components/ai/Markdown'
import ChatYaml, { yamlBlocksOf } from '../components/ai/ChatYaml'
import { useAiReady, AiNotice } from '../components/ai/AiReady'
import { useChat, openChat, sendChat, stopChat, clearChat } from '../components/ai/chatStore'
import { clusterState } from '../utils/clusterStatus'
import { readLastCluster } from '../utils/lastCluster'

// The AI section of the sidebar: Ask AI (chat about your clusters, in English,
// Hindi or Hinglish; answers in English) and the per-cluster AI tools with a cluster picker.
const TOOLS = {
    create: { title: 'Create YAML', icon: Wand2, description: 'Describe what you want — KubeEZ AI writes the YAML, checks it, dry-runs it on the cluster; Apply can be undone.' },
    advisor: { title: 'Advisor', icon: Coins, description: 'Security and cost advice for every workload of a cluster.' },
    changes: { title: 'What changed', icon: History, description: 'Everything that changed on a cluster — by KubeEZ and inside Kubernetes. The first place to look when something breaks.' }
}
const STARTERS = [
    [HeartPulse, 'Health', 'text-emerald-300', ['How is everything?', 'Which pods are failing?', 'Check the crashing pod']],
    [ListTree, 'Look up', 'text-sky-300', ['How many namespaces are there?', 'Show my nodes', 'What changed in the last 6h?']],
    [GraduationCap, 'Hinglish or anything else', 'text-violet-300', ['sab theek hai?', 'kya problem hai', 'What is a DaemonSet?']]
]
const FOLLOW_UPS = ['Show its logs', 'How do I fix it?', 'incidents', 'why 1', 'What changed in the last 6h?']

// links in what was typed become clickable; nothing else is interpreted
function Linkified({ text }) {
    return String(text).split(/(https?:\/\/\S+)/g).map((p, i) => /^https?:\/\//.test(p)
        ? <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="text-blue-300 hover:underline break-all">{p}</a> : p)
}

const Avatar = () => <span className="mt-0.5 hidden sm:flex w-7 h-7 shrink-0 items-center justify-center rounded-lg border border-violet-400/25 bg-violet-500/10"><Sparkles className="w-3.5 h-3.5 text-violet-300" /></span>
const AI_BOX = 'min-w-0 max-w-full rounded-2xl rounded-tl-md border border-white/[0.07] bg-white/[0.03] px-4 py-3 text-sm leading-relaxed text-slate-200'

function Answer({ m, question, onRetry, busy, manage }) {
    if (m.failed) return (
        <div className={`${AI_BOX} !border-amber-400/25 !bg-amber-500/[0.06]`} role="alert">
            <p className="flex items-start gap-2 text-amber-100"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-300" /><span className="break-words min-w-0">{m.text}</span></p>
            {onRetry && <button type="button" onClick={onRetry} disabled={busy} className="kz-btn-ghost !py-1.5 !text-xs mt-2"><RotateCcw className="w-3.5 h-3.5" /> Try again</button>}
        </div>
    )
    return (
        <div className={AI_BOX}>
            <Markdown text={m.text} />
            {yamlBlocksOf(m.text).map((y, k) => <ChatYaml key={k} yaml={y} question={question} />)}
            {m.needsAi && manage && <div className="mt-2"><Link to="/ai/settings" className="kz-btn-primary !py-1.5 !text-xs inline-flex"><Plug className="w-3.5 h-3.5" /> Connect AI</Link></div>}
            {m.fix && <div className="mt-3">{m.fix.canAct
                ? <FixPreview clusterId={m.fix.clusterId} spec={m.fix.spec} />
                : <p className="text-[11px] text-slate-500">Suggested fix: {actionLabel(m.fix.spec)} — someone who may act on incidents and has "Ask & apply" AI access can apply it.</p>}</div>}
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                <CopyButton text={m.text} ariaLabel="Copy this answer" className="inline-flex items-center gap-1 hover:text-white" />
                {m.engine && <span>{m.engine.provider}{m.engine.model ? ` · ${m.engine.model}` : ''}</span>}
            </div>
        </div>
    )
}

function AskAi() {
    const { user } = useAuth()
    // every answer comes from the AI connected to the workspace — none yet: connect one first
    const ai = useAiReady('chat')
    const { msgs, busy, live } = useChat()
    const [text, setText] = useState('')
    const box = useRef(null), input = useRef(null)
    const follow = useRef(true)   // stay at the newest text — unless the person scrolled up to read
    const userKey = user?.id || user?.username
    const manage = can(user?.role, 'ai:manage')
    useEffect(() => { openChat(userKey) }, [userKey])
    useEffect(() => { if (window.matchMedia?.('(pointer: fine)').matches) input.current?.focus() }, [])   // (a phone's keyboard stays closed)
    useEffect(() => { const b = box.current; if (b && follow.current && (msgs.length || busy)) b.scrollTop = b.scrollHeight }, [msgs, live, busy])
    useEffect(() => { const t = input.current; if (t) { t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight + 2, 180)}px` } }, [text])

    const ask = async (q) => {
        if (busy || ai.blocked || !String(q).trim()) return
        follow.current = true
        const answer = await sendChat(q)
        if (answer?.needsAi) ai.setNone()
    }
    const submit = (e) => { e?.preventDefault(); if (busy || ai.blocked || !text.trim()) return; const q = text; setText(''); ask(q) }
    const last = msgs.at(-1)
    const chip = 'rounded-lg border border-white/10 px-2.5 py-1 text-[11px] text-slate-400 hover:text-white hover:border-white/20 disabled:opacity-40'

    return (
        <div className="space-y-3">
            <AiNotice state={ai.state}>Ask AI answers through the AI connected to this workspace, with live data from your clusters.</AiNotice>
            <div className="kz-card flex flex-col h-[calc(100dvh-310px)] min-h-[400px] lg:h-[calc(100dvh-250px)] lg:min-h-[440px] overflow-hidden">
                <div className="flex items-center gap-2 border-b border-white/[0.07] px-4 py-2.5 text-xs text-slate-400">
                    <span className={`w-2 h-2 rounded-full ${ai.state === 'ready' ? 'bg-emerald-400' : ai.blocked ? 'bg-amber-400' : 'bg-slate-500'}`} />
                    <span className="flex-1 min-w-0 truncate">{ai.engine ? <>Answers by <b className="font-semibold text-slate-200">{ai.engine.name}</b>{ai.engine.model ? <span className="font-mono text-slate-500"> · {ai.engine.model}</span> : ''}</> : ai.state === 'off' ? 'KubeEZ AI is off' : ai.state === 'none' ? 'No AI connected' : 'KubeEZ AI'} <span className="hidden sm:inline text-slate-500">· reads your clusters live · changes nothing by itself</span></span>
                    {msgs.length > 0 && <button type="button" onClick={() => { clearChat(); input.current?.focus() }} className="kz-btn-ghost !py-1 !px-2.5 !text-xs" title="The AI forgets this conversation"><MessageSquarePlus className="w-3.5 h-3.5" /> New chat</button>}
                </div>

                <div ref={box} onScroll={e => { const b = e.currentTarget; follow.current = b.scrollHeight - b.scrollTop - b.clientHeight < 80 }} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4" role="log" aria-live="polite" aria-busy={busy}>
                    {!msgs.length && !busy && (
                        <div className="mx-auto max-w-3xl py-6 sm:py-8">
                            <div className="text-center">
                                <Bot className="w-9 h-9 mx-auto text-violet-300" />
                                <h2 className="mt-3 text-lg font-semibold text-white">What do you want to know?</h2>
                                <p className="mt-1 text-sm text-slate-400">Ask in English, हिन्दी or Hinglish — answers are in clear English, from what runs in your clusters right now.</p>
                            </div>
                            <div className="mt-6 grid gap-3 md:grid-cols-3">
                                {STARTERS.map(([Icon, title, tone, list]) => (
                                    <div key={title} className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3">
                                        <p className="flex items-center gap-1.5 px-1 pb-2 text-xs font-semibold text-slate-300"><Icon className={`w-3.5 h-3.5 ${tone}`} /> {title}</p>
                                        <div className="space-y-1">{list.map(q => (
                                            <button key={q} type="button" onClick={() => ask(q)} disabled={ai.blocked} className="group flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-slate-300 hover:bg-white/5 hover:text-white disabled:opacity-40 disabled:pointer-events-none">
                                                <span className="flex-1">{q}</span><ArrowRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-70" />
                                            </button>
                                        ))}</div>
                                    </div>
                                ))}
                            </div>
                            <p className="mt-5 text-center text-[11px] text-slate-500">Name a pod or app to have its logs and events read (“web-2 ka log check karo”). You only see what your role may see; a fix runs only after you preview and apply it.</p>
                        </div>
                    )}
                    {msgs.map((m, i) => m.who === 'me'
                        ? <div key={i} className="flex justify-end"><div className="max-w-[85%] rounded-2xl rounded-tr-md bg-blue-500/20 px-4 py-2.5 text-sm leading-relaxed text-white whitespace-pre-wrap break-words"><Linkified text={m.text} /></div></div>
                        : <div key={i} className="flex justify-start gap-2.5 sm:pr-10"><Avatar /><Answer m={m} question={msgs[i - 1]?.text} busy={busy} manage={manage} onRetry={i === msgs.length - 1 && msgs[i - 1]?.who === 'me' ? () => ask(msgs[i - 1].text) : null} /></div>)}
                    {busy && (
                        <div className="flex justify-start gap-2.5 sm:pr-10"><Avatar />
                            <div className={AI_BOX}>
                                {live?.partial
                                    ? <><Markdown text={live.partial} /><span className="inline-block w-2 h-4 align-middle bg-violet-300/70 animate-pulse ml-0.5" aria-hidden="true" /></>
                                    : <span className="flex items-center gap-2 text-xs text-slate-400"><Loader2 className="w-4 h-4 animate-spin text-violet-300" /> {live?.stage || 'Reading your clusters…'}</span>}
                            </div>
                        </div>
                    )}
                    {!busy && last?.who === 'me' && (
                        <div className="flex flex-wrap items-center justify-end gap-2 text-[11px] text-slate-500">This question has no answer yet.
                            <button type="button" onClick={() => ask(last.text)} disabled={ai.blocked} className={chip}><RotateCcw className="inline w-3 h-3 mr-1" />Ask again</button></div>
                    )}
                </div>

                <div className="border-t border-white/[0.07] p-3 space-y-2">
                    {msgs.length > 0 && <div className="flex flex-wrap gap-1.5">{FOLLOW_UPS.map(x => <button type="button" key={x} onClick={() => ask(x)} disabled={busy || ai.blocked} className={chip}>{x}</button>)}</div>}
                    <form onSubmit={submit} className="flex items-end gap-2">
                        <textarea ref={input} rows={1} className="kz-input flex-1 resize-none" value={text} onChange={e => setText(e.target.value)} maxLength={2000} disabled={ai.blocked}
                            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e) }}
                            placeholder={ai.blocked ? (ai.state === 'off' ? 'KubeEZ AI is turned off' : 'Connect an AI model first') : 'Ask anything…  e.g. web-2 ka log check karo'} aria-label="Ask KubeEZ AI" />
                        {busy
                            ? <button type="button" onClick={stopChat} className="kz-btn-ghost" aria-label="Stop waiting for the answer" title="Stop"><Square className="w-4 h-4" /></button>
                            : <button type="submit" disabled={!text.trim() || ai.blocked} className="kz-btn-primary" aria-label="Send"><Send className="w-4 h-4" /></button>}
                    </form>
                    <p className="hidden sm:block text-[10px] text-slate-500">Enter to send · Shift + Enter for a new line · AI can be wrong: check before you act</p>
                </div>
            </div>
        </div>
    )
}

function ClusterTool({ tool }) {
    const { user } = useAuth()
    const [params, setParams] = useSearchParams()
    const [clusters, setClusters] = useState(null)
    const [error, setError] = useState(null)
    const load = useCallback(async () => {
        setError(null)
        try {
            const r = await apiFetch('/api/clusters/list')
            const l = await r.json().catch(() => null)
            if (!r.ok || !Array.isArray(l)) throw new Error(l?.error || `HTTP ${r.status}`)
            // a failed upgrade or "Add nodes" leaves a running cluster; only one that was never installed is left out
            setClusters(l.filter(c => !['failed', 'cancelled', 'installing'].includes(clusterState(c))))
        } catch (e) { setError(e.message) }
    }, [])
    useEffect(() => { load() }, [load])
    if (error) return <LoadError what="Could not load your clusters" error={error} onRetry={load} />
    if (!clusters) return <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-blue-400" /></div>
    if (!clusters.length) return (
        <div className="kz-card p-10 text-center">
            <Server className="w-8 h-8 mx-auto text-slate-500" />
            <p className="mt-3 text-sm text-slate-300">No running cluster yet</p>
            <p className="mt-1 text-xs text-slate-500">This page works on one of your clusters.</p>
            <Link to="/install" className="kz-btn-primary !text-xs mt-4 inline-flex">Deploy a cluster</Link>
        </div>
    )
    const known = (x) => x && clusters.some(c => c.id === x) ? x : null
    const id = known(params.get('cluster')) || known(readLastCluster()?.id) || clusters[0].id
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <Server className="w-4 h-4 text-slate-400" />
                <label className="text-xs text-slate-400" htmlFor="ai-cluster-pick">Cluster</label>
                <select id="ai-cluster-pick" className="kz-input !w-auto max-w-full !py-1.5" value={id} onChange={e => setParams({ cluster: e.target.value }, { replace: true })}>
                    {clusters.map(c => <option key={c.id} value={c.id}>{c.clusterName}{c.k8sVersion ? ` · v${String(c.k8sVersion).replace(/^v/, '')}` : ''}</option>)}
                </select>
                <Link to={`/cluster/${id}`} className="text-xs text-blue-300 hover:underline">Open cluster →</Link>
            </div>
            {tool === 'create' && <YamlStudio key={id} clusterId={id} canEdit={['edit', 'admin'].includes(kubeLevel(user?.role, id)) && can(user?.role, 'ai:apply')} />}
            {tool === 'advisor' && <Advisor key={id} clusterId={id} />}
            {tool === 'changes' && <WhatChanged key={id} clusterId={id} />}
        </div>
    )
}

export default function AiHub() {
    const { tool } = useParams()
    const { user } = useAuth()
    const t = TOOLS[tool]
    // an unknown /ai/… address: Fleet lives at /fleet, anything else is Ask AI
    if (tool && !t) return <Navigate to={tool === 'fleet' ? '/fleet' : '/ai'} replace />
    if (!can(user?.role, 'ai:use') && tool !== 'advisor' && tool !== 'changes') return (
        <div className="max-w-3xl mx-auto kz-card p-6 text-sm text-slate-300">You do not have KubeEZ AI yet. An admin of your workspace can give it to you in Team & Roles → KubeEZ AI.</div>
    )
    return (
        <div className="max-w-7xl mx-auto space-y-5">
            {t ? <PageTitle icon={t.icon} eyebrow="AI" title={t.title} description={t.description} />
                : <PageTitle icon={Sparkles} eyebrow="AI" title="Ask AI" description="Chat about your clusters: what is wrong, why, what changed, what to do — answers from your real cluster data." />}
            {t ? <ClusterTool tool={tool} /> : <AskAi />}
        </div>
    )
}
