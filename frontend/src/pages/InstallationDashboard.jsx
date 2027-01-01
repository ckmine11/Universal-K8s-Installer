import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useToast } from '../components/ToastProvider'
import { apiFetch, useAuth } from '../context/AuthContext'
import { can } from '../config/permissions'
import { useInstallationTracker } from '../context/InstallationTrackerContext'
import { HealthSkeleton } from '../components/Skeleton'
import { ADDONS_LIST, WIZARD_ADDONS } from '../config/addons'
import { addonIcon } from '../config/addonIcons'
import { useK8sVersions, upgradeOptions } from '../config/versions'
import { ClusterTopology3D } from '../components/LazyHeavy'
import AiExplain from '../components/ai/AiExplain'
import {
    CheckCircle2,
    XCircle,
    Loader2,
    Download,
    RefreshCw,
    Terminal,
    Activity,
    Plus,
    Zap,
    Package,
    Network,
    BarChart3,
    LayoutDashboard,
    Shield,
    Database,
    GitBranch,
    Sparkles,
    AlertTriangle,
    Lock,
    Rocket
, Compass } from 'lucide-react'

export default function InstallationDashboard({ installationId, onGoHome, onScaleCluster }) {
    const { toast } = useToast()
    const { user } = useAuth()
    const canAi = can(user?.role, 'ai:use')
    const canCancel = can(user?.role, 'cluster:delete')
    const canResume = can(user?.role, 'cluster:resume')
    const navigate = useNavigate()
    const { trackInstallation, updateInstallation } = useInstallationTracker()
    const [status, setStatus] = useState('running') // 'running', 'completed', 'failed'
    const [progress, setProgress] = useState(0)
    const [logs, setLogs] = useState([])
    const [currentStep, setCurrentStep] = useState('Initializing...')
    const [clusterInfo, setClusterInfo] = useState(null)
    // the cluster this job works on (its own id only for a new installation)
    const jobClusterId = clusterInfo?.originalClusterId || installationId
    const isAddonJob = ['addon-only', 'addon-uninstall', 'addon-reinstall'].includes(clusterInfo?.mode)
    const logsEndRef = useRef(null)
    const wsRef = useRef(null)
    const [health, setHealth] = useState(null)
    const [healthError, setHealthError] = useState(null)
    const [errorState, setErrorState] = useState(null)
    // The failure popup can be closed ("fix manually") and stays closed for this
    // installation, even after a refresh; the header can reopen it.
    const dismissKey = `kz-error-dismissed-${installationId}`
    const [errorDismissed, setErrorDismissed] = useState(() => {
        try { return sessionStorage.getItem(dismissKey) === '1' } catch { return false }
    })
    const closeErrorPopup = () => {
        setErrorDismissed(true)
        try { sessionStorage.setItem(dismissKey, '1') } catch { /* private mode */ }
    }
    const reopenErrorPopup = () => {
        setErrorDismissed(false)
        try { sessionStorage.removeItem(dismissKey) } catch { /* private mode */ }
    }
    // A retry navigates to a NEW installation in the same component — reset
    useEffect(() => {
        try { setErrorDismissed(sessionStorage.getItem(dismissKey) === '1') } catch { setErrorDismissed(false) }
    }, [installationId])
    const [isFixing, setIsFixing] = useState(false)

    // Add-on Management State
    const [isAddonModalOpen, setIsAddonModalOpen] = useState(false)
    const [addonSelection, setAddonSelection] = useState({
        ingress: false,
        monitoring: false,
        logging: false,
        dashboard: false
    })
    const [installingAddons, setInstallingAddons] = useState(false)
    const [isFreePlan, setIsFreePlan] = useState(false)
    const [isCancelling, setIsCancelling] = useState(false)
    const [isResuming, setIsResuming] = useState(false)
    const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false)
    const [targetVersion, setTargetVersion] = useState('')
    const k8sVersions = useK8sVersions()
    const [isUpgrading, setIsUpgrading] = useState(false)
    const [viewMode, setViewMode] = useState('3d') // 'list' | '3d'

    const handleAddonSubmit = async () => {
        // Validation: At least one addon must be selected
        if (!Object.values(addonSelection).some(v => v)) {
            alert('Please select at least one add-on.')
            return
        }

        setInstallingAddons(true)
        try {
            const res = await apiFetch(`/api/clusters/${jobClusterId}/addons`, {
                method: 'POST',
                body: JSON.stringify({ addons: addonSelection })
            })

            const data = await res.json()
            if (!res.ok) throw new Error(data.error || 'Failed to start addon install')

            setIsAddonModalOpen(false)
            // Redirect to the new dashboard for the Add-on installation job
            navigate(`/dashboard/${data.newInstallationId}`)

        } catch (err) {
            console.error(err)
            toast({
                title: 'Operation Failed',
                message: err.message,
                type: 'error'
            })
        } finally {
            setInstallingAddons(false)
        }
    }
    const handleUpgradeSubmit = async () => {
        if (!targetVersion) {
            alert('Please select a target version.')
            return
        }
        if (targetVersion === clusterInfo?.version || targetVersion === clusterInfo?.k8sVersion) {
            alert('Cluster is already at this version.')
            return
        }
        setIsUpgrading(true)
        try {
            const res = await apiFetch(`/api/clusters/${jobClusterId}/upgrade`, {
                method: 'POST',
                body: JSON.stringify({ targetVersion })
            })
            const data = await res.json()
            if (!res.ok) throw new Error(data.error || 'Failed to start upgrade')
            setIsUpgradeModalOpen(false)
            navigate(`/dashboard/${data.newInstallationId}`)
        } catch (err) {
            console.error(err)
            toast({
                title: 'Upgrade Failed',
                message: err.message,
                type: 'error'
            })
        } finally {
            setIsUpgrading(false)
        }
    }

    useEffect(() => {
        // Determine plan to gate premium add-ons
        apiFetch('/api/billing/subscription')
            .then(r => r.ok ? r.json() : null)
            .then(sub => { if (sub) setIsFreePlan(!sub.plan || String(sub.plan).toUpperCase() === 'FREE') })
            .catch(() => {})
    }, [])

    useEffect(() => {
        // Fetch initial status to determine mode (Install/Upgrade/Scale)
        if (installationId) {
            apiFetch(`/api/clusters/${installationId}/status`)
                .then(res => res.json())
                .then(data => {
                    // A failed installation carries an `error` field too — key off `status`
                    if (data && data.status) {
                        setClusterInfo(prev => ({ ...prev, ...data }))
                        setStatus(data.status)
                        // Restore the bar immediately after a refresh (don't wait for the socket)
                        if (typeof data.progress === 'number') setProgress(data.status === 'completed' ? 100 : data.progress)
                        if (data.currentStep) setCurrentStep(data.currentStep)
                        // After a refresh, show the failure reason again
                        if (data.status === 'failed' && data.diagnosis) setErrorState(data.diagnosis)
                        // Track this installation globally
                        trackInstallation({
                            id: installationId,
                            clusterName: data.clusterName || 'Cluster',
                            mode: data.mode || 'install',
                            status: data.status || 'running',
                            progress: data.progress || 0,
                            currentStep: data.currentStep || 'Initializing...',
                            startedAt: data.createdAt || new Date().toISOString()
                        })
                    }
                })
                .catch(err => console.error("Initial status fetch failed:", err))
        }

        if (status === 'completed' && installationId) {
            const fetchHealth = () => {
                apiFetch(`/api/clusters/${installationId}/health`)
                    .then(res => res.json())
                    .then(data => {
                        if (!data.error) {
                            setHealth(data)
                            setHealthError(null)
                        } else {
                            // Backend reported an error (e.g. SSH failed)
                            setHealth(null)
                            setHealthError(data.details || data.error)
                        }
                    })
                    .catch(err => {
                        console.error(err)
                        setHealthError('Connection Failed')
                    })
            }
            fetchHealth()
            const interval = setInterval(fetchHealth, 10000)
            return () => clearInterval(interval)
        }
    }, [status, installationId])

    useEffect(() => {
        let closedByUs = false
        let reconnectAttempts = 0
        let reconnectTimer = null
        let statusRef = 'running'

        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
        const host = window.location.host

        // Check the real backend status — used when the socket drops, so we
        // don't falsely mark a still-running install as failed.
        const checkBackendStatus = async () => {
            try {
                const res = await apiFetch(`/api/clusters/${installationId}/status`)
                if (!res.ok) return null
                const data = await res.json()
                return data?.status || null
            } catch { return null }
        }

        const connect = () => {
            const ws = new WebSocket(`${protocol}//${host}/ws/installation/${installationId}`)
            wsRef.current = ws

            ws.onopen = () => {
                if (reconnectAttempts > 0) {
                    addLog('info', 'Reconnected to installation stream')
                } else {
                    addLog('info', 'Connected to installation stream')
                }
                reconnectAttempts = 0
            }

            ws.onmessage = (event) => {
                const data = JSON.parse(event.data)

                if (data.type === 'heartbeat') {
                    return // keepalive — ignore
                } else if (data.type === 'log') {
                    addLog(data.level, data.message)
                } else if (data.type === 'progress') {
                    statusRef = 'running'
                    setProgress(data.progress)
                    setCurrentStep(data.step)
                    updateInstallation(installationId, {
                        progress: data.progress,
                        currentStep: data.step,
                        status: 'running'
                    })
                } else if (data.type === 'status') {
                    statusRef = data.status
                    setStatus(data.status)
                    updateInstallation(installationId, {
                        status: data.status,
                        progress: data.status === 'completed' ? 100 : undefined
                    })
                    if (data.status === 'completed') {
                        setProgress(100)
                        setClusterInfo(prev => ({ ...prev, ...data.clusterInfo }))   // keep mode / originalClusterId
                        toast({ title: 'Mission Accomplished', message: 'Infrastructure is now live and fully operational.', type: 'success' })
                    }
                    if (data.status === 'failed' && data.diagnosis) {
                        setErrorState(data.diagnosis)
                        toast({ title: 'Installation Halted', message: data.diagnosis.message || 'A critical error occurred.', type: 'error', duration: Infinity })
                    }
                } else if (data.type === 'milestone') {
                    toast({ title: 'Milestone Reached', message: data.message, type: 'success' })
                }
            }

            ws.onerror = () => {
                // Don't fail here — let onclose decide whether to reconnect
                console.warn('WebSocket error (will attempt recovery)')
            }

            ws.onclose = async (event) => {
                console.log('WebSocket disconnected', event.code)
                if (closedByUs) return

                // If the install already finished, nothing to recover
                if (statusRef === 'completed' || statusRef === 'failed') {
                    return
                }

                // Verify real backend state before assuming the worst
                const backendStatus = await checkBackendStatus()
                if (backendStatus === 'completed' || backendStatus === 'failed') {
                    statusRef = backendStatus
                    setStatus(backendStatus)
                    updateInstallation(installationId, { status: backendStatus })
                    return
                }
                if (backendStatus === null) {
                    // Backend truly doesn't know this install (expired/restarted)
                    addLog('warning', 'Installation session not found on server — it may have finished or expired.')
                    return
                }

                // Still running — auto-reconnect with backoff (backend replays logs)
                reconnectAttempts++
                const delay = Math.min(2000 * reconnectAttempts, 15000)
                addLog('info', `Connection dropped — reconnecting in ${Math.round(delay / 1000)}s (attempt ${reconnectAttempts})...`)
                reconnectTimer = setTimeout(connect, delay)
            }
        }

        connect()

        return () => {
            closedByUs = true
            if (reconnectTimer) clearTimeout(reconnectTimer)
            const ws = wsRef.current
            if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
                ws.close()
            }
        }
    }, [installationId])

    useEffect(() => {
        // Auto-scroll logs to bottom
        logsEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }, [logs])

    const addLog = (level, message) => {
        setLogs(prev => [...prev, {
            level,
            message,
            timestamp: new Date().toLocaleTimeString()
        }])
    }

    const downloadKubeconfig = async () => {
        try {
            const res = await apiFetch(`/api/clusters/${jobClusterId}/kubeconfig`)

            if (!res.ok) {
                const errData = await res.json()
                throw new Error(errData.details || errData.error || 'Download failed')
            }

            const blob = await res.blob()
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = `kubeconfig-${jobClusterId}.yaml`
            a.click()
            URL.revokeObjectURL(url)
        } catch (error) {
            console.error('Download error:', error)
            alert('Failed to download Kubeconfig: ' + error.message)
        }
    }

    const handleCancel = async () => {
        if (!confirm('Cancel this installation? It will stop after the current step. You can Resume later to continue where it left off.')) return
        setIsCancelling(true)
        addLog('warning', '⛔ Requesting cancellation...')
        try {
            const res = await apiFetch(`/api/clusters/${installationId}/cancel`, { method: 'POST' })
            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Cancel request failed')
            setStatus('cancelled')
        } catch (err) {
            addLog('error', `Cancel failed: ${err.message}`)
        } finally {
            setIsCancelling(false)
        }
    }

    const handleResumeFromDashboard = async () => {
        setIsResuming(true)
        try {
            // Analyze current cluster state, then resume from where it stopped
            const clusterId = jobClusterId
            const aRes = await apiFetch(`/api/clusters/${clusterId}/analyze`, { method: 'POST' })
            const analysis = await aRes.json()
            if (!aRes.ok) throw new Error(analysis.error || 'Analysis failed')

            const rRes = await apiFetch(`/api/clusters/${clusterId}/resume`, {
                method: 'POST',
                body: JSON.stringify({ analysis })
            })
            const rData = await rRes.json()
            if (!rRes.ok) throw new Error(rData.error || 'Resume failed')
            navigate(`/dashboard/${rData.resumeInstallationId}`, { replace: true })
        } catch (err) {
            addLog('error', `Resume failed: ${err.message}`)
            alert('Resume failed: ' + err.message)
            setIsResuming(false)
        }
    }

    const handleAutoFix = async () => {
        if (!errorState || !errorState.fixAction) return

        setIsFixing(true)
        try {
            // 1. Get Status to find IP
            const statusRes = await apiFetch(`/api/clusters/${installationId}/status`)
            if (!statusRes.ok) throw new Error('Failed to fetch status')

            const installationData = await statusRes.json()
            const targetIp = installationData.masterNodes[0].ip

            // 2. Execute Fix
            addLog('info', `Attempting to fix ${errorState.reason}...`)
            const fixRes = await apiFetch('/api/clusters/action/fix', {
                method: 'POST',
                body: JSON.stringify({
                    installationId,
                    nodeIp: targetIp,
                    fixAction: errorState.fixAction
                })
            })
            if (!fixRes.ok) throw new Error('Fix action failed')

            addLog('success', '✅ Fix applied. Restarting installation...')

            // 3. Retry Installation (Clone & Restart)
            const retryRes = await apiFetch(`/api/clusters/${installationId}/retry`, {
                method: 'POST'
            })
            const retryData = await retryRes.json()

            if (retryData.success && retryData.newInstallationId) {
                // 4. Redirect to new dashboard
                setTimeout(() => {
                    setIsFixing(false)
                    setErrorState(null)
                    navigate(`/dashboard/${retryData.newInstallationId}`, { replace: true })
                }, 2000)
            } else {
                throw new Error('Retry failed to start')
            }

        } catch (err) {
            console.error(err)
            setIsFixing(false)
            alert('Failed to trigger auto-fix/retry: ' + err.message)
        }
    }

    const handleRetry = async () => {
        // Removed confirm dialog as it may be blocked
        setIsFixing(true)
        addLog('info', 'Initiating retry...')

        try {
            const res = await apiFetch(`/api/clusters/${installationId}/retry`, {
                method: 'POST'
            })

            const data = await res.json()
            if (!res.ok) throw new Error(data.error || 'Retry failed')

            if (data.success && data.newInstallationId) {
                navigate(`/dashboard/${data.newInstallationId}`, { replace: true })
            }
        } catch (err) {
            console.error('Retry error:', err)
            alert(err.message)
            setIsFixing(false)
        }
    }

    return (
        <div className="max-w-7xl mx-auto relative">
            {/* Smart Error Rescue Modal */}
            {status === 'failed' && errorState && !errorDismissed && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in">
                    <div className="bg-[#16161b] border border-red-500/30 rounded-3xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-8 shadow-2xl relative">
                        {/* Background Pulse */}
                        <div className="absolute top-0 right-0 w-64 h-64 bg-red-500/10 rounded-full blur-[80px] pointer-events-none animate-pulse"></div>

                        <div className="relative z-10">
                            <div className="flex items-center space-x-4 mb-6">
                                <div className="p-4 bg-red-500/10 rounded-2xl border border-red-500/20">
                                    <Activity className="w-8 h-8 text-red-500" />
                                </div>
                                <div>
                                    <h2 className="text-2xl font-black text-white">{({ upgrade: 'Upgrade Halted', scale: 'Adding Nodes Halted', 'addon-only': 'Add-on Installation Halted', 'addon-uninstall': 'Add-on Uninstall Halted', 'addon-reinstall': 'Add-on Reinstall Halted' }[clusterInfo?.mode]) || 'Installation Halted'}</h2>
                                    <p className="text-red-400 font-medium">Error Code: {errorState.reason || 'UNKNOWN_ERROR'}</p>
                                </div>
                            </div>

                            <div className="space-y-6 mb-8">
                                <div className="p-6 bg-white/5 rounded-2xl border border-white/10">
                                    <h3 className="text-xs font-black uppercase text-gray-500 tracking-widest mb-2">Diagnosis</h3>
                                    <p className="text-lg text-gray-200">{errorState.message}</p>
                                </div>

                                <div className="p-6 bg-blue-500/10 rounded-2xl border border-blue-500/20 flex items-start space-x-4">
                                    <Zap className="w-6 h-6 text-blue-400 mt-1 shrink-0" />
                                    <div>
                                        <h3 className="text-sm font-black uppercase text-blue-400 tracking-widest mb-1">Suggested Fix</h3>
                                        <p className="text-blue-100">{errorState.suggestedFix}</p>
                                    </div>
                                </div>

                                {canAi && <AiExplain url={`/api/ai/explain/install/${installationId}`} label="Explain this failure with AI"
                                    hint="KubeEZ AI reads the whole log, finds the first real error and shows the lines that prove it." />}
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <button
                                    onClick={closeErrorPopup}
                                    className="px-6 py-4 rounded-xl border border-white/10 hover:bg-white/5 text-gray-400 font-bold transition-colors"
                                >
                                    Close — I'll fix it manually
                                </button>
                                <button
                                    onClick={handleAutoFix}
                                    disabled={isFixing}
                                    className="px-6 py-4 rounded-xl bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 text-white font-black shadow-lg shadow-blue-600/20 transition-all flex items-center justify-center space-x-2 disabled:opacity-50 disabled:cursor-not-allowed group"
                                >
                                    {isFixing ? (
                                        <>
                                            <Loader2 className="w-5 h-5 animate-spin" />
                                            <span>Applying Fix & Retrying...</span>
                                        </>
                                    ) : (
                                        <>
                                            <Terminal className="w-5 h-5 group-hover:scale-110 transition-transform" />
                                            <span>Run Auto-Fix & Resume</span>
                                        </>
                                    )}
                                </button>
                            </div>

                            {/* Live transparency during fixing */}
                            {isFixing && (
                                <div className="mt-5 p-4 bg-blue-500/5 border border-blue-500/20 rounded-2xl">
                                    <p className="text-blue-300 text-sm font-bold mb-2 flex items-center gap-2">
                                        <Loader2 className="w-4 h-4 animate-spin" /> Auto-Doctor is repairing the node
                                    </p>
                                    <ul className="text-xs text-slate-400 space-y-1 list-disc list-inside">
                                        <li>Setting reliable DNS (8.8.8.8, 1.1.1.1)</li>
                                        <li>Forcing IPv4 for package downloads</li>
                                        <li>Repointing EOL repositories to the working archive</li>
                                        <li>Clearing stale cache, then resuming the installation</li>
                                    </ul>
                                    <p className="text-[11px] text-slate-500 mt-2">Watch the live log below for step-by-step progress.</p>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Add-on Selection Modal */}
            {isAddonModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in">
                    <div className="bg-[#16161b]/95 backdrop-blur-xl border border-white/10 rounded-[32px] max-w-5xl w-full p-10 shadow-2xl relative overflow-hidden">
                        <h2 className="text-2xl font-bold mb-2">Install Add-ons</h2>
                        <p className="text-gray-400 mb-6">Select additional components to install on your cluster.</p>

                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 my-8 max-h-[60vh] overflow-y-auto pr-2 custom-scrollbar">
                            {WIZARD_ADDONS.map(addon => {
                                // Map icon name to component
                                const Icon = addonIcon(addon.iconName);
                                const locked = addon.tier === 'pro' && isFreePlan;
                                const isSelected = addonSelection[addon.key] && !locked;

                                return (
                                    <div
                                        key={addon.key}
                                        onClick={() => {
                                            if (locked) {
                                                toast({ title: 'Pro add-on', message: `${addon.name} is available on Pro & Enterprise plans. Upgrade to unlock.`, type: 'info' })
                                                return
                                            }
                                            setAddonSelection(p => ({ ...p, [addon.key]: !p[addon.key] }))
                                        }}
                                        className={`group relative p-6 rounded-2xl border transition-all duration-300 overflow-hidden ${locked
                                            ? 'bg-white/[0.02] border-white/5 opacity-60 cursor-not-allowed'
                                            : isSelected
                                            ? 'bg-blue-500/5 border-blue-500 ring-1 ring-blue-500/50 shadow-lg shadow-blue-500/10 cursor-pointer'
                                            : 'bg-white/5 border-white/10 hover:bg-white/10 hover:border-white/20 hover:shadow-xl hover:shadow-black/20 cursor-pointer'
                                            }`}
                                    >
                                        {/* Selection Indicator / Lock */}
                                        {locked ? (
                                            <div className="absolute top-4 right-4 flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-400 text-[9px] font-black uppercase tracking-widest">
                                                <Lock className="w-3 h-3" /> Pro
                                            </div>
                                        ) : (
                                            <div className={`absolute top-4 right-4 w-6 h-6 rounded-full border flex items-center justify-center transition-all duration-300 ${isSelected
                                                ? 'bg-blue-500 border-blue-500 scale-110'
                                                : 'border-white/20 group-hover:border-white/40'
                                                }`}>
                                                {isSelected && <CheckCircle2 className="w-4 h-4 text-white" />}
                                            </div>
                                        )}

                                        {/* Badge */}
                                        {addon.badge && !locked && (
                                            <div className={`absolute top-4 left-4 px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider border ${addon.badgeColor} backdrop-blur-md bg-black/20`}>
                                                {addon.badge}
                                            </div>
                                        )}

                                        <div className="mt-8">
                                            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center mb-4 transition-all duration-300 ${isSelected
                                                ? `bg-gradient-to-br ${addon.gradient} shadow-lg scale-110`
                                                : 'bg-white/5 border border-white/10 group-hover:scale-110 group-hover:bg-white/10'
                                                }`}>
                                                <Icon className="w-6 h-6 text-white" />
                                            </div>

                                            <h3 className={`font-bold text-lg mb-2 transition-colors ${isSelected ? 'text-white' : 'text-slate-200 group-hover:text-white'}`}>
                                                {addon.name}
                                            </h3>
                                            <p className={`text-sm leading-relaxed transition-colors ${isSelected ? 'text-blue-100/80' : 'text-slate-400 group-hover:text-slate-300'}`}>
                                                {addon.desc}
                                            </p>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        <div className="flex space-x-3">
                            <button
                                onClick={() => setIsAddonModalOpen(false)}
                                className="flex-1 px-4 py-3 rounded-xl border border-white/10 hover:bg-white/5 transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleAddonSubmit}
                                disabled={installingAddons}
                                className="flex-1 px-4 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 font-bold transition-colors disabled:opacity-50 flex items-center justify-center"
                            >
                                {installingAddons ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Start Installation'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Upgrade Selection Modal */}
            {isUpgradeModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in">
                    <div className="bg-[#16161b]/95 backdrop-blur-xl border border-white/10 rounded-[32px] max-w-xl w-full p-10 shadow-2xl relative overflow-hidden">
                        {/* Animated Background Gradients */}
                        <div className="absolute top-0 right-0 w-64 h-64 bg-blue-500/10 rounded-full blur-[80px] pointer-events-none animate-pulse"></div>

                        <div className="relative z-10">
                            <div className="flex items-center space-x-4 mb-6">
                                <div className="p-4 bg-blue-500/10 rounded-2xl border border-blue-500/20">
                                    <Rocket className="w-7 h-7 text-blue-400" />
                                </div>
                                <div>
                                    <h2 className="text-2xl font-black text-white">Upgrade Engine</h2>
                                    <p className="text-gray-400 text-sm font-medium">Select target version to begin the rolling upgrade.</p>
                                </div>
                            </div>

                            <div className="space-y-6 mb-8">
                                <div className="p-6 bg-white/5 border border-white/10 rounded-2xl backdrop-blur-md">
                                    <p className="text-xs font-black uppercase text-gray-500 tracking-widest mb-1">Current Version</p>
                                    <div className="flex items-center space-x-2">
                                        <div className="w-2 h-2 rounded-full bg-emerald-500"></div>
                                        <p className="text-xl font-black text-white">v{clusterInfo?.version || clusterInfo?.k8sVersion}</p>
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <label className="text-xs font-black uppercase tracking-widest text-slate-500 ml-1">Target Version</label>
                                    <div className="relative">
                                        <select
                                            className="w-full px-6 py-4 rounded-2xl bg-black/40 border border-white/10 text-white focus:outline-none focus:border-blue-500 transition-all font-bold appearance-none cursor-pointer"
                                            value={targetVersion}
                                            onChange={(e) => setTargetVersion(e.target.value)}
                                        >
                                            <option value="" disabled>Select Kubernetes Version</option>
                                            {upgradeOptions(clusterInfo?.k8sVersion || clusterInfo?.version, k8sVersions).map((u, i) => (
                                                <option key={u.version} value={u.version}>
                                                    v{u.version} — {u.kind === 'minor' ? 'next version' : 'fixes for your version'}{i === 0 ? ' (Recommended)' : ''}
                                                </option>
                                            ))}
                                        </select>
                                        <div className="absolute right-6 top-1/2 -translate-y-1/2 pointer-events-none text-slate-500">
                                            <Zap size={18} />
                                        </div>
                                    </div>
                                </div>

                                <div className="p-6 bg-orange-500/10 border border-orange-500/20 rounded-2xl flex items-start space-x-4">
                                    <AlertTriangle className="w-6 h-6 text-orange-400 mt-0.5 shrink-0" />
                                    <div>
                                        <p className="text-sm font-bold text-orange-200 mb-1">Critical Awareness</p>
                                        <p className="text-xs text-orange-200/70 leading-relaxed">
                                            This is a rolling upgrade. Nodes will be drained and updated one by one. Ensure all nodes are 'Ready' before proceeding.
                                        </p>
                                    </div>
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <button
                                    onClick={() => setIsUpgradeModalOpen(false)}
                                    className="px-6 py-4 rounded-xl border border-white/10 hover:bg-white/5 text-gray-400 font-bold transition-all"
                                >
                                    Abort
                                </button>
                                <button
                                    onClick={handleUpgradeSubmit}
                                    disabled={isUpgrading || !targetVersion}
                                    className="px-6 py-4 rounded-xl bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 text-white font-black shadow-lg shadow-blue-600/20 transition-all flex items-center justify-center space-x-2 disabled:opacity-50 disabled:cursor-not-allowed group"
                                >
                                    {isUpgrading ? (
                                        <>
                                            <Loader2 className="w-5 h-5 animate-spin" />
                                            <span>Processing...</span>
                                        </>
                                    ) : (
                                        <>
                                            <Rocket className="w-5 h-5 group-hover:scale-110 transition-transform" />
                                            <span>Start Upgrade</span>
                                        </>
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Header */}
            <div className="glass rounded-2xl p-8 mb-6">
                <div className="flex items-center justify-between">
                    <div>
                        <h1 className="text-3xl font-bold mb-2">
                            {status === 'running' && ({ upgrade: 'Upgrading Kubernetes Cluster...', scale: 'Adding Nodes to the Cluster...', 'addon-only': 'Installing Add-ons...', 'addon-uninstall': 'Uninstalling Add-on...', 'addon-reinstall': 'Reinstalling Add-on...' }[clusterInfo?.mode] || 'Installing Kubernetes Cluster...')}
                            {status === 'completed' && ({ upgrade: '✅ Cluster Upgrade Complete!', scale: '✅ Nodes Added!', 'addon-only': '✅ Add-ons Installed!', 'addon-uninstall': '✅ Add-on Uninstalled!', 'addon-reinstall': '✅ Add-on Reinstalled!' }[clusterInfo?.mode] || '✅ Cluster Installation Complete!')}
                            {status === 'failed' && ({ upgrade: '❌ Upgrade Failed', scale: '❌ Adding Nodes Failed', 'addon-only': '❌ Add-on Installation Failed', 'addon-uninstall': '❌ Add-on Uninstall Failed', 'addon-reinstall': '❌ Add-on Reinstall Failed' }[clusterInfo?.mode] || '❌ Installation Failed')}
                            {status === 'cancelled' && '⛔ Installation Cancelled'}
                        </h1>
                        <p className="text-gray-400">Installation ID: {installationId}</p>
                    </div>

                    <div className="flex items-center gap-3">
                        {/* Cancel — only while running */}
                        {canCancel && status === 'running' && (
                            <button
                                onClick={handleCancel}
                                disabled={isCancelling}
                                className="flex items-center space-x-2 px-5 py-3 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 rounded-xl font-bold transition-all active:scale-95 disabled:opacity-50"
                            >
                                {isCancelling ? <Loader2 className="w-4 h-4 animate-spin" /> : <XCircle className="w-4 h-4" />}
                                <span>{isCancelling ? 'Cancelling...' : 'Cancel Installation'}</span>
                            </button>
                        )}

                        {/* Reopen the failure details after closing the popup */}
                        {status === 'failed' && errorState && errorDismissed && (
                            <button
                                onClick={reopenErrorPopup}
                                className="flex items-center space-x-2 px-5 py-3 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300 rounded-xl font-bold transition-all active:scale-95"
                            >
                                <XCircle className="w-4 h-4" />
                                <span>View error details</span>
                            </button>
                        )}

                        {/* Add-on jobs: back to the cluster (Manage Add-ons → Repair / Logs) */}
                        {isAddonJob && status !== 'running' && clusterInfo?.originalClusterId && (
                            <button
                                onClick={() => navigate(`/cluster/${clusterInfo.originalClusterId}?tab=addons&section=manage`)}
                                className="flex items-center space-x-2 px-5 py-3 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl font-bold transition-colors"
                            >
                                <span>Back to cluster</span>
                            </button>
                        )}

                        {/* Resume — after cancel or failure (skips completed steps); not for add-on jobs */}
                        {/* (an upgrade or added nodes are tried again from the cluster page) */}
                        {['upgrade', 'scale'].includes(clusterInfo?.mode) && (status === 'cancelled' || status === 'failed') && (
                            <button onClick={() => navigate(`/cluster/${jobClusterId}`)}
                                className="flex items-center space-x-2 px-5 py-3 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl font-bold transition-colors">
                                <span>Back to cluster</span>
                            </button>
                        )}
                        {canResume && !isAddonJob && !['upgrade', 'scale'].includes(clusterInfo?.mode) && (status === 'cancelled' || status === 'failed') && (
                            <button
                                onClick={handleResumeFromDashboard}
                                disabled={isResuming}
                                className="flex items-center space-x-2 px-5 py-3 bg-gradient-to-r from-blue-600 to-blue-500 hover:from-blue-500 hover:to-blue-400 text-white rounded-xl font-bold transition-all active:scale-95 disabled:opacity-50"
                            >
                                {isResuming ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                                <span>{isResuming ? 'Analyzing...' : 'Resume Installation'}</span>
                            </button>
                        )}

                        {(status === 'completed' || status === 'cancelled') && (
                            <button
                                onClick={onGoHome}
                                className="flex items-center space-x-2 px-6 py-3 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl transition-colors"
                            >
                                <span>Go Home</span>
                            </button>
                        )}
                    </div>
                </div>
            </div>

            <div className="grid grid-cols-3 gap-6 mb-6">
                {/* Progress Card */}
                <div className="glass rounded-2xl p-6">
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="font-semibold">Progress</h3>
                        {status === 'running' && <Loader2 className="w-5 h-5 animate-spin text-blue-500" />}
                        {status === 'completed' && <CheckCircle2 className="w-5 h-5 text-green-500" />}
                        {status === 'failed' && <XCircle className="w-5 h-5 text-red-500" />}
                    </div>

                    <div className="mb-2">
                        <div className="flex items-center justify-between text-sm mb-1">
                            <span className="text-gray-400">Overall Progress</span>
                            <span className="font-bold text-2xl">{progress}%</span>
                        </div>
                        <div className="w-full bg-white/10 rounded-full h-3 overflow-hidden">
                            <div
                                className="h-full bg-gradient-to-r from-blue-500 to-purple-500 transition-all duration-500 ease-out"
                                style={{ width: `${progress}%` }}
                            />
                        </div>
                    </div>

                    <p className="text-sm text-gray-400 mt-4">{currentStep}</p>
                </div>

                {/* Status Card */}
                <div className="glass rounded-2xl p-6">
                    <div className="flex items-center space-x-3 mb-4">
                        <Activity className="w-5 h-5 text-blue-500" />
                        <h3 className="font-semibold">Status</h3>
                    </div>

                    <div className="space-y-2 text-sm">
                        <div className="flex items-center justify-between">
                            <span className="text-gray-400">State:</span>
                            <span className={`font-medium capitalize ${status === 'running' ? 'text-blue-400' :
                                status === 'completed' ? 'text-green-400' :
                                    'text-red-400'
                                }`}>
                                {status}
                            </span>
                        </div>
                        <div className="flex items-center justify-between">
                            <span className="text-gray-400">Started:</span>
                            <span className="font-medium">{new Date().toLocaleTimeString()}</span>
                        </div>
                        {status === 'completed' && clusterInfo && (
                            <>
                                <div className="flex items-center justify-between">
                                    <span className="text-gray-400">Nodes:</span>
                                    <span className="font-medium">{Array.isArray(clusterInfo.nodes) ? clusterInfo.nodes.length : clusterInfo.nodes}</span>
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-gray-400">Version:</span>
                                    <span className="font-medium">v{clusterInfo.version}</span>
                                </div>
                            </>
                        )}
                    </div>
                </div>

                {/* Actions Card */}
                <div className="glass rounded-2xl p-6">
                    <div className="flex items-center space-x-3 mb-4">
                        <Terminal className="w-5 h-5 text-blue-500" />
                        <h3 className="font-semibold">Actions</h3>
                    </div>

                    {status === 'completed' ? (
                        <div className="space-y-3">
                            <button
                                onClick={downloadKubeconfig}
                                className="w-full flex items-center justify-center space-x-2 px-4 py-3 bg-green-600 hover:bg-green-700 rounded-lg transition-colors"
                            >
                                <Download className="w-5 h-5" />
                                <span>Download Kubeconfig</span>
                            </button>
                            <button
                                onClick={() => onScaleCluster({ ...clusterInfo, id: jobClusterId })}
                                className="w-full flex items-center justify-center space-x-2 px-4 py-3 bg-purple-600 hover:bg-purple-700 rounded-lg transition-colors"
                            >
                                <Plus className="w-5 h-5" />
                                <span>Scale This Cluster</span>
                            </button>
                            <button
                                onClick={() => setIsAddonModalOpen(true)}
                                className="w-full flex items-center justify-center space-x-2 px-4 py-3 bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors"
                            >
                                <Package className="w-5 h-5" />
                                <span>Install Add-ons</span>
                            </button>
                            <button
                                onClick={() => setIsUpgradeModalOpen(true)}
                                className="w-full flex items-center justify-center space-x-2 px-4 py-3 bg-cyan-600 hover:bg-cyan-700 rounded-lg transition-colors"
                            >
                                <Rocket className="w-5 h-5" />
                                <span>Upgrade Cluster</span>
                            </button>
                        </div>
                    ) : status === 'failed' ? (
                        <div className="space-y-3">
                            <button
                                onClick={handleRetry}
                                disabled={isFixing}
                                className="w-full flex items-center justify-center space-x-2 px-4 py-3 bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50"
                            >
                                {isFixing ? <Loader2 className="w-5 h-5 animate-spin" /> : <RefreshCw className="w-5 h-5" />}
                                <span>{isFixing ? 'Retrying...' : 'Retry Installation'}</span>
                            </button>
                            <button
                                onClick={onGoHome}
                                className="w-full flex items-center justify-center space-x-2 px-4 py-3 bg-gray-700 hover:bg-gray-600 rounded-lg transition-colors"
                            >
                                <span>← Go Home</span>
                            </button>
                        </div>
                    ) : (
                        <div className="text-sm text-gray-400">
                            Actions will be available after installation completes
                        </div>
                    )}
                </div>
            </div>

            {/* Scaling Section (Visible always for management) */}
            <div className="glass rounded-2xl p-8 mb-6 border-l-4 border-blue-500">
                <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-4">
                        <div className="p-3 bg-blue-500/20 rounded-xl">
                            <Plus className="w-8 h-8 text-blue-400" />
                        </div>
                        <div>
                            <h2 className="text-xl font-bold">Scale Your Cluster</h2>
                            <p className="text-gray-400 text-sm">Need more power? Easily add additional Master or Worker nodes to your active cluster.</p>
                        </div>
                    </div>
                    <button
                        onClick={() => onScaleCluster({ ...clusterInfo, id: jobClusterId })}
                        className="px-8 py-3 bg-blue-600 hover:bg-blue-700 rounded-lg font-bold transition-all shadow-lg shadow-blue-500/20"
                    >
                        Add New Node
                    </button>
                </div>
            </div>

            {status === 'failed' && canAi && (!errorState || errorDismissed) && (
                <div className="mb-6"><AiExplain url={`/api/ai/explain/install/${installationId}`} label="Explain this failure with AI"
                    hint="KubeEZ AI reads the whole log, finds the first real error and shows the lines that prove it." /></div>
            )}

            {/* Real-time Logs */}
            <div className="glass rounded-2xl p-6">
                <div className="flex items-center space-x-3 mb-4">
                    <Terminal className="w-5 h-5 text-blue-500" />
                    <h3 className="font-semibold">Installation Logs</h3>
                    <span className="text-xs text-gray-400">({logs.length} entries)</span>
                </div>

                <div className="terminal kz-dark max-h-96 overflow-y-auto">
                    {logs.map((log, index) => (
                        <div key={index} className={`log-line log-${log.level}`}>
                            <span className="text-gray-500">[{log.timestamp}]</span> {log.message}
                        </div>
                    ))}
                    <div ref={logsEndRef} />

                    {logs.length === 0 && (
                        <div className="text-gray-500 text-center py-8">
                            Waiting for installation logs...
                        </div>
                    )}
                </div>
            </div>


            {/* Smart Management Console (Shown after completion) */}
            {status === 'completed' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
                    {/* Node Health Monitor */}
                    <div className="glass rounded-[32px] p-8 border border-white/5 relative overflow-hidden">
                        <div className="flex items-center justify-between mb-8">
                            <div className="flex items-center space-x-3">
                                <div className="p-2 bg-green-500/20 rounded-lg">
                                    <Activity className="w-5 h-5 text-green-400" />
                                </div>
                                <h3 className="text-xl font-bold">Node Health Monitor</h3>
                            </div>
                            <div className="flex items-center space-x-2">
                                <div className="bg-black/20 p-1 rounded-lg flex space-x-1">
                                    <button
                                        onClick={() => setViewMode('list')}
                                        className={`px-3 py-1 text-xs font-bold rounded-md transition-all ${viewMode === 'list' ? 'bg-white/10 text-white shadow' : 'text-gray-500 hover:text-gray-300'}`}
                                    >
                                        LIST
                                    </button>
                                    <button
                                        onClick={() => setViewMode('3d')}
                                        className={`px-3 py-1 text-xs font-bold rounded-md transition-all ${viewMode === '3d' ? 'bg-blue-500 text-white shadow-lg shadow-blue-500/20' : 'text-gray-500 hover:text-gray-300'}`}
                                    >
                                        3D VIEW
                                    </button>
                                </div>
                                <span className="text-xs font-mono text-green-400 bg-green-400/10 px-2 py-1 rounded">LIVE</span>
                            </div>
                        </div>

                        {(!health && !healthError) ? (
                            <HealthSkeleton />
                        ) : (
                            <>
                                <div className="grid grid-cols-3 gap-4">
                                    {[
                                        {
                                            label: 'CPU Usage',
                                            val: healthError ? 'OFF' : (health ? `${health.cpu}%` : '...'),
                                            color: 'from-blue-400 to-blue-600',
                                            percent: health ? health.cpu : 0
                                        },
                                        {
                                            label: 'Memory',
                                            val: healthError ? 'OFF' : (health ? `${health.mem}%` : '...'),
                                            color: 'from-purple-400 to-purple-600',
                                            percent: health ? health.mem : 0
                                        },
                                        {
                                            label: 'Pods Ready',
                                            val: healthError ? 'OFF' : (health ? `${health.pods}` : '...'),
                                            color: 'from-emerald-400 to-emerald-600',
                                            percent: health ? 100 : 0
                                        }
                                    ].map((m, i) => (
                                        <div key={i} className="bg-white/5 rounded-2xl p-6 border border-white/5 group hover:border-white/10 transition-all">
                                            <p className="text-xs font-black uppercase text-gray-500 tracking-widest mb-2">{m.label}</p>
                                            <div className="flex items-center justify-between mb-4">
                                                <span className="text-2xl font-black">{m.val}</span>
                                                <Zap className={`w-4 h-4 ${healthError ? 'text-gray-600' : 'text-yellow-400'}`} />
                                            </div>
                                            <div className="w-full bg-black/40 rounded-full h-1.5 overflow-hidden">
                                                <div
                                                    className={`h-full bg-gradient-to-r ${m.color} transition-all duration-1000 ease-in-out`}
                                                    style={{ width: `${m.percent}%` }}
                                                ></div>
                                            </div>
                                        </div>
                                    ))}
                                </div>

                                {healthError && (
                                    <div className="mt-6 p-4 bg-red-500/10 border border-red-500/20 rounded-2xl flex items-center space-x-3 text-red-400">
                                        <AlertTriangle className="w-5 h-5 shrink-0" />
                                        <div className="text-xs">
                                            <p className="font-bold">Telemetric Connection Failed</p>
                                            <p className="opacity-70">{healthError}</p>
                                        </div>
                                    </div>
                                )}
                            </>
                        )}

                        <div className="mt-8 space-y-4">
                            {viewMode === '3d' ? (
                                <ClusterTopology3D clusterInfo={health || clusterInfo} height="300px" />
                            ) : (
                                <>
                                    {/* Show actual cluster nodes if available - PREFER LIVE HEALTH DATA */}
                                    {(health?.nodes || clusterInfo?.nodes || []).length > 0 ? (
                                        (health?.nodes || clusterInfo?.nodes || []).map((node, idx) => (
                                            <div key={idx} className="flex items-center justify-between p-4 bg-white/5 rounded-2xl border border-white/5 hover:bg-white/10 transition-colors group">
                                                <div className="flex items-center space-x-3">
                                                    <div className={`w-2 h-2 rounded-full animate-pulse ${node.status === 'Ready' ? 'bg-green-500' : 'bg-yellow-500'}`}></div>
                                                    <span className="text-sm font-semibold group-hover:text-blue-400 transition-colors">{node.name || `${node.role} Node`}</span>
                                                </div>
                                                <div className="text-right">
                                                    <span className="block text-xs text-gray-400 font-mono">{node.ip || 'N/A'}</span>
                                                    <span className="text-[10px] text-gray-500 uppercase tracking-widest">{node.role}</span>
                                                </div>
                                            </div>
                                        ))
                                    ) : (
                                        /* Fallback: Show placeholder during installation */
                                        <div className="flex items-center justify-between p-4 bg-white/5 rounded-2xl border border-white/5">
                                            <div className="flex items-center space-x-3">
                                                <div className="w-2 h-2 bg-blue-500 rounded-full animate-pulse"></div>
                                                <span className="text-sm font-semibold">Initializing nodes...</span>
                                            </div>
                                            <span className="text-xs text-gray-400">Pending</span>
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    </div>

                    {/* Intelligent Diagnostics */}
                    <div className="glass rounded-[32px] p-8 border border-white/5 relative overflow-hidden flex flex-col">
                        <div className="flex items-center space-x-3 mb-8">
                            <div className="p-2 bg-blue-500/20 rounded-lg">
                                <Zap className="w-5 h-5 text-blue-400" />
                            </div>
                            <h3 className="text-xl font-bold">Smart Diagnostics</h3>
                        </div>

                        <div className="flex-1 space-y-4">
                            <div className="p-5 bg-blue-500/5 border border-blue-500/20 rounded-[24px]">
                                <div className="flex items-start space-x-4">
                                    <div className="mt-1">✨</div>
                                    <div>
                                        <p className="text-sm font-bold text-blue-400 mb-1">AI Recommendation</p>
                                        <p className="text-sm text-gray-400 leading-relaxed">Cluster is stable. Networking plugin (Flannel) is healthy. Monitor CPU usage on worker nodes for optimal performance.</p>
                                    </div>
                                </div>
                            </div>

                            <div className="p-4 bg-white/5 rounded-2xl border border-white/5 flex items-center justify-between">
                                <span className="text-sm text-gray-400">Connectivity Check</span>
                                <span className={`text-xs font-bold flex items-center ${health ? 'text-green-400' : (healthError ? 'text-red-400' : 'text-yellow-400')
                                    }`}>
                                    <div className={`w-1.5 h-1.5 rounded-full mr-2 ${health ? 'bg-green-400' : (healthError ? 'bg-red-400' : 'bg-yellow-400 animate-pulse')
                                        }`}></div>
                                    {health ? 'CONNECTED' : (healthError ? 'FAILED: ' + healthError.substring(0, 15) + '...' : 'CHECKING...')}
                                </span>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Cluster Info (shown after completion) */}
            {status === 'completed' && clusterInfo && (
                <div className="glass rounded-[32px] p-8 mt-6 border border-white/5">
                    <h3 className="text-2xl font-bold mb-6 tracking-tight">Cluster Configuration</h3>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
                        <div className="bg-white/5 rounded-3xl p-6 border border-white/5">
                            <p className="text-xs text-gray-500 uppercase font-black tracking-widest mb-2">Cluster Name</p>
                            <p className="text-lg font-bold">{clusterInfo.name}</p>
                        </div>
                        <div className="bg-white/5 rounded-3xl p-6 border border-white/5">
                            <p className="text-xs text-gray-500 uppercase font-black tracking-widest mb-2">Version</p>
                            <p className="text-lg font-bold">K8s v{clusterInfo.version}</p>
                        </div>
                        <div className="bg-white/5 rounded-3xl p-6 border border-white/5 overflow-hidden">
                            <p className="text-xs text-gray-500 uppercase font-black tracking-widest mb-2">Endpoint</p>
                            <p className="text-sm font-mono truncate">{clusterInfo.endpoint}</p>
                        </div>
                        <div className="bg-white/5 rounded-3xl p-6 border border-white/5">
                            <p className="text-xs text-gray-500 uppercase font-black tracking-widest mb-2">Capacity</p>
                            <p className="text-lg font-bold">{Array.isArray(clusterInfo.nodes) ? clusterInfo.nodes.length : clusterInfo.nodes} Nodes Live</p>
                        </div>
                    </div>

                    <div className="mt-12 pt-8 border-t border-white/10 flex flex-col md:flex-row md:items-center justify-between gap-6">
                        <div>
                            <h3 className="text-xl font-bold mb-2">Dynamic Node Management</h3>
                            <p className="text-gray-400 text-sm max-w-lg leading-relaxed">
                                Our orchestrator allows zero-downtime scaling. Add new master nodes for High Availability or worker nodes for compute capacity.
                            </p>
                        </div>
                        <button
                            onClick={() => onScaleCluster({ ...clusterInfo, id: jobClusterId })}
                            className="flex items-center justify-center space-x-2 px-8 py-4 bg-blue-600 hover:bg-blue-700 text-white rounded-[20px] font-bold transition-all shadow-xl shadow-blue-500/20 active:scale-95 whitespace-nowrap"
                        >
                            <Plus className="w-5 h-5" />
                            <span>Scale Cluster</span>
                        </button>
                    </div>
                </div>
            )}
        </div>
    )
}
