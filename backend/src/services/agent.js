// KubeEZ Gateway Agent — runs on a machine inside the customer's network and
// relays SSH commands from KubeEZ through an OUTBOUND WebSocket (no inbound ports).
//
// Built into public/agent-bundle.js (one file, no node_modules needed) and
// installed as a service by /agent-install.sh (systemd / launchd) or
// /agent-install.ps1 (Scheduled Task), so it survives reboots and crashes.
//
//   node agent-bundle.js                          ← reads ./config.json (written by the installer)
//   node agent-bundle.js --config <file>
//   node agent-bundle.js --token T --agent-id A --server wss://…
//
// Besides commands, the agent relays TCP streams (tcp-open/-data/-close) to
// addresses its SSH sessions can reach — used for in-cluster web tools like the
// KubeEZ Explorer, so they need no open ports either.
//
// Exit codes: 78 = this agent was removed / its token revoked in KubeEZ (a
// service manager must NOT restart it); 0 = replaced by another copy of itself.
// launchd cannot spare one exit code, so on macOS the installer sets
// KUBEEZ_AGENT_REVOKED_EXIT=0 and restarts the agent only after a failure.
const WebSocket = require('ws');
const { NodeSSH } = require('node-ssh');
const fs = require('fs');
const path = require('path');

const EXIT_REVOKED = /^\d+$/.test(process.env.KUBEEZ_AGENT_REVOKED_EXIT || '') ? Number(process.env.KUBEEZ_AGENT_REVOKED_EXIT) : 78;
const PING_EVERY_MS = Number(process.env.KUBEEZ_AGENT_PING_MS) || 20000;   // heartbeat (server drops after 60 s of silence)
const DEAD_AFTER_MS = 60000;   // no answer for this long → the link is dead, reconnect
const MAX_BACKOFF_MS = 60000;

// ── Configuration: command line > config file ──────────────────────────────
const args = process.argv.slice(2);
const argMap = {};
for (let i = 0; i < args.length; i += 2) argMap[String(args[i]).replace(/^--/, '')] = args[i + 1];

let fileCfg = {};
const cfgPath = argMap.config || path.join(__dirname, 'config.json');
try { fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch (_) { /* no config file */ }

const token = argMap.token || fileCfg.token;
const agentId = argMap['agent-id'] || fileCfg.agentId;
const server = argMap.server || fileCfg.server;

if (!token || !agentId || !server) {
    console.error('Usage: node agent-bundle.js [--config <file>] | --token <TOKEN> --agent-id <AGENT_ID> --server <WSS_URL>');
    console.error(`(no usable config at ${cfgPath})`);
    process.exit(1);
}

// The tunnel carries SSH credentials and commands: only over TLS (wss://), with
// the server's certificate verified. Plain ws:// is accepted only for a KubeEZ on
// this machine / a lab, and only when asked for explicitly.
const allowInsecure = argMap['allow-insecure'] === 'yes' || fileCfg.allowInsecure === true || process.env.KUBEEZ_AGENT_ALLOW_INSECURE === '1';
if (!/^wss:\/\//i.test(server)) {
    const local = /^ws:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(server);
    if (!local && !allowInsecure) {
        console.error(`Refusing to connect to ${server}: the link to KubeEZ must use TLS (wss://). Serve KubeEZ over HTTPS and reinstall the agent with the new command.`);
        console.error('(For a lab without TLS only: --allow-insecure yes)');
        process.exit(1);
    }
}
if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    console.error('NODE_TLS_REJECT_UNAUTHORIZED=0 turns off certificate checks — the agent will not run like this.');
    process.exit(1);
}

const log = (...m) => console.log(new Date().toISOString(), '[Gateway Agent]', ...m);

// ── A network that lets traffic out only through an HTTP proxy ───────────────
// The proxy comes from config.json (the installer saves the one it was run with —
// a service does not get the user's environment), else HTTPS_PROXY / HTTP_PROXY.
// NO_PROXY is honoured. The link goes through the proxy as a CONNECT tunnel, so
// TLS still runs end to end with KubeEZ and its certificate is still checked.
const http = require('http');
const https = require('https');
const tls = require('tls');
const serverUrl = new URL(String(server).replace(/^ws/i, 'http'));
const secureLink = serverUrl.protocol === 'https:';
function proxyFor() {
    const env = (k) => process.env[k] || process.env[k.toLowerCase()];
    const given = argMap.proxy || fileCfg.proxy;
    const host = serverUrl.hostname.toLowerCase();
    // a KubeEZ on this machine is never reached through a proxy from the environment
    if (!given && /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(host)) return null;
    const raw = given || (secureLink ? env('HTTPS_PROXY') || env('HTTP_PROXY') : env('HTTP_PROXY') || env('HTTPS_PROXY')) || env('ALL_PROXY');
    if (!raw) return null;
    const no = String(argMap['no-proxy'] || fileCfg.noProxy || env('NO_PROXY') || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
    if (no.some(n => n === '*' || host === n.replace(/^\*?\./, '') || host.endsWith(n.startsWith('.') ? n : `.${n.replace(/^\*\./, '')}`))) return null;
    try {
        const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`);
        if (u.protocol === 'http:' || u.protocol === 'https:') return u;
        log(`Proxy ${u.protocol}// is not supported (only http:// and https:// proxies) - connecting directly.`);
    } catch (_) { log(`The proxy setting "${raw}" is not an address - connecting directly.`); }
    return null;
}
const proxy = proxyFor();
let reachHintShown = false;
const proxyName = proxy ? `${proxy.hostname}:${proxy.port || (proxy.protocol === 'https:' ? 443 : 80)}` : '';
// an http(s).Agent whose connections are tunnels through the proxy
function proxyAgent() {
    const agent = secureLink ? new https.Agent() : new http.Agent();
    agent.createConnection = (opts, done) => {
        const target = `${serverUrl.hostname}:${serverUrl.port || (secureLink ? 443 : 80)}`;
        const auth = proxy.username ? { 'Proxy-Authorization': 'Basic ' + Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64') } : {};
        const req = (proxy.protocol === 'https:' ? https : http).request({
            host: proxy.hostname, port: proxy.port || (proxy.protocol === 'https:' ? 443 : 80),
            method: 'CONNECT', path: target, headers: { Host: target, ...auth }, timeout: 20000
        });
        let finished = false;
        const fail = (e) => { if (!finished) { finished = true; done(e); } };
        req.once('connect', (res, socket) => {
            if (res.statusCode !== 200) {
                socket.destroy();
                return fail(new Error(`the proxy ${proxyName} refused the tunnel to ${target} (HTTP ${res.statusCode}${res.statusCode === 407 ? ': it wants a login - put it in the proxy address, http://user:password@proxy:port' : ''})`));
            }
            if (!secureLink) { finished = true; return done(null, socket); }
            const t = tls.connect({ socket, servername: serverUrl.hostname, rejectUnauthorized: true });
            t.once('secureConnect', () => { finished = true; done(null, t); });
            t.once('error', fail);
        });
        req.once('timeout', () => req.destroy(new Error(`the proxy ${proxyName} did not answer`)));
        req.once('error', (e) => fail(/the proxy/.test(e.message) ? e : new Error(`proxy ${proxyName}: ${e.message}`)));
        req.end();
    };
    return agent;
}

// A bug or an unexpected library error must never take the tunnel down for good.
process.on('uncaughtException', (e) => log('Unexpected error (continuing):', e && e.stack || e));
process.on('unhandledRejection', (e) => log('Unhandled rejection (continuing):', e && e.message || e));

// Sessions are cached per user + host + credential: a command for one account
// must never run in a session another account opened (and a wrong password must
// not "work" because some other session to the host is still open).
const sshSessions = new Map();
const connecting = new Map();   // key → login in progress (shared by concurrent commands)
const crypto = require('crypto');
// (port: the node's SSH port — 22 unless KubeEZ sends another)
const sessionKey = (ip, username, password, privateKey, port = 22) => String(port) + '|' +
    crypto.createHash('sha256').update([ip, username, password || '', privateKey || ''].join('\0')).digest('hex');
let attempt = 0;
// Capabilities this agent build offers (KubeEZ checks before using them)
// tcp: streams through an SSH session; tcp-direct: streams from this machine (imported clusters)
// hostkey: checks each node's SSH host key against the one KubeEZ trusts, reports the key it saw
// stdin: a command's stdin from KubeEZ (the sudo password), never written into the command line
const CAPS = ['tcp', 'tcp-direct', 'hostkey', 'stdin'];
// OpenSSH-style fingerprint of a host key (the same as KubeEZ's knownHosts.js)
const fingerprintOf = (key) => 'SHA256:' + crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
// Inside an imported cluster (the KubeEZ agent Deployment): only the Kubernetes
// API and the cluster's own Services may be reached — nothing else on the network
const IN_CLUSTER = argMap.cluster === 'yes' || fileCfg.cluster === true || process.env.KUBEEZ_AGENT_IN_CLUSTER === '1';
const SA_DIR = '/var/run/secrets/kubernetes.io/serviceaccount';
let serviceIps = { at: 0, ips: new Set() };
// the ClusterIPs of the cluster's Services (read with the agent's own ServiceAccount, kept a minute)
function clusterServiceIps() {
    if (Date.now() - serviceIps.at < 60000) return Promise.resolve(serviceIps.ips);
    return new Promise((resolve) => {
        let token = '', ca;
        try { token = fs.readFileSync(path.join(SA_DIR, 'token'), 'utf8').trim(); ca = fs.readFileSync(path.join(SA_DIR, 'ca.crt')); } catch (_) { return resolve(serviceIps.ips); }
        const req = require('https').get({ host: process.env.KUBERNETES_SERVICE_HOST, port: process.env.KUBERNETES_SERVICE_PORT || 443, path: '/api/v1/services', ca, servername: 'kubernetes.default.svc', headers: { Authorization: 'Bearer ' + token }, timeout: 10000 }, (res) => {
            let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => {
                try { const ips = new Set([process.env.KUBERNETES_SERVICE_HOST]); for (const s of JSON.parse(b).items || []) for (const ip of [s.spec?.clusterIP, ...(s.spec?.clusterIPs || [])]) if (ip && ip !== 'None') ips.add(ip); serviceIps = { at: Date.now(), ips }; } catch (_) { /* keep the last list */ }
                resolve(serviceIps.ips);
            });
        });
        req.on('error', () => resolve(serviceIps.ips)); req.on('timeout', () => req.destroy());
    });
}
async function inClusterAllowed(host) {
    if (/^kubernetes\.default(\.svc(\.cluster\.local)?)?$/.test(host) || /^[a-z0-9-]+\.[a-z0-9-]+\.svc(\.cluster\.local)?$/.test(host)) return true;
    return (await clusterServiceIps()).has(host);
}
const tcpStreams = new Map();   // streamId → ssh forwarding channel

// One SSH login per account+host, shared by commands and TCP streams
// expectedKey: the host key fingerprint KubeEZ trusts for this node (none yet: the first
// one seen is reported back and trusted). Another key → refused before any login is sent.
async function getSession(ip, username, password, privateKey, port = 22, expectedKey = null) {
    const key = sessionKey(ip, username, password, privateKey, port);
    const mismatch = (seen) => Object.assign(new Error(`HOST_KEY_CHANGED: the SSH host key of ${ip} is ${seen}, not the one KubeEZ trusts (${expectedKey}) — no login was sent`), { hostKey: seen });
    let ssh = sshSessions.get(key);
    if (ssh && ssh.isConnected()) {
        if (expectedKey && ssh.kubeezHostKey && ssh.kubeezHostKey !== expectedKey) throw mismatch(ssh.kubeezHostKey);
        return { ssh, key };
    }
    // Several requests arrive at once (live metrics sends 5): share ONE login
    // instead of opening 5 connections and leaking 4 of them
    let pending = connecting.get(key);
    if (!pending) {
        pending = (async () => {
            const s = new NodeSSH();
            let seen = null;
            try {
                await s.connect({
                    host: ip, port: Number(port) || 22, username, password, privateKey, tryKeyboard: true, readyTimeout: 60000,
                    hostVerifier: (hostKey) => { seen = fingerprintOf(hostKey); return !expectedKey || expectedKey === seen; }
                });
            } catch (e) {
                if (expectedKey && seen && seen !== expectedKey) throw mismatch(seen);
                throw e;
            }
            s.kubeezHostKey = seen;
            sshSessions.set(key, s);
            log(`SSH connected to ${ip}`);
            return s;
        })().finally(() => connecting.delete(key));
        connecting.set(key, pending);
    }
    return { ssh: await pending, key };
}

function closeStreams() {
    for (const st of tcpStreams.values()) { try { st.destroy(); } catch (_) {} }
    tcpStreams.clear();
}

function closeSessions() {
    closeStreams();
    for (const ssh of sshSessions.values()) { try { ssh.dispose(); } catch (_) {} }
    sshSessions.clear();
}

function connect() {
    // the token travels in a header, never in the URL (proxies and access logs record URLs)
    const ws = new WebSocket(`${server}/ws/agent/${agentId}`, {
        handshakeTimeout: 20000,
        headers: { Authorization: `Bearer ${token}` },
        rejectUnauthorized: true,
        ...(proxy ? { agent: proxyAgent() } : {})
    });
    let pingTimer = null;
    let lastHeard = Date.now();
    const send = (obj) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj)); };

    ws.on('open', () => {
        attempt = 0;
        lastHeard = Date.now();
        log(`Connected to ${server} — bridging the local network`);
        send({ type: 'register-ips', ips: IN_CLUSTER ? [] : ['gateway'], caps: CAPS });
        // Inside an imported cluster: the `kubeez` login KubeEZ uses for the
        // Kubernetes API (its token Secret is mounted here), sent on every connect
        // so a rotated token reaches KubeEZ by itself
        if (IN_CLUSTER) {
            try {
                const dir = process.env.KUBEEZ_TOKEN_DIR || '/var/run/kubeez';
                send({ type: 'cluster-hello', token: fs.readFileSync(path.join(dir, 'token'), 'utf8').trim(), ca: fs.readFileSync(path.join(dir, 'ca.crt')).toString('base64'), node: process.version });
            } catch (e) { log('Cannot read the kubeez token yet:', e.message); }
        }
        pingTimer = setInterval(() => {
            // A connection that died silently (NAT/proxy/Wi-Fi change) never fires
            // 'close' — notice the missing answers and reconnect.
            if (Date.now() - lastHeard > DEAD_AFTER_MS) {
                log(`No answer from KubeEZ for ${Math.round(DEAD_AFTER_MS / 1000)}s — reconnecting`);
                return ws.terminate();
            }
            send({ type: 'ping' });
        }, PING_EVERY_MS);
    });

    ws.on('message', async (data) => {
        lastHeard = Date.now();
        let msg;
        try { msg = JSON.parse(data); } catch (e) { return log('Ignoring malformed message:', e.message); }
        // ── TCP streams: KubeEZ ⇄ (this agent) ⇄ SSH session ⇄ host:port ──
        if (msg.type === 'tcp-open') {
            const { streamId, ip, username, password, privateKey, host, port, sshPort, hostKey } = msg;
            let seenKey = null;
            try {
                let ch;
                if (!ip) {
                    // no SSH: this machine connects itself (an imported cluster's API server or Service)
                    if (IN_CLUSTER && !(await inClusterAllowed(String(host)))) throw new Error(`${host} is not part of this cluster`);
                    ch = await new Promise((resolve, reject) => {
                        const s = require('net').connect(Number(port), String(host));
                        s.once('connect', () => resolve(s)); s.once('error', reject);
                        s.setTimeout(20000, () => { s.destroy(new Error('connect timeout')); });
                    });
                    ch.setTimeout(0);
                } else {
                    const { ssh } = await getSession(ip, username, password, privateKey, sshPort || 22, hostKey || null);
                    seenKey = ssh.kubeezHostKey || null;
                    ch = await ssh.forwardOut('127.0.0.1', 0, String(host), Number(port));
                }
                tcpStreams.set(streamId, ch);
                ch.on('data', (d) => send({ type: 'tcp-data', streamId, data: d.toString('base64') }));
                ch.on('close', () => { if (tcpStreams.delete(streamId)) send({ type: 'tcp-close', streamId }); });
                ch.on('error', () => {});
                send({ type: 'tcp-opened', streamId, ...(seenKey ? { hostKey: seenKey } : {}) });
            } catch (error) {
                send({ type: 'tcp-close', streamId, error: error.message, ...(error.hostKey ? { hostKey: error.hostKey, hostKeyChanged: true } : {}) });
            }
            return;
        }
        if (msg.type === 'tcp-data') {
            const ch = tcpStreams.get(msg.streamId);
            if (ch) ch.write(Buffer.from(msg.data || '', 'base64'));
            return;
        }
        if (msg.type === 'tcp-close') {
            const ch = tcpStreams.get(msg.streamId);
            if (ch) { tcpStreams.delete(msg.streamId); try { ch.end(); } catch (_) {} }
            return;
        }
        if (msg.type !== 'execute-ssh') return;

        const { commandId, ip, username, password, command, privateKey, port, hostKey, stdin, pty } = msg;
        const key = sessionKey(ip, username, password, privateKey, port || 22);
        try {
            const { ssh } = await getSession(ip, username, password, privateKey, port || 22, hostKey || null);
            log(`Running on ${ip}: ${String(command).substring(0, 50)}...`);
            // stdin from KubeEZ: handed to the command as its input (a terminal only when asked for)
            const result = stdin != null
                ? await ssh.execCommand(command, { stdin: String(stdin), execOptions: { pty: !!pty } })
                : await ssh.execCommand(command, { options: { pty: true } });
            // no exit code: the process was killed, or the SSH connection dropped while it ran — a failure, never success
            const exitCode = typeof result.code === 'number' ? result.code : 1;
            const stderr = typeof result.code === 'number' || result.signal ? result.stderr : `${result.stderr || ''}\nThe SSH connection to ${ip} closed before the command finished.`.trim();
            send({ type: 'command-result', commandId, stdout: result.stdout, stderr, exitCode, ...(ssh.kubeezHostKey ? { hostKey: ssh.kubeezHostKey } : {}) });
        } catch (error) {
            log(`SSH error on ${ip}:`, error.message);
            send({ type: 'command-result', commandId, stdout: '', stderr: error.message, exitCode: 1, ...(error.hostKey ? { hostKey: error.hostKey, hostKeyChanged: true } : {}) });
            const s = sshSessions.get(key);
            sshSessions.delete(key); // reconnect next time
            if (error.hostKey && s) { try { s.dispose(); } catch (_) {} }
        }
    });

    ws.on('close', (code, reason) => {
        if (pingTimer) clearInterval(pingTimer);
        closeSessions();
        const why = String(reason || '');
        if (code === 4001) {
            log(`KubeEZ rejected this agent (${why || 'invalid token'}) — it was removed or its token was changed.`);
            if (IN_CLUSTER) {
                // in a Deployment an exit is restarted forever (a crash loop): wait instead
                log('Reconnect this cluster in KubeEZ (Connected clusters → Reconnect), or remove the agent: kubectl delete namespace kubeez-system');
                setInterval(() => { }, 3600e3);
                return;
            }
            log('Install a new agent from the KubeEZ "Gateway agents" page. Stopping.');
            // a mark for a watchdog that is not a service manager (the cron fallback):
            // it does not start a removed agent again. Installing again clears it.
            try { fs.writeFileSync(path.join(path.dirname(cfgPath), 'revoked'), `${new Date().toISOString()} ${why || 'invalid token'}\n`); } catch (_) { /* read-only: harmless */ }
            process.exit(EXIT_REVOKED);
        }
        if (code === 4000) {
            log('Another copy of this agent connected — this older copy stops.');
            process.exit(0);
        }
        // Exponential backoff with jitter: 2s, 4s, 8s … max 60s
        attempt += 1;
        const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempt, 6)) * (0.8 + Math.random() * 0.4);
        log(`Disconnected (${code}${why ? ' ' + why : ''}). Reconnecting in ${Math.round(delay / 1000)}s...`);
        setTimeout(connect, delay);
    });

    ws.on('error', (e) => {
        log('Connection error:', e.message);
        // a network that inspects HTTPS (a company proxy or firewall) re-signs KubeEZ's certificate
        if (/UNABLE_TO_GET_ISSUER_CERT|SELF_SIGNED_CERT_IN_CHAIN|unable to get local issuer|self[- ]signed certificate in/i.test(`${e.code || ''} ${e.message}`)) {
            log('  The certificate is not KubeEZ\'s own: this network inspects HTTPS. Install the agent again (it then also trusts the certificates this computer trusts), or ask IT to let ' + String(server).replace(/^wss?:\/\//, '').split('/')[0] + ' through without inspection.');
        } else if (!proxy && /ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|handshake has timed out/i.test(`${e.code || ''} ${e.message}`) && !reachHintShown) {
            reachHintShown = true;   // once: it retries for ever
            log(`  This machine cannot reach ${serverUrl.host}. Check its internet / DNS and that outbound port ${serverUrl.port || (secureLink ? 443 : 80)} is open. If this network goes out only through a proxy, run the install command again with the proxy set (Linux / macOS: export HTTPS_PROXY=http://proxy:port first; Windows: the system proxy is used).`);
        }
    });
}

log(`Starting (agent ${agentId.slice(0, 8)}..., server ${server}${proxy ? `, through the proxy ${proxyName}` : ''})`);
connect();
