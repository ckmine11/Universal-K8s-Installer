// Cashfree Subscriptions: the API calls KubeEZ makes and the webhook signature.
// Docs: https://www.cashfree.com/docs/payments/subscription/hosted-checkout
//
// Settings (env):
//   CASHFREE_CLIENT_ID, CASHFREE_CLIENT_SECRET   API keys (Dashboard → Developers → API keys)
//   CASHFREE_ENV                                 sandbox (default) or production
//   CASHFREE_WEBHOOK_SECRET                      key that signs webhooks (default: the client secret)
//   CASHFREE_PRO_MONTHLY_INR, CASHFREE_PRO_YEARLY_INR   Pro price in rupees (yearly optional)
//   CASHFREE_PAYMENT_METHODS                     mandate methods offered (default upi,card)
import crypto from 'crypto'

// Sandbox and production must use the same version — payloads differ between versions
export const API_VERSION = '2026-01-01'
const CYCLES = { monthly: 'MONTH', yearly: 'YEAR' }

const price = (v) => {
    const n = Number(v)
    return Number.isFinite(n) && n >= 1 ? Math.round(n * 100) / 100 : null
}

export function cashfreeConfig(env = process.env) {
    const mode = String(env.CASHFREE_ENV || '').toLowerCase() === 'production' ? 'production' : 'sandbox'
    const clientId = env.CASHFREE_CLIENT_ID || ''
    const clientSecret = env.CASHFREE_CLIENT_SECRET || ''
    return {
        configured: !!(clientId && clientSecret),
        clientId, clientSecret, mode,
        baseUrl: mode === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg',
        webhookSecret: env.CASHFREE_WEBHOOK_SECRET || clientSecret,
        prices: { monthly: price(env.CASHFREE_PRO_MONTHLY_INR), yearly: price(env.CASHFREE_PRO_YEARLY_INR) },
        paymentMethods: String(env.CASHFREE_PAYMENT_METHODS || 'upi,card').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
    }
}

/** What the console may show (no secrets): can people buy, and at what price. */
export function checkoutOptions(env = process.env) {
    const c = cashfreeConfig(env)
    const mock = env.CASHFREE_MOCK === 'true' && env.NODE_ENV !== 'production'
    return {
        provider: 'cashfree',
        available: (c.configured && !!c.prices.monthly) || mock,
        mode: c.mode,
        currency: 'INR',
        prices: c.prices,
    }
}

/** An Indian mobile number as Cashfree wants it (10 digits), or null. */
export function normalizePhone(v) {
    const digits = String(v || '').replace(/[\s()-]/g, '').replace(/^\+?91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '')
    return /^[6-9]\d{9}$/.test(digits) ? digits : null
}

/** The plan id for a cycle and price: a new price makes a new plan (a plan's amount never changes). */
export const planIdFor = (cycle, amount) => `kubeez-pro-${cycle}-${String(amount).replace(/[^0-9.]/g, '')}`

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

        /** Make the Pro plan for this cycle and price once (an existing one is fine). */
        async ensurePlan(cycle) {
            const amount = config.prices[cycle]
            if (!CYCLES[cycle] || !amount) throw new CashfreeError(`No ${cycle} price is set for Pro`, 400)
            const planId = planIdFor(cycle, amount)
            if (knownPlans.has(planId)) return planId
            try {
                await call('POST', '/plans', {
                    plan_id: planId,
                    plan_name: `KubeEZ Pro (${cycle})`,
                    plan_type: 'PERIODIC',
                    plan_currency: 'INR',
                    plan_recurring_amount: amount,
                    plan_max_amount: amount,
                    plan_intervals: 1,
                    plan_interval_type: CYCLES[cycle],
                })
            } catch (e) {
                // already made by an earlier start (or another server): use it
                if (!(e.status === 409 || /exist|duplicate/i.test(e.message))) throw e
            }
            knownPlans.add(planId)
            return planId
        },

        /** A subscription waiting for the customer to approve the mandate on Cashfree's page. */
        async createSubscription({ subscriptionId, planId, customer, returnUrl, tags, firstChargeAt }) {
            return call('POST', '/subscriptions', {
                subscription_id: subscriptionId,
                customer_details: { customer_name: customer.name, customer_email: customer.email, customer_phone: customer.phone },
                plan_details: { plan_id: planId },
                // ₹1 checks the mandate and is refunded; Cashfree charges the plan amount on schedule
                authorization_details: { authorization_amount: 1, authorization_amount_refund: true, payment_methods: config.paymentMethods },
                subscription_meta: { return_url: returnUrl },
                subscription_first_charge_time: firstChargeAt,
                subscription_tags: tags,
            })
        },

        getSubscription: (id) => call('GET', `/subscriptions/${encodeURIComponent(id)}`),

        cancelSubscription: (id) => call('POST', `/subscriptions/${encodeURIComponent(id)}/manage`, { subscription_id: id, action: 'CANCEL' }),
    }
}
