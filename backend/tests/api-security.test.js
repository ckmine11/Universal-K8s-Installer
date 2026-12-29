// Tenant isolation, RBAC and auth hardening — against the real HTTP server.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import WebSocket from 'ws'
import { startServer, client } from './helpers/server.js'

let srv, api, root, alice, bob

const register = async (u) => (await api('POST', '/api/auth/register', null, { username: u, password: 'secret123', email: `${u}@example.com` })).data

// Opens a WebSocket, optionally sends one message, resolves on close/timeout
function ws(p, token, send) {
    return new Promise(resolve => {
        const sock = new WebSocket(`${srv.url.replace('http', 'ws')}${p}`, { headers: { Authorization: `Bearer ${token}` } })
        const msgs = []
        sock.on('open', () => { if (send) sock.send(JSON.stringify(send)) })
        sock.on('message', m => msgs.push(JSON.parse(m)))
        sock.on('close', code => resolve({ code, msgs }))
        setTimeout(() => sock.close(), 2500)
    })
}

before(async () => {
    srv = await startServer()
    api = client(srv)
    root = (await api('POST', '/api/auth/login', null, { username: 'root', password: 'secret123' })).data
    alice = await register('alice')
    bob = await register('bob')
    // alice owns two clusters (one legacy record without orgId)
    fs.writeFileSync(path.join(srv.dataDir, 'clusters.json'), JSON.stringify([
        { id: 'c-alice', ownerId: alice.user.id, orgId: alice.user.orgId, clusterName: 'a', masterNodes: [{ ip: '10.255.255.1', username: 'root', password: 'pw' }], workerNodes: [], status: 'healthy' },
        { id: 'c-legacy', ownerId: alice.user.id, clusterName: 'legacy', masterNodes: [{ ip: '10.255.255.2', username: 'root' }], workerNodes: [], status: 'failed' },
        { id: 'c-root', ownerId: root.user.id, orgId: root.user.orgId, clusterName: 'r', masterNodes: [{ ip: '10.255.255.3', username: 'root' }], workerNodes: [], status: 'healthy' }
    ]))
})
after(() => srv?.stop())

test('the platform Super Admin comes from make-superadmin; every sign-up is an org admin', () => {
    assert.equal(root.user.role, 'superadmin')
    assert.equal(alice.user.role, 'admin')
    assert.notEqual(alice.user.orgId, bob.user.orgId)
})

test('registration validates input', async () => {
    const r = await api('POST', '/api/auth/register', null, { username: 'x', password: '1', email: 'bad' })
    assert.equal(r.status, 400)
})

test('cluster list is scoped to the workspace', async () => {
    assert.equal((await api('GET', '/api/clusters/list', alice.token)).data.length, 2)
    assert.equal((await api('GET', '/api/clusters/list', bob.token)).data.length, 0)
})

for (const [method, p] of [
    ['GET', '/api/clusters/c-alice/kubeconfig'], ['DELETE', '/api/clusters/c-alice'],
    ['POST', '/api/clusters/c-alice/upgrade'], ['POST', '/api/clusters/c-alice/addons'],
    ['GET', '/api/clusters/c-alice/health'], ['POST', '/api/clusters/c-alice/analyze'],
    ['GET', '/api/clusters/c-alice/addons/access'], ['GET', '/api/clusters/c-alice/etcd/backups'],
    ['GET', '/api/clusters/c-alice/addons/status'], ['GET', '/api/clusters/c-alice/addons/seaweedfs/logs'],
    ['POST', '/api/clusters/c-alice/addons/seaweedfs/uninstall'], ['POST', '/api/clusters/c-alice/addons/seaweedfs/reinstall']
]) {
    test(`another tenant gets 403: ${method} ${p}`, async () => {
        assert.equal((await api(method, p, bob.token, {})).status, 403)
    })
}

test('add-on uninstall needs a known add-on and an explicit confirmation', async () => {
    const base = '/api/clusters/c-alice/addons'
    assert.equal((await api('POST', `${base}/nope/uninstall`, alice.token, { confirm: 'nope' })).status, 400)
    assert.equal((await api('POST', `${base}/seaweedfs/uninstall`, alice.token, {})).status, 400)
    assert.equal((await api('POST', `${base}/seaweedfs/uninstall`, alice.token, { confirm: 'longhorn' })).status, 400)
    assert.equal((await api('POST', `${base}/seaweedfs/reinstall`, alice.token, {})).status, 400)
    assert.equal((await api('POST', `${base}/seaweedfs/explode`, alice.token, { confirm: 'seaweedfs' })).status, 404)
    assert.equal((await api('GET', `${base}/seaweedfs/logs?pod=${encodeURIComponent('x; rm -rf /')}`, alice.token)).status, 400)
})

test('tenant admins cannot activate or generate licenses', async () => {
    assert.equal((await api('POST', '/api/license/activate', alice.token, { licenseKey: 'x' })).status, 403)
    assert.equal((await api('POST', '/api/license/generate', alice.token, {})).status, 404, 'the Vendor Portal does not exist for them')
})

test('unreachable master fails the install (no fake "completed" cluster)', async () => {
    const inst = await api('POST', '/api/clusters/install', root.token, { clusterName: 'z', k8sVersion: '1.35.0', masterNodes: [{ ip: '127.0.0.1', username: 'root', password: 'x' }] })
    assert.equal(inst.status, 200)
    const id = inst.data.installationId

    assert.equal((await api('GET', `/api/clusters/${id}/status`, bob.token)).status, 403)
    assert.equal((await api('POST', `/api/clusters/${id}/cancel`, bob.token)).status, 403)

    let st
    for (let i = 0; i < 60; i++) {
        st = (await api('GET', `/api/clusters/${id}/status`, root.token)).data
        if (st.status !== 'running') break
        await new Promise(r => setTimeout(r, 500))
    }
    assert.equal(st.status, 'failed')
    assert.match(st.error, /aborted/)

    assert.equal((await ws(`/ws/installation/${id}`, bob.token)).code, 4003, 'other tenant cannot stream logs')
    assert.ok((await ws(`/ws/installation/${id}`, root.token)).msgs.some(m => m.type === 'log'), 'owner can stream logs')
})

test('WebSocket streams are tenant-scoped', async () => {
    const orb = await ws('/ws/orbital/c-alice', bob.token, { type: 'command', clusterId: 'c-alice', nodes: [{ ip: '10.255.255.1' }], command: 'id' })
    assert.ok(orb.msgs.some(m => /Unauthorized/.test(m.content || '')))
    assert.ok(!orb.msgs.some(m => m.nodeIp === '10.255.255.1'), 'no command ran on another tenant\'s node')
})

test('terminal: no command without a current access grant; with one, the session is recorded', async () => {
    const cmd = { type: 'command', clusterId: 'c-alice', nodes: [{ ip: '10.255.255.1' }], command: 'uptime' }
    let orb = await ws('/ws/orbital/c-alice', alice.token, cmd)
    assert.ok(orb.msgs.some(m => m.type === 'access-required'), 'no grant → refused')
    assert.ok(!orb.msgs.some(m => m.type === 'terminal-output' && m.nodeIp === '10.255.255.1'), 'nothing ran')
    const g = await api('POST', '/api/terminal/grants', alice.token, { clusterId: 'c-alice', reason: 'check uptime after reboot', minutes: 15 })
    assert.deepEqual([g.status, g.data.status], [201, 'active'], 'an admin grants herself (recorded)')
    orb = await ws('/ws/orbital/c-alice', alice.token, cmd)
    assert.ok(!orb.msgs.some(m => m.type === 'access-required'))
    let s
    for (let i = 0; i < 20; i++) {
        s = (await api('GET', '/api/terminal/sessions', alice.token)).data.sessions
        if (s?.[0]?.endedAt) break
        await new Promise(r => setTimeout(r, 250))
    }
    assert.deepEqual([s.length, s[0].commands, s[0].reason, s[0].user], [1, 1, 'check uptime after reboot', 'alice'])
    const trail = (await api('GET', '/api/compliance/audit?action=terminal', alice.token)).data.entries.map(e => e.action)
    for (const a of ['terminal.access_granted', 'terminal.session_start', 'terminal.command', 'terminal.session_end']) assert.ok(trail.includes(a), a)
    assert.equal((await api('GET', '/api/terminal/sessions', bob.token)).data.sessions.length, 0, 'another workspace sees nothing')
})

test('role changes apply to existing tokens immediately', async () => {
    await api('PUT', `/api/superadmin/users/${bob.user.id}/role`, root.token, { role: 'viewer' })
    assert.equal((await api('GET', '/api/auth/me', bob.token)).data.role, 'viewer')
    assert.equal((await ws('/ws/orbital/x', bob.token)).code, 4003, 'viewer cannot open the terminal')
    assert.equal((await api('PUT', `/api/superadmin/users/${bob.user.id}/role`, root.token, { role: 'user' })).status, 400)
})

test('superadmin responses never include password hashes', async () => {
    const r = await api('PUT', `/api/superadmin/users/${bob.user.id}/status`, root.token, { isSuspended: false })
    assert.ok(r.data.user && !('password' in r.data.user))
})

test('workspace cluster quota counts org clusters (incl. legacy)', async () => {
    const r = await api('POST', '/api/clusters/install', alice.token, { clusterName: 'q', k8sVersion: '1.35.0', masterNodes: [{ ip: '127.0.0.1', username: 'root', password: 'x' }] })
    assert.equal(r.status, 402)
    assert.match(r.data.error, /currently managing 2/)
})

test('no free PRO upgrade without Cashfree (or CASHFREE_MOCK)', async () => {
    assert.equal((await api('POST', '/api/cashfree/checkout', alice.token, { cycle: 'monthly', phone: '9876543210' })).status, 503)
})

test('Cashfree webhook: an unsigned or wrongly signed event is refused', async () => {
    const r = await fetch(`${srv.url}/api/cashfree/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-webhook-timestamp': '1', 'x-webhook-signature': 'bad' }, body: '{"type":"SUBSCRIPTION_STATUS_CHANGED"}' })
    assert.ok([401, 503].includes(r.status))
})

test('offsite backup API: plan-gated, tenant-scoped, validated', async () => {
    assert.equal((await api('GET', '/api/offsite', alice.token)).status, 402, 'Free plan cannot use offsite backups')
    const view = await api('GET', '/api/offsite', root.token)
    assert.equal(view.status, 200)
    assert.equal(view.data.connected, false)
    const good = { provider: 'minio', endpoint: 'http://minio.local:9000', bucket: 'kubeez-backups', accessKey: 'a', secretKey: 'b' }
    assert.equal((await api('POST', '/api/offsite/test', root.token, good)).status, 400, 'clusterId required')
    assert.equal((await api('POST', '/api/offsite/test', root.token, { ...good, clusterId: 'c-alice' })).status, 403, 'cannot test from another tenant cluster')
    const bad = await api('PUT', '/api/offsite', root.token, { ...good, bucket: 'Bad_Bucket', clusterId: 'c-root' })
    assert.equal(bad.status, 400)
    assert.match(bad.data.error, /Bucket name/)
    assert.equal((await api('POST', '/api/offsite/sync', root.token, { clusterId: 'c-root' })).status, 400, 'sync needs a connection')
    assert.equal((await api('GET', '/api/offsite/recovery-key', root.token)).status, 404)
})

test('passwords never appear in request logs', async () => {
    await api('POST', '/api/auth/change-password', alice.token, { currentPassword: 'secret123', newPassword: 'NEWSECRETxyz' })
    const logs = srv.logs()
    assert.ok(!logs.includes('NEWSECRETxyz') && !logs.includes('secret123'))
})

test('sign-in answers: the browser gets the session only as an httpOnly cookie; a script asks for the token', async () => {
    // the browser (no returnToken): cookie yes, token in the body no
    const r = await fetch(srv.url + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'root', password: 'secret123' }) })
    const body = await r.json()
    assert.equal(r.status, 200)
    assert.equal(body.token, undefined, 'no token in the body')
    assert.equal(body.user.username, 'root')
    const cookie = r.headers.get('set-cookie') || ''
    assert.match(cookie, /token=[^;]+/); assert.match(cookie, /HttpOnly/i)
    // the cookie alone is the session
    const me = await fetch(srv.url + '/api/auth/me', { headers: { Cookie: cookie.split(';')[0] } })
    assert.equal(me.status, 200)

    // only a strict true asks for it
    const loose = await fetch(srv.url + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'root', password: 'secret123', returnToken: 'yes' }) })
    assert.equal((await loose.json()).token, undefined)

    // a script: { returnToken: true } → the token, which works as a Bearer header
    const s = await fetch(srv.url + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'root', password: 'secret123', returnToken: true }) })
    const { token } = await s.json()
    assert.ok(token)
    assert.equal((await api('GET', '/api/auth/me', token)).status, 200)

    // registering from the browser: no token either
    const reg = await fetch(srv.url + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'cookiecarl', password: 'secret123', email: 'cookiecarl@example.com' }) })
    const regBody = await reg.json()
    if (reg.status === 200 || reg.status === 201) assert.equal(regBody.token, undefined)
})
