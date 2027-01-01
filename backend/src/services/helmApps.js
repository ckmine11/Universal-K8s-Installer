// Helm App Manager: the Helm releases of a cluster (your apps, not only
// KubeEZ's add-ons) — list, history, values, a preview of what an install /
// upgrade changes, and install, upgrade, rollback, uninstall as background jobs.
//
// Helm runs where KubeEZ's add-ons run it: on the first control-plane (its own
// Helm in /usr/local/lib/kubeez when the node's is too old), or in the sandbox
// for imported clusters. Charts come only from the workspace's repositories.
// Values that look like secrets are masked before they leave KubeEZ; a masked
// value sent back unchanged keeps the value the release has.
import { randomBytes, createHash } from 'crypto'
import YAML from 'yaml'

const MASK = '••••••'
export const RELEASE = /^[a-z0-9]([-a-z0-9]{0,51}[a-z0-9])?$/
export const NAMESPACE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/
export const CHART = /^[a-z0-9]([a-z0-9._-]{0,98}[a-z0-9])?$/i
export const VERSION = /^v?[0-9A-Za-z.+_-]{1,60}$/
const MAX_VALUES = 256 * 1024
const bad = (m, status = 400) => Object.assign(new Error(m), { status })
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`

// the Helm KubeEZ installs for add-ons wins over an old one on the node; Helm 4 renamed
// --atomic and lists releases in every status by default (no -a)
const PRELUDE = [
    'H=helm; [ -x /usr/local/lib/kubeez/helm ] && H=/usr/local/lib/kubeez/helm',
    // the full path: sudo keeps its own PATH (secure_path), often without /usr/local/bin
    `H=$(command -v "$H" 2>/dev/null) || { echo 'KZHELM|NO_HELM|Helm is not installed on the control-plane yet — install any add-on once (it installs Helm), then try again.' >&2; exit 3; }`,
    'RB=--atomic; ALL=-a; "$H" version --short 2>/dev/null | grep -q "^v4" && { RB=--rollback-on-failure; ALL=; }',
    'HELM() { sudo KUBECONFIG=/etc/kubernetes/admin.conf "$H" "$@"; }'
].join('\n')
const script = (body) => `${PRELUDE}\n${body}`

// ── values: masking secrets ──
const SECRET_KEY = /(pass(word|wd)?|secret|token|api[-_]?key|private[-_]?key|credential|auth|cert(ificate)?[-_]?key|access[-_]?key|dsn|connection[-_]?string)$/i
/** A copy of values with every secret-looking string replaced by the mask. */
export function maskValues(v, key = '') {
    if (Array.isArray(v)) return v.map(x => maskValues(x, key))
    if (v && typeof v === 'object') {
        // env lists: { name: DB_PASSWORD, value: … } — the name says that the value is a secret
        const named = [v.name, v.key].some(n => typeof n === 'string' && SECRET_KEY.test(n))
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, named && k === 'value' && typeof x === 'string' && x ? MASK : maskValues(x, k)]))
    }
    return typeof v === 'string' && v && SECRET_KEY.test(key) ? MASK : v
}
/** One value by its path (db.password) → the mask when its name says it is a secret. */
export const maskValue = (path, v) => { const k = String(path).split('.').at(-1); return maskValues({ [k]: v })[k] }
// which entry of a list an object is: its own name, not its position
const ID_KEYS = ['name', 'key', 'id', 'username', 'user', 'host']
function sameEntry(x, i, current, list) {
    if (!Array.isArray(current)) return undefined
    if (x && typeof x === 'object' && !Array.isArray(x)) {
        const k = ID_KEYS.find(k => typeof x[k] === 'string' && x[k] !== MASK)
        if (k && current.filter(c => c?.[k] === x[k]).length === 1) return current.find(c => c?.[k] === x[k])
        if (k && current.some(c => c && typeof c === 'object' && k in c)) return undefined   // a new or renamed entry
    }
    // without a name only the position tells them apart — not when entries were added or removed
    return list.length === current.length ? current[i] : undefined
}
/** Put the release's own value back wherever the mask came back unchanged. */
export function restoreMasked(next, current, at = '') {
    if (next === MASK) {
        if (current === undefined || current === null) throw bad(`${at || 'A value'} is masked but the release has no value there — type the real value.`)
        return current
    }
    if (Array.isArray(next)) return next.map((x, i) => restoreMasked(x, sameEntry(x, i, current, next), `${at}[${i}]`))
    if (next && typeof next === 'object') return Object.fromEntries(Object.entries(next).map(([k, x]) => [k, restoreMasked(x, current && typeof current === 'object' ? current[k] : undefined, at ? `${at}.${k}` : k)]))
    return next
}
/** The values a person typed (YAML or JSON text) → an object, or 400. */
export function parseValues(text) {
    const s = String(text ?? '')
    if (s.length > MAX_VALUES) throw bad('Values are too large (256 KB max)')
    if (!s.trim()) return {}
    let v
    try { v = YAML.parse(s, { maxAliasCount: 50 }) } catch (e) { throw bad(`The values are not valid YAML: ${String(e.message).split('\n')[0]}`) }
    if (v == null) return {}
    if (typeof v !== 'object' || Array.isArray(v)) throw bad('Values must be a YAML map (key: value)')
    return v
}

// ── reading ──
async function run(connect, cluster, body, opts = {}) {
    const ssh = await connect(cluster)
    try { return await ssh.execCommand(script(body), { timeoutMs: opts.timeoutMs || 90e3, ...(opts.stdin != null ? { stdin: opts.stdin } : {}) }) } finally { ssh.dispose?.() }
}
function helmError(r, what) {
    const text = `${r?.stderr || ''}\n${r?.stdout || ''}`
    const m = /KZHELM\|([A-Z_]+)\|(.*)/.exec(text)
    if (m) return Object.assign(new Error(m[2]), { status: 409, code: m[1] })
    const line = text.split('\n').map(l => l.trim()).filter(l => l && !/^(WARNING|walk\.go)/i.test(l)).slice(-3).join(' ')
    return Object.assign(new Error(`${what}: ${line.slice(0, 400) || `exit ${r?.code}`}`), { status: 502 })
}
const json = (r, what) => {
    if (r?.code) throw helmError(r, what)
    try { return JSON.parse(String(r?.stdout || '').trim() || 'null') } catch { throw bad(`${what}: Helm did not answer with JSON`, 502) }
}

/** "web-1.2.3-4" → [, "web", "1.2.3-4"] (a version may have dashes of its own) */
export const splitChart = (c) => /^(.+?)-(v?\d+\.\d+[\w.+-]*)$/.exec(c || '') || /^(.*)-(v?\d[\w.+-]*)$/.exec(c || '')

/** Every release of the cluster → [{ name, namespace, revision, status, chart, version, appVersion, updated }] */
export async function listReleases(cluster, { connect = defaultConnect } = {}) {
    const r = await run(connect, cluster, 'HELM list -A $ALL -o json --max 2000')
    return (json(r, 'Could not list the Helm releases') || []).map(x => {
        const m = splitChart(x.chart)
        return { name: x.name, namespace: x.namespace, revision: Number(x.revision) || 0, status: x.status, chart: m ? m[1] : x.chart, version: m ? m[2] : null, appVersion: x.app_version || null, updated: x.updated || null }
    }).sort((a, b) => a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name))
}

/** The namespaces the cluster has now (sorted) — for the pickers of Delivery settings. */
export async function listNamespaces(cluster, { connect = defaultConnect } = {}) {
    const ssh = await connect(cluster)
    let r
    try { r = await ssh.execCommand(`sudo KUBECONFIG=/etc/kubernetes/admin.conf timeout 60 kubectl get namespaces -o jsonpath='{.items[*].metadata.name}' --request-timeout=30s`, { timeoutMs: 75e3 }) } finally { ssh.dispose?.() }
    if (r?.code) {
        const line = `${r.stderr || ''}\n${r.stdout || ''}`.split('\n').map(l => l.trim()).filter(Boolean).slice(-2).join(' ')
        throw Object.assign(new Error(`Could not list the namespaces: ${line.slice(0, 300) || `exit ${r.code}`}`), { status: 502 })
    }
    return [...new Set(String(r?.stdout || '').split(/\s+/).filter(n => NAMESPACE.test(n)))].sort()
}

const ref = (namespace, name) => {
    if (!RELEASE.test(String(name))) throw bad('Not a valid release name')
    if (!NAMESPACE.test(String(namespace))) throw bad('Not a valid namespace')
    return `${q(name)} -n ${q(namespace)}`
}
/** History (newest first) and the values the release was installed with (masked). */
export async function releaseDetail(cluster, namespace, name, { connect = defaultConnect } = {}) {
    const r = await run(connect, cluster, `echo '==H=='; HELM history ${ref(namespace, name)} --max 30 -o json; echo; echo '==V=='; HELM get values ${ref(namespace, name)} -o json`)
    if (r?.code) throw helmError(r, `Could not read ${namespace}/${name}`)
    const [, h = '', v = ''] = String(r.stdout || '').split(/==H==|==V==/)
    let history, values
    // values that cannot be read are an error: shown as "none", an upgrade would clear them
    try { history = JSON.parse(h.trim() || '[]') || []; values = JSON.parse(v.trim() || 'null') || {} } catch { throw bad(`Could not read ${namespace}/${name}: Helm did not answer with JSON`, 502) }
    return {
        history: history.map(x => ({ revision: x.revision, updated: x.updated, status: x.status, chart: x.chart, appVersion: x.app_version || null, description: String(x.description || '').slice(0, 300) })).reverse(),
        values: maskValues(values)
    }
}
async function rawValues(cluster, namespace, name, connect) {
    const r = await run(connect, cluster, `HELM get values ${ref(namespace, name)} -o json`)
    // only "no such release" means no values. Any other failure stops here: taken as
    // "no values", the deploy that follows would reset every setting of the app
    if (r?.code) { if (/release: not found/i.test(`${r.stderr || ''}${r.stdout || ''}`)) return {}; throw helmError(r, `Could not read the values of ${namespace}/${name}`) }
    return json(r, `Could not read the values of ${namespace}/${name}`) || {}
}

// ── install / upgrade ──
/**
 * A request → the helm arguments (checked). repo = the workspace repository
 * with credentials; plan.values = what the person typed (masked parts restored later).
 */
export function cleanDeploy(body, repo) {
    const b = body || {}
    if (!RELEASE.test(String(b.release || ''))) throw bad('Release name: lowercase letters, digits and dashes, up to 53')
    if (!NAMESPACE.test(String(b.namespace || ''))) throw bad('Namespace is not a valid Kubernetes namespace')
    if (!repo) throw bad('Pick one of the workspace\'s chart repositories')
    if (!CHART.test(String(b.chart || ''))) throw bad('Chart name is not valid')
    if (b.version != null && b.version !== '' && !VERSION.test(String(b.version))) throw bad('Chart version is not valid')
    // how long Helm waits for the pods (minutes): 10 by default, 1–30
    const timeout = b.timeout == null || b.timeout === '' ? 10 : Number(b.timeout)
    if (!Number.isInteger(timeout) || timeout < 1 || timeout > 30) throw bad('Wait time: 1 to 30 minutes')
    return { release: b.release, namespace: b.namespace, chart: b.chart, version: b.version || null, repo, valuesText: b.values ?? null, timeout }
}
function chartArgs({ chart, version, repo }) {
    const oci = repo.url.startsWith('oci://')
    const a = [oci ? q(`${repo.url}/${chart}`) : q(chart)]
    if (!oci) a.push('--repo', q(repo.url))
    if (version) a.push('--version', q(version))
    // credentials of a private repository (on the command line of the control-plane, as Helm needs them)
    if (repo.username) a.push('--username', q(repo.username))
    if (repo.password) a.push('--password', q(repo.password))
    return a.join(' ')
}
const upgradeCmd = (d, extra) => `HELM upgrade --install ${q(d.release)} ${chartArgs(d)} -n ${q(d.namespace)} --create-namespace -f - ${extra}`

/** The final values: typed values with masked parts taken from the release. */
async function finalValues(cluster, d, connect) {
    const typed = d.valuesText == null ? null : parseValues(d.valuesText)
    const current = await rawValues(cluster, d.namespace, d.release, connect)
    if (!typed) return current   // no values sent: the release keeps its own
    return restoreMasked(typed, current)
}

// manifests → { "Kind/ns/name": canonical YAML } (Secret values hashed, never shown)
export function resources(manifest) {
    const out = {}
    for (const doc of YAML.parseAllDocuments(String(manifest || ''))) {
        let o
        try { o = doc.toJS() } catch { continue }
        if (!o || typeof o !== 'object' || !o.kind) continue
        if (o.kind === 'Secret') for (const k of ['data', 'stringData']) if (o[k]) o[k] = Object.fromEntries(Object.entries(o[k]).map(([n, v]) => [n, `(hidden, sha256 ${createHash('sha256').update(String(v)).digest('hex').slice(0, 8)})`]))
        out[`${o.kind}/${o.metadata?.namespace || ''}/${o.metadata?.name || ''}`] = YAML.stringify(o, { sortMapEntries: true })
    }
    return out
}
/** A small line diff (+ / - / two spaces), or null when too large to show. */
export function lineDiff(a, b, max = 600) {
    const x = String(a).split('\n'), y = String(b).split('\n')
    if (x.length > max || y.length > max) return null
    const L = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1))
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
    const out = []
    let i = 0, j = 0
    while (i < x.length && j < y.length) {
        if (x[i] === y[j]) { out.push(`  ${x[i]}`); i++; j++ } else if (L[i + 1][j] >= L[i][j + 1]) out.push(`- ${x[i++]}`); else out.push(`+ ${y[j++]}`)
    }
    while (i < x.length) out.push(`- ${x[i++]}`)
    while (j < y.length) out.push(`+ ${y[j++]}`)
    // only the changed lines with 3 lines around them
    const keep = new Set()
    out.forEach((l, k) => { if (l[0] !== ' ') for (let d = -3; d <= 3; d++) keep.add(k + d) })
    return out.filter((_, k) => keep.has(k))
}
/** What an install / upgrade would change → { changes: [{ resource, action, diff }], unchanged } */
export function diffManifests(before, after) {
    const a = resources(before), b = resources(after)
    const changes = []
    let unchanged = 0
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const [kind, ns, name] = k.split('/')
        const base = { kind, namespace: ns || null, name }
        if (!a[k]) changes.push({ ...base, action: 'add', diff: lineDiff('', b[k])?.filter(l => l !== '- ') || null })
        else if (!b[k]) changes.push({ ...base, action: 'remove', diff: null })
        else if (a[k] !== b[k]) changes.push({ ...base, action: 'change', diff: lineDiff(a[k], b[k]) })
        else unchanged++
    }
    const order = { remove: 0, change: 1, add: 2 }
    return { changes: changes.sort((p, r) => order[p.action] - order[r.action] || `${p.kind}${p.name}`.localeCompare(`${r.kind}${r.name}`)), unchanged }
}

/** A dry run on the cluster (the API server checks it) and the diff against what runs now. */
export async function previewDeploy(cluster, d, { connect = defaultConnect, gate = null, sign = null, keepManifest = false, cveHint = null } = {}) {
    const values = await finalValues(cluster, d, connect)
    const out = await previewWith(cluster, d, values, connect)
    if (gate?.policy) {
        const { imagesOf, checkImages } = await import('./cveGate.js')
        const security = await (gate.read || (async () => (await import('./security.js')).readSecurity(cluster)))().catch(() => null)
        out.cve = checkImages(imagesOf(out.manifest), security, gate.policy)
    }
    // a plan without the CVE gate: which images Pro would have stopped (never blocks)
    if (!gate?.policy && cveHint) {
        const { imagesOf, checkImages } = await import('./cveGate.js')
        const security = await (cveHint.read || (async () => (await import('./security.js')).readSecurity(cluster)))().catch(() => null)
        const r = checkImages(imagesOf(out.manifest), security, { mode: 'block', severity: 'CRITICAL' })
        if (r.failing.length) out.cveHint = { failing: r.failing, feature: 'cveGate' }
    }
    if (sign?.policy) out.signatures = await signCheck(out.manifest, sign)
    if (!keepManifest) delete out.manifest
    return out
}

/** Run a script on the cluster with Helm ready (the HELM function; the drift check uses it). */
export const helmScript = (cluster, body, { connect = defaultConnect, timeoutMs = 120e3 } = {}) => run(connect, cluster, body, { timeoutMs })
async function previewWith(cluster, d, values, connect) {
    const body = `echo '==CUR=='; HELM get manifest ${ref(d.namespace, d.release)} 2>/dev/null; echo '==NEW=='; ${upgradeCmd(d, '--dry-run=server -o json')}`
    const r = await run(connect, cluster, body, { stdin: JSON.stringify(values), timeoutMs: 120e3 })
    if (r?.code) throw helmError(r, 'The dry run failed')
    const [, cur = '', next = ''] = String(r.stdout || '').split(/==CUR==|==NEW==/)
    let release
    try { release = JSON.parse(next.trim()) } catch { throw bad('The dry run did not answer with a release', 502) }
    return {
        install: !cur.trim(), chart: release?.chart?.metadata ? `${release.chart.metadata.name}-${release.chart.metadata.version}` : d.chart,
        appVersion: release?.chart?.metadata?.appVersion || null, ...diffManifests(cur, release?.manifest || ''),
        notes: String(release?.info?.notes || '').slice(0, 2000) || null, manifest: release?.manifest || ''
    }
}

// ── jobs (installs and upgrades can take minutes — longer than a proxy waits) ──
const jobs = new Map()   // id → job
const JOB_TTL = 60 * 60e3
function sweep() { for (const [k, j] of jobs) if (j.status !== 'running' && Date.now() - Date.parse(j.finishedAt) > JOB_TTL) jobs.delete(k) }
export const jobView = (j) => j && ({ id: j.id, clusterId: j.clusterId, action: j.action, release: j.release, namespace: j.namespace, status: j.status, by: j.by, startedAt: j.startedAt, finishedAt: j.finishedAt || null, error: j.error || null, output: j.output || null, warnings: j.warnings || [], cve: j.cve || null, signatures: j.signatures || null, diagnosis: j.diagnosis || null })
export const findJob = (jobId) => jobs.get(jobId) || null
/** What runs on a cluster now (the page follows it again after a reload). */
export const runningJobs = (clusterId) => [...jobs.values()].filter(j => j.status === 'running' && j.clusterId === clusterId)
export const runningFor = (clusterId, namespace, release) => [...jobs.values()].find(j => j.status === 'running' && j.clusterId === clusterId && j.namespace === namespace && j.release === release) || null

function startJob(cluster, { action, release, namespace, by }, work) {
    sweep()
    if (runningFor(cluster.id, namespace, release)) throw bad(`A ${runningFor(cluster.id, namespace, release).action} of ${namespace}/${release} is already running`, 409)
    const j = { id: randomBytes(8).toString('hex'), orgId: cluster.orgId, clusterId: cluster.id, action, release, namespace, by, status: 'running', startedAt: new Date().toISOString() }
    jobs.set(j.id, j)
    j.promise = Promise.resolve().then(work).then(
        (r) => Object.assign(j, { status: 'done', finishedAt: new Date().toISOString(), output: String(r?.stdout || '').slice(-4000) }),
        (e) => Object.assign(j, { status: 'failed', finishedAt: new Date().toISOString(), error: e.message })
    )
    return j
}
const must = (r, what) => { if (r?.code) throw helmError(r, what); return r }

/**
 * Install / upgrade the way Helm's --atomic does — but when the pods do not get
 * ready, their state, last log lines and warning events are read FIRST, then the
 * previous revision is put back (a new install is removed). --atomic undid it
 * itself and left only "context deadline exceeded": the pods that knew why were gone.
 */
export function deployScript(d) {
    const R = q(d.release), N = q(d.namespace), only = q(`^${d.release}$`)
    const sel = q(`app.kubernetes.io/instance=${d.release}`)
    const T = '{"\\t"}', NL = '{"\\n"}'
    const podPath = `jsonpath='{range .items[*]}POD${T}{.metadata.name}${T}{.status.phase}${T}{range .status.containerStatuses[*]}{.name}={.ready}/{.state.waiting.reason}/{.state.terminated.reason}/{.lastState.terminated.reason};{end}${T}{range .status.conditions[?(@.type=="PodScheduled")]}{.message}{end}${T}{range .status.containerStatuses[*]}{.state.waiting.message} {end}${NL}{end}'`
    return [
        'K() { sudo KUBECONFIG=/etc/kubernetes/admin.conf kubectl "$@"; }',
        `EXISTED=$(HELM list -n ${N} --filter ${only} $ALL -q 2>/dev/null)`,
        `WAS=$(HELM list -n ${N} --filter ${only} --deployed -q 2>/dev/null)`,
        `if ${upgradeCmd(d, `--wait --timeout ${d.timeout || 10}m -o json`)}; then exit 0; fi`,
        "echo '==KZDIAG=='",
        `K -n ${N} get pods -l ${sel} -o ${podPath} 2>/dev/null | head -c 6000`,
        // up to two pods that are not ready: their last log lines (and the crashed container's)
        `for p in $(K -n ${N} get pods -l ${sel} -o jsonpath='{range .items[*]}{.metadata.name}{" "}{range .status.containerStatuses[*]}{.ready}{end}${NL}{end}' 2>/dev/null | grep -v 'true$' | awk '{print $1}' | head -2); do`,
        '  echo "LOG	$p"; K -n ' + N + ' logs "$p" --all-containers --tail 12 2>&1 | head -c 2500 | sed "s/^/L	/"',
        '  K -n ' + N + ' logs "$p" --all-containers --previous --tail 8 2>/dev/null | head -c 1500 | sed "s/^/L	(before the restart) /"',
        'done',
        `K -n ${N} get events --field-selector type=Warning --sort-by=.lastTimestamp -o jsonpath='{range .items[*]}EV${T}{.involvedObject.kind}/{.involvedObject.name}${T}{.reason}${T}{.message}${NL}{end}' 2>/dev/null | tail -8`,
        // undo like --atomic: back to the last working revision; a failed new install is removed
        `if [ -n "$WAS" ]; then HELM rollback ${R} -n ${N} --wait --timeout 5m >/dev/null 2>&1 && echo 'KZUNDO	rolled-back' || echo 'KZUNDO	failed'`,
        `elif [ -z "$EXISTED" ]; then HELM uninstall ${R} -n ${N} --wait --timeout 5m >/dev/null 2>&1 && echo 'KZUNDO	removed' || echo 'KZUNDO	failed'`,
        "else echo 'KZUNDO	kept'; fi",
        'exit 1'
    ].join('\n')
}

/** The ==KZDIAG== part of a failed deploy → { pods, logs, events, undo, reason } */
export function parseDiagnosis(stdout) {
    const text = String(stdout || '').split('==KZDIAG==')[1]
    if (text == null) return null
    const pods = [], logs = [], events = []
    let undo = null, cur = null
    for (const line of text.split('\n')) {
        const f = line.split('\t')
        if (f[0] === 'POD' && f.length >= 4) {
            const containers = String(f[3] || '').split(';').filter(Boolean).map(c => {
                const [name, rest = ''] = c.split('=')
                const [ready, waiting, terminated, last] = rest.split('/')
                return { name, ready: ready === 'true', waiting: waiting || null, terminated: terminated || null, lastTerminated: last || null }
            })
            pods.push({ name: f[1], phase: f[2], containers, scheduling: (f[4] || '').trim() || null, message: (f[5] || '').trim().slice(0, 300) || null })
        } else if (f[0] === 'LOG') { cur = { pod: f[1], lines: [] }; logs.push(cur) }
        else if (f[0] === 'L' && cur) { const l = f.slice(1).join(' ').trimEnd(); if (l) cur.lines.push(l.slice(0, 300)) }
        else if (f[0] === 'EV' && f.length >= 4) events.push({ object: f[1], reason: f[2], message: f.slice(3).join(' ').slice(0, 300) })
        else if (f[0] === 'KZUNDO') undo = f[1]
    }
    return { pods, logs, events, undo, reason: diagnosisReason({ pods, logs, events }) }
}

// one sentence: why the pods did not get ready
function diagnosisReason({ pods, logs, events }) {
    const lastLog = (pod) => (logs.find(l => l.pod === pod)?.lines || []).filter(l => !l.startsWith('(before')).slice(-1)[0] || (logs.find(l => l.pod === pod)?.lines || []).slice(-1)[0]
    for (const p of pods) {
        const c = p.containers.find(x => x.waiting && x.waiting !== 'ContainerCreating') || p.containers.find(x => !x.ready && (x.terminated || x.lastTerminated))
        if (c?.waiting === 'CrashLoopBackOff' || (c && !c.waiting)) {
            const why = c.lastTerminated || c.terminated
            const log = lastLog(p.name)
            return `${p.name} (${c.name}) keeps crashing${why ? ` (${why})` : ''}${log ? `: ${log}` : ''}`
        }
        if (c) return `${p.name} (${c.name}): ${c.waiting}${p.message ? ` — ${p.message}` : ''}`
        if (p.phase === 'Pending' && p.scheduling) return `${p.name} cannot be scheduled: ${p.scheduling}`
    }
    const notReady = pods.find(p => p.containers.some(x => !x.ready))
    if (notReady) {
        const log = lastLog(notReady.name)
        const ev = events.find(e => e.object.endsWith(`/${notReady.name}`))
        if (ev) return `${notReady.name} is not ready: ${ev.reason} — ${ev.message}`
        if (log) return `${notReady.name} is running but not ready; its log ends with: ${log}`
        return `${notReady.name} is running but not ready (its readiness check fails)`
    }
    if (events.length) return `${events[events.length - 1].object}: ${events[events.length - 1].reason} — ${events[events.length - 1].message}`
    return null
}
/** Helm's JSON answer of a deploy → "Revision 3 deployed (web-1.5.0, app 2.1)." + the chart's notes */
export function deploySummary(stdout) {
    let rel
    try { rel = JSON.parse(String(stdout || '').trim()) } catch { return String(stdout || '').slice(-1500) }
    const m = rel?.chart?.metadata || {}
    const notes = String(rel?.info?.notes || '').trim()
    return `Revision ${rel?.version ?? '?'} ${rel?.info?.status || 'deployed'}${m.name ? ` (${m.name}-${m.version}${m.appVersion ? `, app ${m.appVersion}` : ''})` : ''}.${notes ? `\n\n${notes.slice(0, 2000)}` : ''}`
}
const UNDO = {
    'rolled-back': 'The previous revision was put back.',
    removed: 'The new install was removed again.',
    kept: 'The release was already failed before this deploy, so it was left as it is.',
    failed: 'Putting the previous state back failed too — check the release (history, Roll back).'
}

// the images of a deploy come from a server-side dry run of exactly what will be applied
async function dryRunManifest(cluster, d, values, connect) {
    const r = await run(connect, cluster, upgradeCmd(d, '--dry-run=server -o json'), { stdin: JSON.stringify(values), timeoutMs: 120e3 })
    if (r?.code) throw helmError(r, 'The dry run failed')
    try { return JSON.parse(String(r.stdout || '').trim())?.manifest || '' } catch { return '' }
}
// the CVE gate: the images against the cluster's Trivy reports
async function cveCheck(cluster, manifest, gate) {
    const { imagesOf, checkImages } = await import('./cveGate.js')
    const security = await (gate.read || (async () => (await import('./security.js')).readSecurity(cluster)))().catch(() => null)
    return { ...checkImages(imagesOf(manifest), security, gate.policy), trivy: !!security && ['ok', 'stale', 'stalled', 'failing'].includes(security.tools?.vulnerabilities?.state) }
}
// the signature gate: every image signed with a workspace key (cosign)
async function signCheck(manifest, sign) {
    const { imagesOf } = await import('./cveGate.js')
    const { checkSignatures } = await import('./signGate.js')
    return (sign.check || checkSignatures)(imagesOf(manifest), sign.policy, { keys: sign.keys || [], credsFor: sign.credsFor, fetchImpl: sign.fetchImpl })
}

/**
 * Install or upgrade (waits for the pods; a failed upgrade is rolled back by Helm).
 * values: use exactly these (the deploy webhook) instead of the typed ones.
 * gate: { policy, override, read } — the environment's CVE policy; override = an admin's reason.
 * sign: { policy, override, keys, credsFor } — its image signature policy (services/signGate.js).
 */
export async function deploy(cluster, d, { by, connect = defaultConnect, values = null, gate = null, sign = null } = {}) {
    const final = values || await finalValues(cluster, d, connect)
    const j = startJob(cluster, { action: 'deploy', release: d.release, namespace: d.namespace, by }, async () => {
        const manifest = gate?.policy || sign?.policy ? await dryRunManifest(cluster, d, final, connect) : null
        if (gate?.policy) {
            const { gateText } = await import('./cveGate.js')
            const g = await cveCheck(cluster, manifest, gate)
            j.cve = g
            if (g.blocked && !gate.override) throw bad(`Blocked by the CVE policy of this environment: ${gateText(g)}. Fix the image, or an admin deploys it anyway with a reason.`, 409)
            if (g.failing.length) j.warnings = [`${g.blocked ? 'CVE policy overridden' : 'Vulnerable images'}: ${gateText(g)}`]
            if (g.unscanned.length) (j.warnings ||= []).push(`Not scanned by Trivy yet: ${g.unscanned.join(', ')}`)
        }
        if (sign?.policy) {
            const { signText } = await import('./signGate.js')
            const s = await signCheck(manifest, sign)
            j.signatures = s
            if (s.blocked && !sign.override) throw bad(`Blocked by the image signature policy of this environment: ${signText(s)}. Sign the images with cosign, or an admin deploys it anyway with a reason.`, 409)
            if (s.failing.length) (j.warnings ||= []).push(`${s.blocked ? 'Signature policy overridden' : 'Images without a trusted signature'}: ${signText(s)}`)
        }
        const minutes = d.timeout || 10
        const r = await run(connect, cluster, deployScript(d), { stdin: JSON.stringify(final), timeoutMs: (minutes + 7) * 60e3 })
        if (r?.code) {
            const diag = parseDiagnosis(r.stdout)
            if (!diag) throw helmError(r, `${d.release} was not deployed`)
            j.diagnosis = diag
            const helmLine = String(r.stderr || '').split('\n').map(l => l.trim()).filter(l => /^Error:/.test(l)).slice(-1)[0]?.replace(/^Error:\s*/, '') || `the pods did not get ready within ${minutes} minutes`
            throw Object.assign(new Error(`${d.release} was not deployed: ${helmLine.slice(0, 300)}${diag.reason ? ` — the pod says: ${diag.reason}` : ''}. ${UNDO[diag.undo] || ''}`.trim()), { status: 502 })
        }
        return { stdout: deploySummary(r.stdout) }
    })
    return j
}
export function rollback(cluster, namespace, release, revision, { by, connect = defaultConnect } = {}) {
    if (!Number.isInteger(revision) || revision < 1) throw bad('Pick a revision to roll back to')
    ref(namespace, release)
    return startJob(cluster, { action: `rollback to ${revision}`, release, namespace, by }, async () =>
        must(await run(connect, cluster, `HELM rollback ${q(release)} ${revision} -n ${q(namespace)} --wait --timeout 10m`, { timeoutMs: 12 * 60e3 }), `${release} was not rolled back`))
}
export function uninstall(cluster, namespace, release, { by, connect = defaultConnect } = {}) {
    const r = ref(namespace, release)
    return startJob(cluster, { action: 'uninstall', release, namespace, by }, async () =>
        must(await run(connect, cluster, `HELM uninstall ${r} --wait --timeout 5m`, { timeoutMs: 6 * 60e3 }), `${release} was not uninstalled`))
}

/** Values of two releases side by side (masked) → [{ key, a, b }] for the keys that differ. */
export function compareValues(a, b) {
    const flat = (v, p = '', out = {}) => {
        if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) { for (const [k, x] of Object.entries(v)) flat(x, p ? `${p}.${k}` : k, out) }
        else out[p] = v
        return out
    }
    const fa = flat(maskValues(a || {})), fb = flat(maskValues(b || {}))
    return [...new Set([...Object.keys(fa), ...Object.keys(fb)])].sort()
        .filter(k => JSON.stringify(fa[k]) !== JSON.stringify(fb[k]))
        .map(k => ({ key: k, a: k in fa ? fa[k] : null, b: k in fb ? fb[k] : null, only: !(k in fa) ? 'b' : !(k in fb) ? 'a' : null }))
}
export async function valuesOf(cluster, namespace, release, { connect = defaultConnect } = {}) { return rawValues(cluster, namespace, release, connect) }

let testConnect = null
async function defaultConnect(cluster) {
    if (testConnect) return testConnect(cluster)
    const { connectCluster } = await import('./clusterAccess.js')
    return connectCluster(cluster)
}
// tests only: answer every cluster call with a fake connection
export const _test = { useConnect(fn) { testConnect = fn; jobs.clear() }, jobs, MASK, PRELUDE }
