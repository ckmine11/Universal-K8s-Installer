import { useState, useEffect, useCallback } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth, apiFetch } from '../context/AuthContext'
import { can } from '../config/permissions'
import { useToast } from '../components/ToastProvider'
import { PageTitle } from '../components/ui/PageHeader'
import {
    Server, Plus, Wifi, WifiOff, Clock, Copy, Check,
    Trash2, Loader2, RefreshCw, Shield, AlertTriangle,
    Terminal, ChevronRight, Activity, Info, Rocket, Zap, ArrowRight, Lock, RotateCcw
} from 'lucide-react'

// ─── Status Badge ─────────────────────────────────────────────────
function StatusBadge({ status }) {
    const styles = {
        online: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20 shadow-[0_0_12px_rgba(16,185,129,0.1)]',
        offline: 'text-rose-400 bg-rose-500/10 border-rose-500/20',
        pending: 'text-amber-400 bg-amber-500/10 border-amber-500/20'
    }
    const icons = {
        online: <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />,
        offline: <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />,
        pending: <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
    }
    return (
        <span className={`flex items-center gap-1.5 text-xs font-black uppercase tracking-widest px-3 py-1 rounded-full border ${styles[status] || styles.offline}`}>
            {icons[status] || icons.offline}
            {status}
        </span>
    )
}

// ─── Copy Button ──────────────────────────────────────────────────
function CopyButton({ text, className = '' }) {
    const [copied, setCopied] = useState(false)
    const copy = () => {
        navigator.clipboard.writeText(text)
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
    }
    return (
        <button
            onClick={copy}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/5 text-slate-300 text-xs font-bold transition-all active:scale-95 ${className}`}
        >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied!' : 'Copy'}
        </button>
    )
}

// ─── Prerequisite Info Banner ─────────────────────────────────────
function PrerequisiteBanner() {
    return (
        <div className="kz-card relative overflow-hidden rounded-3xl p-6 mb-8">
            <div className="relative flex items-start gap-4">
                <div className="p-2.5 rounded-2xl border border-white/10 bg-[#15151c] shadow-[inset_0_1px_0_rgba(255,255,255,.08)] shrink-0 mt-0.5">
                    <Info className="w-5 h-5 text-blue-300" />
                </div>
                <div>
                    <h3 className="text-[15px] font-semibold text-white mb-1.5">
                        Your servers are in a private network? Start here.
                    </h3>
                    <p className="text-sm text-slate-400 leading-relaxed mb-4">
                        Hosted KubeEZ cannot reach private servers on its own. Run the <strong className="text-white">Gateway Agent</strong> on any Linux, macOS or Windows machine in that network — it connects out over an encrypted tunnel, so you open no ports.
                    </p>
                    <div className="flex flex-wrap gap-x-6 gap-y-1.5">
                        {[
                            'Generate a token below',
                            'Run the command on a machine in that network',
                            'Deploy once the agent is Online'
                        ].map((step, i) => (
                            <span key={i} className="flex items-center gap-2 text-xs font-medium text-slate-300">
                                <span className="w-5 h-5 rounded-full bg-blue-500/15 border border-blue-400/25 text-blue-200 text-[10px] font-semibold flex items-center justify-center">{i + 1}</span>{step}
                            </span>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    )
}

// ─── New Agent Flow ───────────────────────────────────────────────
function GenerateAgentCard({ onGenerated }) {
    const { toast } = useToast()
    const [label, setLabel] = useState('')
    const [loading, setLoading] = useState(false)
    const [result, setResult] = useState(null)
    const [osTab, setOsTab] = useState('windows')

    const handleGenerate = async () => {
        setLoading(true)
        try {
            const res = await apiFetch('/api/agent/token', {
                method: 'POST',
                body: JSON.stringify({ label: label.trim() || undefined })
            })
            const data = await res.json()
            if (!res.ok) throw new Error(data.error || 'Failed to generate token')
            setResult(data)
            onGenerated?.()
        } catch (err) {
            toast({ title: 'Error', message: err.message, type: 'error' })
        } finally {
            setLoading(false)
        }
    }

    if (result) {
        return (
            <div className="glass rounded-3xl border border-emerald-500/20 bg-emerald-500/5 p-8 animate-in fade-in duration-300">
                <div className="flex items-center gap-3 mb-6">
                    <div className="p-2.5 bg-emerald-500/15 rounded-2xl border border-emerald-500/20">
                        <Check className="w-5 h-5 text-emerald-400" />
                    </div>
                    <div>
                        <h3 className="text-lg font-black text-white uppercase tracking-wide">Agent Token Generated!</h3>
                        <p className="text-xs text-slate-400 mt-0.5">Label: <span className="text-emerald-400 font-bold">{result.label}</span></p>
                    </div>
                </div>

                {/* Steps */}
                <div className="space-y-5">
                    {/* Step 1 */}
                    <div className="bg-black/30 rounded-2xl p-5 border border-white/5">
                        <div className="flex items-center justify-between mb-4">
                            <div className="flex items-center gap-2">
                                <span className="w-6 h-6 rounded-full bg-blue-600 text-white text-xs font-black flex items-center justify-center">1</span>
                                <span className="text-xs font-black text-slate-300 uppercase tracking-wider">Run this command on your PC</span>
                            </div>
                            <div className="flex bg-black/40 p-1 rounded-lg border border-white/5">
                                <button
                                    onClick={() => setOsTab('windows')}
                                    className={`px-3 py-1.5 text-[10px] font-black uppercase tracking-wider rounded-md transition-all ${
                                        osTab === 'windows' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                                    }`}
                                >
                                    Windows (PowerShell)
                                </button>
                                <button
                                    onClick={() => setOsTab('linux')}
                                    className={`px-3 py-1.5 text-[10px] font-black uppercase tracking-wider rounded-md transition-all ${
                                        osTab === 'linux' ? 'bg-amber-600 text-white' : 'text-slate-400 hover:text-white'
                                    }`}
                                >
                                    Mac / Linux (Bash)
                                </button>
                            </div>
                        </div>
                        <div className="relative mt-2">
                            <pre className="text-xs font-mono text-emerald-300 bg-black/40 rounded-xl p-4 pr-24 border border-white/5 overflow-x-auto whitespace-pre-wrap break-all leading-relaxed">
                                {osTab === 'windows' ? result.installCommandWindows : result.installCommandLinux}
                            </pre>
                            <div className="absolute top-2 right-2">
                                <CopyButton text={osTab === 'windows' ? result.installCommandWindows : result.installCommandLinux} />
                            </div>
                        </div>
                        {result.insecure && <p className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-200 bg-amber-500/10 border border-amber-400/20 rounded-lg p-2"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />{result.insecure}</p>}
                    </div>

                    {/* Step 2 */}
                    <div className="bg-black/30 rounded-2xl p-5 border border-white/5">
                        <div className="flex items-center gap-2 mb-3">
                            <span className="w-6 h-6 rounded-full bg-blue-600 text-white text-xs font-black flex items-center justify-center">2</span>
                            <span className="text-xs font-black text-slate-300 uppercase tracking-wider">Check Agent Status</span>
                        </div>
                        <p className="text-xs text-slate-400 leading-relaxed">
                            After installing, the agent will appear in the list below with an <span className="text-emerald-400 font-bold">"Online"</span> status. Click the refresh button or reload the page to check.
                        </p>
                    </div>

                    {/* Step 3 */}
                    <div className="bg-black/30 rounded-2xl p-5 border border-white/5">
                        <div className="flex items-center gap-2 mb-3">
                            <span className="w-6 h-6 rounded-full bg-blue-600 text-white text-xs font-black flex items-center justify-center">3</span>
                            <span className="text-xs font-black text-slate-300 uppercase tracking-wider">Deploy Your Cluster</span>
                        </div>
                        <p className="text-xs text-slate-400 leading-relaxed">
                            Once the agent is online, proceed to <strong className="text-white">"Deploy New Cluster"</strong>. When entering Node IPs, the system will automatically detect if an agent is available for those nodes.
                        </p>
                    </div>
                </div>

                <button
                    onClick={() => setResult(null)}
                    className="mt-6 text-xs text-slate-500 hover:text-white transition-colors font-bold uppercase tracking-wider"
                >
                    ← Generate another agent
                </button>
            </div>
        )
    }

    return (
        <div className="glass rounded-3xl border border-white/5 p-8">
            <div className="flex items-center gap-3 mb-6">
                <div className="p-2.5 bg-blue-500/15 rounded-2xl border border-blue-500/20">
                    <Plus className="w-5 h-5 text-blue-400" />
                </div>
                <div>
                    <h3 className="text-lg font-black text-white uppercase tracking-wide">Add a New Gateway Agent</h3>
                    <p className="text-xs text-slate-400 mt-0.5">Generate an agent registration token</p>
                </div>
            </div>

            <div className="space-y-4">
                <div>
                    <label className="text-xs font-black text-slate-400 uppercase tracking-wider block mb-2">
                        Gateway Label (optional)
                    </label>
                    <input
                        type="text"
                        value={label}
                        onChange={e => setLabel(e.target.value)}
                        placeholder="e.g. windows-laptop-gateway, office-mac-bridge"
                        className="w-full bg-black/35 hover:bg-black/50 border border-white/5 focus:border-blue-500/50 rounded-xl px-4 py-3 text-sm text-white placeholder-slate-600 outline-none transition-colors"
                        onKeyDown={e => e.key === 'Enter' && handleGenerate()}
                    />
                </div>
                <button
                    onClick={handleGenerate}
                    disabled={loading}
                    className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 disabled:from-blue-600/50 disabled:to-blue-700/50 text-white font-black text-xs uppercase tracking-wider shadow-lg shadow-blue-600/20 active:scale-[0.98] transition-all duration-300 flex items-center justify-center gap-2"
                >
                    {loading ? (
                        <><Loader2 className="w-4 h-4 animate-spin" /><span>Generating...</span></>
                    ) : (
                        <><Plus className="w-4 h-4" /><span>Generate Token</span></>
                    )}
                </button>
            </div>
        </div>
    )
}

// ─── Agent Card ───────────────────────────────────────────────────
function AgentCard({ agent, onDelete, canManage = true }) {
    const { toast } = useToast()
    const [deleting, setDeleting] = useState(false)
    const [confirm, setConfirm] = useState(false)
    const [cmd, setCmd] = useState(null)          // install/reconnect commands (same token)
    const [cmdOpen, setCmdOpen] = useState(false)
    const [cmdOs, setCmdOs] = useState('linux')

    const toggleCommand = async () => {
        if (cmdOpen) return setCmdOpen(false)
        setCmdOpen(true)
        if (cmd) return
        try {
            const res = await apiFetch(`/api/agent/${agent.agentId}/install-command`)
            const data = await res.json()
            if (!res.ok) throw new Error(data.error || 'Could not load the command')
            setCmd(data)
        } catch (err) {
            toast({ title: 'Error', message: err.message, type: 'error' })
            setCmdOpen(false)
        }
    }

    const handleDelete = async () => {
        setDeleting(true)
        try {
            const res = await apiFetch(`/api/agent/${agent.agentId}`, {
                method: 'DELETE'
            })
            const data = await res.json()
            if (!res.ok) throw new Error(data.error)
            toast({ title: 'Agent Removed', message: `${agent.label} successfully removed`, type: 'success' })
            onDelete?.()
        } catch (err) {
            toast({ title: 'Error', message: err.message, type: 'error' })
        } finally {
            setDeleting(false)
            setConfirm(false)
        }
    }

    const timeSince = (isoDate) => {
        if (!isoDate) return 'Never'
        const seconds = Math.floor((Date.now() - new Date(isoDate)) / 1000)
        if (seconds < 60) return `${seconds}s ago`
        if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
        if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
        return `${Math.floor(seconds / 86400)}d ago`
    }

    return (
        <div className={`glass rounded-3xl border p-6 transition-all duration-300 ${
            agent.status === 'online'
                ? 'border-emerald-500/20 shadow-[0_0_30px_rgba(16,185,129,0.05)]'
                : 'border-white/5'
        }`}>
            <div className="flex items-start justify-between mb-4">
                <div className="flex items-center gap-3">
                    <div className={`p-2.5 rounded-2xl border ${
                        agent.status === 'online'
                            ? 'bg-emerald-500/10 border-emerald-500/20'
                            : 'bg-white/5 border-white/5'
                    }`}>
                        {agent.status === 'online'
                            ? <Wifi className="w-5 h-5 text-emerald-400" />
                            : <WifiOff className="w-5 h-5 text-slate-500" />
                        }
                    </div>
                    <div>
                        <h4 className="font-black text-white">{agent.label}</h4>
                        <p className="text-[10px] font-mono text-slate-500 mt-0.5">{agent.agentId.slice(0, 16)}...</p>
                    </div>
                </div>
                <StatusBadge status={agent.status} />
            </div>

            {/* Node IPs */}
            {agent.registeredNodeIps && agent.registeredNodeIps.length > 0 && (
                <div className="mb-4">
                    <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2">Registered Node IPs</p>
                    <div className="flex flex-wrap gap-1.5">
                        {agent.registeredNodeIps.map(ip => (
                            <span key={ip} className="px-2.5 py-1 bg-blue-500/10 border border-blue-500/20 rounded-lg text-xs font-mono font-bold text-blue-400">
                                {ip}
                            </span>
                        ))}
                    </div>
                </div>
            )}

            {agent.registeredNodeIps?.length === 0 && agent.status !== 'pending' && (
                <div className="mb-4 text-[11px] text-slate-500 flex items-center gap-1.5">
                    <Info className="w-3 h-3" />
                    Agent connected but no Node IPs were found. Please run the script again.
                </div>
            )}

            {agent.status === 'pending' && Date.now() - new Date(agent.createdAt) > 60e3 && (
                <div className="mb-4 rounded-2xl border border-amber-500/15 bg-amber-500/5 p-3 text-[11px] text-amber-100/80 leading-relaxed space-y-1">
                    <p className="font-bold text-amber-200">Not connected yet? On the machine where you ran the command:</p>
                    <p>1. The command must end with <b>[SUCCESS]</b> — if it stopped with an error, that error says what is missing.</p>
                    <p>2. It must reach <b>{window.location.host}</b> outbound on port 443 (nothing is opened towards it).</p>
                    <p>3. Behind a company proxy: on Linux / macOS run <code className="text-amber-50">export HTTPS_PROXY=http://proxy:port</code> first, then the command again. Windows uses its system proxy by itself.</p>
                    <p>4. The agent's log says why it cannot connect: Linux <code className="text-amber-50">journalctl -u kubeez-agent -n 30</code> or <code className="text-amber-50">~/.kubeez-agent/agent.log</code>, macOS <code className="text-amber-50">~/.kubeez-agent/agent.log</code>, Windows <code className="text-amber-50">%USERPROFILE%\.kubeez-agent\agent.log</code>.</p>
                </div>
            )}

            {agent.status === 'offline' && (
                <div className="mb-4 rounded-2xl border border-rose-500/15 bg-rose-500/5 p-3 text-[11px] text-rose-200/80 leading-relaxed">
                    The agent reconnects by itself as soon as its machine is up and online — no new token needed.
                    If it was removed from that machine (or installed with an older KubeEZ), use <b>Install / Reconnect</b> below and run the command again.
                </div>
            )}

            {cmdOpen && (
                <div className="mb-4 rounded-2xl border border-white/10 bg-black/30 p-3">
                    {!cmd ? (
                        <div className="flex items-center gap-2 text-xs text-slate-400"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading command...</div>
                    ) : (
                        <>
                            <div className="flex items-center gap-1 mb-2">
                                {[['linux', 'Linux / macOS'], ['windows', 'Windows']].map(([k, l]) => (
                                    <button key={k} onClick={() => setCmdOs(k)}
                                        className={`px-3 py-1 rounded-lg text-[11px] font-bold ${cmdOs === k ? 'bg-white/10 text-white' : 'text-slate-500 hover:text-white'}`}>{l}</button>
                                ))}
                            </div>
                            <div className="flex items-start gap-2">
                                <code className="flex-1 min-w-0 text-[10px] font-mono text-slate-300 bg-black/40 rounded-lg p-2 break-all max-h-28 overflow-y-auto">
                                    {cmdOs === 'linux' ? cmd.installCommandLinux : cmd.installCommandWindows}
                                </code>
                                <CopyButton text={cmdOs === 'linux' ? cmd.installCommandLinux : cmd.installCommandWindows} />
                            </div>
                            {cmd.insecure && <p className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-200 bg-amber-500/10 border border-amber-400/20 rounded-lg p-2"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />{cmd.insecure}</p>}
                            <p className="text-[10px] text-slate-500 mt-2 leading-relaxed">
                                Same agent and token. Installs it as a service that starts at boot and restarts after a crash
                                {cmdOs === 'linux' ? ' (run with sudo for a boot-time systemd service).' : ' (run PowerShell as Administrator to start at boot).'} Safe to run again — it replaces the running agent.
                            </p>
                        </>
                    )}
                </div>
            )}

            {/* Meta */}
            <div className="flex items-center justify-between border-t border-white/5 pt-4">
                <div className="flex items-center gap-1.5 text-[10px] text-slate-500 font-bold">
                    <Clock className="w-3 h-3" />
                    Last seen: {timeSince(agent.lastSeen)}
                </div>

                {canManage && !confirm && (
                    <button onClick={toggleCommand}
                        className="ml-auto mr-1 flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold text-blue-300 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/20 transition-all">
                        <RotateCcw className="w-3.5 h-3.5" /> {cmdOpen ? 'Hide command' : 'Install / Reconnect'}
                    </button>
                )}
                {!canManage ? null : !confirm ? (
                    <button
                        onClick={() => setConfirm(true)}
                        className="p-2 rounded-xl text-slate-600 hover:text-rose-400 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/20 transition-all"
                    >
                        <Trash2 className="w-4 h-4" />
                    </button>
                ) : (
                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => setConfirm(false)}
                            className="text-[10px] text-slate-500 hover:text-white font-bold uppercase tracking-wider px-2"
                        >
                            Cancel
                        </button>
                        <button
                            onClick={handleDelete}
                            disabled={deleting}
                            className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[10px] font-black uppercase tracking-wider transition-colors flex items-center gap-1"
                        >
                            {deleting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                            Delete
                        </button>
                    </div>
                )}
            </div>
        </div>
    )
}

// ─── Main Page ────────────────────────────────────────────────────
export default function AgentNodes() {
    const { user } = useAuth()
    const canManageAgents = can(user?.role, 'agent:manage')
    const navigate = useNavigate()
    const [agents, setAgents] = useState([])
    const [loading, setLoading] = useState(true)
    const [refreshing, setRefreshing] = useState(false)

    const fetchAgents = useCallback(async ({ silent = false } = {}) => {
        if (!silent) setRefreshing(true)
        try {
            const res = await apiFetch('/api/agent/list')
            if (res.ok) {
                const data = await res.json()
                setAgents(data)
                return data
            }
        } catch (e) {
            console.error('Failed to fetch agents:', e)
        } finally {
            setLoading(false)
            setRefreshing(false)
        }
        return null
    }, [])

    // Adaptive real-time polling: while any agent is 'pending' (just registered,
    // waiting to connect), poll fast (every 3s) so it flips to 'connected'
    // automatically — no manual refresh. Otherwise poll slowly (every 15s).
    useEffect(() => {
        let timer
        let cancelled = false

        const tick = async () => {
            const data = await fetchAgents({ silent: true })
            if (cancelled) return
            const hasPending = (data || []).some(a => a.status === 'pending')
            timer = setTimeout(tick, hasPending ? 3000 : 15000)
        }

        // initial load (with spinner), then start the adaptive loop
        fetchAgents().then(data => {
            if (cancelled) return
            const hasPending = (data || []).some(a => a.status === 'pending')
            timer = setTimeout(tick, hasPending ? 3000 : 15000)
        })

        return () => { cancelled = true; clearTimeout(timer) }
    }, [fetchAgents])

    const onlineCount = agents.filter(a => a.status === 'online').length

    return (
        <div className="max-w-7xl mx-auto">
            {/* Header */}
            <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
                <PageTitle icon={Shield} eyebrow="Add & connect" title="Gateway agents"
                    description={<>Reach servers in private networks through an outbound tunnel — no inbound firewall ports. For servers KubeEZ installs or manages over SSH; an existing cluster uses a <Link to="/connect/agents" className="underline">connection agent</Link> instead.</>} />
                <div className="flex items-center gap-3">
                    {onlineCount > 0 && (
                        <div className="flex items-center gap-2 px-4 py-2 bg-emerald-500/10 border border-emerald-500/20 rounded-2xl">
                            <Activity className="w-4 h-4 text-emerald-400" />
                            <span className="text-xs font-black text-emerald-400 uppercase tracking-widest">{onlineCount} Online</span>
                        </div>
                    )}
                    <button
                        onClick={() => fetchAgents()}
                        disabled={refreshing}
                        className="p-2.5 bg-white/5 hover:bg-white/10 border border-white/5 rounded-xl transition-all active:scale-95 text-slate-300"
                    >
                        <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                    </button>
                </div>
            </div>

            {/* Stats bar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-8">
                {[
                    { label: 'Total Agents', value: agents.length, color: 'text-white' },
                    { label: 'Online', value: agents.filter(a => a.status === 'online').length, color: 'text-emerald-400' },
                    { label: 'Offline', value: agents.filter(a => a.status === 'offline').length, color: 'text-rose-400' },
                    { label: 'Pending Setup', value: agents.filter(a => a.status === 'pending').length, color: 'text-amber-400' },
                ].map(s => (
                    <div key={s.label} className="glass rounded-2xl border border-white/8 p-5">
                        <p className="text-[10px] font-black uppercase text-slate-500 tracking-widest mb-1">{s.label}</p>
                        <p className={`text-2xl font-black ${s.color}`}>{s.value}</p>
                    </div>
                ))}
            </div>

            {/* Prerequisite Banner */}
            <PrerequisiteBanner />

            {/* ═══════ DEPLOY CLUSTER CTA - Shows when at least 1 agent is online ═══════ */}
            {onlineCount > 0 && (
                <div className="mb-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
                    <div className="relative glass rounded-3xl border border-emerald-500/20 bg-gradient-to-r from-emerald-500/5 via-blue-500/5 to-purple-500/5 p-8 overflow-hidden">
                        {/* Animated glow */}
                        <div className="absolute bottom-0 left-0 w-60 h-60 bg-blue-500/10 rounded-full blur-[80px] pointer-events-none" />

                        <div className="relative z-10 flex items-center justify-between">
                            <div className="flex items-center gap-5">
                                <div className="relative">
                                    <div className="absolute inset-0 bg-emerald-500 blur-xl opacity-30 animate-pulse" />
                                    <div className="relative p-4 bg-gradient-to-br from-emerald-500 to-blue-600 rounded-2xl shadow-2xl shadow-emerald-500/30">
                                        <Rocket className="w-7 h-7 text-white" />
                                    </div>
                                </div>
                                <div>
                                    <h3 className="text-xl font-black text-white uppercase tracking-tight mb-1">
                                        Gateway Connected — Ready to Deploy!
                                    </h3>
                                    <p className="text-sm text-slate-400 max-w-lg">
                                        Your Gateway Agent is <span className="text-emerald-400 font-bold">online</span>. You can now deploy Kubernetes clusters on servers in its network — SSH traffic goes through the agent's tunnel automatically.
                                    </p>
                                    <div className="flex items-center gap-4 mt-3">
                                        <div className="flex items-center gap-1.5">
                                            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                                            <span className="text-[10px] font-black text-emerald-400 uppercase tracking-widest">{onlineCount} Agent{onlineCount > 1 ? 's' : ''} Online</span>
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                            <Shield className="w-3 h-3 text-blue-400" />
                                            <span className="text-[10px] font-black text-blue-400 uppercase tracking-widest">Secure SSH Tunnel Active</span>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <button
                                onClick={() => navigate('/install')}
                                className="group relative flex items-center gap-3 px-8 py-4 bg-gradient-to-r from-emerald-600 to-blue-600 hover:from-emerald-500 hover:to-blue-500 text-white rounded-2xl font-black text-sm uppercase tracking-wider shadow-2xl shadow-emerald-600/30 hover:shadow-emerald-500/40 transition-all duration-300 active:scale-[0.97] whitespace-nowrap"
                            >
                                <Zap className="w-5 h-5 group-hover:animate-pulse" />
                                <span>Deploy New Cluster</span>
                                <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Main Content Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                {/* Left: Generate Agent (manage permission required) */}
                <div>
                    {canManageAgents ? (
                        <GenerateAgentCard onGenerated={() => setTimeout(() => fetchAgents(), 1500)} />
                    ) : (
                        <div className="glass rounded-3xl border border-white/5 p-10 text-center">
                            <div className="p-4 bg-white/5 rounded-2xl border border-white/5 inline-flex mb-4">
                                <Lock className="w-8 h-8 text-slate-600" />
                            </div>
                            <p className="text-slate-400 font-bold mb-1">Read-only access</p>
                            <p className="text-xs text-slate-600">Your role can view agents but cannot create or remove them.</p>
                        </div>
                    )}
                </div>

                {/* Right: Existing Agents */}
                <div>
                    <div className="flex items-center justify-between mb-4">
                        <h2 className="text-xs font-black uppercase text-slate-400 tracking-widest">Registered Agents</h2>
                        <div className="flex items-center gap-3">
                            <span className="text-xs font-bold text-slate-600">{agents.length} total</span>
                            <button
                                onClick={() => fetchAgents()}
                                disabled={refreshing}
                                className="p-1.5 bg-white/5 hover:bg-white/10 border border-white/5 rounded-lg transition-all active:scale-95 text-slate-300"
                                title="Refresh Agents"
                            >
                                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                            </button>
                        </div>
                    </div>

                    {loading ? (
                        <div className="flex flex-col items-center justify-center py-16 gap-4">
                            <Loader2 className="w-8 h-8 text-blue-500 animate-spin" />
                            <p className="text-xs text-slate-500 uppercase font-black tracking-widest">Loading agents...</p>
                        </div>
                    ) : agents.length === 0 ? (
                        <div className="glass rounded-3xl border border-white/5 p-10 text-center">
                            <div className="p-4 bg-white/5 rounded-2xl border border-white/5 inline-flex mb-4">
                                <Terminal className="w-8 h-8 text-slate-600" />
                            </div>
                            <p className="text-slate-400 font-bold mb-1">No agents registered</p>
                            <p className="text-xs text-slate-600">Generate a token and install it on your local server.</p>
                        </div>
                    ) : (
                        <div className="space-y-4">
                            {agents.map(agent => (
                                <AgentCard
                                    key={agent.agentId}
                                    agent={agent}
                                    canManage={canManageAgents}
                                    onDelete={() => fetchAgents()}
                                />
                            ))}
                        </div>
                    )}
                </div>
            </div>

            <div className="mt-8 border-t border-white/5 pt-8">
                <h3 className="text-sm font-black text-white uppercase tracking-wider mb-6 text-center">How It Works</h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {[
                        {
                            icon: <Plus className="w-5 h-5 text-blue-400" />,
                            step: '01',
                            title: 'Generate Token',
                            desc: 'Click "Generate Token" above. You will receive a unique gateway registration token.'
                        },
                        {
                            icon: <Terminal className="w-5 h-5 text-purple-400" />,
                            step: '02',
                            title: 'Start Gateway',
                            desc: 'Run the generated terminal command on your PC. It will securely handle the background SSH tunnel.'
                        },
                        {
                            icon: <ChevronRight className="w-5 h-5 text-emerald-400" />,
                            step: '03',
                            title: 'Deploy Cluster',
                            desc: 'Once the Agent appears as "Online", use the normal wizard to create a cluster. KubeEZ will automatically route SSH traffic through this gateway.'
                        }
                    ].map((item, i) => (
                        <div key={i} className="relative">
                            <div className="flex items-center gap-3 mb-3">
                                <div className="p-2 bg-white/5 border border-white/5 rounded-xl">
                                    {item.icon}
                                </div>
                                <span className="text-[10px] font-black text-slate-600 tracking-widest">STEP {item.step}</span>
                            </div>
                            <h3 className="font-black text-white mb-2">{item.title}</h3>
                            <p className="text-xs text-slate-400 leading-relaxed">{item.desc}</p>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    )
}
