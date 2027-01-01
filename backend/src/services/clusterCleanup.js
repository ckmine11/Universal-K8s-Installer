// What KubeEZ keeps about a cluster, removed when the cluster is deleted — so a
// deleted cluster leaves no open incidents, environments, freezes, schedules,
// compliance reports, security history, backup settings … behind.
//
// forgetCluster(id): right after a delete. sweepDeletedClusters(): once at start,
// for clusters deleted before this existed (or while a store was unreadable).
//
// Kept on purpose: the audit trail (CERT-In / compliance retention), the alert
// history (what was sent), terminal recordings and access grants / approvals
// (they expire by themselves), etcd snapshots and offsite copies (disaster
// recovery of the deleted cluster), and add-on settings in the sweep (a running
// install writes them before its cluster is saved — the delete itself drops them).
import fs from 'fs'
import path from 'path'
import { DATA_DIR } from '../utils/paths.js'
import { writeFileAtomicSync } from '../utils/atomicWrite.js'

const readJson = (name) => { try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8')) } catch { return null } }
const writeJson = (name, v) => writeFileAtomicSync(path.join(DATA_DIR, name), JSON.stringify(v))

/** files that hold { <clusterId>: … } at the top */
const BY_CLUSTER = ['volume-backups.json', 'security-trend.json', 'security-settings.json']

function purgeFiles(isGone) {
    const out = {}
    for (const name of BY_CLUSTER) {
        const all = readJson(name); if (!all || typeof all !== 'object') continue
        const gone = Object.keys(all).filter(isGone)
        for (const id of gone) delete all[id]
        if (gone.length) { writeJson(name, all); out[name] = gone.length }
    }
    // per workspace: maintenance windows (healing), deploy lead times, offsite sync results
    const perOrg = [
        ['healing.json', (o) => { let n = 0; for (const id of Object.keys(o.maintenance || {})) if (isGone(id)) { delete o.maintenance[id]; n++ } return n }],
        ['lead-times.json', (o, all, orgId) => { if (!Array.isArray(o)) return 0; const kept = o.filter(x => !isGone(x?.clusterId)); all[orgId] = kept; return o.length - kept.length }],
        ['offsite.json', (o) => { let n = 0; for (const id of Object.keys(o.lastSync || {})) if (isGone(id)) { delete o.lastSync[id]; n++ } return n }],
    ]
    for (const [name, fn] of perOrg) {
        const all = readJson(name); if (!all || typeof all !== 'object') continue
        let n = 0
        for (const [orgId, o] of Object.entries(all)) if (o && typeof o === 'object') n += fn(o, all, orgId)
        if (n) { writeJson(name, all); out[name] = n }
    }
    return out
}

/** Remove what belongs to every cluster for which isGone(clusterId) is true. → { what: count } */
export async function purgeClusters(isGone, { addonSettings = false } = {}) {
    const gone = (id) => typeof id === 'string' && id !== '*' && isGone(id)
    const out = {}
    const step = async (name, fn) => {
        try { const n = await fn(); if (n && (typeof n !== 'object' || Object.keys(n).length)) out[name] = n }
        catch (e) { console.warn(`[ClusterCleanup] ${name}: ${e.message}`) }
    }
    await step('incidents', async () => (await import('./incidentDetector.js')).incidentDetector.purgeClusters(gone))
    await step('delivery', async () => (await import('./deliveryStore.js')).deliveryStore.purgeClusters(gone))
    await step('compliance', async () => (await import('./complianceService.js')).complianceStore.purgeClusters(gone))
    await step('cveAlerts', async () => (await import('./cveAlerts.js')).purgeCveAlerts(gone))
    await step('badgesSeen', async () => (await import('./badgeSeen.js')).badgeSeen.purgeClusters(gone))
    await step('memberRules', async () => (await import('./authService.js')).authService.purgeClusterRules(gone))
    await step('namespaceAccess', async () => (await import('./namespaceAccess.js')).purgeSyncStatus(gone))
    await step('files', async () => purgeFiles(gone))
    if (addonSettings) await step('addonSettings', async () => {
        const { addonSettingsStore } = await import('./addonSettings.js')
        const all = addonSettingsStore._read(); const ids = Object.keys(all).filter(gone)
        for (const id of ids) addonSettingsStore.dropCluster(id)
        return ids.length
    })
    return out
}

/** A cluster was just deleted. */
export async function forgetCluster(clusterId) {
    if (!clusterId) return {}
    const out = await purgeClusters((id) => id === clusterId, { addonSettings: true })
    if (Object.keys(out).length) console.log(`[ClusterCleanup] Removed what belonged to cluster ${clusterId}:`, JSON.stringify(out))
    return out
}

/** At start: what still belongs to clusters that no longer exist. Skipped when clusters.json cannot be read. */
export async function sweepDeletedClusters() {
    const { clusterStore } = await import('./clusterStore.js')
    const live = await clusterStore.liveIds()
    if (!live) return null
    const out = await purgeClusters((id) => !live.has(id))
    if (Object.keys(out).length) console.log('[ClusterCleanup] Removed what belonged to deleted clusters:', JSON.stringify(out))
    return out
}
