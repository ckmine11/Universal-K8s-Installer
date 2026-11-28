import express from 'express'
import { k8sReleases } from '../services/k8sReleases.js'
import { clusterStore } from '../services/clusterStore.js'
import { canSeeCluster } from '../services/accessControl.js'

// Kubernetes versions (mounted at /api/k8s, signed in):
//   GET /versions   what the wizard and Upgrade offer — newest → oldest, with the
//                   newest patch of each minor and newer minors found upstream
//   GET /updates    clusters the caller can see that have a newer version (top bar)
const router = express.Router()

router.get('/versions', (req, res) => {
    const d = k8sReleases._read()
    res.json({ versions: k8sReleases.versions(), latestMinor: k8sReleases.latestMinor(), checkedAt: d.checkedAt || null, error: d.error || null })
})

router.get('/updates', async (req, res) => {
    try {
        const updates = []
        for (const c of await clusterStore.getClusters()) {
            // connected clusters are upgraded with their own tooling, not by KubeEZ
            if (!canSeeCluster(req.user, c) || c.access?.mode || c.simulationMode) continue
            const options = k8sReleases.upgradeOptions(c.k8sVersion)
            if (options.length) updates.push({ clusterId: c.id, clusterName: c.clusterName || c.id, current: c.k8sVersion, options })
        }
        res.json({ updates, checkedAt: k8sReleases._read().checkedAt || null })
    } catch (e) { res.status(500).json({ error: e.message }) }
})

export default router
