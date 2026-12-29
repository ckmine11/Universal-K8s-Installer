// Billing with Cashfree: subscription states → plan (services/cashfreeBilling.js),
// the webhook signature, the API calls and the settings (services/cashfree.js).
// No network: subscriptions are plain objects, fetch is a stub.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { applyCashfreeSubscription, applyCashfreeOrder, subscriptionsToCheck } from '../src/services/cashfreeBilling.js'
import { verifyWebhookSignature, cashfreeConfig, cashfreeClient, checkoutOptions, normalizePhone, planIdFor, paymentMethodsFor, niceRupees, setUsdInrRate, API_VERSION } from '../src/services/cashfree.js'
import { nextRate, saneRate, fetchUsdInr } from '../src/services/fxRate.js'
import { effectiveSubscription } from '../src/services/plans.js'

const NOW = Date.parse('2027-01-01T00:00:00Z')
const owner = () => ({ id: 'u1', username: 'alice', subscription: { plan: 'FREE', maxClusters: 1, trialEndsAt: '2027-01-10T00:00:00Z' } })
const sub = (status, extra = {}) => ({
    subscription_id: 'kz_u1_a', subscription_status: status, next_schedule_date: '2027-02-01T10:00:00+05:30',
    subscription_tags: { kubeez_user: 'u1', plan: 'PRO', cycle: 'monthly' }, ...extra,
})
const apply = (s, users) => applyCashfreeSubscription(s, { users, now: NOW })

test('mandate approved (ACTIVE) → Pro, renewing on the next scheduled charge', () => {
    const users = [owner()]
    const r = apply(sub('ACTIVE'), users)
    assert.equal(r.changed, true)
    const s = users[0].subscription
    assert.equal(s.plan, 'PRO')
    assert.equal(s.maxClusters, 10)
    assert.equal(s.renewsAt, '2027-02-01T04:30:00.000Z')
    assert.equal(s.cashfreeSubscriptionId, 'kz_u1_a')
    assert.equal(s.paymentStatus, 'active')
    assert.equal(s.trialEndsAt, undefined)
    // the same state again changes nothing (repeated webhooks, the periodic check)
    assert.equal(apply(sub('ACTIVE'), users).changed, false)
})

test('still waiting for the customer or the bank → no change', () => {
    for (const st of ['INITIALIZED', 'BANK_APPROVAL_PENDING', 'BANK APPROVAL PENDING']) {
        const users = [owner()]
        const before = JSON.stringify(users)
        assert.equal(apply(sub(st), users).changed, false, st)
        assert.equal(JSON.stringify(users), before)
    }
})

test('a failed charge (ON_HOLD) keeps Pro, marked past_due; paid again → active', () => {
    const users = [owner()]
    apply(sub('ACTIVE'), users)
    assert.equal(apply(sub('ON_HOLD'), users).changed, true)
    assert.equal(users[0].subscription.plan, 'PRO')
    assert.equal(users[0].subscription.paymentStatus, 'past_due')
    apply(sub('ACTIVE', { next_schedule_date: '2027-03-01T10:00:00+05:30' }), users)
    assert.equal(users[0].subscription.paymentStatus, 'active')
    assert.equal(users[0].subscription.renewsAt, '2027-03-01T04:30:00.000Z')
})

test('cancelled → Pro until the period paid for ends, then Free', () => {
    const users = [owner()]
    apply(sub('ACTIVE'), users)
    apply(sub('CUSTOMER_CANCELLED'), users)
    const s = users[0].subscription
    assert.equal(s.plan, 'PRO')
    assert.equal(s.paymentStatus, 'canceled')
    assert.equal(s.endsAt, '2027-02-01T04:30:00.000Z')
    assert.equal(effectiveSubscription(s, NOW).plan, 'PRO')
    assert.equal(effectiveSubscription(s, Date.parse('2027-02-02T00:00:00Z')).plan, 'FREE')
    assert.equal(effectiveSubscription(s, Date.parse('2027-02-02T00:00:00Z')).maxClusters, 1)
    // a repeated cancel changes nothing
    assert.equal(apply(sub('CANCELLED'), users).changed, false)
})

test('ended after failed payments → Free at once (nothing was paid for)', () => {
    const users = [owner()]
    apply(sub('ACTIVE'), users)
    apply(sub('ON_HOLD'), users)
    apply(sub('CANCELLED'), users)
    assert.equal(users[0].subscription.plan, 'FREE')
    assert.equal(users[0].subscription.maxClusters, 1)
})

test('an abandoned or older subscription ending does not touch the current one', () => {
    const users = [owner()]
    apply(sub('ACTIVE'), users)
    const before = JSON.stringify(users)
    for (const st of ['LINK_EXPIRED', 'CANCELLED', 'ON_HOLD']) {
        assert.equal(apply(sub(st, { subscription_id: 'kz_u1_old' }), users).changed, false, st)
    }
    assert.equal(JSON.stringify(users), before)
})

test('a second active subscription replaces the first, which is to be cancelled', () => {
    const users = [owner()]
    apply(sub('ACTIVE'), users)
    const r = apply(sub('ACTIVE', { subscription_id: 'kz_u1_b' }), users)
    assert.equal(r.replaced, 'kz_u1_a')
    assert.equal(users[0].subscription.cashfreeSubscriptionId, 'kz_u1_b')
})

test('subscriptions of unknown users, untagged or with an unknown status change nothing', () => {
    const users = [owner()]
    const before = JSON.stringify(users)
    assert.equal(apply(sub('ACTIVE', { subscription_tags: { kubeez_user: 'someone-else' } }), users).changed, false)
    assert.equal(apply(sub('ACTIVE', { subscription_tags: null }), users).changed, false)
    assert.equal(apply({ subscription_status: 'ACTIVE' }, users).changed, false)
    apply(sub('ACTIVE'), users)
    const active = JSON.stringify(users)
    assert.equal(apply(sub('SOMETHING_NEW'), users).changed, false)
    assert.equal(JSON.stringify(users), active)
    assert.notEqual(active, before)
})

test('yearly subscriptions; ACTIVE without a next date → a cycle from now', () => {
    const users = [owner()]
    apply(sub('ACTIVE', { next_schedule_date: null, subscription_tags: { kubeez_user: 'u1', plan: 'PRO', cycle: 'yearly' } }), users)
    assert.equal(users[0].subscription.billingCycle, 'yearly')
    assert.equal(users[0].subscription.renewsAt, new Date(NOW + 365 * 864e5).toISOString())
})

test('6-month subscriptions keep their period; an unknown period counts as monthly', () => {
    const users = [owner()]
    apply(sub('ACTIVE', { next_schedule_date: null, subscription_tags: { kubeez_user: 'u1', plan: 'PRO', cycle: 'halfyearly' } }), users)
    assert.equal(users[0].subscription.billingCycle, 'halfyearly')
    assert.equal(users[0].subscription.renewsAt, new Date(NOW + 182 * 864e5).toISOString())
    const other = [owner()]
    apply(sub('ACTIVE', { subscription_tags: { kubeez_user: 'u1', plan: 'PRO', cycle: 'constructor' } }), other)
    assert.equal(other[0].subscription.billingCycle, 'monthly')
})

test('the currency is kept with the plan: rupees by default, dollars from the checkout tags', () => {
    const users = [owner()]
    apply(sub('ACTIVE'), users)
    assert.equal(users[0].subscription.currency, 'INR')
    apply(sub('ACTIVE', { subscription_id: 'sub_usd', subscription_tags: { kubeez_user: 'u1', plan: 'PRO', cycle: 'yearly', currency: 'USD' } }), users)
    assert.equal(users[0].subscription.currency, 'USD')
})

test('the periodic check covers paid Cashfree subscriptions only', () => {
    const users = [owner(), { id: 'u2', subscription: { plan: 'FREE', cashfreeSubscriptionId: 'x' } }, { id: 'u3', subscription: { plan: 'PRO' } }]
    apply(sub('ACTIVE'), users)
    assert.deepEqual(subscriptionsToCheck(users), ['kz_u1_a'])
})

test('webhook signature: base64 HMAC-SHA256 of timestamp + raw body', () => {
    const body = '{"type":"SUBSCRIPTION_STATUS_CHANGED","data":{}}'
    const ts = '1735689600000'
    const sig = crypto.createHmac('sha256', 'secret').update(ts + body).digest('base64')
    assert.equal(verifyWebhookSignature(Buffer.from(body), ts, sig, 'secret'), true)
    assert.equal(verifyWebhookSignature(body, ts, sig, 'secret'), true)
    assert.equal(verifyWebhookSignature(body + ' ', ts, sig, 'secret'), false)
    assert.equal(verifyWebhookSignature(body, '1735689600001', sig, 'secret'), false)
    assert.equal(verifyWebhookSignature(body, ts, sig, 'other'), false)
    assert.equal(verifyWebhookSignature(body, ts, '', 'secret'), false)
    assert.equal(verifyWebhookSignature(body, ts, sig, ''), false)
})

test('settings: sandbox unless production; prices per currency; webhook key defaults to the client secret', () => {
    const c = cashfreeConfig({ CASHFREE_CLIENT_ID: 'id', CASHFREE_CLIENT_SECRET: 's', CASHFREE_PRO_MONTHLY_INR: '3999', CASHFREE_PRO_YEARLY_INR: 'abc' })
    assert.equal(c.configured, true)
    assert.equal(c.mode, 'sandbox')
    assert.equal(c.baseUrl, 'https://sandbox.cashfree.com/pg')
    assert.deepEqual(c.prices, { INR: { monthly: 3999, halfyearly: null, yearly: null } })
    assert.equal(c.webhookSecret, 's')
    assert.deepEqual(c.paymentMethods, ['upi', 'card'])
    assert.equal(cashfreeConfig({ CASHFREE_ENV: 'PRODUCTION' }).baseUrl, 'https://api.cashfree.com/pg')
    assert.equal(cashfreeConfig({}).configured, false)
    assert.equal(planIdFor('monthly', 3999), 'kubeez-pro-monthly-3999')
    assert.equal(planIdFor('yearly', 490, 'USD'), 'kubeez-pro-yearly-usd-490')
})

test('rupees and dollars: each currency with a price is offered; dollars are card only', () => {
    const env = {
        CASHFREE_CLIENT_ID: 'i', CASHFREE_CLIENT_SECRET: 's',
        CASHFREE_PRO_MONTHLY_INR: '4900', CASHFREE_PRO_HALFYEARLY_INR: '14000', CASHFREE_PRO_YEARLY_INR: '49000',
        CASHFREE_PRO_MONTHLY_USD: '49', CASHFREE_PRO_HALFYEARLY_USD: '245', CASHFREE_PRO_YEARLY_USD: '490',
    }
    const c = cashfreeConfig(env, { rate: null })
    // 6 months / yearly in rupees are paid once: any amount
    assert.deepEqual(c.prices, { INR: { monthly: 4900, halfyearly: 14000, yearly: 49000 }, USD: { monthly: 49, halfyearly: 245, yearly: 490 } })
    // a renewing monthly rupee subscription of ₹15,000 or more is not offered (each charge would need approval)
    assert.equal(cashfreeConfig({ ...env, CASHFREE_PRO_MONTHLY_INR: '16000' }, { rate: null }).prices.INR.monthly, null)
    assert.equal(cashfreeConfig({ ...env, CASHFREE_PRO_MONTHLY_INR: '16000', CASHFREE_INR_ABOVE_15000: 'true' }, { rate: null }).prices.INR.monthly, 16000)
    // 0 = not sold that way
    assert.deepEqual(cashfreeConfig({ ...env, CASHFREE_PRO_HALFYEARLY_USD: '0' }, { rate: null }).prices.USD, { monthly: 49, halfyearly: null, yearly: 490 })
    const o = checkoutOptions(env)
    assert.equal(o.available, true)
    assert.deepEqual(o.currencies, ['INR', 'USD'])
    assert.deepEqual(paymentMethodsFor(c, 'INR'), ['upi', 'card'])
    assert.deepEqual(paymentMethodsFor(c, 'USD'), ['card'])
    // rupees 6 months / yearly: paid once; everything else renews
    assert.deepEqual(o.prepaid, { INR: ['halfyearly', 'yearly'], USD: [] })
    // dollars only
    assert.deepEqual(checkoutOptions({ CASHFREE_CLIENT_ID: 'i', CASHFREE_CLIENT_SECRET: 's', CASHFREE_PRO_MONTHLY_USD: '49' }).currencies, ['USD'])
})

test('checkout options: available only with keys and a monthly price (or the mock outside production)', () => {
    assert.equal(checkoutOptions({}).available, false)
    assert.equal(checkoutOptions({ CASHFREE_CLIENT_ID: 'i', CASHFREE_CLIENT_SECRET: 's' }).available, false)
    assert.equal(checkoutOptions({ CASHFREE_CLIENT_ID: 'i', CASHFREE_CLIENT_SECRET: 's', CASHFREE_PRO_MONTHLY_INR: '999' }).available, true)
    assert.equal(checkoutOptions({ CASHFREE_MOCK: 'true' }).available, true)
    assert.equal(checkoutOptions({ CASHFREE_MOCK: 'true', NODE_ENV: 'production' }).available, false)
    assert.equal(JSON.stringify(checkoutOptions({ CASHFREE_CLIENT_ID: 'i', CASHFREE_CLIENT_SECRET: 'topsecret' })).includes('topsecret'), false)
})

test('phone numbers: 10-digit Indian mobiles, with or without +91 / 0', () => {
    assert.equal(normalizePhone('9876543210'), '9876543210')
    assert.equal(normalizePhone('+91 98765 43210'), '9876543210')
    assert.equal(normalizePhone('09876543210'), '9876543210')
    assert.equal(normalizePhone('919876543210'), '9876543210')
    assert.equal(normalizePhone('1234567890'), null)
    assert.equal(normalizePhone('98765'), null)
    assert.equal(normalizePhone(''), null)
})

test('rupee prices from the dollar prices: rate, India discount, tidy …99', () => {
    const env = {
        CASHFREE_CLIENT_ID: 'i', CASHFREE_CLIENT_SECRET: 's',
        CASHFREE_INR_FROM_USD: 'true', CASHFREE_INR_DISCOUNT_PCT: '20',
        CASHFREE_PRO_MONTHLY_INR: '3699', CASHFREE_PRO_YEARLY_INR: '9999',
        CASHFREE_PRO_MONTHLY_USD: '49', CASHFREE_PRO_YEARLY_USD: '490',
    }
    // 49 × 93.5 × 0.8 = 3,665.2 → ₹3,699; 490 × 93.5 × 0.8 = 36,652 → ₹36,699; no 6-month dollar price → none
    assert.deepEqual(cashfreeConfig(env, { rate: 93.5 }).prices.INR, { monthly: 3699, halfyearly: null, yearly: 36699 })
    assert.equal(cashfreeConfig({ ...env, CASHFREE_PRO_HALFYEARLY_USD: '245' }, { rate: 93.5 }).prices.INR.halfyearly, 18299)
    // 49 × 84 × 0.8 = 3,292.8 → ₹3,299; no discount: 4,116 → ₹4,099
    assert.equal(cashfreeConfig(env, { rate: 84 }).prices.INR.monthly, 3299)
    assert.equal(cashfreeConfig({ ...env, CASHFREE_INR_DISCOUNT_PCT: '' }, { rate: 84 }).prices.INR.monthly, 4099)
    // rate not known yet: the fixed rupee prices
    assert.deepEqual(cashfreeConfig(env, { rate: null }).prices.INR, { monthly: 3699, halfyearly: null, yearly: 9999 })
    // dollars are untouched
    assert.equal(cashfreeConfig(env, { rate: 93.5 }).prices.USD.yearly, 490)

    assert.equal(niceRupees(3665.2), 3699)
    assert.equal(niceRupees(3649), 3599)
    assert.equal(niceRupees(99.4), 99)

    // what customers are told
    setUsdInrRate(93.5)
    try {
        assert.deepEqual(checkoutOptions(env).inrFollowsUsd, { discountPct: 20, rate: 93.5 })
        assert.equal(checkoutOptions(env).prices.INR.monthly, 3699)
        assert.equal(checkoutOptions({ ...env, CASHFREE_INR_FROM_USD: 'false' }).inrFollowsUsd, null)
    } finally { setUsdInrRate(null) }
})

test('exchange rate: believable values only; changes only when the market moves more than the threshold', async () => {
    assert.equal(saneRate(93.456), 93.46)
    assert.equal(saneRate(0.012), null)          // INR → USD by mistake
    assert.equal(saneRate(NaN), null)
    assert.equal(nextRate(null, 93.5), 93.5)       // first rate
    assert.equal(nextRate(93.5, 95), 93.5)         // +1.6 %: keep
    assert.equal(nextRate(93.5, 97), 97)           // +3.7 %: change
    assert.equal(nextRate(93.5, 90), 90)           // −3.7 %: change
    assert.equal(nextRate(93.5, 95, 1), 95)        // a smaller threshold
    assert.equal(nextRate(93.5, NaN), 93.5)        // nonsense from the source: keep
    assert.equal(nextRate(null, 0.01), null)

    const ok = async () => ({ ok: true, json: async () => ({ amount: 1, base: 'USD', date: '2026-12-28', rates: { INR: 93.5 } }) })
    assert.equal(await fetchUsdInr(ok), 93.5)
    await assert.rejects(fetchUsdInr(async () => ({ ok: false, status: 503 })), /HTTP 503/)
    await assert.rejects(fetchUsdInr(async () => ({ ok: true, json: async () => ({ rates: {} }) })), /no believable/)
})

test('phone numbers for dollar subscriptions: any country, with its code', () => {
    assert.equal(normalizePhone('+1 (415) 555-0100', 'USD'), '+14155550100')
    assert.equal(normalizePhone('0044 20 7946 0958', 'USD'), '+442079460958')
    assert.equal(normalizePhone('+91 98765 43210', 'USD'), '+919876543210')
    assert.equal(normalizePhone('4155550100', 'USD'), null)   // no country code
    assert.equal(normalizePhone('+123', 'USD'), null)
})

test('API calls: version, keys, plan made once (an existing one is fine), subscription request', async () => {
    const calls = []
    const reply = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) })
    const fetchStub = async (url, opts) => {
        calls.push({ url, ...opts, body: opts.body ? JSON.parse(opts.body) : null })
        if (url.endsWith('/plans')) return reply(400, { message: 'plan with the same plan_id already exists' })
        if (url.endsWith('/subscriptions')) return reply(200, { subscription_session_id: 'sess_1', subscription_status: 'INITIALIZED' })
        return reply(404, { message: 'subscription not found' })
    }
    const cf = cashfreeClient(cashfreeConfig({ CASHFREE_CLIENT_ID: 'id', CASHFREE_CLIENT_SECRET: 'sec', CASHFREE_PRO_MONTHLY_INR: '3999' }), fetchStub)

    assert.equal(await cf.ensurePlan('monthly'), 'kubeez-pro-monthly-3999')
    assert.equal(await cf.ensurePlan('monthly'), 'kubeez-pro-monthly-3999')
    assert.equal(calls.filter(c => c.url.endsWith('/plans')).length, 1)
    const plan = calls[0]
    assert.equal(plan.headers['x-api-version'], API_VERSION)
    assert.equal(plan.headers['x-client-id'], 'id')
    assert.equal(plan.headers['x-client-secret'], 'sec')
    assert.ok(plan.headers['x-idempotency-key'])
    assert.equal(plan.body.plan_type, 'PERIODIC')
    assert.equal(plan.body.plan_recurring_amount, 3999)
    assert.equal(plan.body.plan_interval_type, 'MONTH')
    assert.equal(plan.body.plan_currency, 'INR')
    await assert.rejects(cf.ensurePlan('yearly'), /No yearly INR price/)
    await assert.rejects(cf.ensurePlan('monthly', 'USD'), /No monthly USD price/)

    const created = await cf.createSubscription({ subscriptionId: 'kz_1', planId: 'p', customer: { name: 'alice', email: 'a@example.com', phone: '9876543210' }, returnUrl: 'https://x/settings', tags: { kubeez_user: 'u1' }, firstChargeAt: '2027-01-02T02:00:00.000Z' })
    assert.equal(created.subscription_session_id, 'sess_1')
    const s = calls.at(-1).body
    assert.equal(s.customer_details.customer_phone, '9876543210')
    assert.equal(s.plan_details.plan_id, 'p')
    assert.equal(s.subscription_meta.return_url, 'https://x/settings')
    assert.deepEqual(s.authorization_details.payment_methods, ['upi', 'card'])

    // a dollar plan and subscription: plan_currency USD, card only
    const usd = cashfreeClient(cashfreeConfig({ CASHFREE_CLIENT_ID: 'id', CASHFREE_CLIENT_SECRET: 'sec', CASHFREE_PRO_YEARLY_USD: '490' }), fetchStub)
    assert.equal(await usd.ensurePlan('yearly', 'USD'), 'kubeez-pro-yearly-usd-490')
    const usdPlan = calls.filter(c => c.url.endsWith('/plans')).at(-1).body
    assert.equal(usdPlan.plan_currency, 'USD')
    assert.equal(usdPlan.plan_recurring_amount, 490)
    assert.equal(usdPlan.plan_interval_type, 'YEAR')
    assert.equal(usdPlan.plan_intervals, 1)

    // every 6 months: MONTH × 6
    const half = cashfreeClient(cashfreeConfig({ CASHFREE_CLIENT_ID: 'id', CASHFREE_CLIENT_SECRET: 'sec', CASHFREE_PRO_HALFYEARLY_INR: '14000' }), fetchStub)
    assert.equal(await half.ensurePlan('halfyearly', 'INR'), 'kubeez-pro-halfyearly-14000')
    const halfPlan = calls.filter(c => c.url.endsWith('/plans')).at(-1).body
    assert.equal(halfPlan.plan_interval_type, 'MONTH')
    assert.equal(halfPlan.plan_intervals, 6)
    assert.equal(halfPlan.plan_recurring_amount, 14000)
    await usd.createSubscription({ subscriptionId: 'kz_2', planId: 'kubeez-pro-yearly-usd-490', currency: 'USD', customer: { name: 'bob', email: 'b@example.com', phone: '+14155550100' }, returnUrl: 'https://x/settings', tags: { kubeez_user: 'u2' }, firstChargeAt: '2027-01-02T02:00:00.000Z' })
    assert.deepEqual(calls.at(-1).body.authorization_details.payment_methods, ['card'])

    await assert.rejects(cf.getSubscription('nope'), e => e.status === 404 && /subscription not found/.test(e.message))
    assert.ok(calls.at(-1).url.endsWith('/subscriptions/nope'))
})


// ── one-time payments (6 months / yearly in rupees) ──
const order = (status, extra = {}) => ({
    order_id: 'kzo_u1_a', order_status: status, order_currency: 'INR', order_amount: 36699,
    order_tags: { kubeez_user: 'u1', plan: 'PRO', cycle: 'yearly', currency: 'INR' }, ...extra,
})
const applyOrder = (o, users, now = NOW) => applyCashfreeOrder(o, { users, now })

test('a paid order → Pro for 12 (or 6) months, not renewing; unpaid or someone else\'s changes nothing', () => {
    const users = [owner()]
    assert.equal(applyOrder(order('ACTIVE'), users).changed, false)
    assert.equal(applyOrder(order('EXPIRED'), users).changed, false)
    assert.equal(applyOrder(order('PAID', { order_tags: { kubeez_user: 'nobody' } }), users).changed, false)
    assert.equal(users[0].subscription.plan, 'FREE')

    const r = applyOrder(order('PAID'), users)
    assert.equal(r.changed, true)
    const s = users[0].subscription
    assert.equal(s.plan, 'PRO')
    assert.equal(s.maxClusters, 10)
    assert.equal(s.prepaid, true)
    assert.equal(s.billingCycle, 'yearly')
    assert.equal(s.endsAt, '2028-01-01T00:00:00.000Z')
    assert.equal(s.renewsAt, undefined)
    assert.equal(s.trialEndsAt, undefined)

    const half = [owner()]
    applyOrder(order('PAID', { order_id: 'kzo_h', order_tags: { kubeez_user: 'u1', plan: 'PRO', cycle: 'halfyearly' } }), half)
    assert.equal(half[0].subscription.endsAt, '2027-07-01T00:00:00.000Z')
})

test('the same order counts once — even after Pro has ended and the webhook comes again', () => {
    const users = [owner()]
    applyOrder(order('PAID'), users)
    const once = JSON.stringify(users)
    assert.equal(applyOrder(order('PAID'), users).changed, false)
    assert.equal(JSON.stringify(users), once)
    // ended → Free; paidOrders is kept, so the old order gives nothing
    users[0].subscription = { plan: 'FREE', maxClusters: 1, provider: 'cashfree', paymentStatus: 'canceled', paidOrders: users[0].subscription.paidOrders }
    assert.equal(applyOrder(order('PAID'), users, Date.parse('2028-02-01T00:00:00Z')).changed, false)
    assert.equal(users[0].subscription.plan, 'FREE')
})

test('renewing early adds the new period after the one already paid for; a renewing subscription is taken over', () => {
    const users = [owner()]
    applyOrder(order('PAID'), users)                                    // to 2028-01-01
    applyOrder(order('PAID', { order_id: 'kzo_u1_b' }), users, Date.parse('2027-12-01T00:00:00Z'))
    assert.equal(users[0].subscription.endsAt, '2029-01-01T00:00:00.000Z')
    assert.deepEqual(users[0].subscription.paidOrders, ['kzo_u1_a', 'kzo_u1_b'])

    // on a monthly subscription paid to 2027-02-01: the year starts then, the subscription is cancelled
    const subbed = [owner()]
    applyCashfreeSubscription(sub('ACTIVE'), { users: subbed, now: NOW })
    const r = applyOrder(order('PAID', { order_id: 'kzo_c' }), subbed)
    assert.equal(r.replaced, 'kz_u1_a')
    assert.equal(subbed[0].subscription.endsAt, '2028-02-01T04:30:00.000Z')
})

test('a paid-once plan runs to its end date, then Free', () => {
    const users = [owner()]
    applyOrder(order('PAID'), users)
    assert.equal(effectiveSubscription(users[0].subscription, Date.parse('2027-12-31T00:00:00Z')).plan, 'PRO')
    assert.equal(effectiveSubscription(users[0].subscription, Date.parse('2028-01-02T00:00:00Z')).plan, 'FREE')
})
