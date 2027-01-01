// A password from before the current rules (or set by hand) still signs in, but
// the account is flagged until the password is changed through the policy.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import { tempDataDir } from './helpers/server.js'

const DATA = tempDataDir()
process.env.KUBEEZ_DATA_DIR = DATA
process.env.APP_SECRET ||= 'test-secret-test-secret-test-secret-123'
fs.writeFileSync(path.join(DATA, 'users.json'), JSON.stringify([
    { id: 'u-old', username: 'oldie', email: 'oldie@example.com', orgId: 'o1', role: 'admin', password: bcrypt.hashSync('123456', 4), subscription: { plan: 'FREE' } },
    { id: 'u-good', username: 'goodie', email: 'goodie@example.com', orgId: 'o2', role: 'admin', password: bcrypt.hashSync('a-long-Passphrase-2026', 4), subscription: { plan: 'FREE' } },
]))
const { authService } = await import('../src/services/authService.js')
after(() => fs.rmSync(DATA, { recursive: true, force: true }))

test('an old weak password signs in and flags the account; a new one through the policy clears it', async () => {
    await authService.login('oldie', '123456')
    const u = authService.getUserById('u-old')
    assert.equal(u.weakPassword, true)
    assert.ok(!JSON.stringify(u).includes('"123456"'), 'the password itself is never stored')
    await authService.setPassword(u, 'a-much-better-Passphrase-1')
    assert.equal(u.weakPassword, undefined)
    await authService.login('oldie', 'a-much-better-Passphrase-1')
    assert.equal(authService.getUserById('u-old').weakPassword, undefined, 'stays cleared')
})

test('a password that meets the rules is never flagged; a wrong password changes nothing', async () => {
    await authService.login('goodie', 'a-long-Passphrase-2026')
    assert.equal(authService.getUserById('u-good').weakPassword, undefined)
    await assert.rejects(authService.login('goodie', '123456'), /Wrong username or password/)
    assert.equal(authService.getUserById('u-good').weakPassword, undefined)
})
