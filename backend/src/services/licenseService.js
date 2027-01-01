import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'
import jwt from 'jsonwebtoken'
import { randomUUID as uuidv4 } from 'crypto'
import { clusterStore } from './clusterStore.js'
import { canAccessResource } from '../utils/access.js'
import { DATA_DIR } from '../utils/paths.js'
import { writeFileAtomic } from '../utils/atomicWrite.js'
import { PLAN_LIMITS, effectiveSubscription } from './plans.js'
import { kubeezMode } from '../utils/mode.js'
import { totalNodes } from '../utils/clusterNodes.js'
const FREE_LIMITS = { maxClusters: PLAN_LIMITS.FREE.maxClusters, maxNodes: PLAN_LIMITS.FREE.maxNodes }

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)


const LICENSE_FILE = path.join(DATA_DIR, 'license.json')
const PUBLIC_KEY_FILE = path.join(DATA_DIR, 'public.pem')
const SYSTEM_ID_FILE = path.join(DATA_DIR, 'system.json')

class LicenseService {
    constructor() {
        this.ensureDataDir()
    }

    ensureDataDir() {
        if (!fs.existsSync(DATA_DIR)) {
            fs.mkdirSync(DATA_DIR, { recursive: true })
        }
    }

    getMode() {
        return kubeezMode()
    }

    getSystemId() {
        if (fs.existsSync(SYSTEM_ID_FILE)) {
            const data = fs.readFileSync(SYSTEM_ID_FILE, 'utf8')
            const parsed = JSON.parse(data)
            if (parsed.systemId) return parsed.systemId
        }
        
        // Generate a new System ID if it doesn't exist
        const newSystemId = `SYS-${uuidv4().split('-')[0].toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`
        fs.writeFileSync(SYSTEM_ID_FILE, JSON.stringify({ systemId: newSystemId }))
        return newSystemId
    }

    /** expired: true reads a key whose time is over too (to say so); everything else is still checked */
    parseLicenseKey(key, { expired = false } = {}) {
        if (!key || typeof key !== 'string') {
            throw new Error('Invalid license key format.')
        }

        if (!fs.existsSync(PUBLIC_KEY_FILE)) {
            throw new Error('System Configuration Error: Missing Public Key for License Verification.')
        }

        try {
            const publicKey = fs.readFileSync(PUBLIC_KEY_FILE, 'utf8')
            
            // Verifies signature, expiration, and algorithm. Throws error if invalid.
            const decoded = jwt.verify(key, publicKey, { algorithms: ['RS256'], ignoreExpiration: expired })
            
            // Validate Machine Binding (System ID)
            const currentSystemId = this.getSystemId()
            if (decoded.systemId && decoded.systemId !== currentSystemId) {
                throw new Error(`License Key is bound to a different System ID (${decoded.systemId}). Your System ID is ${currentSystemId}.`)
            }

            return { 
                plan: decoded.plan, 
                maxNodes: decoded.maxNodes, 
                maxClusters: decoded.maxClusters, 
                // jwt 'exp' is in seconds since epoch
                expiresAt: new Date(decoded.exp * 1000).toISOString(),
                systemId: decoded.systemId 
            }
        } catch (error) {
            if (error.name === 'TokenExpiredError') {
                throw new Error('This license key has expired.')
            }
            throw new Error(`Invalid or corrupted License Key: ${error.message}`)
        }
    }

    async getLicenseState() {
        const mode = this.getMode()
        const systemId = this.getSystemId()

        if (mode === 'saas') {
            return {
                mode: 'saas',
                plan: 'Pro SaaS Subscription',
                maxClusters: 5,
                maxNodes: 15,
                status: 'active',
                expiresAt: '2028-12-31T23:59:59.000Z',
                systemId
            }
        }

        // Self-Hosted Mode
        try {
            if (!fs.existsSync(LICENSE_FILE)) {
                return {
                    mode: 'selfhosted',
                    licenseKey: null,
                    plan: 'Free Tier',
                    ...FREE_LIMITS,
                    status: 'unlicensed',
                    expiresAt: null,
                    systemId
                }
            }

            const data = await fs.promises.readFile(LICENSE_FILE, 'utf8')
            const saved = JSON.parse(data)
            if (!saved.licenseKey) {
                return {
                    mode: 'selfhosted',
                    licenseKey: null,
                    plan: 'Free Tier',
                    ...FREE_LIMITS,
                    status: 'unlicensed',
                    expiresAt: null,
                    systemId
                }
            }

            const parsed = this.parseLicenseKey(saved.licenseKey, { expired: true })
            const isExpired = new Date() > new Date(parsed.expiresAt)

            return {
                mode: 'selfhosted',
                licenseKey: saved.licenseKey,
                plan: parsed.plan,
                // after the license: the Free limits, as without one (nothing is stopped or deleted)
                maxClusters: isExpired ? FREE_LIMITS.maxClusters : parsed.maxClusters,
                maxNodes: isExpired ? FREE_LIMITS.maxNodes : parsed.maxNodes,
                status: isExpired ? 'expired' : 'active',
                expiresAt: parsed.expiresAt,
                systemId
            }
        } catch (error) {
            console.error('Error reading license file, falling back to unlicensed:', error)
            return {
                mode: 'selfhosted',
                licenseKey: null,
                plan: 'Free Tier',
                ...FREE_LIMITS,
                status: 'unlicensed',
                expiresAt: null,
                systemId
            }
        }
    }

    async activateLicense(key) {
        if (this.getMode() === 'saas') {
            throw new Error('Licensing activation is only supported in Self-Hosted mode.')
        }

        try {
            const parsed = this.parseLicenseKey(key)
            const expiryDate = new Date(parsed.expiresAt)
            if (new Date() > expiryDate) {
                throw new Error('This license key has already expired.')
            }

            const payload = {
                licenseKey: key,
                activatedAt: new Date().toISOString()
            }

            await writeFileAtomic(LICENSE_FILE, JSON.stringify(payload, null, 2))
            // every workspace gets the new plan right away (services/licensePlan.js)
            const { forgetLicensePlan } = await import('./licensePlan.js')
            forgetLicensePlan()
            return {
                plan: parsed.plan,
                maxClusters: parsed.maxClusters,
                maxNodes: parsed.maxNodes,
                expiresAt: parsed.expiresAt,
                status: 'active',
                systemId: parsed.systemId
            }
        } catch (error) {
            console.error('Error activating license:', error)
            throw new Error(`Failed to activate license: ${error.message}`)
        }
    }

    /**
     * The Vendor Portal (making license keys) is for the vendor only: a Super Admin
     * whose email or username is listed in KUBEEZ_VENDOR_ACCOUNTS. Nobody else —
     * not a self-hosted customer's Super Admin — ever sees it (unset = nobody).
     */
    isVendor(user) {
        if (!user || user.role !== 'superadmin') return false
        const allowed = String(process.env.KUBEEZ_VENDOR_ACCOUNTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
        return [user.email, user.username].some(v => v && allowed.includes(String(v).toLowerCase()))
    }

    /**
     * The signing key: KUBEEZ_VENDOR_KEY_FILE, else <data>/vendor-keys/private.pem
     * (the data volume — never inside the image), else scripts/vendor-keys/ when
     * run from the source tree (excluded from Docker builds by .dockerignore).
     */
    vendorKeyPath() {
        const options = [process.env.KUBEEZ_VENDOR_KEY_FILE, path.join(DATA_DIR, 'vendor-keys', 'private.pem'), path.join(__dirname, '../../scripts/vendor-keys/private.pem')]
        return options.find(p => p && fs.existsSync(p)) || null
    }

    generateLicense(plan, maxClusters, maxNodes, validityDays, systemId, maxMembers = null) {
        for (const [what, v, max] of [['Max clusters', maxClusters, 1e6], ['Max nodes', maxNodes, 1e6], ['Validity (days)', validityDays, 3660]]) {
            if (!Number.isInteger(v) || v < 1 || v > max) throw Object.assign(new Error(`${what}: a whole number from 1 to ${max}`), { status: 400 })
        }
        const privateKeyPath = this.vendorKeyPath()
        if (!privateKeyPath) {
            throw new Error('The vendor private key is not on this server — put it at <data>/vendor-keys/private.pem (or set KUBEEZ_VENDOR_KEY_FILE).')
        }

        const privateKey = fs.readFileSync(privateKeyPath, 'utf8')

        const payload = {
            plan,
            maxClusters,
            maxNodes,
            ...(maxMembers ? { maxMembers } : {}),   // team seats per workspace (none = no limit)
            systemId,
            issuer: 'KubeEZ-Vendor',
            issuedAt: new Date().toISOString()
        }

        const token = jwt.sign(payload, privateKey, {
            algorithm: 'RS256',
            expiresIn: `${validityDays}d`
        })

        return token
    }

    async checkEnforcementLimit(userId, role, newClustersCount = 0, newNodesCount = 0, orgId = null) {
        const mode = this.getMode()
        const state = await this.getLicenseState()
        const clusters = await clusterStore.getClusters()

        let activeClusters = []
        let activeClustersCount = 0
        let activeNodesCount = 0

        if (mode === 'saas') {
            // Platform superadmin gets unlimited
            if (role === 'superadmin') {
                return { allowed: true }
            }

            // SaaS mode: limits are per WORKSPACE (org) and come from the
            // workspace owner's subscription — team members (plan 'MEMBER',
            // 0 clusters) consume their org's quota, not their own.
            activeClusters = clusters.filter(c => canAccessResource({ id: userId, orgId }, c))
            activeClustersCount = activeClusters.length
            activeNodesCount = totalNodes(activeClusters)

            // Use the user's own subscription limits (falls back to plan defaults)
            const { authService } = await import('./authService.js')
            const sub = authService.getOrgOwner(orgId) ? authService.orgSubscription(orgId) : effectiveSubscription(authService.getUserById(userId)?.subscription)
            const maxClusters = sub.maxClusters ?? state.maxClusters
            const maxNodes = sub.maxNodes ?? state.maxNodes

            if (activeClustersCount + newClustersCount > maxClusters) {
                return {
                    allowed: false,
                    error: `Cluster limit exceeded. Your SaaS plan allows up to ${maxClusters} clusters (currently managing ${activeClustersCount}, requesting ${newClustersCount} more).`
                }
            }

            if (activeNodesCount + newNodesCount > maxNodes) {
                return {
                    allowed: false,
                    error: `Node limit exceeded. Your SaaS plan allows up to ${maxNodes} total nodes (currently using ${activeNodesCount}, requesting ${newNodesCount} more).`
                }
            }

            return { allowed: true }
        } else {
            // Self-hosted mode: Instance-wide limits. Applies to all clusters.
            activeClustersCount = clusters.length
            activeNodesCount = totalNodes(clusters)

            const maxClusters = state.maxClusters
            const maxNodes = state.maxNodes

            const whose = state.status === 'expired' ? 'The license of this server has expired, so the Free limits apply: it' : state.status === 'active' ? 'Your self-hosted license' : 'Without a license this server'

            if (activeClustersCount + newClustersCount > maxClusters) {
                return {
                    allowed: false,
                    error: `Cluster limit exceeded. ${whose} allows up to ${maxClusters} clusters (currently managing ${activeClustersCount}, requesting ${newClustersCount} more).`
                }
            }

            if (activeNodesCount + newNodesCount > maxNodes) {
                return {
                    allowed: false,
                    error: `Node limit exceeded. ${whose} allows up to ${maxNodes} total nodes (currently using ${activeNodesCount}, requesting ${newNodesCount} more).`
                }
            }

            return { allowed: true }
        }
    }
}

export const licenseService = new LicenseService()
