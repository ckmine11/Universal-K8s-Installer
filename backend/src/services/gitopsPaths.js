// GitOps "new app": which folders of a Git repository can be deployed, so the
// path does not have to be guessed (prod: "." on a repo whose root holds a
// skaffold.yaml → Argo CD retried "skaffold/v3 not found" forever).
//
// detectPaths(repoURL, revision, tool) → { repo, branch, paths: [{ path, type, verdict, notes, files }], truncated }
//   type     kustomize | helm | yaml
//   verdict  ok (deploys) | warn (deploys, read the notes) | no (will fail, notes say why)
// Public GitHub and GitLab repositories (their APIs list every file in one or a
// few calls); the folders' YAML is read from the raw-file hosts and checked
// against the rules of the apps KubeEZ creates: one namespace, nothing cluster-wide.
import { parseAllDocuments } from 'yaml'

const TTL = 10 * 60e3
const cache = new Map()   // `${repo}|${revision}|${tool}` → { at, value }
const MAX_FILES = 60      // YAML files read per repository
const MAX_PER_DIR = 8
const MAX_BYTES = 256 * 1024

// objects outside any namespace: an app made with KubeEZ may not create them
const CLUSTER_KINDS = new Set(['Namespace', 'ClusterRole', 'ClusterRoleBinding', 'CustomResourceDefinition', 'StorageClass', 'PersistentVolume', 'PriorityClass', 'IngressClass',
    'ValidatingWebhookConfiguration', 'MutatingWebhookConfiguration', 'APIService', 'RuntimeClass', 'CSIDriver', 'ClusterIssuer', 'ClusterPolicy', 'ClusterSecretStore'])
// refused by the AppProject KubeEZ makes (the namespace's limits are the admin's)
const BLOCKED_KINDS = new Set(['ResourceQuota', 'LimitRange'])
const BUILTIN_GROUP = /^(v1|(apps|batch|autoscaling|policy|networking\.k8s\.io|rbac\.authorization\.k8s\.io|storage\.k8s\.io|scheduling\.k8s\.io|coordination\.k8s\.io|discovery\.k8s\.io|node\.k8s\.io|certificates\.k8s\.io|apiextensions\.k8s\.io|admissionregistration\.k8s\.io|apiregistration\.k8s\.io)\/\w+)$/
const KUSTOMIZATION = /^(kustomization\.ya?ml|Kustomization)$/
const YAML = /\.ya?ml$/i
// folders that never hold what is deployed
const SKIP_DIR = /(^|\/)(\.[^/]*|node_modules|vendor|third_party)(\/|$)/

let fetcher = (url, opts) => fetch(url, opts)
export const _test = { useFetch(f) { fetcher = f || ((url, opts) => fetch(url, opts)) }, clear() { cache.clear() } }

const bad = (m, status = 400) => { throw Object.assign(new Error(m), { status }) }

/** https://github.com/o/r(.git) or https://gitlab.com/group/sub/r(.git) → where to list and read it */
export function repoHost(repoURL) {
    let u
    try { u = new URL(String(repoURL || '')) } catch { bad('The Git repository is not a valid URL') }
    if (u.protocol !== 'https:' || u.username || u.password) bad('Use a public https:// Git repository')
    const parts = u.pathname.replace(/\.git$/, '').split('/').filter(Boolean)
    if (u.hostname === 'github.com' && parts.length === 2) return { kind: 'github', owner: parts[0], repo: parts[1], label: `${parts[0]}/${parts[1]}` }
    if (u.hostname === 'gitlab.com' && parts.length >= 2) return { kind: 'gitlab', project: parts.join('/'), label: parts.join('/') }
    return null
}

async function getJson(url, what) {
    const headers = { accept: 'application/json', 'user-agent': 'KubeEZ' }
    if (url.startsWith('https://api.github.com/') && process.env.KUBEEZ_GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.KUBEEZ_GITHUB_TOKEN}`
    const r = await fetcher(url, { headers, signal: AbortSignal.timeout(10e3) })
    if (r.status === 404) bad(`${what} was not found — it may be private (only public repositories can be read) or the branch does not exist`, 404)
    if (r.status === 403 || r.status === 429) bad('The Git host is limiting requests right now — try again in a few minutes, or type the path', 503)
    if (!r.ok) bad(`The Git host answered ${r.status}`, 502)
    return r.json()
}

async function getText(url) {
    try {
        const r = await fetcher(url, { headers: { 'user-agent': 'KubeEZ' }, signal: AbortSignal.timeout(8e3) })
        if (!r.ok) return null
        const t = await r.text()
        return t.length > MAX_BYTES ? null : t
    } catch { return null }
}

/** every file of the repository at a branch/tag/commit (HEAD = its default branch) */
async function listFiles(h, revision) {
    if (h.kind === 'github') {
        const base = `https://api.github.com/repos/${encodeURIComponent(h.owner)}/${encodeURIComponent(h.repo)}`
        const ref = revision === 'HEAD' ? (await getJson(base, `The repository ${h.label}`)).default_branch : revision
        const t = await getJson(`${base}/git/trees/${encodeURIComponent(ref)}?recursive=1`, `${ref} of ${h.label}`)
        return { ref, truncated: !!t.truncated, files: (t.tree || []).filter(x => x.type === 'blob').map(x => x.path),
            raw: (p) => `https://raw.githubusercontent.com/${h.owner}/${h.repo}/${ref.split('/').map(encodeURIComponent).join('/')}/${p.split('/').map(encodeURIComponent).join('/')}` }
    }
    const base = `https://gitlab.com/api/v4/projects/${encodeURIComponent(h.project)}`
    const ref = revision === 'HEAD' ? (await getJson(base, `The repository ${h.label}`)).default_branch : revision
    const files = []
    let truncated = false
    for (let page = 1; ; page++) {
        const items = await getJson(`${base}/repository/tree?recursive=true&per_page=100&page=${page}&ref=${encodeURIComponent(ref)}`, `${ref} of ${h.label}`)
        files.push(...items.filter(x => x.type === 'blob').map(x => x.path))
        if (items.length < 100) break
        if (page === 20) { truncated = true; break }
    }
    return { ref, truncated, files, raw: (p) => `https://gitlab.com/${h.project}/-/raw/${encodeURIComponent(ref)}/${p.split('/').map(encodeURIComponent).join('/')}` }
}

/** "a/b" + "../c" → "a/c"; null when it leaves the repository */
export function joinPath(dir, rel) {
    const out = dir ? dir.split('/') : []
    for (const s of String(rel).replace(/\/+$/, '').split('/')) {
        if (s === '' || s === '.') continue
        if (s === '..') { if (!out.length) return null; out.pop() } else out.push(s)
    }
    return out.join('/')
}
const dirOf = (p) => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
const nameOf = (p) => p.slice(p.lastIndexOf('/') + 1)

/** Folders that could be deployed, from the file list alone. */
export function candidates(files) {
    const byDir = new Map()
    for (const f of files) {
        if (SKIP_DIR.test(f)) continue
        const d = dirOf(f)
        if (!byDir.has(d)) byDir.set(d, [])
        byDir.get(d).push(nameOf(f))
    }
    const charts = [...byDir].filter(([, names]) => names.includes('Chart.yaml')).map(([d]) => d)
    const inChart = (d) => charts.some(c => d !== c && (c === '' || d.startsWith(`${c}/`)))
    const out = []
    for (const [dir, names] of byDir) {
        if (inChart(dir)) continue   // a chart's templates/ and charts/ are not apps of their own
        const kust = names.find(n => KUSTOMIZATION.test(n))
        const yamls = names.filter(n => YAML.test(n)).sort()
        if (names.includes('Chart.yaml')) out.push({ path: dir, type: 'helm', files: yamls })
        else if (kust) out.push({ path: dir, type: 'kustomize', kustomization: kust, files: yamls })
        else if (yamls.length) out.push({ path: dir, type: 'yaml', files: yamls })
    }
    return out
}

/** One YAML file → its documents as { apiVersion, kind, name, namespace, serviceType } or { notK8s } */
export function readObjects(text) {
    const out = []
    let docs
    try { docs = parseAllDocuments(text) } catch { return [{ notK8s: 'not valid YAML' }] }
    for (const d of docs) {
        if (d.errors?.length) { out.push({ notK8s: 'not valid YAML' }); continue }
        const o = d.toJS()
        if (o == null) continue
        if (typeof o !== 'object' || Array.isArray(o)) { out.push({ notK8s: 'not a Kubernetes object' }); continue }
        if (o.kind === 'List' && Array.isArray(o.items)) { for (const i of o.items) out.push(objectOf(i)); continue }
        out.push(objectOf(o))
    }
    return out
}
function objectOf(o) {
    if (typeof o?.apiVersion !== 'string' || typeof o?.kind !== 'string' || !o.apiVersion.includes('/') && o.apiVersion !== 'v1') return { notK8s: 'no apiVersion / kind' }
    // tools' own config files look like objects (skaffold.yaml: apiVersion skaffold/v4beta1, kind Config)
    if (/^(skaffold|kpt\.dev|tekton\.dev\/v1alpha1\b)/.test(o.apiVersion) && o.kind === 'Config' || /^skaffold\//.test(o.apiVersion)) return { notK8s: `${o.apiVersion} ${o.kind} (a tool's config file)` }
    return { apiVersion: o.apiVersion, kind: o.kind, name: o.metadata?.name || null, namespace: o.metadata?.namespace || null, serviceType: o.kind === 'Service' ? o.spec?.type || null : null }
}

/** What the objects of a folder mean for an app KubeEZ creates → { verdict, notes } */
export function judge(c, objects, nonK8s, tool) {
    const notes = [], no = [], warn = []
    if (c.component) no.push('a Kustomize component — another kustomization uses it, it is not deployed on its own')
    if (c.library) no.push('a Helm library chart — other charts use it, it deploys nothing')
    // the Flux apps KubeEZ makes are Kustomizations: plain YAML or Kustomize, not a chart
    else if (c.type === 'helm' && tool === 'flux') no.push('a Helm chart — Flux apps made here deploy plain YAML or Kustomize; choose Argo CD for a chart')
    if (nonK8s.length) no.push(`has files that are not Kubernetes objects (${nonK8s.slice(0, 3).join(', ')}) — ${tool === 'flux' ? 'Flux' : 'Argo CD'} would try to apply them and fail`)
    const cluster = [...new Set(objects.filter(o => CLUSTER_KINDS.has(o.kind)).map(o => o.kind))]
    if (cluster.length) no.push(`creates cluster-wide objects (${cluster.slice(0, 4).join(', ')}) — apps made with KubeEZ may only create objects in their own namespace`)
    const blocked = [...new Set(objects.filter(o => BLOCKED_KINDS.has(o.kind)).map(o => o.kind))]
    if (blocked.length) no.push(`sets the namespace's ${blocked.join(' and ')} — kept for the admin, refused in apps`)
    const nss = [...new Set(objects.map(o => o.namespace).filter(Boolean))]
    // Flux puts every object into the chosen namespace (targetNamespace); Argo CD keeps the one in the file
    if (nss.length && tool !== 'flux') (nss.length > 1 ? no : warn).push(nss.length > 1 ? `its files use several namespaces (${nss.slice(0, 3).join(', ')}) — an app deploys into one` : `its files set namespace ${nss[0]} — choose ${nss[0]} as the namespace, or the sync is refused`)
    const groups = [...new Set(objects.map(o => o.apiVersion).filter(v => !BUILTIN_GROUP.test(v)).map(v => v.split('/')[0]))]
    if (groups.length) warn.push(`needs ${groups.slice(0, 3).join(', ')} on the cluster (custom resources)`)
    if (objects.some(o => o.serviceType === 'LoadBalancer')) warn.push('has a LoadBalancer Service — stays Progressing until the cluster gives it an address (MetalLB add-on)')
    if (c.type === 'yaml' && !objects.length && !nonK8s.length) no.push('no Kubernetes objects found in its YAML')
    notes.push(...no, ...warn)
    if (c.unread) notes.push(`${c.unread} more YAML file(s) not checked`)
    return { verdict: no.length ? 'no' : warn.length ? 'warn' : 'ok', notes }
}

// examples and tests are rarely what is meant
const UNLIKELY = /(^|\/)(tests?|e2e|examples?|samples?|hack|docs?|testdata|fixtures?)(\/|$)/i
const PREFERRED = /(^|\/)(deploy|deployment|k8s|kubernetes|manifests?|kustomize|base|overlays|helm|charts?|release|production|prod)(\/|$)/i
function rank(p) {
    return ({ ok: 0, warn: 1, no: 2 })[p.verdict] * 100 + ({ kustomize: 0, helm: 1, yaml: 2 })[p.type] * 10
        + (UNLIKELY.test(p.path) ? 6 : PREFERRED.test(p.path) ? 0 : 3) + Math.min(p.path.split('/').length, 6) * 0.1
}

/** The deployable folders of a public GitHub / GitLab repository, best first. */
export async function detectPaths(repoURL, revision = 'HEAD', tool = 'argocd') {
    const h = repoHost(repoURL)
    if (!h) return { supported: false, message: 'Folders can be found for public GitHub and GitLab repositories — type the path for this one.' }
    if (!/^[\w.\-/]{1,100}$/.test(revision)) bad('Revision: a branch, tag or commit')
    const key = `${h.label}|${revision}|${tool}`
    const hit = cache.get(key)
    if (hit && Date.now() - hit.at < TTL) return hit.value

    const { ref, truncated, files, raw } = await listFiles(h, revision)
    const found = candidates(files)
    // read the files that tell what each folder deploys, best-looking folders first, within a budget
    found.sort((a, b) => rank({ ...a, verdict: 'ok' }) - rank({ ...b, verdict: 'ok' }))
    let budget = MAX_FILES
    const read = async (dir, name) => { if (budget <= 0) return null; budget--; return getText(raw(dir ? `${dir}/${name}` : name)) }
    const byPath = new Map(found.map(c => [c.path, c]))
    const inspect = async (c) => {
        c.objects = []; c.nonK8s = []; c.uses = []
        let names = c.files
        if (c.type === 'helm') {
            const chart = await read(c.path, 'Chart.yaml')
            c.library = /^type:\s*library\s*$/m.test(chart || '')
            c.chart = (/^name:\s*(\S+)/m.exec(chart || '') || [])[1] || null
            return   // a chart's templates are not plain YAML
        }
        if (c.type === 'kustomize') {
            const k = await read(c.path, c.kustomization)
            c.component = /^kind:\s*Component\s*$/m.test(k || '')
            let res = []
            try { const j = parseAllDocuments(k || '')[0]?.toJS() || {}; res = [...(j.resources || []), ...(j.bases || [])].filter(r => typeof r === 'string') } catch { }
            // its own files are read; the folders of this repository it builds on are judged with it (URLs are not followed)
            names = res.filter(r => YAML.test(r) && !r.includes('/') && c.files.includes(r))
            c.uses = res.filter(r => !YAML.test(r) && !/^[a-z]+:\/\//i.test(r)).map(r => joinPath(c.path, r)).filter(p => p != null && byPath.has(p))
        }
        const pick = names.filter(n => !KUSTOMIZATION.test(n)).slice(0, MAX_PER_DIR)
        c.unread = Math.max(0, names.filter(n => !KUSTOMIZATION.test(n)).length - pick.length)
        await Promise.all(pick.map(async (n) => {
            const t = await read(c.path, n)
            if (t == null) { c.unread++; return }
            const objs = readObjects(t)
            if (objs.some(o => o.notK8s)) c.nonK8s.push(n)
            c.objects.push(...objs.filter(o => !o.notK8s))
        }))
    }
    // a few folders at a time, in the order above (the budget goes to the likely ones)
    for (let i = 0; i < found.length; i += 6) await Promise.all(found.slice(i, i + 6).map(inspect))
    // what a kustomization builds on is part of it (its base folders, a few levels)
    const all = (c, seen = new Set()) => {
        if (!c || seen.has(c.path) || seen.size > 8) return { objects: [], nonK8s: [], unread: 0 }
        seen.add(c.path)
        const parts = (c.uses || []).map(p => all(byPath.get(p), seen))
        return { objects: [c.objects, ...parts.map(p => p.objects)].flat(), nonK8s: [c.nonK8s, ...parts.map(p => p.nonK8s)].flat(), unread: (c.unread || 0) + parts.reduce((s, p) => s + p.unread, 0) }
    }
    for (const c of found) if (c.uses?.length) { const a = all(c); c.allObjects = a.objects; c.allNonK8s = a.nonK8s; c.unread = a.unread }
    const paths = found.map(c => {
        const objects = c.allObjects || c.objects
        const j = judge(c, objects, c.allNonK8s || c.nonK8s, tool)
        const kinds = [...new Set(objects.map(o => o.kind))]
        const nss = [...new Set(objects.map(o => o.namespace).filter(Boolean))]
        return { path: c.path, type: c.type, verdict: j.verdict, notes: j.notes, ...(nss.length === 1 ? { namespace: nss[0] } : {}), ...(c.chart ? { chart: c.chart } : {}), ...(c.uses?.length ? { uses: c.uses } : {}), objects: objects.length, kinds: kinds.slice(0, 8) }
    }).sort((a, b) => rank(a) - rank(b)).slice(0, 30)
    const value = { supported: true, repo: h.label, branch: ref, truncated: truncated || found.length > 30, paths }
    cache.set(key, { at: Date.now(), value })
    return value
}
