import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import SudoNotice from './SudoNotice'

describe('SudoNotice', () => {
    it('says nothing when every node logs in as root', () => {
        const { container } = render(<SudoNotice nodes={[{ username: 'root' }, { username: '' }]} checked onChange={() => { }} />)
        expect(container).toBeEmptyDOMElement()
    })

    it('names the login and the file it adds, and the person can say no', () => {
        const onChange = vi.fn()
        render(<SudoNotice nodes={[{ username: 'root' }, { username: 'deploy' }, { username: 'deploy' }]} checked onChange={onChange} />)
        expect(screen.getByText(/Let KubeEZ set up sudo for deploy$/)).toBeInTheDocument()
        expect(screen.getAllByText(/\/etc\/sudoers\.d\/kubeez-deploy/).length).toBeGreaterThan(0)
        expect(screen.getByText(/removed when you delete the cluster/)).toBeInTheDocument()
        const box = screen.getByRole('checkbox')
        expect(box).toBeChecked()
        fireEvent.click(box)
        expect(onChange).toHaveBeenCalledWith(false)
    })
})
