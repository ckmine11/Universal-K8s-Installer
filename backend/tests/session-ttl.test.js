// JWT_EXPIRES_IN → session lifetime (utils/sessionTtl.js)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSessionTtl } from '../src/utils/sessionTtl.js'

test('durations in s / m / h / d, plain seconds, and the 24h default', () => {
    assert.equal(parseSessionTtl(undefined), 86400)
    assert.equal(parseSessionTtl(''), 86400)
    assert.equal(parseSessionTtl('24h'), 86400)
    assert.equal(parseSessionTtl('12H'), 43200)
    assert.equal(parseSessionTtl('30m'), 1800)
    assert.equal(parseSessionTtl('7d'), 7 * 86400)
    assert.equal(parseSessionTtl('3600'), 3600)
})

test('kept between 5 minutes and 30 days; nonsense falls back to 24h', () => {
    assert.equal(parseSessionTtl('10s'), 300)
    assert.equal(parseSessionTtl('365d'), 30 * 86400)
    assert.equal(parseSessionTtl('forever'), 86400)
    assert.equal(parseSessionTtl('1.5h'), 86400)
})
