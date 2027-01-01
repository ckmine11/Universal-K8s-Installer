// Clusters, Incidents, Compliance and Fleet: regressions found in the full check.
import { test, describe, after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { tempDataDir, startServer, client } from './helpers/server.js'

const DATA = tempDataDir()
process.env.KUBEEZ_DATA_DIR = DATA
process.env.APP_SECRET = 'test-secret'
const { incidentDetector, analyzePods } = await import('../src/services/incidentDetector.js')
const { remediationEngine } = await import('../src/services/remediationEngine.js')
const { healingPolicyStore } = await import('../src/services/healingPolicyStore.js')
const { installationManager } = await import('../src/services/installationManager.js')
const { automationEngine } = await import('../src/services/automationEngine.js')
const { clusterStore } = await import('../src/services/clusterStore.js')
const { parseCerts, fixNtp } = await import('../src/services/complianceScanner.js')
const { complianceStore, complianceJobs } = await import('../src/services/complianceService.js')
const { evaluateControls } = await import('../src/config/compliance.js')
const { fleetView } = await import('../src/services/ai/fleet.js')
const { fleetFor } = await import('../src/services/ai/insights.js')
after(() => fs.rmSync(DATA, { recursive: true, force: true }))

const tick = (ms = 20) => new Promise(r => setTimeout(r, ms))
const dispatched = []
remediationEngine.handleAnomaly = async (c, e, inc) => { dispatched.push(inc.reason) }
const mk = (id, extra = {}) => ({ id, clusterName: id, orgId: 'o1', ownerId: 'u1', k8sVersion: '1.36.0', networkPlugin: 'calico', status: 'healthy', addons: { monitoring: true }, masterNodes: [{ ip: `10.1.${id.length}.1`, username: 'root', password: 'pw1' }], workerNodes: [], ...extra })
const saved = async (id) => (await clusterStore.getClusters()).find(c => c.id === id)

describe('incidents', () => {
    test('a cluster removed while it is being read: nothing crashes, nothing is recorded', async () => {
        const c = mk('gone')
        let answer
        incidentDetector.watched.set(c.id, c)
        incidentDetector.streams.set(c.id, { ssh: { execCommand: () => new Promise(r => { answer = r }) }, timers: [], failCount: 0, cluster: c })
        const poll = incidentDetector._pollNodes(c.id)
        incidentDetector.stopWatching(c.id)
        answer({ code: 0, stdout: JSON.stringify({ items: [{ metadata: { name: 'n1' }, status: { conditions: [{ type: 'Ready', status: 'False' }] } }] }) })
        await poll
        assert.equal(incidentDetector.incidents.filter(i => i.clusterId === 'gone').length, 0)
    })

    test('stopped while connecting: the connection is closed and no watcher is left behind', async () => {
        const real = incidentDetector.automationEngine
        let connected, closed = 0
        incidentDetector.automationEngine = { connectSSH: () => new Promise(r => { connected = r }) }
        const c = mk('race')
        const start = incidentDetector.startWatching(c)
        incidentDetector.stopWatching(c.id)
        connected({ execCommand: async () => ({ code: 1, stdout: '' }), dispose: () => closed++ })
        await start
        assert.equal(closed, 1); assert.equal(incidentDetector.streams.has(c.id), false); assert.equal(incidentDetector.watched.has(c.id), false)
        incidentDetector.automationEngine = real
    })

    test('polls of an old connection do not schedule reconnects over the new one', async () => {
        const c = mk('old')
        incidentDetector.watched.set(c.id, c)
        let fail
        const old = { ssh: { execCommand: () => new Promise((_, rej) => { fail = rej }) }, timers: [], failCount: 9, cluster: c }
        incidentDetector.streams.set(c.id, old)
        const poll = incidentDetector._pollNodes(c.id)
        const fresh = { ssh: {}, timers: [], failCount: 0, cluster: c }
        incidentDetector.streams.set(c.id, fresh)
        fail(new Error('closed')); await poll
        assert.equal(incidentDetector.streams.get(c.id), fresh)
        incidentDetector.stopWatching(c.id)
    })

    test('a consequence that outlives its cause becomes a problem of its own', () => {
        const c = mk('cause')
        incidentDetector._createIncident(c, { reason: 'NodeNotReady', target: 'w1', nodeName: 'w1', message: 'down' })
        const pod = { reason: 'CrashLoopBackOff', target: 'web-1', namespace: 'shop', nodeName: 'w1', message: 'crash' }
        incidentDetector._createIncident(c, pod)
        const find = (r) => incidentDetector.incidents.find(i => i.clusterId === 'cause' && i.reason === r)
        assert.equal(find('CrashLoopBackOff').causedBy, find('NodeNotReady').id)
        incidentDetector._clearGone(c, new Set(['NodeNotReady']), new Set())
        dispatched.length = 0
        incidentDetector._createIncident(c, pod)
        assert.ok(find('CrashLoopBackOff').causedBy, 'some minutes to recover first')
        find('NodeNotReady').closedAt = new Date(Date.now() - 6 * 60e3).toISOString()
        find('CrashLoopBackOff').timestamp = new Date(Date.now() - 20 * 60e3).toISOString()
        incidentDetector._createIncident(c, pod)
        assert.equal(find('CrashLoopBackOff').causedBy, null)
        assert.deepEqual(dispatched, ['CrashLoopBackOff'], 'and it is fixed like any other')
    })

    test('"Open now" counts a problem that started more than a week ago', () => {
        incidentDetector._createIncident(mk('week', { orgId: 'oweek' }), { reason: 'PVCPending', target: 'data', namespace: 'a', message: 'x' })
        incidentDetector.incidents.find(i => i.clusterId === 'week').timestamp = new Date(Date.now() - 9 * 86400e3).toISOString()
        const s = incidentDetector.getStats(i => i.orgId === 'oweek')
        assert.equal(s.open.total, 1); assert.equal(s.perCluster[0].open, 1)
    })

    test('the limit is per workspace: closed ones leave first, open ones never', () => {
        const other = mk('small', { orgId: 'osmall' }), big = mk('big', { orgId: 'obig' })
        incidentDetector._createIncident(other, { reason: 'PVCPending', target: 'keep', namespace: 'a', message: 'x' })
        for (let i = 0; i < 510; i++) incidentDetector._createIncident(big, { reason: 'JobFailed', target: `j${i}`, namespace: 'a', message: 'x' })
        const count = (org) => incidentDetector.incidents.filter(i => i.orgId === org)
        assert.equal(count('osmall').length, 1)
        assert.equal(count('obig').length, 500)
        assert.ok(count('obig').some(i => i.target === 'j0'), 'the oldest open one is still there')
        count('obig').find(i => i.target === 'j0').status = 'cleared'
        incidentDetector._createIncident(big, { reason: 'JobFailed', target: 'new', namespace: 'a', message: 'x' })
        assert.ok(count('obig').some(i => i.target === 'new')); assert.ok(!count('obig').some(i => i.target === 'j0'))
        incidentDetector.incidents = incidentDetector.incidents.filter(i => i.orgId !== 'obig')
    })

    test('a pod stuck in an init container says why; a type turned off is not "went away"', () => {
        const old = new Date(Date.now() - 30 * 60e3).toISOString()
        const [f] = analyzePods({ items: [{ metadata: { name: 'p', namespace: 'a', creationTimestamp: old }, status: { phase: 'Pending', initContainerStatuses: [{ name: 'migrate', state: { waiting: { reason: 'CrashLoopBackOff', message: 'back-off' } } }] } }] })
        assert.match(f.message, /migrate: CrashLoopBackOff \(back-off\)/)
        const c = mk('off', { orgId: 'ooff' })
        incidentDetector._createIncident(c, { reason: 'DiskPressure', target: 'w9', message: 'x' })
        healingPolicyStore.savePolicies('ooff', { DiskPressure: 'off' })
        incidentDetector._clearGone(c, new Set(['DiskPressure']), new Set())
        assert.match(incidentDetector.incidents.find(i => i.clusterId === 'off').details, /turned off/)
    })
})

describe('cluster jobs', () => {
    const job = (id, extra) => installationManager.installations.set(id, { id, status: 'running', logs: [], orgId: 'o1', ownerId: 'u2', clusterName: 'x', k8sVersion: '1.36.0', masterNodes: [], workerNodes: [], addons: {}, ...extra })

    test('a failed or cancelled upgrade only changes the state of the saved cluster', async () => {
        await clusterStore.saveCluster(mk('up1', { masterNodes: [{ ip: '10.2.0.1', username: 'root', password: 'pw1' }] }))
        job('ju1', { mode: 'upgrade', originalClusterId: 'up1', targetVersion: '1.37.0', clusterName: 'wrong', addons: {} })
        installationManager.failInstallation('ju1', new Error('boom')); await tick(60)
        let c = await saved('up1')
        assert.deepEqual([c.status, c.mode, c.clusterName, c.ownerId, c.masterNodes[0].password], ['failed', 'upgrade', 'up1', 'u1', 'pw1'])
        assert.deepEqual(c.addons, { monitoring: true })
        // and a later successful one clears it all
        job('ju2', { mode: 'upgrade', originalClusterId: 'up1', targetVersion: '1.37.0', clusterName: 'up1', ownerId: 'u1', addons: c.addons, masterNodes: c.masterNodes })
        await installationManager.completeInstallation('ju2', { simulationMode: true })
        c = await saved('up1')
        assert.deepEqual([c.status, c.mode, c.error, c.k8sVersion], ['healthy', undefined, undefined, '1.37.0'])
    })

    test('failed "Add nodes": same cluster id, name and add-ons; the new node waits for a retry; success merges it', async () => {
        await clusterStore.saveCluster(mk('sc1', { masterNodes: [{ ip: '10.3.0.1', username: 'root', password: 'pw1' }], workerNodes: [{ ip: '10.3.0.2', username: 'root', password: 'pw2' }] }))
        const nodes = { masterNodes: [{ ip: '10.3.0.1', username: 'root', password: 'pw1' }], workerNodes: [{ ip: '10.3.0.3', username: 'root', password: 'pw3' }] }
        job('js1', { mode: 'scale', originalClusterId: 'sc1', ...nodes })
        assert.equal(installationManager.runningJobFor('sc1')?.id, 'js1')
        installationManager.failInstallation('js1', new Error('join failed')); await tick(60)
        let c = await saved('sc1')
        assert.ok(c, 'the cluster keeps its id'); assert.equal(await saved('js1'), undefined)
        assert.deepEqual(c.addons, { monitoring: true })
        assert.deepEqual(c.workerNodes.map(n => [n.ip, n.password, !!n.notJoined]), [['10.3.0.2', 'pw2', false], ['10.3.0.3', 'pw3', true]])
        assert.equal(JSON.stringify(JSON.parse(fs.readFileSync(path.join(DATA, 'clusters.json')))).includes('"pw3"'), false, 'stored encrypted')
        job('js2', { mode: 'scale', originalClusterId: 'sc1', ...nodes })
        await installationManager.completeInstallation('js2', { simulationMode: true })
        c = await saved('sc1')
        assert.deepEqual([c.status, c.ownerId, c.workerNodes.length, c.workerNodes.some(n => n.notJoined)], ['healthy', 'u1', 2, false])
        assert.deepEqual(c.addons, { monitoring: true })
    })

    test('cancel: an add-on job leaves the cluster alone; a finished job cannot be cancelled', async () => {
        await clusterStore.saveCluster(mk('ca1', { masterNodes: [{ ip: '10.4.0.1', username: 'root' }] }))
        job('jc1', { mode: 'addon-only', originalClusterId: 'ca1', addons: { longhorn: true } })
        assert.equal(installationManager.cancelInstallation('jc1'), true); await tick(60)
        assert.equal((await saved('ca1')).status, 'healthy'); assert.deepEqual((await saved('ca1')).addons, { monitoring: true })
        assert.equal(installationManager.cancelInstallation('jc1'), false)
        installationManager.cancelRequests.clear()
    })

    test('a cancelled job stops at its next step, however long the current one takes; the cluster is busy until then', async () => {
        await clusterStore.saveCluster(mk('ca2', { masterNodes: [{ ip: '10.4.0.2', username: 'root' }] }))
        const real = automationEngine.upgradeCluster
        let go
        automationEngine.upgradeCluster = async (c, v, cb) => { try { await new Promise(r => { go = r }); cb.checkCancel(); cb.onComplete({}) } catch (e) { cb.onError(e) } }
        const run = installationManager.startInstallation({ ...mk('ca2'), id: 'jc2', mode: 'upgrade', originalClusterId: 'ca2', targetVersion: '1.37.0' })
        installationManager.cancelInstallation('jc2')
        assert.ok(installationManager.runningJobFor('ca2'))
        go(); await run; await tick(60)
        assert.equal(installationManager.getStatus('jc2').status, 'cancelled')
        assert.equal(installationManager.runningJobFor('ca2'), null)
        assert.deepEqual([(await saved('ca2')).status, (await saved('ca2')).k8sVersion], ['cancelled', '1.36.0'])
        automationEngine.upgradeCluster = real
    })

    test('a cluster deleted while a job runs does not come back', async () => {
        await clusterStore.saveCluster(mk('del1', { masterNodes: [{ ip: '10.5.0.1', username: 'root' }] }))
        job('jd1', { mode: 'addon-only', originalClusterId: 'del1', masterNodes: [{ ip: '10.5.0.1' }] })
        const real = installationManager._releaseNodes; installationManager._releaseNodes = async () => { }
        await installationManager.deleteCluster('del1')
        await installationManager.completeInstallation('jd1', { simulationMode: true }); await tick(60)
        assert.equal(await saved('del1'), undefined)
        installationManager._releaseNodes = real; installationManager.cancelRequests.clear()
    })

    test('joining never resets a control-plane that belongs to this cluster', { skip: process.platform === 'win32' }, () => {
        const sh = fs.readFileSync(new URL('../src/automation/join-master.sh', import.meta.url), 'utf8')
        assert.ok(sh.indexOf('already belongs to the cluster') > 0 && sh.indexOf('already belongs to the cluster') < sh.indexOf('kubeadm reset -f'))
        // run the guard against a fake node, with its real paths moved into a temp folder
        const dir = fs.mkdtempSync(path.join(DATA, 'node-'))
        for (const d of ['etc/kubernetes/pki', 'etc/kubernetes/manifests', 'var/lib/etcd/member/snap', 'bin']) fs.mkdirSync(path.join(dir, d), { recursive: true })
        const gen = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/k`, '-out', `${dir}/etc/kubernetes/pki/ca.crt`, '-subj', '/CN=kubernetes', '-days', '2'])
        assert.equal(gen.status, 0, String(gen.stderr))
        fs.writeFileSync(`${dir}/etc/kubernetes/manifests/kube-apiserver.yaml`, ''); fs.writeFileSync(`${dir}/var/lib/etcd/member/snap/db`, '')
        for (const [n, body] of [['systemctl', 'exit 0'], ['kubeadm', `echo "kubeadm $*" >> ${dir}/calls`], ['iptables', ':'], ['ip', ':'], ['conntrack', ':']]) fs.writeFileSync(`${dir}/bin/${n}`, `#!/bin/bash\n${body}\n`, { mode: 0o755 })
        const script = sh.replace(/\r/g, '').split('\n# Execute join command')[0].replaceAll('/etc/kubernetes', `${dir}/etc/kubernetes`).replaceAll('/var/lib/', `${dir}/var/lib/`).replaceAll('/etc/cni', `${dir}/etc/cni`)
        const run = (hash) => spawnSync('bash', ['-c', script, 'x', `kubeadm join 10.0.0.1:6443 --token a.b --discovery-token-ca-cert-hash sha256:${hash}`, 'key'], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}` } })
        const hash = spawnSync('bash', ['-c', `openssl x509 -pubkey -noout -in ${dir}/etc/kubernetes/pki/ca.crt | openssl rsa -pubin -outform der 2>/dev/null | openssl dgst -sha256 -hex | sed 's/^.* //'`], { encoding: 'utf8' }).stdout.trim()
        const same = run(hash)
        assert.match(same.stdout, /already belongs to the cluster/); assert.equal(fs.existsSync(`${dir}/calls`), false)
        assert.ok(fs.existsSync(`${dir}/var/lib/etcd/member/snap/db`))
        run('0'.repeat(64))   // a node of ANOTHER (old) cluster is cleaned, as before
        assert.match(fs.readFileSync(`${dir}/calls`, 'utf8'), /kubeadm reset -f/)
    })
})

describe('compliance', () => {
    test('an expired certificate is found', () => {
        const certs = parseCerts('CERTIFICATE EXPIRES RESIDUAL TIME\napiserver Jan 02, 2024 10:00 UTC   <invalid>       ca   no\netcd-server Jan 02, 2030 10:00 UTC   300d   ca   no')
        assert.deepEqual(certs, [{ name: 'apiserver', days: -1 }, { name: 'etcd-server', days: 300 }])
        const r = evaluateControls({ nodes: [], certs, k8s: {}, kubeez: {}, addons: {}, attestations: {} }).results.find(x => x.id === 'ENC-3')
        assert.equal(r.status, 'fail'); assert.match(r.evidence, /^Expired: apiserver\.$/)
    })
    test('the time fix never "succeeds" on a cluster whose nodes KubeEZ cannot log in to', async () => {
        await assert.rejects(fixNtp({ id: 'i', access: { mode: 'direct', server: 'https://x' }, masterNodes: [], workerNodes: [] }), /no SSH access/)
    })
    test('reports are read from disk once, and again after a change; the running job is known', async () => {
        complianceStore.save({ id: 'r1', clusterId: 'cc', score: 50 })
        assert.equal(complianceStore.reports('cc'), complianceStore.reports('cc'))
        complianceStore.save({ id: 'r2', clusterId: 'cc', score: 60 })
        assert.deepEqual(complianceStore.reports('cc').map(r => r.id), ['r2', 'r1'])
        const job = complianceJobs.start('cc', 'scan', async () => { await tick(); return 1 })
        assert.equal(complianceJobs.runningFor('cc').id, job.id)
        assert.equal('done' in JSON.parse(JSON.stringify(job)), false)
        await job.done
        assert.equal(complianceJobs.runningFor('cc'), null)
    })
})

describe('fleet', () => {
    test('a failed upgrade keeps the cluster in the fleet; a failed installation is none', async () => {
        for (const [id, extra] of [['f-up', { status: 'failed', mode: 'upgrade' }], ['f-inst', { status: 'failed', mode: 'install' }], ['f-can', { status: 'cancelled' }]])
            await clusterStore.saveCluster(mk(id, { orgId: 'ofleet', ...extra, masterNodes: [{ ip: `10.9.1.${id.length}`, username: 'root' }] }))
        const f = await fleetFor({ id: 'ux', role: 'admin', orgId: 'ofleet' })
        assert.deepEqual(f.clusters.map(c => c.id), ['f-up'])
    })
    test('v-prefix, imported nodes, unknown add-on versions, clusters with the same name', () => {
        const clusters = [
            { id: 'a', clusterName: 'prod', k8sVersion: 'v1.36.0', addons: { monitoring: true }, masterNodes: [{}], workerNodes: [{ notJoined: true }] },
            { id: 'b', clusterName: 'prod', k8sVersion: '1.36.0', addons: { monitoring: true }, masterNodes: [], nodeCount: 3, importedNodes: [{ role: 'control-plane' }, { role: 'worker' }, { role: 'worker' }] }
        ]
        const inc = (id, clusterId) => ({ id, clusterId, clusterName: 'prod', reason: 'CrashLoopBackOff', severity: 'warning', namespace: 's', target: 'deployment/web' })
        const f = fleetView({ clusters, incidents: [inc('1', 'a'), inc('2', 'b')], risks: {}, addonVersion: (id) => id === 'a' ? '1.0.0' : null })
        assert.deepEqual(f.k8s.versions.map(v => [v.version, v.clusters.length]), [['1.36.0', 2]])
        assert.deepEqual(f.clusters.map(c => [c.id, c.nodes, c.controlPlanes]), [['a', 1, 1], ['b', 3, 1]])
        assert.deepEqual(f.addonDrift, [])
        assert.equal(f.shared.length, 1); assert.equal(f.shared[0].clusters.length, 2)
    })
})

describe('API', () => {
    let srv, api, owner, root
    const nodes = (...ips) => ips.map(ip => ({ ip, username: 'root' }))
    before(async () => {
        srv = await startServer(); api = client(srv)
        root = (await api('POST', '/api/auth/login', null, { username: 'root', password: 'secret123' })).data
        owner = (await api('POST', '/api/auth/register', null, { username: 'chief4', password: 'secret123', email: 'chief4@example.com' })).data
        await api('PUT', `/api/superadmin/users/${owner.user.id}/limits`, root.token, { plan: 'PRO', maxClusters: 5, maxNodes: 4, maxMembers: 5 })
        fs.writeFileSync(path.join(srv.dataDir, 'clusters.json'), JSON.stringify([
            { id: 'c1', clusterName: 'prod', orgId: owner.user.orgId, ownerId: owner.user.id, k8sVersion: '1.35.0', networkPlugin: 'calico', addons: { monitoring: true },
                masterNodes: nodes('192.0.2.1', '192.0.2.2').map(n => ({ ...n, password: 'x' })), workerNodes: nodes('192.0.2.3').map(n => ({ ...n, password: 'x' })) }
        ]))
    })
    after(() => srv?.stop())

    test('upgrade: a bad, skipped or older version is refused at once', async () => {
        const up = (targetVersion) => api('POST', '/api/clusters/c1/upgrade', owner.token, { targetVersion })
        for (const v of [undefined, 'latest', '1.36', '1.36.0; rm -rf /']) assert.equal((await up(v)).status, 400, String(v))
        assert.match((await up('1.37.0')).data.error, /Skip-level/); assert.match((await up('1.34.0')).data.error, /Downgrades/)
    })

    test('add nodes: only the new node is joined, counted and sent to the job — existing control-planes never', async () => {
        const scale = (workers, masters = ['192.0.2.1', '192.0.2.2']) => api('POST', '/api/clusters/install', owner.token, { mode: 'scale', clusterId: 'c1', clusterName: 'renamed', k8sVersion: '1.35.0', networkPlugin: 'flannel', masterNodes: nodes(...masters), workerNodes: nodes(...workers), addons: {} })
        assert.match((await scale(['192.0.2.3'])).data.error, /at least one new node/)
        assert.equal((await scale(['192.0.2.3', '192.0.2.4', '192.0.2.5'])).status, 402, '3 + 2 new > 4')
        assert.equal((await api('POST', '/api/clusters/install', owner.token, { mode: 'scale', clusterId: 'nope', clusterName: 'x', masterNodes: nodes('192.0.2.1'), workerNodes: [] })).status, 404)
        const r = await scale(['192.0.2.3', '192.0.2.4'])
        assert.equal(r.status, 200, JSON.stringify(r.data))
        const st = (await api('GET', `/api/clusters/${r.data.installationId}/status`, owner.token)).data
        assert.deepEqual([st.masterNodes.map(n => n.ip), st.workerNodes.map(n => n.ip), st.originalClusterId, st.clusterName, st.networkPlugin], [['192.0.2.1'], ['192.0.2.4'], 'c1', 'prod', 'calico'])
        assert.deepEqual(st.addons, { monitoring: true })
        if (st.status === 'running') assert.equal((await scale(['192.0.2.5'])).status, 409, 'one job at a time')
        await api('POST', `/api/clusters/${r.data.installationId}/cancel`, owner.token)
        const list = (await api('GET', '/api/clusters/list', owner.token)).data
        assert.deepEqual(list.map(c => c.id), ['c1'])
    })

    test('audit: an unreadable date or a negative limit is no error', async () => {
        const r = await api('GET', '/api/compliance/audit?from=nonsense&limit=-5', owner.token)
        assert.equal(r.status, 200); assert.ok(Array.isArray(r.data.entries))
    })
    test('fleet, overview, incidents and risk answer for the workspace', async () => {
        for (const p of ['/api/clusters/fleet', '/api/compliance/overview', '/api/compliance/meta', '/api/incidents', '/api/incidents/stats', '/api/incidents/monitoring', '/api/incidents/catalog', '/api/clusters/risk-summary'])
            assert.equal((await api('GET', p, owner.token)).status, 200, p)
    })
})
