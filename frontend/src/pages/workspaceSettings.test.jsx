import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

// Delivery settings, Team & Roles, Approvals, Alerts, Settings
const toast = vi.fn()
let routes = {}
const calls = []
const res = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, clone() { return this }, headers: { get: () => 'application/json' } })
const apiFetch = vi.fn(async (url, opts) => {
    const m = opts?.method || 'GET'
    calls.push([m, url, opts?.body ? JSON.parse(opts.body) : null, opts?.headers || {}])
    const keys = Object.keys(routes).sort((a, b) => b.length - a.length)
    const key = keys.find(k => k.includes(' ') && `${m} ${url}`.startsWith(k)) || keys.find(k => url.startsWith(k))
    const r = key ? routes[key] : {}
    return typeof r === 'function' ? r(url, opts) : res(r)
})
let user
vi.mock('../context/AuthContext', () => ({ apiFetch: (...a) => apiFetch(...a), useAuth: () => ({ user, access: {} }) }))
vi.mock('../components/ToastProvider', () => ({ useToast: () => ({ toast }) }))
vi.mock('../components/billing/UpgradeDialog', () => ({ default: () => <div>upgrade dialog</div>, confirmCashfreeReturn: vi.fn() }))

const { parseSet } = await import('../components/delivery/settings/bits')
const DeliverySettings = (await import('./DeliverySettings')).default
const Approvals = (await import('./Approvals')).default
const ApprovalGate = (await import('../components/shell/ApprovalGate')).default
const AdminUsers = (await import('./AdminUsers')).default
const AlertsPanel = (await import('../components/AlertsPanel')).default
const Settings = (await import('./Settings')).default
const { loadFeatures } = await import('../config/features')

const show = (el, at = '/') => render(<MemoryRouter initialEntries={[at]}><Routes><Route path="/admin" element={<p>admin console</p>} /><Route path="*" element={el} /></Routes></MemoryRouter>)
const sent = (m, part) => calls.filter(c => c[0] === m && c[1].includes(part))
const click = (name, where = screen) => fireEvent.click(where.getByRole('button', { name }))
beforeEach(() => { routes = {}; calls.length = 0; toast.mockReset(); user = { id: 'u1', username: 'asha', role: 'admin' }; vi.stubGlobal('fetch', vi.fn(async () => res({ mode: 'saas' }))) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('Delivery settings', () => {
    const E = [{ id: 'e1', name: 'staging', clusterId: 'c1', clusterName: 'main', namespace: 'stage', chatRules: 2 }, { id: 'e2', name: 'prod', clusterId: 'c1', clusterName: 'main', namespace: 'shop', protected: true, autoRollback: 'off' }]
    const setup = async () => {
        routes = {
            '/api/features': { enabled: {}, features: ['promotion', 'autoRollback', 'cveGate'].map(key => ({ key, included: true })) },
            '/api/delivery/environments': { environments: E, canManage: true }, '/api/delivery/repos': { repos: [{ id: 'r1', name: 'acme', url: 'https://x' }], canManage: true },
            '/api/delivery/freezes': { freezes: [], canManage: true }, '/api/clusters/list': [{ id: 'c1', clusterName: 'main' }], '/api/approvals': { approvers: ['asha'] },
            '/api/clusters/c1/apps': { releases: [] }, '/api/clusters/c1/apps/namespaces': { namespaces: [] }, '/api/delivery/git': { accounts: [] }
        }
        await loadFeatures()
    }
    it('tags stay text, numbers only when nothing is lost, and a part without "=" is refused', () => {
        expect(parseSet('image.tag=1.10, replicas=3, on=true, cpu=0.50, id=007')).toEqual({ 'image.tag': '1.10', replicas: 3, on: true, cpu: '0.50', id: '007' })
        expect(() => parseSet('image.tag')).toThrow(/key=value/)
        expect(parseSet('image.tag=', { skipEmpty: true })).toEqual({})
    })
    it('a policy change sends only that field; one approver is warned about; removing says what goes with it', async () => {
        await setup(); show(<DeliverySettings />)
        fireEvent.change(await screen.findByLabelText('Auto-rollback of prod'), { target: { value: 'ask' } })
        await waitFor(() => expect(sent('PUT', '/environments/e2')[0][2]).toEqual({ autoRollback: 'ask' }))
        expect(await screen.findByText(/needs two people who can approve/)).toBeInTheDocument()
        click('Remove staging')
        expect(await screen.findByText(/2 "deploy from chat" rules for it are removed too/)).toBeInTheDocument()
        click('Cancel'); expect(sent('DELETE', '/environments')).toHaveLength(0)
    })
    it('a list that fails says so and can be loaded again', async () => {
        await setup(); routes['/api/delivery/freezes'] = () => res({ error: 'delivery.json cannot be read' }, 500)
        show(<DeliverySettings />)
        expect(await screen.findByText(/Could not load the change freezes: delivery\.json/)).toBeInTheDocument()
        routes['/api/delivery/freezes'] = { freezes: [], canManage: true }
        click('Try again')
        expect(await screen.findByText('No freeze planned.')).toBeInTheDocument()
    })
    it('promotes what was compared — not what the fields say now — and a freeze asks an admin why', async () => {
        await setup()
        routes['POST /api/delivery/compare'] = { release: 'web', a: { env: E[0], release: { chart: 'web', version: '2', revision: 1, status: 'deployed' } }, b: { env: E[1], release: { chart: 'web', version: '1', revision: 4, status: 'deployed' } }, values: [{ key: 'image.tag', a: '2', b: '1' }, { key: 'mine', b: 1, only: 'b' }] }
        let n = 0
        routes['POST /api/delivery/promote-release'] = () => n++ ? res({ promoted: { chart: 'web', version: '2', values: ['image.tag=2'] }, clusterId: 'c1' }) : res({ error: 'Change freeze: sale. As an admin you may override it.' }, 423)
        show(<DeliverySettings />, '/delivery?tab=promote')
        await screen.findAllByRole('option', { name: /staging/ })
        fireEvent.change(screen.getByLabelText('From'), { target: { value: 'e1' } }); fireEvent.change(screen.getByLabelText('To'), { target: { value: 'e2' } }); fireEvent.change(screen.getByLabelText('Release'), { target: { value: 'web' } })
        click('Compare')
        expect(await screen.findByLabelText('Take over mine')).toBeDisabled()
        click('Promote')
        const q = await screen.findByRole('dialog'); expect(q).toHaveTextContent(/prod is protected/); click('Promote', within(q))
        fireEvent.change(await screen.findByLabelText(/Override as admin/), { target: { value: 'urgent fix' } }); click('Do it anyway')
        await waitFor(() => expect(sent('POST', '/promote-release')).toHaveLength(2))
        expect(sent('POST', '/promote-release')[1][2]).toEqual({ release: 'web', from: 'e1', to: 'e2', repoId: 'r1', keys: ['image.tag'], overrideFreeze: 'urgent fix' })
        fireEvent.change(screen.getByLabelText('Release'), { target: { value: 'api' } })
        expect(screen.queryByLabelText('Take over mine')).toBeNull()
    })
    it('a freeze with an empty date cannot be sent (and does not break the page)', async () => {
        await setup(); show(<DeliverySettings />)
        await screen.findByText('No freeze planned.')
        click('Plan a freeze')
        const form = await screen.findByRole('form', { name: 'Plan a change freeze' })
        fireEvent.change(within(form).getByLabelText('Why'), { target: { value: 'sale' } })
        expect(screen.getByRole('button', { name: 'Plan freeze' })).toBeEnabled()
        fireEvent.change(within(form).getByLabelText('Until'), { target: { value: '' } })
        expect(screen.getByRole('button', { name: 'Plan freeze' })).toBeDisabled()
    })
})

describe('Approvals', () => {
    const DATA = { canApprove: true, allowed: true, approvers: ['asha'], settings: { actions: { hibernate: true } }, actions: [{ key: 'hibernate', label: 'Hibernate a namespace' }, { key: 'rollout', label: 'Canary steps' }], requests: [{ id: 'q1', kind: 'action', status: 'pending', summary: 'Hibernate dev', reason: 'night', requestedBy: { id: 'u1', username: 'asha' }, createdAt: '2026-12-31T10:00:00Z' }] }
    it('a failed load is an error with a retry; my request says when nobody can approve it', async () => {
        routes['/api/approvals'] = () => res({ error: 'down' }, 500); show(<Approvals />)
        expect(await screen.findByText(/Could not load the approvals: down/)).toBeInTheDocument()
        routes['/api/approvals'] = DATA; click('Try again')
        expect(await screen.findByText(/Nobody else here can approve it/)).toBeInTheDocument()
    })
    it('without the plan a protected action can still be taken off, but not added', async () => {
        routes['/api/approvals'] = { ...DATA, allowed: false }; show(<Approvals />)
        expect(await screen.findByLabelText('Canary steps')).toBeDisabled()
        fireEvent.click(screen.getByLabelText('Hibernate a namespace'))
        fireEvent.click(await screen.findByRole('button', { name: 'Stop asking' }))
        await waitFor(() => expect(sent('PUT', '/settings')[0][2]).toEqual({ actions: { hibernate: false } }))
    })
    const gate = (info, options = { method: 'POST', body: '{"a":1}' }) => window.__kubeezApprovalGate({ url: '/api/clusters/c1/hibernate', options, info: { action: 'hibernate', clusterId: 'c1', summary: 'Hibernate dev', approvers: ['bob'], ...info }, response: res({ error: 'needs approval' }, 428) })
    it('the gate: two at once wait in line; an approved one runs once and the page gets its answer', async () => {
        show(<ApprovalGate />); await waitFor(() => expect(window.__kubeezApprovalGate).toBeTypeOf('function'))
        routes['POST /api/clusters/c1/hibernate'] = { ok: 'done' }
        routes['POST /api/approvals'] = { id: 'q9', status: 'approved', decidedBy: { username: 'bob' } }
        const one = gate({}), two = gate({ summary: 'Second one', approvers: [] })
        fireEvent.change(await screen.findByLabelText('Why'), { target: { value: 'night shift' } }); click('Ask for approval')
        expect(await (await one).json()).toEqual({ ok: 'done' })
        expect(sent('POST', '/hibernate')).toHaveLength(1); expect(sent('POST', '/hibernate')[0][3]['x-kubeez-approval']).toBe('q9')
        expect(await screen.findByText('Second one')).toBeInTheDocument(); expect(screen.getByText(/Nobody else in this workspace can approve it/)).toBeInTheDocument()
        click('Cancel'); expect((await two).status).toBe(428)
    })
    it('the gate: approved but no answer from the server is not "needs approval"', async () => {
        show(<ApprovalGate />); await waitFor(() => expect(window.__kubeezApprovalGate).toBeTypeOf('function'))
        routes['POST /api/clusters/c1/hibernate'] = () => { throw new Error('Failed to fetch') }
        const p = gate({ existing: { id: 'q1', status: 'approved' } }); const failed = expect(p).rejects.toThrow('Failed to fetch')
        expect(await screen.findByText(/Check whether it was done/)).toBeInTheDocument()
        fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[1]); await failed
    })
})

describe('Team & Roles', () => {
    const U = [{ id: 'u1', username: 'asha', email: 'asha@x.io', role: 'admin', ai: 'apply', isOwner: true }, { id: 'u2', username: 'ravi', email: 'ravi@x.io', role: 'custom:gone', roleName: 'Deleted role', roleMissing: true, ai: 'none', clusterAccess: [{ type: 'cluster', clusterId: 'old', role: 'viewer' }, { type: 'cluster', clusterId: 'c1', role: 'viewer', namespaces: ['dev'] }] }, { id: 'u3', username: 'root', role: 'superadmin', ai: 'apply' }]
    const META = { allowed: true, builtin: ['admin', 'operator', 'viewer'].map(key => ({ key, name: key, members: [], kube: 'read' })), custom: [] }
    const setup = () => { routes = { '/api/admin/users': { users: U, seats: { used: 3, max: 5 } }, '/api/roles': META, '/api/rbac': { matrix: [] }, '/api/clusters/list': [{ id: 'c1', clusterName: 'main' }] } }
    it('members that cannot be loaded are an error, not "nobody"', async () => {
        setup(); routes['/api/admin/users'] = () => res({ error: 'down' }, 500); show(<AdminUsers />)
        expect(await screen.findByText(/Could not load the members: down/)).toBeInTheDocument(); expect(screen.queryByText(/Nobody with this role/)).toBeNull()
    })
    it('making someone an admin is asked first; a deleted role is shown; the super admin is not editable; search by email', async () => {
        setup(); show(<AdminUsers />)
        const role = await screen.findByLabelText('Role of ravi')
        expect(role).toHaveValue('custom:gone'); expect(screen.getByText(/Their role was deleted/)).toBeInTheDocument(); expect(screen.queryByLabelText('Role of root')).toBeNull()
        fireEvent.change(role, { target: { value: 'admin' } })
        expect(await screen.findByText(/An admin may do everything/)).toBeInTheDocument(); expect(sent('PUT', '/role')).toHaveLength(0)
        click('Change role'); await waitFor(() => expect(sent('PUT', '/role')[0][2]).toEqual({ role: 'admin' }))
        fireEvent.change(screen.getByLabelText('Search members'), { target: { value: 'ravi@x' } }); expect(screen.queryByText('root')).toBeNull()
    })
    it('cluster access: a rule of a deleted cluster goes; "only these namespaces" left empty is refused', async () => {
        setup(); show(<AdminUsers />)
        fireEvent.click(await screen.findByLabelText('Cluster access of ravi'))
        expect(await screen.findByText(/1 rule for deleted clusters is removed/)).toBeInTheDocument()
        fireEvent.change(screen.getByLabelText('Namespace list'), { target: { value: '' } }); click('Save access')
        expect(await screen.findByText(/an empty list would open every namespace/)).toBeInTheDocument(); expect(sent('PUT', 'cluster-access')).toHaveLength(0)
        fireEvent.change(screen.getByLabelText('Namespace list'), { target: { value: 'dev' } }); click('Save access')
        await waitFor(() => expect(sent('PUT', 'cluster-access')[0][2]).toEqual({ rules: [{ type: 'cluster', clusterId: 'c1', role: 'viewer', namespaces: ['dev'] }] }))
    })
})

describe('Alerts', () => {
    const DATA = { channels: [{ id: 'k1', type: 'telegram', name: 'Team', enabled: true, config: { chatId: '-1' }, chatDeploys: 1 }], types: { telegram: { label: 'Telegram', fields: ['botToken', 'chatId'], secret: ['botToken'] } }, events: {}, clusters: [], rules: { events: {}, cooldownMinutes: 15, quietHours: { enabled: false, start: '22:00', end: '07:00', timezone: 'UTC' }, escalation: { enabled: true, afterMinutes: 15, channelIds: ['k1'] } }, history: [{ title: 'Node down', outcome: '0/1 delivered', at: '2026-12-31T10:00:00Z', failures: [{ id: 'k1', error: 'chat not found' }] }], linksConfigured: true }
    it('load error with retry; why a delivery failed; pause sends only that; delete says what else stops', async () => {
        routes['/api/notifications'] = () => res({ error: 'down' }, 500); show(<AlertsPanel />)
        expect(await screen.findByText(/Could not load the alert channels: down/)).toBeInTheDocument()
        routes['/api/notifications'] = DATA; click('Try again')
        expect(await screen.findByText('Team: chat not found')).toBeInTheDocument()
        click('Pause Team'); await waitFor(() => expect(sent('PUT', '/channels/k1')[0][2]).toEqual({ enabled: false }))
        await waitFor(() => expect(screen.getByLabelText('Delete Team')).toBeEnabled()); click('Delete Team')
        expect(await screen.findByText(/escalation is switched off/)).toHaveTextContent(/no longer deploy from this chat/)
        click('Delete channel'); await waitFor(() => expect(sent('DELETE', '/channels/k1')).toHaveLength(1))
    })
})

describe('Settings', () => {
    const PLAN = { plan: 'Free Tier', planCode: 'FREE', status: 'active', maxClusters: 1, maxNodes: 3, activeClustersCount: 1, activeNodesCount: 2 }
    it('an unknown tab shows the plan, the old health tab goes to the admin console, a failed load can be tried again', async () => {
        routes['/api/license/status'] = () => res({ error: 'down' }, 500); show(<Settings />, '/settings?tab=nonsense')
        expect(await screen.findByText(/Could not load your plan: down/)).toBeInTheDocument()
        routes['/api/license/status'] = PLAN; click('Try again'); expect(await screen.findByText('Upgrade to Pro')).toBeInTheDocument()
        cleanup(); show(<Settings />, '/settings?tab=health'); expect(await screen.findByText('admin console')).toBeInTheDocument()
    })
    it('a running trial can upgrade too', async () => {
        routes['/api/license/status'] = { ...PLAN, plan: 'Pro trial — 5 days left', planCode: 'PRO', trial: { daysLeft: 5 }, expiresAt: '2027-01-06T00:00:00Z' }; show(<Settings />, '/settings')
        fireEvent.click(await screen.findByText('Upgrade to Pro')); expect(screen.getByText('upgrade dialog')).toBeInTheDocument()
    })
    it('backups: whose clusters are in them; a restore is compared first and a refusal is said in the dialog', async () => {
        routes['/api/license/status'] = { ...PLAN, planCode: 'PRO' }
        routes['/api/health/backups'] = { backupSystem: { covers: { mine: ['prod'], others: [{ username: 'bob', clusters: ['stage'] }] }, stats: { totalBackups: 1, totalSizeMB: 0.1 }, recentBackups: [{ filename: 'b1.json', size: '2 KB', created: '2026-12-30T10:00:00Z' }] } }
        routes['/api/health/backups/preview'] = { success: true, counts: { added: 0, changed: 0, removed: 1, unchanged: 1 }, added: [], changed: [], removed: [{ clusterName: 'new', nodeCount: 2 }] }
        routes['POST /api/health/backups/restore'] = () => res({ error: 'needs a second admin' }, 409)
        show(<Settings />, '/settings?tab=backups')
        expect(await screen.findByText(/stage: added by bob, so only in their backups/)).toBeInTheDocument()
        click('Restore…'); expect(await screen.findByText(/removed from KubeEZ/)).toBeInTheDocument()
        click('Restore'); expect(await screen.findByText('needs a second admin')).toBeInTheDocument()
    })
    it('password: same rule as the server; a member gets only this tab; no form without a password', async () => {
        user = { id: 'u5', username: 'vic', role: 'viewer' }; routes['/api/license/status'] = PLAN; show(<Settings />, '/settings')
        expect(screen.getAllByRole('tab')).toHaveLength(1)
        fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'old-secret' } }); fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'password' } })
        expect(screen.getByText('Too easy to guess')).toBeInTheDocument()
        for (const l of ['New password', 'New password again']) fireEvent.change(screen.getByLabelText(l), { target: { value: 'blue kite 42' } })
        routes['POST /api/auth/change-password'] = () => res({ error: 'Current password is incorrect' }, 400); click('Change password')
        expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument()
        cleanup(); user = { ...user, passwordSet: false }; show(<Settings />, '/settings'); expect(screen.getByText(/Forgot password/)).toBeInTheDocument(); expect(screen.queryByLabelText('New password')).toBeNull()
    })
})
