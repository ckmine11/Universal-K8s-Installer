import { it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
let jobs = []
const remove = vi.fn()
vi.mock('../context/InstallationTrackerContext', () => ({ useInstallationTracker: () => ({ activeInstallations: jobs, removeInstallation: remove }) }))
import Indicator from './ActiveInstallationIndicator'
const at = (path) => render(<MemoryRouter initialEntries={[path]}><Indicator /></MemoryRouter>)

it('leaves out the job on this page; a cancelled job is not shown as running', () => {
    jobs = [{ id: 'a', status: 'running', progress: 40, clusterName: 'one' }]
    expect(at('/dashboard/a').container).toBeEmptyDOMElement()
    jobs.push({ id: 'b', status: 'cancelled', clusterName: 'two' })
    at('/dashboard/a')
    fireEvent.click(screen.getByRole('button', { name: /1 job ended/ }))
    expect(screen.getByText('Install cancelled')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Remove two/ }))
    expect(remove).toHaveBeenCalledWith('b')
})
