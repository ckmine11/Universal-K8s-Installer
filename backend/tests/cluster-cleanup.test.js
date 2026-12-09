// A deleted cluster leaves nothing behind: its incidents (open ones too), environments,
// previews, schedules, freezes, compliance reports, security history, CVE alerts, backup
// settings, badges … — removed right after the delete and, for clusters deleted before,
// by the sweep at start. The audit trail and what belongs to live clusters stay.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempDataDir } from './helpers/server.js'

const DATA = tempDataDir()
process.env.KUBEEZ_DATA_DIR = DATA
process.env.APP_SECRET = 'test-secret'
const put = (name, v) => fs.writeFileSync(path.join(DATA, name), JSON.stringify(v))
const get = (name) => JSON.parse(fs.readFileSync(path.join(DATA, name), 'utf8'))
const now = new Date().toISOString()
const soon = new Date(Date.now() + 3600e3).toISOString()

// what a server holds after "gone" was deleted by a version without the cleanup
put('clusters.json', [{ id: 'live', clusterName: 'k8s-live', orgId: 'o1', masterNodes: [], workerNodes: [] }])
put('incidents.json', [
    { id: 'i1', clusterId: 'gone', clusterName: 'k8s-prod', status: 'unresolved', timestamp: now, lastSeen: now, orgId: 'o1' },
    { id: 'i2', clusterId: 'gone', clusterName: 'k8s-prod', status: 'resolved', timestamp: now, lastSeen: now, orgId: 'o1' },
    { id: 'i3', clusterId: 'live', clusterName: 'k8s-live', status: 'unresolved', timestamp: now, lastSeen: now, orgId: 'o1' },
    { id: 'i4', status: 'unresolved', type: 'agent_offline', timestamp: now, lastSeen: now, orgId: 'o1' }
])
put('delivery.json', { o1: {
    environments: [{ id: 'e1', name: 'prod', clusterId: 'gone', namespace: 'app' }, { id: 'e2', name: 'live', clusterId: 'live', namespace: 'app' }],
    previews: [{ id: 'p1', clusterId: 'gone' }, { id: 'p2', clusterId: 'live' }],
    chatDeploy: [{ id: 'c1', envId: 'e1' }, { id: 'c2', envId: 'e2' }],
    hibernateSchedules: [{ id: 'h1', clusterId: 'gone', namespace: 'app' }, { id: 'h2', clusterId: 'live', namespace: 'app' }],
    freezes: [
        { id: 'f-only-gone', clusterIds: ['gone'], from: now, until: soon },
        { id: 'f-both', clusterIds: ['gone', 'live'], from: now, until: soon },
        { id: 'f-all', clusterIds: [], from: now, until: soon }
    ]
} })
put('compliance.json', { orgs: {}, reports: { gone: [{ id: 'r1' }], live: [{ id: 'r2' }] } })
put('volume-backups.json', { gone: { enabled: true }, live: { enabled: true } })
put('security-trend.json', { gone: [{ d: '2026-12-01' }], live: [{ d: '2026-12-01' }] })
put('security-settings.json', { gone: { trivy: {} }, live: { trivy: {} } })
put('cve-alerts.json', { gone: ['CVE-1'], live: ['CVE-2'] })
put('badge-seen.json', { u1: { gone: { security: ['a'] }, live: { security: ['b'] } } })
put('healing.json', { o1: { policies: {}, maintenance: { gone: { until: soon }, live: { until: soon } }, mutes: {} } })
put('lead-times.json', { o1: [{ clusterId: 'gone', sha: 'a' }, { clusterId: 'live', sha: 'b' }] })
put('offsite.json', { o1: { bucket: 'b', lastSync: { gone: { ok: true }, live: { ok: true } } } })
put('namespace-access.json', { gone: { at: 1 }, live: { at: 1 } })
put('addon-settings.json', { gone: { ingress: {} }, live: { ingress: {} }, 'install-in-progress': { ingress: {} } })

const { sweepDeletedClusters, forgetCluster } = await import('../src/services/clusterCleanup.js')
const { incidentDetector } = await import('../src/services/incidentDetector.js')
const { clusterStore } = await import('../src/services/clusterStore.js')

after(() => fs.rmSync(DATA, { recursive: true, force: true }))

test('sweep at start: what deleted clusters left is removed, live clusters keep theirs', async () => {
    const out = await sweepDeletedClusters()
    assert.ok(out.incidents === 2 && out.delivery > 0 && out.compliance === 1, JSON.stringify(out))

    assert.deepEqual(incidentDetector.getIncidents().map(i => i.id).sort(), ['i3', 'i4'], 'no incident of the deleted cluster, open or closed; other incidents stay')

    const d = get('delivery.json').o1
    assert.deepEqual(d.environments.map(e => e.id), ['e2'])
    assert.deepEqual(d.previews.map(p => p.id), ['p2'])
    assert.deepEqual(d.chatDeploy.map(c => c.id), ['c2'], 'chat-deploy rules of a removed environment go too')
    assert.deepEqual(d.hibernateSchedules.map(s => s.id), ['h2'])
    assert.deepEqual(d.freezes.map(f => [f.id, f.clusterIds]), [['f-both', ['live']], ['f-all', []]],
        'a freeze of only deleted clusters is removed (emptied it would freeze every cluster)')

    assert.deepEqual(Object.keys(get('compliance.json').reports), ['live'])
    for (const f of ['volume-backups.json', 'security-trend.json', 'security-settings.json', 'cve-alerts.json', 'namespace-access.json'])
        assert.deepEqual(Object.keys(get(f)), ['live'], f)
    assert.deepEqual(Object.keys(get('badge-seen.json').u1), ['live'])
    assert.deepEqual(Object.keys(get('healing.json').o1.maintenance), ['live'])
    assert.deepEqual(get('lead-times.json').o1.map(x => x.clusterId), ['live'])
    assert.deepEqual(Object.keys(get('offsite.json').o1.lastSync), ['live'])
    assert.deepEqual(Object.keys(get('addon-settings.json')).sort(), ['gone', 'install-in-progress', 'live'],
        'add-on settings are not swept: a running install writes them before its cluster is saved')

    await new Promise(r => setTimeout(r, 1300))   // incidents are written a second later
    assert.deepEqual(get('incidents.json').map(i => i.id).sort(), ['i3', 'i4'])
})

test('delete: forgetCluster removes everything of that cluster, add-on settings included', async () => {
    const out = await forgetCluster('live')
    assert.ok(out.incidents === 1 && out.addonSettings === 1, JSON.stringify(out))
    assert.deepEqual(incidentDetector.getIncidents().map(i => i.id), ['i4'])
    const d = get('delivery.json').o1
    assert.equal(d.environments.length + d.previews.length + d.chatDeploy.length + d.hibernateSchedules.length, 0)
    assert.deepEqual(d.freezes.map(f => f.id), ['f-all'], 'a freeze over every cluster stays')
    assert.deepEqual(Object.keys(get('addon-settings.json')).sort(), ['gone', 'install-in-progress'])
    assert.deepEqual(await forgetCluster(''), {})
})

test('sweep is skipped when clusters.json cannot be read (never "every cluster was deleted")', async () => {
    put('incidents.json', [])
    put('volume-backups.json', { other: { enabled: true } })
    fs.writeFileSync(path.join(DATA, 'clusters.json'), '{ not json')
    assert.equal(await clusterStore.liveIds(), null)
    assert.equal(await sweepDeletedClusters(), null)
    fs.rmSync(path.join(DATA, 'clusters.json'))
    assert.equal(await sweepDeletedClusters(), null, 'missing file: skipped too')
    assert.deepEqual(Object.keys(get('volume-backups.json')), ['other'])
})
