import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const apiFetch = vi.fn()
vi.mock('../../context/AuthContext', () => ({ apiFetch: (...a) => apiFetch(...a) }))
import NodeForm, { nodeReady } from './NodeForm'
import { Stepper, ClusterSummary } from './WizardParts'

const ok = { status: 'ready', errors: [], warnings: [], osInfo: { id: 'ubuntu', prettyName: 'Ubuntu 24.04 LTS' }, resources: { cpu: { cores: 4 }, memory: { totalGB: 8 } }, internet: { connected: true, latency: '12ms' } }

// the wizard's rules: editing a node drops its result
function Host({ start }) {
    const [nodes, setNodes] = useState(start)
    const patch = (i, p) => setNodes(ns => ns.map((n, j) => (j === i ? { ...n, ...p } : n)))
    return nodes.map((n, i) => (
        <NodeForm key={i} node={n} type="worker" index={i} title={`Worker ${i + 1}`}
            onChange={(_, j, f, v) => patch(j, { [f]: v, verified: false, verificationResult: null })}
            onVerify={(_, j, r) => patch(j, { verified: true, verificationResult: r })}
            onRemove={(_, j) => setNodes(ns => ns.filter((_, k) => k !== j))} />
    ))
}
const node = (ip) => ({ ip, username: 'root', password: 'pw', sshKey: '', verified: false, verificationResult: null })

describe('wizard: a server card', () => {
    beforeEach(() => { apiFetch.mockReset(); apiFetch.mockResolvedValue({ ok: true, json: async () => ok }) })

    it('checks the server, and an edited address is not "Ready" any more', async () => {
        render(<Host start={[node('10.0.0.1')]} />)
        fireEvent.click(screen.getByRole('button', { name: 'Check server' }))
        expect(await screen.findByText('Ready')).toBeInTheDocument()
        expect(screen.getByText('4 cores')).toBeInTheDocument()
        fireEvent.change(screen.getByLabelText('IP address'), { target: { value: '10.0.0.2' } })
        await waitFor(() => expect(screen.getByText('Not checked yet')).toBeInTheDocument())
    })

    it('a removed server takes its result with it', async () => {
        render(<Host start={[node('10.0.0.1'), node('10.0.0.2')]} />)
        fireEvent.click(screen.getAllByRole('button', { name: 'Check server' })[0])
        await screen.findByText('Ready')
        fireEvent.click(screen.getAllByRole('button', { name: 'Remove this node' })[0])
        await waitFor(() => expect(screen.queryByText('Ready')).toBeNull())
        expect(screen.getByLabelText('IP address')).toHaveValue('10.0.0.2')
    })

    it('needs a login before the check', () => {
        render(<Host start={[{ ...node('10.0.0.1'), password: '' }]} />)
        expect(screen.getByRole('button', { name: 'Check server' })).toBeDisabled()
    })
})

describe('wizard: steps and summary', () => {
    const I = () => null
    it('only a finished step opens again', () => {
        const go = vi.fn()
        render(<Stepper steps={[{ id: 1, title: 'Name', icon: I }, { id: 2, title: 'Servers', icon: I }, { id: 4, title: 'Review', icon: I }]} current={2} onGo={go} />)
        expect(screen.getByRole('button', { name: 'Step 3: Review' })).toBeDisabled()
        fireEvent.click(screen.getByRole('button', { name: 'Step 1: Name' }))
        expect(go).toHaveBeenCalledWith(1)
    })
    it('counts the servers that are ready', () => {
        const ready = { ...node('10.0.0.1'), verified: true, verificationResult: ok }
        expect(nodeReady(ready)).toBe(true)
        render(<ClusterSummary mode="install" selectedAddons={{ ingress: true }} formData={{ clusterName: 'prod', k8sVersion: '1.35.0', networkPlugin: 'calico', masterNodes: [ready], workerNodes: [node('10.0.0.2')] }} />)
        expect(screen.getByText('1 / 2')).toBeInTheDocument()
        expect(screen.getByText('Calico')).toBeInTheDocument()
    })
})
