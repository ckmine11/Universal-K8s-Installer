import express from 'express'
import { licenseService } from '../services/licenseService.js'
import { clusterStore } from '../services/clusterStore.js'
import { requireAuth } from '../middleware/authMiddleware.js'
import { canAccessResource } from '../utils/access.js'
import { authService } from '../services/authService.js'

const router = express.Router()

// Dynamic configuration endpoint (public)
router.get('/config', (req, res) => {
    res.json({
        mode: licenseService.getMode()
    })
})

// License status endpoint (authenticated)
router.get('/license/status', requireAuth, async (req, res) => {
    try {
        const state = await licenseService.getLicenseState()
        const clusters = await clusterStore.getClusters()

        let activeClusters = []
        let activeClustersCount = 0
        let activeNodesCount = 0

        if (state.mode === 'saas') {
            const authService = (await import('../services/authService.js')).authService;
            // Team members share the workspace owner's subscription
            const user = authService.getOrgOwner(req.user.orgId) || authService.getUserById(req.user.id);
            const sub = authService.orgSubscription(req.user.orgId);   // a running trial counts as Pro
            
            state.plan = sub.plan === 'FREE' ? 'Free Tier' : `${sub.plan} Subscription`;
            state.planCode = String(sub.plan || 'FREE').toUpperCase(); // raw code for reliable UI gating
            state.maxClusters = sub.maxClusters;
            state.maxNodes = sub.maxNodes;
            state.status = 'active';

            // Reflect the real subscription lifecycle instead of a fixed date:
            //  - FREE  → no expiry (free forever)
            //  - Paid  → auto-renewing; show the next renewal date if we track it
            //  - trial → Pro until it ends, then Free
            state.trial = sub.trial;
            if (sub.trial?.daysLeft) {
                state.plan = `Pro trial — ${sub.trial.daysLeft} day${sub.trial.daysLeft === 1 ? '' : 's'} left`;
                state.expiresAt = sub.trial.endsAt;
                state.autoRenew = false;
            } else if (sub.plan === 'FREE') {
                state.expiresAt = null;
                state.autoRenew = false;
            } else if (sub.endsAt) {
                // paid once (6 months / yearly in rupees), or cancelled: Pro until the end of the period paid for
                state.expiresAt = sub.endsAt;
                state.autoRenew = false;
                state.prepaid = !!sub.prepaid;
                state.billingCycle = sub.billingCycle || null;
                state.billingProvider = sub.provider || null;
                state.daysLeft = Math.max(0, Math.ceil((Date.parse(sub.endsAt) - Date.now()) / 864e5));
            } else {
                state.expiresAt = sub.renewsAt || null; // next billing date (if known)
                state.autoRenew = true;
                state.billingCycle = sub.billingCycle || 'monthly';
                // past_due: a payment failed and Cashfree is retrying (services/cashfreeBilling.js)
                state.paymentStatus = sub.paymentStatus || 'active';
                state.billingProvider = sub.provider || null;   // cashfree: the console offers Cancel
            }

            // Only this workspace's clusters — never platform-wide counts
            activeClusters = clusters.filter(c => canAccessResource(req.user, c))
        } else {
            activeClusters = clusters
            // the plan the license gives this workspace — the pages open their Pro parts by it
            state.planCode = String(authService.getOrgPlan(req.user.orgId) || 'FREE').toUpperCase()
        }

        activeClustersCount = activeClusters.length
        activeNodesCount = activeClusters.reduce((sum, c) => {
            const masters = c.masterNodes?.length || 0
            const workers = c.workerNodes?.length || 0
            return sum + masters + workers
        }, 0)

        const { licenseKey: _key, ...shown } = state   // the key itself stays on the server
        res.json({
            ...shown,
            activeClustersCount,
            activeNodesCount
        })
    } catch (error) {
        console.error('Error in /license/status:', error)
        res.status(500).json({ error: error.message })
    }
})

// Activate license key (admin only, self-hosted mode only)
router.post('/license/activate', requireAuth, async (req, res) => {
    try {
        // The license is instance-wide → only the platform owner may change it
        if (req.user.role !== 'superadmin') {
            return res.status(403).json({ error: 'Super Admin access required to activate license.' })
        }

        const { licenseKey } = req.body
        if (!licenseKey) {
            return res.status(400).json({ error: 'License key is required.' })
        }

        const result = await licenseService.activateLicense(licenseKey)
        res.json({
            success: true,
            message: 'License activated successfully',
            ...result
        })
    } catch (error) {
        res.status(400).json({ error: error.message })
    }
})

// Generate new license key — the vendor only (licenseService.isVendor); for
// anyone else the endpoint does not exist
router.post('/license/generate', requireAuth, async (req, res) => {
    try {
        if (!licenseService.isVendor(authService.getUserById(req.user.id) || req.user)) {
            return res.status(404).json({ error: 'Not found' })
        }

        const { plan, maxClusters, maxNodes, validityDays, systemId, maxMembers } = req.body
        
        if (!plan || !maxClusters || !maxNodes || !validityDays || !systemId) {
            return res.status(400).json({ error: 'Missing required parameters.' })
        }

        const token = licenseService.generateLicense(
            plan, 
            parseInt(maxClusters), 
            parseInt(maxNodes), 
            parseInt(validityDays),
            systemId,
            // optional: team seats per workspace (empty = no limit)
            Number.isInteger(parseInt(maxMembers)) && parseInt(maxMembers) > 0 ? parseInt(maxMembers) : null
        )

        req.auditDetail = `${plan} for system ${String(systemId).slice(0, 64)}, ${parseInt(validityDays)} days`
        res.json({
            success: true,
            token
        })
    } catch (error) {
        res.status(403).json({ error: error.message })
    }
})

export default router
