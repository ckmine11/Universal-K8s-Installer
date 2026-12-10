import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const apiFetch = vi.fn()
vi.mock('../context/AuthContext', () => ({ apiFetch: (...a) => apiFetch(...a), useAuth: () => ({}) }))
const { HostKeyChanged } = await import('./NodeVerificationCard')

const info = { ip: '10.0.0.5', port: 2222, known: 'SHA256:old', seen: 'SHA256:new' }

describe('HostKeyChanged', () => {
    beforeEach(() => apiFetch.mockReset())

    it('shows both keys and warns before anyone trusts the new one', () => {
        render(<HostKeyChanged info={info} onTrusted={() => { }} />)
        expect(screen.getByText('SHA256:old')).toBeInTheDocument()
        expect(screen.getByText('SHA256:new')).toBeInTheDocument()
        expect(screen.getByText(/intercepting/)).toBeInTheDocument()
        expect(apiFetch).not.toHaveBeenCalled()
    })

    it('"Trust the new key" forgets the old key for that address, then checks again', async () => {
        apiFetch.mockResolvedValue({ ok: true, json: async () => ({ forgotten: true }) })
        const onTrusted = vi.fn()
        render(<HostKeyChanged info={info} onTrusted={onTrusted} />)
        fireEvent.click(screen.getByRole('button', { name: /Trust the new key/ }))
        await waitFor(() => expect(onTrusted).toHaveBeenCalledOnce())
        const [url, opts] = apiFetch.mock.calls[0]
        expect(url).toBe('/api/nodes/host-keys/forget')
        expect(JSON.parse(opts.body)).toEqual({ ip: '10.0.0.5', port: 2222 })
    })

    it('a refusal (not an admin) is shown, and nothing is checked again', async () => {
        apiFetch.mockResolvedValue({ ok: false, status: 403, json: async () => ({ error: 'Only workspace admins can trust a new host key' }) })
        const onTrusted = vi.fn()
        render(<HostKeyChanged info={info} onTrusted={onTrusted} />)
        fireEvent.click(screen.getByRole('button', { name: /Trust the new key/ }))
        expect(await screen.findByText(/Only workspace admins/)).toBeInTheDocument()
        expect(onTrusted).not.toHaveBeenCalled()
    })
})
