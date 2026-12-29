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
import { PLAN_LIMITS } from './plans.js'

const PENDING = new Set(['INITIALIZED', 'BANK_APPROVAL_PENDING'])
const GRACE = new Set(['ON_HOLD'])
const ENDED = new Set(['CANCELLED', 'CUSTOMER_CANCELLED', 'PAUSED', 'CUSTOMER_PAUSED', 'COMPLETED', 'EXPIRED', 'LINK_EXPIRED', 'CARD_EXPIRED'])
const DAY = 864e5
const CYCLE_DAYS = { monthly: 30, halfyearly: 182, yearly: 365 }

const isoOrNull = (v) => { const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) ? new Date(t).toISOString() : null }

/** The KubeEZ user a subscription was bought for (its tags, written at checkout). */
export const subscriberId = (sub) => sub?.subscription_tags?.kubeez_user || null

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

    if (PENDING.has(status)) return { user, changed: false, message: `subscription ${id} of ${user.username} is ${status} — waiting` }

    if (status === 'ACTIVE') {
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
        }
        const same = current && prev.plan === next.plan && prev.renewsAt === next.renewsAt && prev.paymentStatus === 'active' && !prev.endsAt
        user.subscription = next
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
            : { plan: 'FREE', ...PLAN_LIMITS.FREE, provider: 'cashfree', cashfreeSubscriptionId: id, paymentStatus: 'canceled' }
        return { user, changed: true, message: `subscription ${id} of ${user.username} ${status} → ${paidUntil ? `Pro until ${paidUntil}` : 'Free'}` }
    }

    return { user, changed: false, message: `subscription ${id}: status "${status}" not known — nothing changed` }
}

/** Owners whose paid Cashfree subscription should be re-checked (missed webhooks). */
export const subscriptionsToCheck = (users) => users
    .filter(u => u.subscription?.cashfreeSubscriptionId && String(u.subscription.plan).toUpperCase() !== 'FREE')
    .map(u => u.subscription.cashfreeSubscriptionId)
