// How long a sign-in lasts: JWT_EXPIRES_IN (e.g. 30m, 12h, 7d, or seconds),
// default 24h, kept between 5 minutes and 30 days. The session token and its
// cookie use the same value, so neither outlives the other.
const UNIT = { s: 1, m: 60, h: 3600, d: 86400 }
const MIN = 5 * 60
const MAX = 30 * 86400
const DEFAULT = 24 * 3600

export function parseSessionTtl(value) {
    if (value === undefined || value === null || String(value).trim() === '') return DEFAULT
    const m = /^(\d+)\s*([smhd]?)$/i.exec(String(value).trim())
    if (!m) {
        console.warn(`JWT_EXPIRES_IN="${value}" is not a duration like 30m, 12h or 7d — using 24h`)
        return DEFAULT
    }
    const seconds = Number(m[1]) * UNIT[(m[2] || 's').toLowerCase()]
    return Math.min(Math.max(seconds, MIN), MAX)
}

/** Session lifetime in seconds (for the token) and milliseconds (for the cookie). */
export const SESSION_SECONDS = parseSessionTtl(process.env.JWT_EXPIRES_IN)
export const SESSION_MS = SESSION_SECONDS * 1000
