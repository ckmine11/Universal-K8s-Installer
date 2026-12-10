// kubectl for each connected cluster's Kubernetes version.
//
// kubectl is supported within one minor version of the API server (Kubernetes'
// version skew policy). The image brings one kubectl; a connected cluster further
// away gets the kubectl of its own minor — its newest patch, downloaded once from
// dl.k8s.io and checked against the official SHA-256 — so a cluster on a Kubernetes
// version newer (or older) than this KubeEZ build is still driven by a matching
// kubectl, without rebuilding KubeEZ. Air-gapped, or a download that fails: the
// image's kubectl, and the log says why.
//
// Linux only (the Docker image); elsewhere (development) the kubectl found is used.
import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { createHash } from 'crypto'

const ARCH = { x64: 'amd64', arm64: 'arm64', arm: 'arm', s390x: 's390x', ppc64: 'ppc64le' }
const MAX_BYTES = 200 << 20
const minorOf = (v) => { const m = /^v?1\.(\d+)/.exec(String(v || '').trim()); return m ? Number(m[1]) : null }

async function defaultFetch(url) {
    const r = await fetch(url, { signal: AbortSignal.timeout(180_000), headers: { 'user-agent': 'KubeEZ kubectl download' } })
    if (!r.ok) throw new Error(`HTTP ${r.status} from ${url}`)
    const len = Number(r.headers.get('content-length') || 0)
    if (len > MAX_BYTES) throw new Error(`${url} is too large`)
    return Buffer.from(await r.arrayBuffer())
}

function clientMinor(bin) {
    return new Promise((resolve) => {
        execFile(bin, ['version', '--client', '-o', 'json'], { timeout: 15000 }, (err, stdout) => {
            if (err) return resolve(null)
            try { resolve(Number(JSON.parse(stdout).clientVersion.minor.replace(/\D/g, ''))) } catch { resolve(null) }
        })
    })
}

/**
 * opts (tests): bundled — the image's kubectl; cacheDir; fetchImpl(url) → Buffer;
 * platform, arch; bundledMinor (skip asking the binary); patchFor(minor) → '1.36.8' | null;
 * enabled (false: never download); log(msg).
 */
export function createKubectlResolver(opts = {}) {
    const bundled = opts.bundled || process.env.KUBEEZ_KUBECTL || '/usr/local/bin/kubectl'
    const cacheDir = opts.cacheDir || process.env.KUBEEZ_KUBECTL_CACHE || '/var/cache/kubeez/kubectl'
    const fetchImpl = opts.fetchImpl || defaultFetch
    const platform = opts.platform || process.platform
    const arch = ARCH[opts.arch || process.arch]
    const enabled = opts.enabled ?? (process.env.KUBEEZ_KUBECTL_DOWNLOAD !== 'off')
    const log = opts.log || ((m) => console.log(`[kubectl] ${m}`))
    const patchFor = opts.patchFor || (async (minor) => {
        try { const { k8sReleases } = await import('./k8sReleases.js'); return k8sReleases._read().patches?.[`1.${minor}`] || null } catch { return null }
    })
    let bundledMinor = opts.bundledMinor != null ? Promise.resolve(opts.bundledMinor) : null
    const inflight = new Map()      // version → Promise<path>
    const failedAt = new Map()      // version → time of the last failed download (retry after an hour)

    async function download(version) {
        const dir = path.join(cacheDir, `v${version}`)
        const bin = path.join(dir, 'kubectl')
        if (fs.existsSync(bin)) return bin
        const url = `https://dl.k8s.io/release/v${version}/bin/linux/${arch}/kubectl`
        log(`downloading kubectl v${version} for clusters on Kubernetes 1.${minorOf(version)} (${url})`)
        const [body, shaText] = await Promise.all([fetchImpl(url), fetchImpl(`${url}.sha256`)])
        const want = String(shaText).trim().split(/\s+/)[0].toLowerCase()
        const got = createHash('sha256').update(body).digest('hex')
        if (!/^[0-9a-f]{64}$/.test(want) || got !== want) throw new Error(`kubectl v${version}: SHA-256 ${got} is not the official ${want || '(none)'} — not used`)
        // readable and runnable by the sandbox users, writable by KubeEZ only
        fs.mkdirSync(dir, { recursive: true, mode: 0o755 })
        for (let d = dir; d.startsWith(cacheDir) && d !== path.dirname(cacheDir); d = path.dirname(d)) { try { fs.chmodSync(d, 0o755) } catch { } }
        const tmp = `${bin}.${process.pid}.tmp`
        fs.writeFileSync(tmp, body, { mode: 0o755 })
        fs.chmodSync(tmp, 0o755)
        fs.renameSync(tmp, bin)
        log(`kubectl v${version} ready (${(body.length / 1048576).toFixed(0)} MB, SHA-256 checked)`)
        return bin
    }

    /** The kubectl to use with a cluster on Kubernetes `clusterVersion` (path). */
    return async function kubectlFor(clusterVersion) {
        const want = minorOf(clusterVersion)
        if (want == null || platform !== 'linux' || !arch || !enabled) return bundled
        bundledMinor ||= clientMinor(bundled)
        const have = await bundledMinor
        if (have != null && Math.abs(have - want) <= 1) return bundled
        const version = (await patchFor(want)) || `1.${want}.0`
        if (minorOf(version) !== want) return bundled
        const cached = path.join(cacheDir, `v${version}`, 'kubectl')
        if (fs.existsSync(cached)) return cached
        if (Date.now() - (failedAt.get(version) || 0) < 3600e3) return bundled
        if (!inflight.has(version)) {
            inflight.set(version, download(version).catch((e) => {
                failedAt.set(version, Date.now())
                log(`could not get kubectl v${version} (${e.message}) — using the image's kubectl${have != null ? ` 1.${have}` : ''}, outside the supported skew for Kubernetes 1.${want}`)
                return bundled
            }).finally(() => inflight.delete(version)))
        }
        return inflight.get(version)
    }
}

export const kubectlFor = createKubectlResolver()

/** At start: fetch what the connected clusters will need, in the background. */
export async function warmKubectl() {
    try {
        const { clusterStore } = await import('./clusterStore.js')
        const versions = new Set((await clusterStore.getClusters()).filter(c => c.access?.mode && c.k8sVersion).map(c => c.k8sVersion))
        for (const v of versions) await kubectlFor(v)
    } catch (e) { console.warn('[kubectl] warm-up:', e.message) }
}
