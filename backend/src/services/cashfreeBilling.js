// What a Cashfree subscription's current state means for a workspace owner's
// plan. Always given the subscription as Cashfree reports it NOW (fetched
// again on every webhook, on the return from checkout and on the periodic
// check), never a webhook's own copy: events can arrive late, twice or never
// (Cashfree does not resend subscription webhooks).
//
//   INITIALIZED, BANK_APPROVAL_PENDING          waiting for the customer / bank: no change
//   ACTIVE                                      Pro, renews on next_schedule_date
//   ON_HOLD                                     a charge failed, Cashfree retries: Pro, past_due
//   CANCELLED, CUSTOMER_CANCELLED, COMPLETED…   ended: Pro until the period paid for ends, then Free
import { PLAN_LIMITS, effectiveSubscription } from './plans.js'

const PENDING = new Set(['INITIALIZED', 'BANK_APPROVAL_PENDING'])
const GRACE = new Set(['ON_HOLD'])
export const ENDED = new Set(['CANCELLED', 'CUSTOMER_CANCELLED', 'PAUSED', 'CUSTOMER_PAUSED', 'COMPLETED', 'EXPIRED', 'LINK_EXPIRED', 'CARD_EXPIRED'])
const DAY = 864e5
const CYCLE_DAYS = { monthly: 30, halfyearly: 182, yearly: 365 }

const isoOrNull = (v) => { const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) ? new Date(t).toISOString() : null }

/** The KubeEZ user a subscription was bought for (its tags, written at checkout). */
export const subscriberId = (sub) => sub?.subscription_tags?.kubeez_user || null

// A subscription another payment took over is cancelled at Cashfree. Until Cashfree says it has
// ended it is remembered on the user (cashfreeReplaced): its events must not bring it back — that
// would drop the year just paid for, or cancel the newer subscription — and the cancel is repeated.
const takeOver = (user, id) => { if (id) user.cashfreeReplaced = [...new Set([...(user.cashfreeReplaced || []), id])].slice(-10) }
const byHandEnterprise = (sub, now) => effectiveSubscription(sub, now).plan === 'ENTERPRISE'

/**
 * Apply a subscription's current state. Returns
 *   { user, changed: true, message, replaced? }  — the caller saves; replaced: an older
 *                                                  subscription of this user to cancel at Cashfree
 *   { user?, changed: false, message }           — nothing to save
 */
export function applyCashfreeSubscription(sub, { users, now = Date.now() }) {
    const id = sub?.subscription_id
    const status = String(sub?.subscription_status || '').toUpperCase().replace(/\s+/g, '_')
    if (!id) return { changed: false, message: 'no subscription id' }
    const user = users.find(u => u.id === subscriberId(sub))
    if (!user) return { changed: false, message: `subscription ${id}: no KubeEZ user ${subscriberId(sub) || '(untagged)'}` }

    const prev = user.subscription || {}
    const current = prev.cashfreeSubscriptionId === id
    const cycle = Object.hasOwn(CYCLE_DAYS, sub.subscription_tags?.cycle) ? sub.subscription_tags.cycle : 'monthly'
    const currency = String(sub.subscription_tags?.currency || sub.plan_details?.plan_currency || 'INR').toUpperCase()

    if ((user.cashfreeReplaced || []).includes(id)) {
        if (!ENDED.has(status)) return { user, changed: false, replaced: PENDING.has(status) ? null : id, message: `subscription ${id} of ${user.username} was replaced but is still ${status} — cancelling it again` }
        user.cashfreeReplaced = user.cashfreeReplaced.filter(x => x !== id)
        if (!user.cashfreeReplaced.length) delete user.cashfreeReplaced
        return { user, changed: true, message: `replaced subscription ${id} of ${user.username} has ended (${status})` }
    }

    if (PENDING.has(status)) return { user, changed: false, message: `subscription ${id} of ${user.username} is ${status} — waiting` }

    if (status === 'ACTIVE') {
        // an Enterprise deal made meanwhile: Pro would take features away — and must not be charged on top
        if (!current && byHandEnterprise(prev, now)) {
            takeOver(user, id)
            return { user, changed: true, replaced: id, message: `subscription ${id}: ${user.username} is on Enterprise — cancelling the Pro subscription` }
        }
        const plan = String(sub.subscription_tags?.plan || 'PRO').toUpperCase()
        const replaced = !current && prev.cashfreeSubscriptionId && prev.paymentStatus !== 'canceled' ? prev.cashfreeSubscriptionId : null
        const next = {
            plan,
            ...(PLAN_LIMITS[plan] || PLAN_LIMITS.PRO),
            provider: 'cashfree',
            billingCycle: cycle,
            currency,
            renewsAt: isoOrNull(sub.next_schedule_date) || (current && prev.renewsAt) || new Date(now + CYCLE_DAYS[cycle] * DAY).toISOString(),
            cashfreeSubscriptionId: id,
            paymentStatus: 'active',
            ...(prev.paidOrders ? { paidOrders: prev.paidOrders } : {}),   // one-time payments already counted
        }
        const same = current && prev.plan === next.plan && prev.renewsAt === next.renewsAt && prev.paymentStatus === 'active' && !prev.endsAt
        user.subscription = next
        takeOver(user, replaced)
        return { user, changed: !same, replaced, message: `subscription ${id}: ${user.username} on ${plan} (${cycle}), renews ${next.renewsAt}` }
    }

    // a subscription the user has since replaced (or never finished) changes nothing
    if (!current) return { user, changed: false, message: `subscription ${id} (${status}) is not ${user.username}'s current one — ignored` }

    if (GRACE.has(status)) {
        if (prev.paymentStatus === 'past_due') return { user, changed: false, message: `subscription ${id} still on hold` }
        user.subscription = { ...prev, paymentStatus: 'past_due' }
        return { user, changed: true, message: `subscription ${id} of ${user.username} is on hold — a payment failed, Cashfree retries` }
    }

    if (ENDED.has(status)) {
        if (prev.paymentStatus === 'canceled' || String(prev.plan).toUpperCase() === 'FREE') return { user, changed: false, message: `subscription ${id} already ended` }
        // paid up to renewsAt — except when it ended over a failed payment
        const paidUntil = prev.paymentStatus !== 'past_due' && prev.renewsAt && Date.parse(prev.renewsAt) > now ? prev.renewsAt : null
        user.subscription = paidUntil
            ? { ...prev, paymentStatus: 'canceled', endsAt: paidUntil }
            : { plan: 'FREE', ...PLAN_LIMITS.FREE, provider: 'cashfree', cashfreeSubscriptionId: id, paymentStatus: 'canceled', ...(prev.paidOrders ? { paidOrders: prev.paidOrders } : {}) }
        return { user, changed: true, message: `subscription ${id} of ${user.username} ${status} → ${paidUntil ? `Pro until ${paidUntil}` : 'Free'}` }
    }

    return { user, changed: false, message: `subscription ${id}: status "${status}" not known — nothing changed` }
}

/** Subscriptions to read again now and then, because a webhook can be missed. */
export const subscriptionsToCheck = (users) => users
    .flatMap(u => [
        ...(u.subscription?.cashfreeSubscriptionId && String(u.subscription.plan).toUpperCase() !== 'FREE' ? [u.subscription.cashfreeSubscriptionId] : []),
        ...(u.cashfreePendingSubs || []).map(p => p.id),   // started, not approved when last seen
        ...(u.cashfreeReplaced || []),                     // to be cancelled for good
    ])
    .filter((id, i, all) => all.indexOf(id) === i)

// ── One-time payments (6 months / yearly in rupees: a Cashfree order) ──────────
//
//   PAID                         Pro for the months paid for, added after any Pro
//                                still paid for (renewing early loses nothing)
//   ACTIVE                       not paid yet: no change
//   EXPIRED, TERMINATED…         never paid: no change
// The same order applied twice (webhook, return, periodic check) counts once.
const MONTHS = { halfyearly: 6, yearly: 12 }
const ORDERS_KEPT = 50

const addMonths = (t, months) => { const d = new Date(t); d.setUTCMonth(d.getUTCMonth() + months); return d.getTime() }

/**
 * Apply a Cashfree order as Cashfree reports it now. Returns
 *   { user, changed, message, replaced? } — replaced: a renewing subscription of this
 *   user that the prepaid period takes over (cancel it at Cashfree)
 */
export function applyCashfreeOrder(order, { users, now = Date.now() }) {
    const id = order?.order_id
    const status = String(order?.order_status || '').toUpperCase()
    if (!id) return { changed: false, message: 'no order id' }
    const user = users.find(u => u.id === order?.order_tags?.kubeez_user)
    if (!user) return { changed: false, message: `order ${id}: no KubeEZ user ${order?.order_tags?.kubeez_user || '(untagged)'}` }
    if (status !== 'PAID') return { user, changed: false, message: `order ${id} of ${user.username} is ${status || 'unknown'} — not paid` }

    const prev = user.subscription || {}
    const paidOrders = prev.paidOrders || []
    if (paidOrders.includes(id)) return { user, changed: false, message: `order ${id} already counted` }

    if (byHandEnterprise(prev, now)) {
        user.subscription = { ...prev, paidOrders: [...paidOrders, id].slice(-ORDERS_KEPT) }
        return { user, changed: true, refund: true, message: `order ${id}: ${user.username} paid for Pro but is on Enterprise — refund it in the Cashfree dashboard` }
    }

    const cycle = Object.hasOwn(MONTHS, order.order_tags?.cycle) ? order.order_tags.cycle : 'yearly'
    const plan = String(order.order_tags?.plan || 'PRO').toUpperCase()
    // Pro already paid for runs first: a prepaid end date, or a subscription's next charge
    const paidUntil = Math.max(
        now,
        prev.endsAt && String(prev.plan).toUpperCase() !== 'FREE' ? Date.parse(prev.endsAt) || 0 : 0,
        prev.cashfreeSubscriptionId && prev.paymentStatus === 'active' && prev.renewsAt ? Date.parse(prev.renewsAt) || 0 : 0,
    )
    const endsAt = new Date(addMonths(paidUntil, MONTHS[cycle])).toISOString()
    const replaced = prev.cashfreeSubscriptionId && prev.paymentStatus !== 'canceled' ? prev.cashfreeSubscriptionId : null

    user.subscription = {
        plan,
        ...(PLAN_LIMITS[plan] || PLAN_LIMITS.PRO),
        provider: 'cashfree',
        prepaid: true,
        billingCycle: cycle,
        currency: String(order.order_currency || order.order_tags?.currency || 'INR').toUpperCase(),
        endsAt,
        paymentStatus: 'paid',
        cashfreeOrderId: id,
        paidOrders: [...paidOrders, id].slice(-ORDERS_KEPT),
    }
    takeOver(user, replaced)
    return { user, changed: true, replaced, message: `order ${id}: ${user.username} on ${plan} (${cycle}, paid once) until ${endsAt}` }
}
