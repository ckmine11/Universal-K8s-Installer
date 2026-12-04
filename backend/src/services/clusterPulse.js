// Cluster Pulse — the Overview's live picture of a cluster, from one short read:
//   nodes      ready / control-plane, CPU and memory use (kubectl top, when metrics-server runs)
//   pods       per node: running, starting, crashing, done — with restarts and the waiting reason
//   events     the latest Warning events (the Change timeline)
// A sample of the average CPU / memory is kept per cluster (in memory, 2 hours) for the heartbeat line.
// Today's focus and the Change timeline are built from this read and the reports KubeEZ already has
// (incidents, the last security read, the certificate check, the audit trail) — no extra cluster calls.

const range = (...f) => `{range .items[*]}${f.join('{"\\t"}')}{"\\n"}{end}`
export const PULSE_SCRIPT = `set -u
echo '==PU:NODES=='
kubectl get nodes --request-timeout=20s -o jsonpath='${range('{.metadata.name}', '{.status.conditions[?(@.type=="Ready")].status}', '{.status.allocatable.cpu}', '{.status.allocatable.memory}', '{.status.nodeInfo.kubeletVersion}', '{.status.allocatable.pods}')}' 2>/dev/null
echo '==PU:CP=='
kubectl get nodes -l node-role.kubernetes.io/control-plane --request-timeout=20s -o name 2>/dev/null
echo '==PU:TOP=='
kubectl top nodes --no-headers --request-timeout=15s 2>/dev/null
echo '==PU:PODS=='
kubectl get pods -A --request-timeout=20s -o jsonpath='${range('{.metadata.namespace}', '{.metadata.name}', '{.spec.nodeName}', '{.status.phase}', '{.status.containerStatuses[*].ready}', '{.status.containerStatuses[*].restartCount}', '{.status.containerStatuses[*].state.waiting.reason}', '{.metadata.ownerReferences[0].kind}', '{.metadata.creationTimestamp}', '{.spec.containers[*].resources.requests.cpu}', '{.spec.containers[*].resources.requests.memory}', '{.spec.containers[*].image}', '{.metadata.ownerReferences[0].name}')}' 2>/dev/null | head -c 2500000
echo '==PU:EVENTS=='
kubectl get events -A --field-selector type=Warning --request-timeout=20s -o jsonpath='${range('{.lastTimestamp}{.eventTime}', '{.metadata.namespace}', '{.involvedObject.kind}', '{.involvedObject.name}', '{.reason}', '{.count}', '{.message}')}' 2>/dev/null | tail -c 300000
echo '==PU:END=='
`

const BAD = /CrashLoopBackOff|ImagePullBackOff|ErrImagePull|CreateContainerConfigError|CreateContainerError|InvalidImageName|RunContainerError|OOMKilled/
const sections = (out) => {
    const s = {}
    for (const part of String(out || '').split(/^==PU:/m).slice(1)) {
        const i = part.indexOf('==')
        s[part.slice(0, i)] = part.slice(i + 2).replace(/^\n/, '')
    }
    return s
}
const rows = (text) => String(text || '').split('\n').filter(l => l.trim()).map(l => l.split('\t'))

// "3800m" → 3.8 cores; "16Gi" / "16301204Ki" → bytes
export const cores = (v) => { const s = String(v || ''); return s.endsWith('m') ? Number(s.slice(0, -1)) / 1000 : Number(s) || 0 }
export function bytes(v) {
    const m = /^(\d+(?:\.\d+)?)([KMGTE]i?)?$/.exec(String(v || '').trim())
    if (!m) return 0
    const p = { K: 1e3, M: 1e6, G: 1e9, T: 1e12, E: 1e18, Ki: 2 ** 10, Mi: 2 ** 20, Gi: 2 ** 30, Ti: 2 ** 40, Ei: 2 ** 60 }[m[2]] || 1
    return Number(m[1]) * p
}

/** One pod row → running | starting | crashing | done (and why) */
export function podState(phase, ready, waiting) {
    if (phase === 'Succeeded') return { state: 'done', reason: null }
    const why = (String(waiting || '').match(BAD) || [])[0] || null
    if (phase === 'Failed' || why) return { state: 'crashing', reason: why || 'Failed' }
    const r = String(ready || '').trim().split(/\s+/).filter(Boolean)
    if (phase === 'Running' && r.length && r.every(x => x === 'true')) return { state: 'running', reason: null }
    return { state: 'starting', reason: String(waiting || '').trim().split(/\s+/)[0] || (phase === 'Pending' ? 'Pending' : 'Not ready') }
}

const sum = (list, f) => String(list || '').trim().split(/\s+/).filter(Boolean).reduce((a, x) => a + f(x), 0)

/**
 * 0–100: how much a pod needs a look — its state, restarts, critical CVEs in its images,
 * and no resource requests (the scheduler cannot place it well, it can starve its neighbours)
 */
export function podRisk(p) {
    const base = { crashing: 70, starting: 30, running: 0, done: 0 }[p.state] || 0
    const score = base + Math.min(25, (p.restarts || 0) * 2) + Math.min(30, (p.cves || 0) * 15) + (p.state !== 'done' && !p.requests?.cpu && !p.requests?.memoryMi ? 10 : 0)
    return Math.min(100, Math.round(score))
}

/** The script's output → { ok, nodes[{ name, ready, controlPlane, cpu, memory, version, maxPods, requested, pods[] }], unscheduled[], counts, events[], metrics } */
export function parsePulse(out, { match = null } = {}) {
    const s = sections(out)
    if (!('END' in s)) return { ok: false, nodes: [], unscheduled: [], counts: {}, events: [], metrics: false }
    const cp = new Set(rows(s.CP).map(([n]) => n.replace(/^node\//, '').trim()))
    const top = new Map(rows(s.TOP).map(l => l[0].trim().split(/\s+/)).filter(p => p.length >= 5).map(p => [p[0], { cpu: parseInt(p[2], 10), memory: parseInt(p[4], 10) }]))
    const nodes = rows(s.NODES).map(([name, ready, cpu, mem, version, maxPods]) => ({
        name, ready: ready === 'True', controlPlane: cp.has(name), version: version || null, maxPods: Number(maxPods) || null,
        requested: { cores: 0, memoryGi: 0 },
        capacity: { cores: cores(cpu), memoryGi: Math.round(bytes(mem) / 2 ** 30 * 10) / 10 },
        cpu: Number.isFinite(top.get(name)?.cpu) ? top.get(name).cpu : null,
        memory: Number.isFinite(top.get(name)?.memory) ? top.get(name).memory : null,
        pods: []
    }))
    const byNode = new Map(nodes.map(n => [n.name, n]))
    const unscheduled = []
    const counts = { running: 0, starting: 0, crashing: 0, done: 0, restarts: 0, hidden: 0 }
    for (const [ns, name, node, phase, ready, restarts, waiting, owner, created, reqCpu, reqMem, images, ownerName] of rows(s.PODS)) {
        if (!ns || !name) continue
        if (match && !match(ns)) { counts.hidden++; continue }
        const st = podState(phase, ready, waiting)
        const r = String(restarts || '').trim().split(/\s+/).reduce((a, x) => a + (Number(x) || 0), 0)
        const requests = { cpu: Math.round(sum(reqCpu, cores) * 1000) / 1000, memoryMi: Math.round(sum(reqMem, bytes) / 2 ** 20) }
        const pod = { namespace: ns, name, ...st, restarts: r, owner: owner || null, ownerName: ownerName || null, created: created || null, requests, images: String(images || '').trim().split(/\s+/).filter(Boolean).slice(0, 4), cves: 0 }
        pod.risk = podRisk(pod)
        counts[st.state]++; counts.restarts += r
        const n = byNode.get(node)
        if (n) {
            n.pods.push(pod)
            if (st.state !== 'done') { n.requested.cores += requests.cpu; n.requested.memoryGi += requests.memoryMi / 1024 }
        } else unscheduled.push(pod)
    }
    const order = { crashing: 0, starting: 1, running: 2, done: 3 }
    for (const n of nodes) {
        n.pods.sort((a, b) => order[a.state] - order[b.state] || b.restarts - a.restarts || a.name.localeCompare(b.name))
        n.requested = { cores: Math.round(n.requested.cores * 100) / 100, memoryGi: Math.round(n.requested.memoryGi * 10) / 10 }
    }
    const events = rows(s.EVENTS).filter(l => l.length >= 7)
        .map(([at, ns, kind, name, reason, count, ...msg]) => ({ at: at || null, namespace: ns || null, kind, name, reason, count: Number(count) || 1, message: msg.join(' ').slice(0, 300) }))
        .filter(e => e.at && !Number.isNaN(Date.parse(e.at)) && (!match || !e.namespace || match(e.namespace)))
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 40)
    return { ok: true, nodes, unscheduled, counts, events, metrics: nodes.some(n => n.cpu != null) }
}

/** Critical CVEs per image (from the last security read) → each pod's cves and risk again */
export function withCves(p, criticalByImage) {
    if (!p?.ok || !criticalByImage?.size) return p
    const canon = (i) => String(i).replace(/^(index\.)?docker\.io\//, '').replace(/^library\//, '').replace(/@sha256:.*$/, '')
    const all = p.nodes.flatMap(n => n.pods).concat(p.unscheduled)
    for (const pod of all) {
        pod.cves = pod.images.reduce((a, i) => a + (criticalByImage.get(canon(i)) || 0), 0)
        pod.risk = podRisk(pod)
    }
    return p
}

/** "Weather" of the cluster: one word and a reason, from the pulse and the open problems */
export function weatherOf(p, { incidents = 0, critical = 0 } = {}) {
    if (!p?.ok) return { kind: 'unknown', label: 'No signal', why: 'The cluster did not answer.' }
    const down = p.nodes.filter(n => !n.ready).length
    const hot = p.nodes.filter(n => (n.cpu ?? 0) >= 90 || (n.memory ?? 0) >= 90).length
    if (down || incidents >= 3) return { kind: 'storm', label: 'Storm', why: down ? `${down} node${down === 1 ? '' : 's'} not ready` : `${incidents} open incidents` }
    if (p.counts.crashing || incidents) return { kind: 'rain', label: 'Rain', why: p.counts.crashing ? `${p.counts.crashing} pod${p.counts.crashing === 1 ? '' : 's'} crashing` : `${incidents} open incident${incidents === 1 ? '' : 's'}` }
    if (hot || p.counts.starting || critical) return { kind: 'cloudy', label: 'Cloudy', why: hot ? `${hot} node${hot === 1 ? '' : 's'} above 90% CPU or memory` : p.counts.starting ? `${p.counts.starting} pod${p.counts.starting === 1 ? '' : 's'} starting` : `${critical} critical vulnerabilit${critical === 1 ? 'y' : 'ies'}` }
    return { kind: 'clear', label: 'Clear', why: `${p.counts.running} pods running on ${p.nodes.length} node${p.nodes.length === 1 ? '' : 's'}` }
}

// ── the last read and the heartbeat samples, per cluster ──
const cache = new Map()     // clusterId → { at, out }
const samples = new Map()   // clusterId → [{ at, cpu, memory, crashing }]
const TTL = 10e3, KEEP = 2 * 3600e3

export function recordSample(clusterId, p, now = Date.now()) {
    if (!p?.ok) return
    const avg = (k) => { const v = p.nodes.map(n => n[k]).filter(x => x != null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null }
    const list = (samples.get(clusterId) || []).filter(x => now - x.at < KEEP)
    if (list.length && now - list[list.length - 1].at < 20e3) return
    list.push({ at: now, cpu: avg('cpu'), memory: avg('memory'), crashing: p.counts.crashing })
    samples.set(clusterId, list.slice(-480))
}
export const samplesOf = (clusterId) => samples.get(clusterId) || []

/** The raw read of a cluster (cached 10 s); run(cluster, script) → { stdout } */
export async function readPulse(cluster, run) {
    const hit = cache.get(cluster.id)
    if (hit && Date.now() - hit.at < TTL) return hit
    const out = (await run(cluster, PULSE_SCRIPT))?.stdout || ''
    if (!out.includes('==PU:END==')) throw Object.assign(new Error('The cluster did not answer'), { status: 502 })
    const entry = { at: Date.now(), out }
    cache.set(cluster.id, entry)
    recordSample(cluster.id, parsePulse(out))
    return entry
}
export const lastPulse = (clusterId) => cache.get(clusterId) || null

// ── Today's focus: the few things to do first ──
const RANK = { critical: 0, warning: 1, info: 2 }
/**
 * Inputs are what KubeEZ already knows: pulse (parsed), incidents (open, this cluster),
 * security ({ critical, fixable, images } distinct critical CVEs, or null), certs ([{ name, namespace, state, notAfter }]), explorer (health summary or null).
 * → [{ id, severity, title, detail, tab?, href? }] most urgent first
 */
export function focusItems({ pulse, incidents = [], security = null, certs = [], explorer = null } = {}) {
    const out = []
    const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
    if (pulse?.ok) {
        const down = pulse.nodes.filter(n => !n.ready)
        if (down.length) out.push({ id: 'nodes', severity: 'critical', title: `${plural(down.length, 'node')} not ready`, detail: down.map(n => n.name).slice(0, 3).join(', '), href: '/incidents' })
        const crash = pulse.nodes.flatMap(n => n.pods).concat(pulse.unscheduled).filter(p => p.state === 'crashing')
        if (crash.length) out.push({ id: 'crashing', severity: 'critical', title: `${plural(crash.length, 'pod')} crashing`, detail: crash.slice(0, 3).map(p => `${p.namespace}/${p.name} (${p.reason})`).join(', '), tab: 'explorer' })
        const pending = pulse.unscheduled.filter(p => p.state === 'starting')
        if (pending.length) out.push({ id: 'unscheduled', severity: 'warning', title: `${plural(pending.length, 'pod')} waiting for a node`, detail: 'No node has room (CPU, memory) or the pods ask for one that does not exist — scale the cluster or lower the requests.', tab: 'explorer' })
        const hot = pulse.nodes.filter(n => (n.cpu ?? 0) >= 90 || (n.memory ?? 0) >= 90)
        if (hot.length) out.push({ id: 'hot', severity: 'warning', title: `${plural(hot.length, 'node')} above 90% CPU or memory`, detail: hot.map(n => `${n.name} (CPU ${n.cpu}%, memory ${n.memory}%)`).slice(0, 3).join(', '), tab: 'explorer' })
    }
    if (incidents.length) {
        const worst = incidents.some(i => i.severity === 'critical') ? 'critical' : 'warning'
        out.push({ id: 'incidents', severity: worst, title: `${plural(incidents.length, 'open incident')}`, detail: incidents.slice(0, 2).map(i => i.message || i.reason).join(' · ').slice(0, 200), href: '/incidents' })
    }
    if (security) {
        const { critical: crit = 0, fixable: fix = 0, images = [] } = security
        if (crit) out.push({ id: 'cves', severity: fix ? 'critical' : 'warning', title: `${plural(crit, 'critical vulnerability', 'critical vulnerabilities')}${fix ? ` — ${fix} fixable by an update` : ''}`, detail: images.slice(0, 3).join(', '), tab: 'security' })
    }
    const badCerts = certs.filter(c => ['expired', 'failing', 'expiring'].includes(c.state))
    if (badCerts.length) out.push({ id: 'certs', severity: badCerts.some(c => c.state !== 'expiring') ? 'critical' : 'warning', title: `${plural(badCerts.length, 'certificate')} need attention`, detail: badCerts.slice(0, 3).map(c => `${c.namespace}/${c.name} (${c.state})`).join(', '), tab: 'certificates' })
    if (explorer?.danger) out.push({ id: 'checks', severity: 'warning', title: `${plural(explorer.danger, 'serious best-practice finding')}`, detail: (explorer.top || []).slice(0, 2).map(t => t.title).join(' · '), tab: 'explorer' })
    return out.sort((a, b) => RANK[a.severity] - RANK[b.severity])
}

// ── Change timeline: what happened on the cluster, newest first ──
/** audit rows, incidents, warning events, security trend points → [{ at, kind, title, detail, tone, by? }] */
// audit rows that are not changes (recorded before the audit trail skipped them): a tab looked at, update checks
export const NOT_A_CHANGE = /badges\/seen|version-check/
export function timelineOf({ audit = [], incidents = [], events = [], trend = [], since = 0 } = {}) {
    const out = []
    for (const a of audit.filter(a => !NOT_A_CHANGE.test(a.action))) out.push({ at: a.at, kind: 'change', tone: a.ok === false ? 'bad' : 'info', title: describeAction(a.action), detail: a.detail || null, by: a.actor?.username || 'KubeEZ' })
    for (const i of incidents) {
        out.push({ at: i.timestamp, kind: 'incident', tone: i.severity === 'critical' ? 'bad' : 'warn', title: `Incident: ${String(i.reason || '').replace(/([a-z])([A-Z])/g, '$1 $2')}`, detail: `${i.namespace ? i.namespace + '/' : ''}${i.target} — ${i.message || ''}`.slice(0, 240) })
        if (['resolved', 'cleared'].includes(i.status) && i.lastSeen) out.push({ at: i.lastSeen, kind: 'resolved', tone: 'good', title: `Resolved: ${i.target}`, detail: i.details || null })
    }
    for (const e of events) out.push({ at: e.at, kind: 'event', tone: 'warn', title: `${e.reason} · ${e.kind} ${e.name}`, detail: `${e.namespace ? e.namespace + ' — ' : ''}${e.message}${e.count > 1 ? ` (×${e.count})` : ''}` })
    for (let i = 1; i < trend.length; i++) {
        const d = (trend[i].critical || 0) - (trend[i - 1].critical || 0)
        if (d) out.push({ at: `${trend[i].d}T00:00:00.000Z`, kind: 'security', tone: d > 0 ? 'bad' : 'good', title: `${d > 0 ? '+' : ''}${d} critical vulnerabilit${Math.abs(d) === 1 ? 'y' : 'ies'}`, detail: `${trend[i].critical || 0} critical, ${trend[i].high || 0} high on ${trend[i].d}` })
    }
    return out.filter(x => x.at && Date.parse(x.at) >= since).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 150)
}

// "security.rescan" / "POST /api/clusters/:id/addons" → readable words
export function describeAction(action) {
    const a = String(action || '')
    const m = /^(GET|POST|PUT|PATCH|DELETE) \/api\/clusters\/:id\/?(.*)$/.exec(a)
    if (m) {
        const verb = { POST: 'Ran', PUT: 'Changed', PATCH: 'Changed', DELETE: 'Removed', GET: 'Read' }[m[1]]
        return `${verb} ${m[2].replace(/:\w+/g, '…').replace(/[/-]/g, ' ').trim() || 'the cluster'}`
    }
    return a.replace(/[._]/g, ' ').replace(/^\w/, c => c.toUpperCase())
}
