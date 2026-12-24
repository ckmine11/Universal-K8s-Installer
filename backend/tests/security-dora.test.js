// Security (Trivy reports) and DORA delivery metrics: parsing what kubectl
// prints (fixtures are real kubectl 1.36 output of the scripts' jsonpaths),
// per-workload / per-CVE summaries, the four keys, and the API gates.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempDataDir } from './helpers/server.js'

const DATA = tempDataDir()
process.env.KUBEEZ_DATA_DIR = DATA
process.env.APP_SECRET ||= 'test-secret'
const prevMode = process.env.KUBEEZ_MODE
process.env.KUBEEZ_MODE = 'selfhosted'
fs.writeFileSync(path.join(DATA, 'clusters.json'), JSON.stringify([
    { id: 's1', clusterName: 'prod', orgId: 'org-s', ownerId: 's-admin', k8sVersion: '1.35.0', masterNodes: [{ ip: '192.0.2.60', username: 'root', password: 'x' }], workerNodes: [] }
]))

const sec = await import('../src/services/security.js')
const dora = await import('../src/services/dora.js')
const badges = await import('../src/services/clusterBadges.js')
after(() => { sec._test.useConnect(null); dora._test.useConnect(null); process.env.KUBEEZ_MODE = prevMode; fs.rmSync(DATA, { recursive: true, force: true }) })

const t = (...f) => f.join('\t')
// what kubectl printed for the VULN / AUDIT jsonpaths (plus more reports in the same format)
const VULN = [
    t('R', 'shop', 'replicaset-web-7d9fc8b6c-web', 'ReplicaSet', 'web-7d9fc8b6c', 'web', 'index.docker.io', 'library/nginx', '1.25', '1', '1', '4', '9', '2026-10-29T10:00:00Z'),
    t('V', 'CRITICAL', 'CVE-2026-1', 'zlib', '1.2', '', '9.8', 'zlib overflow'),
    t('V', 'HIGH', 'CVE-2026-2', 'libssl3', '3.0.1', '3.0.9', '7.5', 'openssl: bad thing'),
    // an older ReplicaSet of the same Deployment: replaced by the newer report
    t('R', 'shop', 'replicaset-web-55b7c9d8f-web', 'ReplicaSet', 'web-55b7c9d8f', 'web', 'index.docker.io', 'library/nginx', '1.21', '9', '9', '9', '9', '2026-10-01T10:00:00Z'),
    t('V', 'CRITICAL', 'CVE-OLD-1', 'zlib', '1.1', '', '9.0', 'old'),
    t('R', 'shop', 'replicaset-api-6c8d7f9b4-api', 'ReplicaSet', 'api-6c8d7f9b4', 'api', 'ghcr.io', 'acme/api', 'v2', '0', '2', '1', '0', '2026-10-29T11:00:00Z'),
    t('V', 'HIGH', 'CVE-2026-2', 'libssl3', '3.0.1', '3.0.9', '7.5', 'openssl: bad thing'),
    t('V', 'HIGH', 'CVE-2026-9', 'busybox', '1.36', '1.36.1', '', 'busybox: with\ta tab'),
    t('R', 'db', 'statefulset-pg-pg', 'StatefulSet', 'pg', 'pg', 'index.docker.io', 'library/postgres', '16', '0', '0', '2', '5', '2026-10-29T09:00:00Z'),
    t('R', 'team-b', 'replicaset-x-7d9fc8b6c-x', 'ReplicaSet', 'x-7d9fc8b6c', 'x', '', 'x', 'latest', '3', '0', '0', '0', '2026-10-29T09:00:00Z'),
    t('V', 'CRITICAL', 'CVE-2026-5', 'glibc', '2.36', '2.36-9', '9.1', 'glibc')
].join('\n')
const AUDIT = [
    t('C', 'shop', 'ReplicaSet', 'web-7d9fc8b6c', '0', '2', '3', '5'),
    t('K', 'HIGH', 'KSV017', 'false', 'Privileged container'),
    t('K', 'HIGH', 'KSV014', 'true', 'Root file system is not read-only'),
    t('C', 'db', 'StatefulSet', 'pg', '0', '0', '1', '0')
].join('\n')
const SEC_OUT = `==KZSEC:VULN==\n${VULN}\n==KZSEC:AUDIT==\n${AUDIT}\n==KZSEC:END==`

describe('Trivy reports', () => {
    const parsed = sec.parseSecurity(SEC_OUT)

    test('reports per container; ReplicaSets shown as their Deployment; images readable', () => {
        assert.deepEqual(parsed.tools, { vulnerabilities: { state: 'ok' }, configAudit: { state: 'ok' }, rbac: { state: 'missing' }, secrets: { state: 'missing' } })
        const web = parsed.reports.find(r => r.name === 'web' && r.image === 'nginx:1.25')
        assert.equal(web.kind, 'Deployment'); assert.equal(web.container, 'web')
        assert.deepEqual(web.counts, { critical: 1, high: 1, medium: 4, low: 9 })
        assert.deepEqual(web.vulns[1], { severity: 'HIGH', id: 'CVE-2026-2', pkg: 'libssl3', installed: '3.0.1', fixed: '3.0.9', score: 7.5, title: 'openssl: bad thing' })
        assert.equal(parsed.reports.find(r => r.name === 'api').image, 'ghcr.io/acme/api:v2')
        assert.equal(parsed.reports.find(r => r.name === 'pg').kind, 'StatefulSet')
        assert.equal(parsed.reports.find(r => r.name === 'api').vulns[1].title, 'busybox: with a tab')
        assert.deepEqual(sec.workloadOf('Job', 'backup-29001234'), { kind: 'CronJob', name: 'backup' })
        assert.deepEqual(sec.workloadOf('Pod', 'standalone'), { kind: 'Pod', name: 'standalone' })
        assert.equal(sec.imageName('docker.io', 'bitnami/redis', '7'), 'bitnami/redis:7')
    })

    test('misconfigurations: only failed critical / high checks', () => {
        const a = parsed.audits.find(x => x.name === 'web')
        assert.equal(a.kind, 'Deployment')
        assert.deepEqual(a.checks, [{ severity: 'HIGH', id: 'KSV017', title: 'Privileged container' }])
    })

    test('summary: newest report per workload, totals, CVEs across workloads, fixable', () => {
        const s = sec.summarizeSecurity(parsed)
        const web = s.workloads.find(w => w.name === 'web')
        assert.deepEqual(web.counts, { critical: 1, high: 1, medium: 4, low: 9 }, 'the old ReplicaSet\'s report is not added')
        assert.equal(web.vulns.some(v => v.id === 'CVE-OLD-1'), false)
        assert.equal(web.misconfig.checks[0].id, 'KSV017')
        assert.equal(s.workloads[0].name, 'x', 'most critical first')
        assert.deepEqual(s.totals, { critical: 4, high: 3, medium: 7, low: 14, images: 4, workloads: 4, cves: 4, fixableCves: 3 })
        const shared = s.cves.find(c => c.id === 'CVE-2026-2')
        assert.equal(shared.workloads, 2); assert.deepEqual(shared.fixed, ['3.0.9']); assert.deepEqual(shared.images.sort(), ['ghcr.io/acme/api:v2', 'nginx:1.25'])
        assert.equal(s.cves[0].severity, 'CRITICAL')
        assert.equal(s.misconfig.workloads, 1); assert.equal(s.misconfig.high, 2)
        assert.equal(s.newestReport, '2026-10-29T11:00:00.000Z')
    })

    test('a namespace-limited member sees only their namespaces', () => {
        const s = sec.summarizeSecurity(parsed, { match: (ns) => ns === 'shop' })
        assert.deepEqual(s.workloads.map(w => w.name).sort(), ['api', 'web'])
        assert.equal(s.cves.some(c => c.id === 'CVE-2026-5'), false)
        assert.equal(s.totals.critical, 1)
    })

    test('Trivy not installed, or not readable', () => {
        const none = sec.parseSecurity('==KZSEC:VULN_ERR==\nerror: the server doesn\'t have a resource type "vulnerabilityreports"\n==KZSEC:AUDIT_ERR==\nerror: the server doesn\'t have a resource type "x"\n==KZSEC:END==')
        assert.deepEqual(none.tools, { vulnerabilities: { state: 'missing' }, configAudit: { state: 'missing' }, rbac: { state: 'missing' }, secrets: { state: 'missing' } })
        const denied = sec.parseSecurity('==KZSEC:VULN_ERR==\nError from server (Forbidden): vulnerabilityreports.aquasecurity.github.io is forbidden\n==KZSEC:AUDIT==\n\n==KZSEC:END==')
        assert.equal(denied.tools.vulnerabilities.state, 'forbidden'); assert.equal(denied.tools.configAudit.state, 'ok')
    })

    test('scan pods that cannot start: no results is not "safe"; old results are marked stale', () => {
        const now = Date.parse('2026-11-28T16:30:00Z')
        const pending = '==KZSEC:PENDING==\ntrivy-system\tscan-vulnerabilityreport-56bf657cf6-5tps2\t2026-11-28T13:26:00Z\t0/2 nodes are available: 2 Insufficient cpu.\n'
        const none = sec.parseSecurity(`==KZSEC:VULN==\n\n==KZSEC:AUDIT==\n\n${pending}==KZSEC:END==`, now)
        assert.equal(none.tools.vulnerabilities.state, 'stuck')
        assert.match(none.tools.vulnerabilities.message, /1 Trivy scan pod could not start for 184 min \(0\/2 nodes are available: 2 Insufficient cpu\.\) — so there are no vulnerability results yet: 0 here does not mean safe/)
        assert.equal(badges.securityBadge(none), null, 'no "No critical vulnerabilities" badge')
        const old = sec.parseSecurity(SEC_OUT.replace('==KZSEC:END==', `${pending}==KZSEC:END==`), now)
        assert.equal(old.tools.vulnerabilities.state, 'stale'); assert.ok(old.reports.length)
        const fresh = sec.parseSecurity(`==KZSEC:VULN==\n\n${pending.replace('13:26', '16:29')}==KZSEC:END==`, now)
        assert.equal(fresh.tools.vulnerabilities.state, 'ok', 'a scan pod pending for a minute is normal')
        // trivy-operator replaces a scan job after 5 minutes: with no result, 3 minutes pending is enough
        assert.equal(sec.parseSecurity(`==KZSEC:VULN==\n\n${pending.replace('13:26', '16:27')}==KZSEC:END==`, now).tools.vulnerabilities.state, 'stuck')
        const olderOk = sec.parseSecurity(SEC_OUT.replace('==KZSEC:END==', `${pending.replace('13:26', '16:25')}==KZSEC:END==`), now)
        assert.equal(olderOk.tools.vulnerabilities.state, 'ok', 'with results, 5 minutes pending is normal')
        // configuration checks in, not one image scanned, nothing pending right now (prod): not "0 = safe"
        const empty = sec.parseSecurity(SEC_OUT.replace(/==KZSEC:VULN==\n[\s\S]*?==KZSEC:AUDIT==/, '==KZSEC:VULN==\n\n==KZSEC:AUDIT=='), now)
        assert.equal(empty.tools.vulnerabilities.state, 'empty'); assert.match(empty.tools.vulnerabilities.message, /no image has been scanned — so 0 here does not mean safe/)
        assert.equal(badges.securityBadge(empty), null)
    })

    test('the operator gone or not ready: its old reports are not shown as current (prod)', () => {
        const op = (lines) => `==KZSEC:OPERATOR==\n${lines}\n==KZSEC:END==`
        // prod: Deployment deleted, the reports (only configuration checks) stayed
        const onlyAudits = SEC_OUT.replace(/==KZSEC:VULN==\n[\s\S]*?==KZSEC:AUDIT==/, '==KZSEC:VULN==\n\n==KZSEC:AUDIT==')
        const gone = sec.parseSecurity(onlyAudits.replace('==KZSEC:END==', op('')))
        assert.equal(gone.tools.vulnerabilities.state, 'stopped')
        assert.match(gone.tools.vulnerabilities.message, /^The Trivy Operator is not running \(it is not installed any more\)\. .*no image was scanned, so 0 vulnerabilities does not mean safe\. Repair or reinstall/)
        assert.deepEqual(gone.tools.operator, { running: false, found: false })
        assert.equal(badges.securityBadge(gone), null, 'no "all clear"')
        // scaled to 0, with vulnerability reports: they are still listed, marked as old
        const down = sec.parseSecurity(SEC_OUT.replace('==KZSEC:END==', op(t('trivy-system', 'trivy-operator', '', '1'))))
        assert.equal(down.tools.vulnerabilities.state, 'stopped'); assert.ok(down.reports.length)
        assert.match(down.tools.vulnerabilities.message, /its Deployment trivy-system\/trivy-operator has 0 of 1 pods ready/)
        assert.doesNotMatch(down.tools.vulnerabilities.message, /does not mean safe/)
        // running (any namespace, a release-prefixed name), or no reports at all
        assert.equal(sec.parseSecurity(SEC_OUT.replace('==KZSEC:END==', op(t('security', 'kz-trivy-operator', '1', '1')))).tools.vulnerabilities.state, 'ok')
        assert.equal(sec.parseSecurity(`==KZSEC:VULN==\n\n==KZSEC:AUDIT==\n\n${op('')}`).tools.vulnerabilities.state, 'missing', 'CRDs left, nothing else: install it')
        assert.equal(sec.parseSecurity(SEC_OUT).tools.vulnerabilities.state, 'ok', 'Deployments not readable: no section, not "stopped"')
        assert.match(sec.SECURITY_SCRIPT, /get deploy -A .*grep -E 'trivy-operator|kubeez-trivy-db'/)
    })

    test('how an image gets its fix; RBAC: Kubernetes\' own roles apart, names that are not in the labels (prod)', async () => {
        assert.deepEqual(sec.fixVia('registry.k8s.io/kube-scheduler:v1.34.13', ['kube-system/Pod/kube-scheduler-m1']), { kind: 'kubernetes' })
        assert.deepEqual(sec.fixVia('registry.k8s.io/coredns/coredns:v1.11.3', ['kube-system/Deployment/coredns']), { kind: 'kubernetes' })
        assert.deepEqual(sec.fixVia('quay.io/argoproj/argocd:v2.12.0', ['argocd/StatefulSet/a', 'argocd/Deployment/b'], { argocd: 'ArgoCD' }), { kind: 'addon', addon: 'ArgoCD' })
        assert.deepEqual(sec.fixVia('nginx:1.25', ['argocd/Deployment/a', 'shop/Deployment/web'], { argocd: 'ArgoCD' }), { kind: 'image' }, 'also runs in an app namespace')
        assert.deepEqual(sec.fixVia('registry.k8s.io/ingress-nginx/controller:v1.11', ['ingress-nginx/Deployment/c'], { 'ingress-nginx': 'Nginx Ingress' }), { kind: 'addon', addon: 'Nginx Ingress' })
        const rbac = ['==KZSEC:CRBAC==',
            t('B', '', 'ClusterRole', 'admin', '2', '2', '2', '0', 'clusterrole-admin'), t('K', 'CRITICAL', 'KSV041', 'false', 'Manage secrets'),
            t('B', '', 'ClusterRole', '', '2', '0', '0', '0', 'clusterrole-6f69bb5b79'), t('K', 'CRITICAL', 'KSV041', 'false', 'Manage secrets'),
            t('B', '', 'ClusterRole', 'ci-deployer', '1', '0', '0', '0', 'clusterrole-ci-deployer'), t('K', 'CRITICAL', 'KSV044', 'false', 'Wildcard'), t('F', 'Name the verbs.'),
            '==KZSEC:RBAC==', t('B', 'shop', 'Role', 'app', '0', '1', '0', '0', 'role-app'), t('K', 'HIGH', 'KSV053', 'false', 'Exec into pods'), '==KZSEC:END=='].join('\n')
        const s = sec.summarizeSecurity(sec.parseSecurity(rbac))
        assert.deepEqual(s.rbac.map(r => [r.name, !!r.builtin]), [['ci-deployer', false], ['app', false], ['admin', true], ['clusterrole-6f69bb5b79', true]], 'yours first')
        assert.equal(s.rbac.find(r => r.name === 'clusterrole-6f69bb5b79').nameFromReport, true)
        assert.deepEqual([s.rbacTotals.roles, s.rbacTotals.builtin, s.rbacTotals.critical], [2, 2, 1], 'built-in roles are not counted as yours')
        const { securityCsv, fixAdvice } = await import('../src/services/securityReport.js')
        assert.match(securityCsv(s, 'rbac'), /"cluster-wide","ClusterRole","clusterrole-6f69bb5b79 \(a system: role; name not in the report\)","yes"/)
        assert.match(fixAdvice({ fixVia: { kind: 'kubernetes' } }), /upgrade the cluster/)
        assert.match(fixAdvice({ fixVia: { kind: 'addon', addon: 'ArgoCD' } }), /ArgoCD add-on: update it/)
    })

    test('every scan fails because the CVE database cannot be downloaded (prod: mirror.gcr.io, tls: internal error); scan coverage', async () => {
        // the operator's own log line (JSON, escaped) as grep -oE cut it out
        const line = 'failed to download vulnerability DB: OCI artifact error: failed to download vulnerability DB: failed to download artifact from mirror.gcr.io/aquasec/trivy-db:2: OCI repository error: 1 error occurred:\\n\\t* Get \\"https://mirror.gcr.io/v2/\\": remote error: tls: internal error\\n\\n\\n","stacktrace":"github.com/aquasecurity/trivy-operator/pkg'
        const op = `==KZSEC:OPERATOR==\n${t('trivy-system', 'trivy-operator', '1', '1', 'mirror.gcr.io/aquasec/trivy-operator:0.35.0')}\n==KZSEC:DBERR==\n${line}\n==KZSEC:RUNNING==\n38\n==KZSEC:END==`
        const p = sec.parseSecurity(SEC_OUT.replace('==KZSEC:END==', op))
        assert.equal(p.tools.vulnerabilities.state, 'failing'); assert.equal(p.tools.runningImages, 38)
        assert.match(p.tools.vulnerabilities.message, /^Image scans are failing: the scan pods cannot download Trivy's vulnerability database from mirror\.gcr\.io \(remote error: tls: internal error\)\. A firewall or proxy .* The results below are from older scans/)
        assert.match(p.tools.vulnerabilities.message, /or choose another source in Trivy Operator settings → Vulnerability database from\.$/)
        const none = sec.parseSecurity(`==KZSEC:VULN==\n\n==KZSEC:AUDIT==\n${AUDIT}\n${op}`)
        assert.equal(none.tools.vulnerabilities.state, 'failing'); assert.match(none.tools.vulnerabilities.message, /0 vulnerabilities does not mean safe/)
        assert.equal(badges.securityBadge(none), null, 'no "all clear" while nothing could be scanned')
        assert.equal(sec.parseSecurity(SEC_OUT.replace('==KZSEC:END==', op.replace(/==KZSEC:DBERR==\n.*\n/, '==KZSEC:DBERR==\n\n'))).tools.vulnerabilities.state, 'ok', 'no error in the last 30 minutes')
        assert.match(sec.SECURITY_SCRIPT, /logs deploy\/.* --tail=20000 2>\/dev\/null \| grep -oE '"ts":"\[\^"\]\+"\.\*failed to download \[a-z \]\+DB/)
        assert.equal(/--since=/.test(sec.SECURITY_SCRIPT.split('==KZSEC:DBERR==')[1].split('==KZSEC:RUNNING')[0]), false, 'the whole log of the operator pod, not a window')
        // prod, later: ghcr.io fails the same way; the operator retries only every few hours or days
        const withTs = `{"level":"error","ts":"2026-10-29T11:30:00Z","logger":"reconciler.scan job","msg":"Scan job container","status.message":"FATAL run error: ${line.replace(/mirror\.gcr\.io/g, 'ghcr.io').replace('aquasec/trivy-db', 'aquasecurity/trivy-db')}`
        const later = sec.parseSecurity(SEC_OUT.replace('==KZSEC:END==', op.replace(/==KZSEC:DBERR==\n.*\n/, `==KZSEC:DBERR==\n${withTs}\n`)), Date.parse('2026-10-29T17:30:00Z'))
        assert.equal(later.tools.vulnerabilities.state, 'failing'); assert.equal(later.tools.vulnerabilities.at, '2026-10-29T11:30:00.000Z')
        assert.match(later.tools.vulnerabilities.message, /from ghcr\.io \(remote error: tls: internal error\)\. Last tried 6 h ago\. A firewall or proxy on the network interrupts HTTPS to ghcr\.io .* curl -sv https:\/\/ghcr\.io\/v2\/ -o \/dev\/null\..* or use your own registry with a copy of the database/)
        // an image scanned after the error: the network works again
        const fixed = sec.parseSecurity(SEC_OUT.replace('==KZSEC:END==', op.replace(/==KZSEC:DBERR==\n.*\n/, `==KZSEC:DBERR==\n${withTs.replace('2026-10-29T11:30:00Z', '2026-10-29T09:00:00Z')}\n`)))
        assert.equal(fixed.tools.vulnerabilities.state, 'ok', 'a report from 11:00 is newer than the error at 09:00')
        // the add-on setting that fixes it
        const { HELM_ADDONS } = await import('../src/config/helmAddons.js')
        const trivy = HELM_ADDONS['trivy-operator']
        const vals = (s) => trivy.releases(trivy.validate(s), {}, trivy.versions[0])[0].values.trivy
        assert.deepEqual([vals({}).mode, vals({}).serverURL, vals({}).dbRegistry], ['ClientServer', 'http://kubeez-trivy-db.trivy-system:4954', 'mirror.gcr.io'], 'default: the KubeEZ database server, from mirror.gcr.io')
        assert.equal(vals({ dbSource: 'mirror' }).dbRegistry, undefined, 'each scan from mirror.gcr.io: the chart default')
        assert.deepEqual([vals({ dbSource: 'ghcr' }).dbRegistry, vals({ dbSource: 'ghcr' }).dbRepository, vals({ dbSource: 'ghcr' }).javaDbRepository], ['ghcr.io', 'aquasecurity/trivy-db', 'aquasecurity/trivy-java-db'])
        assert.equal(vals({ dbSource: 'custom', dbRegistry: 'registry.acme.io:5000' }).javaDbRegistry, 'registry.acme.io:5000')
        assert.throws(() => trivy.validate({ dbSource: 'custom', dbRegistry: 'http://x/y' }), /Your registry/)
    })

    test('scanning stopped half way (prod: 1 of 38 after the database source was fixed) → restart it', async () => {
        const now = Date.parse('2026-10-29T12:00:00Z')   // newest report in SEC_OUT: 11:00
        const tail = (running, scans = '') => `==KZSEC:SCANS==\n${scans}\n==KZSEC:OPERATOR==\n${t('trivy-system', 'trivy-operator', '1', '1', 'x:0.35.0')}\n==KZSEC:DBERR==\n\n==KZSEC:RUNNING==\n${running}\n==KZSEC:END==`
        const p = sec.parseSecurity(SEC_OUT.replace('==KZSEC:END==', tail(38)), now)
        assert.equal(p.tools.vulnerabilities.state, 'stalled')
        assert.match(p.tools.vulnerabilities.message, /^Scanning has stopped: Trivy has scanned 5 of the 38 images that run here, and no scan has run for 60 minutes .* Add-ons → Trivy Operator → Repair/)
        assert.equal(sec.parseSecurity(SEC_OUT.replace('==KZSEC:END==', tail(38, t('trivy-system', 'scan-vulnerabilityreport-1', 'Running', 'x'))), now).tools.vulnerabilities.state, 'ok', 'a scan is running: not stalled')
        assert.equal(sec.parseSecurity(SEC_OUT.replace('==KZSEC:END==', tail(6)), now).tools.vulnerabilities.state, 'ok', 'most images scanned')
        assert.equal(sec.parseSecurity(SEC_OUT.replace('==KZSEC:END==', tail(38)), Date.parse('2026-10-29T11:20:00Z')).tools.vulnerabilities.state, 'ok', 'scanned 20 minutes ago: still going')
        const { scannerStatus } = await import('../src/services/securityReport.js')
        assert.equal(scannerStatus(sec.summarizeSecurity(p)).tone, 'warn')
        // the add-on restarts the operator after every apply, so it rescans with the new settings
        const { HELM_ADDONS } = await import('../src/config/helmAddons.js')
        assert.match(HELM_ADDONS['trivy-operator'].post({}).script, /kubectl -n trivy-system rollout restart deploy\/trivy-operator/)
    })

    test('objects with nothing to show (a Service, a NetworkPolicy that passed) are left out', () => {
        const extra = [t('C', 'shop', 'Service', 'web', '0', '0', '0', '0'), t('C', 'shop', 'NetworkPolicy', 'deny', '0', '0', '0', '0'), t('C', 'shop', 'Service', 'lb', '0', '0', '0', '1')].join('\n')
        const s = sec.summarizeSecurity(sec.parseSecurity(SEC_OUT.replace(`${AUDIT}\n`, `${AUDIT}\n${extra}\n`)))
        assert.equal(s.workloads.some(w => w.name === 'deny' || (w.kind === 'Service' && w.name === 'web')), false)
        assert.ok(s.workloads.some(w => w.kind === 'Service' && w.name === 'lb'), 'a failed low check still shows')
    })

    test('the script never reads a secret (exposed-secret reports: counts only), never writes', () => {
        assert.equal(/get secrets?\b/i.test(sec.SECURITY_SCRIPT), false)
        // of an exposed-secret report only its labels, image and summary counts leave the node
        const part = sec.SECURITY_SCRIPT.split('exposedsecretreports')[2]
        assert.ok(part, 'exposed-secret reports are counted'); assert.equal(/\.report\.secrets|\.match\b/.test(part.split('==KZSEC:SCANS')[0]), false)
        assert.equal(/\b(patch|annotate|apply|delete|edit|create|replace)\b/.test(sec.SECURITY_SCRIPT), false)
        assert.match(sec.SECURITY_SCRIPT, /vulnerabilityreports\.aquasecurity\.github\.io/)
        assert.match(sec.SECURITY_SCRIPT, /\[\?\(@\.severity=="CRITICAL"\)\]/)
    })
})

const H = 3600e3, D = 24 * H
const NOW = Date.parse('2026-10-30T12:00:00Z')
const iso = (msAgo) => new Date(NOW - msAgo).toISOString()
const RS = [
    // web: 1 → 2 → 3 (ReplicaSets in creation order)
    t(iso(20 * D), 'shop', 'Deployment', 'web', '1', 'web:1.0 '),
    t(iso(5 * D), 'shop', 'Deployment', 'web', '2', 'web:1.1 '),
    t(iso(2 * D), 'shop', 'Deployment', 'web', '3', 'web:1.2 '),
    // api: 2 was rolled back to 1 (the old ReplicaSet now has revision 3)
    t(iso(10 * D), 'shop', 'Deployment', 'api', '3', 'api:1 '),
    t(iso(1 * D), 'shop', 'Deployment', 'api', '2', 'api:2 '),
    // web-api: a different Deployment whose pods start with "web-"
    t(iso(3 * D), 'shop', 'Deployment', 'web-api', '1', 'wa:1 '),
    t(iso(6 * H), 'kube-system', 'Deployment', 'coredns', '2', 'coredns:1.11 '),
    t(iso(4 * H), 'team-b', 'Deployment', 'x', '5', 'x:5 '),
    t(iso(1 * H), 'shop', 'ReplicaSet', 'orphan', '', 'o:1 ')
].join('\n')
const CR = [t(iso(30 * D), 'db', 'StatefulSet', 'pg', '1'), t(iso(3 * D), 'db', 'StatefulSet', 'pg', '2'), t(iso(3 * D), 'db', 'Deployment', 'nope', '1')].join('\n')
const DORA_OUT = `==KZDORA:RS==\n${RS}\n==KZDORA:CR==\n${CR}\n==KZDORA:END==`

describe('DORA', () => {
    const rollouts = dora.parseRollouts(DORA_OUT)
    const inc = (o) => ({ id: o.id || Math.random().toString(36).slice(2), status: 'unresolved', ...o })
    const incidents = [
        // web revision 3 (2 days ago): its pod crashes 20 minutes later, fixed after 90 minutes
        inc({ id: 'i-web', reason: 'CrashLoopBackOff', namespace: 'shop', target: 'web-7d9fc8b6c-x2x9z', timestamp: iso(2 * D - 20 * 60e3), status: 'resolved', closedAt: iso(2 * D - 90 * 60e3) }),
        // a crash of web-api's pod 10 minutes after web-api's rollout: web-api's failure, not web's (still open)
        inc({ reason: 'CrashLoopBackOff', namespace: 'shop', target: 'web-api-5c6d7e8f9-abcde', timestamp: iso(3 * D - 10 * 60e3) }),
        // web revision 2: an incident 3 hours later is not caused by that rollout
        inc({ reason: 'CrashLoopBackOff', namespace: 'shop', target: 'web-7d9fc8b6c-aaaaa', timestamp: iso(5 * D - 3 * H) }),
        // pg revision 2: the workload itself unavailable
        inc({ reason: 'WorkloadUnavailable', namespace: 'db', target: 'statefulset/pg', timestamp: iso(3 * D - 5 * 60e3), status: 'cleared', closedAt: iso(3 * D - 65 * 60e3) }),
        // not a deployment failure
        inc({ reason: 'NodeNotReady', namespace: null, target: 'w1', timestamp: iso(2 * D - 10 * 60e3), status: 'resolved', closedAt: iso(2 * D - 40 * 60e3) })
    ]

    test('rollouts from ReplicaSets and ControllerRevisions; a rollback is found', () => {
        const by = (n) => rollouts.filter(r => r.name === n)
        assert.equal(by('web').length, 3); assert.deepEqual(by('web').map(r => r.revision), [1, 2, 3])
        assert.equal(by('web')[0].first, true); assert.equal(by('web')[2].first, false)
        assert.deepEqual(by('web')[1].images, ['web:1.1'])
        const api = by('api')
        assert.equal(api.find(r => r.revision === 2).rolledBack, true, 'api:2 was rolled back')
        assert.equal(api.find(r => r.revision === 3).rolledBack, false)
        assert.equal(by('web').some(r => r.rolledBack), false)
        assert.equal(by('pg').length, 2); assert.equal(by('pg')[0].kind, 'statefulset')
        assert.equal(by('orphan').length, 0); assert.equal(by('nope').length, 0)
    })

    test('the four keys over 7 days (your namespaces only)', () => {
        const r = dora.computeDora({ rollouts, incidents, from: NOW - 7 * D, to: NOW })
        // web 2, web 3, api 2, web-api 1, pg 2, x 5 (coredns is Kubernetes' own)
        assert.equal(r.frequency.deploys, 6)
        assert.equal(r.frequency.perDay, 0.86); assert.equal(r.frequency.level, 'high')
        const failed = r.failures.map(f => `${f.name}@${f.revision}`).sort()
        assert.deepEqual(failed, ['api@2', 'pg@2', 'web-api@1', 'web@3'])
        assert.equal(r.failures.find(f => f.name === 'api').why, 'rolled back')
        assert.match(r.failures.find(f => f.name === 'web').why, /^CrashLoopBackOff/)
        assert.equal(r.failures.find(f => f.name === 'web').incidentId, 'i-web', 'web\'s own pod, not web-api\'s')
        assert.equal(r.changeFailure.percent, 66.7); assert.equal(r.changeFailure.level, 'low'); assert.equal(r.changeFailure.tooFew, false)
        // web@3: its incident closed 90 min after the rollout; pg@2: 65 min; api@2 and web-api@1: not recovered yet
        assert.equal(r.failures.find(f => f.name === 'web').recoveryMinutes, 90)
        assert.equal(r.failures.find(f => f.name === 'pg').recoveryMinutes, 65)
        assert.equal(r.recovery.medianMinutes, 78); assert.equal(r.recovery.measured, 2); assert.equal(r.recovery.unrecovered, 2)
        assert.equal(r.recovery.level, 'high')
        assert.equal(r.incidentRestore.incidents, 3); assert.equal(r.incidentRestore.medianMinutes, 60)
        assert.equal(r.leadTime.available, false)
        assert.equal(r.daily.length, 8); assert.equal(r.daily.reduce((n, d) => n + d.deploys, 0), 6)
        assert.equal(r.workloads[0].name, 'web'); assert.equal(r.workloads[0].deploys, 2)
        assert.equal(r.recent[0].name, 'x')
    })

    test('platform namespaces on request; namespace limits; small numbers are not graded', () => {
        assert.equal(dora.computeDora({ rollouts, incidents, from: NOW - 7 * D, to: NOW, platform: true }).frequency.deploys, 7)
        const scoped = dora.computeDora({ rollouts, incidents, from: NOW - 7 * D, to: NOW, match: (ns) => ns === 'team-b' })
        assert.equal(scoped.frequency.deploys, 1); assert.equal(scoped.changeFailure.level, null); assert.equal(scoped.changeFailure.tooFew, true)
        assert.equal(scoped.incidentRestore.incidents, 1, 'cluster-wide incidents (node) count, other namespaces not')
        const none = dora.computeDora({ rollouts: [], incidents: [], from: NOW - 7 * D, to: NOW })
        assert.equal(none.frequency.level, null); assert.equal(none.changeFailure.percent, null); assert.equal(none.recovery.medianMinutes, null)
    })

    test('DORA bands', () => {
        assert.equal(dora.levelOf('frequency', 3), 'elite'); assert.equal(dora.levelOf('frequency', 0.2), 'high'); assert.equal(dora.levelOf('frequency', 0.05), 'medium'); assert.equal(dora.levelOf('frequency', 0.01), 'low')
        assert.equal(dora.levelOf('failure', 4), 'elite'); assert.equal(dora.levelOf('failure', 12), 'medium'); assert.equal(dora.levelOf('failure', 40), 'low')
        assert.equal(dora.levelOf('recovery', 30), 'elite'); assert.equal(dora.levelOf('recovery', 600), 'high'); assert.equal(dora.levelOf('recovery', 3000), 'medium'); assert.equal(dora.levelOf('recovery', 20000), 'low')
    })

    test('incidents belong to the right workload', () => {
        const d = { namespace: 'shop', kind: 'deployment', name: 'web' }
        assert.equal(dora.aboutWorkload({ namespace: 'shop', target: 'web-7d9fc8b6c-x2x9z' }, d), true)
        assert.equal(dora.aboutWorkload({ namespace: 'shop', target: 'web-api-5c6d7e8f9-abcde' }, d), false)
        assert.equal(dora.aboutWorkload({ namespace: 'other', target: 'web-7d9fc8b6c-x2x9z' }, d), false)
        assert.equal(dora.aboutWorkload({ namespace: 'shop', target: 'deployment/web' }, d), true)
        assert.equal(dora.aboutWorkload({ namespace: 'shop', target: 'x', owner: 'ReplicaSet/web-7d9fc8b6c' }, d), true)
        assert.equal(dora.aboutWorkload({ namespace: 'db', target: 'pg-0' }, { namespace: 'db', kind: 'statefulset', name: 'pg' }), true)
        assert.equal(dora.aboutWorkload({ namespace: 'shop', target: 'web.*-x' }, { namespace: 'shop', kind: 'deployment', name: 'web.*' }), false, 'names are not patterns')
    })

    test('the script only reads', () => {
        assert.equal(/\b(patch|annotate|apply|delete|edit|create|replace)\b|secret/i.test(dora.DORA_SCRIPT), false)
    })
})

describe('API: who sees security and DORA', () => {
    let base, server, roleStore
    const U = {
        admin: { id: 's-admin', username: 'sadmin', orgId: 'org-s', role: 'admin' },
        viewer: { id: 's-view', username: 'sview', orgId: 'org-s', role: 'viewer' },
        scoped: { id: 's-sc', username: 'ssc', orgId: 'org-s', role: 'viewer', clusterAccess: [{ type: 'cluster', clusterId: 's1', role: 'viewer', namespaces: ['shop'] }] },
        custom: { id: 's-cu', username: 'scu', orgId: 'org-s', role: 'custom:x' },
        stranger: { id: 's-x', username: 'sx', orgId: 'org-x', role: 'admin' }
    }
    const get = async (who, p) => { const r = await fetch(base + p, { headers: { 'x-test-user': who } }); return { status: r.status, data: await r.json().catch(() => null) } }

    before(async () => {
        const express = (await import('express')).default
        const { default: router } = await import('../src/routes/clusterReports.js');
        ({ roleStore } = await import('../src/services/roleStore.js'))
        U.custom.role = `custom:${roleStore.create('org-s', { name: 'Clusters only', permissions: ['cluster:view'], kube: 'view' }).id}`
        sec._test.useConnect(async () => ({ execCommand: async () => ({ stdout: SEC_OUT }), dispose() { } }))
        dora._test.useConnect(async () => ({ execCommand: async () => ({ stdout: DORA_OUT }), dispose() { } }))
        const app = express()
        app.use(express.json())
        app.use((req, res, next) => { req.user = U[req.get('x-test-user')]; next() })
        app.use('/api/clusters', router)
        server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)) })
        base = `http://127.0.0.1:${server.address().port}`
    })
    after(() => server?.close())

    test('viewers see both; limited members only their namespaces', async () => {
        const s = await get('viewer', '/api/clusters/s1/security')
        assert.equal(s.status, 200, JSON.stringify(s.data)); assert.equal(s.data.totals.workloads, 4); assert.equal(s.data.limited, false)
        const sc = await get('scoped', '/api/clusters/s1/security')
        assert.deepEqual(sc.data.workloads.map(w => w.namespace).filter((v, i, a) => a.indexOf(v) === i), ['shop']); assert.equal(sc.data.limited, true)
        const d = await get('viewer', '/api/clusters/s1/dora?days=30')
        assert.equal(d.status, 200, JSON.stringify(d.data)); assert.equal(d.data.days, 30); assert.equal(d.data.window.days, 30)
        const ds = await get('scoped', '/api/clusters/s1/dora?days=30')
        assert.ok(ds.data.recent.every(x => x.namespace === 'shop'))
        assert.equal((await get('viewer', '/api/clusters/s1/dora?days=999')).data.days, 7, 'unknown windows fall back to 7 days')
        assert.equal((await get('admin', '/api/clusters/s1/dora?platform=1')).data.platform, true)
    })

    test('a role without the permission 403; another workspace or unknown cluster 404; not signed in 401', async () => {
        const a = await get('custom', '/api/clusters/s1/security'); assert.equal(a.status, 403); assert.equal(a.data.requiredPermission, 'security:view')
        const b = await get('custom', '/api/clusters/s1/dora'); assert.equal(b.status, 403); assert.equal(b.data.requiredPermission, 'metrics:view')
        assert.equal((await get('stranger', '/api/clusters/s1/security')).status, 404)
        assert.equal((await get('stranger', '/api/clusters/s1/dora')).status, 404)
        assert.equal((await get('admin', '/api/clusters/nope/security')).status, 404)
        assert.equal((await get('nobody', '/api/clusters/s1/dora')).status, 401)
    })

    test('sidebar badges: critical CVEs from the last read, per member; nothing they may not open', async () => {
        const cert = await import('../src/services/certManager.js')
        cert._test.useConnect(async () => ({ execCommand: async () => ({ stdout: '', stderr: 'unreachable' }), dispose() { } }))
        try {
            await get('admin', '/api/clusters/s1/security')   // the Security tab was opened: its read is kept
            const v = await get('viewer', '/api/clusters/s1/badges')
            assert.equal(v.status, 200, JSON.stringify(v.data))
            assert.equal(v.data.security.count, 2); assert.equal(v.data.security.tone, 'red')
            assert.equal(v.data.certificates, null, 'certificates not read yet')
            assert.equal((await get('scoped', '/api/clusters/s1/badges')).data.security.count, 1, 'only the shop namespace')
            assert.deepEqual((await get('custom', '/api/clusters/s1/badges')).data, {}, 'no security:view → no badges')
            assert.equal((await get('stranger', '/api/clusters/s1/badges')).status, 404)
            assert.equal((await get('nobody', '/api/clusters/s1/badges')).status, 401)
            // the viewer opens Security: their badge clears; the scoped member's does not
            const post = async (who, p, body) => { const r = await fetch(base + p, { method: 'POST', headers: { 'x-test-user': who, 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, data: await r.json().catch(() => null) } }
            const seen = await post('viewer', '/api/clusters/s1/badges/seen', { kind: 'security' })
            assert.equal(seen.status, 200, JSON.stringify(seen.data)); assert.equal(seen.data.seen, 2)
            const after = (await get('viewer', '/api/clusters/s1/badges')).data.security
            assert.deepEqual([after.count, after.total], [0, 2]); assert.match(after.title, /— seen$/)
            assert.equal((await get('scoped', '/api/clusters/s1/badges')).data.security.count, 1, 'a teammate still sees theirs')
            assert.equal((await post('viewer', '/api/clusters/s1/badges/seen', { kind: 'nope' })).status, 400)
            assert.equal((await post('custom', '/api/clusters/s1/badges/seen', { kind: 'security' })).status, 403)
            assert.equal((await post('stranger', '/api/clusters/s1/badges/seen', { kind: 'security' })).status, 404)
        } finally { cert._test.useConnect(null) }
    })

    test('exports: CSV for every plan (only the member\'s namespaces), the PDF report on Pro', async () => {
        const raw = async (who, p) => { const r = await fetch(base + p, { headers: { 'x-test-user': who } }); return { status: r.status, type: r.headers.get('content-type'), disp: r.headers.get('content-disposition'), buf: Buffer.from(await r.arrayBuffer()) } }
        const v = await raw('viewer', '/api/clusters/s1/security/export.csv?kind=vulnerabilities')
        assert.equal(v.status, 200); assert.match(v.type, /text\/csv/); assert.match(v.disp, /attachment; filename="kubeez-security-vulnerabilities-prod-\d{4}-\d\d-\d\d-\d{4}\.csv"/)
        const text = v.buf.toString('utf8')
        assert.match(text, /^\uFEFFNamespace,Kind,Workload,Container,Image,Severity,CVE/)
        assert.match(text, /"shop","Deployment","web","web","nginx:1\.25","HIGH","CVE-2026-2","7\.5","libssl3","3\.0\.1","3\.0\.9"/)
        assert.match(text, /"zlib","1\.2","no fix yet"/)
        assert.match(text, /https:\/\/nvd\.nist\.gov\/vuln\/detail\/CVE-2026-1/)
        const scoped = (await raw('scoped', '/api/clusters/s1/security/export.csv?kind=vulnerabilities')).buf.toString('utf8')
        assert.equal(/"team-b"|"db"/.test(scoped), false, 'only the shop namespace'); assert.match(scoped, /"shop"/)
        assert.match((await raw('admin', '/api/clusters/s1/security/export.csv?kind=images')).buf.toString('utf8'), /"nginx:1\.25","1","1","4","9","0","1","1","shop\/Deployment\/web","libssl3 3\.0\.1 -> 3\.0\.9"/)
        assert.match((await raw('admin', '/api/clusters/s1/security/export.csv?kind=misconfigurations')).buf.toString('utf8'), /"shop","Deployment","web","HIGH","KSV017","Privileged container"/)
        assert.equal((await get('admin', '/api/clusters/s1/security/export.csv?kind=passwords')).status, 400)
        // every list in one Excel workbook (free, like the CSV)
        const book = await raw('viewer', '/api/clusters/s1/security/report.xlsx')
        assert.equal(book.status, 200)
        assert.match(book.type, /spreadsheetml\.sheet/)
        assert.match(book.disp, /kubeez-security-.*\.xlsx/)
        assert.equal(book.buf.readUInt32LE(0), 0x04034b50, 'a ZIP')
        assert.equal((await get('stranger', '/api/clusters/s1/security/report.xlsx')).status, 404)
        assert.equal((await get('custom', '/api/clusters/s1/security/export.csv')).status, 403)
        assert.equal((await get('stranger', '/api/clusters/s1/security/export.csv')).status, 404)
        // PDF: Free → 402 with the upgrade answer; Pro → a PDF
        const free = await get('admin', '/api/clusters/s1/security/report.pdf')
        assert.equal(free.status, 402); assert.equal(free.data.feature, 'securityReports')
        assert.equal((await get('admin', '/api/clusters/s1/security/export.pdf?kind=images')).status, 402)
        const { authService } = await import('../src/services/authService.js')
        const prev = authService.getOrgPlan
        authService.getOrgPlan = (o) => o === 'org-s' ? 'PRO' : prev.call(authService, o)
        try {
            const pdf = await raw('admin', '/api/clusters/s1/security/report.pdf')
            assert.equal(pdf.status, 200); assert.equal(pdf.type, 'application/pdf'); assert.equal(pdf.buf.subarray(0, 5).toString(), '%PDF-')
            assert.match(pdf.disp, /kubeez-security-report-prod-/); assert.ok(pdf.buf.length > 3000)
            assert.equal((await get('custom', '/api/clusters/s1/security/report.pdf')).status, 403)
            // every list as its own PDF table
            for (const kind of ['vulnerabilities', 'images', 'misconfigurations', 'rbac', 'secrets']) {
                const lp = await raw('admin', '/api/clusters/s1/security/export.pdf?kind=' + kind)
                assert.equal(lp.status, 200, kind); assert.equal(lp.buf.subarray(0, 5).toString(), '%PDF-'); assert.match(lp.disp, new RegExp('kubeez-security-' + kind + '-prod-'))
            }
            assert.equal((await get('admin', '/api/clusters/s1/security/export.pdf?kind=passwords')).status, 400)
        } finally { authService.getOrgPlan = prev }
    })

    test('a cluster that does not answer is an error, not an empty report', async () => {
        sec._test.useConnect(async () => ({ execCommand: async () => ({ stdout: '==KZSEC:VULN==\nR\t', stderr: 'timed out' }), dispose() { } }))
        const r = await get('admin', '/api/clusters/s1/security?fresh=1')
        assert.equal(r.status, 502); assert.match(r.data.error, /timed out/)
    })
})
