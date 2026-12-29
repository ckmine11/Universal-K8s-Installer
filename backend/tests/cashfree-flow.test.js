// Billing end to end: the real server against a fake Cashfree (and a fake
// exchange-rate source). Checkout in rupees and dollars, the one-time payment
// for a year, the signed webhook, counting a payment once, a renewing
// subscription starting when paid-once Pro ends, and a price that changed.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import crypto from 'node:crypto'
import { startServer, client } from './helpers/server.js'

const SECRET = 'cf-test-secret'
let fake, srv, api, alice, bob, carol, dave
const seen = []                       // requests the fake Cashfree received
const orders = new Map()              // order_id → order (status set by the test)
const subs = new Map()

function startFake() {
    return new Promise(resolve => {
        const s = http.createServer((req, res) => {
            let body = ''
            req.on('data', c => { body += c })
            req.on('end', () => {
                const json = body ? JSON.parse(body) : null
                seen.push({ method: req.method, url: req.url, headers: req.headers, body: json })
                const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)) }
                if (req.url.startsWith('/fx')) return send(200, { amount: 1, base: 'USD', date: '2026-12-28', rates: { INR: 93.5 } })
                if (req.headers['x-client-secret'] !== SECRET) return send(401, { message: 'authentication Failed' })
                if (req.method === 'POST' && req.url === '/pg/plans') return send(200, { plan_id: json.plan_id })
                if (req.method === 'POST' && req.url === '/pg/orders') {
                    const o = { ...json, order_status: 'ACTIVE', payment_session_id: `ps_${json.order_id}` }
                    orders.set(json.order_id, o)
                    return send(200, o)
                }
                if (req.method === 'GET' && req.url.startsWith('/pg/orders/')) {
                    const o = orders.get(decodeURIComponent(req.url.slice('/pg/orders/'.length)))
                    return o ? send(200, o) : send(404, { message: 'order not found' })
                }
                if (req.method === 'POST' && req.url === '/pg/subscriptions') {
                    const sub = { ...json, subscription_status: 'INITIALIZED', subscription_session_id: `ss_${json.subscription_id}` }
                    subs.set(json.subscription_id, sub)
                    return send(200, sub)
                }
                if (req.method === 'GET' && req.url.startsWith('/pg/subscriptions/')) {
                    const sub = subs.get(decodeURIComponent(req.url.slice('/pg/subscriptions/'.length)))
                    return sub ? send(200, sub) : send(404, { message: 'subscription not found' })
                }
                send(404, { message: 'no such fake endpoint' })
            })
        })
        s.listen(0, '127.0.0.1', () => resolve(s))
    })
}

const register = async (u) => (await api('POST', '/api/auth/register', null, { username: u, password: 'secret123', email: `${u}@example.com` })).data
const last = (method, url) => [...seen].reverse().find(r => r.method === method && r.url === url)

async function webhook(payload) {
    const raw = JSON.stringify(payload)
    const ts = String(Math.floor(Date.now() / 1000))
    const sig = crypto.createHmac('sha256', SECRET).update(ts + raw).digest('base64')
    const r = await fetch(`${srv.url}/api/cashfree/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-webhook-timestamp': ts, 'x-webhook-signature': sig }, body: raw })
    return r.status
}

before(async () => {
    fake = await startFake()
    const base = `http://127.0.0.1:${fake.address().port}`
    srv = await startServer({
        CASHFREE_CLIENT_ID: 'cf-id', CASHFREE_CLIENT_SECRET: SECRET,
        CASHFREE_TEST_BASE_URL: `${base}/pg`, CASHFREE_TEST_FX_URL: `${base}/fx`,
        CASHFREE_INR_FROM_USD: 'true', CASHFREE_INR_DISCOUNT_PCT: '20',
        CASHFREE_PRO_MONTHLY_USD: '49', CASHFREE_PRO_HALFYEARLY_USD: '245', CASHFREE_PRO_YEARLY_USD: '490',
        CASHFREE_PRO_MONTHLY_INR: '3699',
        KUBEEZ_PUBLIC_URL: 'https://k8scluster.example',
        KUBEEZ_COUPONS: 'LAUNCH30:30:1:2099-12-31',
    })
    api = client(srv)
    alice = await register('alice')
    bob = await register('bob')
    carol = await register('carol')
    dave = await register('dave')
})
after(() => { srv?.stop(); fake?.close() })

test('prices: dollars as set, rupees from the exchange rate less 20 %; rupee 6 months / yearly paid once', async () => {
    // the rate is read a few seconds after the start
    let o
    for (let i = 0; i < 100; i++) {
        o = (await api('GET', '/api/cashfree/options', alice.token)).data
        if (o?.inrFollowsUsd) break
        await new Promise(r => setTimeout(r, 100))
    }
    assert.equal(o.available, true)
    assert.deepEqual(o.currencies, ['INR', 'USD'])
    assert.deepEqual(o.prices.USD, { monthly: 49, halfyearly: 245, yearly: 490 })
    assert.deepEqual(o.prices.INR, { monthly: 3699, halfyearly: 18299, yearly: 36699 })
    assert.deepEqual(o.inrFollowsUsd, { discountPct: 20, rate: 93.5 })
    assert.deepEqual(o.prepaid, { INR: ['halfyearly', 'yearly'], USD: [] })
    // the pricing page reads the same through /api/billing/plan
    assert.deepEqual((await api('GET', '/api/billing/plan', alice.token)).data.checkout.prices.INR, o.prices.INR)
})

test('a price the customer did not see is never charged', async () => {
    const r = await api('POST', '/api/cashfree/checkout', alice.token, { currency: 'INR', cycle: 'yearly', phone: '9876543210', amount: 30000 })
    assert.equal(r.status, 409)
    assert.equal(r.data.priceChanged, true)
    assert.equal(r.data.amount, 36699)
    assert.equal(last('POST', '/pg/orders'), undefined)
})

let orderId
test('rupees, yearly: a one-time order; paid → Pro for 12 months, counted once', async () => {
    const r = await api('POST', '/api/cashfree/checkout', alice.token, { currency: 'INR', cycle: 'yearly', phone: '+91 98765 43210', amount: 36699 })
    assert.equal(r.status, 200, JSON.stringify(r.data))
    assert.equal(r.data.kind, 'order')
    orderId = r.data.orderId
    assert.equal(r.data.paymentSessionId, `ps_${orderId}`)

    const req = last('POST', '/pg/orders').body
    assert.equal(req.order_amount, 36699)
    assert.equal(req.order_currency, 'INR')
    assert.equal(req.customer_details.customer_phone, '9876543210')
    assert.match(req.customer_details.customer_id, /^[A-Za-z0-9]{3,50}$/)
    assert.equal(req.order_meta.return_url, `https://k8scluster.example/settings?tab=licensing&cf_order=${orderId}`)
    assert.equal(req.order_meta.notify_url, 'https://k8scluster.example/api/cashfree/webhook')
    assert.equal(req.order_tags.kubeez_user, alice.user.id)
    assert.equal(req.order_tags.cycle, 'yearly')
    assert.ok(orderId.length <= 45 && /^[A-Za-z0-9_-]+$/.test(orderId))

    // back from Cashfree before paying: nothing changes
    let c = await api('POST', '/api/cashfree/confirm', alice.token, { orderId })
    assert.equal(c.data.status, 'ACTIVE')
    assert.equal(c.data.plan, 'FREE')

    // paid: the webhook (signed) turns Pro on
    orders.get(orderId).order_status = 'PAID'
    assert.equal(await webhook({ type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: orderId }, payment: { payment_status: 'SUCCESS' } } }), 200)
    const s1 = (await api('GET', '/api/license/status', alice.token)).data
    assert.equal(s1.prepaid, true)
    assert.equal(s1.autoRenew, false)
    const days = (Date.parse(s1.expiresAt) - Date.now()) / 864e5
    assert.ok(days > 360 && days < 367, `Pro for a year, got ${days} days`)

    // the same payment again (webhook repeated, the customer's return): no extra year
    assert.equal(await webhook({ type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: orderId } } }), 200)
    c = await api('POST', '/api/cashfree/confirm', alice.token, { orderId })
    assert.equal(c.data.status, 'PAID')
    assert.equal(c.data.plan, 'PRO')
    assert.equal((await api('GET', '/api/license/status', alice.token)).data.expiresAt, s1.expiresAt)

    // someone else's order is not theirs to confirm
    assert.equal((await api('POST', '/api/cashfree/confirm', bob.token, { orderId })).status, 404)
})

test('a forged webhook changes nothing', async () => {
    const r = await fetch(`${srv.url}/api/cashfree/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-webhook-timestamp': '1', 'x-webhook-signature': 'forged' }, body: JSON.stringify({ data: { order: { order_id: orderId } } }) })
    assert.equal(r.status, 401)
})

test('rupees, monthly while paid-once Pro runs: UPI Autopay or card, first charge when the year ends', async () => {
    await new Promise(r => setTimeout(r, 15e3 + 100))
    // one checkout per workspace per 15 s
    const endsAt = (await api('GET', '/api/license/status', alice.token)).data.expiresAt
    const r = await api('POST', '/api/cashfree/checkout', alice.token, { currency: 'INR', cycle: 'monthly', phone: '9876543210', amount: 3699 })
    assert.equal(r.status, 200, JSON.stringify(r.data))
    assert.equal(r.data.kind, 'subscription')
    const plan = last('POST', '/pg/plans').body
    assert.equal(plan.plan_currency, 'INR')
    assert.equal(plan.plan_recurring_amount, 3699)
    const sub = last('POST', '/pg/subscriptions').body
    assert.deepEqual(sub.authorization_details.payment_methods, ['upi', 'card'])
    assert.equal(Date.parse(sub.subscription_first_charge_time), Date.parse(endsAt))
})

test('dollars, yearly: a renewing subscription, international card only, phone with country code', async () => {
    let r = await api('POST', '/api/cashfree/checkout', bob.token, { currency: 'USD', cycle: 'yearly', phone: '4155550100', amount: 490 })
    assert.equal(r.status, 400)
    assert.match(r.data.error, /country code/)
    r = await api('POST', '/api/cashfree/checkout', bob.token, { currency: 'USD', cycle: 'yearly', phone: '+1 415 555 0100', amount: 490 })
    assert.equal(r.status, 200, JSON.stringify(r.data))
    assert.equal(r.data.kind, 'subscription')
    const plan = last('POST', '/pg/plans').body
    assert.equal(plan.plan_currency, 'USD')
    assert.equal(plan.plan_recurring_amount, 490)
    assert.equal(plan.plan_interval_type, 'YEAR')
    const sub = last('POST', '/pg/subscriptions').body
    assert.deepEqual(sub.authorization_details.payment_methods, ['card'])
    assert.equal(sub.customer_details.customer_phone, '+14155550100')
    assert.equal(sub.subscription_tags.currency, 'USD')

    // the mandate approved → Pro, renewing yearly
    const id = r.data.subscriptionId
    Object.assign(subs.get(id), { subscription_status: 'ACTIVE', next_schedule_date: new Date(Date.now() + 365 * 864e5).toISOString() })
    assert.equal(await webhook({ type: 'SUBSCRIPTION_STATUS_CHANGED', data: { subscription_details: { subscription_id: id } } }), 200)
    const s = (await api('GET', '/api/license/status', bob.token)).data
    assert.equal(s.autoRenew, true)
    assert.equal(s.billingCycle, 'yearly')
})

test('a promo code: lower prices shown, the discounted plan charged, counted once paid, then used up', async () => {
    assert.equal((await api('GET', '/api/cashfree/coupon?code=NOPE', carol.token)).status, 404)
    const c = (await api('GET', '/api/cashfree/coupon?code=launch30', carol.token)).data
    assert.equal(c.code, 'LAUNCH30')
    assert.equal(c.pct, 30)
    assert.deepEqual(c.prices.USD, { monthly: 34, halfyearly: 172, yearly: 343 })
    assert.equal(c.prices.INR.monthly, 2599)

    // the list price with the code: refused as a price the customer did not see
    let r = await api('POST', '/api/cashfree/checkout', carol.token, { currency: 'USD', cycle: 'monthly', phone: '+14155550100', amount: 49, coupon: 'LAUNCH30' })
    assert.equal(r.status, 409)
    assert.equal(r.data.amount, 34)

    r = await api('POST', '/api/cashfree/checkout', carol.token, { currency: 'USD', cycle: 'monthly', phone: '+14155550100', amount: 34, coupon: 'launch30' })
    assert.equal(r.status, 200, JSON.stringify(r.data))
    const plan = last('POST', '/pg/plans').body
    assert.equal(plan.plan_recurring_amount, 34)
    assert.equal(plan.plan_id, 'kubeez-pro-monthly-usd-34')
    const sub = last('POST', '/pg/subscriptions').body
    assert.equal(sub.subscription_tags.coupon, 'LAUNCH30')

    // not used until paid: someone else can still start with it
    assert.equal((await api('GET', '/api/cashfree/coupon?code=LAUNCH30', dave.token)).status, 200)
    Object.assign(subs.get(r.data.subscriptionId), { subscription_status: 'ACTIVE', next_schedule_date: new Date(Date.now() + 30 * 864e5).toISOString() })
    assert.equal(await webhook({ type: 'SUBSCRIPTION_STATUS_CHANGED', data: { subscription_details: { subscription_id: r.data.subscriptionId } } }), 200)
    // the same event again does not use it twice; the limit (1) is reached
    assert.equal(await webhook({ type: 'SUBSCRIPTION_STATUS_CHANGED', data: { subscription_details: { subscription_id: r.data.subscriptionId } } }), 200)
    const used = await api('GET', '/api/cashfree/coupon?code=LAUNCH30', dave.token)
    assert.equal(used.status, 404)
    assert.match(used.data.error, /fully used/)
    r = await api('POST', '/api/cashfree/checkout', dave.token, { currency: 'USD', cycle: 'monthly', phone: '+14155550100', amount: 34, coupon: 'LAUNCH30' })
    assert.equal(r.status, 400)
    assert.equal(r.data.couponInvalid, true)
})
