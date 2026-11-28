// An upgrade used to save its job object onto the cluster (status "pending",
// mode "upgrade", logs, progress) — the cluster showed "Installing" for good.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempDataDir } from './helpers/server.js'

const DATA = tempDataDir()
process.env.KUBEEZ_DATA_DIR = DATA
process.env.APP_SECRET ||= 'test-secret-test-secret-test-secret-123'
fs.writeFileSync(path.join(DATA, 'clusters.json'), JSON.stringify([
    { id: 'c1', orgId: 'o', clusterName: 'prod', k8sVersion: '1.34.0', version: '1.33.0', status: 'pending', mode: 'upgrade', logs: [], progress: 0, targetVersion: '1.34.0', originalClusterId: 'c1', masterNodes: [{ ip: '10.0.0.1' }] },
    { id: 'c2', orgId: 'o', clusterName: 'broken', k8sVersion: '1.35.0', status: 'failed', mode: 'install', masterNodes: [{ ip: '10.0.0.2' }] },
]))
const { clusterStore } = await import('../src/services/clusterStore.js')
after(() => fs.rmSync(DATA, { recursive: true, force: true }))

test('job leftovers are cleared once; other clusters are left alone', async () => {
    assert.equal(await clusterStore.repairJobLeftovers(), 1)
    const [c1, c2] = JSON.parse(fs.readFileSync(path.join(DATA, 'clusters.json'), 'utf8'))
    assert.equal(c1.status, 'healthy'); assert.equal(c1.version, '1.34.0')
    for (const k of ['logs', 'progress', 'targetVersion', 'originalClusterId', 'mode']) assert.equal(k in c1, false, k)
    assert.deepEqual([c2.status, c2.mode], ['failed', 'install'])
    assert.equal(await clusterStore.repairJobLeftovers(), 0, 'nothing left to do')
})
