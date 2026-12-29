// Cashfree Subscriptions: the API calls KubeEZ makes and the webhook signature.
// Docs: https://www.cashfree.com/docs/payments/subscription/hosted-checkout
//
// Settings (env):
//   CASHFREE_CLIENT_ID, CASHFREE_CLIENT_SECRET   API keys (Dashboard → Developers → API keys)
//   CASHFREE_ENV                                 sandbox (default) or production
//   CASHFREE_WEBHOOK_SECRET                      key that signs webhooks (default: the client secret)
//   CASHFREE_PRO_MONTHLY_INR, CASHFREE_PRO_HALFYEARLY_INR, CASHFREE_PRO_YEARLY_INR   Pro price in rupees
//   CASHFREE_PRO_MONTHLY_USD, CASHFREE_PRO_HALFYEARLY_USD, CASHFREE_PRO_YEARLY_USD   Pro price in US dollars
//       Set any of them: a currency is offered once it has a price, and a billing
//       period (monthly, every 6 months, yearly) once that currency has a price for it.
//   CASHFREE_INR_FROM_USD=true                   rupee prices follow the dollar prices and the
//                                                exchange rate (services/fxRate.js)
//   CASHFREE_INR_DISCOUNT_PCT                    with it: percent off for India (e.g. 20)
//   CASHFREE_INR_ABOVE_15000=true                allow a monthly rupee subscription of ₹15,000 or more. Off by
//                                                default: RBI rules make the customer approve each such charge
//                                                again (UPI Autopay / card), so renewals would fail
//
// How each is paid: monthly in rupees and everything in dollars is a Cashfree
// Subscription (renews by itself). 6 months and yearly in rupees are one-time
// payments (a Cashfree order: UPI, card, net banking): too large for UPI Autopay,
// so Pro runs to the end of the period and the customer renews in Settings.
//   CASHFREE_PAYMENT_METHODS                     mandate methods for rupees (default upi,card);
//                                                dollars are always card only (international Visa / Mastercard)
import crypto from 'crypto'

// Sandbox and production must use the same version — payloads differ between versions
export const API_VERSION = '2026-01-01'
// billing period → Cashfree's interval (plan_interval_type × plan_intervals) and its env name
export const CYCLES = {
    monthly: { type: 'MONTH', intervals: 1, env: 'MONTHLY' },
    halfyearly: { type: 'MONTH', intervals: 6, env: 'HALFYEARLY' },
    yearly: { type: 'YEAR', intervals: 1, env: 'YEARLY' },
}
export const CURRENCIES = ['INR', 'USD']
/** A billing period from a request, or monthly. */
export const cycleOf = (v) => Object.hasOwn(CYCLES, v) ? v : 'monthly'
/** Paid once (a Cashfree order) rather than a renewing subscription. */
export const isPrepaid = (currency, cycle) => currency === 'INR' && cycle !== 'monthly'

const price = (v) => {
    const n = Number(v)
    return Number.isFinite(n) && n >= 1 ? Math.round(n * 100) / 100 : null
}

// Above this, RBI's e-mandate rules need the customer's approval (OTP / UPI PIN) for every charge
export const INR_AUTOPAY_LIMIT = 15000

/** A tidy rupee price: to the nearest hundred, ending in 99 (₹3,665 → ₹3,699). */
export const niceRupees = (n) => n < 150 ? Math.max(1, Math.round(n)) : Math.round(n / 100) * 100 - 1

// 1 USD in rupees, kept up to date by services/fxRate.js (null until known)
let usdInrRate = null
export const setUsdInrRate = (r) => { usdInrRate = Number.isFinite(r) && r > 0 ? r : null }
export const getUsdInrRate = () => usdInrRate

export function cashfreeConfig(env = process.env, { rate = usdInrRate } = {}) {
    const mode = String(env.CASHFREE_ENV || '').toLowerCase() === 'production' ? 'production' : 'sandbox'
    const clientId = env.CASHFREE_CLIENT_ID || ''
    const clientSecret = env.CASHFREE_CLIENT_SECRET || ''
    const inr = {
        fromUsd: String(env.CASHFREE_INR_FROM_USD || '').toLowerCase() === 'true',
        discountPct: Math.min(90, Math.max(0, Number(env.CASHFREE_INR_DISCOUNT_PCT) || 0)),
        rate,
        aboveLimit: String(env.CASHFREE_INR_ABOVE_15000 || '').toLowerCase() === 'true',
    }
    return {
        configured: !!(clientId && clientSecret),
        clientId, clientSecret, mode,
        // CASHFREE_TEST_BASE_URL: a fake Cashfree for the tests (tests/cashfree-flow.test.js); never in production
        baseUrl: env.CASHFREE_TEST_BASE_URL && env.NODE_ENV !== 'production' ? env.CASHFREE_TEST_BASE_URL
            : mode === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg',
        webhookSecret: env.CASHFREE_WEBHOOK_SECRET || clientSecret,
        // prices[currency][cycle]; only currencies with at least one price
        prices: Object.fromEntries(Object.entries(pricesFrom(env, inr)).filter(([, p]) => Object.values(p).some(Boolean))),
        inr,
        paymentMethods: String(env.CASHFREE_PAYMENT_METHODS || 'upi,card').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
    }
}

/** Every price from the settings: fixed, or (rupees, with CASHFREE_INR_FROM_USD) from the dollar price. */
function pricesFrom(env, inr) {
    const fixed = Object.fromEntries(CURRENCIES.map(cur =>
        [cur, Object.fromEntries(Object.entries(CYCLES).map(([cycle, c]) => [cycle, price(env[`CASHFREE_PRO_${c.env}_${cur}`])]))]))
    if (inr.fromUsd) {
        // each period from its dollar price; until the rate is known, the fixed rupee price (if any)
        for (const cycle of Object.keys(CYCLES)) {
            const usd = fixed.USD[cycle]
            fixed.INR[cycle] = usd && inr.rate ? niceRupees(usd * inr.rate * (1 - inr.discountPct / 100)) : fixed.INR[cycle]
        }
    }
    // a renewing rupee subscription must stay under the e-mandate limit (one-time payments need not)
    if (!inr.aboveLimit) {
        for (const cycle of Object.keys(CYCLES)) if (!isPrepaid('INR', cycle) && fixed.INR[cycle] >= INR_AUTOPAY_LIMIT) fixed.INR[cycle] = null
    }
    return fixed
}

/** What the console may show (no secrets): can people buy, and at what price. */
export function checkoutOptions(env = process.env) {
    const c = cashfreeConfig(env)
    const mock = env.CASHFREE_MOCK === 'true' && env.NODE_ENV !== 'production'
    const currencies = Object.keys(c.prices)
    return {
        provider: 'cashfree',
        available: (c.configured && currencies.length > 0) || mock,
        mode: c.mode,
        currencies,                    // e.g. ['INR', 'USD']
        prices: c.prices,              // { INR: { monthly, halfyearly, yearly }, USD: { … } }
        // the rupee price follows the dollar price (shown to customers: "20% lower in India")
        inrFollowsUsd: c.inr.fromUsd && c.inr.rate && c.prices.INR ? { discountPct: c.inr.discountPct, rate: c.inr.rate } : null,
        // periods paid once (no auto-renewal), per currency
        prepaid: Object.fromEntries(currencies.map(cur => [cur, Object.keys(CYCLES).filter(cy => c.prices[cur][cy] && isPrepaid(cur, cy))])),
    }
}

/** Mandate methods for a currency: dollars can only be paid by an international card. */
export const paymentMethodsFor = (config, currency) => currency === 'INR' ? config.paymentMethods : ['card']

/**
 * A phone number as Cashfree wants it, or null. In rupees: an Indian mobile
 * (10 digits). In dollars: any number with its country code (+1 415…), as
 * digits with the leading +.
 */
export function normalizePhone(v, currency = 'INR') {
    const raw = String(v || '').replace(/[\s().-]/g, '')
    if (currency !== 'INR') {
        const intl = raw.replace(/^00/, '+')
        return /^\+[1-9]\d{7,14}$/.test(intl) ? intl : null
    }
    const digits = raw.replace(/^\+?91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '')
    return /^[6-9]\d{9}$/.test(digits) ? digits : null
}

/** The plan id for a cycle, currency and price: a new price makes a new plan (a plan's amount never changes). */
export const planIdFor = (cycle, amount, currency = 'INR') =>
    `kubeez-pro-${cycle}-${currency === 'INR' ? '' : `${currency.toLowerCase()}-`}${String(amount).replace(/[^0-9.]/g, '')}`

/** The webhook came from Cashfree: base64 HMAC-SHA256 of timestamp + raw body. */
export function verifyWebhookSignature(rawBody, timestamp, signature, secret) {
    if (!rawBody || !timestamp || !signature || !secret) return false
    const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody)
    const expected = crypto.createHmac('sha256', secret).update(String(timestamp) + body).digest('base64')
    const a = Buffer.from(expected)
    const b = Buffer.from(String(signature))
    return a.length === b.length && crypto.timingSafeEqual(a, b)
}

export class CashfreeError extends Error {
    constructor(message, status, body) { super(message); this.status = status; this.body = body }
}

export function cashfreeClient(config = cashfreeConfig(), fetchImpl = globalThis.fetch) {
    async function call(method, path, body) {
        const res = await fetchImpl(`${config.baseUrl}${path}`, {
            method,
            headers: {
                accept: 'application/json',
                'content-type': 'application/json',
                'x-api-version': API_VERSION,
                'x-client-id': config.clientId,
                'x-client-secret': config.clientSecret,
                ...(method === 'POST' ? { 'x-idempotency-key': crypto.randomUUID() } : {}),
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(20000),
        })
        const text = await res.text()
        let data = null
        try { data = text ? JSON.parse(text) : null } catch { data = { message: text.slice(0, 300) } }
        if (!res.ok) throw new CashfreeError(`Cashfree: ${data?.message || `HTTP ${res.status}`}`, res.status, data)
        return data
    }

    const knownPlans = new Set()

    return {
        call,

        /** Make the Pro plan for this cycle, currency and price once (an existing one is fine). */
        async ensurePlan(cycle, currency = 'INR', amount = config.prices[currency]?.[cycle]) {
            if (!CYCLES[cycle] || !amount) throw new CashfreeError(`No ${cycle} ${currency} price is set for Pro`, 400)
            const planId = planIdFor(cycle, amount, currency)
            if (knownPlans.has(planId)) return planId
            try {
                await call('POST', '/plans', {
                    plan_id: planId,
                    plan_name: `KubeEZ Pro (${cycle}, ${currency})`,
                    plan_type: 'PERIODIC',
                    plan_currency: currency,
                    plan_recurring_amount: amount,
                    plan_max_amount: amount,
                    plan_intervals: CYCLES[cycle].intervals,
                    plan_interval_type: CYCLES[cycle].type,
                })
            } catch (e) {
                // already made by an earlier start (or another server): use it
                if (!(e.status === 409 || /exist|duplicate/i.test(e.message))) throw e
            }
            knownPlans.add(planId)
            return planId
        },

        /** A subscription waiting for the customer to approve the mandate on Cashfree's page. */
        async createSubscription({ subscriptionId, planId, currency = 'INR', customer, returnUrl, tags, firstChargeAt }) {
            return call('POST', '/subscriptions', {
                subscription_id: subscriptionId,
                customer_details: { customer_name: customer.name, customer_email: customer.email, customer_phone: customer.phone },
                plan_details: { plan_id: planId },
                // 1 unit of the plan's currency (₹1 or $1) checks the mandate and is refunded;
                // Cashfree charges the plan amount on schedule
                authorization_details: { authorization_amount: 1, authorization_amount_refund: true, payment_methods: paymentMethodsFor(config, currency) },
                subscription_meta: { return_url: returnUrl },
                subscription_first_charge_time: firstChargeAt,
                subscription_tags: tags,
            })
        },

        /** A one-time payment (6 months / yearly in rupees): a Cashfree order for its checkout page. */
        async createOrder({ orderId, amount, currency = 'INR', customer, returnUrl, notifyUrl, tags, note }) {
            return call('POST', '/orders', {
                order_id: orderId,
                order_amount: amount,
                order_currency: currency,
                customer_details: {
                    // alphanumeric, 3–50
                    customer_id: `kz${String(customer.id).replace(/[^A-Za-z0-9]/g, '')}`.slice(0, 50),
                    customer_name: customer.name && customer.name.length >= 3 ? customer.name : undefined,
                    customer_email: customer.email,
                    customer_phone: customer.phone,
                },
                order_meta: { return_url: returnUrl, ...(notifyUrl ? { notify_url: notifyUrl } : {}) },
                order_note: note,
                order_tags: tags,
            })
        },

        getOrder: (id) => call('GET', `/orders/${encodeURIComponent(id)}`),

        getSubscription: (id) => call('GET', `/subscriptions/${encodeURIComponent(id)}`),

        cancelSubscription: (id) => call('POST', `/subscriptions/${encodeURIComponent(id)}/manage`, { subscription_id: id, action: 'CANCEL' }),
    }
}
