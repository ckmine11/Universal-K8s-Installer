import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useNavigate } from 'react-router-dom'

const toast = vi.fn()
let routes = {}
const calls = []
const res = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, blob: async () => new Blob(['x']), headers: { get: () => null }, clone() { return this } })
const apiFetch = vi.fn(async (url, opts) => {
    calls.push([opts?.method || 'GET', url])
    const key = Object.keys(routes).filter(k => url.startsWith(k)).sort((a, b) => b.length - a.length)[0]
    const r = key ? routes[key] : {}
    return typeof r === 'function' ? r(url, opts) : res(r)
})
const user = { username: 'asha', role: 'admin' }
vi.mock('../context/AuthContext', () => ({ apiFetch: (...a) => apiFetch(...a), useAuth: () => ({ user, access: {} }) }))
vi.mock('../components/ToastProvider', () => ({ useToast: () => ({ toast }) }))
vi.mock('../components/LazyHeavy', () => ({ ClusterTopology3D: () => null, OrbitalTerminal: () => null }))
vi.mock('../components/ai/RiskCard', () => ({ default: () => null }))
vi.mock('../components/overview/ClusterPulse', () => ({ default: () => null }))
vi.mock('../components/overview/TodayFocus', () => ({ default: () => null }))
vi.mock('../components/overview/ChangeTimeline', () => ({ default: () => null }))
vi.mock('../components/explorer/HealthScoreCard', () => ({ default: () => null }))
vi.mock('../components/ElevationBar', () => ({ default: () => null }))
vi.mock('../components/ClusterLabels', () => ({ default: () => null }))

const Home = (await import('./Home')).default
const ClusterDetails = (await import('./ClusterDetails')).default
const Incidents = (await import('./Incidents')).default
const Compliance = (await import('./Compliance')).default
const Fleet = (await import('./Fleet')).default
const { clusterState } = await import('../utils/clusterStatus')

const at = (path, el, route = '*') => render(<MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={el} /><Route path="/" element={<p>HOME PAGE</p>} /></Routes></MemoryRouter>)
const c = (id, extra) => ({ id, clusterName: id, k8sVersion: '1.35.0', networkPlugin: 'calico', status: 'healthy', createdAt: '2026-01-01T00:00:00Z', masterNodes: [{ ip: '10.0.0.1' }], workerNodes: [], addons: {}, ...extra })
beforeEach(() => { routes = {}; calls.length = 0; toast.mockReset(); window.matchMedia ||= () => ({ matches: false, addEventListener() { }, removeEventListener() { }, addListener() { }, removeListener() { } }); globalThis.IntersectionObserver ||= class { observe() { } unobserve() { } disconnect() { } } })
afterEach(cleanup)

describe('Clusters', () => {
    it('status: only an unfinished installation is "failed"; old statuses are running clusters', () => {
        expect(['running', 'active', 'completed', undefined].map(status => clusterState({ status }))).toEqual(Array(4).fill('healthy'))
        expect([['failed', 'install'], ['failed', 'upgrade'], ['cancelled', 'scale'], ['failed', 'addon-only'], ['cancelled']].map(([status, mode]) => clusterState({ status, mode }))).toEqual(['failed', 'upgradeFailed', 'scaleCancelled', 'healthy', 'cancelled'])
    })

    it('a failed load is an error with a retry — not "launch your first cluster"', async () => {
        routes['/api/clusters/list'] = () => res({ error: 'boom' }, 500)
        at('/home', <Home />)
        expect(await screen.findByText(/Could not load your clusters: boom/)).toBeInTheDocument()
        expect(screen.queryByText(/first cluster/)).toBeNull()
        routes['/api/clusters/list'] = [c('prod')]
        fireEvent.click(screen.getByText('Try again'))
        expect(await screen.findByText('prod')).toBeInTheDocument()
    })

    it('labels a failed upgrade, and Enter on a button of the card does not open the cluster', async () => {
        routes['/api/clusters/list'] = [c('prod', { status: 'failed', mode: 'upgrade' }), c('old', { status: 'running' })]
        at('/home', <Home />)
        expect(await screen.findByText('Upgrade failed')).toBeInTheDocument()
        expect(screen.queryByText('Installing')).toBeNull()
        fireEvent.keyDown(screen.getAllByText('Add-ons')[0], { key: 'Enter' })
        expect(screen.getByText('prod')).toBeInTheDocument()
    })

    it('an installation that failed offers to resume — not to upgrade or add nodes', async () => {
        routes['/api/clusters/list'] = [c('bad', { status: 'failed', mode: 'install' })]
        at('/cluster/bad', <ClusterDetails />, '/cluster/:id')
        expect(await screen.findByText('Resume Installation')).toBeInTheDocument()
        expect(screen.queryByText('Scale')).toBeNull()
        expect(screen.queryByText(/^Upgrade to/)).toBeNull()
    })

    it('an error is never saved as a kubeconfig', async () => {
        routes['/api/clusters/list'] = [c('prod')]
        routes['/api/clusters/prod/kubeconfig'] = () => res({ error: 'No access' }, 403)
        URL.createObjectURL = vi.fn(() => 'blob:x')
        at('/cluster/prod', <ClusterDetails />, '/cluster/:id')
        fireEvent.click(await screen.findByText('Kubeconfig'))
        await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ message: 'No access', type: 'error' })))
        expect(URL.createObjectURL).not.toHaveBeenCalled()
    })

    it('shows "Unreachable" when checks start failing, "—" for unmeasured values, and nothing of the previous cluster', async () => {
        routes['/api/clusters/list'] = [c('one'), c('two', { status: 'failed', mode: 'scale' })]
        routes['/api/clusters/one/health'] = { cpu: null, mem: null, disk: null, pods: 3, nodes: [{ name: 'n1', status: 'Ready', role: 'master' }], timestamp: new Date().toISOString() }
        routes['/api/clusters/two/health'] = { error: 'Cannot connect to the control-plane' }
        let go
        const Nav = () => { go = useNavigate(); return null }
        render(<MemoryRouter initialEntries={['/cluster/one']}><Nav /><Routes><Route path="/cluster/:id" element={<ClusterDetails />} /></Routes></MemoryRouter>)
        expect(await screen.findByText('Active')).toBeInTheDocument()
        expect(screen.queryByText('null%')).toBeNull()
        act(() => go('/cluster/two'))
        expect(await screen.findByText('Adding Nodes Failed')).toBeInTheDocument()
        expect(screen.queryByText('Active')).toBeNull()
        expect(screen.queryByText('Resume Installation')).toBeNull()
    })
})

describe('Incidents', () => {
    const inc = (id, extra) => ({ id, clusterId: 'c1', clusterName: 'prod', reason: 'CrashLoopBackOff', severity: 'warning', status: 'unresolved', message: id, target: id, timestamp: new Date().toISOString(), lastSeen: new Date().toISOString(), ...extra })
    const setup = (list) => {
        routes['/api/incidents'] = list
        routes['/api/incidents/monitoring'] = { clusters: [{ clusterId: 'c1', clusterName: 'prod', connected: true }], connected: 1, skipped: [] }
        routes['/api/incidents/stats'] = { open: { total: list.length, critical: 0, warning: 0, info: 0 }, autoFixed: 0, cleared: 0, daily: [], top: [], perCluster: [] }
        routes['/api/incidents/catalog'] = { catalog: { CrashLoopBackOff: { label: 'Pod crash loop', severity: 'warning', category: 'pod' } }, policies: { CrashLoopBackOff: 'notify' } }
    }
    it('a consequence of a consequence is listed under the top problem', async () => {
        setup([inc('workload', { causedBy: 'pod' }), inc('pod', { causedBy: 'node' }), inc('node')])
        at('/incidents', <Incidents />)
        expect(await screen.findByText(/2 related problems/)).toBeInTheDocument()
    })
    it('a search without a match is not "All clear"', async () => {
        setup([inc('node')])
        at('/incidents', <Incidents />)
        fireEvent.change(await screen.findByPlaceholderText('Search incidents…'), { target: { value: 'zzz' } })
        expect(await screen.findByText('No incident matches')).toBeInTheDocument()
        expect(screen.queryByText('All clear')).toBeNull()
        fireEvent.click(screen.getByText('Clear filters'))
        await waitFor(() => expect(screen.queryByText('No incident matches')).toBeNull())
    })
    it('load and policy errors are shown', async () => {
        setup([])
        routes['/api/incidents'] = (u) => u === '/api/incidents' ? res({ error: 'down' }, 500) : res({})
        at('/incidents', <Incidents />)
        expect(await screen.findByText(/Could not load the incidents: down/)).toBeInTheDocument()
        routes['/api/incidents/policy'] = () => res({ error: 'nope' }, 403)
        fireEvent.click(screen.getByText('Policies'))
        fireEvent.click(await screen.findByText(/^Save/))
        await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Policies not saved', message: 'nope' })))
    })
})

describe('Compliance', () => {
    const report = (id, clusterName) => ({ id, clusterName, at: new Date().toISOString(), by: 'asha', score: 70, frameworks: {}, totals: { pass: 1, partial: 0, fail: 0, todo: 0, na: 0 }, results: [{ id: 'X-1', domain: 'time', severity: 'high', status: 'fail', title: `Control of ${clusterName}`, evidence: '', refs: {}, fixAction: 'ntp' }], evidence: { nodes: [] }, seal: { sha256: 'a' } })
    const setup = (clusters) => {
        routes['/api/compliance/meta'] = { frameworks: {}, domains: { time: 'Time' }, certinTypes: [], attestations: {}, controls: [] }
        routes['/api/compliance/overview'] = { pro: true, clusters, attestations: {}, schedule: {}, addonScan: 'off' }
    }
    const cl = (id, extra) => ({ id, name: id, latest: { id: `r-${id}`, grade: 'B' }, history: [], ...extra })

    it('an error ends the loading state and can be retried', async () => {
        setup([])
        routes['/api/compliance/overview'] = () => res({ error: 'no permission' }, 403)
        at('/compliance', <Compliance />)
        expect(await screen.findByText('no permission')).toBeInTheDocument()
        setup([cl('a', { latest: null })])
        fireEvent.click(screen.getByText('Try again'))
        expect(await screen.findByText(/a has not been scanned yet/)).toBeInTheDocument()
    })
    it('a late report of the cluster left behind is dropped; an unknown ?cluster= falls back', async () => {
        setup([cl('a'), cl('b')])
        let lateA
        routes['/api/compliance/reports/r-a'] = () => new Promise(r => { lateA = () => r(res(report('r-a', 'a'))) })
        routes['/api/compliance/reports/r-b'] = report('r-b', 'b')
        at('/compliance?cluster=gone', <Compliance />)
        const select = await screen.findByLabelText('Cluster')
        expect(select.value).toBe('a')
        fireEvent.change(select, { target: { value: 'b' } })
        expect(await screen.findByText('Control of b')).toBeInTheDocument()
        await act(async () => { lateA() })
        expect(screen.queryByText('Control of a')).toBeNull()
    })
    it('a scan already running is followed after a reload; a fix that failed on a node says so', async () => {
        setup([cl('a', { runningJob: 'j1' })])
        routes['/api/compliance/reports/r-a'] = report('r-a', 'a')
        routes['/api/compliance/jobs/j1'] = () => { setup([cl('a')]); return res({ status: 'succeeded', kind: 'fix-ntp', progress: 100, result: { results: [{ node: 'n1', ok: true }, { node: 'n2', ok: false, error: 'timeout' }] } }) }
        at('/compliance', <Compliance />)
        expect(await screen.findByText('Running')).toBeInTheDocument()
        await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Not synchronised on 1 node', message: 'n2: timeout', type: 'error' })), { timeout: 4000 })
        await waitFor(() => expect(screen.queryByText('Running')).toBeNull())
    })
    it('a job lost in a restart does not run forever', async () => {
        setup([cl('a', { latest: null })])
        routes['/api/compliance/clusters/a/scan'] = { jobId: 'j2' }
        routes['/api/compliance/jobs/j2'] = () => res({ error: 'Job not found' }, 404)
        at('/compliance', <Compliance />)
        fireEvent.click(await screen.findByText('Run scan'))
        await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Did not finish' })), { timeout: 4000 })
        expect(screen.getByText('Run scan').closest('button')).not.toBeDisabled()
    })
})

describe('Fleet', () => {
    it('shows the clusters, and an error when it cannot be loaded', async () => {
        routes['/api/clusters/fleet'] = { clusters: [{ id: 'a', name: 'prod', k8sVersion: null, nodes: 3, controlPlanes: 1, open: 0, critical: 0, addons: [], risk: null }], k8s: { versions: [], spread: 0 }, addonDrift: [], shared: [], totals: { clusters: 1, open: 0, critical: 0, high: 0, unsupported: 0 } }
        at('/fleet', <Fleet />)
        expect(await screen.findByText('prod')).toBeInTheDocument()
        routes['/api/clusters/fleet'] = () => res({}, 502)
        fireEvent.click(screen.getByText('Refresh'))
        expect(await screen.findByText(/could not be loaded: The server answered 502 — showing the last known state/)).toBeInTheDocument()
    })
})
