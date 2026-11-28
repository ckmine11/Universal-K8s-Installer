import fs from 'fs'
import path from 'path'
import { DATA_DIR } from '../utils/paths.js'
import { writeFileAtomicSync } from '../utils/atomicWrite.js'

// Kubernetes releases: which minor versions KubeEZ offers and the newest patch
// of each. KubeEZ ships knowing 1.27–1.37; every 12 hours it asks upstream
// (dl.k8s.io stable-1.N.txt, and the pkgs.k8s.io repository the scripts install
// from) for newer releases, so a new Kubernetes version can be installed and
// upgraded to as soon as it is out — without updating KubeEZ. Patches matter for
// upgrades: an upgrade installs that exact version, so the newest patch of the
// target minor (with its security fixes) is offered, not x.y.0.
export const OLDEST_MINOR = 27
export const BUILTIN_LATEST_MINOR = 37
const FILE = path.join(DATA_DIR, 'k8s-releases.json')
const EVERY_MS = 12 * 3600e3
const LOOKAHEAD = 2           // newer minors probed per check
const FETCH_TIMEOUT_MS = 10_000

const parse = (v) => { const m = /^v?1\.(\d+)\.(\d+)$/.exec(String(v || '').trim()); return m ? { minor: +m[1], patch: +m[2] } : null }

async function defaultFetch(url) {
    const r = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { 'user-agent': 'KubeEZ Kubernetes release check' } })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return r.text()
}

class K8sReleases {
    constructor() { this.data = null; this.timer = null }
    _read() {
        if (!this.data) { try { this.data = JSON.parse(fs.readFileSync(FILE, 'utf8')) } catch { this.data = {} } }
        return this.data
    }
    _write(d) { this.data = d; fs.mkdirSync(DATA_DIR, { recursive: true }); writeFileAtomicSync(FILE, JSON.stringify(d, null, 2)) }

    /** The newest released minor: the built-in one, or a newer one found upstream. */
    latestMinor() { return Math.max(BUILTIN_LATEST_MINOR, this._read().newestMinor || 0) }

    /** Newest → oldest: { value, minor, label, latest (newest patch or null), status, badge, isNew } */
    versions() {
        const d = this._read(), newest = this.latestMinor()
        const out = []
        for (let m = newest; m >= OLDEST_MINOR; m--) {
            out.push({
                value: `1.${m}.0`, minor: m, label: `v1.${m}`, latest: d.patches?.[`1.${m}`] || null,
                status: newest - m <= 2 ? 'supported' : 'eol',          // upstream supports the newest three
                badge: m === newest ? 'Latest' : m === newest - 2 ? 'Stable' : '',
                isNew: m > BUILTIN_LATEST_MINOR                          // found upstream after this KubeEZ was released
            })
        }
        return out
    }

    /**
     * What a cluster on `current` may upgrade to: the next minor (newest patch)
     * and a newer patch of its own minor — [{ version, kind: 'minor' | 'patch' }],
     * the recommended one first. kubeadm moves one minor at a time.
     */
    upgradeOptions(current) {
        const cur = parse(current)
        if (!cur) return []
        const d = this._read(), out = []
        if (cur.minor < this.latestMinor()) out.push({ version: d.patches?.[`1.${cur.minor + 1}`] || `1.${cur.minor + 1}.0`, kind: 'minor' })
        const same = parse(d.patches?.[`1.${cur.minor}`])
        if (same && same.patch > cur.patch) out.push({ version: `1.${cur.minor}.${same.patch}`, kind: 'patch' })
        return out
    }

    /** Ask upstream. Keeps what it knew when upstream cannot be reached (air-gapped servers). */
    async checkNow(fetchText = defaultFetch) {
        const d = this._read()
        const patches = { ...(d.patches || {}) }
        let newest = this.latestMinor(), reached = 0
        const stable = async (m) => {
            try { const v = parse(await fetchText(`https://dl.k8s.io/release/stable-1.${m}.txt`)); reached++; return v?.minor === m ? `1.${m}.${v.patch}` : null } catch { return null }
        }
        const packaged = async (m) => { try { await fetchText(`https://pkgs.k8s.io/core:/stable:/v1.${m}/deb/Release`); return true } catch { return false } }
        for (let m = OLDEST_MINOR; m <= newest; m++) { const v = await stable(m); if (v) patches[`1.${m}`] = v }
        // a newer minor counts once it has a final release (no -rc / -beta) and its packages
        for (let m = newest + 1; m <= newest + LOOKAHEAD; m++) {
            const v = await stable(m)
            if (!v || !(await packaged(m))) break
            patches[`1.${m}`] = v; newest = m
        }
        const next = { ...d, patches, newestMinor: newest, checkedAt: new Date().toISOString(), error: reached ? null : 'dl.k8s.io could not be reached' }
        this._write(next)
        return next
    }

    /** Alert once per cluster and target version (Alerts → "New Kubernetes version"). */
    async announce() {
        const [{ clusterStore }, { notifier }] = await Promise.all([import('./clusterStore.js'), import('./notifier.js')])
        const d = this._read()
        const notified = { ...(d.notified || {}) }
        let sent = 0
        for (const c of await clusterStore.getClusters()) {
            // KubeEZ upgrades the clusters it installed; connected ones use their own tooling
            if (!c.orgId || c.access?.mode || c.simulationMode || (c.status === 'failed' && c.mode === 'install')) continue
            const best = this.upgradeOptions(c.k8sVersion)[0]
            if (!best) continue
            const key = `${c.id}|${best.version}`
            if (notified[key]) continue
            notified[key] = new Date().toISOString()
            const name = c.clusterName || c.id
            notifier.emit(c.orgId, {
                type: 'k8s_update', severity: 'info', key: `k8s-update|${key}`,
                title: best.kind === 'minor' ? `Kubernetes ${best.version} is available for ${name}` : `Kubernetes ${best.version} (fixes) is available for ${name}`,
                text: `${name} runs Kubernetes ${c.k8sVersion}. ${best.kind === 'minor' ? `${best.version} is the next version (one minor at a time).` : `${best.version} is the newest patch of 1.${parse(best.version).minor} — bug and security fixes.`} Open the cluster and click Upgrade — KubeEZ takes an etcd snapshot first.`,
                clusterId: c.id, clusterName: c.clusterName, link: `/cluster/${c.id}`
            })
            sent++
        }
        if (sent) this._write({ ...this._read(), notified })
        return sent
    }

    start() {
        if (this.timer) return
        const tick = () => this.checkNow().then(() => this.announce()).catch(e => console.warn('[K8sReleases] check failed:', e.message))
        setTimeout(tick, 90e3).unref?.()
        this.timer = setInterval(tick, EVERY_MS)
        this.timer.unref?.()
    }
}

export const k8sReleases = new K8sReleases()
