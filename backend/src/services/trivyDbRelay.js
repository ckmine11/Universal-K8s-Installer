// Trivy's CVE database delivered by KubeEZ (dbSource "kubeez-relay"), for networks where
// the cluster cannot download it from the registries at all — e.g. a firewall that breaks
// every TLS 1.3 connection (Go programs like Trivy speak TLS 1.3; prod: mirror.gcr.io and
// ghcr.io failed from pods and nodes, classic handshake or not, while curl with TLS 1.2
// worked). KubeEZ downloads the database (an OCI artifact) from its own network, checks
// its digest, keeps it a few hours, and serves it at a URL per cluster; the database
// server in the cluster fetches it with busybox wget (TLS 1.2) every 12 hours.
import fs from 'fs'
import path from 'path'
import { createHash, createHmac, timingSafeEqual } from 'crypto'
import { pipeline } from 'stream/promises'
import { Readable } from 'stream'
import { DATA_DIR } from '../utils/paths.js'
import { serverSecret } from '../utils/cryptoUtils.js'

const DIR = path.join(DATA_DIR, 'trivy-db')
const FILE = path.join(DIR, 'db.tar.gz')
const META = path.join(DIR, 'meta.json')
const MAX_AGE = 6 * 3600e3
const MAX_SIZE = 600 * 1024 * 1024
// the same artifact from two registries; the first that answers wins
const SOURCES = [
    { registry: 'ghcr.io', repo: 'aquasecurity/trivy-db', token: (repo) => `https://ghcr.io/token?service=ghcr.io&scope=repository:${repo}:pull` },
    { registry: 'mirror.gcr.io', repo: 'aquasec/trivy-db', token: null }
]
const LAYER = 'application/vnd.aquasec.trivy.db.layer.v1.tar+gzip'

let fetchImpl = (...a) => fetch(...a)
let inflight = null

const publicUrl = () => (process.env.KUBEEZ_PUBLIC_URL || process.env.FRONTEND_URL || '').replace(/\/+$/, '')
const secret = () => serverSecret('trivy-db')
const keyOf = (clusterId) => createHmac('sha256', secret()).update(`trivy-db:${clusterId}`).digest('hex').slice(0, 32)

/** The URL a cluster's database server downloads from (null: KubeEZ has no public address). */
export function relayUrl(clusterId) {
    const base = publicUrl()
    if (!base || !clusterId || !/^[A-Za-z0-9_-]{1,80}$/.test(clusterId)) return null
    return `${base}/api/trivy-db/${clusterId}.${keyOf(clusterId)}/db.tar.gz`
}
/** "<clusterId>.<key>" → the cluster id when the key is right, else null */
export function checkKey(param) {
    const m = /^([A-Za-z0-9_-]{1,80})\.([a-f0-9]{32})$/.exec(String(param || ''))
    if (!m) return null
    const a = Buffer.from(m[2]), b = Buffer.from(keyOf(m[1]))
    return a.length === b.length && timingSafeEqual(a, b) ? m[1] : null
}

export function status() {
    try { const m = JSON.parse(fs.readFileSync(META, 'utf8')); return fs.existsSync(FILE) ? m : null } catch { return null }
}

async function download() {
    const errors = []
    for (const src of SOURCES) {
        try {
            const headers = { Accept: 'application/vnd.oci.image.manifest.v1+json' }
            if (src.token) {
                const t = await fetchImpl(src.token(src.repo), { signal: AbortSignal.timeout(30e3) })
                if (!t.ok) throw new Error(`token: HTTP ${t.status}`)
                headers.Authorization = `Bearer ${(await t.json()).token}`
            }
            const m = await fetchImpl(`https://${src.registry}/v2/${src.repo}/manifests/2`, { headers, signal: AbortSignal.timeout(30e3) })
            if (!m.ok) throw new Error(`manifest: HTTP ${m.status}`)
            const layer = ((await m.json()).layers || []).find(l => l.mediaType === LAYER)
            if (!layer || !/^sha256:[a-f0-9]{64}$/.test(layer.digest) || !(layer.size > 0) || layer.size > MAX_SIZE) throw new Error('manifest: no database layer')
            const b = await fetchImpl(`https://${src.registry}/v2/${src.repo}/blobs/${layer.digest}`, { headers: { Authorization: headers.Authorization || '' }, redirect: 'follow', signal: AbortSignal.timeout(15 * 60e3) })
            if (!b.ok || !b.body) throw new Error(`download: HTTP ${b.status}`)
            fs.mkdirSync(DIR, { recursive: true })
            const tmp = `${FILE}.${process.pid}.tmp`
            const hash = createHash('sha256')
            let size = 0
            const body = Readable.fromWeb(b.body)
            body.on('data', (c) => { size += c.length; hash.update(c); if (size > MAX_SIZE) body.destroy(new Error('too large')) })
            await pipeline(body, fs.createWriteStream(tmp))
            if (`sha256:${hash.digest('hex')}` !== layer.digest || size !== layer.size) { fs.rmSync(tmp, { force: true }); throw new Error('download: the digest does not match') }
            fs.renameSync(tmp, FILE)
            const meta = { digest: layer.digest, size, source: `${src.registry}/${src.repo}:2`, at: new Date().toISOString() }
            fs.writeFileSync(META, JSON.stringify(meta))
            return meta
        } catch (e) { errors.push(`${src.registry}: ${e.message}`) }
    }
    throw new Error(`KubeEZ could not download the vulnerability database (${errors.join('; ')})`)
}

/** A copy not older than 6 hours (an older one is served while a new one downloads). */
export async function ensureFresh() {
    const s = status()
    const fresh = s && Date.now() - Date.parse(s.at) < MAX_AGE
    if (fresh) return s
    inflight ||= download().finally(() => { inflight = null })
    if (s) { inflight.catch(() => { }); return s }   // stale but usable
    return inflight
}
export const dbFile = () => FILE

// tests only
export const _test = { useFetch(fn) { fetchImpl = fn || ((...a) => fetch(...a)) }, reset() { inflight = null; fs.rmSync(DIR, { recursive: true, force: true }) } }
