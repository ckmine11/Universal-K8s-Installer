// The schedules people pick, and a cron line in words ("every day at 02:00 UTC").
// Velero runs in a container whose clock is UTC.
export const PRESETS = [
    ['0 2 * * *', 'Every day'],
    ['0 */6 * * *', 'Every 6 hours'],
    ['0 2 * * 0', 'Every Sunday']
]
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const num = (s) => /^\d+$/.test(s)
const at = (h, m) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`

export function cronText(cron) {
    const [m, h, dom, mon, dow, more] = String(cron || '').trim().split(/\s+/)
    if (!dow || more) return cron || ''
    const any = dom === '*' && mon === '*'
    const every = /^\*\/(\d+)$/.exec(h)
    if (any && num(m) && every && dow === '*') return `every ${every[1]} hours`
    if (any && num(m) && h === '*' && dow === '*') return 'every hour'
    if (num(m) && num(h) && mon === '*') {
        if (any && dow === '*') return `every day at ${at(h, m)} UTC`
        if (any && /^[0-7]$/.test(dow)) return `every ${DAYS[dow]} at ${at(h, m)} UTC`
        if (num(dom) && dow === '*') return `on day ${dom} of every month at ${at(h, m)} UTC`
    }
    return `${cron} (UTC)`
}
