import { explorerApi, basePath } from './explorerProxy.js'
import { accessOn, nsMatches } from './accessControl.js'

// KubeEZ's own screens built from the KubeEZ Explorer's (Radar's) analysis:
// the upgrade safety check and the cluster health score.

const minorOf = (v) => String(v || '').replace(/^v/, '').split('.').slice(0, 2).join('.')

/** Radar's upgrade-readiness report → what the upgrade dialog needs. */
export function summarizeReadiness(r, clusterId) {
    const findings = (r.checks || []).flatMap(c => (c.findings || []).map(f => ({
        check: c.title,
        level: f.level,
        title: f.title,
        impact: f.impact,
        remediation: f.remediation,
        resource: f.resource ? { kind: f.resource.kind, namespace: f.resource.namespace || null, name: f.resource.name } : null
    })))
    const pick = (level) => findings.filter(f => f.level === level)
    return {
        installed: true,
        verdict: r.verdict,                     // blocked | warning | review | no_known_blockers | unknown
        currentVersion: r.currentVersion,
        targetVersion: r.targetVersion,
        reviewedThrough: r.reviewedThrough,
        summary: r.summary || {},
        blockers: pick('blocker').slice(0, 25),
        warnings: pick('warning').slice(0, 25),
        reviews: pick('review').length,
        openChecks: (r.checks || []).filter(c => !['passed', 'not_applicable'].includes(c.status))
            .map(c => ({ id: c.id, title: c.title, status: c.status, summary: c.summary })).slice(0, 30),
        observedAt: r.observedAt || null,
        detailsUrl: `${basePath(clusterId)}/checks/upgrade`
    }
}

/** Radar's audit → a 0–100 health score + the checks to fix first. */
export function summarizeAudit(a, clusterId) {
    const s = a?.summary || {}
    const passing = s.passing || 0, warning = s.warning || 0, danger = s.danger || 0
    const total = passing + warning + danger
    const score = total ? Math.round(100 * (passing + 0.4 * warning) / total) : 100
    // Radar ≤1.15 says danger / warning; 1.16 says critical / high / medium / low
    const level = (v) => ({ danger: 'danger', critical: 'danger', high: 'danger', warning: 'warning', medium: 'warning' })[String(v || '').toLowerCase()] || null
    const sev = { danger: 0, warning: 1 }
    const top = (a?.groupedChecks || [])
        .map(c => ({ ...c, level: level(c.effectiveSeverity || c.severity) }))
        .filter(c => c.level)
        .sort((x, y) => (sev[x.level] - sev[y.level]) || ((y.affectedResources || 0) - (x.affectedResources || 0)))
        .slice(0, 6)
        .map(c => ({ title: c.title, category: c.category, severity: c.level, resources: c.affectedResources || 0, message: c.message }))
    return {
        installed: true,
        score,
        passing, warning, danger,
        categories: Object.fromEntries(Object.entries(s.categories || {}).map(([k, v]) => [k, { passing: v.passing || 0, warning: v.warning || 0, danger: v.danger || 0 }])),
        top,
        detailsUrl: `${basePath(clusterId)}/checks`
    }
}

export async function upgradeReadiness(cluster, user, targetVersion) {
    const minor = minorOf(targetVersion)
    if (!/^\d{1,2}\.\d{1,3}$/.test(minor)) throw Object.assign(new Error('Invalid target version'), { status: 400 })
    // an upgrade concerns the whole cluster: a member limited to some namespaces
    // gets the whole verdict (a partial look would miss blockers), not the names
    const a = accessOn(user, cluster)
    const r = await explorerApi(cluster, user, `/api/upgrade-readiness?target=${minor}`, { timeoutMs: 90000, whole: a.permissions.has('cluster:view') && a.kube !== 'none' })
    const s = correctVersionPath(summarizeReadiness(r, cluster.id), cluster.k8sVersion, minor)
    return a.namespaces?.length ? hideOutside(s, a.namespaces) : s
}

/** Findings about resources outside these namespaces keep their check, not their names. */
export function hideOutside(s, namespaces) {
    const hide = (f) => !f.resource || (f.resource.namespace && nsMatches(namespaces, f.resource.namespace)) ? f
        : { check: f.check, level: f.level, title: `${f.check} — a resource outside your namespaces`, impact: null, remediation: 'Ask a workspace admin: they can see and fix it.', resource: null }
    return { ...s, blockers: s.blockers.map(hide), warnings: s.warnings.map(hide), openChecks: s.openChecks.map(({ id, title, status }) => ({ id, title, status })) }
}

/**
 * Radar reads the control plane one minor low on Kubernetes 1.34+ (the API's
 * /version also carries minCompatibilityMinor = minor − 1), so a one-step
 * upgrade showed "Unsupported control plane version jump". When KubeEZ's own
 * record says the target is the next minor, that blocker is dropped — the
 * upgrade script checks the real server version again before it changes anything.
 */
export function correctVersionPath(s, current, targetMinor) {
    const cur = minorOf(current)
    const step = Number(String(targetMinor).split('.')[1]) - Number(cur.split('.')[1])
    if (!/^\d+\.\d+$/.test(cur) || (step !== 0 && step !== 1) || minorOf(s.currentVersion) === cur) return s
    const isPath = (f) => f.check === 'Control plane version sequence'
    const blockers = s.blockers.filter(f => !isPath(f))
    const openChecks = s.openChecks.filter(c => c.id !== 'control-plane-upgrade-path')
    const verdict = s.verdict !== 'blocked' || blockers.length ? s.verdict : s.warnings.length ? 'warning' : s.reviews ? 'review' : 'no_known_blockers'
    return { ...s, currentVersion: cur, verdict, blockers, openChecks, summary: { ...s.summary, blocked: Math.max(0, (s.summary.blocked || 0) - (s.blockers.length - blockers.length ? 1 : 0)) } }
}

const lastHealth = new Map()   // clusterId → { at, value } (Today's focus reads it, no extra call)
export async function clusterHealth(cluster, user) {
    const a = await explorerApi(cluster, user, '/api/audit', { timeoutMs: 60000 })
    const value = summarizeAudit(a, cluster.id)
    // a member limited to some namespaces scored only those: not the cluster's number
    if (!accessOn(user, cluster).namespaces?.length) lastHealth.set(cluster.id, { at: Date.now(), value })
    return value
}
export const lastClusterHealth = (clusterId) => lastHealth.get(clusterId) || null
