import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'

// Explorer, Docs, Admin Console
const toast = vi.fn()
let routes = {}
const calls = []
const res = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) })
const apiFetch = vi.fn(async (url, opts) => {
    const m = opts?.method || 'GET'
    calls.push([m, url, opts?.body ? JSON.parse(opts.body) : null])
    const keys = Object.keys(routes).sort((a, b) => b.length - a.length)
    const key = keys.find(k => k.includes(' ') && `${m} ${url}`.startsWith(k)) || keys.find(k => url.startsWith(k))
    const r = key ? routes[key] : {}
    return typeof r === 'function' ? r(url, opts) : res(r)
})
let user
vi.mock('../context/AuthContext', () => ({ apiFetch: (...a) => apiFetch(...a), useAuth: () => ({ user }) }))
vi.mock('../components/ToastProvider', () => ({ useToast: () => ({ toast }) }))

const Explorer = (await import('./Explorer')).default
const ExplorerTab = (await import('../components/explorer/ExplorerTab')).default
const HealthScoreCard = (await import('../components/explorer/HealthScoreCard')).default
const UpgradeSafetyCheck = (await import('../components/explorer/UpgradeSafetyCheck')).default
const AdminConsole = (await import('./AdminConsole')).default
const Docs = (await import('./Docs')).default

const Where = () => { const l = useLocation(); return <p data-testid="at">{l.pathname + l.search}</p> }
const show = (el, at = '/') => render(<MemoryRouter initialEntries={[at]}><Where /><Routes><Route path="/cluster/:id" element={<p>cluster page</p>} /><Route path="*" element={el} /></Routes></MemoryRouter>)
const click = (name, where = screen) => fireEvent.click(where.getByRole('button', { name }))
const sent = (m, part) => calls.filter(c => c[0] === m && c[1].includes(part))
beforeEach(() => {
    routes = {}; calls.length = 0; toast.mockReset(); user = { id: 'root', username: 'root', role: 'superadmin' }
    vi.stubGlobal('fetch', vi.fn(async () => res({ mode: 'selfhosted' })))
    vi.stubGlobal('IntersectionObserver', class { observe() { } disconnect() { } })
    Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('Explorer', () => {
    it('a failed cluster list is not "No clusters yet"; the only cluster opens straight away', async () => {
        routes['/api/clusters/list'] = () => res({ error: 'clusters.json cannot be read' }, 500)
        show(<Explorer />)
        expect(await screen.findByText(/clusters\.json cannot be read/)).toBeInTheDocument()
        expect(screen.queryByText(/No clusters yet/)).toBeNull()
        routes['/api/clusters/list'] = [{ id: 'c1', clusterName: 'main', addons: { explorer: true } }]
        click('Try again')
        expect(await screen.findByText('cluster page')).toBeInTheDocument()
        expect(screen.getByTestId('at')).toHaveTextContent('/cluster/c1?tab=explorer')
    })
    it('a failed install keeps the install page and says why', async () => {
        routes['POST /api/clusters/c1/addons'] = () => res({ error: 'Another job is running' }, 409)
        show(<ExplorerTab clusterId="c1" installed={false} canInstall />)
        click('Install the Explorer')
        expect(await screen.findByText('Another job is running')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Install the Explorer' })).toBeEnabled()
    })
    it('the answer of the cluster left behind is not shown for the next one', async () => {
        let first
        routes['/api/clusters/a/'] = () => new Promise(r => { first = r })
        routes['/api/clusters/b/'] = { installed: true, score: 91, passing: 9, warning: 1, danger: 0, top: [] }
        const at = (id) => <MemoryRouter><HealthScoreCard clusterId={id} installed /></MemoryRouter>
        const { rerender } = render(at('a')); rerender(at('b'))
        expect(await screen.findByText('91')).toBeInTheDocument()
        first(res({ installed: true, score: 12, top: [] })); await new Promise(r => setTimeout(r, 10))
        expect(screen.getByText('91')).toBeInTheDocument()
    })
    it('upgrade check: an error is not "install the Explorer"', async () => {
        routes['/api/clusters/c1/explorer-insights'] = () => res({ error: 'Cluster not found' }, 404)
        show(<UpgradeSafetyCheck clusterId="c1" target="1.36.0" />)
        expect(await screen.findByText(/could not run \(Cluster not found\)/)).toBeInTheDocument()
        expect(screen.queryByText(/add-on to check this upgrade/)).toBeNull()
    })
})

describe('Docs', () => {
    it('every topic has its section, in the same order', () => {
        show(<Docs />, '/docs')
        const menu = [...document.querySelector('nav').querySelectorAll('button')]   // by role takes seconds on this page
        expect(menu.length).toBeGreaterThan(20)
        const ids = [...document.querySelectorAll('section[id]')].map(s => s.id)
        expect(menu.map(b => { fireEvent.click(b); return window.location.hash.slice(1) })).toEqual(ids)
    })
    it('the search finds what is only in the text, and says so when there is nothing', () => {
        show(<Docs />, '/docs')
        const box = screen.getAllByLabelText('Search the docs')[0], menu = screen.getAllByRole('navigation')[0]
        fireEvent.change(box, { target: { value: 'sudoers' } })
        expect(within(menu).getByText('Mentioned in')).toBeInTheDocument()
        expect(within(menu).getByRole('button', { name: 'Deploy a Cluster' })).toBeInTheDocument()
        fireEvent.change(box, { target: { value: 'zzqq' } })
        expect(within(menu).getByText(/No topic matches/)).toBeInTheDocument()
    })
    it('a link to a topic opens it', async () => {
        show(<Docs />, '/docs#upgrade')
        await waitFor(() => expect(Element.prototype.scrollIntoView.mock.contexts.map(e => e.id)).toContain('upgrade'))
    })
})

describe('Admin Console', () => {
    const U = [
        { id: 'root', username: 'root', role: 'superadmin', orgId: 'o0', isOwner: true, clusters: 0, subscription: { plan: 'FREE' }, effective: { plan: 'FREE', maxClusters: 1, maxNodes: 5, maxMembers: 1 } },
        { id: 'ann', username: 'ann', email: 'ann@x.io', role: 'admin', orgId: 'o1', isOwner: true, clusters: 2, subscription: { plan: 'FREE', maxClusters: 1, maxNodes: 5, maxMembers: 1 }, effective: { plan: 'PRO', maxClusters: 10, maxNodes: 50, maxMembers: 5, trial: { daysLeft: 9 } } },
        { id: 'bob', username: 'bob', role: 'custom:x', orgId: 'o1', subscription: { plan: 'MEMBER' } },
        { id: 'pay', username: 'payer', role: 'admin', orgId: 'o2', isOwner: true, clusters: 1, subscription: { plan: 'PRO', provider: 'cashfree', cashfreeSubscriptionId: 's', paymentStatus: 'active', maxClusters: 10, maxNodes: 50, maxMembers: 5 } }]
    it('overview: money in its own currency, an error can be retried, the section is in the address', async () => {
        routes['/api/superadmin/stats'] = () => res({ error: 'users.json cannot be read' }, 500)
        show(<AdminConsole />, '/admin')
        expect(await screen.findByText(/users\.json cannot be read/)).toBeInTheDocument()
        routes['/api/superadmin/stats'] = { workspaces: { total: 3, suspended: 0 }, users: { total: 4, suspended: 1 }, plans: { FREE: 2, PRO: 1, ENTERPRISE: 0 }, trials: 1, revenue: { monthly: { USD: 49, INR: 3699 }, paying: 2, pastDue: 1, ending: 0, given: 0 }, clusters: { total: 1, totalNodes: 1, byStatus: { healthy: 1 } }, incidents: { total: 5, unresolved: 2 } }
        click('Try again')
        expect(await screen.findByText('$49 + ₹3,699')).toBeInTheDocument()
        expect(screen.getByText('2 paying · 1 payment failed')).toBeInTheDocument()
        routes['/api/superadmin/incidents'] = { total: 2, open: 1, incidents: [{ id: 1, title: 'Node down', open: true, target: 'w1', workspace: 'ann' }, { id: 2, title: 'Disk pressure', open: false, target: 'w2' }] }
        click('Incidents')
        expect(await screen.findByText('Closed')).toBeInTheDocument(); expect(screen.getAllByText('Open')).toHaveLength(1)
        expect(screen.getByTestId('at')).toHaveTextContent('/admin?section=incidents')
    })
    it('workspaces: trial, search, own account has no suspend, deleting a workspace asks for the name', async () => {
        routes['/api/superadmin/users'] = U
        routes['DELETE /api/superadmin/users/ann'] = { message: 'Deleted the workspace of ann' }
        show(<AdminConsole />, '/admin?section=tenants')
        expect(await screen.findByText('Pro trial · 9 days left')).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Suspend root' })).toBeNull()
        expect(screen.getByText('Custom role')).toBeInTheDocument()
        click('Delete ann')
        fireEvent.change(await screen.findByLabelText('Type ann to confirm'), { target: { value: 'anna' } }); click('Delete the workspace')
        await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Nothing was deleted' })))
        expect(sent('DELETE', '/users/ann')).toHaveLength(0)
        click('Delete ann')
        fireEvent.change(await screen.findByLabelText('Type ann to confirm'), { target: { value: 'ann' } }); click('Delete the workspace')
        await waitFor(() => expect(sent('DELETE', '/users/ann')[0][2]).toEqual({ workspace: true }))
        fireEvent.change(screen.getByLabelText('Find a workspace'), { target: { value: 'payer' } })
        expect(screen.queryByText('ann@x.io')).toBeNull()
    })
    it('the plan form: an error keeps what was typed; a Cashfree plan is locked with the reason', async () => {
        routes['/api/superadmin/users'] = U
        routes['PUT /api/superadmin/users/ann/limits'] = () => res({ error: 'The payment link must start with https://' }, 400)
        show(<AdminConsole />, '/admin?section=tenants')
        const plan = async (name) => click('Plan', within(await screen.findByRole('region', { name: `Workspace of ${name}` })))
        await plan('ann')
        fireEvent.change(screen.getByLabelText('Plan'), { target: { value: 'ENTERPRISE' } })
        expect(screen.getByLabelText('Clusters')).toHaveValue(9999)
        fireEvent.change(screen.getByLabelText('Price of the deal'), { target: { value: '499' } }); click('Save')
        expect(await screen.findByRole('alert')).toHaveTextContent(/https/)
        expect(screen.getByLabelText('Price of the deal')).toHaveValue(499)
        click('Cancel'); await plan('payer')
        expect(screen.getByText(/renewing Cashfree subscription/)).toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    })
    it('only for the Super Admin', () => { user.role = 'admin'; show(<AdminConsole />, '/admin'); expect(screen.getByText('Access Denied')).toBeInTheDocument(); expect(calls).toHaveLength(0) })
})
