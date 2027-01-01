// What a running job (install, scale, upgrade, add-ons…) is made of, worked out
// from what the server reports: its mode, its nodes and the percentage.

const NAMES = {
    install: ['Installing the cluster', 'Cluster installed', 'The install stopped', 'Install cancelled'],
    resume: ['Resuming the install', 'Cluster installed', 'The install stopped', 'Install cancelled'],
    scale: ['Adding servers', 'Servers added', 'Adding servers stopped', 'Adding servers cancelled'],
    upgrade: ['Upgrading Kubernetes', 'Upgrade finished', 'The upgrade stopped', 'Upgrade cancelled'],
    'addon-only': ['Installing add-ons', 'Add-ons installed', 'The add-on install stopped', 'Add-on install cancelled'],
    'addon-uninstall': ['Removing the add-on', 'Add-on removed', 'Removing the add-on stopped', 'Removal cancelled'],
    'addon-reinstall': ['Reinstalling the add-on', 'Add-on reinstalled', 'The reinstall stopped', 'Reinstall cancelled']
}
export const ADDON_MODES = ['addon-only', 'addon-uninstall', 'addon-reinstall']
export const jobTitle = (mode, status) => (NAMES[mode] || NAMES.install)[{ completed: 1, failed: 2, cancelled: 3 }[status] || 0]
// a job that builds the cluster can go on where it stopped; the others start again
export const canResumeMode = (mode) => !mode || mode === 'install' || mode === 'resume'

/** The stages of a job, each from a percentage on (the engine's own marks). */
export function jobStages(job) {
    const mode = job?.mode || 'install'
    const masters = job?.masterNodes?.length || 1, workers = job?.workerNodes?.length || 0
    if (mode === 'upgrade') {
        const span = 91 / (masters + workers)   // 5–96 %, the same for every node
        return [
            { from: 0, title: 'Check every server' },
            { from: 5, title: masters > 1 ? `Control planes (${masters})` : 'Control plane' },
            ...(workers ? [{ from: 5 + span * masters, title: `Workers (${workers})` }] : []),
            { from: 96, title: 'Network plugin' }
        ]
    }
    if (mode === 'addon-only') return [{ from: 0, title: 'Connect to the cluster' }, { from: 50, title: 'Install the add-ons' }]
    if (mode === 'addon-uninstall') return [{ from: 0, title: 'Connect to the cluster' }, { from: 10, title: 'Remove the add-on' }]
    if (mode === 'addon-reinstall') return [{ from: 0, title: 'Connect to the cluster' }, { from: 10, title: 'Remove the add-on' }, { from: 55, title: 'Install it again' }]
    const scale = mode === 'scale'
    return [
        { from: 0, title: 'Check the servers' },
        { from: 12, title: 'Prepare the servers' },
        { from: 20, title: 'Container runtime' },
        { from: 35, title: 'Kubernetes packages' },
        { from: 50, title: scale ? 'Join token' : 'Control plane' },
        ...(scale ? [] : [{ from: 65, title: 'Pod network' }]),
        ...(masters + workers > 1 ? [{ from: 75, title: 'Join the servers' }] : []),
        ...(!scale && Object.values(job?.addons || {}).some(Boolean) ? [{ from: 85, title: 'Add-ons' }] : []),
        { from: 95, title: 'Final check' }
    ]
}

/** → the stages with a state: done, now, stopped or next. */
export function stageStates(job, progress, status) {
    const list = jobStages(job)
    const at = list.reduce((n, s, i) => (progress >= s.from - 0.5 ? i : n), 0)
    return list.map((s, i) => ({ ...s, state: status === 'completed' || i < at ? 'done' : i > at ? 'next' : status === 'running' ? 'now' : 'stopped' }))
}

// What the automatic fix does, in words. 'retry_step' has nothing to repair: it is only a retry.
const DNS = 'Sets DNS to 8.8.8.8 and 1.1.1.1 and downloads packages over IPv4.'
const FIXES = {
    fix_dpkg_lock: 'Stops a hanging apt, removes its lock files and repairs the package database.',
    fix_swap_off: 'Turns swap off now and after a restart.',
    fix_centos7_repos: `${DNS} On CentOS 7 it also switches to the archive repositories.`,
    fix_ipv6_force: DNS, fix_dns_resolv: DNS, retry_connection: DNS,
    fix_kube_reset: 'Runs kubeadm reset: everything Kubernetes on this server is removed, then the install starts again.'
}
/** → text, or null when there is no automatic fix for this failure.
 *  A reset is for a fresh install only: on a cluster that runs, it would destroy the control plane. */
export function fixText(action, mode) {
    if (action === 'fix_kube_reset' && mode && mode !== 'install') return null
    return FIXES[action] || null
}

/** What the live numbers say about the cluster, worst first. → [{ tone, text }] */
export function healthFindings(h) {
    if (!h) return []
    const out = []
    const nodes = h.nodes || []
    const down = nodes.filter(n => !String(n.status).split(',').includes('Ready'))
    const cordoned = nodes.filter(n => /SchedulingDisabled/.test(n.status))
    if (h.nodesError) out.push({ tone: 'bad', text: `The server list could not be read: ${h.nodesError}` })
    if (down.length) out.push({ tone: 'bad', text: `${down.map(n => n.name).join(', ')} ${down.length === 1 ? 'is' : 'are'} not Ready.` })
    if (cordoned.length) out.push({ tone: 'warn', text: `${cordoned.map(n => n.name).join(', ')}: new pods are not placed here (cordoned).` })
    const where = h.imported ? 'on average' : 'on the first control-plane'
    const high = (v, text) => { if (v >= 85) out.push({ tone: v >= 95 ? 'bad' : 'warn', text }) }
    high(h.cpu, `CPU is at ${Math.round(h.cpu)}% ${where}.`)
    high(h.mem, `Memory is ${Math.round(h.mem)}% used ${where}.`)
    high(h.disk, `The disk is ${Math.round(h.disk)}% full ${where}. Kubernetes removes pods when it fills up.`)
    return out.sort((a, b) => (a.tone === 'bad' ? 0 : 1) - (b.tone === 'bad' ? 0 : 1))
}

export function duration(ms) {
    const s = Math.max(0, Math.floor(ms / 1000)), m = Math.floor(s / 60), h = Math.floor(m / 60)
    return h ? `${h} h ${m % 60} min` : m ? `${m} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`
}
