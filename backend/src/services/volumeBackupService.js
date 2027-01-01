import { connectCluster } from './clusterAccess.js'

// Volume backups = Velero (a Helm add-on, config/addons/core.js). KubeEZ drives it
// with the Velero CLI on the primary control-plane.
const KB = 'sudo KUBECONFIG=/etc/kubernetes/admin.conf kubectl'
const VEL = 'sudo KUBECONFIG=/etc/kubernetes/admin.conf velero'
export const SCHEDULE_NAME = 'kubeez-daily'
const NAME_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
const NS_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
const CRON_RE = /^[0-9*/,-]+( [0-9*/,-]+){4}$/

const bad = (msg) => Object.assign(new Error(msg), { status: 400 })

// minute hour day month weekday: every number inside its field's range
const CRON_MAX = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]]
function cleanCron(cron) {
    const c = String(cron).trim()
    const ok = CRON_RE.test(c) && c.split(' ').every((f, i) => f.split(',').every(p => {
        const m = /^(?:\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(p)
        if (!m) return false
        const [lo, hi] = CRON_MAX[i], a = m[1] == null ? lo : +m[1], b = m[2] == null ? a : +m[2]
        return a >= lo && b <= hi && a <= b && (m[3] == null || +m[3] > 0)
    }))
    if (!ok) throw bad('Invalid schedule (cron with 5 fields, e.g. "0 2 * * *")')
    return c
}
// the new name of a copied namespace: the time at the end always stays (63 characters at most)
export function copyNames(namespaces, stamp) {
    const end = `-restored-${stamp}`, used = new Set()
    return namespaces.map(n => {
        for (let i = 0; ; i++) {
            const tail = i ? `-${i}${end}` : end
            const name = `${n.slice(0, 63 - tail.length).replace(/-+$/, '')}${tail}`
            if (!used.has(name)) { used.add(name); return `${n}:${name}` }
        }
    })
}
/** The namespaces in `velero backup describe --details`, or null when it does not list them. */
export function namespacesIn(text) {
    const lines = String(text || '').split('\n')
    const at = lines.findIndex(l => /^\s+v1\/Namespace:\s*$/.test(l))
    if (at < 0) return null
    const out = []
    for (const l of lines.slice(at + 1)) { const m = /^\s+- (\S+)/.exec(l); if (!m) break; out.push(m[1]) }
    return out
}

async function run(ssh, cmd, opts) {
    try {
        const r = await ssh.execCommand(cmd, opts)
        return { ok: r.code === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() }
    } catch (e) {
        return { ok: false, out: '', err: e.message }
    }
}
const items = (text) => { try { return JSON.parse(text).items || [] } catch { return [] } }

export function summarizeBackup(b) {
    const s = b.status || {}
    return {
        name: b.metadata?.name,
        phase: s.phase || 'New',
        namespaces: b.spec?.includedNamespaces?.length && !b.spec.includedNamespaces.includes('*') ? b.spec.includedNamespaces : ['*'],
        schedule: b.metadata?.labels?.['velero.io/schedule-name'] || null,
        started: s.startTimestamp || b.metadata?.creationTimestamp || null,
        completed: s.completionTimestamp || null,
        expires: s.expiration || null,
        items: s.progress ? { done: s.progress.itemsBackedUp || 0, total: s.progress.totalItems || 0 } : null,
        volumes: s.backupItemOperationsAttempted ?? null,
        errors: s.errors || 0,
        warnings: s.warnings || 0,
        failureReason: s.failureReason || null,
        validationErrors: s.validationErrors || []
    }
}

export function summarizeRestore(r) {
    const s = r.status || {}
    return {
        name: r.metadata?.name,
        backup: r.spec?.backupName,
        phase: s.phase || 'New',
        namespaces: r.spec?.includedNamespaces || ['*'],
        mappings: r.spec?.namespaceMapping || null,
        started: s.startTimestamp || r.metadata?.creationTimestamp || null,
        completed: s.completionTimestamp || null,
        items: s.progress ? { done: s.progress.itemsRestored || 0, total: s.progress.totalItems || 0 } : null,
        errors: s.errors || 0,
        warnings: s.warnings || 0,
        failureReason: s.failureReason || null,
        validationErrors: s.validationErrors || []
    }
}

// "All namespaces" never includes Velero itself, nor the S3 storage the
// backups are written to when it runs in this cluster: copying the storage's
// own volume into itself grows without end (and fills the disk).
const excluded = (exclude = []) => [...new Set(['velero', ...exclude])].filter(n => NS_RE.test(n))
const excludeArg = (exclude) => ` --exclude-namespaces ${excluded(exclude).join(',')}`

class VolumeBackupService {
    master(cluster) {
        const m = cluster.masterNodes?.[0]
        if (!m) throw new Error('No master node found for this cluster')
        return m
    }

    async _ssh(cluster, fn) {
        // SSH to the control-plane, or the Kubernetes API for an imported cluster
        const ssh = await connectCluster(cluster)
        try { return await fn(ssh) } finally { ssh.dispose?.() }
    }

    /** Installed?, storage reachable?, backups, restores, schedule — one round-trip. */
    status(cluster) {
        return this._ssh(cluster, async (ssh) => {
            const r = await run(ssh, [
                // a list that cannot be read says so (@@FAIL): it is not the same as an empty one
                `D=$(${KB} -n velero get deploy velero --ignore-not-found -o jsonpath='{.status.readyReplicas}/{.spec.replicas}' --request-timeout=20s 2>/dev/null) || echo "@@FAIL DEPLOY"; echo "@@DEPLOY $D"`,
                `echo "@@AGENT $(${KB} -n velero get ds node-agent -o jsonpath='{.status.numberReady}/{.status.desiredNumberScheduled}' 2>/dev/null)"`,
                `echo "@@BSL"; ${KB} -n velero get backupstoragelocations -o json --request-timeout=30s 2>/dev/null || { echo; echo "@@FAIL BSL"; }; echo`,
                `echo "@@BACKUPS"; ${KB} -n velero get backups.velero.io -o json --request-timeout=30s 2>/dev/null || { echo; echo "@@FAIL BACKUPS"; }; echo`,
                `echo "@@RESTORES"; ${KB} -n velero get restores.velero.io -o json --request-timeout=30s 2>/dev/null || { echo; echo "@@FAIL RESTORES"; }; echo`,
                `echo "@@SCHEDULES"; ${KB} -n velero get schedules.velero.io -o json --request-timeout=30s 2>/dev/null || { echo; echo "@@FAIL SCHEDULES"; }; echo`,
                `echo "@@NS"; ${KB} get ns -o jsonpath='{range .items[*]}{.metadata.name}{"\\n"}{end}' --request-timeout=20s 2>/dev/null || { echo; echo "@@FAIL NS"; }`
            ].join('; '))
            const failed = [...r.out.matchAll(/@@FAIL ([A-Z]+)/g)].map(m => m[1])
            if (!/@@DEPLOY/.test(r.out)) throw new Error(r.err || 'the cluster did not answer')
            if (failed.includes('NS') || failed.includes('DEPLOY')) throw new Error('the Kubernetes API did not answer')
            const sect = (name) => {
                const m = r.out.split(`@@${name}`)[1] || ''
                return m.split(/\n@@[A-Z]+/)[0].trim()
            }
            const deploy = (r.out.match(/@@DEPLOY ([^\n]*)/)?.[1] || '').trim()
            const agent = (r.out.match(/@@AGENT ([^\n]*)/)?.[1] || '').trim()
            const installed = !!deploy && deploy !== '/'
            if (installed && failed.length) throw new Error(`Velero's ${failed.map(x => ({ BSL: 'storage', BACKUPS: 'backups', RESTORES: 'restores', SCHEDULES: 'schedule' })[x]).join(', ')} could not be listed`)
            const bsl = items(sect('BSL')).find(b => b.metadata?.name === 'default') || items(sect('BSL'))[0]
            const schedule = items(sect('SCHEDULES')).find(s => s.metadata?.name === SCHEDULE_NAME)
            return {
                installed,
                ready: installed && /^(\d+)\/\1$/.test(deploy) && deploy !== '0/0',
                nodeAgent: agent || null,
                storage: bsl ? { phase: bsl.status?.phase || 'Unknown', message: bsl.status?.message || null, lastChecked: bsl.status?.lastValidationTime || null } : null,
                backups: items(sect('BACKUPS')).map(summarizeBackup).sort((a, b) => String(b.started).localeCompare(String(a.started))),
                restores: items(sect('RESTORES')).map(summarizeRestore).sort((a, b) => String(b.started).localeCompare(String(a.started))).slice(0, 20),
                schedule: schedule ? {
                    cron: schedule.spec?.schedule,
                    ttl: schedule.spec?.template?.ttl || null,
                    paused: !!schedule.spec?.paused,
                    problem: schedule.status?.phase === 'FailedValidation' ? (schedule.status.validationErrors || []).join(' · ') || 'Velero refused this schedule' : null,
                    lastBackup: schedule.status?.lastBackup || null
                } : null,
                namespaces: sect('NS').split('\n').map(s => s.trim()).filter(Boolean)
            }
        })
    }

    /** Back up namespaces (all when empty) incl. the files in their volumes. */
    backupNow(cluster, { namespaces = [], ttlDays = 30, exclude = [] } = {}) {
        if (!Array.isArray(namespaces) || namespaces.some(n => !NS_RE.test(n))) throw bad('Invalid namespace list')
        const ttl = Math.max(1, Math.min(365, parseInt(ttlDays, 10) || 30))
        const name = `kubeez-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}`
        return this._ssh(cluster, async (ssh) => {
            const ns = namespaces.length ? ` --include-namespaces ${namespaces.join(',')}` : excludeArg(exclude)
            const r = await run(ssh, `${VEL} backup create ${name}${ns} --ttl ${ttl * 24}h0m0s --wait=false 2>&1`)
            if (!r.ok) throw new Error(`Velero did not accept the backup: ${r.out || r.err}`)
            return { name }
        })
    }

    /**
     * Restore a backup.
     *   missing (default) → only what does not exist any more (Velero never overwrites)
     *   copy              → into new namespaces "<ns>-restored-<time>" (side by side)
     *   replace           → delete the chosen namespaces first, then restore them
     */
    checkRestore(backup, { namespaces = [], mode = 'missing' } = {}) {
        if (!NAME_RE.test(backup || '')) throw bad('Invalid backup name')
        if (!Array.isArray(namespaces) || namespaces.some(n => !NS_RE.test(n))) throw bad('Invalid namespace list')
        if (!['missing', 'copy', 'replace'].includes(mode)) throw bad('Invalid restore mode')
        if (mode !== 'missing' && !namespaces.length) throw bad('Choose the namespaces to copy or replace.')
        if (mode === 'replace' && namespaces.some(n => /^(kube-|velero$|default$)/.test(n))) throw bad('System namespaces (kube-*, default, velero) cannot be replaced.')
        return { backup, namespaces: [...new Set(namespaces)], mode }
    }

    // Before anything is deleted or created: the backup is there, finished, and
    // holds these namespaces; the storage answers. Throws 409 with the reason.
    async _restorable(ssh, backup, namespaces, mode) {
        const no = (why) => { throw Object.assign(new Error(`${why} Nothing was changed.`), { status: 409 }) }
        const r = await run(ssh, `${KB} -n velero get backups.velero.io ${backup} -o json --request-timeout=30s`)
        let b
        try { b = JSON.parse(r.out) } catch { b = null }
        if (!r.ok || !b) no(/not ?found/i.test(r.err) ? `The backup ${backup} does not exist any more.` : `The backup ${backup} could not be read: ${(r.err || 'no answer').slice(0, 200)}.`)
        const phase = b.status?.phase || 'New'
        if (!['Completed', 'PartiallyFailed'].includes(phase)) no(`The backup ${backup} cannot be restored: it is ${phase}.`)
        const included = b.spec?.includedNamespaces || [], excluded = b.spec?.excludedNamespaces || []
        const missing = namespaces.filter(n => (included.length && !included.includes('*') && !included.includes(n)) || excluded.includes(n))
        if (missing.length) no(`The backup ${backup} does not contain ${missing.join(', ')}.`)
        if (mode !== 'replace') return
        // "replace" deletes what runs now, so the backup must be whole and readable
        if (phase !== 'Completed') no(`The backup ${backup} finished with errors, so the namespaces were not deleted — restore it as a copy and check the data first.`)
        const s = await run(ssh, `${KB} -n velero get backupstoragelocations ${b.spec?.storageLocation || 'default'} -o jsonpath='{.status.phase}' --request-timeout=20s`)
        if (s.out !== 'Available') no(`The backup storage is ${s.out || 'not reachable'}, so the backup could not be restored now.`)
        const d = await run(ssh, `${VEL} backup describe ${backup} --details 2>&1`, { timeoutMs: 120e3 })
        const inside = namespacesIn(d.out)
        if (!inside) no(`The contents of ${backup} could not be read from the storage, so the namespaces were not deleted.`)
        const absent = namespaces.filter(n => !inside.includes(n))
        if (absent.length) no(`The backup ${backup} does not contain ${absent.join(', ')}.`)
    }

    restore(cluster, backup, opts = {}) {
        const { namespaces, mode } = this.checkRestore(backup, opts)
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(4, 14)
        const name = `${backup.slice(0, 40).replace(/-+$/, '')}-r${stamp}${Math.random().toString(36).slice(2, 5)}`
        return this._ssh(cluster, async (ssh) => {
            await this._restorable(ssh, backup, namespaces, mode)
            if (mode === 'replace') {
                const d = await run(ssh, `${KB} delete ns ${namespaces.join(' ')} --ignore-not-found --wait=true --timeout=300s 2>&1`, { timeoutMs: 330e3 })
                if (!d.ok) throw new Error(`Could not delete the namespaces before restoring: ${d.out || d.err}. What was deleted is still in the backup ${backup} — restore it with "Bring back what is missing" once they are gone.`)
            }
            let args = `--from-backup ${backup}`
            if (namespaces.length) args += ` --include-namespaces ${namespaces.join(',')}`
            const mappings = mode === 'copy' ? copyNames(namespaces, stamp) : []
            if (mappings.length) args += ` --namespace-mappings ${mappings.join(',')}`
            const r = await run(ssh, `${VEL} restore create ${name} ${args} --wait=false 2>&1`)
            if (!r.ok) throw new Error(`Velero did not accept the restore: ${r.out || r.err}${mode === 'replace' ? `. The namespaces are deleted — restore ${backup} again with "Bring back what is missing".` : ''}`)
            return { name, mappings }
        })
    }

    deleteBackup(cluster, backup) {
        if (!NAME_RE.test(backup || '')) throw bad('Invalid backup name')
        return this._ssh(cluster, async (ssh) => {
            const r = await run(ssh, `${VEL} backup delete ${backup} --confirm 2>&1`)
            if (!r.ok) throw new Error(r.out || r.err)
            return { deleting: backup }
        })
    }

    /** Daily (or custom cron) backup of everything; enabled=false removes it. */
    setSchedule(cluster, { enabled, cron = '0 2 * * *', ttlDays = 30, exclude = [] } = {}) {
        const schedule = enabled ? cleanCron(cron) : null
        const ttl = Math.max(1, Math.min(365, parseInt(ttlDays, 10) || 30))
        return this._ssh(cluster, async (ssh) => {
            if (!enabled) {
                const d = await run(ssh, `${KB} -n velero delete schedules.velero.io ${SCHEDULE_NAME} --ignore-not-found --request-timeout=30s`)
                if (!d.ok) throw new Error(`Automatic backups are still on — the cluster refused to remove the schedule: ${d.err || d.out}`)
                return { enabled: false }
            }
            // changed in place: a refused change leaves the schedule that runs now
            const manifest = {
                apiVersion: 'velero.io/v1', kind: 'Schedule', metadata: { name: SCHEDULE_NAME, namespace: 'velero' },
                spec: { schedule, template: { ttl: `${ttl * 24}h0m0s`, includedNamespaces: ['*'], excludedNamespaces: excluded(exclude) } }
            }
            const r = await run(ssh, `${KB} apply -f - --request-timeout=30s`, { stdin: JSON.stringify(manifest) })
            if (!r.ok) throw new Error(`The cluster did not accept the schedule: ${r.err || r.out}`)
            return { enabled: true, cron: schedule, ttlDays: ttl }
        })
    }

    /** Velero's own description of a backup or restore (errors, warnings, volumes). */
    describe(cluster, kind, name) {
        if (!['backup', 'restore'].includes(kind) || !NAME_RE.test(name || '')) throw bad('Invalid name')
        return this._ssh(cluster, async (ssh) => {
            const r = await run(ssh, `${VEL} ${kind} describe ${name} --details 2>&1 | head -200`)
            if (!r.out && !r.ok) throw new Error(r.err || 'Velero did not answer')
            return { text: r.out || r.err }
        })
    }
}

export const volumeBackupService = new VolumeBackupService()
