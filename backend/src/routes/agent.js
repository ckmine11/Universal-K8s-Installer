import express from 'express'
import { agentService } from '../services/agentService.js'
import { requireAuth, requirePermission } from '../middleware/authMiddleware.js'

const router = express.Router()

// Install commands for an agent. Re-running them is safe: the installer replaces
// the running agent (one copy only) and sets it up as a service.
function installCommands(req, record) {
    const hostHeader = req.get('x-forwarded-host') || req.get('host')
    const host = process.env.KUBEEZ_PUBLIC_URL || `${req.protocol}://${hostHeader}`
    const wsHost = host.replace(/^http/, 'ws')
    const ts = Date.now()
    // The agent only talks TLS. A KubeEZ served without HTTPS (a lab / LAN install)
    // gets an explicit opt-out in the command — and the page warns about it.
    const insecure = !/^https:/i.test(host)
    // Quote the URL — zsh (default on macOS) treats the '?' in the query string
    // as a glob and errors with "no matches found" if left unquoted.
    // Download first, then run: "curl | bash" runs an empty script and says nothing when
    // the download fails (KubeEZ unreachable, a proxy, DNS) — this stops with curl's error.
    // mktemp: a private file (no /tmp race); the installer removes it when it starts.
    const installCommandLinux = `f=$(mktemp) && curl -fsSL "${host}/agent-install.sh?v=${ts}" -o "$f" && bash "$f" --token ${record.token} --agent-id ${record.agentId} --server ${wsHost}${insecure ? ' --allow-insecure yes' : ''}`
    // Windows PowerShell 5.1: no progress bar (it slows downloads to a crawl), TLS 1.2 on
    // (older Windows Server offers only TLS 1.0 by default), no Internet Explorer engine needed
    // Stop on a failed download instead of running an older copy of the installer
    const psCmd = `$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.ServicePointManager]::SecurityProtocol -bor 3072; $t="$env:TEMP\\kbagent.ps1"; Invoke-WebRequest -UseBasicParsing -Uri "${host}/agent-install.ps1?v=${ts}" -OutFile $t; & $t -Token ${record.token} -AgentId ${record.agentId} -ServerUrl ${wsHost}${insecure ? ' -AllowInsecure yes' : ''}`
    const installCommandWindows = `powershell -ExecutionPolicy Bypass -EncodedCommand ${Buffer.from(psCmd, 'utf16le').toString('base64')}`
    return {
        installCommandLinux, installCommandWindows,
        insecure: insecure ? 'KubeEZ is not served over HTTPS, so this tunnel (SSH credentials and commands) is not encrypted. Put KubeEZ behind HTTPS before using the agent outside a lab.' : null
    }
}

// Generate a new agent registration token + install command
router.post('/agent/token', requireAuth, requirePermission('agent:manage'), async (req, res) => {
    try {
        const label = typeof req.body?.label === 'string' ? req.body.label.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
        const { id: ownerId, username: ownerUsername, orgId } = req.user

        const record = await agentService.generateToken(ownerId, ownerUsername, orgId, label)

        const { installCommandLinux, installCommandWindows, insecure } = installCommands(req, record)

        res.json({
            agentId: record.agentId,
            token: record.token,
            label: record.label,
            installCommandLinux,
            installCommandWindows,
            insecure,
            status: 'pending',
            createdAt: record.createdAt
        })
    } catch (error) {
        console.error('Agent token creation error:', error)
        res.status(500).json({ error: error.message })
    }
})

// List all agents for current user (admin sees all)
router.get('/agent/list', requireAuth, async (req, res) => {
    try {
        // Gateway Agents only — the KubeEZ agents inside imported clusters are under Connected clusters
        const agents = (await agentService.getAgentsByOwner(req.user.id, req.user.role, req.user.orgId)).filter(a => a.kind !== 'cluster')

        // Enrich with live connection status
        const enriched = agents.map(a => ({
            agentId: a.agentId,
            label: a.label,
            ownerId: a.ownerId,
            ownerUsername: a.ownerUsername,
            registeredNodeIps: a.registeredNodeIps,
            status: agentService.isAgentOnline(a.agentId) ? 'online' : (a.status === 'pending' ? 'pending' : 'offline'),
            // an older build works for SSH, but not for everything: the page offers the reinstall command
            outdated: agentService.isAgentOnline(a.agentId) && !!agentService.agentCaps.get(a.agentId) && !['tcp', 'tcp-direct', 'hostkey', 'stdin'].every(c => agentService.agentSupports(a.agentId, c)),
            lastSeen: a.lastSeen,
            createdAt: a.createdAt
        }))

        res.json(enriched)
    } catch (error) {
        console.error('Agent list error:', error)
        res.status(500).json({ error: error.message })
    }
})

// Check if any agent is online (simple boolean check for wizard prerequisite gate)
router.get('/agent/has-online', requireAuth, async (req, res) => {
    try {
        const agents = (await agentService.getAgentsByOwner(req.user.id, req.user.role, req.user.orgId)).filter(a => a.kind !== 'cluster')
        const hasOnline = agents.some(a => agentService.isAgentOnline(a.agentId))
        res.json({ hasOnline, total: agents.length })
    } catch (error) {
        res.status(500).json({ error: error.message })
    }
})

// Check IP-to-agent mapping (wizard uses this to show agent status per node)
router.post('/agent/check-ips', requireAuth, async (req, res) => {
    try {
        const ips = req.body?.ips
        if (!Array.isArray(ips)) return res.status(400).json({ error: 'ips must be an array' })
        const result = await agentService.getStatusForIps(ips, req.user.id, req.user.role, req.user.orgId)
        res.json(result)
    } catch (error) {
        res.status(500).json({ error: error.message })
    }
})

// Install / reconnect command for an EXISTING agent — same token, no new agent.
// Use it to (re)install on a machine where the agent stopped or was removed.
router.get('/agent/:agentId/install-command', requireAuth, requirePermission('agent:manage'), async (req, res) => {
    try {
        const agent = await agentService.getAgentById(req.params.agentId)
        const mine = agent && ((agent.orgId && agent.orgId === req.user.orgId) || (!agent.orgId && agent.ownerId === req.user.id))
        if (!mine) return res.status(404).json({ error: 'Agent not found' })
        if (!agent.token) return res.status(409).json({ error: 'The token of this agent cannot be read any more (the server key changed). Add a new agent and remove this one.' })
        res.json({ agentId: agent.agentId, label: agent.label, ...installCommands(req, agent) })
    } catch (error) {
        res.status(500).json({ error: error.message })
    }
})

// Delete an agent
router.delete('/agent/:agentId', requireAuth, requirePermission('agent:manage'), async (req, res) => {
    try {
        // the agent inside an imported cluster is removed from Connected clusters (it is that cluster's connection)
        const a = await agentService.getAgentById(req.params.agentId)
        if (a?.kind === 'cluster' && a.orgId === req.user.orgId) return res.status(409).json({ error: 'This is the KubeEZ agent of an imported cluster — remove it under Connected clusters → Connection agents (or disconnect the cluster).' })
        await agentService.deleteAgent(req.params.agentId, req.user.id, req.user.role, req.user.orgId)
        res.json({ success: true, message: 'Agent removed successfully' })
    } catch (error) {
        const status = error.message === 'Unauthorized' ? 403 : error.message === 'Agent not found' ? 404 : 500
        res.status(status).json({ error: error.message })
    }
})

export default router
