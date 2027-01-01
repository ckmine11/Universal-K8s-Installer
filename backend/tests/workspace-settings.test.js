// Delivery settings, Team & Roles, Approvals, Alerts and Settings — what went
// wrong quietly: protection lost with a damaged file or a partial save, a saved
// password sent to another host, approvals that could never be given or were used
// up by a refused request, and alert channels that could not be paused.
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import { tempDataDir } from './helpers/server.js'

const DATA = tempDataDir()
process.env.KUBEEZ_DATA_DIR = DATA
process.env.APP_SECRET ||= 'test-secret'
process.env.KUBEEZ_MODE = 'saas'
const node = { ip: '192.0.2.10', username: 'root', password: 'x' }
const cluster = (id, name, ownerId = 'ann') => ({ id, clusterName: name, orgId: 'org-a', ownerId, k8sVersion: '1.35.0', addons: {}, labels: {}, masterNodes: [node], workerNodes: [] })
fs.writeFileSync(path.join(DATA, 'clusters.json'), JSON.stringify([cluster('c1', 'prod'), cluster('c2', 'stage', 'bob')]))
const user = (id, role, extra = {}) => ({ id, username: id, email: `${id}@example.com`, orgId: 'org-a', role, password: 'x', subscription: { plan: id === 'ann' ? 'PRO' : 'MEMBER', maxMembers: 20 }, createdAt: '2026-01-01T00:00:00Z', ...extra })
fs.writeFileSync(path.join(DATA, 'users.json'), JSON.stringify([user('ann', 'admin'), user('bob', 'admin'), user('olga', 'operator'), user('vic', 'viewer', { clusterAccess: [{ type: 'cluster', clusterId: 'c1', role: 'viewer', namespaces: ['dev'] }] }), user('gus', 'viewer', { passwordSet: false }), user('root', 'superadmin', { orgId: 'org-root' })]))

const { deliveryStore } = await import('../src/services/deliveryStore.js')
const { approvalStore } = await import('../src/services/approvalStore.js')
const { notificationStore } = await import('../src/services/notificationStore.js')
const { roleStore, customRoleKey } = await import('../src/services/roleStore.js')
const { apiTokens } = await import('../src/services/apiTokens.js')
const { authService } = await import('../src/services/authService.js')
const { notifier } = await import('../src/services/notifier.js')
const { channelFor } = await import('../src/services/alertActions.js')
const { maskValue } = await import('../src/services/helmApps.js')
const { requireApproval } = await import('../src/services/approvals.js')
const { accessOn } = await import('../src/services/accessControl.js')
const { forgetCluster } = await import('../src/services/clusterCleanup.js')
const routers = Object.fromEntries(await Promise.all(['delivery', 'approvals', 'users', 'notifications'].map(async n => [n, (await import(`../src/routes/${n}.js`)).default])))
const licenseRouter = (await import('../src/routes/license.js')).default
const { healthRouter } = await import('../src/routes/health.js')

let base, server
let answer = 200   // what the protected handler below says
before(async () => {
    const app = express()
    app.use(express.json())
    // requireAuth inside the routers reads a real token; the others get req.user here
    app.use((req, res, next) => { const u = authService.getUserById(req.get('x-user')); if (u) { req.headers.authorization = `Bearer ${authService.generateToken(u)}`; req.user = { ...u, clusterAccess: u.clusterAccess || [] } } next() })
    app.use('/api/delivery', routers.delivery)
    app.use('/api/approvals', routers.approvals)
    app.use('/api/notifications', routers.notifications)
    app.use('/api/health', healthRouter)
    app.use('/api', licenseRouter)
    app.use('/api', routers.users)
    app.post('/api/clusters/:id/hibernate', (req, res, next) => { req.permissionCluster = { ...cluster(req.params.id, 'prod') }; next() }, requireApproval('hibernate'), (req, res) => res.status(answer).json({ ran: answer < 400 }))
    app.use((err, req, res, _next) => res.status(err.status || 500).json({ error: err.message }))
    await new Promise(r => { server = app.listen(0, '127.0.0.1', r) })
    base = `http://127.0.0.1:${server.address().port}`
})
after(() => { server?.close(); fs.rmSync(DATA, { recursive: true, force: true }) })
const call = async (who, method, url, body, headers = {}) => {
    const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': who, ...headers }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, data: await r.json().catch(() => ({})) }
}
const quiet = async (fn) => { const e = console.error; console.error = () => { }; try { return await fn() } finally { console.error = e } }
const damaged = (name, fn) => quiet(async () => {
    const f = path.join(DATA, name), good = fs.readFileSync(f, 'utf8')
    fs.writeFileSync(f, good.slice(0, 20))
    try { await fn(); assert.equal(fs.readFileSync(f, 'utf8'), good.slice(0, 20), `${name} was not written over`) } finally { fs.writeFileSync(f, good) }
})

describe('delivery settings', () => {
    let prod
    test('a partial save keeps the protection and the policies', async () => {
        prod = (await call('ann', 'POST', '/api/delivery/environments', { name: 'prod', clusterId: 'c1', namespace: 'shop', protected: true, cvePolicy: { mode: 'block', severity: 'HIGH' } })).data
        const r = await call('ann', 'PUT', `/api/delivery/environments/${prod.id}`, { autoRollback: 'ask' })
        assert.equal(r.status, 200)
        assert.equal(r.data.protected, true)
        assert.deepEqual(r.data.cvePolicy, { mode: 'block', severity: 'HIGH' })
        assert.equal((await call('ann', 'PUT', `/api/delivery/environments/${prod.id}`, { protected: false })).data.protected, false)
        await call('ann', 'PUT', `/api/delivery/environments/${prod.id}`, { protected: true })
    })
    test('a member limited to some namespaces sees only those environments', async () => {
        await call('ann', 'POST', '/api/delivery/environments', { name: 'dev', clusterId: 'c1', namespace: 'dev' })
        assert.deepEqual((await call('vic', 'GET', '/api/delivery/environments')).data.environments.map(e => e.name), ['dev'])
        assert.equal((await call('olga', 'GET', '/api/delivery/environments')).data.environments.length, 2)
    })
    test('a saved password is not taken along to another host', () => {
        const clean = (x) => ({ name: x.name, server: x.server, username: x.username })
        const repo = deliveryStore.saveRepo('org-a', { name: 'acme', url: 'https://charts.acme.io/a', username: 'bot', password: 'pw' })
        assert.throws(() => deliveryStore.saveRepo('org-a', { id: repo.id, name: 'acme', url: 'https://evil.example/a', username: 'bot' }), /enter the password again/)
        assert.equal(deliveryStore.saveRepo('org-a', { id: repo.id, name: 'acme', url: 'https://charts.acme.io/b', username: 'bot' }).hasPassword, true, 'same host: kept')
        const reg = deliveryStore.saveRegistry('org-a', { name: 'ghcr', server: 'ghcr.io', username: 'bot', password: 'pw' }, { clean })
        assert.throws(() => deliveryStore.saveRegistry('org-a', { id: reg.id, name: 'ghcr', server: 'evil.example', username: 'bot' }, { clean }), /enter the password again/)
        const git = deliveryStore.saveGitAccount('org-a', { name: 'gh', token: 'x'.repeat(30) })
        assert.throws(() => deliveryStore.saveGitAccount('org-a', { id: git.id, name: 'gh', apiUrl: 'https://evil.example/api' }), /enter the token again/)
        assert.equal(deliveryStore.saveGitAccount('org-a', { id: git.id, name: 'github', apiUrl: 'https://api.github.com' }).hasToken, true)
    })
    test('a repository says which tokens still use it', async () => {
        const repo = deliveryStore.repos('org-a')[0]
        apiTokens.create('org-a', { name: 'ci web', clusterId: 'c1', namespace: 'dev', release: 'web', repoId: repo.id, chart: 'web' }, { clusterIds: ['c1'], repoIds: [repo.id] })
        assert.deepEqual((await call('ann', 'GET', '/api/delivery/repos')).data.repos[0].usedBy, ['deploy token ci web'])
    })
    test('secrets are masked in what a promotion reports', () => {
        assert.notEqual(maskValue('db.password', 'hunter2'), 'hunter2')
        assert.equal(maskValue('image.tag', '1.4.2'), '1.4.2')
    })
    test('a damaged file is an error: freezes and protection do not disappear, tokens are refused', async () => {
        await damaged('delivery.json', async () => {
            assert.throws(() => deliveryStore.activeFreeze('org-a', 'c1'), /cannot be read/)
            const r = await call('ann', 'GET', '/api/delivery/environments')
            assert.equal(r.status, 500); assert.match(r.data.error, /delivery\.json cannot be read/)
            assert.equal((await call('ann', 'POST', '/api/delivery/environments', { name: 'x', clusterId: 'c1', namespace: 'x' })).status, 500)
        })
        await damaged('api-tokens.json', async () => assert.equal(apiTokens.verify('kzt_anything'), null))
        assert.equal(deliveryStore.environments('org-a').length, 2)
    })
})

describe('approvals', () => {
    const url = '/api/clusters/c1/hibernate', body = { namespace: 'dev' }
    const ask = (who = 'ann', b = body) => call(who, 'POST', '/api/approvals', { kind: 'action', action: 'hibernate', clusterId: 'c1', method: 'POST', path: url, body: b, reason: 'night shift' })
    const plan = (p) => { authService.getUserById('ann').subscription.plan = p }

    test('the answer says who else can approve; a refused request gives the approval back, a done one uses it', async () => {
        assert.equal((await call('ann', 'PUT', '/api/approvals/settings', { actions: { hibernate: true } })).status, 200)
        const first = await call('ann', 'POST', url, body)
        assert.equal(first.status, 428); assert.deepEqual(first.data.approvers, ['bob'])
        const id = (await ask()).data.id
        assert.equal((await call('bob', 'POST', `/api/approvals/${id}/approve`, {})).status, 200)
        answer = 409
        assert.equal((await call('ann', 'POST', url, body, { 'x-kubeez-approval': id })).status, 409)
        answer = 200
        assert.equal((await call('ann', 'POST', url, body, { 'x-kubeez-approval': id })).status, 200, 'the approval still works')
        assert.equal((await call('ann', 'POST', url, body, { 'x-kubeez-approval': id })).status, 403, 'and only once')
    })
    test('a change freeze is said before anyone is asked to approve', async () => {
        const f = deliveryStore.saveFreeze('org-a', { from: new Date(Date.now() - 1000).toISOString(), until: new Date(Date.now() + 3600e3).toISOString(), reason: 'Diwali sale' })
        try {
            assert.equal((await call('ann', 'POST', url, body)).status, 423)
            const o = await call('ann', 'POST', url, { ...body, overrideFreeze: 'urgent fix' })
            assert.equal(o.status, 428); assert.match(o.data.summary, /during a change freeze: urgent fix/)
        } finally { deliveryStore.removeFreeze('org-a', f.id) }
    })
    test('no deadlock when the plan ended: protected actions can be asked for, and protection can be taken off', async () => {
        plan('FREE')
        try {
            assert.equal((await ask('bob')).status, 200)
            assert.equal((await call('vic', 'POST', '/api/approvals', { kind: 'elevation', clusterId: 'c1', role: 'operator', minutes: 30, reason: 'fix ingress' })).status, 402)
            assert.equal((await call('ann', 'PUT', '/api/approvals/settings', { actions: { hibernate: true, 'cluster:delete': true } })).status, 402)
            assert.equal((await call('ann', 'PUT', '/api/approvals/settings', { actions: {} })).status, 200)
        } finally { plan('PRO') }
    })
    test('temporary access that ran out is taken back also when a page load noticed it first', () => {
        const r = approvalStore.add({ orgId: 'org-a', kind: 'elevation', clusterId: 'c1', role: 'operator', roleName: 'Operator', minutes: 30, requestedBy: { id: 'vic', username: 'vic' } })
        approvalStore.update(r.id, { status: 'active', until: new Date(Date.now() - 1000).toISOString() })
        approvalStore.list('org-a')
        assert.deepEqual(approvalStore.takeExpired().map(x => x.id), [r.id])
        assert.deepEqual(approvalStore.takeExpired(), [])
    })
    test('a deleted role or cluster cannot be approved; the history of a removed cluster stays', async () => {
        const role = roleStore.create('org-a', { name: 'On call', permissions: ['cluster:view'] })
        const r = (await call('vic', 'POST', '/api/approvals', { kind: 'elevation', clusterId: 'c1', role: customRoleKey(role.id), minutes: 30, reason: 'on call tonight' })).data
        assert.equal((await call('ann', 'DELETE', `/api/roles/${role.id}`)).status, 409, 'asked for: kept')
        roleStore.remove('org-a', role.id)
        assert.match((await call('ann', 'POST', `/api/approvals/${r.id}/approve`, {})).data.error, /role .* was deleted/)
        const gone = approvalStore.add({ orgId: 'org-a', kind: 'action', action: 'cluster:delete', clusterId: 'old', clusterName: 'old', summary: 'Remove old', requestedBy: { id: 'bob', username: 'bob' }, reason: 'retired' })
        assert.ok((await call('ann', 'GET', '/api/approvals')).data.requests.some(x => x.id === gone.id))
        assert.equal((await call('ann', 'POST', `/api/approvals/${gone.id}/approve`, {})).status, 409)
        assert.equal((await call('ann', 'POST', `/api/approvals/${gone.id}/deny`, {})).status, 200)
    })
    test('a damaged file does not switch the two-person rule off, and gives nobody more access', () => quiet(async () => {
        const f = path.join(DATA, 'approvals.json'), good = fs.readFileSync(f, 'utf8')
        fs.writeFileSync(f, '{"reque'); approvalStore._reset()
        try {
            assert.equal((await call('ann', 'POST', url, body)).status, 500)
            assert.ok(accessOn(authService.getUserById('vic'), cluster('c1', 'prod')).permissions.has('cluster:view'), 'pages keep working')
        } finally { fs.writeFileSync(f, good); approvalStore._reset() }
    }))
})

describe('team & roles', () => {
    test('a platform super admin does not turn into a workspace admin', async () => {
        assert.equal((await call('root', 'PUT', '/api/admin/users/root/role', { role: 'admin' })).status, 400)
        assert.equal(authService.getUserById('root').role, 'superadmin')
    })
    test('a rule for a deleted cluster does not block saving; deleting a cluster removes it', async () => {
        const vic = authService.getUserById('vic')
        vic.clusterAccess = [{ type: 'cluster', clusterId: 'gone', role: 'viewer' }]
        const r = await call('ann', 'PUT', '/api/admin/users/vic/cluster-access', { rules: [{ type: 'cluster', clusterId: 'gone', role: 'viewer' }, { type: 'cluster', clusterId: 'c1', role: 'none' }] })
        assert.equal(r.status, 200); assert.deepEqual(r.data.clusterAccess, [{ type: 'cluster', clusterId: 'c1', role: 'none' }])
        assert.equal((await call('ann', 'PUT', '/api/admin/users/vic/cluster-access', { rules: [{ type: 'cluster', clusterId: 'other', role: 'viewer' }] })).status, 400)
        vic.clusterAccess = [{ type: 'cluster', clusterId: 'c9', role: 'none' }, { type: 'label', key: 'env', value: 'prod', role: 'viewer' }]
        await forgetCluster('c9')
        assert.deepEqual(vic.clusterAccess, [{ type: 'label', key: 'env', value: 'prod', role: 'viewer' }])
    })
    test('an account without a password is told what to do', async () => {
        const r = await call('gus', 'POST', '/api/auth/change-password', { currentPassword: 'whatever', newPassword: 'LongEnough2026' })
        assert.equal(r.status, 400); assert.match(r.data.error, /no password yet.*Forgot password/)
    })
    test('a damaged account file is not "a new server"', () => quiet(async () => {
        const users = authService.users
        const f = path.join(DATA, 'users.json'), good = fs.readFileSync(f, 'utf8'), mode = process.env.KUBEEZ_MODE
        process.env.KUBEEZ_MODE = 'selfhosted'
        fs.writeFileSync(f, good.slice(0, 30))
        try {
            authService.loadUsers()
            assert.equal(authService.isSetupRequired(), false)
            assert.throws(() => authService.saveUsers(), /cannot be read/)
            await assert.rejects(authService.login('ann', 'x'), /account file cannot be read/)
        } finally { process.env.KUBEEZ_MODE = mode; fs.writeFileSync(f, good); authService.users = users; authService._unreadable = false }
    }))
})

describe('alerts', () => {
    let id
    test('a channel can be paused and renamed without sending its settings again', async () => {
        id = (await call('ann', 'POST', '/api/notifications/channels', { type: 'telegram', name: 'Team', config: { botToken: `12345:${'a'.repeat(30)}`, chatId: '-1001' } })).data.id
        assert.ok(id)
        assert.equal((await call('ann', 'PUT', `/api/notifications/channels/${id}`, { enabled: false })).status, 200)
        const ch = notificationStore.channels('org-a').find(c => c.id === id)
        assert.equal(ch.enabled, false); assert.equal(ch.config.chatId, '-1001'); assert.match(ch.config.botToken, /^12345:/)
        assert.equal((await call('ann', 'PUT', `/api/notifications/channels/${id}`, { config: { chatId: '' } })).status, 400, 'emptied on purpose: refused')
        await call('ann', 'PUT', `/api/notifications/channels/${id}`, { enabled: true })
    })
    test('deleting the only escalation channel turns escalation off, so the rules can still be saved', async () => {
        notificationStore.saveRules('org-a', { escalation: { enabled: true, channelIds: [id] } })
        assert.equal((await call('ann', 'DELETE', `/api/notifications/channels/${id}`)).status, 200)
        assert.equal(notificationStore.rules('org-a').escalation.enabled, false)
        assert.equal((await call('ann', 'PUT', '/api/notifications/rules', { cooldownMinutes: 5 })).status, 200)
        assert.equal((await call('ann', 'DELETE', `/api/notifications/channels/${id}`)).status, 404)
    })
    test('the quiet-hours summary keeps to what each channel receives', async () => {
        notificationStore.saveChannel('org-a', { type: 'webhook', name: 'c2 only', config: { url: 'https://127.0.0.1/x' }, routing: { clusters: ['c2'], minSeverity: 'info' } })
        notificationStore.saveRules('org-a', { quietHours: { enabled: true, start: '00:00', end: '23:59', timezone: 'UTC' } })
        await notifier.notify('org-a', { type: 'incident', severity: 'warning', title: 'prod only', clusterId: 'c1', clusterName: 'prod' }, { now: new Date('2026-10-01T10:00:00Z') })
        notificationStore.saveRules('org-a', { quietHours: { enabled: false } })
        await notifier.flushHeld({ only: 'org-a' })
        assert.match(notificationStore.publicView('org-a').history[0].outcome, /no channel is set to receive these/)
    })
    test('one bot in two chats: a button answers for the chat it was pressed in', () => {
        const list = [{ orgId: 'o', channel: { id: 'team', config: { chatId: '-100' } } }, { orgId: 'o', channel: { id: 'lead', config: { chatId: '@lead_alerts' } } }]
        assert.equal(channelFor(list, { callback_query: { message: { chat: { id: -100 } } } }).channel.id, 'team')
        assert.equal(channelFor(list, { callback_query: { message: { chat: { id: -7, username: 'lead_alerts' } } } }).channel.id, 'lead')
    })
    test('a damaged file keeps the channels', () => damaged('notifications.json', async () => {
        assert.equal((await call('ann', 'GET', '/api/notifications')).status, 500)
        await notifier.notify('org-a', { type: 'incident', severity: 'critical', title: 'x' })
        assert.doesNotThrow(() => notifier.start())
    }))
})

test('the plan: members never get the license key itself, and a licensed workspace has its plan code', async () => {
    const { licenseService } = await import('../src/services/licenseService.js')
    const real = licenseService.getLicenseState
    licenseService.getLicenseState = async () => ({ mode: 'selfhosted', licenseKey: 'eyJ.secret', plan: 'Pro', status: 'active', maxClusters: 9, maxNodes: 9 })
    try {
        const r = await call('vic', 'GET', '/api/license/status')
        assert.equal(r.status, 200); assert.equal(r.data.licenseKey, undefined); assert.equal(r.data.planCode, 'PRO')
    } finally { licenseService.getLicenseState = real }
})

describe('config backups', () => {
    test('the list says whose clusters a backup holds; an empty backup is refused', async () => {
        const r = await call('ann', 'GET', '/api/health/backups')
        assert.deepEqual(r.data.backupSystem.covers, { mine: ['prod'], others: [{ username: 'bob', clusters: ['stage'] }] })
        const made = await call('ann', 'POST', '/api/health/backups')
        assert.equal(made.status, 200); assert.equal(made.data.path, undefined, 'no server path')
        authService.users.push(user('zoe', 'admin'))
        assert.equal((await call('zoe', 'POST', '/api/health/backups')).status, 400)
    })
    test('a restore is not the way around "removing a cluster needs a second person"', async () => {
        const file = (await call('ann', 'POST', '/api/health/backups')).data.filename
        fs.writeFileSync(path.join(DATA, 'clusters.json'), JSON.stringify([cluster('c1', 'prod'), cluster('c2', 'stage', 'bob'), cluster('c3', 'new')]))
        const { clusterStore } = await import('../src/services/clusterStore.js')
        assert.equal((await clusterStore.getClusters()).length, 3)
        approvalStore.saveSettings('org-a', { actions: { 'cluster:delete': true } })
        const r = await call('ann', 'POST', '/api/health/backups/restore', { filename: file })
        assert.equal(r.status, 409); assert.match(r.data.error, /would remove new/)
        approvalStore.saveSettings('org-a', { actions: {} })
        assert.equal((await call('ann', 'POST', '/api/health/backups/restore', { filename: file })).status, 200)
    })
})
