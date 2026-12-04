// On-premises CVE database for Trivy: the KubeEZ database server (proxy, company CA,
// classic TLS, node network, air-gapped file), the network test (run by a real shell
// against stub kubectl / trivy) and its recommendation, and the API.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { tempDataDir } from './helpers/server.js'

const DATA = tempDataDir()
process.env.KUBEEZ_DATA_DIR = DATA
process.env.APP_SECRET ||= 'test-secret-test-secret-test-secret-123'
fs.writeFileSync(path.join(DATA, 'clusters.json'), JSON.stringify([{ id: 'n1', clusterName: 'onprem', orgId: 'org-n', ownerId: 'n-admin', k8sVersion: '1.35.0', masterNodes: [{ ip: '192.0.2.80', username: 'root', password: 'x' }], workerNodes: [] }]))

const db = await import('../src/config/addons/trivyDb.js')
const sec = await import('../src/services/security.js')
const { HELM_ADDONS } = await import('../src/config/helmAddons.js')
const relay = await import('../src/services/trivyDbRelay.js')
const blob = Buffer.from('fake db.tar.gz bytes')
const digest = `sha256:${(await import('crypto')).createHash('sha256').update(blob).digest('hex')}`
after(() => { sec._test.useConnect(null); fs.rmSync(DATA, { recursive: true, force: true }) })
const bash = ['/bin/bash', '/usr/bin/bash'].find(p => fs.existsSync(p)) || (spawnSync('bash', ['-c', 'true']).status === 0 ? 'bash' : null)
const CA = '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUQ29tcGFueQ==\n-----END CERTIFICATE-----'

describe('settings', () => {
    test('validation: sources, registry, file URL, proxy, no-proxy, CA', () => {
        assert.equal(db.validateDb({}).dbSource, 'kubeez-mirror', 'the KubeEZ server is the default')
        assert.deepEqual(db.validateDb({ dbSource: 'ghcr', httpsProxy: 'http://p:3128' }), { imageSource: 'registry', dbSource: 'ghcr', dbRegistry: '', dbUrl: '', relayVia: 'pod', httpsProxy: '', noProxy: '', caBundle: '', classicTls: false, hostNetwork: false }, 'network settings only with the server')
        const s = db.validateDb({ dbSource: 'kubeez-ghcr', httpsProxy: 'http://user:pw@proxy.corp.lan:3128', noProxy: '.corp.lan, 10.0.0.0/8', caBundle: CA, classicTls: 'true', hostNetwork: true })
        assert.equal(s.noProxy, '.corp.lan,10.0.0.0/8'); assert.equal(s.caBundle, `${CA}\n`); assert.equal(s.classicTls, true); assert.equal(s.hostNetwork, true)
        for (const bad of [{ dbSource: 'x' }, { dbSource: 'kubeez-custom', dbRegistry: 'http://x/y' }, { dbSource: 'kubeez-file', dbUrl: 'ftp://x/db.tgz' }, { dbSource: 'kubeez-file', dbUrl: 'http://x/a$(id)' }, { dbSource: 'kubeez-mirror', httpsProxy: 'proxy:3128; rm' }, { dbSource: 'kubeez-mirror', noProxy: 'a;b' }, { dbSource: 'kubeez-mirror', caBundle: 'not a cert' }])
            assert.throws(() => db.validateDb(bad), (e) => e.status === 400, JSON.stringify(bad))
        assert.equal(db.validateDb({ dbSource: 'kubeez-file', dbUrl: 'http://files.corp.lan/trivy/db.tar.gz' }).dbUrl, 'http://files.corp.lan/trivy/db.tar.gz')
    })

    test('chart values: the server (ClientServer) or a registry for each scan; air-gapped skips the Java index', () => {
        const v = (s) => db.trivyValues(db.validateDb(s))
        assert.deepEqual(v({}), { dbRegistry: 'mirror.gcr.io', dbRepository: 'aquasec/trivy-db', javaDbRegistry: 'mirror.gcr.io', javaDbRepository: 'aquasec/trivy-java-db', mode: 'ClientServer', serverURL: 'http://kubeez-trivy-db.trivy-system:4954', clientServerSkipUpdate: true })
        assert.equal(v({ dbSource: 'kubeez-custom', dbRegistry: 'reg.corp:5000' }).javaDbRegistry, 'reg.corp:5000')
        assert.deepEqual(v({ dbSource: 'kubeez-file', dbUrl: 'http://f/db.tar.gz' }), { mode: 'ClientServer', serverURL: db.SERVER_URL, clientServerSkipUpdate: true, skipJavaDBUpdate: true })
        assert.deepEqual(v({ dbSource: 'mirror' }), {}); assert.equal(v({ dbSource: 'ghcr' }).mode, undefined)
    })

    test('the server: proxy, CA (kept with the default bundle), classic TLS, node network, file loading', () => {
        const [cm, dep, svc] = db.serverManifests(db.validateDb({ dbSource: 'kubeez-ghcr', httpsProxy: 'http://proxy:3128', caBundle: CA, classicTls: true, hostNetwork: true }), 'r/trivy:1')
        assert.equal(cm.kind, 'ConfigMap'); assert.equal(cm.data['ca.crt'], `${CA}\n`)
        const c = dep.spec.template.spec.containers[0], env = Object.fromEntries(c.env.map(e => [e.name, e.value]))
        assert.deepEqual(c.args, ['server', '--listen', '0.0.0.0:4954', '--cache-dir', '/cache', '--db-repository', 'ghcr.io/aquasecurity/trivy-db'])
        assert.equal(env.GODEBUG, 'tlsmlkem=0'); assert.equal(env.HTTPS_PROXY, 'http://proxy:3128'); assert.match(env.NO_PROXY, /\.svc,\.cluster\.local/)
        assert.equal(env.SSL_CERT_DIR, '/etc/kubeez-ca:/etc/ssl/certs', 'the company CA on top of the public ones')
        assert.equal(dep.spec.template.spec.hostNetwork, true); assert.equal(dep.spec.template.spec.dnsPolicy, 'ClusterFirstWithHostNet')
        assert.equal(c.readinessProbe.httpGet.path, '/healthz'); assert.equal(svc.spec.ports[0].port, 4954)
        const [fdep] = db.serverManifests(db.validateDb({ dbSource: 'kubeez-file', dbUrl: 'http://f/db.tar.gz' }), 'r/trivy:1')
        const fc = fdep.spec.template.spec.containers[0]
        assert.equal(fc.command[2], db.LOAD_LOOP); assert.equal(fc.env.find(e => e.name === 'DB_URL').value, 'http://f/db.tar.gz')
        assert.match(db.LOAD_LOOP, /wget -q -O \/tmp\/db\.tar\.gz "\$DB_URL".*timeout 43200 trivy server .*--skip-db-update/s, 'loaded, served 12 hours, loaded again')
        assert.match(db.LOAD_LOOP, /cp \/tmp\/n\/\* \/cache\/db\//, 'a failed load keeps the last good database')
        assert.equal(db.serverManifests(db.validateDb({}), 'x').some(m => m.kind === 'ConfigMap'), false, 'no CA, no ConfigMap')
    })

    test('the add-on: server applied after Helm, image from the chart, removed when not used; scripts are valid shell', { skip: !bash && 'no bash' }, () => {
        const t = HELM_ADDONS['trivy-operator']
        const s = t.validate({ dbSource: 'kubeez-file', dbUrl: 'http://f/db.tar.gz' })
        const p = t.post(s)
        assert.deepEqual(p.manifests.map(m => m.kind), ['Deployment', 'Service'])
        assert.match(p.script, /set image deploy\/kubeez-trivy-db server="\$IMG" >/)
        assert.equal(spawnSync(bash, ['-n'], { input: db.LOAD_LOOP }).status, 0, 'the load loop is valid shell')
        assert.match(p.script, /rollout status deploy\/kubeez-trivy-db --timeout=420s/)
        assert.match(t.post(t.validate({ dbSource: 'ghcr' })).script, /delete deploy\/kubeez-trivy-db svc\/kubeez-trivy-db cm\/kubeez-trivy-db-ca --ignore-not-found/)
        for (const sc of [p.script, t.post(t.validate({ dbSource: 'mirror' })).script, db.testScript(db.validateDb({ dbSource: 'kubeez-mirror', caBundle: CA }))]) {
            const r = spawnSync(bash, ['-n'], { input: `log() { :; }\n${sc}`, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr)
        }
        assert.equal(t.fields.find(f => f.key === 'caBundle').type, 'textarea')
    })
})

describe('the network test', () => {
    test('classify: the registry answering is success; TLS broken off, CA, proxy, DNS, timeout', () => {
        assert.equal(db.classify('FATAL ... MANIFEST_UNKNOWN: manifest unknown').ok, true); assert.equal(db.classify('GET https://mirror.gcr.io/v2/aquasec/trivy-db/manifests/0-kubeez-probe: NOT_FOUND: artifact not found').ok, true)
        assert.equal(db.classify('2026-12-04T06:40:31Z FATAL ... UNAUTHORIZED: authentication required').ok, true)
        assert.deepEqual([db.classify('Get "https://ghcr.io/v2/": remote error: tls: internal error').kind, db.classify('x509: certificate signed by unknown authority').kind, db.classify('proxyconnect tcp: dial tcp 10.0.0.1:3128: connect: connection refused').kind, db.classify('dial tcp: lookup ghcr.io: no such host').kind, db.classify('context deadline exceeded').kind], ['tls', 'ca', 'proxy', 'dns', 'timeout'])
        assert.equal(db.classify('2026-12-04T04:03:10Z i/o timeout').ok, false, 'digits in a time are not a 403')
    })

    test('recommendation: first source that works — plain, classic TLS (prod), node network; else CA / proxy / air-gapped', () => {
        const R = (rows) => rows.map(([net, target, mode, ok, kind = ok ? 'ok' : 'tls']) => ({ net, target, mode, ok, kind }))
        // prod: both registries break the newer handshake, the classic one works
        const prod = db.recommend(R([['pod', 'mirror', 'default', false], ['pod', 'mirror', 'classic', true], ['pod', 'ghcr', 'default', false], ['pod', 'ghcr', 'classic', true], ['node', 'mirror', 'default', false], ['node', 'mirror', 'classic', true]]), { severity: 'ALL' })
        assert.deepEqual(prod.settings, { severity: 'ALL', dbSource: 'kubeez-mirror', classicTls: true, hostNetwork: false, imageSource: 'node' }, 'the images too: Trivy downloads them the same broken way')
        assert.match(prod.text, /mirror\.gcr\.io, with the classic TLS handshake/); assert.match(prod.why, /post-quantum/)
        const node = db.recommend(R([['pod', 'mirror', 'default', false, 'timeout'], ['pod', 'mirror', 'classic', false, 'timeout'], ['node', 'mirror', 'default', true]]))
        assert.deepEqual([node.settings.hostNetwork, node.settings.classicTls], [true, false]); assert.match(node.why, /Pods cannot reach/)
        assert.equal(db.recommend(R([['pod', 'mirror', 'default', true], ['pod', 'ghcr', 'default', true]])).settings.dbSource, 'kubeez-mirror')
        assert.match(db.recommend(R([['pod', 'mirror', 'default', false, 'ca'], ['node', 'mirror', 'default', false, 'ca']])).text, /company CA/)
        assert.match(db.recommend(R([['pod', 'mirror', 'default', false, 'timeout'], ['node', 'ghcr', 'default', false, 'dns']])).text, /set the HTTPS proxy/)
        assert.equal(db.recommend(R([['pod', 'mirror', 'default', false, 'timeout'], ['pod', 'file', 'default', true]])).settings.dbSource, 'kubeez-file')
    })

    test('the script in a real shell: two pods, their results, cleanup', { skip: !bash && 'no bash' }, () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kz-nettest-'))
        const unix = (p) => p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`)
        const U = unix(dir)
        try {
            fs.writeFileSync(path.join(dir, 'sudo'), '#!/bin/bash\nwhile [ "${1#*=}" != "$1" ]; do export "$1"; shift; done\nexec "$@"\n')
            // kubectl: apply keeps the manifest; the pods are done at once; their logs = the probe run by the stub trivy
            fs.writeFileSync(path.join(dir, 'kubectl'), `#!/bin/bash
echo "K:$*" >> '${U}/log'
case "$*" in
  *"get cm trivy-operator-trivy-config"*'repository'*) echo -n 'mirror.gcr.io/aquasec/trivy' ;;
  *"get cm trivy-operator-trivy-config"*'tag'*) echo -n '0.75.0' ;;
  "apply -f -") cat > '${U}/applied' ;;
  *"get pod"*phase*) echo 'Succeeded Succeeded ' ;;
  *"logs kubeez-nettest-pod"*) printf 'KZNET|pod|mirror|default|FATAL Get "https://mirror.gcr.io/v2/": remote error: tls: internal error\\nKZNET|pod|mirror|classic|FATAL MANIFEST_UNKNOWN: manifest unknown\\nKZNET|pod|ghcr|default|FATAL remote error: tls: internal error\\nKZNET|pod|ghcr|classic|FATAL MANIFEST_UNKNOWN\\nKZNET-END\\n' ;;
  *"logs kubeez-nettest-node"*) printf 'KZNET|node|mirror|default|FATAL remote error: tls: internal error\\nKZNET|node|mirror|classic|FATAL MANIFEST_UNKNOWN\\nKZNET-END\\n' ;;
esac
`)
            for (const f of ['sudo', 'kubectl']) fs.chmodSync(path.join(dir, f), 0o755)
            const s = db.validateDb({ dbSource: 'kubeez-mirror', httpsProxy: 'http://proxy:3128', caBundle: CA })
            const r = spawnSync(bash, ['-c', `export PATH="${U}:$PATH"; ${db.testScript(s)}`], { encoding: 'utf8' })
            assert.equal(r.status, 0, r.stderr)
            const p = db.parseTest(r.stdout)
            assert.equal(p.results.length, 6); assert.equal(p.results.filter(x => x.ok).length, 3)
            const applied = fs.readFileSync(path.join(dir, 'applied'), 'utf8')
            assert.match(applied, /"hostNetwork":true/); assert.match(applied, /"name":"HTTPS_PROXY","value":"http:\/\/proxy:3128"/); assert.match(applied, /"kind":"ConfigMap","metadata":\{"name":"kubeez-nettest-ca"/)
            assert.match(applied, /mirror\.gcr\.io\/aquasec\/trivy:0\.75\.0/, 'the chart\'s Trivy image (already on the nodes)')
            assert.match(applied, /--db-repository \\"\$REPO:0-kubeez-probe\\"/, 'a tag that does not exist: nothing is downloaded')
            const log = fs.readFileSync(path.join(dir, 'log'), 'utf8')
            assert.match(log, /K:-n trivy-system delete pod kubeez-nettest-pod kubeez-nettest-node --ignore-not-found --wait=false/, 'cleaned up')
            assert.deepEqual(db.recommend(p.results).settings, { dbSource: 'kubeez-mirror', classicTls: true, hostNetwork: false, imageSource: 'node' })
            // the probe itself (what runs in the pod) is valid shell
            const probe = JSON.parse(applied.split('\n---\n').find(d => /"kind":"Pod"/.test(d))).spec.containers[0].command[2]
            assert.equal(spawnSync(bash, ['-n'], { input: probe }).status, 0)
        } finally { fs.rmSync(dir, { recursive: true, force: true }) }
    })
})

describe('delivered by KubeEZ (prod: TLS 1.3 broken off to every registry)', () => {
    const fake = (opts = {}) => async (url, init = {}) => {
        if (url.startsWith('https://ghcr.io/token')) return opts.ghcrDown ? { ok: false, status: 503 } : { ok: true, json: async () => ({ token: 'T' }) }
        if (url.endsWith('/manifests/2')) {
            if (url.includes('ghcr.io') && opts.ghcrDown) return { ok: false, status: 503 }
            assert.match(init.headers.Accept, /oci\.image\.manifest/)
            return { ok: true, json: async () => ({ layers: [{ mediaType: 'application/vnd.aquasec.trivy.db.layer.v1.tar+gzip', digest: opts.badDigest ? `sha256:${'0'.repeat(64)}` : digest, size: blob.length }] }) }
        }
        if (url.includes('/blobs/sha256:')) return { ok: true, body: new Blob([blob]).stream() }
        return { ok: false, status: 404 }
    }
    before(() => { process.env.KUBEEZ_PUBLIC_URL = 'https://kubeez.example.com/'; relay._test.reset() })
    after(() => { relay._test.useFetch(null); relay._test.reset(); delete process.env.KUBEEZ_PUBLIC_URL })

    test('a signed URL per cluster; the key is checked', () => {
        const u = relay.relayUrl('n1')
        assert.match(u, /^https:\/\/kubeez\.example\.com\/api\/trivy-db\/n1\.[a-f0-9]{32}\/db\.tar\.gz$/)
        const key = u.split('/')[5]
        assert.equal(relay.checkKey(key), 'n1'); assert.equal(relay.checkKey(key.replace(/.$/, c => c === 'a' ? 'b' : 'a')), null); assert.equal(relay.checkKey('n2.' + key.split('.')[1]), null)
        assert.equal(relay.relayUrl('bad id/..'), null)
        // the setting takes the URL from the cluster; without a public address it says so
        assert.equal(db.validateDb({ dbSource: 'kubeez-relay' }, { trivyDbUrl: u }).dbUrl, u)
        assert.throws(() => db.validateDb({ dbSource: 'kubeez-relay' }, {}), /KUBEEZ_PUBLIC_URL/)
        assert.deepEqual(db.trivyValues(db.validateDb({ dbSource: 'kubeez-relay' }, { trivyDbUrl: u })), { mode: 'ClientServer', serverURL: db.SERVER_URL, clientServerSkipUpdate: true, skipJavaDBUpdate: true })
    })

    test('KubeEZ downloads the OCI artifact, checks the digest, falls back to mirror.gcr.io, keeps it 6 hours', async () => {
        relay._test.reset(); relay._test.useFetch(fake({ badDigest: true }))
        await assert.rejects(relay.ensureFresh(), /digest does not match/)
        relay._test.reset(); relay._test.useFetch(fake({ ghcrDown: true }))
        const s = await relay.ensureFresh()
        assert.equal(s.source, 'mirror.gcr.io/aquasec/trivy-db:2'); assert.equal(s.digest, digest); assert.equal(s.size, blob.length)
        assert.deepEqual(fs.readFileSync(relay.dbFile()), blob)
        relay._test.useFetch(async () => { throw new Error('must not download again') })
        assert.equal((await relay.ensureFresh()).digest, digest, 'fresh: served from the copy')
    })

    test('the route: the file for a known cluster with the right key; HEAD answers at once; 404 otherwise', async () => {
        relay._test.reset(); relay._test.useFetch(fake())
        const express = (await import('express')).default
        const { default: router } = await import('../src/routes/trivyDb.js')
        const app = express(); app.use('/api/trivy-db', router)
        const srv = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)) })
        try {
            const b = `http://127.0.0.1:${srv.address().port}/api/trivy-db/`
            const key = relay.relayUrl('n1').split('/')[5]
            assert.equal((await fetch(`${b}${key}/db.tar.gz`, { method: 'HEAD' })).status, 200)
            const r = await fetch(`${b}${key}/db.tar.gz`)
            assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'application/gzip')
            assert.deepEqual(Buffer.from(await r.arrayBuffer()), blob)
            assert.equal((await fetch(`${b}${key.replace('n1.', 'zz.')}/db.tar.gz`)).status, 404)
            assert.equal((await fetch(`${b}nope/db.tar.gz`)).status, 404)
        } finally { srv.close() }
    })

    test('fetched by the node (prod: TLS 1.3 broken off from pods and nodes, only the node\'s curl gets through)', { skip: !bash && 'no bash' }, () => {
        const url = 'https://k.example.com/api/trivy-db/n1.abc/db.tar.gz'
        const s = db.validateDb({ dbSource: 'kubeez-relay', relayVia: 'node' }, { trivyDbUrl: url })
        const sc = db.postScript(s)
        assert.match(sc, /17 \*\/6 \* \* \* root curl -fsS --retry 3 --max-time 900 -o \/var\/lib\/kubeez\/trivy-db\/db\.tar\.gz\.tmp 'https:\/\/k\.example\.com\/api\/trivy-db\/n1\.abc\/db\.tar\.gz' && mv -f/)
        assert.match(sc, /if \{ curl .*; \} 2>\/tmp\/kubeez-trivy-db\.err; then/)
        assert.match(sc, /patch deploy kubeez-trivy-db --type merge -p .*nodeName/)
        assert.equal(spawnSync(bash, ['-n'], { input: `log() { :; }\n${sc}` }).status, 0)
        const dep = db.serverManifests(s).find(m => m.kind === 'Deployment')
        assert.deepEqual(dep.spec.template.spec.volumes.find(v => v.name === 'node-db').hostPath, { path: '/var/lib/kubeez/trivy-db', type: 'DirectoryOrCreate' })
        assert.equal(dep.spec.template.spec.containers[0].env.find(e => e.name === 'DB_URL').value, 'file:///node-db/db.tar.gz')
        assert.match(db.LOAD_LOOP, /file:\/\/\*\) cp "\$\{DB_URL#file:\/\/\}" \/tmp\/db\.tar\.gz/)
        assert.match(db.postScript(db.validateDb({})), /rm -f \/etc\/cron\.d\/kubeez-trivy-db/, 'no cron when not used')
        // the test tries the node's curl; OpenSSL's alert 80 is "TLS broken off"
        assert.match(db.testScript({ ...db.validateDb({}), relayUrl: url }), /if \[ -f \/etc\/kubernetes\/admin\.conf \]; then if O=\$\(curl -sS -o \/dev\/null -I --max-time 40 'https:\/\/k\.example\.com/)
        assert.equal(db.classify('error:0A000438:SSL routines:ssl3_read_bytes:tlsv1 alert internal error:ssl/record/rec_layer_s3.c:918:SSL alert number 80').kind, 'tls')
        const R = (rows) => rows.map(([net, target, ok]) => ({ net, target, mode: 'default', ok, kind: ok ? 'ok' : 'tls' }))
        const rec = db.recommend(R([['pod', 'mirror', false], ['node', 'ghcr', false], ['pod', 'kubeez', false], ['node', 'kubeez', false], ['host', 'kubeez', true]]))
        assert.deepEqual([rec.settings.dbSource, rec.settings.relayVia], ['kubeez-relay', 'node']); assert.match(rec.why, /only the node's curl with TLS 1\.2/)
    })

    test('the network test tries KubeEZ too, and recommends it when no registry works', () => {
        const sc = db.testScript(db.validateDb({ dbSource: 'kubeez-mirror' }) && { ...db.validateDb({ dbSource: 'kubeez-mirror' }), relayUrl: 'https://k/api/trivy-db/n1.x/db.tar.gz' })
        assert.match(Buffer.from(/echo '([A-Za-z0-9+/=]+)'/.exec(sc)[1], 'base64').toString(), /KZNET\|\$NET\|kubeez\|default\|OK.*"name":"RELAY_URL"/s)
        const R = (rows) => rows.map(([net, target, mode, ok]) => ({ net, target, mode, ok, kind: ok ? 'ok' : 'tls' }))
        const rec = db.recommend(R([['pod', 'mirror', 'default', false], ['pod', 'mirror', 'classic', false], ['node', 'mirror', 'default', false], ['node', 'mirror', 'classic', false], ['pod', 'ghcr', 'default', false], ['pod', 'kubeez', 'default', true], ['node', 'kubeez', 'default', true]]))
        assert.deepEqual([rec.settings.dbSource, rec.settings.hostNetwork, rec.settings.classicTls], ['kubeez-relay', false, false])
        assert.match(rec.text, /delivered by KubeEZ/); assert.match(rec.why, /TLS 1\.3 is broken off/)
        assert.equal(db.recommend(R([['pod', 'mirror', 'default', false], ['pod', 'kubeez', 'default', false], ['node', 'kubeez', 'default', true]])).settings.hostNetwork, true)
    })
})

describe('API and the Security page', () => {
    let base, server
    const U = {
        admin: { id: 'n-admin', username: 'nadmin', orgId: 'org-n', role: 'admin' },
        viewer: { id: 'n-view', username: 'nview', orgId: 'org-n', role: 'viewer' },
        stranger: { id: 'x', username: 'x', orgId: 'org-x', role: 'admin' }
    }
    const call = async (who, m, p, body) => { const r = await fetch(base + p, { method: m, headers: { 'x-test-user': who, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json().catch(() => null) } }
    before(async () => {
        const express = (await import('express')).default
        const { default: router } = await import('../src/routes/clusterReports.js')
        const app = express(); app.use(express.json())
        app.use((req, res, next) => { req.user = U[req.get('x-test-user')]; next() })
        app.use('/api/clusters', router)
        server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)) })
        base = `http://127.0.0.1:${server.address().port}`
    })
    after(() => server?.close())

    test('test the network: operators+ start it (a job), one at a time, bad input 400; the result recommends the settings', async () => {
        let release
        const gate = new Promise(r => { release = r })
        sec._test.useConnect(async () => ({ execCommand: async (cmd) => { await gate; assert.match(cmd, /kubeez-nettest/); return { code: 0, stdout: 'KZNET|pod|mirror|default|remote error: tls: internal error\nKZNET|pod|mirror|classic|MANIFEST_UNKNOWN\nKZNET|pod|ghcr|default|remote error: tls: internal error\nKZNET|pod|ghcr|classic|MANIFEST_UNKNOWN\n' } }, dispose() { } }))
        assert.equal((await call('viewer', 'POST', '/api/clusters/n1/security/network-test', {})).status, 403)
        assert.equal((await call('stranger', 'POST', '/api/clusters/n1/security/network-test', {})).status, 404)
        assert.equal((await call('admin', 'POST', '/api/clusters/n1/security/network-test', { httpsProxy: 'proxy; reboot' })).status, 400)
        assert.equal((await call('admin', 'POST', '/api/clusters/n1/security/network-test', { caBundle: 'junk' })).status, 400)
        const r = await call('admin', 'POST', '/api/clusters/n1/security/network-test', { httpsProxy: 'http://proxy.corp:3128' })
        assert.equal(r.status, 202, JSON.stringify(r.data))
        assert.equal((await call('admin', 'POST', '/api/clusters/n1/security/network-test', {})).status, 409, 'one at a time')
        release()
        let t
        for (let i = 0; i < 50; i++) { t = (await call('viewer', 'GET', `/api/clusters/n1/security/network-test/${r.data.id}`)).data; if (t.status !== 'running') break; await new Promise(x => setTimeout(x, 20)) }
        assert.equal(t.status, 'done', t.error); assert.equal(t.results.length, 4)
        assert.match(t.recommendation.text, /classic TLS handshake/)
        assert.equal(t.recommendation.settings, null, 'a viewer does not get the settings (they carry the proxy / CA)')
        const a = (await call('admin', 'GET', `/api/clusters/n1/security/network-test/${r.data.id}`)).data
        assert.deepEqual([a.recommendation.settings.dbSource, a.recommendation.settings.classicTls, a.recommendation.settings.httpsProxy], ['kubeez-mirror', true, 'http://proxy.corp:3128'])
        assert.equal((await call('admin', 'GET', '/api/clusters/n1/security/network-test/nope')).status, 404)
        // the pods could not run (image not on the nodes): said so, not "no results"
        sec._test.useConnect(async () => ({ execCommand: async () => ({ code: 0, stdout: 'KZNET-STATE|pod|Pending ErrImagePull failed to pull image\nKZNET-STATE|node|Pending ErrImagePull x\n' }), dispose() { } }))
        const f = await call('admin', 'POST', '/api/clusters/n1/security/network-test', {})
        for (let i = 0; i < 50; i++) { t = (await call('admin', 'GET', `/api/clusters/n1/security/network-test/${f.data.id}`)).data; if (t.status !== 'running') break; await new Promise(x => setTimeout(x, 20)) }
        assert.equal(t.status, 'failed'); assert.match(t.error, /pod network test pod: Pending ErrImagePull/)
    })

    test('the database server not ready: the Security page says why', () => {
        const t = (...f) => f.join('\t')
        const out = `==KZSEC:VULN==\n\n==KZSEC:AUDIT==\n${t('C', 'shop', 'ReplicaSet', 'web-7d9fc8b6c', '0', '1', '0', '0', 'r')}\n==KZSEC:OPERATOR==\n${t('trivy-system', 'trivy-operator', '1', '1', 'x:0.35.0')}\n${t('trivy-system', 'kubeez-trivy-db', '', '1', 'x')}\n==KZSEC:DBSRV==\n2026-12-04T06:05:24Z\tFATAL\tinit error: DB error: failed to download vulnerability DB: Get "https://mirror.gcr.io/v2/": remote error: tls: internal error\n==KZSEC:END==`
        const p = sec.parseSecurity(out)
        assert.deepEqual(p.tools.dbServer, { ready: 0, wanted: 1 })
        assert.equal(p.tools.vulnerabilities.state, 'failing')
        assert.match(p.tools.vulnerabilities.message, /^The KubeEZ database server is not ready: init error: DB error: failed to download vulnerability DB: .*tls: internal error\. No image could be scanned yet\. Security → Test the network/)
        const ok = sec.parseSecurity(out.replace(t('trivy-system', 'kubeez-trivy-db', '', '1', 'x'), t('trivy-system', 'kubeez-trivy-db', '1', '1', 'x')))
        assert.notEqual(ok.tools.vulnerabilities.state, 'failing')
    })
})
