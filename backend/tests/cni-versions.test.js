// The network plugin script (install-network-plugin.sh) with stand-ins for kubectl,
// curl, sha256sum and systemctl: which Calico each Kubernetes version gets, that the
// pick is one Calico tests with that version, how an upgrade walks Calico one release
// at a time, Flannel's pin, and that a changed manifest is never applied.
// Real clusters: tests/e2e/e2e.sh install / upgrade with CNI=calico or CNI=flannel.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/automation/install-network-plugin.sh')
const SRC = fs.readFileSync(SCRIPT, 'utf8')
const hasBash = spawnSync('bash', ['-c', 'command -v sha256sum >/dev/null && echo ok'], { encoding: 'utf8' }).stdout?.trim() === 'ok' && process.platform !== 'win32'
const skip = hasBash ? false : 'needs bash and coreutils (Linux)'

// Calico's own "We test Calico v3.x against the following Kubernetes versions" (docs.tigera.io)
const CALICO_TESTED = { 28: [27, 30], 29: [29, 32], 30: [31, 35], 31: [32, 35], 32: [34, 36], 33: [35, 37] }
const SHAS = Object.fromEntries([...SRC.matchAll(/^\s+(v3\.\d+\.\d+)\) echo ([0-9a-f]{64})/gm)].map(m => [m[1], m[2]]))
const FLANNEL = { version: /FLANNEL_VERSION=(\S+)/.exec(SRC)[1], sha: /FLANNEL_SHA=([0-9a-f]{64})/.exec(SRC)[1] }

/** A fake node: a cluster with Calico/Flannel at some version, and the tools the script calls. */
function fakeNode({ calico = null, flannel = null, flannelInKubeSystem = false, serverMinor = 35, tamper = false } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kz-cni-'))
    const bin = path.join(dir, 'bin'); fs.mkdirSync(bin)
    const state = path.join(dir, 'state'); fs.mkdirSync(state)
    if (calico) fs.writeFileSync(path.join(state, 'calico'), calico)
    if (flannel) fs.writeFileSync(path.join(state, 'flannel'), flannel)
    if (flannelInKubeSystem) fs.writeFileSync(path.join(state, 'flannel-ks'), '1')
    fs.writeFileSync(path.join(dir, 'applied'), '')
    // the hashes a real download would have: the pinned ones (or a different one: tampered)
    const known = { ...SHAS }
    const sh = (name, body) => { fs.writeFileSync(path.join(bin, name), `#!/bin/bash\nS="${state}"\n${body}\n`, { mode: 0o755 }) }
    sh('curl', `out=""; url=""; while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2;; -*) shift;; *) url="$1"; shift;; esac; done
printf 'url: %s\\n# - name: CALICO_IPV4POOL_CIDR\\n#   value: "192.168.0.0/16"\\n"Network": "10.244.0.0/16"\\n' "$url" > "$out"`)
    sh('sha256sum', `url=$(sed -n 's/^url: //p' "$1")
v=$(echo "$url" | sed -nE 's#.*/calico/(v3\\.[0-9]+\\.[0-9]+)/.*#\\1#p')
case "$url" in
${Object.entries(known).map(([v, h]) => `  *"/calico/${v}/"*) h=${tamper ? '0'.repeat(64) : h} ;;`).join('\n')}
  *flannel*) h=${tamper ? '0'.repeat(64) : FLANNEL.sha} ;;
  *) h=unknown ;;
esac
echo "$h  $1"`)
    sh('systemctl', 'exit 0')
    sh('kubectl', `args="$*"
case "$args" in
  *"get --raw /version"*) echo '{"gitVersion": "v1.${serverMinor}.2"}' ;;
  *"taint"*) exit 0 ;;
  *"-n kube-system get ds calico-node -o jsonpath"*) [ -f "$S/calico" ] && echo "quay.io/calico/node:$(cat "$S/calico")"; [ -f "$S/calico" ] ;;
  *"-n kube-system get ds calico-node"*) [ -f "$S/calico" ] ;;
  *"-n kube-flannel get ds kube-flannel-ds -o jsonpath"*) [ -f "$S/flannel" ] && echo "ghcr.io/flannel-io/flannel:$(cat "$S/flannel")"; [ -f "$S/flannel" ] ;;
  *"-n kube-flannel get ds kube-flannel-ds"*) [ -f "$S/flannel" ] ;;
  *"-n kube-system get ds kube-flannel-ds"*) [ -f "$S/flannel-ks" ] ;;
  *"-n kube-system delete ds kube-flannel-ds"*) rm -f "$S/flannel-ks"; echo "deleted-kube-system-flannel" >> "${dir}/applied" ;;
  *"apply --server-side --force-conflicts -f"*)
     f="\${@: -1}"; url=$(sed -n 's/^url: //p' "$f")
     case "$url" in *flannel*) cidr=$(grep -oE '"Network": "[0-9./]+"' "$f") ;; *) cidr=$(grep -oE 'value: "[0-9./]+"' "$f") ;; esac
     echo "$url $cidr" >> "${dir}/applied"
     v=$(echo "$url" | sed -nE 's#.*/calico/(v3\\.[0-9]+\\.[0-9]+)/.*#\\1#p'); [ -n "$v" ] && echo "$v" > "$S/calico"
     v=$(echo "$url" | sed -nE 's#.*/flannel/(v[0-9.]+)/.*#\\1#p'); [ -n "$v" ] && echo "$v" > "$S/flannel"
     echo "daemonset.apps/x serverside-applied" ;;
  *"rollout status"*) exit 0 ;;
  *"get pods"*) exit 0 ;;
  *) exit 0 ;;
esac`)
    const run = (...args) => {
        const r = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } })
        const applied = fs.readFileSync(path.join(dir, 'applied'), 'utf8').trim().split('\n').filter(Boolean)
        return { code: r.status, out: r.stdout + r.stderr, applied, calicoApplied: applied.map(l => /\/calico\/(v3\.\d+\.\d+)\//.exec(l)?.[1]).filter(Boolean) }
    }
    return { run, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) }
}

describe('network plugin versions', { skip }, () => {
    test('every Kubernetes version KubeEZ installs gets a Calico that Calico tests with it', () => {
        for (let m = 27; m <= 37; m++) {
            const n = fakeNode()
            try {
                const r = n.run('calico', '192.168.0.0/16', `1.${m}.0`, 'install')
                assert.equal(r.code, 0, r.out)
                assert.equal(r.calicoApplied.length, 1, `1.${m}: ${r.out}`)
                const rel = Number(r.calicoApplied[0].split('.')[1])
                const [lo, hi] = CALICO_TESTED[rel]
                assert.ok(m >= lo && m <= hi, `Kubernetes 1.${m} got Calico ${r.calicoApplied[0]}, tested with 1.${lo}–1.${hi}`)
                assert.match(r.applied[0], /value: "192\.168\.0\.0\/16"/, 'the cluster\'s pod CIDR is set')
            } finally { n.cleanup() }
        }
    })

    test('each step of a Kubernetes upgrade keeps a tested Calico: the old one on the new version, then the new one', () => {
        for (let m = 27; m < 37; m++) {
            const pick = (minor) => { const n = fakeNode(); try { return Number(n.run('calico', '192.168.0.0/16', `1.${minor}.0`, 'install').calicoApplied[0].split('.')[1]) } finally { n.cleanup() } }
            const before = pick(m), after = pick(m + 1)
            const [lo, hi] = CALICO_TESTED[before]
            assert.ok(m + 1 >= lo && m + 1 <= hi, `between the Kubernetes upgrade to 1.${m + 1} and the Calico upgrade, Calico 3.${before} runs on 1.${m + 1} (tested 1.${lo}–1.${hi})`)
            assert.ok(after - before <= 1, `1.${m} → 1.${m + 1} moves Calico one release at most (3.${before} → 3.${after})`)
        }
    })

    test('upgrade: a cluster on the old Calico 3.28.0 climbs one release at a time to the one for its Kubernetes', () => {
        const n = fakeNode({ calico: 'v3.28.0' })
        try {
            const r = n.run('calico', '192.168.0.0/16', '1.37.0', 'upgrade')
            assert.equal(r.code, 0, r.out)
            assert.deepEqual(r.calicoApplied, ['v3.28.5', 'v3.29.7', 'v3.30.7', 'v3.31.7', 'v3.32.4', 'v3.33.1'])
        } finally { n.cleanup() }
    })

    test('upgrade: one release when Kubernetes moves into the next Calico; nothing when current; a newer Calico is kept', () => {
        let n = fakeNode({ calico: 'v3.32.4' })
        try { assert.deepEqual(n.run('calico', '192.168.0.0/16', '1.35.0', 'upgrade').calicoApplied, ['v3.33.1']) } finally { n.cleanup() }
        n = fakeNode({ calico: 'v3.33.1' })
        try { const r = n.run('calico', '192.168.0.0/16', '1.36.0', 'upgrade'); assert.deepEqual(r.calicoApplied, []); assert.match(r.out, /already the one/) } finally { n.cleanup() }
        n = fakeNode({ calico: 'v3.34.0' })
        try { const r = n.run('calico', '192.168.0.0/16', '1.37.0', 'upgrade'); assert.deepEqual(r.calicoApplied, []); assert.match(r.out, /newer .* kept/) } finally { n.cleanup() }
    })

    test('a Kubernetes newer than the table: the newest Calico, and the log says it is untested', () => {
        const n = fakeNode()
        try {
            const r = n.run('calico', '192.168.0.0/16', '1.39.0', 'install')
            assert.equal(r.code, 0, r.out)
            assert.deepEqual(r.calicoApplied, ['v3.33.1'])
            assert.match(r.out, /newer than the Calico releases this KubeEZ knows/)
        } finally { n.cleanup() }
    })

    test('Flannel: the pinned release on install; an upgrade brings an older one to it; old kube-system Flannel removed first', () => {
        let n = fakeNode()
        try {
            const r = n.run('flannel', '10.244.0.0/16', '1.30.0', 'install')
            assert.equal(r.code, 0, r.out)
            assert.equal(r.applied.length, 1)
            assert.match(r.applied[0], new RegExp(`flannel/${FLANNEL.version.replace(/\./g, '\\.')}/Documentation/kube-flannel\\.yml "Network": "10\\.244\\.0\\.0/16"`))
        } finally { n.cleanup() }
        n = fakeNode({ flannel: 'v0.25.1', flannelInKubeSystem: true })
        try {
            const r = n.run('flannel', '10.244.0.0/16', '1.36.0', 'upgrade')
            assert.equal(r.code, 0, r.out)
            assert.equal(r.applied[0], 'deleted-kube-system-flannel')
            assert.match(r.applied[1], /flannel\/v0\.28\.11\//)
        } finally { n.cleanup() }
        n = fakeNode({ flannel: FLANNEL.version })
        try { const r = n.run('flannel', '10.244.0.0/16', '1.36.0', 'upgrade'); assert.deepEqual(r.applied, []); assert.match(r.out, /already current/) } finally { n.cleanup() }
    })

    test('auto: an upgrade finds the plugin the cluster runs', () => {
        let n = fakeNode({ calico: 'v3.31.7' })
        try { assert.deepEqual(n.run('auto', '192.168.0.0/16', '1.34.0', 'upgrade').calicoApplied, ['v3.32.4']) } finally { n.cleanup() }
        n = fakeNode({ flannel: 'v0.26.0' })
        try { assert.match(n.run('auto', '10.244.0.0/16', '1.34.0', 'upgrade').applied.join('\n'), /flannel\/v0\.28\.11/) } finally { n.cleanup() }
        n = fakeNode()
        try { const r = n.run('auto', '10.244.0.0/16', '1.34.0', 'upgrade'); assert.equal(r.code, 0); assert.match(r.out, /nothing to upgrade/) } finally { n.cleanup() }
    })

    test('install does nothing when a plugin already runs', () => {
        const n = fakeNode({ calico: 'v3.33.1' })
        try { const r = n.run('calico', '192.168.0.0/16', '1.36.0', 'install'); assert.equal(r.code, 0); assert.deepEqual(r.applied, []) } finally { n.cleanup() }
    })

    test('a manifest that is not the pinned file is refused and never applied', () => {
        for (const plugin of ['calico', 'flannel']) {
            const n = fakeNode({ tamper: true })
            try {
                const r = n.run(plugin, '10.244.0.0/16', '1.36.0', 'install')
                assert.notEqual(r.code, 0)
                assert.match(r.out, /KUBEEZ_FAIL\|CNI_CHECKSUM\|/)
                assert.deepEqual(r.applied, [], `${plugin}: nothing applied`)
            } finally { n.cleanup() }
        }
    })

    test('the table pins a SHA-256 for every Calico release it uses', () => {
        const chain = /CALICO_CHAIN="([^"]+)"/.exec(SRC)[1].split(/\s+/)
        assert.deepEqual(Object.keys(SHAS).sort(), [...chain].sort())
        for (const v of chain) assert.ok(CALICO_TESTED[Number(v.split('.')[1])], `${v} has a tested range in this test`)
    })
})
