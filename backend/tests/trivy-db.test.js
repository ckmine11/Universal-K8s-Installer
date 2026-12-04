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
after(() => { sec._test.useConnect(null); fs.rmSync(DATA, { recursive: true, force: true }) })
const bash = ['/bin/bash', '/usr/bin/bash'].find(p => fs.existsSync(p)) || (spawnSync('bash', ['-c', 'true']).status === 0 ? 'bash' : null)
const CA = '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUQ29tcGFueQ==\n-----END CERTIFICATE-----'

describe('settings', () => {
    test('validation: sources, registry, file URL, proxy, no-proxy, CA', () => {
        assert.equal(db.validateDb({}).dbSource, 'kubeez-mirror', 'the KubeEZ server is the default')
        assert.deepEqual(db.validateDb({ dbSource: 'ghcr', httpsProxy: 'http://p:3128' }), { dbSource: 'ghcr', dbRegistry: '', dbUrl: '', httpsProxy: '', noProxy: '', caBundle: '', classicTls: false, hostNetwork: false }, 'network settings only with the server')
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
        assert.ok(fdep.spec.template.spec.containers[0].args.includes('--skip-db-update'))
        assert.match(fdep.spec.template.spec.initContainers[0].command[2], /wget -q -O \/tmp\/db\.tar\.gz "\$DB_URL".*not a Trivy database/)
        assert.equal(db.serverManifests(db.validateDb({}), 'x').some(m => m.kind === 'ConfigMap'), false, 'no CA, no ConfigMap')
    })

    test('the add-on: server applied after Helm, image from the chart, removed when not used; scripts are valid shell', { skip: !bash && 'no bash' }, () => {
        const t = HELM_ADDONS['trivy-operator']
        const s = t.validate({ dbSource: 'kubeez-file', dbUrl: 'http://f/db.tar.gz' })
        const p = t.post(s)
        assert.deepEqual(p.manifests.map(m => m.kind), ['Deployment', 'Service'])
        assert.match(p.script, /set image deploy\/kubeez-trivy-db server="\$IMG" load="\$IMG"/)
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
        assert.deepEqual(prod.settings, { severity: 'ALL', dbSource: 'kubeez-mirror', classicTls: true, hostNetwork: false })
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
            assert.deepEqual(db.recommend(p.results).settings, { dbSource: 'kubeez-mirror', classicTls: true, hostNetwork: false })
            // the probe itself (what runs in the pod) is valid shell
            const probe = JSON.parse(applied.split('\n---\n').find(d => /"kind":"Pod"/.test(d))).spec.containers[0].command[2]
            assert.equal(spawnSync(bash, ['-n'], { input: probe }).status, 0)
        } finally { fs.rmSync(dir, { recursive: true, force: true }) }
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
