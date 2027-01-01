import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, ArrowRight, Download, Loader2, Package, Plus, RefreshCw, Rocket, SearchX, Wrench, XCircle } from 'lucide-react'
import { useToast } from '../components/ToastProvider'
import { apiFetch, useAuth } from '../context/AuthContext'
import { can } from '../config/permissions'
import { useInstallationTracker } from '../context/InstallationTrackerContext'
import AiExplain from '../components/ai/AiExplain'
import EmptyState from '../components/ui/EmptyState'
import { BannerArt } from '../components/ui/PageHeader'
import { useAsk } from '../components/ui/Dialog'
import JobLog from '../components/install/JobLog'
import { AddonsDialog, Elapsed, LiveHealth, Servers, Stages, UpgradeDialog } from '../components/install/JobParts'
import { ADDON_MODES, canResumeMode, fixText, jobTitle } from '../components/install/job'

// The live page of one job: install, added servers, upgrade or add-ons. A retry
// or a resume is another job with its own page — App.jsx gives each its own key.
export default function InstallationDashboard({ installationId, onGoHome, onScaleCluster }) {
    const { toast } = useToast()
    const { user } = useAuth()
    const may = (p) => can(user?.role, p)
    const navigate = useNavigate()
    const [ask, question] = useAsk()
    const { trackInstallation, updateInstallation } = useInstallationTracker()
    const [status, setStatus] = useState('running') // 'running', 'completed', 'failed', 'cancelled'
    const [progress, setProgress] = useState(0)
    const [logs, setLogs] = useState([])
    const [currentStep, setCurrentStep] = useState('')
    const [clusterInfo, setClusterInfo] = useState(null)
    const [missing, setMissing] = useState(false)
    const [endedAt, setEndedAt] = useState(null)
    const wsRef = useRef(null)
    const [health, setHealth] = useState(null)
    const [healthError, setHealthError] = useState(null)
    const [failure, setFailure] = useState(null)
    const [busy, setBusy] = useState(null)      // 'cancel' | 'resume' | 'retry' | 'fix' | 'addons' | 'upgrade' | 'kubeconfig'
    const [dialog, setDialog] = useState(null)  // 'addons' | 'upgrade'
    const [isFreePlan, setIsFreePlan] = useState(false)

    const mode = clusterInfo?.mode || 'install'
    // the cluster this job works on (its own id only for a new installation)
    const jobClusterId = clusterInfo?.originalClusterId || installationId
    const simulated = !!(clusterInfo?.simulationMode || clusterInfo?.clusterInfo?.simulationMode)
    const isAddonJob = ADDON_MODES.includes(mode)
    const name = clusterInfo?.clusterName || clusterInfo?.name || 'Cluster'
    const nodes = [...(clusterInfo?.masterNodes || []).map(n => ({ ...n, role: 'master' })), ...(clusterInfo?.workerNodes || []).map(n => ({ ...n, role: 'worker' }))]

    const failed = (e, title) => toast({ title, message: e.message, type: 'error' })
    const openJob = (id, opts) => { if (!id) throw new Error('The server did not start the job. Try again.'); navigate(`/dashboard/${id}`, opts) }
    // one request that starts something; the button shows it is busy
    const run = async (what, title, fn) => {
        setBusy(what)
        try { await fn() } catch (e) { failed(e, title) } finally { setBusy(null) }
    }
    const post = async (url, body, fallback) => {
        const res = await apiFetch(url, { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || fallback)
        return data
    }

    useEffect(() => {
        // Determine plan to gate premium add-ons
        apiFetch('/api/billing/subscription')
            .then(r => r.ok ? r.json() : null)
            .then(sub => { if (sub) setIsFreePlan(!sub.plan || String(sub.plan).toUpperCase() === 'FREE') })
            .catch(() => {})
    }, [])

    // The job itself: mode, servers, times and — after a refresh — why it failed
    useEffect(() => {
        if (!installationId) return
        let gone = false
        apiFetch(`/api/clusters/${installationId}/status`)
            .then(async res => {
                if (gone) return
                if (res.status === 404 || res.status === 403) { setMissing(true); return }
                const data = await res.json()
                // A failed installation carries an `error` field too — key off `status`
                if (gone || !data?.status) return
                setClusterInfo(prev => ({ ...prev, ...data }))
                setStatus(data.status)
                // Restore the bar immediately after a refresh (don't wait for the socket)
                if (typeof data.progress === 'number') setProgress(data.status === 'completed' ? 100 : data.progress)
                if (data.currentStep) setCurrentStep(data.currentStep)
                setEndedAt(data.completedAt || data.failedAt || data.cancelledAt || null)
                if (data.status === 'failed') setFailure(data.diagnosis || { message: data.error })
                // Track this installation globally
                trackInstallation({
                    id: installationId,
                    clusterName: data.clusterName || 'Cluster',
                    mode: data.mode || 'install',
                    status: data.status || 'running',
                    progress: data.progress || 0,
                    currentStep: data.currentStep || '',
                    startedAt: data.startedAt || data.createdAt || new Date().toISOString()
                })
            })
            .catch(err => console.error('Initial status fetch failed:', err))
        return () => { gone = true }
    }, [installationId])

    // after a job that worked: the cluster's own numbers, every 10 s
    useEffect(() => {
        if (status !== 'completed' || !clusterInfo) return
        let gone = false
        const fetchHealth = () => {
            if (document.hidden) return
            apiFetch(`/api/clusters/${jobClusterId}/health`)
                .then(res => res.json())
                .then(data => {
                    if (gone) return
                    if (!data.error) { setHealth(data); setHealthError(null) }
                    else setHealthError(data.details || data.error)
                })
                .catch(() => { if (!gone) setHealthError('KubeEZ itself does not answer.') })
        }
        fetchHealth()
        const interval = setInterval(fetchHealth, 10000)
        return () => { gone = true; clearInterval(interval) }
    }, [status, jobClusterId, !clusterInfo])

    useEffect(() => {
        let closedByUs = false
        let reconnectAttempts = 0
        let reconnectTimer = null
        let last = null      // the status the socket told us last
        let sawRunning = false
        const over = (s) => ['completed', 'failed', 'cancelled'].includes(s)

        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
        const addLog = (level, message, at) => setLogs(prev => [...prev, { level, message, at: new Date(at || Date.now()).toLocaleTimeString() }])

        // Check the real backend status — used when the socket drops, so we
        // don't falsely mark a still-running install as failed. 'gone' = not known there
        const checkBackendStatus = async () => {
            try {
                const res = await apiFetch(`/api/clusters/${installationId}/status`)
                if (res.status === 404) return 'gone'
                return res.ok ? (await res.json())?.status || null : null
            } catch { return null }
        }

        const connect = () => {
            const ws = new WebSocket(`${protocol}//${window.location.host}/ws/installation/${installationId}`)
            wsRef.current = ws

            ws.onopen = () => {
                reconnectAttempts = 0
                setLogs([])   // the server sends the whole log again
            }

            ws.onmessage = (event) => {
                const data = JSON.parse(event.data)
                if (data.type === 'log') {
                    addLog(data.level, data.message, data.timestamp)
                } else if (data.type === 'progress') {
                    setProgress(data.progress || 0)
                    if (data.step) setCurrentStep(data.step)
                    // (a finished job sends its last progress too: it is not running again)
                    if (!over(last)) updateInstallation(installationId, { progress: data.progress, currentStep: data.step, status: 'running' })
                } else if (data.type === 'status') {
                    last = data.status
                    setStatus(data.status)
                    updateInstallation(installationId, { status: data.status, ...(data.status === 'completed' ? { progress: 100 } : {}) })
                    if (data.status === 'running') { sawRunning = true; return }
                    if (data.status === 'completed') {
                        setProgress(100)
                        setClusterInfo(prev => ({ ...prev, ...data.clusterInfo, mode: prev?.mode, originalClusterId: prev?.originalClusterId }))
                    }
                    if (data.status === 'failed' && (data.diagnosis || data.error)) setFailure(data.diagnosis || { message: data.error })
                    // it ended while you were watching (not: a finished job was opened)
                    if (sawRunning && over(data.status)) {
                        sawRunning = false
                        setEndedAt(e => e || new Date().toISOString())
                        if (data.status === 'completed') toast({ title: 'Done', message: 'The job finished without errors.', type: 'success' })
                        if (data.status === 'failed') toast({ title: 'The job stopped', message: data.diagnosis?.message || data.error || 'The reason is on this page.', type: 'error' })
                    }
                } else if (data.type === 'milestone') {
                    toast({ title: 'Milestone reached', message: data.message, type: 'success' })
                }
            }

            ws.onclose = async () => {
                // If the job already finished, nothing to recover
                if (closedByUs || over(last)) return

                // Verify real backend state before assuming the worst
                const real = await checkBackendStatus()
                if (closedByUs) return
                if (over(real)) {
                    last = real
                    setStatus(real)
                    updateInstallation(installationId, { status: real })
                    return
                }
                if (real === 'gone') { setMissing(true); return }

                // Still running, or the server is restarting — reconnect with backoff (it replays the log)
                reconnectAttempts++
                const delay = Math.min(2000 * reconnectAttempts, 15000)
                addLog('info', `Connection lost — trying again in ${Math.round(delay / 1000)} s. The job goes on without this page.`)
                reconnectTimer = setTimeout(connect, delay)
            }
        }

        connect()

        return () => {
            closedByUs = true
            if (reconnectTimer) clearTimeout(reconnectTimer)
            const ws = wsRef.current
            if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) ws.close()
        }
    }, [installationId])

    const downloadKubeconfig = () => run('kubeconfig', 'Could not download the kubeconfig', async () => {
        const res = await apiFetch(`/api/clusters/${jobClusterId}/kubeconfig`)
        if (!res.ok) {
            const d = await res.json().catch(() => ({}))
            throw new Error(d.details || d.error || 'Download failed')
        }
        const url = URL.createObjectURL(await res.blob())
        const a = document.createElement('a')
        a.href = url
        a.download = `kubeconfig-${name.replace(/[^\w.-]+/g, '-')}.yaml`
        a.click()
        URL.revokeObjectURL(url)
    })

    const cancel = async () => {
        const yes = await ask({
            title: 'Cancel this job?', confirm: 'Cancel the job', danger: true,
            text: `It stops after the step that runs now. ${canResumeMode(mode) ? 'You can resume later and go on from there.' : 'What is already done on the servers stays as it is.'}`
        })
        if (!yes) return
        run('cancel', 'Could not cancel', async () => {
            await post(`/api/clusters/${installationId}/cancel`, null, 'Cancel request failed')
            setStatus('cancelled'); setEndedAt(new Date().toISOString())
        })
    }

    // Analyze the cluster, then go on with the first step that is not done
    const resume = () => run('resume', 'Could not resume', async () => {
        const analysis = await post(`/api/clusters/${jobClusterId}/analyze`, null, 'The servers could not be checked')
        const d = await post(`/api/clusters/${jobClusterId}/resume`, { analysis }, 'Resume failed')
        openJob(d.resumeInstallationId, { replace: true })
    })

    const retry = () => run('retry', 'Could not start again', async () => {
        openJob((await post(`/api/clusters/${installationId}/retry`, null, 'Retry failed')).newInstallationId, { replace: true })
    })

    const fixWhat = fixText(failure?.fixAction, clusterInfo?.mode)
    const firstIp = clusterInfo?.masterNodes?.[0]?.ip
    const autoFix = async () => {
        const reset = failure.fixAction === 'fix_kube_reset'
        if (reset && !await ask({ title: `Reset Kubernetes on ${firstIp}?`, text: 'Everything Kubernetes on this server is removed — also a cluster that ran there before. Then the install starts again.', confirm: 'Reset and install', danger: true })) return
        run('fix', 'The fix did not work', async () => {
            await post('/api/clusters/action/fix', { installationId, nodeIp: firstIp, fixAction: failure.fixAction }, 'The fix failed')
            openJob((await post(`/api/clusters/${installationId}/retry`, null, 'Retry failed')).newInstallationId, { replace: true })
        })
    }

    const startAddons = (addons) => run('addons', 'Could not install the add-ons', async () => {
        openJob((await post(`/api/clusters/${jobClusterId}/addons`, { addons }, 'Failed to start the install')).newInstallationId)
    })
    const startUpgrade = (targetVersion) => run('upgrade', 'Could not start the upgrade', async () => {
        openJob((await post(`/api/clusters/${jobClusterId}/upgrade`, { targetVersion }, 'Failed to start the upgrade')).newInstallationId)
    })

    if (missing) return (
        <EmptyState icon={SearchX} tone="idle" title="This job is not here any more" className="mx-auto max-w-2xl !py-16"
            action={<button onClick={onGoHome} className="kz-btn-primary">Go to your clusters</button>}>
            KubeEZ keeps a job and its log for 24 hours. The cluster itself is on your clusters page, with its state.
        </EmptyState>
    )

    const running = status === 'running', completed = status === 'completed', stopped = status === 'failed' || status === 'cancelled'
    const tone = { completed: 'good', failed: 'bad', cancelled: 'warn' }[status] || 'accent'
    const spin = (what, Icon) => (busy === what ? <Loader2 className="w-4 h-4 animate-spin" /> : <Icon className="w-4 h-4" />)
    const resumable = may('cluster:resume') && canResumeMode(clusterInfo?.mode) && !!clusterInfo
    const startedAt = clusterInfo?.startedAt || clusterInfo?.createdAt
    const version = clusterInfo?.k8sVersion || clusterInfo?.version
    const toCluster = () => navigate(isAddonJob ? `/cluster/${jobClusterId}?tab=addons&section=manage` : `/cluster/${jobClusterId}`)

    return (
        <div className="space-y-5">
            {/* what runs, how far it is, and what you can do now */}
            <header data-tone={tone} className="kz-banner p-5 sm:p-7">
                <BannerArt />
                <div className="relative flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0">
                        <div className="kz-eyebrow">{name}</div>
                        <h1 className="mt-1.5 font-display text-2xl sm:text-[32px] font-semibold leading-tight tracking-[-0.03em] text-white">{jobTitle(mode, status)}</h1>
                        <p className="mt-1.5 flex flex-wrap gap-x-2 text-sm text-slate-400">
                            {version && <span>Kubernetes {mode === 'upgrade' && clusterInfo?.targetVersion && !completed ? `${version} → ${clusterInfo.targetVersion}` : (mode === 'upgrade' && clusterInfo?.targetVersion) || version}</span>}
                            {nodes.length > 0 && <span>· {nodes.length} server{nodes.length === 1 ? '' : 's'}</span>}
                            {startedAt && (running || endedAt) && <span>· {running ? '' : 'took '}<Elapsed from={startedAt} to={running ? null : endedAt} /></span>}
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                        {running && may('cluster:delete') && <button onClick={cancel} disabled={!!busy} className="kz-btn-ghost">{spin('cancel', XCircle)} {busy === 'cancel' ? 'Cancelling…' : 'Cancel'}</button>}
                        {stopped && !canResumeMode(clusterInfo?.mode) && <button onClick={toCluster} className="kz-btn-ghost">Back to the cluster</button>}
                        {stopped && may('cluster:create') && <button onClick={retry} disabled={!!busy} className={resumable ? 'kz-btn-ghost' : 'kz-btn-primary'}>{spin('retry', RefreshCw)} {resumable ? 'Start over' : 'Try again'}</button>}
                        {stopped && resumable && <button onClick={resume} disabled={!!busy} className="kz-btn-primary">{spin('resume', RefreshCw)} {busy === 'resume' ? 'Checking the servers…' : 'Resume'}</button>}
                        {completed && !simulated && <button onClick={toCluster} className="kz-btn-primary">Open the cluster <ArrowRight className="w-4 h-4" /></button>}
                    </div>
                </div>
                <div className="relative mt-6">
                    <div className="mb-2 flex items-baseline justify-between gap-4 text-sm">
                        <span role="status" className="min-w-0 truncate text-slate-300">{completed ? 'Everything is done.' : running ? currentStep || 'Starting…' : status === 'cancelled' ? 'Stopped on request.' : 'Stopped with an error — the reason is below.'}</span>
                        <span className="shrink-0 font-display text-lg font-semibold tabular-nums text-white">{Math.round(progress)}%</span>
                    </div>
                    <div role="progressbar" aria-label="Progress" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} className="kz-jobbar"><span data-run={running || undefined} style={{ width: `${progress}%` }} /></div>
                    {running && <p className="mt-2.5 text-xs text-slate-500">You can close this page: the job goes on, and the page shows it again when you come back.</p>}
                </div>
            </header>

            {status === 'failed' && (
                <section aria-label="Why it stopped" className="kz-card !border-red-500/35 p-5 sm:p-6">
                    <div className="flex items-start gap-4">
                        <span aria-hidden="true" data-tone="bad" className="kz-stat-icon !h-10 !w-10"><AlertTriangle className="w-5 h-5" /></span>
                        <div className="min-w-0 flex-1">
                            <h2 className="text-lg font-semibold text-white">Why it stopped</h2>
                            <p className="mt-1 whitespace-pre-line break-words text-sm leading-relaxed text-slate-300">{failure?.message || 'The log below has the reason.'}</p>
                            {failure?.suggestedFix && <p className="mt-3 break-words text-sm leading-relaxed text-slate-300"><b className="text-white">What to do:</b> {failure.suggestedFix}</p>}
                            {failure?.reason && <p className="mt-2 text-xs text-slate-500">Code: <code className="font-mono">{failure.reason}</code></p>}
                            {fixWhat && firstIp && may('cluster:create') && (
                                <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:flex-row sm:items-center">
                                    <p className="min-w-0 flex-1 text-sm leading-relaxed text-slate-400"><b className="text-white">KubeEZ can repair this on {firstIp}.</b> {fixWhat}</p>
                                    <button onClick={autoFix} disabled={!!busy} className="kz-btn-primary shrink-0">{spin('fix', Wrench)} {busy === 'fix' ? 'Repairing…' : 'Repair and start again'}</button>
                                </div>
                            )}
                            {may('ai:use') && <div className="mt-4"><AiExplain url={`/api/ai/explain/install/${installationId}`} label="Explain this failure with AI"
                                hint="KubeEZ AI reads the whole log, finds the first real error and shows the lines that prove it." /></div>}
                        </div>
                    </div>
                </section>
            )}

            {completed && !isAddonJob && !simulated && (
                <section aria-label="What next" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {[
                        may('kubeconfig:download') && [Download, 'Download kubeconfig', 'Use kubectl from your computer', downloadKubeconfig, 'kubeconfig'],
                        may('addon:install') && [Package, 'Install add-ons', 'Monitoring, storage, GitOps…', () => setDialog('addons')],
                        may('cluster:scale') && [Plus, 'Add servers', 'More control-planes or workers', () => onScaleCluster({ ...clusterInfo, clusterName: name, id: jobClusterId })],
                        may('cluster:upgrade') && [Rocket, 'Upgrade Kubernetes', `Now on ${(mode === 'upgrade' && clusterInfo?.targetVersion) || version}`, () => setDialog('upgrade')]
                    ].filter(Boolean).map(([Icon, title, text, onClick, what]) => (
                        <button key={title} type="button" onClick={onClick} disabled={!!busy} className="kz-pick flex items-center gap-3.5 p-4">
                            <span aria-hidden="true" data-tone="accent" className="kz-stat-icon !h-10 !w-10">{what ? spin(what, Icon) : <Icon className="w-4 h-4" />}</span>
                            <span className="min-w-0"><span className="block text-sm font-semibold text-white">{title}</span><span className="block truncate text-xs text-slate-400">{text}</span></span>
                        </button>
                    ))}
                </section>
            )}

            {completed && <LiveHealth health={health} error={healthError} simulated={!!simulated} clusterInfo={clusterInfo} />}

            <div className="grid items-start gap-5 lg:grid-cols-[300px_minmax(0,1fr)]">
                <div className="grid gap-5 sm:max-lg:grid-cols-2">
                    <section aria-label="Steps" className="kz-card p-5">
                        <h2 className="mb-4 text-base font-semibold text-white">Steps</h2>
                        <Stages job={clusterInfo} progress={progress} status={status} step={currentStep} />
                    </section>
                    {!completed && nodes.length > 0 && (
                        <section aria-label="Servers" className="kz-card p-5">
                            <h2 className="mb-1.5 text-base font-semibold text-white">Servers</h2>
                            <Servers nodes={nodes} />
                        </section>
                    )}
                </div>
                <JobLog logs={logs} running={running} name={name} />
            </div>

            {dialog === 'addons' && <AddonsDialog isFreePlan={isFreePlan} installed={clusterInfo?.addons || {}} busy={busy === 'addons'} onClose={() => setDialog(null)} onStart={startAddons} />}
            {dialog === 'upgrade' && <UpgradeDialog version={(mode === 'upgrade' && clusterInfo?.targetVersion) || version} busy={busy === 'upgrade'} onClose={() => setDialog(null)} onStart={startUpgrade} />}
            {question}
        </div>
    )
}
