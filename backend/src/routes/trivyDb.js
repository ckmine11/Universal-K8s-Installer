import express from 'express'
import fs from 'fs'
import { checkKey, ensureFresh, dbFile } from '../services/trivyDbRelay.js'
import { clusterStore } from '../services/clusterStore.js'

// GET /api/trivy-db/<clusterId>.<key>/db.tar.gz — Trivy's CVE database, delivered by KubeEZ
// to a cluster's database server (no session: the key in the URL is signed per cluster).
// The database itself is public data; the key only keeps the endpoint to KubeEZ's clusters.
const router = express.Router()

router.get('/:key/db.tar.gz', async (req, res) => {
    const clusterId = checkKey(req.params.key)
    const known = clusterId && (await clusterStore.getClusters().catch(() => [])).some(c => c.id === clusterId)
    if (!known) return res.status(404).send('Not found')
    // the network test only asks whether the way here works (wget --spider): answer at once
    if (req.method === 'HEAD') { ensureFresh().catch(() => { }); return res.status(200).end() }
    try {
        const s = await ensureFresh()
        res.setHeader('Content-Type', 'application/gzip')
        res.setHeader('Content-Length', String(s.size))
        res.setHeader('ETag', `"${s.digest}"`)
        res.setHeader('Cache-Control', 'no-store')
        fs.createReadStream(dbFile()).on('error', () => res.destroy()).pipe(res)
    } catch (e) {
        res.status(502).type('text/plain').send(e.message)
    }
})

export default router
