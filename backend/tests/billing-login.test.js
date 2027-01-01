// Login: who owns an email, emailed codes, the lockout. Billing: a payment that took
// over an older subscription, one approved after the page was closed, cancelling what has
// already ended, Enterprise deals, limits with connected clusters, an expired license.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import jwt from 'jsonwebtoken'
import { startServer, client, tempDataDir } from './helpers/server.js'

const DATA = tempDataDir()
Object.assign(process.env, { KUBEEZ_DATA_DIR: DATA, APP_SECRET: 'test-secret', KUBEEZ_MODE: 'saas' })
let smtp
const mails = []
before(async () => {
    smtp = net.createServer(sock => {
        let data = false, buf = '', msg = ''
        const say = (l) => sock.write(l + '\r\n')
        say('220 test')
        sock.on('error', () => { })
        sock.on('data', d => {
            buf += d
            for (let i; (i = buf.indexOf('\r\n')) >= 0;) {
                const line = buf.slice(0, i); buf = buf.slice(i + 2)
                if (data) { if (line === '.') { data = false; mails.push(msg); msg = ''; say('250 ok') } else msg += line + '\n'; continue }
                const c = line.slice(0, 4).toUpperCase()
                if (c === 'EHLO') sock.write('250-test\r\n250-AUTH PLAIN LOGIN\r\n250 OK\r\n'); else if (c === 'AUTH') say('235 ok'); else if (c === 'DATA') { data = true; say('354 go') } else if (c === 'QUIT') { say('221 bye'); sock.end() } else say('250 ok')
            }
        })
    })
    await new Promise(r => smtp.listen(0, '127.0.0.1', r))
    Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.address().port), SMTP_SECURE: 'false', SMTP_USER: 'k@example.com', SMTP_PASS: 'x', EMAIL_FROM: 'k@example.com' })
})
after(() => { smtp.close(); fs.rmSync(DATA, { recursive: true, force: true }) })
const codes = (to) => mails.filter(m => m.includes(to)).map(m => (m.replace(/=\r?\n/g, '').match(/code is: (\d{6})/) || [])[1]).filter(Boolean)
const { authService: auth } = await import('../src/services/authService.js')

test('someone else signed up with my email: signing in with Google makes their password useless', async () => {
    assert.equal(await auth.registerUser('thief', 'thiefpass123', 'owner@example.com'), null)
    const token = await auth.signInWithProvider({ provider: 'google', subject: 'g1', email: 'owner@example.com', name: 'Owner' }, { allowSignup: true })
    assert.equal(auth.verifyToken(token).username, 'thief')
    await assert.rejects(auth.login('thief', 'thiefpass123'), /Wrong username or password/)
    assert.equal(auth.findByLogin('thief').passwordSet, false)
})

test('a sign-up nobody confirmed: forgot password proves the email; after a day the name and email are free', async () => {
    await auth.registerUser('wait', 'waitpass123', 'wait@example.com')
    await assert.rejects(auth.registerUser('other', 'otherpass123', 'WAIT@example.com'), /waiting for its code/)
    await auth.forgotPassword('wait@example.com')
    const ticket = auth.verifyResetCode('wait@example.com', codes('wait@example.com').at(-1))
    await auth.resetPassword('wait@example.com', { ticket }, 'mynewpass123')
    assert.ok(await auth.login('wait@example.com', 'mynewpass123'), 'no second code is asked for')
    await assert.rejects(auth.registerUser('wait', 'otherpass123', 'new@example.com'), /already taken/)

    await auth.registerUser('squat', 'squatpass123', 'late@example.com')
    auth.findByLogin('squat').createdAt = new Date(Date.now() - 25 * 3600e3).toISOString()
    assert.equal(await auth.registerUser('late', 'latepass123', 'late@example.com'), null)
    assert.equal(auth.findByLogin('squat'), null)
    assert.equal(auth.findByLogin('late@example.com').username, 'late')
})

test('at most 5 emailed codes an hour for one account; the count is not shown to anyone', async () => {
    const u = auth.findByLogin('wait'); u.codesSent = []
    const before = codes('wait@example.com').length
    for (let i = 0; i < 8; i++) { u.resetRequestedAt = 0; assert.equal(await auth.forgotPassword('wait'), true) }
    assert.equal(codes('wait@example.com').length - before, 5)
    assert.equal(auth.toSafeUser(u).codesSent, undefined)
})

test('the lockout counts tries sent at the same moment; the right password after that waits too', async () => {
    const tries = await Promise.allSettled(Array.from({ length: 25 }, () => auth.login('wait', 'nope')))
    assert.equal(tries.filter(t => /Wrong username/.test(t.reason?.message)).length, 10)
    await assert.rejects(auth.login('wait', 'mynewpass123'), /Too many failed attempts/)
})

test('two sign-ups with the same name at the same moment: one account', async () => {
    const r = await Promise.allSettled([auth.registerUser('twin', 'twinpass123', 'a@example.com'), auth.registerUser('twin', 'twinpass123', 'b@example.com')])
    assert.deepEqual(r.map(x => x.status).sort(), ['fulfilled', 'rejected'])
    assert.equal(auth.users.filter(u => u.username === 'twin').length, 1)
})

test('self-hosted: an expired license says so, with the Free limits; connected clusters count with their nodes', async () => {
    const { licenseService } = await import('../src/services/licenseService.js')
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
    fs.writeFileSync(path.join(DATA, 'public.pem'), publicKey)
    fs.writeFileSync(path.join(DATA, 'clusters.json'), JSON.stringify([{ id: 'eks', clusterName: 'eks', imported: true, nodeCount: 4, masterNodes: [], workerNodes: [] }]))
    const key = (exp, systemId = licenseService.getSystemId()) => jwt.sign({ plan: 'PRO', maxClusters: 3, maxNodes: 6, systemId, exp: Math.floor(Date.now() / 1000) + exp }, privateKey, { algorithm: 'RS256' })
    const save = (k) => fs.writeFileSync(path.join(DATA, 'license.json'), JSON.stringify({ licenseKey: k }))
    process.env.KUBEEZ_MODE = 'selfhosted'
    try {
        save(key(3600))
        assert.equal((await licenseService.checkEnforcementLimit('x', 'admin', 1, 2)).allowed, true)
        assert.match((await licenseService.checkEnforcementLimit('x', 'admin', 1, 3)).error, /using 4, requesting 3/)
        save(key(-60))
        const s = await licenseService.getLicenseState()
        assert.deepEqual([s.status, s.plan, s.maxClusters, s.maxNodes], ['expired', 'PRO', 1, 5])
        assert.match((await licenseService.checkEnforcementLimit('x', 'admin', 1, 1)).error, /license of this server has expired/)
        await assert.rejects(licenseService.activateLicense(key(-60)), /expired/)
        save(key(-60, 'SYS-OTHER'))
        assert.equal((await licenseService.getLicenseState()).status, 'unlicensed')
        assert.throws(() => licenseService.parseLicenseKey(jwt.sign({ plan: 'PRO', exp: 9e9 }, 'guess')), /Invalid/)
    } finally { process.env.KUBEEZ_MODE = 'saas' }
})

test('billing against a fake Cashfree', { timeout: 60000 }, async (t) => {
    const SECRET = 'cf-test-secret', orders = new Map(), subs = new Map(), cancels = []
    let cancelWorks = true, down = false
    const fake = http.createServer((req, res) => {
        let body = ''
        req.on('data', c => { body += c }).on('end', () => {
            const j = body ? JSON.parse(body) : null, send = (c, o) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
            const [, , kind, id, act] = req.url.split('/').map(decodeURIComponent)
            if (down) return send(500, { message: 'down' })
            if (act === 'manage') { cancels.push(id); if (!cancelWorks || /CANCEL/.test(subs.get(id)?.subscription_status)) return send(400, { message: 'not possible in this state' }); subs.get(id).subscription_status = 'CANCELLED'; return send(200, {}) }
            if (kind === 'plans') return send(200, {})
            if (kind === 'orders' && j) { orders.set(j.order_id, { ...j, order_status: 'ACTIVE', payment_session_id: 'ps' }); return send(200, orders.get(j.order_id)) }
            if (kind === 'subscriptions' && j) { subs.set(j.subscription_id, { ...j, subscription_status: 'INITIALIZED', subscription_session_id: 'ss' }); return send(200, subs.get(j.subscription_id)) }
            const found = (kind === 'orders' ? orders : subs).get(id)
            return found ? send(200, found) : send(404, { message: 'not found' })
        })
    })
    await new Promise(r => fake.listen(0, '127.0.0.1', r))
    const srv = await startServer({
        CASHFREE_CLIENT_ID: 'id', CASHFREE_CLIENT_SECRET: SECRET, CASHFREE_TEST_BASE_URL: `http://127.0.0.1:${fake.address().port}/pg`, CASHFREE_TEST_SYNC_MS: '300',
        CASHFREE_INR_FROM_USD: 'false', CASHFREE_PRO_MONTHLY_INR: '3699', CASHFREE_PRO_YEARLY_INR: '36699', KUBEEZ_COUPONS: 'LAUNCH:20', SMTP_USER: '', SMTP_PASS: '', SMTP_HOST: ''
    })
    t.after(async () => { await srv.stop(); fake.close() })
    const api = client(srv)
    const hook = async (data) => {
        const raw = JSON.stringify({ type: 'X', data }), ts = '1', sig = crypto.createHmac('sha256', SECRET).update(ts + raw).digest('base64')
        return (await fetch(`${srv.url}/api/cashfree/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-webhook-timestamp': ts, 'x-webhook-signature': sig }, body: raw })).status
    }
    const join = async (u) => (await api('POST', '/api/auth/register', null, { username: u, password: 'secret123', email: `${u}@example.com` })).data
    const plan = async (u) => (await api('GET', '/api/license/status', u.token)).data
    const buy = (u, cycle) => api('POST', '/api/cashfree/checkout', u.token, { currency: 'INR', cycle, phone: '9876543210' })
    const until = async (f) => { for (let i = 0; i < 50; i++) { if (await f()) return true; await new Promise(r => setTimeout(r, 100)) } return false }
    const approve = (id) => Object.assign(subs.get(id), { subscription_status: 'ACTIVE', next_schedule_date: new Date(Date.now() + 20 * 864e5).toISOString() })
    const [ann, ben, cat, ent] = await Promise.all(['annie', 'benny', 'cathy', 'entco'].map(join))
    const root = (await api('POST', '/api/auth/login', null, { username: 'root', password: 'secret123' })).data

    // approved after the page was closed, and no webhook: found by the periodic check
    const sub = (await buy(ann, 'monthly')).data.subscriptionId
    approve(sub)
    assert.ok(await until(async () => (await plan(ann)).planCode === 'PRO'), 'Pro without a webhook')

    // a year paid once takes over; Cashfree does not cancel the old one yet: its events change nothing
    cancelWorks = false
    const dir = path.join(srv.dataDir, 'users.json'), stored = (n) => JSON.parse(fs.readFileSync(dir, 'utf8')).find(u => u.username === n)
    await until(async () => (await buy(ann, 'yearly')).status === 200 || (await new Promise(r => setTimeout(r, 900)), false))
    const order = [...orders.keys()].at(-1)
    orders.get(order).order_status = 'PAID'
    assert.equal(await hook({ order: { order_id: order } }), 200)
    const end = (await plan(ann)).expiresAt
    assert.ok(Date.parse(end) > Date.now() + 380 * 864e5, 'after the month already paid for')
    assert.equal(await hook({ subscription_id: sub }), 200)
    assert.deepEqual([(await plan(ann)).expiresAt, (await plan(ann)).prepaid], [end, true])
    assert.deepEqual(stored('annie').cashfreeReplaced, [sub])
    cancelWorks = true
    assert.ok(await until(() => subs.get(sub).subscription_status === 'CANCELLED' && !stored('annie').cashfreeReplaced), 'cancelled at the next check')
    assert.equal((await plan(ann)).expiresAt, end)

    // cancelled in the UPI app already: Cancel here still works, and says until when
    const s2 = (await buy(ben, 'monthly')).data.subscriptionId
    approve(s2); await hook({ subscription_id: s2 })
    subs.get(s2).subscription_status = 'CUSTOMER_CANCELLED'
    const c = await api('POST', '/api/cashfree/cancel', ben.token, {})
    assert.equal(c.status === 200 || /no active subscription/.test(c.data.error), true, JSON.stringify(c.data))
    assert.equal((await plan(ben)).autoRenew, false); assert.equal((await plan(ben)).planCode, 'PRO')
    // refused for real: nothing changes here
    const s3 = (await buy(cat, 'monthly')).data.subscriptionId
    approve(s3); await hook({ subscription_id: s3 }); cancelWorks = false
    assert.equal((await api('POST', '/api/cashfree/cancel', cat.token, {})).status, 503)
    assert.equal((await plan(cat)).autoRenew, true); cancelWorks = true
    // on hold: told what to do, and Cancel says it is over now
    subs.get(s3).subscription_status = 'ON_HOLD'; await hook({ subscription_id: s3 })
    assert.match((await buy(cat, 'monthly')).data.error, /payment of your subscription failed/)
    assert.match((await api('POST', '/api/cashfree/cancel', cat.token, {})).data.message, /on Free now/)
    assert.equal((await plan(cat)).planCode, 'FREE')

    // Enterprise is never replaced by Pro
    const s4 = (await buy(ent, 'monthly')).data.subscriptionId
    assert.equal((await api('PUT', `/api/superadmin/users/${ent.user.id}/limits`, root.token, { plan: 'ENTERPRISE' })).status, 200)
    approve(s4); await hook({ subscription_id: s4 })
    assert.equal((await plan(ent)).planCode, 'ENTERPRISE')
    assert.ok(await until(() => subs.get(s4).subscription_status === 'CANCELLED'))
    assert.equal((await buy(ent, 'yearly')).status, 409)

    // the dashboard's "Test" names a payment that does not exist: accepted; Cashfree down: sent again later
    assert.equal(await hook({ order: { order_id: 'test' } }), 200); assert.equal(await hook({ subscription_id: 'test' }), 200)
    down = true; assert.equal(await hook({ order: { order_id: order } }), 500); down = false

    // who bought and cancelled is in the audit trail
    const trail = fs.readdirSync(path.join(srv.dataDir, 'audit')).flatMap(f => fs.readFileSync(path.join(srv.dataDir, 'audit', f), 'utf8').trim().split('\n').map(JSON.parse)).filter(r => r.orgId === cat.user.orgId)
    assert.ok(trail.some(r => r.action === 'billing.checkout' && r.actor.username === 'cathy') && trail.some(r => r.action === 'billing.cancel') && trail.some(r => r.action === 'billing.plan_changed'))

    // promo codes cannot be guessed for ever
    let last; for (let i = 0; i < 31; i++) last = await api('GET', `/api/cashfree/coupon?code=X${i}`, ann.token)
    assert.equal(last.status, 429)
})
