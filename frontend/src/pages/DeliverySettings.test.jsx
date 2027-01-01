import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Delivery settings read namespaces, Helm releases and charts from the cluster
// and the repository at runtime — picked, not typed.
const calls = []
let nsFail = false
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body })
const route = (url) => {
    if (url === '/api/features') return reply(200, { enabled: {}, features: ['deployTokens', 'registries', 'previews', 'chatDeploy', 'signGate', 'gitopsPromote', 'cveGate', 'autoRollback'].map(key => ({ key, included: !['previews', 'chatDeploy', 'signGate', 'gitopsPromote'].includes(key) })) })
    if (url === '/api/delivery/environments') return reply(200, { environments: [{ id: 'e1', name: 'prod', clusterId: 'c1', clusterName: 'prod', namespace: 'shop' }], canManage: true })
    if (url === '/api/delivery/repos') return reply(200, { repos: [{ id: 'r1', name: 'acme', url: 'https://charts.acme.io' }], canManage: true })
    if (url === '/api/delivery/freezes') return reply(200, { freezes: [], canManage: true })
    if (url === '/api/delivery/tokens') return reply(200, { tokens: [] })
    if (url === '/api/delivery/registries') return reply(200, { registries: [{ id: 'g1', name: 'ghcr', server: 'ghcr.io', username: 'bot' }], canManage: true })
    if (url === '/api/clusters/list') return reply(200, [{ id: 'c1', clusterName: 'prod' }, { id: 'c2', clusterName: 'stage' }])
    if (url === '/api/clusters/c1/apps/namespaces') return nsFail ? reply(502, { error: 'Could not list the namespaces: Unauthorized' }) : reply(200, { namespaces: ['default', 'shop', 'team-a'] })
    if (url === '/api/clusters/c1/apps') return reply(200, { releases: [{ name: 'web', namespace: 'shop', chart: 'web-chart' }, { name: 'worker', namespace: 'team-a', chart: 'worker' }, { name: 'ingress-nginx', namespace: 'ingress-nginx', chart: 'ingress-nginx', addon: { key: 'ingress' } }] })
    if (url === '/api/delivery/repos/r1/charts') return reply(200, { oci: false, charts: [{ name: 'web-chart' }, { name: 'api' }] })
    return reply(404, { error: 'not here' })
}
vi.mock('../context/AuthContext', () => ({ apiFetch: vi.fn(async (url) => { calls.push(url); return route(url) }) }))
vi.mock('../components/ToastProvider', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('../components/ui/PageHeader', () => ({ default: ({ title }) => <h1>{title}</h1> }))
vi.mock('../components/ui/ProLock', () => ({ default: ({ title }) => <div>locked: {title}</div> }))

const { default: DeliverySettings } = await import('./DeliverySettings')
const { loadFeatures } = await import('../config/features')
const page = (tab) => render(<MemoryRouter initialEntries={[`/delivery?tab=${tab}`]}><DeliverySettings /></MemoryRouter>)
const openForm = async (button, title) => { fireEvent.click(await screen.findByRole('button', { name: button })); return screen.findByRole('form', { name: title }) }
const options = (id) => [...document.querySelectorAll(`#${id} option`)].map(o => o.value)

beforeEach(async () => { calls.length = 0; nsFail = false; await loadFeatures() })

describe('Delivery settings read the cluster at runtime', () => {
    it('environment: picking a cluster lists its namespaces', async () => {
        page('environments')
        const cluster = within(await openForm('Add environment', 'New environment')).getByLabelText('Cluster')
        await waitFor(() => expect(within(cluster).getByText('prod')).toBeInTheDocument())
        expect(calls).not.toContain('/api/clusters/c1/apps/namespaces')   // nothing read before a cluster is picked
        fireEvent.change(cluster, { target: { value: 'c1' } })
        await waitFor(() => expect(options('env-ns')).toEqual(['default', 'shop', 'team-a']))
        expect(screen.getByLabelText('Namespace', { selector: 'input[list="env-ns"]' })).toBeInTheDocument()
    })

    it('deploy token: releases of the cluster (no add-ons); a release brings its namespace and chart; charts from the repository', async () => {
        page('automation')
        await waitFor(() => expect(calls).toContain('/api/clusters/list'))
        const form = await openForm('New token', 'New deploy token')
        await within(form).findByRole('option', { name: 'stage' })
        fireEvent.change(within(form).getByLabelText('Cluster'), { target: { value: 'c1' } })
        await waitFor(() => expect(options('tok-rel')).toEqual(['web', 'worker']))
        expect(options('tok-ns')).toEqual(['default', 'shop', 'team-a'])
        fireEvent.change(within(form).getByLabelText('Release'), { target: { value: 'web' } })
        expect(within(form).getByLabelText('Namespace')).toHaveValue('shop')
        expect(within(form).getByLabelText('Chart')).toHaveValue('web-chart')
        expect(options('tok-rel')).toEqual(['web'])   // only that namespace's releases now
        fireEvent.change(within(form).getByLabelText('Repository'), { target: { value: 'r1' } })
        await waitFor(() => expect(options('tok-chart')).toEqual(['web-chart', 'api']))
    })

    it('registry pull secret: the namespaces are picked from the cluster', async () => {
        page('sources')
        await screen.findByText('ghcr')
        await waitFor(() => expect(screen.getByRole('button', { name: 'Write to a cluster' })).toBeEnabled())
        const form = await openForm('Write to a cluster', 'Write the pull secret of ghcr')
        const field = within(form).getByLabelText('Namespaces (comma separated)')
        fireEvent.change(within(form).getByLabelText('Cluster'), { target: { value: 'c1' } })
        const group = await screen.findByRole('group', { name: 'Namespaces of the cluster' })
        fireEvent.click(within(group).getByText('shop'))
        fireEvent.click(within(group).getByText('team-a'))
        expect(field).toHaveValue('shop, team-a')
        fireEvent.click(within(group).getByText('shop'))
        expect(field).toHaveValue('team-a')
    })

    it('a cluster that cannot be read says so, the names can still be typed, and it can be read again', async () => {
        nsFail = true
        page('environments')
        const cluster = within(await openForm('Add environment', 'New environment')).getByLabelText('Cluster')
        await waitFor(() => expect(within(cluster).getByText('prod')).toBeInTheDocument())
        fireEvent.change(cluster, { target: { value: 'c1' } })
        expect(await screen.findByText(/could not read the cluster/)).toBeInTheDocument()
        expect(options('env-ns')).toEqual([])
        nsFail = false
        fireEvent.click(screen.getByLabelText('Read the cluster again'))
        await waitFor(() => expect(options('env-ns')).toEqual(['default', 'shop', 'team-a']))
        expect(screen.queryByText(/could not read the cluster/)).not.toBeInTheDocument()
        expect(calls.filter(u => u === '/api/clusters/c1/apps/namespaces').length).toBe(2)
    })
})
