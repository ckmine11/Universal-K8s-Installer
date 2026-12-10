import { describe, it, expect } from 'vitest'
import { readLastCluster, rememberCluster, forgetCluster } from './lastCluster'

describe('lastCluster', () => {
    it('remembers the cluster opened last, and forgets it when it is gone', () => {
        expect(readLastCluster()).toBeNull()
        rememberCluster({ id: 'c1', name: 'prod', secret: 'not stored' })
        expect(readLastCluster()).toEqual({ id: 'c1', name: 'prod' })
        forgetCluster('other')
        expect(readLastCluster()?.id).toBe('c1')
        forgetCluster('c1')
        expect(readLastCluster()).toBeNull()
    })

    it('a broken stored value reads as nothing', () => {
        localStorage.setItem('kz.lastCluster', '{not json')
        expect(readLastCluster()).toBeNull()
    })
})
