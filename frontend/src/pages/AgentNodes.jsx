import { useState, useEffect, useCallback, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useAuth, apiFetch } from '../context/AuthContext'
import { can } from '../config/permissions'
import { useToast } from '../components/ToastProvider'
import PageHeader from '../components/ui/PageHeader'
import CopyButton from '../components/ui/CopyButton'
import LoadError from '../components/ui/LoadError'
import { Plus, Wifi, WifiOff, Trash2, Loader2, RefreshCw, Shield, AlertTriangle, Rocket, Terminal, X, CheckCircle2, ArrowUpCircle, Hourglass, Network, Lock } from 'lucide-react'

// Gateway agents: a small program in a private network that connects out to
// KubeEZ, so servers there can be installed and managed without opening a port.
const STATUS = {
    online: ['Online', Wifi, 'text-emerald-300', '!text-emerald-300 !border-emerald-400/30 !bg-emerald-500/10'],
    offline: ['Offline', WifiOff, 'text-red-300', '!text-red-300 !border-red-400/30 !bg-red-500/10'],
    pending: ['Waiting to connect', Hourglass, 'text-amber-300', '!text-amber-300 !border-amber-400/30 !bg-amber-500/10']
}
const OS = [['linux', 'Linux / macOS'], ['windows', 'Windows']]
const thisOs = () => /win/i.test(navigator.userAgentData?.platform || navigator.platform || '') ? 'windows' : 'linux'
const since = (iso) => {
    if (!iso) return 'never'
    const s = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 1000))
    return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} days ago`
}

async function call(url, opts) {
    const res = await apiFetch(url, opts)
    const d = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`)
    return d
}

// The command to run on the machine, for its operating system
function InstallCommand({ cmd }) {
    const [os, setOs] = useState(thisOs)
    const text = os === 'windows' ? cmd.installCommandWindows : cmd.installCommandLinux
    return (
        <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
                <div className="flex gap-1 rounded-xl border border-white/[0.07] bg-white/[0.02] p-1" role="group" aria-label="Operating system of that machine">
                    {OS.map(([k, l]) => <button key={k} type="button" aria-pressed={os === k} onClick={() => setOs(k)} className={`rounded-lg px-3 py-1 text-xs font-semibold ${os === k ? 'bg-blue-500/20 text-white' : 'text-slate-400 hover:text-white'}`}>{l}</button>)}
                </div>
                <span className="flex-1" />
                <CopyButton text={text} label="Copy command" className="kz-btn-primary !py-1.5 !text-xs" />
            </div>
            <pre className="max-h-32 overflow-auto rounded-xl border border-white/[0.07] bg-black/40 p-3 font-mono text-[11px] leading-relaxed text-slate-200 whitespace-pre-wrap break-all">{text}</pre>
            <p className="text-[11px] text-slate-500">Paste it into {os === 'windows' ? 'PowerShell — as Administrator, so the agent also starts at boot' : 'a terminal — with sudo, so the agent also starts at boot'}. Safe to run again: it replaces the running agent.</p>
            {cmd.insecure && <p className="flex items-start gap-1.5 rounded-xl border border-amber-400/25 bg-amber-500/[0.07] p-2.5 text-[11px] text-amber-100"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-300" />{cmd.insecure}</p>}
        </div>
    )
}

function Troubleshoot() {
    const code = 'rounded bg-black/30 px-1 py-0.5 font-mono text-[11px] text-slate-200 break-all'
    return (
        <details className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-xs text-slate-400">
            <summary className="cursor-pointer font-semibold text-slate-300 hover:text-white">It does not connect — what to check</summary>
            <ol className="mt-2 ml-4 list-decimal space-y-1.5 leading-relaxed">
                <li>The command must end with <b className="text-slate-200">[SUCCESS]</b>. If it stopped with an error, the error says what is missing.</li>
                <li>That machine must reach <b className="text-slate-200">{window.location.host}</b> from inside (outbound). Nothing is opened towards it.</li>
                <li>Behind a company proxy on Linux / macOS, run <code className={code}>export HTTPS_PROXY=http://proxy:port</code> first. Windows uses its system proxy by itself.</li>
                <li>The agent's log says why: Linux <code className={code}>journalctl -u kubeez-agent -n 30</code> or <code className={code}>~/.kubeez-agent/agent.log</code>, macOS <code className={code}>~/.kubeez-agent/agent.log</code>, Windows <code className={code}>%USERPROFILE%\.kubeez-agent\agent.log</code></li>
            </ol>
        </details>
    )
}

const Step = ({ n, done, title, children }) => (
    <li className="relative flex gap-3">
        <span className={`mt-0.5 w-6 h-6 shrink-0 rounded-full border text-[11px] font-semibold flex items-center justify-center ${done ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300' : 'border-blue-400/40 bg-blue-500/15 text-blue-200'}`}>{done ? <CheckCircle2 className="w-3.5 h-3.5" /> : n}</span>
        <div className="flex-1 min-w-0 space-y-2"><p className="text-sm font-semibold text-white">{title}</p>{children}</div>
    </li>
)

// Name it → run the command → it shows "Online" by itself
function AddAgent({ agents, onCreated, onClose }) {
    const { toast } = useToast()
    const [label, setLabel] = useState('')
    const [busy, setBusy] = useState(false)
    const [made, setMade] = useState(null)
    const online = !!made && agents.some(a => a.agentId === made.agentId && a.status === 'online')
    const create = async (e) => {
        e.preventDefault(); if (busy) return
        setBusy(true)
        try {
            setMade(await call('/api/agent/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: label.trim() || undefined }) }))
            onCreated()
        } catch (err) { toast({ title: 'Agent not added', message: err.message, type: 'error' }) } finally { setBusy(false) }
    }
    return (
        <section className="kz-card p-5 sm:p-6 space-y-5" aria-label="Add a gateway agent">
            <div className="flex items-start gap-3">
                <div className="flex-1">
                    <h2 className="text-base font-semibold text-white">{made ? `Connect "${made.label}"` : 'Add a gateway agent'}</h2>
                    <p className="mt-0.5 text-xs text-slate-400">Any Linux, macOS or Windows machine in the same network as your servers will do. It connects out to KubeEZ over an encrypted tunnel — you open no ports.</p>
                </div>
                {onClose && <button type="button" onClick={onClose} className="kz-btn-ghost !p-2" aria-label="Close"><X className="w-4 h-4" /></button>}
            </div>
            <ol className="space-y-5">
                <Step n={1} done={!!made} title="Give it a name">
                    {made ? <p className="text-xs text-slate-400">{made.label}</p> : (
                        <form onSubmit={create} className="flex flex-wrap gap-2">
                            <input className="kz-input flex-1 min-w-[200px] max-w-md" value={label} onChange={e => setLabel(e.target.value)} maxLength={60} placeholder="e.g. office-gateway (optional)" aria-label="Agent name" autoFocus={!!onClose} />
                            <button type="submit" disabled={busy} className="kz-btn-primary">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Terminal className="w-4 h-4" />} Get the command</button>
                        </form>
                    )}
                </Step>
                <Step n={2} done={online} title="Run one command on that machine">
                    {made ? <InstallCommand cmd={made} /> : <p className="text-xs text-slate-500">You get a command to copy — it installs the agent as a service.</p>}
                </Step>
                <Step n={3} done={online} title={online ? 'Connected' : 'KubeEZ shows it online'}>
                    {online
                        ? <div className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-400/25 bg-emerald-500/[0.06] p-3 text-xs text-emerald-200"><CheckCircle2 className="w-4 h-4" /><span className="flex-1 min-w-[200px]">"{made.label}" is online. KubeEZ now reaches the servers in its network.</span><Link to="/install" className="kz-btn-primary !py-1.5 !text-xs"><Rocket className="w-3.5 h-3.5" /> Deploy a cluster</Link></div>
                        : made
                            ? <><p className="flex items-center gap-2 text-xs text-slate-300" role="status"><Loader2 className="w-4 h-4 animate-spin text-amber-300" /> Waiting for the agent — this changes by itself once it connects.</p><Troubleshoot /></>
                            : <p className="text-xs text-slate-500">Then deploy a cluster as usual: SSH goes through the agent by itself.</p>}
                </Step>
            </ol>
            {made && <button type="button" onClick={() => { setMade(null); setLabel('') }} className="text-xs text-blue-300 hover:underline">Add another agent</button>}
        </section>
    )
}

function AgentCard({ agent, canManage, lastOnline, onChanged }) {
    const { toast } = useToast()
    const [cmd, setCmd] = useState(null)          // install / reconnect commands (same token)
    const [open, setOpen] = useState(false)
    const [confirm, setConfirm] = useState(false)
    const [removing, setRemoving] = useState(false)
    const [label, Icon, tone, chip] = STATUS[agent.status] || STATUS.offline

    const toggle = async () => {
        if (open) return setOpen(false)
        setOpen(true)
        if (cmd) return
        try { setCmd(await call(`/api/agent/${agent.agentId}/install-command`)) }
        catch (err) { toast({ title: 'Could not load the command', message: err.message, type: 'error' }); setOpen(false) }
    }
    const remove = async () => {
        setRemoving(true)
        try {
            await call(`/api/agent/${agent.agentId}`, { method: 'DELETE' })
            toast({ title: 'Agent removed', message: agent.label, type: 'success' }); onChanged()
        } catch (err) { toast({ title: 'Agent not removed', message: err.message, type: 'error' }); setConfirm(false) } finally { setRemoving(false) }
    }

    return (
        <li className="kz-card p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-3">
                <span className="w-10 h-10 shrink-0 rounded-xl border border-white/[0.09] bg-white/[0.03] flex items-center justify-center"><Icon className={`w-[18px] h-[18px] ${tone}`} /></span>
                <div className="flex-1 min-w-[180px]">
                    <h3 className="text-sm font-semibold text-white break-words">{agent.label}</h3>
                    <p className="text-[11px] text-slate-500">{agent.status === 'online' ? 'Connected now' : agent.status === 'pending' ? 'Never connected yet' : `Last seen ${since(agent.lastSeen)}`}{agent.createdAt ? ` · added ${new Date(agent.createdAt).toLocaleDateString()}` : ''}{agent.ownerUsername ? ` by ${agent.ownerUsername}` : ''} · <span className="font-mono" title={agent.agentId}>{agent.agentId.slice(0, 8)}</span></p>
                </div>
                <span className={`kz-chip ${chip}`}>{label}</span>
                {canManage && <>
                    <button type="button" onClick={toggle} aria-expanded={open} className="kz-btn-ghost !py-1.5 !text-xs"><Terminal className="w-3.5 h-3.5" /> {open ? 'Hide command' : agent.status === 'online' ? 'Reinstall' : 'Install command'}</button>
                    <button type="button" onClick={() => setConfirm(c => !c)} className="p-2 rounded-lg text-slate-500 hover:text-red-300 hover:bg-red-500/10" aria-label={`Remove ${agent.label}`} title="Remove"><Trash2 className="w-4 h-4" /></button>
                </>}
            </div>

            {agent.outdated && <p className="flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] p-3 text-xs text-amber-100"><ArrowUpCircle className="w-4 h-4 shrink-0 text-amber-300" /><span><b>An older version of the agent.</b> It works for SSH, but not for everything newer (clusters added with a kubeconfig, host key checks). {canManage ? 'Use Reinstall on that machine — same agent, no new token.' : 'Ask an admin to reinstall it.'}</span></p>}
            {agent.status === 'offline' && <p className="flex items-start gap-2 text-xs text-slate-400"><AlertTriangle className="w-4 h-4 shrink-0 text-red-300" /><span>It reconnects by itself as soon as its machine is up and online. If it was removed from that machine, run the install command there again — same agent, no new token.</span></p>}
            {agent.status === 'pending' && !open && <p className="text-xs text-slate-400">Run its install command on a machine in your network.</p>}
            {open && (cmd ? <div className="border-t border-white/5 pt-4 space-y-3"><InstallCommand cmd={cmd} />{agent.status !== 'online' && <Troubleshoot />}</div> : <p className="flex items-center gap-2 text-xs text-slate-400"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading the command…</p>)}

            {confirm && (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-red-400/25 bg-red-500/[0.06] p-3 text-xs text-red-100" role="alertdialog" aria-label={`Remove ${agent.label}?`}>
                    <span className="flex-1 min-w-[220px]"><b>Remove "{agent.label}"?</b> The agent stops for good on its machine.{lastOnline ? ' It is your only agent online: KubeEZ then no longer reaches the clusters in its network, and a job running through it fails.' : agent.status === 'online' ? ' A job running through it fails.' : ''}</span>
                    <button type="button" onClick={() => setConfirm(false)} disabled={removing} className="kz-btn-ghost !py-1.5 !text-xs">Cancel</button>
                    <button type="button" onClick={remove} disabled={removing} className="kz-btn !py-1.5 !text-xs !text-white bg-red-600 hover:bg-red-500">{removing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />} Remove</button>
                </div>
            )}
        </li>
    )
}

export default function AgentNodes() {
    const { user } = useAuth()
    const canManage = can(user?.role, 'agent:manage')
    const [agents, setAgents] = useState(null)
    const [error, setError] = useState(null)
    const [refreshing, setRefreshing] = useState(false)
    const [adding, setAdding] = useState(false)
    const seq = useRef(0)

    const load = useCallback(async ({ silent = false } = {}) => {
        const mine = ++seq.current
        if (!silent) setRefreshing(true)
        try {
            const d = await call('/api/agent/list')
            if (!Array.isArray(d)) throw new Error('unexpected answer')
            if (mine === seq.current) { setAgents(d); setError(null) }
        } catch (e) { if (mine === seq.current) setError(e.message) } finally { if (!silent) setRefreshing(false) }
    }, [])
    useEffect(() => { load() }, [load])

    // the list keeps itself fresh: every 3 s while an agent is about to connect, else every 15 s;
    // not while the tab is in the background (it catches up when it is shown again)
    const pending = !!agents?.some(a => a.status === 'pending')
    useEffect(() => {
        const tick = () => { if (!document.hidden) load({ silent: true }) }
        const t = setInterval(tick, pending ? 3000 : 15000)
        document.addEventListener('visibilitychange', tick)
        return () => { clearInterval(t); document.removeEventListener('visibilitychange', tick) }
    }, [pending, load])

    const count = (s) => (agents || []).filter(a => a.status === s).length
    const online = count('online')
    const sorted = [...(agents || [])].sort((a, b) => ['online', 'offline', 'pending'].indexOf(a.status) - ['online', 'offline', 'pending'].indexOf(b.status) || String(a.label).localeCompare(String(b.label)))
    // the same panel stays open from "no agents" until its agent is online
    const first = agents?.length === 0 && canManage
    const showAdd = canManage && (adding || first)
    useEffect(() => { if (first) setAdding(true) }, [first])

    return (
        <div className="max-w-5xl mx-auto space-y-6">
            <PageHeader icon={Shield} eyebrow="Add & connect" title="Gateway agents"
                description={<>Reach servers in a private network through an outbound tunnel — no inbound ports. For servers KubeEZ installs or manages over SSH; an existing cluster uses a <Link to="/connect/agents" className="underline">connection agent</Link> instead.</>}
                actions={<>
                    <button type="button" onClick={() => load()} disabled={refreshing} className="kz-btn-ghost" aria-label="Refresh"><RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} /></button>
                    {canManage && agents?.length > 0 && !showAdd && <button type="button" onClick={() => setAdding(true)} className="kz-btn-primary"><Plus className="w-4 h-4" /> Add agent</button>}
                </>} />

            {error && <LoadError what={agents ? 'Could not refresh — this may be out of date' : 'Could not load your gateway agents'} error={error} onRetry={() => load()} busy={refreshing} />}
            {!agents && !error && <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-blue-400" aria-label="Loading" /></div>}

            {agents?.length > 0 && (
                <div className="grid grid-cols-3 gap-3">
                    {[['Online', online, 'text-emerald-300'], ['Offline', count('offline'), 'text-red-300'], ['Waiting to connect', count('pending'), 'text-amber-300']].map(([l, n, c]) => (
                        <div key={l} className="kz-card p-4"><p className={`text-2xl font-semibold ${n ? c : 'text-slate-500'}`}>{n}</p><p className="mt-0.5 text-xs text-slate-400">{l}</p></div>
                    ))}
                </div>
            )}

            {showAdd && <AddAgent agents={agents} onCreated={() => load({ silent: true })} onClose={agents.length ? () => setAdding(false) : null} />}

            {online > 0 && !showAdd && (
                <div className="kz-card p-4 flex flex-wrap items-center gap-3">
                    <Network className="w-5 h-5 text-emerald-300 shrink-0" />
                    <p className="flex-1 min-w-[220px] text-sm text-slate-300">KubeEZ reaches the servers in {online === 1 ? 'this network' : 'these networks'}. SSH goes through the agent by itself — there is nothing to set per server.</p>
                    <Link to="/install" className="kz-btn-ghost !text-xs"><Rocket className="w-4 h-4" /> Deploy a cluster</Link>
                </div>
            )}

            {agents?.length > 0 && <ul className="space-y-3" aria-label="Your gateway agents">{sorted.map(a => <AgentCard key={a.agentId} agent={a} canManage={canManage} lastOnline={a.status === 'online' && online === 1} onChanged={() => load({ silent: true })} />)}</ul>}
            {agents?.length === 0 && !canManage && (
                <div className="kz-card p-10 text-center"><Lock className="w-7 h-7 mx-auto text-slate-500" /><p className="mt-3 text-sm text-slate-300">No gateway agents yet</p><p className="mt-1 text-xs text-slate-500">Your role can see agents but not add them — ask an admin of your workspace.</p></div>
            )}
        </div>
    )
}
