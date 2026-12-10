// KUBEEZ_MODE in one spelling (a typo must not turn a SaaS server into a self-hosted
// one), and a Content-Security-Policy that lets pages open WebSockets to KubeEZ only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const backend = path.join(here, '..')
process.env.KUBEEZ_MODE = 'selfhosted'
const { normalizeMode, applyModeFromEnv } = await import('../src/utils/mode.js')

test('KUBEEZ_MODE: every spelling of the two modes becomes one', () => {
    for (const v of ['saas', 'SaaS', ' SAAS ', 'hosted', 'cloud']) assert.equal(normalizeMode(v), 'saas', v)
    for (const v of ['selfhosted', 'self-hosted', 'Self-Hosted', 'self_hosted', 'onprem', 'on-prem', '', undefined, null]) assert.equal(normalizeMode(v), 'selfhosted', String(v))
    for (const v of ['sass', 'saas2', 'prod', 'true']) assert.equal(normalizeMode(v), null, v)
})

test('KUBEEZ_MODE: the value is written back in its one spelling; an unknown one is refused', () => {
    const env = { KUBEEZ_MODE: 'Self-Hosted' }
    assert.equal(applyModeFromEnv(env), 'selfhosted')
    assert.equal(env.KUBEEZ_MODE, 'selfhosted')
    const saas = { KUBEEZ_MODE: 'SaaS' }
    applyModeFromEnv(saas)
    assert.equal(saas.KUBEEZ_MODE, 'saas', 'every === "saas" check now sees it')
    assert.throws(() => applyModeFromEnv({ KUBEEZ_MODE: 'sass' }), /is not a mode — set it to "saas"/)
})

test('KUBEEZ_MODE: the server does not start with a value it does not know', () => {
    const r = spawnSync(process.execPath, ['-e', "import('./src/utils/mode.js').then(() => console.log('started'))"], {
        cwd: backend, env: { ...process.env, KUBEEZ_MODE: 'sass' }, encoding: 'utf8', timeout: 20000
    })
    assert.notEqual(r.status, 0)
    assert.doesNotMatch(r.stdout, /started/)
    assert.match(r.stderr, /KUBEEZ_MODE="sass" is not a mode/)
})

test('CSP: WebSockets only to KubeEZ itself (no ws: / wss: to any host)', async () => {
    const { cspFor } = await import('../src/services/explorerProxy.js')
    const csp = cspFor('<html><head></head><body></body></html>')
    const connect = csp.split(';').map(s => s.trim()).find(s => s.startsWith('connect-src'))
    assert.equal(connect, "connect-src 'self'")
    const nginx = fs.readFileSync(path.join(backend, '..', 'frontend', 'nginx.conf'), 'utf8')
    const policies = nginx.match(/Content-Security-Policy "[^"]+"/g) || []
    assert.ok(policies.length >= 1)
    for (const p of policies) {
        const c = p.match(/connect-src ([^;]+)/)[1]
        assert.doesNotMatch(c, /(^|\s)wss?:(\s|$)/, `a bare ws:/wss: scheme allows any host: ${c}`)
        assert.match(c, /'self'/)
    }
})
