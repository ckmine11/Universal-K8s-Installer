// Scan now: the script that deletes the reports and restarts the Trivy Operator, run in real bash with a fake kubectl
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { rescanScript, parseRescan } from '../src/services/security.js'

const bash = ['/bin/bash', '/usr/bin/bash'].find(p => fs.existsSync(p)) || (spawnSync('bash', ['-c', 'true']).status === 0 ? 'bash' : null)
const unix = (p) => p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`)

// a kubectl that knows the operator, 3 vulnerability reports and 2 scan jobs, and logs every call
const FAKE = (log, installed = true) => `#!/bin/bash
echo "$*" >> "${log}"
case "$*" in
  "get deploy -A -l app.kubernetes.io/name=trivy-operator"*) ${installed ? 'echo trivy-system/trivy-operator' : 'true'} ;;
  "get vulnerabilityreports"*) printf 'a\\nb\\nc\\n' ;;
  "-n trivy-system get jobs"*) printf 'j1\\nj2\\n' ;;
  get*) true ;;
esac
exit 0
`

function run(opts, installed = true) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kz-rescan-'))
    try {
        const log = unix(path.join(dir, 'calls'))
        fs.writeFileSync(path.join(dir, 'kubectl'), FAKE(log, installed), { mode: 0o755 })
        const r = spawnSync(bash, ['-c', `export PATH="${unix(dir)}:$PATH"; ${rescanScript(opts)}`], { encoding: 'utf8' })
        assert.equal(r.status, 0, r.stderr)
        const calls = fs.existsSync(path.join(dir, 'calls')) ? fs.readFileSync(path.join(dir, 'calls'), 'utf8') : ''
        return { out: parseRescan(r.stdout), calls }
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

describe('scan now', () => {
    test('a namespace name is checked', () => {
        assert.throws(() => rescanScript({ namespace: 'a; rm -rf /' }), /namespace/)
        assert.throws(() => rescanScript({ namespace: 'Bad_NS' }), /namespace/)
        assert.doesNotThrow(() => rescanScript({ namespace: 'team-a' }))
    })

    test('the scripts are valid shell', { skip: !bash && 'no bash' }, () => {
        for (const ns of ['', 'team-a']) assert.equal(spawnSync(bash, ['-n'], { input: rescanScript({ namespace: ns }) }).status, 0)
    })

    test('whole cluster: every report kind, the scan jobs, then the operator restarts', { skip: !bash && 'no bash' }, () => {
        const { out, calls } = run({})
        assert.equal(out.error, null)
        assert.equal(out.deleted.vulnerabilityreports, 3)
        assert.equal(out.deleted.clusterrbacassessmentreports, 0)
        assert.equal(out.jobs, 2)
        assert.equal(out.restarted, true)
        assert.equal(out.operator, 'trivy-system/trivy-operator')
        assert.match(calls, /delete vulnerabilityreports -A --all --wait=false/)
        assert.doesNotMatch(calls, /delete configauditreports/, 'nothing to delete → no delete call')
        assert.match(calls, /-n trivy-system delete jobs -l app.kubernetes.io\/managed-by=trivy-operator/)
        assert.match(calls, /-n trivy-system rollout restart deploy\/trivy-operator/)
    })

    test('one namespace: only its reports, never the cluster-wide ones', { skip: !bash && 'no bash' }, () => {
        const { out, calls } = run({ namespace: 'team-a' })
        assert.match(calls, /delete vulnerabilityreports -n team-a --all/)
        assert.doesNotMatch(calls, /clusterrbacassessmentreports/)
        assert.equal('clustervulnerabilityreports' in out.deleted, false)
    })

    test('no operator: says so and touches nothing', { skip: !bash && 'no bash' }, () => {
        const { out, calls } = run({}, false)
        assert.match(out.error, /not installed/)
        assert.doesNotMatch(calls, /delete|rollout/)
    })
})
