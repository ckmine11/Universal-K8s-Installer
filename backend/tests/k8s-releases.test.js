// New Kubernetes versions found upstream: offered in the wizard and Upgrade,
// newest patch for upgrades, one alert per cluster and version.
import { test, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempDataDir } from './helpers/server.js'

const DATA = tempDataDir()
process.env.KUBEEZ_DATA_DIR = DATA
process.env.APP_SECRET ||= 'test-secret-test-secret-test-secret-123'
fs.writeFileSync(path.join(DATA, 'clusters.json'), JSON.stringify([
    { id: 'old', orgId: 'o1', clusterName: 'prod', k8sVersion: '1.34.0', status: 'healthy', masterNodes: [{ ip: '10.0.0.1' }] },
    { id: 'top', orgId: 'o1', clusterName: 'edge', k8sVersion: '1.37.0', status: 'healthy', masterNodes: [{ ip: '10.0.0.2' }] },
    { id: 'eks', orgId: 'o1', clusterName: 'eks', k8sVersion: '1.33.0', access: { mode: 'direct' }, masterNodes: [] },
]))
const { k8sReleases, BUILTIN_LATEST_MINOR } = await import('../src/services/k8sReleases.js')
const { notifier } = await import('../src/services/notifier.js')
const { EVENTS } = await import('../src/services/notificationStore.js')
after(() => fs.rmSync(DATA, { recursive: true, force: true }))

// upstream: stable-1.N.txt per minor, and which pkgs.k8s.io repositories exist
const upstream = (stable, repos = []) => async (url) => {
    let m = /stable-1\.(\d+)\.txt$/.exec(url)
    if (m) { if (stable[m[1]]) return `${stable[m[1]]}\n`; throw new Error('HTTP 404') }
    m = /stable:\/v1\.(\d+)\/deb\/Release$/.exec(url)
    if (m && (Number(m[1]) <= BUILTIN_LATEST_MINOR || repos.includes(Number(m[1])))) return 'Origin: obs://build.opensuse.org'
    throw new Error('HTTP 403')
}

describe('Kubernetes releases', () => {
    test('built in until the first check: 1.27–1.37, newest three supported', () => {
        const v = k8sReleases.versions()
        assert.deepEqual([v[0].value, v.at(-1).value, v.length], ['1.37.0', '1.27.0', 11])
        assert.deepEqual(v.filter(x => x.status === 'supported').map(x => x.minor), [37, 36, 35])
        assert.deepEqual(k8sReleases.upgradeOptions('1.34.0'), [{ version: '1.35.0', kind: 'minor' }], 'no patch known yet')
    })

    test('newest patches are found; a beta of the next minor is not offered', async () => {
        await k8sReleases.checkNow(upstream({ 34: 'v1.34.9', 35: 'v1.35.12', 37: 'v1.37.3', 38: 'v1.38.0-beta.0' }))
        assert.equal(k8sReleases.latestMinor(), 37)
        assert.equal(k8sReleases.versions()[0].latest, '1.37.3')
        // an upgrade installs the exact version: the newest patch, and fixes for the current minor
        assert.deepEqual(k8sReleases.upgradeOptions('1.34.0'), [{ version: '1.35.12', kind: 'minor' }, { version: '1.34.9', kind: 'patch' }])
        assert.deepEqual(k8sReleases.upgradeOptions('1.37.3'), [], 'up to date')
        assert.deepEqual(k8sReleases.upgradeOptions('garbage'), [])
    })

    test('a released minor needs its packages too; then it is offered as Latest and New', async () => {
        await k8sReleases.checkNow(upstream({ 37: 'v1.37.3', 38: 'v1.38.0' }))
        assert.equal(k8sReleases.latestMinor(), 37, 'no pkgs.k8s.io repository yet')
        await k8sReleases.checkNow(upstream({ 37: 'v1.37.4', 38: 'v1.38.1' }, [38]))
        assert.equal(k8sReleases.latestMinor(), 38)
        const [top, second, third] = k8sReleases.versions()
        assert.deepEqual([top.value, top.latest, top.badge, top.isNew], ['1.38.0', '1.38.1', 'Latest', true])
        assert.equal(third.badge, 'Stable'); assert.equal(second.isNew, false)
        assert.equal(k8sReleases.versions().find(v => v.minor === 35).status, 'eol', 'support moves on')
        assert.deepEqual(k8sReleases.upgradeOptions('1.37.0').map(o => o.version), ['1.38.1', '1.37.4'])
    })

    test('upstream unreachable (air-gapped): what was known stays', async () => {
        const d = await k8sReleases.checkNow(async () => { throw new Error('ENOTFOUND') })
        assert.equal(d.error, 'dl.k8s.io could not be reached')
        assert.equal(k8sReleases.latestMinor(), 38)
    })

    test('one alert per cluster and version; connected clusters are left out', async () => {
        assert.ok(EVENTS.k8s_update, 'listed under Alerts')
        const sent = []
        const orig = notifier.emit
        notifier.emit = (orgId, ev) => sent.push({ orgId, ...ev })
        try {
            assert.equal(await k8sReleases.announce(), 2)
            assert.deepEqual(sent.map(e => e.clusterId).sort(), ['old', 'top'])
            const prod = sent.find(e => e.clusterId === 'old')
            assert.equal(prod.type, 'k8s_update'); assert.equal(prod.title, 'Kubernetes 1.35.12 is available for prod')
            assert.equal(sent.find(e => e.clusterId === 'top').title, 'Kubernetes 1.38.1 is available for edge')
            assert.equal(await k8sReleases.announce(), 0, 'not again for the same version')
            await k8sReleases.checkNow(upstream({ 35: 'v1.35.13', 37: 'v1.37.4', 38: 'v1.38.1' }, [38]))
            assert.equal(await k8sReleases.announce(), 1, 'a newer patch is news again')
        } finally { notifier.emit = orig }
    })
})
