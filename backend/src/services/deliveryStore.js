import fs from 'fs'
import path from 'path'
import { randomBytes } from 'crypto'
import { DATA_DIR } from '../utils/paths.js'
import { writeFileAtomicSync } from '../utils/atomicWrite.js'
import { encrypt, decrypt } from '../utils/cryptoUtils.js'
import { readStoreSync } from '../utils/readStore.js'
import { PROVIDERS as GIT_PROVIDERS } from './gitPromote.js'

// Delivery settings per workspace (orgId):
//   environments  name → a namespace on a cluster (dev / staging / prod…);
//                 a protected one needs a second person for every deploy
//   repos         Helm chart repositories the team may deploy from (https or
//                 oci://); a password is kept encrypted and never sent back
//   freezes       change freezes: no deploys, rollbacks or GitOps syncs on
//                 the clusters they cover until they end (admins may override)
const FILE = path.join(DATA_DIR, 'delivery.json')
const bad = (m) => { throw Object.assign(new Error(m), { status: 400 }) }
const id = () => randomBytes(6).toString('hex')

export const ENV_NAME = /^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$/
export const NAMESPACE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/
const REPO_NAME = /^[a-z0-9]([a-z0-9-]{0,40}[a-z0-9])?$/
const MAX = { environments: 100, repos: 50, freezes: 100 }

/** A chart repository address: https://… (index.yaml) or oci://… — never with user:password in it. */
export function cleanRepoUrl(url) {
    const s = String(url || '').trim().replace(/\/+$/, '')
    let u
    try { u = new URL(s) } catch { throw bad('The repository address is not a valid URL') }
    if (!['https:', 'oci:'].includes(u.protocol)) throw bad('Use an https:// or oci:// repository address')
    if (u.username || u.password) throw bad('Put the user name and password in their own fields, not in the address')
    if (u.search || u.hash) throw bad('The repository address may not have ?query or #fragment')
    if (s.length > 300) throw bad('The repository address is too long')
    return s
}

// A saved password goes only to the host it was entered for: pointing the entry at
// another one needs the password again (else an edit could send it elsewhere).
const hostOf = (v) => { const s = String(v || '').trim().toLowerCase(); try { return new URL(/^[a-z]+:\/\//.test(s) ? s.replace(/^oci:/, 'https:') : `https://${s}`).host } catch { return s } }
function sameHost(saved, next, hasSecret, given, what) {
    if (hasSecret && !given && hostOf(saved) !== hostOf(next)) bad(`The address now points to ${hostOf(next)} — enter the ${what} again (the saved one is only sent to ${hostOf(saved)})`)
}

class DeliveryStore {
    // a damaged file is an error, never "no environments, no freezes": nothing would be protected any more
    _read() { return readStoreSync(FILE) }
    _write(all) { fs.mkdirSync(DATA_DIR, { recursive: true }); writeFileAtomicSync(FILE, JSON.stringify(all, null, 2)) }
    _org(all, orgId) {
        const o = all[orgId || '_'] ||= {}
        o.environments ||= []; o.repos ||= []; o.freezes ||= []; o.git ||= []; o.registries ||= []; o.hibernateSchedules ||= []; o.previews ||= []; o.chatDeploy ||= []; o.signingKeys ||= []
        return o
    }
    _edit(orgId, fn) { const all = this._read(); const o = this._org(all, orgId); const r = fn(o); this._write(all); return r }

    // ── environments ──
    environments(orgId) { return this._org(this._read(), orgId).environments.slice().sort((a, b) => a.name.localeCompare(b.name)) }
    environment(orgId, envId) { return this.environments(orgId).find(e => e.id === envId) || null }
    /** The environment a namespace on a cluster belongs to (if any). */
    environmentAt(orgId, clusterId, namespace) { return this.environments(orgId).find(e => e.clusterId === clusterId && e.namespace === namespace) || null }
    saveEnvironment(orgId, input, { clusterIds, by } = {}) {
        // an edit changes only what it names — a field left out (protected, a policy) stays as it is
        const prev = input?.id ? this.environment(orgId, input.id) : null
        if (prev) input = { ...prev, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) }
        const name = String(input?.name || '').trim().toLowerCase()
        if (!ENV_NAME.test(name)) throw bad('Name: lowercase letters, digits and dashes (e.g. prod, staging)')
        if (!clusterIds?.includes(input?.clusterId)) throw bad('Pick a cluster of this workspace')
        if (!NAMESPACE.test(String(input?.namespace || ''))) throw bad('Namespace is not a valid Kubernetes namespace')
        return this._edit(orgId, (o) => {
            const cur = input.id ? o.environments.find(e => e.id === input.id) : null
            if (input.id && !cur) throw Object.assign(new Error('Environment not found'), { status: 404 })
            if (o.environments.some(e => e.name === name && e.id !== input.id)) throw bad(`There is already an environment called ${name}`)
            if (o.environments.some(e => e.clusterId === input.clusterId && e.namespace === input.namespace && e.id !== input.id)) throw bad('That namespace on that cluster is already an environment')
            if (!cur && o.environments.length >= MAX.environments) throw bad(`A workspace can have up to ${MAX.environments} environments`)
            const cve = input.cvePolicy ?? cur?.cvePolicy ?? null
            const cvePolicy = cve && cve.mode !== 'off' ? { mode: ['warn', 'block'].includes(cve.mode) ? cve.mode : bad('CVE policy: off, warn or block'), severity: cve.severity === 'HIGH' ? 'HIGH' : 'CRITICAL' } : null
            // image signatures (cosign): warn or block images not signed with a workspace key
            const sig = input.signPolicy ?? cur?.signPolicy ?? null
            const signPolicy = sig && sig.mode !== 'off' ? { mode: ['warn', 'block'].includes(sig.mode) ? sig.mode : bad('Signature policy: off, warn or block') } : null
            const env = { id: cur?.id || id(), name, clusterId: input.clusterId, namespace: input.namespace, protected: !!input.protected, cvePolicy, signPolicy, autoRollback: ['ask', 'auto'].includes(input.autoRollback ?? cur?.autoRollback) ? (input.autoRollback ?? cur?.autoRollback) : 'off', updatedAt: new Date().toISOString(), updatedBy: by || null }
            if (cur) Object.assign(cur, env); else o.environments.push(env)
            return env
        })
    }
    removeEnvironment(orgId, envId) { return this._edit(orgId, (o) => { const n = o.environments.length; o.environments = o.environments.filter(e => e.id !== envId); o.chatDeploy = o.chatDeploy.filter(r => r.envId !== envId); return n !== o.environments.length }) }

    // ── chart repositories ──
    repos(orgId) { return this._org(this._read(), orgId).repos.map(r => ({ id: r.id, name: r.name, url: r.url, username: r.username || null, hasPassword: !!r.password })).sort((a, b) => a.name.localeCompare(b.name)) }
    repo(orgId, repoId) { return this.repos(orgId).find(r => r.id === repoId) || null }
    /** With the password (decrypted) — only for the helm command, never for the browser. */
    repoCredentials(orgId, repoId) {
        const r = this._org(this._read(), orgId).repos.find(x => x.id === repoId)
        if (!r) return null
        let password = null
        try { password = r.password ? decrypt(r.password) : null } catch { password = null }
        return { ...r, password }
    }
    saveRepo(orgId, input, { by } = {}) {
        const name = String(input?.name || '').trim().toLowerCase()
        if (!REPO_NAME.test(name)) throw bad('Name: lowercase letters, digits and dashes')
        const url = cleanRepoUrl(input?.url)
        const username = input?.username ? String(input.username).trim().slice(0, 120) : null
        if (username && !/^[\w.@+-]+$/.test(username)) throw bad('The user name has characters that are not allowed')
        return this._edit(orgId, (o) => {
            const cur = input.id ? o.repos.find(r => r.id === input.id) : null
            if (input.id && !cur) throw Object.assign(new Error('Repository not found'), { status: 404 })
            if (o.repos.some(r => r.name === name && r.id !== input.id)) throw bad(`There is already a repository called ${name}`)
            if (!cur && o.repos.length >= MAX.repos) throw bad(`A workspace can have up to ${MAX.repos} repositories`)
            // a password left empty on edit keeps the old one; clearPassword removes it
            sameHost(cur?.url, url, !!cur?.password, input.password || input.clearPassword, 'password')
            const password = input.password ? encrypt(String(input.password).slice(0, 500)) : input.clearPassword ? null : cur?.password || null
            const repo = { id: cur?.id || id(), name, url, username, password, updatedAt: new Date().toISOString(), updatedBy: by || null }
            if (cur) Object.assign(cur, repo); else o.repos.push(repo)
            return this.repos(orgId).find(r => r.id === repo.id) || { id: repo.id, name, url, username, hasPassword: !!password }
        })
    }
    removeRepo(orgId, repoId) { return this._edit(orgId, (o) => { const n = o.repos.length; o.repos = o.repos.filter(r => r.id !== repoId); return n !== o.repos.length }) }

    // ── change freezes ──
    freezes(orgId) { const now = Date.now(); return this._org(this._read(), orgId).freezes.filter(f => Date.parse(f.until) > now).sort((a, b) => a.from.localeCompare(b.from)) }
    /** The freeze that covers this cluster right now, or null. */
    activeFreeze(orgId, clusterId, now = Date.now()) {
        return this.freezes(orgId).find(f => Date.parse(f.from) <= now && Date.parse(f.until) > now && (!f.clusterIds?.length || f.clusterIds.includes(clusterId))) || null
    }
    saveFreeze(orgId, input, { clusterIds = [], by } = {}) {
        const from = Date.parse(input?.from), until = Date.parse(input?.until)
        if (Number.isNaN(from) || Number.isNaN(until)) throw bad('Give a start and an end time')
        if (until <= from) throw bad('The end must be after the start')
        if (until <= Date.now()) throw bad('That freeze has already ended')
        if (until - from > 31 * 86400e3) throw bad('A freeze can last up to 31 days')
        const reason = String(input?.reason || '').trim().slice(0, 200)
        if (reason.length < 3) throw bad('Say why (e.g. "Diwali sale", "year-end release")')
        const scope = Array.isArray(input?.clusterIds) ? [...new Set(input.clusterIds)] : []
        if (scope.some(c => !clusterIds.includes(c))) throw bad('Pick clusters of this workspace')
        return this._edit(orgId, (o) => {
            o.freezes = o.freezes.filter(f => Date.parse(f.until) > Date.now())
            if (o.freezes.length >= MAX.freezes) throw bad(`Up to ${MAX.freezes} freezes`)
            const f = { id: id(), from: new Date(from).toISOString(), until: new Date(until).toISOString(), reason, clusterIds: scope, createdAt: new Date().toISOString(), createdBy: by || null }
            o.freezes.push(f)
            return f
        })
    }
    removeFreeze(orgId, freezeId) { return this._edit(orgId, (o) => { const n = o.freezes.length; o.freezes = o.freezes.filter(f => f.id !== freezeId); return n !== o.freezes.length }) }

    // ── Git accounts (pull requests for promotions) ──
    gitAccounts(orgId) { return this._org(this._read(), orgId).git.map(g => ({ id: g.id, name: g.name, provider: g.provider || 'github', apiUrl: g.apiUrl, username: g.username || null, hasToken: !!g.token })) }
    gitAccountCredentials(orgId, accountId) {
        const g = this._org(this._read(), orgId).git.find(x => x.id === accountId)
        if (!g) return null
        let token = null
        try { token = g.token ? decrypt(g.token) : null } catch { token = null }
        return { ...g, token }
    }
    saveGitAccount(orgId, input, { by } = {}) {
        const name = String(input?.name || '').trim().toLowerCase()
        if (!REPO_NAME.test(name)) bad('Name: lowercase letters, digits and dashes')
        const provider = input?.provider || 'github'
        if (!GIT_PROVIDERS[provider]) bad(`Provider: ${Object.keys(GIT_PROVIDERS).join(', ')}`)
        let api
        try { api = new URL(String(input?.apiUrl || GIT_PROVIDERS[provider].api)) } catch { bad('API address is not a valid URL') }
        if (api.protocol !== 'https:' || api.username || api.password || api.search) bad('Use an https:// API address without user, password or ?query')
        const token = String(input?.token || '')
        if (!input?.id && token.length < 20) bad(`Paste ${GIT_PROVIDERS[provider].tokenHint}`)
        // Bitbucket app passwords go with the user name (Basic auth); access tokens without one
        const username = provider === 'bitbucket' && input?.username ? String(input.username).trim().slice(0, 100) : null
        if (username && !/^[\w.@+-]+$/.test(username)) bad('The user name has characters that are not allowed')
        return this._edit(orgId, (o) => {
            const cur = input.id ? o.git.find(g => g.id === input.id) : null
            if (input.id && !cur) throw Object.assign(new Error('Git account not found'), { status: 404 })
            if (o.git.some(g => g.name === name && g.id !== input.id)) bad(`There is already a Git account called ${name}`)
            if (!cur && o.git.length >= 20) bad('Up to 20 Git accounts')
            if (token && token.length < 20) bad(`Paste ${GIT_PROVIDERS[provider].tokenHint}`)
            if (cur?.token && !token && (cur.provider || 'github') !== provider) bad(`Paste ${GIT_PROVIDERS[provider].tokenHint}`)
            sameHost(cur?.apiUrl, api.toString(), !!cur?.token, token, 'token')
            const rec = { id: cur?.id || id(), name, provider, apiUrl: api.toString().replace(/\/+$/, ''), username, token: token ? encrypt(token.slice(0, 500)) : cur?.token || null, updatedAt: new Date().toISOString(), updatedBy: by || null }
            if (cur) Object.assign(cur, rec); else o.git.push(rec)
            return { id: rec.id, name, provider, apiUrl: rec.apiUrl, username, hasToken: !!rec.token }
        })
    }
    removeGitAccount(orgId, accountId) { return this._edit(orgId, (o) => { const n = o.git.length; o.git = o.git.filter(g => g.id !== accountId); return n !== o.git.length }) }

    // ── container registries (pull secrets) ──
    registries(orgId) { return this._org(this._read(), orgId).registries.map(r => ({ id: r.id, name: r.name, server: r.server, username: r.username, hasPassword: !!r.password })) }
    registryCredentials(orgId, regId) {
        const r = this._org(this._read(), orgId).registries.find(x => x.id === regId)
        if (!r) return null
        let password = null
        try { password = r.password ? decrypt(r.password) : null } catch { password = null }
        return { ...r, password }
    }
    saveRegistry(orgId, input, { by, clean } = {}) {
        const c = clean(input)
        return this._edit(orgId, (o) => {
            const cur = input.id ? o.registries.find(r => r.id === input.id) : null
            if (input.id && !cur) throw Object.assign(new Error('Registry not found'), { status: 404 })
            if (o.registries.some(r => r.name === c.name && r.id !== input.id)) bad(`There is already a registry called ${c.name}`)
            if (!cur && !input.password) bad('Give the registry password or access token')
            if (!cur && o.registries.length >= 30) bad('Up to 30 registries')
            sameHost(cur?.server, c.server, !!cur?.password, input.password, 'password')
            const rec = { id: cur?.id || id(), ...c, password: input.password ? encrypt(String(input.password).slice(0, 2000)) : cur.password, updatedAt: new Date().toISOString(), updatedBy: by || null }
            if (cur) Object.assign(cur, rec); else o.registries.push(rec)
            return { id: rec.id, ...c, hasPassword: true }
        })
    }
    removeRegistry(orgId, regId) { return this._edit(orgId, (o) => { const n = o.registries.length; o.registries = o.registries.filter(r => r.id !== regId); return n !== o.registries.length }) }

    // ── cost prices ──
    costRates(orgId, defaults) { return { ...defaults, ...(this._org(this._read(), orgId).costRates || {}) } }
    saveCostRates(orgId, rates) { return this._edit(orgId, (o) => { o.costRates = rates; return rates }) }

    // ── hibernate schedules ──
    hibernateSchedules(orgId) { return this._org(this._read(), orgId).hibernateSchedules.slice() }
    allHibernateSchedules() { return Object.entries(this._read()).flatMap(([orgId, o]) => (o.hibernateSchedules || []).map(s => ({ ...s, orgId }))) }
    saveHibernateSchedule(orgId, spec, { by } = {}) {
        return this._edit(orgId, (o) => {
            if (o.hibernateSchedules.some(s => s.clusterId === spec.clusterId && s.namespace === spec.namespace)) bad('That namespace already has a schedule — remove it first')
            if (o.hibernateSchedules.length >= 100) bad('Up to 100 schedules')
            const s = { id: id(), ...spec, createdAt: new Date().toISOString(), createdBy: by || null }
            o.hibernateSchedules.push(s)
            return s
        })
    }
    removeHibernateSchedule(orgId, sid) { return this._edit(orgId, (o) => { const n = o.hibernateSchedules.length; o.hibernateSchedules = o.hibernateSchedules.filter(s => s.id !== sid); return n !== o.hibernateSchedules.length }) }

    // ── signing keys: cosign public keys the signature gate trusts (services/signGate.js) ──
    signingKeys(orgId) { return this._org(this._read(), orgId).signingKeys.slice() }
    saveSigningKey(orgId, { name, key }, { by } = {}) {
        const n = String(name || '').trim().toLowerCase()
        if (!REPO_NAME.test(n)) bad('Name: lowercase letters, digits and dashes')
        return this._edit(orgId, (o) => {
            if (o.signingKeys.some(k => k.name === n)) bad(`There is already a key called ${n}`)
            if (o.signingKeys.some(k => k.fingerprint === key.fingerprint)) bad('That key is already trusted')
            if (o.signingKeys.length >= 20) bad('Up to 20 signing keys')
            const rec = { id: id(), name: n, pem: key.pem, fingerprint: key.fingerprint, type: key.type, createdAt: new Date().toISOString(), createdBy: by || null }
            o.signingKeys.push(rec)
            return rec
        })
    }
    removeSigningKey(orgId, kid) { return this._edit(orgId, (o) => { const n = o.signingKeys.length; o.signingKeys = o.signingKeys.filter(k => k.id !== kid); return n !== o.signingKeys.length }) }

    // ── preview environments (services/previews.js) ──
    previews(orgId) { return this._org(this._read(), orgId).previews.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) }
    allPreviews() { return Object.entries(this._read()).flatMap(([orgId, o]) => (o.previews || []).map(p => ({ ...p, orgId }))) }
    previewAt(orgId, clusterId, namespace) { return this.previews(orgId).find(p => p.clusterId === clusterId && p.namespace === namespace) || null }
    savePreview(orgId, rec, { max = 30 } = {}) {
        return this._edit(orgId, (o) => {
            const cur = o.previews.find(p => p.id === rec.id)
            if (!cur && o.previews.length >= max) bad(`Up to ${max} preview environments at a time — remove one first`)
            if (cur) Object.assign(cur, rec); else o.previews.push(rec)
            return cur || rec
        })
    }
    updatePreview(orgId, pid, patch) { return this._edit(orgId, (o) => { const p = o.previews.find(x => x.id === pid); if (p) Object.assign(p, patch); return p || null }) }
    removePreviewRecord(orgId, pid) { return this._edit(orgId, (o) => { const n = o.previews.length; o.previews = o.previews.filter(p => p.id !== pid); return n !== o.previews.length }) }

    // ── deploy from chat (services/chatDeploy.js): what each Slack / Telegram channel may deploy ──
    chatDeployRules(orgId, channelId = null) { return this._org(this._read(), orgId).chatDeploy.filter(r => !channelId || r.channelId === channelId) }
    saveChatDeployRule(orgId, rec) {
        return this._edit(orgId, (o) => {
            if (o.chatDeploy.some(r => r.channelId === rec.channelId && r.envId === rec.envId && r.release === rec.release)) bad('That chat may already deploy this app to this environment')
            if (o.chatDeploy.length >= 100) bad('Up to 100 chat deploy rules')
            const r = { id: id(), ...rec, createdAt: new Date().toISOString() }
            o.chatDeploy.push(r)
            return r
        })
    }
    removeChatDeployRule(orgId, rid) { return this._edit(orgId, (o) => { const n = o.chatDeploy.length; o.chatDeploy = o.chatDeploy.filter(r => r.id !== rid); return n !== o.chatDeploy.length }) }

    /** An alert channel was deleted: its chat may deploy nothing any more. */
    removeChatDeployChannel(orgId, channelId) {
        if (!this.chatDeployRules(orgId, channelId).length) return 0
        return this._edit(orgId, (o) => { const n = o.chatDeploy.length; o.chatDeploy = o.chatDeploy.filter(r => r.channelId !== channelId); return n - o.chatDeploy.length })
    }

    /**
     * Remove everything about clusters that are gone (isGone(clusterId) → true), in every
     * workspace: environments (and their chat-deploy rules), previews, hibernate schedules,
     * the clusters of change freezes (a freeze left with no cluster goes too). → how many
     */
    purgeClusters(isGone) {
        const all = this._read()
        let removed = 0
        const keep = (list, ok) => { const kept = list.filter(ok); removed += list.length - kept.length; return kept }
        for (const orgId of Object.keys(all)) {
            const o = this._org(all, orgId)
            const goneEnvs = new Set(o.environments.filter(e => isGone(e.clusterId)).map(e => e.id))
            o.environments = keep(o.environments, e => !goneEnvs.has(e.id))
            o.previews = keep(o.previews, p => !isGone(p.clusterId))
            o.chatDeploy = keep(o.chatDeploy, r => !goneEnvs.has(r.envId))
            o.hibernateSchedules = keep(o.hibernateSchedules, s => !isGone(s.clusterId))
            // an empty list means "every cluster": a freeze whose clusters are all gone is
            // removed — emptied, it would freeze the whole workspace
            o.freezes = keep(o.freezes, f => !f.clusterIds?.length || f.clusterIds.some(c => !isGone(c)))
            for (const f of o.freezes) if (f.clusterIds?.some(isGone)) { f.clusterIds = f.clusterIds.filter(c => !isGone(c)); removed++ }
        }
        if (removed) this._write(all)
        return removed
    }
}

export const deliveryStore = new DeliveryStore()

/**
 * Refuse a change while a freeze covers the cluster — unless an admin
 * overrides it with a reason (it is recorded). → null or the override text.
 */
export function checkFreeze(user, cluster, body = {}) {
    const f = deliveryStore.activeFreeze(cluster.orgId, cluster.id)
    if (!f) return null
    const admin = ['admin', 'superadmin'].includes(user?.role)
    const why = String(body?.overrideFreeze || '').trim()
    if (admin && why.length >= 3) return `freeze "${f.reason}" overridden: ${why.slice(0, 200)}`
    throw Object.assign(new Error(`Change freeze until ${new Date(f.until).toUTCString()}: ${f.reason}.${admin ? ' As an admin you may override it with a reason.' : ' Ask an admin.'}`), { status: 423, code: 'FROZEN', freeze: f })
}
