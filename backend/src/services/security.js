// Security view: what the Trivy Operator found in a cluster — image
// vulnerabilities per workload (critical / high with the package and the fixed
// version), misconfigurations and RBAC risks (with Trivy's fix), secrets left
// in images (counts only), and whether the scanner itself is working — read
// from its reports, never re-scanned here.
//
// Only CRITICAL and HIGH vulnerabilities / checks are listed one by one (with
// counts for the rest), so a big cluster's reports stay small to read. Of the
// exposed-secret reports only the counts are read: their findings quote the secret.
import { crdSection, splitSections, listError, KUBECTL } from './kubeList.js'

const TAG = 'KZSEC'
const T = '{"\\t"}'
const N = '{"\\n"}'
// trivy-operator's labels on a report: trivy-operator.resource.kind …
const L = (k) => `{.metadata.labels.trivy-operator\\.${k.replace(/\./g, '\\.')}}`
// the page lists critical / high one by one (fast); a download every severity (FULL_SECURITY_SCRIPT)
export const PAGE_SEVERITIES = ['CRITICAL', 'HIGH']
export const ALL_SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN']
const each = (path, sev, fields, sevs = PAGE_SEVERITIES) => sevs.map(s => `{range ${path}[?(@.severity=="${s}")]}${sev}${T}${fields.join(T)}${N}{end}`).join('')

const vulnPath = (sevs) => `jsonpath='{range .items[*]}R${T}{.metadata.namespace}${T}{.metadata.name}${T}${L('resource.kind')}${T}${L('resource.name')}${T}${L('container.name')}${T}{.report.registry.server}${T}{.report.artifact.repository}${T}{.report.artifact.tag}${T}{.report.summary.criticalCount}${T}{.report.summary.highCount}${T}{.report.summary.mediumCount}${T}{.report.summary.lowCount}${T}{.report.updateTimestamp}${N}${each('.report.vulnerabilities', 'V', ['{.severity}', '{.vulnerabilityID}', '{.resource}', '{.installedVersion}', '{.fixedVersion}', '{.score}', '{.title}'], sevs)}{end}'`
// a check line K, then its fix on an F line (Trivy's remediation text)
const checksOf = (sevs) => sevs.map(s => `{range .report.checks[?(@.severity=="${s}")]}K${T}{.severity}${T}{.checkID}${T}{.success}${T}{.title}${N}F${T}{.remediation}${N}{end}`).join('')
// configuration (C) and RBAC (B) reports: namespace, kind, name, counts, then the failed checks
// (+ the report's own name: a resource name that is not a valid label value, such
// as "system:controller:…", is not in the labels)
const checkPath = (row, sevs = PAGE_SEVERITIES) => `jsonpath='{range .items[*]}${row}${T}{.metadata.namespace}${T}${L('resource.kind')}${T}${L('resource.name')}${T}{.report.summary.criticalCount}${T}{.report.summary.highCount}${T}{.report.summary.mediumCount}${T}{.report.summary.lowCount}${T}{.metadata.name}${N}${checksOf(sevs)}{end}'`
// exposed secrets: where and how many — never the findings (they quote the secret)
const SECRET_PATH = `jsonpath='{range .items[*]}S${T}{.metadata.namespace}${T}${L('resource.kind')}${T}${L('resource.name')}${T}${L('container.name')}${T}{.report.registry.server}${T}{.report.artifact.repository}${T}{.report.artifact.tag}${T}{.report.summary.criticalCount}${T}{.report.summary.highCount}${T}{.report.summary.mediumCount}${T}{.report.summary.lowCount}${N}{end}'`

// Pending pods (name, since, why not scheduled): a Trivy scan pod that cannot
// start means no results — "0 vulnerabilities" would then look safe but is not.
const PENDING_PATH = `jsonpath='{range .items[*]}{.metadata.namespace}${T}{.metadata.name}${T}{.metadata.creationTimestamp}${T}{range .status.conditions[?(@.type=="PodScheduled")]}{.message}{end}${N}{end}'`
// Deployments (namespace, name, ready, wanted, image) — filtered to trivy-operator
const OPERATOR_PATH = `jsonpath='{range .items[*]}{.metadata.namespace}${T}{.metadata.name}${T}{.status.readyReplicas}${T}{.spec.replicas}${T}{.spec.template.spec.containers[0].image}${N}{end}'`
// every scan pod of the operator (namespace, name, phase, started) — the scanner at work
const SCANS_PATH = `jsonpath='{range .items[*]}{.metadata.namespace}${T}{.metadata.name}${T}{.status.phase}${T}{.metadata.creationTimestamp}${N}{end}'`

const securityScript = (sevs, big = 1) => [
    crdSection(TAG, 'VULN', 'vulnerabilityreports.aquasecurity.github.io', `-o ${vulnPath(sevs)}`, 20_000_000 * big),
    crdSection(TAG, 'AUDIT', 'configauditreports.aquasecurity.github.io', `-o ${checkPath('C', sevs)}`, 8_000_000 * big),
    crdSection(TAG, 'RBAC', 'rbacassessmentreports.aquasecurity.github.io', `-o ${checkPath('B', sevs)}`, 4_000_000 * big),
    crdSection(TAG, 'CRBAC', 'clusterrbacassessmentreports.aquasecurity.github.io', `-o ${checkPath('B', sevs)}`, 4_000_000 * big),
    crdSection(TAG, 'SECRETS', 'exposedsecretreports.aquasecurity.github.io', `-o ${SECRET_PATH}`, 1_000_000),
    `echo '==${TAG}:SCANS=='; ${KUBECTL} get pods -A -o ${SCANS_PATH} --request-timeout=20s 2>/dev/null | grep -F 'scan-vulnerabilityreport-' | head -c 20000; echo`,
    `echo '==${TAG}:PENDING=='; ${KUBECTL} get pods -A --field-selector=status.phase=Pending -o ${PENDING_PATH} --request-timeout=20s 2>/dev/null | grep -F 'scan-vulnerabilityreport-' | head -c 20000; echo`,
    // Is the operator itself running? Its reports stay after it is gone. Only
    // when Deployments could be listed (no section = unknown, not "stopped").
    `if D=$(${KUBECTL} get deploy -A -o ${OPERATOR_PATH} --request-timeout=20s 2>/dev/null); then echo '==${TAG}:OPERATOR=='; printf '%s\\n' "$D" | grep -E 'trivy-operator|kubeez-trivy-db' | head -c 2000; echo; fi`,
    // KubeEZ's database server (on-premises): why it is not ready — the download / file loading
    `if printf '%s\\n' "$D" | grep -q 'kubeez-trivy-db'; then echo '==${TAG}:DBSRV=='; ${KUBECTL} -n trivy-system logs deploy/kubeez-trivy-db --all-containers --tail=3000 2>/dev/null | grep -iE 'failed|fatal|error|not a Trivy database|Loading|Database loaded|Listening' | tail -4 | cut -c1-600; echo; fi`,
    // scans that fail at once (the database cannot be downloaded) leave no pod behind:
    // only the operator's own log says so
    `ONS=$(printf '%s\\n' "$D" | awk -F'\\t' '$2 ~ /(^|-)trivy-operator$/ {print $1; exit}'); if [ -n "$ONS" ]; then echo '==${TAG}:DBERR=='; ${KUBECTL} -n "$ONS" logs deploy/$(printf '%s\\n' "$D" | awk -F'\\t' '$2 ~ /(^|-)trivy-operator$/ {print $2; exit}') --tail=20000 2>/dev/null | grep -oE '"ts":"[^"]+".*failed to download [a-z ]+DB.{0,600}' | tail -1 | head -c 4000; echo; fi`,
    // the images that run now: how many of them were scanned
    `echo '==${TAG}:RUNNING=='; ${KUBECTL} get pods -A --field-selector=status.phase=Running -o jsonpath='{range .items[*]}{range .spec.containers[*]}{.image}${N}{end}{end}' --request-timeout=20s 2>/dev/null | sort -u | wc -l`,
    `echo '==${TAG}:END=='`
].join('; ')
export const SECURITY_SCRIPT = securityScript(PAGE_SEVERITIES)
export const FULL_SECURITY_SCRIPT = securityScript(ALL_SEVERITIES, 4)
const STUCK_AFTER_MS = 10 * 60_000
const NO_RESULT_STUCK_MS = 2 * 60_000

const str = (v, n = 200) => v == null || v === '' ? null : String(v).replace(/[\t\r\n]+/g, ' ').trim().slice(0, n) || null
const num = (v) => Number.isFinite(Number(v)) && v !== '' ? Number(v) : 0
const at = (v) => { const t = Date.parse(v); return Number.isNaN(t) ? null : new Date(t).toISOString() }
const SEV_RANK = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, UNKNOWN: 4 }
const PAGE_RANK = 1   // critical / high: what the page and its numbers are built from

/**
 * The workload a report is about. trivy-operator scans a Deployment through
 * its ReplicaSet (web-7d9fc8b6c) — that is shown as the Deployment (web).
 */
export function workloadOf(kind, name) {
    if (kind === 'ReplicaSet') { const m = /^(.+)-[a-z0-9]{6,10}$/.exec(name || ''); if (m) return { kind: 'Deployment', name: m[1] } }
    if (kind === 'Job') { const m = /^(.+)-\d{8,}$/.exec(name || ''); if (m) return { kind: 'CronJob', name: m[1] } }
    return { kind: kind || 'Pod', name: name || '?' }
}

/** "index.docker.io" + "library/nginx" + "1.25" → "nginx:1.25" */
export function imageName(server, repo, tag) {
    if (!repo) return null
    const hub = !server || /^(index\.)?docker\.io$/.test(server)
    return `${hub ? String(repo).replace(/^library\//, '') : `${server}/${repo}`}${tag ? `:${tag}` : ''}`
}

/** The SECURITY_SCRIPT output → { reports, audits, tools } (one entry per report). */
export function parseSecurity(out, now = Date.now()) {
    const s = splitSections(out, TAG)
    const tools = {}
    const reports = [], audits = []
    if (s.VULN_ERR != null) tools.vulnerabilities = listError(s.VULN_ERR, 'vulnerabilityreports.aquasecurity.github.io')
    else if (s.VULN != null) {
        tools.vulnerabilities = { state: 'ok' }
        let cur = null
        for (const line of s.VULN.split('\n')) {
            const f = line.split('\t')
            if (f[0] === 'R' && f.length >= 14) {
                const w = workloadOf(f[3], f[4])
                cur = {
                    namespace: f[1], report: f[2], kind: w.kind, name: w.name, container: str(f[5], 100) || '?',
                    image: str(imageName(f[6], f[7], f[8]), 300),
                    counts: { critical: num(f[9]), high: num(f[10]), medium: num(f[11]), low: num(f[12]) },
                    updatedAt: at(f[13]), vulns: [], more: []
                }
                reports.push(cur)
            } else if (f[0] === 'V' && cur && f.length >= 8 && SEV_RANK[f[1]] != null) {
                (SEV_RANK[f[1]] <= PAGE_RANK ? cur.vulns : cur.more).push({ severity: f[1], id: str(f[2], 60), pkg: str(f[3], 120), installed: str(f[4], 80), fixed: str(f[5], 120), score: f[6] ? Number(f[6]) || null : null, title: str(f.slice(7).join(' '), 200) })
            }
        }
    }
    if (s.AUDIT_ERR != null) tools.configAudit = listError(s.AUDIT_ERR, 'configauditreports.aquasecurity.github.io')
    else if (s.AUDIT != null) {
        tools.configAudit = { state: 'ok' }
        audits.push(...parseChecks(s.AUDIT, 'C'))
    }
    // RBAC risks: Roles (namespaced) and ClusterRoles (cluster-wide, namespace '')
    const rbac = []
    if (s.RBAC_ERR != null) tools.rbac = listError(s.RBAC_ERR, 'rbacassessmentreports.aquasecurity.github.io')
    else if (s.RBAC != null) { tools.rbac = { state: 'ok' }; rbac.push(...parseChecks(s.RBAC, 'B', false)) }
    if (s.CRBAC != null) { tools.rbac ||= { state: 'ok' }; rbac.push(...parseChecks(s.CRBAC, 'B', false).map(r => ({ ...r, namespace: '' }))) }
    // secrets left in images: where and how many, never what
    const secrets = []
    if (s.SECRETS_ERR != null) tools.secrets = listError(s.SECRETS_ERR, 'exposedsecretreports.aquasecurity.github.io')
    else if (s.SECRETS != null) {
        tools.secrets = { state: 'ok' }
        for (const f of s.SECRETS.split('\n').map(l => l.split('\t'))) {
            if (f[0] !== 'S' || f.length < 12) continue
            const counts = { critical: num(f[8]), high: num(f[9]), medium: num(f[10]), low: num(f[11]) }
            if (!counts.critical && !counts.high && !counts.medium && !counts.low) continue
            const w = workloadOf(f[2], f[3])
            secrets.push({ namespace: f[1], kind: w.kind, name: w.name, container: str(f[4], 100) || '?', image: str(imageName(f[5], f[6], f[7]), 300), counts })
        }
    }
    tools.vulnerabilities ||= { state: 'missing' }
    tools.configAudit ||= { state: 'missing' }
    tools.rbac ||= { state: 'missing' }
    tools.secrets ||= { state: 'missing' }
    // scan pods of trivy-operator that cannot start. trivy-operator deletes a scan
    // job after its timeout (5 min) and makes a new one, so with no result at all
    // 2 minutes pending already counts; with older results, 10 minutes.
    const pending = String(s.PENDING || '').split('\n').map(l => l.split('\t')).filter(f => f.length >= 3 && /^scan-vulnerabilityreport-/.test(f[1]))
    const stuck = pending.filter(f => now - Date.parse(f[2]) > (reports.length ? STUCK_AFTER_MS : NO_RESULT_STUCK_MS))
    if (!stuck.length && !reports.length && audits.length && tools.vulnerabilities.state === 'ok') {
        // Trivy runs (its configuration checks are in) but not one image was scanned
        tools.vulnerabilities = { state: 'empty', message: 'Trivy runs (its configuration checks are in), but no image has been scanned — so 0 here does not mean safe. Its scan jobs are probably failing or cannot start: look at the scan-vulnerabilityreport jobs in trivy-system (CPU / memory on the nodes, or pulling the vulnerability database from ghcr.io / mirror.gcr.io).' }
    }
    if (stuck.length && tools.vulnerabilities.state === 'ok') {
        const mins = Math.round(Math.max(...stuck.map(f => now - Date.parse(f[2]))) / 60_000)
        const why = str(stuck.find(f => f[3])?.[3], 200)
        const what = `${stuck.length} Trivy scan pod${stuck.length === 1 ? '' : 's'} could not start for ${mins} min${why ? ` (${why})` : ''}`
        tools.vulnerabilities = reports.length
            ? { state: 'stale', message: `${what} — new images are not being scanned, so these results may be out of date. Free CPU / memory on the nodes or lower the scan job's requests.` }
            : { state: 'stuck', message: `${what} — so there are no vulnerability results yet: 0 here does not mean safe. Free CPU / memory on the nodes or lower the scan job's requests.` }
    }
    // The operator gone or not ready: its reports stay in the cluster, but nothing
    // is scanned any more — say so instead of "Trivy runs" / results that look current
    if (s.OPERATOR != null) {
        const deps = s.OPERATOR.split('\n').map(l => l.split('\t')).filter(f => f.length >= 2 && /(^|-)trivy-operator$/.test(f[1]))
        const running = deps.some(f => num(f[2]) > 0)
        const d = deps.find(f => num(f[2]) > 0) || deps[0]
        tools.operator = { running, found: deps.length > 0, ...(d ? { namespace: d[0], ready: num(d[2]), wanted: num(d[3]) || 1, version: str((d[4] || '').split(':').pop(), 40) } : {}) }
        const srv = s.OPERATOR.split('\n').map(l => l.split('\t')).find(f => f[1] === 'kubeez-trivy-db')
        if (srv) tools.dbServer = { ready: num(srv[2]), wanted: num(srv[3]) || 1 }
        if (!running && (reports.length || audits.length)) {
            const why = deps.length ? `its Deployment ${deps[0][0]}/${deps[0][1]} has ${num(deps[0][2])} of ${num(deps[0][3]) || 1} pods ready` : 'it is not installed any more'
            tools.vulnerabilities = { state: 'stopped', message: `The Trivy Operator is not running (${why}). What is shown is from its last scans and is no longer updated — new images and changed workloads are not checked${reports.length ? '' : ', and no image was scanned, so 0 vulnerabilities does not mean safe'}. Repair or reinstall Trivy Operator under Add-ons.` }
        } else if (!running && tools.vulnerabilities.state !== 'forbidden') {
            tools.vulnerabilities = { state: 'missing' }
        }
    }
    // every scan fails because the CVE database cannot be downloaded (prod: mirror.gcr.io, then
    // ghcr.io, "tls: internal error"). The newest such line of the operator's log (it retries
    // only every few hours or days, so any time window misses it), unless an image was scanned
    // after it. A line of its JSON log: \n, \t and \" escaped, the next field after '","'.
    const rawErr = String(s.DBERR || '')
    const errAt = at(/"ts":"([^"]+)"/.exec(rawErr)?.[1])
    const dbErr = str(rawErr.slice(Math.max(0, rawErr.indexOf('failed to download'))).split('","')[0].replace(/\\[nt]/g, ' ').replace(/\\"/g, '"').replace(/\s+/g, ' '), 500)
    const scannedSince = errAt && reports.some(r => (r.updatedAt || '') > errAt)
    if (dbErr && !scannedSince && tools.operator?.running !== false && ['ok', 'empty', 'stale'].includes(tools.vulnerabilities.state)) {
        const from = /from ([a-z0-9.-]+\.[a-z]{2,}[^\s:]*)/i.exec(dbErr)?.[1]?.split('/')[0] || 'its registry'
        const why = (/Get "[^"]+":\s*([^*]+?)\s*$/.exec(dbErr)?.[1] || /(dial tcp[^*]+|no such host|i\/o timeout|connection refused|x509:[^*]+|tls:[^*]+)/.exec(dbErr)?.[1] || '').trim().slice(0, 160)
        const ago = errAt ? Math.round((now - Date.parse(errAt)) / 60_000) : null
        const when = ago == null ? '' : ` Last tried ${ago < 90 ? `${ago} min` : ago < 48 * 60 ? `${Math.round(ago / 60)} h` : `${Math.round(ago / 1440)} days`} ago.`
        // "tls: internal error" / "connection reset": something on the network breaks HTTPS to that host
        const network = /tls:|connection reset|EOF|handshake/i.test(why)
            ? ` A firewall or proxy on the network interrupts HTTPS to ${from} (TLS inspection or host filtering) — check from a node: curl -sv https://${from}/v2/ -o /dev/null.`
            : ''
        tools.vulnerabilities = {
            state: 'failing',
            message: `Image scans are failing: the scan pods cannot download Trivy's vulnerability database from ${from}${why ? ` (${why})` : ''}.${when}${network} ${reports.length ? 'The results below are from older scans; new and changed images are not checked' : 'No image could be scanned, so 0 vulnerabilities does not mean safe'}. Let the nodes reach ${from} over HTTPS, or ${from === 'ghcr.io' ? 'use your own registry with a copy of the database' : 'choose another source'} in Trivy Operator settings → Vulnerability database from.`,
            error: dbErr, at: errAt
        }
    }
    // the KubeEZ database server is not ready: the scans have no database to ask
    if (tools.dbServer && !tools.dbServer.ready && tools.operator?.running && !['missing', 'forbidden'].includes(tools.vulnerabilities.state)) {
        const lines = String(s.DBSRV || '').split('\n').map(l => l.trim()).filter(Boolean)
        const failed = [...lines].reverse().find(l => /fail|fatal|error|not a Trivy/i.test(l))
        const why = failed ? str(failed.replace(/\t/g, ' ').replace(/^\S+Z\s+(FATAL|ERROR)\s+/i, ''), 300) : (lines.some(l => /Loading|Downloading/i.test(l)) ? 'it is still downloading the database' : 'it has not started yet')
        tools.vulnerabilities = {
            state: 'failing',
            message: `The KubeEZ database server is not ready: ${why}. ${reports.length ? 'The results below are from older scans; new and changed images are not checked' : 'No image could be scanned yet'}. Security → Test the network finds the settings that work on this network.`,
            error: why
        }
    }
    const running = parseInt(String(s.RUNNING || '').trim(), 10)
    if (Number.isFinite(running) && s.RUNNING != null) tools.runningImages = running
    // the scanner at work: scan pods by phase (a Failed one is a scan that broke)
    if (s.SCANS != null) {
        const pods = s.SCANS.split('\n').map(l => l.split('\t')).filter(f => f.length >= 3 && /^scan-vulnerabilityreport-/.test(f[1]))
        const by = (p) => pods.filter(f => f[2] === p).length
        tools.scans = { running: by('Running'), waiting: by('Pending'), failed: by('Failed'), stuck: stuck.length }
    }
    // scanning stopped half way: few of the running images scanned, nothing scanning, no new
    // result for a while — trivy-operator does not retry scans that failed (prod: 1 of 38
    // after its database source was fixed). A restart goes through every workload again.
    const scanned = new Set(reports.map(r => r.image).filter(Boolean)).size
    const newest = Math.max(0, ...reports.map(r => Date.parse(r.updatedAt) || 0))
    const idleMin = newest ? Math.round((now - newest) / 60_000) : null
    if (tools.vulnerabilities.state === 'ok' && tools.operator?.running && tools.runningImages && scanned < tools.runningImages / 2
        && tools.scans && !tools.scans.running && !tools.scans.waiting && idleMin != null && idleMin > 30) {
        tools.vulnerabilities = { state: 'stalled', message: `Scanning has stopped: Trivy has scanned ${scanned} of the ${tools.runningImages} images that run here, and no scan has run for ${idleMin} minutes — it does not retry scans that failed earlier (e.g. before a settings change). Restart it: Add-ons → Trivy Operator → Repair; it then goes through every workload again.` }
    }
    return { reports, audits, rbac, secrets, tools }
}

// Kubernetes' own roles (rbac-defaults): risky by design, and not yours to change
const BUILTIN_ROLE = /^(cluster-admin|admin|edit|view)$|^system:/

// configuration / RBAC reports: a row line (C or B), then K (failed check) + F (its fix) lines
function parseChecks(text, row, toWorkload = true) {
    const out = []
    let cur = null, last = null
    for (const line of String(text || '').split('\n')) {
        const f = line.split('\t')
        if (f[0] === row && f.length >= 8) {
            const w = toWorkload ? workloadOf(f[2], f[3]) : { kind: f[2] || 'Role', name: f[3] || null }
            cur = { namespace: f[1], kind: w.kind, name: w.name, counts: { critical: num(f[4]), high: num(f[5]), medium: num(f[6]), low: num(f[7]) }, checks: [] }
            if (!toWorkload) {
                // no name label: a name with ":" — Kubernetes' own system: roles
                if (!cur.name) { cur.name = str(f[8], 120) || '?'; cur.nameFromReport = true }
                cur.builtin = cur.nameFromReport || BUILTIN_ROLE.test(cur.name)
            }
            out.push(cur); last = null
        } else if (f[0] === 'K' && cur) {
            last = null
            if (f.length >= 5 && f[3] === 'false' && SEV_RANK[f[1]] != null) { last = { severity: f[1], id: str(f[2], 40), title: str(f.slice(4).join(' '), 200) }; cur.checks.push(last) }
        } else if (f[0] === 'F' && last) {
            const fix = str(f.slice(1).join(' '), 400)
            if (fix) last.fix = fix
        }
    }
    return out
}

const add = (a, b) => { for (const k of ['critical', 'high', 'medium', 'low']) a[k] += b[k] || 0; return a }
const zero = () => ({ critical: 0, high: 0, medium: 0, low: 0 })
const byRisk = (a, b) => b.counts.critical - a.counts.critical || b.counts.high - a.counts.high || b.counts.medium - a.counts.medium || `${a.namespace}/${a.name}`.localeCompare(`${b.namespace}/${b.name}`)
const vulnOrder = (a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity] || (b.score || 0) - (a.score || 0) || String(a.id).localeCompare(String(b.id))

/**
 * Per workload and per CVE, for the page. `match(ns)` limits it to the
 * namespaces a member may see (null = whole cluster).
 */
// newest report per workload container (old ReplicaSets keep theirs for a while)
function latestReports(reports, ok) {
    const latest = new Map()
    for (const r of reports.filter(r => ok(r.namespace))) {
        const k = `${r.namespace}|${r.kind}|${r.name}|${r.container}`
        const prev = latest.get(k)
        if (!prev || (r.updatedAt || '') > (prev.updatedAt || '')) latest.set(k, r)
    }
    return latest
}

/** image → distinct critical CVE ids, from the same reports the summary counts (the node bay's CVE chips) */
export function criticalByImage({ reports = [] } = {}, match = null) {
    const ids = new Map()
    for (const r of latestReports(reports, (ns) => !match || match(ns)).values()) {
        if (!r.image) continue
        const set = ids.get(r.image) || new Set()
        for (const v of r.vulns || []) if (v.severity === 'CRITICAL') set.add(v.id)
        ids.set(r.image, set)
    }
    return ids
}

export function summarizeSecurity({ reports, audits, rbac = [], secrets = [], tools }, { match = null, maxVulns = 40, maxCves = 100, maxChecks = 20, addonNamespaces = {} } = {}) {
    const ok = (ns) => !match || match(ns)
    const latest = latestReports(reports, ok)
    const workloads = new Map()
    const cves = new Map()
    const images = new Set()
    for (const r of latest.values()) {
        const k = `${r.namespace}|${r.kind}|${r.name}`
        const w = workloads.get(k) || { id: k, namespace: r.namespace, kind: r.kind, name: r.name, counts: zero(), fixable: 0, containers: [], vulns: [], more: [], misconfig: null, updatedAt: null }
        add(w.counts, r.counts)
        for (const v of r.more || []) w.more.push({ ...v, container: r.container })
        w.containers.push({ container: r.container, image: r.image, counts: r.counts, updatedAt: r.updatedAt })
        if (!w.updatedAt || (r.updatedAt || '') > w.updatedAt) w.updatedAt = r.updatedAt
        for (const v of r.vulns) {
            if (v.fixed) w.fixable++
            w.vulns.push({ ...v, container: r.container })
            const c = cves.get(v.id) || { id: v.id, severity: v.severity, score: v.score, title: v.title, packages: new Set(), fixed: new Set(), workloads: new Set(), images: new Set() }
            // the same CVE can be rated differently per package / distribution: the CVE counts at its worst
            if (SEV_RANK[v.severity] < SEV_RANK[c.severity]) c.severity = v.severity
            if ((v.score || 0) > (c.score || 0)) c.score = v.score
            c.packages.add(`${v.pkg} ${v.installed}`); if (v.fixed) c.fixed.add(v.fixed)
            c.workloads.add(k); if (r.image) c.images.add(r.image)
            cves.set(v.id, c)
        }
        if (r.image) images.add(r.image)
        workloads.set(k, w)
    }
    for (const a of audits.filter(a => ok(a.namespace))) {
        const k = `${a.namespace}|${a.kind}|${a.name}`
        const w = workloads.get(k) || { id: k, namespace: a.namespace, kind: a.kind, name: a.name, counts: zero(), fixable: 0, containers: [], vulns: [], misconfig: null, updatedAt: null }
        w.misconfig = { counts: a.counts, checks: a.checks.sort(vulnOrder).slice(0, maxChecks) }
        workloads.set(k, w)
    }
    // an object with no image and no failed check (a Service, a NetworkPolicy that
    // passed every check) has nothing to show — it only made the list long
    const findings = (c) => c && (c.critical || c.high || c.medium || c.low)
    const list = [...workloads.values()].filter(w => w.containers.length || findings(w.misconfig?.counts)).map(w => {
        const seen = new Set()
        const vulns = w.vulns.sort(vulnOrder).filter(v => { const key = `${v.id}|${v.pkg}`; if (seen.has(key)) return false; seen.add(key); return true })
        return { ...w, vulns: vulns.slice(0, maxVulns), vulnCount: vulns.length }
    }).sort(byRisk)
    const totals = list.reduce((t, w) => add(t, w.counts), zero())
    const misconfig = list.reduce((t, w) => add(t, w.misconfig?.counts || {}), zero())
    const cveList = [...cves.values()].map(c => ({
        id: c.id, severity: c.severity, score: c.score, title: c.title,
        packages: [...c.packages].slice(0, 5), fixed: [...c.fixed].slice(0, 3), workloads: c.workloads.size, images: [...c.images].slice(0, 5)
    })).sort((a, b) => vulnOrder(a, b) || b.workloads - a.workloads)
    const imageList = imagesOf(latest.values(), addonNamespaces)
    // RBAC: a member limited to namespaces sees their Roles, not cluster-wide ClusterRoles
    const rbacList = (rbac || []).filter(r => r.namespace ? ok(r.namespace) : !match).filter(r => findings(r.counts))
        .map(r => ({ ...r, checks: r.checks.sort(vulnOrder).slice(0, maxChecks) })).sort((a, b) => (a.builtin ? 1 : 0) - (b.builtin ? 1 : 0) || byRisk(a, b))
    const secretList = (secrets || []).filter(x => ok(x.namespace)).sort(byRisk)
    return {
        tools,
        totals: { ...totals, images: images.size, workloads: list.filter(w => w.containers.length).length, cves: cveList.length, fixableCves: cveList.filter(c => c.fixed.length).length },
        misconfig: { ...misconfig, workloads: list.filter(w => w.misconfig && (w.misconfig.counts.critical || w.misconfig.counts.high)).length },
        // the risky roles count is yours: Kubernetes' built-in roles are listed apart
        rbacTotals: { ...rbacList.filter(r => !r.builtin).reduce((t, r) => add(t, r.counts), zero()), roles: rbacList.filter(r => !r.builtin).length, builtin: rbacList.filter(r => r.builtin).length },
        workloads: list, cves: cveList.slice(0, maxCves), cveTotal: cveList.length,
        images: imageList,
        // what to do first: the image updates that remove the most critical / high CVEs
        fixFirst: imageList.filter(i => i.fixableCritical || i.fixableHigh).slice(0, 10),
        rbac: rbacList, secrets: secretList,
        newestReport: list.reduce((m, w) => (w.updatedAt || '') > (m || '') ? w.updatedAt : m, null)
    }
}

// Kubernetes' own components: their image changes with a Kubernetes upgrade, not by hand
const K8S_IMAGE = /^(registry\.k8s\.io|k8s\.gcr\.io)\/(kube-apiserver|kube-controller-manager|kube-scheduler|kube-proxy|etcd|coredns\/coredns|coredns|pause):/

/**
 * How an image gets its fix: a Kubernetes upgrade (control-plane images), an
 * add-on update (every workload in an add-on's namespace), or a new image tag.
 */
export function fixVia(image, workloads, addonNamespaces = {}) {
    if (K8S_IMAGE.test(image || '')) return { kind: 'kubernetes' }
    const nss = [...new Set(workloads.map(w => String(w).split('/')[0]))]
    const addons = [...new Set(nss.map(ns => addonNamespaces[ns]).filter(Boolean))]
    if (nss.length && addons.length === 1 && nss.every(ns => addonNamespaces[ns])) return { kind: 'addon', addon: addons[0] }
    return { kind: 'image' }
}

/**
 * Per image (one image can run in many workloads): its counts, where it runs,
 * and the package upgrades that fix its critical / high CVEs — updating the
 * image (or rebuilding it on a newer base) fixes every workload that runs it.
 */
function imagesOf(reports, addonNamespaces = {}) {
    const by = new Map()
    for (const r of reports) {
        if (!r.image) continue
        const i = by.get(r.image) || { image: r.image, counts: null, updatedAt: null, workloads: new Set(), cves: new Map() }
        // the image's counts are the same in every report of it: keep the newest
        if (!i.updatedAt || (r.updatedAt || '') >= i.updatedAt) { i.counts = r.counts; i.updatedAt = r.updatedAt }
        i.workloads.add(`${r.namespace}/${r.kind}/${r.name}`)
        for (const v of r.vulns) if (!i.cves.has(`${v.id}|${v.pkg}`)) i.cves.set(`${v.id}|${v.pkg}`, v)
        by.set(r.image, i)
    }
    return [...by.values()].map(i => {
        const vulns = [...i.cves.values()]
        const upgrades = new Map()   // package → { installed, fixed, critical, high, cves }
        for (const v of vulns.filter(v => v.fixed)) {
            const u = upgrades.get(v.pkg) || { pkg: v.pkg, installed: v.installed, fixed: v.fixed, critical: 0, high: 0, cves: [] }
            u[v.severity === 'CRITICAL' ? 'critical' : 'high']++
            if (u.cves.length < 5) u.cves.push(v.id)
            // the highest "fixed in" version fixes them all. "1.2.12, 1.3.1" = fixed on
            // each branch: the first (the nearest upgrade) counts
            const first = (x) => String(x).split(/,\s*/)[0]
            u.fixed = first(u.fixed)
            if (first(v.fixed).localeCompare(u.fixed, undefined, { numeric: true }) > 0) u.fixed = first(v.fixed)
            upgrades.set(v.pkg, u)
        }
        const fixes = [...upgrades.values()].sort((a, b) => b.critical - a.critical || b.high - a.high || a.pkg.localeCompare(b.pkg))
        return {
            image: i.image, counts: i.counts, updatedAt: i.updatedAt, fixVia: fixVia(i.image, [...i.workloads], addonNamespaces),
            workloads: [...i.workloads].slice(0, 20), workloadCount: i.workloads.size,
            fixableCritical: vulns.filter(v => v.fixed && v.severity === 'CRITICAL').length,
            fixableHigh: vulns.filter(v => v.fixed && v.severity === 'HIGH').length,
            unfixed: vulns.filter(v => !v.fixed).length,
            fixes: fixes.slice(0, 15), fixCount: fixes.length
        }
    }).sort((a, b) => b.fixableCritical - a.fixableCritical || b.counts.critical - a.counts.critical || b.fixableHigh - a.fixableHigh || b.counts.high - a.counts.high || a.image.localeCompare(b.image))
}

const cache = new Map()   // clusterId → { at, value }
const TTL = 2 * 60e3

/** The Trivy reports of a cluster (cached 2 minutes) → parseSecurity() + at */
export async function readSecurity(cluster, { connect, fresh = false, full = false } = {}) {
    const hit = cache.get(cluster.id)
    if (!fresh && !full && hit && Date.now() - hit.at < TTL) return { ...hit.value, cached: true }
    const ssh = await (connect || defaultConnect)(cluster)
    let r
    try { r = await ssh.execCommand(full ? FULL_SECURITY_SCRIPT : SECURITY_SCRIPT, { timeoutMs: 150e3 }) } finally { ssh.dispose?.() }
    const out = r?.stdout || ''
    if (!out.includes(`==${TAG}:END==`)) throw Object.assign(new Error(`Could not read the cluster${r?.stderr ? `: ${String(r.stderr).trim().slice(0, 200)}` : ''}`), { status: 502 })
    const value = { ...parseSecurity(out), at: new Date().toISOString() }
    // a full read (for a file) is not kept: the page lists critical / high only
    if (!full) cache.set(cluster.id, { at: Date.now(), value })
    return value
}

/** The last read of a cluster, however old (null when never read) — no cluster call */
export const lastSecurity = (clusterId) => cache.get(clusterId) || null

let testConnect = null
async function defaultConnect(cluster) {
    if (testConnect) return testConnect(cluster)
    const { connectCluster } = await import('./clusterAccess.js')
    return connectCluster(cluster)
}

// tests only: answer every cluster call with a fake connection
export const _test = { useConnect(fn) { testConnect = fn; cache.clear() } }

// ── Scan now ──
// The Trivy Operator scans a workload when it has no report (and again when the report is
// older than its TTL), and never retries a failed scan. So "scan now" = delete the reports
// (of one namespace, or all of them), the leftover scan jobs, and restart the operator so it
// looks at every workload again. The old results are gone until the new scans finish.
const NS_KINDS = ['vulnerabilityreports', 'exposedsecretreports', 'configauditreports', 'rbacassessmentreports', 'infraassessmentreports', 'sbomreports']
const CLUSTER_KINDS = ['clusterrbacassessmentreports', 'clustervulnerabilityreports', 'clusterconfigauditreports', 'clusterinfraassessmentreports', 'clustersbomreports']

/** The script that starts a new scan of one namespace (or, with no namespace, of everything) */
export function rescanScript({ namespace = '' } = {}) {
    if (namespace && !/^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/.test(namespace)) throw Object.assign(new Error('namespace: not a valid namespace name'), { status: 400 })
    const where = namespace ? `-n ${namespace}` : '-A'
    return `set -u
OP=$(kubectl get deploy -A -l app.kubernetes.io/name=trivy-operator -o jsonpath='{range .items[*]}{.metadata.namespace}/{.metadata.name}{"\\n"}{end}' 2>/dev/null | head -1)
if [ -z "$OP" ]; then echo "KZRS|error|The Trivy Operator is not installed on this cluster"; exit 0; fi
for K in ${NS_KINDS.join(' ')}${namespace ? '' : ' ' + CLUSTER_KINDS.join(' ')}; do
  N=$(kubectl get "$K" ${where} -o name 2>/dev/null | wc -l)
  [ "$N" -gt 0 ] && kubectl delete "$K" ${where} --all --wait=false >/dev/null 2>&1
  echo "KZRS|$K|$N"
done
J=$(kubectl -n "\${OP%%/*}" get jobs -l app.kubernetes.io/managed-by=trivy-operator -o name 2>/dev/null | wc -l)
[ "$J" -gt 0 ] && kubectl -n "\${OP%%/*}" delete jobs -l app.kubernetes.io/managed-by=trivy-operator --wait=false >/dev/null 2>&1
echo "KZRS|jobs|$J"
if kubectl -n "\${OP%%/*}" rollout restart "deploy/\${OP#*/}" >/dev/null 2>&1; then echo "KZRS|restarted|1"; else echo "KZRS|restarted|0"; fi
echo "KZRS|operator|$OP"
`
}

/** rescanScript()'s output → { deleted: { kind: n }, jobs, restarted, operator, error } */
export function parseRescan(out) {
    const r = { deleted: {}, jobs: 0, restarted: false, operator: null, error: null }
    for (const line of String(out || '').split('\n')) {
        const [tag, k, v = ''] = line.trim().split('|')
        if (tag !== 'KZRS') continue
        if (k === 'error') r.error = v
        else if (k === 'jobs') r.jobs = Number(v) || 0
        else if (k === 'restarted') r.restarted = v === '1'
        else if (k === 'operator') r.operator = v
        else r.deleted[k] = Number(v) || 0
    }
    return r
}

/** Forget the cached read, so the next one shows the new scans */
export const forgetSecurity = (clusterId) => cache.delete(clusterId)

/** Run a script on the cluster (the network test) → { stdout, stderr, code } */
export async function runOnCluster(cluster, script, { timeoutMs = 8 * 60e3 } = {}) {
    const ssh = await defaultConnect(cluster)
    try { return await ssh.execCommand(script, { timeoutMs }) } finally { ssh.dispose?.() }
}
