// Explorer: a limited member never gets more than their namespaces, changes and
// shells are in the audit trail, broken connections end. Admin Console: numbers,
// plan edits that lose nothing, deleting a whole workspace.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import net from 'node:net'
import express from 'express'
import cookieParser from 'cookie-parser'
import { WebSocketServer, WebSocket } from 'ws'
import { tempDataDir, startServer, client } from './helpers/server.js'

const DATA = tempDataDir()
process.env.KUBEEZ_DATA_DIR = DATA
process.env.APP_SECRET = 'test-secret'
const CLUSTER = { id: 'c-ex', clusterName: 'ex', orgId: 'org-a', ownerId: 'u-a', k8sVersion: '1.35.0', addons: { explorer: true }, masterNodes: [{ ip: '10.0.0.5', username: 'root', password: 'x' }], workerNodes: [] }
fs.writeFileSync(path.join(DATA, 'clusters.json'), JSON.stringify([CLUSTER]))

const { authService } = await import('../src/services/authService.js')
const { automationEngine } = await import('../src/services/automationEngine.js')
const { clusterTunnel } = await import('../src/services/clusterTunnel.js')
const { requireAuth } = await import('../src/middleware/authMiddleware.js')
const { auditLog } = await import('../src/services/auditLog.js')
const { explorerHttp, explorerUpgrade, EXPLORER_PATH, accessCheck } = await import('../src/services/explorerProxy.js')
const { upgradeReadiness, clusterHealth, lastClusterHealth } = await import('../src/services/explorerInsights.js')
const { revenueOf } = await import('../src/routes/superadmin.js')

const ONLY = (namespaces, role = 'operator') => [{ type: 'cluster', clusterId: 'c-ex', role, namespaces }]
const USERS = {
    admin: { id: 'u-a', username: 'alice', role: 'admin', orgId: 'org-a' },
    dev: { id: 'u-d', username: 'dev', role: 'viewer', orgId: 'org-a', clusterAccess: ONLY(['shop']) },
    down: { id: 'u-n', username: 'down', role: 'operator', orgId: 'org-a', clusterAccess: [{ type: 'cluster', clusterId: 'c-ex', role: 'viewer' }] },
}
authService.verifyToken = (t) => USERS[t] || null
authService.getUsersByOrgId = () => Object.values(USERS)

let seen = {}, sshFails = false, kz, url
const radar = http.createServer((req, res) => {
    seen = req.headers
    const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
    if (req.url.includes('/api/audit')) return json({ summary: { passing: 9, warning: 0, danger: 1 } })
    if (req.url.includes('/upgrade-readiness')) return json({ verdict: 'blocked', currentVersion: '1.35', summary: { blocked: 2 }, checks: [{ id: 'apis', title: 'Removed APIs', status: 'blocked', summary: 'payroll/secret-app uses it', findings: [
        { level: 'blocker', title: 'web', resource: { kind: 'Ingress', namespace: 'shop', name: 'web' } }, { level: 'blocker', title: 'secret-app is old', resource: { kind: 'Ingress', namespace: 'payroll', name: 'secret-app' } }] }] })
    if (req.url.includes('/broken')) { res.writeHead(200, { 'content-type': req.url.includes('page') ? 'text/html' : 'application/json', 'content-length': '500' }); res.write('{"half":'); return setTimeout(() => res.destroy(), 30) }
    if (req.url.includes('/events')) { res.writeHead(200, { 'content-type': 'text/event-stream' }); return res.write('data: one\n\n') }
    res.writeHead(200); res.end('ok')
})
const sockets = new WebSocketServer({ server: radar })
sockets.on('connection', ws => ws.on('message', m => ws.send('echo:' + m)))

before(async () => {
    await new Promise(r => radar.listen(0, '127.0.0.1', r))
    automationEngine.connectSSH = async () => ({ execCommand: async (c) => c.includes('get svc') ? { code: 0, stdout: '10.96.0.42', stderr: '' } : sshFails ? { code: 1, stdout: '', stderr: 'etcd down' } : { code: 0, stdout: c.includes('get ns') ? 'shop payroll' : '', stderr: '' }, dispose() { } })
    clusterTunnel.open = async () => net.connect(radar.address().port, '127.0.0.1')
    const app = express()
    app.use(EXPLORER_PATH, cookieParser(), requireAuth, explorerHttp)
    kz = http.createServer(app)
    kz.on('upgrade', (q, s, h) => explorerUpgrade(q, s, h, []).catch(() => s.destroy()))
    await new Promise(r => kz.listen(0, '127.0.0.1', r))
    url = `http://127.0.0.1:${kz.address().port}/api/clusters/c-ex/explorer`
})
after(() => { kz.closeAllConnections(); kz.close(); radar.closeAllConnections(); radar.close(); fs.rmSync(DATA, { recursive: true, force: true }) })
const call = (p, who, o = {}) => fetch(url + p, { ...o, headers: { cookie: `token=${who}`, ...o.headers } })

test('a limited member: when their access cannot be checked on the cluster, nothing opens', async () => {
    sshFails = true
    try {
        const r = await call('/api/x', 'dev')
        assert.equal(r.status, 503)
        assert.match((await r.json()).error, /limited to some namespaces/)
    } finally { sshFails = false }
    assert.equal((await call('/api/x', 'dev')).status, 200)
    assert.match(seen['x-forwarded-groups'], /^kubeez:scoped,/)
})

test('health and upgrade checks run with the level on THIS cluster; a partial score is not the cluster’s', async () => {
    await clusterHealth(CLUSTER, USERS.down)
    assert.match(seen['x-forwarded-groups'], /^kubeez:viewers,/, 'operator in general, viewer here')
    await clusterHealth(CLUSTER, USERS.admin)
    const at = lastClusterHealth('c-ex')
    await clusterHealth(CLUSTER, USERS.dev)
    assert.match(seen['x-forwarded-groups'], /^kubeez:scoped,/)
    assert.equal(lastClusterHealth('c-ex'), at)
    const r = await upgradeReadiness(CLUSTER, USERS.dev, '1.36.0')
    assert.equal(r.verdict, 'blocked'); assert.equal(r.blockers.length, 2, 'the whole cluster is checked')
    assert.equal(r.blockers[0].resource.name, 'web')
    assert.doesNotMatch(JSON.stringify(r), /payroll|secret-app/)
    await assert.rejects(clusterHealth(CLUSTER, { ...USERS.dev, clusterAccess: [{ type: 'cluster', clusterId: 'c-ex', role: 'none' }] }), /no Kubernetes access/)
})

test('changes and shells are in the audit trail, without the query; reading and update checks are not', async () => {
    await (await call('/api/resources/pods/shop/web?token=abc', 'admin', { method: 'DELETE' })).text()
    await (await call('/api/version-check/run', 'admin', { method: 'POST' })).text()
    await (await call('/api/resources/pods', 'admin')).text()
    const ws = new WebSocket(url.replace('http', 'ws') + '/api/pods/shop/db/exec?x=secret', { headers: { cookie: 'token=admin; odd=%E0%A4%A' } })
    await new Promise((ok, no) => { ws.on('open', () => ws.send('ls')); ws.on('message', ok); ws.on('error', no) })
    ws.close()
    await new Promise(r => setTimeout(r, 50))
    const rows = auditLog.query({ clusterId: 'c-ex' }).filter(a => a.action.startsWith('explorer.'))
    assert.deepEqual(rows.map(a => [a.action, a.detail, a.ok, a.actor.username, a.orgId]), [
        ['explorer.shell', '/api/pods/shop/db/exec', true, 'alice', 'org-a'], ['explorer.change', 'DELETE /api/resources/pods/shop/web', true, 'alice', 'org-a']])
})

test('an answer that breaks off ends — the page does not wait for ever', { timeout: 5000 }, async () => {
    await assert.rejects(call('/api/broken', 'admin').then(r => r.text()))
    const page = await call('/broken/page', 'admin', { headers: { accept: 'text/html' } })
    assert.equal(page.status, 503); assert.match((await page.json()).error, /broke off/)
})

test('an open shell or stream ends when the access does', { timeout: 5000 }, async () => {
    accessCheck.ms = 40
    try {
        const ws = new WebSocket(url.replace('http', 'ws') + '/api/pods/shop/db/exec', { headers: { cookie: 'token=admin' } })
        await new Promise((ok, no) => { ws.on('open', ok); ws.on('error', no) })
        const stream = (await call('/api/events', 'dev')).body.getReader(); await stream.read()
        await new Promise(r => setTimeout(r, 150))
        assert.equal(ws.readyState, WebSocket.OPEN, 'nothing changed: it stays')
        const closed = new Promise(r => ws.on('close', r)), admin = USERS.admin
        delete USERS.admin; USERS.dev = { ...USERS.dev, clusterAccess: ONLY(['payroll']) }
        await closed
        await assert.rejects(async () => { while (!(await stream.read()).done); throw new Error('ended') })
        USERS.admin = admin
    } finally { accessCheck.ms = 60000 }
})

test('revenue: per currency, by what is really paid', () => {
    const later = new Date(Date.now() + 9e9).toISOString(), past = new Date(Date.now() - 1e6).toISOString()
    const cf = { plan: 'PRO', provider: 'cashfree' }
    const r = revenueOf([
        { ...cf, paymentStatus: 'active', currency: 'USD', billingCycle: 'monthly' }, { ...cf, paymentStatus: 'paid', currency: 'INR', billingCycle: 'yearly', endsAt: later },
        { ...cf, paymentStatus: 'paid', currency: 'INR', billingCycle: 'yearly', endsAt: past }, { ...cf, paymentStatus: 'canceled', currency: 'USD', endsAt: later }, { ...cf, paymentStatus: 'past_due', currency: 'USD' },
        { plan: 'PRO', renewsAt: later }, { plan: 'FREE', trialEndsAt: later }, { plan: 'ENTERPRISE', billing: { amount: '12000', cycle: 'annual', currency: 'EUR' } }, { plan: 'MEMBER' }, undefined
    ], { USD: { monthly: 49 }, INR: { yearly: 36000 } })
    assert.deepEqual(r, { monthly: { USD: 49, INR: 3000, EUR: 1000 }, paying: 3, pastDue: 1, ending: 1, given: 1 })
})

test('Admin Console on the real server', async (t) => {
    const srv = await startServer({ KUBEEZ_TRIAL_DAYS: '14' })
    t.after(() => srv.stop())
    const api = client(srv), file = path.join(srv.dataDir, 'clusters.json')
    const root = (await api('POST', '/api/auth/login', null, { username: 'root', password: 'secret123' })).data
    const ann = (await api('POST', '/api/auth/register', null, { username: 'ann', password: 'annpass123', email: 'ann@example.com' })).data
    const su = (m, p, b) => api(m, `/api/superadmin${p}`, root.token, b)
    const row = async (name) => (await su('GET', '/users')).data.find(u => u.username === name)

    assert.ok((await row('ann')).effective.trial.daysLeft > 0)
    let stats = (await su('GET', '/stats')).data
    assert.deepEqual([stats.workspaces.total, stats.users.total, stats.trials, stats.plans.PRO], [2, 2, 1, 0])

    // editing the limits of a workspace in its trial does not end the trial
    assert.equal((await su('PUT', `/users/${ann.user.id}/limits`, { plan: 'FREE', maxClusters: 2, maxNodes: 5, maxMembers: 1 })).status, 200)
    assert.ok((await row('ann')).effective.trial.daysLeft > 0)
    // what makes no sense is refused
    for (const b of [{ plan: 'GOLD' }, { plan: 'PRO', maxClusters: 0 }, { plan: 'PRO', maxNodes: 'x' }, { plan: 'ENTERPRISE', billing: { paymentLink: 'javascript:alert(1)' } }, { plan: 'ENTERPRISE', billing: { amount: 'abc' } }])
        assert.equal((await su('PUT', `/users/${ann.user.id}/limits`, b)).status, 400, JSON.stringify(b))
    assert.equal((await su('PUT', '/users/nobody/limits', { plan: 'PRO' })).status, 404)

    // an Enterprise deal: the renewal date stays when only the notes change
    const deal = { amount: 1200, cycle: 'annual', currency: 'INR', notes: 'PO 7', renewsAt: '2030-05-01' }
    await su('PUT', `/users/${ann.user.id}/limits`, { plan: 'ENTERPRISE', billing: deal })
    await su('PUT', `/users/${ann.user.id}/limits`, { plan: 'ENTERPRISE', billing: { ...deal, renewsAt: '', notes: 'PO 8' } })
    const s = (await row('ann')).subscription
    assert.deepEqual([s.renewsAt.slice(0, 10), s.billing.notes, s.maxMembers], ['2030-05-01', 'PO 8', 9999])
    assert.deepEqual((await su('GET', '/stats')).data.revenue.monthly, { INR: 100 })
    for (const p of ['/api/billing/subscription', '/api/license/status', '/api/billing/plan']) assert.doesNotMatch(JSON.stringify((await api('GET', p, ann.token)).data), /PO 8/, p)

    // a member holds no plan; the cluster list names the owner, not the last admin
    assert.equal((await api('POST', '/api/admin/users', ann.token, { username: 'bob', password: 'bobpass1234', email: 'bob@example.com', role: 'admin' })).status, 200)
    const bob = await row('bob')
    assert.equal((await su('PUT', `/users/${bob.id}/limits`, { plan: 'PRO' })).status, 400)
    fs.writeFileSync(file, JSON.stringify([{ id: 'c1', clusterName: 'one', orgId: ann.user.orgId, ownerId: 'gone', status: 'healthy', imported: true, nodeCount: 3, masterNodes: [], workerNodes: [] }]))
    const c = (await su('GET', '/clusters')).data[0]
    assert.deepEqual([c.ownerName, c.ownerPlan, c.nodeCount], ['ann', 'ENTERPRISE', 3])
    assert.deepEqual((await su('GET', '/incidents')).data, { total: 0, open: 0, incidents: [] })
    for (const p of ['/stats', '/clusters', '/incidents', '/users']) assert.equal((await api('GET', `/api/superadmin${p}`, ann.token)).status, 403, p)

    // deleting: never half a workspace
    assert.equal((await su('DELETE', `/users/${root.user.id}`)).status, 400)
    const half = await su('DELETE', `/users/${ann.user.id}`)
    assert.equal(half.status, 409); assert.deepEqual(half.data.workspace, { members: 1, clusters: 1 })
    assert.ok(await row('ann'))
    assert.equal((await su('DELETE', `/users/${ann.user.id}`, { workspace: true })).status, 200)
    assert.deepEqual((await su('GET', '/users')).data.map(u => u.username), ['root'])
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), [])
})

test('a renewing Cashfree subscription: the plan is not edited, nor the workspace deleted, behind its back', () => {
    const paid = { plan: 'PRO', provider: 'cashfree', cashfreeSubscriptionId: 'kz_1', paymentStatus: 'active', maxClusters: 10 }
    const u = { id: 'u-pay', username: 'payer', role: 'admin', orgId: 'org-p', subscription: { ...paid } }
    authService.users.push(u)
    assert.throws(() => authService.updateUserSubscription('u-pay', 'ENTERPRISE'), e => e.status === 409 && /Cashfree/.test(e.message))
    assert.deepEqual(u.subscription, paid)
    // paid once: still editable, and the payments counted stay counted
    u.subscription = { plan: 'PRO', provider: 'cashfree', prepaid: true, endsAt: '2031-01-01T00:00:00.000Z', paymentStatus: 'paid', paidOrders: ['o1'] }
    const s = authService.updateUserSubscription('u-pay', 'PRO', 12, 60, 7).subscription
    assert.deepEqual([s.maxClusters, s.endsAt.slice(0, 4), s.paidOrders, s.renewsAt], [12, '2031', ['o1'], undefined])
    assert.deepEqual(authService.updateUserSubscription('u-pay', 'FREE').subscription, { plan: 'FREE', maxClusters: 1, maxNodes: 5, maxMembers: 1, paidOrders: ['o1'] })
})
