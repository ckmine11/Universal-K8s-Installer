import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Session handling, the sign-in page, buying Pro — with the real AuthContext
vi.mock('../components/shell/AuroraBackground', () => ({ default: () => null }))
vi.mock('../components/auth/FeatureTicker', () => ({ default: () => null }))
vi.mock('@/components/lightswind/globe', () => ({ default: () => null }))
vi.mock('../components/ToastProvider', () => ({ useToast: () => ({ toast: vi.fn() }) }))
const { AuthProvider, useAuth, apiFetch } = await import('../context/AuthContext')
const Login = (await import('./Login')).default
const Pricing = (await import('./Pricing')).default
const UpgradeDialog = (await import('../components/billing/UpgradeDialog')).default
const PlanPanel = (await import('../components/settings/PlanPanel')).default

let routes, calls
const res = (b, status = 200) => ({ ok: status < 400, status, headers: new Headers({ 'content-type': 'application/json' }), json: async () => b, clone() { return this } })
const ME = { id: 'u1', username: 'ann', role: 'admin', orgId: 'o1' }
beforeEach(() => {
    calls = []; localStorage.clear(); window.history.replaceState(null, '', '/cluster/c1?tab=apps')
    routes = { '/api/auth/status': { setupRequired: false }, '/api/auth/options': { emailReset: true, signup: true, oauth: [] }, '/api/auth/me': () => res(ME), '/api/rbac/me': {} }
    vi.stubGlobal('fetch', vi.fn(async (url, o) => {
        calls.push([o?.method || 'GET', url, o?.body ? JSON.parse(o.body) : null])
        const k = Object.keys(routes).filter(k => url.startsWith(k)).sort((a, b) => b.length - a.length)[0], r = routes[k]
        return typeof r === 'function' ? r() : res(r ?? {})
    }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })
const State = () => { const a = useAuth(); return a.isLoading ? 'loading' : a.serverDown ? 'down' : a.isAuthenticated ? <p>in as {a.user.username}</p> : <Login /> }
const app = () => render(<MemoryRouter><AuthProvider><State /></AuthProvider></MemoryRouter>)
const type = (label, v) => fireEvent.change(screen.getByLabelText(label), { target: { value: v } })
const click = (name) => fireEvent.click(screen.getByRole('button', { name }))

describe('session', () => {
    it('a server that restarts does not sign anyone out', async () => {
        localStorage.setItem('user', JSON.stringify(ME)); routes['/api/auth/me'] = () => res({}, 503)
        vi.useFakeTimers({ shouldAdvanceTime: true })
        app()
        expect(await screen.findByText('down')).toBeInTheDocument()
        expect(localStorage.getItem('user')).toBeTruthy()
        routes['/api/auth/me'] = () => res(ME)
        await act(() => vi.advanceTimersByTimeAsync(5100))
        expect(screen.getByText('in as ann')).toBeInTheDocument()
    })
    it('an ended session: says so, the address stays, private data goes', async () => {
        localStorage.setItem('user', JSON.stringify(ME)); app()
        await screen.findByText('in as ann'); localStorage.setItem('kz.lastCluster', 'c1')
        routes['/api/clusters'] = () => res({ error: 'x' }, 401)
        await act(async () => { await Promise.all([apiFetch('/api/clusters/a'), apiFetch('/api/clusters/b')]) })
        expect(screen.getByText(/Your session has ended/)).toBeInTheDocument()
        expect(window.location.pathname + window.location.search).toBe('/cluster/c1?tab=apps')
        expect(localStorage.getItem('kz.lastCluster')).toBeNull(); expect(localStorage.getItem('user')).toBeNull()
    })
})

describe('sign-in page', () => {
    it('a burned confirmation code stays on "Confirm your email" (not password reset)', async () => {
        routes['/api/auth/login'] = () => res({ error: 'Confirm your email first', code: 'EMAIL_UNVERIFIED', identifier: 'ann' }, 403)
        routes['/api/auth/verify-email'] = () => res({ error: 'Too many wrong codes', code: 'CODE_BURNED' }, 400)
        app(); await screen.findByText('Welcome back')
        type('Username or email', 'ann'); type('Password', 'secret123'); click('Sign in')
        expect(await screen.findByText('Confirm your email')).toBeInTheDocument()
        type('6-digit code', '111111'); click('Confirm and open workspace')
        expect(await screen.findByRole('alert')).toHaveTextContent('Too many wrong codes')
        expect(screen.getByText('Confirm your email')).toBeInTheDocument()
    })
    it('reset: the wrong password typed before is not filled in as the new one', async () => {
        routes['/api/auth/verify-reset-code'] = { ticket: 't' }
        app(); await screen.findByText('Welcome back')
        type('Username or email', 'ann'); type('Password', 'wrongone1'); click('Forgot password?')
        expect(screen.getByLabelText('Email address or username')).toHaveValue('ann'); click('Send code')
        fireEvent.change(await screen.findByLabelText('6-digit code'), { target: { value: '123456' } }); click('Verify code')
        expect(await screen.findByLabelText('New password')).toHaveValue('')
        type('New password', 'brandnew123'); type('Repeat the new password', 'brandnew123'); click('Save new password')
        expect(await screen.findByText(/Password changed/)).toBeInTheDocument()
        expect(calls.find(c => c[1].endsWith('/reset-password'))[2]).toEqual({ identifier: 'ann', ticket: 't', newPassword: 'brandnew123' })
    })
})

describe('billing', () => {
    const plan = { plan: 'FREE', canBuy: true, usage: {}, limits: {}, features: [], capabilities: [], checkout: { currencies: ['INR'], prices: { INR: { monthly: 3699 } }, prepaid: {} } }
    const pricing = () => render(<MemoryRouter><Pricing /></MemoryRouter>)
    it('Plans: an error can be retried; only admins get Upgrade; a self-hosted server has a license', async () => {
        routes['/api/billing/plan'] = () => res({ error: 'store broken' }, 500)
        pricing(); expect(await screen.findByText(/store broken/)).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: /Upgrade to Pro/ })).toBeNull()
        routes['/api/billing/plan'] = plan; click('Try again')
        expect((await screen.findAllByRole('button', { name: /Upgrade to Pro/ })).length).toBe(2)
        expect(screen.queryByText(/prorated/)).toBeNull(); cleanup()
        routes['/api/billing/plan'] = { ...plan, canBuy: false }; pricing()
        expect(await screen.findByText(/A workspace admin can upgrade/)).toBeInTheDocument(); expect(screen.queryByRole('button', { name: /Upgrade to Pro/ })).toBeNull(); cleanup()
        routes['/api/billing/plan'] = { ...plan, checkout: null }; pricing()
        expect(await screen.findByRole('link', { name: /Activate a license/ })).toHaveAttribute('href', '/settings?tab=licensing')
    })
    it('Upgrade dialog: prices that did not load are an error, not "not set up"; Back from Cashfree frees the button', async () => {
        routes['/api/cashfree/options'] = () => res({ error: 'try later' }, 503)
        const close = vi.fn(); render(<UpgradeDialog onClose={close} />)
        expect(await screen.findByText(/try later/)).toBeInTheDocument(); expect(screen.queryByText(/not set up/)).toBeNull()
        routes['/api/cashfree/options'] = { available: true, ...plan.checkout, mode: 'sandbox' }; click('Try again')
        fireEvent.change(await screen.findByLabelText(/Mobile number/), { target: { value: '9876543210' } })
        routes['/api/cashfree/checkout'] = () => new Promise(() => { })
        click(/Continue to payment/); expect(screen.queryByRole('button', { name: /Continue to payment/ })).toBeNull()
        fireEvent.keyDown(window, { key: 'Escape' }); expect(close).not.toHaveBeenCalled()
        act(() => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })) })
        expect(screen.getByRole('button', { name: /Continue to payment/ })).toBeEnabled()
        fireEvent.keyDown(window, { key: 'Escape' }); expect(close).toHaveBeenCalled()
    })
    it('Plan & limits: 9999 is no limit; cancelling after a failed payment says Free at once', async () => {
        const data = { plan: 'PRO Subscription', planCode: 'PRO', status: 'active', autoRenew: true, paymentStatus: 'past_due', billingProvider: 'cashfree', maxClusters: 9999, maxNodes: 50, activeClustersCount: 2, activeNodesCount: 3 }
        render(<PlanPanel mode="saas" license={{ data, reload() { } }} />)
        expect(screen.getByText('2 · no limit')).toBeInTheDocument(); expect(screen.getByText('3 of 50')).toBeInTheDocument()
        click('Cancel subscription'); expect(await screen.findByText(/on Free at once/)).toBeInTheDocument()
    })
    it('an expired license says so', () => {
        render(<PlanPanel mode="selfhosted" license={{ data: { plan: 'PRO', status: 'expired', expiresAt: '2026-12-01T00:00:00Z', maxClusters: 1, maxNodes: 5, activeClustersCount: 0, activeNodesCount: 0 }, reload() { } }} />)
        expect(screen.getByText(/Expired — the Free limits apply/)).toBeInTheDocument(); expect(screen.getByText('Ended')).toBeInTheDocument()
    })
})
