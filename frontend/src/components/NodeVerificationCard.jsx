import { useEffect, useState } from 'react'
import { apiFetch } from '../context/AuthContext'
import { CheckCircle2, XCircle, AlertTriangle, Loader2, Cpu, MemoryStick, Wifi, RefreshCw, Shield, ChevronDown, ScanSearch } from 'lucide-react'

export default function NodeVerificationCard({ node, nodeType, index, onVerify }) {
    const [verifying, setVerifying] = useState(false)
    const [verificationResult, setVerificationResult] = useState(node.verificationResult || null)
    const [showPlan, setShowPlan] = useState(false)
    // the result belongs to this address and login: another one (edited, or a node
    // removed above this card) shows its own result, or none
    useEffect(() => { setVerificationResult(node.verificationResult || null) }, [node.verificationResult, node.ip, node.username, node.password, node.sshKey])

    const handleVerify = async () => {
        // A node of an existing cluster may have a stored password/key instead
        const hasCredential = node.password || node.sshKey || node.hasPassword || node.hasSshKey
        if (!node.ip || !node.username || !hasCredential) {
            console.warn('[NodeVerification] Missing required fields')
            return
        }

        setVerifying(true)
        setVerificationResult(null)

        try {
            const response = await apiFetch('/api/nodes/verify', {
                method: 'POST',
                body: JSON.stringify({
                    ip: node.ip, username: node.username, password: node.password, sshKey: node.sshKey,
                    hostname: node.hostname, clusterId: node.clusterId
                })
            })

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`)
            }

            const result = await response.json()
            setVerificationResult(result)

            if (onVerify) {
                onVerify(nodeType, index, result)
            }
        } catch (error) {
            setVerificationResult({
                status: 'error',
                errors: [`Failed to verify node: ${error.message}`]
            })
        } finally {
            setVerifying(false)
        }
    }

    const status = verifying ? 'busy' : verificationResult ? verificationResult.status : 'none'
    const view = {
        none: { tone: 'idle', Icon: ScanSearch, title: 'Not checked yet', text: 'KubeEZ logs in and looks at the system, CPU, memory and internet.' },
        busy: { tone: 'accent', Icon: Loader2, title: 'Checking the server…', text: 'It takes a few seconds.' },
        ready: { tone: 'good', Icon: CheckCircle2, title: 'Ready' },
        'ready-with-warnings': { tone: 'warn', Icon: AlertTriangle, title: 'Ready, with warnings' }
    }[status] || { tone: 'bad', Icon: XCircle, title: 'Not ready' }
    const res = verificationResult?.resources
    const os = verificationResult?.osInfo
    const redHat = ['centos', 'rhel', 'rocky', 'almalinux', 'ol', 'fedora'].includes(String(os?.id || '').toLowerCase())
    const plan = [
        'Turn off swap, load the kernel modules overlay and br_netfilter',
        `Install containerd with ${redHat ? 'YUM / DNF' : 'APT'}`,
        'Install kubeadm, kubelet and kubectl from pkgs.k8s.io',
        redHat ? 'Set SELinux to permissive' : 'Hold the package versions, so there are no surprise upgrades'
    ]
    const facts = res ? [
        [Cpu, 'CPU', `${res.cpu.cores} core${res.cpu.cores === 1 ? '' : 's'}`, res.cpu.cores >= 2, 'needs 2'],
        [MemoryStick, 'Memory', `${res.memory.totalGB} GB`, res.memory.totalGB >= 2, 'needs 2 GB'],
        [Wifi, 'Internet', verificationResult.internet?.connected ? (verificationResult.internet.latency || 'Connected') : 'Not reachable', !!verificationResult.internet?.connected, 'needed for packages']
    ] : []
    const canCheck = !!node.ip && !!node.username && !!(node.password || node.sshKey || node.hasPassword || node.hasSshKey)

    return (
        <div data-tone={view.tone} data-status={status} className="kz-check mt-5">
            <div className="flex flex-wrap items-center gap-3 p-4">
                <span aria-hidden="true" className="kz-stat-icon !h-9 !w-9"><view.Icon className={`w-[18px] h-[18px] ${verifying ? 'animate-spin' : ''}`} /></span>
                <div role="status" className="min-w-[170px] flex-1">
                    <p className="text-sm font-semibold text-white">{view.title}</p>
                    <p className="text-xs leading-relaxed text-slate-400">{view.text || os?.prettyName || (status.startsWith('ready') ? 'Linux' : 'Fix the problem below, then check again.')}</p>
                </div>
                <button type="button" onClick={handleVerify} disabled={verifying || !canCheck} title={canCheck ? undefined : 'Enter the address, username and a password or key first'}
                    className={`${verificationResult ? 'kz-btn-ghost' : 'kz-btn-primary'} max-sm:w-full`}>
                    {verifying ? <><Loader2 className="w-4 h-4 animate-spin" /> Checking…</> : verificationResult ? <><RefreshCw className="w-4 h-4" /> Check again</> : 'Check server'}
                </button>
            </div>

            {verificationResult && (facts.length > 0 || verificationResult.errors?.length > 0 || verificationResult.warnings?.length > 0 || verificationResult.hostKeyChanged) && (
                <div className="animate-in space-y-3 border-t border-white/[0.07] p-4">
                    {facts.length > 0 && (
                        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            {facts.map(([I, k, v, ok, need]) => (
                                <div key={k} className="flex items-center gap-2.5 rounded-xl border border-white/10 px-3 py-2.5">
                                    <I className={`w-4 h-4 shrink-0 ${ok ? 'text-emerald-400' : 'text-red-400'}`} />
                                    <div className="min-w-0">
                                        <dt className="text-xs text-slate-500">{k}</dt>
                                        <dd className="truncate text-sm font-semibold text-white">{v}{!ok && <span className="ml-1.5 text-xs font-medium text-red-400">{need}</span>}</dd>
                                    </div>
                                </div>
                            ))}
                        </dl>
                    )}
                    {verificationResult.errors?.map((err, i) => (
                        <p key={i} className="flex items-start gap-2.5 rounded-xl border border-red-400/25 bg-red-500/[0.07] p-3 text-sm text-red-300"><XCircle className="mt-0.5 w-4 h-4 shrink-0" /><span className="min-w-0 break-words">{err}</span></p>
                    ))}
                    {verificationResult.hostKeyChanged && (
                        <HostKeyChanged info={verificationResult.hostKeyChanged} onTrusted={handleVerify} />
                    )}
                    {verificationResult.warnings?.map((warn, i) => (
                        <p key={i} className="flex items-start gap-2.5 rounded-xl border border-amber-400/25 bg-amber-500/[0.07] p-3 text-sm text-amber-300"><AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" /><span className="min-w-0 break-words">{warn}</span></p>
                    ))}
                    {status.startsWith('ready') && (
                        <div>
                            <button type="button" onClick={() => setShowPlan(s => !s)} aria-expanded={showPlan} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-white">
                                What KubeEZ will do on this server <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showPlan ? 'rotate-180' : ''}`} />
                            </button>
                            {showPlan && <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-sm text-slate-400 marker:text-slate-600">{plan.map(s => <li key={s}>{s}</li>)}</ul>}
                        </div>
                    )}
                </div>
            )}
        </div>
    )
}

// The node showed another SSH host key than the one KubeEZ trusts. Reinstalled → an admin
// trusts the new key (KubeEZ forgets the old one, the check runs again); otherwise stop.
export function HostKeyChanged({ info, onTrusted }) {
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const trust = async () => {
        setBusy(true); setError('')
        try {
            const r = await apiFetch('/api/nodes/host-keys/forget', { method: 'POST', body: JSON.stringify({ ip: info.ip, port: info.port }) })
            const d = await r.json().catch(() => ({}))
            if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`)
            onTrusted?.()
        } catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    return (
        <div className="text-[12px] text-amber-200 bg-amber-500/10 p-4 rounded-xl border border-amber-400/30 space-y-2">
            <p className="font-bold flex items-center gap-2"><Shield size={14} /> The server's identity changed</p>
            <p className="text-amber-100/80">Trusted key: <code className="font-mono break-all">{info.known || '—'}</code><br />Key shown now: <code className="font-mono break-all">{info.seen || '—'}</code></p>
            <p className="text-amber-100/80">If you reinstalled this server, trust its new key. If not, someone may be intercepting the connection — check the network first.</p>
            <button onClick={trust} disabled={busy} className="kz-btn-ghost !py-1.5 !px-3 !text-xs">
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Shield className="w-3.5 h-3.5" />} Trust the new key
            </button>
            {error && <p className="text-red-300">{error}</p>}
        </div>
    )
}
