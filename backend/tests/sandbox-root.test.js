// The sandbox for imported clusters, for real: when KubeEZ runs as root (its Docker
// image), each cluster's scripts run as their own unprivileged user — never as root,
// never able to read KubeEZ's data — are killed on timeout, and leave nothing behind.
// Also run by hand under the production container's capabilities (see DEPLOY.md).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { tempDataDir } from './helpers/server.js'

process.env.KUBEEZ_DATA_DIR = tempDataDir()
const { runSandboxed, sessionRoot, sandboxUid } = await import('../src/services/clusterAccess.js')
const asRoot = process.platform === 'linux' && process.getuid?.() === 0
const skip = asRoot ? false : 'needs root on Linux (as in the Docker image)'
const target = (key) => ({ server: 'https://127.0.0.1:6443', token: 'sandbox-test', ca: '', uidKey: key })

test('a script runs as its cluster\'s own unprivileged user', { skip }, async () => {
    const a = await runSandboxed(target('cluster-a'), 'id -u; id -g')
    assert.equal(a.code, 0, a.stderr)
    assert.deepEqual(a.stdout.trim().split('\n').map(Number), [sandboxUid('cluster-a'), sandboxUid('cluster-a')])
    const b = await runSandboxed(target('cluster-b'), 'id -u')
    assert.equal(Number(b.stdout.trim()), sandboxUid('cluster-b'))
    assert.notEqual(sandboxUid('cluster-a'), sandboxUid('cluster-b'))
})

test('a script cannot read KubeEZ\'s own files, and cannot become root', { skip }, async () => {
    const secretDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kz-secret-'))
    fs.chmodSync(secretDir, 0o700)
    fs.writeFileSync(path.join(secretDir, 'users.json'), '{"secret":true}', { mode: 0o600 })
    try {
        const r = await runSandboxed(target('cluster-a'), `cat "${secretDir}/users.json" && echo READ || echo DENIED; sudo id -u`)
        assert.match(r.stdout, /DENIED/)
        assert.doesNotMatch(r.stdout, /secret|READ/)
        // sudo is a no-op shim: still the sandbox user
        assert.match(r.stdout, new RegExp(`^${sandboxUid('cluster-a')}$`, 'm'))
    } finally { fs.rmSync(secretDir, { recursive: true, force: true }) }
})

test('its folder is the user\'s while it runs and is gone afterwards; a session folder is the user\'s too', { skip }, async () => {
    const r = await runSandboxed(target('cluster-a'), 'echo "$TMPDIR"; echo data > "$TMPDIR/made-by-script"; stat -c %u "$TMPDIR/made-by-script"')
    const [dir, owner] = r.stdout.trim().split('\n')
    assert.equal(Number(owner), sandboxUid('cluster-a'))
    for (let i = 0; i < 20 && fs.existsSync(dir); i++) await new Promise(res => setTimeout(res, 50))
    assert.equal(fs.existsSync(dir), false, 'the run folder (with the script\'s own file) is removed')
    const root = await sessionRoot('cluster-a')
    try { assert.equal(fs.statSync(root).uid, sandboxUid('cluster-a')) } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a script that runs too long is killed with everything it started', { skip }, async () => {
    const t0 = Date.now()
    const r = await runSandboxed(target('cluster-a'), 'sleep 60 & sleep 60', { timeoutMs: 700 })
    assert.equal(r.code, 124)
    assert.match(r.stderr, /timed out/)
    assert.ok(Date.now() - t0 < 10000)
    await new Promise(res => setTimeout(res, 300))
    const left = fs.readdirSync('/proc').filter(p => /^\d+$/.test(p)).filter(p => {
        try { return fs.statSync(`/proc/${p}`).uid === sandboxUid('cluster-a') } catch { return false }
    })
    assert.deepEqual(left, [], 'no process of the sandbox user is left')
})
