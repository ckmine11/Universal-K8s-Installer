import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const toast = vi.fn()
let routes = {}
const calls = []
const res = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, headers: { get: () => 'application/json' } })
const apiFetch = vi.fn(async (url, opts) => {
    calls.push([opts?.method || 'GET', url, opts?.body ? JSON.parse(opts.body) : null])
    const key = Object.keys(routes).filter(k => url.startsWith(k)).sort((a, b) => b.length - a.length)[0]
    const r = key ? routes[key] : {}
    return typeof r === 'function' ? r(url, opts) : res(r)
})
const user = { id: 'u1', username: 'asha', role: 'admin' }
vi.mock('../context/AuthContext', () => ({ apiFetch: (...a) => apiFetch(...a), useAuth: () => ({ user, access: {} }) }))
vi.mock('../components/ToastProvider', () => ({ useToast: () => ({ toast }) }))

const AgentNodes = (await import('./AgentNodes')).default
const AiHub = (await import('./AiHub')).default
const AiSettings = (await import('../components/ai/AiSettings')).default
const { aiJob } = await import('../components/ai/aiJob')
const { copyText } = await import('../utils/copyText')
const { clearChat } = await import('../components/ai/chatStore')

const at = (path, el, route = '*') => render(<MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={el} /></Routes></MemoryRouter>)
const hub = (path) => at(path, <AiHub />, '/ai/:tool?')
const engine = { id: 'e1', name: 'My AI', model: 'm1', enabled: true }
const AI = { enabled: true, engines: [engine], effectiveRoutes: { chat: ['e1'] } }
const agent = (id, status, extra) => ({ agentId: `${id}-0000-0000`, label: id, status, lastSeen: '2026-12-31T00:00:00Z', createdAt: '2026-12-01T00:00:00Z', outdated: false, ...extra })
const cluster = (id, extra) => ({ id, clusterName: id, k8sVersion: '1.35.0', status: 'healthy', ...extra })
const defer = () => { let go; const p = new Promise(r => { go = r }); return [p, go] }

beforeEach(() => { act(() => clearChat()); sessionStorage.clear(); localStorage.clear(); routes = { '/api/ai': AI }; calls.length = 0; toast.mockReset() })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('shared', () => {
    it('aiJob never throws: no connection is an answer, and stop stops', async () => {
        routes['/x'] = () => { throw new TypeError('Failed to fetch') }
        expect((await aiJob('/x', {})).data.error).toMatch(/could not be reached/)
        const c = new AbortController(); c.abort()
        routes['/y'] = () => res({ jobId: 'j' }, 202)
        expect(await aiJob('/y', {}, { signal: c.signal })).toMatchObject({ ok: false, aborted: true })
    })
    it('copyText tells the truth when the browser refuses', async () => {
        expect(await copyText('x')).toBe(false)   // jsdom: no clipboard, no execCommand
        document.execCommand = () => true
        expect(await copyText('x')).toBe(true)
        delete document.execCommand
    })
})

describe('Gateway agents', () => {
    it('a failed load is an error with a retry, not "no agents"', async () => {
        routes['/api/agent/list'] = () => res({ error: 'boom' }, 503)
        at('/agents', <AgentNodes />)
        expect(await screen.findByText(/Could not load your gateway agents: boom/)).toBeInTheDocument()
        expect(screen.queryByText('Get the command')).toBeNull()
        routes['/api/agent/list'] = [agent('office', 'online', { outdated: true })]
        fireEvent.click(screen.getByText('Try again'))
        expect(await screen.findByText('office')).toBeInTheDocument()
        expect(screen.getByText(/An older version of the agent/)).toBeInTheDocument()
    })
    it('first agent: name, command, and it turns online by itself', async () => {
        let list = []
        routes['/api/agent/list'] = () => res(list)
        routes['/api/agent/token'] = () => { list = [agent('office', 'pending')]; return res({ agentId: list[0].agentId, label: 'office', installCommandLinux: 'curl LINUX', installCommandWindows: 'irm WIN' }) }
        at('/agents', <AgentNodes />)
        fireEvent.change(await screen.findByLabelText('Agent name'), { target: { value: 'office' } })
        fireEvent.click(screen.getByText('Get the command'))
        expect(await screen.findByText(/Waiting for the agent/)).toBeInTheDocument()
        expect(screen.getByText(/curl LINUX|irm WIN/)).toBeInTheDocument()
        list = [agent('office', 'online')]
        fireEvent.click(screen.getByLabelText('Refresh'))
        expect(await screen.findByText(/"office" is online/)).toBeInTheDocument()
    })
    it('removing the only agent online says what it costs, and needs a confirm', async () => {
        routes['/api/agent/list'] = [agent('office', 'online')]
        at('/agents', <AgentNodes />)
        fireEvent.click(await screen.findByLabelText('Remove office'))
        expect(screen.getByText(/your only agent online/)).toBeInTheDocument()
        expect(calls.some(c => c[0] === 'DELETE')).toBe(false)
        fireEvent.click(screen.getByText('Remove'))
        await waitFor(() => expect(calls.some(c => c[0] === 'DELETE')).toBe(true))
    })
})

describe('Ask AI', () => {
    const type = async (t) => { const i = await screen.findByLabelText('Ask KubeEZ AI'); fireEvent.change(i, { target: { value: t } }); fireEvent.keyDown(i, { key: 'Enter' }) }
    it('an answer that arrives while another page is open is there on return', async () => {
        const [p, go] = defer()
        routes['/api/ai/chat'] = () => p
        const v = hub('/ai'); await type('kya haal hai')
        expect(await screen.findByText('kya haal hai')).toBeInTheDocument()
        v.unmount()
        await act(async () => { go(res({ reply: 'All is well' })); await p })
        hub('/ai')
        expect(await screen.findByText('All is well')).toBeInTheDocument()
    })
    it('Shift+Enter does not send; a failure can be tried again without repeating the question', async () => {
        routes['/api/ai/chat'] = () => { throw new TypeError('x') }
        hub('/ai')
        const i = await screen.findByLabelText('Ask KubeEZ AI')
        fireEvent.change(i, { target: { value: 'q1' } }); fireEvent.keyDown(i, { key: 'Enter', shiftKey: true })
        expect(calls.some(c => c[1] === '/api/ai/chat')).toBe(false)
        fireEvent.keyDown(i, { key: 'Enter' })
        fireEvent.click(await screen.findByText('Try again'))
        routes['/api/ai/chat'] = { reply: 'fine' }
        await waitFor(() => expect(screen.getByText('Try again')).not.toBeDisabled())
        fireEvent.click(screen.getByText('Try again'))
        expect(await screen.findByText('fine')).toBeInTheDocument()
        expect(screen.getAllByText('q1')).toHaveLength(1)
    })
    it('"New chat" during an answer drops that answer', async () => {
        const [p, go] = defer()
        routes['/api/ai/chat'] = () => p
        hub('/ai'); await type('q')
        fireEvent.click(await screen.findByText('New chat'))
        await act(async () => { go(res({ reply: 'LATE' })); await p })
        expect(screen.queryByText('LATE')).toBeNull()
        expect(screen.getByText('What do you want to know?')).toBeInTheDocument()
    })
    it('signed out while answering: the answer does not come back', async () => {
        const [p, go] = defer()
        routes['/api/ai/chat'] = () => p
        const v = hub('/ai'); await type('secret question')
        v.unmount(); sessionStorage.removeItem('kz.ai.chat')
        await act(async () => { go(res({ reply: 'LATE' })); await p })
        expect(sessionStorage.getItem('kz.ai.chat')).toBeNull()
    })
    it('AI turned off is said, and nothing can be sent', async () => {
        routes['/api/ai'] = { ...AI, enabled: false }
        hub('/ai')
        expect(await screen.findByText(/turned off for this workspace/)).toBeInTheDocument()
        expect(screen.getByLabelText('Ask KubeEZ AI')).toBeDisabled()
    })
})

describe('cluster tools', () => {
    beforeEach(() => { routes['/api/clusters/list'] = [cluster('prod')] })
    it('clusters that could not be loaded: an error, not "no cluster"', async () => {
        routes['/api/clusters/list'] = () => res({ error: 'boom' }, 500)
        hub('/ai/advisor')
        expect(await screen.findByText(/Could not load your clusters: boom/)).toBeInTheDocument()
    })
    it('a cluster whose upgrade failed can still be picked; one never installed cannot', async () => {
        routes['/api/clusters/list'] = [cluster('upg', { status: 'failed', mode: 'upgrade' }), cluster('bad', { status: 'failed', mode: 'install' })]
        hub('/ai/create')
        const pick = await screen.findByLabelText('Cluster')
        expect([...pick.options].map(o => o.value)).toEqual(['upg'])
    })
    it('Create YAML: another namespace or an edit throws the dry-run away', async () => {
        routes['/api/ai/generate-yaml'] = { yaml: 'kind: Pod', objects: [], problems: [], changes: [], assumptions: [], engine: {} }
        routes['/api/clusters/prod/ai-manifests/preview'] = { token: 't', ok: true, objects: [{ kind: 'Pod', name: 'x', action: 'create' }], problems: [] }
        hub('/ai/create')
        fireEvent.change(await screen.findByLabelText('What do you want to create?'), { target: { value: 'nginx please' } })
        fireEvent.click(screen.getByText(/^Write/))
        const dry = async () => { fireEvent.click(await screen.findByText(/Dry-run on the cluster/)); await screen.findByRole('button', { name: 'Apply' }) }
        await dry()
        fireEvent.change(screen.getByLabelText('Namespace'), { target: { value: 'other' } })
        expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull()
        await dry()
        fireEvent.change(screen.getByDisplayValue('kind: Pod'), { target: { value: 'kind: Job' } })
        expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull()
        expect(screen.getByText(/Changed since the last check/)).toBeInTheDocument()
    })
    const advisor = (n, extra) => ({ checkedAt: '2026-12-31T00:00:00Z', security: { score: 60, counts: { high: n, medium: 0, low: 0 }, findings: Array.from({ length: n }, (_, i) => ({ key: 'k', workload: `w${i}`, namespace: 'app', scope: 'app', severity: 'high', text: 'Runs as root', fix: 'do it' })) }, cost: { nodes: null, savings: null, workloads: [], rates: { currency: '₹', cpu: 1, memGb: 1 } }, ...extra })
    it('Advisor: limited members see no totals, all findings are reachable, a failed refresh is told', async () => {
        routes['/api/clusters/prod/advisor'] = advisor(120, { limited: true })
        hub('/ai/advisor')
        expect(await screen.findByText(/members who see the whole cluster/)).toBeInTheDocument()
        expect(screen.getByText(/50 of 120/)).toBeInTheDocument()
        fireEvent.change(screen.getByLabelText('Find a workload'), { target: { value: 'w119' } })
        expect(screen.getByText('app/w119')).toBeInTheDocument()
        routes['/api/clusters/prod/advisor'] = () => res({ error: 'down' }, 502)
        fireEvent.click(screen.getByText('Check again'))
        expect(await screen.findByText(/this is the last result: down/)).toBeInTheDocument()
        expect(screen.getByText('app/w119')).toBeInTheDocument()
    })
    it('What changed: a late answer for the old range is ignored; an unreachable cluster is not "nothing changed"', async () => {
        const [p, go] = defer()
        routes['/api/ai/changes/prod?hours=24'] = () => p
        routes['/api/ai/changes/prod?hours=1'] = { items: [], clusterError: 'Kubernetes did not answer' }
        hub('/ai/changes')
        fireEvent.click(await screen.findByText('1 h'))
        expect(await screen.findByText(/Kubernetes did not answer/)).toBeInTheDocument()
        expect(screen.queryByText(/Nothing changed/)).toBeNull()
        await act(async () => { go(res({ items: [{ kind: 'helm', at: '2026-12-31T00:00:00Z', title: 'OLD RANGE' }] })); await p })
        expect(screen.queryByText('OLD RANGE')).toBeNull()
    })
})

describe('AI settings', () => {
    const full = { ...AI, engines: [], settings: {}, masking: {}, costRates: { currency: '₹', cpu: 100, memGb: 20 }, routes: {}, presets: [], tasks: [] }
    it('a failed load can be tried again; the tabs open their part', async () => {
        routes['/api/ai'] = () => res({ error: 'boom' }, 500)
        at('/ai/settings', <AiSettings />)
        expect(await screen.findByText(/Could not load the AI settings: boom/)).toBeInTheDocument()
        routes['/api/ai'] = full
        fireEvent.click(screen.getByText('Try again'))
        expect(await screen.findByText('No AI connected yet')).toBeInTheDocument()
        routes['/api/ai/usage'] = () => res({ error: 'no usage' }, 500)
        fireEvent.click(screen.getByRole('tab', { name: /Usage & cost/ }))
        expect(await screen.findByText(/Could not load the usage: no usage/)).toBeInTheDocument()
        const cpu = screen.getByLabelText(/Per CPU core/)
        fireEvent.change(cpu, { target: { value: '' } }); fireEvent.blur(cpu)
        expect(cpu).toHaveValue(100)
        expect(calls.some(c => c[0] === 'PUT')).toBe(false)
    })
})
