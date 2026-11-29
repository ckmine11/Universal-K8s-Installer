// When a snapshot was taken, from its name: etcd-<kind>-YYYYmmdd-HHMMSS-UTC±hhmm
// is the node's own time and its offset ("-UTC0530" = +05:30, "-UTC-0800"); a
// name without an offset is UTC. Same rule as the server (etcdBackupService.js).
export function snapshotTime(name) {
    const m = String(name || '').match(/(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-UTC(-?)(\d{2})(\d{2}))?/)
    if (!m) return null
    const offset = m[8] ? (m[7] ? -1 : 1) * (+m[8] * 60 + +m[9]) : 0
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - offset * 60000)
}

// A moment in the viewer's own time zone, with the zone named ("IST", "GMT-8")
export function fmtSnapshotTime(date, opts = {}) {
    return new Date(date).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short', ...opts })
}
