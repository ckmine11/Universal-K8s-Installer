import fs from 'fs'
import path from 'path'
import { DATA_DIR } from '../utils/paths.js'
import { writeFileAtomicSync } from '../utils/atomicWrite.js'
import { authService } from './authService.js'

// Feature flags: newer features can be switched on step by step.
//   platform   the server (superadmin, or KUBEEZ_FEATURES="gitops=on,helmApps=off"
//              and KUBEEZ_FEATURES_DEFAULT=on|off for the rest) — is it available?
//   workspace  an admin turns an available feature off (or back on) for their workspace
// A feature works only when both say on. A feature that is off answers 403
// FEATURE_OFF on its API, and its background work (GitOps alerts) stops.
export const FEATURES = {
    gitops:          { label: 'GitOps view & sync', group: 'GitOps', description: 'Argo CD / Flux apps per cluster, Sync now, AI explain' },
    gitopsAlerts:    { label: 'GitOps alerts', group: 'GitOps', description: 'Checks Argo CD / Flux every 3 minutes: sync failed / unhealthy incidents and alerts', background: true, plan: 'pro' },
    gitopsCreate:    { label: 'Create GitOps apps', group: 'GitOps', description: 'New Argo CD or Flux apps from a Git repository, locked to one namespace' },
    gitopsPromote:   { label: 'Promote by pull request', group: 'GitOps', description: 'GitHub, GitLab and Bitbucket accounts; pull / merge requests that change values in Git', plan: 'pro' },
    security:        { label: 'Security (Trivy)', group: 'Security', description: 'Image vulnerabilities, misconfigurations, RBAC risks and secrets in images, with the fix for each; CSV export' },
    securityReports: { label: 'Security report (PDF)', group: 'Security', description: 'A security report of a cluster as PDF: scanner status, what to fix first, every critical / high finding with its fix', plan: 'pro' },
    externalSecrets: { label: 'External Secrets status', group: 'Security', description: 'Sync status of ExternalSecrets, Sync now', plan: 'pro' },
    clusterPulse:    { label: 'Cluster Pulse & Today\'s focus', group: 'Insight', description: 'Live map of every node and pod on the Overview, the cluster weather, the heartbeat line and the few things to fix first' },
    changeTimeline:  { label: 'Change timeline', group: 'Insight', description: 'What changed on a cluster, newest first: changes by people and KubeEZ, incidents, warning events, security changes', plan: 'pro' },
    dora:            { label: 'Delivery metrics (DORA)', group: 'Insight', description: 'Deploy frequency, change failure rate, recovery time' },
    appMetrics:      { label: 'App metrics', group: 'Insight', description: 'CPU, memory, restarts and network per workload from Prometheus' },
    helmApps:        { label: 'Helm apps', group: 'Apps', description: 'Install, upgrade, roll back and uninstall Helm releases; chart repositories; compare environments' },
    cveGate:         { label: 'CVE deploy gate', group: 'Apps', description: 'Per-environment policy that warns or blocks deploys of vulnerable images', plan: 'pro' },
    deployTokens:    { label: 'Deploy tokens & CI webhook', group: 'Apps', description: 'Tokens for CI pipelines and POST /api/hooks/deploy', plan: 'pro' },
    rollouts:        { label: 'Canary rollouts', group: 'Apps', description: 'Argo Rollouts: promote, abort, retry', plan: 'pro' },
    autoscale:       { label: 'Autoscaling (KEDA)', group: 'Apps', description: 'ScaledObjects from a wizard', plan: 'pro' },
    hibernate:       { label: 'Hibernate / Wake', group: 'Operations', description: 'Scale a namespace to 0 and back' },
    debug:           { label: 'Debug containers', group: 'Operations', description: 'Ephemeral debug containers in running pods' },
    registries:      { label: 'Registry pull secrets', group: 'Operations', description: 'Registry logins written as pull secrets into namespaces' },
    autoRollback:    { label: 'Auto-rollback', group: 'Apps', description: 'Roll back (or suggest it) when a Helm deploy breaks its workload within an hour', plan: 'pro', background: true },
    cvePolicy:       { label: 'Vulnerable image policy', group: 'Security', description: 'A Kyverno policy, kept up to date by KubeEZ, that reports or blocks deploying images with known critical (or high) vulnerabilities', plan: 'pro', background: true },
    securityWeekly:  { label: 'Weekly security report', group: 'Security', description: 'A security summary of each cluster sent to the alert channels once a week (totals, change, what to fix first, compliance)', plan: 'pro', background: true },
    securityCompliance: { label: 'Kubernetes compliance (Trivy)', group: 'Security', description: 'NSA / CISA hardening, Pod Security Standards and CIS checks from the Trivy Operator, per control, on the Security page', plan: 'pro' },
    cveAlerts:       { label: 'New CVE alerts', group: 'Security', description: 'An alert when a new critical vulnerability with a fix shows up in a running image (checked every 30 minutes)', plan: 'pro', background: true },
    costs:           { label: 'Cost per app', group: 'Insight', description: 'Monthly cost of each namespace and app from its CPU / memory requests, and the money left idle' },
    hibernateSchedule: { label: 'Scheduled hibernate', group: 'Operations', description: 'Namespaces sleep and wake on a clock (e.g. dev 21:00 → 09:00 on weekdays)', plan: 'pro', background: true },
    promotion:       { label: 'Promotion pipeline', group: 'Apps', description: 'Promote an app from one environment to the next (chart version and chosen values)', plan: 'pro' },
    chatDeploy:      { label: 'Deploy from chat', group: 'Apps', description: 'Slack / Telegram: "deploy web 1.4.2 to staging", confirmed with a code — only the apps an admin allowed for that chat', plan: 'pro' },
    signGate:        { label: 'Image signature gate', group: 'Security', description: 'Per-environment policy that warns or blocks deploys of images not signed (cosign) with a workspace key', plan: 'pro' },
    deployRisk:      { label: 'Deploy risk', group: 'Apps', description: 'A risk score for each install / upgrade from its dry run, history and open problems — explained by the connected AI', plan: 'pro' },
    helmDrift:       { label: 'Helm drift', group: 'Apps', description: 'Finds what was changed by hand in Helm apps (kubectl edit / scale), restores it; alerts every hour', background: true },
    certManager:     { label: 'Certificates (cert-manager)', group: 'Security', description: 'Certificates, issuers and ACME challenges per cluster: expiry, failures, Renew now' },
    certAlerts:      { label: 'Certificate alerts', group: 'Security', description: 'An alert when a certificate fails or is close to expiring (checked every 6 hours)', plan: 'pro', background: true },
    previews:        { label: 'Preview environments', group: 'Apps', description: 'A short-lived copy of an app in its own namespace per pull request or branch, removed by itself when it expires', plan: 'pro', background: true }
}
export const FEATURE_KEYS = Object.keys(FEATURES)
// plans: free < pro < enterprise (the workspace owner's subscription, as for backups and alerts)
const PLAN_RANK = { free: 0, pro: 1, enterprise: 2, FREE: 0, PRO: 1, ENTERPRISE: 2 }
const planOf = (orgId) => { const p = orgId ? authService.getOrgPlan(orgId) : 'FREE'; return p in PLAN_RANK ? p : 'FREE' }
const FILE = path.join(DATA_DIR, 'features.json')

/** KUBEEZ_FEATURES="gitops=on,helmApps=off" → { gitops: true, helmApps: false } (unknown keys ignored) */
export function parseFeatureEnv(s) {
    const out = {}
    for (const part of String(s || '').split(',').map(x => x.trim()).filter(Boolean)) {
        const [k, v] = part.split('=').map(x => x.trim())
        if (FEATURES[k] && ['on', 'off', 'true', 'false', '1', '0'].includes(String(v).toLowerCase())) out[k] = ['on', 'true', '1'].includes(String(v).toLowerCase())
    }
    return out
}

class Features {
    _read() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) } catch { return {} } }
    _write(all) { fs.mkdirSync(DATA_DIR, { recursive: true }); writeFileAtomicSync(FILE, JSON.stringify(all, null, 2)) }

    /** Available on this server? superadmin's choice, else KUBEEZ_FEATURES, else KUBEEZ_FEATURES_DEFAULT (on). */
    platform(key) {
        const saved = this._read().platform?.[key]
        if (typeof saved === 'boolean') return saved
        const env = parseFeatureEnv(process.env.KUBEEZ_FEATURES)
        if (key in env) return env[key]
        return String(process.env.KUBEEZ_FEATURES_DEFAULT || 'on').toLowerCase() !== 'off'
    }
    /**
     * On for this workspace? Only the server decides (the Super Admin or the
     * environment); the plan decides who may use it. Workspaces no longer switch
     * features themselves — switches saved earlier (features.json "orgs") are ignored.
     */
    isOn(orgId, key) {
        return !!FEATURES[key] && this.platform(key)
    }
    /** Does the workspace's plan include it? (the platform owner always) */
    planOk(orgId, key, role = null) {
        if (role === 'superadmin') return true
        return PLAN_RANK[planOf(orgId)] >= PLAN_RANK[FEATURES[key]?.plan || 'free']
    }
    /** On and paid for — what background work and gates use. */
    usable(orgId, key) { return this.isOn(orgId, key) && this.planOk(orgId, key) }
    /** Everything for the UI (labels, plan, on, included). */
    view(orgId, role = null) {
        return FEATURE_KEYS.map(key => ({ key, ...FEATURES[key], plan: FEATURES[key].plan || 'free', available: this.platform(key), on: this.isOn(orgId, key), included: this.planOk(orgId, key, role) }))
    }
    enabled(orgId) { return Object.fromEntries(FEATURE_KEYS.map(k => [k, this.isOn(orgId, k)])) }

    /** superadmin: on / off for the whole server, or null to follow the environment variables again. */
    setPlatform(changes) {
        const all = this._read(); const p = all.platform ||= {}
        for (const [k, v] of Object.entries(changes || {})) if (FEATURES[k]) { if (v === null) delete p[k]; else if (typeof v === 'boolean') p[k] = v }
        this._write(all)
        return FEATURE_KEYS.map(key => ({ key, ...FEATURES[key], available: this.platform(key), saved: typeof p[key] === 'boolean' ? p[key] : null }))
    }
}
export const features = new Features()

/**
 * Middleware: the feature must be on on this server (403 FEATURE_OFF)
 * and in its plan (402 UPGRADE_REQUIRED — the page offers the upgrade).
 */
export const requireFeature = (key) => (req, res, next) => {
    const orgId = req.user?.orgId || null
    if (!features.isOn(orgId, key)) return res.status(403).json({ error: `${FEATURES[key]?.label || key} is turned off on this server.`, code: 'FEATURE_OFF', feature: key })
    if (!features.planOk(orgId, key, req.user?.role)) return res.status(402).json(upgradeBody(key))
    next()
}
export const upgradeBody = (key) => {
    const plan = FEATURES[key]?.plan === 'enterprise' ? 'Enterprise' : 'Pro'
    return { error: `${FEATURES[key]?.label || key} is part of the ${plan} plan — upgrade your plan (Plans page) to use it.`, code: 'UPGRADE_REQUIRED', upgradeRequired: true, plan: plan.toUpperCase(), feature: key }
}
