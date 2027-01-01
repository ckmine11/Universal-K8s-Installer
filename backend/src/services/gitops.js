// GitOps view: the Argo CD Applications and Flux Kustomizations / HelmReleases
// of a cluster on one list — synced or not, healthy or not, from which repo and
// revision, what drifted — plus "Sync now" / "Refresh".
//
// Read-only except the sync, which only asks the GitOps tool to do its own
// job (Argo CD: the `operation` field / refresh annotation; Flux: the
// reconcile.fluxcd.io/requestedAt annotation). KubeEZ never edits an app's
// spec, never prunes, and never reads Secrets. Repo URLs lose any user:password.
import { KUBECTL, crdSection, splitSections, listError } from './kubeList.js'
import { assertDirectConnectAllowed } from '../utils/netGuard.js'

const MARK = (k) => `==KZGITOPS:${k}==`

export const SOURCES = [
    { key: 'ARGO', tool: 'argocd', kind: 'Application', resource: 'applications.argoproj.io' },
    { key: 'KS', tool: 'flux', kind: 'Kustomization', resource: 'kustomizations.kustomize.toolkit.fluxcd.io' },
    { key: 'HR', tool: 'flux', kind: 'HelmRelease', resource: 'helmreleases.helm.toolkit.fluxcd.io' },
    // only to show the repo URL of a Flux source
    { key: 'GITREPO', tool: 'flux', kind: 'GitRepository', resource: 'gitrepositories.source.toolkit.fluxcd.io', lookup: true }
]
const KINDS = Object.fromEntries(SOURCES.filter(s => !s.lookup).map(s => [s.kind, s]))

// one round trip; a missing CRD (tool not installed) or a forbidden read
// answers with its error instead of the list
export const GITOPS_SCRIPT = [...SOURCES.map(s => crdSection('KZGITOPS', s.key, s.resource)), `echo '${MARK('END')}'`].join('; ')
const sections = (out) => splitSections(out, 'KZGITOPS')

const str = (v, n = 300) => v == null || v === '' ? null : String(v).slice(0, n)
const at = (v) => { const t = Date.parse(v); return Number.isNaN(t) ? null : new Date(t).toISOString() }

/** A repo URL without credentials (https://user:token@host/…, ?token=…). */
export function cleanRepo(url) {
    if (!url) return null
    const s = String(url).trim()
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
        try { const u = new URL(s); u.username = ''; u.password = ''; u.search = ''; u.hash = ''; return str(u.toString().replace(/\/$/, ''), 300) } catch { /* below */ }
    }
    return str(s.replace(/^([a-z][a-z0-9+.-]*:\/\/)?[^/@\s]*:[^/@\s]*@/i, '$1').replace(/\?.*$/, ''), 300)
}

/** "main@sha1:0123456789abcdef…" → "main@0123456", a bare SHA → 7 characters. */
export function shortRev(r) {
    if (!r) return null
    const s = String(r)
    const m = /^(.*?)@?(?:sha1|sha256):([0-9a-f]{7,})$/i.exec(s)
    if (m) return `${m[1] ? `${m[1]}@` : ''}${m[2].slice(0, 7)}`
    return /^[0-9a-f]{40}$/i.test(s) ? s.slice(0, 7) : str(s, 80)
}


const IN_CLUSTER = ['https://kubernetes.default.svc', 'https://kubernetes.default.svc:443']

function argoApp(a) {
    const md = a.metadata || {}, spec = a.spec || {}, st = a.status || {}
    const src = spec.source || spec.sources?.[0] || {}
    const dest = spec.destination || {}
    const external = dest.server ? !IN_CLUSTER.includes(dest.server.replace(/\/$/, '')) : !!dest.name && dest.name !== 'in-cluster'
    const op = st.operationState || {}
    const resources = Array.isArray(st.resources) ? st.resources : []
    const drift = resources.filter(r => r.status === 'OutOfSync' || ['Degraded', 'Missing'].includes(r.health?.status))
    // a sync that failed and is being retried stays "Running" (prod: "… skaffold/v3 … Retrying attempt #5")
    const failed = ['Failed', 'Error'].includes(op.phase) || (op.phase === 'Running' && /Retrying attempt #\d+/.test(op.message || ''))
    const cond = (st.conditions || []).find(c => /Error$/.test(c.type || ''))
    let sync = ['Synced', 'OutOfSync'].includes(st.sync?.status) ? st.sync.status : 'Unknown'
    // an error condition with no comparison (prod: "app path does not exist" → sync Unknown,
    // health Healthy) is a failure too, or the app looks fine and nothing explains it
    if ((failed || (cond && sync === 'Unknown')) && sync !== 'Synced') sync = 'Failed'
    const namespaces = new Set([dest.namespace, ...resources.map(r => r.namespace)].filter(Boolean))
    return {
        id: `Application/${md.namespace}/${md.name}`, tool: 'argocd', kind: 'Application', namespace: md.namespace, name: md.name,
        managed: md.labels?.[MANAGED_BY] === 'kubeez', deleting: !!md.deletionTimestamp,
        project: str(spec.project, 100) || 'default',
        source: { repo: cleanRepo(src.repoURL), path: str(src.path, 200), chart: str(src.chart, 120), revision: str(src.targetRevision, 80) || 'HEAD', count: spec.sources?.length || 1 },
        destination: { namespace: str(dest.namespace, 63), external, server: external ? cleanRepo(dest.server || dest.name) : null },
        targetNamespaces: [...namespaces].sort(),
        clusterScoped: resources.some(r => !r.namespace),
        revision: shortRev(st.sync?.revision || st.sync?.revisions?.[0]),
        sync, health: st.health?.status || 'Unknown',
        automated: !!spec.syncPolicy?.automated, suspended: false,
        running: op.phase === 'Running' || op.phase === 'Terminating',
        operation: op.phase ? { phase: op.phase, startedAt: at(op.startedAt), finishedAt: at(op.finishedAt), message: str(op.message), by: str(op.operation?.initiatedBy?.username, 80) || (op.operation?.initiatedBy?.automated ? 'automated' : null) } : null,
        lastSyncAt: at(op.finishedAt) || at(st.reconciledAt),
        message: str(cond?.message || (failed ? op.message : null) || st.health?.message),
        drift: drift.slice(0, 50).map(r => ({ kind: str(r.kind, 80), namespace: str(r.namespace, 63), name: str(r.name, 253), sync: r.status || null, health: r.health?.status || null, message: str(r.health?.message, 200) })),
        driftCount: drift.length, resourceCount: resources.length,
        // Argo CD 3 no longer keeps each resource's health in the Application: an
        // unhealthy app with none named gets its resources checked (readGitops)
        ...(UNHEALTHY.includes(st.health?.status) && !resources.some(r => r.health?.status)
            ? { _probe: resources.filter(r => PROBE[r.kind] && r.namespace && r.name).slice(0, 30).map(r => ({ kind: r.kind, namespace: r.namespace, name: r.name })) } : {})
    }
}

const UNHEALTHY = ['Degraded', 'Progressing', 'Missing']
// the kinds whose health KubeEZ can tell from the object itself → their kubectl resource
const PROBE = { Deployment: 'deployment.apps', StatefulSet: 'statefulset.apps', DaemonSet: 'daemonset.apps', HorizontalPodAutoscaler: 'horizontalpodautoscaler.autoscaling', PersistentVolumeClaim: 'persistentvolumeclaim', Pod: 'pod', Job: 'job.batch', Service: 'service' }
/** A live object → { health, message } when it is not healthy, else null (rules close to Argo CD's). */
export function resourceHealth(o) {
    const kind = o?.kind, spec = o?.spec || {}, st = o?.status || {}
    const cond = (type) => (st.conditions || []).find(c => c.type === type)
    if (kind === 'Deployment') {
        const want = spec.replicas ?? 1, have = st.availableReplicas || 0
        if (cond('Progressing')?.reason === 'ProgressDeadlineExceeded') return { health: 'Degraded', message: str(cond('Progressing').message, 200) || 'the rollout timed out' }
        if (have < want) return { health: 'Progressing', message: `${have}/${want} replicas available${cond('Available')?.message ? ` — ${str(cond('Available').message, 150)}` : ''}` }
    }
    if (kind === 'StatefulSet' && (st.readyReplicas || 0) < (spec.replicas ?? 1)) return { health: 'Progressing', message: `${st.readyReplicas || 0}/${spec.replicas ?? 1} replicas ready` }
    if (kind === 'DaemonSet' && (st.numberAvailable || 0) < (st.desiredNumberScheduled || 0)) return { health: 'Progressing', message: `${st.numberAvailable || 0}/${st.desiredNumberScheduled} pods available` }
    if (kind === 'HorizontalPodAutoscaler') {
        const bad = (st.conditions || []).find(c => ['AbleToScale', 'ScalingActive'].includes(c.type) && c.status === 'False')
        if (bad) return { health: 'Degraded', message: str(`${bad.reason}: ${bad.message || ''}`, 200) }
    }
    if (kind === 'PersistentVolumeClaim' && st.phase !== 'Bound') return { health: st.phase === 'Lost' ? 'Degraded' : 'Progressing', message: `volume claim ${st.phase || 'Pending'}` }
    if (kind === 'Pod' && st.phase !== 'Running' && st.phase !== 'Succeeded') return { health: st.phase === 'Failed' ? 'Degraded' : 'Progressing', message: str(st.reason || st.message || st.phase, 200) }
    if (kind === 'Job' && st.failed && !st.succeeded) return { health: 'Degraded', message: str(cond('Failed')?.message, 200) || `${st.failed} failed attempt(s)` }
    if (kind === 'Service' && spec.type === 'LoadBalancer' && !st.loadBalancer?.ingress?.length) return { health: 'Progressing', message: 'waiting for an external IP (no load balancer on this cluster?)' }
    return null
}

/** One kubectl call per namespace for the apps to probe → their unhealthy resources as drift lines. */
async function probeHealth(ssh, apps) {
    const want = apps.filter(a => a._probe?.length)
    if (!want.length) return
    const byNs = new Map()
    for (const a of want) for (const r of a._probe) if (NAMESPACE.test(r.namespace) && NAME.test(r.name)) (byNs.get(r.namespace) || byNs.set(r.namespace, new Set()).get(r.namespace)).add(`${PROBE[r.kind]}/${r.name}`)
    const live = new Map()
    for (const [ns, refs] of byNs) {
        const r = await ssh.execCommand(`${KUBECTL} -n ${q(ns)} get ${[...refs].map(q).join(' ')} -o json --ignore-not-found --request-timeout=20s 2>/dev/null`, { timeoutMs: 30e3 }).catch(() => null)
        let items = []
        try { const j = JSON.parse(r?.stdout || '{}'); items = j.items || (j.kind ? [j] : []) } catch { }
        for (const o of items) live.set(`${o.kind}/${o.metadata?.namespace}/${o.metadata?.name}`, o)
    }
    for (const a of want) {
        const bad = a._probe.map(r => ({ r, h: resourceHealth(live.get(`${r.kind}/${r.namespace}/${r.name}`)) })).filter(x => x.h)
        if (bad.length) {
            a.drift = [...a.drift, ...bad.map(({ r, h }) => ({ kind: r.kind, namespace: r.namespace, name: r.name, sync: null, health: h.health, message: h.message }))].slice(0, 50)
            a.driftCount = a.drift.length
        }
    }
}

// Flux inventory ids: <namespace>_<name>_<group>_<kind> (cluster-scoped: empty namespace)
const inventoryNamespaces = (entries) => (entries || []).map(e => String(e.id || '').split('_')[0])

function fluxObj(o, kind, repos) {
    const md = o.metadata || {}, spec = o.spec || {}, st = o.status || {}
    const conds = st.conditions || []
    const ready = conds.find(c => c.type === 'Ready')
    const reconciling = conds.some(c => c.type === 'Reconciling' && c.status === 'True')
    const stalled = conds.some(c => c.type === 'Stalled' && c.status === 'True')
    const suspended = !!spec.suspend
    const sync = ready?.status === 'True' ? 'Synced' : ready?.status === 'False' && !reconciling ? 'Failed' : 'Unknown'
    const health = suspended ? 'Suspended' : ready?.status === 'True' ? 'Healthy' : stalled || (ready?.status === 'False' && !reconciling) ? 'Degraded' : 'Progressing'
    const helm = kind === 'HelmRelease'
    const chart = spec.chart?.spec || {}
    const ref = (helm ? chart.sourceRef || spec.chartRef : spec.sourceRef) || {}
    const refNs = ref.namespace || md.namespace
    const repo = ref.kind === 'GitRepository' ? repos.get(`${refNs}/${ref.name}`) : null
    const inv = inventoryNamespaces(st.inventory?.entries)
    const target = spec.targetNamespace || (helm ? md.namespace : null)
    const namespaces = new Set([target, ...inv].filter(Boolean))
    return {
        id: `${kind}/${md.namespace}/${md.name}`, tool: 'flux', kind, namespace: md.namespace, name: md.name, project: null,
        managed: kind === 'Kustomization' && md.labels?.[MANAGED_BY] === 'kubeez', deleting: !!md.deletionTimestamp,
        source: {
            repo: repo || (ref.kind ? `${ref.kind}/${refNs}/${ref.name}` : null),
            path: helm ? null : str(spec.path, 200), chart: helm ? str(chart.chart || ref.name, 120) : null,
            revision: helm ? str(chart.version, 80) || '*' : null, count: 1
        },
        destination: { namespace: str(target, 63), external: !!spec.kubeConfig, server: spec.kubeConfig ? 'remote cluster (kubeConfig)' : null },
        targetNamespaces: [...namespaces].sort(),
        clusterScoped: inv.some(n => n === ''),
        revision: shortRev(st.lastAppliedRevision || st.history?.[0]?.chartVersion),
        sync, health, automated: true, suspended,
        running: reconciling,
        operation: null,
        lastSyncAt: at(ready?.lastTransitionTime) || at(st.lastHandledReconcileAt),
        message: ready?.status === 'True' ? null : str(ready?.message),
        drift: [], driftCount: 0, resourceCount: helm ? null : (st.inventory?.entries || []).length
    }
}

/**
 * The GITOPS_SCRIPT output → { apps, tools: { argocd, flux } }
 * tools[x] = { state: 'ok' | 'missing' | 'forbidden' | 'error', message? }
 */
export function parseGitops(out) {
    const s = sections(out)
    const tools = { argocd: { state: 'missing' }, flux: { state: 'missing' } }
    const lists = {}
    const failed = (src, e) => { const t = tools[src.tool]; tools[src.tool] = t.state === 'ok' ? { ...t, partial: e.message || `The ${src.kind} list could not be read.` } : e }
    for (const src of SOURCES) {
        if (s[`${src.key}_ERR`] != null) {
            const e = listError(s[`${src.key}_ERR`], src.resource)
            // Flux: one of its kinds missing (e.g. no helm-controller) is not a Flux problem
            if (!src.lookup && e.state !== 'missing') failed(src, e)
            continue
        }
        if (s[src.key] == null) continue
        try { lists[src.key] = JSON.parse(s[src.key] || '{"items":[]}').items || [] } catch {
            lists[src.key] = []
            if (!src.lookup) failed(src, { state: 'error', message: `The ${src.kind} list is too large or could not be read.` })
            continue
        }
        // one list works, another does not: the tool is usable, the gap is said (partial)
        if (!src.lookup) { const t = tools[src.tool]; tools[src.tool] = { state: 'ok', ...(t.partial || (t.state !== 'missing' && t.message) ? { partial: t.partial || t.message } : {}) } }
    }
    const repos = new Map((lists.GITREPO || []).map(r => [`${r.metadata?.namespace}/${r.metadata?.name}`, cleanRepo(r.spec?.url)]))
    const apps = [
        ...(lists.ARGO || []).map(argoApp),
        ...(lists.KS || []).map(o => fluxObj(o, 'Kustomization', repos)),
        ...(lists.HR || []).map(o => fluxObj(o, 'HelmRelease', repos))
    ].filter(a => a.name && a.namespace)
    return { apps: apps.sort(byProblem), tools }
}

const RANK = { Failed: 0, Degraded: 0, OutOfSync: 1, Missing: 1, Progressing: 2, Unknown: 2, Suspended: 3, Synced: 4, Healthy: 4 }
const score = (a) => Math.min(RANK[a.sync] ?? 2, RANK[a.health] ?? 2)
const byProblem = (a, b) => score(a) - score(b) || a.name.localeCompare(b.name)

/** Counts for the header cards. */
export function summarize(apps) {
    const n = (f) => apps.filter(f).length
    return {
        total: apps.length,
        synced: n(a => a.sync === 'Synced'),
        outOfSync: n(a => a.sync === 'OutOfSync'),
        failed: n(a => a.sync === 'Failed'),
        healthy: n(a => a.health === 'Healthy'),
        degraded: n(a => ['Degraded', 'Missing'].includes(a.health)),
        progressing: n(a => a.health === 'Progressing' || a.running),
        suspended: n(a => a.suspended || a.health === 'Suspended')
    }
}

/**
 * May a member limited to some namespaces see (and sync) this app? Only when
 * everything it deploys is in their namespaces — not another cluster, nothing
 * cluster-wide. `match(ns)` is true for an allowed namespace.
 */
export function visibleTo(app, match) {
    if (!match) return true
    if (app.destination.external || app.clusterScoped) return false
    return app.targetNamespaces.length > 0 && app.targetNamespaces.every(match)
}

// ── auto-healing: GitOps problems become incidents (alerts, AI explain) ──
// Only problems that last: Flux retries on its own and a sync takes a while.
export const PERSIST_MS = { GitOpsSyncFailed: 5 * 60e3, GitOpsDegraded: 5 * 60e3, GitOpsOutOfSync: 30 * 60e3 }
export const GITOPS_REASONS = new Set(Object.keys(PERSIST_MS))
const TOOL = { argocd: 'Argo CD', flux: 'Flux' }

/** The problem an app has now (one per app, the worst), or null. */
export function problemOf(app) {
    if (app.suspended || app.deleting) return null
    if (app.sync === 'Failed') return 'GitOpsSyncFailed'
    if (['Degraded', 'Missing'].includes(app.health)) return 'GitOpsDegraded'
    if (app.sync === 'OutOfSync' && !app.running) return 'GitOpsOutOfSync'
    return null
}

/** What KubeEZ knows about an app, as plain lines (incident evidence, the AI). */
export function gitopsFacts(app) {
    const s = app.source || {}
    return [
        `${TOOL[app.tool]} ${app.kind} ${app.namespace}/${app.name}${app.project ? ` (project ${app.project})` : ''}`,
        `Source: ${s.repo || 'unknown'}${s.path ? ` path ${s.path}` : ''}${s.chart ? ` chart ${s.chart}` : ''}${s.revision ? ` at ${s.revision}` : ''}${s.count > 1 ? ` (+${s.count - 1} more sources)` : ''}`,
        `Deploys to: ${app.destination?.external ? app.destination.server : 'this cluster'}${app.targetNamespaces?.length ? `, namespaces ${app.targetNamespaces.join(', ')}` : ''}${app.clusterScoped ? ', plus cluster-wide resources' : ''}`,
        // the AI told people to edit "the Application in Git" — there is none for these
        app.managed && `Created with KubeEZ's "New app" form (not defined in Git): its repository, path, revision and namespace are changed by removing it in KubeEZ's GitOps tab and creating it again ("Find folders to deploy" lists the folders that work). Only the deployed manifests live in the repository.`,
        `Sync: ${app.sync}, health: ${app.health}${app.running ? ', a sync is running' : ''}${app.automated ? ', automated sync' : ', manual sync'}${app.suspended ? ', suspended' : ''}`,
        app.revision && `Synced revision: ${app.revision}`,
        app.lastSyncAt && `Last sync / reconcile: ${app.lastSyncAt}`,
        app.operation && `Last operation: ${app.operation.phase}${app.operation.by ? ` by ${app.operation.by}` : ''}${app.operation.finishedAt ? ` at ${app.operation.finishedAt}` : ''}${app.operation.message ? ` — ${app.operation.message}` : ''}`,
        app.message && `Message: ${app.message}`,
        app.driftCount && `Drift (${app.driftCount} resource(s)):\n${app.drift.map(r => `- ${r.kind} ${r.namespace ? `${r.namespace}/` : ''}${r.name}: ${[r.sync, r.health, r.message].filter(Boolean).join(', ')}`).join('\n')}`
    ].filter(Boolean).join('\n')
}

/**
 * Apps with a problem that lasted long enough → incident findings.
 * since(key) → when this problem was first seen (the detector keeps the clocks).
 */
export function analyzeGitops(apps, { since = () => Date.now(), now = Date.now() } = {}) {
    const out = []
    for (const a of apps) {
        const reason = problemOf(a)
        if (!reason || now - since(`${a.id}|${reason}`) < PERSIST_MS[reason]) continue
        const why = reason === 'GitOpsSyncFailed' ? `sync failed${a.message ? `: ${a.message}` : ''}`
            : reason === 'GitOpsDegraded' ? `${a.health.toLowerCase()} after sync${a.drift?.[0] ? ` — ${a.drift[0].kind} ${a.drift[0].name}${a.drift[0].message ? `: ${a.drift[0].message}` : ` ${a.drift[0].health || ''}`}` : a.message ? `: ${a.message}` : ''}`
                : `out of sync with Git for over ${PERSIST_MS[reason] / 60e3} min${a.driftCount ? ` (${a.driftCount} resource(s) differ)` : ''}`
        out.push({ reason, target: `${a.kind}/${a.name}`, namespace: a.namespace, message: `${TOOL[a.tool]} ${a.kind} ${a.namespace}/${a.name} ${why}`.slice(0, 500) })
    }
    return out
}

const cache = new Map()   // clusterId → { at, value }
const TTL = 30e3
/** The detector's own read is the freshest one — the GitOps tab and the diagnosis reuse it. */
export const rememberGitops = (clusterId, value) => cache.set(clusterId, { at: Date.now(), value })
/** The last read app (any age) for an incident target "Kind/name" in a namespace. */
export function lastKnownApp(clusterId, namespace, target) {
    const [kind, name] = String(target || '').split('/')
    return cache.get(clusterId)?.value?.apps?.find(a => a.kind === kind && a.name === name && a.namespace === namespace) || null
}

/** Every GitOps app of the cluster → { apps, tools, summary, at, cached? } */
export async function readGitops(cluster, { connect, fresh = false } = {}) {
    const hit = cache.get(cluster.id)
    if (!fresh && hit && Date.now() - hit.at < TTL) return { ...hit.value, cached: true }
    const ssh = await (connect || defaultConnect)(cluster)
    let r
    let value
    try {
        r = await ssh.execCommand(GITOPS_SCRIPT, { timeoutMs: 120e3 })
        const out = r?.stdout || ''
        if (!out.includes(MARK('END'))) throw Object.assign(new Error(`Could not read the cluster${r?.stderr ? `: ${String(r.stderr).trim().slice(0, 200)}` : ''}`), { status: 502 })
        value = { ...parseGitops(out), at: new Date().toISOString() }
        // which resource makes an app unhealthy, when Argo CD did not say (best effort)
        await probeHealth(ssh, value.apps).catch(() => { })
        for (const a of value.apps) delete a._probe
    } finally { ssh.dispose?.() }
    cache.set(cluster.id, { at: Date.now(), value })
    return value
}
export const forgetGitops = (clusterId) => cache.delete(clusterId)

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`
export const NAME = /^[a-z0-9]([-a-z0-9.]{0,251}[a-z0-9])?$/
export const NAMESPACE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/
export const ACTIONS = ['sync', 'refresh']

/** A sync request from the API → { kind, namespace, name, action } or throws 400. */
export function cleanSyncRequest(body) {
    const b = body || {}
    const bad = (m) => { throw Object.assign(new Error(m), { status: 400 }) }
    if (!KINDS[b.kind]) bad(`kind must be one of ${Object.keys(KINDS).join(', ')}`)
    if (typeof b.namespace !== 'string' || !NAMESPACE.test(b.namespace)) bad('namespace is not a valid Kubernetes namespace')
    if (typeof b.name !== 'string' || !NAME.test(b.name)) bad('name is not a valid Kubernetes name')
    const action = b.action ?? 'sync'
    if (!ACTIONS.includes(action)) bad(`action must be one of ${ACTIONS.join(', ')}`)
    return { kind: b.kind, namespace: b.namespace, name: b.name, action }
}

/**
 * The one kubectl command for a sync / refresh of this app (throws 409 when
 * it cannot be done now). `by` is who asked (shown in Argo CD's history).
 */
export function syncCommand(app, action, { by = 'kubeez', now = new Date() } = {}) {
    const busy = (m) => { throw Object.assign(new Error(m), { status: 409 }) }
    const res = KINDS[app.kind].resource
    const target = `-n ${q(app.namespace)} ${res} ${q(app.name)}`
    if (app.tool === 'argocd') {
        if (action === 'refresh') return `${KUBECTL} annotate --overwrite ${target} argocd.argoproj.io/refresh=normal`
        if (app.running) busy(`A sync of ${app.name} is already running — wait for it to finish.`)
        const user = `kubeez:${String(by).replace(/[^\w.@-]/g, '').slice(0, 60) || 'user'}`
        const patch = { operation: { initiatedBy: { username: user }, info: [{ name: 'Reason', value: 'Sync now from KubeEZ' }], sync: {} } }
        return `${KUBECTL} patch ${target} --type merge -p ${q(JSON.stringify(patch))}`
    }
    if (app.suspended) busy(`${app.kind} ${app.name} is suspended in Flux — resume it first (flux resume ${app.kind === 'HelmRelease' ? 'helmrelease' : 'kustomization'} ${app.name} -n ${app.namespace}).`)
    return `${KUBECTL} annotate --overwrite ${target} reconcile.fluxcd.io/requestedAt=${q(now.toISOString())}`
}

/** Ask the GitOps tool to sync / refresh the app now. → { message } */
export async function runSync(cluster, app, action, { by, connect } = {}) {
    const cmd = syncCommand(app, action, { by })
    const ssh = await (connect || defaultConnect)(cluster)
    let r
    try { r = await ssh.execCommand(cmd, { timeoutMs: 60e3 }) } finally { ssh.dispose?.() }
    forgetGitops(cluster.id)
    if (r?.code) throw Object.assign(new Error(`The cluster refused it: ${String(r.stderr || r.stdout || '').trim().slice(0, 300) || `exit ${r.code}`}`), { status: 502 })
    const what = action === 'refresh' ? 'Refresh requested' : app.tool === 'argocd' ? 'Sync started' : 'Reconcile requested'
    return { message: `${what} for ${app.kind} ${app.namespace}/${app.name}.` }
}

// ── creating Argo CD apps (GitOps level 2) ──
// Each app KubeEZ creates gets its own AppProject: only its repository, only
// its one namespace on this cluster, no cluster-wide resources — so what is in
// Git can never reach another namespace, whatever is committed later.
export const MANAGED_BY = 'app.kubernetes.io/managed-by'
const APP_NAME = /^[a-z0-9]([-a-z0-9]{0,38}[a-z0-9])?$/
const GIT_PATH = /^[\w.\-/]{0,200}$/
const REVISION = /^[\w.\-/]{1,100}$/
// where KubeEZ itself and the cluster's own controllers live: admins only
export const SYSTEM_NS = /^(kube-.*|argocd|flux-system|kubeez.*|cert-manager|ingress-nginx|metallb-system|longhorn-system|velero|trivy-system|kyverno|gatekeeper-system)$/

/** A "new app" request → the checked spec, or 400. tool: argocd (default) or flux. */
export function cleanCreateApp(body) {
    const b = body || {}
    const bad = (m) => { throw Object.assign(new Error(m), { status: 400 }) }
    const tool = b.tool ?? 'argocd'
    if (!['argocd', 'flux'].includes(tool)) bad('tool: argocd or flux')
    if (!APP_NAME.test(String(b.name || ''))) bad('Name: lowercase letters, digits and dashes, up to 40')
    let u
    try { u = new URL(String(b.repoURL || '')) } catch { bad('The Git repository is not a valid URL') }
    if (u.protocol !== 'https:') bad('Use an https:// Git repository')
    if (u.username || u.password || u.search || u.hash) bad('The repository address may not carry a user, password, ?query or #fragment — public repositories only for now')
    const path = String(b.path ?? '').replace(/^\/+|\/+$/g, '')
    if (!GIT_PATH.test(path) || path.split('/').includes('..')) bad('Path: a folder in the repository (letters, digits, . _ - /)')
    // Argo CD and Flux deploy a folder (plain YAML, Kustomize or a Helm chart) — a file such as a Dockerfile is a common mistake
    const last = path.split('/').pop()
    if (/^(dockerfile|containerfile|makefile|jenkinsfile)$/i.test(last) || /\.(ya?ml|json|dockerfile|md|txt|sh|js|ts|py|go|java|tgz|zip)$/i.test(last)) {
        bad(`Path must be a folder with Kubernetes manifests (YAML, Kustomize or a Helm chart), not the file ${last} — e.g. k8s/ or deploy/`)
    }
    const targetRevision = String(b.targetRevision || 'HEAD')
    if (!REVISION.test(targetRevision)) bad('Revision: a branch, tag or commit')
    if (!NAMESPACE.test(String(b.namespace || ''))) bad('Namespace is not a valid Kubernetes namespace')
    // Flux always reconciles by itself — there is no "manual sync" app
    return { tool, name: b.name, repoURL: u.toString().replace(/\/$/, ''), path, targetRevision, namespace: b.namespace, autoSync: tool === 'flux' ? true : !!b.autoSync }
}

/** The AppProject + Application for a spec, in the Argo CD namespace. */
export function argoAppManifests(spec, argoNs, by = 'kubeez') {
    const labels = { [MANAGED_BY]: 'kubeez' }
    const annotations = { 'kubeez.io/created-by': String(by).replace(/[^\w.@-]/g, '').slice(0, 60) || 'kubeez' }
    const project = `kubeez-${spec.name}`
    return {
        apiVersion: 'v1', kind: 'List', items: [
            {
                apiVersion: 'argoproj.io/v1alpha1', kind: 'AppProject', metadata: { name: project, namespace: argoNs, labels, annotations },
                spec: {
                    description: `Created by KubeEZ for ${spec.name}: one repository, one namespace`,
                    sourceRepos: [spec.repoURL],
                    destinations: [{ server: 'https://kubernetes.default.svc', namespace: spec.namespace }],
                    clusterResourceWhitelist: [],
                    namespaceResourceBlacklist: [{ group: '', kind: 'ResourceQuota' }, { group: '', kind: 'LimitRange' }]
                }
            },
            {
                apiVersion: 'argoproj.io/v1alpha1', kind: 'Application', metadata: { name: spec.name, namespace: argoNs, labels, annotations },
                spec: {
                    project,
                    source: { repoURL: spec.repoURL, path: spec.path || '.', targetRevision: spec.targetRevision },
                    destination: { server: 'https://kubernetes.default.svc', namespace: spec.namespace },
                    // never prune: removing a file in Git does not delete live objects through KubeEZ's setup
                    syncPolicy: { ...(spec.autoSync ? { automated: { prune: false, selfHeal: true } } : {}), syncOptions: ['CreateNamespace=true'] }
                }
            }
        ]
    }
}

const ARGO_NS = `${KUBECTL} get deploy -A -l app.kubernetes.io/name=argocd-server -o jsonpath='{.items[0].metadata.namespace}' --request-timeout=20s 2>/dev/null`
// the target namespace, made by KubeEZ when missing: the app's AppProject may not
// create cluster-wide objects, so Argo CD's CreateNamespace cannot make it
// ("namespaces … not found" on the first sync); Flux apps live in it
const ensureNamespace = async (ssh, ns) => {
    const r = await ssh.execCommand(`${KUBECTL} get namespace ${q(ns)} --request-timeout=20s >/dev/null 2>&1 || ${KUBECTL} create namespace ${q(ns)} --request-timeout=20s`, { timeoutMs: 45e3 })
    if (r.code) throw Object.assign(new Error(`Could not create namespace ${ns}: ${String(r.stderr || r.stdout || '').trim().slice(0, 300)}`), { status: 502 })
}
// who made an object with this name → null (none), 'kubeez' or 'other'. A cluster that
// does not answer is an error, not "the name is free": the create would write over it
async function ownerOf(ssh, ns, res, name) {
    const r = await ssh.execCommand(`${KUBECTL} -n ${q(ns)} get ${res} ${q(name)} -o jsonpath='{.metadata.labels.app\\.kubernetes\\.io/managed-by}' --request-timeout=20s`)
    if (!r.code) return String(r.stdout || '').trim() === 'kubeez' ? 'kubeez' : 'other'
    if (String(r.stderr || '').trim() && !/not ?found/i.test(r.stderr)) throw Object.assign(new Error(`Could not check whether ${name} exists already: ${String(r.stderr).trim().slice(0, 300)}`), { status: 502 })
    return null
}
const taken = (what, name, where) => Object.assign(new Error(`${what} called ${name} already exists${where} — open it in the list, remove it first, or pick another name.`), { status: 409 })
/** Create an app KubeEZ manages (a name in use is refused). → { message, argoNamespace } */
export async function createArgoApp(cluster, spec, { by, connect } = {}) {
    const ssh = await (connect || defaultConnect)(cluster)
    try {
        const ns = String((await ssh.execCommand(ARGO_NS)).stdout || '').trim() || 'argocd'
        if (!NAMESPACE.test(ns)) throw Object.assign(new Error('Could not find where Argo CD runs'), { status: 409 })
        // an app with this name that KubeEZ did not create is not taken over
        const owner = await ownerOf(ssh, ns, 'applications.argoproj.io', spec.name)
        if (owner === 'other') throw Object.assign(new Error(`An Argo CD app called ${spec.name} already exists and was not created by KubeEZ — pick another name.`), { status: 409 })
        // one made with KubeEZ is not silently replaced (someone else's app with the same name)
        if (owner) throw taken('An Argo CD app', spec.name, '')
        await ensureNamespace(ssh, spec.namespace)
        const r = await ssh.execCommand(`${KUBECTL} apply -f - --request-timeout=30s`, { stdin: JSON.stringify(argoAppManifests(spec, ns, by)), timeoutMs: 60e3 })
        if (r.code) throw Object.assign(new Error(`The cluster refused it: ${String(r.stderr || r.stdout || '').trim().slice(0, 300)}`), { status: 502 })
        return { message: `Argo CD app ${spec.name} created in ${ns} — it deploys ${spec.repoURL}${spec.path ? `/${spec.path}` : ''} into ${spec.namespace}${spec.autoSync ? ' and syncs by itself' : '; press Sync now to deploy'}.`, argoNamespace: ns }
    } finally { ssh.dispose?.(); forgetGitops(cluster.id) }
}

// wait until an object is gone — up to 55 s, so the answer fits the 90-second request deadline; exit 75 when it is still there
const STILL_DELETING = 75
const waitGone = (ns, ref) => `{ ${KUBECTL} -n ${q(ns)} wait --for=delete ${ref} --timeout=55s >/dev/null 2>&1 || exit ${STILL_DELETING}; }`
// The tool needs longer than a request may wait: KubeEZ clears what is left once the app
// is gone. Not "delete by name later" — the wait ends the moment the app goes.
async function finishRemoval(cluster, connect, cmd, rounds = 20) {
    for (let i = 0; i < rounds; i++) {
        let code = null
        try {
            const ssh = await (connect || defaultConnect)(cluster)
            try { code = (await ssh.execCommand(cmd, { timeoutMs: 85e3 })).code } finally { ssh.dispose?.() }
        } catch { /* not reachable now: the next round */ }
        if (code !== STILL_DELETING && code !== null) break
        await new Promise(r => setTimeout(r, 2000).unref?.())
    }
    forgetGitops(cluster.id)
}
const refused = (r) => Object.assign(new Error(`The cluster refused it: ${String(r.stderr || r.stdout || '').trim().slice(0, 300)}`), { status: 502 })

/**
 * Remove an app KubeEZ created and its AppProject. cascade (default): Argo CD
 * deletes everything the app deployed first (its resources finalizer), then the
 * app and its project go. cascade false: what it deployed keeps running.
 * The namespace itself stays.
 */
export async function deleteArgoApp(cluster, app, { connect, cascade = true } = {}) {
    if (!app.managed) throw Object.assign(new Error('KubeEZ removes only the apps it created — remove this one in Argo CD.'), { status: 409 })
    const ssh = await (connect || defaultConnect)(cluster)
    const n = q(app.namespace), res = `applications.argoproj.io ${q(app.name)}`
    const project = `${KUBECTL} -n ${n} delete appprojects.argoproj.io ${q(`kubeez-${app.name}`)} --ignore-not-found --request-timeout=30s`
    try {
        const cmd = cascade
            // the finalizer makes Argo CD delete the app's resources before the Application itself goes;
            // the project must stay until then (Argo CD needs it to delete them)
            ? [`${KUBECTL} -n ${n} patch ${res} --type merge -p ${q(JSON.stringify({ metadata: { finalizers: ['resources-finalizer.argocd.argoproj.io'] } }))} --request-timeout=30s`,
                `${KUBECTL} -n ${n} delete ${res} --wait=false --request-timeout=30s`,
                waitGone(app.namespace, `applications.argoproj.io/${app.name}`),
                project].join(' && ')
            // (a removal with everything that was started before set the finalizer: taken off, or Argo CD deletes it all)
            : `${KUBECTL} -n ${n} patch ${res} --type merge -p ${q(JSON.stringify({ metadata: { finalizers: null } }))} --request-timeout=30s && ${KUBECTL} -n ${n} delete ${res} --cascade=orphan --ignore-not-found --wait=false --request-timeout=30s && ${project}`
        const r = await ssh.execCommand(cmd, { timeoutMs: 85e3 })
        if (r.code === STILL_DELETING) {
            finishRemoval(cluster, connect, `${waitGone(app.namespace, `applications.argoproj.io/${app.name}`)} && ${project}`)
            return { message: `Argo CD is still deleting what ${app.name} deployed — it finishes by itself and then leaves this list.`, pending: true }
        }
        if (r.code) throw refused(r)
        return { message: cascade ? `${app.name} and everything it deployed were removed from the cluster.` : `${app.name} removed from Argo CD. What it deployed is still running.` }
    } finally { ssh.dispose?.(); forgetGitops(cluster.id) }
}

// ── creating Flux apps ──
// Flux has no AppProject: each app gets its own ServiceAccount bound to the
// namespace-only `admin` ClusterRole, and the Kustomization runs as it
// (kustomize-controller impersonates it). So what is in Git lands only in that
// one namespace — never cluster-wide, never elsewhere. Objects live in the
// target namespace; prune is off, as for Argo CD apps.
const fluxSa = (name) => `kubeez-flux-${name}`
/** Revision → a Flux GitRepository ref: HEAD → main, a full SHA → commit, refs/… → name, else a branch. */
export function fluxRef(rev) {
    if (!rev || rev === 'HEAD') return { branch: 'main' }
    if (/^[0-9a-f]{40}$/i.test(rev)) return { commit: rev.toLowerCase() }
    if (rev.startsWith('refs/')) return { name: rev }
    return { branch: rev }
}
/** ServiceAccount + RoleBinding + GitRepository + Kustomization, all in the target namespace. */
export function fluxAppManifests(spec, by = 'kubeez') {
    const labels = { [MANAGED_BY]: 'kubeez' }
    const annotations = { 'kubeez.io/created-by': String(by).replace(/[^\w.@-]/g, '').slice(0, 60) || 'kubeez' }
    const md = (name) => ({ name, namespace: spec.namespace, labels, annotations })
    const sa = fluxSa(spec.name)
    return {
        apiVersion: 'v1', kind: 'List', items: [
            { apiVersion: 'v1', kind: 'ServiceAccount', metadata: md(sa) },
            {
                apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'RoleBinding', metadata: md(sa),
                roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'admin' },
                subjects: [{ kind: 'ServiceAccount', name: sa, namespace: spec.namespace }]
            },
            { apiVersion: 'source.toolkit.fluxcd.io/v1', kind: 'GitRepository', metadata: md(spec.name), spec: { interval: '1m', url: spec.repoURL, ref: fluxRef(spec.targetRevision) } },
            {
                apiVersion: 'kustomize.toolkit.fluxcd.io/v1', kind: 'Kustomization', metadata: md(spec.name),
                spec: { interval: '5m', path: spec.path ? `./${spec.path}` : './', prune: false, sourceRef: { kind: 'GitRepository', name: spec.name }, targetNamespace: spec.namespace, serviceAccountName: sa, timeout: '3m' }
            }
        ]
    }
}

/**
 * The default branch of a public https Git repository, from its smart-HTTP
 * refs (symref HEAD) — null when it cannot be told. Flux has no "HEAD": a
 * repository whose default branch is master failed with HEAD → main.
 */
export async function defaultBranch(repoURL, fetchImpl = fetch) {
    if (branchLookup) return branchLookup(repoURL)
    try {
        await assertDirectConnectAllowed(new URL(repoURL).hostname)
        const r = await fetchImpl(`${repoURL.replace(/\.git$/, '')}.git/info/refs?service=git-upload-pack`, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'git/2.45 (KubeEZ)' } })
        if (!r.ok) return null
        const m = /symref=HEAD:refs\/heads\/([\w./-]+)/.exec((await r.text()).slice(0, 8192))
        return m && REVISION.test(m[1]) ? m[1] : null
    } catch { return null }
}
let branchLookup = null

/** Create a Flux app KubeEZ manages (a name in use is refused). → { message } */
export async function createFluxApp(cluster, spec, { by, connect } = {}) {
    if (spec.targetRevision === 'HEAD') spec = { ...spec, targetRevision: (await defaultBranch(spec.repoURL)) || 'HEAD' }
    const ssh = await (connect || defaultConnect)(cluster)
    try {
        // a Kustomization or GitRepository with this name that KubeEZ did not create is not taken over
        for (const [res, kind] of [['kustomizations.kustomize.toolkit.fluxcd.io', 'Kustomization'], ['gitrepositories.source.toolkit.fluxcd.io', 'GitRepository']]) {
            const owner = await ownerOf(ssh, spec.namespace, res, spec.name)
            if (owner === 'other') throw Object.assign(new Error(`A Flux ${kind} called ${spec.name} already exists in ${spec.namespace} and was not created by KubeEZ — pick another name.`), { status: 409 })
            // (a GitRepository of ours without its Kustomization is left over from a removal: reused)
            if (owner && kind === 'Kustomization') throw taken(`A Flux ${kind}`, spec.name, ` in ${spec.namespace}`)
        }
        await ensureNamespace(ssh, spec.namespace)
        const r = await ssh.execCommand(`${KUBECTL} apply -f - --request-timeout=30s`, { stdin: JSON.stringify(fluxAppManifests(spec, by)), timeoutMs: 60e3 })
        if (r.code) throw Object.assign(new Error(`The cluster refused it: ${String(r.stderr || r.stdout || '').trim().slice(0, 300)}`), { status: 502 })
        return { message: `Flux app ${spec.name} created in ${spec.namespace} — it deploys ${spec.repoURL}${spec.path ? `/${spec.path}` : ''} (${Object.values(fluxRef(spec.targetRevision))[0]}) into ${spec.namespace} and reconciles every 5 minutes.` }
    } finally { ssh.dispose?.(); forgetGitops(cluster.id) }
}

/**
 * Remove a Flux app KubeEZ created: Kustomization, GitRepository, ServiceAccount,
 * RoleBinding. cascade (default): prune is switched on first, so Flux deletes
 * everything the Kustomization applied before it goes — the ServiceAccount it
 * runs as stays until then. cascade false: what it deployed keeps running.
 */
export async function deleteFluxApp(cluster, app, { connect, cascade = true } = {}) {
    if (!app.managed) throw Object.assign(new Error('KubeEZ removes only the apps it created — remove this one with Flux.'), { status: 409 })
    const ssh = await (connect || defaultConnect)(cluster)
    const n = q(app.namespace), sa = q(fluxSa(app.name)), ks = `kustomizations.kustomize.toolkit.fluxcd.io ${q(app.name)}`
    const rest = [`gitrepositories.source.toolkit.fluxcd.io ${q(app.name)}`, `rolebinding ${sa}`, `serviceaccount ${sa}`]
        .map(x => `${KUBECTL} -n ${n} delete ${x} --ignore-not-found --request-timeout=30s`).join(' && ')
    try {
        const r = await ssh.execCommand([
            // prune decides what goes with it: on = everything it deployed, off = nothing
            `${KUBECTL} -n ${n} patch ${ks} --type merge -p ${q(JSON.stringify({ spec: cascade ? { prune: true, suspend: false } : { prune: false } }))} --request-timeout=30s`,
            `${KUBECTL} -n ${n} delete ${ks} --wait=false --request-timeout=30s`,
            ...(cascade ? [waitGone(app.namespace, `kustomizations.kustomize.toolkit.fluxcd.io/${app.name}`)] : []),
            rest
        ].join(' && '), { timeoutMs: 85e3 })
        if (r.code === STILL_DELETING) {
            finishRemoval(cluster, connect, `${waitGone(app.namespace, `kustomizations.kustomize.toolkit.fluxcd.io/${app.name}`)} && ${rest}`)
            return { message: `Flux is still deleting what ${app.name} deployed — it finishes by itself and then leaves this list.`, pending: true }
        }
        if (r.code) throw refused(r)
        return { message: cascade ? `${app.name} and everything it deployed were removed from the cluster.` : `${app.name} removed from Flux. What it deployed is still running.` }
    } finally { ssh.dispose?.(); forgetGitops(cluster.id) }
}

let testConnect = null
async function defaultConnect(cluster) {
    if (testConnect) return testConnect(cluster)
    const { connectCluster } = await import('./clusterAccess.js')
    return connectCluster(cluster)
}

// tests only: answer every cluster call with a fake connection
export const _test = { useConnect(fn) { testConnect = fn; cache.clear() }, useBranchLookup(fn) { branchLookup = fn } }
