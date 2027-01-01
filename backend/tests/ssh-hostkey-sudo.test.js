// SSH safety, against a real SSH server in this process:
// - host keys: the first key a node shows is trusted; another key later is refused
//   BEFORE any login is sent (a machine in the middle collects nothing); an admin can
//   trust a new key; Gateway Agents check the key KubeEZ sends and report the one they saw
// - sudo: the password reaches sudo on stdin, never in the command line; "set it up
//   myself" is respected; an agent too old for stdin is never handed the password
// - auto-healing: a clusters file that cannot be read does not stop every watcher
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import ssh2 from 'ssh2'
import { tempDataDir } from './helpers/server.js'

const DATA = tempDataDir()
process.env.KUBEEZ_DATA_DIR = DATA
process.env.APP_SECRET = 'test-secret'
delete process.env.KUBEEZ_MODE

const { Server, utils } = ssh2
const { knownHosts, fingerprint } = await import('../src/services/knownHosts.js')
const { automationEngine } = await import('../src/services/automationEngine.js')
const { agentService } = await import('../src/services/agentService.js')
const { incidentDetector } = await import('../src/services/incidentDetector.js')

const PASSWORD = 'S3cret-pw!x'
const servers = []
const clients = new Set()
after(async () => {
    for (const c of clients) { try { c.end() } catch { } }
    for (const s of servers) await new Promise(r => s.close(() => r()))
    fs.rmSync(DATA, { recursive: true, force: true })
})

/** A real SSH server. Records logins, commands and what each command got on stdin. */
function sshServer({ port = 0, sudoReady = false } = {}) {
    // (about 1 in 250 keys ssh2 generates is malformed: take the next one)
    let hostKey
    do hostKey = utils.generateKeyPairSync('ed25519').private; while (utils.parseKey(hostKey) instanceof Error)
    const pub = utils.parseKey(hostKey).getPublicSSH()
    const seen = { logins: 0, commands: [], stdin: [] }
    let sudoOk = sudoReady
    const srv = new Server({ hostKeys: [hostKey] }, (client) => {
        clients.add(client); client.on('close', () => clients.delete(client))
        client.on('authentication', (ctx) => {
            if (ctx.method !== 'password') return ctx.reject(['password'])
            seen.logins++
            ctx.password === PASSWORD ? ctx.accept() : ctx.reject()
        })
        client.on('ready', () => client.on('session', (accept) => {
            accept().on('exec', (acc, rej, info) => {
                const stream = acc()
                seen.commands.push(info.command)
                const done = (code) => { stream.exit(code); stream.end() }
                if (info.command.startsWith('sudo -n true')) return done(sudoOk ? 0 : 1)
                if (info.command.startsWith('sudo -S')) {
                    let input = ''
                    stream.on('data', (d) => {
                        input += d
                        if (input.includes('\n')) { seen.stdin.push(input); sudoOk = input === `${PASSWORD}\n`; done(sudoOk ? 0 : 1) }
                    })
                    return
                }
                done(0)
            })
        }))
        client.on('error', () => { })
    })
    servers.push(srv)
    return new Promise((resolve) => srv.listen(port, '127.0.0.1', () => resolve({ srv, port: srv.address().port, seen, fp: fingerprint(pub) })))
}
const close = (srv) => new Promise(r => srv.close(() => r()))
const node = (port, extra = {}) => ({ ip: '127.0.0.1', port, username: 'root', password: PASSWORD, orgId: 'org-1', ...extra })

test('host key: trusted on first use, another key later is refused before any login', async () => {
    const a = await sshServer()
    const ssh = await automationEngine.connectSSH(node(a.port))
    ssh.dispose()
    assert.equal(knownHosts.get(node(a.port)), a.fp, 'the first key seen is recorded')
    assert.equal(a.seen.logins, 1)

    // the same address now answers with another key (a machine in the middle, or a reinstall)
    await close(a.srv)
    const b = await sshServer({ port: a.port })
    await assert.rejects(automationEngine.connectSSH(node(a.port)), (e) => {
        assert.equal(e.code, 'HOST_KEY_CHANGED')
        assert.equal(e.known, a.fp); assert.equal(e.seen, b.fp)
        assert.match(e.message, /did not send the password/)
        return true
    })
    assert.equal(b.seen.logins, 0, 'no password reached the impostor')

    // another workspace with the same private address has its own trust
    const other = await automationEngine.connectSSH(node(a.port, { orgId: 'org-2' }))
    other.dispose()

    // an admin trusts the new key: forget the old one, the next connection records the new
    assert.equal(knownHosts.forget(node(a.port)), true)
    const again = await automationEngine.connectSSH(node(a.port))
    again.dispose()
    assert.equal(knownHosts.get(node(a.port)), b.fp)
})

test('sudo setup: the password goes to sudo on stdin, never in a command line', async () => {
    const s = await sshServer()
    const ssh = await automationEngine.connectSSH(node(s.port, { username: 'deploy' }))
    ssh.dispose()
    const setup = s.seen.commands.find(c => c.startsWith('sudo -S'))
    assert.ok(setup, 'the sudo rule was set up')
    assert.match(setup, /\/etc\/sudoers\.d\/kubeez-deploy/)
    for (const c of s.seen.commands) assert.ok(!c.includes(PASSWORD), `password in a command line: ${c}`)
    assert.deepEqual(s.seen.stdin, [`${PASSWORD}\n`], 'sudo got it on stdin')
})

test('sudo setup: "I set it up myself" is respected — KubeEZ changes nothing and says how', async () => {
    const s = await sshServer()
    await assert.rejects(automationEngine.connectSSH(node(s.port, { username: 'deploy', sudoSetup: false })), /chose to set that up yourself[\s\S]*sudoers\.d\/kubeez-deploy/)
    assert.ok(!s.seen.commands.some(c => c.startsWith('sudo -S')), 'no sudo rule was written')
})

test('Gateway Agent: the trusted key and stdin travel to the agent; its answer is trusted or refused', async () => {
    const sent = []
    agentService.agentSockets.set('ag1', { readyState: 1, send: (m) => sent.push(JSON.parse(m)) })
    agentService.agentCaps.set('ag1', new Set(['tcp', 'hostkey', 'stdin']))
    const n = { ip: '10.9.9.9', username: 'deploy', password: PASSWORD, orgId: 'org-1' }
    const key = 'SHA256:' + 'A'.repeat(43)

    // nothing trusted yet: no key sent; the agent reports the one it saw → trusted
    let p = agentService.relaySSH('ag1', n, 'sudo -S -p \'\' true', 5000, { stdin: `${PASSWORD}\n` })
    let m = sent.at(-1)
    assert.equal(m.hostKey, undefined)
    assert.equal(m.stdin, `${PASSWORD}\n`)
    assert.ok(!m.command.includes(PASSWORD))
    agentService._resolveCommand('ag1', m.commandId, { exitCode: 0, stdout: '', stderr: '', hostKey: key })
    await p
    assert.equal(knownHosts.get(n), key)

    // now the agent is told the key; it refused another one → HOST_KEY_CHANGED
    p = agentService.relaySSH('ag1', n, 'true', 5000)
    m = sent.at(-1)
    assert.equal(m.hostKey, key)
    agentService._resolveCommand('ag1', m.commandId, { exitCode: 1, stdout: '', stderr: 'HOST_KEY_CHANGED', hostKey: 'SHA256:' + 'B'.repeat(43), hostKeyChanged: true })
    await assert.rejects(p, (e) => e.code === 'HOST_KEY_CHANGED' && e.seen === 'SHA256:' + 'B'.repeat(43))
    assert.equal(knownHosts.get(n), key, 'the trusted key stays')

    // an agent without stdin support is never handed the sudo password
    agentService.agentCaps.set('ag1', new Set(['tcp', 'hostkey']))
    const before = sent.length
    const { AgentSSHProxyForTests } = await import('../src/services/automationEngine.js')
    const proxy = new AgentSSHProxyForTests('ag1', n)
    const r = await proxy.execCommand('sudo -S -p \'\' true', { stdin: `${PASSWORD}\n`, secretStdin: true })
    assert.equal(r.code, 1)
    assert.match(r.stderr, /too old/)
    assert.equal(sent.length, before, 'nothing was sent to the agent')
    agentService.agentSockets.delete('ag1'); agentService.agentCaps.delete('ag1')
})

test('auto-healing: an unreadable clusters file keeps the watchers (never "every cluster was deleted")', async () => {
    const file = path.join(DATA, 'clusters.json')
    incidentDetector.watched.set('c-watched', { id: 'c-watched' })
    fs.writeFileSync(file, '{ broken')
    await incidentDetector.resync()
    assert.ok(incidentDetector.watched.has('c-watched'), 'still watched')
    fs.writeFileSync(file, '[]')
    await incidentDetector.resync()
    assert.ok(!incidentDetector.watched.has('c-watched'), 'a real removal still stops the watcher')
})
