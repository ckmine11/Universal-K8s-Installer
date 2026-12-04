import express from 'express'
import { requireFeature, features } from '../services/features.js'
import { requirePermission } from '../middleware/authMiddleware.js'
import { canSeeCluster, canOn, accessOn, nsMatches } from '../services/accessControl.js'
import { canAccessResource } from '../utils/access.js'
import { clusterStore } from '../services/clusterStore.js'
import { incidentDetector } from '../services/incidentDetector.js'
import { readSecurity, summarizeSecurity, runOnCluster, rescanScript, parseRescan, forgetSecurity, lastSecurity } from '../services/security.js'
import { readPulse, parsePulse, weatherOf, samplesOf, focusItems, timelineOf, withCves } from '../services/clusterPulse.js'
import { lastCerts, limitCerts } from '../services/certManager.js'
import { lastClusterHealth } from '../services/explorerInsights.js'
import { testScript, parseTest, recommend, validateDb } from '../config/addons/trivyDb.js'
import { randomBytes } from 'crypto'
import { relayUrl } from '../services/trivyDbRelay.js'
import { securityCsv, securityPdf, securityXlsx, securityListPdf, tablePdf, LIST_PDF_KINDS, CSV_KINDS } from '../services/securityReport.js'
import { PROGRESS_SCRIPT, parseProgress, recordTrend, trendOf, COMPLIANCE_SCRIPT, parseCompliance, securitySettings, validatePolicy, validateWeekly, syncPolicy, sendWeekly } from '../services/securityExtras.js'
import { notifier } from '../services/notifier.js'
import { addonSettingsStore } from '../services/addonSettings.js'
import { auditLog } from '../services/auditLog.js'
import { HELM_ADDONS } from '../config/helmAddons.js'
import { readRollouts, computeDora } from '../services/dora.js'
import { leadTimes } from '../services/leadTime.js'
import { readCosts, DEFAULT_RATES } from '../services/costs.js'
import { deliveryStore } from '../services/deliveryStore.js'
import { clusterBadges, currentProblemKeys } from '../services/clusterBadges.js'
import { badgeSeen } from '../services/badgeSeen.js'

// Read-only reports of one cluster (mounted at /api/clusters):
//   GET /:id/security          Trivy: vulnerabilities, misconfigurations, RBAC risks, secrets in images, the scanner's state
//   GET /:id/security/export.csv?kind=   the same as CSV (vulnerabilities | images | misconfigurations | rbac | secrets)
//   GET /:id/security/report.pdf         the security report as PDF (Pro)
//   GET /:id/security/report.xlsx        every list in one Excel workbook
//   POST /:id/security/network-test      can the cluster get Trivy's CVE database, and how? → job; GET …/:testId
//   POST /:id/security/rescan { namespace? }   scan now: the reports are deleted, the operator scans again
//   GET /:id/security/progress           live: scans running / queued / failed, workloads waiting, done recently
//   GET /:id/security/trend?days=        one point a day: critical, high, fixable … and the change in 7 / 30 days
//   GET /:id/security/compliance[?format=csv]   Trivy's NSA / Pod Security / CIS reports (Pro)
//   GET /:id/security/automation; PUT …/policy (Pro); PUT …/weekly, POST …/weekly/send (Pro)
//   GET /:id/pulse  /:id/focus  /:id/timeline?hours=   the Overview: live nodes and pods, what to fix first, what changed (Pro)
//   GET /:id/dora?days=&platform=1   DORA delivery metrics
//   GET /:id/badges            sidebar counts (critical CVEs, certificates needing attention) not seen yet, from the last reads
//   POST /:id/badges/seen      { kind } — the person opened that tab: what is there now counts as seen
// Members limited to some namespaces see only those namespaces.
const router = express.Router()
// feature flags (services/features.js): a feature that is off answers 403 FEATURE_OFF
router.use('/:id/security', requireFeature('security'))
router.use('/:id/dora', requireFeature('dora'))
router.use('/:id/costs', requireFeature('costs'))

const fail = (res, e) => res.status(e.status || 500).json({ error: e.message })
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error(msg), { status: 504 })), ms).unref?.())])

async function visibleCluster(req, res) {
    const c = (await clusterStore.getClusters().catch(() => [])).find(x => x.id === req.params.id)
    if (!c || !canAccessResource(req.user, c) || !canSeeCluster(req.user, c)) { res.status(404).json({ error: 'Cluster not found' }); return null }
    return c
}
const matcherFor = (user, cluster) => { const nss = accessOn(user, cluster).namespaces; return nss ? (ns) => nsMatches(nss, ns) : null }

// namespace → add-on label: an image there is fixed by updating the add-on
const ADDON_NAMESPACES = Object.fromEntries(Object.values(HELM_ADDONS).filter(a => a.ns).map(a => [a.ns, a.label]))
// the scanner's settings as KubeEZ last applied them (null: installed elsewhere)
const scannerSettings = (cluster) => addonSettingsStore.get(cluster.id, 'trivy-operator')?.applied?.settings || null

router.get('/:id/security', requirePermission('security:view'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    try {
        const r = await withTimeout(readSecurity(cluster, { fresh: req.query.fresh === '1' }), 160e3, 'The cluster did not answer in time')
        const match = matcherFor(req.user, cluster)
        const summary = summarizeSecurity(r, { match, addonNamespaces: ADDON_NAMESPACES })
        if (!match && r.tools?.vulnerabilities?.state !== 'missing') try { recordTrend(cluster.id, summary) } catch { /* the trend is a side note */ }
        res.json({ ...summary, at: r.at, limited: !!match, scanner: { settings: scannerSettings(cluster), rescanHours: 24, lastRescan: rescans.get(cluster.id) || null } })
    } catch (e) { fail(res, e) }
})

// Everything (not only the first 40 per workload), for a file
async function fullSummary(req, res) {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return null
    // a file is always read fresh from the cluster, with every severity (the page lists critical / high one by one)
    const r = await withTimeout(readSecurity(cluster, { full: true }), 160e3, 'The cluster did not answer in time')
    res.setHeader('Cache-Control', 'no-store')
    const match = matcherFor(req.user, cluster)
    return { cluster, r, match, s: summarizeSecurity(r, { match, maxVulns: Infinity, maxCves: Infinity, maxChecks: Infinity, addonNamespaces: ADDON_NAMESPACES }) }
}
const fileName = (cluster, what, ext) => `kubeez-${what}-${String(cluster.clusterName || cluster.id).replace(/[^A-Za-z0-9._-]/g, '_')}-${new Date().toISOString().slice(0, 16).replace(':', '').replace('T', '-')}.${ext}`

// CSV per kind: vulnerabilities | images | misconfigurations | rbac | secrets
router.get('/:id/security/export.csv', requirePermission('security:view'), async (req, res) => {
    const kind = String(req.query.kind || 'vulnerabilities')
    if (!CSV_KINDS.includes(kind)) return res.status(400).json({ error: `kind: ${CSV_KINDS.join(', ')}` })
    try {
        const x = await fullSummary(req, res); if (!x) return
        const body = securityCsv(x.s, kind)
        auditLog.record({ orgId: req.user.orgId, actor: req.user, ip: req.ip, action: 'security.exported', target: { clusterId: x.cluster.id, clusterName: x.cluster.clusterName }, detail: `${kind} (CSV)` })
        res.setHeader('Content-Type', 'text/csv; charset=utf-8')
        res.setHeader('Content-Disposition', `attachment; filename="${fileName(x.cluster, `security-${kind}`, 'csv')}"`)
        res.send('﻿' + body)   // BOM: Excel opens it as UTF-8
    } catch (e) { fail(res, e) }
})

// ── Test the network (on-premises): can this cluster get Trivy's CVE database, and how? ──
// Two short-lived pods (pod network, node network) try every registry with the normal and
// the classic TLS handshake — the same Trivy binary the scans use — then the settings
// that work are recommended. Takes 1–5 minutes, so it runs as a job.
const netTests = new Map()   // id → { clusterId, status, startedAt, finishedAt, results, recommendation, error, by }
const NET_TTL = 60 * 60e3
router.post('/:id/security/network-test', requirePermission('addon:install'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    for (const [k, t] of netTests) if (t.status !== 'running' && Date.now() - Date.parse(t.finishedAt) > NET_TTL) netTests.delete(k)
    const running = [...netTests.values()].find(t => t.clusterId === cluster.id && t.status === 'running')
    if (running) return res.status(409).json({ error: 'A network test is already running on this cluster.', id: running.id })
    // the saved settings, with what the person wants to try (proxy, CA, registry, file) on top
    const saved = scannerSettings(cluster) || {}
    const b = req.body || {}
    const pick = (k) => b[k] !== undefined ? b[k] : saved[k]
    let s
    try {
        const net = validateDb({ dbSource: 'kubeez-mirror', httpsProxy: pick('httpsProxy'), noProxy: pick('noProxy'), caBundle: pick('caBundle') })
        const reg = String(pick('dbRegistry') || '').trim()
        if (reg) validateDb({ dbSource: 'custom', dbRegistry: reg })
        const url = String(pick('dbUrl') || '').trim()
        s = { ...net, dbRegistry: reg, dbUrl: url ? validateDb({ dbSource: 'kubeez-file', dbUrl: url }).dbUrl : '', relayUrl: relayUrl(cluster.id) }
    } catch (e) { return fail(res, e) }
    const id = randomBytes(6).toString('hex')
    const t = { id, clusterId: cluster.id, status: 'running', startedAt: new Date().toISOString(), by: req.user.username, tried: { proxy: !!s.httpsProxy, ca: !!s.caBundle, registry: s.dbRegistry || null, file: !!s.dbUrl } }
    netTests.set(id, t)
    auditLog.record({ orgId: req.user.orgId, actor: req.user, ip: req.ip, action: 'security.network_test', target: { clusterId: cluster.id, clusterName: cluster.clusterName }, detail: 'Trivy database reachability test' })
    ;(async () => {
        try {
            const r = await runOnCluster(cluster, testScript(s), { timeoutMs: 9 * 60e3 })
            const p = parseTest(r?.stdout)
            if (!p.results.length) throw new Error(p.error || Object.entries(p.states).map(([n, st]) => `${n} network test pod: ${st || 'did not run'}`).join('; ') || String(r?.stderr || '').trim().slice(-300) || 'The test pods did not run')
            const current = { ...saved, httpsProxy: s.httpsProxy, noProxy: s.noProxy, caBundle: s.caBundle, dbRegistry: s.dbRegistry, dbUrl: s.dbUrl }
            Object.assign(t, { status: 'done', results: p.results, recommendation: recommend(p.results, current) })
        } catch (e) {
            Object.assign(t, { status: 'failed', error: e.message })
        } finally { t.finishedAt = new Date().toISOString() }
    })()
    res.status(202).json({ id })
})
router.get('/:id/security/network-test/:testId', requirePermission('security:view'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    const t = netTests.get(req.params.testId)
    if (!t || t.clusterId !== cluster.id) return res.status(404).json({ error: 'Test not found (it may have finished more than an hour ago, or the server restarted).' })
    // the recommended settings carry the CA / proxy the person typed: only for who may apply them
    const may = canOn(req.user, 'addon:install', cluster)
    res.json({ ...t, recommendation: t.recommendation ? { ...t.recommendation, settings: may ? t.recommendation.settings : null } : null })
})

// ── Scan now: delete the reports (one namespace, or all) so the operator scans again ──
const rescans = new Map()   // clusterId → { at, by, namespace, result }
const RESCAN_GAP = 2 * 60e3
router.post('/:id/security/rescan', requirePermission('addon:install'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    const namespace = String(req.body?.namespace || '').trim()
    // a member limited to some namespaces rescans one of them, never everything
    const match = matcherFor(req.user, cluster)
    if (match && (!namespace || !match(namespace))) return res.status(403).json({ error: 'Choose one of your namespaces to scan again.' })
    const last = rescans.get(cluster.id)
    if (last && Date.now() - Date.parse(last.at) < RESCAN_GAP) return res.status(429).json({ error: `A scan was started ${Math.round((Date.now() - Date.parse(last.at)) / 1000)} seconds ago by ${last.by} — wait a moment; the scans are still being created.`, last })
    let script
    try { script = rescanScript({ namespace }) } catch (e) { return fail(res, e) }
    try {
        const r = parseRescan((await runOnCluster(cluster, script, { timeoutMs: 120e3 }))?.stdout)
        if (r.error) return res.status(409).json({ error: r.error })
        const reports = Object.values(r.deleted).reduce((a, b) => a + b, 0)
        const entry = { at: new Date().toISOString(), by: req.user.username, namespace: namespace || null, result: { ...r, reports } }
        rescans.set(cluster.id, entry)
        forgetSecurity(cluster.id)
        auditLog.record({ orgId: req.user.orgId, actor: req.user, ip: req.ip, action: 'security.rescan', target: { clusterId: cluster.id, clusterName: cluster.clusterName }, detail: `${namespace ? `namespace ${namespace}` : 'whole cluster'}: ${reports} reports, ${r.jobs} scan jobs` })
        res.json(entry)
    } catch (e) { fail(res, e) }
})

// ── Live scan progress: what is scanned now, waiting, failed, done (short read, cached 4 s) ──
const progressCache = new Map()   // clusterId → { at, out }
router.get('/:id/security/progress', requirePermission('security:view'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    try {
        let hit = progressCache.get(cluster.id)
        if (!hit || Date.now() - hit.at > 4000) {
            hit = { at: Date.now(), out: (await withTimeout(runOnCluster(cluster, PROGRESS_SCRIPT, { timeoutMs: 60e3 }), 70e3, 'The cluster did not answer in time'))?.stdout }
            progressCache.set(cluster.id, hit)
        }
        res.json({ ...parseProgress(hit.out, { match: matcherFor(req.user, cluster) }), lastRescan: rescans.get(cluster.id) || null })
    } catch (e) { fail(res, e) }
})

// ── Trend: one point a day (recorded by the hourly watch and by every whole-cluster read) ──
router.get('/:id/security/trend', requirePermission('security:view'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    if (matcherFor(req.user, cluster)) return res.status(403).json({ error: 'The trend covers the whole cluster — it is not shown to members limited to some namespaces.' })
    res.json(trendOf(cluster.id, Math.min(400, Math.max(7, Number(req.query.days) || 90))))
})

// ── Compliance: the Trivy Operator's ClusterComplianceReports (Pro) ──
const complianceCache = new Map()
router.get('/:id/security/compliance', requireFeature('securityCompliance'), requirePermission('security:view'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    try {
        let hit = complianceCache.get(cluster.id)
        if (!hit || req.query.fresh === '1' || req.query.format || Date.now() - hit.at > 5 * 60e3) {
            hit = { at: Date.now(), value: parseCompliance((await withTimeout(runOnCluster(cluster, COMPLIANCE_SCRIPT, { timeoutMs: 60e3 }), 70e3, 'The cluster did not answer in time'))?.stdout) }
            complianceCache.set(cluster.id, hit)
        }
        res.setHeader('Cache-Control', 'no-store')
        if (req.query.format === 'pdf') {
            const rows = hit.value.reports.flatMap(r => r.controls.map(c => [r.title, c.id, c.name, c.severity, c.failed ? `FAIL (${c.failed})` : 'PASS']))
            const pdf = await tablePdf({
                title: `Kubernetes compliance — ${cluster.clusterName || cluster.id}`,
                subtitle: [hit.value.reports.map(r => `${r.title}: ${r.score ?? '—'}% (${r.pass} pass, ${r.fail} fail)`).join(' · ') || 'No compliance reports yet.', `Trivy Operator ClusterComplianceReports · read ${new Date(hit.at).toISOString().slice(0, 16).replace('T', ' ')} UTC by ${req.user.username}`],
                cols: [['Framework', 210], ['Control', 50], ['Name', 330], ['Severity', 70], ['Result', 80]], rows, sev: 3, footer: `KubeEZ · compliance · ${cluster.clusterName || cluster.id}`
            })
            res.setHeader('Content-Type', 'application/pdf')
            res.setHeader('Content-Disposition', `attachment; filename="${fileName(cluster, 'compliance', 'pdf')}"`)
            return res.send(pdf)
        }
        if (req.query.format === 'csv') {
            const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
            const rows = [['Framework', 'Control', 'Name', 'Severity', 'Failed checks', 'Status'].map(q).join(',')]
            for (const r of hit.value.reports) for (const c of r.controls) rows.push([r.title, c.id, c.name, c.severity, c.failed, c.failed ? 'FAIL' : 'PASS'].map(q).join(','))
            res.setHeader('Content-Type', 'text/csv; charset=utf-8')
            res.setHeader('Content-Disposition', `attachment; filename="${fileName(cluster, 'compliance', 'csv')}"`)
            return res.send('﻿' + rows.join('\r\n'))
        }
        res.json({ ...hit.value, at: new Date(hit.at).toISOString() })
    } catch (e) { fail(res, e) }
})

// ── Vulnerable image policy (Kyverno) and the weekly report: settings per cluster ──
const policyView = (cluster) => { const s = securitySettings.get(cluster.id); return { policy: s.policy, weekly: s.weekly, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } }
router.get('/:id/security/automation', requirePermission('security:view'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (cluster) res.json(policyView(cluster))
})
router.put('/:id/security/policy', requireFeature('cvePolicy'), requirePermission('addon:install'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    if (matcherFor(req.user, cluster)) return res.status(403).json({ error: 'The image policy covers the whole cluster — ask an admin.' })
    try {
        const p = validatePolicy(req.body)
        securitySettings.set(cluster.id, 'policy', { ...p, by: req.user.username, updatedAt: new Date().toISOString() })
        const summary = summarizeSecurity(await withTimeout(readSecurity(cluster), 160e3, 'The cluster did not answer in time'))
        const applied = await syncPolicy(cluster, summary, runOnCluster, { force: true })
        auditLog.record({ orgId: req.user.orgId, actor: req.user, ip: req.ip, action: 'security.policy', target: { clusterId: cluster.id, clusterName: cluster.clusterName }, detail: `${p.mode} · ${p.severity}${p.fixableOnly ? ' with a fix' : ''} · ${applied.images} images${applied.ok ? '' : ` — failed: ${applied.message}`}` })
        res.status(applied.ok ? 200 : 502).json({ ...policyView(cluster), error: applied.ok ? undefined : applied.message })
    } catch (e) { fail(res, e) }
})
router.put('/:id/security/weekly', requireFeature('securityWeekly'), requirePermission('addon:install'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    try {
        const w = validateWeekly(req.body)
        securitySettings.set(cluster.id, 'weekly', { ...w, by: req.user.username })
        auditLog.record({ orgId: req.user.orgId, actor: req.user, ip: req.ip, action: 'security.weekly', target: { clusterId: cluster.id, clusterName: cluster.clusterName }, detail: w.on ? `day ${w.day} at ${w.hour}:00` : 'off' })
        res.json(policyView(cluster))
    } catch (e) { fail(res, e) }
})
router.post('/:id/security/weekly/send', requireFeature('securityWeekly'), requirePermission('addon:install'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    try {
        const summary = summarizeSecurity(await withTimeout(readSecurity(cluster), 160e3, 'The cluster did not answer in time'))
        recordTrend(cluster.id, summary)
        const r = await sendWeekly(cluster, summary, { run: runOnCluster, notify: (ev) => notifier.emit(cluster.orgId || req.user.orgId, ev) })
        res.json({ sent: true, ...r })
    } catch (e) { fail(res, e) }
})

// The PDF report (Pro)
// One list as a PDF table (Pro, like the report): the same rows as its CSV
router.get('/:id/security/export.pdf', requireFeature('securityReports'), requirePermission('security:view'), async (req, res) => {
    const kind = String(req.query.kind || 'vulnerabilities')
    if (!LIST_PDF_KINDS.includes(kind)) return res.status(400).json({ error: `kind: ${LIST_PDF_KINDS.join(', ')}` })
    try {
        const x = await fullSummary(req, res); if (!x) return
        const pdf = await securityListPdf(x.s, kind, { clusterName: x.cluster.clusterName || x.cluster.id, by: req.user.username, at: x.r.at, limited: !!x.match })
        auditLog.record({ orgId: req.user.orgId, actor: req.user, ip: req.ip, action: 'security.exported', target: { clusterId: x.cluster.id, clusterName: x.cluster.clusterName }, detail: `${kind} (PDF)` })
        res.setHeader('Content-Type', 'application/pdf')
        res.setHeader('Content-Disposition', `attachment; filename="${fileName(x.cluster, `security-${kind}`, 'pdf')}"`)
        res.send(pdf)
    } catch (e) { fail(res, e) }
})

// Every list in one Excel workbook (summary, fix first, vulnerabilities, images, misconfigurations, RBAC, secrets)
router.get('/:id/security/report.xlsx', requirePermission('security:view'), async (req, res) => {
    try {
        const x = await fullSummary(req, res); if (!x) return
        const book = securityXlsx(x.s, { clusterName: x.cluster.clusterName || x.cluster.id, by: req.user.username, limited: !!x.match, trend: x.match ? null : trendOf(x.cluster.id, 30) })
        auditLog.record({ orgId: req.user.orgId, actor: req.user, ip: req.ip, action: 'security.exported', target: { clusterId: x.cluster.id, clusterName: x.cluster.clusterName }, detail: 'workbook (Excel)' })
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        res.setHeader('Content-Disposition', `attachment; filename="${fileName(x.cluster, 'security', 'xlsx')}"`)
        res.send(book)
    } catch (e) { fail(res, e) }
})

router.get('/:id/security/report.pdf', requireFeature('securityReports'), requirePermission('security:view'), async (req, res) => {
    try {
        const x = await fullSummary(req, res); if (!x) return
        const pdf = await securityPdf({ ...x.s, cves: x.s.cves.slice(0, 300) }, { clusterName: x.cluster.clusterName || x.cluster.id, by: req.user.username, at: new Date().toISOString(), limited: !!x.match, settings: scannerSettings(x.cluster), trend: x.match ? null : trendOf(x.cluster.id, 30) })
        auditLog.record({ orgId: req.user.orgId, actor: req.user, ip: req.ip, action: 'security.exported', target: { clusterId: x.cluster.id, clusterName: x.cluster.clusterName }, detail: 'report (PDF)' })
        res.setHeader('Content-Type', 'application/pdf')
        res.setHeader('Content-Disposition', `attachment; filename="${fileName(x.cluster, 'security-report', 'pdf')}"`)
        res.send(pdf)
    } catch (e) { fail(res, e) }
})

// Each badge only for a section the member may open; null = not read yet
const BADGE_GATES = { security: ['security:view', 'security'], certificates: ['security:view', 'certManager'] }
router.get('/:id/badges', requirePermission('cluster:view'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    const orgId = req.user?.orgId || null
    const allowed = (kind) => { const [perm, key] = BADGE_GATES[kind]; return canOn(req.user, perm, cluster) && features.isOn(orgId, key) && features.planOk(orgId, key, req.user?.role) }
    res.json(clusterBadges(cluster, { allowed, match: matcherFor(req.user, cluster), seen: (kind) => badgeSeen.get(req.user.id, cluster.id, kind) }))
})
router.post('/:id/badges/seen', requirePermission('cluster:view'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    const kind = String(req.body?.kind || '')
    if (!BADGE_GATES[kind]) return res.status(400).json({ error: 'kind: security or certificates' })
    const orgId = req.user?.orgId || null
    const [perm, key] = BADGE_GATES[kind]
    if (!canOn(req.user, perm, cluster) || !features.isOn(orgId, key)) return res.status(403).json({ error: 'You may not open that section' })
    // only what this person can see there (their namespaces); nothing read yet → nothing to mark
    const keys = currentProblemKeys(cluster, kind, matcherFor(req.user, cluster))
    if (keys) badgeSeen.mark(req.user.id, cluster.id, kind, keys)
    res.json({ success: true, seen: keys ? keys.length : 0 })
})

// ── Cluster Pulse, Today's focus, Change timeline (the Overview) ──
const CLOSED_INCIDENTS = new Set(['resolved', 'cleared'])
const incidentsOf = (req, cluster, { open = true } = {}) => canOn(req.user, 'incident:view', cluster)
    ? incidentDetector.getIncidents().filter(i => i.clusterId === cluster.id && (!open || !CLOSED_INCIDENTS.has(i.status)) && (!i.namespace || !matcherFor(req.user, cluster) || matcherFor(req.user, cluster)(i.namespace)))
    : []
const pulseOf = async (cluster, match) => {
    const hit = await readPulse(cluster, (c, script) => withTimeout(runOnCluster(c, script, { timeoutMs: 60e3 }), 70e3, 'The cluster did not answer in time'))
    return { ...parsePulse(hit.out, { match }), at: new Date(hit.at).toISOString() }
}
router.get('/:id/pulse', requireFeature('clusterPulse'), requirePermission('cluster:view'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    try {
        const match = matcherFor(req.user, cluster)
        const p = await pulseOf(cluster, match)
        const security = canOn(req.user, 'security:view', cluster) ? lastSecurity(cluster.id)?.value : null
        const sum = security ? summarizeSecurity(security, { match, maxCves: Infinity, maxVulns: 0, maxChecks: 0 }) : null
        const critical = sum ? sum.cves.filter(c => c.severity === 'CRITICAL').length : 0
        const canon = (i) => String(i).replace(/^(index\.)?docker\.io\//, '').replace(/^library\//, '').replace(/@sha256:.*$/, '')
        // distinct critical CVE ids per image (the image's counts count a CVE once per package —
        // the slot would say "4 CVE" for one CVE found in four binaries)
        if (security) {
            const ids = new Map()
            for (const r of security.reports || []) {
                if (!r.image || (match && !match(r.namespace))) continue
                const set = ids.get(canon(r.image)) || new Set()
                for (const v of r.vulns || []) if (v.severity === 'CRITICAL') set.add(v.id)
                ids.set(canon(r.image), set)
            }
            withCves(p, new Map([...ids].filter(([, s]) => s.size).map(([i, s]) => [i, s.size])))
        }
        res.json({ ...p, weather: weatherOf(p, { incidents: incidentsOf(req, cluster).length, critical }), samples: samplesOf(cluster.id) })
    } catch (e) { fail(res, e) }
})
// distinct critical CVEs, how many have a fixed version, the images to update first
const criticalOf = (s) => { const c = s.cves.filter(x => x.severity === 'CRITICAL'); return { critical: c.length, fixable: c.filter(x => x.fixed.length).length, images: (s.fixFirst.length ? s.fixFirst : s.images).filter(i => i.counts?.critical).map(i => i.image) } }
router.get('/:id/focus', requireFeature('clusterPulse'), requirePermission('cluster:view'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    const match = matcherFor(req.user, cluster)
    const pulse = await pulseOf(cluster, match).catch(() => null)
    const sec = canOn(req.user, 'security:view', cluster) && features.isOn(req.user?.orgId || null, 'security') ? lastSecurity(cluster.id)?.value : null
    const certs = canOn(req.user, 'security:view', cluster) ? (limitCerts(lastCerts(cluster.id)?.value || { certificates: [], challenges: [], issuers: [] }, match).certificates || []) : []
    const items = focusItems({
        pulse, incidents: incidentsOf(req, cluster), certs,
        security: sec ? criticalOf(summarizeSecurity(sec, { match, maxVulns: 0, maxCves: Infinity, maxChecks: 0 })) : null,
        explorer: match ? null : lastClusterHealth(cluster.id)?.value
    })
    res.json({ items, at: new Date().toISOString(), sources: { pulse: !!pulse?.ok, security: !!sec, certificates: !!lastCerts(cluster.id), explorer: !!lastClusterHealth(cluster.id) } })
})
router.get('/:id/timeline', requireFeature('changeTimeline'), requirePermission('cluster:view'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    const hours = [24, 72, 168].includes(Number(req.query.hours)) ? Number(req.query.hours) : 72
    const since = Date.now() - hours * 3600e3
    const match = matcherFor(req.user, cluster)
    const pulse = await pulseOf(cluster, match).catch(() => null)
    // who changed what: only for those who may read the audit trail
    const audit = canOn(req.user, 'audit:view', cluster)
        ? auditLog.query({ orgId: req.user.role === 'superadmin' ? undefined : (req.user.orgId ?? null), clusterId: cluster.id, from: since, limit: 1000 }).filter(a => !/^GET /.test(a.action))
        : []
    const trend = match || !canOn(req.user, 'security:view', cluster) ? [] : trendOf(cluster.id, Math.ceil(hours / 24) + 1).points
    res.json({
        hours, at: new Date().toISOString(), audit: canOn(req.user, 'audit:view', cluster),
        items: timelineOf({ audit, incidents: incidentsOf(req, cluster, { open: false }), events: pulse?.events || [], trend, since })
    })
})

const DAYS = [7, 14, 30]
router.get('/:id/dora', requirePermission('metrics:view'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    const days = DAYS.includes(Number(req.query.days)) ? Number(req.query.days) : 7
    try {
        const rollouts = await withTimeout(readRollouts(cluster, { fresh: req.query.fresh === '1' }), 130e3, 'The cluster did not answer in time')
        const incidents = incidentDetector.getIncidents().filter(i => i.clusterId === cluster.id)
        const to = Date.now()
        const changes = leadTimes.forCluster(cluster.orgId, cluster.id)
        res.json({ ...computeDora({ rollouts, incidents, changes, from: to - days * 86400e3, to, match: matcherFor(req.user, cluster), platform: req.query.platform === '1' }), days, platform: req.query.platform === '1' })
    } catch (e) { fail(res, e) }
})

router.get('/:id/costs', requirePermission('metrics:view'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    try {
        const rates = deliveryStore.costRates(cluster.orgId, DEFAULT_RATES)
        res.json(await withTimeout(readCosts(cluster, rates, { match: matcherFor(req.user, cluster) }), 130e3, 'The cluster did not answer in time'))
    } catch (e) { fail(res, e) }
})

export default router
