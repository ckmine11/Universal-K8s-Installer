// SSH host keys KubeEZ trusts (like ~/.ssh/known_hosts): the first connection to a
// node records its key's fingerprint, every later one must show the same key —
// otherwise the connection is refused before any password or key is sent, so a
// machine in the middle cannot pose as the node and collect its login.
//
// Per workspace (two workspaces may both have a 192.168.1.10), per address and port.
// A reinstalled node has a new key: an admin trusts it again (POST /api/nodes/host-keys/forget,
// or "Trust the new key" where the error is shown); deleting a cluster forgets its nodes.
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { DATA_DIR } from '../utils/paths.js'
import { writeFileAtomicSync } from '../utils/atomicWrite.js'

const FILE = path.join(DATA_DIR, 'known-hosts.json')
const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) } catch { return {} } }
const write = (all) => { fs.mkdirSync(DATA_DIR, { recursive: true }); writeFileAtomicSync(FILE, JSON.stringify(all, null, 1), { mode: 0o600 }) }

/** OpenSSH-style fingerprint of a raw host key: SHA256:<base64, no padding> */
export const fingerprint = (key) => `SHA256:${crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`

const scopeOf = (node) => String(node?.orgId || node?.ownerId || '_')
const keyOf = (node) => `${scopeOf(node)}|${node?.ip || node?.host}:${Number(node?.port) || 22}`

export const knownHosts = {
    get(node) { return read()[keyOf(node)]?.fp || null },

    /** fp seen for node → 'new' (now trusted) | 'ok' | 'changed' */
    check(node, fp) {
        const all = read(), k = keyOf(node), known = all[k]?.fp
        if (!known) { all[k] = { fp, at: new Date().toISOString() }; write(all); return 'new' }
        return known === fp ? 'ok' : 'changed'
    },

    /** Forget a node's key (it was reinstalled, or its cluster is gone). → true when one was known */
    forget(node) {
        const all = read(), k = keyOf(node)
        if (!all[k]) return false
        delete all[k]; write(all); return true
    },

    /**
     * For ssh2 / node-ssh connect options: { hostVerifier, fail(err) }. hostVerifier checks the
     * key; fail(err) turns the library's "verification failed" into a clear HOST_KEY_CHANGED error.
     */
    verifier(node) {
        const state = {}
        return {
            hostVerifier: (key) => {
                state.fp = fingerprint(key)
                const r = this.check(node, state.fp)
                if (r === 'changed') state.changed = { known: this.get(node), seen: state.fp }
                return r !== 'changed'
            },
            fail: (err) => (state.changed ? hostKeyChanged(node, state.changed) : err),
        }
    },

    /** The fingerprint a Gateway Agent saw (it verified against what we sent): trust it when new. */
    fromAgent(node, fp) {
        if (!fp || typeof fp !== 'string' || !/^SHA256:[A-Za-z0-9+/]{43}$/.test(fp)) return null
        return this.check(node, fp)
    },
}

export function hostKeyChanged(node, { known, seen } = {}) {
    const where = `${node?.ip || node?.host}${Number(node?.port) && Number(node.port) !== 22 ? `:${node.port}` : ''}`
    return Object.assign(new Error(
        `The SSH host key of ${where} has changed (KubeEZ trusts ${known || 'another key'}, the server showed ${seen || 'a different one'}). ` +
        `KubeEZ did not send the password or key. If this server was reinstalled, an admin can trust its new key (Trust the new key); ` +
        `if not, someone may be intercepting the connection — check the network before you trust it.`
    ), { code: 'HOST_KEY_CHANGED', status: 409, ip: node?.ip || node?.host, port: Number(node?.port) || 22, known, seen })
}
