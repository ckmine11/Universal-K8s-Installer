// Security extras: live scan progress, trend, Trivy compliance reports, the vulnerable-image policy, the weekly report
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tempDataDir } from './helpers/server.js'

const DATA = tempDataDir()
process.env.KUBEEZ_DATA_DIR = DATA
const x = await import('../src/services/securityExtras.js')
test.after?.(() => fs.rmSync(DATA, { recursive: true, force: true }))
const bash = ['/bin/bash', '/usr/bin/bash'].find(p => fs.existsSync(p)) || (spawnSync('bash', ['-c', 'true']).status === 0 ? 'bash' : null)
const T = (...f) => f.join('\t')

describe('live scan progress', () => {
    const now = Date.parse('2026-12-04T10:00:00Z')
    const out = [
        '==P:OP==trivy-system',
        '==P:PODS==',
        T('shop', 'ReplicaSet', 'web-7d9', 'web-7d9-abc', 'Running'),
        T('shop', 'ReplicaSet', 'web-7d9', 'web-7d9-def', 'Running'),
        T('shop', 'StatefulSet', 'db', 'db-0', 'Running'),
        T('shop', 'Job', 'migrate-1', 'migrate-1-x', 'Running'),
        T('kube-system', 'Node', 'master', 'etcd-master', 'Running'),
        T('team', 'DaemonSet', 'agent', 'agent-1', 'Pending'),
        T('trivy-system', 'Job', 'scan-vulnerabilityreport-1', 'scan-vulnerabilityreport-1-z', 'Running'),
        '==P:REPORTS==',
        T('shop', 'ReplicaSet', 'web-7d9', '2026-12-04T09:50:00Z', '2', '5', 'nginx:1.25'),
        T('shop', 'ReplicaSet', 'web-7d9', '2026-12-04T09:51:00Z', '0', '1', 'busybox:1.36'),
        T('kube-system', 'Pod', 'etcd-master', '2026-12-03T09:00:00Z', '0', '0', 'registry.k8s.io/etcd:3.5'),
        '==P:JOBS==',
        T('scan-vulnerabilityreport-1-z', 'StatefulSet', 'db', 'shop', 'Running', 'node1', '2026-12-04T09:59:00Z', '2026-12-04T09:58:50Z', '', '', ''),
        T('scan-vulnerabilityreport-2-z', 'DaemonSet', 'agent', 'team', 'Pending', '', '', '2026-12-04T09:59:30Z', '', '', '0/3 nodes are available: Insufficient memory'),
        T('scan-vulnerabilityreport-3-z', 'ReplicaSet', 'old', 'team', 'Failed', 'node2', '2026-12-04T09:40:00Z', '', '', 'Error', ''),
        '==P:ERRS==',
        String.raw`{"level":"error","ts":"2026-12-04T09:06:28Z","msg":"Scan job container","job":"trivy-system/scan-vulnerabilityreport-64c","container":"radar","status.message":"2026-12-04T09:06:25Z\tFATAL\tFatal error\tconfig file \"trivy.yaml\" loading error: open trivy.yaml: permission denied\n","stacktrace":"x"}`,
        '==P:END=='
    ].join('\n')

    test('workloads, scanned, scanning, queued, failed, done recently', () => {
        const p = x.parseProgress(out, { now })
        assert.equal(p.operator, 'trivy-system')
        assert.equal(p.total, 4, 'web, db, etcd static pod, agent — the Job and the scan pod do not count')
        assert.equal(p.scanned, 2)
        assert.equal(p.percent, 50)
        assert.equal(p.active, true)
        assert.deepEqual(p.counts, { scanning: 1, queued: 1, failed: 1, waiting: 0 })
        assert.equal(p.jobs[0].state, 'scanning'); assert.equal(p.jobs[0].seconds, 60); assert.equal(p.jobs[0].type, 'Image vulnerabilities')
        assert.match(p.jobs[1].reason, /Insufficient memory/)
        assert.equal(p.jobs[2].reason, 'Error')
        const web = p.recent.find(r => r.name === 'web-7d9')
        assert.equal(web.critical, 2); assert.equal(web.high, 6); assert.deepEqual(web.images, ['nginx:1.25', 'busybox:1.36']); assert.equal(web.seconds, 540)
        assert.equal(p.recent.some(r => r.name === 'etcd-master'), false, 'older than 3 hours')
        assert.deepEqual(p.errors.map(e => [e.container, e.message, e.count]), [['radar', 'config file "trivy.yaml" loading error: open trivy.yaml: permission denied', 1]])
    })
    test('namespace-limited members see only theirs; a broken read says so', () => {
        const p = x.parseProgress(out, { now, match: (ns) => ns === 'team' })
        assert.equal(p.total, 1); assert.equal(p.jobs.length, 2)
        assert.throws(() => x.parseProgress('nothing'), /scan progress/)
    })
    test('the script is valid shell', { skip: !bash && 'no bash' }, () => {
        assert.equal(spawnSync(bash, ['-n'], { input: x.PROGRESS_SCRIPT }).status, 0)
        assert.match(x.PROGRESS_SCRIPT, /trivy-operator\\\.resource\\\.kind/)
    })
})

describe('trend', () => {
    test('one point per day, the change in 7 days', () => {
        const sum = (critical, high) => ({ totals: { critical, high, medium: 1, low: 0, fixableCves: critical, cves: critical + high, images: 3 }, misconfig: { workloads: 2 }, rbacTotals: { roles: 1 }, secrets: [] })
        const day = (n) => new Date(Date.now() - n * 86400e3)
        x.recordTrend('c1', sum(9, 20), day(8))
        x.recordTrend('c1', sum(8, 20), day(1))
        x.recordTrend('c1', sum(6, 15), day(0))
        x.recordTrend('c1', sum(5, 15), day(0))   // the last read of the day wins
        const t = x.trendOf('c1', 30)
        assert.equal(t.points.length, 3)
        assert.equal(t.last.critical, 5)
        assert.deepEqual({ c: t.week.critical, h: t.week.high }, { c: -4, h: -5 })
        assert.equal(t.month, null)
        assert.equal(x.trendOf('nope').last, null)
    })
})

describe('compliance', () => {
    test('reports and their controls, failing first', () => {
        const out = ['==P:CR==',
            T('R', 'k8s-nsa-1.0', 'National Security Agency - Kubernetes Hardening Guidance v1.0', '1.0', '20', '5', '2026-12-04T06:00:00Z', '0 */6 * * *'),
            T('C', '1.0', 'Non-root containers', 'MEDIUM', '0'),
            T('C', '1.1', 'Immutable container file systems', 'LOW', '3'),
            T('C', '1.2', 'Preventing privileged containers', 'HIGH', '2'),
            T('R', 'k8s-pss-baseline-0.1', 'Kubernetes Pod Security Standards - Baseline', '0.1', '10', '0', '', ''),
            '==P:END=='].join('\n')
        const c = x.parseCompliance(out)
        assert.equal(c.installed, true)
        assert.equal(c.reports.length, 2)
        assert.equal(c.reports[0].score, 80)
        assert.deepEqual(c.reports[0].controls.map(k => k.id), ['1.2', '1.1', '1.0'])
        assert.match(c.reports[0].note, /NSA/)
        assert.equal(c.reports[1].score, 100)
        assert.equal(x.parseCompliance('==P:CR==\nerror: the server doesn\'t have a resource type "clustercompliancereports"\n==P:END==').installed, false)
    })
})

describe('vulnerable image policy', () => {
    const summary = { images: [
        { image: 'nginx:1.25', counts: { critical: 2, high: 4 }, fixableCritical: 2, fixableHigh: 3, workloads: ['shop/web'] },
        { image: 'quay.io/argoproj/argocd:v3.5.4', counts: { critical: 1, high: 0 }, fixableCritical: 0, fixableHigh: 0 },
        { image: 'ghcr.io/me/api:2', counts: { critical: 0, high: 7 }, fixableCritical: 0, fixableHigh: 2 },
        { image: 'redis@sha256:abc', counts: { critical: 9 }, fixableCritical: 9, fixableHigh: 0 }
    ] }
    test('which images: severity, with a fix, allowed ones, digests skipped', () => {
        assert.deepEqual(x.policyImages(summary, x.validatePolicy({ mode: 'Audit' })).map(i => i.image), ['nginx:1.25'])
        assert.deepEqual(x.policyImages(summary, x.validatePolicy({ mode: 'Audit', fixableOnly: false })).map(i => i.image), ['nginx:1.25', 'quay.io/argoproj/argocd:v3.5.4'])
        assert.deepEqual(x.policyImages(summary, x.validatePolicy({ mode: 'Audit', severity: 'HIGH' })).map(i => i.image), ['nginx:1.25', 'ghcr.io/me/api:2'])
        assert.deepEqual(x.policyImages(summary, x.validatePolicy({ mode: 'Audit', allow: 'docker.io/library/nginx:1.25' })), [])
    })
    test('validation', () => {
        assert.throws(() => x.validatePolicy({ mode: 'Block' }), /mode/)
        assert.throws(() => x.validatePolicy({ severity: 'LOW' }), /severity/)
        assert.throws(() => x.validatePolicy({ allow: ['nginx; rm -rf /'] }), /allow/)
        assert.throws(() => x.validateWeekly({ day: 7 }), /day/)
        assert.deepEqual(x.validateWeekly({ on: true, day: 5, hour: 18 }), { on: true, day: 5, hour: 18 })
    })
    test('spellings of a Docker Hub image', () => {
        assert.deepEqual(x.imageSpellings('nginx:1.25').sort(), ['docker.io/library/nginx:1.25', 'docker.io/nginx:1.25', 'index.docker.io/library/nginx:1.25', 'index.docker.io/nginx:1.25', 'library/nginx:1.25', 'nginx:1.25'])
        assert.deepEqual(x.imageSpellings('quay.io/a/b:1'), ['quay.io/a/b:1'])
        assert.deepEqual(x.imageSpellings('localhost/a:1'), ['localhost/a:1'])
    })
    test('the manifest: report or block, new images only, system namespaces skipped', () => {
        const m = x.policyManifest([{ image: 'nginx:1.25' }], 'Enforce')
        assert.equal(m.kind, 'ValidatingPolicy'); assert.equal(m.metadata.name, x.POLICY_NAME)
        assert.deepEqual(m.spec.validationActions, ['Deny'])
        assert.deepEqual(x.policyManifest([], 'Audit').spec.validationActions, ['Audit'])
        assert.match(m.spec.variables[0].expression, /'docker\.io\/library\/nginx:1\.25'/)
        assert.match(m.spec.validations[0].expression, /request\.operation == 'UPDATE' && oldObject/)
        assert.match(m.spec.validations[0].expression, /has\(object\.metadata\.ownerReferences\)/)
        assert.ok(m.spec.matchConstraints.namespaceSelector.matchExpressions[0].values.includes('kube-system'))
    })
    test('apply / remove scripts, and the stored state', { skip: !bash && 'no bash' }, async () => {
        for (const sc of [x.policyScript(x.policyManifest([{ image: 'nginx:1' }], 'Audit')), x.policyScript(null)]) assert.equal(spawnSync(bash, ['-n'], { input: sc }).status, 0)
        assert.deepEqual(x.parsePolicyRun('KZPOL|error|Kyverno is not installed'), { ok: false, message: 'Kyverno is not installed' })
        x.securitySettings.set('c2', 'policy', x.validatePolicy({ mode: 'Enforce' }))
        let calls = 0
        const run = async (c, script) => { calls++; assert.match(script, /base64 -d \| kubectl apply/); return { stdout: 'KZPOL|ok|applied' } }
        const a = await x.syncPolicy({ id: 'c2' }, summary, run)
        assert.equal(a.ok, true); assert.equal(a.images, 1); assert.equal(a.mode, 'Enforce')
        await x.syncPolicy({ id: 'c2' }, summary, run)
        assert.equal(calls, 1, 'the same list is not applied again')
        assert.equal(x.securitySettings.get('c2').policy.applied.list[0].image, 'nginx:1.25')
    })
})

describe('weekly report', () => {
    test('due on the weekday from the hour, once a week', () => {
        const mon10 = new Date(2026, 11, 7, 10, 0)   // a Monday, server time
        assert.equal(x.weeklyDue({ on: true, day: 1, hour: 9 }, mon10), true)
        assert.equal(x.weeklyDue({ on: true, day: 1, hour: 11 }, mon10), false)
        assert.equal(x.weeklyDue({ on: true, day: 2, hour: 9 }, mon10), false)
        assert.equal(x.weeklyDue({ on: false, day: 1, hour: 9 }, mon10), false)
        assert.equal(x.weeklyDue({ on: true, day: 1, hour: 9, lastSent: new Date(2026, 11, 7, 9, 0).toISOString() }, mon10), false)
    })
    test('the text: totals, change, fix first, compliance, scanner warning; sent and remembered', async () => {
        const s = { totals: { critical: 3, high: 10, medium: 4, low: 1, fixableCves: 7, cves: 12, images: 9 }, tools: { runningImages: 10, vulnerabilities: { state: 'stale', message: 'Newest scan 3 days old' } }, misconfig: { workloads: 2 }, rbacTotals: { roles: 1 }, secrets: [],
            fixFirst: [{ image: 'nginx:1.25', fixableCritical: 2, fixableHigh: 3, fixes: [{ pkg: 'openssl', fixed: '3.0.15' }] }] }
        const r = x.weeklyReport({ clusterName: 'prod' }, s, { trend: { week: { critical: -2, high: 1, fixable: 0 } }, compliance: { reports: [{ title: 'NSA', score: 80 }] }, policy: { mode: 'Enforce', applied: { images: 4 } } })
        assert.match(r.title, /prod: 3 critical, 10 high/)
        assert.match(r.text, /critical -2, high \+1/)
        assert.match(r.text, /1\. nginx:1\.25 — 2 critical, 3 high with a fix \(e\.g\. openssl → 3\.0\.15\)/)
        assert.match(r.text, /NSA 80%/); assert.match(r.text, /blocking 4 vulnerable images/); assert.match(r.text, /⚠ Scanner: Newest scan 3 days old/)
        assert.equal(r.severity, 'warning')
        const sent = []
        await x.sendWeekly({ id: 'c3', clusterName: 'prod' }, s, { run: async () => ({ stdout: '==P:CR==\n==P:END==' }), notify: (ev) => sent.push(ev) })
        assert.equal(sent[0].type, 'security_report'); assert.match(sent[0].link, /tab=security/)
        assert.ok(x.securitySettings.get('c3').weekly.lastSent)
    })
})

describe('downloads list every severity', () => {
    test('a full read: the page script lists critical / high, the file script every severity; medium / low reach the CSV', async () => {
        const sec = await import('../src/services/security.js')
        const rep = await import('../src/services/securityReport.js')
        assert.doesNotMatch(sec.SECURITY_SCRIPT, /severity=="MEDIUM"/)
        assert.match(sec.FULL_SECURITY_SCRIPT, /severity=="MEDIUM".*severity=="LOW"/s)
        const v = (severity, id) => ({ severity, id, pkg: 'openssl', installed: '1', fixed: severity === 'LOW' ? '' : '2', score: 5, title: id })
        const report = { namespace: 'shop', report: 'r', kind: 'Deployment', name: 'web', container: 'app', image: 'nginx:1', counts: { critical: 1, high: 0, medium: 1, low: 1 }, updatedAt: '2026-12-04T10:00:00Z', vulns: [v('CRITICAL', 'CVE-1')], more: [v('MEDIUM', 'CVE-2'), v('LOW', 'CVE-3')] }
        const s = sec.summarizeSecurity({ reports: [report], audits: [], rbac: [], secrets: [], tools: {} }, { maxVulns: Infinity, maxChecks: Infinity })
        assert.equal(s.totals.cves, 1, 'the page numbers stay critical / high')
        const csv = rep.securityCsv(s, 'vulnerabilities').split('\r\n').filter(Boolean)
        assert.equal(csv.length, 4)
        assert.deepEqual(csv.slice(1).map(l => /"(CRITICAL|MEDIUM|LOW)"/.exec(l)[1]), ['CRITICAL', 'MEDIUM', 'LOW'])
        assert.match(csv[3], /"no fix yet"/)
    })
})
