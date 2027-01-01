import { randomUUID as uuidv4 } from 'crypto'
import { automationEngine } from './automationEngine.js'
import { clusterStore } from './clusterStore.js'
import { terminalService } from './terminalService.js'
import { sameTenant } from '../utils/access.js'
import { notifier } from './notifier.js'
import { usesApi, apiShell } from './clusterAccess.js'

// Day-2 jobs that touch one add-on of an existing cluster
const ADDON_JOB_MODES = new Set(['addon-only', 'addon-uninstall', 'addon-reinstall'])

// "Job finished" alert: what was done, in words
export async function jobDoneAlert(inst) {
    const { ADDON_REGISTRY } = await import('./addonManager.js')
    const name = inst.clusterName || 'the cluster'
    const cid = inst.originalClusterId || inst.id
    const addon = (k) => ADDON_REGISTRY[k]?.label || k
    const nodes = (inst.masterNodes?.length || 0) + (inst.workerNodes?.length || 0)
    const base = { type: 'job_done', severity: 'success', clusterId: cid, clusterName: inst.clusterName, link: `/cluster/${cid}` }
    if (inst.mode === 'addon-only') {
        const list = Object.entries(inst.addons || {}).filter(([, v]) => v).map(([k]) => addon(k))
        return { ...base, key: `job|${inst.id}`, title: `Add-on${list.length > 1 ? 's' : ''} installed on ${name}`, text: list.join(', ') || 'Add-ons updated', link: `/cluster/${cid}?tab=addons` }
    }
    if (inst.mode === 'addon-uninstall' || inst.mode === 'addon-reinstall') {
        const re = inst.mode === 'addon-reinstall'
        return { ...base, key: `job|${inst.id}`, title: `${addon(inst.uninstallAddon)} ${re ? 'reinstalled' : 'removed'} on ${name}`, text: re ? 'It was removed and installed again.' : 'The add-on and its namespace were removed.', link: `/cluster/${cid}?tab=addons` }
    }
    if (inst.mode === 'scale') return { ...base, key: `job|${inst.id}`, title: `Nodes added to ${name}`, text: `${(inst.workerNodes?.length || 0) + Math.max(0, (inst.masterNodes?.length || 1) - 1)} node(s) joined.` }
    return { ...base, key: `job|${inst.id}`, title: `Cluster ${name} is ready`, text: `${nodes} node(s), Kubernetes v${inst.k8sVersion}.` }
}
// The same add-on can be stored under more than one key
const addonAliases = (key) => (key === 'cert-manager' || key === 'certManager') ? ['cert-manager', 'certManager'] : [key]

// Fields of a job (not of a cluster): kept out of the saved cluster record
const JOB_FIELDS = new Set(['id', 'status', 'mode', 'logs', 'progress', 'originalClusterId', 'targetVersion', 'startedAt', 'completedAt', 'createdAt', 'cancelledAt', 'error', 'clusterInfo'])

class InstallationManager {
    constructor() {
        this.installations = new Map()
        this.clients = new Map() // WebSocket clients per installation
        this.cancelRequests = new Set() // installationIds requested to cancel

        // Auto-cleanup stale installations every hour
        setInterval(() => this.cleanupStaleInstallations(), 60 * 60 * 1000).unref?.()
    }

    /** A job (install/upgrade/add-on…) still running on this cluster, if any. */
    runningJobFor(clusterId) {
        for (const job of this.installations.values()) {
            // (a cancelled job still finishes its current step on the nodes)
            const active = job.status === 'running' || this.cancelRequests.has(job.id)
            if (active && (job.originalClusterId === clusterId || job.id === clusterId)) return job
        }
        return null
    }

    cleanupStaleInstallations() {
        const now = new Date().getTime()
        const ONE_DAY = 24 * 60 * 60 * 1000

        for (const [id, inst] of this.installations.entries()) {
            const startDate = new Date(inst.startedAt).getTime()
            // Remove if older than 24 hours AND not running
            if (now - startDate > ONE_DAY && inst.status !== 'running') {
                this.installations.delete(id)
                this.clients.delete(id) // Ensure clients are gone too
            }
        }
    }

    addClient(installationId, ws) {
        if (!this.clients.has(installationId)) {
            this.clients.set(installationId, new Set())
        }
        this.clients.get(installationId).add(ws)

        // Send historical data to the new client
        const inst = this.installations.get(installationId)
        if (inst && ws.readyState === 1) { // WebSocket.OPEN
            // Send current status
            ws.send(JSON.stringify({
                type: 'status',
                status: inst.status,
                clusterInfo: inst.clusterInfo
            }))

            // Send current progress
            ws.send(JSON.stringify({
                type: 'progress',
                progress: inst.progress,
                step: inst.currentStep
            }))

            // Replay all historical logs
            inst.logs.forEach(log => {
                ws.send(JSON.stringify({
                    type: 'log',
                    level: log.level,
                    message: log.message,
                    timestamp: log.timestamp
                }))
            })
        }
    }

    removeClient(installationId, ws) {
        const clients = this.clients.get(installationId)
        if (clients) {
            clients.delete(ws)
            if (clients.size === 0) {
                this.clients.delete(installationId)
            }
        }
    }

    broadcast(installationId, message) {
        const clients = this.clients.get(installationId)
        if (clients) {
            const data = JSON.stringify(message)
            clients.forEach(client => {
                if (client.readyState === 1) { // WebSocket.OPEN
                    client.send(data)
                }
            })
        }
    }

    async startInstallation(installation) {
        const { id } = installation

        // Store installation
        this.installations.set(id, {
            ...installation,
            status: 'running',
            progress: 0,
            logs: [],
            startedAt: new Date().toISOString()
        })

        // Send initial status
        this.broadcast(id, {
            type: 'status',
            status: 'running'
        })

        // Start automation engine
        try {
            const callbacks = this._callbacks(id)

            if (installation.mode === 'upgrade') {
                await automationEngine.upgradeCluster(installation, installation.targetVersion, callbacks)
            } else {
                await automationEngine.install(installation, callbacks)
            }
        } catch (error) {
            this._onError(id, error)
        } finally {
            this.cancelRequests.delete(id)   // the engine has stopped
        }
    }

    _onError(id, error) {
        // If the user cancelled, keep the 'cancelled' state (don't mark failed)
        if (this.cancelRequests.has(id)) {
            this.addLog(id, 'warning', '⛔ Stopped — cancelled by user')
            this.broadcast(id, { type: 'status', status: 'cancelled' })
            return
        }
        this.failInstallation(id, error)
        this.broadcast(id, {
            type: 'status',
            status: 'failed',
            error: error.message,
            diagnosis: error.diagnosis
        })
    }

    // What the automation engine reports back while a job runs
    _callbacks(id) {
        return {
            onLog: (level, message) => {
                this.addLog(id, level, message)
                this.broadcast(id, {
                    type: 'log',
                    level,
                    message
                })
            },
            onProgress: (progress, step) => {
                this.updateProgress(id, progress, step)
                this.broadcast(id, {
                    type: 'progress',
                    progress,
                    step
                })
            },
            onComplete: (clusterInfo) => {
                this.completeInstallation(id, clusterInfo)
                    .catch(e => console.error('[InstallationManager] Could not save the finished job:', e.message))
                    .finally(() => this.broadcast(id, { type: 'status', status: 'completed', clusterInfo }))
            },
            onError: (error) => this._onError(id, error),
            // Cancellation checkpoint — automationEngine calls this between steps
            checkCancel: () => {
                if (this.cancelRequests.has(id)) throw new Error('Installation cancelled by user')
            }
        }
    }

    addLog(installationId, level, message) {
        const installation = this.installations.get(installationId)
        if (installation) {
            installation.logs.push({
                level,
                message,
                timestamp: new Date().toISOString()
            })

            // Cap logs at 2000 entries to prevent OOM
            if (installation.logs.length > 2000) {
                installation.logs = installation.logs.slice(-2000)
            }
        }
    }

    updateProgress(installationId, progress, step) {
        const installation = this.installations.get(installationId)
        if (installation) {
            installation.progress = progress
            installation.currentStep = step
        }
    }

    async completeInstallation(installationId, clusterInfo) {
        const installation = this.installations.get(installationId)
        if (installation) {
            installation.status = 'completed'
            installation.progress = 100
            installation.clusterInfo = clusterInfo
            installation.completedAt = new Date().toISOString()
            if (installation.mode === 'upgrade') {
                notifier.emit(installation.orgId, {
                    type: 'upgrade_done', severity: 'success', title: `Upgrade to v${installation.targetVersion} finished`,
                    text: 'Every node runs the new version.', clusterId: installation.originalClusterId, clusterName: installation.clusterName,
                    link: `/cluster/${installation.originalClusterId}`
                })
            } else if (!installation.simulationMode) {
                jobDoneAlert(installation).then(ev => notifier.emit(installation.orgId, ev)).catch(() => { })
            }

            // On upgrade, the cluster version must reflect the TARGET version —
            // installation.k8sVersion is a copy of the OLD cluster's version.
            const effectiveVersion = (installation.mode === 'upgrade' && installation.targetVersion)
                ? installation.targetVersion
                : installation.k8sVersion

            // Prepare data to save. An upgrade hands back the whole job object —
            // its job fields (status 'pending', mode, logs, progress…) must never
            // reach the saved cluster (it showed "Installing" after every upgrade).
            const info = Object.fromEntries(Object.entries(clusterInfo || {}).filter(([k]) => !JOB_FIELDS.has(k)))
            let finalCluster = {
                id: installationId,
                ownerId: installation.ownerId, // Save the ownerId to the cluster data
                orgId: installation.orgId,     // Workspace isolation — team members need this
                clusterName: installation.clusterName,
                k8sVersion: effectiveVersion,
                networkPlugin: installation.networkPlugin,
                ...(installation.controlPlaneVip ? { controlPlaneVip: installation.controlPlaneVip } : {}),
                masterNodes: installation.masterNodes,
                workerNodes: installation.workerNodes,
                addons: installation.addons,
                ...info,
                status: 'healthy',
                // an earlier failed / cancelled job of this cluster is over
                mode: undefined, error: undefined, failedAt: undefined, cancelledAt: undefined,
                // clear job leftovers an older KubeEZ saved on the cluster
                logs: undefined, progress: undefined, targetVersion: undefined, originalClusterId: undefined
            }
            if (finalCluster.version) finalCluster.version = finalCluster.k8sVersion

            // Handle Upgrade/Addon ID Preservation
            if (installation.originalClusterId) {
                finalCluster.id = installation.originalClusterId
            }

            // Handle Scaling Merge Logic
            if (installation.mode === 'scale') {
                const existingClusters = await clusterStore.getClusters()
                // The cluster being scaled — or, when the job does not name it, the one
                // with this Bridge Master IP (first node in list)
                const bridgeIp = installation.masterNodes[0]?.ip

                // Only ever merge into a cluster of the SAME tenant
                const existingCluster = existingClusters.find(c => c.id === installation.originalClusterId && sameTenant(c, installation)) || existingClusters.find(c =>
                    sameTenant(c, installation) &&
                    c.masterNodes && c.masterNodes.some(n => n.ip === bridgeIp)
                )

                if (existingCluster) {
                    // Preserve original Cluster ID
                    finalCluster.id = existingCluster.id

                    // Adding nodes changes nothing else about the cluster
                    for (const k of ['ownerId', 'orgId', 'clusterName', 'k8sVersion', 'networkPlugin', 'addons']) if (existingCluster[k] !== undefined) finalCluster[k] = existingCluster[k]

                    // Merge Nodes (filtering duplicates based on IP)
                    const mergeNodes = (oldNodes, newNodes) => {
                        const uniqueMap = new Map()
                        if (oldNodes) oldNodes.forEach(n => uniqueMap.set(n.ip, n))
                        if (newNodes) newNodes.forEach(n => uniqueMap.set(n.ip, n))
                        // joined now — no longer waiting for a retry (see _saveStopped)
                        return Array.from(uniqueMap.values()).map(({ notJoined, ...n }) => n)
                    }

                    finalCluster.masterNodes = mergeNodes(existingCluster.masterNodes, installation.masterNodes)
                    finalCluster.workerNodes = mergeNodes(existingCluster.workerNodes, installation.workerNodes)
                }
            }

            // Add-on jobs change ONE add-on of an existing cluster: merge into the
            // saved add-on list instead of replacing it with this job's selection.
            if (ADDON_JOB_MODES.has(installation.mode)) {
                const existing = (await clusterStore.getClusters()).find(c => c.id === finalCluster.id)
                const addons = { ...(existing?.addons || {}) }
                if (installation.mode === 'addon-only') {
                    for (const [k, v] of Object.entries(installation.addons || {})) if (v) addons[k] = true
                } else if (installation.mode === 'addon-reinstall') {
                    addons[installation.uninstallAddon] = true
                } else {
                    for (const k of addonAliases(installation.uninstallAddon)) delete addons[k]
                }
                finalCluster.addons = addons
                if (existing) finalCluster.k8sVersion = existing.k8sVersion
                // A cluster whose INSTALL or UPGRADE failed stays failed (Resume /
                // retry is still needed). One marked failed only because an add-on
                // failed (older KubeEZ versions did that) is healthy again.
                if (existing?.status === 'failed' && !ADDON_JOB_MODES.has(existing.mode)) {
                    finalCluster.status = 'failed'
                    finalCluster.mode = existing.mode
                    finalCluster.error = existing.error
                    finalCluster.failedAt = existing.failedAt
                } else if (existing?.status === 'cancelled') {
                    Object.assign(finalCluster, { status: 'cancelled', mode: existing.mode, cancelledAt: existing.cancelledAt })
                }
            }

            // deleted while the job ran: it must not come back
            if (installation.discarded) return

            // Persist
            await clusterStore.saveCluster(finalCluster)

            // Start auto-healing on the freshly completed cluster immediately
            // (no need to wait for a server restart). Only for real clusters.
            if (!finalCluster.simulationMode && finalCluster.status === 'healthy') {
                try {
                    const { incidentDetector } = await import('./incidentDetector.js')
                    incidentDetector.watchCluster(finalCluster)
                } catch (e) {
                    console.error('[InstallationManager] Failed to start auto-healing:', e.message)
                }

                // An upgrade took a pre-upgrade etcd snapshot — copy it offsite
                // when the workspace has S3 / MinIO connected. Fire-and-forget.
                if (installation.mode === 'upgrade') {
                    ;(async () => {
                        const { offsiteStore } = await import('./offsiteStore.js')
                        const target = offsiteStore.getConnected(installation.orgId)
                        if (!target) return
                        const { offsiteService } = await import('./offsiteService.js')
                        const r = await offsiteService.sync(finalCluster, target)
                        offsiteStore.recordSync(installation.orgId, finalCluster.id, r)
                        if (!r.ok) console.error(`[Offsite] Upload after upgrade failed for ${finalCluster.clusterName}: ${r.error}`)
                    })().catch(e => console.error('[Offsite] Upload after upgrade failed:', e.message))
                }
            }
        }
    }

    failInstallation(installationId, error) {
        const installation = this.installations.get(installationId)
        if (installation) {
            installation.status  = 'failed'
            installation.error   = error.message
            installation.diagnosis = error.diagnosis   // reason + fix, re-shown after a page refresh
            installation.failedAt = new Date().toISOString()

            const cid = installation.originalClusterId || installationId
            const reason = (error.diagnosis?.message || error.message || 'unknown error').split('\n')[0].slice(0, 300)
            notifier.emit(installation.orgId, installation.mode === 'upgrade'
                ? { type: 'upgrade_done', severity: 'critical', title: `Upgrade to v${installation.targetVersion} failed`, text: reason, clusterId: cid, clusterName: installation.clusterName, link: `/dashboard/${installationId}` }
                : { type: 'install_failed', severity: 'critical', title: ADDON_JOB_MODES.has(installation.mode) ? 'Add-on job failed' : 'Cluster installation failed', text: reason, clusterId: cid, clusterName: installation.clusterName, link: `/dashboard/${installationId}` })

            // An add-on job failing says nothing about the cluster itself — keep the
            // cluster's saved state (it used to become "Installation Failed").
            if (ADDON_JOB_MODES.has(installation.mode)) return

            // Persist to disk so resume works after server restart (fire-and-forget)
            this._saveStopped(installation, { status: 'failed', error: error.message, failedAt: installation.failedAt })
                .catch(e => console.error('[InstallationManager] Could not persist failed cluster:', e.message))
        }
    }

    // A job that failed or was cancelled → the saved cluster says so (Resume / retry).
    async _saveStopped(installation, fields) {
        // an add-on job says nothing about the cluster; a deleted one stays deleted
        if (installation.discarded || ADDON_JOB_MODES.has(installation.mode)) return
        const existingId = installation.originalClusterId
        // An upgrade or added nodes: a running cluster. Only its state changes —
        // its id, owner, version, add-ons and nodes stay. New nodes are kept (marked:
        // not joined yet), so the job can be tried again.
        if (existingId && (installation.mode === 'upgrade' || installation.mode === 'scale')) {
            const waiting = (nodes) => (nodes || []).map(n => ({ ...n, notJoined: true }))
            return clusterStore.patchCluster(existingId, { mode: installation.mode, ...fields },
                installation.mode === 'scale' ? { addNodes: { masterNodes: waiting(installation.masterNodes), workerNodes: waiting(installation.workerNodes) } } : {})
        }
        return clusterStore.saveCluster({
            id:            existingId || installation.id,
            ownerId:       installation.ownerId,
            orgId:         installation.orgId,
            clusterName:   installation.clusterName,
            k8sVersion:    installation.k8sVersion,
            networkPlugin: installation.networkPlugin,
            ...(installation.controlPlaneVip ? { controlPlaneVip: installation.controlPlaneVip } : {}),
            masterNodes:   installation.masterNodes,
            workerNodes:   installation.workerNodes,
            addons:        installation.addons,
            mode:          installation.mode,
            ...fields
        })
    }

    async resumeInstallation(clusterId, analysis, userId, orgId) {
        const { resumeAnalyzer } = await import('./resumeAnalyzer.js')

        // Load cluster config from store (has SSH creds)
        const clusters = await clusterStore.getClusters()
        const cluster = clusters.find(c => c.id === clusterId)
        if (!cluster) throw new Error('Cluster not found — cannot resume')

        const resumeId = uuidv4()

        const resumeInstallation = {
            ...cluster,
            id: resumeId,
            originalClusterId: clusterId,
            ownerId: cluster.ownerId || userId,   // resuming does not change who owns it
            orgId: cluster.orgId || orgId,
            mode: 'resume',
            status: 'pending',
            progress: 0,
            logs: [],
            createdAt: new Date().toISOString()
        }

        this.installations.set(resumeId, {
            ...resumeInstallation,
            status: 'running',
            startedAt: new Date().toISOString()
        })

        this.broadcast(resumeId, { type: 'status', status: 'running' })

        // Run resume in background
        automationEngine.resume(cluster, analysis, this._callbacks(resumeId))
            .catch(err => this._onError(resumeId, err))
            .finally(() => this.cancelRequests.delete(resumeId))

        return resumeId
    }

    getStatus(installationId) {
        return this.installations.get(installationId)
    }

    // List installations the UI should surface: anything RUNNING, plus ones that
    // finished (completed/failed/cancelled) within the last few minutes so the
    // result is briefly visible. Old finished installs are NOT returned — they
    // must not resurface as stale "Active Processes" entries.
    getActiveInstallations(userId, orgId) {
        const RECENT_MS = 10 * 60 * 1000 // show finished installs for 10 min
        const now = Date.now()
        const result = []
        for (const [id, inst] of this.installations.entries()) {
            const owned = (orgId && inst.orgId === orgId) || (userId && inst.ownerId === userId)
            if (!owned) continue

            const status = inst.status || 'running'
            if (status !== 'running') {
                const finishedAt = inst.completedAt || inst.failedAt || inst.cancelledAt
                const age = finishedAt ? (now - new Date(finishedAt).getTime()) : Infinity
                if (age > RECENT_MS) continue // too old — don't surface
            }

            result.push({
                id,
                clusterName: inst.clusterName || 'Cluster',
                mode: inst.mode || 'install',
                status,
                progress: inst.progress || 0,
                currentStep: inst.currentStep || '',
                startedAt: inst.startedAt || inst.createdAt || new Date().toISOString()
            })
        }
        return result
    }

    getLogs(installationId) {
        const installation = this.installations.get(installationId)
        return installation ? installation.logs : null
    }

    cancelInstallation(installationId) {
        const installation = this.installations.get(installationId)
        if (!installation || installation.status !== 'running') return false   // finished already

        // Flag for the automation engine's checkCancel() to abort mid-run
        this.cancelRequests.add(installationId)
        installation.status = 'cancelled'
        installation.cancelledAt = new Date().toISOString()

        this.addLog(installationId, 'warning', '⛔ Cancellation requested — stopping after the current step...')
        this.broadcast(installationId, { type: 'status', status: 'cancelled' })

        // Persist as 'cancelled' so the user can Resume later (skips completed steps)
        this._saveStopped(installation, { status: 'cancelled', cancelledAt: installation.cancelledAt })
            .catch(e => console.error('[InstallationManager] Could not persist cancelled cluster:', e.message))
        // (the cancel flag stays until the engine has stopped: a step can take many minutes)
        return true
    }

    async getSavedClusters() {
        return await clusterStore.getClusters()
    }


    async deleteCluster(id) {
        // CLEANUP: Force close any active sessions before deleting data
        try {
            console.log(`[Cleanup] Closing active sessions for cluster ${id}`)

            // Cancel any in-progress installation/upgrade/resume for this cluster
            for (const [instId, inst] of this.installations.entries()) {
                const belongs = instId === id || inst.originalClusterId === id
                if (belongs) inst.discarded = true   // whatever it still reports, the cluster is not saved again
                if (belongs && inst.status === 'running') {
                    console.log(`[Cleanup] Cancelling running installation ${instId} for deleted cluster ${id}`)
                    this.cancelInstallation(instId)
                }
            }

            await terminalService.closeSession(id)
            // Stop auto-healing watchers so we don't keep polling a deleted cluster
            const { incidentDetector } = await import('./incidentDetector.js')
            incidentDetector.stopWatching(id)
            const { addonSettingsStore } = await import('./addonSettings.js')
            addonSettingsStore.dropCluster(id)
            // an imported cluster: its local API ports and its in-cluster agent
            const { closeForwarders } = await import('./clusterAccess.js')
            closeForwarders(id)
            const { agentService } = await import('./agentService.js')
            await agentService._mutate(list => { for (let i = list.length - 1; i >= 0; i--) if (list[i].kind === 'cluster' && list[i].clusterId === id) { try { agentService.agentSockets.get(list[i].agentId)?.close(1000, 'Cluster removed') } catch { } list.splice(i, 1) } }).catch(() => { })
        } catch (err) {
            console.warn(`[Cleanup] Warning during session cleanup for ${id}:`, err.message)
        }

        const before = await clusterStore.getClusters().catch(() => [])
        const deleted = await clusterStore.deleteCluster(id)
        // everything KubeEZ kept about it: incidents, environments, freezes, reports … (services/clusterCleanup.js)
        if (deleted) {
            try { await (await import('./clusterCleanup.js')).forgetCluster(id) }
            catch (err) { console.warn(`[Cleanup] Could not remove what belonged to ${id}:`, err.message) }
            // its nodes (in the background — the delete does not wait for them)
            const gone = before.find(c => c.id === id)
            if (gone) this._releaseNodes(gone, before.filter(c => c.id !== id)).catch(err => console.warn(`[Cleanup] Releasing the nodes of ${id}:`, err.message))
        }
        return deleted
    }

    /**
     * A deleted cluster's nodes, unless another cluster of the workspace uses the same node:
     * the sudo rule KubeEZ added for a non-root login (/etc/sudoers.d/kubeez-<user>) is removed,
     * then the node's SSH host key is forgotten. A node that cannot be reached keeps its rule (logged).
     */
    async _releaseNodes(cluster, others) {
        const { knownHosts } = await import('./knownHosts.js')
        const { automationEngine } = await import('./automationEngine.js')
        const scope = (c) => c.orgId || c.ownerId
        const nodesOf = (c) => [...(c.masterNodes || []), ...(c.workerNodes || []), ...(c.sshNodes || [])]
        const where = (c, n) => `${scope(c)}|${n.ip}:${Number(n.port) || 22}`
        const inUse = new Set(others.flatMap(c => nodesOf(c).map(n => where(c, n))))
        const seen = new Set()
        for (const n of nodesOf(cluster)) {
            const at = where(cluster, n)
            if (!n?.ip || inUse.has(at) || seen.has(at)) continue
            seen.add(at)
            const node = { ...n, orgId: cluster.orgId, ownerId: cluster.ownerId }
            if (node.username && node.username !== 'root' && /^[a-zA-Z0-9_.-]+$/.test(node.username)) {
                let ssh
                try {
                    ssh = await automationEngine.connectSSH(node, { skipSudoSetup: true, readyTimeout: 15000 })
                    const r = await ssh.execCommand(`sudo -n rm -f /etc/sudoers.d/kubeez-${node.username}`)
                    console.log(`[Cleanup] ${node.ip}: sudo rule for ${node.username} ${r.code === 0 ? 'removed' : `not removed (${String(r.stderr || '').slice(0, 120)})`}`)
                } catch (err) {
                    console.warn(`[Cleanup] ${node.ip}: could not remove the sudo rule for ${node.username} (${err.message}) — remove /etc/sudoers.d/kubeez-${node.username} by hand`)
                } finally { try { ssh?.dispose?.() } catch { } }
            }
            knownHosts.forget(node)
        }
    }

    async getKubeconfig(id) {
        const clusters = await clusterStore.getClusters()
        const cluster = clusters.find(c => c.id === id)

        if (!cluster) {
            throw new Error('Cluster not found')
        }

        // Handle Simulation Mode
        if (cluster.simulationMode) {
            return `apiVersion: v1
clusters:
- cluster:
    certificate-authority-data: LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0tCk1JSUN5RENDQWJ...
    server: https://${cluster.controlPlaneVip || cluster.masterNodes[0].ip}:6443
  name: ${cluster.clusterName}
contexts:
- context:
    cluster: ${cluster.clusterName}
    user: kubernetes-admin
  name: kubernetes-admin@${cluster.clusterName}
current-context: kubernetes-admin@${cluster.clusterName}
kind: Config
preferences: {}
users:
- name: kubernetes-admin
  user:
    client-certificate-data: LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0tCk1JS...
    client-key-data: LS0tLS1CRUdJTiBSU0EgUFJJVkFURSBLRVkt...`
        }

        // an imported cluster has no admin.conf KubeEZ could read (and must never read the KubeEZ server's own files)
        if (usesApi(cluster)) throw Object.assign(new Error('An imported cluster has no admin kubeconfig in KubeEZ — use the kubeconfig you connected it with, or a scoped one from its Access page.'), { status: 409, code: 'NOT_ON_IMPORTED' })

        const masterNode = cluster.masterNodes[0]
        if (!masterNode) {
            throw new Error('No master node found configuration')
        }

        try {
            const ssh = await automationEngine.connectSSH(masterNode)
            // Use sudo to ensure we can read the file even if non-root user
            const result = await ssh.execCommand('sudo cat /etc/kubernetes/admin.conf')
            ssh.dispose()

            if (result.stderr) {
                // Sometimes stderr might have warnings, but if stdout is empty, it's an error
                if (!result.stdout) throw new Error('Failed to read kubeconfig: ' + result.stderr)
            }

            return result.stdout
        } catch (error) {
            console.error('Get Kubeconfig failed:', error)
            throw new Error('Failed to retrieve kubeconfig: ' + error.message)
        }
    }

    // Live status is polled every 15 s by every open cluster page: concurrent
    // requests share one check, and a result is reused for a few seconds, so
    // several tabs / overlapping polls don't each open SSH through the tunnel.
    async getClusterHealth(id) {
        this._health = this._health || new Map()
        const hit = this._health.get(id)
        if (hit && (hit.pending || Date.now() - hit.at < 5000)) return hit.promise
        const entry = { pending: true, at: Date.now() }
        entry.promise = this._fetchClusterHealth(id).finally(() => { entry.pending = false; entry.at = Date.now() })
        this._health.set(id, entry)
        return entry.promise
    }

    async _fetchClusterHealth(id) {
        const clusters = await clusterStore.getClusters()
        const cluster = clusters.find(c => c.id === id)

        if (!cluster) {
            // Fallback: Check if this is an active/completed installation ID
            // and try to resolve to the real cluster via Master IP
            const installation = this.installations.get(id)
            if (installation) {
                const masterIp = installation.masterNodes?.[0]?.ip
                if (masterIp) {
                    const found = clusters.find(c =>
                        sameTenant(c, installation) &&
                        c.masterNodes && c.masterNodes.some(n => n.ip === masterIp))
                    if (found) {
                        return this.getClusterHealth(found.id)
                    }
                }
            }

            throw new Error('Cluster not found')
        }

        // Handle Simulation Mode - Return Fake Healthy Data
        if (cluster.simulationMode) {
            const randomCpu = (Math.random() * 15 + 5).toFixed(1) // 5-20%
            const randomRam = (Math.random() * 30 + 20).toFixed(1) // 20-50%
            const randomDisk = (Math.random() * 5 + 40).toFixed(1) // 40-45%

            return {
                cpu: parseFloat(randomCpu),
                mem: parseFloat(randomRam),
                disk: parseFloat(randomDisk),
                pods: Math.floor(Math.random() * 20 + 10),
                nodes: cluster.masterNodes.concat(cluster.workerNodes || []).map(n => ({
                    name: n.hostname || `node-${n.ip}`,
                    status: 'Ready',
                    ip: n.ip
                })),
                timestamp: new Date().toISOString()
            }
        }

        // an imported cluster: the Kubernetes API (nodes, pods; CPU and memory from metrics-server when it runs)
        if (usesApi(cluster)) return this._apiHealth(cluster)

        const masterNode = cluster.masterNodes[0]
        if (!masterNode) {
            throw new Error('No master node found configuration')
        }

        let ssh
        try {
            // Re-use automation engine's SSH capability
            ssh = await automationEngine.connectSSH(masterNode, { readyTimeout: 10000 })
        } catch (error) {
            return { error: 'Cannot connect to the control-plane', details: error.message, step: 'connect' }
        }

        try {
            // admin.conf is readable by root only: a non-root SSH user (passwordless
            // sudo is set up on connect) must read it through sudo. Short timeout —
            // the page polls every 15 s and must never hang on a slow tunnel.
            const KUBECTL = 'sudo -n KUBECONFIG=/etc/kubernetes/admin.conf kubectl'
            const run = (cmd) => ssh.execCommand(cmd, { timeoutMs: 20000 })
            const [cpuResult, memResult, diskResult, nodesResult, podsResult] = await Promise.all([
                // CPU Usage (simple top check)
                run("top -bn1 | grep 'Cpu(s)' | awk '{print $2 + $4}'"),
                // Memory Usage (free -m)
                run("free -m | awk 'NR==2{printf \"%.2f\", $3*100/$2 }'"),
                // Disk Usage (root partition)
                run("df -h / | awk 'NR==2 {print $5}' | sed 's/%//'"),
                // Node Status (kubectl -o wide) - Name, Status, Roles, INTERNAL-IP (col 6), kubelet VERSION (col 5)
                run(`${KUBECTL} get nodes -o wide --no-headers | awk '{print $1,$2,$3,$6,$5}'`),
                // Pods Running count
                run(`${KUBECTL} get pods -A --field-selector=status.phase=Running --no-headers | wc -l`)
            ])

            ssh.dispose?.()

            // Through the Gateway Agent a failed SSH login comes back as failed
            // commands, not as an exception — if nothing ran, report the reason
            const all = [cpuResult, memResult, diskResult, nodesResult, podsResult]
            if (all.every(r => r.code !== 0)) {
                return {
                    error: 'Cannot run commands on the control-plane',
                    details: (nodesResult.stderr || nodesResult.stdout || 'no output').trim().split('\n').pop().slice(0, 300),
                    step: 'commands'
                }
            }

            // Parse Nodes (name, status, roles, internal-ip)
            const nodesList = nodesResult.stdout.split('\n').filter(Boolean).map(line => {
                const [name, status, rawRole, ip, version] = line.split(/\s+/)
                const isMaster = rawRole && (rawRole.includes('master') || rawRole.includes('control-plane'))
                return {
                    name,
                    status,
                    role: isMaster ? 'master' : 'worker',
                    ip: ip && ip !== '<none>' ? ip : undefined,
                    version: /^v\d+\.\d+\.\d+/.test(version || '') ? version.replace(/^v/, '') : undefined
                }
            })

            return {
                cpu: parseFloat(cpuResult.stdout) || 0,
                mem: parseFloat(memResult.stdout) || 0,
                disk: parseFloat(diskResult.stdout) || 0,
                pods: parseInt((podsResult.stdout || '0').trim(), 10) || 0,
                nodes: nodesList.length > 0 ? nodesList : null, // If null, use stored config
                // Connected, but the node list could not be read — say why
                nodesError: nodesList.length ? undefined
                    : ((nodesResult.stderr || nodesResult.stdout || '').trim().split('\n').pop() || 'kubectl returned no nodes').slice(0, 300),
                timestamp: new Date().toISOString()
            }

        } catch (error) {
            console.error('Health check failed:', error)
            ssh?.dispose?.()
            // A reason the UI can show instead of a silent "Unknown"
            return {
                error: 'Could not read the cluster status',
                details: error.message,
                step: 'commands'
            }
        }
    }

    async _apiHealth(cluster) {
        const ssh = apiShell(cluster)
        const r = await ssh.execCommand(`kubectl get nodes -o json --request-timeout=15s 2>&1; echo '==PODS=='; kubectl get pods -A --field-selector=status.phase=Running --no-headers --request-timeout=15s 2>/dev/null | wc -l; echo '==TOP=='; kubectl top nodes --no-headers --request-timeout=10s 2>/dev/null`, { timeoutMs: 40000 })
        const [nodesOut, rest = ''] = r.stdout.split('==PODS==')
        const [podsOut, topOut = ''] = rest.split('==TOP==')
        let nodes
        try { nodes = JSON.parse(nodesOut).items } catch { return { error: 'Cannot reach the Kubernetes API', details: (nodesOut || r.stderr || '').trim().split('\n').pop().slice(0, 300), step: 'connect' } }
        const list = nodes.map(n => {
            const l = n.metadata?.labels || {}
            const ready = (n.status?.conditions || []).find(c => c.type === 'Ready')?.status === 'True'
            return { name: n.metadata?.name, status: ready ? 'Ready' : 'NotReady', role: Object.keys(l).some(k => /node-role\.kubernetes\.io\/(control-plane|master)/.test(k)) ? 'master' : 'worker', ip: (n.status?.addresses || []).find(a => a.type === 'InternalIP')?.address }
        })
        // kubectl top: "name 250m 6% 1200Mi 31%" — the average over the nodes (metrics-server)
        const top = topOut.split('\n').map(l => l.trim().split(/\s+/)).filter(p => p.length >= 5 && /%$/.test(p[2]))
        const avg = (i) => top.length ? +(top.reduce((s, p) => s + parseFloat(p[i]), 0) / top.length).toFixed(1) : null
        return { cpu: avg(2), mem: avg(4), disk: null, pods: parseInt((podsOut || '0').trim(), 10) || 0, nodes: list.length ? list : null, imported: true, metrics: top.length > 0, timestamp: new Date().toISOString() }
    }
}

export const installationManager = new InstallationManager()
