import express from 'express';
import { authService } from '../services/authService.js';
import { installationManager } from '../services/installationManager.js';
import { incidentDetector } from '../services/incidentDetector.js';
import { agentService } from '../services/agentService.js';
import { scheduleOrg } from '../services/namespaceAccess.js';
import { effectiveSubscription } from '../services/plans.js';
import { cashfreeConfig } from '../services/cashfree.js';
import { CATALOG } from '../config/incidentCatalog.js';
import { requireAuth, requireSuperAdmin } from '../middleware/authMiddleware.js';

const router = express.Router();

// Apply super admin security to all routes in this file
router.use(requireAuth, requireSuperAdmin);

const fail = (res, err) => res.status(err.status || 500).json({ error: err.message });
const isMember = (u) => String(u.subscription?.plan || 'FREE').toUpperCase() === 'MEMBER';
const nodeCount = (c) => c.nodeCount ?? ((c.masterNodes?.length || 0) + (c.workerNodes?.length || 0));
const CLOSED = new Set(['resolved', 'cleared']);
const people = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;

// one entry per workspace: its owner (who holds the plan) and everyone in it
function workspaces() {
    const byOrg = new Map();
    for (const u of authService.users) {
        const key = u.orgId || u.id;
        if (!byOrg.has(key)) byOrg.set(key, []);
        byOrg.get(key).push(u);
    }
    return [...byOrg].map(([orgId, users]) => {
        const owner = authService.getOrgOwner(orgId) || users[0];
        return { orgId, owner, users, sub: effectiveSubscription(isMember(owner) ? null : owner.subscription) };
    });
}
const ownerOf = (x) => authService.getOrgOwner(x.orgId) || authService.getUserById(x.ownerId);

/**
 * What comes in per month, in the currency it is paid in (never added up across
 * currencies). Renewing Cashfree subscriptions and payments for 6 months or a
 * year at the list price (a promo code is not known here); Enterprise deals as
 * recorded. Not counted: trials, plans given by hand, cancelled ones.
 */
export function revenueOf(subs, prices, now = Date.now()) {
    const monthly = {};
    const out = { monthly, paying: 0, pastDue: 0, ending: 0, given: 0 };
    const add = (currency, amount) => { if (amount > 0) monthly[currency] = Math.round(((monthly[currency] || 0) + amount) * 100) / 100; };
    const MONTHS = { monthly: 1, halfyearly: 6, yearly: 12 };
    for (const raw of subs) {
        const s = raw || {}, plan = String(s.plan || 'FREE').toUpperCase();
        if (!['PRO', 'ENTERPRISE'].includes(plan) || (s.endsAt && Date.parse(s.endsAt) <= now)) continue;
        if (Number(s.billing?.amount) > 0) {
            out.paying++;
            add(s.billing.currency || 'USD', Number(s.billing.amount) / (s.billing.cycle === 'annual' ? 12 : 1));
        } else if (s.provider === 'cashfree') {
            if (s.paymentStatus === 'past_due') { out.pastDue++; continue; }
            if (s.paymentStatus === 'canceled') { out.ending++; continue; }
            out.paying++;
            const cycle = MONTHS[s.billingCycle] ? s.billingCycle : 'monthly', currency = s.currency || 'INR';
            add(currency, (prices?.[currency]?.[cycle] || 0) / MONTHS[cycle]);
        } else out.given++;
    }
    return out;
}

// ─── Platform-wide overview ──────────────────────────────────────────────────
router.get('/stats', async (req, res) => {
    try {
        const all = workspaces();
        const plans = { FREE: 0, PRO: 0, ENTERPRISE: 0 };
        let trials = 0;   // Free workspaces in their Pro trial (services/plans.js): they pay nothing, so Free
        for (const w of all) {
            if (w.sub.trial?.daysLeft) { trials++; plans.FREE++; }
            else plans[plans[w.sub.plan] === undefined ? 'FREE' : w.sub.plan]++;
        }
        const clusters = await installationManager.getSavedClusters();
        const byStatus = {};
        for (const c of clusters) { const s = c.status || 'unknown'; byStatus[s] = (byStatus[s] || 0) + 1; }
        const incidents = incidentDetector.getIncidents() || [];
        res.json({
            workspaces: { total: all.length, suspended: all.filter(w => w.owner.isSuspended).length },
            users: { total: authService.users.length, suspended: authService.users.filter(u => u.isSuspended).length },
            plans, trials,
            revenue: revenueOf(all.map(w => w.owner.subscription), cashfreeConfig().prices),
            clusters: { total: clusters.length, byStatus, totalNodes: clusters.reduce((n, c) => n + nodeCount(c), 0) },
            incidents: { total: incidents.length, unresolved: incidents.filter(i => !CLOSED.has(i.status)).length },
            generatedAt: new Date().toISOString()
        });
    } catch (err) { fail(res, err); }
});

// ─── All clusters across every workspace ─────────────────────────────────────
router.get('/clusters', async (req, res) => {
    try {
        res.json((await installationManager.getSavedClusters()).map(c => {
            const owner = ownerOf(c);
            const sub = owner ? effectiveSubscription(owner.subscription) : null;
            return {
                id: c.id, clusterName: c.clusterName, status: c.status || 'unknown', mode: c.mode || null, k8sVersion: c.k8sVersion,
                nodeCount: nodeCount(c), imported: !!c.imported, provider: c.provider || null, createdAt: c.createdAt, orgId: c.orgId,
                ownerName: owner?.username || null, ownerEmail: owner?.email || '',
                ownerPlan: sub ? (sub.trial?.daysLeft ? 'TRIAL' : sub.plan) : null
            };
        }));
    } catch (err) { fail(res, err); }
});

// ─── Incidents of every workspace, open ones first ───────────────────────────
router.get('/incidents', (req, res) => {
    try {
        const list = incidentDetector.getIncidents().map(i => ({
            id: i.id, title: CATALOG[i.reason]?.label || i.reason || 'Incident', severity: i.severity, status: i.status, open: !CLOSED.has(i.status),
            message: i.message, details: i.details || null, clusterName: i.clusterName, target: i.target, namespace: i.namespace,
            count: i.count || 1, timestamp: i.timestamp, lastSeen: i.lastSeen, workspace: ownerOf(i)?.username || null
        })).sort((a, b) => (b.open - a.open) || String(b.timestamp).localeCompare(String(a.timestamp)));
        res.json({ total: list.length, open: list.filter(i => i.open).length, incidents: list.slice(0, 200) });
    } catch (err) { fail(res, err); }
});

// ─── Every account, grouped by the page into workspaces ──────────────────────
router.get('/users', async (req, res) => {
    try {
        const perOrg = {};
        for (const c of await installationManager.getSavedClusters()) { const o = ownerOf(c); if (o) perOrg[o.orgId] = (perOrg[o.orgId] || 0) + 1; }
        const owners = new Map(workspaces().map(w => [w.owner.id, w]));
        res.json(authService.getAllUsers().map(({ cashfreePendingOrders, ...u }) => {
            const w = owners.get(u.id);
            return w ? { ...u, isOwner: true, clusters: perOrg[w.orgId] || 0, effective: { plan: w.sub.plan, maxClusters: w.sub.maxClusters, maxNodes: w.sub.maxNodes, maxMembers: w.sub.maxMembers, trial: w.sub.trial } } : u;
        }));
    } catch (err) { fail(res, err); }
});

// ─── A workspace's plan and limits ───────────────────────────────────────────
router.put('/users/:id/limits', (req, res) => {
    try {
        const { plan, maxClusters, maxNodes, maxMembers, billing } = req.body || {};
        if (!plan) return res.status(400).json({ error: 'Plan name is required' });
        const user = authService.updateUserSubscription(req.params.id, plan, maxClusters, maxNodes, maxMembers, billing);
        const s = user.subscription;
        req.auditDetail = `${user.username}: ${s.plan}, ${s.maxClusters} clusters, ${s.maxNodes} nodes, ${s.maxMembers} members`;
        res.json({ success: true, message: 'Limits updated successfully', user });
    } catch (err) { fail(res, err); }
});

// ─── Suspend or activate an account ──────────────────────────────────────────
router.put('/users/:id/status', (req, res) => {
    try {
        const { isSuspended } = req.body || {};
        if (typeof isSuspended !== 'boolean') return res.status(400).json({ error: 'isSuspended must be a boolean' });
        if (req.params.id === req.user.id) return res.status(400).json({ error: 'Cannot suspend your own superadmin account' });
        if (!authService.getUserById(req.params.id)) return res.status(404).json({ error: 'User not found' });

        const user = authService.updateUserStatus(req.params.id, isSuspended);
        req.auditDetail = `${user.username} ${isSuspended ? 'suspended' : 'activated'}`;
        res.json({ success: true, message: isSuspended ? 'Account suspended' : 'Account activated', user });
    } catch (err) { fail(res, err); }
});

// ─── Change an account's role ────────────────────────────────────────────────
router.put('/users/:id/role', (req, res) => {
    try {
        const { role } = req.body || {};
        // Only real roles from config/permissions.js ('user' grants nothing)
        const VALID_ROLES = ['superadmin', 'admin', 'operator', 'viewer'];
        if (!VALID_ROLES.includes(role)) return res.status(400).json({ error: `Role must be one of: ${VALID_ROLES.join(', ')}` });
        if (req.params.id === req.user.id && role !== 'superadmin') return res.status(400).json({ error: 'Cannot demote your own superadmin account' });
        const target = authService.getUserById(req.params.id);
        if (!target) return res.status(404).json({ error: 'User not found' });

        const user = authService.updateUserRole(req.params.id, role);
        scheduleOrg(user.orgId);   // what they may do inside the clusters
        req.auditDetail = `${user.username}: role ${role}`;
        res.json({ success: true, message: 'Role updated successfully', user });
    } catch (err) { fail(res, err); }
});

// ─── Delete an account — or, with { workspace: true }, a whole workspace ─────
// Deleting only the owner would leave members without a plan, and clusters
// that KubeEZ goes on watching with saved logins and nobody can remove.
router.delete('/users/:id', async (req, res) => {
    try {
        const target = authService.getUserById(req.params.id);
        if (!target) return res.status(404).json({ error: 'User not found' });
        if (target.id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own superadmin account' });
        if (target.role === 'superadmin') return res.status(400).json({ error: `${target.username} is a Super Admin: take that role away first.` });

        const ws = workspaces().find(w => w.owner.id === target.id);
        if (!ws) {
            const removed = authService.deleteUser(target.id);
            scheduleOrg(target.orgId);   // their RoleBindings / service account are removed
            req.auditDetail = `${removed.username} (team member)`;
            return res.json({ success: true, message: `Deleted user ${removed.username}` });
        }

        const s = target.subscription || {};
        if (s.cashfreeSubscriptionId && ['active', 'past_due'].includes(s.paymentStatus) && String(s.plan).toUpperCase() !== 'FREE') {
            return res.status(409).json({ error: `${target.username} has a running Cashfree subscription, which would go on charging them. Cancel it in the Cashfree dashboard first, then delete the workspace.` });
        }
        const members = ws.users.filter(u => u.id !== target.id);
        const boss = members.find(u => u.role === 'superadmin');
        if (boss) return res.status(400).json({ error: `${boss.username} in this workspace is a Super Admin: take that role away first.` });
        const clusters = (await installationManager.getSavedClusters()).filter(c => ownerOf(c)?.id === target.id);
        if ((members.length || clusters.length) && req.body?.workspace !== true) {
            return res.status(409).json({ error: `This workspace still has ${people(members.length)} besides the owner and ${clusters.length} cluster(s).`, workspace: { members: members.length, clusters: clusters.length } });
        }

        // clusters first: when one cannot be removed, the accounts stay and it can be tried again
        for (const c of clusters) if (!await installationManager.deleteCluster(c.id)) throw new Error(`Could not remove the cluster ${c.clusterName || c.id}. Nobody's account was deleted — try again.`);
        for (const a of await agentService.getAgentsByOwner(target.id, 'admin', target.orgId)) await agentService.deleteAgent(a.agentId, target.id, 'admin', target.orgId);
        for (const u of [...members, target]) authService.deleteUser(u.id);
        req.auditDetail = `workspace of ${target.username}: ${members.length} member(s), ${clusters.length} cluster(s)`;
        res.json({ success: true, message: members.length || clusters.length ? `Deleted the workspace of ${target.username}: ${people(members.length + 1)}, ${clusters.length} cluster(s)` : `Deleted user ${target.username}` });
    } catch (err) { fail(res, err); }
});

export default router;
