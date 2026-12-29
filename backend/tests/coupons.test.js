// Promo codes (services/coupons.js): parsing KUBEEZ_COUPONS, the discounted
// prices, expiry and the use limit.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCoupons, checkCoupon, discounted, discountedPrices, normalizeCode } from '../src/services/coupons.js'

test('codes from the setting: percent, use limit, last day; bad entries skipped', () => {
    const c = parseCoupons('launch30:30:100:2027-03-31, FRIENDS50:50:20 ,FOREVER10:10,bad,ZERO:0,ALL:100,NEG:-5,LIMIT:20:abc')
    assert.deepEqual(c.get('LAUNCH30'), { code: 'LAUNCH30', pct: 30, maxUses: 100, lastDay: '2027-03-31' })
    assert.deepEqual(c.get('FRIENDS50'), { code: 'FRIENDS50', pct: 50, maxUses: 20, lastDay: null })
    assert.deepEqual(c.get('FOREVER10'), { code: 'FOREVER10', pct: 10, maxUses: null, lastDay: null })
    assert.equal(c.get('LIMIT').maxUses, null)
    for (const k of ['BAD', 'ZERO', 'ALL', 'NEG']) assert.equal(c.has(k), false, k)
    assert.equal(parseCoupons('').size, 0)
    assert.equal(normalizeCode(' launch-30 ! '), 'LAUNCH-30')
})

test('discounted prices: rupees tidy …99, dollars whole', () => {
    assert.equal(discounted(3699, 30, 'INR'), 2599)        // 2,589.3 → 2,599
    assert.equal(discounted(36699, 30, 'INR'), 25699)
    assert.equal(discounted(49, 30, 'USD'), 34)             // 34.3 → 34
    assert.equal(discounted(490, 30, 'USD'), 343)
    assert.equal(discounted(1, 90, 'USD'), 1)               // never below 1
    assert.deepEqual(discountedPrices({ USD: { monthly: 49, halfyearly: null, yearly: 490 } }, 50), { USD: { monthly: 25, halfyearly: null, yearly: 245 } })
})

test('valid, unknown, expired (end of the last day, India time), fully used', () => {
    const coupons = parseCoupons('LAUNCH30:30:2:2027-03-31')
    const at = (iso) => ({ coupons, store: {}, now: Date.parse(iso) })
    assert.equal(checkCoupon('launch30', at('2027-03-31T18:00:00Z')).ok, true)       // 23:30 IST
    assert.match(checkCoupon('LAUNCH30', at('2027-03-31T18:31:00Z')).error, /expired/) // 00:01 IST next day
    assert.match(checkCoupon('NOPE', at('2027-01-01T00:00:00Z')).error, /not valid/)
    assert.match(checkCoupon('', at('2027-01-01T00:00:00Z')).error, /not valid/)
    assert.equal(checkCoupon('LAUNCH30', { coupons, store: { LAUNCH30: ['a'] }, now: Date.parse('2027-01-01') }).ok, true)
    assert.match(checkCoupon('LAUNCH30', { coupons, store: { LAUNCH30: ['a', 'b'] }, now: Date.parse('2027-01-01') }).error, /fully used/)
})
