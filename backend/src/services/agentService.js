import { Duplex } from 'stream'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import crypto, { randomUUID as uuidv4 } from 'crypto'
import { DATA_DIR } from '../utils/paths.js'
import { writeFileAtomic } from '../utils/atomicWrite.js'
import { encrypt, decrypt } from '../utils/cryptoUtils.js'
import { notifier } from './notifier.js'
import { knownHosts, hostKeyChanged } from './knownHosts.js'
// KUBEEZ_AGENT_OFFLINE_ALERT_MS overrides the workspace rule (tests)
const AGENT_OFFLINE_ALERT_MS = Number(process.env.KUBEEZ_AGENT_OFFLINE_ALERT_MS) || 0

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)


const AGENTS_FILE = path.join(DATA_DIR, 'agents.json')
// No message from an agent for this long → its connection is dead
const AGENT_DEAD_AFTER_MS = Number(process.env.KUBEEZ_AGENT_DEAD_AFTER_MS) || 60000

const tokenHash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex')

class AgentService {
    constructor() {
        this.agentSockets = new Map() // agentId -> WebSocket
        this.pendingCommands = new Map() // commandId -> { resolve, reject, timeout }
        this.agentCaps = new Map()       // agentId -> Set of capabilities the agent build offers
        this.offlineAlerts = new Map()   // agentId -> { timer, alerted }
        this.tcpStreams = new Map()      // streamId -> { agentId, duplex, opened }
        this.ensureDataDir()
        // agents.json written before tokens were encrypted: convert it now
        this._mutate(() => { }).catch(() => { })
    }

    ensureDataDir() {
        if (!fs.existsSync(DATA_DIR)) {
            fs.mkdirSync(DATA_DIR, { recursive: true })
        }
        if (!fs.existsSync(AGENTS_FILE)) {
            fs.writeFileSync(AGENTS_FILE, JSON.stringify([]))
        }
    }

    // ─── Persistence ───────────────────────────────────────────
    // On disk an agent's token is never in clear: a hash to find the agent by
    // (tokenHash) and the token encrypted with the server key (tokenEnc) for
    // its reinstall command. In memory the records carry `token` as before.
    async _readAgents() {
        try {
            const raw = await fs.promises.readFile(AGENTS_FILE, 'utf8')
            if (!raw.trim()) return []
            return JSON.parse(raw).map(({ tokenEnc, tokenHash: hash, ...a }) => {
                if (tokenEnc) {
                    a.token = decrypt(tokenEnc)
                    // not readable with this server key (decrypt then hands back what is stored): it stays
                    // as it is and the hash still knows the agent — starting once with a wrong APP_SECRET
                    // does not cost every agent its token
                    if (hash && tokenHash(a.token) !== hash) { a.token = null; a.storedToken = { tokenEnc, tokenHash: hash } }
                }
                return a
            })
        } catch (e) {
            if (e.code === 'ENOENT') return []
            // never "no agents": the next write would remove them all, and every agent
            // that connects would be told its token is invalid and stop for good
            throw new Error(`The list of Gateway Agents cannot be read right now (${e.message})`)
        }
    }

    async _writeAgents(agents) {
        const stored = agents.map(({ token, storedToken, ...a }) => token ? { ...a, tokenHash: tokenHash(token), tokenEnc: encrypt(token) } : { ...a, ...(storedToken || {}) })
        await writeFileAtomic(AGENTS_FILE, JSON.stringify(stored, null, 2), { mode: 0o600 })
    }

    // Serialize every read-modify-write of agents.json. Pings arrive every 20s
    // per agent; without this a concurrent status update could overwrite a
    // freshly created (or deleted) agent record.
    async _mutate(fn) {
        const run = (this._lock || Promise.resolve()).then(async () => {
            const agents = await this._readAgents()
            const result = await fn(agents)
            await this._writeAgents(agents)
            return result
        })
        this._lock = run.catch(() => {})
        return run
    }

    // ─── Token / Registration ────────────────────────────────────
    // extra: { kind: 'cluster', clusterId } — the KubeEZ agent inside an imported cluster
    async generateToken(ownerId, ownerUsername, orgId, label = '', extra = {}) {
        const agentId = uuidv4()
        const token = uuidv4()

        const record = {
            agentId,
            token,
            ownerId,
            ownerUsername,
            orgId,
            label: label || `Agent-${agentId.slice(0, 6)}`,
            registeredNodeIps: [],
            status: 'pending', // pending | online | offline
            lastSeen: null,
            createdAt: new Date().toISOString(),
            ...(extra.kind === 'cluster' ? { kind: 'cluster', clusterId: extra.clusterId } : {})
        }

        await this._mutate(agents => { agents.push(record) })
        return record
    }

    async getAgentByToken(token) {
        const agents = await this._readAgents()
        if (typeof token !== 'string' || !token) return null
        const want = Buffer.from(tokenHash(token), 'hex')
        return agents.find(a => {
            const hash = a.token ? tokenHash(a.token) : a.storedToken?.tokenHash
            return /^[0-9a-f]{64}$/.test(hash || '') && crypto.timingSafeEqual(Buffer.from(hash, 'hex'), want)
        }) || null
    }

    async getAgentById(agentId) {
        const agents = await this._readAgents()
        return agents.find(a => a.agentId === agentId) || null
    }

    async getAgentsByOwner(ownerId, role, orgId) {
        const agents = await this._readAgents()
        return agents.filter(a =>
            (orgId && a.orgId === orgId) ||
            (ownerId && a.ownerId === ownerId)
        )
    }

    async deleteAgent(agentId, ownerId, role, orgId) {
        await this._mutate(agents => {
            const idx = agents.findIndex(a => a.agentId === agentId)
            if (idx < 0) throw new Error('Agent not found')

            const agent = agents[idx]
            const isAuthorized = (agent.orgId && agent.orgId === orgId) || (!agent.orgId && agent.ownerId === ownerId)
            if (!isAuthorized) {
                throw new Error('Unauthorized')
            }
            agents.splice(idx, 1)
        })

        // Disconnect active socket if online — what still waits for an answer from it fails now, not after its timeout
        const ws = this.agentSockets.get(agentId)
        this.agentSockets.delete(agentId)
        this.agentCaps.delete(agentId)
        clearTimeout(this.offlineAlerts.get(agentId)?.timer)
        this.offlineAlerts.delete(agentId)
        const gone = new Error('The Gateway Agent was removed')
        this._rejectPendingForAgent(agentId, gone)
        this._closeTcpForAgent(agentId, gone)
        if (ws) { try { ws.close(1000, 'Agent removed') } catch { } }
        return true
    }

    // ─── WebSocket Lifecycle ─────────────────────────────────────
    async onAgentConnect(ws, agentId, token) {
        // the agent speaks first (its capabilities, an in-cluster agent's login) — keep what
        // arrives while it is being looked up, and handle it once the handler is attached
        const early = []
        const keep = (m) => early.push(m)
        ws.on('message', keep)
        ws.on('error', (err) => console.error(`[AgentService] Agent ${agentId} error:`, err.message))
        // from the first moment: a link that drops while the agent is still being looked up
        // must not stay "online" for ever
        let closed = false, watchdog = null
        ws.on('close', async () => {
            closed = true
            clearInterval(watchdog)
            // whatever was sent over THIS connection gets no answer any more
            this._rejectPendingForAgent(agentId, new Error(`Agent ${agentId} disconnected`), ws)
            this._closeTcpForAgent(agentId, new Error('The Gateway Agent disconnected'), ws)
            // Only tear down if THIS socket is still the active one — the close of
            // a replaced socket must not unregister its newer reconnection.
            if (this.agentSockets.get(agentId) !== ws) return
            this.agentSockets.delete(agentId)
            this.agentCaps.delete(agentId)
            this._agentOffline(agentId)
            await this._updateAgentStatus(agentId, 'offline')
            console.log(`[AgentService] Agent ${agentId} disconnected`)
        })
        let agent
        try { agent = await this.getAgentByToken(token) } catch (e) {
            // not the agent's fault: it tries again by itself (4001 would stop it for good)
            console.error('[AgentService]', e.message)
            try { ws.close(1013, 'Try again later') } catch { }
            return false
        }
        if (closed || ws.readyState > 1) return false
        if (!agent || agent.agentId !== agentId) {
            ws.off('message', keep)
            ws.close(4001, 'Invalid agent token')
            return false
        }

        // A reconnect replaces the previous socket — close the stale one so it
        // can't keep receiving jobs.
        const previous = this.agentSockets.get(agentId)
        if (previous && previous !== ws) {
            try { previous.close(4000, 'Replaced by a newer connection') } catch { }
        }
        this.agentSockets.set(agentId, ws)
        this._agentOnline(agent)

        // Mark online + update lastSeen
        await this._updateAgentStatus(agentId, 'online')

        // Auto-register as gateway if not already marked — any connected agent can tunnel SSH
        // (not the agent inside an imported cluster: it only reaches that cluster)
        if (agent.kind !== 'cluster' && !agent.registeredNodeIps?.includes('gateway')) {
            await this._updateAgentIps(agentId, [...(agent.registeredNodeIps || []), 'gateway'])
        }

        if (closed) return false
        console.log(`[AgentService] Agent ${agentId} (${agent.label}) connected as gateway`)

        // The agent pings every 20 s. A link that died silently (NAT / proxy /
        // power loss) never fires 'close' — drop it after 60 s of silence so the
        // agent shows offline at once and jobs fail fast instead of hanging.
        let lastHeard = Date.now()
        watchdog = setInterval(() => {
            if (Date.now() - lastHeard > AGENT_DEAD_AFTER_MS) {
                console.log(`[AgentService] Agent ${agentId} silent for ${AGENT_DEAD_AFTER_MS / 1000}s — dropping the connection`)
                try { ws.terminate() } catch { }
            }
        }, Math.min(20000, AGENT_DEAD_AFTER_MS / 3))
        watchdog.unref?.()

        // Heartbeat
        ws.on('message', async (raw) => {
            lastHeard = Date.now()
            try {
                const msg = JSON.parse(raw.toString())
                if (msg.type === 'ping') {
                    ws.send(JSON.stringify({ type: 'pong' }))
                    await this._updateAgentStatus(agentId, 'online')
                } else if (msg.type === 'command-result') {
                    this._resolveCommand(agentId, msg.commandId, msg)
                } else if (msg.type === 'register-ips') {
                    // Agent builds from before TCP streams send no caps
                    this.agentCaps.set(agentId, new Set(Array.isArray(msg.caps) ? msg.caps : []))
                    await this._updateAgentIps(agentId, msg.ips || [])
                } else if (msg.type === 'tcp-opened' || msg.type === 'tcp-data' || msg.type === 'tcp-close') {
                    this._onTcpMessage(agentId, msg)
                } else if (msg.type === 'cluster-hello' && agent.kind === 'cluster') {
                    // the agent inside an imported cluster: its API login (first connect finishes the import)
                    const { onClusterHello } = await import('./clusterImport.js')
                    onClusterHello(agent, msg).catch(e => console.error('[AgentService] cluster agent hello failed:', e.message))
                }
            } catch (e) {
                console.error('[AgentService] Failed to parse agent message:', e.message)
            }
        })

        ws.off('message', keep)
        for (const m of early) ws.emit('message', m)

        return true
    }

    async _updateAgentStatus(agentId, status) {
        try {
            await this._mutate(agents => {
                const agent = agents.find(a => a.agentId === agentId)
                if (agent) {
                    agent.status = status
                    agent.lastSeen = new Date().toISOString()
                }
            })
        } catch (e) {
            console.error('[AgentService] Failed to update agent status:', e.message)
        }
    }

    async _updateAgentIps(agentId, ips) {
        try {
            await this._mutate(agents => {
                const agent = agents.find(a => a.agentId === agentId)
                if (agent) agent.registeredNodeIps = Array.isArray(ips) ? ips : []
            })
        } catch (e) {
            console.error('[AgentService] Failed to update agent IPs:', e.message)
        }
    }

    // ─── Command Relay ────────────────────────────────────────────
    isAgentOnline(agentId) {
        return !!this._liveSocket(agentId)
    }
    // the agent's connection while it is open (a closing one swallows what is sent to it)
    _liveSocket(agentId) {
        const ws = this.agentSockets.get(agentId)
        return ws && (ws.readyState === undefined || ws.readyState === 1) ? ws : null
    }

    // Find the online agent that has a given IP registered
    async findAgentForIp(ip, ownerId, role, orgId) {
        // an agent inside an imported cluster never relays SSH
        const agents = (await this.getAgentsByOwner(ownerId, role, orgId)).filter(a => a.kind !== 'cluster')
        const onlineAgents = agents.filter(a => this.isAgentOnline(a.agentId))
        return onlineAgents.find(a => a.registeredNodeIps?.includes(ip)) || null
    }

    // Get the first available Gateway agent for the user
    async getGatewayAgentForOwner(ownerId, role, orgId) {
        // Gateway Agents only — an agent inside an imported cluster is not one
        const agents = (await this.getAgentsByOwner(ownerId, role, orgId)).filter(a => a.kind !== 'cluster')
        const onlineAgents = agents.filter(a => this.isAgentOnline(a.agentId))
        // Prefer explicitly registered gateway, fallback to any online agent
        return onlineAgents.find(a => a.registeredNodeIps?.includes('gateway'))
            || onlineAgents[0]
            || null
    }

    // Send a command through the agent and wait for result (promise-based relay)
    async relayCommand(agentId, command, timeoutMs = 60000) {
        const ws = this._liveSocket(agentId)
        if (!ws) throw new Error(`Agent ${agentId} is not online`)

        const commandId = uuidv4()
        const payload = { type: 'execute', commandId, command }

        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                this.pendingCommands.delete(commandId)
                reject(new Error(`Command relay timeout after ${timeoutMs}ms`))
            }, timeoutMs)

            this.pendingCommands.set(commandId, { agentId, ws, resolve, reject, timeout })
            ws.send(JSON.stringify(payload))
        })
    }

    // Proxy an SSH command through a Gateway Agent
    // opts.stdin: data for the command's stdin (a secret: never put in the command line), opts.pty
    async relaySSH(agentId, nodeConfig, command, timeoutMs = 600000, opts = {}) {
        const ws = this._liveSocket(agentId)
        if (!ws) throw new Error(`Agent ${agentId} is not online`)

        const commandId = uuidv4()
        const payload = { 
            type: 'execute-ssh', 
            commandId, 
            ip: nodeConfig.ip,
            ...(nodeConfig.port && Number(nodeConfig.port) !== 22 ? { port: Number(nodeConfig.port) } : {}),
            username: nodeConfig.username,
            password: nodeConfig.password,
            privateKey: nodeConfig.sshKey,
            command 
        }
        // the node's trusted host key: the agent refuses another one before it logs in
        const expected = this._expectedHostKey(agentId, nodeConfig)
        if (expected) payload.hostKey = expected
        if (opts.stdin != null) { payload.stdin = String(opts.stdin); payload.pty = !!opts.pty }

        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                this.pendingCommands.delete(commandId)
                reject(new Error(`SSH relay timeout after ${timeoutMs}ms`))
            }, timeoutMs)

            this.pendingCommands.set(commandId, { agentId, ws, resolve, reject, timeout })
            ws.send(JSON.stringify(payload))
        }).then(
            (r) => { this._agentSawHostKey(nodeConfig, r, expected); return r },
            (e) => { throw this._agentSawHostKey(nodeConfig, e, expected) || e }
        )
    }

    /** The host key KubeEZ trusts for a node, for an agent that checks it (older agents cannot). */
    _expectedHostKey(agentId, nodeConfig) {
        return nodeConfig?.ip && this.agentSupports(agentId, 'hostkey') ? knownHosts.get(nodeConfig) : null
    }
    /** An agent's answer carries the key it saw: trusted when new; a refused one → the HOST_KEY_CHANGED error */
    _agentSawHostKey(nodeConfig, answer, expected) {
        if (!answer?.hostKey) return null
        if (answer.hostKeyChanged) {
            const err = hostKeyChanged(nodeConfig, { known: expected, seen: answer.hostKey })
            err.stderr = err.message; err.exitCode = 1
            return err
        }
        knownHosts.fromAgent(nodeConfig, answer.hostKey)
        return null
    }

    // ─── Offline alerts: only after 5 minutes away (restarts and blips stay quiet) ──
    // Agents created before workspaces existed have no orgId — use their owner's
    async _orgOf(agent) {
        if (agent?.orgId) return agent.orgId
        try { return (await import('./authService.js')).authService.getUserById(agent?.ownerId)?.orgId || null } catch { return null }
    }

    /**
     * After a KubeEZ restart every agent has to reconnect; one that does not
     * come back within the alert delay is reported (no "close" was seen for it).
     */
    async watchAfterBoot() {
        const agents = await this._readAgents().catch(() => [])
        const day = Date.now() - 24 * 3600e3
        for (const a of agents) {
            const seen = a.lastSeen ? new Date(a.lastSeen).getTime() : 0
            if (seen > day || a.status === 'online') this._agentOffline(a.agentId)
        }
    }

    // How long an agent may be away before it is reported (workspace rule, default 2 min)
    async _offlineDelay(agent) {
        if (AGENT_OFFLINE_ALERT_MS) return AGENT_OFFLINE_ALERT_MS
        try {
            const orgId = await this._orgOf(agent)
            const { notificationStore, DEFAULT_RULES } = await import('./notificationStore.js')
            const { alertPlanFor } = await import('../config/alertPlans.js')
            const plan = orgId ? await alertPlanFor(orgId) : null
            const min = (plan?.rules ? notificationStore.rules(orgId).agentOfflineMinutes : null) || DEFAULT_RULES.agentOfflineMinutes
            return min * 60 * 1000
        } catch { return 2 * 60 * 1000 }
    }

    async _agentOffline(agentId) {
        const prev = this.offlineAlerts.get(agentId)
        if (prev?.timer) clearTimeout(prev.timer)
        const known = (await this._readAgents().catch(() => [])).find(a => a.agentId === agentId)
        if (known?.offlineAlertedAt) return   // already reported, waiting for it to come back
        const delay = await this._offlineDelay(known)
        const timer = setTimeout(async () => {
            if (this.agentSockets.has(agentId)) return
            const agent = (await this._readAgents().catch(() => [])).find(a => a.agentId === agentId)
            if (!agent) return
            this.offlineAlerts.set(agentId, { alerted: true })
            const orgId = await this._orgOf(agent)
            if (!orgId) return console.warn(`[AgentService] Agent ${agentId} belongs to no workspace — offline alert not sent`)
            // remembered on disk: "back online" is sent even after a KubeEZ restart
            await this._mutate(list => { const a = list.find(x => x.agentId === agentId); if (a) a.offlineAlertedAt = new Date().toISOString() }).catch(() => { })
            notifier.emit(orgId, { type: 'agent_offline', severity: 'critical', key: `agent|${agentId}`, title: `Gateway Agent "${agent.label || agentId.slice(0, 8)}" is offline`, text: 'Clusters reached through it cannot be managed, monitored or healed until it reconnects. Check the machine it runs on.', link: '/agents', escalate: { kind: 'agent', id: agentId } })
        }, delay)
        timer.unref?.()
        this.offlineAlerts.set(agentId, { timer, alerted: false })
    }

    _agentOnline(agent) {
        const prev = this.offlineAlerts.get(agent.agentId)
        if (prev?.timer) clearTimeout(prev.timer)
        this.offlineAlerts.delete(agent.agentId)
        const wasReported = prev?.alerted || !!agent.offlineAlertedAt
        if (agent.offlineAlertedAt) this._mutate(list => { const a = list.find(x => x.agentId === agent.agentId); if (a) delete a.offlineAlertedAt }).catch(() => { })
        if (wasReported) this._orgOf(agent).then(orgId => orgId && notifier.emit(orgId, { type: 'agent_offline', severity: 'success', recovery: true, key: `agent-back|${agent.agentId}`, title: `Gateway Agent "${agent.label || agent.agentId.slice(0, 8)}" is back online`, text: 'Its clusters can be managed and watched again.', link: '/agents' }))
    }

    // ─── TCP streams through the agent ───────────────────────────
    /** Does this (online) agent build relay TCP streams? */
    agentSupports(agentId, cap) {
        return !!this.agentCaps.get(agentId)?.has(cap)
    }

    /**
     * A TCP connection to host:port as seen from nodeConfig's machine, through
     * the agent's SSH session to it. Resolves to a Duplex once it is open.
     */
    openTcp(agentId, nodeConfig, host, port, timeoutMs = 30000) {
        const ws = this._liveSocket(agentId)
        if (!ws) return Promise.reject(new Error(`Agent ${agentId} is not online`))
        // without a node: the agent connects to host:port itself (an imported cluster's API server, or a Service from inside the cluster)
        if (!nodeConfig && !this.agentSupports(agentId, 'tcp-direct')) {
            return Promise.reject(Object.assign(new Error('This Gateway Agent is too old to reach a cluster added with a kubeconfig — reinstall it from the Gateway Agents page (one command, same token).'), { code: 'AGENT_OUTDATED' }))
        }
        if (!this.agentSupports(agentId, 'tcp')) {
            return Promise.reject(Object.assign(new Error('This Gateway Agent is too old for in-cluster web tools — reinstall it from the Gateway agents page (one command, same token).'), { code: 'AGENT_OUTDATED' }))
        }
        const streamId = uuidv4()
        const send = (o) => { try { if (ws.readyState === 1) ws.send(JSON.stringify(o)) } catch { } }
        let closedByUs = false
        const streams = this.tcpStreams
        const duplex = new Duplex({
            read() { },
            write(chunk, enc, cb) { send({ type: 'tcp-data', streamId, data: Buffer.from(chunk).toString('base64') }); cb() },
            final(cb) { closedByUs = true; send({ type: 'tcp-close', streamId }); cb() },
            destroy(err, cb) {
                streams.delete(streamId)
                if (!closedByUs) send({ type: 'tcp-close', streamId })
                cb(err)
            }
        })
        // An agent drop destroys the stream with an error — never let that be an
        // unhandled 'error' event (it would take the whole server down)
        duplex.on('error', () => { })
        const expected = nodeConfig ? this._expectedHostKey(agentId, nodeConfig) : null
        const entry = { agentId, ws, duplex, opened: false, nodeConfig, expected }
        streams.set(streamId, entry)
        return new Promise((resolve, reject) => {
            entry.timer = setTimeout(() => {
                this.tcpStreams.delete(streamId)
                send({ type: 'tcp-close', streamId })
                reject(new Error(`Could not reach ${host}:${port} through the Gateway Agent (timeout)`))
            }, timeoutMs)
            entry.resolve = resolve
            entry.reject = reject
            send({
                type: 'tcp-open', streamId, host, port,
                ...(nodeConfig ? { ip: nodeConfig.ip, ...(nodeConfig.port && Number(nodeConfig.port) !== 22 ? { sshPort: Number(nodeConfig.port) } : {}), username: nodeConfig.username, password: nodeConfig.password, privateKey: nodeConfig.sshKey, ...(expected ? { hostKey: expected } : {}) } : {})
            })
        })
    }

    _onTcpMessage(agentId, msg) {
        const entry = this.tcpStreams.get(msg.streamId)
        // An agent may only feed streams that were opened through IT
        if (!entry || entry.agentId !== agentId) return
        if (msg.type === 'tcp-opened') {
            entry.opened = true
            clearTimeout(entry.timer)
            if (entry.nodeConfig) this._agentSawHostKey(entry.nodeConfig, msg, entry.expected)
            entry.resolve(entry.duplex)
        } else if (msg.type === 'tcp-data') {
            entry.duplex.push(Buffer.from(msg.data || '', 'base64'))
        } else if (msg.type === 'tcp-close') {
            this.tcpStreams.delete(msg.streamId)
            clearTimeout(entry.timer)
            if (!entry.opened) entry.reject((entry.nodeConfig && this._agentSawHostKey(entry.nodeConfig, msg, entry.expected)) || new Error(msg.error || 'The connection was refused'))
            else entry.duplex.push(null)
        }
    }

    // ws: only what went over that connection (without it: everything of the agent)
    _closeTcpForAgent(agentId, error, ws = null) {
        for (const [id, entry] of this.tcpStreams) {
            if (entry.agentId !== agentId || (ws && entry.ws !== ws)) continue
            this.tcpStreams.delete(id)
            clearTimeout(entry.timer)
            if (!entry.opened) entry.reject(error)
            else entry.duplex.destroy(error)
        }
    }

    _rejectPendingForAgent(agentId, error, ws = null) {
        for (const [commandId, pending] of this.pendingCommands) {
            if (pending.agentId !== agentId || (ws && pending.ws !== ws)) continue
            clearTimeout(pending.timeout)
            this.pendingCommands.delete(commandId)
            pending.reject(error)
        }
    }

    _resolveCommand(agentId, commandId, result) {
        const pending = this.pendingCommands.get(commandId)
        // An agent may only answer commands that were sent to IT
        if (pending && pending.agentId === agentId) {
            clearTimeout(pending.timeout)
            this.pendingCommands.delete(commandId)
            if (result.exitCode !== 0) {
                const err = new Error(`Remote command failed: ${result.stderr}`)
                err.stderr = result.stderr
                err.stdout = result.stdout   // keeps a script's own failure reason
                err.exitCode = result.exitCode
                if (result.hostKey) { err.hostKey = result.hostKey; err.hostKeyChanged = !!result.hostKeyChanged }
                pending.reject(err)
            } else {
                pending.resolve(result)
            }
        }
    }

    // Get agent status summary for a list of IPs
    async getStatusForIps(ips, ownerId, role, orgId) {
        // a Gateway Agent reaches every server of its network: one that is online answers for
        // all of them. The agent inside an imported cluster only reaches that cluster.
        const agents = (await this.getAgentsByOwner(ownerId, role, orgId)).filter(a => a.kind !== 'cluster' && a.status !== 'pending')
            .sort((a, b) => this.isAgentOnline(b.agentId) - this.isAgentOnline(a.agentId))
        return ips.map(ip => {
            const agent = agents.find(a => a.registeredNodeIps?.includes(ip)) || agents.find(a => a.registeredNodeIps?.includes('gateway'))
            if (!agent) return { ip, status: 'no-agent', agentLabel: null }
            const online = this.isAgentOnline(agent.agentId)
            return {
                ip,
                agentId: agent.agentId,
                agentLabel: agent.label,
                status: online ? 'online' : 'offline',
                lastSeen: agent.lastSeen
            }
        })
    }
}

export const agentService = new AgentService()
