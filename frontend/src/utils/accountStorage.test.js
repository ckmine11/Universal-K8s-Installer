import { describe, it, expect, vi } from 'vitest'
import { claimBrowser, clearAccountData } from './accountStorage'

describe('accountStorage', () => {
    it('a different person signing in starts with none of the last person\'s data', () => {
        claimBrowser('alice')
        localStorage.setItem('kz.lastCluster', JSON.stringify({ id: 'c1', name: 'prod' }))
        sessionStorage.setItem('kz.ai.chat', '[{"q":"secret"}]')
        localStorage.setItem('kz.theme', 'dark')

        claimBrowser('bob')
        expect(localStorage.getItem('kz.lastCluster')).toBeNull()
        expect(sessionStorage.getItem('kz.ai.chat')).toBeNull()
        expect(localStorage.getItem('kz.owner')).toBe('bob')
        expect(localStorage.getItem('kz.theme')).toBe('dark')   // the browser's, not the person's
    })

    it('the same person signing in again keeps their data', () => {
        claimBrowser('alice')
        localStorage.setItem('kz.lastCluster', JSON.stringify({ id: 'c1', name: 'prod' }))
        claimBrowser('alice')
        expect(localStorage.getItem('kz.lastCluster')).not.toBeNull()
    })

    it('signing out clears it and tells the sidebar', () => {
        const seen = vi.fn()
        window.addEventListener('kz-last-cluster', seen)
        localStorage.setItem('kz.lastCluster', '{"id":"c1"}')
        clearAccountData()
        expect(localStorage.getItem('kz.lastCluster')).toBeNull()
        expect(seen).toHaveBeenCalledOnce()
        window.removeEventListener('kz-last-cluster', seen)
    })
})
