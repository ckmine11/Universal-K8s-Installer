// Drift: a chart object that names another namespace (metrics-server's RoleBinding in kube-system)
// is diffed without -n — real bash, fake sudo / helm / kubectl
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { driftScript } from '../src/services/helmDrift.js'

const bash = ['/bin/bash', '/usr/bin/bash'].find(p => fs.existsSync(p)) || (spawnSync('bash', ['-c', 'true']).status === 0 ? 'bash' : null)
const unix = (p) => p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`)

test('objects in their own namespace are diffed without -n, the rest with the release namespace', { skip: !bash && 'no bash' }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kz-drift-'))
    try {
        const MANIFEST = ['---', 'apiVersion: v1', 'kind: ServiceAccount', 'metadata:', '  name: ms', '---', 'apiVersion: rbac.authorization.k8s.io/v1', 'kind: RoleBinding', 'metadata:', '  name: ms-auth', '  namespace: kube-system', '---', 'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: ms', ''].join('\n')
        fs.writeFileSync(path.join(dir, 'manifest'), MANIFEST)
        fs.writeFileSync(path.join(dir, 'sudo'), '#!/bin/bash\nwhile [ "${1#*=}" != "$1" ]; do export "$1"; shift; done\nexec "$@"\n', { mode: 0o755 })
        fs.writeFileSync(path.join(dir, 'kubectl'), [
            '#!/bin/bash',
            '[ "$1" = diff ] || exit 0',
            'f="${@: -1}"; ns=none; prev=; for a in "$@"; do [ "$prev" = -n ] && ns="$a"; prev="$a"; done',
            'if grep -q "namespace: kube-system" "$f" && [ "$ns" != none ]; then echo "error: the namespace from the provided object \\"kube-system\\" does not match"; exit 2; fi',
            'echo "diffed $(grep -c "^kind:" "$f") ns=$ns"; exit 0'
        ].join('\n'), { mode: 0o755 })
        const script = driftScript([{ namespace: 'metrics-server', name: 'metrics-server' }]).replace(/HELM get manifest [^>]*>/, `cat "${unix(path.join(dir, 'manifest'))}" >`)
        const r = spawnSync(bash, ['-c', `export PATH="${unix(dir)}:$PATH"; ${script}`], { encoding: 'utf8' })
        assert.equal(r.status, 0, r.stderr)
        assert.match(r.stdout, /diffed 2 ns='?metrics-server'?/)
        assert.match(r.stdout, /diffed 1 ns=none/)
        assert.doesNotMatch(r.stdout, /does not match/)
        assert.match(r.stdout, /==KZRC:0==/)
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
