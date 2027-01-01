import { useState, useEffect, useRef } from 'react'
import { useToast } from '../components/ToastProvider'
import { apiFetch, useAuth } from '../context/AuthContext'
import { can } from '../config/permissions'
import { useNavigate } from 'react-router-dom'
import { ADDONS_LIST, WIZARD_ADDONS } from '../config/addons'
import { addonIcon } from '../config/addonIcons'
import { K8S_VERSIONS, useK8sVersions, versionLabel } from '../config/versions'
import { ArrowRight, Check, ChevronLeft, ChevronRight, Cpu, Globe, Lock, Package, Pencil, Plus, Rocket, Server, Settings, Shield, Wifi } from 'lucide-react'
import SudoNotice from '../components/SudoNotice'
import { nodesForInstall } from '../utils/nodes'
import AddonSettingsDialog from '../components/AddonSettingsDialog'
import DeploymentPlan from '../components/DeploymentPlan'
import PageHeader, { BannerArt } from '../components/ui/PageHeader'
import EmptyState from '../components/ui/EmptyState'
import NodeForm, { nodeReady } from '../components/wizard/NodeForm'
import { Stepper, StepHead, NodeGroup, HexMap, ClusterSummary, networkName } from '../components/wizard/WizardParts'

export default function WizardFlow({ onStartInstallation, onCancel, mode = 'install', initialData = null }) {
    const { toast } = useToast()
    const { user } = useAuth()
    // RBAC guard flag (const only — no hook; the actual return happens after all hooks)
    const requiredPerm = mode === 'scale' ? 'cluster:scale' : 'cluster:create'
    const accessDenied = user && !can(user.role, requiredPerm)

    const [currentStep, setCurrentStep] = useState(mode === 'scale' ? 2 : 1)
    const k8sVersions = useK8sVersions()
    // add-on settings chosen with "Customize" (checked by the server, used at install)
    const [addonSettings, setAddonSettings] = useState({})
    const [catalog, setCatalog] = useState(null)
    const [customizeKey, setCustomizeKey] = useState(null)
    const [formData, setFormData] = useState({
        clusterName: mode === 'scale' ? 'Existing Cluster' : '',
        k8sVersion: (K8S_VERSIONS.find(v => v.badge === 'Stable') || K8S_VERSIONS[0]).value,
        networkPlugin: 'flannel',
        masterNodes: [{ ip: '', username: 'root', password: '', sshKey: '', verified: false, verificationResult: null }],
        workerNodes: [],
        controlPlaneVip: '',
        // non-root logins: may KubeEZ add a sudo rule for them on the nodes (shown in step 2)
        sudoSetup: true,
        // KubeEZ Explorer is on by default: every new cluster gets its UI (the Explorer tab)
        addons: {
            ingress: true,
            explorer: true,
            monitoring: false,
            dashboard: false,
            'cert-manager': false,
            longhorn: false,
            argocd: false,
            seaweedfs: false
        }
    })

    useEffect(() => {
        if (initialData) {
            setFormData({
                clusterName: initialData.clusterName || formData.clusterName,
                k8sVersion: initialData.k8sVersion || formData.k8sVersion,
                networkPlugin: initialData.networkPlugin || formData.networkPlugin,
                addons: initialData.addons || formData.addons,
                // Ensure nodes are marked as not verified initially in the wizard view,
                // but keep their data. If no masters found, initialize with one empty node.
                masterNodes: (initialData.masterNodes && initialData.masterNodes.length > 0)
                    ? initialData.masterNodes.map(n => ({
                        ...n,
                        clusterId: initialData.id,
                        password: '',
                        sshKey: '',
                        verified: false,
                        verificationResult: null
                    }))
                    : [{ id: 1, ip: '', username: 'root', password: '', verified: false, verificationResult: null }],

                workerNodes: (initialData.workerNodes || []).map(n => ({
                    ...n,
                    clusterId: initialData.id,
                    password: '',
                    sshKey: '',
                    verified: false,
                    verificationResult: null
                }))
            })
        }
    }, [initialData])
    const [showDeploymentPlan, setShowDeploymentPlan] = useState(false)
    const [isInstalling, setIsInstalling] = useState(false)

    // SaaS Agent Gate
    const navigate = useNavigate()
    const [isSaasMode, setIsSaasMode] = useState(false)
    const [agentCheckDone, setAgentCheckDone] = useState(false)
    const [hasOnlineAgent, setHasOnlineAgent] = useState(true) // optimistic until checked
    const [agentCheckLoading, setAgentCheckLoading] = useState(false)
    const [isFreePlan, setIsFreePlan] = useState(false)

    useEffect(() => {
        const checkSaasAndAgents = async () => {
            try {
                const configRes = await fetch('/api/config')
                const config = configRes.ok ? await configRes.json() : {}
                if (config.mode === 'saas') {
                    setIsSaasMode(true)
                    setAgentCheckLoading(true)
                    const agentRes = await apiFetch('/api/agent/has-online')
                    const agentData = agentRes.ok ? await agentRes.json() : { hasOnline: false }
                    setHasOnlineAgent(agentData.hasOnline)
                }
                // Determine the user's plan to gate premium add-ons
                const subRes = await apiFetch('/api/billing/subscription')
                if (subRes.ok) {
                    const sub = await subRes.json()
                    setIsFreePlan(!sub.plan || String(sub.plan).toUpperCase() === 'FREE')
                }
            } catch (e) {
                console.warn('Agent gate check failed:', e)
            } finally {
                setAgentCheckDone(true)
                setAgentCheckLoading(false)
            }
        }
        checkSaasAndAgents()
    }, [])

    // a new step starts at its top
    const top = useRef(null)
    const shownStep = useRef(currentStep)
    useEffect(() => {
        if (shownStep.current === currentStep) return
        shownStep.current = currentStep
        top.current?.scrollIntoView?.({ block: 'start' })
    }, [currentStep])

    // Compute derived state for all nodes and their verification results
    const allNodes = formData.masterNodes.map(n => ({ ...n, role: 'master' }))
        .concat(formData.workerNodes.map(n => ({ ...n, role: 'worker' })))

    const verificationResults = allNodes.reduce((acc, node) => {
        if (node.ip && node.verificationResult) {
            acc[node.ip] = node.verificationResult
        }
        return acc
    }, {})

    const steps = [
        ...(mode === 'install' ? [{ id: 1, title: 'Name & version', icon: Globe }] : []),
        { id: 2, title: 'Servers', icon: Server },
        ...(mode === 'install' ? [{ id: 3, title: 'Add-ons', icon: Package }] : []),
        { id: 4, title: 'Review', icon: Rocket }
    ]

    const addNode = (type) => {
        const newNode = { ip: '', username: 'root', password: '', sshKey: '', verified: false, verificationResult: null }
        if (type === 'master') {
            setFormData({ ...formData, masterNodes: [...formData.masterNodes, newNode] })
        } else {
            setFormData({ ...formData, workerNodes: [...formData.workerNodes, newNode] })
        }
    }

    const removeNode = (type, index) => {
        if (type === 'master') {
            const newMasters = formData.masterNodes.filter((_, i) => i !== index)
            setFormData({ ...formData, masterNodes: newMasters })
        } else {
            const newWorkers = formData.workerNodes.filter((_, i) => i !== index)
            setFormData({ ...formData, workerNodes: newWorkers })
        }
    }

    const updateNode = (type, index, field, value) => {
        const nodesKey = type === 'master' ? 'masterNodes' : 'workerNodes'
        const newNodes = [...formData[nodesKey]]
        newNodes[index][field] = value

        // Reset verification when node details change
        if (['ip', 'username', 'password', 'sshKey'].includes(field)) {
            newNodes[index].verified = false
            newNodes[index].verificationResult = null
        }

        setFormData({ ...formData, [nodesKey]: newNodes })
    }

    const handleNodeVerification = (type, index, result) => {
        const nodesKey = type === 'master' ? 'masterNodes' : 'workerNodes'
        const newNodes = [...formData[nodesKey]]
        newNodes[index].verified = true
        newNodes[index].verificationResult = result
        setFormData({ ...formData, [nodesKey]: newNodes })
    }

    // The control-plane virtual IP (kube-vip), asked for 2+ control-planes
    const vipProblem = () => {
        const vip = (formData.controlPlaneVip || '').trim()
        if (mode === 'scale' || formData.masterNodes.length < 2 || !vip) return null
        if (!/^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(vip)) return 'Enter an IPv4 address, e.g. 192.168.1.50'
        if ([...formData.masterNodes, ...formData.workerNodes].some(n => n.ip.trim() === vip)) return "This is a node's own address — pick a free one"
        return null
    }

    const canProceedToNextStep = () => {
        if (currentStep === 1) {
            return formData.clusterName.trim() !== ''
        }
        if (currentStep === 2) {
            // Check if all nodes are verified and ready
            const allMastersVerified = formData.masterNodes.every(node =>
                node.verified &&
                node.verificationResult &&
                (node.verificationResult.status === 'ready' || node.verificationResult.status === 'ready-with-warnings')
            )

            const allWorkersVerified = formData.workerNodes.length === 0 || formData.workerNodes.every(node =>
                node.verified &&
                node.verificationResult &&
                (node.verificationResult.status === 'ready' || node.verificationResult.status === 'ready-with-warnings')
            )

            return allMastersVerified && allWorkersVerified && !vipProblem()
        }
        return true
    }

    const nextStep = () => {
        if (canProceedToNextStep()) {
            if (mode === 'scale' && currentStep === 2) {
                setCurrentStep(4)
            } else {
                setCurrentStep(prev => Math.min(4, prev + 1))
            }
        }
    }

    const prevStep = () => {
        if (mode === 'scale' && currentStep === 2) {
            onCancel()
        } else if (mode === 'scale' && currentStep === 4) {
            setCurrentStep(2)
        } else if (mode === 'install' && currentStep === 1) {
            onCancel()
        } else {
            setCurrentStep(prev => Math.max(1, prev - 1))
        }
    }

    // Helper to remove circular references from node data
    const sanitizeNodeData = (nodes) => nodesForInstall(nodes, { sudoSetup: formData.sudoSetup })
    useEffect(() => {
        if (currentStep !== 3 || mode === 'scale') return
        apiFetch(`/api/addon-catalog?k8sVersion=${encodeURIComponent(formData.k8sVersion)}`).then(r => r.ok ? r.json() : null).then(j => j && setCatalog(j)).catch(() => {})
    }, [currentStep, formData.k8sVersion])

    // Every add-on the wizard offers (not only the first four)
    // Pro add-ons on a Free plan are shown locked and never sent (defaults included),
    // so a default-on Pro add-on can't block the install
    const proKeys = new Set(ADDONS_LIST.filter(a => a.tier === 'pro').map(a => a.key))
    const selectedAddons = Object.fromEntries(Object.entries(formData.addons || {}).map(([k, v]) => [k, !!v && !(isFreePlan && proKeys.has(k))]))

    const handleConfirmInstall = async () => {
        try {
            setIsInstalling(true)

            // Sanitize formData - be COMPLETELY explicit to avoid any circular references
            const sanitizedData = {
                clusterName: formData.clusterName,
                k8sVersion: formData.k8sVersion,
                networkPlugin: formData.networkPlugin,
                addons: selectedAddons,
                // only for the add-ons still selected
                addonSettings: Object.fromEntries(Object.entries(addonSettings).filter(([k]) => selectedAddons[k])),
                mode: mode,
                // scaling: existing nodes are sent without passwords — the server uses the stored ones
                clusterId: mode === 'scale' ? initialData?.id : undefined,
                controlPlaneVip: mode !== 'scale' && formData.masterNodes.length >= 2 && formData.controlPlaneVip.trim() ? formData.controlPlaneVip.trim() : undefined,
                masterNodes: sanitizeNodeData(formData.masterNodes),
                workerNodes: sanitizeNodeData(formData.workerNodes || [])
            }


            const response = await apiFetch('/api/clusters/install', {
                method: 'POST',
                body: JSON.stringify(sanitizedData)
            })

            const result = await response.json()

            if (result.installationId) {
                // Keep modal open for a split second to show success state if we wanted,
                // but navigating immediately is fine too.
                onStartInstallation(result.installationId)
            } else if (response.status === 402 || result.limitExceeded) {
                // Plan limit reached — show upgrade guidance, do NOT treat as generic failure
                toast({
                    title: 'Plan Limit Reached',
                    message: `${result.error} Upgrade your plan to add more.`,
                    type: 'error',
                    duration: 6000
                })
                setIsInstalling(false)
            } else {
                throw new Error(result.error || 'Failed to start installation')
            }
        } catch (error) {
            console.error('Installation trigger error:', error)
            toast({
                title: 'Installation Failed',
                message: error.message,
                type: 'error'
            })
            setIsInstalling(false)
        }
        // Do NOT set isInstalling(false) on success, because we are navigating away
        // and we don't want the button to re-enable before unmount.
    }

    // SaaS Agent Gate: block wizard if no agent online
    if (isSaasMode && agentCheckDone && !hasOnlineAgent) {
        return (
            <div className="mx-auto max-w-4xl">
                <div className="kz-banner p-6 sm:p-10">
                    <BannerArt />
                    <div className="relative">
                        <span className="kz-tile flex w-14 h-14"><Wifi className="w-6 h-6" /></span>
                        <h1 className="mt-6 font-display text-2xl sm:text-[34px] font-semibold leading-tight tracking-[-0.03em] text-white">Connect your network first</h1>
                        <p className="mt-3 max-w-xl leading-relaxed text-slate-300">
                            KubeEZ reaches your servers through a <strong className="text-white">Gateway Agent</strong> — a small program on any machine in their network.
                            It connects out over an encrypted tunnel, so you open no firewall ports. It takes about a minute.
                        </p>
                        <div className="mt-7 flex flex-col gap-3 sm:flex-row">
                            <button onClick={() => navigate('/agents')} className="kz-btn-primary !px-6 !py-3">
                                Set up the Gateway Agent <ArrowRight className="w-4 h-4" />
                            </button>
                            <button onClick={onCancel} className="kz-btn-ghost !px-6 !py-3">Cancel</button>
                        </div>
                    </div>
                </div>
                <ol className="mt-4 grid gap-4 md:grid-cols-3">
                    {[
                        ['Get a token', 'Open Gateway Agents → Generate Token.'],
                        ['Run one command', 'On a server in your network, as root.'],
                        ['Come back here', 'Once the agent shows "Online", create your cluster.']
                    ].map(([t, d], i) => (
                        <li key={t} className="kz-card p-5">
                            <span aria-hidden="true" className="kz-hexcell text-sm font-semibold" data-on="set">{i + 1}</span>
                            <p className="mt-4 font-semibold text-white">{t}</p>
                            <p className="mt-1 text-sm leading-relaxed text-slate-400">{d}</p>
                        </li>
                    ))}
                </ol>
            </div>
        )
    }

    // RBAC: read-only roles cannot reach the create/scale wizard (backend also enforces)
    if (accessDenied) {
        return (
            <EmptyState icon={Lock} tone="bad" title="Access denied" className="mx-auto max-w-xl !py-16"
                action={<button onClick={() => navigate('/')} className="kz-btn-primary">Back to home</button>}>
                Your role is read-only. You don't have permission to {mode === 'scale' ? 'scale' : 'create'} clusters. Ask an Operator or Admin.
            </EmptyState>
        )
    }

    const scale = mode === 'scale'
    const readyCount = allNodes.filter(nodeReady).length
    const nodeProps = { onChange: updateNode, onVerify: handleNodeVerification }
    const addButton = (type, label) => (
        <button type="button" onClick={() => addNode(type)} className="kz-btn-ghost shrink-0"><Plus className="w-4 h-4" /> {label}</button>
    )
    const hint = canProceedToNextStep() ? '' : currentStep === 1 ? 'Give the cluster a name to continue'
        : readyCount < allNodes.length ? `Check every server to continue — ${readyCount} of ${allNodes.length} ready` : vipProblem() ? 'Fix the virtual IP to continue' : ''
    const firstStep = currentStep === 1 || (scale && currentStep === 2)

    const reviewCard = (title, step, children) => (
        <section className="rounded-2xl border border-white/10 bg-white/[0.02] p-5">
            <div className="mb-4 flex items-center justify-between">
                <h3 className="text-base font-semibold text-white">{title}</h3>
                {step && <button type="button" onClick={() => setCurrentStep(step)} aria-label={`Change ${title.toLowerCase()}`} className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-300 hover:text-white"><Pencil className="w-3.5 h-3.5" /> Change</button>}
            </div>
            {children}
        </section>
    )

    return (
        <div className="mx-auto max-w-6xl">
            <PageHeader icon={scale ? Plus : Rocket} eyebrow={scale ? 'Scale' : 'New cluster'} title={scale ? `Add servers to ${formData.clusterName}` : 'Deploy a cluster'}
                description={scale ? 'Add control-planes for high availability, or workers for more room. Your apps keep running.' : 'Your servers in, a working Kubernetes cluster out. Nothing is changed before you start the install.'} />

            <div ref={top} className="scroll-mt-24" />
            <Stepper steps={steps} current={currentStep} onGo={setCurrentStep} />

            <div className={currentStep === 4 ? '' : 'grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_280px]'}>
                <div className="kz-card min-w-0">
                    <div key={currentStep} className="animate-in p-5 sm:p-8">
                        {/* Step 1: Basics */}
                        {currentStep === 1 && (
                            <>
                                <StepHead title="Name &amp; version">Give the cluster a name and pick the Kubernetes version and network plugin.</StepHead>
                                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                                    <div>
                                        <label htmlFor="wz-name" className="kz-label">Cluster name</label>
                                        <input id="wz-name" type="text" placeholder="e.g. prod-mumbai" className="kz-input" value={formData.clusterName}
                                            onChange={(e) => setFormData({ ...formData, clusterName: e.target.value })} required />
                                    </div>
                                    <div>
                                        <label htmlFor="wz-version" className="kz-label">Kubernetes version</label>
                                        <select id="wz-version" className="kz-input" value={formData.k8sVersion}
                                            onChange={(e) => setFormData({ ...formData, k8sVersion: e.target.value })}>
                                            {k8sVersions.map(v => <option key={v.value} value={v.value}>{versionLabel(v)}</option>)}
                                        </select>
                                    </div>
                                </div>
                                <div className="mt-7">
                                    <span className="kz-label">Network plugin</span>
                                    <div role="radiogroup" aria-label="Network plugin" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                        {[['flannel', 'Simple, works everywhere. The right choice for most clusters.'], ['calico', 'Adds network policies: you decide which apps may talk to each other.']].map(([plugin, text]) => {
                                            const on = formData.networkPlugin === plugin
                                            return (
                                                <button key={plugin} type="button" role="radio" aria-checked={on} onClick={() => setFormData({ ...formData, networkPlugin: plugin })} className="kz-pick p-5">
                                                    <span className="flex items-center justify-between gap-3">
                                                        <span className="font-semibold text-white">{networkName(plugin)}</span>
                                                        <span aria-hidden="true" className="kz-pick-mark">{on && <Check className="w-3.5 h-3.5" strokeWidth={3} />}</span>
                                                    </span>
                                                    <span className="mt-1.5 block text-sm leading-relaxed text-slate-400">{text}</span>
                                                </button>
                                            )
                                        })}
                                    </div>
                                </div>
                            </>
                        )}

                        {/* Step 2: Nodes & Verification */}
                        {currentStep === 2 && (
                            <>
                                <StepHead title="Servers" aside={<span className="kz-chip text-slate-300 xl:!hidden">{readyCount} of {allNodes.length} checked</span>}>
                                    Enter each server and how to log in, then press <b className="text-slate-200">Check server</b>. The check only reads — it installs nothing.
                                </StepHead>

                                {isSaasMode && (
                                    <p className="mb-7 flex items-start gap-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm leading-relaxed text-slate-400">
                                        <Wifi className="mt-0.5 w-4 h-4 shrink-0 text-blue-300" />
                                        <span>Servers on a private network are reached through your Gateway Agent. <a href="/agents" target="_blank" rel="noreferrer" className="font-semibold text-blue-300 underline-offset-4 hover:underline">See your agents</a></span>
                                    </p>
                                )}

                                {scale && (
                                    <NodeGroup icon={Shield} title="Your cluster now" text="KubeEZ logs in to the first control-plane to let the new servers join.">
                                        {formData.masterNodes.slice(0, 1).map((node, idx) => (
                                            <NodeForm key={idx} node={node} type="master" index={idx} title="First control-plane" badge="In the cluster" {...nodeProps} />
                                        ))}
                                    </NodeGroup>
                                )}

                                <NodeGroup icon={Server} title={scale ? 'More control-planes' : 'Control planes'}
                                    text={scale ? 'Optional. With 3 in total, the cluster keeps working when one of them fails.' : 'They run the cluster itself. One is enough to start; 3 keep it working when one fails.'}
                                    action={addButton('master', 'Add control-plane')}>
                                    {formData.masterNodes.map((node, idx) => (scale && idx === 0) ? null : (
                                        <NodeForm key={idx} node={node} type="master" index={idx} title={`Control-plane ${idx + 1}`} badge={scale ? (node.clusterId ? 'In the cluster' : 'New') : undefined}
                                            onRemove={scale || formData.masterNodes.length > 1 ? removeNode : undefined} {...nodeProps} />
                                    ))}
                                    {!scale && formData.masterNodes.length >= 2 && (
                                        <div className="kz-node space-y-3">
                                            <div className="flex items-start gap-3">
                                                <Shield className="mt-0.5 w-5 h-5 shrink-0 text-emerald-400" />
                                                <div>
                                                    <label htmlFor="wz-vip" className="font-semibold text-white">Virtual IP for the API (recommended)</label>
                                                    <p className="mt-1 text-sm leading-relaxed text-slate-400">A free address on the control-planes' network. KubeEZ runs kube-vip on every control-plane: one of them holds this IP, and if it goes down another takes it over within seconds — kubectl, workers and KubeEZ keep working.</p>
                                                </div>
                                            </div>
                                            <input id="wz-vip" type="text" placeholder="e.g. 192.168.1.50 — not used by any machine, outside the DHCP range"
                                                className={`kz-input font-mono ${vipProblem() ? '!border-red-500/60' : ''}`} aria-invalid={!!vipProblem()}
                                                value={formData.controlPlaneVip} onChange={(e) => setFormData(prev => ({ ...prev, controlPlaneVip: e.target.value }))} />
                                            {vipProblem() && <p className="text-sm text-red-400">{vipProblem()}</p>}
                                            {!formData.controlPlaneVip.trim() && (
                                                <p className="text-sm text-amber-400">Without a virtual IP the API address is the first control-plane's IP — if that machine is down, the cluster can't be managed even though the others still run.</p>
                                            )}
                                        </div>
                                    )}
                                </NodeGroup>

                                <NodeGroup icon={Cpu} title="Workers" text={scale ? 'Optional. They run your apps: add one when the cluster gets full.' : 'They run your apps.'} action={addButton('worker', 'Add worker')}>
                                    {formData.workerNodes.length === 0 ? (
                                        <p className="rounded-2xl border border-dashed border-white/15 px-5 py-7 text-center text-sm text-slate-400">No workers — {scale ? 'none will be added' : 'the control-plane runs your apps too. Fine for a test; add workers for production'}.</p>
                                    ) : formData.workerNodes.map((node, idx) => (
                                        <NodeForm key={idx} node={node} type="worker" index={idx} title={`Worker ${idx + 1}`} badge={scale ? (node.clusterId ? 'In the cluster' : 'New') : undefined} onRemove={removeNode} {...nodeProps} />
                                    ))}
                                </NodeGroup>

                                <SudoNotice nodes={[...(formData.masterNodes || []), ...(formData.workerNodes || [])]}
                                    checked={formData.sudoSetup !== false} onChange={(v) => setFormData(f => ({ ...f, sudoSetup: v }))} />
                            </>
                        )}

                        {/* Step 3: Add-ons */}
                        {currentStep === 3 && (
                            <>
                                <StepHead title="Add-ons" aside={<span className="kz-chip text-slate-300">{Object.values(selectedAddons).filter(Boolean).length} selected</span>}>
                                    Installed with the cluster and kept up to date. You can add or remove them later too.
                                </StepHead>
                                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                                    {WIZARD_ADDONS.map((addon) => {
                                        const Icon = addonIcon(addon.iconName)
                                        const locked = addon.tier === 'pro' && isFreePlan
                                        const isSelected = !!formData.addons[addon.key] && !locked
                                        const canCustomize = isSelected && catalog?.addons?.some(a => a.key === addon.key)
                                        return (
                                            <div key={addon.key} className="relative">
                                                <button type="button" disabled={locked} aria-pressed={isSelected}
                                                    onClick={() => setFormData({ ...formData, addons: { ...formData.addons, [addon.key]: !formData.addons[addon.key] } })}
                                                    className={`kz-pick flex h-full w-full items-start gap-4 p-4 ${canCustomize ? '!pb-14' : ''}`}>
                                                    <span aria-hidden="true" className={`flex w-11 h-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${addon.gradient} ${isSelected ? '' : 'opacity-80'}`}><Icon className="kz-on-colour w-5 h-5" /></span>
                                                    <span className="min-w-0 flex-1">
                                                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                                            <span className="font-semibold text-white">{addon.name}</span>
                                                            {addon.badge && !locked && !/New/.test(addon.badge) && <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${addon.badgeColor}`}>{addon.badge.replace(/^[^A-Za-z]+/, '')}</span>}
                                                        </span>
                                                        <span className="mt-1 block text-sm leading-relaxed text-slate-400">{addon.desc}</span>
                                                    </span>
                                                    {locked
                                                        ? <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-400"><Lock className="w-3 h-3" /> Pro</span>
                                                        : <span aria-hidden="true" className="kz-pick-mark">{isSelected && <Check className="w-3.5 h-3.5" strokeWidth={3} />}</span>}
                                                </button>
                                                {canCustomize && (
                                                    <button type="button" onClick={() => setCustomizeKey(addon.key)} className="kz-btn-ghost absolute bottom-3.5 left-[76px] !rounded-lg !px-3 !py-1.5 !text-xs">
                                                        <Settings className="w-3.5 h-3.5" /> {addonSettings[addon.key] ? 'Customized — edit' : 'Customize'}
                                                    </button>
                                                )}
                                            </div>
                                        )
                                    })}
                                </div>
                            </>
                        )}

                        {/* Step 4: Review */}
                        {currentStep === 4 && (() => {
                            const osId = (verificationResults[formData.masterNodes[0]?.ip]?.osInfo?.id || '').toLowerCase()
                            const redHat = ['centos', 'rhel', 'rocky', 'almalinux', 'ol', 'fedora'].includes(osId)
                            const topology = scale && verificationResults[formData.masterNodes[0]?.ip]?.clusterTopology
                            const chosen = ADDONS_LIST.filter(a => selectedAddons[a.key])
                            const inCluster = (n, i) => scale && (i === 0 || !!n.clusterId)
                            const fresh = allNodes.filter((n, i) => !inCluster(n, i)).length
                            const todo = scale ? [
                                'Get a join token from the first control-plane',
                                `Install containerd and Kubernetes ${formData.k8sVersion} on the new servers`,
                                'Join them and wait until they are Ready'
                            ] : [
                                'Check every server once more',
                                `Turn off swap, install containerd${osId ? ` (${redHat ? 'RHEL family' : 'Debian / Ubuntu family'} packages)` : ''}`,
                                `Install Kubernetes ${formData.k8sVersion} and start the control plane`,
                                `Set up the ${networkName(formData.networkPlugin)} network${formData.workerNodes.length ? ' and join the workers' : ''}`,
                                ...(chosen.length ? [`Install ${chosen.length} add-on${chosen.length > 1 ? 's' : ''}`] : [])
                            ]
                            return (
                                <>
                                    <StepHead title="Review">{scale ? `${fresh} new server${fresh === 1 ? '' : 's'}. ` : ''}Look it over. Next you see the full plan, step by step — only then the install starts.</StepHead>
                                    <div className="kz-banner mb-5 p-6">
                                        <BannerArt />
                                        <div className="relative flex flex-wrap items-center gap-x-8 gap-y-5">
                                            <div className="min-w-0">
                                                <p className="truncate font-display text-2xl sm:text-3xl font-semibold tracking-tight text-white">{formData.clusterName}</p>
                                                <p className="mt-1 text-sm text-slate-400">Kubernetes {formData.k8sVersion} · {networkName(formData.networkPlugin)} · {allNodes.length} server{allNodes.length === 1 ? '' : 's'}</p>
                                            </div>
                                            <HexMap masters={formData.masterNodes} workers={formData.workerNodes} className="max-w-full" />
                                        </div>
                                    </div>
                                    {topology && (
                                        <div className="mb-4">{reviewCard('The cluster now', null, (
                                            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                                                {topology.map((n, i) => (
                                                    <li key={i} className="flex items-center gap-3 rounded-xl border border-white/10 p-3">
                                                        <span className={`h-2 w-2 shrink-0 rounded-full ${n.status === 'Ready' ? 'bg-emerald-400' : 'bg-red-400'}`} />
                                                        <span className="min-w-0">
                                                            <span className="block truncate text-sm font-medium text-white">{n.name}</span>
                                                            <span className="block truncate font-mono text-xs text-slate-400">{n.ip}</span>
                                                            <span className="block text-xs text-slate-500">{n.role} · {n.status}</span>
                                                        </span>
                                                    </li>
                                                ))}
                                            </ul>
                                        ))}</div>
                                    )}
                                    <div className="grid items-start gap-4 lg:grid-cols-2">
                                        {reviewCard('Servers', 2, (
                                            <ul className="divide-y divide-white/[0.07]">
                                                {allNodes.map((node, i) => (
                                                    <li key={i} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                                                        {node.role === 'master' ? <Server className="w-4 h-4 shrink-0 text-blue-300" /> : <Cpu className="w-4 h-4 shrink-0 text-slate-400" />}
                                                        <span className="min-w-0 flex-1">
                                                            <span className="block truncate font-mono text-sm text-white">{node.ip}</span>
                                                            <span className="block truncate text-xs text-slate-500">{verificationResults[node.ip]?.osInfo?.prettyName || 'Linux'}</span>
                                                        </span>
                                                        <span className="shrink-0 text-xs text-slate-400">{node.role === 'master' ? 'Control plane' : 'Worker'}{inCluster(node, i) ? ' · already in' : ''}</span>
                                                    </li>
                                                ))}
                                            </ul>
                                        ))}
                                        <div className="space-y-4">
                                            {!scale && reviewCard('Add-ons', 3, chosen.length ? (
                                                <div className="flex flex-wrap gap-2">{chosen.map(a => <span key={a.key} className="kz-chip text-slate-200"><Package className="w-3.5 h-3.5 text-blue-300" />{a.name}</span>)}</div>
                                            ) : <p className="text-sm text-slate-400">None. You can add them later.</p>)}
                                            {reviewCard('What KubeEZ will do', null, (
                                                <ol className="space-y-2.5">
                                                    {todo.map((t, i) => <li key={t} className="flex gap-3 text-sm text-slate-300"><span className="w-4 shrink-0 tabular-nums text-slate-500">{i + 1}</span>{t}</li>)}
                                                </ol>
                                            ))}
                                        </div>
                                    </div>
                                </>
                            )
                        })()}
                    </div>

                    {customizeKey && catalog && (
                        <AddonSettingsDialog addonKey={customizeKey}
                            draft={{
                                schema: catalog.addons.find(a => a.key === customizeKey), advancedAllowed: catalog.advancedAllowed, initial: addonSettings[customizeKey] || null,
                                cluster: { k8sVersion: formData.k8sVersion, controlPlaneVip: formData.controlPlaneVip || undefined, addons: selectedAddons,
                                    masterNodes: formData.masterNodes.map(n => ({ ip: n.ip })), workerNodes: (formData.workerNodes || []).map(n => ({ ip: n.ip })) }
                            }}
                            onClose={() => setCustomizeKey(null)}
                            onSave={(d) => { setAddonSettings(x => ({ ...x, [customizeKey]: d })); setCustomizeKey(null); toast({ title: 'Settings saved', message: 'Used when the cluster is created', type: 'success' }) }} />
                    )}

                    {/* Back and next: always in reach */}
                    <div className="kz-wizard-foot">
                        <button type="button" onClick={prevStep} className="kz-btn-ghost">
                            {!firstStep && <ChevronLeft className="w-4 h-4" />}{firstStep ? 'Cancel' : 'Back'}
                        </button>
                        <p role="status" className="hidden min-w-0 flex-1 text-right text-sm text-slate-400 sm:block">{hint}</p>
                        {currentStep < 4 ? (
                            <button type="button" onClick={nextStep} disabled={!canProceedToNextStep()} className="kz-btn-primary !px-6 max-sm:ml-auto">Continue <ChevronRight className="w-4 h-4" /></button>
                        ) : (
                            <button type="button" onClick={() => setShowDeploymentPlan(true)} className="kz-btn-primary !px-6 max-sm:ml-auto"><Rocket className="w-4 h-4" /> {scale ? 'Add the servers' : 'Launch cluster'}</button>
                        )}
                    </div>
                </div>

                {currentStep !== 4 && <ClusterSummary formData={formData} selectedAddons={selectedAddons} mode={mode} />}
            </div>

            {showDeploymentPlan && (
                <DeploymentPlan
                    config={{
                        ...formData,
                        addons: selectedAddons,
                        masterNodes: sanitizeNodeData(formData.masterNodes),
                        workerNodes: sanitizeNodeData(formData.workerNodes || [])
                    }}
                    verificationResults={verificationResults}
                    onConfirm={handleConfirmInstall}
                    onCancel={() => setShowDeploymentPlan(false)}
                    isInstalling={isInstalling}
                />
            )}
        </div>
    )
}
