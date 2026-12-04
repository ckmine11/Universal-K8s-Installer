// Security, beyond the reports themselves:
//   live scan progress   — which workloads are scanned now, waiting, failed, done (a short cluster read)
//   trend                — one point per day per cluster (critical / high / fixable …), kept 400 days
//   compliance           — the Trivy Operator's own ClusterComplianceReports (NSA, Pod Security Standards, CIS)
//   image policy         — a Kyverno ValidatingPolicy, kept up to date by KubeEZ, that reports or blocks
//                          deploying an image Trivy found critical (or high) vulnerabilities in
//   weekly report        — a summary sent to the alert channels once a week
// The background loop (startSecurityWatch) records the trend, refreshes the policy and sends the reports.
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { DATA_DIR } from '../utils/paths.js'
import { writeFileAtomicSync } from '../utils/atomicWrite.js'

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return {} } }
const writeJson = (file, v) => { fs.mkdirSync(DATA_DIR, { recursive: true }); writeFileAtomicSync(file, JSON.stringify(v)) }
const b64 = (s) => Buffer.from(s).toString('base64')

// ── Live scan progress ────────────────────────────────────────────────────────
const range = (...f) => `{range .items[*]}${f.join('{"\\t"}')}{"\\n"}{end}`
const L = (k) => `{.metadata.labels.trivy-operator\\.resource\\.${k}}`
export const PROGRESS_SCRIPT = `set -u
OP=$(kubectl get deploy -A -l app.kubernetes.io/name=trivy-operator -o jsonpath='{.items[0].metadata.namespace}' 2>/dev/null)
echo "==P:OP==\${OP}"
echo '==P:PODS=='
kubectl get pods -A --field-selector=status.phase!=Succeeded,status.phase!=Failed --request-timeout=20s -o jsonpath='${range('{.metadata.namespace}', '{.metadata.ownerReferences[0].kind}', '{.metadata.ownerReferences[0].name}', '{.metadata.name}', '{.status.phase}')}' 2>/dev/null | head -c 400000
echo '==P:REPORTS=='
kubectl get vulnerabilityreports -A --request-timeout=20s -o jsonpath='${range('{.metadata.namespace}', L('kind'), L('name'), '{.report.updateTimestamp}', '{.report.summary.criticalCount}', '{.report.summary.highCount}', '{.report.artifact.repository}:{.report.artifact.tag}')}' 2>/dev/null | head -c 600000
echo '==P:JOBS=='
[ -n "$OP" ] && kubectl -n "$OP" get pods -l app.kubernetes.io/managed-by=trivy-operator --request-timeout=20s -o jsonpath='${range('{.metadata.name}', L('kind'), L('name'), L('namespace'), '{.status.phase}', '{.spec.nodeName}', '{.status.startTime}', '{.metadata.creationTimestamp}', '{.status.initContainerStatuses[*].state.waiting.reason}{.status.containerStatuses[*].state.waiting.reason}', '{.status.containerStatuses[*].state.terminated.reason}', '{.status.conditions[?(@.type=="PodScheduled")].message}')}' 2>/dev/null | head -c 200000
echo '==P:ERRS=='
[ -n "$OP" ] && kubectl -n "$OP" logs deploy/trivy-operator --since=3h --request-timeout=20s 2>/dev/null | grep -F '"Scan job container"' | tail -40 | cut -c1-2500
echo '==P:END=='
`

const sections = (out) => {
    const s = {}; let cur = null
    for (const line of String(out || '').split('\n')) {
        const m = /^==P:(\w+)==(.*)$/.exec(line)
        if (m) { cur = m[1]; s[cur] = m[2] ? [m[2]] : []; continue }
        if (cur && line.trim()) s[cur].push(line)
    }
    return s
}
const age = (t, now) => t ? Math.max(0, Math.round((now - Date.parse(t)) / 1000)) : null
const jobType = (name) => /^scan-vulnerabilityreport-/.test(name) ? 'Image vulnerabilities' : /^node-collector-/.test(name) ? 'Node configuration (CIS)' : /^scan-sbom/.test(name) ? 'SBOM' : /^scan-exposedsecret/.test(name) ? 'Secrets in images' : 'Scan'

/** PROGRESS_SCRIPT's output → what is scanned now, waiting, failed and done; match(ns) limits to some namespaces */
export function parseProgress(out, { now = Date.now(), match = null } = {}) {
    const s = sections(out)
    if (!('END' in s)) throw Object.assign(new Error('Could not read the scan progress from the cluster'), { status: 502 })
    const op = (s.OP || [])[0] || null
    const see = (ns) => !match || match(ns)
    // the workloads Trivy scans: what owns the running pods (Deployment pods → their ReplicaSet)
    const workloads = new Map()
    for (const l of s.PODS || []) {
        const [ns, okind, oname, pod, phase] = l.split('\t')
        if (!ns || !see(ns)) continue
        if (ns === op && /^(scan-|node-collector-)/.test(pod)) continue
        if (okind === 'Job') continue   // short-lived; scanned with its CronJob / when it runs long enough
        const kind = !okind || okind === 'Node' ? 'Pod' : okind
        const name = kind === 'Pod' ? pod : oname
        const k = `${ns}|${kind}|${name}`
        if (!workloads.has(k)) workloads.set(k, { key: k, namespace: ns, kind, name, phase })
    }
    const reports = new Map()
    for (const l of s.REPORTS || []) {
        const [ns, kind, name, updated, crit, high, image] = l.split('\t')
        if (!ns || !see(ns)) continue
        const k = `${ns}|${kind}|${name}`
        const r = reports.get(k) || { key: k, namespace: ns, kind, name, updatedAt: null, critical: 0, high: 0, images: [] }
        if (!r.updatedAt || updated > r.updatedAt) r.updatedAt = updated || r.updatedAt
        r.critical += Number(crit) || 0; r.high += Number(high) || 0
        if (image && image !== ':' && !r.images.includes(image)) r.images.push(image)
        reports.set(k, r)
    }
    const jobs = []
    for (const l of s.JOBS || []) {
        const [pod, kind, name, ns, phase, node, started, created, waiting, terminated, unsched] = l.split('\t')
        if (!pod || (ns && !see(ns))) continue
        const state = phase === 'Running' ? 'scanning' : phase === 'Pending' ? 'queued' : phase === 'Failed' ? 'failed' : phase === 'Succeeded' ? 'done' : 'queued'
        const reason = [waiting, terminated && terminated !== 'Completed' ? terminated : '', phase === 'Pending' && unsched ? unsched : ''].filter(Boolean).join(' · ')
        jobs.push({ pod, type: jobType(pod), workload: name ? { kind, name, namespace: ns } : null, state, node: node || null, seconds: age(started || created, now), reason: reason || null })
    }
    const busy = new Set(jobs.filter(j => j.workload && ['scanning', 'queued'].includes(j.state)).map(j => `${j.workload.namespace}|${j.workload.kind}|${j.workload.name}`))
    const scanned = [...workloads.keys()].filter(k => reports.has(k))
    const waiting = [...workloads.values()].filter(w => !reports.has(w.key) && !busy.has(w.key)).map(({ key, ...w }) => w)
    const recent = [...reports.values()].filter(r => r.updatedAt && now - Date.parse(r.updatedAt) < 3 * 3600e3)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 30).map(({ key, ...r }) => ({ ...r, seconds: age(r.updatedAt, now) }))
    // failed scan jobs are deleted by the operator at once — their errors stay in its log
    const errs = new Map()
    for (const l of s.ERRS || []) {
        const g = (k) => new RegExp(`"${k}":"((?:[^"\\\\]|\\\\.)*)"`).exec(l)?.[1] || ''
        const raw = g('status\\.message').replace(/\\t/g, ' ').replace(/\\n/g, ' ').replace(/\\"/g, '"')
        const message = raw.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z\s*/g, '').replace(/^\s*FATAL\s+(Fatal error\s+)?/, '').trim().slice(0, 400)
        const container = g('container')
        if (!message) continue
        const k = `${container}|${message}`
        const e = errs.get(k) || { container, message, count: 0, at: null, job: g('job') }
        e.count++; e.at = g('ts') || e.at
        errs.set(k, e)
    }
    const errors = [...errs.values()].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 20)
    const count = (st) => jobs.filter(j => j.state === st).length
    return {
        operator: op, total: workloads.size, scanned: scanned.length,
        percent: workloads.size ? Math.round(scanned.length / workloads.size * 100) : 100,
        active: count('scanning') + count('queued') > 0,
        counts: { scanning: count('scanning'), queued: count('queued'), failed: count('failed'), waiting: waiting.length },
        jobs: jobs.filter(j => j.state !== 'done').sort((a, b) => ['scanning', 'queued', 'failed'].indexOf(a.state) - ['scanning', 'queued', 'failed'].indexOf(b.state) || (b.seconds || 0) - (a.seconds || 0)).slice(0, 60),
        waiting: waiting.slice(0, 60), waitingCount: waiting.length,
        recent, errors,
        at: new Date(now).toISOString()
    }
}

// ── Trend: one point per day per cluster ──────────────────────────────────────
const TREND_FILE = path.join(DATA_DIR, 'security-trend.json')
const TREND_DAYS = 400

/** Remember today's totals of a whole-cluster summary (the last read of the day wins) */
export function recordTrend(clusterId, summary, now = new Date()) {
    if (!summary?.totals || !clusterId) return null
    const t = summary.totals
    const point = {
        d: now.toISOString().slice(0, 10), critical: t.critical, high: t.high, medium: t.medium, low: t.low,
        fixable: t.fixableCves, cves: t.cves, images: t.images,
        misconfig: summary.misconfig?.workloads || 0, rbac: summary.rbacTotals?.roles || 0, secrets: summary.secrets?.length || 0
    }
    const all = readJson(TREND_FILE)
    const list = (all[clusterId] || []).filter(p => p.d !== point.d)
    list.push(point)
    all[clusterId] = list.sort((a, b) => a.d.localeCompare(b.d)).slice(-TREND_DAYS)
    writeJson(TREND_FILE, all)
    return point
}

/** The last `days` days of a cluster, and the change against 7 and 30 days before */
export function trendOf(clusterId, days = 90) {
    const list = readJson(TREND_FILE)[clusterId] || []
    const from = new Date(Date.now() - days * 86400e3).toISOString().slice(0, 10)
    const points = list.filter(p => p.d >= from)
    const last = list[list.length - 1] || null
    const before = (n) => { const d = new Date(Date.parse(last.d) - n * 86400e3).toISOString().slice(0, 10); return [...list].reverse().find(p => p.d <= d) || null }
    const delta = (n) => { const b = last && before(n); return b ? { from: b.d, critical: last.critical - b.critical, high: last.high - b.high, fixable: last.fixable - b.fixable } : null }
    return { points, last, week: delta(7), month: delta(30), days }
}

// ── Compliance: the Trivy Operator's ClusterComplianceReports ─────────────────
export const COMPLIANCE_SCRIPT = `echo '==P:CR=='
kubectl get clustercompliancereports --request-timeout=20s -o jsonpath='{range .items[*]}R{"\\t"}{.metadata.name}{"\\t"}{.spec.compliance.title}{"\\t"}{.spec.compliance.version}{"\\t"}{.status.summary.passCount}{"\\t"}{.status.summary.failCount}{"\\t"}{.status.updateTimestamp}{"\\t"}{.spec.cron}{"\\n"}{range .status.summaryReport.controlCheck[*]}C{"\\t"}{.id}{"\\t"}{.name}{"\\t"}{.severity}{"\\t"}{.totalFail}{"\\n"}{end}{end}' 2>&1 | head -c 400000
echo '==P:END=='
`
const FRAMEWORK_NOTES = {
    nsa: 'NSA / CISA Kubernetes Hardening Guidance — workload settings, network policies, authentication and logging.',
    'pss-baseline': 'Pod Security Standards, baseline — stops known privilege escalations (privileged, host namespaces, hostPath …).',
    'pss-restricted': 'Pod Security Standards, restricted — current pod hardening best practice (non-root, no capabilities, seccomp).',
    cis: 'CIS Kubernetes Benchmark — control plane, etcd, kubelet and worker node settings (needs the node collector).'
}
const noteOf = (name) => Object.entries(FRAMEWORK_NOTES).find(([k]) => name.includes(k))?.[1] || ''

/** COMPLIANCE_SCRIPT's output → [{ name, title, version, pass, fail, score, updatedAt, controls }] */
export function parseCompliance(out) {
    const s = sections(out)
    if (!('END' in s)) throw Object.assign(new Error('Could not read the compliance reports from the cluster'), { status: 502 })
    const lines = s.CR || []
    if (lines.some(l => /doesn't have a resource type|the server could not find/.test(l))) return { installed: false, reports: [] }
    const reports = []
    for (const l of lines) {
        const f = l.split('\t')
        if (f[0] === 'R') {
            const pass = Number(f[4]) || 0, fail = Number(f[5]) || 0
            reports.push({ name: f[1], title: f[2] || f[1], version: f[3] || '', pass, fail, score: pass + fail ? Math.round(pass / (pass + fail) * 100) : null, updatedAt: f[6] || null, cron: f[7] || null, note: noteOf(f[1]), controls: [] })
        } else if (f[0] === 'C' && reports.length) {
            reports[reports.length - 1].controls.push({ id: f[1], name: f[2], severity: (f[3] || 'UNKNOWN').toUpperCase(), failed: Number(f[4]) || 0 })
        }
    }
    const sev = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN']
    for (const r of reports) r.controls.sort((a, b) => (b.failed > 0) - (a.failed > 0) || sev.indexOf(a.severity) - sev.indexOf(b.severity) || a.id.localeCompare(b.id, undefined, { numeric: true }))
    return { installed: true, reports }
}

// ── Settings per cluster: the image policy and the weekly report ──────────────
const SETTINGS_FILE = path.join(DATA_DIR, 'security-settings.json')
export const POLICY_NAME = 'kubeez-block-vulnerable-images'
export const DEFAULT_POLICY = { mode: 'off', severity: 'CRITICAL', fixableOnly: true, allow: [] }
export const DEFAULT_WEEKLY = { on: false, day: 1, hour: 9 }

export const securitySettings = {
    get(clusterId) {
        const s = readJson(SETTINGS_FILE)[clusterId] || {}
        return { policy: { ...DEFAULT_POLICY, ...(s.policy || {}) }, weekly: { ...DEFAULT_WEEKLY, ...(s.weekly || {}) } }
    },
    set(clusterId, part, value) {
        const all = readJson(SETTINGS_FILE)
        all[clusterId] = { ...(all[clusterId] || {}), [part]: { ...(all[clusterId]?.[part] || {}), ...value } }
        writeJson(SETTINGS_FILE, all)
        return this.get(clusterId)
    },
    all() { return readJson(SETTINGS_FILE) }
}

const IMAGE_RE = /^[a-z0-9][a-z0-9._\-/:@]{0,250}$/i
export function validatePolicy(b = {}) {
    const mode = String(b.mode ?? 'off')
    if (!['off', 'Audit', 'Enforce'].includes(mode)) throw Object.assign(new Error('mode: off, Audit or Enforce'), { status: 400 })
    const severity = String(b.severity ?? 'CRITICAL')
    if (!['CRITICAL', 'HIGH'].includes(severity)) throw Object.assign(new Error('severity: CRITICAL or HIGH'), { status: 400 })
    const allow = (Array.isArray(b.allow) ? b.allow : String(b.allow || '').split(/[\s,]+/)).map(x => String(x).trim()).filter(Boolean)
    const bad = allow.find(x => !IMAGE_RE.test(x))
    if (bad) throw Object.assign(new Error(`allow: "${bad.slice(0, 60)}" is not an image name`), { status: 400 })
    if (allow.length > 200) throw Object.assign(new Error('allow: at most 200 images'), { status: 400 })
    return { mode, severity, fixableOnly: b.fixableOnly !== false, allow }
}
export function validateWeekly(b = {}) {
    const day = Number(b.day ?? 1), hour = Number(b.hour ?? 9)
    if (!Number.isInteger(day) || day < 0 || day > 6) throw Object.assign(new Error('day: 0 (Sunday) … 6 (Saturday)'), { status: 400 })
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw Object.assign(new Error('hour: 0 … 23'), { status: 400 })
    return { on: !!b.on, day, hour }
}

// the ways the same image can be written in a pod spec (Trivy writes Docker Hub images short)
export function imageSpellings(image) {
    const out = new Set([image])
    const first = image.split('/')[0]
    const hub = !image.includes('/') || !/[.:]/.test(first) && first !== 'localhost'
    if (hub) {
        const full = image.includes('/') ? image : `library/${image}`
        for (const p of ['', 'docker.io/', 'index.docker.io/']) out.add(p + full)
        if (!image.includes('/')) for (const p of ['docker.io/', 'index.docker.io/']) out.add(p + image)
    }
    return [...out]
}

// Docker Hub images the short way (as Trivy writes them): docker.io/library/nginx:1 → nginx:1
export const canonicalImage = (image) => String(image).replace(/^(index\.)?docker\.io\//, '').replace(/^library\//, '')

/** The images the policy lists: with critical (or critical / high) findings, with a fix only if asked, minus the allowed ones */
export function policyImages(summary, policy) {
    const allow = new Set((policy.allow || []).map(canonicalImage))
    const hits = []
    for (const i of summary?.images || []) {
        if (!i.image || /@sha256:/.test(i.image) || allow.has(canonicalImage(i.image))) continue
        const crit = policy.fixableOnly ? i.fixableCritical : i.counts?.critical || 0
        const high = policy.severity === 'HIGH' ? (policy.fixableOnly ? i.fixableHigh : i.counts?.high || 0) : 0
        if (crit + high > 0) hits.push({ image: i.image, critical: crit, high, workloads: i.workloads || [] })
    }
    return hits.sort((a, b) => b.critical - a.critical || b.high - a.high || a.image.localeCompare(b.image)).slice(0, 300)
}

const SKIP_NS = ['kube-system', 'kube-public', 'kube-node-lease', 'kyverno', 'trivy-system']
/** The Kyverno ValidatingPolicy: a Deployment / StatefulSet / DaemonSet or a bare pod may not bring in a listed image.
 *  What already runs keeps running and restarting: pods made by a controller are not checked, and an update
 *  that keeps an image it already had passes — only a new listed image is reported / blocked. */
export function policyManifest(images, mode) {
    const list = JSON.stringify([...new Set(images.flatMap(i => imageSpellings(i.image)))]).replace(/"/g, "'")
    const tpl = 'object.spec.template.spec'
    const fresh = (c) => `(!(${c}.image in variables.bad) || (request.operation == 'UPDATE' && oldObject.spec.template.spec.containers.exists(o, o.image == ${c}.image)))`
    const expression = `object.kind == 'Pod' ? (has(object.metadata.ownerReferences) || (object.spec.containers.all(c, !(c.image in variables.bad)) && (!has(object.spec.initContainers) || object.spec.initContainers.all(c, !(c.image in variables.bad))))) : (${tpl}.containers.all(c, ${fresh('c')}) && (!has(${tpl}.initContainers) || ${tpl}.initContainers.all(c, ${fresh('c')})))`
    return {
        apiVersion: 'policies.kyverno.io/v1',
        kind: 'ValidatingPolicy',
        metadata: { name: POLICY_NAME, labels: { 'app.kubernetes.io/managed-by': 'kubeez' }, annotations: { 'kubeez.io/title': 'No images with known critical vulnerabilities', 'kubeez.io/images': String(images.length) } },
        spec: {
            validationActions: [mode === 'Enforce' ? 'Deny' : 'Audit'],
            // admission only: the rule is about what comes in (a background check of old objects has no "request")
            evaluation: { background: { enabled: false } },
            matchConstraints: {
                resourceRules: [
                    { apiGroups: [''],apiVersions: ['v1'], operations: ['CREATE'], resources: ['pods'] },
                    { apiGroups: ['apps'], apiVersions: ['v1'], operations: ['CREATE', 'UPDATE'], resources: ['deployments', 'statefulsets', 'daemonsets'] }
                ],
                namespaceSelector: { matchExpressions: [{ key: 'kubernetes.io/metadata.name', operator: 'NotIn', values: SKIP_NS }] }
            },
            variables: [{ name: 'bad', expression: list }],
            validations: [{ expression, message: 'This image has known critical vulnerabilities that have a fix (KubeEZ → cluster → Security → Images). Deploy a fixed version, or ask an admin to allow this image.' }]
        }
    }
}

/** The script that applies (or removes) the policy; prints KZPOL|ok|… or KZPOL|error|… */
export function policyScript(manifest) {
    const has = `kubectl get crd validatingpolicies.policies.kyverno.io >/dev/null 2>&1 || { echo "KZPOL|error|Kyverno is not installed (Add-ons → Kyverno policies)"; exit 0; }`
    if (!manifest) return `kubectl delete validatingpolicies.policies.kyverno.io ${POLICY_NAME} --ignore-not-found >/dev/null 2>&1; echo "KZPOL|ok|removed"`
    return `${has}
if OUT=$(echo ${b64(JSON.stringify(manifest))} | base64 -d | kubectl apply -f - 2>&1); then echo "KZPOL|ok|applied"; else echo "KZPOL|error|$(echo "$OUT" | tail -2 | tr '\\n|' '  ')"; fi
`
}
export function parsePolicyRun(out) {
    const m = /KZPOL\|(ok|error)\|(.*)/.exec(String(out || ''))
    return m ? { ok: m[1] === 'ok', message: m[2].trim() } : { ok: false, message: 'The cluster did not answer' }
}
export const policyHash = (images, mode) => crypto.createHash('sha256').update(JSON.stringify([mode, images.map(i => i.image)])).digest('hex').slice(0, 16)

// ── Weekly report ─────────────────────────────────────────────────────────────
/** Due now? On the chosen weekday from the chosen hour (server time), once a week */
export function weeklyDue(w, now = new Date()) {
    if (!w?.on) return false
    if (now.getDay() !== w.day || now.getHours() < w.hour) return false
    return !w.lastSent || now - Date.parse(w.lastSent) > 6 * 86400e3
}

const sign = (n) => n > 0 ? `+${n}` : String(n)
/** The weekly report as an alert: title + text */
export function weeklyReport(cluster, summary, { trend, compliance, policy } = {}) {
    const t = summary.totals || {}
    const lines = [
        `Critical ${t.critical} · High ${t.high} · Medium ${t.medium} · Low ${t.low} — ${t.fixableCves} of ${t.cves} CVEs have a fix`,
        trend?.week ? `Change in 7 days: critical ${sign(trend.week.critical)}, high ${sign(trend.week.high)}, fixable ${sign(trend.week.fixable)}` : 'Change in 7 days: not enough history yet',
        `Images scanned: ${t.images}${summary.tools?.runningImages != null ? ` of ${summary.tools.runningImages}` : ''} · Misconfigured workloads: ${summary.misconfig?.workloads || 0} · Risky roles: ${summary.rbacTotals?.roles || 0} · Images with secrets: ${summary.secrets?.length || 0}`
    ]
    const fix = (summary.fixFirst || []).slice(0, 5)
    if (fix.length) lines.push('', 'Fix first:', ...fix.map((f, n) => `${n + 1}. ${f.image} — ${f.fixableCritical} critical, ${f.fixableHigh} high with a fix${f.fixes?.[0] ? ` (e.g. ${f.fixes[0].pkg} → ${f.fixes[0].fixed})` : ''}`))
    if (compliance?.reports?.length) lines.push('', `Compliance: ${compliance.reports.map(r => `${r.title} ${r.score ?? '—'}%`).join(' · ')}`)
    if (policy && policy.mode !== 'off') lines.push(`Image policy: ${policy.mode === 'Enforce' ? 'blocking' : 'reporting'} ${policy.applied?.images ?? 0} vulnerable images`)
    const state = summary.tools?.vulnerabilities?.state
    if (state && state !== 'ok') lines.push('', `⚠ Scanner: ${summary.tools.vulnerabilities.message || state}`)
    lines.push('', 'Details and the PDF report: cluster → Security.')
    return { title: `Weekly security report — ${cluster.clusterName || cluster.id}: ${t.critical} critical, ${t.high} high`, text: lines.join('\n'), severity: t.critical ? 'warning' : 'info' }
}

/** Apply the policy of a cluster for this summary (or remove it when off) → the stored "applied" state */
export async function syncPolicy(cluster, summary, run, { force = false } = {}) {
    const { policy } = securitySettings.get(cluster.id)
    const images = policy.mode === 'off' ? [] : policyImages(summary, policy)
    const hash = policyHash(images, policy.mode)
    if (!force && policy.applied?.hash === hash && policy.applied?.ok) return policy.applied
    // an empty list still installs the policy, so the first vulnerable image is caught on the next refresh
    const r = parsePolicyRun((await run(cluster, policyScript(policy.mode === 'off' ? null : policyManifest(images, policy.mode)), { timeoutMs: 60e3 }))?.stdout)
    const applied = { at: new Date().toISOString(), ok: r.ok, message: r.message, mode: policy.mode, images: images.length, list: images.slice(0, 100), hash: r.ok ? hash : null }
    securitySettings.set(cluster.id, 'policy', { applied })
    return applied
}

/** Every hour: today's trend point, the policy's image list, the weekly report when due */
export async function startSecurityWatch() {
    const [{ clusterStore }, { features }, sec, { notifier }] = await Promise.all([import('./clusterStore.js'), import('./features.js'), import('./security.js'), import('./notifier.js')])
    const run = async () => {
        for (const c of await clusterStore.getClusters().catch(() => [])) {
            if (c.status === 'failed' && c.mode === 'install') continue
            if (!features.usable(c.orgId, 'security')) continue
            try {
                const summary = sec.summarizeSecurity(await sec.readSecurity(c))
                if (summary.tools?.vulnerabilities?.state === 'missing') continue
                recordTrend(c.id, summary)
                const st = securitySettings.get(c.id)
                if ((st.policy.mode !== 'off' || st.policy.applied?.mode && st.policy.applied.mode !== 'off') && features.usable(c.orgId, 'cvePolicy')) await syncPolicy(c, summary, sec.runOnCluster).catch(() => { })
                if (features.usable(c.orgId, 'securityWeekly') && weeklyDue(st.weekly)) {
                    await sendWeekly(c, summary, { run: sec.runOnCluster, notify: (ev) => notifier.emit(c.orgId, ev) })
                }
            } catch { /* an unreachable cluster is the incident detector's to report */ }
        }
    }
    setTimeout(run, 4 * 60e3).unref?.()
    setInterval(run, 60 * 60e3).unref?.()
}

/** Send the weekly report of a cluster now (the loop, or "Send now") */
export async function sendWeekly(cluster, summary, { run, notify }) {
    let compliance = null
    try { compliance = parseCompliance((await run(cluster, COMPLIANCE_SCRIPT, { timeoutMs: 60e3 }))?.stdout) } catch { }
    const st = securitySettings.get(cluster.id)
    const r = weeklyReport(cluster, summary, { trend: trendOf(cluster.id, 30), compliance, policy: st.policy })
    notify({ type: 'security_report', key: `secweekly|${cluster.id}|${new Date().toISOString().slice(0, 10)}`, clusterId: cluster.id, clusterName: cluster.clusterName, link: `/cluster/${cluster.id}?tab=security`, ...r })
    securitySettings.set(cluster.id, 'weekly', { lastSent: new Date().toISOString() })
    return r
}

export const _test = { reset() { for (const f of [TREND_FILE, SETTINGS_FILE]) try { fs.rmSync(f, { force: true }) } catch { } } }
