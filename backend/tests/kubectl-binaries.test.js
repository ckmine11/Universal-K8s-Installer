// kubectl for each connected cluster's version: the image's kubectl within one minor,
// otherwise the cluster's own (downloaded once, SHA-256 checked, cached); a wrong
// checksum or a failed download falls back to the image's kubectl.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createKubectlResolver } from '../src/services/kubectlBinaries.js'

function setup({ badSha = false, failDownload = false } = {}) {
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kz-kubectl-'))
    const calls = []
    const body = Buffer.from('#!/bin/sh\necho fake kubectl\n')
    const sha = createHash('sha256').update(body).digest('hex')
    const resolver = createKubectlResolver({
        bundled: '/usr/local/bin/kubectl', cacheDir, platform: 'linux', arch: 'x64', bundledMinor: 36, enabled: true,
        patchFor: async (m) => (m === 32 ? '1.32.9' : null),
        log: () => { },
        fetchImpl: async (url) => {
            calls.push(url)
            if (failDownload) throw new Error('offline')
            return url.endsWith('.sha256') ? Buffer.from(`${badSha ? '0'.repeat(64) : sha}\n`) : body
        },
    })
    return { resolver, calls, cacheDir, cleanup: () => fs.rmSync(cacheDir, { recursive: true, force: true }) }
}

describe('kubectl per cluster version', () => {
    test('within one minor of the image\'s kubectl: no download', async () => {
        const s = setup()
        try {
            for (const v of ['1.35.2', '1.36.0', 'v1.37.1']) assert.equal(await s.resolver(v), '/usr/local/bin/kubectl')
            assert.equal(s.calls.length, 0)
        } finally { s.cleanup() }
    })

    test('further away: the cluster\'s newest patch from dl.k8s.io, checked, cached, downloaded once', async () => {
        const s = setup()
        try {
            const [a, b] = await Promise.all([s.resolver('1.32.4'), s.resolver('v1.32.0')])
            assert.equal(a, path.join(s.cacheDir, 'v1.32.9', 'kubectl'))
            assert.equal(b, a)
            assert.deepEqual(s.calls.sort(), ['https://dl.k8s.io/release/v1.32.9/bin/linux/amd64/kubectl', 'https://dl.k8s.io/release/v1.32.9/bin/linux/amd64/kubectl.sha256'])
            assert.equal(fs.readFileSync(a, 'utf8'), '#!/bin/sh\necho fake kubectl\n')
            if (process.platform !== 'win32') assert.equal(fs.statSync(a).mode & 0o777, 0o755)
            assert.equal(await s.resolver('1.32.1'), a)
            assert.equal(s.calls.length, 2, 'cached')
            // a minor with no known patch: x.y.0
            assert.equal(await s.resolver('1.39.3'), path.join(s.cacheDir, 'v1.39.0', 'kubectl'))
        } finally { s.cleanup() }
    })

    test('a checksum that does not match: not used, the image\'s kubectl instead, nothing cached', async () => {
        const s = setup({ badSha: true })
        try {
            assert.equal(await s.resolver('1.30.0'), '/usr/local/bin/kubectl')
            assert.equal(fs.existsSync(path.join(s.cacheDir, 'v1.30.0', 'kubectl')), false)
            // not retried at once
            await s.resolver('1.30.0')
            assert.equal(s.calls.length, 2)
        } finally { s.cleanup() }
    })

    test('offline or not Linux or turned off: the image\'s kubectl', async () => {
        const s = setup({ failDownload: true })
        try { assert.equal(await s.resolver('1.29.0'), '/usr/local/bin/kubectl') } finally { s.cleanup() }
        for (const o of [{ platform: 'win32' }, { enabled: false }]) {
            const r = createKubectlResolver({ bundled: '/k', bundledMinor: 36, arch: 'x64', platform: 'linux', log: () => { }, fetchImpl: async () => { throw new Error('no') }, ...o })
            assert.equal(await r('1.28.0'), '/k')
        }
        assert.equal(await setup().resolver(null), '/usr/local/bin/kubectl')
    })
})
