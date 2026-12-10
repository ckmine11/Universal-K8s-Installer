import { describe, it, expect } from 'vitest'
import { nodesForInstall } from './nodes'

const node = (extra) => ({ ip: '10.0.0.5', username: 'root', password: 'pw', sshKey: '', hostname: 'n1', verified: true, verificationResult: { checks: [] }, ...extra })

describe('nodesForInstall', () => {
    it('sends only what an install needs', () => {
        expect(nodesForInstall([node()])).toEqual([{ ip: '10.0.0.5', username: 'root', password: 'pw', sshKey: '', hostname: 'n1' }])
    })

    it('"I set up sudo myself" reaches the server only for non-root logins', () => {
        const [root, deploy] = nodesForInstall([node(), node({ username: 'deploy' })], { sudoSetup: false })
        expect(root.sudoSetup).toBeUndefined()
        expect(deploy.sudoSetup).toBe(false)
    })

    it('by default KubeEZ may set sudo up (no flag sent)', () => {
        expect(nodesForInstall([node({ username: 'deploy' })])[0].sudoSetup).toBeUndefined()
        expect(nodesForInstall(undefined)).toEqual([])
    })
})
