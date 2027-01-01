// What a cluster's saved status means. Older records carry statuses like
// "running", "completed" or "active": those are working clusters. A failed or
// cancelled job other than the installation leaves a running cluster behind.
//   → healthy | installing | failed | cancelled | upgradeFailed | upgradeCancelled | scaleFailed | scaleCancelled
export function clusterState(c) {
    const st = String(c?.status || 'healthy').toLowerCase()
    if (['pending', 'installing', 'provisioning'].includes(st)) return 'installing'
    if (st !== 'failed' && st !== 'cancelled') return 'healthy'
    const end = st === 'failed' ? 'Failed' : 'Cancelled'
    if (c.mode === 'upgrade') return `upgrade${end}`
    if (c.mode === 'scale') return `scale${end}`
    return !c.mode || c.mode === 'install' || c.mode === 'resume' ? st : 'healthy'   // (an add-on job says nothing about the cluster)
}
