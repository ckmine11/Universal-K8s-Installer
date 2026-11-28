// Vendor Portal (making license keys): only a Super Admin listed in
// KUBEEZ_VENDOR_ACCOUNTS; the signing key lives in the data volume, never in the image.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import { fileURLToPath } from 'node:url'
import { tempDataDir, startServer, client } from './helpers/server.js'

const DATA = tempDataDir()
process.env.KUBEEZ_DATA_DIR = DATA
process.env.APP_SECRET ||= 'test-secret-test-secret-test-secret-123'
const { licenseService } = await import('../src/services/licenseService.js')
const BACKEND = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const keyPair = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
const prev = process.env.KUBEEZ_VENDOR_ACCOUNTS
after(() => { if (prev === undefined) delete process.env.KUBEEZ_VENDOR_ACCOUNTS; else process.env.KUBEEZ_VENDOR_ACCOUNTS = prev; fs.rmSync(DATA, { recursive: true, force: true }) })

test('only a listed Super Admin is the vendor; unset = nobody', () => {
    const root = { role: 'superadmin', username: 'root', email: 'Root@Example.com' }
    delete process.env.KUBEEZ_VENDOR_ACCOUNTS
    assert.equal(licenseService.isVendor(root), false, 'a customer\'s Super Admin never')
    process.env.KUBEEZ_VENDOR_ACCOUNTS = ' someone@else.com , root@example.com '
    assert.equal(licenseService.isVendor(root), true, 'email, any case')
    process.env.KUBEEZ_VENDOR_ACCOUNTS = 'root'
    assert.equal(licenseService.isVendor(root), true, 'or username')
    assert.equal(licenseService.isVendor({ ...root, role: 'admin' }), false, 'listed but not Super Admin')
    assert.equal(licenseService.isVendor({ role: 'superadmin', username: 'other', email: 'o@example.com' }), false)
    assert.equal(licenseService.isVendor(null), false)
})

test('the signing key comes from the data volume (or KUBEEZ_VENDOR_KEY_FILE), and is kept out of the image', () => {
    const { privateKey, publicKey } = keyPair()
    fs.mkdirSync(path.join(DATA, 'vendor-keys'), { recursive: true })
    fs.writeFileSync(path.join(DATA, 'vendor-keys', 'private.pem'), privateKey)
    assert.equal(licenseService.vendorKeyPath(), path.join(DATA, 'vendor-keys', 'private.pem'))
    const token = licenseService.generateLicense('PRO', 3, 30, 10, 'SYS-1')
    assert.equal(jwt.verify(token, publicKey, { algorithms: ['RS256'] }).systemId, 'SYS-1')
    const other = path.join(DATA, 'elsewhere.pem'); fs.writeFileSync(other, keyPair().privateKey)
    process.env.KUBEEZ_VENDOR_KEY_FILE = other
    try { assert.equal(licenseService.vendorKeyPath(), other) } finally { delete process.env.KUBEEZ_VENDOR_KEY_FILE }
    assert.match(fs.readFileSync(path.join(BACKEND, '.dockerignore'), 'utf8'), /^scripts\/vendor-keys\r?$/m)
})

let server, api
before(async () => { server = await startServer({ KUBEEZ_VENDOR_ACCOUNTS: 'ROOT@example.com' }); api = client(server) })
after(() => server?.stop())

test('the vendor sees the portal and makes keys; with no key on the server it says where to put it', async () => {
    const { token, user } = (await api('POST', '/api/auth/login', null, { username: 'root', password: 'secret123' })).data
    assert.equal(user.vendor, true)
    assert.equal((await api('GET', '/api/auth/me', token)).data.vendor, true)
    const body = { plan: 'ENTERPRISE', maxClusters: 5, maxNodes: 50, validityDays: 30, systemId: 'SYS-2' }
    const missing = await api('POST', '/api/license/generate', token, body)
    assert.equal(missing.status, 403); assert.match(missing.data.error, /vendor-keys\/private\.pem/)
    const { privateKey, publicKey } = keyPair()
    fs.mkdirSync(path.join(server.dataDir, 'vendor-keys'), { recursive: true })
    fs.writeFileSync(path.join(server.dataDir, 'vendor-keys', 'private.pem'), privateKey)
    const ok = await api('POST', '/api/license/generate', token, body)
    assert.equal(ok.status, 200); assert.equal(jwt.verify(ok.data.token, publicKey, { algorithms: ['RS256'] }).plan, 'ENTERPRISE')
})
