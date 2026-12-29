// A promo code from a link (…?coupon=LAUNCH30) is kept for 30 days, so it is
// still there after signing up; the Upgrade dialog and the Plans page apply it.
const KEY = 'kz_coupon'
const DAYS = 30

const clean = (v) => String(v || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32)

export function rememberCouponFromUrl(search = window.location.search) {
    try {
        const code = clean(new URLSearchParams(search).get('coupon'))
        if (code) localStorage.setItem(KEY, JSON.stringify({ code, at: Date.now() }))
    } catch { /* storage blocked: the code can still be typed */ }
}

export function savedCoupon() {
    try {
        const v = JSON.parse(localStorage.getItem(KEY) || 'null')
        return v?.code && Date.now() - v.at < DAYS * 864e5 ? v.code : null
    } catch { return null }
}

export function rememberCoupon(code) {
    try { if (clean(code)) localStorage.setItem(KEY, JSON.stringify({ code: clean(code), at: Date.now() })) } catch { /* ignore */ }
}

export function forgetCoupon() {
    try { localStorage.removeItem(KEY) } catch { /* ignore */ }
}
