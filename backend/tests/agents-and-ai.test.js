// Gateway agents and the AI pages: what happens when something breaks half-way —
// a link that drops, a file that cannot be read, Kubernetes that does not answer.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { tempDataDir } from './helpers/server.js'

const DATA = process.env.KUBEEZ_DATA_DIR = tempDataDir()
process.env.APP_SECRET = 'agents-and-ai-test'
const { agentService } = await import('../src/services/agentService.js')
const { requestJson, requestStream } = await import('../src/services/ai/http.js')
const { applyManifests, undoManifests, fillSecrets } = await import('../src/services/ai/manifests.js')
const { analyze, scoreOf } = await import('../src/services/ai/advisor.js')
const { collectChanges } = await import('../src/services/ai/changes.js')

const FILE = path.join(DATA, 'agents.json')
const settle = () => new Promise(r => setTimeout(r, 60))
class FakeWs extends EventEmitter {
    readyState = 1; sent = []
    send(m) { this.sent.push(JSON.parse(m)) }
    close(code) { this.code = code; this.readyState = 2; setImmediate(() => { this.readyState = 3; this.emit('close', code) }) }
    terminate() { this.close(1006) }
}
const online = async (label = 'a') => {
    const rec = await agentService.generateToken('u1', 'u', 'o1', label)
    const ws = new FakeWs()
    await agentService.onAgentConnect(ws, rec.agentId, rec.token)
    return { rec, ws }
}
const within = (p, ms = 1500) => Promise.race([p.then(v => ['ok', v], e => ['rejected', e.message]), new Promise(r => setTimeout(() => r(['STILL WAITING']), ms))])

describe('gateway agents', () => {
    test('removing an agent ends what waits for it — at once, not after 10 minutes', async () => {
        const { rec, ws } = await online()
        agentService.agentCaps.set(rec.agentId, new Set(['tcp', 'tcp-direct']))
        const cmd = within(agentService.relaySSH(rec.agentId, { ip: '10.0.0.1' }, 'kubeadm init'))
        const tcp = within(agentService.openTcp(rec.agentId, null, '10.0.0.1', 6443))
        await agentService.deleteAgent(rec.agentId, 'u1', 'admin', 'o1')
        assert.deepEqual(await cmd, ['rejected', 'The Gateway Agent was removed'])
        assert.deepEqual(await tcp, ['rejected', 'The Gateway Agent was removed'])
        assert.equal(ws.code, 1000); assert.equal(agentService.agentCaps.has(rec.agentId), false)
    })

    test('a newer connection: only what went over the old one fails', async () => {
        const { rec, ws } = await online()
        const old = within(agentService.relaySSH(rec.agentId, { ip: '10.0.0.1' }, 'one'))
        const ws2 = new FakeWs()
        await agentService.onAgentConnect(ws2, rec.agentId, rec.token)
        const fresh = agentService.relaySSH(rec.agentId, { ip: '10.0.0.1' }, 'two')
        assert.equal(ws.code, 4000)
        assert.equal((await old)[0], 'rejected')
        ws2.emit('message', JSON.stringify({ type: 'command-result', commandId: ws2.sent.find(m => m.command === 'two').commandId, exitCode: 0, stdout: 'fine' }))
        assert.equal((await fresh).stdout, 'fine')
        assert.equal(agentService.isAgentOnline(rec.agentId), true)
    })

    test('a link that drops while the agent is being looked up is not "online" for ever', async () => {
        const rec = await agentService.generateToken('u1', 'u', 'o1', 'blip')
        for (const when of ['before', 'during']) {
            const ws = new FakeWs()
            const p = agentService.onAgentConnect(ws, rec.agentId, rec.token)
            if (when === 'during') while (!agentService.agentSockets.has(rec.agentId)) await new Promise(r => setImmediate(r))
            ws.close(1006); await p; await settle()
            assert.equal(agentService.isAgentOnline(rec.agentId), false, when)
            assert.equal(agentService.agentSockets.has(rec.agentId), false, when)
        }
        assert.notEqual((await agentService.getAgentById(rec.agentId)).status, 'online')
    })

    test('a closing connection takes no new commands', async () => {
        const { rec, ws } = await online()
        ws.readyState = 2
        assert.equal(agentService.isAgentOnline(rec.agentId), false)
        await assert.rejects(agentService.relaySSH(rec.agentId, { ip: '1' }, 'x'), /not online/)
    })

    test('agents.json that cannot be read: nothing is overwritten, and agents are not told to stop', async () => {
        const { rec } = await online('kept')
        const good = fs.readFileSync(FILE, 'utf8')
        fs.writeFileSync(FILE, good.slice(0, 40))
        await assert.rejects(agentService.generateToken('u1', 'u', 'o1', 'x'), /cannot be read/)
        const ws = new FakeWs()
        assert.equal(await agentService.onAgentConnect(ws, rec.agentId, rec.token), false)
        assert.equal(ws.code, 1013, 'try again later — 4001 would stop the agent for good')
        assert.equal(fs.readFileSync(FILE, 'utf8'), good.slice(0, 40))
        fs.writeFileSync(FILE, good)
        assert.equal((await agentService.getAgentById(rec.agentId)).label, 'kept')
    })

    test('a token this server key cannot decrypt is kept, and the agent still gets in', async () => {
        const rec = await agentService.generateToken('u1', 'u', 'o1', 'key')
        const list = JSON.parse(fs.readFileSync(FILE, 'utf8'))
        const mine = list.find(a => a.agentId === rec.agentId)
        const broken = mine.tokenEnc = mine.tokenEnc.slice(0, -6) + (mine.tokenEnc.endsWith('000000') ? '111111' : '000000')   // encrypted with another key
        fs.writeFileSync(FILE, JSON.stringify(list))
        const ws = new FakeWs()
        assert.equal(await agentService.onAgentConnect(ws, rec.agentId, rec.token), true)
        await settle()
        const after = JSON.parse(fs.readFileSync(FILE, 'utf8')).find(a => a.agentId === rec.agentId)
        assert.equal(after.tokenEnc, broken); assert.equal(after.tokenHash, mine.tokenHash)
        assert.equal(after.status, 'online'); assert.equal(after.storedToken, undefined)
    })

    test('an online gateway answers for every server; the agent in an imported cluster does not', async () => {
        const inCluster = await agentService.generateToken('u9', 'u', 'o9', 'imported', { kind: 'cluster', clusterId: 'c' })
        await agentService.onAgentConnect(new FakeWs(), inCluster.agentId, inCluster.token)
        assert.equal((await agentService.getStatusForIps(['10.1.1.1'], 'u9', 'admin', 'o9'))[0].status, 'no-agent')
        const rec = await agentService.generateToken('u9', 'u', 'o9', 'gw')
        assert.equal((await agentService.getStatusForIps(['10.1.1.1'], 'u9', 'admin', 'o9'))[0].status, 'no-agent', 'not installed yet')
        await agentService.onAgentConnect(new FakeWs(), rec.agentId, rec.token)
        assert.equal((await agentService.getStatusForIps(['10.1.1.1'], 'u9', 'admin', 'o9'))[0].status, 'online')
    })
})

describe('an AI engine whose connection drops', () => {
    const drop = (status, type) => new Promise(resolve => {
        const srv = http.createServer((q, r) => { q.resume(); r.writeHead(status, { 'content-type': type, 'content-length': 500 }); r.write('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n'); setTimeout(() => r.socket.destroy(), 40) })
        srv.listen(0, '127.0.0.1', () => resolve(srv))
    })
    for (const [name, status, go] of [
        ['a whole answer', 200, (u) => requestJson('POST', u, { a: 1 }, { timeoutMs: 60000 })],
        ['a streamed answer', 200, (u) => requestStream(u, { a: 1 }, { timeoutMs: 60000 })],
        ['a streamed error', 500, (u) => requestStream(u, { a: 1 }, { timeoutMs: 60000 })]
    ]) test(`${name}: fails at once and may be tried again`, async () => {
        const srv = await drop(status, 'text/event-stream')
        const e = await Promise.race([go(`http://127.0.0.1:${srv.address().port}/`).then(() => 'answered', e => e), new Promise(r => setTimeout(() => r('STILL WAITING'), 3000))])
        srv.close()
        assert.equal(e.code, 'NETWORK', String(e)); assert.equal(e.retryable, true)
    })
})

describe('applying YAML', () => {
    const objects = [{ kind: 'Secret', name: 'db', namespace: 'shop' }, { kind: 'Deployment', name: 'web', namespace: 'shop' }]
    const ctx = { orgId: 'o', cluster: { id: 'c', clusterName: 'c' }, user: { username: 'a' } }
    const secret = { apiVersion: 'v1', kind: 'Secret', metadata: { name: 'db' }, data: { password: 'aHVudGVyMg==' } }

    test('an object that cannot be read is not "new": nothing is applied', async () => {
        const cmds = []
        const ssh = { async execCommand(c) { cmds.push(c); return /get /.test(c) ? { code: 1, stdout: '', stderr: 'Unable to connect to the server: net/http: TLS handshake timeout' } : { code: 0, stdout: 'x' } } }
        await assert.rejects(applyManifests(ssh, { yaml: 'x', objects }, ctx), /nothing was changed.*TLS handshake timeout/)
        assert.equal(cmds.some(c => /apply/.test(c)), false)
    })

    test('half applied: recorded with undo; the old Secret is stored encrypted and put back', async () => {
        const cmds = []
        const ssh = { async execCommand(c) {
            cmds.push(c)
            if (/get secret db/.test(c)) return { code: 0, stdout: JSON.stringify(secret) }
            if (/get deployment web/.test(c)) return { code: 1, stdout: '', stderr: 'Error from server (NotFound): deployments.apps "web" not found' }
            if (/apply -f/.test(c)) return { code: 1, stdout: 'secret/db configured\nError from server (Forbidden): quota exceeded' }
            return { code: 0, stdout: 'ok' }
        } }
        await assert.rejects(applyManifests(ssh, { yaml: 'x', objects }, ctx), (e) => e.partial && /Only a part was applied/.test(e.message))
        const file = fs.readFileSync(path.join(DATA, 'ai-manifests.json'), 'utf8')
        assert.doesNotMatch(file, /aHVudGVyMg/)
        const { manifestLog, manifestView } = await import('../src/services/ai/manifests.js')
        const rec = manifestLog.list('o', 'c')[0]
        assert.equal(manifestView(rec).canUndo, true); assert.equal(manifestView(rec).partial, true); assert.equal(manifestView(rec).before, undefined)
        await undoManifests(ssh, rec, { username: 'a' })
        const back = cmds.find(c => /replace -f/.test(c))
        assert.equal(JSON.parse(Buffer.from(/echo (\S+) \|/.exec(back)[1], 'base64')).data.password, 'aHVudGVyMg==')
    })

    test('auto-fix leaves binary Secret values alone', () => {
        const der = Buffer.from([0x30, 0x82, 0xff, 0xfe, 0x00]).toString('base64')
        const doc = { kind: 'Secret', metadata: { name: 's' }, data: { 'key.der': der, user: Buffer.from('bob').toString('base64'), password: Buffer.from('changeme').toString('base64') } }
        assert.deepEqual(fillSecrets([doc]), ['s/password'])
        assert.deepEqual(doc.data, { 'key.der': der }); assert.equal(doc.stringData.user, 'bob')
    })
})

describe('Kubernetes does not answer', () => {
    test('the advisor says so — not "100/100, nothing found"', () => {
        assert.equal(analyze('==PODS==\n\n==RS==\n==END==').readable, false)
        assert.equal(analyze('==PODS==\n{"items":[]}\n==END==').readable, true)
        assert.deepEqual(scoreOf([{ scope: 'app', severity: 'high' }, { scope: 'system', severity: 'high' }, { scope: 'app', severity: 'low' }]), { score: 89, counts: { high: 1, medium: 0, low: 1 } })
    })
    test('"What changed" says so — not "no changes", and it is not remembered', async () => {
        let out = '==RS==\n==NS==\n==END=='
        const connect = async () => ({ execCommand: async () => ({ stdout: out }), dispose() { } })
        assert.match((await collectChanges({ id: 'cx', orgId: 'ox' }, { hours: 1, connect })).clusterError, /did not answer/)
        out = `==RS==\n==NS==\n${new Date().toISOString()}\tshop\n==END==`
        const ok = await collectChanges({ id: 'cx', orgId: 'ox' }, { hours: 1, connect })
        assert.equal(ok.clusterError, null); assert.equal(ok.items[0].title, 'Namespace shop created')
    })
})
