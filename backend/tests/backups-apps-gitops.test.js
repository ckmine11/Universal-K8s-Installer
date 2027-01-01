// Backups, Apps and GitOps — what went wrong quietly: settings wiped by a file
// that could not be read, namespaces deleted for a backup that cannot be
// restored, an old restore log taken for the new one, app values lost on a
// failed read, and a freeze an admin could not override.
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempDataDir } from './helpers/server.js'

const DATA = tempDataDir()
process.env.KUBEEZ_DATA_DIR = DATA
process.env.APP_SECRET ||= 'test-secret'
process.env.KUBEEZ_MODE = 'selfhosted'
fs.writeFileSync(path.join(DATA, 'clusters.json'), JSON.stringify([{ id: 'c1', clusterName: 'prod', orgId: 'org-a', ownerId: 'u1', k8sVersion: '1.35.0', addons: { velero: true }, masterNodes: [{ ip: '192.0.2.10', username: 'root', password: 'x' }], workerNodes: [] }]))

const { offsiteStore } = await import('../src/services/offsiteStore.js')
const { volumeBackupStore } = await import('../src/services/volumeBackupStore.js')
const { volumeBackupService, copyNames, namespacesIn } = await import('../src/services/volumeBackupService.js')
const { etcdBackupService } = await import('../src/services/etcdBackupService.js')
const { automationEngine } = await import('../src/services/automationEngine.js')
const { BackupService } = await import('../src/services/backupService.js')
const helm = await import('../src/services/helmApps.js')
const gitops = await import('../src/services/gitops.js')
const { deliveryStore } = await import('../src/services/deliveryStore.js')
after(() => fs.rmSync(DATA, { recursive: true, force: true }))
const quiet = async (fn) => { const e = console.error; console.error = () => { }; try { return await fn() } finally { console.error = e } }

describe('settings files', () => {
    test('a damaged file is an error and stays as it is — the key in it is not replaced', () => quiet(() => {
        offsiteStore.connect('org-a', { provider: 'minio', endpoint: 'http://m:9000', region: 'us-east-1', bucket: 'bkt', prefix: 'p', accessKey: 'AK', secretKey: 'SK' })
        const key = offsiteStore.get('org-a').encKey
        const file = fs.readdirSync(DATA).find(f => /offsite/.test(f))
        const good = fs.readFileSync(path.join(DATA, file), 'utf8')
        fs.writeFileSync(path.join(DATA, file), good.slice(0, 40))
        assert.throws(() => offsiteStore.connect('org-b', { provider: 'minio', endpoint: 'http://m:9000', bucket: 'x', accessKey: 'A', secretKey: 'S' }), /cannot be read.*Nothing was changed/)
        assert.equal(fs.readFileSync(path.join(DATA, file), 'utf8'), good.slice(0, 40))
        fs.writeFileSync(path.join(DATA, file), good)
        assert.equal(offsiteStore.get('org-a').encKey, key)
        assert.deepEqual(volumeBackupStore.publicView('nobody'), { configured: false }, 'no file yet = nothing saved')
    }))
})

// a fake cluster: answer(cmd) → { code, stdout, stderr }
const vol = async (answer, fn) => {
    const calls = [], real = volumeBackupService._ssh
    volumeBackupService._ssh = async (_c, f) => f({ execCommand: async (cmd, o = {}) => { calls.push({ cmd, stdin: o.stdin }); return { code: 0, stdout: '', stderr: '', ...answer(cmd) } } })
    try { return { result: await fn(), calls } } catch (error) { return { error, calls } } finally { volumeBackupService._ssh = real }
}
const backup = (spec = {}, phase = 'Completed') => JSON.stringify({ metadata: { name: 'b1' }, spec: { includedNamespaces: ['*'], excludedNamespaces: ['velero'], ...spec }, status: { phase } })
const DESCRIBE = 'Name: b1\n\nResource List:\n  apps/v1/Deployment:\n    - shop/web\n  v1/Namespace:\n    - shop\n    - team-a\n  v1/Secret:\n    - shop/x\n'

describe('volume backups', () => {
    const replace = (o) => vol((cmd) => /get backups\.velero\.io b1/.test(cmd) ? (o.backup || { stdout: backup() }) : /get backupstoragelocations/.test(cmd) ? { stdout: o.storage ?? 'Available' } : /describe b1/.test(cmd) ? { stdout: o.describe ?? DESCRIBE } : /restore create/.test(cmd) ? (o.create || {}) : {},
        () => volumeBackupService.restore({}, 'b1', { mode: 'replace', namespaces: o.ns || ['shop'] }))
    const deleted = (r) => r.calls.some(c => /delete ns/.test(c.cmd))

    test('replace: nothing is deleted unless the backup can bring it back', async () => {
        for (const [o, why] of [
            [{ backup: { code: 1, stderr: 'Error from server (NotFound): backups "b1" not found' } }, /does not exist any more/],
            [{ backup: { stdout: backup({}, 'InProgress') } }, /it is InProgress/],
            [{ backup: { stdout: backup({}, 'PartiallyFailed') } }, /finished with errors/],
            [{ backup: { stdout: backup({ includedNamespaces: ['team-a'] }) } }, /does not contain shop/],
            [{ storage: 'Unavailable' }, /storage is Unavailable/],
            [{ describe: '<error getting backup resource list: timeout>' }, /could not be read from the storage/],
            [{ ns: ['shop', 'gone'] }, /does not contain gone/]
        ]) {
            const r = await replace(o)
            assert.match(r.error?.message || '', why); assert.match(r.error.message, /Nothing was changed/); assert.equal(r.error.status, 409)
            assert.equal(deleted(r), false, String(why))
        }
        const ok = await replace({})
        assert.equal(ok.error, undefined); assert.equal(deleted(ok), true)
        assert.ok(ok.calls.findIndex(c => /describe b1/.test(c.cmd)) < ok.calls.findIndex(c => /delete ns/.test(c.cmd)))
        const late = await replace({ create: { code: 1, stdout: 'boom' } })
        assert.match(late.error.message, /The namespaces are deleted — restore b1 again/, 'the truth when it fails after the deletion')
    })
    test('copies keep their time stamp and stay different, however long the name', () => {
        const a = 'a'.repeat(63), b = 'a'.repeat(62) + 'b'
        const names = copyNames([a, b, 'shop'], '0101123045').map(x => x.split(':')[1])
        assert.equal(new Set(names).size, 3)
        for (const n of names) { assert.ok(n.length <= 63); assert.match(n, /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/); assert.match(n, /-restored-0101123045$/) }
        assert.deepEqual(namespacesIn(DESCRIBE), ['shop', 'team-a']); assert.equal(namespacesIn('nothing'), null)
    })
    test('a cluster that does not answer is an error, not "Velero is not installed"', async () => {
        assert.match((await vol(() => ({ code: 255, stderr: 'connection refused' }), () => volumeBackupService.status({}))).error.message, /connection refused/)
        assert.match((await vol(() => ({ stdout: '@@FAIL DEPLOY\n@@DEPLOY \n@@NS\n\n@@FAIL NS' }), () => volumeBackupService.status({}))).error.message, /did not answer/)
        assert.match((await vol(() => ({ stdout: '@@DEPLOY 1/1\n@@AGENT 1/1\n@@BSL\n{"items":[]}\n@@BACKUPS\n\n@@FAIL BACKUPS\n@@NS\nshop' }), () => volumeBackupService.status({}))).error.message, /backups could not be listed/)
        const none = await vol(() => ({ stdout: '@@DEPLOY \n@@AGENT \n@@BSL\n\n@@FAIL BSL\n@@BACKUPS\n\n@@FAIL BACKUPS\n@@NS\nshop\ndefault' }), () => volumeBackupService.status({}))
        assert.equal(none.result.installed, false); assert.deepEqual(none.result.namespaces, ['shop', 'default'])
    })
    test('schedule: changed in place, a refusal is said, impossible times are refused', async () => {
        const on = await vol(() => ({}), () => volumeBackupService.setSchedule({}, { enabled: true, cron: '0 2 * * *', ttlDays: 14 }))
        assert.equal(on.calls.length, 1, 'the running schedule is never deleted first'); assert.match(on.calls[0].cmd, /apply -f -/)
        const m = JSON.parse(on.calls[0].stdin)
        assert.equal(m.spec.schedule, '0 2 * * *'); assert.equal(m.spec.template.ttl, '336h0m0s'); assert.ok(m.spec.template.excludedNamespaces.includes('velero'))
        assert.match((await vol(() => ({ code: 1, stderr: 'forbidden' }), () => volumeBackupService.setSchedule({}, { enabled: false }))).error.message, /still on.*forbidden/)
        for (const cron of ['0 25 * * *', '60 2 * * *', '0 2 0 * *', '*/0 * * * *', '0 2 * *']) assert.throws(() => volumeBackupService.setSchedule({}, { enabled: true, cron }), /Invalid schedule/, cron)
    })
})

describe('etcd', () => {
    const cluster = { masterNodes: [{ ip: '192.0.2.10' }], workerNodes: [] }
    const SNAP = 'etcd-manual-20260101-010101.db'
    // logs: what the node's log says at each look; null = the connection is gone
    const restore = async (logs, script = async () => { }) => {
        const real = { c: automationEngine.connectSSH, e: automationEngine.executeScript, t: etcdBackupService.ensureTool, p: etcdBackupService.resultPollMs, w: etcdBackupService.resultWaitMs }
        const calls = []
        Object.assign(etcdBackupService, { ensureTool: async () => { }, resultPollMs: 1, resultWaitMs: 40 })
        automationEngine.executeScript = async () => { calls.push('SCRIPT'); await script() }
        automationEngine.connectSSH = async () => ({
            execCommand: async (cmd) => {
                calls.push(cmd)
                if (/@@RUNNING/.test(cmd)) { const l = logs.length > 1 ? logs.shift() : logs[0]; if (l === null) throw new Error('Not connected'); return { code: 0, stdout: `${l.text}\n@@RUNNING=${l.running}` } }
                return { code: 0, stdout: '' }
            }, dispose() { }
        })
        try { return { result: await etcdBackupService.restoreBackup(cluster, SNAP, () => { }, () => { }), calls } } catch (error) { return { error, calls } } finally {
            automationEngine.connectSSH = real.c; automationEngine.executeScript = real.e
            Object.assign(etcdBackupService, { ensureTool: real.t, resultPollMs: real.p, resultWaitMs: real.w })
        }
    }
    test('restore: the log of an earlier restore goes first; a cut connection waits for the real result', async () => {
        const ok = await restore([{ text: 'RESULT=OK', running: 0 }])
        assert.equal(ok.result.success, true)
        assert.ok(ok.calls.findIndex(c => /rm -f .*last-restore\.log/.test(c)) < ok.calls.indexOf('SCRIPT'))
        const cut = await restore([null, { text: 'STEP=start', running: 1 }, { text: 'STEP=start\nRESULT=OK', running: 1 }], async () => { throw new Error('Not connected') })
        assert.equal(cut.result?.success, true, cut.error?.message)
        const never = await restore([{ text: '', running: 0 }], async () => { throw new Error('No space left on device') })
        assert.match(never.error.message, /No space left/, 'the script never ran: not a success')
        assert.match((await restore([null])).error.message, /could not learn how it ended/)
    })
    test('a list that failed is an error, not "no snapshots"', async () => {
        const real = automationEngine.connectSSH, tool = etcdBackupService.ensureTool
        etcdBackupService.ensureTool = async () => { }
        automationEngine.connectSSH = async () => ({ execCommand: async () => ({ code: 1, stderr: 'sudo: a password is required' }), dispose() { } })
        try { await assert.rejects(etcdBackupService.listBackups(cluster), /Could not list the snapshots.*password is required/) } finally { automationEngine.connectSSH = real; etcdBackupService.ensureTool = tool }
    })
})

describe('configuration backups', () => {
    test('preview with add-ons, and daily clean-up leaves the manual ones', () => {
        const b = BackupService.createBackup('manual', 'u1')
        const p = BackupService.previewRestore(b.filename, 'u1')
        assert.equal(p.success, true, p.error); assert.deepEqual(p.unchanged[0].addons, ['velero'])
        for (let i = 1; i <= 4; i++) fs.writeFileSync(path.join(BackupService.BACKUP_DIR, `clusters-u1-2026-01-0${i}T00-00-00-auto.json`), '[]')
        assert.equal(BackupService.cleanupOldBackups('u1', 2).deleted, 2)
        assert.ok(BackupService.listBackups('u1').some(x => x.filename === b.filename))
    })
    test('restore puts the clusters back, and stops when the current state cannot be saved', () => quiet(async () => {
        const b = BackupService.listBackups('u1').find(x => /manual/.test(x.filename)), file = path.join(DATA, 'clusters.json')
        const good = fs.readFileSync(file, 'utf8'), real = BackupService.createBackup
        BackupService.createBackup = () => ({ success: false, error: 'disk full' })
        const no = await BackupService.restoreBackup(b.filename, 'u1'); BackupService.createBackup = real
        assert.match(no.error, /disk full.*nothing was changed/); assert.equal(fs.readFileSync(file, 'utf8'), good)
        assert.equal((await BackupService.restoreBackup(b.filename, 'u1')).success, true)
        assert.equal(JSON.parse(fs.readFileSync(file, 'utf8'))[0].id, 'c1')
    }))
})

describe('apps: values', () => {
    const connect = (r) => ({ connect: async () => ({ execCommand: async () => r, dispose() { } }) })
    test('values that cannot be read stop the deploy; only "not found" means none', async () => {
        await assert.rejects(helm.valuesOf({}, 'shop', 'web', connect({ code: 1, stderr: 'Error: Kubernetes cluster unreachable' })), /unreachable|Could not read the values/)
        await assert.rejects(helm.valuesOf({}, 'shop', 'web', connect({ code: 0, stdout: 'W0101 warning' })))
        assert.deepEqual(await helm.valuesOf({}, 'shop', 'web', connect({ code: 1, stderr: 'Error: release: not found' })), {})
        assert.deepEqual(await helm.valuesOf({}, 'shop', 'web', connect({ code: 0, stdout: 'null' })), {})
    })
    test('secrets in env lists are masked, and come back to the right entry after a reorder', () => {
        const live = { env: [{ name: 'DB_PASSWORD', value: 'pw1' }, { name: 'LOG', value: 'debug' }, { name: 'API_TOKEN', value: 'tok' }], users: [{ name: 'a', password: 'pa' }, { name: 'b', password: 'pb' }] }
        const shown = helm.maskValues(live)
        assert.equal(/pw1|"tok"|"pa"|"pb"/.test(JSON.stringify(shown)), false); assert.equal(shown.env[1].value, 'debug')
        const edited = { env: [shown.env[2], shown.env[0]], users: [shown.users[1]] }
        assert.deepEqual(helm.restoreMasked(edited, live), { env: [live.env[2], live.env[0]], users: [live.users[1]] })
        assert.throws(() => helm.restoreMasked({ users: [{ name: 'new', password: shown.users[0].password }] }, live), 'a new entry has no secret to keep')
    })
    test('chart names and versions with dashes', () => {
        assert.deepEqual(helm.splitChart('kube-prometheus-stack-65.1.0').slice(1), ['kube-prometheus-stack', '65.1.0'])
        assert.deepEqual(helm.splitChart('web-1.2.3-rc-4').slice(1), ['web', '1.2.3-rc-4'])
    })
})

describe('GitOps', () => {
    const items = (l) => JSON.stringify({ items: l })
    test('Flux: one kind that cannot be read is said, in either order', () => {
        const ks = items([{ metadata: { name: 'a', namespace: 'x' }, spec: {}, status: {} }]), no = 'Error from server (Forbidden): cannot list'
        for (const out of [`==KZGITOPS:KS_ERR==\n${no}\n==KZGITOPS:HR==\n${items([])}`, `==KZGITOPS:KS==\n${ks}\n==KZGITOPS:HR_ERR==\n${no}`]) {
            const t = gitops.parseGitops(`${out}\n==KZGITOPS:END==`).tools.flux
            assert.equal(t.state, 'ok'); assert.ok(t.partial, 'the gap is not hidden')
        }
        assert.equal(gitops.parseGitops(`==KZGITOPS:KS==\n${ks}\n==KZGITOPS:HR==\n${items([])}\n==KZGITOPS:END==`).tools.flux.partial, undefined)
    })
    test('create: an API that does not answer is not "the name is free"; leftovers of a removal are reused', async () => {
        const spec = gitops.cleanCreateApp({ tool: 'flux', name: 'web', repoURL: 'https://github.com/a/b', namespace: 'shop', targetRevision: 'main' })
        const calls = [], c = (fn) => async () => ({ execCommand: async (cmd) => { calls.push(cmd); return fn(cmd) || { code: 0, stdout: '' } }, dispose() { } })
        await assert.rejects(gitops.createFluxApp({ id: 'c' }, spec, { connect: c(cmd => /managed-by/.test(cmd) && { code: 1, stderr: 'Unable to connect to the server' }) }), /Could not check whether web exists/)
        assert.equal(calls.some(x => /apply -f/.test(x)), false)
        await gitops.createFluxApp({ id: 'c' }, spec, { connect: c(cmd => /managed-by/.test(cmd) && (/kustomizations/.test(cmd) ? { code: 1, stderr: 'NotFound' } : { code: 0, stdout: 'kubeez' })) })
        assert.ok(calls.some(x => /apply -f/.test(x)))
    })
    test('a removal that takes long is finished by KubeEZ: the project goes once the app is gone', async () => {
        const calls = []; let n = 0
        const connect = async () => ({ execCommand: async (cmd) => { calls.push(cmd); return { code: n++ ? 0 : 75 } }, dispose() { } })
        const r = await gitops.deleteArgoApp({ id: 'c' }, { name: 'web', namespace: 'argocd', managed: true }, { connect })
        assert.equal(r.pending, true)
        await new Promise(res => setTimeout(res, 30))
        assert.equal(calls.length, 2); assert.match(calls[1], /wait --for=delete applications\.argoproj\.io\/web.*delete appprojects\.argoproj\.io 'kubeez-web'/)
    })

    describe('a change freeze', () => {
        let base, server, freeze
        const out = `==KZGITOPS:ARGO==\n${items([{ metadata: { name: 'mine', namespace: 'argocd', labels: { 'app.kubernetes.io/managed-by': 'kubeez' } }, spec: { destination: { server: 'https://kubernetes.default.svc', namespace: 'shop' } }, status: {} }])}\n==KZGITOPS:END==`
        before(async () => {
            const express = (await import('express')).default
            const { default: router } = await import('../src/routes/gitops.js')
            gitops._test.useConnect(async () => ({ execCommand: async (cmd) => /KZGITOPS/.test(cmd) ? { code: 0, stdout: out } : { code: 0, stdout: 'ok' }, dispose() { } }))
            freeze = deliveryStore.saveFreeze('org-a', { reason: 'year end', from: new Date(Date.now() - 1000).toISOString(), until: new Date(Date.now() + 3600e3).toISOString() }, { clusterIds: ['c1'] })
            const app = express(); app.use(express.json())
            app.use((req, _res, next) => { req.user = { id: 'u1', username: 'a', orgId: 'org-a', role: 'admin' }; next() })
            app.use('/api/clusters', router)
            server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)) })
            base = `http://127.0.0.1:${server.address().port}/api/clusters/c1/gitops`
        })
        after(() => { server?.close(); gitops._test.useConnect(null) })
        const call = async (method, p, body) => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, data: await r.json() } }
        const sync = { kind: 'Application', namespace: 'argocd', name: 'mine' }
        test('stops a sync and a removal, an admin gets past it with a reason, Refresh is always free', async () => {
            assert.ok(freeze)
            assert.equal((await call('GET', '')).data.freeze?.reason, 'year end')
            assert.equal((await call('POST', '/sync', { ...sync, action: 'sync' })).status, 423)
            assert.equal((await call('POST', '/sync', { ...sync, action: 'sync', overrideFreeze: 'hotfix for login' })).status, 200)
            assert.equal((await call('POST', '/sync', { ...sync, action: 'refresh' })).status, 200)
            assert.equal((await call('DELETE', '/apps/argocd/mine')).status, 423)
            assert.equal((await call('DELETE', '/apps/argocd/mine?keep=1', { overrideFreeze: 'old app' })).status, 200)
        })
    })
})
