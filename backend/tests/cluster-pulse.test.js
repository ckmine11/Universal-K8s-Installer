// Cluster Pulse: the live node / pod map, the weather, Today's focus and the Change timeline
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePulse, podRisk, withCves, podState, weatherOf, focusItems, timelineOf, describeAction, cores, bytes, recordSample, samplesOf, PULSE_SCRIPT } from '../src/services/clusterPulse.js'

const T = (...f) => f.join('\t')
const OUT = [
    '==PU:NODES==',
    T('cp-1', 'True', '4', '16301204Ki', 'v1.34.1'),
    T('worker-1', 'False', '3800m', '8Gi', 'v1.34.1'),
    '==PU:CP==', 'node/cp-1',
    '==PU:TOP==', 'cp-1   420m   10%   3000Mi   19%', 'worker-1  3700m  97%  7000Mi  91%',
    '==PU:PODS==',
    T('kube-system', 'coredns-1', 'cp-1', 'Running', 'true', '0', '', 'ReplicaSet', '2026-12-01T00:00:00Z'),
    T('shop', 'web-1', 'worker-1', 'Running', 'true false', '3 9', 'CrashLoopBackOff', 'ReplicaSet', ''),
    T('shop', 'web-2', '', 'Pending', '', '', '', 'ReplicaSet', ''),
    T('shop', 'job-1', 'worker-1', 'Succeeded', 'false', '0', '', 'Job', ''),
    T('team-b', 'api-1', 'worker-1', 'Running', 'false', '0', 'ContainerCreating', 'ReplicaSet', ''),
    '==PU:EVENTS==',
    T('2026-12-04T10:00:00Z', 'shop', 'Pod', 'web-1', 'BackOff', '12', 'Back-off restarting failed container'),
    T('2026-12-04T11:00:00Z', 'team-b', 'Pod', 'api-1', 'FailedMount', '1', 'MountVolume failed'),
    T('', 'x', 'Pod', 'y', 'Bad', '1', 'no time'),
    '==PU:END=='
].join('\n')

test('the script reads nodes, control-plane, top, pods and warning events, and ends with a marker', () => {
    for (const s of ['==PU:NODES==', '==PU:CP==', '==PU:TOP==', '==PU:PODS==', '==PU:EVENTS==', '==PU:END==', 'type=Warning', 'kubectl top nodes']) assert.ok(PULSE_SCRIPT.includes(s), s)
})

test('units: CPU cores and memory bytes', () => {
    assert.equal(cores('3800m'), 3.8); assert.equal(cores('4'), 4)
    assert.equal(bytes('8Gi'), 8 * 2 ** 30); assert.equal(bytes('16301204Ki'), 16301204 * 1024); assert.equal(bytes('x'), 0)
})

test('pod states: running, starting, crashing (with the reason), done', () => {
    assert.equal(podState('Running', 'true true', '').state, 'running')
    assert.deepEqual(podState('Running', 'true false', 'CrashLoopBackOff'), { state: 'crashing', reason: 'CrashLoopBackOff' })
    assert.deepEqual(podState('Pending', '', 'ImagePullBackOff'), { state: 'crashing', reason: 'ImagePullBackOff' })
    assert.equal(podState('Failed', '', '').state, 'crashing')
    assert.deepEqual(podState('Running', 'false', 'ContainerCreating'), { state: 'starting', reason: 'ContainerCreating' })
    assert.equal(podState('Succeeded', '', '').state, 'done')
})

test('pulse: nodes with use and pods, unscheduled pods, counts, newest events first', () => {
    const p = parsePulse(OUT)
    assert.equal(p.ok, true); assert.equal(p.metrics, true)
    const [cp, w] = p.nodes
    assert.deepEqual([cp.name, cp.ready, cp.controlPlane, cp.cpu, cp.memory, cp.capacity.cores], ['cp-1', true, true, 10, 19, 4])
    assert.deepEqual([w.ready, w.controlPlane, w.cpu, w.memory, w.capacity.cores, w.capacity.memoryGi], [false, false, 97, 91, 3.8, 8])
    assert.equal(w.pods[0].name, 'web-1'); assert.equal(w.pods[0].restarts, 12)   // crashing first
    assert.deepEqual(p.unscheduled.map(x => x.name), ['web-2'])
    assert.deepEqual(p.counts, { running: 1, starting: 2, crashing: 1, done: 1, restarts: 12, hidden: 0 })
    assert.deepEqual(p.events.map(e => e.name), ['api-1', 'web-1'])
    assert.equal(p.events[1].count, 12)
})

test('pulse: members limited to namespaces see only their pods and events', () => {
    const p = parsePulse(OUT, { match: (ns) => ns === 'shop' })
    assert.equal(p.counts.hidden, 2)
    assert.ok(p.nodes.flatMap(n => n.pods).every(x => x.namespace === 'shop'))
    assert.deepEqual(p.events.map(e => e.namespace), ['shop'])
})

test('pulse: an unfinished read is not ok; no metrics-server → no use numbers', () => {
    assert.equal(parsePulse('==PU:NODES==\n').ok, false)
    const p = parsePulse(OUT.replace(/==PU:TOP==[\s\S]*?==PU:PODS==/, '==PU:TOP==\n==PU:PODS=='))
    assert.equal(p.metrics, false); assert.equal(p.nodes[0].cpu, null)
})

test('weather: storm for a node down, rain for crashing pods, cloudy, clear', () => {
    const p = parsePulse(OUT)
    assert.equal(weatherOf(p).kind, 'storm')
    const up = { ...p, nodes: p.nodes.map(n => ({ ...n, ready: true, cpu: 20, memory: 20 })) }
    assert.equal(weatherOf(up).kind, 'rain')
    assert.equal(weatherOf({ ...up, counts: { ...up.counts, crashing: 0 } }).kind, 'cloudy')
    assert.equal(weatherOf({ ...up, counts: { running: 5, starting: 0, crashing: 0 } }).kind, 'clear')
    assert.equal(weatherOf({ ...up, counts: { running: 5, starting: 0, crashing: 0 } }, { critical: 2 }).kind, 'cloudy')
    assert.equal(weatherOf({ ...up, counts: { running: 5, starting: 0, crashing: 0 } }, { incidents: 3 }).kind, 'storm')
    assert.equal(weatherOf(null).kind, 'unknown')
})

test('focus: the most urgent first, each with where to fix it', () => {
    const items = focusItems({
        pulse: parsePulse(OUT),
        incidents: [{ severity: 'warning', message: 'Disk 91% full', reason: 'DiskPressure' }],
        security: { critical: 8, fixable: 3, images: ['nginx:1.25'] },
        certs: [{ namespace: 'shop', name: 'web-tls', state: 'expiring' }, { namespace: 'shop', name: 'ok', state: 'ok' }],
        explorer: { danger: 2, top: [{ title: 'Privileged container' }] }
    })
    const ids = items.map(i => i.id)
    assert.deepEqual(ids.slice(0, 3), ['nodes', 'crashing', 'cves'])
    assert.ok(ids.includes('unscheduled') && ids.includes('hot') && ids.includes('incidents') && ids.includes('certs') && ids.includes('checks'))
    assert.match(items.find(i => i.id === 'cves').title, /8 critical vulnerabilities — 3 fixable/)
    assert.equal(items.find(i => i.id === 'certs').severity, 'warning')
    assert.ok(items.every(i => i.tab || i.href))
    assert.deepEqual(focusItems({}), [])
})

test('timeline: changes, incidents (and their end), events and security changes, newest first', () => {
    const items = timelineOf({
        audit: [{ at: '2026-12-04T09:00:00Z', action: 'security.rescan', actor: { username: 'ck' }, detail: 'whole cluster', ok: true }],
        incidents: [{ timestamp: '2026-12-03T08:00:00Z', lastSeen: '2026-12-03T09:00:00Z', status: 'resolved', reason: 'CrashLoopBackOff', target: 'web', namespace: 'shop', severity: 'critical', message: 'crashing' }],
        events: parsePulse(OUT).events,
        trend: [{ d: '2026-12-02', critical: 10, high: 4 }, { d: '2026-12-03', critical: 8, high: 4 }, { d: '2026-12-04', critical: 8, high: 5 }],
        since: Date.parse('2026-12-01T00:00:00Z')
    })
    assert.deepEqual(items.map(i => i.kind), ['event', 'event', 'change', 'resolved', 'incident', 'security'])
    assert.equal(items[2].by, 'ck'); assert.equal(items[2].title, 'Security rescan')
    assert.equal(items[4].title, 'Incident: Crash Loop Back Off')
    assert.equal(items[5].tone, 'good'); assert.match(items[5].title, /^-2 critical/)
    assert.equal(timelineOf({ events: parsePulse(OUT).events, since: Date.parse('2026-12-04T10:30:00Z') }).length, 1)
})

test('readable actions', () => {
    assert.equal(describeAction('POST /api/clusters/:id/addons'), 'Ran addons')
    assert.equal(describeAction('DELETE /api/clusters/:id/helm/releases/:ns/:name'), 'Removed helm releases … …')
    assert.equal(describeAction('cluster.upgrade'), 'Cluster upgrade')
})

test('heartbeat samples: averages, at most one per 20 s', () => {
    const p = parsePulse(OUT)
    recordSample('c-test', p, 1000); recordSample('c-test', p, 5000); recordSample('c-test', p, 30000)
    const s = samplesOf('c-test')
    assert.equal(s.length, 2)
    assert.deepEqual([s[0].cpu, s[0].memory, s[0].crashing], [54, 55, 1])
})

test('timeline: looking at a tab or an update check is not a change', () => {
    const items = timelineOf({ audit: [
        { at: '2026-12-04T09:00:00Z', action: 'POST /api/clusters/:id/badges/seen', actor: { username: 'ck' } },
        { at: '2026-12-04T09:01:00Z', action: 'POST /api/clusters/:id/explorer/api/version-check/browser', actor: { username: 'ck' } },
        { at: '2026-12-04T09:02:00Z', action: 'cluster.upgrade', actor: { username: 'ck' } }
    ], since: 0 })
    assert.deepEqual(items.map(i => i.title), ['Cluster upgrade'])
})

test('bay data: requests per pod and per node, allocatable pods, images, risk', () => {
    const out = [
        '==PU:NODES==', T('n1', 'True', '4', '8Gi', 'v1.34.1', '110'),
        '==PU:CP==', '==PU:TOP==',
        '==PU:PODS==',
        T('shop', 'web-1', 'n1', 'Running', 'true true', '0 0', '', 'ReplicaSet', '', '250m 100m', '256Mi 1Gi', 'nginx:1.25 docker.io/library/redis:7', 'web-7d9'),
        T('shop', 'bad-1', 'n1', 'Running', 'false', '9', 'CrashLoopBackOff', 'ReplicaSet', '', '', '', 'ghcr.io/x/bad:1', 'bad-5c'),
        T('shop', 'job-1', 'n1', 'Succeeded', 'false', '0', '', 'Job', '', '2', '4Gi', 'busybox', 'job'),
        '==PU:EVENTS==', '==PU:END=='
    ].join('\n')
    const p = parsePulse(out)
    const [n] = p.nodes
    assert.equal(n.maxPods, 110)
    assert.deepEqual(n.requested, { cores: 0.35, memoryGi: 1.3 })   // the finished job does not count
    const web = n.pods.find(x => x.name === 'web-1'), bad = n.pods.find(x => x.name === 'bad-1')
    assert.deepEqual(web.requests, { cpu: 0.35, memoryMi: 1280 })
    assert.deepEqual(web.images, ['nginx:1.25', 'docker.io/library/redis:7'])
    assert.equal(web.ownerName, 'web-7d9')
    assert.equal(web.risk, 0)
    assert.equal(bad.risk, 70 + 18 + 10)   // crashing, 9 restarts, no requests
    withCves(p, new Map([['nginx:1.25', 1], ['redis:7', 2]]))
    assert.equal(web.cves, 3); assert.equal(web.risk, 30)
    assert.equal(podRisk({ state: 'crashing', restarts: 50, cves: 9 }), 100)
})

test('CVE chips: distinct critical CVEs per image from the newest report of each workload only', async () => {
    const { criticalByImage } = await import('../src/services/security.js')
    const rep = (name, at, ids) => ({ namespace: 'ingress', kind: 'ReplicaSet', name, container: 'c', image: 'registry.k8s.io/ingress:v1', updatedAt: at, vulns: ids.map(([id, pkg]) => ({ id, pkg, severity: 'CRITICAL' })) })
    const m = criticalByImage({ reports: [
        rep('ctrl', '2026-12-01T00:00:00Z', [['CVE-OLD', 'a']]),                       // older report of the same workload
        rep('ctrl', '2026-12-04T00:00:00Z', [['CVE-1', 'stdlib'], ['CVE-1', 'stdlib2']])   // one CVE in two packages
    ] })
    assert.deepEqual([...m.get('registry.k8s.io/ingress:v1')], ['CVE-1'])
})

test('a CVE rated high in one image and critical in another counts as critical', async () => {
    const { summarizeSecurity } = await import('../src/services/security.js')
    const r = (name, image, sev) => ({ namespace: 'ns', kind: 'ReplicaSet', name, container: 'c', image, updatedAt: '2026-12-04T00:00:00Z', counts: {}, vulns: [{ id: 'CVE-2026-111497', pkg: 'brotli-libs', severity: sev }], more: [] })
    const s = summarizeSecurity({ reports: [r('a', 'img-a', 'HIGH'), r('b', 'img-b', 'CRITICAL')], audits: [] }, { maxCves: Infinity })
    assert.equal(s.cves.find(c => c.id === 'CVE-2026-111497').severity, 'CRITICAL')
})
