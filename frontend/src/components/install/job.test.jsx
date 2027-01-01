import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { fixText, healthFindings, jobStages, stageStates, duration } from './job'

const apiFetch = vi.fn(), toast = vi.fn(), update = vi.fn()
vi.mock('../../context/AuthContext', () => ({ apiFetch: (...a) => apiFetch(...a), useAuth: () => ({ user: { role: 'admin' } }) }))
vi.mock('../ToastProvider', () => ({ useToast: () => ({ toast }) }))
vi.mock('../../context/InstallationTrackerContext', () => ({ useInstallationTracker: () => ({ trackInstallation: vi.fn(), updateInstallation: update }) }))
vi.mock('../LazyHeavy', () => ({ ClusterTopology3D: () => null }))
import InstallationDashboard from '../../pages/InstallationDashboard'

const job = { masterNodes: [{ ip: '10.0.0.1' }], workerNodes: [{ ip: '10.0.0.2' }], addons: { ingress: true } }

describe('job: steps, fixes and health', () => {
    it('the steps follow the mode of the job', () => {
        expect(jobStages(job).map(s => s.title)).toContain('Add-ons')
        expect(jobStages({ ...job, workerNodes: [], addons: {} }).map(s => s.title)).not.toContain('Join the servers')
        expect(jobStages({ ...job, mode: 'scale' }).map(s => s.title)).not.toContain('Pod network')
        expect(jobStages({ ...job, mode: 'upgrade' }).map(s => s.title)).toEqual(['Check every server', 'Control plane', 'Workers (1)', 'Network plugin'])
    })
    it('a failed job marks the step it stopped in', () => {
        const st = stageStates(job, 50, 'failed')
        expect(st.find(s => s.state === 'stopped').title).toBe('Control plane')
        expect(st.filter(s => s.state === 'done')).toHaveLength(4)
        expect(stageStates(job, 100, 'completed').every(s => s.state === 'done')).toBe(true)
    })
    it('a reset is offered for a new install only; a plain retry is not a repair', () => {
        expect(fixText('fix_kube_reset')).toMatch(/removed/)
        expect(fixText('fix_kube_reset', 'scale')).toBeNull()
        expect(fixText('fix_kube_reset', 'resume')).toBeNull()
        expect(fixText('retry_step')).toBeNull()
    })
    it('says what is wrong, and nothing when all is well', () => {
        expect(healthFindings({ cpu: 10, mem: 20, disk: 30, nodes: [{ name: 'a', status: 'Ready' }] })).toEqual([])
        const f = healthFindings({ cpu: 10, mem: 88, disk: 96, nodes: [{ name: 'a', status: 'Ready,SchedulingDisabled' }, { name: 'b', status: 'NotReady' }] }).map(x => x.text).join('\n')
        expect(f).toMatch(/b is not Ready/); expect(f).toMatch(/a: new pods/); expect(f).toMatch(/Memory is 88%/); expect(f).toMatch(/disk is 96%/)
    })
    it('duration', () => { expect(duration(65000)).toBe('1 min 05 s'); expect(duration(3720000)).toBe('1 h 2 min') })
})

describe('the live page', () => {
    let sockets
    beforeEach(() => {
        sockets = []; apiFetch.mockReset(); toast.mockReset(); update.mockReset()
        vi.stubGlobal('WebSocket', class { static OPEN = 1; static CONNECTING = 0; constructor() { this.readyState = 1; sockets.push(this) } close() { } })
    })
    afterEach(() => vi.unstubAllGlobals())
    const json = (b, status = 200) => ({ ok: status < 400, status, json: async () => b })
    const page = (status, health = {}) => {
        apiFetch.mockImplementation(async (u) => /\/status$/.test(u) ? (status ? json(status) : json({ error: 'x' }, 404)) : /\/health$/.test(u) ? json(health) : json({ plan: 'PRO' }))
        return render(<MemoryRouter><InstallationDashboard installationId="j1" onGoHome={() => { }} onScaleCluster={() => { }} /></MemoryRouter>)
    }
    const send = (m, s = sockets.at(-1)) => act(() => { s.onmessage({ data: JSON.stringify(m) }) })
    const startedAt = '2026-12-31T10:00:00Z'

    it('opening a finished job: no "done" message, and it is not tracked as running', async () => {
        page({ ...job, status: 'completed', progress: 100, clusterName: 'prod', k8sVersion: '1.35.0', startedAt, completedAt: '2026-12-31T10:12:05Z' }, { cpu: 12, mem: 30, disk: 91, pods: 9, nodes: [{ name: 'cp-1', status: 'NotReady', role: 'master' }], timestamp: startedAt })
        await screen.findByText('Cluster installed')
        act(() => sockets[0].onopen())
        send({ type: 'status', status: 'completed', clusterInfo: {} }); send({ type: 'progress', progress: 100, step: 'x' })
        expect(toast).not.toHaveBeenCalled()
        expect(update.mock.calls.some(c => c[1].status === 'running')).toBe(false)
        expect(screen.getByText('12 min 05 s')).toBeInTheDocument()
        // the cluster's real state, not a fixed "stable"
        expect(await screen.findByText('cp-1 is not Ready.')).toBeInTheDocument()
        expect(screen.getByText(/disk is 91% full/)).toBeInTheDocument()
        expect(screen.queryByText(/stable/i)).toBeNull()
    })

    it('a reconnect does not double the log; the times are the server\'s', async () => {
        page({ ...job, status: 'running', progress: 20, startedAt })
        await screen.findByText('Installing the cluster')
        for (let i = 0; i < 2; i++) { act(() => sockets[0].onopen()); send({ type: 'status', status: 'running' }); send({ type: 'log', level: 'info', message: 'hello', timestamp: startedAt }) }
        expect(screen.getAllByText('hello')).toHaveLength(1)
        expect(screen.getByText(new Date(startedAt).toLocaleTimeString())).toBeInTheDocument()
    })

    it('a cancelled job does not reconnect for ever', async () => {
        page({ ...job, status: 'cancelled', progress: 20, startedAt })
        await screen.findByText('Install cancelled')
        send({ type: 'status', status: 'cancelled' })
        await act(async () => { await sockets[0].onclose() })
        expect(sockets).toHaveLength(1)
        expect(screen.queryByText(/Connection lost/)).toBeNull()
        expect(screen.getByRole('button', { name: /Resume/ })).toBeInTheDocument()
    })

    it('adding servers failed on a used port: no reset of the running control-plane', async () => {
        page({ ...job, mode: 'scale', originalClusterId: 'c1', status: 'failed', progress: 75, startedAt, diagnosis: { reason: 'Port Conflict', message: 'Port 6443 is already in use.', suggestedFix: 'Look at it', fixAction: 'fix_kube_reset' } })
        expect(await screen.findByText(/Port 6443/)).toBeInTheDocument()
        expect(screen.queryByText(/KubeEZ can repair/)).toBeNull()
        expect(screen.getByRole('button', { name: /Try again/ })).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: /^Resume/ })).toBeNull()
    })

    it('a new install: the reset asks first', async () => {
        page({ ...job, status: 'failed', progress: 50, startedAt, diagnosis: { message: 'Port 6443 is in use', fixAction: 'fix_kube_reset' } })
        fireEvent.click(await screen.findByRole('button', { name: /Repair and start again/ }))
        expect(await screen.findByText('Reset Kubernetes on 10.0.0.1?')).toBeInTheDocument()
        expect(apiFetch.mock.calls.some(c => /action\/fix/.test(c[0]))).toBe(false)
    })

    it('a job the server does not know any more says so', async () => {
        page(null)
        await waitFor(() => expect(screen.getByText('This job is not here any more')).toBeInTheDocument())
    })
})
