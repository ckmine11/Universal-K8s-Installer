import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const toast = vi.fn()
let routes = {}
const calls = []
const res = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, clone() { return this }, headers: { get: () => 'application/json' } })
// the longest matching "METHOD /path" wins, then "/path"
const apiFetch = vi.fn(async (url, opts) => {
    const m = opts?.method || 'GET'
    calls.push([m, url, opts?.body ? JSON.parse(opts.body) : null])
    const keys = Object.keys(routes).sort((a, b) => b.length - a.length)
    const key = keys.find(k => k.includes(' ') && `${m} ${url}`.startsWith(k)) || keys.find(k => url.startsWith(k))
    const r = key ? routes[key] : {}
    return typeof r === 'function' ? r(url, opts) : res(r)
})
const user = { id: 'u1', username: 'asha', role: 'admin' }
vi.mock('../context/AuthContext', () => ({ apiFetch: (...a) => apiFetch(...a), useAuth: () => ({ user, access: {} }) }))
vi.mock('../components/ToastProvider', () => ({ useToast: () => ({ toast }) }))

const { default: BackupsTab, assess } = await import('../components/backups/BackupsTab')
const VolumeBackupPanel = (await import('../components/VolumeBackupPanel')).default
const AppsTab = (await import('../components/apps/AppsTab')).default
const GitOpsTab = (await import('../components/gitops/GitOpsTab')).default
const { cronText } = await import('../components/backups/cronText')

const show = (el) => render(<MemoryRouter>{el}</MemoryRouter>)
const sent = (m, part) => calls.filter(c => c[0] === m && c[1].includes(part))
const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86400e3).toISOString()
beforeEach(() => { routes = {}; calls.length = 0; toast.mockReset(); localStorage.clear(); sessionStorage.clear() })
afterEach(() => cleanup())

const ETCD = { backups: [{ filename: 'etcd-manual-20261231-010101-UTC0000.db', created: iso(1), size: 1000, type: 'manual', verified: true }], retentionDays: 45, controlPlanes: 1, offsite: { connected: false } }
const VOL = { config: { configured: true, source: 'custom', provider: 'minio', endpoint: 'http://m:9000', bucket: 'vel', prefix: 'p', region: 'us-east-1', accessKeyHint: '••••1234' }, offsite: { connected: false }, runningJob: null, installed: true, storage: { phase: 'Available' }, nodeAgent: '2/2', schedule: null, restores: [], namespaces: ['shop', 'team-a', 'kube-system', 'velero', 'default'],
    backups: [{ name: 'daily-1', phase: 'Completed', started: iso(1), namespaces: ['*'] }, { name: 'half-1', phase: 'PartiallyFailed', started: iso(2), namespaces: ['shop'] }] }

describe('Backups overview', () => {
    it('what could not be checked is neither good nor bad, and nothing spins forever', () => {
        const e = assess({ error: 'x' }, { error: 'y' })
        expect(e.loading).toBe(false); expect(e.score).toBeNull()
        expect(e.tiles.map(t => t.tone)).toEqual(['unknown', 'unknown', 'unknown', 'unknown'])
        expect(e.recs).toEqual([])
        expect(assess(null, null).loading).toBe(true)
        expect(assess(ETCD, VOL).score).toBeGreaterThan(0)
    })
    it('both panels failing: said on the page, with a retry', async () => {
        routes['/api/clusters/c1/etcd/backups'] = () => res({ error: 'no route to host' }, 502)
        routes['/api/clusters/c1/volume-backups'] = { config: { configured: true, bucket: 'b' }, error: 'Could not read Velero: timeout' }
        show(<BackupsTab clusterId="c1" clusterName="prod" canManage />)
        expect(await screen.findByText(/no route to host/)).toBeInTheDocument()
        expect(screen.getAllByText('Could not be checked')).toHaveLength(4)
        expect(screen.queryByText(/not installed/i)).toBeNull()
    })
    it('schedules in words', () => {
        expect(cronText('0 2 * * *')).toBe('every day at 02:00 UTC'); expect(cronText('0 */6 * * *')).toBe('every 6 hours')
        expect(cronText('30 1 * * 0')).toBe('every Sunday at 01:30 UTC'); expect(cronText('1-5 2 * * *')).toBe('1-5 2 * * * (UTC)')
    })
})

describe('Volume backups', () => {
    const open = async (data = VOL) => { routes['GET /api/clusters/c1/volume-backups'] = () => res(data); show(<VolumeBackupPanel clusterId="c1" clusterName="prod" canManage />); return screen.findByText('Volume Backups') }
    it('an unreachable cluster is an error with a retry, never "Install Velero"', async () => {
        await open({ config: VOL.config, error: 'Could not read: timeout' })
        expect(await screen.findByText(/Could not read: timeout/)).toBeInTheDocument()
        expect(screen.queryByText('Install Velero')).toBeNull()
        routes['GET /api/clusters/c1/volume-backups'] = () => res(VOL)
        fireEvent.click(screen.getByText('Try again'))
        expect(await screen.findByText('Back up now')).toBeInTheDocument()
    })
    it('Install Velero uses the storage that is saved', async () => {
        await open({ ...VOL, installed: false })
        fireEvent.click(await screen.findByText('Install Velero'))
        await waitFor(() => expect(sent('PUT', '/config')[0][2]).toEqual({ useSaved: true, allowSameCluster: false }))
    })
    it('Change storage starts from what is set', async () => {
        await open()
        fireEvent.click(await screen.findByText('Change storage'))
        expect(screen.getByLabelText('Endpoint').value).toBe('http://m:9000'); expect(screen.getByLabelText('Bucket').value).toBe('vel')
        expect(screen.getByLabelText('Secret key').placeholder).toBe('keep current')
    })
    it('replace: needs a namespace and the cluster name; default is not offered; a refusal stays in the dialog', async () => {
        await open()
        fireEvent.click((await screen.findAllByText('Restore'))[0])
        const d = within(screen.getByRole('dialog'))
        fireEvent.click(d.getByLabelText(/Replace \(delete first\)/))
        expect(d.queryByRole('checkbox', { name: 'default' })).toBeNull()
        const go = () => d.getByText('Delete and restore').closest('button')
        fireEvent.click(d.getByRole('checkbox', { name: 'shop' })); expect(go()).toBeDisabled()
        fireEvent.change(d.getByLabelText(/to confirm/), { target: { value: 'prod' } }); expect(go()).toBeEnabled()
        routes['POST /api/clusters/c1/volume-backups/restores'] = () => res({ error: 'The backup storage is Unavailable' }, 409)
        fireEvent.click(go())
        expect(await d.findByRole('alert')).toHaveTextContent('Unavailable')
        expect(sent('POST', '/restores')[0][2]).toEqual({ backup: 'daily-1', namespaces: ['shop'], mode: 'replace' })
    })
    it('a namespace deleted since can be named; a backup with errors cannot replace', async () => {
        await open()
        fireEvent.click((await screen.findAllByText('Restore'))[0])
        fireEvent.change(screen.getByLabelText('Another namespace'), { target: { value: 'old-shop' } }); fireEvent.click(screen.getByText('Add'))
        expect(screen.getByText('Restores old-shop.')).toBeInTheDocument()
        fireEvent.keyDown(window, { key: 'Escape' })
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
        fireEvent.click(screen.getAllByText('Restore')[1])
        expect(screen.getByLabelText(/Replace \(delete first\)/)).toBeDisabled()
    })
    it('the schedule is picked, not typed', async () => {
        await open()
        fireEvent.click(await screen.findByText('Every 6 hours')); fireEvent.click(screen.getByText('Turn on'))
        await waitFor(() => expect(sent('PUT', '/schedule')[0][2]).toEqual({ enabled: true, cron: '0 */6 * * *', ttlDays: 30 }))
    })
})

describe('Apps', () => {
    const rel = { name: 'web', namespace: 'shop', chart: 'web', version: '1.0.0', revision: 3, status: 'deployed', updated: '2026-12-30 10:00' }
    const setup = (extra = {}) => {
        routes['/api/clusters/c1/apps'] = { releases: [rel], environments: [], can: { deploy: true, delete: true }, freeze: null, running: [] }
        routes['/api/clusters/c1/hibernate'] = { namespaces: [] }
        routes['/api/delivery/hibernate-schedules'] = { schedules: [] }
        routes['/api/delivery/repos'] = { repos: [{ id: 'r1', name: 'other', url: 'u1' }, { id: 'r2', name: 'acme', url: 'u2' }] }
        routes['/api/delivery/repos/r1/charts'] = { charts: [], total: 0 }
        routes['/api/delivery/repos/r2/charts'] = { charts: [{ name: 'web', versions: [{ version: '1.1.0' }, { version: '1.0.0' }] }], total: 1 }
        Object.assign(routes, extra)
        show(<AppsTab clusterId="c1" />)
    }
    const upgrade = async () => { fireEvent.click(await screen.findByRole('button', { name: 'Upgrade' })); return within(await screen.findByRole('dialog')) }

    it('Upgrade without opening the details starts from the values the release has', async () => {
        setup({ '/api/clusters/c1/apps/shop/web': { history: [], values: { replicas: 4 } }, 'POST /api/clusters/c1/apps': () => res({ id: 'j1', action: 'upgrade', release: 'web', namespace: 'shop', status: 'running' }, 202) })
        const d = await upgrade()
        await waitFor(() => expect(d.getByLabelText(/Values \(YAML\)/).value).toContain('replicas: 4'))
        await waitFor(() => expect(d.getByLabelText('Repository').value).toBe('r2'))
        await waitFor(() => expect(d.getByRole('button', { name: 'Upgrade' })).toBeEnabled())
        fireEvent.click(d.getByRole('button', { name: 'Upgrade' }))
        await waitFor(() => expect(sent('POST', '/apps')[0][2]).toMatchObject({ values: 'replicas: 4\n', repoId: 'r2', chart: 'web' }))
    })
    it('values that cannot be read stop the upgrade', async () => {
        setup({ '/api/clusters/c1/apps/shop/web': () => res({ error: 'cluster unreachable' }, 502) })
        const d = await upgrade()
        expect(await d.findByText(/the upgrade is stopped.*cluster unreachable/)).toBeInTheDocument()
        await waitFor(() => expect(d.getByLabelText('Repository').value).toBe('r2'))
        expect(d.getByRole('button', { name: 'Upgrade' })).toBeDisabled()
    })
    it('a role that may not see values leaves them out, so the release keeps them', async () => {
        setup({ '/api/clusters/c1/apps/shop/web': { history: [], values: null }, 'POST /api/clusters/c1/apps': () => res({ id: 'j1', status: 'running' }, 202) })
        const d = await upgrade()
        expect(await d.findByText(/the release keeps its own/)).toBeInTheDocument()
        await waitFor(() => expect(d.getByRole('button', { name: 'Upgrade' })).toBeEnabled())
        fireEvent.click(d.getByRole('button', { name: 'Upgrade' }))
        await waitFor(() => expect(sent('POST', '/apps')).toHaveLength(1))
        expect(sent('POST', '/apps')[0][2]).not.toHaveProperty('values')
    })
    it('no repository has the chart: none is chosen in its place', async () => {
        setup({ '/api/clusters/c1/apps/shop/web': { history: [], values: {} }, '/api/delivery/repos/r2/charts': { charts: [], total: 0 } })
        const d = await upgrade()
        expect(await d.findByText(/None of your repositories lists the chart web/)).toBeInTheDocument()
        expect(d.getByRole('button', { name: 'Upgrade' })).toBeDisabled()
    })
    it('roll back asks first', async () => {
        setup({ '/api/clusters/c1/apps/shop/web': { history: [{ revision: 3, status: 'deployed' }, { revision: 2, status: 'superseded' }], values: {} } })
        fireEvent.click(await screen.findByLabelText('Show details'))
        fireEvent.click(await screen.findByText('Roll back to #2'))
        expect(sent('POST', '/rollback')).toHaveLength(0)
        fireEvent.click(within(screen.getByRole('dialog')).getByText('Roll back'))
        await waitFor(() => expect(sent('POST', '/rollback')[0][2]).toEqual({ revision: 2 }))
    })
    it('drift: a long check is asked again, and what failed is counted', async () => {
        let n = 0
        setup({ '/api/clusters/c1/apps/drift': () => n++ ? res({ releases: [{ namespace: 'shop', release: 'web', error: 'x' }], skipped: 0 }) : res({ running: true }, 202) })
        fireEvent.click(await screen.findByText('Check drift'))
        expect(await screen.findByText(/No release could be checked.*1 could not be checked/, {}, { timeout: 3000 })).toBeInTheDocument()
    })
})

describe('GitOps', () => {
    const app = { id: 'a1', tool: 'argocd', kind: 'Application', name: 'web', namespace: 'argocd', sync: 'Synced', health: 'Healthy', source: {}, destination: {}, targetNamespaces: ['shop'], managed: true, canSync: true, canDelete: true }
    const data = { apps: [app], tools: { argocd: { state: 'ok' }, flux: { state: 'ok', partial: 'HelmReleases: forbidden' } }, summary: { total: 1, synced: 1, outOfSync: 0, failed: 0, degraded: 0, progressing: 0 }, canCreate: true, createTools: ['argocd'], at: iso(0) }
    it('Remove: one question with both ways, Cancel does nothing, and a freeze can be overridden', async () => {
        routes['GET /api/clusters/c1/gitops'] = () => res(data)
        routes['DELETE /api/clusters/c1/gitops/apps'] = (_u, o) => o.body ? res({ message: 'gone' }) : res({ error: 'Change freeze: year end' }, 423)
        show(<GitOpsTab clusterId="c1" />)
        fireEvent.click(await screen.findByText('Remove'))
        fireEvent.click(screen.getByText('Cancel')); expect(sent('DELETE', '')).toHaveLength(0)
        fireEvent.click(screen.getByText('Remove'))
        fireEvent.click(await screen.findByLabelText(/Only stop managing it/)); fireEvent.click(screen.getByText('Remove only the app'))
        fireEvent.change(await screen.findByLabelText(/Override as admin/), { target: { value: 'old app' } }); fireEvent.click(screen.getByText('Do it anyway'))
        await waitFor(() => expect(sent('DELETE', 'keep=1')).toHaveLength(2))
        expect(sent('DELETE', '')[1][2]).toEqual({ overrideFreeze: 'old app' })
    })
    it('a list with a gap says so; the new-app form says what is wrong while typing', async () => {
        routes['GET /api/clusters/c1/gitops'] = () => res(data)
        show(<GitOpsTab clusterId="c1" />)
        expect(await screen.findByText(/not complete — HelmReleases: forbidden/)).toBeInTheDocument()
        fireEvent.click(await screen.findByText(/New Argo CD app/))
        fireEvent.change(screen.getByLabelText(/^Git repository/), { target: { value: 'git@github.com:a/b' } })
        expect(screen.getByText(/An https:\/\/ address/)).toBeInTheDocument()
        expect(screen.getByText('Create').closest('button')).toBeDisabled()
    })
})
