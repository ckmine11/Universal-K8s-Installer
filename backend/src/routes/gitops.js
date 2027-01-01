import express from 'express'
import { requireFeature, features } from '../services/features.js'
import { requirePermission } from '../middleware/authMiddleware.js'
import { canSeeCluster, canOn, accessOn, nsMatches } from '../services/accessControl.js'
import { canAccessResource } from '../utils/access.js'
import { clusterStore } from '../services/clusterStore.js'
import { requireApproval } from '../services/approvals.js'
import { capabilities } from '../services/clusterAccess.js'
import { readGitops, summarize, visibleTo, cleanSyncRequest, runSync, cleanCreateApp, createArgoApp, deleteArgoApp, createFluxApp, deleteFluxApp, SYSTEM_NS } from '../services/gitops.js'
import { checkFreeze, deliveryStore } from '../services/deliveryStore.js'
import { detectPaths } from '../services/gitopsPaths.js'

// GitOps view (mounted at /api/clusters):
//   GET  /:id/gitops        Argo CD Applications + Flux Kustomizations / HelmReleases
//   POST /:id/gitops/sync   { kind, namespace, name, action: sync | refresh }
//   GET  /:id/gitops/apps/paths?repo=&revision=&tool=   the repository's folders that can be deployed
// Members limited to some namespaces see (and sync) only the apps that deploy
// into those namespaces alone — never another cluster, nothing cluster-wide.
const router = express.Router()
// feature flags (services/features.js): a feature that is off answers 403 FEATURE_OFF
router.use('/:id/gitops/apps', requireFeature('gitopsCreate'))
router.use('/:id/gitops', requireFeature('gitops'))

const fail = (res, e) => res.status(e.status || 500).json({ error: e.message, ...(e.code ? { code: e.code } : {}) })
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error(msg), { status: 504 })), ms).unref?.())])

async function visibleCluster(req, res) {
    const c = (await clusterStore.getClusters().catch(() => [])).find(x => x.id === req.params.id)
    if (!c || !canAccessResource(req.user, c) || !canSeeCluster(req.user, c)) { res.status(404).json({ error: 'Cluster not found' }); return null }
    return c
}
const matcherFor = (user, cluster) => { const nss = accessOn(user, cluster).namespaces; return nss ? (ns) => nsMatches(nss, ns) : null }
const isAdmin = (user) => ['admin', 'superadmin'].includes(user.role)

router.get('/:id/gitops', requirePermission('gitops:view'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    try {
        const r = await withTimeout(readGitops(cluster, { fresh: req.query.fresh === '1' }), 90e3, 'The cluster did not answer in time')
        const match = matcherFor(req.user, cluster)
        const apps = r.apps.filter(a => visibleTo(a, match))
        const write = capabilities(cluster).gitopsSync
        const mayAct = canOn(req.user, 'gitops:sync', cluster) && write?.ok !== false
        const freeze = deliveryStore.activeFreeze(cluster.orgId, cluster.id)
        // the tools a new app can be made with (Argo CD, Flux) — when installed and the member may create
        const createTools = write?.ok !== false && canOn(req.user, 'gitops:create', cluster) && features.isOn(req.user.orgId, 'gitopsCreate') ? ['argocd', 'flux'].filter(t => r.tools[t].state === 'ok') : []
        res.json({
            ...r, apps: apps.map(a => ({ ...a, canSync: mayAct && !a.deleting && (!a.destination.external || isAdmin(req.user)), canDelete: !!a.managed && write?.ok !== false && canOn(req.user, 'gitops:delete', cluster) })),
            canCreate: createTools.length > 0, createTools,
            freeze: freeze || null,
            summary: summarize(apps), hidden: r.apps.length - apps.length,
            canSync: mayAct, readOnlyReason: write?.ok === false ? write.why : null
        })
    } catch (e) { fail(res, e) }
})

// a bad request is 400 before a second person is asked to approve it
const validSync = (req, res, next) => { try { const why = req.body?.overrideFreeze; req.body = { ...cleanSyncRequest(req.body), ...(why ? { overrideFreeze: String(why).slice(0, 300) } : {}) }; next() } catch (e) { fail(res, e) } }

router.post('/:id/gitops/sync', requirePermission('gitops:sync'), validSync, requireApproval('gitops:sync'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    const { kind, namespace, name, action } = req.body
    const write = capabilities(cluster).gitopsSync
    if (write?.ok === false) return res.status(409).json({ error: write.why })
    try {
        // always against the cluster as it is now — never a cached list
        const r = await withTimeout(readGitops(cluster, { fresh: true }), 90e3, 'The cluster did not answer in time')
        const app = r.apps.find(a => a.kind === kind && a.namespace === namespace && a.name === name)
        if (!app || !visibleTo(app, matcherFor(req.user, cluster))) return res.status(404).json({ error: `${kind} ${namespace}/${name} not found on this cluster` })
        if (app.destination.external && !isAdmin(req.user)) return res.status(403).json({ error: `${name} deploys to another cluster (${app.destination.server}) — only an admin may sync it from here.` })
        // Argo CD's refresh only compares with Git again: a freeze does not stop it
        const override = app.tool === 'argocd' && action === 'refresh' ? null : checkFreeze(req.user, cluster, req.body)
        req.auditDetail = `${action} ${app.tool} ${kind} ${namespace}/${name}${override ? ` — ${override}` : ''}`
        const out = await withTimeout(runSync(cluster, app, action, { by: req.user.username }), 70e3, 'The cluster did not answer in time')
        res.json({ success: true, ...out })
    } catch (e) { fail(res, e) }
})

// ── GitOps level 2: create / remove Argo CD apps (each locked to one repo and one namespace) ──
const validCreate = (req, res, next) => { try { req.body = { ...cleanCreateApp(req.body), overrideFreeze: req.body?.overrideFreeze }; next() } catch (e) { fail(res, e) } }

router.post('/:id/gitops/apps', requirePermission('gitops:create'), validCreate, async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    const spec = req.body
    const write = capabilities(cluster).gitopsSync
    if (write?.ok === false) return res.status(409).json({ error: write.why })
    const match = matcherFor(req.user, cluster)
    if (match && !match(spec.namespace)) return res.status(403).json({ error: `You may not deploy into namespace ${spec.namespace}` })
    if (SYSTEM_NS.test(spec.namespace) && !isAdmin(req.user)) return res.status(403).json({ error: `${spec.namespace} is a system namespace — only an admin may deploy there.` })
    try {
        const r = await withTimeout(readGitops(cluster, { fresh: true }), 90e3, 'The cluster did not answer in time')
        const tool = r.tools[spec.tool], label = spec.tool === 'flux' ? 'Flux' : 'Argo CD'
        if (tool.state !== 'ok') return res.status(409).json({ error: tool.state === 'missing' ? `${label} is not installed on this cluster — install it from Add-ons first.` : tool.message || `${label} could not be read` })
        const override = checkFreeze(req.user, cluster, req.body)
        req.auditDetail = `create ${spec.tool === 'flux' ? 'flux Kustomization' : 'argocd Application'} ${spec.name} from ${spec.repoURL}${spec.path ? `/${spec.path}` : ''}@${spec.targetRevision} into ${spec.namespace}${spec.autoSync ? ' (auto-sync)' : ''}${override ? ` — ${override}` : ''}`
        const create = spec.tool === 'flux' ? createFluxApp : createArgoApp
        res.json({ success: true, ...await withTimeout(create(cluster, spec, { by: req.user.username }), 90e3, 'The cluster did not answer in time') })
    } catch (e) { fail(res, e) }
})

// the "new app" form: which folders of the repository deploy (nothing on the cluster is read or changed)
router.get('/:id/gitops/apps/paths', requirePermission('gitops:create'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    if (!canOn(req.user, 'gitops:create', cluster)) return res.status(403).json({ error: 'Your role may not create GitOps apps on this cluster.', requiredPermission: 'gitops:create' })
    try {
        const tool = req.query.tool === 'flux' ? 'flux' : 'argocd'
        res.json(await withTimeout(detectPaths(String(req.query.repo || ''), String(req.query.revision || 'HEAD'), tool), 60e3, 'The Git host did not answer in time'))
    } catch (e) { fail(res, e) }
})

router.delete('/:id/gitops/apps/:ns/:name', requirePermission('gitops:delete'), async (req, res) => {
    const cluster = await visibleCluster(req, res)
    if (!cluster) return
    const write = capabilities(cluster).gitopsSync
    if (write?.ok === false) return res.status(409).json({ error: write.why })
    try {
        const r = await withTimeout(readGitops(cluster, { fresh: true }), 90e3, 'The cluster did not answer in time')
        // ?kind=Kustomization for a Flux app; an Argo CD Application otherwise
        const kind = req.query.kind === 'Kustomization' ? 'Kustomization' : 'Application'
        const app = r.apps.find(a => a.kind === kind && a.namespace === req.params.ns && a.name === req.params.name)
        if (!app || !visibleTo(app, matcherFor(req.user, cluster))) return res.status(404).json({ error: 'App not found on this cluster' })
        const override = checkFreeze(req.user, cluster, req.body)
        // by default what the app deployed is deleted too (?keep=1 leaves it running)
        const cascade = req.query.keep !== '1'
        req.auditDetail = `remove ${app.tool} ${kind} ${app.namespace}/${app.name}${cascade ? ' and everything it deployed' : ' (deployed resources kept)'}${override ? ` — ${override}` : ''}`
        res.json({ success: true, ...await withTimeout((kind === 'Kustomization' ? deleteFluxApp : deleteArgoApp)(cluster, app, { cascade }), 88e3, 'The cluster did not answer in time') })
    } catch (e) { fail(res, e) }
})

export default router
