// Billing with Cashfree Subscriptions (hosted edition).
//   POST /api/cashfree/checkout   start: a subscription (renews) or, for 6 months / yearly in rupees,
//                                 a one-time order — and the session for Cashfree's page
//   POST /api/cashfree/confirm    back from Cashfree: read the subscription or order now (no waiting for the webhook)
//   POST /api/cashfree/cancel     stop renewing (Pro stays until the period paid for ends)
//   POST /api/cashfree/webhook    Cashfree's events, signed (x-webhook-signature): subscription and payment events
// Mounted before express.json(): the webhook signature covers the raw body.
import express from 'express'
import { authService } from '../services/authService.js'
import { requireAuth } from '../middleware/authMiddleware.js'
import { PLAN_LIMITS } from '../services/plans.js'
import { cashfreeConfig, cashfreeClient, checkoutOptions, verifyWebhookSignature, normalizePhone, CURRENCIES, cycleOf, isPrepaid } from '../services/cashfree.js'
import { applyCashfreeSubscription, applyCashfreeOrder, subscriberId, subscriptionsToCheck, ENDED } from '../services/cashfreeBilling.js'
import { startFxRefresh } from '../services/fxRate.js'
import { effectiveSubscription } from '../services/plans.js'
import { auditLog } from '../services/auditLog.js'
import { couponLimiter } from '../middleware/rateLimiter.js'
import { checkCoupon, discounted, discountedPrices, redeemCoupon } from '../services/coupons.js'

const router = express.Router()
const config = cashfreeConfig()
const cashfree = cashfreeClient(config)
const mockAllowed = () => process.env.CASHFREE_MOCK === 'true' && process.env.NODE_ENV !== 'production'
const isAdmin = (u) => u.role === 'admin' || u.role === 'superadmin'
// one checkout started per workspace per 15 s (each makes a subscription at Cashfree)
const lastCheckout = new Map()
const publicUrl = () => (process.env.KUBEEZ_PUBLIC_URL || process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '')

// Plan changes that come from Cashfree are in the workspace's audit trail, like anyone's
const planChanged = (r) => auditLog.record({ orgId: r.user?.orgId || null, action: 'billing.plan_changed', detail: r.message })
// this router runs before the server's own audit trail (server.js): what people do here is written here
const audit = (req, action, detail, ok = true) => auditLog.record({ orgId: req.user.orgId || null, actor: req.user, ip: req.ip, action, detail, ok })

/** Apply Cashfree's current view of a subscription; save; cancel a subscription it replaced. */
async function sync(sub) {
    const r = applyCashfreeSubscription(sub, { users: authService.users })
    // approved, refused or expired: no need to ask about it any more
    const open = r.user?.cashfreePendingSubs
    if (open && !['INITIALIZED', 'BANK_APPROVAL_PENDING', ''].includes(String(sub?.subscription_status || '').toUpperCase())) {
        const left = open.filter(o => o.id !== sub.subscription_id)
        if (left.length !== open.length) { r.user.cashfreePendingSubs = left; authService.saveUsers() }
    }
    if (r.changed) planChanged(r)
    if (r.changed) authService.saveUsers()
    // a promo code counts once Pro is paid for
    if (String(sub?.subscription_status).toUpperCase() === 'ACTIVE' && sub?.subscription_tags?.coupon) redeemCoupon(sub.subscription_tags.coupon, sub.subscription_id)
    console.log(`[Cashfree] ${r.message}`)
    if (r.replaced) {
        // a second paid subscription for the same workspace must not keep charging
        cashfree.cancelSubscription(r.replaced)
            .then(() => console.log(`[Cashfree] cancelled the replaced subscription ${r.replaced}`))
            .catch(e => console.error(`[Cashfree] could not cancel the replaced subscription ${r.replaced}: ${e.message} — cancel it in the Cashfree dashboard`))
    }
    return r
}

// one-time orders not confirmed yet: checked again for 3 days (a webhook can be missed)
const PENDING_DAYS = 3
// a subscription waiting for the customer or the bank: Cashfree does not send its events again, so
// without this one approved after the page was closed would be charged while the workspace stays Free
const PENDING_SUB_DAYS = 7
const fresh = (list, days) => (list || []).filter(o => Date.now() - Date.parse(o.at) < days * 864e5)
function rememberSub(owner, id) {
    owner.cashfreePendingSubs = [...fresh(owner.cashfreePendingSubs, PENDING_SUB_DAYS), { id, at: new Date().toISOString() }].slice(-5)
}
function rememberOrder(owner, id) {
    owner.cashfreePendingOrders = [...fresh(owner.cashfreePendingOrders, PENDING_DAYS), { id, at: new Date().toISOString() }].slice(-5)
}

/** Apply Cashfree's current view of a one-time order; save; cancel a subscription it took over. */
async function syncOrder(order) {
    const r = applyCashfreeOrder(order, { users: authService.users })
    const owner = r.user
    const st = String(order?.order_status || '').toUpperCase()
    if (r.changed) planChanged(r)
    if (r.refund) console.error(`[Cashfree] ${r.message}`)
    // paid, expired or terminated: no need to check it again
    if (owner?.cashfreePendingOrders && st && st !== 'ACTIVE') {
        owner.cashfreePendingOrders = owner.cashfreePendingOrders.filter(o => o.id !== order.order_id)
        r.changed = true
    }
    if (r.changed) authService.saveUsers()
    if (st === 'PAID' && order?.order_tags?.coupon) redeemCoupon(order.order_tags.coupon, order.order_id)
    console.log(`[Cashfree] ${r.message}`)
    if (r.replaced) {
        cashfree.cancelSubscription(r.replaced)
            .then(() => console.log(`[Cashfree] cancelled ${r.replaced}: a one-time payment took over`))
            .catch(e => console.error(`[Cashfree] could not cancel ${r.replaced}: ${e.message} — cancel it in the Cashfree dashboard`))
    }
    return r
}

router.get('/options', requireAuth, (req, res) => res.json(checkoutOptions()))

// a promo code: valid now? and the prices with it
router.get('/coupon', couponLimiter, requireAuth, (req, res) => {
    const c = checkCoupon(req.query.code)
    if (!c.ok) return res.status(404).json({ error: c.error })
    const { code, pct, lastDay } = c.coupon
    res.json({ code, pct, lastDay, prices: discountedPrices(cashfreeConfig().prices, pct) })
})

router.post('/checkout', express.json(), requireAuth, async (req, res) => {
    let started = null   // the workspace whose checkout is being made
    try {
        if (!isAdmin(req.user)) return res.status(403).json({ error: 'Only a workspace admin can change the plan.' })
        const owner = authService.getOrgOwner(req.user.orgId) || authService.getUserById(req.user.id)
        if (!owner) return res.status(404).json({ error: 'Workspace owner not found' })
        const cycle = cycleOf(req.body?.cycle)
        // prices now: the rupee price can follow the exchange rate (services/fxRate.js)
        const prices = cashfreeConfig().prices
        const wanted = String(req.body?.currency || '').toUpperCase()
        // the currency asked for, else the first one this server sells in
        const currency = CURRENCIES.includes(wanted) ? wanted : (Object.keys(prices)[0] || 'INR')
        const sub = owner.subscription || {}
        const prepaid = isPrepaid(currency, cycle)
        // Pro would replace the deal — with less
        if (effectiveSubscription(sub).plan === 'ENTERPRISE') return res.status(409).json({ error: 'This workspace is on Enterprise, which already includes everything in Pro.' })
        // a one-time payment can always be added (it extends Pro); a second renewing subscription cannot
        if (!prepaid && sub.cashfreeSubscriptionId && sub.paymentStatus && sub.paymentStatus !== 'canceled' && String(sub.plan).toUpperCase() !== 'FREE') {
            return res.status(409).json({ error: sub.paymentStatus === 'past_due'
                ? 'The last payment of your subscription failed and Cashfree is trying it again. To pay another way, cancel the subscription first (Settings → Plan & limits), then subscribe again.'
                : 'This workspace already has an active subscription.' })
        }

        if (!config.configured || !Object.keys(prices).length) {
            // never a free upgrade — unless the mock is switched on outside production
            if (!mockAllowed()) return res.status(503).json({ error: 'Billing is not configured yet. Please contact trenddecoded769@gmail.com to upgrade.' })
            const renewsAt = new Date(Date.now() + ({ monthly: 30, halfyearly: 182, yearly: 365 }[cycle]) * 864e5).toISOString()
            owner.subscription = { plan: 'PRO', ...PLAN_LIMITS.PRO, provider: 'mock', billingCycle: cycle, currency, renewsAt, paymentStatus: 'active' }
            authService.saveUsers()
            console.log(`[Cashfree mock — CASHFREE_MOCK=true] ${owner.username} upgraded to PRO`)
            return res.json({ mock: true })
        }
        if (!prices[currency]) return res.status(400).json({ error: `Pro is not sold in ${currency} on this server.` })
        const listPrice = prices[currency][cycle]
        if (!listPrice) return res.status(400).json({ error: `Pro is not sold ${cycle === 'halfyearly' ? 'every 6 months' : cycle} in ${currency} on this server.` })

        // a promo code lowers the price the customer agrees to
        let coupon = null
        if (req.body?.coupon) {
            const c = checkCoupon(req.body.coupon)
            if (!c.ok) return res.status(400).json({ error: c.error, couponInvalid: true })
            coupon = c.coupon
        }
        const amount = coupon ? discounted(listPrice, coupon.pct, currency) : listPrice

        const phone = normalizePhone(req.body?.phone, currency)
        if (!phone) {
            return res.status(400).json({
                error: currency === 'INR'
                    ? 'Enter a 10-digit Indian mobile number — Cashfree sends the payment notices to it.'
                    : 'Enter your phone number with its country code, for example +1 415 555 0100.',
            })
        }
        if (!owner.email) return res.status(400).json({ error: 'The workspace owner needs an email address before subscribing.' })

        // never charge a price the customer did not see
        const seen = Number(req.body?.amount)
        if (seen && seen !== amount) {
            return res.status(409).json({ error: 'The price has just been updated. Please check the new price and continue.', priceChanged: true, amount, currency, cycle })
        }

        const last = lastCheckout.get(owner.id) || 0
        if (Date.now() - last < 15e3) return res.status(429).json({ error: 'A checkout was just started — wait a few seconds and try again.' })
        lastCheckout.set(owner.id, Date.now())
        started = owner.id

        const tags = { kubeez_user: String(owner.id), kubeez_org: String(owner.orgId || ''), plan: 'PRO', cycle, currency, ...(coupon ? { coupon: coupon.code } : {}) }
        if (prepaid) {
            const orderId = `kzo_${String(owner.id).replace(/[^A-Za-z0-9]/g, '').slice(0, 12)}_${Date.now().toString(36)}`
            const base = publicUrl()
            const order = await cashfree.createOrder({
                orderId, amount, currency,
                customer: { id: owner.id, name: String(owner.username).slice(0, 100), email: owner.email, phone },
                returnUrl: `${base}/settings?tab=licensing&cf_order=${encodeURIComponent(orderId)}`,
                // Cashfree's payment events for this order (https only)
                notifyUrl: base.startsWith('https://') ? `${base}/api/cashfree/webhook` : undefined,
                tags,
                note: `KubeEZ Pro ${cycle === 'yearly' ? '1 year' : '6 months'}`,
            })
            if (!order?.payment_session_id) throw new Error('Cashfree did not return a checkout session')
            rememberOrder(owner, orderId)
            authService.saveUsers()
            audit(req, 'billing.checkout', `Pro ${cycle}, ${amount} ${currency}, paid once${coupon ? `, code ${coupon.code}` : ''} (${orderId})`)
            return res.json({ kind: 'order', paymentSessionId: order.payment_session_id, mode: config.mode, orderId })
        }

        const planId = await cashfree.ensurePlan(cycle, currency, amount)
        const subscriptionId = `kz_${String(owner.id).replace(/[^A-Za-z0-9]/g, '').slice(0, 12)}_${Date.now().toString(36)}`
        const created = await cashfree.createSubscription({
            subscriptionId,
            planId,
            currency,
            customer: { name: String(owner.username).slice(0, 100), email: owner.email, phone },
            returnUrl: `${publicUrl()}/settings?tab=licensing&cf_sub=${encodeURIComponent(subscriptionId)}`,
            // UPI Autopay notifies the customer a day before each charge: the first one tomorrow —
            // or, with Pro paid once still running, when that ends
            firstChargeAt: new Date(Math.max(Date.now() + 26 * 3600e3,
                sub.endsAt && String(sub.plan).toUpperCase() !== 'FREE' ? Date.parse(sub.endsAt) || 0 : 0)).toISOString(),
            tags,
        })
        if (!created?.subscription_session_id) throw new Error('Cashfree did not return a checkout session')
        rememberSub(owner, subscriptionId)
        authService.saveUsers()
        audit(req, 'billing.checkout', `Pro ${cycle}, ${amount} ${currency}, renewing${coupon ? `, code ${coupon.code}` : ''} (${subscriptionId})`)
        res.json({ kind: 'subscription', subsSessionId: created.subscription_session_id, mode: config.mode, subscriptionId })
    } catch (e) {
        if (started) lastCheckout.delete(started)   // nothing was started: trying again need not wait
        console.error('[Cashfree] checkout failed:', e.message, e.body ? JSON.stringify(e.body).slice(0, 500) : '')
        res.status(e.status && e.status < 500 ? 400 : 503).json({ error: e.message || 'Could not start the checkout' })
    }
})

router.post('/confirm', express.json(), requireAuth, async (req, res) => {
    try {
        const owner = authService.getOrgOwner(req.user.orgId) || authService.getUserById(req.user.id)
        const orderId = String(req.body?.orderId || '')
        if (orderId && config.configured) {
            const order = await cashfree.getOrder(orderId)
            if (!owner || order?.order_tags?.kubeez_user !== String(owner.id)) return res.status(404).json({ error: 'Payment not found' })
            await syncOrder(order)
            const s = authService.orgSubscription(owner.orgId)
            return res.json({ kind: 'order', status: order.order_status, plan: s.plan, endsAt: owner.subscription?.endsAt || null })
        }
        const id = String(req.body?.subscriptionId || '')
        if (!id || !config.configured) return res.status(400).json({ error: 'Nothing to confirm' })
        const sub = await cashfree.getSubscription(id)
        // only this workspace's own subscription
        if (!owner || subscriberId(sub) !== String(owner.id)) return res.status(404).json({ error: 'Subscription not found' })
        await sync(sub)
        res.json({ status: sub.subscription_status, plan: authService.orgSubscription(owner.orgId).plan })
    } catch (e) {
        res.status(e.status === 404 ? 404 : 503).json({ error: e.message })
    }
})

router.post('/cancel', express.json(), requireAuth, async (req, res) => {
    try {
        if (!isAdmin(req.user)) return res.status(403).json({ error: 'Only a workspace admin can cancel the plan.' })
        const owner = authService.getOrgOwner(req.user.orgId) || authService.getUserById(req.user.id)
        const id = owner?.subscription?.cashfreeSubscriptionId
        if (!id || owner.subscription.paymentStatus === 'canceled') return res.status(400).json({ error: 'There is no active subscription to cancel.' })
        const wasDue = owner.subscription.paymentStatus === 'past_due'
        let refused = null
        await cashfree.cancelSubscription(id).catch(e => { refused = e })
        // the state as Cashfree reports it (the webhook may come later)
        const sub = await cashfree.getSubscription(id).catch(() => null)
        const ended = ENDED.has(String(sub?.subscription_status || '').toUpperCase())
        // not accepted — unless it had already ended there (cancelled in the UPI app or at the bank)
        if (refused && !ended) throw refused
        // accepted, though Cashfree may still show the old state for a moment
        await sync(ended ? sub : { ...(sub || {}), subscription_id: id, subscription_status: 'CANCELLED', subscription_tags: { ...(sub?.subscription_tags || {}), kubeez_user: String(owner.id) } })
        audit(req, 'billing.cancel', `${id}${owner.subscription.endsAt ? `, Pro until ${owner.subscription.endsAt.slice(0, 10)}` : ''}`)
        res.json({ message: owner.subscription.endsAt ? `Cancelled. Pro stays until ${owner.subscription.endsAt.slice(0, 10)}.` : wasDue ? 'Cancelled. The last payment had failed, so the workspace is on Free now.' : 'Cancelled.', endsAt: owner.subscription.endsAt || null })
    } catch (e) {
        console.error('[Cashfree] cancel failed:', e.message)
        res.status(503).json({ error: e.message })
    }
})

router.post('/webhook', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
    if (!config.webhookSecret) return res.status(503).json({ error: 'Cashfree is not configured on this server' })
    if (!verifyWebhookSignature(req.body, req.headers['x-webhook-timestamp'], req.headers['x-webhook-signature'], config.webhookSecret)) {
        console.error('[Cashfree] webhook with a wrong or missing signature — rejected')
        return res.status(401).json({ error: 'Bad signature' })
    }
    let event
    try { event = JSON.parse(req.body.toString('utf8')) } catch { return res.status(400).json({ error: 'Not JSON' }) }
    const d = event?.data || {}
    const id = d.subscription_details?.subscription_id || d.subscription_id
    const orderId = !id && d.order?.order_id
    if (orderId) {
        // a one-time payment: Cashfree's order now, not the event's copy
        try {
            await syncOrder(await cashfree.getOrder(orderId))
            res.json({ received: true })
        } catch (e) {
            console.error(`[Cashfree] webhook ${event.type} for order ${orderId} failed: ${e.message}`)
            if (e.status === 404) return res.json({ received: true })   // not ours (the dashboard's "Test"): sending it again changes nothing
            res.status(500).json({ error: 'Could not process the event' })
        }
        return
    }
    if (!id) return res.json({ received: true })
    try {
        // Cashfree's state now, not the event's copy (late or repeated events change nothing)
        await sync(await cashfree.getSubscription(id))
        if (event.type === 'SUBSCRIPTION_PAYMENT_FAILED') console.log(`[Cashfree] payment failed for ${id}: ${d.failure_details?.failure_reason || 'no reason given'}`)
        res.json({ received: true })
    } catch (e) {
        console.error(`[Cashfree] webhook ${event.type} for ${id} failed: ${e.message}`)
        if (e.status === 404) return res.json({ received: true })
        res.status(500).json({ error: 'Could not process the event' })
    }
})

/**
 * Cashfree does not resend subscription webhooks: every few hours, read each
 * paid subscription again, and move a cancelled plan to Free once its paid
 * period is over.
 */
export function startCashfreeSync({ everyMs = 6 * 3600e3 } = {}) {
    startFxRefresh()   // the rupee price, when it follows the dollar price
    if (!config.configured) return null
    const run = async () => {
        const now = Date.now()
        let ended = 0
        for (const u of authService.users) {
            const s = u.subscription
            if (s?.provider === 'cashfree' && s.endsAt && Date.parse(s.endsAt) <= now && String(s.plan).toUpperCase() !== 'FREE') {
                // paidOrders stays: an old order must never count again
                u.subscription = { plan: 'FREE', ...PLAN_LIMITS.FREE, provider: 'cashfree', cashfreeSubscriptionId: s.cashfreeSubscriptionId, paymentStatus: 'canceled', ...(s.paidOrders ? { paidOrders: s.paidOrders } : {}) }
                ended++
            }
        }
        if (ended) authService.saveUsers()
        for (const u of authService.users) if (u.cashfreePendingSubs) u.cashfreePendingSubs = fresh(u.cashfreePendingSubs, PENDING_SUB_DAYS)
        for (const id of subscriptionsToCheck(authService.users)) {
            try { await sync(await cashfree.getSubscription(id)) } catch (e) { console.error(`[Cashfree] could not check ${id}: ${e.message}`) }
        }
        // one-time payments whose webhook may have been missed
        for (const u of authService.users) {
            for (const o of u.cashfreePendingOrders || []) {
                if (Date.now() - Date.parse(o.at) > PENDING_DAYS * 864e5) continue
                try { await syncOrder(await cashfree.getOrder(o.id)) } catch (e) { console.error(`[Cashfree] could not check order ${o.id}: ${e.message}`) }
            }
            const before = u.cashfreePendingOrders?.length
            if (before) {
                u.cashfreePendingOrders = u.cashfreePendingOrders.filter(o => Date.now() - Date.parse(o.at) <= PENDING_DAYS * 864e5)
                if (u.cashfreePendingOrders.length !== before) authService.saveUsers()
            }
        }
    }
    // CASHFREE_TEST_SYNC_MS: the tests do not wait a minute; never in production
    const soon = process.env.NODE_ENV !== 'production' && Number(process.env.CASHFREE_TEST_SYNC_MS)
    if (soon) everyMs = soon
    const first = setTimeout(run, soon || 60e3)
    const timer = setInterval(run, everyMs)
    first.unref?.(); timer.unref?.()
    return timer
}

export default router
