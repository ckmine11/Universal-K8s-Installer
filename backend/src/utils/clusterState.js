// A saved record whose INSTALLATION failed or was cancelled: there is no
// Kubernetes yet. (A failed upgrade, "Add nodes" or add-on job leaves a running
// cluster — it counts like any other.)
export function neverInstalled(c) {
    const st = String(c?.status || 'healthy').toLowerCase()
    return ['failed', 'cancelled'].includes(st) && (!c.mode || c.mode === 'install' || c.mode === 'resume')
}
