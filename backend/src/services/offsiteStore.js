import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { encrypt, decrypt } from '../utils/cryptoUtils.js'
import { DATA_DIR } from '../utils/paths.js'
import { writeFileAtomicSync } from '../utils/atomicWrite.js'
import { readStoreSync } from '../utils/readStore.js'

// Offsite (S3 / MinIO) backup target — one per workspace (orgId).
// Secrets (access/secret key, bundle encryption key) are stored encrypted.
// The bundle encryption key is NEVER deleted (not even on disconnect): it is
// the only way to decrypt bundles that were already uploaded.
const FILE = path.join(DATA_DIR, 'offsite.json')

export const PROVIDERS = ['aws', 'minio', 'other']

class OffsiteStore {
    _read() {
        return readStoreSync(FILE)
    }

    _write(all) {
        fs.mkdirSync(DATA_DIR, { recursive: true })
        writeFileAtomicSync(FILE, JSON.stringify(all, null, 2))
    }

    /** Full record incl. decrypted secrets — backend use only. */
    get(orgId) {
        const r = this._read()[orgId]
        if (!r) return null
        return {
            ...r,
            accessKey: r.accessKey ? decrypt(r.accessKey) : '',
            secretKey: r.secretKey ? decrypt(r.secretKey) : '',
            encKey: r.encKey ? decrypt(r.encKey) : '',
            prevKeys: (r.prevKeys || []).map(k => decrypt(k.key))
        }
    }

    /** Connected target (or null) with secrets — what the node needs. */
    getConnected(orgId) {
        const r = this.get(orgId)
        return r?.connected ? r : null
    }

    /** Safe view for the UI: no secrets. */
    publicView(orgId) {
        const r = this.get(orgId)
        if (!r) return { connected: false }
        return {
            connected: !!r.connected,
            provider: r.provider,
            endpoint: r.endpoint,
            region: r.region || '',
            bucket: r.bucket,
            prefix: r.prefix || '',
            insecureTls: !!r.insecureTls,
            accessKeyHint: r.accessKey ? `••••${r.accessKey.slice(-4)}` : '',
            connectedAt: r.connectedAt || null,
            hasRecoveryKey: !!r.encKey,
            keySource: r.keySource || 'kubeez',          // 'kubeez' (generated) | 'customer' (brought by the customer)
            keySetAt: r.keySetAt || r.connectedAt || null,
            previousKeys: (r.prevKeys || []).length,
            lastSync: r.lastSync || {}
        }
    }

    /**
     * Bring your own key / rotate: new bundles use the new key; earlier keys
     * stay (encrypted) so older bundles can still be restored.
     * key = null → KubeEZ generates one. Returns the key once.
     */
    setKey(orgId, key, by) {
        const all = this._read()
        const r = all[orgId]
        if (!r) throw Object.assign(new Error('Connect offsite storage first.'), { status: 400 })
        const own = key != null && String(key).trim() !== ''
        const k = own ? String(key).trim() : crypto.randomBytes(32).toString('hex')
        if (own && (k.length < 32 || !/^[\x21-\x7e]+$/.test(k) || new Set(k).size < 10)) {
            throw Object.assign(new Error('Use at least 32 random characters without spaces — e.g. the output of: openssl rand -hex 32'), { status: 400 })
        }
        if (r.encKey && decrypt(r.encKey) === k) throw Object.assign(new Error('That is the key in use already.'), { status: 400 })
        if (r.encKey) r.prevKeys = [{ key: r.encKey, until: new Date().toISOString() }, ...(r.prevKeys || [])].slice(0, 10)
        r.encKey = encrypt(k)
        r.keySource = own ? 'customer' : 'kubeez'
        r.keySetAt = new Date().toISOString()
        r.keySetBy = by || null
        this._write(all)
        return { recoveryKey: k, keySource: r.keySource }
    }

    /**
     * Save a tested connection. Returns { recoveryKey } when a new bundle
     * encryption key was generated (first connect) — shown to the user once.
     */
    connect(orgId, cfg) {
        const all = this._read()
        const prev = all[orgId] || {}
        let recoveryKey = null
        let encKey = prev.encKey
        if (!encKey) {
            recoveryKey = crypto.randomBytes(32).toString('hex')
            encKey = encrypt(recoveryKey)
        }
        all[orgId] = {
            provider: cfg.provider,
            endpoint: cfg.endpoint,
            region: cfg.region || '',
            bucket: cfg.bucket,
            prefix: cfg.prefix || '',
            insecureTls: !!cfg.insecureTls,
            accessKey: encrypt(cfg.accessKey),
            secretKey: encrypt(cfg.secretKey),
            encKey,
            // keep the key history (older bundles) and who brought the key
            prevKeys: prev.prevKeys || [],
            keySource: prev.keySource || 'kubeez',
            keySetAt: prev.keySetAt || new Date().toISOString(),
            keySetBy: prev.keySetBy || null,
            connected: true,
            connectedAt: new Date().toISOString(),
            lastSync: prev.lastSync || {}
        }
        this._write(all)
        return { recoveryKey }
    }

    disconnect(orgId) {
        const all = this._read()
        if (!all[orgId]) return
        // Drop the storage credentials, keep the encryption key for old bundles
        all[orgId] = { ...all[orgId], connected: false, accessKey: '', secretKey: '' }
        this._write(all)
    }

    recordSync(orgId, clusterId, result) {
        const all = this._read()
        if (!all[orgId]) return
        const { ok, code, error, uploaded, deleted, total } = result || {}
        all[orgId].lastSync = {
            ...(all[orgId].lastSync || {}),
            [clusterId]: { ok: !!ok, code, error, uploaded, deleted, total, at: new Date().toISOString() }
        }
        this._write(all)
    }
}

export const offsiteStore = new OffsiteStore()
